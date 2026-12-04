const VIDEO_EXT_RE =
  /\.(mp4|mkv|avi|mov|flv|ts|m2ts|rmvb|wmv|webm|mpg|mpeg|m4v|iso)$/i;

export function isVideoFile(fileName = '') {
  return VIDEO_EXT_RE.test(String(fileName).trim());
}

export function formatFileSize(bytes) {
  const num = Number(bytes || 0);
  if (!Number.isFinite(num) || num <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let val = num;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx >= 2 ? 2 : 0)}${units[idx]}`;
}

export function naturalSortByName(a, b) {
  return String(a?.name || '').localeCompare(String(b?.name || ''), 'zh-CN', {
    numeric: true,
    sensitivity: 'base',
  });
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
