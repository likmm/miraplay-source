import crypto from 'node:crypto';
import { request } from '../../core/http.js';
import { formatFileSize, isVideoFile, naturalSortByName } from './utils.js';

const BAIDU_URL_RE = /(?:pan|yun)\.baidu\.com\/s\/1?([a-zA-Z0-9_-]+)/i;
const BAIDU_SITE = 'https://pan.baidu.com';
const BAIDU_APP_VERSION = '11.10.4';
const BAIDU_APP_UA = `netdisk;${BAIDU_APP_VERSION};22081212C;android-android;13;JSbridge4.4.0;jointBridge;1.1.0;`;
const BAIDU_CHANNEL = 'android_13_22081212C_bd-netdisk_1523a';
const BAIDU_PLAYER_UA = 'com.android.chrome/131.0.6778.200 (Linux;Android 10) AndroidXMedia3/1.5.1';

function setCookieKey(cookieStr, key, val) {
  if (!val) return String(cookieStr || '');
  const parts = [];
  for (const seg of String(cookieStr || '').replace(/; /g, ';').split(';')) {
    const idx = seg.indexOf('=');
    if (idx <= 0) continue;
    const k = seg.slice(0, idx).trim();
    const v = seg.slice(idx + 1).trim();
    if (k !== key && v) parts.push(`${k}=${v}`);
  }
  parts.push(`${key}=${val}`);
  return parts.join('; ');
}

function getCookieKey(cookieStr, key) {
  for (const seg of String(cookieStr || '').replace(/; /g, ';').split(';')) {
    const idx = seg.indexOf('=');
    if (idx <= 0) continue;
    if (seg.slice(0, idx).trim() === key) return seg.slice(idx + 1).trim();
  }
  return '';
}

function buildDeviceId(cookie) {
  const hash = crypto.createHash('md5').update(String(cookie || 'default')).digest('hex').toUpperCase();
  return `${hash}|0`;
}

/**
 * 百度网盘驱动（完整重构对齐可用协议：
 * - /share/list 直取分享目录，不再爬 HTML 网页
 * - /share/transfer 转存到临时目录
 * - /api/mediainfo (origin=dlna) 一步获取 SVIP 原画直链 + 302 追踪真实 CDN
 * - /api/streaming 云端 1080P 流作为备选线路
 * ）
 */
export class BaiduDriver {
  constructor(getOptions) {
    this.provider = 'baidu';
    this.label = '百度网盘';
    this.getOptions = getOptions;
    this.savedPathCache = new Map();
  }

  match(url) {
    return BAIDU_URL_RE.test(String(url || ''));
  }

  parseShareUrl(rawUrl, fallbackPwd = '') {
    const str = String(rawUrl || '').trim();
    const m = str.match(/(?:pan|yun)\.baidu\.com\/s\/([a-zA-Z0-9_-]+)/i);
    if (!m) return null;
    const rawCode = m[1];
    const surl = rawCode.startsWith('1') ? rawCode.slice(1) : rawCode;
    let pwd = String(fallbackPwd || '').trim();
    if (!pwd) {
      const pm = str.match(/[?&](?:pwd|passcode)=([a-zA-Z0-9]+)/i);
      if (pm) pwd = pm[1];
    }
    return { rawCode, surl, pwd };
  }

  buildHeaders(cookie, extra = {}) {
    return {
      Origin: BAIDU_SITE,
      Referer: `${BAIDU_SITE}/`,
      'User-Agent': BAIDU_APP_UA,
      Accept: 'application/json, text/plain, */*',
      ...(cookie ? { Cookie: cookie } : {}),
      ...extra,
    };
  }

  async requireCookie() {
    const opts = await this.getOptions();
    const cookie = String(opts?.cookie || '').trim();
    if (!cookie) {
      throw new Error('未配置百度网盘 Cookie（需包含 BDUSS），请打开「配置|中心」填写');
    }
    return { cookie, opts };
  }

  async checkStatus() {
    const { cookie } = await this.requireCookie();
    const res = await request(`${BAIDU_SITE}/rest/2.0/xpan/nas?method=uinfo`, {
      headers: this.buildHeaders(cookie),
      timeout: 15000,
      responseType: 'json',
    });
    const info = res.data;
    if (!info || Number(info.errno || 0) !== 0) {
      throw new Error(info?.errmsg || '百度网盘 Cookie 无效或已过期');
    }
    const vipNames = { 0: '普通用户', 1: '普通会员', 2: '超级会员 SVIP' };
    return {
      ok: true,
      username: info.baidu_name || info.netdisk_name || String(info.uk || ''),
      vipType: vipNames[info.vip_type] || `VIP(${info.vip_type})`,
      isSvip: Number(info.vip_type) >= 2,
    };
  }

  async listMyFiles(dir = '/', page = 1, num = 100) {
    const { cookie } = await this.requireCookie();
    const cleanDir = dir && dir.startsWith('/') ? dir : `/${dir || ''}`;
    const url = new URL(`${BAIDU_SITE}/api/list`);
    url.searchParams.set('dir', cleanDir);
    url.searchParams.set('order', 'name');
    url.searchParams.set('desc', '0');
    url.searchParams.set('page', String(page));
    url.searchParams.set('num', String(num));
    url.searchParams.set('web', '1');
    url.searchParams.set('clienttype', '0');

    const res = await request(url.toString(), {
      headers: this.buildHeaders(cookie),
      timeout: 15000,
      responseType: 'json',
    });
    if (Number(res.data?.errno || 0) !== 0) {
      throw new Error(`百度网盘读取目录失败 (errno=${res.data?.errno})`);
    }
    const list = res.data?.list || [];
    const items = list
      .filter((item) => Number(item.isdir) === 1 || isVideoFile(item.server_filename))
      .map((item) => ({
        fsId: String(item.fs_id),
        path: item.path,
        name: item.server_filename,
        dir: Number(item.isdir) === 1,
        size: Number(item.size || 0),
        sizeText: formatFileSize(item.size),
        pic: item.thumbs?.url3 || item.thumbs?.url2 || item.thumbs?.url1 || '',
      }));
    return { items, total: items.length };
  }

  async listMyFolderVideos(dirPath, maxDepth = 3) {
    const videos = [];
    const walk = async (dir, depth) => {
      if (depth > maxDepth) return;
      const { items } = await this.listMyFiles(dir, 1, 100);
      for (const item of items) {
        if (item.dir) {
          await walk(item.path, depth + 1);
        } else {
          videos.push({
            provider: 'baidu',
            mode: 'personal',
            fsId: item.fsId,
            path: item.path,
            name: item.sizeText ? `${item.name} [${item.sizeText}]` : item.name,
            rawName: item.name,
            size: item.size,
          });
        }
      }
    };
    await walk(dirPath, 0);
    videos.sort(naturalSortByName);
    return videos;
  }

  async searchMyFiles(keyword, page = 1, num = 50) {
    const { cookie } = await this.requireCookie();
    const url = new URL(`${BAIDU_SITE}/api/search`);
    url.searchParams.set('key', keyword);
    url.searchParams.set('dir', '/');
    url.searchParams.set('recursion', '1');
    url.searchParams.set('page', String(page));
    url.searchParams.set('num', String(num));
    url.searchParams.set('web', '1');

    const res = await request(url.toString(), {
      headers: this.buildHeaders(cookie),
      timeout: 15000,
      responseType: 'json',
    });
    const list = res.data?.list || [];
    const items = list
      .filter((item) => Number(item.isdir) === 1 || isVideoFile(item.server_filename))
      .map((item) => ({
        fsId: String(item.fs_id),
        path: item.path,
        name: item.server_filename,
        dir: Number(item.isdir) === 1,
        size: Number(item.size || 0),
        sizeText: formatFileSize(item.size),
        pic: item.thumbs?.url3 || item.thumbs?.url2 || '',
      }));
    return { items, total: items.length };
  }

  /**
   * 验证分享提取码，返回 randsk（即 BDCLND 值）
   */
  async verifySharePwd(surl, pwd, baseCookie) {
    if (!pwd) return '';
    const verifyUrl = `${BAIDU_SITE}/share/verify?surl=${encodeURIComponent(surl)}&t=${Date.now()}&channel=chunlei&web=1&app_id=250528&clienttype=0`;
    const res = await request(verifyUrl, {
      method: 'POST',
      headers: this.buildHeaders(baseCookie, {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Referer: `${BAIDU_SITE}/share/init?surl=${encodeURIComponent(surl)}`,
      }),
      body: new URLSearchParams({ pwd }).toString(),
      timeout: 15000,
      responseType: 'json',
    });
    if (Number(res.data?.errno || 0) !== 0) {
      throw new Error(res.data?.show_msg || res.data?.errmsg || `百度提取码校验失败 (errno=${res.data?.errno})`);
    }
    return String(res.data?.randsk || '');
  }

  /**
   * 直接调用 /share/list 列出分享视频（无需爬网页 HTML，稳定且速度快）
   */
  async listShareVideos(shareUrl, fallbackPwd = '') {
    const parsed = this.parseShareUrl(shareUrl, fallbackPwd);
    if (!parsed) throw new Error('无效的百度网盘分享链接');

    const opts = await this.getOptions();
    let cookie = String(opts?.cookie || '').trim();
    let randsk = '';
    if (parsed.pwd) {
      randsk = await this.verifySharePwd(parsed.surl, parsed.pwd, cookie);
      if (randsk) {
        // 百度 verify 返回的 randsk 已包含 URL 编码（如 %3D），切勿重复 encodeURIComponent
        const safeRandsk = randsk.includes('%') ? randsk : encodeURIComponent(randsk);
        cookie = setCookieKey(cookie, 'BDCLND', safeRandsk);
      }
    }

    // 1. 直接拉取根目录，同时拿到 uk 和 share_id
    const rootUrl = `${BAIDU_SITE}/share/list?desc=1&showempty=0&page=1&num=100&order=time&shorturl=${encodeURIComponent(parsed.surl)}&root=1`;
    const rootRes = await request(rootUrl, {
      headers: this.buildHeaders(cookie),
      timeout: 15000,
      responseType: 'json',
    });
    if (Number(rootRes.data?.errno || 0) !== 0) {
      throw new Error(`百度分享已失效或需要提取码 (errno=${rootRes.data?.errno})`);
    }

    const shareId = String(rootRes.data?.share_id || rootRes.data?.shareid || '');
    const uk = String(rootRes.data?.uk || '');
    const rootList = Array.isArray(rootRes.data?.list) ? rootRes.data.list : [];
    const title = String(rootRes.data?.title || rootList[0]?.server_filename || parsed.surl);

    const videos = [];
    const visited = new Set();

    const walkList = async (items, depth) => {
      if (depth > 3 || !Array.isArray(items)) return;
      for (const item of items) {
        if (Number(item.isdir) === 1) {
          const dirKey = String(item.path || '');
          if (!dirKey || visited.has(dirKey) || !uk || !shareId) continue;
          visited.add(dirKey);
          const subUrl = `${BAIDU_SITE}/share/list?uk=${encodeURIComponent(uk)}&shareid=${encodeURIComponent(shareId)}&order=other&desc=1&showempty=0&page=1&num=100&dir=${encodeURIComponent(dirKey)}&t=${Date.now() * 1000}`;
          const subRes = await request(subUrl, {
            headers: this.buildHeaders(cookie),
            timeout: 15000,
            responseType: 'json',
          });
          if (Number(subRes.data?.errno || 0) === 0 && Array.isArray(subRes.data?.list)) {
            await walkList(subRes.data.list, depth + 1);
          }
        } else if (isVideoFile(item.server_filename)) {
          const sizeText = formatFileSize(item.size);
          videos.push({
            provider: 'baidu',
            mode: 'share',
            name: sizeText ? `${item.server_filename} [${sizeText}]` : item.server_filename,
            rawName: item.server_filename,
            fsId: String(item.fs_id),
            shareId,
            uk,
            surl: parsed.surl,
            pwd: parsed.pwd,
            randsk: randsk || getCookieKey(cookie, 'BDCLND'),
            size: Number(item.size || 0),
          });
        }
      }
    };

    await walkList(rootList, 0);
    videos.sort(naturalSortByName);

    return {
      provider: 'baidu',
      label: this.label,
      title,
      videos,
    };
  }

  async ensureTempDir(cookie, tempDirPath) {
    const cleanPath = tempDirPath.startsWith('/') ? tempDirPath : `/${tempDirPath}`;
    try {
      await this.listMyFiles(cleanPath, 1, 1);
      return cleanPath;
    } catch {
      const createUrl = `${BAIDU_SITE}/api/create?a=commit&channel=chunlei&web=1&app_id=250528&clienttype=0`;
      await request(createUrl, {
        method: 'POST',
        headers: this.buildHeaders(cookie, {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        }),
        body: new URLSearchParams({
          path: cleanPath,
          isdir: '1',
          block_list: '[]',
        }).toString(),
        timeout: 15000,
        responseType: 'json',
      });
      return cleanPath;
    }
  }

  async cleanupTempDir(cookie, tempDirPath, maxKeep = 15) {
    try {
      const url = new URL(`${BAIDU_SITE}/api/list`);
      url.searchParams.set('dir', tempDirPath);
      url.searchParams.set('order', 'time');
      url.searchParams.set('desc', '1');
      url.searchParams.set('page', '1');
      url.searchParams.set('num', '100');
      url.searchParams.set('web', '1');
      const res = await request(url.toString(), {
        headers: this.buildHeaders(cookie),
        timeout: 15000,
        responseType: 'json',
      });
      const files = res.data?.list || [];
      if (files.length <= maxKeep) return;
      const toDelete = files.slice(maxKeep).map((f) => f.path).filter(Boolean);
      if (toDelete.length === 0) return;
      const delUrl = `${BAIDU_SITE}/api/filemanager?opera=delete&async=2&onnest=fail&channel=chunlei&web=1&app_id=250528&clienttype=0`;
      await request(delUrl, {
        method: 'POST',
        headers: this.buildHeaders(cookie, {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        }),
        body: new URLSearchParams({ filelist: JSON.stringify(toDelete) }).toString(),
        timeout: 15000,
        responseType: 'json',
      });
    } catch {
      // 忽略清理异常
    }
  }

  async transferShareFile(cookie, payload, tempDirPath) {
    const cacheKey = `${payload.shareId}:${payload.fsId}`;
    const cached = this.savedPathCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 20 * 60 * 1000) {
      return cached.path;
    }

    let workCookie = cookie;
    if (payload.randsk) {
      const val = payload.randsk.includes('%') ? payload.randsk : encodeURIComponent(payload.randsk);
      workCookie = setCookieKey(workCookie, 'BDCLND', val);
    } else if (payload.pwd) {
      const randsk = await this.verifySharePwd(payload.surl, payload.pwd, workCookie);
      if (randsk) workCookie = setCookieKey(workCookie, 'BDCLND', encodeURIComponent(randsk));
    }

    const url = `${BAIDU_SITE}/share/transfer?shareid=${encodeURIComponent(payload.shareId)}&from=${encodeURIComponent(payload.uk)}&ondup=newcopy`;
    const res = await request(url, {
      method: 'POST',
      headers: this.buildHeaders(workCookie, {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      }),
      body: new URLSearchParams({
        fsidlist: `[${payload.fsId}]`,
        path: tempDirPath,
      }).toString(),
      timeout: 15000,
      responseType: 'json',
    });

    if (Number(res.data?.errno || 0) !== 0 && Number(res.data?.errno || 0) !== 12) {
      throw new Error(res.data?.show_msg || res.data?.errmsg || `百度转存失败 (errno=${res.data?.errno})`);
    }

    const savedPath = res.data?.extra?.list?.[0]?.to || `${tempDirPath.replace(/\/$/, '')}/${payload.rawName}`;
    this.savedPathCache.set(cacheKey, { path: savedPath, at: Date.now() });
    if (this.savedPathCache.size > 100) {
      const oldest = this.savedPathCache.keys().next().value;
      if (oldest) this.savedPathCache.delete(oldest);
    }
    return savedPath;
  }

  /**
   * 跟踪一次 302 拿到真实 CDN 直链（避免部分播放器不带 UA 跟踪重定向）
   */
  async resolveRedirect(dlink, headers) {
    try {
      const raw = await request(dlink, {
        method: 'GET',
        headers,
        redirect: 'manual',
        timeout: 12000,
        responseType: 'raw',
      });
      const loc = raw.headers?.get?.('location') || '';
      return loc || dlink;
    } catch {
      return dlink;
    }
  }

  /**
   * 通过官方 /api/mediainfo (origin=dlna) 获取 SVIP 原画直链
   */
  async getMediaInfoDirectUrl(cookie, filePath) {
    const cuid = buildDeviceId(cookie);
    const url = new URL(`${BAIDU_SITE}/api/mediainfo`);
    url.searchParams.set('type', 'M3U8_FLV_264_480');
    url.searchParams.set('path', filePath);
    url.searchParams.set('origin', 'dlna');
    url.searchParams.set('check_blue', '1');
    url.searchParams.set('app_id', '250528');
    url.searchParams.set('devuid', cuid);
    url.searchParams.set('clienttype', '80');
    url.searchParams.set('channel', BAIDU_CHANNEL);
    url.searchParams.set('network_type', 'wifi');
    url.searchParams.set('version', BAIDU_APP_VERSION);

    const res = await request(url.toString(), {
      headers: this.buildHeaders(cookie),
      timeout: 15000,
      responseType: 'json',
    });
    const dlink = res.data?.info?.dlink || '';
    if (!dlink) {
      throw new Error(res.data?.errmsg || `百度原画直链获取失败 (errno=${res.data?.errno ?? 'unknown'})`);
    }
    const playerHeaders = { 'User-Agent': BAIDU_PLAYER_UA };
    const finalUrl = await this.resolveRedirect(dlink, playerHeaders);
    return {
      url: finalUrl,
      header: playerHeaders,
    };
  }

  /**
   * 云端 1080P M3U8 转码流（备选线路）
   */
  async getStreamingM3u8(cookie, filePath) {
    const cuid = buildDeviceId(cookie);
    const infoUrl = new URL(`${BAIDU_SITE}/api/mediainfo`);
    infoUrl.searchParams.set('type', 'M3U8_AUTO_1080');
    infoUrl.searchParams.set('path', filePath);
    infoUrl.searchParams.set('app_id', '250528');
    infoUrl.searchParams.set('devuid', cuid);
    infoUrl.searchParams.set('clienttype', '80');
    infoUrl.searchParams.set('channel', BAIDU_CHANNEL);
    infoUrl.searchParams.set('network_type', 'wifi');
    infoUrl.searchParams.set('version', BAIDU_APP_VERSION);

    let adToken = '';
    try {
      const infoRes = await request(infoUrl.toString(), {
        headers: this.buildHeaders(cookie),
        timeout: 12000,
        responseType: 'json',
      });
      adToken = infoRes.data?.info?.adToken || '';
    } catch {
      // 无 adToken 时继续尝试直连 streaming
    }

    const streamUrl = new URL(`${BAIDU_SITE}/api/streaming`);
    streamUrl.searchParams.set('path', filePath);
    streamUrl.searchParams.set('type', 'M3U8_AUTO_1080');
    streamUrl.searchParams.set('app_id', '250528');
    streamUrl.searchParams.set('clienttype', '80');
    streamUrl.searchParams.set('ehps', '1');
    streamUrl.searchParams.set('esl', '1');
    streamUrl.searchParams.set('isplayer', '1');
    if (adToken) streamUrl.searchParams.set('adToken', adToken);

    return {
      url: streamUrl.toString(),
      format: 'application/vnd.apple.mpegurl',
      header: {
        Cookie: cookie,
        Referer: `${BAIDU_SITE}/`,
        'User-Agent': BAIDU_APP_UA,
      },
    };
  }

  async resolvePlay(payload) {
    const { cookie, opts } = await this.requireCookie();
    let targetPath = payload.path;

    // 分享链接先转存至临时目录再播放
    if (payload.mode !== 'personal') {
      const tempDirPath = await this.ensureTempDir(cookie, opts?.tempDirPath || '/MiraPlay_Temp');
      targetPath = await this.transferShareFile(cookie, payload, tempDirPath);
      this.cleanupTempDir(cookie, tempDirPath, Number(opts?.maxTempFiles || 15));
    }

    if (payload.quality === 'transcode') {
      return this.getStreamingM3u8(cookie, targetPath);
    }

    try {
      return await this.getMediaInfoDirectUrl(cookie, targetPath);
    } catch {
      return this.getStreamingM3u8(cookie, targetPath);
    }
  }
}
