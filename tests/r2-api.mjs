// R2 影片的後台檢查（FR-041）：獨立的上片管線（上傳、同步、登記成草稿）、來源標籤、一律由後台送片、和 PikPak 那一條線互不影響
// 用法：node tests/r2-api.mjs
// 不連真的 PikPak，也不連 Cloudflare：在這台電腦開一個假的 WebDAV（只接受 127.0.0.1）與模擬的 R2 儲存桶（tools/r2-local.mjs），
// 資料庫與儲存桶都放在暫時的資料夾。不需要先開任何伺服器。
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { keyFor, keyOf, PART_BYTES } from '../backend/r2.js';
import { openBucket } from '../tools/r2-local.mjs';

let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const thrown = (fn) => { try { fn(); return null; } catch (e) { return e; } };
const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));

/* ---------- 檔名的規矩 ---------- */
ok('檔名：作品資料夾/檔名 → lib/作品資料夾/檔名', keyFor('作品乙/作品乙_S01_E01.mp4') === 'lib/作品乙/作品乙_S01_E01.mp4');
ok('檔名：圖片、字幕、.nfo 都收；資料夾可以再分一層', ['甲/logo.webp', '甲/a.tc.ass', '甲/tvshow.nfo', '甲/第一季/a.mkv'].every((n) => keyFor(n).startsWith('lib/甲/')));
ok('檔名：沒有放在資料夾裡 → 拒絕', thrown(() => keyFor('a.mp4'))?.status === 400);
ok('檔名：想跳出片庫（..、開頭的斜線、反斜線）→ 拒絕', ['../a.mp4', '甲/../a.mp4', '/甲/a.mp4', '甲\\a.mp4', '甲//a.mp4'].every((n) => thrown(() => keyFor(n))?.status === 400));
ok('檔名：不是影片、圖片、字幕、.nfo → 拒絕', ['甲/a.exe', '甲/a.html', '甲/a.js', '甲/a'].every((n) => thrown(() => keyFor(n))?.status === 400));
ok('檔名：日文濁音拆成兩個字的寫法，會統一成同一種', keyFor('パリピ/a.mp4') === keyFor('パリピ/a.mp4'));
ok('位置 ↔ 儲存桶裡的位置：來回一致', keyOf('r2:/' + ['作品 乙', 'a%b#c.mp4'].map(encodeURIComponent).join('/')) === 'lib/作品 乙/a%b#c.mp4');

/* ---------- 假的 PikPak：一部作品、一支影片 ---------- */
const enc = new TextEncoder();
const FILES = {
  '/': null,
  '/Video/': null,
  '/Video/作品甲/': null,
  '/Video/作品甲/作品甲_S01_E01.mp4': enc.encode('pikpak-video-1'),
  '/Video/作品甲/logo.webp': enc.encode('pikpak-logo'),
};
const esc = (p) => p.split('/').map(encodeURIComponent).join('/');
const net = { down: false };   // true：假裝 PikPak 連不上
const server = http.createServer((req, res) => {
  if (net.down) { res.writeHead(503).end(); return; }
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

/* ---------- 模擬的 R2 儲存桶；外面包一層，數後台「列儲存桶」了幾次 ---------- */
const tmp = mkdtempSync(join(tmpdir(), 'oo-r2-'));
const local = await openBucket(join(tmp, 'bucket'));
let lists = 0;
const bucket = {};
for (const name of ['head', 'get', 'put', 'delete', 'createMultipartUpload', 'resumeMultipartUpload']) bucket[name] = (...a) => local.bucket[name](...a);
bucket.list = (...a) => { lists++; return local.bucket.list(...a); };

const adminHash = await hashPassword('管理密碼', 1000);
const cfgOf = (db, media) => ({ origin, auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', allowModeOverride: true, db, adminHash, passwordRounds: 1000, media });
const db = openD1(join(tmp, 'test.sqlite'));
const app = createApp(cfgOf(db, bucket));

const jar = () => ({ cookies: {} });
const guest = jar(), amy = jar(), boss = jar();
// body：物件 = JSON；Uint8Array = 檔案內容。extra：多帶的標頭
const call = async (who, method, path, body, extra = {}, on = app) => {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const raw = body instanceof Uint8Array;
  const headers = { cookie, ...(method !== 'GET' && method !== 'HEAD' ? { 'content-type': raw ? 'application/octet-stream' : 'application/json' } : {}), ...extra };
  const r = await on(new Request('https://site.example' + path, { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : raw ? body : JSON.stringify(body ?? {}) }));
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
  return { status: r.status, headers: r.headers, bytes, text, data };
};
const named = (name) => ({ 'x-oo-name': encodeURIComponent(name) });
const catalogOf = async (who, on = app) => { const r = await call(who, 'GET', '/api/catalog.js', undefined, {}, on); return { raw: r.text, data: JSON.parse(r.text.replace(/^window\.OO_CATALOG = /, '').replace(/;\s*$/, '')) }; };

// 要放進 R2 的檔案
const MB = 1024 * 1024;
const BIG = new Uint8Array(11 * MB + 321).map((_, i) => (i * 7 + (i >> 11)) % 251);   // 第 1 集：11 MB 多一點，分三段傳（5、5、1 MB 多）
const EP2 = enc.encode('r2-video-episode-2');
const LOGO = enc.encode('r2-logo'), BANNER = enc.encode('r2-banner'), THUMB = enc.encode('r2-thumb-1');
const SUB = enc.encode('[Script Info]\nScriptType: v4.00+\n[Events]\nDialogue: 0,0:00:01.00,0:00:03.00,Default,繁體字幕\n');
const EP1 = '作品乙/作品乙_S01_E01.mp4';

try {
  /* ---------- 還沒有 R2 的影片時：和以前一樣 ---------- */
  let c = (await catalogOf(guest)).data;
  ok('一開始：PikPak 的那一支影片自動上架，網站看得到', c.videos.length === 1 && !c.error, { n: c.videos.length, error: c.error });
  const pik = c.videos[0];
  const before = JSON.stringify(c.videos);

  /* ---------- 上片管線的把關 ---------- */
  let r = await call(guest, 'PUT', '/api/admin/r2/file', LOGO, named('作品乙/logo.webp'));
  ok('訪客上傳：被擋（401）', r.status === 401, r.status);
  await call(amy, 'POST', '/api/auth/register', { email: 'amy@example.com', name: '小甲', password: 'password123' });
  r = await call(amy, 'PUT', '/api/admin/r2/file', LOGO, named('作品乙/logo.webp'));
  ok('一般會員上傳：被擋（401）', r.status === 401, r.status);
  r = await call(amy, 'GET', '/api/admin/r2');
  ok('一般會員看儲存桶裡有什麼：被擋（401）', r.status === 401, r.status);
  await call(boss, 'POST', '/api/admin/login', { password: '管理密碼' });
  r = await call(boss, 'PUT', '/api/admin/r2/file', LOGO, { ...named('作品乙/logo.webp'), 'content-type': 'text/plain' });
  ok('管理員、但內容沒有標明是檔案（別的網站偷送的請求長這樣）：被擋（415）', r.status === 415, r.status);
  r = await call(boss, 'PUT', '/api/admin/r2/file', LOGO);
  ok('管理員、沒有帶檔名：被擋（400）', r.status === 400, r.status);
  r = await call(boss, 'PUT', '/api/admin/r2/file', LOGO, named('../logo.webp'));
  ok('管理員、檔名想跳出片庫：被擋（400）', r.status === 400, r.status);
  r = await call(boss, 'PUT', '/api/admin/r2/file', LOGO, named('作品乙/run.exe'));
  ok('管理員、不是影片圖片字幕：被擋（400）', r.status === 400, r.status);
  r = await call(boss, 'PUT', '/api/admin/r2/file', new Uint8Array(PART_BYTES + 1), named('作品乙/too-big.mp4'));
  ok('管理員、一次傳超過一段的大小：被擋（413）', r.status === 413, r.status);
  ok('被擋下的請求，儲存桶裡什麼都沒有多', (await local.bucket.list()).objects.length === 0, (await local.bucket.list()).objects.map((o) => o.key));

  /* ---------- 上傳：小檔案一次傳，大檔案分段 ---------- */
  for (const [name, body] of [['作品乙/logo.webp', LOGO], ['作品乙/banner.jpg', BANNER], ['作品乙/作品乙_S01_E01_Thumbnail.webp', THUMB], ['作品乙/作品乙_S01_E01.tc.ass', SUB], ['作品乙/作品乙_S01_E02.mp4', EP2]]) {
    r = await call(boss, 'PUT', '/api/admin/r2/file', body, named(name));
    if (r.status !== 200 || r.data.size !== body.length) ok('小檔案上傳：' + name, false, { status: r.status, data: r.data });
  }
  ok('小檔案（圖片、字幕、短影片）一次傳完，儲存桶裡有 5 個', (await local.bucket.list()).objects.length === 5, (await local.bucket.list()).objects.map((o) => o.key));

  r = await call(boss, 'POST', '/api/admin/r2/upload', {}, named(EP1));
  const upId = r.data?.id;
  ok('開始分段上傳：拿到這一次上傳的代號', r.status === 200 && typeof upId === 'string' && upId.length >= 8 && r.data.partBytes === PART_BYTES, { status: r.status, data: r.data });
  const parts = [];
  for (let n = 1, off = 0; off < BIG.length; n++, off += 5 * MB) {
    r = await call(boss, 'PUT', `/api/admin/r2/upload/${upId}/${n}`, BIG.slice(off, off + 5 * MB), named(EP1));
    if (r.status === 200) parts.push(r.data); else ok('上傳第 ' + n + ' 段', false, { status: r.status, data: r.data });
  }
  ok('三段都傳上去，各拿到一張憑證', parts.length === 3 && parts.every((p, i) => p.partNumber === i + 1 && p.etag), parts.map((p) => p.partNumber));
  ok('還沒說「傳完了」之前，儲存桶裡沒有這個檔案', !(await local.bucket.head('lib/' + EP1)));
  r = await call(boss, 'POST', `/api/admin/r2/upload/${upId}`, { parts: [] }, named(EP1));
  ok('說傳完了、但沒有交各段的清單：被擋（400）', r.status === 400, r.status);
  r = await call(boss, 'POST', `/api/admin/r2/upload/${upId}`, { parts }, named(EP1));
  ok('說傳完了：R2 把三段接成一個檔案，大小正確', r.status === 200 && r.data.size === BIG.length, { status: r.status, data: r.data });
  ok('接好的檔案內容和原本的一模一樣', same(await (await local.bucket.get('lib/' + EP1)).arrayBuffer(), BIG));

  r = await call(boss, 'POST', '/api/admin/r2/upload', {}, named('作品乙/作品乙_S01_E03.mp4'));
  const dropId = r.data?.id;
  await call(boss, 'PUT', `/api/admin/r2/upload/${dropId}/1`, BIG.slice(0, 5 * MB), named('作品乙/作品乙_S01_E03.mp4'));
  r = await call(boss, 'DELETE', `/api/admin/r2/upload/${dropId}`, {}, named('作品乙/作品乙_S01_E03.mp4'));
  ok('放棄一次分段上傳：接受，儲存桶裡沒有留下那個檔案', r.status === 200 && !(await local.bucket.head('lib/作品乙/作品乙_S01_E03.mp4')), r.status);
  r = await call(boss, 'POST', `/api/admin/r2/upload/${dropId}`, { parts: [{ partNumber: 1, etag: 'x' }] }, named('作品乙/作品乙_S01_E03.mp4'));
  ok('對已經放棄的上傳說「傳完了」：R2 不接受，後台把原因帶回來（502）', r.status === 502 && /R2 沒有接受/.test(r.data?.error || ''), { status: r.status, data: r.data });

  await local.bucket.put('other/不屬於片庫.mp4', enc.encode('x'));   // 儲存桶裡片庫以外的東西（以後別的用途）
  r = await call(boss, 'GET', '/api/admin/r2');
  ok('列出儲存桶：6 個檔案的名字與大小；片庫以外的東西不列', r.status === 200 && r.data.files.length === 6 && r.data.files.find((f) => f.name === EP1)?.size === BIG.length && !r.text.includes('不屬於片庫'), r.data);

  /* ---------- 同步之前：片庫完全沒變 ---------- */
  let s = (await call(boss, 'GET', '/api/admin/state')).data;
  ok('還沒同步：管理端看不到 R2 的影片，「從 PikPak 匯入」那一頁也沒有多東西', !s.videos.some((v) => v.source === 'r2') && s.videos.filter((v) => v.status === 'new').length === 0, s.videos.map((v) => [v.source, v.status]));
  ok('還沒同步：網站的片庫清單和上傳前一模一樣', JSON.stringify((await catalogOf(guest)).data.videos) === before);
  ok('管理端的來源狀態：R2 已接上、0 支影片；PikPak 1 支', s.source.r2 && s.source.r2.files === 0 && s.source.files === 1, s.source);

  /* ---------- 同步：直接登記成草稿，帶著來源標籤 ---------- */
  r = await call(boss, 'POST', '/api/admin/r2/sync', {});
  s = r.data;
  const mine = s.videos.filter((v) => v.source === 'r2').sort((a, b) => a.episode - b.episode);
  ok('同步：回報儲存桶裡 6 個檔案、2 支影片、這次新登記 2 支', r.status === 200 && s.r2.objects === 6 && s.r2.videos === 2 && s.r2.added === 2 && s.r2.bytes > BIG.length, s.r2);
  ok('R2 的影片：來源標籤是 r2，狀態是草稿（不會自動上架）', mine.length === 2 && mine.every((v) => v.source === 'r2' && v.status === 'draft' && !v.missing), mine.map((v) => [v.source, v.status]));
  ok('PikPak 的影片：來源標籤是 pikpak，照舊是已上架', s.videos.find((v) => v.id === pik.id)?.source === 'pikpak' && s.videos.find((v) => v.id === pik.id)?.status === 'published');
  const series = s.series.find((x) => x.name === '作品乙');
  ok('同一個資料夾歸同一個系列：用資料夾的名字建了系列「作品乙」，兩集都在裡面，季與集從檔名認', !!series && s.joined.includes(series.id) && mine.every((v) => v.form === 'episode' && v.series === series.id && v.season === 1) && mine[0].episode === 1 && mine[1].episode === 2, { series, eps: mine.map((v) => [v.form, v.series, v.season, v.episode]) });
  ok('圖片與字幕用和 PikPak 相同的規則認：logo、橫幅兩集共用；縮圖與字幕只屬於第 1 集', mine.every((v) => /^\/art\/[0-9a-f]{12}$/.test(v.logo || '') && /^\/art\/[0-9a-f]{12}$/.test(v.banner || '')) && !!mine[0].thumb && !mine[1].thumb && mine[0].subs.length === 1 && mine[0].subs[0].label === '繁體中文' && mine[1].subs.length === 0, mine.map((v) => ({ logo: v.logo, banner: v.banner, thumb: v.thumb, subs: v.subs })));
  ok('沒有任何 R2 的影片出現在「從 PikPak 匯入」（狀態是 new 的清單）', !s.videos.some((v) => v.status === 'new'), s.videos.map((v) => v.status));
  ok('片庫以外的東西（other/…）沒有被當成影片', s.videos.length === 3, s.videos.length);
  ok('管理端的來源狀態：R2 2 支；PikPak 還是 1 支', s.source.r2.files === 2 && s.source.files === 1, s.source);
  const [e1, e2] = mine;
  ok('影片代號不和 PikPak 的撞號，位置以 r2:/ 開頭', e1.id !== pik.id && e2.id !== pik.id && e1.path.startsWith('r2:/') && /^[0-9a-f]{12}$/.test(e1.id), [e1.id, e1.path]);

  r = await call(boss, 'POST', '/api/admin/r2/sync', {});
  ok('再同步一次：沒有新登記的，影片也沒有變成兩份', r.data.r2.added === 0 && r.data.videos.length === 3, { added: r.data.r2.added, n: r.data.videos.length });
  r = await call(boss, 'POST', '/api/admin/import', { ids: [e1.id], status: 'published' });
  ok('用「從 PikPak 匯入」的入口匯入 R2 的影片：不會動到它（還是草稿）', r.data.videos.find((v) => v.id === e1.id)?.status === 'draft', r.data.videos.find((v) => v.id === e1.id)?.status);

  // 檔案在 R2、片庫裡卻沒有登記的影片（例如把它從片庫移除了）：不可以變成「從 PikPak 匯入」那一頁的新檔案，也不可以從那個入口匯入
  r = await call(boss, 'DELETE', '/api/admin/videos/' + e2.id, {});
  ok('把 R2 的第 2 集從片庫移除（檔案還在 R2）：管理端不會把它列成「還沒匯入的檔案」', r.status === 200 && !r.data.videos.some((v) => v.id === e2.id) && !r.data.videos.some((v) => v.status === 'new'), r.data.videos?.map((v) => [v.id === e2.id, v.status]));
  r = await call(boss, 'POST', '/api/admin/import', { ids: [e2.id], status: 'published' });
  ok('用「從 PikPak 匯入」的入口硬要匯入它（還指定直接上架）：不接受，片庫與網站都沒有它', r.status === 200 && !r.data.videos.some((v) => v.id === e2.id) && !(await catalogOf(guest)).data.videos.some((v) => v.id === e2.id), r.data.videos?.map((v) => [v.id === e2.id, v.status]));
  r = await call(boss, 'POST', '/api/admin/r2/sync', {});
  ok('再同步：它由 R2 自己的管線重新登記成草稿', r.data.r2.added === 1 && r.data.videos.find((v) => v.id === e2.id)?.status === 'draft', { added: r.data.r2.added, st: r.data.videos.find((v) => v.id === e2.id)?.status });

  /* ---------- 草稿：網站看不到，只有管理員能預覽 ---------- */
  ok('草稿：網站的片庫清單還是和上傳前一模一樣', JSON.stringify((await catalogOf(amy)).data.videos) === before);
  r = await call(amy, 'GET', '/media/' + e1.id);
  ok('草稿：會員拿影片 → 找不到（404）', r.status === 404, r.status);
  r = await call(boss, 'GET', '/media/' + e2.id);
  ok('草稿：管理員可以預覽（200，內容正確）', r.status === 200 && same(r.bytes, EP2), r.status);

  /* ---------- 上架之後：一律由後台從 R2 送 ---------- */
  r = await call(boss, 'PATCH', '/api/admin/videos/' + e1.id, { status: 'published' });
  ok('管理員把第 1 集上架', r.status === 200 && r.data.videos.find((v) => v.id === e1.id)?.status === 'published', r.status);
  const cat = await catalogOf(amy);
  const pub = cat.data.videos.find((v) => v.id === e1.id);
  ok('網站的片庫清單：多了這一集，網址是 /media/ 加代號，系列、季、集、字幕都有', !!pub && pub.src === '/media/' + e1.id && pub.series === series.id && pub.season === 1 && pub.episode === 1 && pub.subs?.length === 1 && cat.data.videos.length === 2, pub);
  ok('網站的片庫清單：沒有來源標籤、沒有儲存桶裡的位置、沒有檔名', !/r2:|lib\/|"source":"r2"|作品乙_S01|\.mp4"|Thumbnail/.test(cat.raw), cat.raw.match(/r2:|lib\/|"source":"r2"|作品乙_S01|\.mp4"|Thumbnail/));
  ok('PikPak 那一支在片庫清單裡的內容完全沒變', JSON.stringify(cat.data.videos.find((v) => v.id === pik.id)) === JSON.stringify(pik));

  const media = '/media/' + e1.id;
  r = await call(guest, 'GET', media);
  ok('訪客拿影片：被擋（401）', r.status === 401, r.status);
  r = await call(amy, 'GET', media, undefined, { range: 'bytes=0-' });
  ok('會員從頭播（bytes=0-）：206，整支影片，標明總長度', r.status === 206 && r.headers.get('content-range') === `bytes 0-${BIG.length - 1}/${BIG.length}` && same(r.bytes, BIG), { status: r.status, range: r.headers.get('content-range'), len: r.bytes.length });
  ok('回應：類型是影片、可以拖進度、不留在任何快取、沒有轉址', r.headers.get('content-type') === 'video/mp4' && r.headers.get('accept-ranges') === 'bytes' && r.headers.get('cache-control') === 'private, no-store' && !r.headers.get('location'), Object.fromEntries(r.headers));
  const at = 7 * MB + 13;
  r = await call(amy, 'GET', media, undefined, { range: `bytes=${at}-${at + 999}` });
  ok('拖進度（中間 1000 個位元組）：206，剛好是那一段', r.status === 206 && r.headers.get('content-range') === `bytes ${at}-${at + 999}/${BIG.length}` && r.headers.get('content-length') === '1000' && same(r.bytes, BIG.slice(at, at + 1000)), { status: r.status, range: r.headers.get('content-range'), len: r.bytes.length });
  r = await call(amy, 'GET', media, undefined, { range: 'bytes=-500' });
  ok('只要最後 500 個位元組：206，剛好是結尾', r.status === 206 && same(r.bytes, BIG.slice(-500)) && r.headers.get('content-range') === `bytes ${BIG.length - 500}-${BIG.length - 1}/${BIG.length}`, { status: r.status, range: r.headers.get('content-range') });
  r = await call(amy, 'GET', media, undefined, { range: `bytes=${BIG.length - 10}-${BIG.length + 9999}` });
  ok('要的範圍超過檔案結尾：只給到結尾', r.status === 206 && r.bytes.length === 10 && same(r.bytes, BIG.slice(-10)), { status: r.status, len: r.bytes.length });
  r = await call(amy, 'GET', media, undefined, { range: `bytes=${BIG.length + 5}-` });
  ok('從檔案結尾之後開始：416', r.status === 416 && r.headers.get('content-range') === `bytes */${BIG.length}`, { status: r.status, range: r.headers.get('content-range') });
  r = await call(amy, 'GET', media);
  ok('不指定範圍：200，整支影片與長度', r.status === 200 && r.headers.get('content-length') === String(BIG.length) && same(r.bytes, BIG), { status: r.status, len: r.bytes.length });
  r = await call(amy, 'HEAD', media);
  ok('只問資訊（HEAD）：200，有長度、沒有內容', r.status === 200 && r.headers.get('content-length') === String(BIG.length) && r.bytes.length === 0, { status: r.status, len: r.headers.get('content-length') });
  r = await call(amy, 'GET', media + '?mode=redirect', undefined, { range: 'bytes=0-9' });
  ok('要求直連（?mode=redirect）：R2 的影片沒有直連，照樣由後台送（206，不是轉址）', r.status === 206 && !r.headers.get('location') && same(r.bytes, BIG.slice(0, 10)), { status: r.status, location: r.headers.get('location') });
  r = await call(amy, 'POST', media, {});
  ok('對影片網址用其他方法（POST）：405', r.status === 405, r.status);

  r = await call(guest, 'GET', pub.logo);
  ok('圖片（logo）：訪客也拿得到，類型與內容正確', r.status === 200 && r.headers.get('content-type') === 'image/webp' && same(r.bytes, LOGO), { status: r.status, type: r.headers.get('content-type') });
  r = await call(guest, 'GET', pub.subs[0].src);
  ok('字幕：訪客被擋（401）', r.status === 401, r.status);
  r = await call(amy, 'GET', pub.subs[0].src);
  ok('字幕：會員拿得到，內容一樣，不讓瀏覽器猜類型', r.status === 200 && same(r.bytes, SUB) && r.headers.get('x-content-type-options') === 'nosniff', { status: r.status, len: r.bytes.length });
  r = await call(amy, 'GET', pub.subs[0].src.replace('/sub/', '/art/'));
  ok('用圖片的網址拿 R2 的字幕：找不到（404）', r.status === 404, r.status);

  r = await call(amy, 'GET', pik.src, undefined, { range: 'bytes=0-' });
  ok('PikPak 的影片照舊播得出來（走原本的送法，內容是 PikPak 的）', [200, 206].includes(r.status) && same(r.bytes, FILES['/Video/作品甲/作品甲_S01_E01.mp4']), { status: r.status, len: r.bytes.length });

  /* ---------- 平常不碰儲存桶的清單；PikPak 重新掃描不會把 R2 的影片弄丟 ---------- */
  lists = 0;
  await catalogOf(amy); await catalogOf(guest); await call(boss, 'GET', '/api/admin/state'); await call(amy, 'GET', media, undefined, { range: 'bytes=0-9' });
  ok('送片庫清單、開管理端、播影片：一次都沒有去列儲存桶（只有同步時才列）', lists === 0, lists);
  s = (await call(boss, 'GET', '/api/admin/state?rescan')).data;
  ok('按「重新讀取 PikPak」之後：R2 的兩支影片還在、不是「找不到檔案」，而且沒有去列儲存桶', s.videos.filter((v) => v.source === 'r2' && !v.missing).length === 2 && lists === 0, { r2: s.videos.filter((v) => v.source === 'r2').map((v) => v.missing), lists });

  const app2 = createApp(cfgOf(db, bucket));   // 另一台後台（Cloudflare 上隨時會換新的）：同一個資料庫、同一個儲存桶
  const c2 = (await catalogOf(amy, app2)).data;
  r = await call(amy, 'GET', media, undefined, { range: 'bytes=5-14' }, app2);
  ok('另一台剛開的後台：片庫清單裡有 R2 的那一集，也送得出影片，而且不用去列儲存桶', c2.videos.some((v) => v.id === e1.id) && r.status === 206 && same(r.bytes, BIG.slice(5, 15)) && lists === 0, { has: c2.videos.some((v) => v.id === e1.id), status: r.status, lists });

  /* ---------- 兩條線互不影響：檔名一樣也不會把 PikPak 影片的設定接到 R2 的影片上 ---------- */
  // 最危險的順序：PikPak 那一支先不見（它是「已上架」），之後才把同名的檔案傳進 R2。
  // PikPak 裡搬檔案時，後台會靠「檔名一樣」把設定接到新位置；這條規則不可以跨到 R2，否則剛傳上去的影片會直接變成已上架
  const twin = '作品甲/作品甲_S01_E01.mp4';   // 和 PikPak 那一支同名
  delete FILES['/Video/作品甲/作品甲_S01_E01.mp4'];
  s = (await call(boss, 'GET', '/api/admin/state?rescan')).data;
  ok('PikPak 那一支被拿掉、重新讀取之後：顯示「找不到檔案」', s.videos.find((v) => v.id === pik.id)?.missing === true, s.videos.map((v) => [v.source, v.missing]));
  await call(boss, 'PUT', '/api/admin/r2/file', enc.encode('r2-copy-of-pikpak-video'), named(twin));
  await call(boss, 'POST', '/api/admin/r2/sync', {});
  s = (await call(boss, 'GET', '/api/admin/state?rescan')).data;
  const copy = s.videos.find((v) => v.source === 'r2' && v.folder === '作品甲');
  ok('之後 R2 傳進一支同名的：PikPak 那一筆還是「找不到檔案」，設定沒有被搬到 R2 的影片上', s.videos.find((v) => v.id === pik.id)?.missing === true && s.videos.find((v) => v.id === pik.id)?.source === 'pikpak' && !!copy && copy.id !== pik.id, s.videos.map((v) => [v.source, v.status, v.missing]));
  ok('那支同名的 R2 影片是草稿（沒有因為同名就變成已上架）', copy?.status === 'draft', copy?.status);
  ok('網站的片庫清單裡沒有那支草稿', !(await catalogOf(amy)).data.videos.some((v) => v.id === copy.id));

  /* ---------- R2 裡的檔案被拿掉 ---------- */
  await local.bucket.delete('lib/' + EP1);
  s = (await call(boss, 'POST', '/api/admin/r2/sync', {})).data;
  ok('R2 裡的檔案被刪掉、同步之後：那一集顯示「找不到檔案」，來源標籤還是 r2', s.videos.find((v) => v.id === e1.id)?.missing === true && s.videos.find((v) => v.id === e1.id)?.source === 'r2', s.videos.find((v) => v.id === e1.id));
  r = await call(amy, 'GET', media);
  ok('被刪掉的那一集：網站的片庫清單沒有它，影片網址找不到（404）', r.status === 404 && !(await catalogOf(amy)).data.videos.some((v) => v.id === e1.id), r.status);

  /* ---------- 刪除（FR-042）：刪一個檔案、刪整個作品資料夾 ---------- */
  const keysIn = async (prefix) => (await local.bucket.list({ prefix })).objects.map((o) => o.key).sort();
  for (const [name, body] of [['作品戊/作品戊_S01_E01.mp4', 'e1'], ['作品戊/作品戊_S01_E02.mp4', 'e2'], ['作品戊/作品戊_S01_E03.mp4', 'e3'], ['作品戊/logo.webp', 'logo'], ['作品戊/作品戊_S01_E01.tc.ass', 'sub'], ['作品戊二/作品戊二_S01_E01.mp4', 'other-work']]) {
    await call(boss, 'PUT', '/api/admin/r2/file', enc.encode(body), named(name));
  }
  s = (await call(boss, 'POST', '/api/admin/r2/sync', {})).data;
  const wu = s.videos.filter((v) => v.source === 'r2' && v.folder === '作品戊').sort((a, b) => a.episode - b.episode);
  const wu2 = s.videos.find((v) => v.source === 'r2' && v.folder === '作品戊二');
  await call(boss, 'PATCH', '/api/admin/videos/' + wu[0].id, { status: 'published' });
  await call(boss, 'PUT', '/api/admin/placements', { featured: [wu[0].id], pinned: [] });
  ok('準備：作品戊三集（第 1 集已上架、放在首頁主打）、作品戊二一集', wu.length === 3 && !!wu2 && (await catalogOf(amy)).data.featured.includes(wu[0].id), { n: wu.length });
  const untouched = await keysIn('lib/作品乙/');

  r = await call(guest, 'DELETE', '/api/admin/r2/file', {}, named('作品戊/logo.webp'));
  const rMember = await call(amy, 'DELETE', '/api/admin/r2/folder', {}, named('作品戊'));
  ok('訪客刪檔案、一般會員刪整個作品：都被擋（401），檔案都還在', r.status === 401 && rMember.status === 401 && (await keysIn('lib/作品戊/')).length === 5, [r.status, rMember.status]);
  r = await call(boss, 'DELETE', '/api/admin/r2/file', {});
  ok('管理員刪檔案、沒有帶檔名：被擋（400）', r.status === 400, r.status);
  r = await call(boss, 'DELETE', '/api/admin/r2/file', {}, named('../other/不屬於片庫.mp4'));
  ok('管理員刪檔案、檔名想跳出片庫：被擋（400），片庫以外的那個檔案還在', r.status === 400 && !!(await local.bucket.head('other/不屬於片庫.mp4')), r.status);
  r = await call(boss, 'DELETE', '/api/admin/r2/file', {}, named('作品戊/沒有這個檔案.mp4'));
  ok('刪一個不存在的檔案：404', r.status === 404, r.status);

  r = await call(boss, 'DELETE', '/api/admin/r2/file', {}, named('作品戊/logo.webp'));
  ok('刪一張圖片：成功，只少那一個檔案，三支影片都還在（只是沒有 logo 了）；之前就找不到檔案的那一支（作品乙第 1 集）不會被順便移除', r.data?.videos?.some((v) => v.id === e1.id && v.missing) && r.status === 200 && r.data.r2.removed === 1 && r.data.r2.dropped === 0 && (await keysIn('lib/作品戊/')).length === 4 && r.data.videos.filter((v) => v.folder === '作品戊' && !v.missing && !v.logo).length === 3, { status: r.status, r2: r.data?.r2 });
  r = await call(boss, 'DELETE', '/api/admin/r2/file', {}, named('作品戊/作品戊_S01_E01.mp4'));
  ok('刪一支已上架影片的檔案：成功，片庫裡那一支一起移除（不留「找不到檔案」）', r.status === 200 && r.data.r2.removed === 1 && r.data.r2.dropped === 1 && !r.data.videos.some((v) => v.id === wu[0].id), { status: r.status, r2: r.data?.r2, still: r.data?.videos?.some((v) => v.id === wu[0].id) });
  c = (await catalogOf(amy)).data;
  ok('刪掉之後：網站的片庫清單沒有它、首頁主打也拿掉了、影片網址找不到（404）', !c.videos.some((v) => v.id === wu[0].id) && !c.featured.includes(wu[0].id) && (await call(amy, 'GET', '/media/' + wu[0].id)).status === 404, { featured: c.featured });
  ok('只刪了那一個檔案：它的字幕還在 R2（要刪要另外刪），另外兩集照舊', (await keysIn('lib/作品戊/')).join() === ['lib/作品戊/作品戊_S01_E01.tc.ass', 'lib/作品戊/作品戊_S01_E02.mp4', 'lib/作品戊/作品戊_S01_E03.mp4'].join() && r.data.videos.filter((v) => v.folder === '作品戊' && !v.missing).length === 2, await keysIn('lib/作品戊/'));

  for (const bad of ['作品戊/作品戊_S01_E02.mp4', '..', '', '作品戊\\x']) {
    r = await call(boss, 'DELETE', '/api/admin/r2/folder', {}, bad ? named(bad) : {});
    if (r.status !== 400) ok('刪整個作品、名字不對（' + JSON.stringify(bad) + '）', false, r.status);
  }
  ok('刪整個作品、名字不對（有斜線、..、空的、反斜線）：都被擋（400），檔案都還在', (await keysIn('lib/作品戊/')).length === 3);
  r = await call(boss, 'DELETE', '/api/admin/r2/folder', {}, named('沒有這個作品'));
  ok('刪一個不存在的作品資料夾：404', r.status === 404, r.status);
  r = await call(boss, 'DELETE', '/api/admin/r2/folder', {}, named('作品戊'));
  ok('刪整個作品「作品戊」：成功，3 個檔案全部刪掉，片庫裡剩下的 2 支一起移除', r.status === 200 && r.data.r2.removed === 3 && r.data.r2.dropped === 2 && (await keysIn('lib/作品戊/')).length === 0 && !r.data.videos.some((v) => v.folder === '作品戊'), { status: r.status, r2: r.data?.r2 });
  ok('名字開頭一樣的另一個作品「作品戊二」完全沒被動到', (await keysIn('lib/作品戊二/')).length === 1 && r.data.videos.some((v) => v.id === wu2.id && !v.missing), await keysIn('lib/作品戊二/'));
  ok('其他作品、片庫以外的東西、PikPak 的影片都沒被動到', (await keysIn('lib/作品乙/')).join() === untouched.join() && !!(await local.bucket.head('other/不屬於片庫.mp4')) && r.data.videos.some((v) => v.id === pik.id), { yi: await keysIn('lib/作品乙/') });

  /* ---------- 全新的資料庫、R2 已經有影片：第一次啟動不會把 R2 的影片自動上架 ---------- */
  FILES['/Video/作品甲/作品甲_S01_E01.mp4'] = enc.encode('pikpak-video-1');
  const app3 = createApp(cfgOf(openD1(join(tmp, 'fresh.sqlite')), bucket));
  const boss3 = jar();
  await call(boss3, 'POST', '/api/admin/login', { password: '管理密碼' }, {}, app3);
  s = (await call(boss3, 'POST', '/api/admin/r2/sync', {}, {}, app3)).data;
  ok('全新的資料庫先同步 R2：PikPak 的影片照舊自動上架，R2 的影片全部是草稿', s.videos.filter((v) => v.source === 'pikpak').every((v) => v.status === 'published') && s.videos.filter((v) => v.source === 'r2').length >= 2 && s.videos.filter((v) => v.source === 'r2').every((v) => v.status === 'draft'), s.videos.map((v) => [v.source, v.status]));
  ok('全新的資料庫：網站的片庫清單只有 PikPak 那一支', (await catalogOf(jar(), app3)).data.videos.length === 1);

  /* ---------- 全新的資料庫、PikPak 連不上：R2 照樣能上片；PikPak 回來之後，它的影片照舊自動上架 ---------- */
  net.down = true;
  const app5 = createApp(cfgOf(openD1(join(tmp, 'offline.sqlite')), bucket));
  const boss5 = jar();
  await call(boss5, 'POST', '/api/admin/login', { password: '管理密碼' }, {}, app5);
  r = await call(boss5, 'POST', '/api/admin/r2/sync', {}, {}, app5);
  ok('PikPak 連不上時同步 R2：照樣成功，影片登記成草稿', r.status === 200 && r.data.r2.added >= 2 && r.data.videos.every((v) => v.source === 'r2' && v.status === 'draft'), { status: r.status, r2: r.data?.r2 });
  s = (await call(boss5, 'GET', '/api/admin/state', undefined, {}, app5)).data;
  ok('PikPak 連不上：管理端照實顯示 PikPak 有問題（不會因為 R2 剛同步就顯示正常），R2 的影片還在', s.source.ok === false && s.source.error === 'offline' && s.source.r2.files >= 2, s.source);
  ok('PikPak 從來沒讀成功過：清單讀取時間是「還沒讀過」（不是一個奇怪的日期）', s.source.scannedAt === null, s.source.scannedAt);
  net.down = false;
  s = (await call(boss5, 'GET', '/api/admin/state?rescan', undefined, {}, app5)).data;
  ok('PikPak 回來之後：清單讀取時間是剛剛（一分鐘內）', Math.abs(Date.now() - Date.parse(s.source.scannedAt)) < 60000, s.source.scannedAt);
  ok('PikPak 回來之後：它的影片照舊自動上架（「第一次啟動」沒有被 R2 用掉），R2 的還是草稿', s.source.ok === true && s.videos.filter((v) => v.source === 'pikpak').length === 1 && s.videos.filter((v) => v.source === 'pikpak').every((v) => v.status === 'published') && s.videos.filter((v) => v.source === 'r2').every((v) => v.status === 'draft'), s.videos.map((v) => [v.source, v.status]));

  /* ---------- 沒有接上 R2 儲存桶 ---------- */
  const app4 = createApp(cfgOf(openD1(join(tmp, 'no-r2.sqlite')), null));
  const boss4 = jar();
  await call(boss4, 'POST', '/api/admin/login', { password: '管理密碼' }, {}, app4);
  r = await call(boss4, 'GET', '/api/admin/r2', undefined, {}, app4);
  const r4 = await call(boss4, 'POST', '/api/admin/r2/sync', {}, {}, app4);
  s = (await call(boss4, 'GET', '/api/admin/state', undefined, {}, app4)).data;
  ok('沒有接上 R2：上片管線的入口回 503，其他功能照常，來源狀態的 r2 是 null', r.status === 503 && r4.status === 503 && s.videos.length === 1 && s.source.r2 === null, { list: r.status, sync: r4.status, n: s.videos?.length, r2: s.source?.r2 });
} finally {
  server.close();
  await local.close();
}
console.log(bad_ ? `\n${bad_} 項沒通過（共 ${ok_ + bad_} 項）` : `\n全部通過（${ok_} 項）`);
process.exit(bad_ ? 1 : 0);
