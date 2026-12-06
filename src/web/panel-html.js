/**
 * 专属定制版 /website 管理面板（Bilibili 大会员 + 百度网盘 SVIP + 夸克网盘 + IPTV）
 */
export function renderPanelHtml(sourceName = 'MyMiraSource') {
  const safeName = String(sourceName).replace(/[<>&"]/g, '');
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<title>${safeName} - 管理面板</title>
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
  .wrap { max-width: 960px; margin: 0 auto; padding: 20px 16px 64px; }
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
  .card h2 { margin: 0 0 8px; font-size: 15px; display: flex; align-items: center; gap: 8px; }
  .card p.tip { margin: 0 0 12px; color: var(--muted); font-size: 12px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px; }
  .stat { background: var(--card-2); border-radius: 10px; padding: 12px; border: 1px solid var(--border); }
  .stat .k { color: var(--muted); font-size: 12px; }
  .stat .v { font-size: 18px; font-weight: 700; margin-top: 2px; }
  label { display: block; font-size: 12px; color: var(--muted); margin: 10px 0 4px; }
  input, textarea { width: 100%; background: #10161d; border: 1px solid var(--border); color: var(--text); border-radius: 8px; padding: 9px 11px; font: inherit; outline: none; }
  input:focus, textarea:focus { border-color: rgba(74,222,128,.55); }
  textarea { min-height: 78px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 12px; }
  .btn { background: var(--accent); color: #082010; border: none; border-radius: 8px; padding: 8px 14px; font-weight: 600; cursor: pointer; font-size: 13px; }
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
      <h1>${safeName} <span class="badge">B站 · 百度 · 夸克 · IPTV</span></h1>
      <div class="sub">个人专属 MiraPlay 订阅源管理后台（凭证仅保存在本机/客户端）</div>
    </div>
    <div class="row" style="margin:0">
      <a class="btn sec sm" href="/config" target="_blank" style="text-decoration:none">查看 /config</a>
      <button class="btn sec sm" onclick="loadAll()">刷新状态</button>
    </div>
  </header>

  <div class="tabs">
    <button class="tab active" data-tab="accounts">会员账号</button>
    <button class="tab" data-tab="live">IPTV 直播</button>
    <button class="tab" data-tab="shares">网盘片单</button>
    <button class="tab" data-tab="sites">站点顺序</button>
    <button class="tab" data-tab="cms">可选采集站</button>
    <button class="tab" data-tab="backup">备份与调试</button>
  </div>

  <!-- 会员账号（Bilibili + 百度网盘 + 夸克网盘） -->
  <section id="tab-accounts" class="panel active">
    <div class="grid" style="margin-bottom:14px">
      <div class="stat"><div class="k">Bilibili 大会员</div><div class="v" id="st-bili">-</div></div>
      <div class="stat"><div class="k">百度网盘 SVIP</div><div class="v" id="st-baidu">-</div></div>
      <div class="stat"><div class="k">夸克网盘</div><div class="v" id="st-quark">-</div></div>
      <div class="stat"><div class="k">IPTV 频道数</div><div class="v" id="st-live">-</div></div>
    </div>

    <div class="card">
      <h2>自建 PanSou 搜索引擎（夸克 + 百度全网搜） <span class="pill" id="pansou-check-tag">未检测</span></h2>
      <p class="tip">填入你局域网部署的 PanSou 地址（默认 <code>http://10.10.10.80:8080</code>），驱动「夸克|全网搜」与「百度|全网搜」。</p>
      <label>PanSou 服务地址</label>
      <input id="ss-pansou" placeholder="http://10.10.10.80:8080">
      <div class="row">
        <button class="btn" onclick="saveSearchSites()">保存 PanSou 地址</button>
        <button class="btn sec" onclick="checkPanSou()">测试连通性</button>
        <button class="btn sec" onclick="testPanSouSearch()">实测搜「沙丘」</button>
      </div>
      <div id="pansou-test-out" class="sub" style="margin-top:8px"></div>
    </div>

    <div class="card">
      <h2>Bilibili 大会员 Cookie <span class="pill" id="bili-check-tag">未验证</span></h2>
      <p class="tip">浏览器登录 bilibili.com 后，在开发者工具请求头中复制完整 Cookie（至少包含 <code>SESSDATA</code>），解锁 4K/1080P60、大会员番剧影视与「稍后再看」。</p>
      <textarea id="bili-cookie" placeholder="SESSDATA=xxx; bili_jct=xxx; DedeUserID=xxx"></textarea>
      <div class="row">
        <button class="btn" onclick="saveBili()">保存 B站 Cookie</button>
        <button class="btn sec" onclick="checkAccount('bilibili')">验证登录与大会员</button>
      </div>
    </div>

    <div class="card">
      <h2>百度网盘 SVIP <span class="pill" id="baidu-check-tag">未验证</span></h2>
      <p class="tip">浏览器登录 pan.baidu.com 复制包含 <code>BDUSS</code>（及 <code>STOKEN</code>）的 Cookie。支持直接浏览个人百度网盘、分享转存播放与 SVIP 原画直链。</p>
      <label>百度网盘 Cookie</label>
      <textarea id="pan-baidu" placeholder="BDUSS=xxx; STOKEN=xxx; ..."></textarea>
      <div class="grid">
        <div><label>个人网盘起始浏览路径</label><input id="pan-baidu-root" placeholder="/ 或 /影视" value="/"></div>
        <div><label>分享转存临时目录</label><input id="pan-baidu-temp" placeholder="/MiraPlay_Temp" value="/MiraPlay_Temp"></div>
      </div>
      <div class="row">
        <button class="btn" onclick="savePanCreds()">保存网盘设置</button>
        <button class="btn sec" onclick="checkAccount('baidu')">验证百度账号</button>
      </div>
    </div>

    <div class="card">
      <h2>夸克网盘 <span class="pill" id="quark-check-tag">未验证</span></h2>
      <p class="tip">浏览器登录 pan.quark.cn 复制请求头中的完整 Cookie。支持浏览个人夸克网盘、分享转存自动清理与原画/4K 播放。</p>
      <label>夸克网盘 Cookie</label>
      <textarea id="pan-quark" placeholder="粘贴 pan.quark.cn 完整 Cookie"></textarea>
      <div class="grid">
        <div><label>个人网盘起始目录 ID（默认 0 为根目录）</label><input id="pan-quark-root" placeholder="0" value="0"></div>
        <div><label>分享转存临时目录名</label><input id="pan-quark-temp" placeholder="MiraPlay_Temp" value="MiraPlay_Temp"></div>
      </div>
      <div class="row">
        <button class="btn" onclick="savePanCreds()">保存网盘设置</button>
        <button class="btn sec" onclick="checkAccount('quark')">验证夸克账号</button>
      </div>
    </div>
  </section>

  <!-- IPTV 直播源 -->
  <section id="tab-live" class="panel">
    <div class="card">
      <h2>IPTV 直播源订阅地址（M3U / M3U8 / TXT）</h2>
      <p class="tip">支持同时填写多条订阅链接（每行一条），自动合并去重、按分组展示，同名频道自动归类为多线路切换。</p>
      <label>直播源 URL 列表</label>
      <textarea id="live-url" style="min-height:120px" placeholder="https://example.com/iptv.m3u&#10;https://example.com/live.txt"></textarea>
      <div id="live-status" class="sub" style="margin-top:8px"></div>
      <div class="row">
        <button class="btn" onclick="saveLiveUrl()">保存并重载频道</button>
        <button class="btn sec" onclick="reloadLive()">强制刷新缓存</button>
      </div>
    </div>
  </section>

  <!-- 网盘分享片单 -->
  <section id="tab-shares" class="panel">
    <div class="card">
      <h2>收藏百度 / 夸克网盘分享合集</h2>
      <p class="tip">添加常用网盘分享链接到「我的网盘片单」站点，支持分类与搜索，点开自动列出视频并播放。</p>
      <div class="grid">
        <div><label>影片/合集名称</label><input id="sh-name" placeholder="例如: 沙丘2 4K HDR"></div>
        <div><label>分类</label><input id="sh-cat" placeholder="例如: 电影 / 剧集 / 4K收藏" value="4K收藏"></div>
      </div>
      <div class="grid">
        <div><label>网盘分享链接（百度 / 夸克）</label><input id="sh-url" placeholder="https://pan.quark.cn/s/... 或 https://pan.baidu.com/s/..."></div>
        <div><label>提取码（可选）</label><input id="sh-pwd" placeholder="无密码或链接已含 pwd 可留空"></div>
      </div>
      <div class="grid">
        <div><label>封面图 URL（可选）</label><input id="sh-pic" placeholder="https://..."></div>
        <div><label>备注（可选）</label><input id="sh-remarks" placeholder="例如: 4K 原画 / 全24集"></div>
      </div>
      <div class="row">
        <button class="btn" onclick="addPanShare()">添加到片单</button>
      </div>
      <div id="share-list" style="margin-top:14px"></div>
    </div>
  </section>

  <!-- 站点开关与排序 -->
  <section id="tab-sites" class="panel">
    <div class="card">
      <h2>站点开关与首页排序</h2>
      <p class="tip">调整各个站点在 MiraPlay 中的展示顺序或关闭不需要的站点。</p>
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
      <p class="tip">平时专注 B站 + 百度/夸克 + IPTV 无需配置；如临时需要，可随时在此添加标准 JSON 采集接口。</p>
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

  <!-- 备份与调试 -->
  <section id="tab-backup" class="panel">
    <div class="card">
      <h2>整份配置导出与导入</h2>
      <p class="tip">换设备时一键复制导出全部 Cookie、IPTV 订阅与片单，粘贴导入即可恢复。</p>
      <textarea id="profile-json" style="min-height:190px"></textarea>
      <div class="row">
        <button class="btn sec" onclick="loadProfileJson()">刷新配置 JSON</button>
        <button class="btn" onclick="importProfileJson()">导入并覆盖</button>
      </div>
    </div>
    <div class="card">
      <h2>最近请求日志（排查搜索与播放问题）</h2>
      <div class="row" style="margin:0 0 10px">
        <button class="btn sec sm" onclick="loadLogs()">刷新请求日志</button>
      </div>
      <pre id="logs-preview" class="code">加载中...</pre>
    </div>
    <div class="card">
      <h2>当前 /config 输出预览</h2>
      <pre id="config-preview" class="code">加载中...</pre>
    </div>
  </section>
</div>
<div id="toast" class="toast"></div>

<script>
let state = { sites: [], cms: [], shares: [] };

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
    const [st, biliRes, panRes, liveRes, sharesRes, sitesRes, cmsRes, ssRes] = await Promise.all([
      api('/website/api/status'),
      api('/website/api/bilibili'),
      api('/website/api/pan/credentials'),
      api('/website/api/livetovod/url'),
      api('/website/api/pan/shares'),
      api('/website/api/sites'),
      api('/website/api/cms'),
      api('/website/api/search-sites'),
    ]);

    document.getElementById('ss-pansou').value = ssRes.data?.pansouUrl || '';

    document.getElementById('st-bili').textContent = st.data.configured.bilibili ? '已配置' : '未配置';
    document.getElementById('st-baidu').textContent = st.data.configured.baidu ? '已配置' : '未配置';
    document.getElementById('st-quark').textContent = st.data.configured.quark ? '已配置' : '未配置';
    document.getElementById('st-live').textContent = st.data.live.channelCount;

    document.getElementById('bili-cookie').value = biliRes.data?.cookie || '';
    const p = panRes.data || {};
    document.getElementById('pan-baidu').value = p.baidu?.cookie || '';
    document.getElementById('pan-baidu-root').value = p.baidu?.rootPath || '/';
    document.getElementById('pan-baidu-temp').value = p.baidu?.tempDirPath || '/MiraPlay_Temp';
    document.getElementById('pan-quark').value = p.quark?.cookie || '';
    document.getElementById('pan-quark-root').value = p.quark?.rootFid || '0';
    document.getElementById('pan-quark-temp').value = p.quark?.tempDirName || 'MiraPlay_Temp';

    document.getElementById('live-url').value = liveRes.data || '';
    renderLiveStatus(st.data.live);

    state.shares = sharesRes.data || [];
    state.sites = sitesRes.data || [];
    state.cms = cmsRes.data || [];

    renderShares();
    renderSites();
    renderCms();
  } catch (e) { toast(e.message, true); }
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
          rootPath: document.getElementById('pan-baidu-root').value.trim() || '/',
          tempDirPath: document.getElementById('pan-baidu-temp').value.trim() || '/MiraPlay_Temp',
        },
        quark: {
          cookie: document.getElementById('pan-quark').value.trim(),
          rootFid: document.getElementById('pan-quark-root').value.trim() || '0',
          tempDirName: document.getElementById('pan-quark-temp').value.trim() || 'MiraPlay_Temp',
        },
      }),
    });
    toast('百度与夸克网盘配置已保存');
    loadAll();
  } catch (e) { toast(e.message, true); }
}

async function checkAccount(type) {
  const tagMap = { bilibili: 'bili-check-tag', baidu: 'baidu-check-tag', quark: 'quark-check-tag' };
  const tag = document.getElementById(tagMap[type]);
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

function renderLiveStatus(live) {
  const el = document.getElementById('live-status');
  if (!live) return;
  let txt = '已解析 ' + live.groupCount + ' 个分组，共 ' + live.channelCount + ' 个频道';
  if (live.errors && live.errors.length) {
    txt += ' ｜ 失败 ' + live.errors.length + ' 条：' + live.errors.map((x) => x.message).join('; ');
  }
  el.textContent = txt;
}

async function saveLiveUrl() {
  try {
    const res = await api('/website/api/livetovod/url', {
      method: 'PUT',
      body: JSON.stringify({ url: document.getElementById('live-url').value.trim() }),
    });
    renderLiveStatus(res.data);
    toast('IPTV 直播源已保存并重载');
    loadAll();
  } catch (e) { toast(e.message, true); }
}

async function reloadLive() {
  try {
    const res = await api('/website/api/livetovod/reload', { method: 'POST', body: '{}' });
    renderLiveStatus(res.data);
    toast('IPTV 直播源已刷新');
  } catch (e) { toast(e.message, true); }
}

function renderShares() {
  const box = document.getElementById('share-list');
  box.innerHTML = state.shares.map((s, idx) => \`
    <div class="item">
      <div class="item-info">
        <div class="item-title">\${escapeHtml(s.name)} <span class="pill">\${escapeHtml(s.category || '默认收藏')}</span></div>
        <div class="item-sub">\${escapeHtml(s.url)}</div>
      </div>
      <button class="btn danger sm" onclick="deleteShare(\${idx})">删除</button>
    </div>\`).join('') || '<div class="sub">暂未添加网盘片单</div>';
}

async function addPanShare() {
  const name = document.getElementById('sh-name').value.trim();
  const url = document.getElementById('sh-url').value.trim();
  if (!name || !url) return toast('请填写名称和网盘分享链接', true);
  const next = [...state.shares, {
    id: 'pan_' + Date.now(),
    name,
    category: document.getElementById('sh-cat').value.trim() || '4K收藏',
    url,
    pwd: document.getElementById('sh-pwd').value.trim(),
    pic: document.getElementById('sh-pic').value.trim(),
    remarks: document.getElementById('sh-remarks').value.trim(),
  }];
  try {
    await api('/website/api/pan/shares', { method: 'PUT', body: JSON.stringify({ list: next }) });
    document.getElementById('sh-name').value = '';
    document.getElementById('sh-url').value = '';
    document.getElementById('sh-pwd').value = '';
    toast('已添加到网盘片单');
    loadAll();
  } catch (e) { toast(e.message, true); }
}

async function deleteShare(idx) {
  const next = state.shares.filter((_, i) => i !== idx);
  try {
    await api('/website/api/pan/shares', { method: 'PUT', body: JSON.stringify({ list: next }) });
    toast('已删除');
    loadAll();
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

async function saveSearchSites() {
  try {
    await api('/website/api/search-sites', {
      method: 'PUT',
      body: JSON.stringify({
        pansouUrl: document.getElementById('ss-pansou').value.trim(),
      }),
    });
    toast('PanSou 地址已保存并立即生效');
  } catch (e) { toast(e.message, true); }
}

async function checkPanSou() {
  const tag = document.getElementById('pansou-check-tag');
  tag.textContent = '检测中...';
  tag.className = 'pill';
  try {
    const res = await api('/website/api/check/pansou', { method: 'POST', body: '{}' });
    const d = res.data || {};
    const label = d.channelsCount + ' 频道 · ' + d.pluginsCount + ' 插件 · ' + d.ms + 'ms';
    tag.textContent = label;
    tag.className = 'pill ok';
    toast('PanSou 连通正常：' + label);
  } catch (e) {
    tag.textContent = '连接失败';
    toast(e.message, true);
  }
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

async function testPanSouSearch() {
  const out = document.getElementById('pansou-test-out');
  out.textContent = '正在向 PanSou 搜索「沙丘」...';
  try {
    const res = await api('/website/api/test/pansou-search', {
      method: 'POST',
      body: JSON.stringify({ kw: '沙丘' }),
    });
    const d = res.data || {};
    out.textContent = '搜索成功 (' + d.ms + 'ms)：夸克 ' + d.quarkCount + ' 条，百度 ' + d.baiduCount + ' 条';
    toast('搜片成功：夸克 ' + d.quarkCount + ' 条 · 百度 ' + d.baiduCount + ' 条');
  } catch (e) {
    out.textContent = '搜索失败：' + e.message;
    toast(e.message, true);
  }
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
  } catch (e) { toast(e.message, true); }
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
