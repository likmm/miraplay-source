import { createServer } from './core/server.js';
import { defaultConfig } from './config/default.js';
import { request } from './core/http.js';

let serverInstance = null;

function timeoutForDartAction(action) {
  if (action === 'queryProfile') return 1500;
  if (action === 'saveProfile') return 3000;
  return 10000;
}

async function sendToDart(payload) {
  try {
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

async function listenWithFallback(server, startPort) {
  const host = process.env.HOST || '0.0.0.0';
  try {
    await server.listen({ port: startPort, host });
    const addr = server.server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : startPort;
    console.log(`[${server.config.name}] listening on http://127.0.0.1:${actualPort}`);
    console.log(`[${server.config.name}] web panel:   http://127.0.0.1:${actualPort}/website`);
    return server;
  } catch (err) {
    if (err?.code === 'EADDRINUSE') {
      return listenWithFallback(server, startPort + 1);
    }
    throw err;
  }
}

/**
 * MiraPlay / CatPawOpen 宿主调用的标准启动入口
 */
export async function start(config = defaultConfig) {
  if (serverInstance) {
    await stop();
  }

  globalThis.messageToDart = sendToDart;

  serverInstance = await createServer({
    config,
    logger: process.env.NODE_ENV === 'development',
    serverFactory:
      typeof globalThis.catServerFactory === 'function'
        ? globalThis.catServerFactory
        : undefined,
    messageToDart: sendToDart,
  });

  // 兼容 MiraPlay / CatPawOpen 对 server.address() 的扩展属性
  serverInstance.address = function () {
    const addr = this.server.address();
    if (addr && typeof addr === 'object') {
      addr.url = `http://127.0.0.1:${addr.port}`;
      addr.dynamic = 'js2p://_WEB_';
    }
    return addr;
  };

  const port = Number(process.env.DEV_HTTP_PORT || process.env.PORT || 9988);
  await listenWithFallback(serverInstance, port);
  return serverInstance;
}

/**
 * MiraPlay / CatPawOpen 宿主调用的标准停止入口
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
