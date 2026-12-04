import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distIndex = path.join(rootDir, 'dist', 'index.js');
const distMd5 = path.join(rootDir, 'dist', 'index.js.md5');

function startMockUpstream() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/live.m3u') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(
          [
            '#EXTM3U',
            '#EXTINF:-1 tvg-logo="https://example.com/cctv1.png" group-title="央视",CCTV-1',
            'https://live.example.com/cctv1.m3u8',
            '#EXTINF:-1 group-title="央视",CCTV-1',
            'https://live.example.com/cctv1-backup.m3u8',
            '#EXTINF:-1 group-title="卫视",湖南卫视',
            'https://live.example.com/hnws.m3u8',
          ].join('\n'),
        );
        return;
      }

      if (url.pathname === '/api.php/provide/vod/') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            code: 1,
            class: [{ type_id: 1, type_name: '电影' }],
            list: [{ vod_id: 1, vod_name: '测试影片', vod_remarks: '4K' }],
          }),
        );
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const text = await res.text();
  assert.equal(res.ok, true, `Request failed (${res.status}) ${url}: ${text}`);
  return JSON.parse(text);
}

async function run() {
  // 1. 校验 MD5 一致性
  const bundleBytes = await fs.readFile(distIndex);
  const actualMd5 = crypto.createHash('md5').update(bundleBytes).digest('hex');
  const recordedMd5 = (await fs.readFile(distMd5, 'utf8')).trim();
  assert.equal(actualMd5, recordedMd5, 'dist/index.js.md5 与 dist/index.js 哈希不匹配');
  console.log('✓ MD5 校验通过:', actualMd5);

  // 2. 启动打包后的 dist/index.js
  process.env.CATVOD_DISABLE_AUTOSTART = '1';
  process.env.PORT = '0';
  const require = createRequire(import.meta.url);
  const bundle = require(distIndex);
  assert.equal(typeof bundle.start, 'function', '缺少 start 导出');
  assert.equal(typeof bundle.stop, 'function', '缺少 stop 导出');

  const mock = await startMockUpstream();
  const app = await bundle.start({
    name: 'VerifySource',
    liveUrl: `${mock.baseUrl}/live.m3u`,
  });
  const base = app.address().url;
  console.log('✓ 打包产物启动成功:', base);

  try {
    // 3. 验证 /health, /check, /config 包含全部 6 个专属站点
    const health = await fetchJson(`${base}/health`);
    assert.equal(health.ok, true);
    const check = await fetchJson(`${base}/check`);
    assert.equal(check.run, true);

    const config = await fetchJson(`${base}/config`);
    const keys = config.video.sites.map((s) => s.key);
    for (const requiredKey of [
      'nodejs_bilibili',
      'nodejs_myquark',
      'nodejs_mybaidu',
      'nodejs_panlist',
      'nodejs_livetovod',
      'nodejs_push',
    ]) {
      assert.ok(keys.includes(requiredKey), `缺少内置站点: ${requiredKey}`);
    }
    console.log('✓ /config 专属站点列表完整:', keys.join(', '));

    // 4. 验证 Bilibili 站点分类
    const biliHome = await fetchJson(`${base}/spider/bilibili/3/home`, {
      method: 'POST',
      body: '{}',
    });
    assert.ok(biliHome.class.some((c) => c.type_id === 'pgc_1'), 'Bilibili 应包含番剧分类');
    assert.ok(biliHome.class.some((c) => c.type_id === 'toview'), 'Bilibili 应包含稍后再看');
    console.log('✓ Bilibili 站点分类结构通过（共', biliHome.class.length, '个分类）');

    // 5. 验证个人夸克 & 个人百度站点在未填 Cookie 时优雅提示而不崩溃
    const quarkHome = await fetchJson(`${base}/spider/myquark/3/home`, { method: 'POST', body: '{}' });
    assert.ok(Array.isArray(quarkHome.class) && quarkHome.class.length >= 1);
    const quarkCat = await fetchJson(`${base}/spider/myquark/3/category`, {
      method: 'POST',
      body: JSON.stringify({ id: '0', page: 1 }),
    });
    assert.equal(quarkCat.list.length, 1);

    const baiduHome = await fetchJson(`${base}/spider/mybaidu/3/home`, { method: 'POST', body: '{}' });
    assert.ok(Array.isArray(baiduHome.class) && baiduHome.class.length >= 1);
    const baiduCat = await fetchJson(`${base}/spider/mybaidu/3/category`, {
      method: 'POST',
      body: JSON.stringify({ id: '/', page: 1 }),
    });
    assert.equal(baiduCat.list.length, 1);
    console.log('✓ 我的夸克网盘 & 我的百度网盘路由校验通过');

    // 6. 验证 IPTV 直播源转点播
    const liveCat = await fetchJson(`${base}/spider/livetovod/3/category`, {
      method: 'POST',
      body: JSON.stringify({ id: 'all', page: 1 }),
    });
    assert.equal(liveCat.list.length, 2);
    const liveDetail = await fetchJson(`${base}/spider/livetovod/3/detail`, {
      method: 'POST',
      body: JSON.stringify({ id: '央视' }),
    });
    assert.ok(liveDetail.list[0].vod_play_url.includes('CCTV-1(线路2)$'));
    const livePlay = await fetchJson(`${base}/spider/livetovod/3/play`, {
      method: 'POST',
      body: JSON.stringify({ id: 'https://live.example.com/cctv1.m3u8' }),
    });
    assert.equal(livePlay.url, 'https://live.example.com/cctv1.m3u8');
    console.log('✓ IPTV 直播 (M3U 解析/分组/多线路/播放) 验证通过');

    // 7. 验证推送站点
    const pushDetail = await fetchJson(`${base}/spider/push/4/detail`, {
      method: 'POST',
      body: JSON.stringify({ id: 'https://cdn.example.com/test.mp4' }),
    });
    assert.equal(pushDetail.list.length, 1);
    const pushPlay = await fetchJson(`${base}/spider/push/4/play`, {
      method: 'POST',
      body: JSON.stringify({ id: 'https://cdn.example.com/test.mp4' }),
    });
    assert.equal(pushPlay.url, 'https://cdn.example.com/test.mp4');
    console.log('✓ 推送站点 (push) 验证通过');

    // 8. 验证 /website 页面与配置保存 API
    const webRes = await fetch(`${base}/website`);
    assert.equal(webRes.status, 200);
    const webHtml = await webRes.text();
    assert.ok(webHtml.includes('Bilibili 大会员') && webHtml.includes('百度网盘 SVIP') && webHtml.includes('夸克网盘'));

    await fetchJson(`${base}/website/api/bilibili`, {
      method: 'PUT',
      body: JSON.stringify({ cookie: 'SESSDATA=demo_test' }),
    });
    const biliSaved = await fetchJson(`${base}/website/api/bilibili`);
    assert.equal(biliSaved.data.cookie, 'SESSDATA=demo_test');

    await fetchJson(`${base}/website/api/pan/credentials`, {
      method: 'PUT',
      body: JSON.stringify({
        baidu: { cookie: 'BDUSS=demo', rootPath: '/影视' },
        quark: { cookie: 'kv=demo', rootFid: '0' },
      }),
    });
    const panSaved = await fetchJson(`${base}/website/api/pan/credentials`);
    assert.equal(panSaved.data.baidu.rootPath, '/影视');
    assert.equal(panSaved.data.quark.cookie, 'kv=demo');
    console.log('✓ /website 管理后台与 B站/百度/夸克配置持久化验证通过');

    await fs.rm(path.join(rootDir, '.data'), { recursive: true, force: true });
    console.log('\n🎉 全部专属模块端到端校验通过！');
  } finally {
    await bundle.stop();
    mock.server.close();
  }
}

run().catch((err) => {
  console.error('❌ 验证失败:', err);
  process.exit(1);
});
