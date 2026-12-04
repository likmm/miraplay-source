import { getText } from '../core/http.js';
import {
  detailResult,
  homeResult,
  listResult,
  playResult,
  toPositiveInt,
  vodItem,
} from '../core/protocol.js';
import { STORE_KEYS } from '../core/storage.js';

const DEFAULT_LABI_BASE = 'https://www.mmpanpan.site';
const LABI_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

const LABI_CLASSES = [
  { type_id: '1', type_name: '电影' },
  { type_id: '2', type_name: '剧集' },
  { type_id: '3', type_name: '动漫' },
  { type_id: '4', type_name: '综艺' },
  { type_id: '24', type_name: '臻彩4K' },
  { type_id: '5', type_name: '短剧' },
];

const QUARK_BAIDU_RE =
  /https?:\/\/(?:pan\.quark\.cn|(?:pan|yun)\.baidu\.com)\/s\/[a-zA-Z0-9_-]+(?:\?[a-zA-Z0-9_=&%-]+)?/gi;

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

function absUrl(base, raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith('//')) return `https:${s}`;
  return `${base.replace(/\/+$/, '')}${s.startsWith('/') ? '' : '/'}${s}`;
}

/**
 * 从 MacCMS / 蜡笔风格 HTML 中提取影视卡片列表（零外部 HTML 解析依赖）
 */
function parseVodCards(html, baseUrl) {
  const list = [];
  const seen = new Set();

  // 匹配包含 /vod/detail/id/1234.html 的 <a> 或卡片块
  const linkRe = /<a[^>]+href="([^"]*\/vod\/detail\/id\/(\d+)\.html)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = linkRe.exec(html)) !== null) {
    const href = m[1];
    const id = m[2];
    const fullTag = m[0];
    const inner = m[3] || '';
    if (seen.has(id)) continue;

    // 尝试提取标题（去掉模板自带的「立刻播放」前缀）
    const titleAttr =
      fullTag.match(/\btitle="([^"]+)"/i)?.[1] ||
      inner.match(/\balt="([^"]+)"/i)?.[1] ||
      inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const name = decodeHtmlEntities(titleAttr).replace(/^(?:立刻播放|立即播放|播放)/, '').trim();
    if (!name || name.length > 100 || /^(查看详情|详情)$/.test(name)) continue;

    // 在当前标签附近窗口内寻找封面图和备注
    const winStart = Math.max(0, m.index - 200);
    const winEnd = Math.min(html.length, m.index + fullTag.length + 700);
    const windowHtml = html.slice(winStart, winEnd);

    const picRaw =
      windowHtml.match(/\bdata-original="([^"]+)"/i)?.[1] ||
      windowHtml.match(/\bdata-src="([^"]+)"/i)?.[1] ||
      windowHtml.match(/<img[^>]+src="([^"]+)"/i)?.[1] ||
      '';
    const remarksRaw =
      windowHtml.match(/class="[^"]*(?:video-serial|module-item-note|pic-text|remarks|note)[^"]*"[^>]*>([^<]+)</i)?.[1] ||
      '';

    seen.add(id);
    list.push(
      vodItem({
        id: href,
        name,
        pic: absUrl(baseUrl, picRaw),
        remarks: decodeHtmlEntities(remarksRaw),
      }),
    );
  }
  return list;
}

/**
 * 蜡笔 4K 网盘影视站（支持分类浏览 + 搜索 + 详情页提取夸克/百度网盘 4K 资源直接播放）
 */
export function createLabi4kSpider({ db, panManager, defaultBaseUrl = DEFAULT_LABI_BASE } = {}) {
  async function getBaseUrl() {
    const custom = await db?.get?.(STORE_KEYS.SEARCH_SITES, null);
    const url = String(custom?.labiUrl || defaultBaseUrl || DEFAULT_LABI_BASE)
      .trim()
      .replace(/\/+$/, '');
    return url || DEFAULT_LABI_BASE;
  }

  async function fetchHtml(url) {
    return getText(url, {
      headers: {
        'User-Agent': LABI_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      timeout: 15000,
    });
  }

  return {
    meta: {
      key: 'labi4k',
      name: '蜡笔|4K',
      type: 3,
      searchable: 1,
      quickSearch: 1,
      filterable: 0,
    },

    async init() {
      return {};
    },

    async home() {
      let list = [];
      try {
        const base = await getBaseUrl();
        const html = await fetchHtml(`${base}/`);
        list = parseVodCards(html, base).slice(0, 30);
      } catch {
        // 首页拉取失败仍返回分类
      }
      return homeResult(LABI_CLASSES, {}, list);
    },

    async category(req) {
      const body = req.body || {};
      const tid = String(body.id || '1').trim();
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));
      try {
        const base = await getBaseUrl();
        const url = `${base}/index.php/vod/show/id/${encodeURIComponent(tid)}/page/${page}.html`;
        const html = await fetchHtml(url);
        const list = parseVodCards(html, base);
        return listResult({
          page,
          pagecount: list.length >= 16 ? page + 1 : page,
          limit: list.length,
          list,
        });
      } catch {
        return listResult({ page, pagecount: 1, list: [] });
      }
    },

    async detail(req) {
      const ids = Array.isArray(req.body?.id) ? req.body.id : [req.body?.id];
      const target = String(ids[0] || '').trim();
      if (!target) return detailResult([]);

      const base = await getBaseUrl();
      const detailUrl = absUrl(base, target);
      const html = await fetchHtml(detailUrl);

      const title = decodeHtmlEntities(
        html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]?.replace(/<[^>]+>/g, '') ||
          html.match(/<title>([^<]+)<\/title>/i)?.[1]?.split(/[-_]/)[0] ||
          '4K 网盘影视',
      );
      const picRaw =
        html.match(/class="[^"]*module-item-pic[^"]*"[\s\S]{0,300}?(?:data-original|data-src|src)="([^"]+)"/i)?.[1] ||
        '';
      const descRaw =
        html.match(/class="[^"]*(?:module-info-introduction-content|video-info-content)[^"]*"[^>]*>([\s\S]*?)<\/div>/i)?.[1] ||
        '';
      const desc = decodeHtmlEntities(descRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));

      // 提取详情页中所有夸克和百度网盘分享链接（去重）
      const decodedHtml = html.replace(/\\\//g, '/');
      const rawMatches = decodedHtml.match(QUARK_BAIDU_RE) || [];
      const shareLinks = Array.from(
        new Set(rawMatches.map((u) => decodeHtmlEntities(u).replace(/[)"'<>\\]+$/, ''))),
      );

      if (shareLinks.length === 0) {
        return detailResult([
          {
            vod_id: target,
            vod_name: title,
            vod_pic: absUrl(base, picRaw),
            vod_content: `${desc}\n（该影片暂未收录夸克或百度网盘链接）`.trim(),
          },
        ]);
      }

      return panManager.resolveDetail({
        id: target,
        name: title,
        pic: absUrl(base, picRaw),
        desc,
        shares: shareLinks,
      });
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
        const base = await getBaseUrl();
        const url = `${base}/index.php/vod/search/page/${page}/wd/${encodeURIComponent(wd)}.html`;
        const html = await fetchHtml(url);
        const list = parseVodCards(html, base);
        return listResult({
          page,
          pagecount: list.length >= 10 ? page + 1 : page,
          limit: list.length,
          list,
        });
      } catch {
        return listResult({ page, pagecount: 1, list: [] });
      }
    },
  };
}
