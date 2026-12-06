// 重新產生 Docs/preview/ 裡全部的預覽圖（畫面有改動之後跑一次，圖就會跟上）。
// 用法：node tools/previews.mjs       （要先在另一個終端機執行 node tools/serve.mjs）
//       node tools/previews.mjs 播放頁  只重拍檔名裡有「播放頁」的那幾張（後面的字可以換）
// 「首頁-…」是靜止的畫面；「過渡-…」是動畫播到一半的那一格，用來看形變的樣子。
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open, SITE_URL } from './browser.mjs';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'Docs', 'preview');
const WAIT = `const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const $ = (s) => document.querySelector(s);`;
const AT_VIDEOS = `$('#videos').scrollIntoView({ block: 'start', behavior: 'instant' }); await wait(400);`;
const PICK = (names) => names.map((n) => `{ const b = $('.tag[data-tag="${n}"]'); if (b && !b.disabled) { b.click(); await wait(700); } }`).join('\n');

// 播放頁預覽用的準備動作
const MEMBER = `try { localStorage.setItem('oo.member', JSON.stringify({ name: '會員' })); } catch (e) {}\n`;
const catalog = (data) => `Object.defineProperty(window, 'OO_CATALOG', { configurable: true, get: () => (${JSON.stringify(data)}), set() {} });\n`;
const DEMO = catalog(null); // 一律用示範資料
// 一支「單支影片」：和真實影片同樣的資料形狀，片名與縮圖借用示範資料，來源是讀不到的網址（不會用到真實片源的流量）
const ONE_ID = 'aaaaaaaaaaaa';
const ONE = catalog({ source: 'preview', videos: [{ id: ONE_ID, kind: 'movie', title: '山上的雲海，等了三小時', thumb: 'media/v04.webp', ext: 'mp4', size: '2.4 GB', date: '2026-11-08', src: '/media/' + ONE_ID }] });
const HALF = `try { localStorage.setItem('oo.watch', JSON.stringify({ ${ONE_ID}: { at: 754, secs: 1085, done: false, t: 1 } })); } catch (e) {}\n`;
// 重拍用的瀏覽器不一定能解碼影片，所以直接告訴播放器「片長 18:05、停在 12:34」，控制列才會是使用中的樣子
const PAUSED = `for (let i = 0; i < 40 && !customElements.get('video-skin'); i++) await wait(250); await wait(600);
  const vid = $('.stage__player video'), st = { duration: 1085, currentTime: 754, paused: true, ended: false, readyState: 4 };
  const span = (a, b) => ({ length: 1, start: () => a, end: () => b });
  Object.assign(st, { seekable: span(0, 1085), buffered: span(0, 924), played: span(0, 754) });
  for (const k in st) Object.defineProperty(vid, k, { configurable: true, get: () => st[k], set() {} });
  ['durationchange', 'loadedmetadata', 'loadeddata', 'progress', 'canplay', 'timeupdate'].forEach((t) => vid.dispatchEvent(new Event(t)));
  await wait(600);`;

// 靜止畫面：做完「操作」之後截一張
const STILLS = [
  { file: '首頁-留白版.png' },
  { file: '首頁-直式短片.png', js: `$('#shorts').scrollIntoView({ block: 'start', behavior: 'instant' }); await wait(400);` },
  { file: '首頁-側欄收合.png', js: `$('#side-toggle').click(); await wait(800);` },
  { file: '首頁-標籤展開.png', js: AT_VIDEOS + `$('#find-toggle').click(); await wait(600);` },
  { file: '首頁-標籤搜尋.png', js: AT_VIDEOS + `const i = $('#find-input'); i.focus(); i.value = '海'; i.dispatchEvent(new Event('input', { bubbles: true })); await wait(600);` },
  { file: '首頁-標籤篩選.png', js: AT_VIDEOS + `$('#find-toggle').click(); await wait(600);` + PICK(['海邊', '黃昏']) + `$('#find-toggle').click(); await wait(700);` },
  { file: '首頁-排序選單.png', js: AT_VIDEOS + `$('#sort-toggle').click(); await wait(500);` },
  { file: '首頁-找片列固定.png', js: AT_VIDEOS + `window.scrollBy({ top: 430, behavior: 'instant' }); await wait(500);` },
  { file: '首頁-找片列固定-側欄收合.png', js: `$('#side-toggle').click(); await wait(800);` + AT_VIDEOS + `window.scrollBy({ top: 430, behavior: 'instant' }); await wait(700);` },
  { file: '首頁-手機.png', w: 390, h: 844 },
  { file: '首頁-手機-找片列固定.png', w: 390, h: 844, js: AT_VIDEOS + `window.scrollBy({ top: 430, behavior: 'instant' }); await wait(500);` },
  { file: '首頁-手機-已選標籤.png', w: 390, h: 844, js: AT_VIDEOS + `$('#find-toggle').click(); await wait(600);` + PICK(['城市', '夜晚']) + `$('#find-toggle').click(); await wait(700);` },
  // ---- 播放頁（path：要打開的頁面；init：搶在網頁自己的程式之前先做的準備，見下面的 MEMBER、DEMO、ONE）----
  { file: '播放頁-系列中的一集.png', path: 'watch.html?v=v04', init: DEMO + MEMBER, js: `await wait(300);` },
  { file: '播放頁-介紹與各集.png', path: 'watch.html?v=v04', init: DEMO + MEMBER, js: `window.scrollTo({ top: 560, behavior: 'instant' }); await wait(400);` },
  { file: '播放頁-訪客.png', path: 'watch.html?v=v04', init: DEMO, js: `await wait(900);` },
  { file: '播放頁-單支影片與播放器.png', path: 'watch.html?v=' + ONE_ID, init: ONE + MEMBER + HALF, js: PAUSED },
  { file: '播放頁-手機.png', w: 390, h: 844, path: 'watch.html?v=v04', init: DEMO + MEMBER, js: `await wait(300);` },
];
// 動畫中途：錄下每一格，取「開始動之後大約 at 毫秒」的那一格
const MOTION = [
  { file: '過渡-側欄收合.png', at: 110, setup: AT_VIDEOS, fire: `$('#side-toggle').click();` },
  { file: '過渡-登入視窗從影片展開.png', at: 110, setup: `$('#grid .card:nth-child(2)').scrollIntoView({ block: 'center', behavior: 'instant' }); await wait(400);`, fire: `$('#grid .card:nth-child(2)').click();` },
  { file: '過渡-標籤飛進搜尋框.png', at: 110, setup: AT_VIDEOS + `$('#find-toggle').click(); await wait(600);`, fire: `$('.tag[data-tag="夜景"]').click();` },
  { file: '過渡-排序重新排列.png', at: 130, setup: AT_VIDEOS + `$('#sort-toggle').click(); await wait(500);`, fire: `$('[data-sort="long"]').click();` },
  // hold：動作之後要錄多久（換頁要等新的一頁載入，錄久一點）
  { file: '過渡-從首頁進播放頁.png', at: 150, hold: 1300, init: DEMO + MEMBER, setup: `$('#grid .card:nth-child(2)').scrollIntoView({ block: 'center', behavior: 'instant' }); await wait(400);`, fire: `$('#grid .card:nth-child(2)').click();` },
  { file: '過渡-播放頁註冊成功.png', at: 150, path: 'watch.html?v=v04', init: DEMO, setup: `await wait(900); $('[name=nick]').value = '小魚';`, fire: `$('#auth-form').requestSubmit();` },
];

// 每一張要用的網址與準備動作（沒寫 path 就是首頁；沒寫 init 就不做準備）
const where = (x) => ({ ...(x.path ? { url: new URL(x.path, SITE_URL).href } : {}), ...(x.init ? { init: x.init } : {}) });

const only = process.argv[2] || ''; // 只重拍檔名裡有這幾個字的圖；沒給就全部重拍

for (const s of STILLS) {
  if (only && !s.file.includes(only)) continue;
  const b = await open({ width: s.w || 1442, height: s.h || 820, dpr: 2, ...where(s) });
  try { if (s.js) await b.run(WAIT + s.js); await b.shot(join(OUT, s.file)); console.log('已更新', s.file); }
  finally { b.close(); }
}
for (const m of MOTION) {
  if (only && !m.file.includes(only)) continue;
  const b = await open({ width: 1442, height: 820, dpr: 1, ...where(m) });
  try {
    await b.run(WAIT + m.setup);
    await b.castStart();
    await b.sleep(250);
    const before = (await b.castStop()).length; // 動作之前已經錄到幾格
    await b.castStart();
    await b.run(WAIT + m.fire).catch(() => {}); // 會換頁的動作，這一段可能被換頁中斷，屬於正常
    await b.sleep(m.hold || 600);
    const frames = await b.castStop();
    if (frames.length < 3) { console.log('沒錄到動畫：', m.file, `（動作前 ${before} 格，動作後 ${frames.length} 格）`); continue; }
    const start = frames[1].t; // 第一格是動作前的畫面，第二格開始才是動畫
    const pick = frames.slice(1).reduce((best, f) => (Math.abs((f.t - start) * 1000 - m.at) < Math.abs((best.t - start) * 1000 - m.at) ? f : best));
    writeFileSync(join(OUT, m.file), Buffer.from(pick.data, 'base64'));
    console.log('已更新', m.file, `（動畫開始後約 ${Math.round((pick.t - start) * 1000)} 毫秒的那一格）`);
  } finally { b.close(); }
}
