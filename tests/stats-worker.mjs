// 流量統計在「正式站的執行環境」裡的檢查（母版-FR-006）：用 miniflare（Cloudflare 官方的本機執行環境，和正式站是同一個引擎）
// 跑正式站的後台入口（backend/worker-core.js），接上模擬的 D1 資料庫：網站送事件、管理端查統計、匯入。
// 用法：node tests/stats-worker.mjs
// 為什麼另外有這一份：tests/stats-api.mjs 是在 Node 裡直接呼叫後台。正式站上：寫進資料庫是交給 Cloudflare 在回應之後做（waitUntil）、
// 時區的換算用的是 Cloudflare 引擎裡的時區資料、國家或地區是 Cloudflare 附在請求上的（request.cf），這些要在同一個引擎裡跑才知道。
// 不連 Cloudflare、不連 PikPak（對外的連線一律回「連不上」），資料只在記憶體裡。
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { hashPassword } from '../backend/auth.js';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

// 入口：和 backend/worker.js 一樣交給 makeWorker，只是帳密用假的（PikPak 反正連不上）、管理員密碼用這裡取的
const PASSWORD = 'test-only-' + '密碼';
const entry = `import { makeWorker } from '../backend/worker-core.js';\nexport default makeWorker('Basic eDp4', ${JSON.stringify(await hashPassword(PASSWORD, 1000))});\n`;
const options = convertV4MiniflareOptions({
  modules: true, modulesRoot: root, scriptPath: join(root, 'tests/chat-worker.mjs'),   // 先借一個存在的檔案當入口，下面換掉
  compatibilityDate: '2026-10-06',   // 和 cloudflare.config.ts 相同
  d1Databases: { DB: 'stats-worker-test' },
  outboundService: () => new Response(null, { status: 503 }),   // 後台對外的連線（PikPak）：一律連不上
});
options.logRequests = false;
const manifest = options.workers[0].config.manifest;
manifest.mainModule = 'tests/stats-entry.mjs';
manifest.modules = { 'tests/stats-entry.mjs': { type: 'esm', contents: entry } };
// 後台的程式全部放進去。不放的三個：worker.js（真的入口，帶真的帳密）、chat-room.js（聊天室）、sqlite-d1.js（只給這台電腦的 Node 用）
for (const f of readdirSync(join(root, 'backend'))) {
  if (f.endsWith('.js') && !['worker.js', 'chat-room.js', 'sqlite-d1.js'].includes(f)) manifest.modules['backend/' + f] = { type: 'esm', contents: readFileSync(join(root, 'backend', f), 'utf8') };
}
// 讀 MKV 字幕的共用程式（母版-FR-008）：後台的 backend/mkv.js 轉接到它，和瀏覽器共用同一份
manifest.modules['site/js/mkv.js'] = { type: 'esm', contents: readFileSync(join(root, 'site/js/mkv.js'), 'utf8') };
const mf = new Miniflare(options);
await mf.ready;

const SITE = 'https://site.example';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
let cookie = '';
const admin = async (method, path, body) => {
  const r = await mf.dispatchFetch(SITE + '/api/admin' + path, { method, headers: { cookie, ...(method === 'GET' ? {} : { 'content-type': 'application/json' }) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  if (sc.length) cookie = sc[0].split(';')[0];
  let data = null; try { data = await r.json(); } catch { /* 沒有內容 */ }
  return { status: r.status, data };
};
const seen = async (body, extra = {}) => (await mf.dispatchFetch(SITE + '/api/seen', { method: 'POST', headers: { 'user-agent': IPHONE, origin: SITE, 'sec-fetch-site': 'same-origin', 'cf-connecting-ip': '203.0.113.5', 'content-type': 'text/plain;charset=UTF-8', ...extra }, body: JSON.stringify(body) })).status;
// 寫進資料庫是在回應之後才做：等它做完（最多 3 秒）
const settle = async (check) => { for (let i = 0; i < 30; i++) { if (await check()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };

try {
  ok('管理員登入', (await admin('POST', '/login', { password: PASSWORD })).status === 200 && !!cookie);
  ok('網站送「看了一頁」：204', (await seen({ k: 'view', p: 'home', r: 'https://www.google.com/search?q=x', t: 0 })) === 204);
  ok('網站送「開始播放」「看了多久」：都是 204', (await seen({ k: 'play', p: 'watch', i: 'aaaaaaaaaaaa' })) === 204 && (await seen({ k: 'watch', p: 'watch', i: 'aaaaaaaaaaaa', n: 90 })) === 204);
  ok('無畫面瀏覽器：照樣回 204（不記）', (await seen({ k: 'view', p: 'home' }, { 'user-agent': 'Mozilla/5.0 HeadlessChrome/131.0.0.0 Safari/537.36' })) === 204);
  let st = null;
  const done = await settle(async () => { st = (await admin('GET', '/stats?range=today')).data; return st && st.kinds && st.kinds.view && st.kinds.watch; });
  ok('回應之後才寫進資料庫（waitUntil）：查得到 1 次瀏覽、1 次播放、90 秒（無畫面瀏覽器那一件不算）', done && st.kinds.view.total.n === 1 && st.kinds.play.total.n === 1 && st.kinds.watch.total.v === 90, st && st.kinds);
  ok('時區換算在這個引擎裡正常：今天是台北時間的日期，每小時一根（24 根）', st && /^\d{4}-\d{2}-\d{2}$/.test(st.today) && st.tz === 'Asia/Taipei' && st.kinds.view.series.length === 24 && st.kinds.view.series[st.hour].n === 1, st && { today: st.today, hour: st.hour });
  ok('來源只留網域（google.com）、手機、Safari', st && st.kinds.view.by.ref[0].key === 'google.com' && st.kinds.view.by.dev[0].key === 'mobile' && st.kinds.view.by.br[0].key === 'safari', st && st.kinds.view.by);
  ok('國家或地區：用 Cloudflare 附在請求上的（兩個字母，或不知道時空白）', st && /^([A-Z][A-Z0-9])?$/.test(st.kinds.view.by.cc[0].key), st && st.kinds.view.by.cc);
  const r = await admin('PUT', '/stats/import', { source: 'adnet', rows: [{ day: st.today, kind: 'ad_impressions', dim: 'slot', key: 'home-top', n: 800 }] });
  ok('匯入：200，統計裡看得到', r.status === 200 && (await admin('GET', '/stats?range=7')).data.imported.adnet.ad_impressions.total.n === 800, r);
  // 一次匯入最多的 500 列、橫跨 500 天，而且要先刪掉那幾天（全部放在一道指令裡；注意：這個本機引擎不檢查「每次請求的指令上限」，這裡驗的是結果正確）
  const days = Array.from({ length: 500 }, (_, i) => new Date(Date.parse('2025-01-01T00:00:00Z') + i * 864e5).toISOString().slice(0, 10));
  const big = await admin('PUT', '/stats/import', { source: 'bulk', replace: true, rows: days.map((day) => ({ day, kind: 'ad_impressions', n: 2 })) });
  const span = (await admin('GET', `/stats?from=${days[0]}&to=${days[365]}`)).data;
  ok('一次匯入 500 列、500 天、先刪掉再放：200，數字正確（366 天 × 2）', big.status === 200 && big.data.rows === 500 && span.imported.bulk.ad_impressions.total.n === 732, { status: big.status, data: big.data, n: span && span.imported && span.imported.bulk && span.imported.bulk.ad_impressions.total });
  ok('換時區：200', (await admin('PUT', '/stats/settings', { tz: 'Asia/Ho_Chi_Minh' })).status === 200 && (await admin('GET', '/stats?range=7')).data.tz === 'Asia/Ho_Chi_Minh');
} catch (e) {
  ok('執行時沒有出錯', false, e.stack);
} finally {
  await mf.dispose();
}
console.log(bad_ ? `流量統計（正式站引擎）：${bad_} 項沒過（共 ${ok_ + bad_} 項）` : `流量統計（正式站引擎）：全部通過（${ok_} 項）`);
process.exit(bad_ ? 1 : 0);
