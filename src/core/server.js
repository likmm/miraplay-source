import Fastify from 'fastify';
import { defaultConfig } from '../config/default.js';
import { ProfileStore, STORE_KEYS } from './storage.js';
import { CmsManager } from '../spiders/cms.js';
import { createDoubanSpider } from '../spiders/douban.js';
import { createBaseSetSpider } from '../spiders/baseset.js';
import { PanSouClient, createPanSouProviderSpider } from '../spiders/pansou.js';
import { createLiveToVodSpider } from '../spiders/livetovod.js';
import { PanManager } from '../spiders/pan/manager.js';
import { createMyBaiduSpider } from '../spiders/mybaidu.js';
import { createMyQuarkSpider } from '../spiders/myquark.js';
import { createPanListSpider } from '../spiders/panlist.js';
import { createBilibiliSpider } from '../spiders/bilibili.js';
import { createPushSpider } from '../spiders/push.js';
import { registerWebsiteRoutes } from '../web/routes.js';

const PROFILE_NAMESPACE = 'my_mira_source_profile_v1';

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base, override) {
  if (!isPlainObject(override)) return structuredClone(base);
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(override)) {
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out;
}

function siteKeyOf(meta) {
  return `nodejs_${meta.key}`;
}

function formatSiteConfig(meta, override = {}) {
  const apiPath = `/spider/${meta.key}/${meta.type}`;
  const item = {
    key: siteKeyOf(meta),
    name: override.name ?? meta.name,
    type: meta.type,
    api: apiPath,
    searchable: override.searchable ?? meta.searchable ?? 1,
    quickSearch: override.quickSearch ?? meta.quickSearch ?? 1,
    filterable: override.filterable ?? meta.filterable ?? 0,
    enable: override.enable !== undefined ? override.enable : meta.enable !== false,
  };
  if (meta.indexs !== undefined) {
    item.indexs = meta.indexs;
  }
  return item;
}

function pushSiteToBucket(config, site) {
  const cleanSite = { ...site };
  delete cleanSite.enable;
  const type = Number(cleanSite.type || 3);
  if (type < 10) config.video.sites.push(cleanSite);
  else if (type < 20) config.read.sites.push(cleanSite);
  else if (type < 30) config.comic.sites.push(cleanSite);
  else if (type < 40) config.music.sites.push(cleanSite);
  else if (type < 50) config.pan.sites.push(cleanSite);
}

async function mountStaticSpider(server, spider) {
  const prefixes = [`/spider/${spider.meta.key}/${spider.meta.type}`, `/spider/${spider.meta.key}`];
  for (const prefix of prefixes) {
    await server.register(
      async (instance) => {
        instance.post('/init', spider.init ? spider.init.bind(spider) : async () => ({}));
        if (spider.support) instance.post('/support', spider.support.bind(spider));
        if (spider.home) instance.post('/home', spider.home.bind(spider));
        if (spider.homeVod) instance.post('/homeVod', spider.homeVod.bind(spider));
        if (spider.homeVideo) instance.post('/homeVideo', spider.homeVideo.bind(spider));
        if (spider.category) instance.post('/category', spider.category.bind(spider));
        if (spider.detail) instance.post('/detail', spider.detail.bind(spider));
        if (spider.play) instance.post('/play', spider.play.bind(spider));
        if (spider.search) instance.post('/search', spider.search.bind(spider));
        if (spider.proxy) {
          instance.get('/proxy/:provider/:sessionId', spider.proxy.bind(spider));
          instance.get('/proxy/*', spider.proxy.bind(spider));
        }
      },
      { prefix },
    );
  }
}

async function mountDynamicCmsRoutes(server) {
  const handleCmsAction = async (req, reply) => {
    const rawKey = String(req.params.siteKey || '');
    const action = String(req.params.action || '');
    const spider = await server.cmsManager.getSpider(rawKey);
    if (!spider) {
      return reply.code(404).send({ error: `CMS site not found: ${rawKey}` });
    }
    const handler = spider[action];
    if (typeof handler !== 'function') {
      return reply.code(404).send({ error: `Unsupported action: ${action}` });
    }
    return handler.call(spider, req, reply);
  };

  server.post('/spider/cms_:siteKey/3/:action', handleCmsAction);
  server.post('/spider/cms_:siteKey/:action', handleCmsAction);
}

/**
 * 创建专属 MiraPlay / CatPawOpen 服务端
 */
export async function createServer(options = {}) {
  const rawConfig = options.config?.default && isPlainObject(options.config.default)
    ? options.config.default
    : options.config;
  const mergedConfig = deepMerge(defaultConfig, rawConfig || {});
  const messageToDart = options.messageToDart || (async () => null);

  const fastifyOpts = {
    logger: options.logger ?? process.env.NODE_ENV !== 'production',
    bodyLimit: 20 * 1024 * 1024,
    forceCloseConnections: true,
    maxParamLength: 10240,
  };
  if (options.serverFactory) {
    fastifyOpts.serverFactory = options.serverFactory;
  }

  const server = Fastify(fastifyOpts);
  server.stop = false;
  const recentLogs = [];
  server.decorate('recentLogs', recentLogs);

  server.addHook('onSend', async (request, reply, payload) => {
    const url = String(request.url || '');
    if (url.startsWith('/spider/') || url === '/config') {
      let listCount;
      if (typeof payload === 'string' && payload.startsWith('{')) {
        try {
          const parsed = JSON.parse(payload);
          if (Array.isArray(parsed?.list)) listCount = parsed.list.length;
        } catch {
          // 忽略非 JSON
        }
      }
      recentLogs.unshift({
        time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
        method: request.method,
        url,
        status: reply.statusCode,
        body: request.body && typeof request.body === 'object' ? request.body : undefined,
        listCount,
      });
      if (recentLogs.length > 50) recentLogs.length = 50;
    }
    return payload;
  });

  server.addHook('onError', async (request, reply, error) => {
    recentLogs.unshift({
      time: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      method: request.method,
      url: String(request.url || ''),
      status: error.statusCode || 500,
      error: error?.message || String(error),
    });
    if (recentLogs.length > 50) recentLogs.length = 50;
    if (!error.statusCode) error.statusCode = 500;
    return error;
  });

  // 轻量图片防盗链代理（用于豆瓣高清海报稳定加载）
  const imgCache = new Map();
  server.get('/imageProxy', async (req, reply) => {
    const rawUrl = String(req.query?.url || '').trim();
    if (!/^https?:\/\//i.test(rawUrl)) {
      return reply.code(400).send('Invalid url');
    }
    const cached = imgCache.get(rawUrl);
    if (cached && cached.expiresAt > Date.now()) {
      reply.type(cached.contentType);
      reply.header('Cache-Control', 'public, max-age=3600');
      return cached.buf;
    }
    try {
      const headers = {
        'User-Agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
      };
      if (/doubanio\.com|douban\.com/i.test(rawUrl)) {
        headers.Referer = 'https://movie.douban.com/';
      }
      const res = await fetch(rawUrl, { headers, signal: AbortSignal.timeout(8000) });
      if (!res.ok) return reply.code(res.status).send('Upstream error');
      const contentType = res.headers.get('content-type') || 'image/jpeg';
      const buf = Buffer.from(await res.arrayBuffer());
      imgCache.set(rawUrl, { buf, contentType, expiresAt: Date.now() + 60 * 60 * 1000 });
      if (imgCache.size > 120) {
        const oldest = imgCache.keys().next().value;
        if (oldest) imgCache.delete(oldest);
      }
      reply.type(contentType);
      reply.header('Cache-Control', 'public, max-age=3600');
      return buf;
    } catch {
      return reply.code(502).send('Image proxy failed');
    }
  });

  const db = new ProfileStore({
    dataRoot: options.dataRoot,
    onChange: async (snapshot) => {
      await messageToDart({
        action: 'saveProfile',
        opt: { [PROFILE_NAMESPACE]: snapshot },
      });
    },
  });
  await db.load();

  try {
    const remoteProfile = await messageToDart({ action: 'queryProfile' });
    const remoteState =
      remoteProfile?.data?.[PROFILE_NAMESPACE] || remoteProfile?.[PROFILE_NAMESPACE];
    if (
      remoteState &&
      typeof remoteState === 'object' &&
      Number(remoteState.updatedAt || 0) > Number(db.all().updatedAt || 0)
    ) {
      await db.replace(remoteState, { notify: false, touch: false });
    }
  } catch {
    // 非客户端环境忽略
  }

  const cmsManager = new CmsManager(db);
  const panManager = new PanManager({
    db,
    defaultPanConfig: mergedConfig.pan,
  });

  const doubanSpider = createDoubanSpider();
  const baseSetSpider = createBaseSetSpider({ messageToDart });
  const panSouClient = new PanSouClient({
    db,
    panManager,
    defaultBaseUrl: mergedConfig.searchSites?.pansouUrl,
  });
  const panSouQuarkSpider = createPanSouProviderSpider({
    provider: 'quark',
    panSouClient,
    panManager,
  });
  const panSouBaiduSpider = createPanSouProviderSpider({
    provider: 'baidu',
    panSouClient,
    panManager,
  });
  const biliSpider = createBilibiliSpider({
    db,
    defaultCookie: mergedConfig.bilibili?.cookie || '',
  });
  const myQuarkSpider = createMyQuarkSpider({ panManager });
  const myBaiduSpider = createMyBaiduSpider({ panManager });
  const panListSpider = createPanListSpider({ db, panManager });
  const liveSpider = createLiveToVodSpider({
    db,
    defaultLiveUrl: mergedConfig.liveUrl,
  });
  liveSpider.meta.name = 'IPTV|直播';

  const pushSpider = createPushSpider({ panManager, biliSpider });

  // 按使用频率排序：豆瓣推荐首页 -> 配置中心 -> 夸克全网搜 -> 百度全网搜 -> B站 -> 个人网盘 -> 片单 -> IPTV -> 推送
  const builtinSpiders = [
    doubanSpider,
    baseSetSpider,
    panSouQuarkSpider,
    panSouBaiduSpider,
    biliSpider,
    myQuarkSpider,
    myBaiduSpider,
    panListSpider,
    liveSpider,
    pushSpider,
  ];

  server.decorate('config', mergedConfig);
  server.decorate('db', db);
  server.decorate('messageToDart', messageToDart);
  server.decorate('cmsManager', cmsManager);
  server.decorate('panManager', panManager);
  server.decorate('panSouClient', panSouClient);
  server.decorate('biliSpider', biliSpider);
  server.decorate('liveSpider', liveSpider);
  server.decorate('panListSpider', panListSpider);
  server.decorate('pushSpider', pushSpider);
  server.decorate('builtinSpiders', builtinSpiders);

  server.decorate('getSiteEntries', async ({ includeDisabled = false } = {}) => {
    const cmsList = await cmsManager.getAllSpiders();
    const allMetas = [
      ...builtinSpiders.map((s) => ({
        ...s.meta,
        enable: true,
      })),
      ...cmsList.map(({ config, spider }) => ({
        ...spider.meta,
        enable: config.enable !== false,
      })),
    ];

    const savedOrder = await db.get(STORE_KEYS.SITES_ORDER, []);
    const savedMap = new Map(
      (Array.isArray(savedOrder) ? savedOrder : [])
        .filter((x) => x && x.key)
        .map((x) => [x.key, x]),
    );

    const ordered = [];
    const used = new Set();

    for (const item of Array.isArray(savedOrder) ? savedOrder : []) {
      const meta = allMetas.find((m) => siteKeyOf(m) === item.key);
      if (!meta) continue;
      used.add(item.key);
      const entry = formatSiteConfig(meta, { enable: item.enable });
      if (includeDisabled || entry.enable !== false) {
        ordered.push(entry);
      }
    }

    for (const meta of allMetas) {
      const fullKey = siteKeyOf(meta);
      if (used.has(fullKey)) continue;
      const saved = savedMap.get(fullKey);
      const entry = formatSiteConfig(meta, saved ? { enable: saved.enable } : {});
      if (includeDisabled || entry.enable !== false) {
        ordered.push(entry);
      }
    }

    return ordered;
  });

  server.get('/health', async () => ({
    ok: true,
    name: mergedConfig.name,
  }));

  server.get('/check', async () => ({
    run: !server.stop,
  }));

  const buildConfigResponse = async (includeDisabled) => {
    const entries = await server.getSiteEntries({ includeDisabled });
    const payload = {
      video: { sites: [] },
      read: { sites: [] },
      comic: { sites: [] },
      music: { sites: [] },
      pan: { sites: [] },
      color: mergedConfig.color || [],
    };
    for (const site of entries) {
      pushSiteToBucket(payload, site);
    }
    return payload;
  };

  server.get('/config', async () => buildConfigResponse(false));
  server.get('/full-config', async () => buildConfigResponse(true));

  for (const spider of builtinSpiders) {
    await mountStaticSpider(server, spider);
  }
  await mountDynamicCmsRoutes(server);
  await registerWebsiteRoutes(server);

  return server;
}
