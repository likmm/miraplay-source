import { request } from '../../core/http.js';
import { formatFileSize, isVideoFile, naturalSortByName } from './utils.js';

const BAIDU_URL_RE = /(?:pan|yun)\.baidu\.com\/s\/1?([a-zA-Z0-9_-]+)/i;
const BAIDU_SITE = 'https://pan.baidu.com';
const BAIDU_WEB_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BAIDU_NETDISK_UA = 'netdisk;P2SP;3.0.10.22;mac;macOS';

function extractCookieValue(cookieStr, key) {
  const m = String(cookieStr || '').match(new RegExp(`(?:^|;\\s*)${key}=([^;]+)`));
  return m ? m[1].trim() : '';
}

function mergeSetCookies(baseCookie, headers) {
  let rawSetCookie = [];
  if (typeof headers?.getSetCookie === 'function') {
    rawSetCookie = headers.getSetCookie();
  } else if (typeof headers?.get === 'function') {
    const single = headers.get('set-cookie');
    if (single) rawSetCookie = single.split(/,(?=[^;]+=)/);
  }
  if (!rawSetCookie || rawSetCookie.length === 0) return baseCookie;
  const map = new Map();
  for (const part of String(baseCookie || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) map.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
  }
  for (const sc of rawSetCookie) {
    const pair = String(sc).split(';')[0];
    const idx = pair.indexOf('=');
    if (idx > 0) map.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

/**
 * 百度网盘驱动（适配 SVIP 会员：分享解析、自动转存清理、原画直链 + 1080P M3U8、个人网盘浏览与搜索）
 */
export class BaiduDriver {
  constructor(getOptions) {
    this.provider = 'baidu';
    this.label = '百度网盘';
    this.getOptions = getOptions;
    this.bdstokenCache = { cookieKey: '', token: '', fetchedAt: 0 };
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
      Referer: 'https://pan.baidu.com/disk/main',
      Origin: 'https://pan.baidu.com',
      'User-Agent': BAIDU_WEB_UA,
      ...(cookie ? { Cookie: cookie } : {}),
      ...extra,
    };
  }

  async requireCookie() {
    const opts = await this.getOptions();
    const cookie = String(opts?.cookie || '').trim();
    if (!cookie) {
      throw new Error('未配置百度网盘 Cookie（需包含 BDUSS），请打开 /website 填写');
    }
    return { cookie, opts };
  }

  async getBdsToken(cookie) {
    const key = cookie.slice(0, 48);
    if (
      this.bdstokenCache.cookieKey === key &&
      this.bdstokenCache.token &&
      Date.now() - this.bdstokenCache.fetchedAt < 30 * 60 * 1000
    ) {
      return this.bdstokenCache.token;
    }

    const res = await request(`${BAIDU_SITE}/api/gettemplatevariable?fields=${encodeURIComponent('["bdstoken","username","uk"]')}`, {
      headers: this.buildHeaders(cookie),
      timeout: 15000,
      responseType: 'json',
    });
    const token = res.data?.result?.bdstoken || '';
    if (token) {
      this.bdstokenCache = { cookieKey: key, token, fetchedAt: Date.now() };
    }
    return token;
  }

  /**
   * 检测百度网盘 Cookie 有效性与 SVIP 状态
   */
  async checkStatus() {
    const { cookie } = await this.requireCookie();
    const res = await request(
      `${BAIDU_SITE}/rest/2.0/xpan/nas?method=uinfo`,
      {
        headers: this.buildHeaders(cookie),
        timeout: 15000,
        responseType: 'json',
      },
    );
    const info = res.data;
    if (!info || info.errno !== 0) {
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

  /**
   * 浏览个人百度网盘目录
   */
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
    if (res.data?.errno !== 0) {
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

  /**
   * 递归列出个人百度某个文件夹内的全部视频
   */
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

  /**
   * 搜索个人百度网盘中的视频文件
   */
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
   * 校验分享提取码并拿到包含 BDCLND 的会话 Cookie
   */
  async verifyShareCookie(surl, pwd, baseCookie) {
    let cookie = baseCookie;
    if (pwd) {
      const verifyUrl = `${BAIDU_SITE}/share/verify?surl=${encodeURIComponent(surl)}&t=${Date.now()}&channel=chunlei&web=1&app_id=250528&clienttype=0`;
      const res = await request(verifyUrl, {
        method: 'POST',
        headers: this.buildHeaders(cookie, {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Referer: `${BAIDU_SITE}/share/init?surl=${encodeURIComponent(surl)}`,
        }),
        body: new URLSearchParams({ pwd, vcode: '', vcode_str: '' }).toString(),
        timeout: 15000,
        responseType: 'json',
      });
      if (res.data?.errno !== 0) {
        throw new Error(`百度网盘提取码验证失败 (errno=${res.data?.errno})`);
      }
      cookie = mergeSetCookies(cookie, res.headers);
      if (res.data?.randsk && !extractCookieValue(cookie, 'BDCLND')) {
        cookie = `${cookie}; BDCLND=${encodeURIComponent(res.data.randsk)}`;
      }
    }
    return cookie;
  }

  /**
   * 获取分享链接元信息（shareid / uk / root list）
   */
  async fetchSharePageMeta(rawCode, cookie) {
    const pageUrl = `${BAIDU_SITE}/s/${rawCode}`;
    const res = await request(pageUrl, {
      headers: this.buildHeaders(cookie, {
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      }),
      timeout: 15000,
      responseType: 'text',
    });
    const html = res.data || '';
    const shareId = html.match(/"shareid"\s*:\s*(\d+)/)?.[1] || html.match(/shareid\s*[:=]\s*(\d+)/)?.[1];
    const uk = html.match(/"uk"\s*:\s*(\d+)/)?.[1] || html.match(/share_uk\s*[:=]\s*"?(\d+)/)?.[1];
    const title =
      html.match(/<title>([^<]+)<\/title>/i)?.[1]?.replace(/_免费高速下载\|百度网盘.*$/, '').trim() ||
      rawCode;
    return {
      shareId,
      uk,
      title,
      cookie: mergeSetCookies(cookie, res.headers),
    };
  }

  /**
   * 列出百度分享链接下的全部视频
   */
  async listShareVideos(shareUrl, fallbackPwd = '') {
    const parsed = this.parseShareUrl(shareUrl, fallbackPwd);
    if (!parsed) throw new Error('无效的百度网盘分享链接');

    const opts = await this.getOptions();
    let cookie = String(opts?.cookie || '').trim();
    cookie = await this.verifyShareCookie(parsed.surl, parsed.pwd, cookie);

    const meta = await this.fetchSharePageMeta(parsed.rawCode, cookie);
    cookie = meta.cookie;
    const randsk = extractCookieValue(cookie, 'BDCLND');

    const videos = [];
    const fetchList = async ({ dir = '', root = 1, page = 1 }) => {
      const url = new URL(`${BAIDU_SITE}/share/list`);
      url.searchParams.set('shorturl', parsed.surl);
      if (meta.shareId) url.searchParams.set('shareid', meta.shareId);
      if (meta.uk) url.searchParams.set('uk', meta.uk);
      url.searchParams.set('root', String(root));
      if (dir) url.searchParams.set('dir', dir);
      url.searchParams.set('page', String(page));
      url.searchParams.set('num', '100');
      url.searchParams.set('order', 'name');
      url.searchParams.set('web', '1');
      url.searchParams.set('channel', 'chunlei');
      url.searchParams.set('app_id', '250528');
      url.searchParams.set('clienttype', '0');

      const res = await request(url.toString(), {
        headers: this.buildHeaders(cookie, {
          Referer: `${BAIDU_SITE}/s/${parsed.rawCode}`,
        }),
        timeout: 15000,
        responseType: 'json',
      });
      if (res.data?.errno !== 0) {
        throw new Error(`百度网盘获取分享列表失败 (errno=${res.data?.errno})`);
      }
      return {
        shareId: String(res.data?.share_id || meta.shareId || ''),
        uk: String(res.data?.uk || meta.uk || ''),
        list: res.data?.list || [],
      };
    };

    const walk = async (dir, root, depth) => {
      if (depth > 4) return;
      const data = await fetchList({ dir, root, page: 1 });
      const shareId = data.shareId || meta.shareId;
      const uk = data.uk || meta.uk;

      for (const item of data.list) {
        if (Number(item.isdir) === 1) {
          await walk(item.path, 0, depth + 1);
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
            randsk,
            size: Number(item.size || 0),
          });
        }
      }
    };

    await walk('', 1, 0);
    videos.sort(naturalSortByName);

    return {
      provider: 'baidu',
      label: this.label,
      title: meta.title,
      videos,
    };
  }

  async ensureTempDir(cookie, tempDirPath, bdstoken) {
    const cleanPath = tempDirPath.startsWith('/') ? tempDirPath : `/${tempDirPath}`;
    try {
      await this.listMyFiles(cleanPath, 1, 1);
      return cleanPath;
    } catch {
      const url = `${BAIDU_SITE}/api/create?a=commit&channel=chunlei&web=1&app_id=250528&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`;
      await request(url, {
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

  async cleanupTempDir(cookie, tempDirPath, maxKeep = 15, bdstoken = '') {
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
      const delUrl = `${BAIDU_SITE}/api/filemanager?opera=delete&async=2&onnest=fail&channel=chunlei&web=1&app_id=250528&bdstoken=${encodeURIComponent(bdstoken)}&clienttype=0`;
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

  async transferShareFile(cookie, payload, tempDirPath, bdstoken) {
    let workCookie = cookie;
    if (payload.randsk && !extractCookieValue(workCookie, 'BDCLND')) {
      workCookie = `${workCookie}; BDCLND=${payload.randsk}`;
    } else if (payload.pwd) {
      workCookie = await this.verifyShareCookie(payload.surl, payload.pwd, workCookie);
    }

    const url = new URL(`${BAIDU_SITE}/share/transfer`);
    url.searchParams.set('shareid', String(payload.shareId));
    url.searchParams.set('from', String(payload.uk));
    url.searchParams.set('ondup', 'newcopy');
    url.searchParams.set('async', '1');
    url.searchParams.set('channel', 'chunlei');
    url.searchParams.set('web', '1');
    url.searchParams.set('app_id', '250528');
    url.searchParams.set('bdstoken', bdstoken);
    url.searchParams.set('clienttype', '0');

    const res = await request(url.toString(), {
      method: 'POST',
      headers: this.buildHeaders(workCookie, {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Referer: `${BAIDU_SITE}/s/1${payload.surl}`,
      }),
      body: new URLSearchParams({
        fsidlist: `[${payload.fsId}]`,
        path: tempDirPath,
      }).toString(),
      timeout: 15000,
      responseType: 'json',
    });

    if (res.data?.errno !== 0 && res.data?.errno !== 12) {
      throw new Error(`百度网盘转存失败 (errno=${res.data?.errno})，请检查 Cookie 与空间`);
    }

    const transferred = res.data?.extra?.list?.[0]?.to;
    if (transferred) return transferred;
    return `${tempDirPath.replace(/\/$/, '')}/${payload.rawName}`;
  }

  /**
   * 获取个人文件播放地址（SVIP 原画直链 + 云端 1080P/720P M3U8）
   */
  async getStreamsForPath(cookie, filePath, fsId = '') {
    const urls = [];

    // 1. 尝试获取 SVIP 高速原画直链 (locatedownload)
    try {
      const locateUrl = new URL('https://d.pcs.baidu.com/rest/2.0/pcs/file');
      locateUrl.searchParams.set('method', 'locatedownload');
      locateUrl.searchParams.set('app_id', '250528');
      locateUrl.searchParams.set('path', filePath);
      locateUrl.searchParams.set('ver', '4.0');
      locateUrl.searchParams.set('dtype', '1');
      locateUrl.searchParams.set('esl', '1');
      locateUrl.searchParams.set('ehps', '0');

      const res = await request(locateUrl.toString(), {
        headers: {
          Cookie: cookie,
          'User-Agent': BAIDU_NETDISK_UA,
        },
        timeout: 15000,
        responseType: 'json',
      });
      const directList = res.data?.urls || [];
      if (directList.length > 0 && directList[0]?.url) {
        urls.push('SVIP原画直链', directList[0].url);
      }
    } catch {
      // 回退到 xpan dlink 或 streaming
    }

    // 2. 尝试 xpan filemetas dlink
    if (urls.length === 0 && fsId) {
      try {
        const metaUrl = new URL(`${BAIDU_SITE}/rest/2.0/xpan/multimedia`);
        metaUrl.searchParams.set('method', 'filemetas');
        metaUrl.searchParams.set('dlink', '1');
        metaUrl.searchParams.set('fsids', `[${fsId}]`);
        const res = await request(metaUrl.toString(), {
          headers: this.buildHeaders(cookie, { 'User-Agent': BAIDU_NETDISK_UA }),
          timeout: 15000,
          responseType: 'json',
        });
        const dlink = res.data?.list?.[0]?.dlink;
        if (dlink) {
          urls.push('原画直链', dlink);
        }
      } catch {
        // 忽略
      }
    }

    // 3. 附带百度云端 M3U8 流畅转码流作为备选画质
    const buildStreamingUrl = (type) =>
      `${BAIDU_SITE}/api/streaming?path=${encodeURIComponent(filePath)}&type=${type}&app_id=250528&clienttype=0`;

    urls.push('1080P云端流', buildStreamingUrl('M3U8_AUTO_1080'));
    urls.push('720P云端流', buildStreamingUrl('M3U8_AUTO_720'));

    return {
      url: urls,
      header: {
        Cookie: cookie,
        Referer: 'https://pan.baidu.com/',
        'User-Agent': BAIDU_NETDISK_UA,
      },
    };
  }

  async resolvePlay(payload) {
    const { cookie, opts } = await this.requireCookie();

    // 个人百度网盘文件直接播放，无需转存
    if (payload.mode === 'personal' && payload.path) {
      return this.getStreamsForPath(cookie, payload.path, payload.fsId);
    }

    // 分享文件转存至临时目录后再播放
    const bdstoken = await this.getBdsToken(cookie);
    const tempDirPath = await this.ensureTempDir(
      cookie,
      opts?.tempDirPath || '/MiraPlay_Temp',
      bdstoken,
    );
    const savedPath = await this.transferShareFile(cookie, payload, tempDirPath, bdstoken);
    this.cleanupTempDir(cookie, tempDirPath, Number(opts?.maxTempFiles || 15), bdstoken);
    return this.getStreamsForPath(cookie, savedPath);
  }
}
