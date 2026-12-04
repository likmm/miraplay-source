/**
 * MiraPlay / CatPawOpen 标准响应协议构造函数
 * 统一规范 home / category / detail / play / search 的返回结构
 */

export function toPositiveInt(value, fallback = 1) {
  const num = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(num) && num >= 0 ? num : fallback;
}

function compactObject(obj) {
  const out = {};
  for (const [key, val] of Object.entries(obj)) {
    if (val !== undefined && val !== null) {
      out[key] = val;
    }
  }
  return out;
}

function sanitizePlayText(text) {
  return String(text ?? '')
    .replace(/\$\$\$/g, ' ')
    .replace(/#/g, ' ')
    .replace(/\$/g, ' ')
    .trim();
}

/**
 * 首页分类响应
 */
export function homeResult(classes = [], filters = {}, list = undefined) {
  const res = { class: classes, filters };
  if (Array.isArray(list)) {
    res.list = list;
  }
  return res;
}

/**
 * 列表分页响应（用于 category / search）
 */
export function listResult({ page = 1, pagecount = 1, limit, total, list = [] } = {}) {
  const res = {
    page: Math.max(1, toPositiveInt(page, 1)),
    pagecount: Math.max(1, toPositiveInt(pagecount, 1)),
    list,
  };
  if (limit !== undefined) res.limit = toPositiveInt(limit, list.length);
  if (total !== undefined) res.total = toPositiveInt(total, list.length);
  return res;
}

/**
 * 列表单条影片项
 */
export function vodItem(item = {}) {
  return compactObject({
    vod_id: String(item.id ?? item.vod_id ?? ''),
    vod_name: String(item.name ?? item.vod_name ?? ''),
    vod_pic: item.pic ?? item.vod_pic ?? '',
    vod_remarks: item.remarks ?? item.vod_remarks ?? '',
    vod_tag: item.tag ?? item.vod_tag,
    type_name: item.typeName ?? item.type_name,
    style: item.style,
  });
}

/**
 * 构造单集字符串：剧集名$播放ID
 */
export function playEpisode(name, id) {
  return `${sanitizePlayText(name || '正片')}$${String(id ?? '')}`;
}

/**
 * 构造单条播放线路
 */
export function playSource(name, episodes = []) {
  const urls = episodes
    .filter(Boolean)
    .map((ep) => (typeof ep === 'string' ? ep : playEpisode(ep.name, ep.id)))
    .join('#');
  return {
    name: sanitizePlayText(name || '默认线路'),
    urls,
  };
}

/**
 * 将线路数组合并为标准 vod_play_from 和 vod_play_url 字段
 */
export function buildPlayFields(sources = []) {
  const valid = sources.filter((s) => s && s.name && s.urls);
  return {
    vod_play_from: valid.map((s) => s.name).join('$$$'),
    vod_play_url: valid.map((s) => s.urls).join('$$$'),
  };
}

/**
 * 影片详情项
 */
export function vodDetail(item = {}) {
  const detail = compactObject({
    vod_id: String(item.id ?? item.vod_id ?? ''),
    vod_name: String(item.name ?? item.vod_name ?? ''),
    vod_pic: item.pic ?? item.vod_pic ?? '',
    vod_year: item.year ?? item.vod_year,
    vod_area: item.area ?? item.vod_area,
    vod_actor: item.actor ?? item.vod_actor,
    vod_director: item.director ?? item.vod_director,
    vod_content: item.content ?? item.vod_content ?? '',
    vod_remarks: item.remarks ?? item.vod_remarks,
    type_name: item.typeName ?? item.type_name,
    vod_tag: item.tag ?? item.vod_tag,
    style: item.style,
  });

  if (Array.isArray(item.sources)) {
    Object.assign(detail, buildPlayFields(item.sources));
  }
  if (item.vod_play_from) detail.vod_play_from = item.vod_play_from;
  if (item.vod_play_url) detail.vod_play_url = item.vod_play_url;
  return detail;
}

/**
 * 详情响应
 */
export function detailResult(list = []) {
  return { list };
}

/**
 * 播放地址响应
 */
export function playResult({
  url = '',
  parse = 0,
  header,
  format,
  jx,
  extra,
  subs,
  danmaku,
} = {}) {
  const res = { parse, url };
  if (header !== undefined) res.header = header;
  if (format !== undefined) res.format = format;
  if (jx !== undefined) res.jx = jx;
  if (extra !== undefined) res.extra = extra;
  if (subs !== undefined) res.subs = subs;
  if (danmaku !== undefined) res.danmaku = danmaku;
  return res;
}
