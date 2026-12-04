import {
  detailResult,
  playEpisode,
  playResult,
  playSource,
  vodDetail,
} from '../core/protocol.js';

const BILI_PLAY_PREFIX = 'bili://';

/**
 * 标准推送站点（type: 4）
 * 支持推送：直链、百度网盘分享、夸克网盘分享、Bilibili 视频/番剧链接
 */
export function createPushSpider({ panManager, biliSpider } = {}) {
  return {
    meta: {
      key: 'push',
      name: '推送',
      type: 4,
      searchable: 0,
      quickSearch: 0,
      filterable: 0,
    },

    async init() {
      return {};
    },

    async support() {
      return 'true';
    },

    async detail(req) {
      const ids = Array.isArray(req.body?.id) ? req.body.id : [req.body?.id];
      const cleanIds = ids.map((s) => String(s || '').trim()).filter(Boolean);
      const primary = cleanIds[0] || '';
      if (!primary) return detailResult([]);

      // 1. 识别 Bilibili 链接
      if (biliSpider?.matchBiliUrl(primary)) {
        const vodId = biliSpider.extractVodIdFromUrl(primary);
        const detail = await biliSpider.getDetailById(vodId);
        if (detail && detail.vod_play_url) {
          // 给播放 ID 加 bili:// 前缀以便 play() 转发给 biliSpider
          detail.vod_play_url = detail.vod_play_url
            .split('$$$')
            .map((line) =>
              line
                .split('#')
                .map((ep) => {
                  const idx = ep.lastIndexOf('$');
                  if (idx < 0) return ep;
                  return `${ep.slice(0, idx)}$${BILI_PLAY_PREFIX}${ep.slice(idx + 1)}`;
                })
                .join('#'),
            )
            .join('$$$');
          return detailResult([detail]);
        }
      }

      // 2. 识别百度网盘 / 夸克网盘分享链接
      if (panManager?.canResolve(cleanIds)) {
        return panManager.resolveDetail({
          id: primary,
          name: '网盘推送资源',
          shares: cleanIds,
        });
      }

      // 3. 普通视频直链
      return detailResult([
        vodDetail({
          id: primary,
          name: primary,
          content: `直连推送：${primary}`,
          sources: [playSource('直连播放', [playEpisode('立即播放', primary)])],
        }),
      ]);
    },

    async play(req) {
      const id = String(req.body?.id || '').trim();
      if (!id) return playResult({ parse: 0, url: '' });

      if (id.startsWith(BILI_PLAY_PREFIX) && biliSpider) {
        return biliSpider.play({
          ...req,
          body: { ...(req.body || {}), id: id.slice(BILI_PLAY_PREFIX.length) },
        });
      }

      if (/^https?:\/\//i.test(id)) {
        return playResult({
          parse: 0,
          url: id,
          header: {},
          format: id.toLowerCase().includes('.m3u8')
            ? 'application/vnd.apple.mpegurl'
            : undefined,
        });
      }

      if (panManager) {
        return panManager.resolvePlay(id);
      }

      return playResult({ parse: 0, url: '' });
    },
  };
}
