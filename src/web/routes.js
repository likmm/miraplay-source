import QRCode from 'qrcode';
import { CmsSpider } from '../spiders/cms.js';
import { getLanWebsiteUrl } from '../spiders/baseset.js';
import { normalizeVerifyMode } from '../spiders/pansou.js';
import { STORE_KEYS } from '../core/storage.js';
import { renderPanelHtml } from './panel-html.js';
import { QrLoginManager } from './qr-login.js';

function ok(data = null, msg = 'ok') {
  return { code: 0, msg, data };
}

function fail(msg = 'error') {
  return { code: 1, msg, data: null };
}

/**
 * 注册 /website 可视化管理后台与 API（含 B站 / 百度 / 夸克三端扫码登录）
 */
export async function registerWebsiteRoutes(server) {
  const qrLogin = new QrLoginManager(server);

  server.get('/website', async (_req, reply) => {
    reply.type('text/html; charset=utf-8');
    return renderPanelHtml(server.config.name);
  });

  // 为「配置|中心」生成标准 PNG 二维码
  server.get('/website/api/config/qr', async (req, reply) => {
    const targetUrl = String(req.query?.url || getLanWebsiteUrl(req));
    const pngBuffer = await QRCode.toBuffer(targetUrl, {
      type: 'png',
      width: 360,
      margin: 2,
      color: { dark: '#111827', light: '#ffffff' },
    });
    reply.type('image/png');
    return pngBuffer;
  });

  // 扫码登录接口（bilibili / baidu / quark）
  server.post('/website/api/login/start', async (req) => {
    try {
      const provider = String(req.body?.provider || '').trim();
      return await qrLogin.start(provider);
    } catch (err) {
      return fail(err?.message || '生成登录二维码失败');
    }
  });

  server.post('/website/api/login/poll', async (req) => {
    try {
      const provider = String(req.body?.provider || '').trim();
      const taskId = String(req.body?.taskId || '').trim();
      return await qrLogin.poll(provider, taskId);
    } catch (err) {
      return { code: 1, terminal: true, status: 'error', msg: err?.message || '扫码登录失败' };
    }
  });

  server.post('/website/api/login/cancel', async (req) => {
    return qrLogin.cancel(String(req.body?.taskId || ''));
  });

  // 自建 PanSou 地址、验活模式配置与连通性测试
  server.get('/website/api/search-sites', async () => {
    const settings = await server.panSouClient.getSettings();
    return ok(settings);
  });

  server.put('/website/api/search-sites', async (req) => {
    const prev = await server.db.get(STORE_KEYS.SEARCH_SITES, {});
    const hasUrl = req.body && Object.prototype.hasOwnProperty.call(req.body, 'pansouUrl');
    const raw = hasUrl ? String(req.body?.pansouUrl || '').trim().replace(/\/+$/, '') : String(prev?.pansouUrl || '').trim();
    const normalized = raw ? (/^https?:\/\//i.test(raw) ? raw : `http://${raw}`) : '';
    const verifyMode = normalizeVerifyMode(
      req.body?.verifyMode,
      normalizeVerifyMode(prev?.verifyMode, server.config.searchSites?.verifyMode || 'fast'),
    );
    const next = { pansouUrl: normalized, verifyMode };
    await server.db.set(STORE_KEYS.SEARCH_SITES, next);
    server.panSouClient.clearSearchCache();
    return ok(await server.panSouClient.getSettings(), 'PanSou 搜索设置已保存');
  });

  server.post('/website/api/check/pansou', async (req) => {
    try {
      const overrideUrl = String(req.body?.pansouUrl || '').trim();
      return ok(await server.panSouClient.checkHealth(overrideUrl), 'PanSou 连通正常');
    } catch (err) {
      return fail(err?.message || 'PanSou 连接失败');
    }
  });

  server.post('/website/api/test/pansou-search', async (req) => {
    const kw = String(req.body?.kw || '沙丘').trim();
    const started = Date.now();
    try {
      const both = await server.panSouClient.searchBoth(kw);
      return ok({
        kw,
        mode: both.mode,
        ms: Date.now() - started,
        quarkCount: both.quark.length,
        baiduCount: both.baidu.length,
        quarkRaw: both.quarkRaw,
        baiduRaw: both.baiduRaw,
        quarkScanned: both.quarkScanned,
        baiduScanned: both.baiduScanned,
        quarkSample: both.quark.slice(0, 3).map((x) => x.vod_name),
        baiduSample: both.baidu.slice(0, 3).map((x) => x.vod_name),
      });
    } catch (err) {
      return fail(err?.message || '搜索测试失败');
    }
  });

  server.get('/website/api/logs', async () => {
    return ok({
      lastPanError: server.panManager.lastError || '',
      lastPanSouError: server.panSouClient.lastError || '',
      logs: server.recentLogs || [],
    });
  });

  server.get('/website/api/status', async () => {
    const allSites = await server.getSiteEntries({ includeDisabled: true });
    const enabledSites = allSites.filter((s) => s.enable !== false);
    // 仅读内存缓存状态，不发外网请求，确保 /website 秒开不卡顿
    const liveStatus = server.liveSpider.getCachedStatus();
    const panCreds = await server.panManager.getCredentials();
    const biliCookie = await server.db.get(
      STORE_KEYS.BILIBILI_COOKIE,
      server.config.bilibili?.cookie || '',
    );

    return ok({
      name: server.config.name,
      totalSites: allSites.length,
      enabledSites: enabledSites.length,
      live: liveStatus,
      configured: {
        bilibili: Boolean(String(biliCookie || '').trim()),
        baidu: Boolean(String(panCreds?.baidu?.cookie || '').trim()),
        quark: Boolean(String(panCreds?.quark?.cookie || '').trim()),
      },
    });
  });

  // 站点开关与排序
  server.get('/website/api/sites', async () => {
    return ok(await server.getSiteEntries({ includeDisabled: true }));
  });

  server.put('/website/api/sites', async (req) => {
    const list = Array.isArray(req.body?.list) ? req.body.list : [];
    const simplified = list
      .filter((item) => item && item.key)
      .map((item) => ({
        key: String(item.key),
        enable: item.enable !== false,
      }));
    await server.db.set(STORE_KEYS.SITES_ORDER, simplified);
    return ok(await server.getSiteEntries({ includeDisabled: true }), '站源设置已保存');
  });

  server.delete('/website/api/sites', async () => {
    await server.db.delete(STORE_KEYS.SITES_ORDER);
    return ok(await server.getSiteEntries({ includeDisabled: true }), '站源设置已重置');
  });

  // Bilibili Cookie 读取/保存/验证
  server.get('/website/api/bilibili', async () => {
    const cookie = await server.db.get(
      STORE_KEYS.BILIBILI_COOKIE,
      server.config.bilibili?.cookie || '',
    );
    return ok({ cookie: String(cookie || '') });
  });

  server.put('/website/api/bilibili', async (req) => {
    const cookie = String(req.body?.cookie || '').trim();
    await server.db.set(STORE_KEYS.BILIBILI_COOKIE, cookie);
    return ok({ cookie }, 'Bilibili Cookie 已保存');
  });

  server.post('/website/api/check/bilibili', async () => {
    try {
      return ok(await server.biliSpider.checkStatus(), 'Bilibili 账号验证成功');
    } catch (err) {
      return fail(err?.message || 'Bilibili 账号验证失败');
    }
  });

  // 百度 & 夸克网盘凭证读取/保存/验证
  server.get('/website/api/pan/credentials', async () => {
    return ok(await server.panManager.getCredentials());
  });

  server.put('/website/api/pan/credentials', async (req) => {
    const saved = await server.panManager.saveCredentials(req.body || {});
    return ok(saved, '网盘凭证已保存');
  });

  server.post('/website/api/check/baidu', async () => {
    try {
      return ok(await server.panManager.baidu.checkStatus(), '百度网盘验证成功');
    } catch (err) {
      return fail(err?.message || '百度网盘验证失败');
    }
  });

  server.post('/website/api/check/quark', async () => {
    try {
      return ok(await server.panManager.quark.checkStatus(), '夸克网盘验证成功');
    } catch (err) {
      return fail(err?.message || '夸克网盘验证失败');
    }
  });

  // IPTV 直播源设置（支持本地文件上传 + 远程订阅 + 自定义 EPG + RTSP 回看代理）
  server.get('/website/api/livetovod/config', async () => {
    const cfg = await server.liveSpider.getConfig();
    const status = server.liveSpider.getCachedStatus();
    return ok({
      url: cfg.url,
      fileName: cfg.fileName,
      hasLocalFile: Boolean(cfg.content && cfg.content.trim()),
      localBytes: Buffer.byteLength(cfg.content || '', 'utf8'),
      epgUrl: cfg.epgUrl,
      rtspProxy: cfg.rtspProxy,
      status,
    });
  });

  server.put('/website/api/livetovod/config', async (req) => {
    const body = req.body || {};
    const partial = {};
    if (Object.prototype.hasOwnProperty.call(body, 'url')) partial.url = body.url;
    if (Object.prototype.hasOwnProperty.call(body, 'epgUrl')) partial.epgUrl = body.epgUrl;
    if (Object.prototype.hasOwnProperty.call(body, 'rtspProxy')) partial.rtspProxy = body.rtspProxy;
    if (Object.prototype.hasOwnProperty.call(body, 'content')) partial.content = body.content;
    if (Object.prototype.hasOwnProperty.call(body, 'fileName')) partial.fileName = body.fileName;
    await server.liveSpider.saveConfig(partial);
    const status = await server.liveSpider.getStatus(true);
    return ok(status, 'IPTV 设置已保存');
  });

  server.post('/website/api/livetovod/upload', async (req) => {
    const fileName = String(req.body?.fileName || 'local.m3u').trim();
    const content = String(req.body?.content || '');
    if (!content.trim()) return fail('文件内容为空');
    if (Buffer.byteLength(content, 'utf8') > 10 * 1024 * 1024) {
      return fail('文件超过 10MB 上限，请精简后再导入');
    }
    await server.liveSpider.saveConfig({ fileName, content });
    const status = await server.liveSpider.getStatus(true);
    return ok(status, `已导入 ${fileName}（${status.channelCount} 个频道）`);
  });

  server.delete('/website/api/livetovod/local', async () => {
    await server.liveSpider.saveConfig({ fileName: '', content: '' });
    const status = await server.liveSpider.getStatus(true);
    return ok(status, '已清空本地导入文件');
  });

  server.post('/website/api/livetovod/test-epg', async (req) => {
    const started = Date.now();
    try {
      if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'epgUrl')) {
        await server.liveSpider.saveConfig({ epgUrl: String(req.body.epgUrl || '').trim() });
      }
      const status = await server.liveSpider.getStatus(true, { loadEpg: true });
      if (!status.epgUrls || status.epgUrls.length === 0) {
        return fail('未检测到 EPG 地址（请填写自定义 EPG，或确保 M3U 头部含 x-tvg-url）');
      }
      if (!status.epgLoaded) {
        return fail(status.epgError || 'EPG 加载失败');
      }
      return ok(
        {
          ms: Date.now() - started,
          epgUrls: status.epgUrls,
          epgChannelCount: status.epgChannelCount,
          epgProgrammeCount: status.epgProgrammeCount,
        },
        'EPG 加载成功',
      );
    } catch (err) {
      return fail(err?.message || 'EPG 测试失败');
    }
  });

  server.get('/website/api/livetovod/url', async () => {
    const cfg = await server.liveSpider.getConfig();
    return ok(String(cfg.url || ''));
  });

  server.put('/website/api/livetovod/url', async (req) => {
    const value = String(req.body?.url ?? req.body?.value ?? '').trim();
    await server.liveSpider.saveConfig({ url: value });
    const status = await server.liveSpider.getStatus(true);
    return ok(status, 'IPTV 直播源已保存');
  });

  server.post('/website/api/livetovod/reload', async () => {
    const status = await server.liveSpider.getStatus(true);
    return ok(status, 'IPTV 直播源已刷新');
  });

  // 可选采集站管理
  server.get('/website/api/cms', async () => {
    return ok(await server.cmsManager.listConfigs());
  });

  server.put('/website/api/cms', async (req) => {
    const list = Array.isArray(req.body?.list) ? req.body.list : [];
    const saved = await server.cmsManager.saveConfigs(list);
    return ok(saved, '采集站配置已保存');
  });

  server.delete('/website/api/cms', async () => {
    const list = await server.cmsManager.resetConfigs();
    return ok(list, '采集站已清空/恢复默认');
  });

  server.post('/website/api/cms/test', async (req) => {
    const api = String(req.body?.api || '').trim();
    if (!api) return fail('请提供采集 API 地址');
    const started = Date.now();
    try {
      const spider = new CmsSpider({ key: 'test', name: '测试站点', api });
      const res = await spider.home();
      return ok({
        classCount: Array.isArray(res?.class) ? res.class.length : 0,
        sampleClasses: (res?.class || []).slice(0, 6).map((c) => c.type_name),
        ms: Date.now() - started,
      });
    } catch (err) {
      return fail(err?.message || '采集接口测试失败');
    }
  });

  // 整份配置导出/导入
  server.get('/website/api/profile', async () => {
    return ok(server.db.all());
  });

  server.put('/website/api/profile', async (req) => {
    await server.db.replace(req.body || {});
    return ok(server.db.all(), '配置已导入');
  });
}
