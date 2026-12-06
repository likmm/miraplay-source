import { getText } from '../core/http.js';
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
import { STORE_KEYS } from '../core/storage.js';

const CACHE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_LIVE_PIC =
  'https://raw.githubusercontent.com/CatPawApp/CatPawOpen/main/assets/live.png';

/**
 * 解析 M3U / M3U8 直播文本
 */
export function parseM3U(content) {
  const lines = String(content || '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const channels = [];
  let current = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      const groupMatch = line.match(/group-title="([^"]*)"/i);
      const logoMatch = line.match(/tvg-logo="([^"]*)"/i);
      const commaIdx = line.lastIndexOf(',');
      const name = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '未知频道';
      current = {
        group: (groupMatch?.[1] || '默认分组').trim() || '默认分组',
        logo: (logoMatch?.[1] || '').trim(),
        name: name || '未知频道',
      };
      continue;
    }

    if (line.startsWith('#')) continue;

    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(line)) {
      channels.push({
        group: current?.group || '默认分组',
        logo: current?.logo || '',
        name: current?.name || line,
        url: line,
      });
      current = null;
    }
  }
  return channels;
}

/**
 * 解析 TXT 直播文本（支持 "分组,#genre#" 与 "频道名,URL" 格式）
 */
export function parseTXT(content) {
  const lines = String(content || '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const channels = [];
  let currentGroup = '默认分组';

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    if (line.includes('#genre#')) {
      const group = line.split(',')[0].trim();
      if (group) currentGroup = group;
      continue;
    }

    const commaIdx = line.indexOf(',');
    if (commaIdx <= 0) continue;

    const name = line.slice(0, commaIdx).trim();
    const rawUrls = line.slice(commaIdx + 1).trim();
    if (!name || !rawUrls) continue;

    // 兼容一行里用 # 拼接多线路的常见 TXT 写法
    const urlParts = rawUrls.split('#').map((u) => u.trim()).filter(Boolean);
    for (const url of urlParts) {
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url)) {
        channels.push({
          group: currentGroup,
          logo: '',
          name,
          url,
        });
      }
    }
  }
  return channels;
}

/**
 * 自动识别并解析 M3U 或 TXT 直播源文本
 */
export function parseLiveContent(content) {
  const text = String(content || '').trim();
  if (!text) return [];
  if (text.includes('#EXTM3U') || text.includes('#EXTINF:')) {
    return parseM3U(text);
  }
  return parseTXT(text);
}

/**
 * 直播源转点播 Spider（兼容 M3U / M3U8 / TXT，支持多条远程订阅地址）
 */
export function createLiveToVodSpider({ db, defaultLiveUrl = '' } = {}) {
  const cache = {
    urlKey: '',
    loadedAt: 0,
    groups: [],
    groupMap: new Map(),
    channels: [],
    errors: [],
  };

  async function getConfiguredUrl() {
    const stored = await db?.get?.(STORE_KEYS.LIVE_URL, null);
    if (typeof stored === 'string') return stored.trim();
    return String(defaultLiveUrl || '').trim();
  }

  async function ensureLoaded(force = false) {
    const rawUrl = await getConfiguredUrl();
    if (!rawUrl) {
      cache.urlKey = '';
      cache.loadedAt = Date.now();
      cache.groups = [];
      cache.groupMap = new Map();
      cache.channels = [];
      cache.errors = [];
      return cache;
    }

    const expired = Date.now() - cache.loadedAt > CACHE_TTL_MS;
    if (!force && cache.urlKey === rawUrl && !expired) {
      return cache;
    }

    const urls = rawUrl
      .split(/[\r\n]+/)
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('#'));

    const allChannels = [];
    const errors = [];

    for (const url of urls) {
      try {
        const text = await getText(url, { timeout: 15000 });
        const parsed = parseLiveContent(text);
        allChannels.push(...parsed);
      } catch (err) {
        errors.push({ url, message: err?.message || String(err) });
      }
    }

    const groupMap = new Map();
    const seenKeys = new Set();
    const deduped = [];

    for (const ch of allChannels) {
      const dedupKey = `${ch.group}||${ch.name}||${ch.url}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);
      deduped.push(ch);

      if (!groupMap.has(ch.group)) {
        groupMap.set(ch.group, []);
      }
      groupMap.get(ch.group).push(ch);
    }

    cache.urlKey = rawUrl;
    cache.loadedAt = Date.now();
    cache.groups = Array.from(groupMap.keys());
    cache.groupMap = groupMap;
    cache.channels = deduped;
    cache.errors = errors;
    return cache;
  }

  function buildGroupDetail(groupName) {
    const channels = cache.groupMap.get(groupName) || [];
    const nameCounter = new Map();
    const episodes = channels.map((ch) => {
      const count = (nameCounter.get(ch.name) || 0) + 1;
      nameCounter.set(ch.name, count);
      const label = count > 1 ? `${ch.name}(线路${count})` : ch.name;
      return playEpisode(label, ch.url);
    });

    const cover = channels.find((c) => c.logo)?.logo || DEFAULT_LIVE_PIC;
    return vodDetail({
      id: groupName,
      name: groupName,
      pic: cover,
      remarks: `${channels.length} 个频道`,
      content: `直播分组：${groupName}，共收录 ${channels.length} 个播放频道。`,
      sources: [playSource('直播线路', episodes)],
    });
  }

  return {
    meta: {
      key: 'livetovod',
      name: '直播转点播',
      type: 3,
      searchable: 1,
      quickSearch: 1,
      filterable: 0,
    },

    getCachedStatus() {
      return {
        url: cache.urlKey,
        groupCount: cache.groups.length,
        channelCount: cache.channels.length,
        loadedAt: cache.loadedAt,
        errors: cache.errors,
      };
    },

    async getStatus(force = false) {
      await ensureLoaded(force);
      return this.getCachedStatus();
    },

    async init() {
      return {};
    },

    async home() {
      await ensureLoaded();
      return homeResult([{ type_id: 'all', type_name: '全部分组' }], {});
    },

    async category(req) {
      await ensureLoaded();
      const body = req.body || {};
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));

      if (cache.groups.length === 0) {
        return listResult({
          page,
          pagecount: 1,
          limit: 1,
          total: 1,
          list: [
            vodItem({
              id: '__empty__',
              name: '未配置直播源（请打开 /website 设置 M3U/TXT 链接）',
              pic: DEFAULT_LIVE_PIC,
              remarks: '去配置',
            }),
          ],
        });
      }

      const list = cache.groups.map((group) => {
        const chs = cache.groupMap.get(group) || [];
        return vodItem({
          id: group,
          name: group,
          pic: chs.find((c) => c.logo)?.logo || DEFAULT_LIVE_PIC,
          remarks: `${chs.length} 个频道`,
        });
      });

      return listResult({
        page,
        pagecount: 1,
        limit: list.length,
        total: list.length,
        list,
      });
    },

    async detail(req) {
      await ensureLoaded();
      const body = req.body || {};
      const ids = Array.isArray(body.id) ? body.id : [body.id];
      const list = [];

      for (const rawId of ids.filter(Boolean)) {
        const id = String(rawId);
        if (id === '__empty__') {
          list.push(
            vodDetail({
              id,
              name: '未配置直播源',
              content: '请访问服务管理后台 /website，在「直播源设置」中填写 M3U 或 TXT 订阅链接。',
            }),
          );
          continue;
        }
        if (cache.groupMap.has(id)) {
          list.push(buildGroupDetail(id));
        } else {
          // 兼容从搜索结果直接点进单个频道
          const matched = cache.channels.filter((c) => c.name === id);
          if (matched.length > 0) {
            const episodes = matched.map((c, idx) =>
              playEpisode(matched.length > 1 ? `${c.name}(线路${idx + 1})` : c.name, c.url),
            );
            list.push(
              vodDetail({
                id,
                name: id,
                pic: matched.find((c) => c.logo)?.logo || DEFAULT_LIVE_PIC,
                remarks: matched[0].group,
                content: `所属分组：${matched[0].group}`,
                sources: [playSource('直播线路', episodes)],
              }),
            );
          }
        }
      }

      return detailResult(list);
    },

    async play(req) {
      const url = String(req.body?.id || '').trim();
      return playResult({
        parse: 0,
        url,
        format: url.toLowerCase().includes('.m3u8')
          ? 'application/vnd.apple.mpegurl'
          : undefined,
        extra: { nodanmu: true },
      });
    },

    async search(req) {
      await ensureLoaded();
      const body = req.body || {};
      const wd = String(body.wd ?? body.key ?? '').trim().toLowerCase();
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));
      if (!wd) return listResult({ page, pagecount: 1, list: [] });

      const seen = new Set();
      const list = [];
      for (const ch of cache.channels) {
        if (
          !ch.name.toLowerCase().includes(wd) &&
          !ch.group.toLowerCase().includes(wd)
        ) {
          continue;
        }
        if (seen.has(ch.name)) continue;
        seen.add(ch.name);
        list.push(
          vodItem({
            id: ch.name,
            name: ch.name,
            pic: ch.logo || DEFAULT_LIVE_PIC,
            remarks: ch.group,
          }),
        );
      }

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
