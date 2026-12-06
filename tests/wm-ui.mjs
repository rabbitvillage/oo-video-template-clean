// 隱形水印的網頁畫面檢查（FR-043）：照使用者的方式走一遍——
//   這台 Mac 先處理作品資料夾、上傳（「OO 水印」應用程式在背後做的事）→ 管理端看到「已啟用」→ 網頁上傳的影片沒有水印、也打不開
//   → 會員在播放頁播（瀏覽器內建、hls.js 兩條路）→ 管理端關掉、清掉分段
// 用法：node tests/wm-ui.mjs           （加 --shots 會把畫面存到 Docs/preview/；約 3 到 5 分鐘）
// 需要 ffmpeg 與 .local/wm-lab（藏記號的工具），沒有就略過。
// 不連 Cloudflare、不連 PikPak、不碰正式網站：自己開一台開發伺服器（4186；暫時的資料庫、模擬的 R2 儲存桶、PikPak 故意連不上）。
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const CLIP = join(root, '.local/wm-lab/out/wingit/clip.mp4');
if (!existsSync(CLIP) || !existsSync(join(root, '.local/wm-lab/venv/bin/python')) || spawnSync('ffmpeg', ['-version']).status !== 0) {
  console.log('略過：這台電腦沒有實測用的工具或影片（.local/wm-lab、ffmpeg）。');
  process.exit(0);
}
const PORT = 4186, SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-' + '密碼';
const shots = process.argv.includes('--shots');
const preview = join(root, 'Docs/preview');
const tmp = mkdtempSync(join(tmpdir(), 'oo-wm-ui-'));
let pass = 0, fail = 0;
const t = (name, ok, got) => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };

// 兩個作品資料夾（公開動畫 WING IT!，CC BY 4.0）：作品壬 用 Mac 加水印上傳；作品丑 從網頁上傳（沒有水印）
const ff = (args) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]); if (r.status !== 0) throw new Error('ffmpeg 失敗'); };
const make = (name, from) => {
  const dir = join(tmp, name);
  mkdirSync(dir);
  ff(['-ss', String(from), '-t', '14', '-i', CLIP, '-c:v', 'libx264', '-preset', 'fast', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', join(dir, `${name}_S01_E01.mp4`)]);
  ff(['-ss', String(from + 5), '-i', CLIP, '-frames:v', '1', '-q:v', '3', join(dir, 'banner.jpg')]);
  return dir;
};
const marked = make('作品壬', 30), plain = make('作品丑', 80);

const server = spawn(process.execPath, [join(root, 'tools/dev.mjs'), String(PORT)], {
  env: { ...process.env, OO_DB: join(tmp, 'ui.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, DAV_URL: 'http://127.0.0.1:9', DAV_AUTH: 'Basic eDp4', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((ok, bad) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) ok(); });
  server.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});
const watchdog = setTimeout(() => { console.log('\n✗ 超過 10 分鐘沒有跑完，中止。'); server.kill('SIGTERM'); process.exit(1); }, 600000);

const b = await open({ url: `${SITE}/admin.html`, width: 1440, height: 900, dpr: 1, wait: 1500 });
const run = (js) => b.run(js);
const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
const click = async (sel, wait = 900) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; };
const type = (sel, text) => run(`const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
const until = async (fn, ms, every = 500) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await b.sleep(every); } };
// 某個作品那一塊裡，影片那一列下面的水印狀態
const wmRow = (dir) => run(`const box = document.querySelector('[data-r2folder="${dir}"]'); const row = box && box.querySelector('[data-r2wmrow]'); if (!row) return null;
  return { id: row.dataset.r2wmrow, text: row.querySelector('[data-r2wmtext]').textContent, sw: row.querySelector('[data-r2wm]')?.getAttribute('aria-checked') ?? null, clear: !!row.querySelector('[data-r2ask^="wm:"]') };`);
let other = null;

try {
  console.log('\n這台 Mac 先處理作品資料夾、上傳（OO 水印在背後做的事）');
  const tool = spawnSync(process.execPath, [join(root, 'tools/wm-process.mjs'), 'put', marked, '--site', SITE, '--seg', '2'], { env: { ...process.env, OO_ADMIN_PASSWORD: PASSWORD, NODE_NO_WARNINGS: '1' }, encoding: 'utf8', timeout: 400000 });
  t('處理工具：處理完、傳上去、啟用', tool.status === 0 && /段已啟用/.test(tool.stdout + tool.stderr), (tool.stdout + tool.stderr).slice(-500));

  console.log('\n管理端：網頁上看得到、開關已經做好的');
  await type('#pw', PASSWORD);
  await click('#login button', 2000);
  await click('#side [data-view="r2"]', 2000);
  let w = await wmRow('作品壬');
  t('「R2 檔案」頁：作品壬那支影片的水印開關是開的，寫「已啟用，每位會員各一份（7 段…）」', !!w && w.sw === 'true' && /已啟用，每位會員各一份（7 段/.test(w.text), w);
  const lead = await run(`return document.querySelector('#r2-wm-lead')?.textContent || '';`);
  const use = await run(`return document.querySelector('.r2use')?.textContent || '';`);
  t('頁首的說明：水印是可選的，要加的影片改用 Mac 上的「OO 水印」上傳；這裡上傳的沒有水印', /可選的/.test(lead) && /OO 水印/.test(lead) && /這裡上傳的影片沒有隱形水印/.test(lead), lead);
  t('用量那一行多了「隱形水印的分段另外用 …」', /隱形水印的分段另外用/.test(use), use);
  if (shots) await b.shot(join(preview, '管理端-R2檔案-隱形水印已啟用.png'));

  console.log('\n管理端：從網頁上傳的影片沒有水印');
  await b.files('#r2-folder', [plain]);
  await b.sleep(900);
  t('準備上傳那一塊：沒有「打開隱形水印」的選項了', (await run(`return !!document.querySelector('#r2-plan') && !document.querySelector('[data-r2planwm]') && !/隱形水印/.test(document.querySelector('#r2-plan').textContent);`)));
  await click('#r2-plan [data-act="r2-start"]', 600);
  await until(() => run(`return !document.querySelector('#r2-job');`), 60000);
  await b.sleep(1200);
  w = await wmRow('作品丑');
  t('網頁上傳的影片：沒有開關，寫「沒有。要加的話，用這台 Mac 上的「OO 水印」…」', !!w && w.sw === null && /沒有。要加的話，用這台 Mac 上的「OO 水印」上傳這支影片所在的資料夾/.test(w.text), w);
  const tryOn = await run(`return (await fetch('/api/admin/videos/${w && w.id}/watermark', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: true }) })).status;`);
  t('就算直接要求打開：網站拒絕（400）', tryOn === 400, tryOn);
  const id = (await wmRow('作品壬')).id;

  console.log('\n會員播放（瀏覽器內建的分段播放）');
  await run(`await fetch('/api/admin/videos/${id}', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'published' }) }); await fetch('/api/admin/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }); return true;`);
  const reg = await run(`return (await fetch('/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'viewer@example.com', name: '觀眾', password: 'password123' }) })).status;`);
  t('上架、登出管理員、註冊一位會員', reg === 200, reg);
  await run(`location.href = '/watch.html?v=${id}'; return true;`).catch(() => {});
  await b.sleep(3000);
  const PLAYER = `document.querySelector('.stage__player video')`;
  let page = await run(`const v = ${PLAYER}; return { has: !!v, src: v ? v.getAttribute('src') : null };`);
  t('播放頁：瀏覽器內建能播分段影片，所以播放器直接用播放清單的網址', page.has && page.src === `/media/${id}/index.m3u8`, page);
  await run(`${PLAYER}.muted = true; return true;`);
  await click('#main-play', 4000);
  let playing = await run(`const v = ${PLAYER}; return { t: v.currentTime, w: v.videoWidth, h: v.videoHeight, err: v.error ? v.error.code + ' ' + v.error.message : null };`);
  t('按播放：真的在播（時間往前走、畫面 1920×1080、沒有錯誤）', playing.t > 1 && playing.w === 1920 && playing.h === 1080 && !playing.err, playing);
  let net = await run(`const e = performance.getEntriesByType('resource').map((x) => new URL(x.name)); return { list: e.filter((u) => u.pathname === '/media/${id}/index.m3u8').length, segs: e.filter((u) => /^\\/media\\/${id}\\/\\d+\\.ts$/.test(u.pathname)).length, whole: e.filter((u) => u.pathname === '/media/${id}').length, hosts: [...new Set(e.map((u) => u.host))] };`);
  t('連線：抓了播放清單與一段一段的影片，沒有去要整個原檔；整頁只連這個網站', net.list >= 1 && net.segs >= 1 && net.whole === 0 && net.hosts.length === 1, net);
  if (shots) await b.shot(join(preview, '播放頁-隱形水印的影片.png'));
  const leakTry = await run(`return (await fetch('/media/${id}')).status;`);
  t('會員直接要沒藏記號的原檔：拿不到（404）', leakTry === 404, leakTry);

  console.log('\n會員播放（hls.js：給不支援分段影片的瀏覽器）');
  other = await open({ url: `${SITE}/`, width: 1280, height: 800, dpr: 1, wait: 1200, init: `(() => { const real = HTMLMediaElement.prototype.canPlayType; HTMLMediaElement.prototype.canPlayType = function (t) { return /mpegurl/i.test(t) ? '' : real.call(this, t); }; })();` });
  const login = await other.run(`return (await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'viewer@example.com', password: 'password123' }) })).status;`);
  await other.run(`location.href = '/watch.html?v=${id}'; return true;`).catch(() => {});
  await other.sleep(3000);
  page = await other.run(`const v = ${PLAYER}; return { has: !!v, src: v ? v.getAttribute('src') : null };`);
  // hls.js 接上之後，播放器的網址會變成它自己的 blob:（瀏覽器內部的暫時網址）；重點是不能是播放清單本身
  t('播放器沒有直接放播放清單的網址（交給 hls.js）', login === 200 && page.has && (!page.src || page.src.startsWith('blob:')), { login, page });
  await other.run(`${PLAYER}.muted = true; document.querySelector('#main-play').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`);
  const pc = await other.run(`const r = document.querySelector('#main-play').getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  await other.click(pc[0], pc[1]);
  await other.sleep(5000);
  playing = await other.run(`const v = ${PLAYER}; return { hls: !!window.Hls, blob: String(v.currentSrc || '').startsWith('blob:'), t: v.currentTime, w: v.videoWidth, err: v.error ? v.error.message : null };`);
  t('按播放：載入了 hls.js，用它在播（時間往前走、畫面 1920 寬、沒有錯誤）', playing.hls && playing.blob && playing.t > 1 && playing.w === 1920 && !playing.err, playing);
  net = await other.run(`const e = performance.getEntriesByType('resource').map((x) => new URL(x.name)); return { segs: e.filter((u) => /^\\/media\\/${id}\\/\\d+\\.ts$/.test(u.pathname)).length, hlsjs: e.some((u) => u.pathname === '/vendor/hlsjs/hls.min.js'), hosts: [...new Set(e.map((u) => u.host))] };`);
  t('連線：hls.js 是這個網站自己的檔案，分段也從這個網站來', net.hlsjs && net.segs >= 1 && net.hosts.length === 1, net);
  t('hls.js 那個瀏覽器沒有程式錯誤', other.errors.length === 0, other.errors.map((e) => String(e).split('\n')[0]));
  other.close(); other = null;

  console.log('\n管理端：關掉、清掉分段');
  await run(`location.href = '/admin.html#/r2'; return true;`).catch(() => {});
  await b.sleep(1500);
  await type('#pw', PASSWORD);
  await click('#login button', 2500);
  await click('[data-r2folder="作品壬"] [data-r2wm]', 1500);
  w = await wmRow('作品壬');
  t('按開關關掉：狀態是「關著（做好的分段還留著…）」，多了「清掉分段」的按鈕', /關著（做好的分段還留著/.test(w.text) && w.sw === 'false' && w.clear, w);
  const off = await run(`return { list: (await fetch('/media/${id}/index.m3u8')).status, cat: (await (await fetch('/api/catalog.js')).text()).includes('/media/${id}/index.m3u8') };`);
  t('關掉之後：網站的片庫清單改回整個檔案，播放清單沒有了', off.list === 404 && !off.cat, off);
  await click('[data-r2folder="作品壬"] [data-r2wm]', 1500);
  t('再打開：馬上恢復「已啟用」（不用重做）', /已啟用/.test((await wmRow('作品壬')).text), await wmRow('作品壬'));
  await click('[data-r2folder="作品壬"] [data-r2wm]', 1500);
  await click('[data-r2ask^="wm:"]', 800);
  const conf = await run(`const el = document.querySelector('[data-r2confirm^="wm:"]'); return el ? { open: !el.classList.contains('is-closed'), text: el.textContent.trim() } : null;`);
  t('關掉後按「清掉分段」：先展開確認，寫明清了要用 Mac 上的「OO 水印」重做、救不回來', !!conf && conf.open && /OO 水印/.test(conf.text) && /救不回來/.test(conf.text), conf);
  if (shots) await b.shot(join(preview, '管理端-R2檔案-清掉水印分段前確認.png'));
  await click('[data-r2confirm^="wm:"] [data-r2del]', 2500);
  w = await wmRow('作品壬');
  const note = await run(`return document.querySelector('.r2note')?.textContent || '';`);
  t('按「刪除」：清掉 14 個檔案（7 段 × 2 版），開關不見了，改寫「沒有。要加的話…」', /已清掉水印分段（14 個檔案）/.test(note) && w.sw === null && /沒有。要加的話/.test(w.text), { note, w });
  t('管理端整個過程沒有程式錯誤', b.errors.length === 0, b.errors.map((e) => String(e).split('\n')[0]));
} catch (e) {
  fail++;
  console.log('  ✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  clearTimeout(watchdog);
  b.close();
  if (other) other.close();
  server.kill('SIGTERM');
}
console.log(`\n${fail ? '有 ' + fail + ' 項沒通過' : '全部通過'}（共 ${pass + fail} 項）`);
process.exit(fail ? 1 : 0);
