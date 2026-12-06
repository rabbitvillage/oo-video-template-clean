/*
 * 匯出 .nfo（FR-049）
 * ------------------------------------------------------------
 * 把管理端裡一支影片現在的資料寫成 .nfo（Kodi 的格式）。放回 PikPak 影片旁邊，這個網站讀得回來（backend/pikpak.js 的 parseNfo），
 * Kodi、Jellyfin 之類的播放軟體也看得懂。
 *
 * 系列中的一集寫成 <episodedetails>，其他寫成 <movie>。沒有值的欄位不寫。
 * 影片編號寫在 <uniqueid type="oo">。分類寫成 <genre>，標籤寫成 <tag>，片長寫成 <runtime>（分鐘）；這三個網站讀的時候不用，給其他軟體看。
 * 檔名和影片同名：第一集.mp4 → 第一集.nfo。
 */
const xml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const decodeName = (b) => { try { return decodeURIComponent(b); } catch { return b; } };

// 影片 → .nfo 的檔名（和影片同名，副檔名換成 .nfo）
export const nfoName = (path) => {
  const base = decodeName(String(path || '').split('/').filter(Boolean).pop() || 'video');
  return (base.includes('.') ? base.replace(/\.[^.]+$/, '') : base) + '.nfo';
};

/*
 * it：合併好的影片資料（backend/library.js 的 merge）；categoryName：分類的名稱（沒有就是空的）
 */
export function nfoOf(it, categoryName = '') {
  const ep = it.form === 'episode';
  const lines = [];
  const add = (tag, v, attrs = '') => { if (v !== null && v !== undefined && String(v).trim() !== '') lines.push(`  <${tag}${attrs}>${xml(String(v).trim())}</${tag}>`); };
  if (ep) {
    add('title', it.epTitle);
    add('showtitle', it.title);
    add('season', it.season);
    add('episode', it.episode);
  } else {
    add('title', it.title);
  }
  add('plot', it.plot);
  add('year', it.year);
  if (it.secs) add('runtime', Math.max(1, Math.round(it.secs / 60)));
  add('genre', categoryName);
  for (const t of it.tags || []) add('tag', t);
  add('uniqueid', it.code, ' type="oo" default="true"');
  const root = ep ? 'episodedetails' : 'movie';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<${root}>\n${lines.join('\n')}${lines.length ? '\n' : ''}</${root}>\n`;
}
