/**
 * 个人网盘分享合集配置（仅百度网盘 / 夸克网盘）
 *
 * 在这里维护你收藏的百度网盘或夸克网盘分享链接，
 * 会在 MiraPlay 中展示为「网盘片单」站点，支持分类浏览、搜索与一键解析播放。
 * 也可在 /website 面板中随时在线增删。
 *
 * 示例：
 * {
 *   id: 'share_1',
 *   name: '示例 4K 影片',
 *   category: '4K收藏',
 *   url: 'https://pan.quark.cn/s/xxxxxxxxxxxx', // 或 https://pan.baidu.com/s/1xxxxxxxxxxxx
 *   pwd: '',                                     // 提取码，无密码或链接已带 ?pwd= 可留空
 *   pic: '',
 *   remarks: '4K 原画',
 *   desc: '',
 * }
 */
export const defaultPanShares = [];
