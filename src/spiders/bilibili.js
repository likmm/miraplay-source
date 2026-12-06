import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { request } from '../core/http.js';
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

const BILI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BILI_REFERER = 'https://www.bilibili.com/';

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
];

const QUALITY_LABELS = {
  127: '8K 超高清',
  126: '杜比视界',
  125: 'HDR 真彩',
  120: '4K 超清',
  116: '1080P60',
  112: '1080P+',
  80: '1080P',
  64: '720P',
  32: '480P',
  16: '360P',
};

const BILI_CLASSES = [
  { type_id: 'hot', type_name: '全站热门' },
  { type_id: 'pgc_1', type_name: '番剧' },
  { type_id: 'pgc_4', type_name: '国创' },
  { type_id: 'pgc_2', type_name: '电影' },
  { type_id: 'pgc_5', type_name: '电视剧' },
  { type_id: 'pgc_3', type_name: '纪录片' },
  { type_id: 'pgc_7', type_name: '综艺' },
  { type_id: 'rid_36', type_name: '知识' },
  { type_id: 'rid_188', type_name: '科技' },
  { type_id: 'rid_3', type_name: '音乐' },
  { type_id: 'rid_4', type_name: '游戏' },
  { type_id: 'rid_181', type_name: '影视杂谈' },
  { type_id: 'toview', type_name: '稍后再看' },
];

const BILI_LINK_RE =
  /(?:bilibili\.com\/(?:video\/(BV[0-9A-Za-z]+|av\d+)|bangumi\/play\/(ss\d+|ep\d+)))/i;

function xmlEscape(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripEmTags(text) {
  return String(text ?? '')
    .replace(/<em[^>]*>/gi, '')
    .replace(/<\/em>/gi, '')
    .trim();
}

function normalizePic(pic) {
  const s = String(pic || '').trim();
  if (!s) return '';
  if (s.startsWith('//')) return `https:${s}`;
  if (s.startsWith('http://')) return s.replace('http://', 'https://');
  return s;
}

function formatDuration(seconds) {
  const s = Number(seconds || 0);
  if (!Number.isFinite(s) || s <= 0) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function getMixinKey(raw) {
  return MIXIN_KEY_ENC_TAB.map((i) => raw[i])
    .join('')
    .slice(0, 32);
}

function signWbiParams(params, mixinKey) {
  const curr = { ...params, wts: Math.round(Date.now() / 1000) };
  const query = Object.keys(curr)
    .sort()
    .map((key) => {
      const value = String(curr[key] ?? '').replace(/[!'()*]/g, '');
      return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
    })
    .join('&');
  const wRid = crypto
    .createHash('md5')
    .update(query + mixinKey)
    .digest('hex');
  return `${query}&w_rid=${wRid}`;
}

function buildSegProxyUrl(origin, rawUrl) {
  if (!origin || !rawUrl) return rawUrl;
  const encoded = Buffer.from(String(rawUrl), 'utf8').toString('base64url');
  return `${origin}/spider/bilibili/3/proxy/seg/${encoded}.m4s`;
}

function buildDashMpdXml({ duration = 0, video, audio, origin = '' }) {
  const durStr = `PT${Math.max(1, Number(duration || 0))}S`;
  const vRawUrl = video.baseUrl || video.base_url;
  const vUrl = xmlEscape(buildSegProxyUrl(origin, vRawUrl));
  const vMime = xmlEscape(video.mimeType || video.mime_type || 'video/mp4');
  const vCodecs = xmlEscape(video.codecs || '');
  const vBw = Number(video.bandwidth || 0);
  const vWidth = Number(video.width || 0);
  const vHeight = Number(video.height || 0);
  const vFps = xmlEscape(video.frameRate || video.frame_rate || '');
  const vInit = xmlEscape(video.SegmentBase?.Initialization || video.segment_base?.initialization || '');
  const vIdx = xmlEscape(video.SegmentBase?.indexRange || video.segment_base?.index_range || '');

  let audioSet = '';
  if (audio) {
    const aRawUrl = audio.baseUrl || audio.base_url;
    const aUrl = xmlEscape(buildSegProxyUrl(origin, aRawUrl));
    const aMime = xmlEscape(audio.mimeType || audio.mime_type || 'audio/mp4');
    const aCodecs = xmlEscape(audio.codecs || '');
    const aBw = Number(audio.bandwidth || 0);
    const aInit = xmlEscape(audio.SegmentBase?.Initialization || audio.segment_base?.initialization || '');
    const aIdx = xmlEscape(audio.SegmentBase?.indexRange || audio.segment_base?.index_range || '');
    audioSet = `
    <AdaptationSet mimeType="${aMime}" contentType="audio">
      <Representation id="audio_${audio.id || 0}" bandwidth="${aBw}" codecs="${aCodecs}">
        <BaseURL>${aUrl}</BaseURL>
        <SegmentBase indexRange="${aIdx}">
          <Initialization range="${aInit}"/>
        </SegmentBase>
      </Representation>
    </AdaptationSet>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="${durStr}" minBufferTime="PT2S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011">
  <Period duration="${durStr}">
    <AdaptationSet mimeType="${vMime}" contentType="video">
      <Representation id="video_${video.id || 0}" bandwidth="${vBw}" width="${vWidth}" height="${vHeight}" frameRate="${vFps}" codecs="${vCodecs}">
        <BaseURL>${vUrl}</BaseURL>
        <SegmentBase indexRange="${vIdx}">
          <Initialization range="${vInit}"/>
        </SegmentBase>
      </Representation>
    </AdaptationSet>${audioSet}
  </Period>
</MPD>`;
}

function getRequestOrigin(req) {
  const port = req?.server?.server?.address?.()?.port || req?.server?.address?.()?.port;
  if (port) return `http://127.0.0.1:${port}`;
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers.host || '127.0.0.1:9988';
  return `${proto}://${host}`;
}

/**
 * Bilibili 大会员站点（支持 WBI 签名、PGC 番剧影视、全站搜索、DASH MPD 多画质代理与弹幕）
 */
export function createBilibiliSpider({ db, defaultCookie = '' } = {}) {
  const navCache = {
    cookieKey: '',
    fetchedAt: 0,
    mixinKey: '',
    isLogin: false,
    isVip: false,
    uname: '',
    vipLabel: '',
  };

  // 短时缓存生成的 MPD XML（最多保留 200 条）
  const mpdCache = new Map();

  function putMpd(xml) {
    const token = crypto.randomBytes(10).toString('hex');
    mpdCache.set(token, { xml, createdAt: Date.now() });
    if (mpdCache.size > 200) {
      const oldestKey = mpdCache.keys().next().value;
      if (oldestKey) mpdCache.delete(oldestKey);
    }
    return token;
  }

  async function getCookie() {
    const stored = await db?.get?.(STORE_KEYS.BILIBILI_COOKIE, null);
    if (typeof stored === 'string') return stored.trim();
    return String(defaultCookie || '').trim();
  }

  function buildHeaders(cookie, extra = {}) {
    return {
      Referer: BILI_REFERER,
      Origin: 'https://www.bilibili.com',
      'User-Agent': BILI_UA,
      ...(cookie ? { Cookie: cookie } : {}),
      ...extra,
    };
  }

  async function biliGet(url, cookie) {
    const res = await request(url, {
      headers: buildHeaders(cookie),
      timeout: 15000,
      responseType: 'json',
    });
    return res.data;
  }

  async function ensureNav(force = false) {
    const cookie = await getCookie();
    const cookieKey = cookie.slice(0, 64);
    const expired = Date.now() - navCache.fetchedAt > 6 * 60 * 60 * 1000;
    if (!force && navCache.mixinKey && navCache.cookieKey === cookieKey && !expired) {
      return { ...navCache, cookie };
    }

    const res = await biliGet('https://api.bilibili.com/x/web-interface/nav', cookie);
    const data = res?.data || {};
    const imgUrl = data?.wbi_img?.img_url || '';
    const subUrl = data?.wbi_img?.sub_url || '';
    const imgKey = imgUrl.slice(imgUrl.lastIndexOf('/') + 1, imgUrl.lastIndexOf('.'));
    const subKey = subUrl.slice(subUrl.lastIndexOf('/') + 1, subUrl.lastIndexOf('.'));

    navCache.cookieKey = cookieKey;
    navCache.fetchedAt = Date.now();
    navCache.mixinKey = imgKey && subKey ? getMixinKey(imgKey + subKey) : '';
    navCache.isLogin = Boolean(data.isLogin);
    navCache.isVip = Number(data.vipStatus) === 1;
    navCache.uname = data.uname || '';
    navCache.vipLabel = data.vip_label?.text || (navCache.isVip ? '大会员' : '普通用户');

    return { ...navCache, cookie };
  }

  async function wbiGet(endpoint, params = {}) {
    const nav = await ensureNav();
    const qs = nav.mixinKey
      ? signWbiParams(params, nav.mixinKey)
      : new URLSearchParams(params).toString();
    return biliGet(`${endpoint}?${qs}`, nav.cookie);
  }

  function matchBiliUrl(url) {
    return BILI_LINK_RE.test(String(url || ''));
  }

  function extractVodIdFromUrl(url) {
    const m = String(url || '').match(BILI_LINK_RE);
    if (!m) return '';
    if (m[1]) {
      return m[1].startsWith('av') ? `av:${m[1].slice(2)}` : `bv:${m[1]}`;
    }
    if (m[2]) {
      return m[2].startsWith('ss') ? `ss:${m[2].slice(2)}` : `ep:${m[2].slice(2)}`;
    }
    return '';
  }

  async function getDetailById(rawId) {
    const id = String(rawId || '').trim();
    const { cookie } = await ensureNav();

    // 1. PGC 番剧 / 电影 / 电视剧 / 纪录片 / 综艺
    if (id.startsWith('ss:') || id.startsWith('ep:')) {
      const param = id.startsWith('ss:')
        ? `season_id=${encodeURIComponent(id.slice(3))}`
        : `ep_id=${encodeURIComponent(id.slice(3))}`;
      const res = await biliGet(`https://api.bilibili.com/pgc/view/web/season?${param}`, cookie);
      const season = res?.result;
      if (!season) return null;

      const mainEps = (season.episodes || []).map((ep) => {
        const title = [ep.title, ep.long_title].filter(Boolean).join(' ') || ep.share_copy || '正片';
        const playPayload = JSON.stringify({
          kind: 'pgc',
          epId: ep.id,
          cid: ep.cid,
          bvid: ep.bvid,
          aid: ep.aid,
        });
        return playEpisode(title, Buffer.from(playPayload, 'utf8').toString('base64url'));
      });

      const sources = [];
      if (mainEps.length > 0) {
        sources.push(playSource('B站正片', mainEps));
      }

      // 附带花絮 / PV 等分区
      for (const sec of season.section || []) {
        const secEps = (sec.episodes || []).map((ep) => {
          const title = [ep.title, ep.long_title].filter(Boolean).join(' ') || '相关视频';
          const playPayload = JSON.stringify({
            kind: 'pgc',
            epId: ep.id,
            cid: ep.cid,
            bvid: ep.bvid,
            aid: ep.aid,
          });
          return playEpisode(title, Buffer.from(playPayload, 'utf8').toString('base64url'));
        });
        if (secEps.length > 0) {
          sources.push(playSource(sec.title || '相关内容', secEps));
        }
      }

      return vodDetail({
        id,
        name: season.title || season.season_title || 'B站影视',
        pic: normalizePic(season.cover),
        year: season.publish?.pub_time?.slice(0, 4) || '',
        area: (season.areas || []).map((a) => a.name).join(' / '),
        actor: season.actors || '',
        remarks: season.new_ep?.desc || season.subtitle || '',
        content: season.evaluate || '',
        sources,
      });
    }

    // 2. 普通 UP 主视频 / 多 P / 合集
    const query = id.startsWith('av:')
      ? `aid=${encodeURIComponent(id.slice(3))}`
      : `bvid=${encodeURIComponent(id.replace(/^bv:/, ''))}`;
    const res = await biliGet(`https://api.bilibili.com/x/web-interface/view?${query}`, cookie);
    const v = res?.data;
    if (!v) return null;

    const sources = [];
    const pages = Array.isArray(v.pages) && v.pages.length > 0 ? v.pages : [{ page: 1, cid: v.cid, part: v.title }];
    const pEpisodes = pages.map((p) => {
      const label = pages.length > 1 ? `P${p.page} ${p.part || ''}`.trim() : '正片';
      const playPayload = JSON.stringify({
        kind: 'ugc',
        bvid: v.bvid,
        aid: v.aid,
        cid: p.cid,
      });
      return playEpisode(label, Buffer.from(playPayload, 'utf8').toString('base64url'));
    });
    sources.push(playSource('B站视频', pEpisodes));

    // 如果属于合集，额外提供整套合集分集线路
    const ugcSections = v.ugc_season?.sections || [];
    for (const sec of ugcSections) {
      const eps = (sec.episodes || []).map((ep) => {
        const playPayload = JSON.stringify({
          kind: 'ugc',
          bvid: ep.bvid,
          aid: ep.aid,
          cid: ep.cid,
        });
        return playEpisode(ep.title || '合集视频', Buffer.from(playPayload, 'utf8').toString('base64url'));
      });
      if (eps.length > 1) {
        sources.push(playSource(`合集: ${sec.title || v.ugc_season.title || '全部'}`, eps));
      }
    }

    return vodDetail({
      id: `bv:${v.bvid}`,
      name: v.title,
      pic: normalizePic(v.pic),
      year: v.pubdate ? new Date(v.pubdate * 1000).getFullYear().toString() : '',
      director: v.owner?.name || '',
      remarks: formatDuration(v.duration),
      typeName: v.tname || '',
      content: v.desc || '',
      sources,
    });
  }

  return {
    meta: {
      key: 'bilibili',
      name: 'Bilibili 大会员',
      type: 3,
      searchable: 1,
      quickSearch: 1,
      filterable: 0,
    },

    matchBiliUrl,
    extractVodIdFromUrl,
    getDetailById,

    /**
     * 提供给 /website 面板检测 Cookie 与大会员状态
     */
    async checkStatus() {
      const nav = await ensureNav(true);
      if (!nav.isLogin) {
        throw new Error('未登录或 Bilibili Cookie 无效（请确保包含 SESSDATA）');
      }
      return {
        ok: true,
        uname: nav.uname,
        isVip: nav.isVip,
        vipLabel: nav.vipLabel,
      };
    },

    async init() {
      return {};
    },

    async home() {
      return homeResult(BILI_CLASSES, {});
    },

    async category(req) {
      const body = req.body || {};
      const tid = String(body.id || 'hot').trim();
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));
      const { cookie } = await ensureNav();

      // 1. 全站热门
      if (tid === 'hot') {
        const res = await biliGet(
          `https://api.bilibili.com/x/web-interface/popular?ps=20&pn=${page}`,
          cookie,
        );
        const list = (res?.data?.list || []).map((v) =>
          vodItem({
            id: `bv:${v.bvid}`,
            name: v.title,
            pic: normalizePic(v.pic),
            remarks: `${v.owner?.name || ''} · ${formatDuration(v.duration)}`.replace(/^ · /, ''),
          }),
        );
        return listResult({ page, pagecount: res?.data?.no_more ? page : page + 1, list });
      }

      // 2. PGC 番剧 / 国创 / 电影 / 电视剧 / 纪录片 / 综艺
      if (tid.startsWith('pgc_')) {
        const seasonType = tid.slice(4);
        const res = await biliGet(
          `https://api.bilibili.com/pgc/season/index/result?season_type=${seasonType}&type=1&page=${page}&pagesize=20&order=2&sort=0`,
          cookie,
        );
        const items = res?.data?.list || [];
        const list = items.map((item) =>
          vodItem({
            id: `ss:${item.season_id}`,
            name: item.title,
            pic: normalizePic(item.cover),
            remarks: [item.badge, item.index_show].filter(Boolean).join(' · '),
          }),
        );
        return listResult({
          page,
          pagecount: res?.data?.has_next ? page + 1 : page,
          list,
        });
      }

      // 3. 分区排行榜
      if (tid.startsWith('rid_')) {
        const rid = tid.slice(4);
        const res = await biliGet(
          `https://api.bilibili.com/x/web-interface/ranking/v2?rid=${rid}&type=all`,
          cookie,
        );
        const list = (res?.data?.list || []).map((v) =>
          vodItem({
            id: `bv:${v.bvid}`,
            name: v.title,
            pic: normalizePic(v.pic),
            remarks: `${v.owner?.name || ''} · ${formatDuration(v.duration)}`.replace(/^ · /, ''),
          }),
        );
        return listResult({ page: 1, pagecount: 1, list });
      }

      // 4. 我的稍后再看
      if (tid === 'toview') {
        const res = await biliGet('https://api.bilibili.com/x/v2/history/toview', cookie);
        const rawList = res?.data?.list || [];
        if (rawList.length === 0) {
          return listResult({
            page: 1,
            pagecount: 1,
            list: [
              vodItem({
                id: '__tip__',
                name: '稍后再看为空（或尚未配置 B站 Cookie）',
                remarks: '去 /website 配置',
              }),
            ],
          });
        }
        const list = rawList.map((v) =>
          vodItem({
            id: `bv:${v.bvid}`,
            name: v.title,
            pic: normalizePic(v.pic),
            remarks: `${v.owner?.name || ''} · ${formatDuration(v.duration)}`.replace(/^ · /, ''),
          }),
        );
        return listResult({ page: 1, pagecount: 1, list });
      }

      return listResult({ page, pagecount: 1, list: [] });
    },

    async detail(req) {
      const ids = Array.isArray(req.body?.id) ? req.body.id : [req.body?.id];
      const targetId = String(ids[0] || '').trim();
      if (!targetId || targetId === '__tip__') {
        return detailResult([
          vodDetail({
            id: '__tip__',
            name: '请配置 Bilibili 大会员 Cookie',
            content: '打开管理后台 /website -> 账号凭证，填写包含 SESSDATA 的 B站 Cookie 即可解锁 4K/1080P60 大会员画质、番剧影视和「稍后再看」。',
          }),
        ]);
      }

      const detail = await getDetailById(targetId);
      return detailResult(detail ? [detail] : []);
    },

    async play(req) {
      const rawId = String(req.body?.id || '').trim();
      if (!rawId) return playResult({ parse: 0, url: '' });

      let payload;
      try {
        payload = JSON.parse(Buffer.from(rawId, 'base64url').toString('utf8'));
      } catch {
        return playResult({ parse: 0, url: '' });
      }

      const { cookie } = await ensureNav();
      let playData;

      if (payload.kind === 'pgc') {
        const url = new URL('https://api.bilibili.com/pgc/player/web/playurl');
        if (payload.epId) url.searchParams.set('ep_id', String(payload.epId));
        if (payload.cid) url.searchParams.set('cid', String(payload.cid));
        url.searchParams.set('qn', '127');
        url.searchParams.set('fnval', '4048');
        url.searchParams.set('fnver', '0');
        url.searchParams.set('fourk', '1');
        const res = await biliGet(url.toString(), cookie);
        playData = res?.result || res?.data;
      } else {
        const res = await wbiGet('https://api.bilibili.com/x/player/wbi/playurl', {
          bvid: payload.bvid || '',
          avid: payload.aid || '',
          cid: payload.cid || '',
          qn: 127,
          fnval: 4048,
          fnver: 0,
          fourk: 1,
        });
        playData = res?.data;
      }

      const playHeader = {
        Referer: BILI_REFERER,
        'User-Agent': BILI_UA,
      };
      const extra = payload.cid
        ? { danmaku: `https://api.bilibili.com/x/v1/dm/list.so?oid=${payload.cid}` }
        : undefined;

      // 优先使用 DASH 生成按画质分组的本地 MPD（原生支持 4K / HDR / 1080P60 + 独立音频）
      const dash = playData?.dash;
      if (dash && Array.isArray(dash.video) && dash.video.length > 0) {
        const audios = Array.isArray(dash.audio) ? [...dash.audio] : [];
        audios.sort((a, b) => Number(b.bandwidth || 0) - Number(a.bandwidth || 0));
        const bestAudio = audios[0] || null;

        // 每个清晰度 ID 选一个最优编码流（优先 avc/hevc 兼容性更好）
        const byQn = new Map();
        for (const v of dash.video) {
          const qn = Number(v.id || 0);
          const existing = byQn.get(qn);
          const score = (item) => {
            const codec = String(item.codecs || '').toLowerCase();
            if (codec.startsWith('avc')) return 3;
            if (codec.startsWith('hev') || codec.startsWith('hvc')) return 2;
            return 1;
          };
          if (!existing || score(v) > score(existing)) {
            byQn.set(qn, v);
          }
        }

        const sortedQns = Array.from(byQn.keys()).sort((a, b) => b - a);
        const origin = getRequestOrigin(req);
        const urlList = [];

        for (const qn of sortedQns) {
          const videoStream = byQn.get(qn);
          const mpdXml = buildDashMpdXml({
            duration: dash.duration || Math.round((playData?.timelength || 0) / 1000),
            video: videoStream,
            audio: bestAudio,
            origin,
          });
          const token = putMpd(mpdXml);
          const label = QUALITY_LABELS[qn] || `${qn}P`;
          urlList.push(label, `${origin}/spider/bilibili/3/proxy/mpd/${token}.mpd`);
        }

        return playResult({
          parse: 0,
          url: urlList,
          header: playHeader,
          format: 'application/dash+xml',
          extra,
        });
      }

      // 回退：直链 durl（MP4 / FLV）
      const durl = playData?.durl?.[0]?.url;
      if (durl) {
        return playResult({
          parse: 0,
          url: durl,
          header: playHeader,
          extra,
        });
      }

      return playResult({ parse: 0, url: '' });
    },

    async proxy(req, reply) {
      const provider = String(req.params?.provider || '');
      const wildcard = String(req.params?.['*'] || '');

      // 1. 分片流式代理：自动补齐 Referer + UA + 透传 Range，解决 B站 CDN 403 导致播放失败
      if (provider === 'seg' || wildcard.startsWith('seg/')) {
        const rawEncoded = String(
          req.query?.url ||
          req.params?.sessionId ||
          wildcard.replace(/^seg\//, ''),
        ).replace(/\.m4s$/i, '').trim();
        if (!rawEncoded) return reply.code(400).send('Missing segment url');

        let targetUrl = '';
        try {
          targetUrl = Buffer.from(rawEncoded, 'base64url').toString('utf8');
        } catch {
          return reply.code(400).send('Invalid segment url');
        }
        if (!/^https?:\/\//i.test(targetUrl)) {
          return reply.code(400).send('Invalid target url');
        }

        const headers = {
          Referer: BILI_REFERER,
          'User-Agent': BILI_UA,
        };
        if (req.headers?.range) {
          headers.Range = req.headers.range;
        }

        const upstream = await fetch(targetUrl, {
          headers,
          signal: AbortSignal.timeout(30000),
        });
        reply.code(upstream.status);
        for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
          const val = upstream.headers.get(h);
          if (val) reply.header(h, val);
        }
        if (!upstream.body) return reply.send();
        return reply.send(Readable.fromWeb(upstream.body));
      }

      // 2. MPD 清单代理
      const rawTail = String(req.params?.sessionId || wildcard || '');
      const token = rawTail.replace(/^mpd\//, '').replace(/\.mpd$/i, '').trim();
      const entry = mpdCache.get(token);
      if (!entry) {
        return reply.code(404).send('MPD expired or not found');
      }
      reply.type('application/dash+xml; charset=utf-8');
      return entry.xml;
    },

    async search(req) {
      const body = req.body || {};
      const wd = String(body.wd ?? body.key ?? '').trim();
      const page = Math.max(1, toPositiveInt(body.page ?? body.pg, 1));
      if (!wd) return listResult({ page, pagecount: 1, list: [] });

      const list = [];
      const seen = new Set();

      // 并行搜索：影视剧 + 番剧 + 普通视频
      const tasks = [
        wbiGet('https://api.bilibili.com/x/web-interface/wbi/search/type', {
          search_type: 'media_ft',
          keyword: wd,
          page,
        }).catch(() => null),
        wbiGet('https://api.bilibili.com/x/web-interface/wbi/search/type', {
          search_type: 'media_bangumi',
          keyword: wd,
          page,
        }).catch(() => null),
        wbiGet('https://api.bilibili.com/x/web-interface/wbi/search/type', {
          search_type: 'video',
          keyword: wd,
          page,
        }).catch(() => null),
      ];

      const [ftRes, bgmRes, vidRes] = await Promise.all(tasks);

      for (const res of [ftRes, bgmRes]) {
        for (const item of res?.data?.result || []) {
          const id = `ss:${item.season_id}`;
          if (seen.has(id)) continue;
          seen.add(id);
          list.push(
            vodItem({
              id,
              name: stripEmTags(item.title),
              pic: normalizePic(item.cover),
              remarks: item.season_type_name || item.index_show || 'B站影视',
            }),
          );
        }
      }

      for (const item of vidRes?.data?.result || []) {
        if (!item.bvid) continue;
        const id = `bv:${item.bvid}`;
        if (seen.has(id)) continue;
        seen.add(id);
        list.push(
          vodItem({
            id,
            name: stripEmTags(item.title),
            pic: normalizePic(item.pic),
            remarks: [item.author, item.duration].filter(Boolean).join(' · '),
          }),
        );
      }

      return listResult({
        page,
        pagecount: Math.max(1, Number(vidRes?.data?.numPages || 1)),
        limit: list.length,
        total: list.length,
        list,
      });
    },
  };
}
