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

const PROVIDER_META = {
  quark: {
    key: 'pansou_quark',
    name: '夸克|全网搜',
    tag: '夸克',
    icon: 'https://pan.quark.cn/favicon.ico',
  },
  baidu: {
    key: 'pansou_baidu',
    name: '百度|全网搜',
    tag: '百度',
    icon: 'https://pan.baidu.com/m-static/base/static/images/favicon.ico',
  },
};

const HOME_CATEGORIES = [
  { type_id: '4K 杜比', type_name: '4K 杜比精选' },
  { type_id: '2026 电影', type_name: '最新电影' },
  { type_id: '2026 国产剧', type_name: '热门剧集' },
  { type_id: '2026 动漫', type_name: '热门动漫' },
  { type_id: '纪录片 4K', type_name: '4K 纪录片' },
];

function encodeItemId(payload) {
  return `ps:${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}`;
}

function decodeItemId(id) {
  const str = String(id || '').trim();
  if (!str.startsWith('ps:')) return null;
  try {
    return JSON.parse(Buffer.from(str.slice(3), 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * 清洗 TG 频道转发常见的杂乱前缀，保留片名与画质标签
 */
function cleanNoteTitle(raw, fallback) {
  const cleaned = String(raw || '')
    .replace(/\r?\n/g, ' ')
    .replace(/^(?:【(?:标题|名称|资源|片名|剧名)】|资源名称|片名|剧名|标题|名称)\s*[:：]?\s*/i, '')
    .replace(/^[🔥✨💥🎬📺🌟⚡️🎉📌👉\s]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

/**
 * 提取画质/规格简短标签，显示在 MiraPlay 卡片角标上
 */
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

/**
 * 综合相关性、画质规格与发布时间打分，让 4K/杜比/原盘优先展示
 */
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

  // 轻微惩罚疑似广告或无关长文案
  if (title.length > 140) score -= 8;

  const ts = Date.parse(entry.datetime || '');
  if (Number.isFinite(ts) && ts > Date.parse('2021-01-01')) {
    score += Math.min(25, Math.floor((ts - Date.parse('2021-01-01')) / (30 * 86400 * 1000)));
  }
  return score;
}

/**
 * 共享 PanSou 客户端：
 * - 「夸克|全网搜」与「百度|全网搜」并发搜索同一关键词时自动合并为 1 次后端请求
 * - 内置 3 分钟内存缓存与 /api/health 连通性检测
 */
export class PanSouClient {
  constructor({ db, panManager, defaultBaseUrl = DEFAULT_PANSOU_URL } = {}) {
    this.db = db;
    this.panManager = panManager;
    this.defaultBaseUrl = defaultBaseUrl || DEFAULT_PANSOU_URL;
    this.cache = new Map();
    this.inFlight = new Map();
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

    // 合并同一关键词的并发请求（MiraPlay 全局搜索会同时打夸克和百度两个站点）
    if (this.inFlight.has(cacheKey)) {
      return this.inFlight.get(cacheKey);
    }

    const promise = (async () => {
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
          scored.push({
            score: scoreEntry(item, title, kw),
            vod: vodItem({
              id: encodeItemId({ url, pwd, name: title, tag: meta.tag }),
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

      const payload = decodeItemId(rawId);
      if (payload?.url) {
        return panManager.resolveDetail({
          id: rawId,
          name: payload.name || `${meta.tag}资源`,
          desc: `来源：自建 PanSou（${meta.tag}）\n链接：${payload.url}`,
          shares: [{ url: payload.url, pwd: payload.pwd || '' }],
        });
      }

      if (panManager.canResolve(rawId)) {
        return panManager.resolveDetail({
          id: rawId,
          name: `${meta.tag}资源`,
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
      const body = req.body || {};
      const wd = String(body.wd ?? body.key ?? '').trim();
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
