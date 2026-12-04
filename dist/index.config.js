var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/index.config.js
var index_config_exports = {};
__export(index_config_exports, {
  default: () => index_config_default
});
module.exports = __toCommonJS(index_config_exports);

// src/config/default.js
var defaultConfig = {
  // 源名称（展示在 /health 和 /website 面板顶部）
  name: "MyMiraSource",
  // 默认 IPTV 直播源地址（支持 M3U / M3U8 / TXT，多条地址可换行分隔）
  // 也可在运行后通过 /website 页面随时修改
  liveUrl: "",
  // 全网网盘资源搜索站默认域名（均可在 /website 面板随时替换更新）
  searchSites: {
    pansouUrl: "http://47.242.197.251:8085",
    labiUrl: "https://www.mmpanpan.site"
  },
  // 账号凭证默认留空，强烈建议上线后在 /website 页面填写，避免 Cookie 泄露到公开仓库
  bilibili: {
    cookie: ""
  },
  pan: {
    baidu: {
      cookie: "",
      // 分享转存临时目录（会自动创建并定期清理旧文件）
      tempDirPath: "/MiraPlay_Temp",
      // 个人网盘默认起始浏览路径（例如 '/' 或 '/影视'）
      rootPath: "/",
      maxTempFiles: 15
    },
    quark: {
      cookie: "",
      tempDirName: "MiraPlay_Temp",
      // 个人网盘默认起始浏览目录 ID（'0' 表示根目录）
      rootFid: "0",
      maxTempFiles: 15
    }
  },
  // 客户端配色主题
  color: [
    {
      light: {
        bg: "",
        bgMask: "0x50ffffff",
        primary: "0xff2b6c00",
        onPrimary: "0xffffffff",
        primaryContainer: "0xffa6f779",
        onPrimaryContainer: "0xff082100",
        secondary: "0xff55624c",
        onSecondary: "0xffffffff",
        secondaryContainer: "0xffd9e7ca",
        onSecondaryContainer: "0xff131f0d",
        tertiary: "0xff386666",
        onTertiary: "0xffffffff",
        tertiaryContainer: "0xffbbebeb",
        onTertiaryContainer: "0xff002020",
        error: "0xffba1a1a",
        onError: "0xffffffff",
        errorContainer: "0xffffdad6",
        onErrorContainer: "0xff410002",
        background: "0xfffdfdf5",
        onBackground: "0xff1a1c18",
        surface: "0xfffdfdf5",
        onSurface: "0xff1a1c18",
        surfaceVariant: "0xffe0e4d6",
        onSurfaceVariant: "0xff1a1c18",
        inverseSurface: "0xff2f312c",
        onInverseSurface: "0xfff1f1ea",
        outline: "0xff74796d",
        outlineVariant: "0xffc3c8bb",
        shadow: "0xff000000",
        scrim: "0xff000000",
        inversePrimary: "0xff8cda60",
        surfaceTint: "0xff2b6c00"
      },
      dark: {
        bg: "",
        bgMask: "0x50000000",
        primary: "0xff8cda60",
        onPrimary: "0xff133800",
        primaryContainer: "0xff1f5100",
        onPrimaryContainer: "0xffa6f779",
        secondary: "0xffbdcbaf",
        onSecondary: "0xff283420",
        secondaryContainer: "0xff3e4a35",
        onSecondaryContainer: "0xffd9e7ca",
        tertiary: "0xffa0cfcf",
        onTertiary: "0xff003737",
        tertiaryContainer: "0xff1e4e4e",
        onTertiaryContainer: "0xffbbebeb",
        error: "0xffffb4ab",
        onError: "0xff690005",
        errorContainer: "0xff93000a",
        onErrorContainer: "0xffffdad6",
        background: "0xff1a1c18",
        onBackground: "0xffe3e3dc",
        surface: "0xff1a1c18",
        onSurface: "0xffe3e3dc",
        surfaceVariant: "0xff43483e",
        onSurfaceVariant: "0xffc7c7c0",
        inverseSurface: "0xffe3e3dc",
        onInverseSurface: "0xff1a1c18",
        outline: "0xff8d9286",
        outlineVariant: "0xff43483e",
        shadow: "0xff000000",
        scrim: "0xff000000",
        inversePrimary: "0xff8cda60",
        surfaceTint: "0xff2b6c00"
      }
    }
  ]
};

// src/index.config.js
var index_config_default = defaultConfig;
