import { createServer } from './core/server.js';
import { defaultConfig } from './config/default.js';
import { request } from './core/http.js';

let serverInstance = null;

function timeoutForDartAction(action) {
  if (action === 'queryProfile') return 1500;
  if (action === 'saveProfile') return 3000;
  return 10000;
}

async function sendToDart(payload, inReq) {
  try {
    if (payload && typeof payload === 'object' && !payload.prefix && inReq?.server?.prefix) {
      payload.prefix = inReq.server.prefix;
    }
    const port =
      typeof globalThis.catDartServerPort === 'function'
        ? globalThis.catDartServerPort()
        : 0;
    if (!port) return null;
    const res = await request(`http://127.0.0.1:${port}/msg`, {
      method: 'POST',
      body: payload,
      timeout: timeoutForDartAction(payload?.action),
    });
    return res.data;
  } catch {
    return null;
  }
}

async function listenWithFallback(server, startPort, host) {
  try {
    await server.listen({ port: startPort, host });
    const addr = server.server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : startPort;
    console.log(`[${server.config.name}] listening on http://127.0.0.1:${actualPort}`);
    console.log(`[${server.config.name}] web panel:   http://127.0.0.1:${actualPort}/website`);
    return server;
  } catch (err) {
    if (err?.code === 'EADDRINUSE' && startPort > 0) {
      return listenWithFallback(server, startPort + 1, host);
    }
    throw err;
  }
}

/**
 * CatPawOpen / MiraPlay 宿主调用的标准启动入口
 * 注意：宿主可能会多次调用 start/stop，每次均需创建全新 Fastify 实例
 */
export async function start(config = defaultConfig) {
  if (serverInstance) {
    await stop();
  }

  const isEmbeddedApp = typeof globalThis.catServerFactory === 'function';
  globalThis.messageToDart = sendToDart;

  serverInstance = await createServer({
    config,
    logger: process.env.NODE_ENV === 'development',
    serverFactory: isEmbeddedApp ? globalThis.catServerFactory : undefined,
    messageToDart: sendToDart,
  });

  // 兼容 CatPawOpen / MiraPlay 对 server.address() 的扩展属性
  serverInstance.address = function () {
    const addr = this.server.address();
    if (addr && typeof addr === 'object') {
      const ip = addr.address && addr.address !== '0.0.0.0' && addr.address !== '::'
        ? addr.address
        : '127.0.0.1';
      addr.url = `http://${ip}:${addr.port}`;
      addr.dynamic = 'js2p://_WEB_';
    }
    return addr;
  };

  // 遵循 CatPawOpen 官方约定：
  // App 内置运行一律监听 IPv4 127.0.0.1 且默认端口 0（系统自动分配可用端口）；
  // 本地独立调试运行默认监听 9988。
  const host = isEmbeddedApp ? '127.0.0.1' : (process.env.HOST || '127.0.0.1');
  const rawPort = process.env.DEV_HTTP_PORT ?? process.env.PORT;
  const port = rawPort !== undefined && rawPort !== ''
    ? Number(rawPort)
    : (isEmbeddedApp ? 0 : 9988);

  await listenWithFallback(serverInstance, port, host);
  return serverInstance;
}

/**
 * CatPawOpen / MiraPlay 宿主调用的标准停止入口
 */
export async function stop() {
  if (serverInstance) {
    await serverInstance.close();
    serverInstance.stop = true;
    serverInstance = null;
  }
}

function shouldAutoStart() {
  if (process.env.CATVOD_DISABLE_AUTOSTART === '1') return false;
  if (typeof globalThis.catServerFactory === 'function') return false;
  return /(?:^|[\\/])index\.js$/i.test(process.argv[1] || '');
}

if (shouldAutoStart()) {
  start().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
