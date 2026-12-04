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

const DEFAULT_PANSOU_BASE = 'http://47.242.197.251:8085';
const PANSOU_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PAGE_SIZE = 30;
const CACHE_TTL_MS = 3 * 60 * 1000;

const QUARK_ICON = 'https://pan.quark.cn/favicon.ico';
const BAIDU_ICON = 'https://pan.baidu.com/m-static/base/static/images/favicon.ico';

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

function scoreEntry(entry, keyword) {
  const note = String(entry.note || '').toLowerCase();
  const kw = String(keyword || '').toLowerCase().trim();
  let score = 0;
  if (kw && note.includes(kw)) score += 40;
  if (/4k|2160p|hdr|杜比|remux|原盘/i.test(note)) score += 20;
  if (/1080p|高码|合集|全集/i.test(note)) score += 8;
  const ts = Date.parse(entry.datetime || '');
  if (Number.isFinite(ts) && ts > Date.parse('2020-01-01')) {
    score += Math.min(25, Math.floor((ts - Date.parse('2020-01-01')) / (30 * 86400 * 1000)));
  }
  return score;
}

/**
 * 全网夸克 & 百度网盘聚合搜索站点（兼容标准开源 PanSou REST API，支持多节点回退）
 */
export function createPanSouSpider({ db, panManager, defaultBaseUrl = DEFAULT_PANSOU_BASE } = {}) {
  const searchCache = new Map();

  async function getBaseUrls() {
    const custom = await db?.get?.(STORE_KEYS.SEARCH_SITES, null);
    const raw = String(custom?.pansouUrl || defaultBaseUrl || DEFAULT_PANSOU_BASE).trim();
    const list = raw
      .split(/[\r\n,]+/)
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter((s) => /^https?:\/\//i.test(s));
    return list.length > 0 ? list : [DEFAULT_PANSOU_BASE];
  }

  async function fetchFromNode(base, kw) {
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
      timeout: 15000,
      responseType: 'json',
    });
    return res.data?.data?.merged_by_type || res.data?.merged_by_type || {};
  }

  async function queryPansou(keyword) {
    const kw = String(keyword || '').trim();
    if (!kw) return [];

    const cached = searchCache.get(kw);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.items;
    }

    const bases = await getBaseUrls();
    let merged = null;
    for (const base of bases) {
      try {
        merged = await fetchFromNode(base, kw);
        if (merged && (Array.isArray(merged.quark) || Array.isArray(merged.baidu))) {
          break;
        }
      } catch {
        // 自动切换下一个备用节点
      }
    }

    if (!merged) return [];

    const combined = [];
    const seenUrls = new Set();

    const collect = (arr, provider, tag, icon) => {
      for (const item of Array.isArray(arr) ? arr : []) {
        const url = String(item?.url || '').trim();
        if (!url || seenUrls.has(url)) continue;
        if (!panManager.findDriverByUrl(url)) continue;
        seenUrls.add(url);
        const note = String(item.note || '').trim() || `${kw} (${tag})`;
        const pwd = String(item.password || '').trim();
        combined.push({
          provider,
          tag,
          icon,
          url,
          pwd,
          note,
          datetime: item.datetime || '',
          score: scoreEntry(item, kw),
        });
      }
    };

    // 仅保留用户有会员的夸克网盘与百度网盘
    collect(merged.quark, 'quark', '夸克', QUARK_ICON);
    collect(merged.baidu, 'baidu', '百度', BAIDU_ICON);

    combined.sort((a, b) => b.score - a.score);

    const quarks = combined.filter((x) => x.provider === 'quark').slice(0, 120);
    const baidus = combined.filter((x) => x.provider === 'baidu').slice(0, 80);
    const mixed = [];
    let qi = 0;
    let bi = 0;
    while (qi < quarks.length || bi < baidus.length) {
      for (let k = 0; k < 2 && qi < quarks.length; k += 1) mixed.push(quarks[qi++]);
      if (bi < baidus.length) mixed.push(baidus[bi++]);
    }

    const vodItems = mixed.map((entry) =>
      vodItem({
        id: encodeItemId({
          url: entry.url,
          pwd: entry.pwd,
          name: entry.note,
          tag: entry.tag,
        }),
        name: `[${entry.tag}] ${entry.note}`,
        pic: entry.icon,
        remarks: entry.tag,
      }),
    );

    searchCache.set(kw, { items: vodItems, expiresAt: Date.now() + CACHE_TTL_MS });
    if (searchCache.size > 60) {
      const oldest = searchCache.keys().next().value;
      if (oldest) searchCache.delete(oldest);
    }
    return vodItems;
  }

  return {
    meta: {
      key: 'pansou',
      name: '盘搜|夸克百度',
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
        const all = await queryPansou(tid);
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
          name: payload.name || '网盘资源',
          desc: `来源：全网盘搜（${payload.tag || '网盘'}）\n链接：${payload.url}`,
          shares: [{ url: payload.url, pwd: payload.pwd || '' }],
        });
      }

      if (panManager.canResolve(rawId)) {
        return panManager.resolveDetail({
          id: rawId,
          name: '网盘资源',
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
        const all = await queryPansou(wd);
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
