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
import { defaultPanShares } from '../config/pan-shares.js';

function normalizeShareItem(item = {}, index = 0) {
  return {
    id: String(item.id || `pan_${index + 1}`).trim(),
    name: String(item.name || '未命名网盘资源').trim(),
    category: String(item.category || '默认收藏').trim() || '默认收藏',
    url: String(item.url || '').trim(),
    pwd: String(item.pwd || '').trim(),
    pic: String(item.pic || '').trim(),
    remarks: String(item.remarks || '').trim(),
    desc: String(item.desc || '').trim(),
  };
}

/**
 * 个人网盘片单站点（type: 3）
 * 聚合 src/config/pan-shares.js 与 /website 中维护的网盘分享合集
 */
export function createPanListSpider({ db, panManager } = {}) {
  async function listShares() {
    const stored = await db?.get?.(STORE_KEYS.PAN_SHARES, null);
    const source = Array.isArray(stored) ? stored : defaultPanShares;
    return source
      .map((item, idx) => normalizeShareItem(item, idx))
      .filter((item) => Boolean(item.url));
  }

  return {
    meta: {
      key: 'panlist',
      name: '我的网盘片单',
      type: 3,
      searchable: 1,
      quickSearch: 1,
      filterable: 0,
    },

    listShares,

    async init() {
      return {};
    },

    async home() {
      const shares = await listShares();
      const categories = Array.from(new Set(shares.map((s) => s.category)));
      const classes = [
        { type_id: '__all__', type_name: '全部收藏' },
        ...categories.map((cat) => ({ type_id: cat, type_name: cat })),
      ];
      return homeResult(classes, {});
    },

    async category(req) {
      const body = req.body || {};
      const tid = String(body.id ?? '__all__').trim();
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));
      const shares = await listShares();

      const filtered =
        tid === '__all__' || !tid
          ? shares
          : shares.filter((item) => item.category === tid);

      if (filtered.length === 0) {
        return listResult({
          page,
          pagecount: 1,
          limit: 1,
          total: 1,
          list: [
            vodItem({
              id: '__empty__',
              name: '暂无网盘片单（请在 /website 或 pan-shares.js 添加）',
              remarks: '去添加',
            }),
          ],
        });
      }

      const list = filtered.map((item) =>
        vodItem({
          id: item.id,
          name: item.name,
          pic: item.pic,
          remarks: item.remarks || item.category,
          typeName: item.category,
        }),
      );

      return listResult({
        page,
        pagecount: 1,
        limit: list.length,
        total: list.length,
        list,
      });
    },

    async detail(req) {
      const ids = Array.isArray(req.body?.id) ? req.body.id : [req.body?.id];
      const targetId = String(ids[0] || '').trim();
      if (!targetId) return detailResult([]);

      if (targetId === '__empty__') {
        return detailResult([
          vodDetail({
            id: targetId,
            name: '暂无网盘片单',
            content:
              '打开 /website 管理面板 -> 网盘与片单，填写网盘 Cookie/Token 并添加夸克、UC 或阿里云盘分享链接即可开始观看。',
          }),
        ]);
      }

      const shares = await listShares();
      const found = shares.find((s) => s.id === targetId);
      if (!found) return detailResult([]);

      return panManager.resolveDetail({
        id: found.id,
        name: found.name,
        pic: found.pic,
        desc: found.desc,
        shares: [{ url: found.url, pwd: found.pwd }],
      });
    },

    async play(req) {
      const id = String(req.body?.id || '').trim();
      if (!id) return playResult({ parse: 0, url: '' });
      return panManager.resolvePlay(id);
    },

    async search(req) {
      const body = req.body || {};
      const wd = String(body.wd ?? body.key ?? '').trim().toLowerCase();
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));
      if (!wd) return listResult({ page, pagecount: 1, list: [] });

      const shares = await listShares();
      const list = shares
        .filter(
          (item) =>
            item.name.toLowerCase().includes(wd) ||
            item.category.toLowerCase().includes(wd) ||
            item.desc.toLowerCase().includes(wd),
        )
        .map((item) =>
          vodItem({
            id: item.id,
            name: item.name,
            pic: item.pic,
            remarks: item.remarks || item.category,
          }),
        );

      return listResult({
        page,
        pagecount: 1,
        limit: list.length,
        total: list.length,
        list,
      });
    },
  };
}
