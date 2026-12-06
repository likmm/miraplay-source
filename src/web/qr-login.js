import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { request } from '../core/http.js';
import { STORE_KEYS } from '../core/storage.js';

const TASK_TTL_MS = 5 * 60 * 1000;
const QUARK_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) quark-cloud-drive/2.5.20 Chrome/100.0.4896.160 Electron/18.3.5.4-b478491100 Safari/537.36 Channel/pckk_other_ch';
const WEB_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function extractSetCookies(headers) {
  if (!headers) return [];
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie() || [];
  }
  const single = typeof headers.get === 'function' ? headers.get('set-cookie') : '';
  return single ? single.split(/,(?=[^;]+=)/) : [];
}

function mergeCookieString(baseCookie, setCookieList = []) {
  const map = new Map();
  for (const seg of String(baseCookie || '').split(';')) {
    const idx = seg.indexOf('=');
    if (idx <= 0) continue;
    const k = seg.slice(0, idx).trim();
    const v = seg.slice(idx + 1).trim();
    if (k && v) map.set(k, v);
  }
  for (const sc of setCookieList) {
    const pair = String(sc || '').split(';')[0];
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k && v) map.set(k, v);
  }
  return Array.from(map.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function setCookieKV(baseCookie, key, val) {
  if (!val) return String(baseCookie || '');
  return mergeCookieString(baseCookie, [`${key}=${val}`]);
}

function matchFirst(text, regex) {
  const m = String(text || '').match(regex);
  return m ? m[1] : '';
}

function safeJsonFromJsonp(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/\\&quot;/g, '\\"')
    .replace(/&quot;/g, '"')
    .replace(/'/g, '"')
    .replace(/\\\//g, '/')
    .replace(/,\s*([}\]])/g, '$1');
  try {
    return JSON.parse(cleaned);
  } catch {
    // 正则兜底直接提取 session 关键凭证字段，避免百度 JSONP 特殊字符导致解析失败
    const pick = (key) => {
      const m = cleaned.match(new RegExp(`"${key}"\\s*:\\s*"([^"]+)"`, 'i'));
      return m ? m[1] : '';
    };
    const bduss = pick('bduss');
    if (bduss) {
      return {
        data: {
          session: {
            bduss,
            stoken: pick('stoken'),
            ptoken: pick('ptoken'),
            ubi: pick('ubi'),
          },
        },
      };
    }
    throw new Error('百度登录返回内容解析失败');
  }
}

function waiting(msg) {
  return { code: 0, terminal: false, status: 'waiting', msg };
}

function success(msg, cookie) {
  return { code: 0, terminal: true, status: 'success', msg, cookie };
}

function expired(msg = '二维码已过期，请重新生成') {
  return { code: 0, terminal: true, status: 'expired', msg };
}

/**
 * 三端官方扫码登录管理器（Bilibili / 百度网盘 / 夸克网盘）
 * 扫码确认后自动提取完整 Cookie 并直接保存到配置存储
 */
export class QrLoginManager {
  constructor(server) {
    this.server = server;
    this.tasks = new Map();
  }

  cleanup() {
    const now = Date.now();
    for (const [id, task] of this.tasks.entries()) {
      if (now - task.createdAt > TASK_TTL_MS) {
        this.tasks.delete(id);
      }
    }
  }

  cancel(taskId) {
    this.tasks.delete(String(taskId || ''));
    return { code: 0, msg: '已取消扫码登录' };
  }

  async start(provider) {
    this.cleanup();
    let task;
    if (provider === 'bilibili') task = await this.startBilibili();
    else if (provider === 'quark') task = await this.startQuark();
    else if (provider === 'baidu') task = await this.startBaidu();
    else throw new Error(`不支持的扫码登录平台: ${provider}`);

    const taskId = crypto.randomUUID();
    task.id = taskId;
    task.provider = provider;
    task.createdAt = Date.now();
    this.tasks.set(taskId, task);

    const qrImage = await QRCode.toDataURL(task.qrUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#111827', light: '#ffffff' },
    });

    return {
      code: 0,
      data: {
        taskId,
        provider,
        status: 'waiting',
        msg: task.message,
        qrUrl: task.qrUrl,
        qrImage,
      },
    };
  }

  async poll(provider, taskId) {
    this.cleanup();
    const task = this.tasks.get(String(taskId || ''));
    if (!task || task.provider !== provider) {
      return { code: 1, terminal: true, status: 'error', msg: '登录任务不存在或已结束' };
    }
    if (Date.now() - task.createdAt > TASK_TTL_MS) {
      this.tasks.delete(taskId);
      return expired();
    }

    if (provider === 'bilibili') return this.pollBilibili(taskId, task);
    if (provider === 'quark') return this.pollQuark(taskId, task);
    if (provider === 'baidu') return this.pollBaidu(taskId, task);
    return { code: 1, terminal: true, status: 'error', msg: '不支持的登录方式' };
  }

  // ==================== Bilibili 扫码登录 ====================
  async startBilibili() {
    const res = await request('https://passport.bilibili.com/x/passport-login/web/qrcode/generate', {
      headers: { 'User-Agent': WEB_UA, Referer: 'https://www.bilibili.com/' },
      timeout: 12000,
      responseType: 'json',
    });
    const d = res.data?.data;
    if (res.data?.code !== 0 || !d?.url || !d?.qrcode_key) {
      throw new Error(res.data?.message || '获取 Bilibili 二维码失败');
    }
    return {
      qrcodeKey: d.qrcode_key,
      qrUrl: d.url,
      message: '请使用哔哩哔哩 App 扫码确认登录',
    };
  }

  async pollBilibili(taskId, task) {
    const raw = await request(
      `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(task.qrcodeKey)}`,
      {
        headers: { 'User-Agent': WEB_UA, Referer: 'https://www.bilibili.com/' },
        timeout: 12000,
        responseType: 'raw',
      },
    );
    const json = await raw.json();
    const code = json?.data?.code;

    if (code === 86101) return waiting('等待哔哩哔哩 App 扫码');
    if (code === 86090) return waiting('已扫码，请在哔哩哔哩 App 点击确认登录');
    if (code === 86038) {
      this.tasks.delete(taskId);
      return expired('Bilibili 二维码已过期，请重新生成');
    }
    if (code !== 0) {
      return waiting(json?.data?.message || '等待扫码确认');
    }

    // 提取 Cookie（优先 Set-Cookie 响应头，回退回调 URL 参数）
    let cookie = mergeCookieString('', extractSetCookies(raw.headers));
    if (!cookie.includes('SESSDATA') && json?.data?.url) {
      try {
        const u = new URL(json.data.url);
        for (const key of ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid']) {
          const val = u.searchParams.get(key);
          if (val) cookie = setCookieKV(cookie, key, val);
        }
      } catch {
        // 忽略 URL 解析失败
      }
    }

    if (!cookie.includes('SESSDATA')) {
      throw new Error('Bilibili 登录成功但未能提取 SESSDATA');
    }

    await this.server.db.set(STORE_KEYS.BILIBILI_COOKIE, cookie);
    this.tasks.delete(taskId);
    return success('Bilibili Cookie 已自动获取并保存', cookie);
  }

  // ==================== 夸克网盘扫码登录 ====================
  async startQuark() {
    const requestId = crypto.randomUUID();
    const url = `https://uop.quark.cn/cas/ajax/getTokenForQrcodeLogin?pr=ucpro&fr=pc&sys=win32&client_id=386&v=1.2&request_id=${encodeURIComponent(requestId)}`;
    const res = await request(url, {
      headers: { 'User-Agent': QUARK_UA },
      timeout: 15000,
      responseType: 'json',
    });
    const token = res.data?.data?.members?.token || '';
    if (!token) throw new Error('获取夸克二维码参数失败');

    const qrUrl = `https://su.quark.cn/4_eMHBJ?token=${encodeURIComponent(token)}&client_id=386&sch=pckk@other_ch&sve=3.1.8&ssb=weblogin&uc_param_str=&uc_biz_str=S:custom|OPT:SAREA@0|OPT:IMMERSIVE@1|OPT:BACK_BTN_STYLE@0`;
    return {
      requestId,
      token,
      qrUrl,
      message: '请使用夸克 App 扫码确认登录',
    };
  }

  async pollQuark(taskId, task) {
    const pollUrl = `https://uop.quark.cn/cas/ajax/getServiceTicketByQrcodeToken?pr=ucpro&fr=pc&sys=win32&client_id=386&v=1.2&request_id=${encodeURIComponent(task.requestId)}&token=${encodeURIComponent(task.token)}`;
    const raw = await request(pollUrl, {
      headers: { 'User-Agent': QUARK_UA },
      timeout: 15000,
      responseType: 'raw',
    });
    const json = await raw.json().catch(() => ({}));
    if (!String(json?.message || '').includes('ok')) {
      return waiting('等待夸克 App 扫码确认');
    }
    const ticket = json?.data?.members?.service_ticket || '';
    if (!ticket) return waiting('等待夸克 App 扫码确认');

    const loginRes = await request(
      `https://pan.quark.cn/desktop/account/login?pr=ucpro&fr=pc&sys=win32&st=${encodeURIComponent(ticket)}`,
      {
        headers: { 'User-Agent': QUARK_UA },
        timeout: 15000,
        responseType: 'json',
      },
    );
    const pus = loginRes.data?.data?.pus || '';
    const uid = loginRes.data?.data?.uid || '';
    if (!pus || !uid) {
      throw new Error('夸克登录换取 Cookie 失败');
    }

    let cookie = `__pus=${pus}; __uid=${uid}`;
    // 刷新 PC 端 Cookie 以拿到完整 __puus 等下载凭证
    try {
      const flushRaw = await request(
        'https://drive-pc.quark.cn/1/clouddrive/auth/pc/flush?pr=ucpro&fr=pc&sys=win32&ve=3.1.8',
        {
          headers: {
            'User-Agent': QUARK_UA,
            Referer: 'https://pan.quark.cn/',
            Cookie: cookie,
          },
          timeout: 15000,
          responseType: 'raw',
        },
      );
      cookie = mergeCookieString(cookie, extractSetCookies(flushRaw.headers));
    } catch {
      // 刷新失败保留基础 cookie
    }

    await this.server.panManager.saveCredentials({ quark: { cookie } });
    this.tasks.delete(taskId);
    return success('夸克网盘 Cookie 已自动获取并保存', cookie);
  }

  // ==================== 百度网盘扫码登录 ====================
  baiduHeaders(cookie = '') {
    return {
      'User-Agent': WEB_UA,
      Referer: 'https://pan.baidu.com/',
      Accept: '*/*',
      ...(cookie ? { Cookie: cookie } : {}),
    };
  }

  async startBaidu() {
    const gid = crypto.randomUUID().toUpperCase();
    const tt = String(Date.now() * 1000);
    const now = String(Date.now());
    const url = `https://passport.baidu.com/v2/api/getqrcode?lp=pc&qrloginfrom=pc&gid=${gid}&callback=tangram_guid_${tt}&apiver=v3&tt=${tt}&tpl=netdisk&logPage=traceId%3Apc_loginv5_${now}%2ClogPage%3Aloginv5&_=${tt}`;

    const res = await request(url, {
      headers: this.baiduHeaders(),
      timeout: 15000,
      responseType: 'text',
    });
    const text = res.data || '';
    let guid = matchFirst(text, /tangram_guid_(.*?)\(/);
    if (guid) guid = String(Math.floor(Number(guid) / 1000 / 1000));
    const sign = matchFirst(text, /"sign":"(.*?)"/);
    const imgUrl = matchFirst(text, /"imgurl":"(.*?)"/).replace(/\\/g, '');
    let queryPart = imgUrl.includes('?') ? imgUrl.split('?')[1] : '';
    const loginV5 = matchFirst(queryPart, /loginv5_(.*?)%/);
    if (loginV5) {
      queryPart = queryPart.replace(loginV5, String(Math.floor(Number(loginV5) / 1000)));
    }
    if (!sign || !guid || !queryPart) {
      throw new Error('获取百度网盘二维码参数失败');
    }

    let cookie = '';
    try {
      const imgRaw = await request(`https://${imgUrl}`, {
        headers: this.baiduHeaders(),
        redirect: 'manual',
        timeout: 12000,
        responseType: 'raw',
      });
      const setCookies = extractSetCookies(imgRaw.headers).join('; ');
      cookie = setCookieKV(cookie, 'BAIDUID', matchFirst(setCookies, /BAIDUID=([^;]+)/));
      cookie = setCookieKV(cookie, 'BAIDUID_BFESS', matchFirst(setCookies, /BAIDUID_BFESS=([^;]+)/));
    } catch {
      // 忽略 BAIDUID 预取失败
    }

    const qrUrl = `https://wappass.baidu.com/wp/?qrlogin&t=${guid}&error=0&${queryPart}&tpl=netdisk&cmd=login&lp=pc&adapter=3`;
    return {
      gid,
      sign,
      tangramGuid: guid,
      cookie,
      qrUrl,
      message: '请使用百度网盘 App 扫码确认登录',
    };
  }

  async pollBaidu(taskId, task) {
    const tt = String(Date.now() * 1000 + 3000);
    const channelUrl = `https://passport.baidu.com/channel/unicast?channel_id=${encodeURIComponent(task.sign)}&gid=${encodeURIComponent(task.gid)}&tpl=netdisk&_sdkFrom=1&callback=tangram_guid_${encodeURIComponent(task.tangramGuid)}&apiver=v3&tt=${tt}&_=${tt}`;

    let body = '';
    try {
      const res = await request(channelUrl, {
        headers: this.baiduHeaders(task.cookie),
        timeout: 8000,
        responseType: 'text',
      });
      body = res.data || '';
    } catch {
      return waiting('等待百度网盘 App 扫码确认');
    }

    const bdussToken = matchFirst(body, /\\"v\\":\\"([a-f0-9]{32})\\"/);
    if (!bdussToken) {
      return waiting('等待百度网盘 App 扫码确认');
    }

    const finishTt = String(Date.now() * 1000 + 3000);
    const sec = String(Math.floor(Date.now() / 1000));
    const finishUrl = `https://passport.baidu.com/v3/login/main/qrbdusslogin?v=${finishTt}&bduss=${encodeURIComponent(bdussToken)}&u=https%253A%252F%252Fpan.baidu.com%252Fdisk%252Fmain%253F_at_%253D1742638146821%2523%252Findex%253Fcategory%253Dall&loginVersion=v5&qrcode=1&tpl=netdisk&maskId=&fileId=&apiver=v3&tt=${finishTt}&traceid=&time=${sec}&alg=v3&elapsed=1&callback=bd__cbs__tro4ll`;

    const finishRaw = await request(finishUrl, {
      headers: this.baiduHeaders(task.cookie),
      redirect: 'manual',
      timeout: 15000,
      responseType: 'raw',
    });

    let finishText = '';
    if (finishRaw.status === 302 && finishRaw.headers.get('location')) {
      const r2 = await request(finishRaw.headers.get('location'), {
        headers: this.baiduHeaders(task.cookie),
        timeout: 15000,
        responseType: 'text',
      });
      finishText = r2.data || '';
    } else {
      finishText = await finishRaw.text();
    }

    const jsonpPayload = matchFirst(finishText, /bd__cbs__tro4ll\(([\s\S]*?)\)\s*;?$/);
    if (!jsonpPayload) {
      throw new Error('百度网盘换取登录会话失败');
    }
    const session = safeJsonFromJsonp(jsonpPayload)?.data?.session || {};
    if (!session.bduss) {
      throw new Error('百度网盘未能获取 BDUSS');
    }

    let cookie = task.cookie || '';
    for (const [k, v] of Object.entries({
      newlogin: '1',
      BDUSS: session.bduss,
      STOKEN: session.stoken,
      PTOKEN: session.ptoken,
      UBI: session.ubi,
      BDUSS_BFESS: session.bduss,
      STOKEN_BFESS: session.stoken,
      PTOKEN_BFESS: session.ptoken,
      UBI_BFESS: session.ubi,
    })) {
      if (v) cookie = setCookieKV(cookie, k, v);
    }

    await this.server.panManager.saveCredentials({ baidu: { cookie } });
    this.tasks.delete(taskId);
    return success('百度网盘 Cookie 已自动获取并保存', cookie);
  }
}
