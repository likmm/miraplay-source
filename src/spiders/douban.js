import { request } from '../core/http.js';
import {
  homeResult,
  listResult,
  toPositiveInt,
  vodItem,
} from '../core/protocol.js';

const DOUBAN_HEADERS = {
  Referer: 'https://m.douban.com/movie/',
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
};

const DOUBAN_CLASSES = [
  { type_id: 'movie_showing', type_name: '影院热映' },
  { type_id: 'movie_hot_gaia', type_name: '热门电影' },
  { type_id: 'tv_hot', type_name: '热门剧集' },
  { type_id: 'tv_domestic', type_name: '国产剧' },
  { type_id: 'tv_american', type_name: '美剧' },
  { type_id: 'tv_japanese', type_name: '日剧' },
  { type_id: 'tv_korean', type_name: '韩剧' },
  { type_id: 'tv_animation', type_name: '热门动漫' },
  { type_id: 'show_hot', type_name: '热门综艺' },
  { type_id: 'movie_top250', type_name: '豆瓣Top250' },
];

async function fetchCollection(collectionId, start = 0, count = 20) {
  const url = `https://m.douban.com/rexxar/api/v2/subject_collection/${encodeURIComponent(collectionId)}/items?start=${start}&count=${count}`;
  const res = await request(url, {
    headers: DOUBAN_HEADERS,
    timeout: 12000,
    responseType: 'json',
  });
  return res.data || {};
}

function mapDoubanItems(items = []) {
  return items
    .filter((item) => item && item.title)
    .map((item) => {
      const score = item.rating?.value ? `★ ${Number(item.rating.value).toFixed(1)}` : '';
      const sub = item.episodes_info || item.card_subtitle?.split('/')?.[0]?.trim() || '';
      return vodItem({
        id: `msearch:${item.id || item.title}`,
        name: item.title,
        pic: item.cover?.url || item.pic?.normal || '',
        remarks: [score, sub].filter(Boolean).join(' · '),
      });
    });
}

/**
 * 豆瓣热播推荐首页（indexs: 1）
 * 点击任意影片会触发 MiraPlay 聚合搜索，自动从盘搜、蜡笔4K、B站等站点检索片源
 */
export function createDoubanSpider() {
  return {
    meta: {
      key: 'douban',
      name: '豆瓣|首页',
      type: 3,
      indexs: 1,
      searchable: 0,
      quickSearch: 0,
      filterable: 0,
    },

    async init() {
      return {};
    },

    async home() {
      let list = [];
      try {
        const data = await fetchCollection('movie_showing', 0, 20);
        list = mapDoubanItems(data.subject_collection_items || []);
      } catch {
        // 豆瓣超时不影响首页分类加载
      }
      return homeResult(DOUBAN_CLASSES, {}, list);
    },

    async category(req) {
      const body = req.body || {};
      const tid = String(body.id || 'movie_showing').trim();
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));
      const count = 20;
      const start = (page - 1) * count;

      try {
        const data = await fetchCollection(tid, start, count);
        const list = mapDoubanItems(data.subject_collection_items || []);
        const total = Number(data.total || 0);
        const pagecount = total > 0 ? Math.max(1, Math.ceil(total / count)) : (list.length < count ? page : page + 1);
        return listResult({ page, pagecount, limit: count, total, list });
      } catch {
        return listResult({ page, pagecount: 1, list: [] });
      }
    },

    async detail() {
      return {};
    },

    async play() {
      return {};
    },

    async search() {
      return listResult({ page: 1, pagecount: 1, list: [] });
    },
  };
}
