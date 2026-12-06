/**
 * 轻量 HTTP 客户端（基于 Node 原生 fetch，无额外依赖）
 */

export const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export async function request(url, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeout = 15000,
    responseType = 'auto', // 'auto' | 'json' | 'text' | 'raw'
    redirect = 'follow',
  } = options;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Request timeout (${timeout}ms): ${url}`)), timeout);

  const finalHeaders = {
    'User-Agent': DEFAULT_UA,
    ...headers,
  };

  let finalBody = body;
  if (body && typeof body === 'object' && !(body instanceof Uint8Array) && !(body instanceof URLSearchParams)) {
    finalBody = JSON.stringify(body);
    if (!Object.keys(finalHeaders).some((k) => k.toLowerCase() === 'content-type')) {
      finalHeaders['Content-Type'] = 'application/json; charset=utf-8';
    }
  }

  try {
    const res = await fetch(url, {
      method,
      headers: finalHeaders,
      body: finalBody,
      redirect,
      signal: controller.signal,
    });

    if (responseType === 'raw') {
      return res;
    }

    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status} ${res.statusText} (${url})`);
      err.status = res.status;
      err.body = text.slice(0, 500);
      throw err;
    }

    if (responseType === 'text') {
      return { status: res.status, headers: res.headers, data: text };
    }

    if (responseType === 'json') {
      return { status: res.status, headers: res.headers, data: JSON.parse(text) };
    }

    // auto 模式：尝试按 JSON 解析，失败则回退纯文本
    try {
      return { status: res.status, headers: res.headers, data: JSON.parse(text) };
    } catch {
      return { status: res.status, headers: res.headers, data: text };
    }
  } catch (err) {
    // 展开 Node 原生 fetch 隐藏在 err.cause 中的真实网络错误码（如 ECONNREFUSED / EHOSTUNREACH / EPERM）
    if (err && err.cause) {
      const code = err.cause.code || '';
      const msg = err.cause.message || String(err.cause);
      const detail = [code, msg].filter(Boolean).join(' ');
      if (detail && !String(err.message || '').includes(detail)) {
        err.message = `${err.message || 'fetch failed'} (${detail}) [${url}]`;
      }
    }
    throw err;
  } finally {
    clearTimeout(timer);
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
