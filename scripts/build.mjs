import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const entryFile = path.join(rootDir, 'src', 'index.js');
const configEntryFile = path.join(rootDir, 'src', 'index.config.js');
const outFile = path.join(distDir, 'index.js');
const md5File = path.join(distDir, 'index.js.md5');
const configOutFile = path.join(distDir, 'index.config.js');
const configMd5File = path.join(distDir, 'index.config.js.md5');
const metaFile = path.join(distDir, 'meta.json');
const landingFile = path.join(distDir, 'index.html');

async function build() {
  await fs.rm(distDir, { recursive: true, force: true });
  await fs.mkdir(distDir, { recursive: true });

  // 1. 打包主程序 dist/index.js
  await esbuild.build({
    entryPoints: [entryFile],
    outfile: outFile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: ['node18'],
    minify: true,
    legalComments: 'none',
    logLevel: 'info',
  });

  // 2. 按 CatPawOpen 官方规范打包 dist/index.config.js
  await esbuild.build({
    entryPoints: [configEntryFile],
    outfile: configOutFile,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: ['node18'],
    charset: 'utf8',
    minify: false,
    legalComments: 'none',
    logLevel: 'info',
  });

  const buffer = await fs.readFile(outFile);
  const md5 = crypto.createHash('md5').update(buffer).digest('hex');
  await fs.writeFile(md5File, md5, 'utf8');

  const configBuffer = await fs.readFile(configOutFile);
  const configMd5 = crypto.createHash('md5').update(configBuffer).digest('hex');
  await fs.writeFile(configMd5File, configMd5, 'utf8');

  // 防止外层 package.json 的 "type": "module" 影响本地直接运行 node dist/index.js
  await fs.writeFile(
    path.join(distDir, 'package.json'),
    JSON.stringify({ type: 'commonjs' }, null, 2) + '\n',
    'utf8',
  );

  const meta = {
    builtAt: new Date().toISOString(),
    sizeBytes: buffer.length,
    sizeKB: Number((buffer.length / 1024).toFixed(2)),
    md5,
    configMd5,
  };
  await fs.writeFile(metaFile, JSON.stringify(meta, null, 2) + '\n', 'utf8');

  const landingHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>MiraPlay 个人订阅源</title>
<style>
  body { margin:0; font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; background:#0f1419; color:#e8eef5; display:grid; place-items:center; min-height:100vh; padding:20px; }
  .card { max-width:560px; width:100%; background:#182028; border:1px solid rgba(255,255,255,.1); border-radius:14px; padding:24px; }
  h1 { margin:0 0 8px; font-size:20px; }
  p { color:#8fa1b3; margin:6px 0 14px; }
  .box { background:#0b1015; border:1px solid rgba(255,255,255,.1); border-radius:10px; padding:12px; font-family:ui-monospace,monospace; word-break:break-all; color:#4ade80; }
  .meta { margin-top:14px; font-size:12px; color:#8fa1b3; }
  button { margin-top:14px; background:#4ade80; color:#082010; border:none; border-radius:8px; padding:9px 16px; font-weight:600; cursor:pointer; }
</style>
</head>
<body>
  <div class="card">
    <h1>MiraPlay / CatPawOpen 个人订阅源</h1>
    <p>复制下方订阅地址，填入 MiraPlay 或 CatPawOpen 即可使用（Bilibili · 百度网盘 · 夸克网盘 · IPTV）：</p>
    <div class="box" id="sub-url"></div>
    <button onclick="copyUrl()">复制订阅链接</button>
    <div class="meta">
      <div>index.js MD5: <code>${md5}</code></div>
      <div>index.config.js MD5: <code>${configMd5}</code></div>
      <div>包体积: ${meta.sizeKB} KB</div>
      <div>构建时间: ${meta.builtAt}</div>
    </div>
  </div>
  <script>
    const base = location.href.replace(/index\\.html$/, '').replace(/\\/+$/, '');
    const subUrl = base + '/index.js.md5';
    document.getElementById('sub-url').textContent = subUrl;
    function copyUrl() {
      navigator.clipboard.writeText(subUrl).then(() => alert('已复制订阅链接：' + subUrl));
    }
  </script>
</body>
</html>`;
  await fs.writeFile(landingFile, landingHtml, 'utf8');

  console.log('\nBuild succeeded:');
  console.log(`  dist/index.js             (${meta.sizeKB} KB)`);
  console.log(`  dist/index.js.md5         (${md5})`);
  console.log(`  dist/index.config.js`);
  console.log(`  dist/index.config.js.md5  (${configMd5})`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
