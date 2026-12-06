// 第一幀縮圖的後台檢查（FR-047）：誰能存、只收 JPEG、自己放的縮圖優先、網址與快取、換一張時舊的刪掉、搬檔接得上、移除影片連圖一起刪、沒有 R2 時不壞
// 用法：node tests/frames-api.mjs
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

/* ---------- 假的 PikPak：一部作品兩集，第 1 集有自己的縮圖，第 2 集沒有 ---------- */
const enc = new TextEncoder();
const FILES = {
  '/': null,
  '/Video/': null,
  '/Video/作品甲/': null,
  '/Video/作品甲/作品甲_S01_E01.mp4': enc.encode('video-1'),
  '/Video/作品甲/作品甲_S01_E01_Thumbnail.webp': enc.encode('thumb-1'),
  '/Video/作品甲/作品甲_S01_E02.mp4': enc.encode('video-2'),
  '/Video/作品甲/banner.jpg': enc.encode('banner'),
};
const esc = (p) => p.split('/').map(encodeURIComponent).join('/');
const server = http.createServer((req, res) => {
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
  res.writeHead(200, { 'content-length': body.length }).end(req.method === 'HEAD' ? undefined : Buffer.from(body));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;

const tmp = mkdtempSync(join(tmpdir(), 'oo-frames-'));
const local = await openBucket(join(tmp, 'bucket'));
const frameKeys = async () => (await local.bucket.list({ prefix: 'frames/' })).objects.map((o) => o.key);
const adminHash = await hashPassword('管理密碼', 1000);
const cfgOf = (db, media) => ({ origin, auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', db, adminHash, passwordRounds: 1000, media });
const app = createApp(cfgOf(openD1(join(tmp, 'test.sqlite')), local.bucket));

const jar = () => ({ cookies: {} });
const guest = jar(), amy = jar(), boss = jar();
const call = async (who, method, path, body, extra = {}, on = app) => {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const raw = body instanceof Uint8Array;
  const headers = { cookie, ...(method !== 'GET' && method !== 'HEAD' ? { 'content-type': raw ? 'image/jpeg' : 'application/json' } : {}), ...extra };
  const r = await on(new Request('https://site.example' + path, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : raw ? body : JSON.stringify(body ?? {}) }));
  if (!r) return { status: null };
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
  return { status: r.status, headers: r.headers, bytes, text, data };
};
const catalogOf = async (who, on = app) => JSON.parse((await call(who, 'GET', '/api/catalog.js', undefined, {}, on)).text.replace(/^window\.OO_CATALOG = /, '').replace(/;\s*$/, ''));
const jpeg = (seed) => { const b = new Uint8Array(4000).map((_, i) => (i * 13 + seed) % 251); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));

try {
  let c = await catalogOf(guest);
  // 第一次啟動時 PikPak 裡的影片自動上架，但還沒有系列，所以用「有沒有自己的縮圖」分出第 1、2 集
  const e1 = c.videos.find((v) => v.thumb), e2 = c.videos.find((v) => !v.thumb);
  ok('一開始：兩集都在網站上', c.videos.length === 2 && !!e1 && !!e2, c.videos.map((v) => v.thumb));
  ok('一開始：第 1 集用自己放的縮圖，第 2 集沒有縮圖', /^\/art\//.test(e1.thumb) && !e2.thumb, { e1: e1.thumb, e2: e2.thumb });

  /* ---------- 把關 ---------- */
  const url2 = `/api/admin/videos/${e2.id}/frame`;
  let r = await call(guest, 'PUT', url2, jpeg(1));
  ok('訪客存第一幀：被擋（401）', r.status === 401, r.status);
  await call(amy, 'POST', '/api/auth/register', { email: 'amy@example.com', name: '小甲', password: 'password123' });
  r = await call(amy, 'PUT', url2, jpeg(1));
  ok('一般會員存第一幀：被擋（401）', r.status === 401, r.status);
  await call(boss, 'POST', '/api/admin/login', { password: '管理密碼' });
  r = await call(boss, 'PUT', url2, jpeg(1), { 'content-type': 'text/plain' });
  ok('管理員、但沒有標明是 JPEG（別的網站用表單偷送長這樣）：被擋（415）', r.status === 415, r.status);
  r = await call(boss, 'PUT', url2, jpeg(1), { 'content-type': 'image/png' });
  ok('管理員、標成別種圖片：被擋（415）', r.status === 415, r.status);
  r = await call(boss, 'PUT', url2, enc.encode('<html><script>alert(1)</script></html>'.repeat(10)));
  ok('管理員、標成 JPEG 但內容不是：被擋（400）', r.status === 400, r.status);
  r = await call(boss, 'PUT', url2, (() => { const b = new Uint8Array(2 * 1024 * 1024 + 1); b.set([0xff, 0xd8, 0xff]); return b; })());
  ok('管理員、超過 2 MB：被擋（413）', r.status === 413, r.status);
  r = await call(boss, 'PUT', '/api/admin/videos/0123456789ab/frame', jpeg(1));
  ok('管理員、沒有這支影片：404', r.status === 404, r.status);
  ok('被擋下的請求，儲存桶裡什麼都沒有多', (await frameKeys()).length === 0, await frameKeys());

  /* ---------- 存一張 ---------- */
  const pic1 = jpeg(1);
  r = await call(boss, 'PUT', url2, pic1);
  ok('管理員存第 2 集的第一幀：成功，回傳網址 /frame/影片代號-版本.jpg', r.status === 200 && new RegExp(`^/frame/${e2.id}-[0-9a-z]+\\.jpg$`).test(r.data.thumb), r);
  const first = r.data.thumb;
  ok('儲存桶裡多了一張，放在 frames/ 底下（不在片庫 lib/ 底下）', (await frameKeys()).length === 1 && (await local.bucket.list({ prefix: 'lib/' })).objects.length === 0, await frameKeys());
  c = await catalogOf(guest);
  // 這時第 2 集還不屬於任何作品，資料夾裡又有橫幅：網站的卡片用橫幅，不用第一幀（FR-052：第一幀只在什麼圖都沒有時才用）
  let w2 = c.videos.find((v) => v.id === e2.id);
  ok('網站：第 2 集還不屬於任何作品、有橫幅：卡片用橫幅，不用第一幀（FR-052）', w2.thumb === null && /^\/art\//.test(w2.banner || ''), { thumb: w2.thumb, banner: w2.banner });
  // 把第 2 集歸進一部作品：作品裡的各集照舊用第一幀（每一集的畫面不同，比共用的橫幅好認）
  const made = await call(boss, 'POST', '/api/admin/series', { name: '作品甲' });
  const sid = (made.data.series || []).find((x) => x.name === '作品甲')?.id;
  const put = await call(boss, 'PATCH', `/api/admin/videos/${e2.id}`, { form: 'episode', seriesId: sid });
  c = await catalogOf(guest);
  w2 = c.videos.find((v) => v.id === e2.id);
  ok('網站：第 2 集歸進作品之後，縮圖換成這一張第一幀', !!sid && put.status === 200 && w2.series === sid && w2.thumb === first, { sid, status: put.status, series: w2.series, thumb: w2.thumb });
  ok('網站：第 1 集仍然用自己放的縮圖', c.videos.find((v) => v.id === e1.id).thumb === e1.thumb);
  ok('網站的片庫清單不帶 frame 這一欄（只給管理端）', !c.videos.some((v) => 'frame' in v));

  r = await call(guest, 'GET', first);
  ok('訪客拿得到這張圖（卡片要用），內容一模一樣', r.status === 200 && same(r.bytes, pic1), r.status);
  ok('送出時：image/jpeg、不准瀏覽器猜類型、可以長期記住', r.headers.get('content-type') === 'image/jpeg' && r.headers.get('x-content-type-options') === 'nosniff' && /immutable/.test(r.headers.get('cache-control')), Object.fromEntries(r.headers));
  r = await call(guest, 'HEAD', first);
  ok('HEAD：200，帶大小，沒有內容', r.status === 200 && r.headers.get('content-length') === String(pic1.length) && r.bytes.length === 0, r.status);
  r = await call(guest, 'POST', first, {});
  ok('用 POST 拿圖：405', r.status === 405, r.status);
  for (const p of ['/frame/nope.jpg', `/frame/${e2.id}-zzzzzz.jpg`, '/frame/..%2Flib%2Fx.jpg', `/frame/${e2.id}.jpg`]) {
    r = await call(guest, 'GET', p);
    if (r.status !== 404 && r.status !== null) ok('不存在或不合規定的名字：' + p, false, r.status);
  }
  ok('不存在或不合規定的名字：一律拿不到', true);

  let s = (await call(boss, 'GET', '/api/admin/state')).data;
  ok('管理端：第 2 集的 thumb 與 frame 都是這一張；第 1 集 frame 是空的', s.videos.find((v) => v.id === e2.id).frame === first && s.videos.find((v) => v.id === e2.id).thumb === first && s.videos.find((v) => v.id === e1.id).frame === null);

  /* ---------- 自己放的縮圖永遠優先 ---------- */
  r = await call(boss, 'PUT', `/api/admin/videos/${e1.id}/frame`, jpeg(9));
  c = await catalogOf(guest);
  ok('有自己縮圖的第 1 集就算存了第一幀，網站還是用自己的縮圖', r.status === 200 && c.videos.find((v) => v.id === e1.id).thumb === e1.thumb, c.videos.find((v) => v.id === e1.id).thumb);

  /* ---------- 再截一次：新的名字，舊的刪掉 ---------- */
  const pic2 = jpeg(2);
  r = await call(boss, 'PUT', url2, pic2);
  const second = r.data.thumb;
  ok('再存一次：換一個新網址', r.status === 200 && second !== first, { first, second });
  ok('舊的那一張從儲存桶刪掉了，舊網址 404', (await call(guest, 'GET', first)).status === 404 && (await frameKeys()).length === 2, await frameKeys());
  ok('新網址拿到新的那一張', same((await call(guest, 'GET', second)).bytes, pic2));

  /* ---------- 在 PikPak 裡搬檔：影片代號變了，第一幀跟著走 ---------- */
  FILES['/Video/作品甲/新資料夾/'] = null;
  FILES['/Video/作品甲/新資料夾/作品甲_S01_E02.mp4'] = FILES['/Video/作品甲/作品甲_S01_E02.mp4'];
  delete FILES['/Video/作品甲/作品甲_S01_E02.mp4'];
  s = (await call(boss, 'GET', '/api/admin/state?rescan')).data;
  const moved = s.videos.find((v) => v.path && v.path.includes(encodeURIComponent('新資料夾')));
  ok('搬檔之後：新代號的那一支還是用同一張第一幀', !!moved && moved.id !== e2.id && moved.thumb === second, moved && { id: moved.id, thumb: moved.thumb });

  /* ---------- 從清單移除：第一幀一起刪 ---------- */
  delete FILES['/Video/作品甲/新資料夾/作品甲_S01_E02.mp4'];
  s = (await call(boss, 'GET', '/api/admin/state?rescan')).data;
  const gone = s.videos.find((v) => v.id === moved.id);
  ok('檔案不見之後，管理端標成找不到', gone && gone.missing, gone);
  r = await call(boss, 'DELETE', `/api/admin/videos/${moved.id}`);
  ok('從清單移除：成功，它的第一幀也從儲存桶刪掉', r.status === 200 && (await call(guest, 'GET', second)).status === 404 && (await frameKeys()).length === 1, { status: r.status, keys: await frameKeys() });

  /* ---------- 沒有 R2 的網站 ---------- */
  FILES['/Video/作品甲/作品甲_S01_E02.mp4'] = enc.encode('video-2');   // 把第 2 集放回去
  const bare = createApp(cfgOf(openD1(join(tmp, 'bare.sqlite')), null));
  const boss2 = jar();
  await call(boss2, 'POST', '/api/admin/login', { password: '管理密碼' }, {}, bare);
  const c2 = await catalogOf(guest, bare);
  const b2 = c2.videos.find((v) => !v.thumb);
  r = await call(boss2, 'PUT', `/api/admin/videos/${b2.id}/frame`, jpeg(3), {}, bare);
  ok('沒有接上 R2：存第一幀回 503（管理端據此停止截圖），不會壞', r.status === 503, r.status);
  r = await call(guest, 'GET', first, undefined, {}, bare);
  ok('沒有接上 R2：/frame/ 一律 404', r.status === 404, r.status);
  ok('沒有接上 R2：沒有縮圖的影片照舊沒有縮圖（用橫幅）', (await catalogOf(guest, bare)).videos.find((v) => v.id === b2.id).thumb === null);
} catch (e) {
  bad_++;
  console.log('✗ 檢查中途出錯：', e);
} finally {
  server.close();
  await local.close?.();
}
console.log(`\n第一幀縮圖後台：${ok_} 項通過，${bad_} 項沒過`);
process.exit(bad_ ? 1 : 0);
