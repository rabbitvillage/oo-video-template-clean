// R2 影片的畫面檢查（FR-041）：管理端的「R2」來源標籤、不出現在「從 PikPak 匯入」、上架後會員在播放頁真的播得出來
// 用法：node tests/r2-ui.mjs          （加 --shots 會把畫面存到 Docs/preview/）
// 不連 Cloudflare、不連 PikPak：自己開一台開發伺服器（4182；暫時的資料庫、模擬的 R2 儲存桶、PikPak 故意連不上）。
// 影片是當場用瀏覽器錄的一小段畫面（3 秒的 WebM），圖片也是當場畫的，再用上片工具（tools/r2-upload.mjs）傳進去。
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const PORT = 4182, SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-' + '密碼';
const shots = process.argv.includes('--shots');
const preview = fileURLToPath(new URL('../Docs/preview/', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'oo-r2-ui-'));
let pass = 0, fail = 0;
const t = (name, ok, got) => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };

const server = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], {
  env: { ...process.env, OO_DB: join(tmp, 'ui.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, DAV_URL: 'http://127.0.0.1:9', DAV_AUTH: 'Basic eDp4', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const log = [];   // 開發伺服器印出來的每一行（哪個影片、要哪一段、回什麼），沒通過時附上
await new Promise((ok, bad) => {
  server.stdout.on('data', (d) => { log.push(...String(d).split('\n').filter(Boolean)); if (String(d).includes('網站＋後台')) ok(); });
  server.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});
// 整個檢查最多跑五分鐘：頁面上有東西一直不回應時，不要讓檢查卡死在那裡
const watchdog = setTimeout(() => { console.log('\n✗ 超過五分鐘沒有跑完，中止。'); server.kill('SIGTERM'); process.exit(1); }, 300000);

const b = await open({ url: `${SITE}/admin.html`, width: 1440, height: 900, dpr: 1, wait: 1500 });
const run = (js) => b.run(js);
const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
const click = async (sel, wait = 900) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; };
const type = (sel, text) => run(`const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);

try {
  /* ---------- 當場做一個作品資料夾：一支 3 秒的影片、logo、橫幅、縮圖 ---------- */
  const made = await run(`
    const b64 = (blob) => new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
    const paint = (w, h, draw) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); draw(c.getContext('2d'), w, h); return c; };
    const scene = (g, w, h, n) => { const k = g.createLinearGradient(0, 0, w, h); k.addColorStop(0, '#1b2a4a'); k.addColorStop(1, '#5b2a6a'); g.fillStyle = k; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = '600 ' + Math.round(h / 8) + 'px -apple-system, sans-serif'; g.textAlign = 'center'; g.fillText('R2 示範影片', w / 2, h / 2); g.font = Math.round(h / 16) + 'px -apple-system, sans-serif'; g.fillText(n, w / 2, h * 0.68); };
    const still = (w, h, n, type) => new Promise((ok) => paint(w, h, (g) => scene(g, w, h, n)).toBlob(ok, type, 0.9));
    const cv = paint(640, 360, (g, w, h) => scene(g, w, h, '第 0 格'));
    const g = cv.getContext('2d');
    let frame = 0;
    const tick = setInterval(() => scene(g, 640, 360, '第 ' + (++frame) + ' 格'), 40);
    const rec = new MediaRecorder(cv.captureStream(25), { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 600000 });
    const parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    const stopped = new Promise((ok) => (rec.onstop = ok));
    rec.start(200);
    await new Promise((ok) => setTimeout(ok, 3200));
    rec.stop(); await stopped; clearInterval(tick);
    const logo = await new Promise((ok) => paint(600, 200, (x, w, h) => { x.fillStyle = '#fff'; x.font = '700 110px -apple-system, sans-serif'; x.textAlign = 'center'; x.fillText('作品丁', w / 2, 140); }).toBlob(ok, 'image/webp'));
    return { video: await b64(new Blob(parts, { type: 'video/webm' })), logo: await b64(logo), banner: await b64(await still(1600, 900, '橫幅', 'image/jpeg')), thumb: await b64(await still(640, 360, '第 1 集', 'image/webp')) };
  `);
  const folder = join(tmp, '作品丁');
  mkdirSync(folder);
  const video = Buffer.from(made.video, 'base64');
  writeFileSync(join(folder, '作品丁_S01_E01.webm'), video);
  writeFileSync(join(folder, 'logo.webp'), Buffer.from(made.logo, 'base64'));
  writeFileSync(join(folder, 'banner.jpg'), Buffer.from(made.banner, 'base64'));
  writeFileSync(join(folder, '作品丁_S01_E01_Thumbnail.webp'), Buffer.from(made.thumb, 'base64'));
  t('準備：瀏覽器錄出一支可以播的影片（幾十 KB 以上）', video.length > 20000, video.length);

  const tool = await new Promise((done) => {
    const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/r2-upload.mjs', import.meta.url)), 'put', folder, '--site', SITE], { env: { ...process.env, OO_ADMIN_PASSWORD: PASSWORD, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (code) => done({ code, out }));
  });
  t('上片工具：傳好 4 個檔案，新登記 1 支草稿', tool.code === 0 && /傳好了 4 個檔案/.test(tool.out) && /新登記 1 支草稿/.test(tool.out), tool);

  /* ---------- 管理端 ---------- */
  console.log('\n管理端：R2 的來源標籤');
  await type('#pw', PASSWORD);
  await click('#login button', 2000);
  let rows = await run(`return [...document.querySelectorAll('#list .row')].map((r) => ({ id: r.dataset.id, title: r.querySelector('.row__title').childNodes[0].textContent, tag: r.querySelector('.row__title .chip[data-src="r2"]')?.textContent || '', state: r.querySelector('.state').textContent.trim() }));`);
  t('影片清單：有一支影片，片名旁邊有「R2」標籤，狀態是草稿', rows.length === 1 && rows[0].tag === 'R2' && rows[0].state.startsWith('草稿'), rows);
  t('片名不是檔名（logo 的替代文字或「未命名影片」，沒有 S01_E01、沒有副檔名）', rows.length === 1 && !/S01|E01|\.webm/.test(rows[0].title), rows);
  const id = rows[0]?.id;
  const tag = await run(`const el = document.querySelector('#list .chip[data-src="r2"]'); const r = el.getBoundingClientRect(), s = getComputedStyle(el); return { w: Math.round(r.width), h: Math.round(r.height), shown: s.visibility === 'visible' && Number(s.opacity) > 0.9, title: el.title };`);
  t('「R2」標籤看得見，滑鼠移上去有說明', tag.shown && tag.w > 20 && tag.h >= 18 && /R2/.test(tag.title), tag);
  await type('#q', 'r2');
  await b.sleep(500);
  t('搜尋「r2」：找得到這支影片', (await run(`return document.querySelectorAll('#list .row').length;`)) === 1);
  await type('#q', '找不到的字');
  await b.sleep(500);
  t('搜尋別的字：清單是空的（確認搜尋真的有在篩）', (await run(`return document.querySelectorAll('#list .row').length;`)) === 0);
  await type('#q', '');
  await b.sleep(500);
  if (shots) await b.shot(join(preview, '管理端-R2來源標籤-影片清單.png'));

  await click(`#list .row[data-id="${id}"]`, 1400);
  const panel = await run(`const f = document.querySelector('.edit__file'); return { file: f ? f.textContent : null, text: document.querySelector('.edit__body')?.textContent || '' };`);
  t('編輯面板：檔案位置寫「R2：作品丁/檔名」，不是 PikPak', panel.file === 'R2：作品丁/作品丁_S01_E01.webm', panel.file);
  t('編輯面板：圖片說明寫「來自 R2 裡影片旁邊的檔案」，logo、橫幅、縮圖都已找到', /來自 R2 裡影片旁邊的檔案/.test(panel.text) && (panel.text.match(/已找到/g) || []).length === 3, panel.text.slice(0, 400));
  if (shots) await b.shot(join(preview, '管理端-R2來源標籤-編輯面板.png'));
  await click('.edit__x', 1200);

  await click('#side [data-view="import"]', 1200);
  const imp = await run(`return { rows: document.querySelectorAll('#view .list .row').length, text: document.querySelector('#view .list')?.textContent || '' };`);
  t('「從 PikPak 匯入」那一頁：沒有 R2 的影片', imp.rows === 0 && /沒有新的檔案/.test(imp.text), imp);
  await click('#side [data-view="status"]', 1200);
  const st = await run(`return document.querySelector('#view').textContent;`);
  t('狀態頁：寫出 R2 儲存桶已接上、裡面有 1 支影片', /R2 儲存桶/.test(st) && /已接上，裡面有 1 支影片/.test(st), st.slice(0, 300));
  t('狀態頁：PikPak 從來沒讀成功過時，清單讀取時間寫「還沒讀過」（不是 1/1 這種日期）', /清單讀取時間\s*還沒讀過/.test(st) && !/清單讀取時間\s*1\/1/.test(st), st.slice(0, 300));
  if (shots) await b.shot(join(preview, '管理端-R2來源標籤-狀態頁.png'));

  /* ---------- 管理端「R2 檔案」那一頁：在網頁上傳、刪除、看每個作品的檔案（FR-042） ---------- */
  console.log('\n管理端：R2 檔案（上傳、刪除、管理）');
  const MB = 1024 * 1024;
  const BIG = Buffer.from(new Uint8Array(20 * MB + 5).map((_, i) => (i * 11 + (i >> 10)) % 251));   // 20 MB 多：超過一段，會分段傳
  const mk = (dir, files) => { mkdirSync(join(tmp, dir, 'extras'), { recursive: true }); for (const [n, body] of Object.entries(files)) writeFileSync(join(tmp, dir, n), body); writeFileSync(join(tmp, dir, 'extras', '花絮.mp4'), 'x'); return join(tmp, dir); };
  const ji = mk('作品己', { '作品己_S01_E01.webm': video, '作品己_S01_E02.mp4': BIG, 'logo.webp': Buffer.from(made.logo, 'base64'), '.DS_Store': 'x', '筆記.txt': 'x' });
  const geng = mk('作品庚', { '作品庚_S01_E01.webm': video, '作品庚_S01_E02.mp4': BIG });
  writeFileSync(join(tmp, '作品己_S01_E01.tc.ass'), '[Script Info]\n');
  const page2 = () => run(`return { head: document.querySelector('.head .note')?.textContent || '', note: document.querySelector('.r2note')?.textContent || '', bad: !!document.querySelector('.r2note.is-bad'),
    folders: [...document.querySelectorAll('[data-r2folder]')].map((s) => ({ name: s.dataset.r2folder, files: [...s.querySelectorAll('[data-r2file]')].map((r) => r.dataset.r2file.split('/').pop() + '｜' + (r.querySelector('.state')?.textContent.trim() || '')) })) };`);
  const plan = () => run(`const p = document.querySelector('#r2-plan'); if (!p) return null; return { into: p.querySelector('#r2-into') ? p.querySelector('#r2-into').value : null, rows: [...p.querySelectorAll('#r2-plan-list .r2file')].map((r) => (r.querySelector('.r2file__name > span') || r.querySelector('.r2file__name')).textContent + '｜' + r.querySelector('.state').textContent), sum: p.querySelector('#r2-plan-sum').textContent, start: !p.querySelector('[data-act="r2-start"]').disabled, lead: p.textContent };`);
  const jobGone = async (ms) => { for (let i = 0; i < ms / 250; i++) { if (!(await run(`return !!document.querySelector('#r2-job');`))) return true; await b.sleep(250); } return false; };

  await click('#side [data-view="r2"]', 1500);
  let pg = await page2();
  t('R2 檔案：列出 1 個作品「作品丁」與它的 4 個檔案；影片那一列寫著片庫裡的狀態（草稿）', pg.folders.length === 1 && pg.folders[0].name === '作品丁' && pg.folders[0].files.length === 4 && pg.folders[0].files.some((f) => f === '作品丁_S01_E01.webm｜草稿') && /1 個作品 · 4 個檔案/.test(pg.head), pg);
  t('R2 檔案：寫出片庫用量與免費額度', await run(`const u = document.querySelector('.r2use'); return !!u && /片庫已用/.test(u.textContent) && /每月免費 10 GB/.test(u.textContent) && !!u.querySelector('.meter span');`));
  if (shots) await b.shot(join(preview, '管理端-R2檔案-清單.png'));

  // 上傳一個作品資料夾
  await b.files('#r2-folder', [ji]);
  await b.sleep(900);
  let pl = await plan();
  t('選好資料夾：先列出來不馬上傳。名字帶入「作品己」，3 個檔案；子資料夾與不收的檔案說明不會傳，隱藏檔不提', !!pl && pl.into === '作品己' && pl.rows.length === 3 && /會傳 3 個檔案/.test(pl.sum) && pl.start && /extras\/（子資料夾）/.test(pl.lead) && /筆記\.txt/.test(pl.lead) && !/DS_Store/.test(pl.lead), pl);
  t('還沒按開始：R2 裡沒有多東西', (await page2()).folders.length === 1);
  await type('#r2-into', '甲/乙');
  await b.sleep(300);
  pl = await plan();
  t('名字裡有斜線：不能開始，寫出原因', !pl.start && /不能有斜線/.test(pl.sum), pl);
  await type('#r2-into', '');
  await b.sleep(300);
  pl = await plan();
  t('名字是空的：不能開始，請先填名字', !pl.start && /請先填/.test(pl.sum), pl);
  await type('#r2-into', '作品己');
  await b.sleep(300);
  if (shots) await b.shot(join(preview, '管理端-R2檔案-準備上傳.png'));
  await click('#r2-plan [data-act="r2-start"]', 600);
  t('按「開始上傳」：等它傳完（20 MB 的那個會分段）', await jobGone(60000));
  await b.sleep(800);
  pg = await page2();
  const jiFiles = pg.folders.find((f) => f.name === '作品己')?.files || [];
  t('傳完：頁面寫傳好了 3 個檔案、新登記 2 支草稿；清單多了「作品己」，兩支影片都是草稿', /傳好了 3 個檔案/.test(pg.note) && /新登記 2 支草稿/.test(pg.note) && !pg.bad && jiFiles.length === 3 && jiFiles.filter((f) => f.endsWith('｜草稿')).length === 2, pg);
  const bigId = await run(`const s = await (await fetch('/api/admin/state')).json(); return s.videos.find((v) => v.source === 'r2' && v.folder === '作品己' && v.episode === 2)?.id || null;`);
  const sha = await run(`const buf = await (await fetch('/media/${bigId}')).arrayBuffer(); const d = await crypto.subtle.digest('SHA-256', buf); return buf.byteLength + ':' + [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');`);
  t('分段傳上去的 20 MB 檔案，從網站讀回來和這台電腦上的一模一樣', sha === BIG.length + ':' + createHash('sha256').update(BIG).digest('hex'), sha);

  await b.files('#r2-folder', [ji]);
  await b.sleep(900);
  pl = await plan();
  t('再選一次同一個資料夾：3 個都標「已經有了，跳過」，不能開始', !!pl && pl.rows.every((r) => r.endsWith('｜已經有了，跳過')) && !pl.start && /都已經有了/.test(pl.sum), pl);
  await click('#r2-plan [data-act="r2-plan-cancel"]', 900);
  t('按取消：準備上傳的那一塊收起來', (await plan()) === null);

  // 加一個字幕檔到現有的作品（後製字幕，母版-FR-008）：只選 .ass 時自動配到檔名相同的影片、放進它的資料夾，不用填資料夾的名字
  await b.files('#r2-files', [join(tmp, '作品己_S01_E01.tc.ass')]);
  await b.sleep(900);
  pl = await plan();
  t('「加檔案」只選字幕檔：自動配到同名的影片，不用填資料夾，可以直接開始', !!pl && pl.into === null && pl.rows.length === 1 && /新加入$/.test(pl.rows[0]) && pl.start, pl);
  await click('#r2-plan [data-act="r2-start"]', 600);
  await jobGone(30000);
  await b.sleep(800);
  pg = await page2();
  t('傳好之後：字幕放在「作品己」裡（那個作品變成 4 個檔案），沒有多出新的影片', (pg.folders.find((f) => f.name === '作品己')?.files || []).length === 4 && /放好了 1 個字幕檔/.test(pg.note), pg);

  // 上傳到一半取消（把上傳速度限制在每秒約 1.5 MB，才看得到中途的畫面）
  await b.slowUpload(1500);
  await b.files('#r2-folder', [geng]);
  await b.sleep(900);
  await click('#r2-plan [data-act="r2-start"]', 3500);
  const mid = await run(`const j = document.querySelector('#r2-job'); if (!j) return null; const bar = j.querySelector('#r2-job-bar'); return { text: j.querySelector('#r2-job-text').textContent, bar: Math.round(bar.getBoundingClientRect().width), track: Math.round(bar.parentNode.getBoundingClientRect().width), states: [...j.querySelectorAll('[data-job]')].map((x) => x.textContent), nav: document.querySelector('#side [data-view="r2"] .n')?.textContent || '', locked: [...document.querySelectorAll('[data-r2ask], [data-act="r2-pick-folder"], [data-act="r2-sync"]')].every((x) => x.disabled) };`);
  const pct = mid ? Number((mid.text.match(/（(\d+)%）/) || [])[1]) : -1;
  t('上傳到一半：進度條走了一部分、寫著百分比與第幾個檔案，側欄標「上傳中」', !!mid && pct > 0 && pct < 100 && mid.bar > 0 && mid.bar < mid.track && /第 \d／2 個檔案/.test(mid.text) && mid.nav === '上傳中', mid);
  t('上傳期間：不能刪除、不能再選檔案、不能同步', !!mid && mid.locked, mid);
  if (shots) await b.shot(join(preview, '管理端-R2檔案-上傳中.png'));
  await click('#r2-job [data-act="r2-job-cancel"]', 400);
  t('按「取消上傳」：很快停下來', await jobGone(15000));
  await b.slowUpload(0);
  await b.sleep(800);
  pg = await page2();
  const gengFiles = pg.folders.find((f) => f.name === '作品庚')?.files || [];
  t('取消之後：頁面寫已取消與還有幾個沒傳；傳到一半的那個大檔案沒有留在 R2', /已取消/.test(pg.note) && /還有 \d 個沒有傳/.test(pg.note) && pg.bad && !gengFiles.some((f) => f.startsWith('作品庚_S01_E02.mp4')), { note: pg.note, gengFiles });
  t('取消之後：已經傳好的那一個照樣登記成草稿，後台沒有因為中斷的連線出問題', /傳好了 1 個檔案；這次新登記 1 支草稿/.test(pg.note) && !/同步沒有成功/.test(pg.note) && gengFiles.join() === '作品庚_S01_E01.webm｜草稿' && (await run(`return (await fetch('/api/admin/me')).status;`)) === 200, { note: pg.note, gengFiles });
  await b.files('#r2-folder', [geng]);
  await b.sleep(900);
  pl = await plan();
  t('再選一次那個資料夾：傳好的標跳過，只傳剩下的', !!pl && pl.rows.some((r) => r === '作品庚_S01_E02.mp4｜') && pl.rows.filter((r) => r.endsWith('跳過')).length === gengFiles.length && pl.start, pl);
  await click('#r2-plan [data-act="r2-plan-cancel"]', 900);

  // 刪除：先展開確認，再刪
  const foldOpen = (key) => run(`const el = [...document.querySelectorAll('[data-r2confirm]')].find((x) => x.dataset.r2confirm === ${JSON.stringify(key)}); if (!el) return null; return { open: !el.classList.contains('is-closed'), h: Math.round(el.getBoundingClientRect().height), text: el.textContent.trim() };`);
  const ask = (key, wait = 700) => click(`[data-r2ask="${key}"]`, wait);
  const sub = 'file:作品己/作品己_S01_E01.tc.ass';
  await ask(sub);
  let fo = await foldOpen(sub);
  t('按字幕那一列的垃圾桶：只展開一條確認，寫明刪了救不回來；還沒有刪', fo.open && fo.h > 30 && /刪了救不回來/.test(fo.text) && (await page2()).folders.find((f) => f.name === '作品己').files.length === 4, fo);
  await click(`[data-r2confirm="${sub}"] [data-r2no]`, 700);
  fo = await foldOpen(sub);
  t('按「取消」：確認收起來，檔案還在', !fo.open && fo.h < 4, fo);
  await ask(sub);
  await click(`[data-r2confirm="${sub}"] [data-r2del]`, 2500);
  pg = await page2();
  t('展開後按「刪除」：字幕刪掉了，那個作品剩 3 個檔案，影片都還在', /已刪除/.test(pg.note) && !pg.bad && pg.folders.find((f) => f.name === '作品己').files.length === 3 && pg.folders.find((f) => f.name === '作品己').files.filter((f) => f.endsWith('｜草稿')).length === 2, pg);
  const ep2 = 'file:作品己/作品己_S01_E02.mp4';
  await ask(ep2);
  fo = await foldOpen(ep2);
  t('刪影片檔的確認：寫明片庫裡那一支（草稿）也會一起移除', fo.open && /片庫裡那一支（草稿）也會一起移除/.test(fo.text), fo);
  if (shots) await b.shot(join(preview, '管理端-R2檔案-刪除前確認.png'));
  await click(`[data-r2confirm="${ep2}"] [data-r2del]`, 2500);
  pg = await page2();
  t('刪掉影片檔：頁面寫片庫裡的 1 支影片一起移除；片庫裡沒有它了', /片庫裡的 1 支影片一起移除/.test(pg.note) && (await run(`const s = await (await fetch('/api/admin/state')).json(); return !s.videos.some((v) => v.id === '${bigId}');`)), pg.note);
  for (const name of ['作品己', '作品庚']) {
    const key = 'folder:' + name;
    await ask(key);
    fo = await foldOpen(key);
    if (name === '作品己') t('刪整個作品的確認：寫明幾個檔案、片庫裡幾支影片一起移除', fo.open && /刪除整個作品「作品己」：2 個檔案/.test(fo.text) && /片庫裡的 1 支影片一起移除/.test(fo.text), fo);
    await click(`[data-r2confirm="${key}"] [data-r2del]`, 2500);
  }
  pg = await page2();
  const left = await run(`const s = await (await fetch('/api/admin/state')).json(); return s.videos.filter((v) => v.source === 'r2').map((v) => v.folder);`);
  t('刪掉「作品己」「作品庚」兩個作品：只剩「作品丁」和它的 4 個檔案，片庫裡也只剩它那一支', pg.folders.length === 1 && pg.folders[0].name === '作品丁' && pg.folders[0].files.length === 4 && left.join() === '作品丁', { folders: pg.folders.map((f) => f.name), left });

  await click('#side [data-view="videos"]', 1200);
  await click(`#list .row[data-id="${id}"] [data-toggle]`, 1500);
  rows = await run(`return [...document.querySelectorAll('#list .row')].map((r) => ({ on: r.querySelector('[data-toggle]').getAttribute('aria-checked'), state: r.querySelector('.state').textContent.trim(), tag: r.querySelector('.chip[data-src="r2"]')?.textContent || '' }));`);
  t('按開關上架：變成已上架，「R2」標籤還在', rows[0]?.on === 'true' && rows[0].state.startsWith('已上架') && rows[0].tag === 'R2', rows);

  /* ---------- 網站：會員在播放頁播 R2 的影片 ---------- */
  console.log('\n網站：播放 R2 的影片');
  await run(`await fetch('/api/admin/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);
  const guest = await run(`const r = await fetch('/media/${id}', { headers: { range: 'bytes=0-9' } }); return r.status;`);
  t('登出之後（訪客）拿影片：被擋（401）', guest === 401, guest);
  const reg = await run(`const r = await fetch('/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'viewer@example.com', name: '觀眾', password: 'password123' }) }); return r.status;`);
  t('註冊一位會員', reg === 200, reg);
  await run(`location.href = '/watch.html?v=${id}'; return true;`).catch(() => {});
  await b.sleep(3500);
  // 播放器裡的那一支是 .stage__player video（頁面上另外有一支看不見的，只用來讀片長；用 querySelector('video') 會抓錯）
  const PLAYER = `document.querySelector('.stage__player video')`;
  const page = await run(`const v = ${PLAYER}; return { path: location.pathname + location.search, hasVideo: !!v, src: v ? new URL(v.currentSrc || v.src, location.href).pathname : null, gate: !!document.querySelector('#gate'), msg: document.querySelector('.stage__msg')?.textContent || '' };`);
  t('播放頁：會員看得到播放器（不是「會員專屬」），影片的網址是 /media/ 加代號（同一個網站，沒有外部網址）', page.hasVideo && !page.gate && page.src === '/media/' + id, page);
  await run(`${PLAYER}.muted = true; return true;`);
  // 照使用者的方式按播放鈕，過一會兒再看狀態（不等 play() 自己結束：影片載不進來時它會一直不回應）
  await click('#main-play', 3000);
  const playing = await run(`const v = ${PLAYER}; if (!v) return { gone: true, msg: document.querySelector('.stage__msg')?.textContent || '' }; return { t: v.currentTime, w: v.videoWidth, h: v.videoHeight, ready: v.readyState, net: v.networkState, paused: v.paused, err: v.error ? v.error.code + ' ' + v.error.message : null, buffered: v.buffered.length ? [v.buffered.start(0), v.buffered.end(0)] : [] };`);
  t('按播放：真的在播（時間往前走、有畫面 640×360、沒有錯誤）', playing.t > 0.5 && playing.w === 640 && playing.h === 360 && !playing.err, { ...playing, server: log.filter((l) => l.includes('影片')).slice(-8) });
  // 瀏覽器實際連了哪些主機：影片只連這個網站自己（由後台從 R2 送）。伺服器那一邊的記錄確認每一次都是 206（只送要的那一段）
  const net = await run(`const e = performance.getEntriesByType('resource'); return { media: e.filter((x) => x.name.includes('/media/${id}')).length, hosts: [...new Set(e.map((x) => new URL(x.name).host))] };`);
  const served = log.filter((l) => l.includes('影片 ' + id)).map((l) => l.split('→')[1].trim());
  t('影片的連線都是對這個網站自己，整頁沒有連到別的主機；後台每一次都回 206（會員）或 401（訪客那一次）', net.media >= 1 && net.hosts.length === 1 && net.hosts[0] === 'localhost:' + PORT && served.length >= 3 && served.every((s) => s === '206' || s === '401') && served.filter((s) => s === '401').length === 1, { net, served });
  if (shots) await b.shot(join(preview, '播放頁-R2的影片.png'));

  t('整個過程沒有程式錯誤', b.errors.length === 0, b.errors.map((e) => String(e).split('\n')[0]));
} finally {
  clearTimeout(watchdog);
  b.close();
  server.kill('SIGTERM');
}
console.log(`\n${fail ? '有 ' + fail + ' 項沒通過' : '全部通過'}（共 ${pass + fail} 項）`);
process.exit(fail ? 1 : 0);
