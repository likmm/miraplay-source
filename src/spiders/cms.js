import { getJson } from '../core/http.js';
import {
  detailResult,
  homeResult,
  listResult,
  playResult,
  toPositiveInt,
  vodDetail,
  vodItem,
} from '../core/protocol.js';
import { STORE_KEYS } from '../core/storage.js';
import { defaultCmsSites } from '../config/sites.js';

const DIRECT_VIDEO_RE = /\.(m3u8|mp4|mkv|flv|ts|mov|webm|mpd)(\?|$)/i;

function stripHtml(text) {
  return String(text ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildApiUrl(baseApi, params = {}) {
  const url = new URL(baseApi);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

function sanitizeSiteKey(key) {
  return String(key || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_');
}

export function normalizeCmsSite(site = {}) {
  const key = sanitizeSiteKey(site.key);
  return {
    key,
    name: String(site.name || key || '未命名采集站').trim(),
    api: String(site.api || '').trim(),
    enable: site.enable !== false,
    searchable: site.searchable === 0 ? 0 : 1,
    quickSearch: site.quickSearch === 0 ? 0 : 1,
    categories: Array.isArray(site.categories)
      ? site.categories.map((s) => String(s).trim()).filter(Boolean)
      : [],
    excludeCategories: Array.isArray(site.excludeCategories)
      ? site.excludeCategories.map((s) => String(s).trim()).filter(Boolean)
      : [],
    headers: site.headers && typeof site.headers === 'object' ? site.headers : {},
    playHeaders: site.playHeaders && typeof site.playHeaders === 'object' ? site.playHeaders : {},
    timeout: toPositiveInt(site.timeout, 12000) || 12000,
  };
}

/**
 * 标准 MacCMS / AppleCMS v10 JSON 采集站执行器
 */
export class CmsSpider {
  constructor(siteConfig) {
    this.site = normalizeCmsSite(siteConfig);
    this.meta = {
      key: `cms_${this.site.key}`,
      name: this.site.name,
      type: 3,
      searchable: this.site.searchable,
      quickSearch: this.site.quickSearch,
      filterable: 0,
    };
  }

  async fetchApi(params) {
    const url = buildApiUrl(this.site.api, params);
    return getJson(url, {
      headers: this.site.headers,
      timeout: this.site.timeout,
    });
  }

  async init() {
    return {};
  }

  async home() {
    const data = await this.fetchApi({ ac: 'list' });
    const rawClasses = Array.isArray(data?.class) ? data.class : [];

    const classes = rawClasses
      .map((c) => ({
        type_id: String(c.type_id ?? ''),
        type_name: String(c.type_name ?? '').trim(),
      }))
      .filter((c) => c.type_id && c.type_name)
      .filter((c) => {
        if (this.site.categories.length > 0) {
          return this.site.categories.includes(c.type_name);
        }
        if (this.site.excludeCategories.length > 0) {
          return !this.site.excludeCategories.some((kw) => c.type_name.includes(kw));
        }
        return true;
      });

    const list = Array.isArray(data?.list)
      ? data.list.map((item) =>
          vodItem({
            id: item.vod_id,
            name: item.vod_name,
            pic: item.vod_pic,
            remarks: item.vod_remarks || item.vod_time || '',
            typeName: item.type_name,
          }),
        )
      : undefined;

    return homeResult(classes, {}, list);
  }

  async category(req) {
    const body = req.body || {};
    const tid = String(body.id ?? body.t ?? '').trim();
    const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));

    let data;
    try {
      data = await this.fetchApi({ ac: 'detail', t: tid, pg: page });
    } catch {
      data = await this.fetchApi({ ac: 'videolist', t: tid, pg: page });
    }

    const list = Array.isArray(data?.list)
      ? data.list.map((item) =>
          vodItem({
            id: item.vod_id,
            name: item.vod_name,
            pic: item.vod_pic,
            remarks: item.vod_remarks || '',
            typeName: item.type_name,
          }),
        )
      : [];

    return listResult({
      page: data?.page ?? page,
      pagecount: data?.pagecount ?? 1,
      limit: data?.limit ?? list.length,
      total: data?.total ?? list.length,
      list,
    });
  }

  async detail(req) {
    const body = req.body || {};
    const ids = Array.isArray(body.id) ? body.id : [body.id ?? body.ids];
    const cleanIds = ids.map((id) => String(id ?? '').trim()).filter(Boolean);
    if (cleanIds.length === 0) return detailResult([]);

    const data = await this.fetchApi({ ac: 'detail', ids: cleanIds.join(',') });
    const rawList = Array.isArray(data?.list) ? data.list : [];

    const list = rawList.map((item) =>
      vodDetail({
        id: item.vod_id,
        name: item.vod_name,
        pic: item.vod_pic,
        year: item.vod_year,
        area: item.vod_area,
        actor: item.vod_actor,
        director: item.vod_director,
        remarks: item.vod_remarks,
        typeName: item.type_name,
        content: stripHtml(item.vod_content || item.vod_blurb || ''),
        vod_play_from: String(item.vod_play_from || '').trim(),
        vod_play_url: String(item.vod_play_url || '').trim(),
      }),
    );

    return detailResult(list);
  }

  async play(req) {
    const body = req.body || {};
    const url = String(body.id || '').trim();
    if (!url) return playResult({ parse: 0, url: '' });

    const isDirect = DIRECT_VIDEO_RE.test(url);
    const header =
      this.site.playHeaders && Object.keys(this.site.playHeaders).length > 0
        ? this.site.playHeaders
        : undefined;

    return playResult({
      parse: isDirect ? 0 : 1,
      url,
      header,
      format: url.toLowerCase().includes('.m3u8') ? 'application/vnd.apple.mpegurl' : undefined,
    });
  }

  async search(req) {
    const body = req.body || {};
    const wd = String(body.wd ?? body.key ?? '').trim();
    const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));
    if (!wd) return listResult({ page, pagecount: 1, list: [] });

    let data;
    try {
      data = await this.fetchApi({ ac: 'detail', wd, pg: page });
    } catch {
      data = await this.fetchApi({ ac: 'list', wd, pg: page });
    }

    const list = Array.isArray(data?.list)
      ? data.list.map((item) =>
          vodItem({
            id: item.vod_id,
            name: item.vod_name,
            pic: item.vod_pic,
            remarks: item.vod_remarks || '',
            typeName: item.type_name,
          }),
        )
      : [];

    return listResult({
      page: data?.page ?? page,
      pagecount: data?.pagecount ?? 1,
      limit: data?.limit ?? list.length,
      total: data?.total ?? list.length,
      list,
    });
  }
}

/**
 * 动态采集站管理器：
 * 合并代码静态配置 (src/config/sites.js) 与 /website 动态配置，修改后无需重启立即生效
 */
export class CmsManager {
  constructor(db) {
    this.db = db;
  }

  async listConfigs() {
    const stored = await this.db.get(STORE_KEYS.CMS_SITES, null);
    const source = Array.isArray(stored) ? stored : defaultCmsSites;
    const seen = new Set();
    const list = [];
    for (const raw of source) {
      const normalized = normalizeCmsSite(raw);
      if (!normalized.key || !normalized.api || seen.has(normalized.key)) continue;
      seen.add(normalized.key);
      list.push(normalized);
    }
    return list;
  }

  async saveConfigs(list = []) {
    const normalized = [];
    const seen = new Set();
    for (const raw of list) {
      const item = normalizeCmsSite(raw);
      if (!item.key || !item.api || seen.has(item.key)) continue;
      seen.add(item.key);
      normalized.push(item);
    }
    await this.db.set(STORE_KEYS.CMS_SITES, normalized);
    return normalized;
  }

  async resetConfigs() {
    await this.db.delete(STORE_KEYS.CMS_SITES);
    return this.listConfigs();
  }

  async getSpider(siteKey) {
    const cleanKey = String(siteKey || '').replace(/^cms_/, '');
    const list = await this.listConfigs();
    const found = list.find((s) => s.key === cleanKey);
    return found ? new CmsSpider(found) : null;
  }

  async getAllSpiders() {
    const list = await this.listConfigs();
    return list.map((cfg) => ({
      config: cfg,
      spider: new CmsSpider(cfg),
    }));
  }
}
