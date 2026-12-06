import { request } from '../../core/http.js';
import { formatFileSize, isVideoFile, naturalSortByName, sleep } from './utils.js';

const QUARK_URL_RE = /pan\.quark\.cn\/s\/([a-zA-Z0-9]+)/i;
const QUARK_SHARE_API = 'https://drive.quark.cn/1/clouddrive';
const QUARK_PC_API = 'https://drive-pc.quark.cn/1/clouddrive';
const QUARK_REFERER = 'https://pan.quark.cn/';
// 夸克 PC 客户端官方 UA：下载直链与播放接口均校验此 UA
const QUARK_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch';

/**
 * 夸克网盘驱动（完整修复：夸克 PC UA、drive/drive-pc 分域名、原画与转码双线路、个人网盘浏览）
 */
export class QuarkDriver {
  constructor(getOptions) {
    this.provider = 'quark';
    this.label = '夸克网盘';
    this.getOptions = getOptions;
    this.tempDirFidCache = '';
    this.tempDirCacheKey = '';
    this.savedFidCache = new Map();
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

  async apiCall(pathname, { base = QUARK_PC_API, method = 'GET', query = {}, body, cookie } = {}) {
    const url = new URL(`${base}${pathname}`);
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
      throw new Error('未配置夸克网盘 Cookie，请打开「配置|中心」填写');
    }
    return { cookie, opts };
  }

  async checkStatus() {
    const { cookie } = await this.requireCookie();
    const res = await this.apiCall('/member', {
      method: 'GET',
      cookie,
      query: { fetch_subscribe: 'true', fetch_identity: 'true', _ch: 'home', sys: 'win32', ve: '3.8.1' },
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
      base: QUARK_SHARE_API,
      method: 'POST',
      cookie,
      body: { pwd_id: pwdId, passcode: passcode || '' },
    });
    if (data?.status !== 200 || !data?.data?.stoken) {
      throw new Error(data?.message || '夸克分享已失效或需要提取码');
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
          base: QUARK_SHARE_API,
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
          } else if (Number(item.category) === 1 || isVideoFile(item.file_name)) {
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
      query: { pdir_fid: '0', _page: 1, _size: 100, uc_param_str: '' },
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
      query: { uc_param_str: '' },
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
    const cacheKey = `${payload.pwdId}:${payload.fid}`;
    const cached = this.savedFidCache.get(cacheKey);
    if (cached && Date.now() - cached.at < 20 * 60 * 1000) {
      return cached.fid;
    }

    const saveRes = await this.apiCall('/share/sharepage/save', {
      method: 'POST',
      cookie,
      body: {
        fid_list: [payload.fid],
        fid_token_list: [payload.shareFidToken],
        pdir_fid: '0',
        to_pdir_fid: tempDirFid,
        pwd_id: payload.pwdId,
        stoken: payload.stoken,
      },
    });
    const taskId = saveRes?.data?.task_id;
    if (!taskId) {
      throw new Error(saveRes?.message || '夸克转存失败，请检查 Cookie 或网盘剩余空间');
    }

    for (let retry = 0; retry < 20; retry += 1) {
      const taskRes = await this.apiCall('/task', {
        method: 'GET',
        cookie,
        query: { task_id: taskId, retry_index: retry },
      });
      const fids = taskRes?.data?.save_as?.save_as_top_fids || [];
      if (fids[0]) {
        this.savedFidCache.set(cacheKey, { fid: fids[0], at: Date.now() });
        if (this.savedFidCache.size > 100) {
          const oldest = this.savedFidCache.keys().next().value;
          if (oldest) this.savedFidCache.delete(oldest);
        }
        return fids[0];
      }
      if (taskRes?.data?.status === 3) {
        throw new Error(taskRes?.data?.message || '夸克转存任务失败');
      }
      await sleep(500);
    }
    throw new Error('夸克转存超时，未获得文件 ID');
  }

  async getOriginalUrl(cookie, fid) {
    const dlRes = await this.apiCall('/file/download', {
      method: 'POST',
      cookie,
      body: { fids: [fid] },
    });
    const url = dlRes?.data?.[0]?.download_url || '';
    if (!url) throw new Error(dlRes?.message || '夸克原画直链为空');
    return url;
  }

  async getTranscodeUrl(cookie, fid) {
    const transRes = await this.apiCall('/file/v2/play', {
      method: 'POST',
      cookie,
      body: {
        fid,
        resolutions: 'normal,low,high,super,2k,4k',
        supports: 'fmp4,m3u8',
      },
    });
    const list = transRes?.data?.video_list || [];
    for (const q of ['4k', '2k', 'super', 'high', 'normal', 'low']) {
      const found = list.find((v) => String(v?.resolution || '').toLowerCase() === q && v?.video_info?.url);
      if (found) return found.video_info.url;
    }
    const any = list.find((v) => v?.video_info?.url);
    if (!any) throw new Error(transRes?.message || '夸克转码播放地址为空');
    return any.video_info.url;
  }

  async resolvePlay(payload) {
    const { cookie, opts } = await this.requireCookie();
    let targetFid = payload.fid;

    // 分享链接先转存至临时目录再播放
    if (payload.mode !== 'personal') {
      const tempDirFid = await this.ensureTempDir(cookie, opts?.tempDirName || 'MiraPlay_Temp');
      targetFid = await this.saveToTempDir(cookie, payload, tempDirFid);
      this.cleanupTempDir(cookie, tempDirFid, Number(opts?.maxTempFiles || 15));
    }

    const preferTranscode = payload.quality === 'transcode';
    let finalUrl = '';
    let lastErr = null;

    if (preferTranscode) {
      try {
        finalUrl = await this.getTranscodeUrl(cookie, targetFid);
      } catch (err) {
        lastErr = err;
        finalUrl = await this.getOriginalUrl(cookie, targetFid);
      }
    } else {
      try {
        finalUrl = await this.getOriginalUrl(cookie, targetFid);
      } catch (err) {
        lastErr = err;
        finalUrl = await this.getTranscodeUrl(cookie, targetFid);
      }
    }

    if (!finalUrl) {
      throw lastErr || new Error('夸克未能获取播放地址');
    }

    return {
      url: finalUrl,
      format: finalUrl.toLowerCase().includes('.m3u8') ? 'application/vnd.apple.mpegurl' : undefined,
      header: {
        Cookie: cookie,
        Referer: QUARK_REFERER,
        'User-Agent': QUARK_UA,
      },
    };
  }
}
