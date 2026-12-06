import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distIndex = path.join(rootDir, 'dist', 'index.js');
const distMd5 = path.join(rootDir, 'dist', 'index.js.md5');
const distConfig = path.join(rootDir, 'dist', 'index.config.js');
const distConfigMd5 = path.join(rootDir, 'dist', 'index.config.js.md5');

function startMockUpstream() {
  let pansouSearchHits = 0;
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ status: 'ok', channels_count: 111, plugin_count: 68, plugins_enabled: true }));
        return;
      }
      if (url.pathname === '/api/search') {
        pansouSearchHits += 1;
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          code: 0,
          data: {
            merged_by_type: {
              quark: [
                { url: 'https://pan.quark.cn/s/abc111', note: '沙丘 1080P', datetime: '2025-01-01T00:00:00Z' },
                { url: 'https://pan.quark.cn/s/abc222', note: '【标题】：沙丘2 4K 杜比视界 REMUX', datetime: '2026-01-01T00:00:00Z' },
              ],
              baidu: [
                { url: 'https://pan.baidu.com/s/1bd111?pwd=abcd', note: '资源名称：沙丘 4K HDR 合集', password: 'abcd', datetime: '2026-01-01T00:00:00Z' },
              ],
            },
          },
        }));
        return;
      }
      if (url.pathname === '/live.m3u') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(
          [
            '#EXTM3U',
            '#EXTINF:-1 tvg-id="1" tvg-name="CCTV-1" tvg-logo="https://example.com/cctv1.png" group-title="央视" catchup="default" catchup-days="3" catchup-source="rtsp://192.168.16.30/PLTV/cctv1.smil?playseek=${(b)yyyyMMddHHmmss}-${(e)yyyyMMddHHmmss}",CCTV-1',
            'https://live.example.com/cctv1.m3u8',
            '#EXTINF:-1 group-title="央视",CCTV-1',
            'https://live.example.com/cctv1-backup.m3u8',
            '#EXTINF:-1 group-title="卫视",湖南卫视',
            'https://live.example.com/hnws.m3u8',
          ].join('\n'),
        );
        return;
      }

      res.writeHead(404);
      res.end('not found');
    });

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}`, getPanSouHits: () => pansouSearchHits });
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
  // 1. 校验 index.js 与 index.config.js 的 MD5 一致性
  const bundleBytes = await fs.readFile(distIndex);
  const actualMd5 = crypto.createHash('md5').update(bundleBytes).digest('hex');
  const recordedMd5 = (await fs.readFile(distMd5, 'utf8')).trim();
  assert.equal(actualMd5, recordedMd5, 'dist/index.js.md5 哈希不匹配');

  const cfgBytes = await fs.readFile(distConfig);
  const actualCfgMd5 = crypto.createHash('md5').update(cfgBytes).digest('hex');
  const recordedCfgMd5 = (await fs.readFile(distConfigMd5, 'utf8')).trim();
  assert.equal(actualCfgMd5, recordedCfgMd5, 'dist/index.config.js.md5 哈希不匹配');
  console.log('✓ MD5 校验通过:', actualMd5, '| config:', actualCfgMd5);

  // 2. 严格模拟 CatPawOpen / MiraPlay 宿主环境（参考 CatPawOpen nodejs/src/dev.js）
  const tempNodePath = await fs.mkdtemp(path.join(os.tmpdir(), 'catpaw-nodepath-'));
  process.env.NODE_PATH = tempNodePath;
  process.env.PANSOU_SKIP_ALIVE_CHECK = '1';
  process.env.PORT = '0';
  delete process.env.DEV_HTTP_PORT;

  let capturedPort = 0;
  globalThis.catServerFactory = (handle) => {
    const srv = http.createServer((req, res) => handle(req, res));
    srv.on('listening', () => {
      capturedPort = srv.address().port;
    });
    return srv;
  };
  globalThis.catDartServerPort = () => 0;

  const require = createRequire(import.meta.url);
  const loadedConfig = require(distConfig);
  const bundle = require(distIndex);
  assert.equal(typeof bundle.start, 'function', '缺少 start 导出');
  assert.equal(typeof bundle.stop, 'function', '缺少 stop 导出');

  const mock = await startMockUpstream();
  const mergedStartConfig = {
    ...(loadedConfig.default || loadedConfig),
    liveUrl: `${mock.baseUrl}/live.m3u`,
    searchSites: { pansouUrl: mock.baseUrl },
  };
  const app = await bundle.start(mergedStartConfig);
  const addr = app.address();
  assert.ok(capturedPort > 0, 'catServerFactory 未监听到系统分配端口');
  assert.equal(addr.url, `http://127.0.0.1:${capturedPort}`);
  assert.equal(addr.dynamic, 'js2p://_WEB_');
  const base = addr.url;
  console.log('✓ 模拟 CatPawOpen 宿主 catServerFactory 启动成功:', base);

  try {
    // 3. 验证 /health, /check, /config
    const health = await fetchJson(`${base}/health`);
    assert.equal(health.ok, true);
    const check = await fetchJson(`${base}/check`);
    assert.equal(check.run, true);

    const config = await fetchJson(`${base}/config`);
    const keys = config.video.sites.map((s) => s.key);
    assert.deepEqual(
      keys,
      [
        'nodejs_douban',
        'nodejs_bilibili',
        'nodejs_livetovod',
        'nodejs_pansoubaidu',
        'nodejs_pansouquark',
        'nodejs_baseset',
      ],
      '精简 6 站点顺序不符合预期',
    );
    const biliSite = config.video.sites.find((s) => s.key === 'nodejs_bilibili');
    assert.equal(biliSite?.name, 'Bilibili', 'Bilibili 站点名称应去掉大会员');
    for (const removedKey of ['nodejs_push', 'nodejs_labi4k', 'nodejs_myquark', 'nodejs_mybaidu', 'nodejs_panlist']) {
      assert.ok(!keys.includes(removedKey), `不应再包含已移除站点: ${removedKey}`);
    }
    console.log('✓ /config 精简 6 站点顺序:', keys.join(' -> '));

    // 3.6 验证夸克与百度双盘搜并发合并去重 + 画质排序 + PanSou 健康检查
    const [qRes, bRes] = await Promise.all([
      fetchJson(`${base}/spider/pansouquark/3/search`, { method: 'POST', body: JSON.stringify({ wd: '沙丘', page: 1 }) }),
      fetchJson(`${base}/spider/pansoubaidu/3/search`, { method: 'POST', body: JSON.stringify({ wd: '沙丘', page: 1 }) }),
    ]);
    assert.equal(mock.getPanSouHits(), 1, '夸克与百度并发搜索应合并为 1 次后端请求');
    assert.equal(qRes.list.length, 2);
    assert.ok(qRes.list[0].vod_name.startsWith('沙丘2 4K 杜比视界'), '4K 杜比应排在最前且清洗掉【标题】：前缀');
    assert.equal(bRes.list.length, 1);
    assert.ok(bRes.list[0].vod_name.startsWith('沙丘 4K HDR'), '应清洗掉资源名称：前缀');
    const psCheck = await fetchJson(`${base}/website/api/check/pansou`, { method: 'POST', body: '{}' });
    assert.equal(psCheck.data.channelsCount, 111);
    assert.equal(psCheck.data.pluginsCount, 68);
    // 验证验活模式开关的读取与保存
    const ssGet = await fetchJson(`${base}/website/api/search-sites`);
    assert.equal(ssGet.data.verifyMode, 'fast', '默认应为快速验活 fast');
    const ssPut = await fetchJson(`${base}/website/api/search-sites`, {
      method: 'PUT',
      body: JSON.stringify({ pansouUrl: mock.baseUrl, verifyMode: 'deep' }),
    });
    assert.equal(ssPut.data.verifyMode, 'deep', '应支持切换为深度验活 deep');
    await fetchJson(`${base}/website/api/search-sites`, {
      method: 'PUT',
      body: JSON.stringify({ pansouUrl: mock.baseUrl, verifyMode: 'fast' }),
    });
    console.log('✓ 夸克/百度双盘搜（并发合并、标题清洗、画质排序、健康检测、验活模式切换）验证通过');

    // 3.5 验证「配置|中心」(baseset) 首页、二维码 PNG 和 detail
    const baseHome = await fetchJson(`${base}/spider/baseset/3/home`, { method: 'POST', body: '{}' });
    assert.equal(baseHome.list.length, 1);
    assert.ok(baseHome.list[0].vod_pic.includes('/website/api/config/qr'));
    const qrRes = await fetch(baseHome.list[0].vod_pic);
    assert.equal(qrRes.status, 200);
    assert.ok((qrRes.headers.get('content-type') || '').includes('image/png'));
    const baseDet = await fetchJson(`${base}/spider/baseset/3/detail`, {
      method: 'POST',
      body: JSON.stringify({ id: 'config-center' }),
    });
    assert.equal(baseDet.list.length, 1);
    console.log('✓ 配置中心入口 (baseset + PNG 二维码) 验证通过');

    // 4. 验证 Bilibili 站点分类
    const biliHome = await fetchJson(`${base}/spider/bilibili/3/home`, {
      method: 'POST',
      body: '{}',
    });
    assert.ok(biliHome.class.some((c) => c.type_id === 'pgc_1'));
    console.log('✓ Bilibili 站点分类结构通过');

    // 5. 验证 /website 页面包含三端扫码登录按钮
    const webRes = await fetch(`${base}/website`);
    assert.equal(webRes.status, 200);
    const webHtml = await webRes.text();
    assert.ok(webHtml.includes('夸克扫码登录') && webHtml.includes('百度扫码登录') && webHtml.includes('B站扫码登录'));
    console.log('✓ /website 三端扫码登录入口校验通过');

    // 6. 验证 IPTV 直播源（分组 Tab -> 频道列表 -> 实时直播 + 回看 + 本地文件上传）
    const liveHome = await fetchJson(`${base}/spider/livetovod/3/home`, { method: 'POST', body: '{}' });
    assert.equal(liveHome.class.length, 2);
    assert.equal(liveHome.class[0].type_name, '央视');
    const liveCat = await fetchJson(`${base}/spider/livetovod/3/category`, {
      method: 'POST',
      body: JSON.stringify({ id: '央视', page: 1 }),
    });
    assert.equal(liveCat.list.length, 1);
    assert.equal(liveCat.list[0].vod_name, 'CCTV-1');
    const liveDetail = await fetchJson(`${base}/spider/livetovod/3/detail`, {
      method: 'POST',
      body: JSON.stringify({ id: liveCat.list[0].vod_id }),
    });
    const detailItem = liveDetail.list[0];
    assert.ok(detailItem.vod_play_from.includes('实时直播'), '应包含实时直播线路');
    assert.ok(detailItem.vod_play_from.includes('昨日回看'), '支持 catchup 的频道应生成回看线路');
    assert.ok(detailItem.vod_play_url.includes('CCTV-1 线路2$'), '同名多线路应聚合展示');
    assert.ok(detailItem.vod_play_url.includes('rtsp://192.168.16.30/PLTV/cctv1.smil?playseek='), '应正确生成 APTV 回看地址');

    // 测试本地文件上传接口
    const uploadRes = await fetchJson(`${base}/website/api/livetovod/upload`, {
      method: 'POST',
      body: JSON.stringify({
        fileName: 'test.m3u',
        content: '#EXTM3U\n#EXTINF:-1 group-title="本地组",本地台\nhttp://10.10.10.1:1082/rtp/239.0.0.1:1000\n',
      }),
    });
    assert.ok(uploadRes.data.hasLocalFile && uploadRes.data.groupCount >= 3, '上传本地文件应生效并与远程源合并');
    await fetchJson(`${base}/website/api/livetovod/local`, { method: 'DELETE' });
    console.log('✓ IPTV 分组/回看/本地文件上传验证通过');

    // 7. 验证 /website 配置并确认写入 NODE_PATH/profile.json
    await fetchJson(`${base}/website/api/bilibili`, {
      method: 'PUT',
      body: JSON.stringify({ cookie: 'SESSDATA=demo_test' }),
    });
    const savedFile = await fs.readFile(path.join(tempNodePath, 'profile.json'), 'utf8');
    assert.ok(savedFile.includes('SESSDATA=demo_test'), '配置未持久化到 NODE_PATH/profile.json');
    console.log('✓ NODE_PATH 本地持久化与 /website 配置验证通过');

    // 8. 验证宿主重复 stop -> start（CatPawOpen 生命周期要求）
    await bundle.stop();
    const app2 = await bundle.start(mergedStartConfig);
    const check2 = await fetchJson(`${app2.address().url}/check`);
    assert.equal(check2.run, true);
    console.log('✓ 宿主重复 stop -> start 生命周期验证通过');

    console.log('\n🎉 全部 CatPawOpen / MiraPlay 兼容性校验通过！');
  } finally {
    await bundle.stop();
    mock.server.close();
    await fs.rm(tempNodePath, { recursive: true, force: true });
    delete globalThis.catServerFactory;
    delete globalThis.catDartServerPort;
  }
}

run().catch((err) => {
  console.error('❌ 验证失败:', err);
  process.exit(1);
});
