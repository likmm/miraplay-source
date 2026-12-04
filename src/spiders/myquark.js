import {
  detailResult,
  homeResult,
  listResult,
  playEpisode,
  playResult,
  playSource,
  toPositiveInt,
  vodDetail,
  vodItem,
} from '../core/protocol.js';
import { encodePanPlayId } from './pan/manager.js';

const DIR_PREFIX = 'dir:';
const FILE_PREFIX = 'file:';

/**
 * 「我的夸克网盘」个人网盘浏览站点（直接看自己夸克网盘里存的影视文件）
 */
export function createMyQuarkSpider({ panManager } = {}) {
  const quark = panManager.quark;

  async function getRootFid() {
    const creds = await panManager.getCredentials();
    return String(creds?.quark?.rootFid || '0').trim() || '0';
  }

  return {
    meta: {
      key: 'myquark',
      name: '我的夸克网盘',
      type: 3,
      searchable: 1,
      quickSearch: 1,
      filterable: 0,
    },

    async init() {
      return {};
    },

    async home() {
      const rootFid = await getRootFid();
      const classes = [{ type_id: rootFid, type_name: '网盘根目录' }];

      try {
        const { items } = await quark.listMyFiles(rootFid, 1, 50);
        for (const item of items) {
          if (item.dir && !item.name.startsWith('.')) {
            classes.push({ type_id: item.fid, type_name: item.name });
          }
        }
      } catch {
        // 未填写 Cookie 时保持默认分类
      }

      return homeResult(classes, {});
    },

    async category(req) {
      const body = req.body || {};
      const rootFid = await getRootFid();
      const fid = String(body.id || rootFid).trim() || rootFid;
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));

      try {
        const { items, total } = await quark.listMyFiles(fid, page, 100);
        const list = items.map((item) => {
          if (item.dir) {
            return vodItem({
              id: `${DIR_PREFIX}${item.fid}::${item.name}`,
              name: `📁 ${item.name}`,
              pic: item.pic,
              remarks: '文件夹',
            });
          }
          const payload = {
            provider: 'quark',
            mode: 'personal',
            fid: item.fid,
            rawName: item.name,
          };
          return vodItem({
            id: `${FILE_PREFIX}${encodePanPlayId(payload)}::${item.name}`,
            name: item.name,
            pic: item.pic,
            remarks: item.sizeText || '视频',
          });
        });

        return listResult({
          page,
          pagecount: Math.max(1, Math.ceil(total / 100)),
          limit: list.length,
          total,
          list,
        });
      } catch (err) {
        return listResult({
          page: 1,
          pagecount: 1,
          list: [
            vodItem({
              id: '__tip__',
              name: err?.message || '请先在 /website 填写夸克网盘 Cookie',
              remarks: '需要配置',
            }),
          ],
        });
      }
    },

    async detail(req) {
      const ids = Array.isArray(req.body?.id) ? req.body.id : [req.body?.id];
      const rawId = String(ids[0] || '').trim();
      if (!rawId) return detailResult([]);

      if (rawId === '__tip__') {
        return detailResult([
          vodDetail({
            id: rawId,
            name: '请配置夸克网盘 Cookie',
            content: '打开管理后台 /website -> 账号凭证，填写夸克网盘 Cookie 并保存即可浏览播放。',
          }),
        ]);
      }

      if (rawId.startsWith(DIR_PREFIX)) {
        const rest = rawId.slice(DIR_PREFIX.length);
        const splitIdx = rest.indexOf('::');
        const fid = splitIdx >= 0 ? rest.slice(0, splitIdx) : rest;
        const name = splitIdx >= 0 ? rest.slice(splitIdx + 2) : '夸克文件夹';
        const videos = await quark.listMyFolderVideos(fid);
        const episodes = videos.map((v) => playEpisode(v.name, encodePanPlayId(v)));
        return detailResult([
          vodDetail({
            id: rawId,
            name,
            content: `夸克网盘文件夹：${name}（共找到 ${videos.length} 个视频文件）`,
            sources: episodes.length > 0 ? [playSource('夸克网盘', episodes)] : [],
          }),
        ]);
      }

      if (rawId.startsWith(FILE_PREFIX)) {
        const rest = rawId.slice(FILE_PREFIX.length);
        const splitIdx = rest.indexOf('::');
        const playId = splitIdx >= 0 ? rest.slice(0, splitIdx) : rest;
        const name = splitIdx >= 0 ? rest.slice(splitIdx + 2) : '夸克视频';
        return detailResult([
          vodDetail({
            id: rawId,
            name,
            content: `夸克网盘个人视频：${name}`,
            sources: [playSource('夸克网盘', [playEpisode(name, playId)])],
          }),
        ]);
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
        const { items, total } = await quark.searchMyFiles(wd, page, 50);
        const list = items.map((item) => {
          if (item.dir) {
            return vodItem({
              id: `${DIR_PREFIX}${item.fid}::${item.name}`,
              name: `📁 ${item.name}`,
              pic: item.pic,
              remarks: '夸克文件夹',
            });
          }
          const payload = {
            provider: 'quark',
            mode: 'personal',
            fid: item.fid,
            rawName: item.name,
          };
          return vodItem({
            id: `${FILE_PREFIX}${encodePanPlayId(payload)}::${item.name}`,
            name: item.name,
            pic: item.pic,
            remarks: item.sizeText || '夸克视频',
          });
        });
        return listResult({
          page,
          pagecount: Math.max(1, Math.ceil(total / 50)),
          limit: list.length,
          total,
          list,
        });
      } catch {
        return listResult({ page, pagecount: 1, list: [] });
      }
    },
  };
}
