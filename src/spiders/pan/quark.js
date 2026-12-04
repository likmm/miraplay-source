import { request } from '../../core/http.js';
import { formatFileSize, isVideoFile, naturalSortByName, sleep } from './utils.js';

const QUARK_URL_RE = /pan\.quark\.cn\/s\/([a-zA-Z0-9]+)/i;
const QUARK_API = 'https://drive-pc.quark.cn/1/clouddrive';
const QUARK_REFERER = 'https://pan.quark.cn/';
const QUARK_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * 夸克网盘驱动（支持分享解析、自动转存清理、原画直链 + 转码流、个人网盘浏览与搜索）
 */
export class QuarkDriver {
  constructor(getOptions) {
    this.provider = 'quark';
    this.label = '夸克网盘';
    this.getOptions = getOptions;
    this.tempDirFidCache = '';
    this.tempDirCacheKey = '';
  }

  match(url) {
    return QUARK_URL_RE.test(String(url || ''));
  }

  parseShareUrl(rawUrl, fallbackPwd = '') {
    const str = String(rawUrl || '').trim();
    const m = str.match(QUARK_URL_RE);
    if (!m) return null;
    let passcode = String(fallbackPwd || '').trim();
    if (!passcode) {
      const pm = str.match(/[?&](?:pwd|passcode)=([a-zA-Z0-9]+)/i);
      if (pm) passcode = pm[1];
    }
    return { pwdId: m[1], passcode };
  }

  buildHeaders(cookie, extra = {}) {
    const headers = {
      Referer: QUARK_REFERER,
      Origin: 'https://pan.quark.cn',
      Accept: 'application/json, text/plain, */*',
      'User-Agent': QUARK_UA,
      ...extra,
    };
    if (cookie) headers.Cookie = cookie;
    return headers;
  }

  async apiCall(pathname, { method = 'GET', query = {}, body, cookie } = {}) {
    const url = new URL(`${QUARK_API}${pathname}`);
    url.searchParams.set('pr', 'ucpro');
    url.searchParams.set('fr', 'pc');
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v));
      }
    }
    const res = await request(url.toString(), {
      method,
      headers: this.buildHeaders(cookie),
      body,
      timeout: 15000,
      responseType: 'json',
    });
    return res.data;
  }

  async requireCookie() {
    const opts = await this.getOptions();
    const cookie = String(opts?.cookie || '').trim();
    if (!cookie) {
      throw new Error('未配置夸克网盘 Cookie，请打开 /website 填写');
    }
    return { cookie, opts };
  }

  /**
   * 检测夸克 Cookie 有效性与会员状态
   */
  async checkStatus() {
    const { cookie } = await this.requireCookie();
    const res = await this.apiCall('/member', {
      method: 'GET',
      cookie,
      query: { fetch_subscribe: 'true', _ch: 'home' },
    });
    const info = res?.data;
    if (!info) throw new Error(res?.message || '夸克 Cookie 无效或已失效');
    return {
      ok: true,
      vipType: info.member_type || 'NORMAL',
      isVip: Boolean(info.member_type && info.member_type !== 'NORMAL'),
      totalCapacity: formatFileSize(info.total_capacity),
      usedCapacity: formatFileSize(info.use_capacity),
    };
  }

  /**
   * 浏览个人夸克网盘指定目录
   */
  async listMyFiles(pdirFid = '0', page = 1, size = 100) {
    const { cookie } = await this.requireCookie();
    const res = await this.apiCall('/file/sort', {
      method: 'GET',
      cookie,
      query: {
        pdir_fid: pdirFid || '0',
        _page: page,
        _size: size,
        _fetch_total: 1,
        _sort: 'file_type:asc,file_name:asc',
      },
    });
    const list = res?.data?.list || [];
    const total = Number(res?.metadata?._total || list.length);
    const items = list
      .filter((item) => item.dir || isVideoFile(item.file_name))
      .map((item) => ({
        fid: item.fid,
        name: item.file_name,
        dir: Boolean(item.dir),
        size: item.size || 0,
        sizeText: formatFileSize(item.size),
        pic: item.preview_url || '',
      }));
    return { items, total };
  }

  /**
   * 递归收集个人夸克某个文件夹下的全部视频
   */
  async listMyFolderVideos(folderFid, maxDepth = 3) {
    const videos = [];
    const walk = async (fid, depth) => {
      if (depth > maxDepth) return;
      const { items } = await this.listMyFiles(fid, 1, 100);
      for (const item of items) {
        if (item.dir) {
          await walk(item.fid, depth + 1);
        } else {
          videos.push({
            provider: 'quark',
            mode: 'personal',
            fid: item.fid,
            name: item.sizeText ? `${item.name} [${item.sizeText}]` : item.name,
            rawName: item.name,
            size: item.size,
          });
        }
      }
    };
    await walk(folderFid, 0);
    videos.sort(naturalSortByName);
    return videos;
  }

  /**
   * 搜索个人夸克网盘中的视频文件
   */
  async searchMyFiles(keyword, page = 1, size = 50) {
    const { cookie } = await this.requireCookie();
    const res = await this.apiCall('/file/search', {
      method: 'GET',
      cookie,
      query: {
        q: keyword,
        _page: page,
        _size: size,
        _fetch_total: 1,
        _sort: 'file_type:desc,updated_at:desc',
      },
    });
    const list = res?.data?.list || [];
    const total = Number(res?.metadata?._total || list.length);
    const items = list
      .filter((item) => item.dir || isVideoFile(item.file_name))
      .map((item) => ({
        fid: item.fid,
        name: item.file_name,
        dir: Boolean(item.dir),
        size: item.size || 0,
        sizeText: formatFileSize(item.size),
        pic: item.preview_url || '',
      }));
    return { items, total };
  }

  async getShareToken(pwdId, passcode, cookie) {
    const data = await this.apiCall('/share/sharepage/token', {
      method: 'POST',
      cookie,
      body: { pwd_id: pwdId, passcode: passcode || '' },
    });
    if (data?.status !== 200 || !data?.data?.stoken) {
      throw new Error(data?.message || '夸克网盘获取分享 Token 失败');
    }
    return {
      stoken: data.data.stoken,
      title: data.data.title || pwdId,
    };
  }

  async listShareVideos(shareUrl, fallbackPwd = '') {
    const parsed = this.parseShareUrl(shareUrl, fallbackPwd);
    if (!parsed) throw new Error('无效的夸克网盘分享链接');

    const opts = await this.getOptions();
    const cookie = String(opts?.cookie || '').trim();
    const { stoken, title } = await this.getShareToken(parsed.pwdId, parsed.passcode, cookie);

    const videos = [];
    const walk = async (pdirFid, depth) => {
      if (depth > 4) return;
      let page = 1;
      while (page <= 10) {
        const res = await this.apiCall('/share/sharepage/detail', {
          method: 'GET',
          cookie,
          query: {
            pwd_id: parsed.pwdId,
            stoken,
            pdir_fid: pdirFid,
            force: 0,
            _page: page,
            _size: 100,
            _sort: 'file_type:asc,file_name:asc',
          },
        });
        const list = res?.data?.list || [];
        if (list.length === 0) break;
        for (const item of list) {
          if (item.dir) {
            await walk(item.fid, depth + 1);
          } else if (isVideoFile(item.file_name)) {
            const sizeText = formatFileSize(item.size);
            videos.push({
              provider: 'quark',
              mode: 'share',
              name: sizeText ? `${item.file_name} [${sizeText}]` : item.file_name,
              rawName: item.file_name,
              fid: item.fid,
              shareFidToken: item.share_fid_token,
              pwdId: parsed.pwdId,
              stoken,
              size: item.size || 0,
            });
          }
        }
        if (list.length < 100) break;
        page += 1;
      }
    };

    await walk('0', 0);
    videos.sort(naturalSortByName);
    return { provider: 'quark', label: this.label, title, videos };
  }

  async ensureTempDir(cookie, tempDirName) {
    const cacheKey = `${cookie.slice(0, 32)}:${tempDirName}`;
    if (this.tempDirFidCache && this.tempDirCacheKey === cacheKey) {
      return this.tempDirFidCache;
    }

    const listRes = await this.apiCall('/file/sort', {
      method: 'GET',
      cookie,
      query: { pdir_fid: '0', _page: 1, _size: 100, _sort: 'file_type:asc,updated_at:desc' },
    });
    const existing = (listRes?.data?.list || []).find(
      (item) => item.dir && item.file_name === tempDirName,
    );
    if (existing?.fid) {
      this.tempDirFidCache = existing.fid;
      this.tempDirCacheKey = cacheKey;
      return existing.fid;
    }

    const createRes = await this.apiCall('/file', {
      method: 'POST',
      cookie,
      body: { pdir_fid: '0', file_name: tempDirName, dir_path: '', dir_init_lock: false },
    });
    const fid = createRes?.data?.fid;
    if (!fid) throw new Error(createRes?.message || '创建夸克临时目录失败');
    this.tempDirFidCache = fid;
    this.tempDirCacheKey = cacheKey;
    return fid;
  }

  async cleanupTempDir(cookie, tempDirFid, maxKeep = 15) {
    try {
      const listRes = await this.apiCall('/file/sort', {
        method: 'GET',
        cookie,
        query: { pdir_fid: tempDirFid, _page: 1, _size: 100, _sort: 'updated_at:desc' },
      });
      const files = listRes?.data?.list || [];
      if (files.length <= maxKeep) return;
      const toDelete = files.slice(maxKeep).map((f) => f.fid).filter(Boolean);
      if (toDelete.length > 0) {
        await this.apiCall('/file/delete', {
          method: 'POST',
          cookie,
          body: { action_type: 2, filelist: toDelete, exclude_fids: [] },
        });
      }
    } catch {
      // 忽略清理异常
    }
  }

  async saveToTempDir(cookie, payload, tempDirFid) {
    const saveRes = await this.apiCall('/share/sharepage/save', {
      method: 'POST',
      cookie,
      body: {
        fid_list: [payload.fid],
        fid_token_list: [payload.shareFidToken],
        to_pdir_fid: tempDirFid,
        pwd_id: payload.pwdId,
        stoken: payload.stoken,
        pdir_fid: '0',
        scene: 'link',
      },
    });
    const taskId = saveRes?.data?.task_id;
    if (!taskId) throw new Error(saveRes?.message || '夸克转存失败，请检查 Cookie');

    for (let retry = 0; retry < 15; retry += 1) {
      await sleep(500);
      const taskRes = await this.apiCall('/task', {
        method: 'GET',
        cookie,
        query: { task_id: taskId, retry_index: retry },
      });
      const status = taskRes?.data?.status;
      if (status === 2) {
        const fids = taskRes?.data?.save_as?.save_as_top_fids || [];
        if (fids.length > 0) return fids[0];
        throw new Error('夸克转存完成但未返回文件 ID');
      }
      if (status === 3) throw new Error(taskRes?.data?.message || '夸克转存失败');
    }
    throw new Error('夸克转存超时');
  }

  async getStreamsForFid(cookie, fid) {
    const urls = [];

    // 1. 优先原画下载直链
    try {
      const dlRes = await this.apiCall('/file/download', {
        method: 'POST',
        cookie,
        body: { fids: [fid] },
      });
      const dlUrl = dlRes?.data?.[0]?.download_url;
      if (dlUrl) {
        urls.push('原画直链', dlUrl);
      }
    } catch {
      // 忽略，继续获取转码流
    }

    // 2. 云端多清晰度转码流
    try {
      const transRes = await this.apiCall('/file/v2/play', {
        method: 'POST',
        cookie,
        body: {
          fid,
          resolutions: '4k,2k,super,high,normal,low',
          supports: 'fmp4,m3u8',
        },
      });
      const labelMap = {
        '4k': '4K转码',
        '2k': '2K转码',
        super: '超清转码',
        high: '高清转码',
        normal: '标清转码',
      };
      for (const item of transRes?.data?.video_list || []) {
        const streamUrl = item?.video_info?.url;
        if (!streamUrl) continue;
        const name = labelMap[item.resolution] || item.resolution || '云端流';
        urls.push(name, streamUrl);
      }
    } catch {
      // 忽略
    }

    if (urls.length === 0) {
      throw new Error('夸克未能获取播放地址，请检查账号空间与 Cookie');
    }

    return {
      url: urls.length === 2 ? urls[1] : urls,
      header: {
        Cookie: cookie,
        Referer: QUARK_REFERER,
        'User-Agent': QUARK_UA,
      },
    };
  }

  async resolvePlay(payload) {
    const { cookie, opts } = await this.requireCookie();

    // 个人网盘文件直接播放，无需转存
    if (payload.mode === 'personal' && payload.fid) {
      return this.getStreamsForFid(cookie, payload.fid);
    }

    // 分享链接先转存至临时目录再播放
    const tempDirFid = await this.ensureTempDir(cookie, opts?.tempDirName || 'MiraPlay_Temp');
    const savedFid = await this.saveToTempDir(cookie, payload, tempDirFid);
    this.cleanupTempDir(cookie, tempDirFid, Number(opts?.maxTempFiles || 15));
    return this.getStreamsForFid(cookie, savedFid);
  }
}
