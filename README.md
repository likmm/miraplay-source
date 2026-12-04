# MyMiraSource — 个人专属 MiraPlay 订阅源（B站 · 百度网盘 · 夸克网盘 · IPTV）

一套轻巧干净、专为 **Bilibili 大会员 + 百度网盘 SVIP + 夸克网盘 + IPTV 直播** 定制的可维护 MiraPlay / CatPawOpen Node.js 源工程，支持自动打包 `index.js` + `index.js.md5` 与 GitHub Pages 免费自动发布。

## 内置站点一览

1. **Bilibili 大会员**（`src/spiders/bilibili.js`）
   - 填入 B站 Cookie（包含 `SESSDATA`）解锁 **4K / 杜比视界 / HDR / 1080P60 / 1080P+** 及大会员番剧、电影、电视剧、纪录片、综艺；
   - 支持全站热门、分区榜单、**我的稍后再看**与全站搜索（影视+番剧+普通视频）；
   - 内置 **MPEG-DASH MPD 代理**，原生多画质切换并自动附带 B站实时弹幕。
2. **我的夸克网盘**（`src/spiders/myquark.js`、`src/spiders/pan/quark.js`）
   - 直接以目录形式浏览自己夸克网盘里的电影与剧集，支持网盘内搜索与原画直链 / 4K 云端转码播放。
3. **我的百度网盘**（`src/spiders/mybaidu.js`、`src/spiders/pan/baidu.js`）
   - 直接浏览自己百度网盘目录与视频（可自定义起始路径如 `/影视`），支持网盘内搜索、SVIP 原画直链 + 云端 1080P 流双线路切换。
4. **我的网盘片单**（`src/spiders/panlist.js`）
   - 收藏百度网盘与夸克网盘的分享链接，支持自动转存至临时目录、定期清理旧转存并直接播放。
5. **IPTV 直播**（`src/spiders/livetovod.js`）
   - 兼容 **M3U / M3U8** 与 **TXT**（`分组,#genre#`），支持多条订阅链接合并去重、分组浏览、同名频道多线路切换与搜索。
6. **推送**（`src/spiders/push.js`）
   - 支持在 MiraPlay 中直接推送视频直链、**百度网盘分享**、**夸克网盘分享**或 **B站视频/番剧链接**即时解析播放。
7. **轻量 `/website` 管理面板**（`src/web/`）
   - 集中管理 B站/百度/夸克 Cookie（带一键验证登录与会员等级按钮）、IPTV 直播地址、网盘片单、站点排序与 JSON 备份恢复。

---

## 快速上线（GitHub Pages 免费自动托管）

1. 在 GitHub 新建一个仓库（例如 `miraplay-source`）。
2. 将本项目推送到 `main` 分支：
   ```bash
   git init
   git add .
   git commit -m "init miraplay source"
   git branch -M main
   git remote add origin https://github.com/<你的用户名>/miraplay-source.git
   git push -u origin main
   ```
3. 打开 GitHub 仓库的 **Settings -> Pages -> Build and deployment -> Source**，选择 **GitHub Actions**。
4. 等待 Actions 构建完成（约 20 秒），即可得到稳定 HTTPS 订阅地址：
   ```text
   https://<你的用户名>.github.io/miraplay-source/index.js.md5
   ```
5. 将该链接填入 MiraPlay 订阅，随后在客户端打开 `/website` 管理页面填入你的 B站 / 百度 / 夸克 Cookie 和 IPTV 直播源即可使用。

> **安全提醒**：请勿将个人 Cookie 写入公开 GitHub 仓库代码！上线后直接在 `/website` 面板填写即可，数据仅保存在你自己的设备/客户端 Profile 中。
