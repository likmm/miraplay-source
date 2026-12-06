import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import axios from 'axios';

// 对齐 CatPawOpen 与 MiraPlay iOS 内置 Node 运行时：优先 IPv4，避免 Happy Eyeballs/IPv6 超时
try {
  dns.setDefaultResultOrder?.('ipv4first');
} catch {
  // 旧版运行时忽略
}

export const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const httpAgent = new http.Agent({ keepAlive: true, family: 4 });
export const httpsAgent = new https.Agent({
  keepAlive: true,
  family: 4,
  rejectUnauthorized: false,
});

/**
 * 统一 axios 实例（基于 Node 原生 http/https 模块，完全兼容 iOS/tvOS 无 JIT/WASM 环境）
 */
export const httpClient = axios.create({
  httpAgent,
  httpsAgent,
  timeout: 15000,
  maxRedirects: 5,
  // 禁用环境变量里的意外代理干扰局域网直连（如 10.10.10.80:8080）
  proxy: false,
});

function wrapHeaders(rawHeaders = {}) {
  const normalized = {};
  for (const [k, v] of Object.entries(rawHeaders || {})) {
    normalized[k.toLowerCase()] = v;
  }
  return {
    raw: normalized,
    get(name) {
      const val = normalized[String(name || '').toLowerCase()];
      if (Array.isArray(val)) return val.join(', ');
      return val ?? null;
    },
    getSetCookie() {
      const sc = normalized['set-cookie'];
      if (!sc) return [];
      return Array.isArray(sc) ? sc : [String(sc)];
    },
  };
}

export async function request(url, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeout = 15000,
    responseType = 'auto', // 'auto' | 'json' | 'text' | 'raw'
    redirect = 'follow',
  } = options;

  const finalHeaders = {
    'User-Agent': DEFAULT_UA,
    ...headers,
  };

  let data = body;
  if (
    body &&
    typeof body === 'object' &&
    !(body instanceof Uint8Array) &&
    !(body instanceof Buffer) &&
    !(body instanceof URLSearchParams)
  ) {
    data = JSON.stringify(body);
    if (!Object.keys(finalHeaders).some((k) => k.toLowerCase() === 'content-type')) {
      finalHeaders['Content-Type'] = 'application/json; charset=utf-8';
    }
  }

  const axiosCfg = {
    url,
    method: String(method || 'GET').toUpperCase(),
    headers: finalHeaders,
    data,
    timeout,
    maxRedirects: redirect === 'manual' ? 0 : 5,
    responseType: 'text',
    transformResponse: [(v) => v],
    validateStatus: () => true,
  };

  let res;
  try {
    res = await httpClient.request(axiosCfg);
  } catch (err) {
    const code = err?.code || err?.cause?.code || '';
    const msg = err?.message || String(err);
    const wrapped = new Error(`${code ? `[${code}] ` : ''}${msg} (${url})`);
    wrapped.code = code;
    throw wrapped;
  }

  const wrappedHeaders = wrapHeaders(res.headers);
  const text = typeof res.data === 'string' ? res.data : String(res.data ?? '');

  if (responseType === 'raw') {
    return {
      status: res.status,
      ok: res.status >= 200 && res.status < 300,
      headers: wrappedHeaders,
      data: text,
      async text() {
        return text;
      },
      async json() {
        return JSON.parse(text);
      },
    };
  }

  if (res.status < 200 || res.status >= 300) {
    const err = new Error(`HTTP ${res.status} ${res.statusText || ''} (${url})`);
    err.status = res.status;
    err.body = text.slice(0, 500);
    throw err;
  }

  if (responseType === 'text') {
    return { status: res.status, headers: wrappedHeaders, data: text };
  }

  if (responseType === 'json') {
    return { status: res.status, headers: wrappedHeaders, data: JSON.parse(text) };
  }

  try {
    return { status: res.status, headers: wrappedHeaders, data: JSON.parse(text) };
  } catch {
    return { status: res.status, headers: wrappedHeaders, data: text };
  }
}

export async function getJson(url, options = {}) {
  const { data } = await request(url, { ...options, method: 'GET', responseType: 'json' });
  return data;
}

export async function postJson(url, body, options = {}) {
  const { data } = await request(url, { ...options, method: 'POST', body, responseType: 'json' });
  return data;
}

export async function getText(url, options = {}) {
  const { data } = await request(url, { ...options, method: 'GET', responseType: 'text' });
  return data;
}
