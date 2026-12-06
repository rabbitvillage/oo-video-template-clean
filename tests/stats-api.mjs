// 流量統計的後台檢查（母版-FR-006）：把關、記了什麼、訪客代號、彙整前後數字一樣、舊紀錄刪除、時區、匯入接口、結構編號
// 用法：node tests/stats-api.mjs
// 不連 PikPak（故意連不上）、不連 Cloudflare。資料庫放在暫時的資料夾；時間用假的時鐘撥（cfg.clock）。
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { MIGRATIONS, migrate } from '../backend/schema.js';
import { KEEP_DAYS } from '../backend/stats.js';

let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

const tmp = mkdtempSync(join(tmpdir(), 'oo-stats-'));
const SITE = 'https://site.example';
let now = Date.parse('2026-03-08T00:00:00Z');
const db = openD1(join(tmp, 'stats.sqlite'));
const adminHash = await hashPassword('管理密碼', 1000);
const cfgOf = (d) => ({ origin: 'http://127.0.0.1:9', auth: 'Basic eDp4', root: '/Video', mode: 'redirect', db: d, adminHash, passwordRounds: 1000, clock: () => now });
const app = createApp(cfgOf(db));
const rows = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
// 資料表是第一次真的要記東西時才建的：還沒建就是 0 件
const count = async (where = '1', ...a) => { try { return (await rows(`SELECT COUNT(*) AS c FROM stat_events WHERE ${where}`, ...a))[0].c; } catch (e) { if (/no such table/.test(e.message)) return 0; throw e; } };

const jar = () => ({ cookies: {} });
const cookieOf = (who) => Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
const keep = (who, r) => { for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; } };
async function call(who, method, path, body) {
  const r = await app(new Request(SITE + path, { method, headers: { cookie: cookieOf(who), ...(method === 'GET' ? {} : { 'content-type': 'application/json' }) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }));
  keep(who, r);
  let data = null; try { data = await r.json(); } catch { /* 沒有內容 */ }
  return { status: r.status, data };
}
// 瀏覽器的自我介紹（User-Agent）
const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  line: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.19.0',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidTab: 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  cubot: 'Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  headless: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
  curl: 'curl/8.7.1',
};
// 網站的頁面送來的一件事（和 site/js/stats.js 送的一樣：純文字的 JSON）
async function seen(body, { ua = UA.iphone, ip = '203.0.113.1', cc = 'TW', who = null, origin = SITE, site = 'same-origin', method = 'POST', raw = null, later = null } = {}) {
  const headers = { 'content-type': 'text/plain;charset=UTF-8' };
  if (ua) headers['user-agent'] = ua;
  if (ip) headers['cf-connecting-ip'] = ip;
  if (cc) headers['cf-ipcountry'] = cc;
  if (origin) headers.origin = origin;
  if (site) headers['sec-fetch-site'] = site;
  if (who) headers.cookie = cookieOf(who);
  const r = await app(new Request(SITE + '/api/seen', { method, headers, body: method === 'GET' ? undefined : raw ?? JSON.stringify(body) }), later);
  return r.status;
}
const last = async () => (await rows('SELECT * FROM stat_events ORDER BY rowid DESC LIMIT 1'))[0];
const boss = jar(), amy = jar(), cat = jar(), guest = jar();
const report = async (q) => call(boss, 'GET', '/api/admin/stats' + q);

try {
  /* ---------- 把關 ---------- */
  ok('GET /api/seen：不收（405）', (await seen(null, { method: 'GET' })) === 405);
  ok('別的網站的頁面送的（Origin 對不上）：擋下（403）', (await seen({ k: 'view', p: 'home' }, { origin: 'https://evil.example' })) === 403);
  ok('瀏覽器說是跨網站送的（Sec-Fetch-Site: cross-site）：擋下（403）', (await seen({ k: 'view', p: 'home' }, { site: 'cross-site' })) === 403);
  ok('看不懂的內容（不是 JSON）：400', (await seen(null, { raw: 'not json' })) === 400);
  ok('沒有登記的種類：400', (await seen({ k: 'evil', p: 'home' })) === 400);
  ok('太長的內容（超過 2048 字）：400', (await seen(null, { raw: JSON.stringify({ k: 'view', p: 'home', pad: 'x'.repeat(2100) }) })) === 400);
  ok('「看了多久」沒有秒數、0 秒、超過 6 小時：都是 400', (await seen({ k: 'watch', i: 'aaaaaaaaaaaa' })) === 400 && (await seen({ k: 'watch', n: 0 })) === 400 && (await seen({ k: 'watch', n: 6 * 3600 + 1 })) === 400);
  ok('被擋下的都沒有記', (await count()) === 0, await count());
  ok('管理端的統計：沒登入 401', (await report('?range=7')).status === 401);
  await call(amy, 'POST', '/api/auth/register', { email: 'amy@example.com', name: '小甲', password: 'password123' });
  ok('管理端的統計：一般會員 401', (await call(amy, 'GET', '/api/admin/stats?range=7')).status === 401);
  ok('管理端的匯入：一般會員 401', (await call(amy, 'PUT', '/api/admin/stats/import', { source: 'adnet', rows: [{ day: '2026-03-01', kind: 'x', n: 1 }] })).status === 401);
  await call(boss, 'POST', '/api/admin/login', { password: '管理密碼' });

  /* ---------- 記了什麼（台北時間 2026-03-08 08:00） ---------- */
  ok('一般訪客看首頁：204', (await seen({ k: 'view', p: 'home', r: 'https://www.google.com', t: 0 })) === 204);
  let e = await last();
  ok('記下：種類、頁面、台北時間的日期與幾點', e.kind === 'view' && e.page === 'home' && e.day === '2026-03-08' && e.hr === 8 && e.n === 1, e);
  ok('記下：從 Google 來（只留網域，去掉 www）、手機、iOS、Safari、台灣、訪客', e.ref === 'google.com' && e.dev === 'mobile' && e.os === 'ios' && e.br === 'safari' && e.cc === 'TW' && e.who === 'guest', e);
  ok('訪客代號是 16 個十六進位字（不是 IP）', /^[0-9a-f]{16}$/.test(e.vid), e.vid);
  await seen({ k: 'view', p: 'watch', i: 'aaaaaaaaaaaa', r: SITE + '/' });
  ok('從自己的網站來：記成站內換頁（=）', (await last()).ref === '=');
  await seen({ k: 'view', p: 'home' }, { ua: UA.mac, ip: '203.0.113.2' });
  e = await last();
  ok('沒有來源：記成直接進站（空字串）；Mac 是電腦、macOS', e.ref === '' && e.dev === 'desktop' && e.os === 'mac', e);
  await seen({ k: 'view', p: 'home', t: 1 }, { ua: UA.mac, ip: '203.0.113.3' });
  e = await last();
  ok('iPad（自我介紹和 Mac 一樣，但頁面說是觸控螢幕）：平板、iOS', e.dev === 'tablet' && e.os === 'ios', e);
  await seen({ k: 'view', p: 'home' }, { ua: UA.androidTab, ip: '203.0.113.4' });
  e = await last();
  ok('Android 平板（沒有 Mobile）：平板、Android、Chrome', e.dev === 'tablet' && e.os === 'android' && e.br === 'chrome', e);
  await seen({ k: 'view', p: 'home' }, { ua: UA.edge, ip: '203.0.113.5' });
  e = await last();
  ok('Windows 的 Edge：電腦、Windows、Edge', e.dev === 'desktop' && e.os === 'windows' && e.br === 'edge', e);
  await seen({ k: 'view', p: 'home' }, { ua: UA.line, ip: '203.0.113.6' });
  ok('LINE 裡的瀏覽器：記成 LINE（不是 Safari）', (await last()).br === 'line');
  await seen({ k: 'view', p: 'Home Page!', i: '../etc/passwd', s: 'x y' }, { ip: '203.0.113.7', cc: 'tw' });
  e = await last();
  ok('看不懂的頁面名稱、代號、版位：記成 other 與空白；國家代碼統一大寫', e.page === 'other' && e.item === '' && e.slot === '' && e.cc === 'TW', e);
  await seen({ k: 'view', p: 'home' }, { ip: '203.0.113.8', cc: 'XX' });
  ok('不知道國家（XX）：記成空白', (await last()).cc === '');
  await seen({ k: 'ad_view', p: 'home', s: 'home-top', i: 'ad-001' }, { ip: '203.0.113.9' });
  e = await last();
  ok('預留的廣告事件（ad_view）：收，記下版位與哪一則', e.kind === 'ad_view' && e.slot === 'home-top' && e.item === 'ad-001', e);
  await seen({ k: 'play', p: 'watch', i: 'aaaaaaaaaaaa', r: 'https://www.google.com' });
  ok('不是「看了一頁」的事件，不記來源', (await last()).ref === '');
  await seen({ k: 'watch', p: 'watch', i: 'aaaaaaaaaaaa', n: 123.46 });
  ok('看了多久：記秒數（到小數一位）', (await last()).n === 123.5);

  let before = await count();
  for (const ua of [UA.googlebot, UA.headless, UA.curl, '']) await seen({ k: 'view', p: 'home' }, { ua });
  ok('搜尋引擎、無畫面瀏覽器、指令工具、沒有自我介紹：都不記（照樣回 204，不讓它知道）', (await count()) === before && (await seen({ k: 'view', p: 'home' }, { ua: UA.googlebot })) === 204, await count() - before);
  await seen({ k: 'view', p: 'home' }, { ua: UA.cubot, ip: '203.0.113.10' });
  ok('手機牌子 CUBOT（名字裡有 BOT）：照樣記，不當成機器人', (await count()) === before + 1);

  /* ---------- 誰：管理員不算、會員記成會員 ---------- */
  before = await count();
  await seen({ k: 'view', p: 'home' }, { who: boss, ip: '203.0.113.11' });
  ok('用管理端密碼登入的人：不記', (await count()) === before);
  await seen({ k: 'view', p: 'home' }, { who: amy, ip: '203.0.113.12' });
  e = await last();
  ok('登入的會員：記成會員（不記是哪一位）', (await count()) === before + 1 && e.who === 'member' && !Object.values(e).includes(amy.cookies.oo_session), e);
  await call(cat, 'POST', '/api/auth/register', { email: 'cat@example.com', name: '小丙', password: 'password123' });
  const catId = (await call(boss, 'GET', '/api/admin/state')).data.members.find((m) => m.email === 'cat@example.com').id;
  await call(boss, 'PATCH', '/api/admin/members/' + catId, { role: 'admin' });
  before = await count();
  await seen({ k: 'view', p: 'home' }, { who: cat, ip: '203.0.113.13' });
  ok('管理員身分的會員：不記', (await count()) === before);

  /* ---------- 訪客代號 ---------- */
  await seen({ k: 'view', p: 'home' }, { ip: '198.51.100.1', ua: UA.android });
  const v1 = (await last()).vid;
  await seen({ k: 'view', p: 'home' }, { ip: '198.51.100.1', ua: UA.android });
  ok('同一天、同一個連線與瀏覽器：同一位訪客', (await last()).vid === v1);
  await seen({ k: 'view', p: 'home' }, { ip: '198.51.100.2', ua: UA.android });
  ok('換一個連線：另一位訪客', (await last()).vid !== v1);
  const all = JSON.stringify([...(await rows('SELECT * FROM stat_events')), ...(await rows('SELECT * FROM meta'))]);
  ok('資料庫裡找不到任何一個 IP', !/203\.0\.113|198\.51\.100/.test(all));

  /* ---------- 同一位訪客一分鐘送太多 ---------- */
  before = await count("page = 'flood'");
  for (let i = 0; i < 130; i++) await seen({ k: 'view', p: 'flood' }, { ip: '192.0.2.99' });
  ok('同一位訪客一分鐘內送 130 件：只記 120 件', (await count("page = 'flood'")) - before === 120, await count("page = 'flood'"));

  /* ---------- 「回應之後才做」：交給 later，回應不用等寫完 ---------- */
  const jobs = [];
  before = await count();
  ok('有 later 時：先回 204', (await seen({ k: 'view', p: 'home' }, { ip: '192.0.2.50', later: (job) => jobs.push(job) })) === 204 && jobs.length === 1);
  await Promise.all(jobs);
  ok('交出去的工作做完後才寫進資料庫', (await count()) === before + 1);

  /* ---------- 結構編號：自己一套，不動 backend/schema.js 那一套 ---------- */
  const meta = Object.fromEntries((await rows('SELECT key, value FROM meta')).map((r) => [r.key, r.value]));
  ok('meta 的 stats_schema 是 1，主結構的 schema 還是原本的組數', meta.stats_schema === '1' && meta.schema === String(MIGRATIONS.length), { stats: meta.stats_schema, schema: meta.schema });
  const other = openD1(join(tmp, 'edition.sqlite'));
  await migrate(other);
  await other.prepare("UPDATE meta SET value = '99' WHERE key = 'schema'").run();   // 像是某個版本自己多加了好幾組
  const appB = createApp(cfgOf(other));
  const r2 = await appB(new Request(SITE + '/api/seen', { method: 'POST', headers: { 'user-agent': UA.iphone, origin: SITE }, body: JSON.stringify({ k: 'view', p: 'home' }) }));
  const metaB = Object.fromEntries((await other.prepare('SELECT key, value FROM meta').all()).results.map((r) => [r.key, r.value]));
  ok('別的版本的主結構多了好幾組：流量統計照樣建好、照樣記，也不去改它的編號', r2.status === 204 && metaB.schema === '99' && metaB.stats_schema === '1' && (await other.prepare('SELECT COUNT(*) AS c FROM stat_events').first('c')) === 1, metaB);
  const bare = createApp({ origin: 'http://127.0.0.1:9', auth: 'Basic eDp4', root: '/Video', mode: 'redirect' });
  ok('沒有資料庫的後台：/api/seen 回 404（網站也不會送：片庫清單沒有會員系統）', (await bare(new Request(SITE + '/api/seen', { method: 'POST', body: '{"k":"view"}' }))).status === 404);

  /* ---------- 一組固定的資料，算統計（台北時間）：3/8、3/9、3/10（今天） ---------- */
  await db.batch([db.prepare('DELETE FROM stat_events'), db.prepare('DELETE FROM stat_daily'), db.prepare("DELETE FROM meta WHERE key LIKE 'stats_%' AND key <> 'stats_schema'")]);
  const plan = [
    ['2026-03-08T01:00:00Z', '1', UA.iphone, { k: 'view', p: 'home', r: 'https://www.google.com/' }],
    ['2026-03-08T01:01:00Z', '1', UA.iphone, { k: 'view', p: 'watch', i: 'aaaaaaaaaaaa', r: SITE + '/' }],
    ['2026-03-08T01:02:00Z', '1', UA.iphone, { k: 'play', p: 'watch', i: 'aaaaaaaaaaaa' }],
    ['2026-03-08T01:30:00Z', '1', UA.iphone, { k: 'watch', p: 'watch', i: 'aaaaaaaaaaaa', n: 600 }],
    ['2026-03-08T03:00:00Z', '2', UA.mac, { k: 'view', p: 'home' }],
    ['2026-03-09T00:30:00Z', '5', UA.line, { k: 'view', p: 'home' }],
    ['2026-03-09T02:00:00Z', '1', UA.iphone, { k: 'view', p: 'home', r: 'https://line.me/R/xyz' }],
    ['2026-03-09T02:05:00Z', '3', UA.android, { k: 'view', p: 'watch', i: 'bbbbbbbbbbbb', r: 'https://www.google.com.tw/' }],
    ['2026-03-09T02:06:00Z', '3', UA.android, { k: 'play', p: 'watch', i: 'bbbbbbbbbbbb' }],
    ['2026-03-09T02:40:00Z', '3', UA.android, { k: 'watch', p: 'watch', i: 'bbbbbbbbbbbb', n: 1500 }],
    ['2026-03-09T15:30:00Z', '2', UA.mac, { k: 'view', p: 'home' }],   // 台北 3/9 23:30
  ];
  for (const [t, ip, ua, body] of plan) { now = Date.parse(t); await seen(body, { ip: '10.0.0.' + ip, ua }); }
  ok('3/8、3/9 的資料全部記下（11 件）', (await count()) === 11, await count());

  // 3/9 23:59：3/8 已經可以彙整，3/9 還不行
  now = Date.parse('2026-03-09T15:59:00Z');
  let r = await report('?from=2026-03-08&to=2026-03-09');
  const early = r.data;
  ok('3/9 23:59 查：3/8 已經彙整、3/9 還沒（還在當天）', r.status === 200 && early.rolled === '2026-03-08' && (await rows("SELECT DISTINCT day FROM stat_daily WHERE src = ''")).length === 1, early.rolled);
  // 3/10 00:05：過了午夜還不到 10 分鐘，3/9 先不彙整（午夜前一刻送出、晚一點才寫進來的要算到）
  now = Date.parse('2026-03-09T16:05:00Z');
  r = await report('?range=7');
  ok('過了午夜 5 分鐘：前一天還不彙整', r.status === 200 && r.data.rolled === '2026-03-08', { status: r.status, rolled: r.data?.rolled, error: r.data?.error });
  now = Date.parse('2026-03-09T16:15:00Z');
  r = await report('?from=2026-03-08&to=2026-03-09');
  ok('過了午夜 15 分鐘：前一天彙整好了', r.data.rolled === '2026-03-09', r.data.rolled);
  const strip = (x) => JSON.stringify({ kinds: x.kinds, days: x.days });
  ok('同一段日期：還沒彙整時直接算的，和彙整之後讀的，數字完全一樣', strip(early) === strip(r.data), { early: early.kinds.view?.total, late: r.data.kinds.view?.total });

  // 3/10（今天）的兩件
  for (const [t, ip, ua, body] of [
    ['2026-03-10T00:30:00Z', '1', UA.iphone, { k: 'view', p: 'home' }],   // 台北 3/10 08:30
    ['2026-03-10T01:40:00Z', '4', UA.edge, { k: 'view', p: 'live', i: 'l0123456789', r: 'https://t.co/abc' }],   // 09:40
  ]) { now = Date.parse(t); await seen(body, { ip: '10.0.0.' + ip, ua }); }
  // 同一個人（同一個連線、同一支 iPhone）3/9 與 3/10 各來一次
  const one = await rows("SELECT DISTINCT day, vid FROM stat_events WHERE os = 'ios' AND br = 'safari' AND day >= '2026-03-09' ORDER BY day");
  ok('同一個人隔天再來：換一個代號（鹽每天換），同一天之內不變', one.length === 2 && one[0].day === '2026-03-09' && one[1].day === '2026-03-10' && one[0].vid !== one[1].vid, one);

  // 今天：3/10 09:59（台北）
  now = Date.parse('2026-03-10T01:59:00Z');
  r = await report('?range=7');
  const d7 = r.data, view = d7.kinds.view;
  ok('7 天：3/4 到 3/10，每天一根，台北時區', d7.from === '2026-03-04' && d7.to === '2026-03-10' && d7.days.length === 7 && d7.tz === 'Asia/Taipei' && !d7.hourly && view.series.length === 7, { from: d7.from, to: d7.to, tz: d7.tz });
  ok('瀏覽次數 9；訪客 8（每天各算一次：3/8 兩位、3/9 四位、3/10 兩位）', view.total.n === 9 && view.total.u === 8, view.total);
  ok('每天的瀏覽次數：0,0,0,0,3,4,2', view.series.map((s) => s.n).join(',') === '0,0,0,0,3,4,2', view.series.map((s) => s.n));
  ok('播放 2 次、觀看 2100 秒；照影片分時，看最久的排前面', d7.kinds.play.total.n === 2 && d7.kinds.watch.total.v === 2100 && d7.kinds.watch.by.item.map((x) => x.key).join() === 'bbbbbbbbbbbb,aaaaaaaaaaaa', { play: d7.kinds.play.total, watch: d7.kinds.watch.by.item });
  const refs = Object.fromEntries(view.by.ref.map((x) => [x.key, x.n]));
  ok('來源：直接進站 4、站內換頁 1、google.com 1、google.com.tw 1、line.me 1、t.co 1', refs[''] === 4 && refs['='] === 1 && refs['google.com'] === 1 && refs['google.com.tw'] === 1 && refs['line.me'] === 1 && refs['t.co'] === 1, refs);
  const page = Object.fromEntries(view.by.page.map((x) => [x.key, x.n]));
  ok('頁面：首頁 6、播放頁 2、直播頁 1；照影片分：不含首頁（沒有代號）', page.home === 6 && page.watch === 2 && page.live === 1 && view.by.item.length === 3 && !view.by.item.some((x) => x.key === ''), { page, item: view.by.item });
  const dev = Object.fromEntries(view.by.dev.map((x) => [x.key, x.n]));
  ok('裝置：手機 6（排第一）、電腦 3', dev.mobile === 6 && dev.desktop === 3 && view.by.dev[0].key === 'mobile', view.by.dev);
  ok('前 7 天沒有資料：比較的那一段是 0', view.prev.n === 0 && d7.prev.from === '2026-02-25' && d7.prev.to === '2026-03-03', { prev: view.prev, range: d7.prev });
  ok('最近 30 分鐘的訪客：1 位（09:40 那一位；08:30 那一位超過 30 分鐘了）', d7.online === 1, d7.online);

  r = await report('?range=today');
  const td = r.data;
  ok('今天：每小時一根（24 根），8 點 1、9 點 1', td.hourly && td.kinds.view.series.length === 24 && td.kinds.view.series[8].n === 1 && td.kinds.view.series[9].n === 1 && td.kinds.view.total.n === 2, td.kinds.view.series.map((s) => s.n).join(''));
  ok('今天和「昨天的這個時候」比：昨天 09:59 以前只有 1 次瀏覽（之後的不算）', td.prev.sameHours && td.kinds.view.prev.n === 1, td.kinds.view.prev);

  for (const [q, why] of [['', '沒給範圍'], ['?range=abc', '看不懂的範圍'], ['?range=400', '超過 366 天'], ['?from=2026-03-09&to=2026-03-08', '開始在結束之後'], ['?from=2026-02-30&to=2026-03-01', '不存在的日期'], ['?from=2025-01-01&to=2026-03-01', '超過 366 天（from、to）']]) {
    ok(`查統計：${why} → 400`, (await report(q)).status === 400, (await report(q)).status);
  }

  // 重算不會重複：把彙整進度退回去，再查一次
  await db.prepare("UPDATE meta SET value = '2026-03-01' WHERE key = 'stats_rolled'").run();
  r = await report('?range=7');
  ok('同一天重新彙整：數字一樣，不會加倍', strip(r.data) === strip(d7), r.data.kinds.view.total);

  /* ---------- 時區 ---------- */
  ok('時區：不認得的名字 → 400', (await call(boss, 'PUT', '/api/admin/stats/settings', { tz: 'Mars/Base' })).status === 400);
  ok('時區：換成胡志明市 → 200', (await call(boss, 'PUT', '/api/admin/stats/settings', { tz: 'Asia/Ho_Chi_Minh' })).status === 200);
  ok('換時區後，彙整進度退回兩天前（換的那一兩天會重算）', (await rows("SELECT value FROM meta WHERE key = 'stats_rolled'"))[0].value <= '2026-03-08');
  now = Date.parse('2026-03-10T16:30:00Z');   // 台北已經是 3/11 00:30，胡志明市還是 3/10 23:30
  await seen({ k: 'view', p: 'home' }, { ip: '10.0.0.9' });
  e = await last();
  ok('之後記下的照新的時區分天：3/10 23 點', e.day === '2026-03-10' && e.hr === 23, { day: e.day, hr: e.hr });
  ok('統計回報現在的時區', (await report('?range=7')).data.tz === 'Asia/Ho_Chi_Minh');
  await call(boss, 'PUT', '/api/admin/stats/settings', { tz: 'Asia/Taipei' });

  /* ---------- 匯入接口（預留給之後的廣告報表） ---------- */
  const imp = (body) => call(boss, 'PUT', '/api/admin/stats/import', body);
  const baseline = (await report('?range=7')).data;   // 匯入之前，網站自己量的數字
  const bad = [
    [{ source: 'Ad Net', rows: [{ day: '2026-03-09', kind: 'ad_revenue', v: 1 }] }, '來源名字有空白與大寫'],
    [{ source: '', rows: [{ day: '2026-03-09', kind: 'ad_revenue', v: 1 }] }, '沒有來源（不能冒充網站自己量的）'],
    [{ source: 'adnet', rows: [] }, '沒有資料'],
    [{ source: 'adnet', rows: Array.from({ length: 501 }, () => ({ day: '2026-03-09', kind: 'ad_revenue', v: 1 })) }, '超過 500 列'],
    [{ source: 'adnet', rows: [{ day: '2026-13-01', kind: 'ad_revenue', v: 1 }] }, '不存在的日期'],
    [{ source: 'adnet', rows: [{ day: '2026-03-09', kind: 'Ad-Revenue', v: 1 }] }, 'kind 的寫法不對'],
    [{ source: 'adnet', rows: [{ day: '2026-03-09', kind: 'ad_revenue', dim: 'slot', v: 1 }] }, '有 dim 沒有 key'],
    [{ source: 'adnet', rows: [{ day: '2026-03-09', kind: 'ad_revenue', v: 'abc' }] }, 'v 不是數字'],
  ];
  for (const [body, why] of bad) ok(`匯入：${why} → 400`, (await imp(body)).status === 400);
  ok('擋下的匯入什麼都沒寫', (await rows("SELECT COUNT(*) AS c FROM stat_daily WHERE src <> ''"))[0].c === 0);
  r = await imp({ source: 'adnet', rows: [
    { day: '2026-03-09', kind: 'ad_impressions', dim: 'slot', key: 'home-top', n: 1000 },
    { day: '2026-03-09', kind: 'ad_impressions', dim: 'slot', key: 'watch-side', n: 500 },
    { day: '2026-03-08', kind: 'ad_revenue', v: 12.5 },
    { day: '2026-03-01', kind: 'ad_revenue', v: 9 },
  ] });
  ok('匯入 4 列：200，回報來源、列數與日期範圍', r.status === 200 && r.data.rows === 4 && r.data.from === '2026-03-01' && r.data.to === '2026-03-09', r.data);
  let st = (await report('?range=7')).data;
  let im = st.imported.adnet;
  ok('統計裡看得到：曝光的總數 = 各版位加起來（沒給總數那一列時）', im?.ad_impressions?.total.n === 1500 && im.ad_impressions.by.slot.map((x) => `${x.key}:${x.n}`).join() === 'home-top:1000,watch-side:500', im?.ad_impressions);
  ok('收入用給的那一列；這一段以前（3/1）的放在「前一段」', im?.ad_revenue?.total.v === 12.5 && im.ad_revenue.prev.v === 9, im?.ad_revenue);
  ok('匯入的數字不會混進網站自己量的', strip(st) === strip(baseline) && !st.kinds.ad_impressions, st.kinds.view.total);
  await imp({ source: 'adnet', rows: [{ day: '2026-03-09', kind: 'ad_impressions', dim: 'slot', key: 'home-top', n: 1200 }] });
  im = (await report('?range=7')).data.imported.adnet;
  ok('同一天、同一種、同一個版位再匯入一次：蓋掉，不會加起來', im.ad_impressions.total.n === 1700, im.ad_impressions.total);
  await imp({ source: 'adnet', replace: true, rows: [{ day: '2026-03-09', kind: 'ad_impressions', dim: 'slot', key: 'home-top', n: 800 }] });
  im = (await report('?range=7')).data.imported.adnet;
  ok('replace：先把那一天這個來源的數字全部刪掉再放（watch-side 不見了）', im.ad_impressions.total.n === 800 && im.ad_impressions.by.slot.length === 1, im.ad_impressions);
  await imp({ source: 'adnet', rows: [{ day: '2026-03-09', kind: 'ad_impressions', n: 5000 }] });
  im = (await report('?range=7')).data.imported.adnet;
  ok('那一天有給總數（dim 是 all）：用總數，不用各版位加起來', im.ad_impressions.total.n === 5000, im.ad_impressions.total);
  ok('刪掉匯入：要給來源', (await call(boss, 'DELETE', '/api/admin/stats/import', {})).status === 400);
  r = await call(boss, 'DELETE', '/api/admin/stats/import', { source: 'adnet', from: '2026-03-01', to: '2026-03-01' });
  ok('刪掉某個來源某幾天的：只刪那幾天', r.status === 200 && r.data.removed === 1 && (await rows("SELECT COUNT(*) AS c FROM stat_daily WHERE src = 'adnet'"))[0].c === 3, r.data);
  r = await call(boss, 'DELETE', '/api/admin/stats/import?source=adnet');
  ok('刪掉某個來源全部的', r.status === 200 && (await rows("SELECT COUNT(*) AS c FROM stat_daily WHERE src = 'adnet'"))[0].c === 0 && !(await report('?range=7')).data.imported.adnet, r.data);
  ok('網站自己量的（src 空白）沒有被刪到', (await rows("SELECT COUNT(*) AS c FROM stat_daily WHERE src = ''"))[0].c > 0);
  ok('管理端沒有的功能：404', (await call(boss, 'POST', '/api/admin/stats/nothing', {})).status === 404);

  /* ---------- 舊的一件一件紀錄：留 90 天，每天的總數一直留著 ---------- */
  now = Date.parse('2026-03-10T01:59:00Z') + (KEEP_DAYS + 5) * 864e5;
  await seen({ k: 'view', p: 'home' }, { ip: '10.0.0.20' });
  r = await report('?range=7');
  ok(`過了 ${KEEP_DAYS + 5} 天：3/8 到 3/10 的一件一件紀錄刪掉了`, (await count("day <= '2026-03-10'")) === 0, await count("day <= '2026-03-10'"));
  r = await report('?from=2026-03-08&to=2026-03-10');
  ok('那幾天的總數還在，數字和以前一樣', r.status === 200 && r.data.kinds.view.total.n === 10 && r.data.kinds.watch.total.v === 2100, r.data.kinds.view?.total);
  const salts = (await rows("SELECT key FROM meta WHERE key LIKE 'stats_salt:%'")).map((x) => x.key);
  ok('用過的鹽刪掉了，只留今天（與昨天）的', salts.length >= 1 && salts.length <= 2 && salts.every((k) => k >= 'stats_salt:' + new Date(now - 2 * 864e5).toISOString().slice(0, 10)), salts);
} catch (err) {
  ok('執行時沒有出錯', false, err.stack);
}
console.log(bad_ ? `流量統計後台：${bad_} 項沒過（共 ${ok_ + bad_} 項）` : `流量統計後台：全部通過（${ok_} 項）`);
process.exit(bad_ ? 1 : 0);
