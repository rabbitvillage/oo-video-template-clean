// 廣告版位的後台檢查（母版-FR-007）：誰能改、欄位怎麼檢查、只收靜態圖片、圖片的網址與快取、換圖時舊的刪掉、
// 片庫清單只帶「現在正在顯示」的（開關、有圖、起訖日期照流量統計的時區）、沒有 R2 時整個沒有。
// 用法：node tests/spots-api.mjs
// 不連真的 PikPak，也不連 Cloudflare：假的 WebDAV（只接受 127.0.0.1）與模擬的 R2 儲存桶（tools/r2-local.mjs），資料庫與儲存桶都放在暫時的資料夾。
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { openBucket } from '../tools/r2-local.mjs';

let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

/* ---------- 假的 PikPak：一個空的影片資料夾（這份檢查只管廣告） ---------- */
const server = http.createServer((req, res) => {
  const path = decodeURIComponent(req.url);
  if (req.method === 'PROPFIND' && (path === '/Video/' || path === '/Video')) {
    res.writeHead(207, { 'content-type': 'application/xml' }).end('<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/Video/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop></d:propstat></d:response></d:multistatus>');
    return;
  }
  res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;

const tmp = mkdtempSync(join(tmpdir(), 'oo-spots-'));
const local = await openBucket(join(tmp, 'bucket'));
const keys = async () => (await local.bucket.list({ prefix: 'spots/' })).objects.map((o) => o.key).sort();
const adminHash = await hashPassword('管理密碼', 1000);
// 時間由檢查控制：2026-11-22 23:30（台北）＝ 15:30 UTC。台北過了午夜就是隔天
let now = Date.parse('2026-11-22T15:30:00Z');
const cfgOf = (db, media) => ({ origin, auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', db, adminHash, passwordRounds: 1000, media, clock: () => now });
const app = createApp(cfgOf(openD1(join(tmp, 'test.sqlite')), local.bucket));

const jar = () => ({ cookies: {} });
const guest = jar(), boss = jar();
const call = async (who, method, path, body, extra = {}, on = app) => {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const raw = body instanceof Uint8Array;
  const headers = { cookie, ...(method !== 'GET' && method !== 'HEAD' ? { 'content-type': raw ? 'image/png' : 'application/json' } : {}), ...extra };
  const r = await on(new Request('https://site.example' + path, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : raw ? body : JSON.stringify(body ?? {}) }));
  if (!r) return { status: null };
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
  return { status: r.status, headers: r.headers, bytes, text, data };
};
const catalogOf = async (who, on = app) => JSON.parse((await call(who, 'GET', '/api/catalog.js', undefined, {}, on)).text.replace(/^window\.OO_CATALOG = /, '').replace(/;\s*$/, ''));
const spotIn = (data, slot) => (data.spots || []).find((s) => s.slot === slot);

/* ---------- 當場做幾種圖片（只要檔案開頭對、長度夠，內容是雜訊） ---------- */
const noise = (n, seed) => new Uint8Array(n).map((_, i) => (i * 31 + seed) % 251);
const chunk = (type, len) => { const b = new Uint8Array(12 + len); b.set([len >>> 24, (len >> 16) & 255, (len >> 8) & 255, len & 255]); b.set([...type].map((c) => c.charCodeAt(0)), 4); return b; };
const cat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };
const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = (seed) => cat(PNG_SIG, chunk('IHDR', 13), chunk('IDAT', 3000), noise(200, seed), chunk('IEND', 0));
const apng = () => cat(PNG_SIG, chunk('IHDR', 13), chunk('acTL', 8), chunk('IDAT', 3000), chunk('IEND', 0));
const jpeg = (seed) => { const b = noise(4000, seed); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
const webp = (anim) => { const b = noise(4000, 3); b.set([...'RIFF'].map((c) => c.charCodeAt(0)), 0); b.set([...'WEBPVP8X'].map((c) => c.charCodeAt(0)), 8); b[20] = anim ? 0x02 : 0x00; return b; };
const gif = () => { const b = noise(4000, 4); b.set([...'GIF89a'].map((c) => c.charCodeAt(0))); return b; };
const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));

try {
  /* ---------- 一開始：什麼都沒有 ---------- */
  let c = await catalogOf(guest);
  ok('一開始片庫清單的 spots 是空的', c.spots && Object.keys(c.spots).length === 0, c.spots);
  await call(boss, 'POST', '/api/admin/login', { password: '管理密碼' });
  let r = await call(boss, 'GET', '/api/admin/state');
  ok('管理端拿得到四個版位，照固定順序', JSON.stringify((r.data.spots || []).map((s) => s.slot)) === JSON.stringify(['home-top', 'home-feed', 'watch-top', 'watch-feed']), r.data.spots);
  ok('四個版位一開始都關著、沒有圖（狀態 nopic）', r.data.spots.every((s) => s.on === false && !s.main && s.state === 'nopic'), r.data.spots);
  ok('版位分兩種：橫幅（wide）與贊助卡片（card）', JSON.stringify(r.data.spots.map((s) => s.kind)) === JSON.stringify(['wide', 'card', 'wide', 'card']));

  /* ---------- 誰能改、格式 ---------- */
  r = await call(guest, 'PUT', '/api/admin/spots/home-top', { on: true });
  ok('沒登入不能改（401）', r.status === 401, r.status);
  r = await call(guest, 'PUT', '/api/admin/spots/home-top/pic', png(1));
  ok('沒登入不能放圖（401）', r.status === 401, r.status);
  r = await call(boss, 'PUT', '/api/admin/spots/home-top', { on: true }, { 'content-type': 'text/plain' });
  ok('改設定一定要是 JSON（別的網站偷送的一般表單擋下，415）', r.status === 415, r.status);
  r = await call(boss, 'PUT', '/api/admin/spots/nowhere-here', { on: true });
  ok('沒有這個版位（404）', r.status === 404, r.status);
  for (const [href, why] of [['javascript:alert(1)', 'javascript:'], ['ftp://example.com/x', 'ftp://'], ['example.com', '沒有 https://'], ['https://' + 'x'.repeat(500) + '.com', '超過 500 個字']]) {
    r = await call(boss, 'PUT', '/api/admin/spots/home-top', { href });
    ok(`連結不收「${why}」（400）`, r.status === 400 && /網址/.test(r.data.error), [r.status, r.data]);
  }
  r = await call(boss, 'PUT', '/api/admin/spots/home-top', { from: '2026-13-01' });
  ok('日期格式不對（400）', r.status === 400, r.status);
  r = await call(boss, 'PUT', '/api/admin/spots/home-top', { from: '2026-02-30' });
  ok('不存在的日期（2 月 30 日）不收', r.status === 400, r.status);
  r = await call(boss, 'PUT', '/api/admin/spots/home-top', { from: '2026-12-10', to: '2026-12-01' });
  ok('結束日期早於開始日期（400）', r.status === 400 && /結束/.test(r.data.error), r.data);

  r = await call(boss, 'PUT', '/api/admin/spots/home-top', { on: true, href: 'https://example.com/landing?x=1', name: '  測試廣告商  ', title: '橫幅沒有標題' });
  let s = spotIn(r.data, 'home-top');
  ok('改設定成功，回傳最新的全部資料', r.status === 200 && s && s.on === true && s.href === 'https://example.com/landing?x=1', s);
  ok('名稱去掉前後空白', s.name === '測試廣告商', s.name);
  ok('橫幅不存標題（只有贊助卡片有）', s.title === '', s.title);
  ok('開著但還沒有圖：狀態是 nopic', s.state === 'nopic', s.state);
  c = await catalogOf(guest);
  ok('還沒有圖：片庫清單不帶這個版位', !c.spots['home-top'], c.spots);

  /* ---------- 放圖：只收靜態的 PNG、JPEG、WebP、AVIF ---------- */
  const U = '/api/admin/spots/home-top/pic';
  r = await call(boss, 'PUT', U, gif(), { 'content-type': 'image/gif' });
  ok('GIF 不收（415）', r.status === 415, r.status);
  r = await call(boss, 'PUT', U, jpeg(1), { 'content-type': 'image/png' });
  ok('說是 PNG、內容卻是 JPEG：不收（400）', r.status === 400, r.status);
  r = await call(boss, 'PUT', U, new TextEncoder().encode('<svg onload="alert(1)"></svg>'.repeat(20)), { 'content-type': 'image/png' });
  ok('不是圖片的內容不收（400）', r.status === 400, r.status);
  r = await call(boss, 'PUT', U, apng());
  ok('會動的 PNG（APNG）不收', r.status === 400 && /會動/.test(r.data.error), r.data);
  r = await call(boss, 'PUT', U, webp(true), { 'content-type': 'image/webp' });
  ok('會動的 WebP 不收', r.status === 400 && /會動/.test(r.data.error), r.data);
  r = await call(boss, 'PUT', U, (() => { const b = new Uint8Array(3 * 1024 * 1024 + 1); b.set(png(1).subarray(0, 60)); return b; })());
  ok('超過 3 MB 不收（413）', r.status === 413, r.status);
  ok('不收的圖都沒有留在儲存桶裡', (await keys()).length === 0, await keys());

  const pic1 = png(1);
  r = await call(boss, 'PUT', U, pic1);
  s = spotIn(r.data, 'home-top');
  ok('靜態 PNG 收下，狀態變成正在顯示（live）', r.status === 200 && s.state === 'live' && /^home-top-[0-9a-z]+\.png$/.test(s.main), s);
  ok('圖片網址是 /pic/檔名', s.mainUrl === '/pic/' + s.main, s.mainUrl);
  ok('「哪一則」是檔名去掉副檔名，流量統計認得（小寫英數與 -，40 字以內）', s.item === s.main.replace('.png', '') && /^[0-9a-z][0-9a-z_-]{0,39}$/.test(s.item), s.item);
  ok('儲存桶裡多一張，放在 spots/ 底下', JSON.stringify(await keys()) === JSON.stringify(['spots/' + s.main]), await keys());
  const first = s;

  c = await catalogOf(guest);
  let p = c.spots['home-top'];
  ok('訪客的片庫清單帶著首頁橫幅', !!p && p.img === first.mainUrl && p.href === 'https://example.com/landing?x=1' && p.name === '測試廣告商' && p.item === first.item, p);
  ok('沒有手機圖時 phone 是 null', p.phone === null, p.phone);
  ok('片庫清單不帶開關、日期、檔名這些管理用的欄位', !('on' in p) && !('from' in p) && !('main' in p), Object.keys(p));

  /* ---------- 送圖給瀏覽器 ---------- */
  r = await call(guest, 'GET', first.mainUrl);
  ok('訪客拿得到廣告圖（200），內容和放的一樣', r.status === 200 && same(r.bytes, pic1), r.status);
  ok('標明是 PNG、不准瀏覽器猜類型、可以記一年', r.headers.get('content-type') === 'image/png' && r.headers.get('x-content-type-options') === 'nosniff' && /immutable/.test(r.headers.get('cache-control')), [...r.headers]);
  r = await call(guest, 'HEAD', first.mainUrl);
  ok('HEAD 也可以，帶著大小', r.status === 200 && r.headers.get('content-length') === String(pic1.length), [r.status, r.headers.get('content-length')]);
  for (const bad of ['/pic/home-top-zzzzzz.png', '/pic/..%2Fframes%2Fx.jpg', '/pic/home-top-abc.gif', '/pic/other-thing-abcd.png', '/pic/' + first.main.replace('.png', '.webp')]) {
    r = await call(guest, 'GET', bad);
    ok(`不存在或不合規定的名字一律 404：${bad}`, r.status === 404, r.status);
  }
  r = await call(guest, 'POST', first.mainUrl, {});
  ok('圖片網址只能讀（POST 是 405）', r.status === 405, r.status);

  /* ---------- 手機圖、贊助卡片 ---------- */
  const phone1 = jpeg(2);
  r = await call(boss, 'PUT', U + '?k=phone', phone1, { 'content-type': 'image/jpeg' });
  s = spotIn(r.data, 'home-top');
  ok('橫幅可以另外放一張手機圖（JPEG）', r.status === 200 && /\.jpg$/.test(s.phone) && s.phoneUrl === '/pic/' + s.phone, s);
  c = await catalogOf(guest);
  ok('片庫清單帶著手機圖', c.spots['home-top'].phone === s.phoneUrl, c.spots['home-top']);
  r = await call(boss, 'PUT', '/api/admin/spots/home-feed/pic?k=phone', png(3));
  ok('贊助卡片沒有手機圖（404）', r.status === 404, r.status);
  r = await call(boss, 'PUT', '/api/admin/spots/home-feed/pic?k=nope', png(3));
  ok('沒有這一張圖的種類（404）', r.status === 404, r.status);
  r = await call(boss, 'PUT', '/api/admin/spots/home-feed', { on: true, title: '　冬季限定的一杯　', name: 'OO 咖啡', href: 'https://example.com/coffee' });
  r = await call(boss, 'PUT', '/api/admin/spots/home-feed/pic', webp(false), { 'content-type': 'image/webp' });
  s = spotIn(r.data, 'home-feed');
  ok('贊助卡片：靜態 WebP 收下，標題去掉前後空白', r.status === 200 && s.state === 'live' && s.title === '冬季限定的一杯' && /\.webp$/.test(s.main), s);
  c = await catalogOf(guest);
  ok('片庫清單的贊助卡片帶標題，沒有手機圖', c.spots['home-feed'] && c.spots['home-feed'].title === '冬季限定的一杯' && c.spots['home-feed'].phone === null, c.spots['home-feed']);

  /* ---------- 換一張：新名字、舊的刪掉 ---------- */
  const pic2 = png(9);
  r = await call(boss, 'PUT', U, pic2);
  s = spotIn(r.data, 'home-top');
  ok('換一張主圖：換一個新的名字（網址不同，瀏覽器不會用到舊的）', s.main !== first.main && s.state === 'live', [first.main, s.main]);
  ok('換了主圖就是新的一則（item 也變了）', s.item !== first.item, [first.item, s.item]);
  ok('舊的那一張從儲存桶刪掉了', !(await keys()).includes('spots/' + first.main) && (await keys()).includes('spots/' + s.main), await keys());
  r = await call(guest, 'GET', first.mainUrl);
  ok('舊的網址 404', r.status === 404, r.status);
  ok('手機圖沒有被換掉', (await keys()).includes('spots/' + s.phone), await keys());

  /* ---------- 起訖日期：照流量統計的時區（預設台北）算「今天」 ---------- */
  // 現在是台北 11 月 22 日 23:30
  r = await call(boss, 'PUT', '/api/admin/spots/home-top', { from: '2026-11-23', to: '' });
  ok('開始日期是明天：還沒開始（later），片庫清單不帶', spotIn(r.data, 'home-top').state === 'later' && !(await catalogOf(guest)).spots['home-top'], spotIn(r.data, 'home-top').state);
  now = Date.parse('2026-11-22T16:30:00Z');   // 台北 11 月 23 日 00:30（UTC 還是 22 日）
  ok('過了台北的午夜就開始顯示（UTC 還是前一天也一樣）', !!(await catalogOf(guest)).spots['home-top']);
  r = await call(boss, 'PUT', '/api/admin/spots/home-top', { from: '', to: '2026-11-22' });
  ok('結束日期是昨天：已經結束（ended），片庫清單不帶', spotIn(r.data, 'home-top').state === 'ended' && !(await catalogOf(guest)).spots['home-top'], spotIn(r.data, 'home-top').state);
  r = await call(boss, 'PUT', '/api/admin/spots/home-top', { from: '2026-11-23', to: '2026-11-23' });
  ok('開始和結束都是今天：今天整天都顯示', spotIn(r.data, 'home-top').state === 'live' && !!(await catalogOf(guest)).spots['home-top']);
  r = await call(boss, 'PUT', '/api/admin/stats/settings', { tz: 'UTC' });
  r = await call(boss, 'GET', '/api/admin/state');
  ok('流量統計的時區改成 UTC：今天變回 11 月 22 日，這則還沒開始', spotIn(r.data, 'home-top').state === 'later', spotIn(r.data, 'home-top').state);
  await call(boss, 'PUT', '/api/admin/stats/settings', { tz: 'Asia/Taipei' });
  r = await call(boss, 'PUT', '/api/admin/spots/home-top', { from: '', to: '' });
  ok('日期清空：不限日期', spotIn(r.data, 'home-top').state === 'live', spotIn(r.data, 'home-top'));

  /* ---------- 關掉、移除 ---------- */
  r = await call(boss, 'PUT', '/api/admin/spots/home-top', { on: false });
  ok('關掉：狀態 off，片庫清單不帶，圖片留著', spotIn(r.data, 'home-top').state === 'off' && !(await catalogOf(guest)).spots['home-top'] && !!spotIn(r.data, 'home-top').main);
  r = await call(boss, 'PUT', '/api/admin/spots/home-top', { on: true });
  const phoneFile = spotIn(r.data, 'home-top').phone;
  r = await call(boss, 'DELETE', U + '?k=phone');
  s = spotIn(r.data, 'home-top');
  ok('移除手機圖：桌機那張照常顯示，手機也改用它', r.status === 200 && !s.phone && s.state === 'live' && (await catalogOf(guest)).spots['home-top'].phone === null, s);
  ok('手機圖從儲存桶刪掉了', !(await keys()).includes('spots/' + phoneFile), await keys());
  const mainFile = s.main;
  r = await call(boss, 'DELETE', U);
  s = spotIn(r.data, 'home-top');
  ok('移除主圖：版位一起關掉、狀態 nopic、片庫清單不帶', s.on === false && !s.main && s.state === 'nopic' && !(await catalogOf(guest)).spots['home-top'], s);
  ok('主圖從儲存桶刪掉了，連結與名稱留著', !(await keys()).includes('spots/' + mainFile) && s.href === 'https://example.com/landing?x=1' && s.name === '測試廣告商', [await keys(), s]);
  r = await call(boss, 'PUT', U, png(5));
  ok('移除後再放一張：要自己再打開才會出現（不會悄悄上線）', spotIn(r.data, 'home-top').state === 'off', spotIn(r.data, 'home-top').state);

  /* ---------- 流量統計收得下廣告的事件 ---------- */
  const item = spotIn((await call(boss, 'GET', '/api/admin/state')).data, 'home-feed').item;
  r = await call(guest, 'POST', '/api/seen', { k: 'ad_view', p: 'home', i: item, s: 'home-feed' }, { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36', origin: 'https://site.example', 'sec-fetch-site': 'same-origin' });
  ok('網站送來的「廣告出現在畫面上」收得下（版位與哪一則都合規定）', r.status >= 200 && r.status < 300, [r.status, r.text]);

  /* ---------- 沒有接上 R2：整個沒有廣告 ---------- */
  const bare = createApp(cfgOf(openD1(join(tmp, 'bare.sqlite')), null));
  const boss2 = jar();
  await call(boss2, 'POST', '/api/admin/login', { password: '管理密碼' }, {}, bare);
  r = await call(boss2, 'GET', '/api/admin/state', undefined, {}, bare);
  ok('沒有 R2：管理端的 spots 是 null', r.data.spots === null, r.data.spots);
  r = await call(boss2, 'PUT', '/api/admin/spots/home-top', { on: true }, {}, bare);
  ok('沒有 R2：改廣告回 503，說明原因', r.status === 503 && /R2/.test(r.data.error), [r.status, r.data]);
  c = await catalogOf(guest, bare);
  ok('沒有 R2：片庫清單的 spots 是空的', c.spots && Object.keys(c.spots).length === 0, c.spots);
  r = await call(guest, 'GET', '/pic/home-top-abcdef.png', undefined, {}, bare);
  ok('沒有 R2：圖片網址 404', r.status === 404, r.status);
} finally {
  server.close();
  await local.close?.();
}
console.log(`\n廣告版位後台：${ok_} 項通過，${bad_} 項沒過`);
process.exit(bad_ ? 1 : 0);
