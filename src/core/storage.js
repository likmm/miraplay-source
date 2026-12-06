import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * 轻量持久化存储
 * - 本地开发：持久化到 .data/profile.json
 * - MiraPlay / CatPawOpen 客户端内运行：自动通过 messageToDart(queryProfile / saveProfile) 读写云/端配置
 * - 只读文件系统环境自动降级为内存存储，不会崩溃
 */
export class ProfileStore {
  constructor({ dataRoot, onChange } = {}) {
    // 遵循 CatPawOpen 官方约定：在 App 内优先使用 process.env.NODE_PATH 作为可写数据目录
    this.dataRoot = dataRoot || process.env.NODE_PATH || path.join(process.cwd(), '.data');
    this.filePath = path.join(this.dataRoot, 'profile.json');
    this.onChange = typeof onChange === 'function' ? onChange : null;
    this.state = {
      updatedAt: 0,
      data: {},
    };
  }

  async load() {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        this.state = {
          updatedAt: Number(parsed.updatedAt || 0),
          data: parsed.data && typeof parsed.data === 'object' ? parsed.data : {},
        };
      }
    } catch {
      // 文件不存在或无权限时保持空状态
    }
    return this.state;
  }

  async saveToDisk() {
    try {
      await fs.mkdir(this.dataRoot, { recursive: true });
      await fs.writeFile(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch {
      // iOS / tvOS 等只读目录环境允许忽略磁盘写入，由客户端 profile 持久化接管
    }
  }

  all() {
    return structuredClone(this.state);
  }

  async replace(nextState, { notify = true, touch = true } = {}) {
    if (!nextState || typeof nextState !== 'object') return;
    const data = nextState.data && typeof nextState.data === 'object' ? nextState.data : nextState;
    this.state = {
      updatedAt: touch ? Date.now() : Number(nextState.updatedAt || Date.now()),
      data: structuredClone(data),
    };
    await this.saveToDisk();
    if (notify && this.onChange) {
      await this.onChange(this.all()).catch(() => {});
    }
  }

  async get(key, fallback = undefined) {
    const val = this.state.data[key];
    return val === undefined ? fallback : structuredClone(val);
  }

  async set(key, value, { notify = true } = {}) {
    this.state.data[key] = structuredClone(value);
    this.state.updatedAt = Date.now();
    await this.saveToDisk();
    if (notify && this.onChange) {
      await this.onChange(this.all()).catch(() => {});
    }
  }

  async delete(key, { notify = true } = {}) {
    delete this.state.data[key];
    this.state.updatedAt = Date.now();
    await this.saveToDisk();
    if (notify && this.onChange) {
      await this.onChange(this.all()).catch(() => {});
    }
  }
}

export const STORE_KEYS = {
  SITES_ORDER: '/config/sites/list',
  CMS_SITES: '/config/cms/sites',
  LIVE_URL: '/config/livetovod/url',
  LIVE_CONFIG: '/config/livetovod/config',
  PAN_CREDENTIALS: '/config/pan/credentials',
  PAN_SHARES: '/config/pan/shares',
  BILIBILI_COOKIE: '/config/bilibili/cookie',
  SEARCH_SITES: '/config/search/sites',
};
