import {
  detailResult,
  playEpisode,
  playResult,
  playSource,
  vodDetail,
} from '../../core/protocol.js';
import { STORE_KEYS } from '../../core/storage.js';
import { BaiduDriver } from './baidu.js';
import { QuarkDriver } from './quark.js';

const PAN_PREFIX = 'pan://';

export function encodePanPlayId(payload) {
  const json = JSON.stringify(payload);
  return `${PAN_PREFIX}${Buffer.from(json, 'utf8').toString('base64url')}`;
}

export function decodePanPlayId(id) {
  const str = String(id || '').trim();
  if (!str.startsWith(PAN_PREFIX)) return null;
  try {
    const raw = Buffer.from(str.slice(PAN_PREFIX.length), 'base64url').toString('utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * 网盘统一调度管理器（专注百度网盘 & 夸克网盘）
 * 详情页为每个有效分享自动生成「原画」与「流畅」两条独立线路，播放失败可直接切换线路
 */
export class PanManager {
  constructor({ db, defaultPanConfig = {} } = {}) {
    this.db = db;
    this.defaultPanConfig = defaultPanConfig;
    this.baidu = new BaiduDriver(async () => (await this.getCredentials()).baidu);
    this.quark = new QuarkDriver(async () => (await this.getCredentials()).quark);
    this.drivers = [this.baidu, this.quark];
    this.lastError = '';
  }

  async getCredentials() {
    const stored = await this.db?.get?.(STORE_KEYS.PAN_CREDENTIALS, {});
    return {
      baidu: {
        ...(this.defaultPanConfig.baidu || {}),
        ...(stored?.baidu || {}),
      },
      quark: {
        ...(this.defaultPanConfig.quark || {}),
        ...(stored?.quark || {}),
      },
    };
  }

  async saveCredentials(next = {}) {
    const current = await this.getCredentials();
    const merged = {
      baidu: { ...current.baidu, ...(next.baidu || {}) },
      quark: { ...current.quark, ...(next.quark || {}) },
    };
    await this.db.set(STORE_KEYS.PAN_CREDENTIALS, merged);
    return merged;
  }

  findDriverByUrl(url) {
    return this.drivers.find((d) => d.match(url)) || null;
  }

  findDriverByProvider(provider) {
    return this.drivers.find((d) => d.provider === provider) || null;
  }

  canResolve(urls) {
    const arr = Array.isArray(urls) ? urls : [urls];
    return arr.some((u) => Boolean(this.findDriverByUrl(u)));
  }

  async buildShareSources(shareEntries = []) {
    const sources = [];
    const errors = [];
    let resolvedTitle = '';

    for (const entry of shareEntries) {
      const url = typeof entry === 'string' ? entry : entry?.url;
      const pwd = typeof entry === 'string' ? '' : entry?.pwd || '';
      const driver = this.findDriverByUrl(url);
      if (!driver) continue;

      try {
        const res = await driver.listShareVideos(url, pwd);
        if (!resolvedTitle && res.title) resolvedTitle = res.title;
        if (res.videos.length > 0) {
          const origEps = res.videos.map((v) =>
            playEpisode(v.name, encodePanPlayId({ ...v, quality: 'original' })),
          );
          const transEps = res.videos.map((v) =>
            playEpisode(v.name, encodePanPlayId({ ...v, quality: 'transcode' })),
          );
          sources.push(playSource(`${res.label}·原画`, origEps));
          sources.push(playSource(`${res.label}·流畅`, transEps));
        } else {
          errors.push(`${res.label}未在分享目录中找到可播放视频`);
        }
      } catch (err) {
        const msg = err?.message || String(err);
        this.lastError = `[detail:${driver.provider}] ${msg}`;
        errors.push(`${driver.label}: ${msg}`);
      }
    }

    return { sources, errors, title: resolvedTitle };
  }

  async resolveDetail({ id, name, pic, desc, shares = [] }) {
    const { sources, errors, title } = await this.buildShareSources(shares);
    const contentParts = [];
    if (desc) contentParts.push(desc);
    if (errors.length > 0) contentParts.push(`解析提示：${errors.join('；')}`);

    return detailResult([
      vodDetail({
        id: id || shares[0]?.url || 'pan',
        name: name || title || '网盘资源',
        pic: pic || '',
        content: contentParts.join('\n') || '网盘分享资源',
        sources,
      }),
    ]);
  }

  async resolvePlay(playId) {
    const payload = decodePanPlayId(playId);
    if (!payload || !payload.provider) {
      return playResult({ parse: 0, url: '' });
    }
    const driver = this.findDriverByProvider(payload.provider);
    if (!driver) {
      return playResult({ parse: 0, url: '' });
    }

    try {
      const res = await driver.resolvePlay(payload);
      this.lastError = '';
      return playResult({
        parse: 0,
        url: res.url,
        header: res.header,
        format: res.format,
      });
    } catch (err) {
      this.lastError = `[play:${payload.provider}] ${err?.message || err}`;
      throw err;
    }
  }
}
