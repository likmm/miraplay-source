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
const DOUBAN_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const PAGE_SIZE = 30;
const CACHE_TTL_MS = 3 * 60 * 1000;
const POSTER_TTL_MS = 30 * 60 * 1000;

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

function parseDateScore(datetimeStr) {
  const ts = Date.parse(datetimeStr || '');
  if (!Number.isFinite(ts) || ts < Date.parse('2020-01-01')) return 0;
  // 按天量化时间戳，最新发布的资源永远优先（避免旧日期失效链接压过今天刚发的有效链接）
  return Math.floor(ts / 86400000);
}

function scoreEntry(entry, title, keyword) {
  const lowerTitle = title.toLowerCase();
  const kw = String(keyword || '').toLowerCase().trim();
  let qualityScore = 0;

  if (kw && lowerTitle.includes(kw)) qualityScore += 30;
  if (kw && lowerTitle.startsWith(kw)) qualityScore += 10;
  if (/杜比视界|dolby\s*vision|remux|蓝光原盘/i.test(title)) qualityScore += 8;
  else if (/4k|2160p|hdr/i.test(title)) qualityScore += 6;
  else if (/1080p|高码/i.test(title)) qualityScore += 3;
  if (/全集|合集|系列|更至|完结/i.test(title)) qualityScore += 4;
  // 明显防和谐压缩包或超长营销文案降权
  if (/\.zip|\.rar|解压|压缩包/i.test(title)) qualityScore -= 40;
  if (title.length > 140) qualityScore -= 6;

  // 发布日期占主导权重（每新 1 天 +100 分，确保新鲜活链接永远在最前排）
  return parseDateScore(entry.datetime) * 100 + qualityScore;
}

function extractSearchKeyword(req) {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const query = req.query && typeof req.query === 'object' ? req.query : {};
  return String(
    body.wd ?? body.key ?? body.keyword ?? query.wd ?? query.key ?? query.keyword ?? '',
  ).trim();
}

function getLocalOrigin(req) {
  const port = req?.server?.server?.address?.()?.port || req?.server?.address?.()?.port;
  if (port) return `http://127.0.0.1:${port}`;
  const host = req?.headers?.host;
  return host ? `http://${host}` : '';
}

function pickPosterForTitle(title, suggestions = []) {
  if (!Array.isArray(suggestions) || suggestions.length === 0) return '';
  const clean = String(title || '').toLowerCase();
  // 优先匹配标题包含豆瓣条目名且年份吻合的海报
  for (const s of suggestions) {
    if (s.title && clean.includes(s.title.toLowerCase()) && s.year && clean.includes(s.year)) {
      return s.img;
    }
  }
  for (const s of suggestions) {
    if (s.title && clean.includes(s.title.toLowerCase())) {
      return s.img;
    }
  }
  return suggestions[0]?.img || '';
}

/**
 * 共享 PanSou 客户端：
 * - 并发合并搜索请求 + 豆瓣高清海报自动匹配（走本地 /imageProxy 防盗链）
 */
export class PanSouClient {
  constructor({ db, panManager, defaultBaseUrl = DEFAULT_PANSOU_URL } = {}) {
    this.db = db;
    this.panManager = panManager;
    this.defaultBaseUrl = defaultBaseUrl || DEFAULT_PANSOU_URL;
    this.cache = new Map();
    this.inFlight = new Map();
    this.posterCache = new Map();
    this.quarkAliveCache = new Map();
    this.metaMap = new Map();
    this.lastError = '';
  }

  /**
   * 极速并发验活前排夸克分享链接，直接过滤 404 已失效/取消分享的死链
   */
  async filterAliveQuarkTop(entries, limit = 18) {
    if (process.env.PANSOU_SKIP_ALIVE_CHECK === '1' || entries.length === 0) {
      return entries;
    }
    const head = entries.slice(0, limit);
    const tail = entries.slice(limit);
    const quarkUA =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch';

    const checkOne = async (entry) => {
      const m = String(entry.url || '').match(/pan\.quark\.cn\/s\/([a-zA-Z0-9]+)/i);
      if (!m) return { entry, state: 'unknown' };
      const pwdId = m[1];
      const cached = this.quarkAliveCache.get(pwdId);
      if (cached && cached.expiresAt > Date.now()) {
        return { entry, state: cached.state };
      }
      try {
        const res = await fetch(
          'https://drive.quark.cn/1/clouddrive/share/sharepage/token?pr=ucpro&fr=pc',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Referer: 'https://pan.quark.cn/',
              'User-Agent': quarkUA,
            },
            body: JSON.stringify({ pwd_id: pwdId, passcode: entry.pwd || '' }),
            signal: AbortSignal.timeout(1800),
          },
        );
        const json = await res.json().catch(() => ({}));
        const state = res.status === 200 && json?.data?.stoken ? 'alive' : 'dead';
        this.quarkAliveCache.set(pwdId, { state, expiresAt: Date.now() + 5 * 60 * 1000 });
        if (this.quarkAliveCache.size > 500) {
          const oldest = this.quarkAliveCache.keys().next().value;
          if (oldest) this.quarkAliveCache.delete(oldest);
        }
        return { entry, state };
      } catch {
        // 网络超时不误杀，标记为 unknown
        return { entry, state: 'unknown' };
      }
    };

    const checked = await Promise.all(head.map(checkOne));
    const alive = checked.filter((x) => x.state === 'alive').map((x) => x.entry);
    const unknown = checked.filter((x) => x.state === 'unknown').map((x) => x.entry);
    // 明确 404/失效的直接剔除，存活的排最前面
    return [...alive, ...unknown, ...tail];
  }

  rememberMeta(url, meta) {
    if (!url || !meta) return;
    this.metaMap.set(url, meta);
    if (this.metaMap.size > 1000) {
      const oldest = this.metaMap.keys().next().value;
      if (oldest) this.metaMap.delete(oldest);
    }
  }

  getRememberedMeta(url) {
    return this.metaMap.get(url) || null;
  }

  normalizeBaseUrl(raw) {
    const str = String(raw || '').trim().replace(/\/+$/, '');
    if (!str) return '';
    return /^https?:\/\//i.test(str) ? str : `http://${str}`;
  }

  async getBaseUrl() {
    const custom = await this.db?.get?.(STORE_KEYS.SEARCH_SITES, null);
    const url = this.normalizeBaseUrl(custom?.pansouUrl || this.defaultBaseUrl || DEFAULT_PANSOU_URL);
    return url || DEFAULT_PANSOU_URL;
  }

  async lookupDoubanPosters(keyword) {
    const kw = String(keyword || '').trim();
    if (!kw || /^(?:4k|202\d)\s/i.test(kw)) return [];
    const key = kw.toLowerCase();
    const cached = this.posterCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.list;

    try {
      const res = await request(
        `https://movie.douban.com/j/subject_suggest?q=${encodeURIComponent(kw)}`,
        {
          headers: {
            Referer: 'https://movie.douban.com/',
            'User-Agent': DOUBAN_UA,
          },
          timeout: 2500,
          responseType: 'json',
        },
      );
      const list = (Array.isArray(res.data) ? res.data : [])
        .filter((x) => x && x.img)
        .map((x) => ({
          title: String(x.title || '').trim(),
          year: String(x.year || '').trim(),
          // 升级为更清晰的 m_ratio_poster 海报
          img: String(x.img).replace('s_ratio_poster', 'm_ratio_poster'),
        }));
      this.posterCache.set(key, { list, expiresAt: Date.now() + POSTER_TTL_MS });
      if (this.posterCache.size > 200) {
        const oldest = this.posterCache.keys().next().value;
        if (oldest) this.posterCache.delete(oldest);
      }
      return list;
    } catch {
      return [];
    }
  }

  async checkHealth(overrideUrl = '') {
    const base = this.normalizeBaseUrl(overrideUrl) || (await this.getBaseUrl());
    const started = Date.now();
    const res = await request(`${base}/api/health`, {
      headers: { 'User-Agent': PANSOU_UA },
      timeout: 6000,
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

  async searchBoth(keyword, localOrigin = '') {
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
        // 并发请求 PanSou 与豆瓣高清海报，不增加任何额外耗时
        const [res, posters] = await Promise.all([
          request(`${base}/api/search`, {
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
          }),
          this.lookupDoubanPosters(kw),
        ]);

        this.lastError = '';
        const merged = res.data?.data?.merged_by_type || res.data?.merged_by_type || {};

        const wrapPoster = (rawImg, fallbackIcon) => {
          if (!rawImg) return fallbackIcon;
          return localOrigin
            ? `${localOrigin}/imageProxy?url=${encodeURIComponent(rawImg)}`
            : rawImg;
        };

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
            const rawPoster = pickPosterForTitle(title, posters);
            const pic = wrapPoster(rawPoster, meta.icon);

            this.rememberMeta(url, { title, pic });

            scored.push({
              score: scoreEntry(item, title, kw),
              url,
              pwd,
              vod: vodItem({
                id: encodeShortId(url, pwd),
                name: title,
                pic,
                remarks: remark,
              }),
            });
          }

          scored.sort((a, b) => b.score - a.score);
          return scored.slice(0, 150);
        };

        const rawQuark = normalizeBucket(merged.quark, 'quark');
        const verifiedQuark = await this.filterAliveQuarkTop(rawQuark, 18);
        const rawBaidu = normalizeBucket(merged.baidu, 'baidu');

        const data = {
          quark: verifiedQuark.map((x) => x.vod),
          baidu: rawBaidu.map((x) => x.vod),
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
        const both = await panSouClient.searchBoth(tid, getLocalOrigin(req));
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
        const remembered = panSouClient.getRememberedMeta(payload.url);
        const title = payload.name || remembered?.title || `${meta.tag}资源`;
        const pic = remembered?.pic || meta.icon;
        return panManager.resolveDetail({
          id: rawId,
          name: title,
          pic,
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
        const both = await panSouClient.searchBoth(wd, getLocalOrigin(req));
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
