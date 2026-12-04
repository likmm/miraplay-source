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
 * 「我的百度网盘」个人网盘浏览站点（直接看自己百度网盘里存的影视文件）
 */
export function createMyBaiduSpider({ panManager } = {}) {
  const baidu = panManager.baidu;

  async function getRootPath() {
    const creds = await panManager.getCredentials();
    const root = String(creds?.baidu?.rootPath || '/').trim();
    return root.startsWith('/') ? root : `/${root}`;
  }

  return {
    meta: {
      key: 'mybaidu',
      name: '我的百度网盘',
      type: 3,
      searchable: 1,
      quickSearch: 1,
      filterable: 0,
    },

    async init() {
      return {};
    },

    async home() {
      const rootPath = await getRootPath();
      const classes = [{ type_id: rootPath, type_name: '网盘根目录' }];

      // 尝试将根目录一级文件夹直接映射为顶部分类 Tab，方便一键切换（如 电影 / 剧集 / 动漫）
      try {
        const { items } = await baidu.listMyFiles(rootPath, 1, 50);
        for (const item of items) {
          if (item.dir && !item.name.startsWith('.')) {
            classes.push({ type_id: item.path, type_name: item.name });
          }
        }
      } catch {
        // 未填写 Cookie 时保持基础分类，不报错中断
      }

      return homeResult(classes, {});
    },

    async category(req) {
      const body = req.body || {};
      const rootPath = await getRootPath();
      const dir = String(body.id || rootPath).trim() || rootPath;
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));

      try {
        const { items } = await baidu.listMyFiles(dir, page, 100);
        const list = items.map((item) => {
          if (item.dir) {
            return vodItem({
              id: `${DIR_PREFIX}${item.path}`,
              name: `📁 ${item.name}`,
              pic: item.pic,
              remarks: '文件夹',
            });
          }
          const payload = {
            provider: 'baidu',
            mode: 'personal',
            fsId: item.fsId,
            path: item.path,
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
          pagecount: items.length >= 100 ? page + 1 : page,
          limit: list.length,
          total: list.length,
          list,
        });
      } catch (err) {
        return listResult({
          page: 1,
          pagecount: 1,
          list: [
            vodItem({
              id: '__tip__',
              name: err?.message || '请先在 /website 填写百度网盘 Cookie',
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
            name: '请配置百度网盘 Cookie',
            content: '打开管理后台 /website -> 账号凭证，填写包含 BDUSS 的百度网盘 Cookie 并保存即可浏览播放。',
          }),
        ]);
      }

      if (rawId.startsWith(DIR_PREFIX)) {
        const dirPath = rawId.slice(DIR_PREFIX.length);
        const dirName = dirPath.split('/').filter(Boolean).pop() || dirPath;
        const videos = await baidu.listMyFolderVideos(dirPath);
        const episodes = videos.map((v) => playEpisode(v.name, encodePanPlayId(v)));
        return detailResult([
          vodDetail({
            id: rawId,
            name: dirName,
            content: `百度网盘目录：${dirPath}（共找到 ${videos.length} 个视频文件）`,
            sources: episodes.length > 0 ? [playSource('百度网盘 SVIP', episodes)] : [],
          }),
        ]);
      }

      if (rawId.startsWith(FILE_PREFIX)) {
        const rest = rawId.slice(FILE_PREFIX.length);
        const splitIdx = rest.indexOf('::');
        const playId = splitIdx >= 0 ? rest.slice(0, splitIdx) : rest;
        const name = splitIdx >= 0 ? rest.slice(splitIdx + 2) : '百度网盘视频';
        return detailResult([
          vodDetail({
            id: rawId,
            name,
            content: `百度网盘个人视频：${name}`,
            sources: [playSource('百度网盘 SVIP', [playEpisode(name, playId)])],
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
        const { items } = await baidu.searchMyFiles(wd, page, 50);
        const list = items.map((item) => {
          if (item.dir) {
            return vodItem({
              id: `${DIR_PREFIX}${item.path}`,
              name: `📁 ${item.name}`,
              pic: item.pic,
              remarks: '百度文件夹',
            });
          }
          const payload = {
            provider: 'baidu',
            mode: 'personal',
            fsId: item.fsId,
            path: item.path,
            rawName: item.name,
          };
          return vodItem({
            id: `${FILE_PREFIX}${encodePanPlayId(payload)}::${item.name}`,
            name: item.name,
            pic: item.pic,
            remarks: item.sizeText || '百度视频',
          });
        });
        return listResult({ page, pagecount: 1, limit: list.length, total: list.length, list });
      } catch {
        return listResult({ page, pagecount: 1, list: [] });
      }
    },
  };
}
