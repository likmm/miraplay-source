import os from 'node:os';
import {
  detailResult,
  homeResult,
  listResult,
  vodDetail,
  vodItem,
} from '../core/protocol.js';

function isPrivateLanIp(ip) {
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) return true;
  const m = /^172\.(\d+)\./.exec(ip);
  return Boolean(m && Number(m[1]) >= 16 && Number(m[1]) <= 31);
}

function isVirtualInterface(name) {
  return /vmware|virtual|hyper-v|vbox|loopback|pseudo|tap|tun|docker|wsl|utun|awdl|llw|bridge/i.test(
    String(name || ''),
  );
}

/**
 * 探测当前设备的局域网 IPv4 地址，方便电视端扫码用手机配置
 */
export function detectLanIp() {
  try {
    const ifaces = os.networkInterfaces();
    const all = [];
    for (const [name, list] of Object.entries(ifaces || {})) {
      for (const item of list || []) {
        if (item.family !== 'IPv4' || item.internal || !item.address) continue;
        all.push({ name, address: item.address });
      }
    }
    const physical = all.filter((i) => !isVirtualInterface(i.name));
    const pick = (arr) => {
      const ips = arr.map((x) => x.address);
      return ips.find((ip) => ip.startsWith('192.168.1.'))
        || ips.find(isPrivateLanIp)
        || ips[0]
        || '';
    };
    return pick(physical) || pick(all) || '';
  } catch {
    return '';
  }
}

function getServerPort(req) {
  const hostHeader = String(req?.headers?.host || '');
  const hostPortMatch = hostHeader.match(/:(\d+)$/);
  if (hostPortMatch) return Number(hostPortMatch[1]);
  return (
    req?.server?.server?.address?.()?.port ||
    req?.server?.address?.()?.port ||
    9988
  );
}

export function getLocalWebsiteUrl(req) {
  return `http://127.0.0.1:${getServerPort(req)}/website`;
}

export function getLanWebsiteUrl(req) {
  const port = getServerPort(req);
  const lanIp = detectLanIp();
  if (lanIp) {
    return `http://${lanIp}:${port}/website`;
  }
  const host = String(req?.headers?.host || '');
  if (host && !/^127\.|^localhost/i.test(host)) {
    return `http://${host}/website`;
  }
  return `http://127.0.0.1:${port}/website`;
}

function getQrImageUrl(req) {
  const lanUrl = getLanWebsiteUrl(req);
  const port = getServerPort(req);
  return `http://127.0.0.1:${port}/website/api/config/qr?url=${encodeURIComponent(lanUrl)}`;
}

/**
 * 「配置|中心」入口站点（完全兼容 MiraPlay / CatPawOpen）
 * - 手机 / 平板 / Mac：点击直接通过 openInternalWebview 弹出内置 /website 配置页
 * - 电视端（Apple TV / TV）：展示清晰局域网二维码，手机扫码即可配置
 */
export function createBaseSetSpider({ messageToDart } = {}) {
  function buildCard(req) {
    return vodItem({
      id: 'config-center',
      name: '点击打开配置中心 / 手机扫码配置',
      pic: getQrImageUrl(req),
      remarks: '填 B站 · 百度 · 夸克 Cookie 与 IPTV',
    });
  }

  return {
    meta: {
      key: 'baseset',
      name: '配置|中心',
      type: 3,
      searchable: 0,
      quickSearch: 0,
      filterable: 0,
    },

    async init() {
      return {};
    },

    async home(req) {
      const localUrl = getLocalWebsiteUrl(req);
      return homeResult(
        [{ type_id: 'setting', type_name: localUrl }],
        {},
        [buildCard(req)],
      );
    },

    async category(req) {
      const card = buildCard(req);
      return listResult({
        page: 1,
        pagecount: 1,
        limit: 1,
        total: 1,
        list: [card],
      });
    },

    async detail(req) {
      const localUrl = getLocalWebsiteUrl(req);
      const lanUrl = getLanWebsiteUrl(req);

      // 通知 MiraPlay / CatPawOpen 客户端直接弹出内置 WebView 打开配置中心
      await messageToDart?.({
        action: 'openInternalWebview',
        opt: { url: localUrl },
      }, req);

      return detailResult([
        vodDetail({
          id: 'config-center',
          name: '扫码或本机打开配置中心',
          pic: getQrImageUrl(req),
          content: [
            `手机扫码或局域网浏览器访问：${lanUrl}`,
            `本机直接访问：${localUrl}`,
            '可在配置中心填写 Bilibili 大会员、百度网盘 SVIP、夸克网盘 Cookie 与 IPTV 直播源地址，修改后立即生效。',
          ].join('\n'),
        }),
      ]);
    },
  };
}
