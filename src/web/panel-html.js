/**
 * 极简专属 /website 管理面板（支持 B站 / 百度网盘 / 夸克网盘三端扫码登录自动保存）
 */
export function renderPanelHtml(sourceName = 'MyMiraSource') {
  const safeName = String(sourceName).replace(/[<>&"]/g, '');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<title>${safeName} - 配置中心</title>
<style>
  :root {
    --bg: #0f1419;
    --card: #182028;
    --card-2: #1f2a35;
    --border: rgba(255,255,255,.09);
    --text: #e8eef5;
    --muted: #8fa1b3;
    --accent: #4ade80;
    --accent-dim: rgba(74,222,128,.14);
    --blue: #60a5fa;
    --danger: #f87171;
    --radius: 12px;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: radial-gradient(circle at top right, #182924 0%, var(--bg) 48%);
    color: var(--text);
    font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", sans-serif;
    min-height: 100vh;
  }
  .wrap { max-width: 920px; margin: 0 auto; padding: 20px 16px 64px; }
  header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
  .brand h1 { margin: 0; font-size: 20px; display: flex; align-items: center; gap: 8px; }
  .badge { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: var(--accent-dim); color: var(--accent); font-weight: 600; }
  .sub { color: var(--muted); font-size: 12px; margin-top: 2px; }
  .tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 18px; border-bottom: 1px solid var(--border); padding-bottom: 12px; }
  .tab { background: var(--card); border: 1px solid var(--border); color: var(--muted); padding: 8px 14px; border-radius: 10px; cursor: pointer; font-weight: 500; transition: .15s; }
  .tab.active { background: var(--accent-dim); color: var(--accent); border-color: rgba(74,222,128,.4); }
  .panel { display: none; }
  .panel.active { display: block; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px; margin-bottom: 14px; }
  .card h2 { margin: 0 0 8px; font-size: 15px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .card p.tip { margin: 0 0 12px; color: var(--muted); font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
  .stat { background: var(--card-2); border-radius: 10px; padding: 12px; border: 1px solid var(--border); }
  .stat .k { color: var(--muted); font-size: 12px; }
  .stat .v { font-size: 18px; font-weight: 700; margin-top: 2px; }
  label { display: block; font-size: 12px; color: var(--muted); margin: 10px 0 4px; }
  input, textarea, select { width: 100%; background: #10161d; border: 1px solid var(--border); color: var(--text); border-radius: 8px; padding: 9px 11px; font: inherit; outline: none; }
  input:focus, textarea:focus, select:focus { border-color: rgba(74,222,128,.55); }
  textarea { min-height: 74px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 12px; }
  .btn { background: var(--accent); color: #082010; border: none; border-radius: 8px; padding: 8px 14px; font-weight: 600; cursor: pointer; font-size: 13px; }
  .btn.qr { background: rgba(96,165,250,.18); color: #93c5fd; border: 1px solid rgba(96,165,250,.4); }
  .btn.sec { background: var(--card-2); color: var(--text); border: 1px solid var(--border); }
  .btn.danger { background: rgba(248,113,113,.15); color: var(--danger); border: 1px solid rgba(248,113,113,.3); }
  .btn.sm { padding: 5px 10px; font-size: 12px; }
  .item { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 11px 12px; border-radius: 10px; background: var(--card-2); border: 1px solid var(--border); margin-bottom: 8px; }
  .item-info { min-width: 200px; flex: 1; }
  .item-title { font-weight: 600; display: flex; align-items: center; gap: 8px; }
  .item-sub { color: var(--muted); font-size: 12px; word-break: break-all; margin-top: 2px; }
  .pill { font-size: 11px; padding: 1px 7px; border-radius: 6px; background: rgba(255,255,255,.07); color: var(--muted); }
  .pill.ok { background: var(--accent-dim); color: var(--accent); }
  .switch { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; user-select: none; }
  .switch input { width: auto; }
  .qr-box {
    display: none; margin-top: 14px; padding: 16px; border-radius: 12px;
    background: #111820; border: 1px dashed rgba(96,165,250,.45);
    text-align: center;
  }
  .qr-box.show { display: block; }
  .qr-box img { width: 210px; height: 210px; border-radius: 10px; background: #fff; padding: 6px; }
  .qr-status { margin-top: 8px; font-size: 13px; color: #93c5fd; }
  .toast { position: fixed; right: 16px; bottom: 16px; background: #1c2a22; border: 1px solid rgba(74,222,128,.45); color: #dcfce7; padding: 10px 14px; border-radius: 10px; box-shadow: 0 10px 30px rgba(0,0,0,.45); opacity: 0; transform: translateY(10px); transition: .2s; pointer-events: none; z-index: 99; }
  .toast.show { opacity: 1; transform: translateY(0); }
  .toast.err { background: #2d181a; border-color: rgba(248,113,113,.5); color: #fee2e2; }
  pre.code { background: #0b1015; border: 1px solid var(--border); border-radius: 10px; padding: 12px; overflow: auto; max-height: 360px; font-size: 12px; color: #b7d3c2; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="brand">
      <h1>${safeName} <span class="badge">夸克 · 百度 · B站 · IPTV</span></h1>
      <div class="sub">支持手机 App 扫码一键获取并自动保存 Cookie</div>
    </div>
    <div class="row" style="margin:0">
      <a class="btn sec sm" href="/config" target="_blank" style="text-decoration:none">查看 /config</a>
      <button class="btn sec sm" onclick="loadAll()">刷新状态</button>
    </div>
  </header>

  <div class="tabs">
    <button class="tab active" data-tab="accounts">扫码与账号</button>
    <button class="tab" data-tab="live">IPTV 直播</button>
    <button class="tab" data-tab="sites">站点顺序</button>
    <button class="tab" data-tab="cms">可选采集站</button>
    <button class="tab" data-tab="backup">备份与日志</button>
  </div>

  <!-- 扫码与账号 -->
  <section id="tab-accounts" class="panel active">
    <div class="grid" style="margin-bottom:14px">
      <div class="stat"><div class="k">夸克网盘</div><div class="v" id="st-quark">-</div></div>
      <div class="stat"><div class="k">百度网盘 SVIP</div><div class="v" id="st-baidu">-</div></div>
      <div class="stat"><div class="k">Bilibili</div><div class="v" id="st-bili">-</div></div>
      <div class="stat"><div class="k">IPTV 频道数</div><div class="v" id="st-live">-</div></div>
    </div>

    <!-- PanSou -->
    <div class="card">
      <h2>自建 PanSou 搜索引擎 <span class="pill" id="pansou-check-tag">未检测</span></h2>
      <p class="tip">驱动「夸克|全网搜」与「百度|全网搜」，默认直连 <code>http://10.10.10.80:8080</code>，按页验活每页返回 12 条有效结果。</p>
      <label>PanSou 服务地址</label>
      <input id="ss-pansou" placeholder="http://10.10.10.80:8080">
      <label>失效链接过滤模式（夸克 & 百度同步生效）</label>
      <select id="ss-verify-mode">
        <option value="fast">快速验活（默认推荐：过滤 404 死链 / 密码错 / 空分享 / 超时）</option>
        <option value="deep">深度验活（更精准：额外过滤纯压缩包 / 无视频目录，稍慢 1～2 秒）</option>
        <option value="off">关闭验活（最极速：显示全部原始搜索结果）</option>
      </select>
      <div class="row">
        <button class="btn" onclick="saveSearchSites()">保存设置</button>
        <button class="btn sec" onclick="checkPanSou()">测试连通性</button>
        <button class="btn sec" onclick="testPanSouSearch()">实测搜「沙丘」</button>
      </div>
      <div id="pansou-test-out" class="sub" style="margin-top:8px"></div>
    </div>

    <!-- 夸克网盘 -->
    <div class="card">
      <h2>夸克网盘 <span class="pill" id="quark-check-tag">未验证</span></h2>
      <p class="tip">点击「夸克扫码登录」，使用夸克 App 扫一扫确认，自动保存完整 PC 播放 Cookie。</p>
      <textarea id="pan-quark" placeholder="可扫码自动填充，也可手动粘贴夸克 Cookie"></textarea>
      <label>分享转存临时目录名</label>
      <input id="pan-quark-temp" placeholder="MiraPlay_Temp" value="MiraPlay_Temp">
      <div class="row">
        <button class="btn qr" onclick="startQrLogin('quark')">夸克扫码登录</button>
        <button class="btn" onclick="savePanCreds()">手动保存</button>
        <button class="btn sec" onclick="checkAccount('quark')">验证账号</button>
      </div>
      <div class="qr-box" id="qr-quark">
        <img id="qr-img-quark" alt="夸克登录二维码">
        <div class="qr-status" id="qr-msg-quark"></div>
        <div class="row" style="justify-content:center">
          <button class="btn sec sm" onclick="cancelQrLogin('quark')">取消扫码</button>
        </div>
      </div>
    </div>

    <!-- 百度网盘 -->
    <div class="card">
      <h2>百度网盘 SVIP <span class="pill" id="baidu-check-tag">未验证</span></h2>
      <p class="tip">点击「百度扫码登录」，使用百度网盘 App 扫一扫确认，自动保存 BDUSS / STOKEN 等完整凭证。</p>
      <textarea id="pan-baidu" placeholder="可扫码自动填充，也可手动粘贴百度 Cookie"></textarea>
      <label>分享转存临时目录</label>
      <input id="pan-baidu-temp" placeholder="/MiraPlay_Temp" value="/MiraPlay_Temp">
      <div class="row">
        <button class="btn qr" onclick="startQrLogin('baidu')">百度扫码登录</button>
        <button class="btn" onclick="savePanCreds()">手动保存</button>
        <button class="btn sec" onclick="checkAccount('baidu')">验证账号</button>
      </div>
      <div class="qr-box" id="qr-baidu">
        <img id="qr-img-baidu" alt="百度网盘登录二维码">
        <div class="qr-status" id="qr-msg-baidu"></div>
        <div class="row" style="justify-content:center">
          <button class="btn sec sm" onclick="cancelQrLogin('baidu')">取消扫码</button>
        </div>
      </div>
    </div>

    <!-- Bilibili -->
    <div class="card">
      <h2>Bilibili <span class="pill" id="bili-check-tag">未验证</span></h2>
      <p class="tip">点击「B站扫码登录」，使用哔哩哔哩 App 扫一扫确认，自动保存 SESSDATA 解锁 4K / 大会员番剧。</p>
      <textarea id="bili-cookie" placeholder="可扫码自动填充，也可手动粘贴 B站 Cookie"></textarea>
      <div class="row">
        <button class="btn qr" onclick="startQrLogin('bilibili')">B站扫码登录</button>
        <button class="btn" onclick="saveBili()">手动保存</button>
        <button class="btn sec" onclick="checkAccount('bilibili')">验证大会员</button>
      </div>
      <div class="qr-box" id="qr-bilibili">
        <img id="qr-img-bilibili" alt="B站登录二维码">
        <div class="qr-status" id="qr-msg-bilibili"></div>
        <div class="row" style="justify-content:center">
          <button class="btn sec sm" onclick="cancelQrLogin('bilibili')">取消扫码</button>
        </div>
      </div>
    </div>
  </section>

  <!-- IPTV 直播源 -->
  <section id="tab-live" class="panel">
    <div class="card">
      <h2>本地文件导入（推荐：支持 APTV / M3U / M3U8 / TXT）</h2>
      <p class="tip">直接选择手机或电脑里的 <code>.m3u</code> / <code>.txt</code> 直播源文件上传保存，支持 APTV 回看标签与自动提取 <code>x-tvg-url</code>，无需外网地址。</p>
      <div class="item" style="margin-bottom:10px">
        <div class="item-info">
          <div class="item-title" id="live-file-title">未导入本地文件</div>
          <div class="item-sub" id="live-status">等待载入频道...</div>
        </div>
        <div class="row" style="margin:0">
          <input type="file" id="live-file-input" accept=".m3u,.m3u8,.txt,text/plain,*/*" style="display:none" onchange="uploadLiveFile(this)">
          <button class="btn qr" onclick="document.getElementById('live-file-input').click()">选择文件导入</button>
          <button class="btn danger sm" id="live-clear-local-btn" onclick="clearLocalLiveFile()" style="display:none">清空文件</button>
        </div>
      </div>
    </div>

    <div class="card">
      <h2>远程订阅、自定义 EPG 与回看设置</h2>
      <label>远程直播源订阅地址（可选，每行一条，可与本地文件合并）</label>
      <textarea id="live-url" style="min-height:84px" placeholder="https://example.com/iptv.m3u&#10;https://example.com/live.txt"></textarea>

      <label>自定义 EPG 节目单地址（支持 .xml / .xml.gz，留空则自动使用 M3U 头部 x-tvg-url）</label>
      <input id="live-epg-url" placeholder="例如：https://cdn.jsdelivr.net/gh/kuke31/xmlgz@main/all.xml.gz">

      <label>RTSP 回看代理前缀（可选，留空直接放原 rtsp://；若需走 rtp2httpd 转 HTTP 可填 http://10.10.10.1:1082/rtsp/）</label>
      <input id="live-rtsp-proxy" placeholder="留空直连原 rtsp://（默认）">

      <div id="live-epg-status" class="sub" style="margin-top:8px"></div>
      <div class="row">
        <button class="btn" onclick="saveLiveConfig()">保存并重载频道</button>
        <button class="btn sec" onclick="testLiveEpg()">测试 EPG 载入</button>
        <button class="btn sec" onclick="reloadLive()">刷新缓存</button>
      </div>
    </div>
  </section>

  <!-- 站点开关与排序 -->
  <section id="tab-sites" class="panel">
    <div class="card">
      <h2>站点开关与首页排序</h2>
      <p class="tip">控制哪些站点出现在 MiraPlay 首页及它们的顺序。</p>
      <div id="site-list"></div>
      <div class="row">
        <button class="btn" onclick="saveSiteOrder()">保存排序设置</button>
        <button class="btn sec" onclick="resetSiteOrder()">恢复默认顺序</button>
      </div>
    </div>
  </section>

  <!-- 可选采集站 -->
  <section id="tab-cms" class="panel">
    <div class="card">
      <h2>扩展 AppleCMS 采集站（可选）</h2>
      <p class="tip">如临时需要额外采集源，可随时在此添加标准 JSON 接口。</p>
      <div class="grid">
        <div><label>站点标识 (英文/数字)</label><input id="cms-key" placeholder="例如: my_vod"></div>
        <div><label>站点名称</label><input id="cms-name" placeholder="例如: 极速资源"></div>
      </div>
      <label>采集 API 地址 (JSON)</label>
      <input id="cms-api" placeholder="https://example.com/api.php/provide/vod/">
      <div class="row">
        <button class="btn" onclick="addOrUpdateCms()">保存采集站</button>
        <button class="btn sec" onclick="testCmsForm()">测试连通性</button>
      </div>
      <div id="cms-list" style="margin-top:14px"></div>
    </div>
  </section>

  <!-- 备份与日志 -->
  <section id="tab-backup" class="panel">
    <div class="card">
      <h2>最近请求与错误日志</h2>
      <div class="row" style="margin:0 0 10px">
        <button class="btn sec sm" onclick="loadLogs()">刷新日志</button>
      </div>
      <pre id="logs-preview" class="code">加载中...</pre>
    </div>
    <div class="card">
      <h2>整份配置导出与导入</h2>
      <p class="tip">换设备时一键复制导出全部 Cookie 与 IPTV 订阅，粘贴导入即可恢复。</p>
      <textarea id="profile-json" style="min-height:170px"></textarea>
      <div class="row">
        <button class="btn sec" onclick="loadProfileJson()">刷新配置 JSON</button>
        <button class="btn" onclick="importProfileJson()">导入并覆盖</button>
      </div>
    </div>
    <div class="card">
      <h2>当前 /config 输出预览</h2>
      <pre id="config-preview" class="code">加载中...</pre>
    </div>
  </section>
</div>
<div id="toast" class="toast"></div>

<script>
let state = { sites: [], cms: [] };
const qrTasks = {};

function toast(msg, isErr = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(window.__t);
  window.__t = setTimeout(() => el.classList.remove('show'), 3200);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  const data = await res.json();
  if (!res.ok || data.code === 1) throw new Error(data.msg || data.message || '请求失败');
  return data;
}

document.querySelectorAll('.tab').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
    if (btn.dataset.tab === 'backup') {
      loadProfileJson();
      loadConfigPreview();
      loadLogs();
    }
  };
});

async function loadAll() {
  try {
    const [st, biliRes, panRes, liveCfgRes, sitesRes, cmsRes, ssRes] = await Promise.all([
      api('/website/api/status'),
      api('/website/api/bilibili'),
      api('/website/api/pan/credentials'),
      api('/website/api/livetovod/config'),
      api('/website/api/sites'),
      api('/website/api/cms'),
      api('/website/api/search-sites'),
    ]);

    document.getElementById('st-quark').textContent = st.data.configured.quark ? '已登录' : '未配置';
    document.getElementById('st-baidu').textContent = st.data.configured.baidu ? '已登录' : '未配置';
    document.getElementById('st-bili').textContent = st.data.configured.bilibili ? '已登录' : '未配置';
    document.getElementById('st-live').textContent = st.data.live.channelCount;

    document.getElementById('ss-pansou').value = ssRes.data?.pansouUrl || '';
    document.getElementById('ss-verify-mode').value = ssRes.data?.verifyMode || 'fast';
    document.getElementById('bili-cookie').value = biliRes.data?.cookie || '';
    const p = panRes.data || {};
    document.getElementById('pan-baidu').value = p.baidu?.cookie || '';
    document.getElementById('pan-baidu-temp').value = p.baidu?.tempDirPath || '/MiraPlay_Temp';
    document.getElementById('pan-quark').value = p.quark?.cookie || '';
    document.getElementById('pan-quark-temp').value = p.quark?.tempDirName || 'MiraPlay_Temp';

    const lc = liveCfgRes.data || {};
    document.getElementById('live-url').value = lc.url || '';
    document.getElementById('live-epg-url').value = lc.epgUrl || '';
    document.getElementById('live-rtsp-proxy').value = lc.rtspProxy || '';
    renderLiveFileState(lc);
    renderLiveStatus(lc.status || st.data.live);

    state.sites = sitesRes.data || [];
    state.cms = cmsRes.data || [];
    renderSites();
    renderCms();
  } catch (e) { toast(e.message, true); }
}

// ==================== 扫码登录流程 ====================
async function startQrLogin(provider) {
  await cancelQrLogin(provider, true);
  const box = document.getElementById('qr-' + provider);
  const img = document.getElementById('qr-img-' + provider);
  const msg = document.getElementById('qr-msg-' + provider);
  box.classList.add('show');
  img.removeAttribute('src');
  msg.textContent = '正在生成官方二维码...';

  try {
    const res = await api('/website/api/login/start', {
      method: 'POST',
      body: JSON.stringify({ provider }),
    });
    const d = res.data;
    img.src = d.qrImage;
    msg.textContent = d.msg || '请扫码确认登录';

    const taskId = d.taskId;
    const pollOnce = async () => {
      if (!qrTasks[provider] || qrTasks[provider].taskId !== taskId) return;
      try {
        const pr = await fetch('/website/api/login/poll', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider, taskId }),
        });
        const pd = await pr.json();
        if (!qrTasks[provider] || qrTasks[provider].taskId !== taskId) return;

        if (pd.status === 'success') {
          delete qrTasks[provider];
          box.classList.remove('show');
          toast(pd.msg || '扫码登录成功，Cookie 已自动保存');
          await loadAll();
          checkAccount(provider);
          return;
        }
        if (pd.terminal) {
          delete qrTasks[provider];
          msg.textContent = pd.msg || '二维码已失效，请重新点击扫码登录';
          toast(pd.msg || '扫码失败', true);
          return;
        }
        msg.textContent = pd.msg || '等待扫码确认...';
        qrTasks[provider].timer = setTimeout(pollOnce, 2200);
      } catch (err) {
        if (qrTasks[provider] && qrTasks[provider].taskId === taskId) {
          qrTasks[provider].timer = setTimeout(pollOnce, 2800);
        }
      }
    };

    qrTasks[provider] = { taskId, timer: setTimeout(pollOnce, 2000) };
  } catch (e) {
    box.classList.remove('show');
    toast(e.message, true);
  }
}

async function cancelQrLogin(provider, silent = false) {
  const cur = qrTasks[provider];
  if (cur) {
    clearTimeout(cur.timer);
    delete qrTasks[provider];
    fetch('/website/api/login/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskId: cur.taskId }),
    }).catch(() => {});
  }
  const box = document.getElementById('qr-' + provider);
  if (box) box.classList.remove('show');
  if (!silent && cur) toast('已取消扫码登录');
}

async function saveBili() {
  try {
    await api('/website/api/bilibili', {
      method: 'PUT',
      body: JSON.stringify({ cookie: document.getElementById('bili-cookie').value.trim() }),
    });
    toast('Bilibili Cookie 已保存');
    loadAll();
  } catch (e) { toast(e.message, true); }
}

async function savePanCreds() {
  try {
    await api('/website/api/pan/credentials', {
      method: 'PUT',
      body: JSON.stringify({
        baidu: {
          cookie: document.getElementById('pan-baidu').value.trim(),
          tempDirPath: document.getElementById('pan-baidu-temp').value.trim() || '/MiraPlay_Temp',
        },
        quark: {
          cookie: document.getElementById('pan-quark').value.trim(),
          tempDirName: document.getElementById('pan-quark-temp').value.trim() || 'MiraPlay_Temp',
        },
      }),
    });
    toast('网盘凭证已保存');
    loadAll();
  } catch (e) { toast(e.message, true); }
}

async function checkAccount(type) {
  const tagMap = { bilibili: 'bili-check-tag', baidu: 'baidu-check-tag', quark: 'quark-check-tag' };
  const tag = document.getElementById(tagMap[type]);
  if (!tag) return;
  tag.textContent = '验证中...';
  tag.className = 'pill';
  try {
    const res = await api('/website/api/check/' + type, { method: 'POST', body: '{}' });
    const d = res.data || {};
    let label = '已生效';
    if (type === 'bilibili') label = (d.uname || '已登录') + ' · ' + (d.vipLabel || (d.isVip ? '大会员' : '普通'));
    if (type === 'baidu') label = (d.username || '已登录') + ' · ' + (d.vipType || '');
    if (type === 'quark') label = (d.vipType || '已登录') + (d.totalCapacity ? ' · ' + d.usedCapacity + '/' + d.totalCapacity : '');
    tag.textContent = label;
    tag.className = 'pill ok';
    toast('验证通过：' + label);
  } catch (e) {
    tag.textContent = '验证失败';
    toast(e.message, true);
  }
}

async function saveSearchSites() {
  try {
    await api('/website/api/search-sites', {
      method: 'PUT',
      body: JSON.stringify({
        pansouUrl: document.getElementById('ss-pansou').value.trim(),
        verifyMode: document.getElementById('ss-verify-mode').value,
      }),
    });
    toast('PanSou 搜索设置已保存');
  } catch (e) { toast(e.message, true); }
}

async function checkPanSou() {
  const tag = document.getElementById('pansou-check-tag');
  const out = document.getElementById('pansou-test-out');
  const inputUrl = document.getElementById('ss-pansou').value.trim();
  tag.textContent = '检测中...';
  tag.className = 'pill';
  out.textContent = '正在探测 ' + (inputUrl || 'http://10.10.10.80:8080') + '/api/health ...';
  try {
    const res = await api('/website/api/check/pansou', {
      method: 'POST',
      body: JSON.stringify({ pansouUrl: inputUrl }),
    });
    const d = res.data || {};
    const tgText = d.tgReachable === true ? ' · TG正常' : (d.tgReachable === false ? ' · TG未通' : '');
    const label = d.channelsCount + ' 频道 · ' + d.pluginsCount + ' 插件' + tgText + ' · ' + d.ms + 'ms';
    tag.textContent = label;
    tag.className = 'pill ok';
    out.textContent = '已连通：' + d.url + '（' + label + '）';
    toast('PanSou 连通正常：' + label);
  } catch (e) {
    tag.textContent = '连接失败';
    out.textContent = '连接失败原因：' + e.message;
    toast(e.message, true);
  }
}

async function testPanSouSearch() {
  const out = document.getElementById('pansou-test-out');
  const modeNames = { fast: '快速验活', deep: '深度验活', off: '关闭验活' };
  out.textContent = '正在向 PanSou 搜索「沙丘」并按当前模式验活第 1 页...';
  try {
    const res = await api('/website/api/test/pansou-search', { method: 'POST', body: JSON.stringify({ kw: '沙丘' }) });
    const d = res.data || {};
    const mName = modeNames[d.mode] || d.mode || '快速验活';
    out.textContent = '搜索成功 [' + mName + ', ' + d.ms + 'ms]：夸克第1页有效 ' + d.quarkCount + ' 条（原始 ' + (d.quarkRaw ?? d.quarkCount) + '），百度第1页有效 ' + d.baiduCount + ' 条（原始 ' + (d.baiduRaw ?? d.baiduCount) + '）';
    toast('搜片成功：夸克有效 ' + d.quarkCount + ' 条 · 百度有效 ' + d.baiduCount + ' 条');
  } catch (e) {
    out.textContent = '搜索失败：' + e.message;
    toast(e.message, true);
  }
}

function renderLiveFileState(cfg) {
  const titleEl = document.getElementById('live-file-title');
  const clearBtn = document.getElementById('live-clear-local-btn');
  if (cfg && cfg.hasLocalFile) {
    const kb = ((cfg.localBytes || 0) / 1024).toFixed(1);
    titleEl.textContent = '已导入本地文件：' + (cfg.fileName || 'local.m3u') + '（' + kb + ' KB）';
    clearBtn.style.display = 'inline-block';
  } else {
    titleEl.textContent = '未导入本地文件';
    clearBtn.style.display = 'none';
  }
}

function renderLiveStatus(live) {
  const el = document.getElementById('live-status');
  const epgEl = document.getElementById('live-epg-status');
  if (!live) return;
  let txt = '已解析 ' + (live.groupCount || 0) + ' 个分组，共 ' + (live.channelCount || 0) + ' 个频道';
  if (live.catchupCount) txt += '（其中 ' + live.catchupCount + ' 个支持回看）';
  if (live.errors && live.errors.length) {
    txt += ' ｜ 远程失败 ' + live.errors.length + ' 条：' + live.errors.map((x) => x.message).join('; ');
  }
  el.textContent = txt;
  if (epgEl) {
    const urls = Array.isArray(live.epgUrls) ? live.epgUrls : [];
    if (live.epgLoaded) {
      epgEl.textContent = 'EPG 已载入：' + live.epgChannelCount + ' 个频道，' + live.epgProgrammeCount + ' 条近 7 天节目单';
    } else if (urls.length > 0) {
      epgEl.textContent = '当前生效 EPG：' + urls[0] + '（点进支持回看的频道时自动加载）';
    } else {
      epgEl.textContent = '当前未配置 EPG（未匹配到节目单时将自动按整点时段回看）';
    }
  }
}

async function uploadLiveFile(input) {
  const file = input.files && input.files[0];
  if (!file) return;
  input.value = '';
  try {
    const content = await file.text();
    const res = await api('/website/api/livetovod/upload', {
      method: 'POST',
      body: JSON.stringify({ fileName: file.name, content }),
    });
    renderLiveStatus(res.data);
    toast(res.msg || '本地直播源已导入');
    loadAll();
  } catch (e) { toast(e.message, true); }
}

async function clearLocalLiveFile() {
  try {
    const res = await api('/website/api/livetovod/local', { method: 'DELETE' });
    renderLiveStatus(res.data);
    toast('已清空本地直播源文件');
    loadAll();
  } catch (e) { toast(e.message, true); }
}

async function saveLiveConfig() {
  try {
    const res = await api('/website/api/livetovod/config', {
      method: 'PUT',
      body: JSON.stringify({
        url: document.getElementById('live-url').value.trim(),
        epgUrl: document.getElementById('live-epg-url').value.trim(),
        rtspProxy: document.getElementById('live-rtsp-proxy').value.trim(),
      }),
    });
    renderLiveStatus(res.data);
    toast('IPTV 设置已保存并重载');
    loadAll();
  } catch (e) { toast(e.message, true); }
}

async function testLiveEpg() {
  const epgEl = document.getElementById('live-epg-status');
  epgEl.textContent = '正在下载并解析 EPG 节目单，请稍候...';
  try {
    const res = await api('/website/api/livetovod/test-epg', {
      method: 'POST',
      body: JSON.stringify({ epgUrl: document.getElementById('live-epg-url').value.trim() }),
    });
    const d = res.data || {};
    epgEl.textContent = 'EPG 测试成功 (' + d.ms + 'ms)：' + d.epgChannelCount + ' 个频道，' + d.epgProgrammeCount + ' 条近 7 天节目单';
    toast('EPG 加载成功：' + d.epgProgrammeCount + ' 条节目');
  } catch (e) {
    epgEl.textContent = 'EPG 加载失败：' + e.message;
    toast(e.message, true);
  }
}

async function reloadLive() {
  try {
    const res = await api('/website/api/livetovod/reload', { method: 'POST', body: '{}' });
    renderLiveStatus(res.data);
    toast('IPTV 直播源已刷新');
  } catch (e) { toast(e.message, true); }
}

function renderSites() {
  const box = document.getElementById('site-list');
  box.innerHTML = state.sites.map((s, idx) => \`
    <div class="item">
      <div class="item-info">
        <div class="item-title">\${escapeHtml(s.name)} <span class="pill">\${escapeHtml(s.key)}</span></div>
        <div class="item-sub">\${escapeHtml(s.api)}</div>
      </div>
      <div class="row" style="margin:0">
        <button class="btn sec sm" onclick="moveSite(\${idx}, -1)">↑</button>
        <button class="btn sec sm" onclick="moveSite(\${idx}, 1)">↓</button>
        <label class="switch" style="margin:0">
          <input type="checkbox" \${s.enable !== false ? 'checked' : ''} onchange="state.sites[\${idx}].enable = this.checked">
          <span>启用</span>
        </label>
      </div>
    </div>\`).join('');
}

function moveSite(idx, dir) {
  const next = idx + dir;
  if (next < 0 || next >= state.sites.length) return;
  const tmp = state.sites[idx];
  state.sites[idx] = state.sites[next];
  state.sites[next] = tmp;
  renderSites();
}

async function saveSiteOrder() {
  try {
    await api('/website/api/sites', { method: 'PUT', body: JSON.stringify({ list: state.sites }) });
    toast('站点顺序已保存');
    loadAll();
  } catch (e) { toast(e.message, true); }
}

async function resetSiteOrder() {
  try {
    await api('/website/api/sites', { method: 'DELETE' });
    toast('已恢复默认顺序');
    loadAll();
  } catch (e) { toast(e.message, true); }
}

function renderCms() {
  const box = document.getElementById('cms-list');
  box.innerHTML = state.cms.map((c, idx) => \`
    <div class="item">
      <div class="item-info">
        <div class="item-title">\${escapeHtml(c.name)} <span class="pill">\${escapeHtml(c.key)}</span></div>
        <div class="item-sub">\${escapeHtml(c.api)}</div>
      </div>
      <button class="btn danger sm" onclick="deleteCms(\${idx})">删除</button>
    </div>\`).join('') || '<div class="sub">当前未添加额外采集站</div>';
}

async function addOrUpdateCms() {
  const key = document.getElementById('cms-key').value.trim();
  const name = document.getElementById('cms-name').value.trim();
  const apiUrl = document.getElementById('cms-api').value.trim();
  if (!key || !apiUrl) return toast('请填写站点标识和 API 地址', true);
  const next = state.cms.filter((x) => x.key !== key);
  next.push({ key, name: name || key, api: apiUrl, enable: true, excludeCategories: ['伦理', '福利', '写真'] });
  try {
    await api('/website/api/cms', { method: 'PUT', body: JSON.stringify({ list: next }) });
    document.getElementById('cms-key').value = '';
    document.getElementById('cms-name').value = '';
    document.getElementById('cms-api').value = '';
    toast('采集站已保存');
    loadAll();
  } catch (e) { toast(e.message, true); }
}

async function deleteCms(idx) {
  const next = state.cms.filter((_, i) => i !== idx);
  try {
    await api('/website/api/cms', { method: 'PUT', body: JSON.stringify({ list: next }) });
    toast('已删除');
    loadAll();
  } catch (e) { toast(e.message, true); }
}

async function testCmsForm() {
  const apiUrl = document.getElementById('cms-api').value.trim();
  if (!apiUrl) return toast('请先填写采集 API 地址', true);
  try {
    const res = await api('/website/api/cms/test', { method: 'POST', body: JSON.stringify({ api: apiUrl }) });
    toast('连通成功：共 ' + res.data.classCount + ' 个分类，耗时 ' + res.data.ms + 'ms');
  } catch (e) { toast(e.message, true); }
}

async function loadLogs() {
  try {
    const res = await api('/website/api/logs');
    document.getElementById('logs-preview').textContent = JSON.stringify(res.data, null, 2);
  } catch (e) { document.getElementById('logs-preview').textContent = e.message; }
}

async function loadProfileJson() {
  try {
    const res = await api('/website/api/profile');
    document.getElementById('profile-json').value = JSON.stringify(res.data, null, 2);
  } catch (e) { toast(e.message, true); }
}

async function importProfileJson() {
  try {
    const parsed = JSON.parse(document.getElementById('profile-json').value);
    await api('/website/api/profile', { method: 'PUT', body: JSON.stringify(parsed) });
    toast('配置已导入');
    loadAll();
  } catch (e) { toast('导入失败：' + e.message, true); }
}

async function loadConfigPreview() {
  try {
    const res = await fetch('/config');
    const json = await res.json();
    document.getElementById('config-preview').textContent = JSON.stringify(json, null, 2);
  } catch (e) { document.getElementById('config-preview').textContent = e.message; }
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

loadAll();
</script>
</body>
</html>`;
}
