import { httpClient, request } from '../core/http.js';
import {
  detailResult,
  homeResult,
  listResult,
  playResult,
  toPositiveInt,
  vodItem,
} from '../core/protocol.js';
import { STORE_KEYS } from '../core/storage.js';
import { isVideoFile } from './pan/utils.js';

const DEFAULT_PANSOU_URL = 'http://10.10.10.80:8080';
const DEFAULT_VERIFY_MODE = 'fast';
const VALID_VERIFY_MODES = new Set(['fast', 'deep', 'off']);

const PANSOU_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DOUBAN_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const QUARK_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch';
const BAIDU_SITE = 'https://pan.baidu.com';
const BAIDU_APP_UA =
  'netdisk;11.10.4;22081212C;android-android;13;JSbridge4.4.0;jointBridge;1.1.0;';

const PAGE_SIZE = 12;
const CACHE_TTL_MS = 3 * 60 * 1000;
const POSTER_TTL_MS = 30 * 60 * 1000;
const ALIVE_TTL_MS = 30 * 60 * 1000;
const UNKNOWN_TTL_MS = 45 * 1000;
const MAX_ALIVE_CACHE = 2000;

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

export function normalizeVerifyMode(mode, fallback = DEFAULT_VERIFY_MODE) {
  const m = String(mode || '').trim().toLowerCase();
  return VALID_VERIFY_MODES.has(m) ? m : fallback;
}

function setCookieKey(cookieStr, key, val) {
  if (!val) return String(cookieStr || '');
  const parts = [];
  for (const seg of String(cookieStr || '').replace(/; /g, ';').split(';')) {
    const idx = seg.indexOf('=');
    if (idx <= 0) continue;
    const k = seg.slice(0, idx).trim();
    const v = seg.slice(idx + 1).trim();
    if (k !== key && v) parts.push(`${k}=${v}`);
  }
  parts.push(`${key}=${val}`);
  return parts.join('; ');
}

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

const NON_VIDEO_EXT_RE =
  /\.(?:epub|mobi|azw3?|pdf|docx?|xlsx?|pptx?|txt|apk|exe|dmg|ipa|pkg|msi|zip|rar|7z|tar|gz|iso|mp3|flac|wav|ape|m4a|jpg|jpeg|png|webp|gif)(?:\b|$)/i;
const EBOOK_TITLE_EXT_RE =
  /\.(?:epub|mobi|azw3?|pdf|docx?|xlsx?|pptx?|apk|exe|dmg|ipa|pkg|msi)(?:\b|$)/i;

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

function parseQuarkShare(url, fallbackPwd = '') {
  const str = String(url || '').trim();
  const m = str.match(/pan\.quark\.cn\/s\/([a-zA-Z0-9]+)/i);
  if (!m) return null;
  let pwd = String(fallbackPwd || '').trim();
  if (!pwd) {
    const pm = str.match(/[?&](?:pwd|passcode)=([a-zA-Z0-9]+)/i);
    if (pm) pwd = pm[1];
  }
  return { pwdId: m[1], pwd };
}

function parseBaiduShare(url, fallbackPwd = '') {
  const str = String(url || '').trim();
  const m = str.match(/(?:pan|yun)\.baidu\.com\/s\/([a-zA-Z0-9_-]+)/i);
  if (!m) return null;
  const rawCode = m[1];
  const surl = rawCode.startsWith('1') ? rawCode.slice(1) : rawCode;
  let pwd = String(fallbackPwd || '').trim();
  if (!pwd) {
    const pm = str.match(/[?&](?:pwd|passcode)=([a-zA-Z0-9]+)/i);
    if (pm) pwd = pm[1];
  }
  return { surl, pwd };
}

/**
 * 共享 PanSou 客户端：
 * - 并发合并搜索请求 + 豆瓣高清海报自动匹配（走本地 /imageProxy 防盗链）
 * - 夸克 + 百度双盘按页懒验活（每页 12 条，支持 fast / deep / off 切换，30 分钟单链缓存）
 */
export class PanSouClient {
  constructor({
    db,
    panManager,
    defaultBaseUrl = DEFAULT_PANSOU_URL,
    defaultVerifyMode = DEFAULT_VERIFY_MODE,
  } = {}) {
    this.db = db;
    this.panManager = panManager;
    this.defaultBaseUrl = defaultBaseUrl || DEFAULT_PANSOU_URL;
    this.defaultVerifyMode = normalizeVerifyMode(defaultVerifyMode, DEFAULT_VERIFY_MODE);
    this.rawCache = new Map();
    this.inFlight = new Map();
    this.pageStates = new Map();
    this.pageLocks = new Map();
    this.posterCache = new Map();
    this.aliveCache = new Map();
    this.metaMap = new Map();
    this.lastError = '';
  }

  clearSearchCache() {
    this.rawCache.clear();
    this.pageStates.clear();
  }

  getCachedAlive(key) {
    const item = this.aliveCache.get(key);
    if (!item) return null;
    if (item.expiresAt <= Date.now()) {
      this.aliveCache.delete(key);
      return null;
    }
    return item.state;
  }

  setCachedAlive(key, state) {
    const ttl = state === 'unknown' ? UNKNOWN_TTL_MS : ALIVE_TTL_MS;
    this.aliveCache.set(key, { state, expiresAt: Date.now() + ttl });
    if (this.aliveCache.size > MAX_ALIVE_CACHE) {
      const oldest = this.aliveCache.keys().next().value;
      if (oldest) this.aliveCache.delete(oldest);
    }
  }

  async getSettings() {
    const custom = await this.db?.get?.(STORE_KEYS.SEARCH_SITES, null);
    const pansouUrl =
      this.normalizeBaseUrl(custom?.pansouUrl || this.defaultBaseUrl || DEFAULT_PANSOU_URL) ||
      DEFAULT_PANSOU_URL;
    const verifyMode = normalizeVerifyMode(custom?.verifyMode, this.defaultVerifyMode);
    return { pansouUrl, verifyMode };
  }

  async getBaseUrl() {
    const { pansouUrl } = await this.getSettings();
    return pansouUrl;
  }

  async getVerifyMode() {
    if (process.env.PANSOU_SKIP_ALIVE_CHECK === '1') return 'off';
    const { verifyMode } = await this.getSettings();
    return verifyMode;
  }

  async getOptionalCookie(provider) {
    try {
      const driver = this.panManager?.[provider];
      if (!driver?.getOptions) return '';
      const opts = await driver.getOptions();
      return String(opts?.cookie || '').trim();
    } catch {
      return '';
    }
  }

  /**
   * 夸克单条验活：
   * - fast: 验证 sharepage/token 返回 stoken
   * - deep: 额外检查根目录（及最多 2 个一级子目录）是否含视频或有效子目录，过滤纯压缩包/广告图/空分享
   */
  async verifyQuarkEntry(entry, mode, cookie = '') {
    const parsed = parseQuarkShare(entry.url, entry.pwd);
    if (!parsed) return 'dead';

    const cacheKey = `quark:${mode}:${parsed.pwdId}:${parsed.pwd}`;
    const cached = this.getCachedAlive(cacheKey);
    if (cached) return cached;

    const headers = {
      'Content-Type': 'application/json',
      Referer: 'https://pan.quark.cn/',
      Origin: 'https://pan.quark.cn',
      'User-Agent': QUARK_UA,
      ...(cookie ? { Cookie: cookie } : {}),
    };

    try {
      const tokenRes = await httpClient.post(
        'https://drive.quark.cn/1/clouddrive/share/sharepage/token?pr=ucpro&fr=pc',
        { pwd_id: parsed.pwdId, passcode: parsed.pwd || '' },
        { headers, timeout: 2500, validateStatus: () => true },
      );

      if (tokenRes.status === 429 || tokenRes.status >= 500) {
        this.setCachedAlive(cacheKey, 'unknown');
        return 'unknown';
      }

      const stoken = tokenRes.status === 200 && tokenRes.data?.status === 200 ? tokenRes.data?.data?.stoken : '';
      if (!stoken) {
        this.setCachedAlive(cacheKey, 'dead');
        return 'dead';
      }

      const shareTitle = String(tokenRes.data?.data?.title || '').trim();
      if (shareTitle && NON_VIDEO_EXT_RE.test(shareTitle)) {
        // 分享本身就是单个电子书/压缩包/图片/音频/安装包，快速模式零额外请求直接过滤
        this.setCachedAlive(cacheKey, 'dead');
        return 'dead';
      }

      if (mode !== 'deep') {
        this.setCachedAlive(cacheKey, 'alive');
        return 'alive';
      }

      // 深度验活：检查根目录与最多 2 个一级子目录
      const fetchDetailList = async (pdirFid, size) => {
        const res = await httpClient.get(
          'https://drive.quark.cn/1/clouddrive/share/sharepage/detail',
          {
            params: {
              pr: 'ucpro',
              fr: 'pc',
              pwd_id: parsed.pwdId,
              stoken,
              pdir_fid: pdirFid,
              force: 0,
              _page: 1,
              _size: size,
              _sort: 'file_type:asc,file_name:asc',
            },
            headers,
            timeout: 2800,
            validateStatus: () => true,
          },
        );
        if (res.status === 429 || res.status >= 500) return { rateLimited: true, list: [] };
        return { rateLimited: false, list: Array.isArray(res.data?.data?.list) ? res.data.data.list : [] };
      };

      const root = await fetchDetailList('0', 50);
      if (root.rateLimited) {
        this.setCachedAlive(cacheKey, 'unknown');
        return 'unknown';
      }
      if (root.list.length === 0) {
        this.setCachedAlive(cacheKey, 'dead');
        return 'dead';
      }
      if (root.list.some((it) => !it.dir && (Number(it.category) === 1 || isVideoFile(it.file_name)))) {
        this.setCachedAlive(cacheKey, 'alive');
        return 'alive';
      }

      const dirs = root.list.filter((it) => it.dir).slice(0, 2);
      if (dirs.length === 0) {
        // 根目录既无视频也无目录（纯压缩包/图片/文档）
        this.setCachedAlive(cacheKey, 'dead');
        return 'dead';
      }

      for (const dir of dirs) {
        const sub = await fetchDetailList(dir.fid, 30);
        if (sub.rateLimited) {
          this.setCachedAlive(cacheKey, 'unknown');
          return 'unknown';
        }
        if (sub.list.some((it) => it.dir || Number(it.category) === 1 || isVideoFile(it.file_name))) {
          this.setCachedAlive(cacheKey, 'alive');
          return 'alive';
        }
      }

      this.setCachedAlive(cacheKey, 'dead');
      return 'dead';
    } catch {
      this.setCachedAlive(cacheKey, 'unknown');
      return 'unknown';
    }
  }

  /**
   * 百度单条验活：
   * - fast: 有提取码先 share/verify，再调 share/list?root=1，校验 errno===0、非空且非纯杂项文件
   * - deep: 若根目录仅有文件夹，额外抽查最多 2 个一级子目录确认含视频或子目录
   */
  async verifyBaiduEntry(entry, mode, baseCookie = '') {
    const parsed = parseBaiduShare(entry.url, entry.pwd);
    if (!parsed) return 'dead';

    const cacheKey = `baidu:${mode}:${parsed.surl}:${parsed.pwd}`;
    const cached = this.getCachedAlive(cacheKey);
    if (cached) return cached;

    let cookie = baseCookie;
    const makeHeaders = (extra = {}) => ({
      Origin: BAIDU_SITE,
      Referer: `${BAIDU_SITE}/`,
      'User-Agent': BAIDU_APP_UA,
      Accept: 'application/json, text/plain, */*',
      ...(cookie ? { Cookie: cookie } : {}),
      ...extra,
    });

    try {
      if (parsed.pwd) {
        const verifyUrl = `${BAIDU_SITE}/share/verify?surl=${encodeURIComponent(parsed.surl)}&t=${Date.now()}&channel=chunlei&web=1&app_id=250528&clienttype=0`;
        const verifyRes = await httpClient.post(
          verifyUrl,
          new URLSearchParams({ pwd: parsed.pwd }).toString(),
          {
            headers: makeHeaders({
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              Referer: `${BAIDU_SITE}/share/init?surl=${encodeURIComponent(parsed.surl)}`,
            }),
            timeout: 2800,
            validateStatus: () => true,
          },
        );
        if (verifyRes.status === 429 || verifyRes.status >= 500) {
          this.setCachedAlive(cacheKey, 'unknown');
          return 'unknown';
        }
        const vErrno = Number(verifyRes.data?.errno ?? -1);
        if (vErrno === -62) {
          this.setCachedAlive(cacheKey, 'unknown');
          return 'unknown';
        }
        if (vErrno !== 0) {
          this.setCachedAlive(cacheKey, 'dead');
          return 'dead';
        }
        const randsk = String(verifyRes.data?.randsk || '');
        if (randsk) {
          const safeRandsk = randsk.includes('%') ? randsk : encodeURIComponent(randsk);
          cookie = setCookieKey(cookie, 'BDCLND', safeRandsk);
        }
      }

      const rootUrl = `${BAIDU_SITE}/share/list?desc=1&showempty=0&page=1&num=50&order=time&shorturl=${encodeURIComponent(parsed.surl)}&root=1`;
      const rootRes = await httpClient.get(rootUrl, {
        headers: makeHeaders(),
        timeout: 3000,
        validateStatus: () => true,
      });

      if (rootRes.status === 429 || rootRes.status >= 500) {
        this.setCachedAlive(cacheKey, 'unknown');
        return 'unknown';
      }

      const errno = Number(rootRes.data?.errno ?? -1);
      if (errno === -62) {
        this.setCachedAlive(cacheKey, 'unknown');
        return 'unknown';
      }
      if (errno !== 0) {
        this.setCachedAlive(cacheKey, 'dead');
        return 'dead';
      }

      const list = Array.isArray(rootRes.data?.list) ? rootRes.data.list : [];
      if (list.length === 0) {
        this.setCachedAlive(cacheKey, 'dead');
        return 'dead';
      }

      const hasRootVideo = list.some((it) => Number(it.isdir) !== 1 && isVideoFile(it.server_filename));
      if (hasRootVideo) {
        this.setCachedAlive(cacheKey, 'alive');
        return 'alive';
      }

      const dirs = list.filter((it) => Number(it.isdir) === 1);
      if (dirs.length === 0) {
        // 根目录既无视频也无文件夹（纯压缩包/文档/图片），快速模式下也可零额外请求直接过滤
        this.setCachedAlive(cacheKey, 'dead');
        return 'dead';
      }

      if (mode !== 'deep') {
        this.setCachedAlive(cacheKey, 'alive');
        return 'alive';
      }

      // 深度验活：抽查最多 2 个一级子目录
      const shareId = String(rootRes.data?.share_id || rootRes.data?.shareid || '');
      const uk = String(rootRes.data?.uk || '');
      if (!shareId || !uk) {
        this.setCachedAlive(cacheKey, 'alive');
        return 'alive';
      }

      for (const dir of dirs.slice(0, 2)) {
        const dirPath = String(dir.path || '');
        if (!dirPath) continue;
        const subUrl = `${BAIDU_SITE}/share/list?uk=${encodeURIComponent(uk)}&shareid=${encodeURIComponent(shareId)}&order=other&desc=1&showempty=0&page=1&num=50&dir=${encodeURIComponent(dirPath)}&t=${Date.now() * 1000}`;
        const subRes = await httpClient.get(subUrl, {
          headers: makeHeaders(),
          timeout: 3000,
          validateStatus: () => true,
        });
        if (subRes.status === 429 || subRes.status >= 500 || Number(subRes.data?.errno ?? -1) === -62) {
          this.setCachedAlive(cacheKey, 'unknown');
          return 'unknown';
        }
        const subList = Number(subRes.data?.errno ?? -1) === 0 && Array.isArray(subRes.data?.list)
          ? subRes.data.list
          : [];
        if (subList.some((it) => Number(it.isdir) === 1 || isVideoFile(it.server_filename))) {
          this.setCachedAlive(cacheKey, 'alive');
          return 'alive';
        }
      }

      this.setCachedAlive(cacheKey, 'dead');
      return 'dead';
    } catch {
      this.setCachedAlive(cacheKey, 'unknown');
      return 'unknown';
    }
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
      tgReachable: typeof d.tg?.reachable === 'boolean' ? d.tg.reachable : undefined,
    };
  }

  /**
   * 合并并发搜索 PanSou + 豆瓣高清海报，返回已排序去重的原始候选列表
   */
  async searchRawBoth(keyword, localOrigin = '') {
    const kw = String(keyword || '').trim();
    if (!kw) return { cacheKey: '', quark: [], baidu: [] };

    const base = await this.getBaseUrl();
    const cacheKey = `${base}||${kw.toLowerCase()}`;

    const cached = this.rawCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }

    if (this.inFlight.has(cacheKey)) {
      return this.inFlight.get(cacheKey);
    }

    const promise = (async () => {
      try {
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
            // 明显电子书/文档/安装包直接过滤（如 xxx.mobi / xxx.epub / xxx.pdf / xxx.apk）
            if (EBOOK_TITLE_EXT_RE.test(title)) continue;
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

        const data = {
          cacheKey,
          quark: normalizeBucket(merged.quark, 'quark'),
          baidu: normalizeBucket(merged.baidu, 'baidu'),
        };

        this.rawCache.set(cacheKey, { data, expiresAt: Date.now() + CACHE_TTL_MS });
        if (this.rawCache.size > 80) {
          const oldest = this.rawCache.keys().next().value;
          if (oldest) this.rawCache.delete(oldest);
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

  /**
   * 按页获取结果（每页 12 条）：
   * - off: 直接切片返回
   * - fast / deep: 按需分批并发验活，凑够本页有效条数立刻返回，严格剔除失效与超时链接
   */
  async getPage(provider, keyword, page = 1, localOrigin = '', overrideMode = '') {
    const safePage = Math.max(1, toPositiveInt(page, 1));
    const raw = await this.searchRawBoth(keyword, localOrigin);
    const candidates = raw[provider] || [];
    const mode = overrideMode
      ? normalizeVerifyMode(overrideMode, DEFAULT_VERIFY_MODE)
      : await this.getVerifyMode();

    if (candidates.length === 0) {
      return {
        mode,
        page: safePage,
        pagecount: 1,
        limit: PAGE_SIZE,
        total: 0,
        rawTotal: 0,
        scanned: 0,
        list: [],
      };
    }

    if (mode === 'off') {
      const start = (safePage - 1) * PAGE_SIZE;
      const slice = candidates.slice(start, start + PAGE_SIZE).map((x) => x.vod);
      return {
        mode,
        page: safePage,
        pagecount: Math.max(1, Math.ceil(candidates.length / PAGE_SIZE)),
        limit: PAGE_SIZE,
        total: candidates.length,
        rawTotal: candidates.length,
        scanned: candidates.length,
        list: slice,
      };
    }

    const stateKey = `${raw.cacheKey}||${provider}||${mode}`;
    const runWithLock = async () => {
      let state = this.pageStates.get(stateKey);
      if (!state || state.expiresAt <= Date.now()) {
        state = {
          cursor: 0,
          verified: [],
          expiresAt: Date.now() + CACHE_TTL_MS,
        };
        this.pageStates.set(stateKey, state);
        if (this.pageStates.size > 160) {
          const oldest = this.pageStates.keys().next().value;
          if (oldest) this.pageStates.delete(oldest);
        }
      }

      const need = safePage * PAGE_SIZE;
      const batchLimit = mode === 'deep' ? 6 : 8;
      const maxScanPerCall = mode === 'deep' ? 36 : 48;
      let scannedThisCall = 0;

      if (state.verified.length < need && state.cursor < candidates.length) {
        const cookie = await this.getOptionalCookie(provider);
        const checkOne =
          provider === 'quark'
            ? (entry) => this.verifyQuarkEntry(entry, mode, cookie)
            : (entry) => this.verifyBaiduEntry(entry, mode, cookie);

        while (
          state.verified.length < need &&
          state.cursor < candidates.length &&
          scannedThisCall < maxScanPerCall
        ) {
          const remainingNeed = need - state.verified.length;
          const dynamicSize = Math.min(
            batchLimit,
            maxScanPerCall - scannedThisCall,
            Math.max(4, Math.ceil(remainingNeed * 1.35)),
          );
          const batch = candidates.slice(state.cursor, state.cursor + dynamicSize);
          state.cursor += batch.length;
          scannedThisCall += batch.length;

          const states = await Promise.all(batch.map((entry) => checkOne(entry)));
          for (let i = 0; i < batch.length; i += 1) {
            // 严格只保留确认存活的条目，失效与超时全部丢弃
            if (states[i] === 'alive') {
              state.verified.push(batch[i]);
            }
          }
        }
      }

      const start = (safePage - 1) * PAGE_SIZE;
      const slice = state.verified.slice(start, start + PAGE_SIZE).map((x) => x.vod);
      const hasMoreCandidates = state.cursor < candidates.length;
      const verifiedPages = Math.max(1, Math.ceil(state.verified.length / PAGE_SIZE));
      const pagecount = hasMoreCandidates ? Math.max(verifiedPages, safePage + 1) : verifiedPages;
      const total = hasMoreCandidates
        ? Math.max(state.verified.length + PAGE_SIZE, safePage * PAGE_SIZE + 1)
        : state.verified.length;

      return {
        mode,
        page: safePage,
        pagecount,
        limit: PAGE_SIZE,
        total,
        rawTotal: candidates.length,
        scanned: state.cursor,
        list: slice,
      };
    };

    const prevLock = this.pageLocks.get(stateKey) || Promise.resolve();
    const task = prevLock.catch(() => {}).then(runWithLock);
    this.pageLocks.set(stateKey, task);
    try {
      return await task;
    } finally {
      if (this.pageLocks.get(stateKey) === task) {
        this.pageLocks.delete(stateKey);
      }
    }
  }

  /**
   * 面板测试用：并发获取夸克与百度第 1 页验活结果
   */
  async searchBoth(keyword, localOrigin = '') {
    const [quarkPage, baiduPage] = await Promise.all([
      this.getPage('quark', keyword, 1, localOrigin),
      this.getPage('baidu', keyword, 1, localOrigin),
    ]);
    return {
      mode: quarkPage.mode,
      quark: quarkPage.list,
      baidu: baiduPage.list,
      quarkRaw: quarkPage.rawTotal,
      baiduRaw: baiduPage.rawTotal,
      quarkScanned: quarkPage.scanned,
      baiduScanned: baiduPage.scanned,
    };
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
        const res = await panSouClient.getPage(provider, tid, page, getLocalOrigin(req));
        return listResult({
          page: res.page,
          pagecount: res.pagecount,
          limit: res.limit,
          total: res.total,
          list: res.list,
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
        const res = await panSouClient.getPage(provider, wd, page, getLocalOrigin(req));
        return listResult({
          page: res.page,
          pagecount: res.pagecount,
          limit: res.limit,
          total: res.total,
          list: res.list,
        });
      } catch {
        return listResult({ page, pagecount: 1, list: [] });
      }
    },
  };
}
