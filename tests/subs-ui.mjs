// 播放頁字幕的畫面檢查（母版-FR-008）：在無畫面的瀏覽器裡真的播放現做的 MKV，看字幕有沒有出來、從哪裡來、提示對不對。
// 用法：node tests/subs-ui.mjs [--shots]     （要先裝 ffmpeg；--shots 把幾個畫面存成圖，放在暫存資料夾，會印出位置）
// 自己開一個只給這次檢查用的小伺服器（跟作業系統要沒人用的連接埠）：送網站的檔案、測試影片（支援 Range），
// 字幕的網址可以故意「好、壞、很慢」，模擬後台抽好了、Cloudflare 讀 PikPak 卡住等情況。不連網、不需要先開任何伺服器。約一分鐘。
//   1. 抽好的內建字幕（ready）：直接向後台要，字幕組的字型一起給；不出現「準備中」提示
//   2. 還沒抽好、後台抽不出來（502）的 PikPak 影片（prep＋pull）：瀏覽器自己從影片檔讀，先讀附近的、再讀完整的；只讀需要的那幾段
//   3. 還沒抽好、後台很慢：瀏覽器自己讀的先到就用它，提示收起來
//   4. 圖片字幕（PGS）：方塊在對的時間出現在對的位置、顏色對；兩句之間是空的；拖進度也對
//   5. 外掛＋內建：上次選的是內建的「繁體中文（字幕組）」，這支有外掛的繁體中文 → 開外掛的
//   6. 都讀不到：提示「字幕暫時無法顯示」與「再試一次」；按了之後讀得到就出現、提示收起來
import http from 'node:http';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';
import { PGS_CUES } from './fixtures/make-mkv-subs.mjs';

const SHOTS = process.argv.includes('--shots');
let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = mkdtempSync(join(tmpdir(), 'oo-subs-ui-'));
execFileSync('node', [fileURLToPath(new URL('./fixtures/make-mkv-subs.mjs', import.meta.url)), join(tmp, 'fx')], { stdio: 'ignore' });
const fx = (f) => readFileSync(join(tmp, 'fx', f));
const SITE = resolve(fileURLToPath(new URL('../site', import.meta.url)));
const FONT = readFileSync(join(SITE, 'vendor/jassub/default.woff2'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.vtt': 'text/vtt; charset=utf-8', '.json': 'application/json' };

/* ---------- 這次檢查用的片庫與檔案 ---------- */
const WITH = fx('with-subs.mkv'), PGS = fx('pgs.mkv');
const EXT = Buffer.from('[Script Info]\nScriptType: v4.00+\nPlayResX: 640\nPlayResY: 360\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Liberation Sans,28,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,20,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:20.00,Default,,0,0,0,,後製的外掛字幕\n');
const base = (id) => ({ id, title: '字幕測試', ext: 'mkv', size: '1 MB', date: '2026-11-22', src: '/media/' + id });
const emb = (sid, track, label, lang, bytes, extra) => ({ src: `/sub/${sid}?v=1-1`, lang, label, from: 'mkv', format: 'ass', track, bytes, ...extra });
const VIDEOS = {
  aaaaaaaaaa01: { file: WITH, v: { ...base('aaaaaaaaaa01'), subs: [emb('aaaaaaaaaa11', 2, '繁體中文（測試字幕組）', 'zh-Hant', WITH.length, { ready: true }), emb('aaaaaaaaaa12', 3, '簡體中文（測試字幕組）', 'zh-Hans', WITH.length, { ready: true })] } },
  aaaaaaaaaa02: { file: WITH, v: { ...base('aaaaaaaaaa02'), subs: [emb('aaaaaaaaaa21', 2, '繁體中文（測試字幕組）', 'zh-Hant', WITH.length, { prep: true, pull: true })] } },
  aaaaaaaaaa03: { file: WITH, v: { ...base('aaaaaaaaaa03'), subs: [emb('aaaaaaaaaa31', 2, '繁體中文（測試字幕組）', 'zh-Hant', WITH.length, { prep: true, pull: true })] } },
  aaaaaaaaaa04: { file: PGS, v: { ...base('aaaaaaaaaa04'), subs: [{ src: '/sub/aaaaaaaaaa41?v=1-1', lang: 'ja', label: '日文', from: 'mkv', format: 'pgs', track: 2, bytes: PGS.length, pull: true }] } },
  aaaaaaaaaa05: { file: WITH, v: { ...base('aaaaaaaaaa05'), subs: [{ src: '/sub/aaaaaaaaaa51?v=1-1', lang: 'zh-Hant', label: '繁體中文', from: 'file', format: 'ass' }, emb('aaaaaaaaaa52', 2, '繁體中文（測試字幕組）', 'zh-Hant', WITH.length, { ready: true })] } },
  aaaaaaaaaa06: { file: WITH, noPull: true, v: { ...base('aaaaaaaaaa06'), subs: [emb('aaaaaaaaaa61', 2, '繁體中文（測試字幕組）', 'zh-Hant', WITH.length, { prep: true, pull: true })] } },
};
// 每一個字幕網址的行為：ok 給內容、bad 回 502、slow 很久才回、hang 一直不回
const SUB = {
  aaaaaaaaaa11: { act: 'ok', body: fx('cht.ass') }, aaaaaaaaaa12: { act: 'ok', body: fx('chs.ass') },
  aaaaaaaaaa21: { act: 'bad', wait: 800 },
  aaaaaaaaaa31: { act: 'hang' },
  aaaaaaaaaa51: { act: 'ok', body: EXT }, aaaaaaaaaa52: { act: 'ok', body: fx('cht.ass') },
  aaaaaaaaaa61: { act: 'bad', wait: 300 },
};
const reads = {};   // 每支影片被讀了幾次：closed 是有頭有尾的範圍（瀏覽器自己讀字幕用的）、open 是只有開頭的範圍（播放器播影片用的）、whole 是整支
const fontGets = {};   // 每個字型網址被要了幾次（字型是字幕元件在背景執行緒下載的，頁面的紀錄看不到，所以在這裡數）
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);
  if (p === '/api/catalog.js') {
    const id = url.searchParams.get('v') || (req.headers.referer ? new URL(req.headers.referer).searchParams.get('v') : '');
    const list = Object.values(VIDEOS).map((x) => x.v);
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end('window.OO_CATALOG = ' + JSON.stringify({ source: 'test', videos: id ? list.filter((v) => v.id === id) : list }) + ';\n');
    return;
  }
  const media = p.match(/^\/media\/([0-9a-f]{12})$/);
  if (media) {
    const f = VIDEOS[media[1]] && VIDEOS[media[1]].file;
    if (!f) { res.writeHead(404).end(); return; }
    const r = (reads[media[1]] ||= { closed: 0, open: 0, whole: 0 });
    const m = (req.headers.range || '').match(/^bytes=(\d+)-(\d*)$/);
    if (!m) { r.whole++; res.writeHead(200, { 'content-type': 'video/x-matroska', 'content-length': f.length, 'accept-ranges': 'bytes' }).end(f); return; }
    // 第 6 組：影片照樣能播，但瀏覽器自己讀字幕的那種讀取（有頭有尾的範圍）一律失敗
    if (m[2] && VIDEOS[media[1]].noPull && m[1] !== '0') { res.writeHead(503).end(); return; }
    const from = Number(m[1]), to = Math.min(m[2] ? Number(m[2]) : f.length - 1, f.length - 1);
    if (from >= f.length) { res.writeHead(416, { 'content-range': `bytes */${f.length}` }).end(); return; }
    if (m[2]) r.closed++; else r.open++;
    res.writeHead(206, { 'content-type': 'video/x-matroska', 'content-length': to - from + 1, 'content-range': `bytes ${from}-${to}/${f.length}`, 'accept-ranges': 'bytes' }).end(f.subarray(from, to + 1));
    return;
  }
  const sub = p.match(/^\/sub\/([0-9a-f]{12})(\/f(\d+))?$/);
  if (sub) {
    const s = SUB[sub[1]];
    if (!s) { res.writeHead(404).end(); return; }
    if (sub[2]) { fontGets[sub[1]] = (fontGets[sub[1]] || 0) + 1; res.writeHead(200, { 'content-type': 'font/woff2' }).end(FONT); return; }
    if (s.act === 'hang') return;   // 一直不回（後台卡住）
    if (s.wait) await sleep(s.wait);
    if (s.act === 'bad') { res.writeHead(502).end('upstream error'); return; }
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'x-oo-fonts': `/sub/${sub[1]}/f0?v=1-1` }).end(req.method === 'HEAD' ? undefined : s.body);
    return;
  }
  const file = normalize(join(SITE, p.endsWith('/') ? p + 'index.html' : p));
  if (!file.startsWith(SITE + sep)) { res.writeHead(403).end(); return; }
  try {
    const body = readFileSync(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'content-length': body.length }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const ORIGIN = `http://127.0.0.1:${server.address().port}/`;
const MEMBER = `try { localStorage.setItem('oo.member', JSON.stringify({ name: '測試' })); } catch (e) {}\n`;

/* ---------- 頁面裡共用的小工具 ---------- */
const H = `
const $ = (s) => document.querySelector(s);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await f(); if (v) return v; await wait(50); } return null; };
const vid = () => $('.stage__player video');
const play = async (at) => { await until(() => customElements.get('video-skin') && vid()); const v = vid(); v.muted = true; await v.play().catch(() => {}); if (at != null) { v.currentTime = at; await until(() => !v.seeking && Math.abs(v.currentTime - at) < 0.6, 4000); } return v; };
const note = () => { const n = $('.subs-note'); return n && !n.hidden && n.classList.contains('is-on') ? n.textContent.trim() : ''; };
const canvasInfo = () => { const c = $('canvas.subs:not(.subs--pgs)'); return c ? { from: c.dataset.from || '', lines: Number(c.dataset.lines || 0), off: c.classList.contains('is-off') } : null; };
`;

let b = null;
const page = async (id, init = '') => {
  if (b) b.close();
  b = await open({ url: ORIGIN + 'watch.html?v=' + id, width: 1280, height: 800, init: MEMBER + init, wait: 1200 });
  return b;
};

try {
  // 1. 抽好的內建字幕：直接向後台要
  await page('aaaaaaaaaa01');
  let r = await b.run(H + `
    const seenNote = [];
    const obs = new MutationObserver(() => { const t = note(); if (t) seenNote.push(t); });
    await until(() => $('.subs-note'));
    obs.observe($('.stage'), { subtree: true, attributes: true, childList: true, characterData: true });
    const v = await play(5.2);
    const got = await until(() => { const c = canvasInfo(); return c && c.lines ? c : null; });
    await wait(800);
    const tracks = [...v.querySelectorAll('track')].map((t) => [t.label, t.track.mode]);
    obs.disconnect();
    return { got, tracks, seenNote, media: performance.getEntriesByType('resource').filter((e) => /\\/media\\//.test(e.name) && e.initiatorType === 'fetch').length };`);
  ok('抽好的字幕（ready）：後台給的完整一份，40 句', r.got && r.got.from === 'server' && r.got.lines === 40 && !r.got.off, r.got);
  ok('字幕選單：兩條，第一條（繁體）打開', JSON.stringify(r.tracks) === JSON.stringify([['繁體中文（測試字幕組）', 'showing'], ['簡體中文（測試字幕組）', 'disabled']]), r.tracks);
  ok('回應標頭列出的字幕組字型有下載（交給 JASSUB）', fontGets.aaaaaaaaaa11 >= 1, fontGets);
  ok('後台很快給的：不出現「字幕準備中」提示（不閃一下）', !r.seenNote.length, r.seenNote);
  ok('抽好的字幕：瀏覽器不自己讀影片檔', r.media === 0, r.media);
  if (SHOTS) { await b.sleep(300); await b.shot(join(tmp, '1-ready.png')); }
  r = await b.run(H + `
    const v = vid(); v.textTracks[1].mode = 'showing'; v.textTracks[0].mode = 'disabled';
    const got = await until(() => { const c = canvasInfo(); return c && c.lines && performance.getEntriesByType('resource').some((e) => /aaaaaaaaaa12/.test(e.name)) ? c : null; });
    return { got, pref: localStorage.getItem('oo.subs') };`);
  ok('換成簡體：向後台要另一條，記住選擇（名字與語言）', r.got && r.got.lines === 40 && JSON.parse(r.pref).label === '簡體中文（測試字幕組）' && JSON.parse(r.pref).lang === 'zh-Hans', r);

  // 2. 還沒抽好、後台抽不出來（502）：瀏覽器自己讀
  await page('aaaaaaaaaa02');
  r = await b.run(H + `
    const seen = [];
    const v = await play(6);
    const t0 = performance.now();
    const firstPaint = await until(() => { const c = canvasInfo(); if (c && c.lines && !seen.length) seen.push({ ...c, t: Math.round(performance.now() - t0) }); return c && c.from === 'full' ? c : null; }, 15000);
    const hadNote = [];
    return { first: seen[0], full: firstPaint, note: note() };`);
  ok('後台抽不出來（502）：瀏覽器自己從影片檔讀，先畫附近的幾句（near）', r.first && (r.first.from === 'near' || r.first.from === 'full') && r.first.lines > 0, r.first);
  ok('接著換成瀏覽器讀完的完整一份（full，40 句）', r.full && r.full.lines === 40, r.full);
  ok('完整的字幕到了：提示收起來', r.note === '', r.note);
  const rd = reads.aaaaaaaaaa02 || {};
  ok('瀏覽器自己讀：一律用有頭有尾的範圍讀需要的幾段，沒有整支下載', rd.closed > 0 && rd.whole === 0, rd);

  // 3. 後台很慢（一直不回）：瀏覽器自己讀的先到就用
  await page('aaaaaaaaaa03');
  r = await b.run(H + `
    const v = await play(0);
    const full = await until(() => { const c = canvasInfo(); return c && c.from === 'full' ? c : null; }, 15000);
    await wait(300);
    return { full, note: note() };`);
  ok('後台一直不回：瀏覽器自己讀完就用它，40 句', r.full && r.full.lines === 40, r.full);
  ok('後台一直不回：字幕出現之後沒有留下「準備中」提示', r.note === '', r.note);

  // 4. 圖片字幕（PGS）
  await page('aaaaaaaaaa04');
  const box = (c) => `(() => { const cv = $('canvas.subs--pgs'), v = vid(); if (!cv) return null; const dpr = devicePixelRatio || 1;
      const s = Math.min(v.clientWidth / v.videoWidth, v.clientHeight / v.videoHeight), ox = (v.clientWidth - v.videoWidth * s) / 2, oy = (v.clientHeight - v.videoHeight * s) / 2;
      const k = (v.videoWidth * s) / 1920, x = Math.round((ox + (${c.x} + ${c.w} / 2) * k) * dpr), y = Math.round((oy + (${c.y} + ${c.h} / 2) * k) * dpr);
      const d = cv.getContext('2d').getImageData(x, y, 1, 1).data; return [d[0], d[1], d[2], d[3]]; })()`;
  const near = (a, rgb) => a && a[3] > 200 && Math.abs(a[0] - rgb[0]) < 16 && Math.abs(a[1] - rgb[1]) < 16 && Math.abs(a[2] - rgb[2]) < 16;
  r = await b.run(H + `
    const v = await play(2);
    v.pause();
    const first = await until(() => { const p = ${box(PGS_CUES[0])}; return p && p[3] > 0 ? p : null; }, 8000);
    const tracks = [...v.querySelectorAll('track')].map((t) => [t.label, t.track.mode]);
    v.currentTime = 5; await until(() => !v.seeking); await wait(400);
    const gap = ${box(PGS_CUES[0])};
    v.currentTime = 7; await until(() => !v.seeking);
    const second = await until(() => { const p = ${box(PGS_CUES[1])}; return p && p[3] > 0 ? p : null; }, 5000);
    v.currentTime = 13; await until(() => !v.seeking);
    const third = await until(() => { const p = ${box(PGS_CUES[2])}; return p && p[3] > 0 ? p : null; }, 5000);
    v.currentTime = 2.5; await until(() => !v.seeking);
    const back = await until(() => { const p = ${box(PGS_CUES[0])}; return p && p[3] > 0 ? p : null; }, 5000);
    return { first, gap, second, third, back, tracks, text: canvasInfo() };`);
  ok('PGS：選單上一條「日文」，打開', JSON.stringify(r.tracks) === JSON.stringify([['日文', 'showing']]), r.tracks);
  ok('PGS：第 2 秒，白色方塊出現在 (760, 900) 那一塊', near(r.first, PGS_CUES[0].rgb), r.first);
  ok('PGS：第 5 秒（兩句之間）畫面是空的', r.gap && r.gap[3] === 0, r.gap);
  ok('PGS：拖到第 7 秒，黃色方塊在 (200, 100)', near(r.second, PGS_CUES[1].rgb), r.second);
  ok('PGS：拖到第 13 秒，藍色方塊在 (1200, 880)', near(r.third, PGS_CUES[2].rgb), r.third);
  ok('PGS：往回拖到第 2.5 秒，白色方塊又出現', near(r.back, PGS_CUES[0].rgb), r.back);
  ok('PGS：文字字幕的畫布是關著的（同時只顯示一種）', r.text && r.text.off === true, r.text);
  if (SHOTS) await b.shot(join(tmp, '4-pgs.png'));

  // 5. 外掛＋內建：上次選內建的「繁體中文（測試字幕組）」→ 這支有外掛的繁體中文，開外掛的
  await page('aaaaaaaaaa05', `try { localStorage.setItem('oo.subs', JSON.stringify({ label: '繁體中文（測試字幕組）', lang: 'zh-Hant' })); } catch (e) {}\n`);
  r = await b.run(H + `
    const v = await play(1);
    const got = await until(() => { const c = canvasInfo(); return c && c.lines ? c : null; });
    return { tracks: [...v.querySelectorAll('track')].map((t) => [t.label, t.track.mode]), got };`);
  ok('外掛與內建都有、上次選的是同語言的內建：開外掛的（後製放的就是要用的）', JSON.stringify(r.tracks) === JSON.stringify([['繁體中文', 'showing'], ['繁體中文（測試字幕組）', 'disabled']]) && r.got && r.got.lines === 1, r);
  await page('aaaaaaaaaa05', `try { localStorage.setItem('oo.subs', '簡體中文'); } catch (e) {}\n`);
  r = await b.run(H + `await until(() => vid()); await wait(300); return [...vid().querySelectorAll('track')].map((t) => t.track.mode);`);
  ok('舊的記法（只記名字）照樣讀得懂；這支沒有那個語言：開第一個', JSON.stringify(r) === JSON.stringify(['showing', 'disabled']), r);

  // 6. 都讀不到：說明與再試一次
  await page('aaaaaaaaaa06');
  r = await b.run(H + `
    await play(0);
    const t = await until(() => /無法顯示/.test(note()) ? note() : '', 15000);
    return { t, btn: !!$('.subs-note__retry'), canPress: $('.subs-note__retry') && getComputedStyle($('.subs-note__retry')).pointerEvents };`);
  ok('影片檔與後台都讀不到：提示「字幕暫時無法顯示」，有「再試一次」可以按', /字幕暫時無法顯示/.test(r.t) && r.btn && r.canPress === 'auto', r);
  if (SHOTS) await b.shot(join(tmp, '6-fail.png'));
  SUB.aaaaaaaaaa61 = { act: 'ok', body: fx('cht.ass') };   // 後台好了
  const btn = await b.run(H + `const r = $('.subs-note__retry').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`);
  await b.click(btn.x, btn.y);   // 用真的滑鼠按
  r = await b.run(H + `
    const got = await until(() => { const c = canvasInfo(); return c && c.lines ? c : null; }, 8000);
    await wait(500);
    return { got, note: note() };`);
  ok('按「再試一次」、這次後台給得出來：字幕出現，提示收起來', r.got && r.got.lines === 40 && r.note === '', r);
  ok('整個過程沒有程式錯誤', !b.errors.length, b.errors);
} finally {
  if (b) b.close();
  server.close();
}
if (SHOTS) console.log('\n截圖在：' + tmp);
console.log(bad_ ? `\n${bad_} 項沒通過（共 ${ok_ + bad_} 項）` : `\n全部通過（${ok_} 項）`);
process.exit(bad_ ? 1 : 0);
