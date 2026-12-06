import zlib from 'node:zlib';
import { getText, httpClient } from '../core/http.js';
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

const LIVE_CACHE_TTL_MS = 5 * 60 * 1000;
const EPG_CACHE_TTL_MS = 2 * 60 * 60 * 1000;
const CATEGORY_PAGE_SIZE = 60;
const MAX_CATCHUP_DAYS = 7;
const CN_TZ_OFFSET_MIN = 8 * 60;
const DEFAULT_LIVE_PIC =
  'https://aisearch.cdn.bcebos.com/fileManager/40aicoLgDtklAyS8-ZZBrA/1767595564203aIpTQp.jpg';

function pad2(n) {
  return String(n).padStart(2, '0');
}

function pad4(n) {
  return String(n).padStart(4, '0');
}

function formatInOffset(ms, pattern, offsetMin = CN_TZ_OFFSET_MIN) {
  const d = new Date(ms + offsetMin * 60 * 1000);
  const yyyy = pad4(d.getUTCFullYear());
  const MM = pad2(d.getUTCMonth() + 1);
  const dd = pad2(d.getUTCDate());
  const HH = pad2(d.getUTCHours());
  const mm = pad2(d.getUTCMinutes());
  const ss = pad2(d.getUTCSeconds());
  return String(pattern)
    .replace(/yyyy|YYYY/g, yyyy)
    .replace(/MM/g, MM)
    .replace(/dd|DD/g, dd)
    .replace(/HH/g, HH)
    .replace(/mm/g, mm)
    .replace(/ss/g, ss);
}

function dateKeyInCn(ms) {
  return formatInOffset(ms, 'yyyy-MM-dd', CN_TZ_OFFSET_MIN);
}

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function normalizeChannelKey(name) {
  return String(name || '')
    .toUpperCase()
    .replace(/[\s\-_·•()（）\[\]【】]/g, '')
    .replace(/(?:超高清|超清|高清|标清|4K|HD|FHD|UHD|频道|台)$/g, '');
}

function parseExtAttrs(line) {
  const attrs = {};
  const re = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
  let m;
  while ((m = re.exec(line)) !== null) {
    attrs[m[1].toLowerCase()] = m[2].trim();
  }
  return attrs;
}

function splitUrlList(raw) {
  return String(raw || '')
    .split(/[\r\n,]+/)
    .map((s) => s.trim())
    .filter((s) => s && /^https?:\/\//i.test(s));
}

function sanitizeEpisodeTitle(text) {
  return String(text || '')
    .replace(/[$#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseXmltvTime(raw) {
  const m = String(raw || '')
    .trim()
    .match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?/);
  if (!m) return NaN;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const min = Number(m[5]);
  const sec = Number(m[6]);
  let offsetMin = CN_TZ_OFFSET_MIN;
  if (m[7]) {
    const sign = m[7] === '-' ? -1 : 1;
    offsetMin = sign * (Number(m[8]) * 60 + Number(m[9]));
  }
  return Date.UTC(year, month, day, hour, min, sec) - offsetMin * 60 * 1000;
}

function encodePlayPayload(url, headers = null) {
  if (!headers || Object.keys(headers).length === 0) {
    return url;
  }
  return `live:${Buffer.from(JSON.stringify({ u: url, h: headers }), 'utf8').toString('base64url')}`;
}

function decodePlayPayload(raw) {
  const str = String(raw || '').trim();
  if (str.startsWith('live:')) {
    try {
      const parsed = JSON.parse(Buffer.from(str.slice(5), 'base64url').toString('utf8'));
      return {
        url: String(parsed?.u || '').trim(),
        headers: parsed?.h && typeof parsed.h === 'object' ? parsed.h : undefined,
      };
    } catch {
      return { url: '', headers: undefined };
    }
  }
  return { url: str, headers: undefined };
}

function encodeChannelId(group, name) {
  return `ch:${Buffer.from(`${group}||${name}`, 'utf8').toString('base64url')}`;
}

function decodeChannelId(id) {
  const str = String(id || '').trim();
  if (!str.startsWith('ch:')) return null;
  try {
    const raw = Buffer.from(str.slice(3), 'base64url').toString('utf8');
    const sep = raw.indexOf('||');
    if (sep < 0) return null;
    return { group: raw.slice(0, sep), name: raw.slice(sep + 2) };
  } catch {
    return null;
  }
}

/**
 * 解析 M3U / M3U8 直播文本（完整兼容 APTV 格式：x-tvg-url / catchup / catchup-source / catchup-days / EXTVLCOPT）
 */
export function parseM3U(content) {
  const lines = String(content || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .split('\n');

  const channels = [];
  const epgUrls = [];
  const globalMeta = {
    catchup: '',
    catchupSource: '',
    catchupDays: 0,
  };

  let current = null;
  let pendingHeaders = {};

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith('#EXTM3U')) {
      const attrs = parseExtAttrs(line);
      const tvgRaw = attrs['x-tvg-url'] || attrs['url-tvg'] || '';
      for (const u of splitUrlList(tvgRaw)) {
        if (!epgUrls.includes(u)) epgUrls.push(u);
      }
      if (attrs.catchup) globalMeta.catchup = attrs.catchup.toLowerCase();
      if (attrs['catchup-source']) globalMeta.catchupSource = attrs['catchup-source'];
      if (attrs['catchup-days']) globalMeta.catchupDays = toPositiveInt(attrs['catchup-days'], 0);
      continue;
    }

    if (line.startsWith('#EXTINF:')) {
      const attrs = parseExtAttrs(line);
      const commaIdx = line.lastIndexOf(',');
      const displayName = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
      const headers = {};
      if (attrs['http-user-agent']) headers['User-Agent'] = attrs['http-user-agent'];
      if (attrs['http-referrer']) headers.Referer = attrs['http-referrer'];

      current = {
        group: (attrs['group-title'] || '默认分组').trim() || '默认分组',
        tvgId: (attrs['tvg-id'] || '').trim(),
        tvgName: (attrs['tvg-name'] || '').trim(),
        tvgChno: (attrs['tvg-chno'] || '').trim(),
        logo: (attrs['tvg-logo'] || '').trim(),
        name: displayName || attrs['tvg-name'] || '未知频道',
        catchup: (attrs.catchup || globalMeta.catchup || '').toLowerCase(),
        catchupSource: attrs['catchup-source'] || globalMeta.catchupSource || '',
        catchupDays: toPositiveInt(attrs['catchup-days'], globalMeta.catchupDays || 0),
        headers,
      };
      pendingHeaders = {};
      continue;
    }

    if (line.startsWith('#EXTVLCOPT:')) {
      const opt = line.slice('#EXTVLCOPT:'.length).trim();
      const eq = opt.indexOf('=');
      if (eq > 0) {
        const k = opt.slice(0, eq).trim().toLowerCase();
        const v = opt.slice(eq + 1).trim();
        if (k === 'http-user-agent' && v) pendingHeaders['User-Agent'] = v;
        if (k === 'http-referrer' && v) pendingHeaders.Referer = v;
      }
      continue;
    }

    if (line.startsWith('#')) continue;

    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(line)) {
      const mergedHeaders = { ...(current?.headers || {}), ...pendingHeaders };
      let catchup = current?.catchup || '';
      let catchupSource = current?.catchupSource || '';
      let catchupDays = current?.catchupDays || 0;

      // 兼容 APTV 对 PLTV / TVOD 流的自动回看识别
      if (!catchupSource && !catchup && /\/(?:PLTV|TVOD)\//i.test(line)) {
        catchup = 'append';
        catchupSource = '?playseek=${(b)yyyyMMddHHmmss}-${(e)yyyyMMddHHmmss}';
        catchupDays = catchupDays || 3;
      }
      if ((catchup || catchupSource) && !catchupDays) {
        catchupDays = 3;
      }
      if (catchupDays > MAX_CATCHUP_DAYS) {
        catchupDays = MAX_CATCHUP_DAYS;
      }

      channels.push({
        group: current?.group || '默认分组',
        tvgId: current?.tvgId || '',
        tvgName: current?.tvgName || current?.name || '',
        tvgChno: current?.tvgChno || '',
        logo: current?.logo || '',
        name: current?.name || line,
        url: line,
        catchup,
        catchupSource,
        catchupDays,
        headers: Object.keys(mergedHeaders).length > 0 ? mergedHeaders : undefined,
      });
      current = null;
      pendingHeaders = {};
    }
  }

  return { channels, epgUrls };
}

/**
 * 解析 TXT 直播文本（支持 "分组,#genre#" 与 "频道名,URL" 格式）
 */
export function parseTXT(content) {
  const lines = String(content || '')
    .replace(/^\uFEFF/, '')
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

    const urlParts = rawUrls.split('#').map((u) => u.trim()).filter(Boolean);
    for (const url of urlParts) {
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url)) {
        const autoPltv = /\/(?:PLTV|TVOD)\//i.test(url);
        channels.push({
          group: currentGroup,
          tvgId: '',
          tvgName: name,
          tvgChno: '',
          logo: '',
          name,
          url,
          catchup: autoPltv ? 'append' : '',
          catchupSource: autoPltv ? '?playseek=${(b)yyyyMMddHHmmss}-${(e)yyyyMMddHHmmss}' : '',
          catchupDays: autoPltv ? 3 : 0,
          headers: undefined,
        });
      }
    }
  }
  return { channels, epgUrls: [] };
}

/**
 * 自动识别并解析 M3U 或 TXT 直播源文本
 */
export function parseLiveContentWithMeta(content) {
  const text = String(content || '').trim();
  if (!text) return { channels: [], epgUrls: [] };
  if (text.includes('#EXTM3U') || text.includes('#EXTINF:')) {
    return parseM3U(text);
  }
  return parseTXT(text);
}

export function parseLiveContent(content) {
  return parseLiveContentWithMeta(content).channels;
}

/**
 * 按 APTV / Kodi catchup 模板生成回看播放地址
 */
export function buildCatchupUrl(channel, startMs, endMs, rtspProxy = '') {
  const mode = String(channel?.catchup || '').toLowerCase();
  const source = String(channel?.catchupSource || '').trim();
  if (!mode && !source) return '';

  let template = '';
  if (mode === 'default' || (!mode && /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(source))) {
    template = source;
  } else if (mode === 'append' || mode === 'shift') {
    const suffix = source || '?utc=${start}&lutc=${end}';
    const base = String(channel.url || '');
    if (base.includes('?') && suffix.startsWith('?')) {
      template = `${base}&${suffix.slice(1)}`;
    } else {
      template = `${base}${suffix}`;
    }
  } else {
    template = source;
  }
  if (!template) return '';

  const startSec = Math.floor(startMs / 1000);
  const endSec = Math.floor(endMs / 1000);
  const durationSec = Math.max(60, endSec - startSec);

  let rendered = template
    // APTV / Kodi: ${(b)yyyyMMddHHmmss} / ${(e)yyyyMMddHHmmss} / ${(b)yyyyMMddHHmmss|UTC} / ${(b)timestamp}
    .replace(/\$\{\(([be])\)([^}]+)\}/gi, (_, which, fmtRaw) => {
      const targetMs = which.toLowerCase() === 'b' ? startMs : endMs;
      const [fmtPart, tzPart] = String(fmtRaw).split('|');
      const fmt = fmtPart.trim();
      if (fmt.toLowerCase() === 'timestamp') {
        return String(Math.floor(targetMs / 1000));
      }
      const offset = tzPart && tzPart.trim().toUpperCase() === 'UTC' ? 0 : CN_TZ_OFFSET_MIN;
      return formatInOffset(targetMs, fmt, offset);
    })
    // {utc:yyyyMMddHHmmss} / {utcend:yyyyMMddHHmmss}
    .replace(/\{(utc|utcend):([^}]+)\}/gi, (_, which, fmt) => {
      const targetMs = which.toLowerCase() === 'utc' ? startMs : endMs;
      return formatInOffset(targetMs, fmt.trim(), 0);
    })
    .replace(/\$\{start\}|\{start\}|\{utc\}/gi, String(startSec))
    .replace(/\$\{end\}|\{end\}|\{utcend\}|\{lutc\}/gi, String(endSec))
    .replace(/\$\{duration\}|\{duration\}/gi, String(durationSec));

  const proxy = String(rtspProxy || '').trim();
  if (proxy && /^rtsp:\/\//i.test(rendered)) {
    const prefix = proxy.endsWith('/') ? proxy : `${proxy}/`;
    rendered = `${prefix}${rendered.slice('rtsp://'.length)}`;
  }
  return rendered;
}

/**
 * 解析 XMLTV 节目单（仅保留近 7 天内与当前频道集合相关的节目，低内存快速解析）
 */
function parseXmltv(xmlText, neededIdSet, neededNormSet) {
  const idToNames = new Map();
  const idToIcon = new Map();
  const nameToId = new Map();
  const normToId = new Map();

  // 1. 解析 <channel id="...">...</channel>
  const chRe = /<channel\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/channel>/gi;
  let m;
  while ((m = chRe.exec(xmlText)) !== null) {
    const id = decodeXmlEntities(m[1]).trim();
    const inner = m[2];
    const names = [];
    const dnRe = /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi;
    let dm;
    while ((dm = dnRe.exec(inner)) !== null) {
      const dn = decodeXmlEntities(dm[1]).trim();
      if (dn) names.push(dn);
    }
    const iconM = inner.match(/<icon\b[^>]*\bsrc="([^"]+)"/i);
    if (iconM?.[1]) {
      idToIcon.set(id, decodeXmlEntities(iconM[1]).trim());
    }
    idToNames.set(id, names);
    for (const dn of names) {
      if (!nameToId.has(dn)) nameToId.set(dn, id);
      const norm = normalizeChannelKey(dn);
      if (norm && !normToId.has(norm)) normToId.set(norm, id);
    }
  }

  // 确定需要保留哪些 XMLTV channel id
  const keepXmlIds = new Set();
  for (const id of neededIdSet) {
    if (idToNames.has(id) || id) keepXmlIds.add(id);
  }
  for (const norm of neededNormSet) {
    const matchedId = normToId.get(norm);
    if (matchedId) keepXmlIds.add(matchedId);
  }

  // 2. 解析 <programme ...>...</programme>
  const now = Date.now();
  const minMs = now - (MAX_CATCHUP_DAYS + 1) * 86400 * 1000;
  const maxMs = now + 2 * 86400 * 1000;
  const programsByChannelId = new Map();
  let totalProgrammes = 0;

  const progRe =
    /<programme\b[^>]*\bstart="([^"]+)"[^>]*\bstop="([^"]+)"[^>]*\bchannel="([^"]+)"[^>]*>([\s\S]*?)<\/programme>/gi;
  while ((m = progRe.exec(xmlText)) !== null) {
    const chId = decodeXmlEntities(m[3]).trim();
    if (keepXmlIds.size > 0 && !keepXmlIds.has(chId)) continue;

    const startMs = parseXmltvTime(m[1]);
    const stopMs = parseXmltvTime(m[2]);
    if (!Number.isFinite(startMs) || !Number.isFinite(stopMs) || stopMs <= startMs) continue;
    if (stopMs < minMs || startMs > maxMs) continue;

    const titleM = m[4].match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleM ? decodeXmlEntities(titleM[1]).trim() : '';
    if (!title) continue;

    if (!programsByChannelId.has(chId)) {
      programsByChannelId.set(chId, []);
    }
    programsByChannelId.get(chId).push({ startMs, stopMs, title });
    totalProgrammes += 1;
  }

  // 同时支持属性顺序不同（channel 在 start 前面）的少量非标准 XMLTV
  if (totalProgrammes === 0) {
    const altRe = /<programme\b([^>]*)>([\s\S]*?)<\/programme>/gi;
    while ((m = altRe.exec(xmlText)) !== null) {
      const attrs = parseExtAttrs(m[1]);
      const chId = decodeXmlEntities(attrs.channel || '').trim();
      if (!chId || (keepXmlIds.size > 0 && !keepXmlIds.has(chId))) continue;
      const startMs = parseXmltvTime(attrs.start);
      const stopMs = parseXmltvTime(attrs.stop);
      if (!Number.isFinite(startMs) || !Number.isFinite(stopMs) || stopMs <= startMs) continue;
      if (stopMs < minMs || startMs > maxMs) continue;
      const titleM = m[2].match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleM ? decodeXmlEntities(titleM[1]).trim() : '';
      if (!title) continue;
      if (!programsByChannelId.has(chId)) programsByChannelId.set(chId, []);
      programsByChannelId.get(chId).push({ startMs, stopMs, title });
      totalProgrammes += 1;
    }
  }

  for (const list of programsByChannelId.values()) {
    list.sort((a, b) => a.startMs - b.startMs);
  }

  return {
    channelCount: idToNames.size,
    programmeCount: totalProgrammes,
    idToIcon,
    nameToId,
    normToId,
    programsByChannelId,
  };
}

/**
 * 直播源转点播 Spider（完整兼容 APTV M3U 回看、本地文件导入、自定义 XMLTV EPG、可选 RTSP 代理）
 */
export function createLiveToVodSpider({
  db,
  defaultLiveUrl = '',
  defaultEpgUrl = '',
  defaultRtspProxy = '',
} = {}) {
  const cache = {
    sig: '',
    loadedAt: 0,
    groups: [],
    groupItemsMap: new Map(), // groupName -> aggregatedChannel[]
    itemById: new Map(), // channelId -> aggregatedChannel
    channels: [],
    m3uEpgUrls: [],
    effectiveEpgUrls: [],
    rtspProxy: '',
    hasLocalFile: false,
    fileName: '',
    catchupCount: 0,
    errors: [],
  };

  const epgCache = {
    sig: '',
    loadedAt: 0,
    data: null,
    error: '',
    inFlight: null,
  };

  async function getConfig() {
    const savedCfg = await db?.get?.(STORE_KEYS.LIVE_CONFIG, null);
    const legacyUrl = await db?.get?.(STORE_KEYS.LIVE_URL, null);

    const url =
      typeof savedCfg?.url === 'string'
        ? savedCfg.url.trim()
        : typeof legacyUrl === 'string'
          ? legacyUrl.trim()
          : String(defaultLiveUrl || '').trim();

    const content = typeof savedCfg?.content === 'string' ? savedCfg.content : '';
    const fileName = typeof savedCfg?.fileName === 'string' ? savedCfg.fileName.trim() : '';
    const epgUrl =
      typeof savedCfg?.epgUrl === 'string'
        ? savedCfg.epgUrl.trim()
        : String(defaultEpgUrl || '').trim();
    const rtspProxy =
      typeof savedCfg?.rtspProxy === 'string'
        ? savedCfg.rtspProxy.trim()
        : String(defaultRtspProxy || '').trim();

    return { url, content, fileName, epgUrl, rtspProxy };
  }

  async function saveConfig(partial = {}) {
    const prev = await getConfig();
    const next = {
      url: partial.url !== undefined ? String(partial.url || '').trim() : prev.url,
      content: partial.content !== undefined ? String(partial.content || '') : prev.content,
      fileName: partial.fileName !== undefined ? String(partial.fileName || '').trim() : prev.fileName,
      epgUrl: partial.epgUrl !== undefined ? String(partial.epgUrl || '').trim() : prev.epgUrl,
      rtspProxy: partial.rtspProxy !== undefined ? String(partial.rtspProxy || '').trim() : prev.rtspProxy,
    };
    await db?.set?.(STORE_KEYS.LIVE_CONFIG, next);
    await db?.set?.(STORE_KEYS.LIVE_URL, next.url);
    cache.sig = '';
    epgCache.sig = '';
    epgCache.data = null;
    epgCache.error = '';
    return next;
  }

  async function ensureLoaded(force = false) {
    const cfg = await getConfig();
    const sig = `${cfg.url}||${cfg.content.length}:${cfg.fileName}||${cfg.epgUrl}||${cfg.rtspProxy}`;
    const expired = Date.now() - cache.loadedAt > LIVE_CACHE_TTL_MS;

    if (!force && cache.sig === sig && !expired) {
      return cache;
    }

    const allChannels = [];
    const m3uEpgUrls = [];
    const errors = [];

    // 1. 优先解析已上传的本地文件内容
    if (cfg.content && cfg.content.trim()) {
      const localParsed = parseLiveContentWithMeta(cfg.content);
      allChannels.push(...localParsed.channels);
      for (const u of localParsed.epgUrls) {
        if (!m3uEpgUrls.includes(u)) m3uEpgUrls.push(u);
      }
    }

    // 2. 再解析远程订阅链接（支持多行）
    const urls = cfg.url
      .split(/[\r\n]+/)
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('#'));

    for (const url of urls) {
      try {
        const text = await getText(url, { timeout: 15000 });
        const parsed = parseLiveContentWithMeta(text);
        allChannels.push(...parsed.channels);
        for (const u of parsed.epgUrls) {
          if (!m3uEpgUrls.includes(u)) m3uEpgUrls.push(u);
        }
      } catch (err) {
        errors.push({ url, message: err?.message || String(err) });
      }
    }

    // 3. 去重并按「分组 + 频道名」聚合多线路（避免跨分组同名频道如 4K CCTV4 与 央视 CCTV4 串台）
    const groupItemsMap = new Map();
    const itemById = new Map();
    const seenLineKeys = new Set();
    const deduped = [];

    for (const ch of allChannels) {
      const lineKey = `${ch.group}||${ch.name}||${ch.url}`;
      if (seenLineKeys.has(lineKey)) continue;
      seenLineKeys.add(lineKey);
      deduped.push(ch);

      if (!groupItemsMap.has(ch.group)) {
        groupItemsMap.set(ch.group, []);
      }
      const chId = encodeChannelId(ch.group, ch.name);
      let agg = itemById.get(chId);
      if (!agg) {
        agg = {
          id: chId,
          group: ch.group,
          name: ch.name,
          tvgId: ch.tvgId,
          tvgName: ch.tvgName || ch.name,
          logo: ch.logo,
          lines: [],
          catchupChannel: null,
        };
        itemById.set(chId, agg);
        groupItemsMap.get(ch.group).push(agg);
      } else {
        if (!agg.tvgId && ch.tvgId) agg.tvgId = ch.tvgId;
        if (!agg.logo && ch.logo) agg.logo = ch.logo;
      }

      agg.lines.push(ch);
      if (!agg.catchupChannel && (ch.catchup || ch.catchupSource)) {
        agg.catchupChannel = ch;
      }
    }

    const customEpgUrls = splitUrlList(cfg.epgUrl);
    const effectiveEpgUrls = customEpgUrls.length > 0 ? customEpgUrls : m3uEpgUrls;

    let catchupCount = 0;
    for (const item of itemById.values()) {
      if (item.catchupChannel) catchupCount += 1;
    }

    cache.sig = sig;
    cache.loadedAt = Date.now();
    cache.groups = Array.from(groupItemsMap.keys());
    cache.groupItemsMap = groupItemsMap;
    cache.itemById = itemById;
    cache.channels = deduped;
    cache.m3uEpgUrls = m3uEpgUrls;
    cache.effectiveEpgUrls = effectiveEpgUrls;
    cache.rtspProxy = cfg.rtspProxy;
    cache.hasLocalFile = Boolean(cfg.content && cfg.content.trim());
    cache.fileName = cfg.fileName || (cache.hasLocalFile ? '本地导入源' : '');
    cache.catchupCount = catchupCount;
    cache.errors = errors;
    return cache;
  }

  async function ensureEpgLoaded(force = false) {
    await ensureLoaded();
    const urls = cache.effectiveEpgUrls;
    if (!urls || urls.length === 0) {
      epgCache.sig = '';
      epgCache.data = null;
      epgCache.error = '';
      return null;
    }

    const sig = `${urls.join(',')}||${cache.itemById.size}`;
    const expired = Date.now() - epgCache.loadedAt > EPG_CACHE_TTL_MS;
    if (!force && epgCache.sig === sig && epgCache.data && !expired) {
      return epgCache.data;
    }

    if (epgCache.inFlight) {
      return epgCache.inFlight;
    }

    const task = (async () => {
      const neededIds = new Set();
      const neededNorms = new Set();
      for (const item of cache.itemById.values()) {
        if (item.tvgId) neededIds.add(item.tvgId);
        const n1 = normalizeChannelKey(item.tvgName);
        const n2 = normalizeChannelKey(item.name);
        if (n1) neededNorms.add(n1);
        if (n2) neededNorms.add(n2);
      }

      let lastErr = '';
      for (const url of urls) {
        try {
          const res = await httpClient.get(url, {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              Accept: 'application/xml, text/xml, application/gzip, */*',
            },
            responseType: 'arraybuffer',
            timeout: 15000,
          });
          let buf = Buffer.from(res.data);
          const isGzip =
            url.toLowerCase().endsWith('.gz') ||
            (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b);
          if (isGzip) {
            buf = zlib.gunzipSync(buf);
          }
          const xmlText = buf.toString('utf8');
          const parsed = parseXmltv(xmlText, neededIds, neededNorms);
          epgCache.sig = sig;
          epgCache.loadedAt = Date.now();
          epgCache.data = parsed;
          epgCache.error = '';
          return parsed;
        } catch (err) {
          lastErr = err?.message || String(err);
        }
      }
      epgCache.error = lastErr || 'EPG 下载或解析失败';
      return epgCache.data;
    })();

    epgCache.inFlight = task;
    try {
      return await task;
    } finally {
      epgCache.inFlight = null;
    }
  }

  function matchEpgChannelId(item, epgData) {
    if (!epgData) return '';
    if (item.tvgId && epgData.programsByChannelId.has(item.tvgId)) {
      return item.tvgId;
    }
    for (const candidate of [item.tvgName, item.name]) {
      if (!candidate) continue;
      const byExact = epgData.nameToId.get(candidate);
      if (byExact && epgData.programsByChannelId.has(byExact)) return byExact;
      const byNorm = epgData.normToId.get(normalizeChannelKey(candidate));
      if (byNorm && epgData.programsByChannelId.has(byNorm)) return byNorm;
    }
    return '';
  }

  function resolveChannelLogo(item, epgData) {
    if (item.logo) return item.logo;
    if (epgData) {
      const epgId =
        (item.tvgId && epgData.idToIcon.has(item.tvgId) && item.tvgId) ||
        epgData.nameToId.get(item.tvgName) ||
        epgData.nameToId.get(item.name) ||
        epgData.normToId.get(normalizeChannelKey(item.name));
      if (epgId && epgData.idToIcon.has(epgId)) {
        return epgData.idToIcon.get(epgId);
      }
    }
    return DEFAULT_LIVE_PIC;
  }

  function buildCatchupSources(item, epgData) {
    const cuCh = item.catchupChannel;
    if (!cuCh) return [];

    const days = Math.min(MAX_CATCHUP_DAYS, Math.max(1, cuCh.catchupDays || 3));
    const now = Date.now();
    const epgId = matchEpgChannelId(item, epgData);
    const epgPrograms = epgId ? epgData.programsByChannelId.get(epgId) || [] : [];

    // 按东八区日期分桶
    const byDate = new Map();
    for (const p of epgPrograms) {
      // 仅展示已开播（至少开播 1 分钟前）的节目，避免出现未来节目
      if (p.startMs > now - 60 * 1000) continue;
      const dKey = dateKeyInCn(p.startMs);
      if (!byDate.has(dKey)) byDate.set(dKey, []);
      byDate.get(dKey).push(p);
    }

    const sources = [];
    const dayLabels = ['今日回看', '昨日回看', '前日回看'];

    for (let offset = 0; offset < days; offset += 1) {
      const refMs = now - offset * 86400 * 1000;
      const dKey = dateKeyInCn(refMs);
      const md = dKey.slice(5);
      const sourceName = offset < dayLabels.length ? `${dayLabels[offset]}(${md})` : `回看(${md})`;

      const progs = byDate.get(dKey) || [];
      const episodes = [];

      if (progs.length > 0) {
        // 按时间倒序，最新播完的节目排在最前面，点选最方便
        for (let i = progs.length - 1; i >= 0; i -= 1) {
          const p = progs[i];
          const effectiveStop = Math.min(p.stopMs, now);
          if (effectiveStop - p.startMs < 30 * 1000) continue;
          const url = buildCatchupUrl(cuCh, p.startMs, effectiveStop, cache.rtspProxy);
          if (!url) continue;
          const tStart = formatInOffset(p.startMs, 'HH:mm', CN_TZ_OFFSET_MIN);
          const tStop = formatInOffset(effectiveStop, 'HH:mm', CN_TZ_OFFSET_MIN);
          const label = sanitizeEpisodeTitle(`${tStart}-${tStop} ${p.title}`);
          episodes.push(playEpisode(label, encodePlayPayload(url, cuCh.headers)));
        }
      } else {
        // EPG 未覆盖该频道时，按整点时段兜底生成回看选集
        const [y, mo, da] = dKey.split('-').map(Number);
        const dayStartUtc = Date.UTC(y, mo - 1, da, 0, 0, 0) - CN_TZ_OFFSET_MIN * 60 * 1000;
        const maxHour =
          offset === 0 ? Math.min(23, Math.floor((now - dayStartUtc) / 3600000)) : 23;
        for (let h = maxHour; h >= 0; h -= 1) {
          const sMs = dayStartUtc + h * 3600 * 1000;
          const eMs = Math.min(dayStartUtc + (h + 1) * 3600 * 1000, now);
          if (eMs - sMs < 5 * 60 * 1000) continue;
          const url = buildCatchupUrl(cuCh, sMs, eMs, cache.rtspProxy);
          if (!url) continue;
          const label = `${pad2(h)}:00-${formatInOffset(eMs, 'HH:mm', CN_TZ_OFFSET_MIN)} 整点回看`;
          episodes.push(playEpisode(label, encodePlayPayload(url, cuCh.headers)));
        }
      }

      if (episodes.length > 0) {
        sources.push(playSource(sourceName, episodes));
      }
    }

    return sources;
  }

  async function buildChannelDetail(item) {
    const epgData = item.catchupChannel ? await ensureEpgLoaded().catch(() => null) : epgCache.data;
    const liveEpisodes = item.lines.map((line, idx) =>
      playEpisode(
        item.lines.length > 1 ? `${item.name} 线路${idx + 1}` : `${item.name} 实时直播`,
        encodePlayPayload(line.url, line.headers),
      ),
    );
    const sources = [playSource('实时直播', liveEpisodes)];
    const catchupSources = buildCatchupSources(item, epgData);
    sources.push(...catchupSources);

    const remarksParts = [];
    if (item.lines.length > 1) remarksParts.push(`${item.lines.length} 线路`);
    if (item.catchupChannel) remarksParts.push(`支持${item.catchupChannel.catchupDays || 3}天回看`);

    return vodDetail({
      id: item.id,
      name: item.name,
      pic: resolveChannelLogo(item, epgData),
      typeName: item.group,
      remarks: remarksParts.join(' · ') || '实时直播',
      content: [
        `分组：${item.group}`,
        `线路数：${item.lines.length}`,
        item.catchupChannel
          ? `回看：已启用（${item.catchupChannel.catchupDays || 3} 天，${
              matchEpgChannelId(item, epgData) ? '已匹配 EPG 节目单' : '整点时段回看'
            }）`
          : '回看：该频道无回看源',
      ].join('\n'),
      sources,
    });
  }

  function buildChannelCard(item) {
    const tags = [];
    if (item.catchupChannel) tags.push('可回看');
    if (item.lines.length > 1) tags.push(`${item.lines.length}线`);
    return vodItem({
      id: item.id,
      name: item.name,
      pic: resolveChannelLogo(item, epgCache.data),
      remarks: tags.join('·') || item.group,
    });
  }

  return {
    meta: {
      key: 'livetovod',
      name: 'IPTV|直播',
      type: 3,
      searchable: 1,
      quickSearch: 1,
      filterable: 0,
    },

    getConfig,
    saveConfig,

    getCachedStatus() {
      return {
        url: cache.sig ? undefined : '',
        groupCount: cache.groups.length,
        channelCount: cache.itemById.size,
        lineCount: cache.channels.length,
        catchupCount: cache.catchupCount,
        hasLocalFile: cache.hasLocalFile,
        fileName: cache.fileName,
        epgUrls: cache.effectiveEpgUrls,
        epgLoaded: Boolean(epgCache.data),
        epgChannelCount: epgCache.data?.channelCount || 0,
        epgProgrammeCount: epgCache.data?.programmeCount || 0,
        epgError: epgCache.error || '',
        loadedAt: cache.loadedAt,
        errors: cache.errors,
      };
    },

    async getStatus(force = false, { loadEpg = false } = {}) {
      await ensureLoaded(force);
      if (loadEpg) {
        await ensureEpgLoaded(force);
      }
      return this.getCachedStatus();
    },

    async init() {
      return {};
    },

    async home() {
      await ensureLoaded();
      if (cache.groups.length === 0) {
        return homeResult([{ type_id: '__empty__', type_name: '未配置直播源' }], {});
      }
      const classes = cache.groups.map((g) => ({ type_id: g, type_name: g }));
      return homeResult(classes, {});
    },

    async category(req) {
      await ensureLoaded();
      const body = req.body || {};
      const tid = String(body.id || cache.groups[0] || '__empty__').trim();
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));

      if (cache.groups.length === 0 || tid === '__empty__') {
        return listResult({
          page: 1,
          pagecount: 1,
          limit: 1,
          total: 1,
          list: [
            vodItem({
              id: '__empty__',
              name: '未配置直播源（请在「配置|中心」导入 M3U/TXT 文件或填写订阅链接）',
              pic: DEFAULT_LIVE_PIC,
              remarks: '去配置',
            }),
          ],
        });
      }

      const items = cache.groupItemsMap.get(tid) || [];
      const start = (page - 1) * CATEGORY_PAGE_SIZE;
      const slice = items.slice(start, start + CATEGORY_PAGE_SIZE).map(buildChannelCard);
      return listResult({
        page,
        pagecount: Math.max(1, Math.ceil(items.length / CATEGORY_PAGE_SIZE)),
        limit: CATEGORY_PAGE_SIZE,
        total: items.length,
        list: slice,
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
              name: '未配置 IPTV 直播源',
              content:
                '请打开「配置|中心」→「IPTV 直播」，直接上传本地 .m3u / .txt 文件，或填写远程订阅链接。',
            }),
          );
          continue;
        }

        let item = cache.itemById.get(id);
        if (!item) {
          const decoded = decodeChannelId(id);
          if (decoded) {
            const grpItems = cache.groupItemsMap.get(decoded.group) || [];
            item = grpItems.find((x) => x.name === decoded.name);
          }
        }
        if (!item) {
          // 兼容按频道名直接访问
          for (const candidate of cache.itemById.values()) {
            if (candidate.name === id) {
              item = candidate;
              break;
            }
          }
        }

        if (item) {
          list.push(await buildChannelDetail(item));
        }
      }

      return detailResult(list);
    },

    async play(req) {
      const { url, headers } = decodePlayPayload(req.body?.id);
      return playResult({
        parse: 0,
        url,
        header: headers,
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

      const matched = [];
      for (const item of cache.itemById.values()) {
        if (
          item.name.toLowerCase().includes(wd) ||
          item.tvgName.toLowerCase().includes(wd) ||
          item.group.toLowerCase().includes(wd)
        ) {
          matched.push(buildChannelCard(item));
        }
      }

      const start = (page - 1) * CATEGORY_PAGE_SIZE;
      const slice = matched.slice(start, start + CATEGORY_PAGE_SIZE);
      return listResult({
        page,
        pagecount: Math.max(1, Math.ceil(matched.length / CATEGORY_PAGE_SIZE)),
        limit: CATEGORY_PAGE_SIZE,
        total: matched.length,
        list: slice,
      });
    },
  };
}
