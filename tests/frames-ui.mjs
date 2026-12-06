// 第一幀縮圖的畫面檢查（FR-047）：管理端頁面在背景真的用瀏覽器解影片、截第一幀、傳給後台，網站的卡片用上它
// 用法：node tests/frames-ui.mjs
// 自己開一台開發伺服器（4191，暫時的資料庫、暫時的模擬 R2、測試用的管理員密碼）與一個假的 PikPak（只接受 127.0.0.1），
// 影片是用 ffmpeg 現做的四支小影片，不連真的 PikPak、不連 Cloudflare。約一分鐘。
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const PORT = 4191, PASSWORD = 'test-only-' + '第一幀';
const tmp = mkdtempSync(join(tmpdir(), 'oo-frames-ui-'));

/* ---------- 四支影片 ---------- */
const make = (name, inputs, filter, more = []) => {
  const out = join(tmp, name);
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs.flatMap((i) => ['-f', 'lavfi', '-i', i]), ...(filter ? ['-filter_complex', filter] : []), '-c:v', 'libx264', ...more, '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
  return readFileSync(out);
};
const SIZE = 's=640x360:r=25';
const VIDEOS = {
  'E01.mp4': make('a.mp4', [`color=black:${SIZE}:d=2.2`, `testsrc2=${SIZE}:d=3`], '[0][1]concat=n=2:v=1'),   // 片頭 2.2 秒全黑，之後有畫面
  'E02.mp4': make('b.mp4', [`color=black:${SIZE}:d=5`]),                                                    // 整支都是黑的
  'E03.mp4': make('c.mp4', [`testsrc2=${SIZE}:d=3`]),                                                       // 第一幀就有畫面
  'E04.mp4': make('d.mp4', [`testsrc2=${SIZE}:d=3`]),                                                       // 有自己的縮圖
  'E05.mp4': make('e.mp4', [`testsrc2=${SIZE}:d=3`]),                                                       // 開頭讀得很慢（見下面的 SLOW）
  // 讀得到第一格，往後找畫面時卡住（見下面的 HANG）：前 20 秒全黑，後 20 秒是有雜訊的畫面（約 30 MB，瀏覽器才不會一開始就整支讀完）
  'E06.mp4': make('f.mp4', [`color=black:${SIZE}:d=20`, `testsrc2=${SIZE}:d=20,noise=alls=40:allf=t`], '[0][1]concat=n=2:v=1', ['-crf', '28', '-g', '50']),
};
// 網頁上傳到 R2 的那一支（作品丁）：檔名就是上傳時的檔名
const R2_FILE = join(tmp, '作品丁_S01_E01.mp4');
make('作品丁_S01_E01.mp4', [`testsrc2=${SIZE}:d=3`]);
/*
 * 開頭讀得很慢的那一支（FR-047 第 9 節）：每次被讀，開頭到影片目錄（moov）結束再多 2 KB 的這一段，都慢慢滴 32 秒才送完，之後正常速度。
 * 模擬網頁上傳到 R2 的大檔案（moov 有 9.4 MB）在正式站讀基本資訊要很久：以前管理端 20 秒（片長）、30 秒（第一幀）一到就放棄。
 */
const moovEnd = (buf) => { for (let p = 0; p + 8 <= buf.length;) { const n = buf.readUInt32BE(p), t = buf.toString('latin1', p + 4, p + 8); if (t === 'moov') return p + n; if (n < 8) break; p += n; } return 0; };
// 往後找畫面時卡住的那一支（像 FR-046 那種瀏覽器解不了的舊 MKV）：開頭到影片目錄之後 600 KB（全黑的前 20 秒都在裡面）照常送，
// 再往後的部分永遠不回應。所以讀得到第一格、0.5 到 15 秒都找得到（全黑），跳到 30 秒找畫面時就卡住
const HANG = { path: '/Video/作品丙/作品丙_S01_E06.mp4', bytes: moovEnd(VIDEOS['E06.mp4']) + 600000 };
const SLOW = { path: '/Video/作品丙/作品丙_S01_E05.mp4', bytes: moovEnd(VIDEOS['E05.mp4']) + 2048, secs: 32, longest: 0 };

/* ---------- 假的 PikPak（支援 Range，播放器要跳著讀） ---------- */
const FILES = { '/': null, '/Video/': null, '/Video/作品丙/': null, '/Video/作品丙/作品丙_S01_E04_Thumbnail.png': readFileSync(fileURLToPath(new URL('../site/media/v01.webp', import.meta.url))) };
for (const [n, b] of Object.entries(VIDEOS)) FILES['/Video/作品丙/作品丙_S01_' + n] = b;
const hits = {};
const esc = (p) => p.split('/').map(encodeURIComponent).join('/');
const dav = http.createServer((req, res) => {
  const path = decodeURIComponent(req.url);
  if (req.method === 'PROPFIND') {
    if (!(path in FILES) || FILES[path]) { res.writeHead(404).end(); return; }
    const kids = Object.keys(FILES).filter((p) => p !== path && p.startsWith(path) && !p.slice(path.length).replace(/\/$/, '').includes('/'));
    const item = (p) => `<d:response><d:href>${esc(p)}</d:href><d:propstat><d:prop>${FILES[p] ? `<d:resourcetype/><d:getcontentlength>${FILES[p].length}</d:getcontentlength>` : '<d:resourcetype><d:collection/></d:resourcetype>'}<d:getlastmodified>Mon, 16 Nov 2026 00:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response>`;
    res.writeHead(207, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${[path, ...kids].map(item).join('')}</d:multistatus>`);
    return;
  }
  const body = FILES[path];
  if (!body) { res.writeHead(404).end(); return; }
  hits[path] = (hits[path] || 0) + 1;
  const m = (req.headers.range || '').match(/^bytes=(\d+)-(\d*)$/);
  if (path === HANG.path && req.method !== 'HEAD') {
    const a = m ? Number(m[1]) : 0;
    if (a >= HANG.bytes) return;   // 永遠不回應（像網路或解碼卡住）
    const z = Math.min(HANG.bytes - 1, m && m[2] ? Number(m[2]) : body.length - 1);
    res.writeHead(206, { 'content-length': z - a + 1, 'content-range': `bytes ${a}-${z}/${body.length}`, 'accept-ranges': 'bytes' }).end(body.subarray(a, z + 1));
    return;
  }
  if (path === SLOW.path && req.method !== 'HEAD' && (!m || Number(m[1]) < SLOW.bytes)) {
    const a = m ? Number(m[1]) : 0, z = m && m[2] ? Math.min(Number(m[2]), body.length - 1) : body.length - 1;
    res.writeHead(m ? 206 : 200, { 'content-length': z - a + 1, ...(m ? { 'content-range': `bytes ${a}-${z}/${body.length}` } : {}), 'accept-ranges': 'bytes' });
    const step = Math.max(1, Math.ceil(SLOW.bytes / (SLOW.secs * 5))), t0 = Date.now();
    let at = a;
    const drip = () => {
      if (res.destroyed) return;
      if (at >= Math.min(SLOW.bytes, z + 1)) { SLOW.longest = Math.max(SLOW.longest, Date.now() - t0); res.end(body.subarray(at, z + 1)); return; }
      const next = Math.min(at + step, SLOW.bytes, z + 1);
      res.write(body.subarray(at, next));
      at = next;
      setTimeout(drip, 200);
    };
    drip();
    return;
  }
  if (m) {
    const a = Number(m[1]), z = Math.min(m[2] ? Number(m[2]) : body.length - 1, body.length - 1);
    res.writeHead(206, { 'content-length': z - a + 1, 'content-range': `bytes ${a}-${z}/${body.length}`, 'accept-ranges': 'bytes' }).end(req.method === 'HEAD' ? undefined : body.subarray(a, z + 1));
  } else res.writeHead(200, { 'content-length': body.length, 'accept-ranges': 'bytes' }).end(req.method === 'HEAD' ? undefined : body);
});
await new Promise((r) => dav.listen(0, '127.0.0.1', r));

const server = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], {
  env: { ...process.env, OO_DB: join(tmp, 'ui.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, DAV_URL: 'http://127.0.0.1:' + dav.address().port, DAV_AUTH: 'Basic eDp4', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((ok, bad) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) ok(); });
  server.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});

let pass = 0, fail = 0;
const t = (name, ok, got) => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const b = await open({ url: `http://localhost:${PORT}/admin.html`, width: 1440, height: 900, dpr: 1, wait: 1500 });
const run = (js) => b.run(js);
const stateJs = `const st = await (await fetch('/api/admin/state?keep')).json(); const pick = (n) => st.videos.find((v) => decodeURIComponent(v.path).endsWith('_E0' + n + '.mp4'));`;

try {
  console.log('\n第一幀縮圖：管理端在背景截');
  const login = await run(`const r = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: ${JSON.stringify(PASSWORD)} }) }); localStorage.removeItem('oo.frameTried'); location.reload(); return r.status;`).catch(() => 200);
  t('管理員登入', login === 200, login);
  await b.sleep(2500);
  t('進到「影片」，六支都在清單上', await run(`return document.querySelectorAll('#list .row').length === 6;`), await run(`return document.querySelectorAll('#list .row').length;`));

  // 等背景把六支的片長與第一幀都處理完（一次一支；開頭很慢的那一支讀片長、截圖各要 30 多秒，卡住的那一支要 30 秒才放棄）
  let s = null;
  for (let i = 0; i < 150; i++) {
    await b.sleep(1000);
    s = await run(`${stateJs} return { a: pick(1).frame, b: pick(2).frame, c: pick(3).frame, d: pick(4).frame, dThumb: pick(4).thumb, e: pick(5).frame, eSecs: pick(5).secs, f: pick(6).frame, tried: JSON.parse(localStorage.getItem('oo.frameTried') || '{}'), ids: [1, 2, 3, 4, 5, 6].map((n) => pick(n).id) };`);
    if (s.a && s.c && s.e && s.ids[1] in s.tried && s.ids[5] in s.tried) break;
  }
  t('片頭全黑的那一支：截到了第一幀', /^\/frame\/[0-9a-f]{12}-[0-9a-z]+\.jpg$/.test(s.a || ''), s);
  t('第一幀就有畫面的那一支：截到了', /^\/frame\//.test(s.c || ''), s);
  t('整支都是黑的那一支：不存（照舊用橫幅），記在這台瀏覽器、同一個檔案不再試', !s.b && s.ids[1] in s.tried, s);
  t('有自己縮圖的那一支：不截，縮圖還是自己的', !s.d && /^\/art\//.test(s.dThumb || ''), s);
  t('讀得到第一格、往後找畫面時卡住的那一支：30 秒後放棄，不存，記在這台瀏覽器、同一個檔案不再試（以前只記到關掉頁面，每次打開管理端都重來）', !s.f && s.ids[5] in s.tried, s);
  t(`開頭讀得很慢的那一支（每次讀開頭都要 ${SLOW.secs} 秒，超過以前的 20、30 秒）：還是讀到了片長、截到了第一幀`, s.eSecs > 2.9 && /^\/frame\//.test(s.e || '') && SLOW.longest >= 25000, { secs: s.eSecs, frame: s.e, slowest: SLOW.longest });

  // 截到的圖：有畫面（不是黑的）、寬高照影片比例
  const look = async (url) => run(`const img = new Image(); img.src = ${JSON.stringify(url)}; await img.decode(); const c = document.createElement('canvas'); c.width = 32; c.height = 18; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 32, 18);
    const d = x.getImageData(0, 0, 32, 18).data; let y = 0; for (let i = 0; i < d.length; i += 4) y += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; return { w: img.naturalWidth, h: img.naturalHeight, luma: Math.round(y / (d.length / 4)) };`);
  const pa = await look(s.a), pc = await look(s.c);
  t('片頭全黑的那一支：截到的是黑畫面之後第一格有畫面的（不是黑的），大小 640×360', pa.luma > 40 && pa.w === 640 && pa.h === 360, pa);
  t('第一幀就有畫面的那一支：截到的有畫面', pc.luma > 40, pc);

  t('清單上那一列的小圖，不用重新整理就換成第一幀', await run(`${stateJs} const row = (n) => document.querySelector('.row[data-id="' + pick(n).id + '"] .mini img')?.getAttribute('src'); return row(1) === pick(1).frame && row(3) === pick(3).frame;`));
  t('截圖用的影片沒有放進畫面（清單與編輯面板裡沒有 <video>）', await run(`return document.querySelectorAll('video').length === 0;`));
  t('過程中頁面沒有程式錯誤', b.errors.length === 0, b.errors);

  console.log('\n第一幀縮圖：網站');
  const cat = await run(`const r = await fetch('/api/catalog.js', { credentials: 'omit' }); const d = JSON.parse((await r.text()).replace(/^window\\.OO_CATALOG = /, '').replace(/;\\s*$/, '')); return d.videos.map((v) => ({ id: v.id, thumb: v.thumb }));`);
  const thumbOf = (id) => (cat.find((v) => v.id === id) || {}).thumb;
  t('訪客的片庫清單：兩支用第一幀、黑的那一支沒有縮圖、有自己縮圖的照舊', thumbOf(s.ids[0]) === s.a && thumbOf(s.ids[2]) === s.c && !thumbOf(s.ids[1]) && /^\/art\//.test(thumbOf(s.ids[3]) || ''), cat);
  const guest = await run(`const r = await fetch(${JSON.stringify(s.a)}, { credentials: 'omit' }); return { status: r.status, type: r.headers.get('content-type') };`);
  t('訪客拿得到第一幀（卡片要用）', guest.status === 200 && guest.type === 'image/jpeg', guest);

  console.log('\n第一幀縮圖：再打開管理端');
  const before = { ...hits };
  await run(`location.reload(); return true;`).catch(() => true);
  await b.sleep(6000);
  const again = Object.keys(hits).filter((p) => /_E0[1-6]\.mp4$/.test(p) && hits[p] !== before[p]);
  t('重新打開：截過的、試過整支都黑的、往後找畫面卡住的，都不再去讀影片', again.length === 0, again);

  console.log('\n第一幀縮圖：從網頁上傳到 R2（FR-047 第 9 節）');
  // 讓背景先忙起來：清掉「試過」的記錄，整支黑的與卡住的那兩支會被重新試（卡住的那支要佔 30 秒）
  await run(`localStorage.removeItem('oo.frameTried'); location.reload(); return true;`).catch(() => true);
  await b.sleep(2500);
  await run(`document.querySelector('#side .nav__item[data-view="r2"]').click(); return true;`);
  await b.sleep(1500);
  t('「R2 檔案」頁打開了', await run(`return document.body.dataset.view === 'r2' && !!document.querySelector('#r2-files');`));
  await b.files('#r2-files', [R2_FILE]);
  await b.sleep(800);
  await run(`const i = document.querySelector('#r2-into'); i.value = '作品丁'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-act="r2-start"]').click(); return true;`);
  const t0 = Date.now();
  let up = null;
  for (let i = 0; i < 120; i++) {
    await b.sleep(1000);
    up = await run(`const st = await (await fetch('/api/admin/state?keep')).json(); const v = st.videos.find((x) => x.source === 'r2'); return v ? { id: v.id, status: v.status, secs: v.secs, frame: v.frame } : null;`);
    if (up && up.frame && up.secs) break;
  }
  const took = Math.round((Date.now() - t0) / 1000);
  t('上傳完登記成草稿，背景接著讀到片長、截到第一幀（不用重新整理、不用切頁）', !!up && up.status === 'draft' && up.secs > 2.9 && /^\/frame\//.test(up.frame || ''), { up, took });
  t(`背景正在試別支（卡住的那支要佔 30 秒）時上傳：最新的先做，一分半內就有第一幀（這次 ${took} 秒）`, !!(up && up.frame) && took <= 90, took);
  t('上傳的過程中頁面沒有程式錯誤', b.errors.length === 0, b.errors);
} catch (e) {
  fail++;
  console.log('  ✗ 檢查中途出錯：', e);
} finally {
  b.close();
  server.kill();
  dav.close();
}
console.log(fail ? `\n有 ${fail} 項沒過（共 ${pass + fail} 項）` : `\n全部通過（共 ${pass} 項）`);
process.exit(fail ? 1 : 0);
