import { request } from '../core/http.js';
import {
  detailResult,
  homeResult,
  listResult,
  playResult,
  toPositiveInt,
  vodItem,
} from '../core/protocol.js';
import { STORE_KEYS } from '../core/storage.js';

const DEFAULT_PANSOU_URL = 'http://10.10.10.80:8080';
const PANSOU_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAGE_SIZE = 30;
const CACHE_TTL_MS = 3 * 60 * 1000;

// 纯字母 key（无下划线，避免客户端按 "_" 拆分 nodejs_<key> 时异常）+ 标准 JPG 封面图（避免 iOS 不兼容 .ico）
const PROVIDER_META = {
  quark: {
    key: 'pansouquark',
    name: '夸克|全网搜',
    tag: '夸克',
    icon: 'https://aisearch.cdn.bcebos.com/fileManager/40aicoLgDtklAyS8-ZZBrA/1767595564203aIpTQp.jpg',
  },
  baidu: {
    key: 'pansoubaidu',
    name: '百度|全网搜',
    tag: '百度',
    icon: 'https://aisearch.cdn.bcebos.com/fileManager/40aicoLgDtklAyS8-ZZBrA/1767595564202LL49lA.jpg',
  },
};

const HOME_CATEGORIES = [
  { type_id: '4K 杜比', type_name: '4K 杜比精选' },
  { type_id: '2026 电影', type_name: '最新电影' },
  { type_id: '2026 国产剧', type_name: '热门剧集' },
  { type_id: '2026 动漫', type_name: '热门动漫' },
  { type_id: '纪录片 4K', type_name: '4K 纪录片' },
];

// 短编码 vod_id：仅编码链接与提取码，避免超长中文 Base64 导致部分客户端截断或拒绝
function encodeShortId(url, pwd = '') {
  const raw = pwd ? `${url}|${pwd}` : url;
  return `ps:${Buffer.from(raw, 'utf8').toString('base64url')}`;
}

function decodeShortId(id) {
  const str = String(id || '').trim();
  if (!str.startsWith('ps:')) return null;
  try {
    const raw = Buffer.from(str.slice(3), 'base64url').toString('utf8');
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw);
      return { url: parsed.url || '', pwd: parsed.pwd || '', name: parsed.name || '' };
    }
    const sep = raw.lastIndexOf('|');
    if (sep > 0 && /^https?:\/\//i.test(raw.slice(0, sep))) {
      return { url: raw.slice(0, sep), pwd: raw.slice(sep + 1), name: '' };
    }
    return { url: raw, pwd: '', name: '' };
  } catch {
    return null;
  }
}

function cleanNoteTitle(raw, fallback) {
  const cleaned = String(raw || '')
    .replace(/\r?\n/g, ' ')
    .replace(/^(?:【(?:标题|名称|资源|片名|剧名)】|资源名称|片名|剧名|标题|名称)\s*[:：]?\s*/i, '')
    .replace(/^[🔥✨💥🎬📺🌟⚡️🎉📌👉\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

function extractQualityRemark(title, fallbackTag) {
  const tags = [];
  if (/杜比视界|dolby\s*vision|\bdv\b/i.test(title)) tags.push('杜比');
  if (/remux|蓝光原盘|原盘/i.test(title)) tags.push('原盘');
  else if (/4k|2160p/i.test(title)) tags.push('4K');
  else if (/1080p/i.test(title)) tags.push('1080P');
  if (/hdr/i.test(title) && !tags.includes('杜比')) tags.push('HDR');
  if (/高帧|60fps|60帧|高码/i.test(title)) tags.push('高码');
  return tags.length > 0 ? tags.slice(0, 2).join('·') : fallbackTag;
}

function scoreEntry(entry, title, keyword) {
  const lowerTitle = title.toLowerCase();
  const kw = String(keyword || '').toLowerCase().trim();
  let score = 0;

  if (kw && lowerTitle.includes(kw)) score += 45;
  if (kw && lowerTitle.startsWith(kw)) score += 15;
  if (/杜比视界|dolby\s*vision|remux|蓝光原盘/i.test(title)) score += 28;
  else if (/4k|2160p|hdr/i.test(title)) score += 22;
  else if (/1080p|高码/i.test(title)) score += 10;
  if (/全集|合集|系列|更至|完整版|国英双音|特效字幕/i.test(title)) score += 8;
  if (title.length > 140) score -= 8;

  const ts = Date.parse(entry.datetime || '');
  if (Number.isFinite(ts) && ts > Date.parse('2021-01-01')) {
    score += Math.min(25, Math.floor((ts - Date.parse('2021-01-01')) / (30 * 86400 * 1000)));
  }
  return score;
}

function extractSearchKeyword(req) {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const query = req.query && typeof req.query === 'object' ? req.query : {};
  return String(
    body.wd ?? body.key ?? body.keyword ?? query.wd ?? query.key ?? query.keyword ?? '',
  ).trim();
}

/**
 * 共享 PanSou 客户端：
 * - 「夸克|全网搜」与「百度|全网搜」并发搜索同一关键词时自动合并为 1 次后端请求
 * - 内置 3 分钟内存缓存、短 ID 标题映射与 /api/health 检测
 */
export class PanSouClient {
  constructor({ db, panManager, defaultBaseUrl = DEFAULT_PANSOU_URL } = {}) {
    this.db = db;
    this.panManager = panManager;
    this.defaultBaseUrl = defaultBaseUrl || DEFAULT_PANSOU_URL;
    this.cache = new Map();
    this.inFlight = new Map();
    this.titleMap = new Map();
    this.lastError = '';
  }

  rememberTitle(url, title) {
    if (!url || !title) return;
    this.titleMap.set(url, title);
    if (this.titleMap.size > 1000) {
      const oldest = this.titleMap.keys().next().value;
      if (oldest) this.titleMap.delete(oldest);
    }
  }

  getRememberedTitle(url) {
    return this.titleMap.get(url) || '';
  }

  async getBaseUrl() {
    const custom = await this.db?.get?.(STORE_KEYS.SEARCH_SITES, null);
    const raw = String(custom?.pansouUrl || this.defaultBaseUrl || DEFAULT_PANSOU_URL)
      .trim()
      .replace(/\/+$/, '');
    return raw || DEFAULT_PANSOU_URL;
  }

  async checkHealth() {
    const base = await this.getBaseUrl();
    const started = Date.now();
    const res = await request(`${base}/api/health`, {
      headers: { 'User-Agent': PANSOU_UA },
      timeout: 5000,
      responseType: 'json',
    });
    const d = res.data || {};
    return {
      ok: true,
      url: base,
      ms: Date.now() - started,
      channelsCount: Number(d.channels_count ?? (Array.isArray(d.channels) ? d.channels.length : 0)),
      pluginsCount: Number(d.plugin_count ?? (Array.isArray(d.plugins) ? d.plugins.length : 0)),
      pluginsEnabled: Boolean(d.plugins_enabled),
    };
  }

  async searchBoth(keyword) {
    const kw = String(keyword || '').trim();
    if (!kw) return { quark: [], baidu: [] };

    const base = await this.getBaseUrl();
    const cacheKey = `${base}||${kw.toLowerCase()}`;

    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    if (this.inFlight.has(cacheKey)) {
      return this.inFlight.get(cacheKey);
    }

    const promise = (async () => {
      try {
        const res = await request(`${base}/api/search`, {
          method: 'POST',
          headers: {
            Referer: `${base}/`,
            'User-Agent': PANSOU_UA,
          },
          body: {
            kw,
            res: 'merge',
            src: 'all',
            cloud_types: ['quark', 'baidu'],
          },
          timeout: 18000,
          responseType: 'json',
        });

        this.lastError = '';
        const merged = res.data?.data?.merged_by_type || res.data?.merged_by_type || {};

        const normalizeBucket = (arr, provider) => {
          const meta = PROVIDER_META[provider];
          const seenUrls = new Set();
          const scored = [];

          for (const item of Array.isArray(arr) ? arr : []) {
            const url = String(item?.url || '').trim();
            if (!url || seenUrls.has(url)) continue;
            const driver = this.panManager.findDriverByUrl(url);
            if (!driver || driver.provider !== provider) continue;
            seenUrls.add(url);

            const title = cleanNoteTitle(item.note, `${kw} (${meta.tag})`);
            const pwd = String(item.password || '').trim();
            const remark = extractQualityRemark(title, meta.tag);
            this.rememberTitle(url, title);

            scored.push({
              score: scoreEntry(item, title, kw),
              vod: vodItem({
                id: encodeShortId(url, pwd),
                name: title,
                pic: meta.icon,
                remarks: remark,
              }),
            });
          }

          scored.sort((a, b) => b.score - a.score);
          return scored.slice(0, 150).map((x) => x.vod);
        };

        const data = {
          quark: normalizeBucket(merged.quark, 'quark'),
          baidu: normalizeBucket(merged.baidu, 'baidu'),
        };

        this.cache.set(cacheKey, { data, expiresAt: Date.now() + CACHE_TTL_MS });
        if (this.cache.size > 80) {
          const oldest = this.cache.keys().next().value;
          if (oldest) this.cache.delete(oldest);
        }
        return data;
      } catch (err) {
        this.lastError = `[${new Date().toISOString()}] ${base}/api/search kw=${kw}: ${err?.message || err}`;
        throw err;
      }
    })();

    this.inFlight.set(cacheKey, promise);
    try {
      return await promise;
    } finally {
      this.inFlight.delete(cacheKey);
    }
  }
}

/**
 * 按指定网盘类型（'quark' | 'baidu'）创建独立搜索站点
 */
export function createPanSouProviderSpider({ provider, panSouClient, panManager }) {
  const meta = PROVIDER_META[provider];
  if (!meta) throw new Error(`Unsupported PanSou provider: ${provider}`);

  return {
    meta: {
      key: meta.key,
      name: meta.name,
      type: 3,
      searchable: 1,
      quickSearch: 1,
      filterable: 0,
    },

    async init() {
      return {};
    },

    async home() {
      return homeResult(HOME_CATEGORIES, {});
    },

    async category(req) {
      const body = req.body || {};
      const tid = String(body.id || HOME_CATEGORIES[0].type_id).trim();
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));
      try {
        const both = await panSouClient.searchBoth(tid);
        const all = both[provider] || [];
        const start = (page - 1) * PAGE_SIZE;
        const slice = all.slice(start, start + PAGE_SIZE);
        return listResult({
          page,
          pagecount: Math.max(1, Math.ceil(all.length / PAGE_SIZE)),
          limit: PAGE_SIZE,
          total: all.length,
          list: slice,
        });
      } catch {
        return listResult({ page, pagecount: 1, list: [] });
      }
    },

    async detail(req) {
      const ids = Array.isArray(req.body?.id) ? req.body.id : [req.body?.id];
      const rawId = String(ids[0] || '').trim();
      if (!rawId) return detailResult([]);

      const payload = decodeShortId(rawId);
      if (payload?.url) {
        const title = payload.name || panSouClient.getRememberedTitle(payload.url) || `${meta.tag}资源`;
        return panManager.resolveDetail({
          id: rawId,
          name: title,
          pic: meta.icon,
          desc: `来源：自建 PanSou（${meta.tag}）\n链接：${payload.url}`,
          shares: [{ url: payload.url, pwd: payload.pwd || '' }],
        });
      }

      if (panManager.canResolve(rawId)) {
        return panManager.resolveDetail({
          id: rawId,
          name: `${meta.tag}资源`,
          pic: meta.icon,
          shares: [rawId],
        });
      }
      return detailResult([]);
    },

    async play(req) {
      const id = String(req.body?.id || '').trim();
      if (!id) return playResult({ parse: 0, url: '' });
      return panManager.resolvePlay(id);
    },

    async search(req) {
      const wd = extractSearchKeyword(req);
      const body = req.body || {};
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));
      if (!wd) return listResult({ page, pagecount: 1, list: [] });

      try {
        const both = await panSouClient.searchBoth(wd);
        const all = both[provider] || [];
        const start = (page - 1) * PAGE_SIZE;
        const slice = all.slice(start, start + PAGE_SIZE);
        return listResult({
          page,
          pagecount: Math.max(1, Math.ceil(all.length / PAGE_SIZE)),
          limit: PAGE_SIZE,
          total: all.length,
          list: slice,
        });
      } catch {
        return listResult({ page, pagecount: 1, list: [] });
      }
    },
  };
}
