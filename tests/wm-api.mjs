// 隱形水印的後台檢查（FR-043）：R2 影片的可選項目——開關、處理工具交分段、每位會員拿到不同的 A/B 順序、原檔不外流、校驗
// 用法：node tests/wm-api.mjs
// 不連真的 PikPak，也不連 Cloudflare：假的 WebDAV（只接受 127.0.0.1）＋模擬的 R2 儲存桶＋暫時的資料庫。
// 這裡的「分段」是假的內容（幾個字），只檢查後台的規則；真的藏記號與讀回在 tools/wm-lab 的實測。
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { wmInfo, wmActive } from '../backend/wm.js';
import { openBucket } from '../tools/r2-local.mjs';

let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));
const enc = new TextEncoder(), dec = new TextDecoder();

/* ---------- 設定的樣子 ---------- */
ok('設定：空的、看不懂的 → 沒開、沒有做好的', !wmInfo(null).on && !wmInfo('亂寫').ready && !wmActive(wmInfo('{"on":true}')));
ok('設定：有開、也有做好的那一批 → 照水印的方式送', wmActive(wmInfo(JSON.stringify({ on: true, ready: { rev: 'abcdef12', n: 2, durs: [4, 3.5] } }))));
ok('設定：做好的那一批資料不完整（段數和長度清單對不上）→ 當成沒有', !wmInfo({ on: true, ready: { rev: 'abcdef12', n: 3, durs: [4, 4] } }).ready);

/* ---------- 假的 PikPak：一支影片（拿來確認「PikPak 的影片不能開水印」） ---------- */
const FILES = { '/': null, '/Video/': null, '/Video/作品甲/': null, '/Video/作品甲/作品甲_S01_E01.mp4': enc.encode('pikpak-video-1') };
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

const tmp = mkdtempSync(join(tmpdir(), 'oo-wm-'));
const local = await openBucket(join(tmp, 'bucket'));
const adminHash = await hashPassword('管理密碼', 1000);
const cfgOf = (db, media) => ({ origin, auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', db, adminHash, passwordRounds: 1000, media });
const db = openD1(join(tmp, 'test.sqlite'));
const app = createApp(cfgOf(db, local.bucket));

const jar = () => ({ cookies: {} });
const guest = jar(), amy = jar(), bob = jar(), boss = jar();
const call = async (who, method, path, body, extra = {}, on = app) => {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const raw = body instanceof Uint8Array, bare = method === 'GET' || method === 'HEAD';
  const headers = { cookie, ...(bare ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }), ...extra };
  const r = await on(new Request('https://site.example' + path, { method, headers, body: bare ? undefined : raw ? body : JSON.stringify(body ?? {}) }));
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  const text = dec.decode(bytes);
  let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
  return { status: r.status, headers: r.headers, bytes, text, data };
};
const named = (name) => ({ 'x-oo-name': encodeURIComponent(name) });
const catalogOf = async (who, on = app) => { const r = await call(who, 'GET', '/api/catalog.js', undefined, {}, on); return { raw: r.text, data: JSON.parse(r.text.replace(/^window\.OO_CATALOG = /, '').replace(/;\s*$/, '')) }; };
const keys = async (prefix) => (await local.bucket.list({ prefix, limit: 1000 })).objects.map((o) => o.key);
// 假的分段：內容寫明是哪一版的第幾段，方便看後台給了誰什麼
const N = 40;
const part = (variant, n, tag = '') => enc.encode(`${variant.toUpperCase()}${n}${tag}`);
const pushAll = async (id, rev, { skip = null, tag = '' } = {}) => {
  for (let n = 0; n < N; n++) for (const v of ['a', 'b']) {
    if (skip && skip.v === v && skip.n === n) continue;
    const r = await call(boss, 'PUT', `/api/admin/r2/wm/${id}/${rev}/${v}/${n}`, part(v, n, tag));
    if (r.status !== 200) throw new Error(`傳第 ${n} 段 ${v} 失敗：${r.status} ${r.text}`);
  }
};
const DURS = Array.from({ length: N }, (_, i) => (i === N - 1 ? 2.5 : 4));
// 某個人實際拿到的順序：一段一段抓，看內容是 A 還是 B
const seqOf = async (who, id, on = app) => { let s = ''; for (let n = 0; n < N; n++) { const r = await call(who, 'GET', `/media/${id}/${n}.ts`, undefined, {}, on); s += r.status === 200 ? r.text[0] : '?'; } return s; };

try {
  /* ---------- 準備：一支 R2 的影片（已上架）、一支 PikPak 的、兩位會員 ---------- */
  await call(guest, 'GET', '/api/catalog.js');
  await call(boss, 'POST', '/api/admin/login', { password: '管理密碼' });
  const ORIGINAL = enc.encode('沒有藏記號的原檔');
  await call(boss, 'PUT', '/api/admin/r2/file', ORIGINAL, named('作品乙/作品乙_S01_E01.mp4'));
  let s = (await call(boss, 'POST', '/api/admin/r2/sync', {})).data;
  const vid = s.videos.find((v) => v.source === 'r2').id;
  const pik = s.videos.find((v) => v.source === 'pikpak').id;
  await call(boss, 'PATCH', '/api/admin/videos/' + vid, { status: 'published' });
  await call(amy, 'POST', '/api/auth/register', { email: 'amy@example.com', name: '小甲', password: 'password123' });
  await call(bob, 'POST', '/api/auth/register', { email: 'bob@example.com', name: '小乙', password: 'password123' });
  const amyId = (await catalogOf(amy)).data.me.id, bobId = (await catalogOf(bob)).data.me.id;
  let c = (await catalogOf(amy)).data.videos.find((v) => v.id === vid);
  ok('準備：R2 的影片上架了，還沒開水印：網址是整個檔案、不是分段', c.src === '/media/' + vid && !c.hls && s.videos.find((v) => v.id === vid).wm.on === false, c);

  /* ---------- 開關的把關 ---------- */
  let r = await call(guest, 'PUT', `/api/admin/videos/${vid}/watermark`, { on: true });
  const rM = await call(amy, 'PUT', `/api/admin/videos/${vid}/watermark`, { on: true });
  ok('訪客、一般會員開水印：被擋（401）', r.status === 401 && rM.status === 401, [r.status, rM.status]);
  r = await call(boss, 'PUT', `/api/admin/videos/${pik}/watermark`, { on: true });
  ok('PikPak 的影片開水印：拒絕（400），只有 R2 的影片可以', r.status === 400 && /只有放在 R2/.test(r.data.error), r.data);
  r = await call(boss, 'PUT', '/api/admin/videos/000000000000/watermark', { on: true });
  ok('不存在的影片開水印：404', r.status === 404, r.status);

  /* ---------- 還沒有做好的版本：網頁上打不開，照舊送整個檔案 ---------- */
  r = await call(boss, 'PUT', `/api/admin/videos/${vid}/watermark`, { on: true });
  let w = (await call(boss, 'GET', '/api/admin/state?keep')).data.videos.find((v) => v.id === vid).wm;
  ok('還沒用 Mac 處理過就在網頁打開：拒絕（400），說明要用 Mac 上的「OO 水印」上傳', r.status === 400 && /OO 水印/.test(r.data.error) && !w.on && !w.ready, { status: r.status, data: r.data, w });
  c = (await catalogOf(amy)).data.videos.find((v) => v.id === vid);
  r = await call(amy, 'GET', '/media/' + vid);
  ok('沒有水印的影片：網站照舊播整個檔案，沒有播放清單', c.src === '/media/' + vid && !c.hls && r.status === 200 && same(r.bytes, ORIGINAL) && (await call(amy, 'GET', `/media/${vid}/index.m3u8`)).status === 404, { src: c.src, status: r.status });
  ok('已經拿掉的舊入口（等處理清單、進度回報）：沒有了', (await call(boss, 'GET', '/api/admin/wm/queue')).status === 404 && (await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/progress`, { stage: 'x' })).status === 404);

  /* ---------- 處理工具交分段 ---------- */
  r = await call(amy, 'POST', `/api/admin/videos/${vid}/watermark/begin`, {});
  ok('一般會員要批號：被擋（401）', r.status === 401, r.status);
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/begin`, {});
  const rev = r.data?.rev;
  ok('管理員開始傳新的一批：拿到 8 個字的批號', r.status === 200 && /^[0-9a-f]{8}$/.test(rev), r.data);
  r = await call(amy, 'PUT', `/api/admin/r2/wm/${vid}/${rev}/a/0`, part('a', 0));
  ok('一般會員傳分段：被擋（401）', r.status === 401, r.status);
  r = await call(boss, 'PUT', `/api/admin/r2/wm/${vid}/${rev}/a/0`, part('a', 0), { 'content-type': 'text/plain' });
  ok('管理員、但內容沒有標明是檔案：被擋（415）', r.status === 415, r.status);
  r = await call(boss, 'PUT', `/api/admin/r2/wm/${vid}/${rev}/c/0`, part('a', 0));
  const rBad = await call(boss, 'PUT', `/api/admin/r2/wm/${vid}/不是批號/a/0`, part('a', 0));
  ok('版本不是 a 或 b、批號格式不對：都找不到這個入口，儲存桶裡沒有多東西', r.status !== 200 && rBad.status !== 200 && (await keys('wm/')).length === 0, [r.status, rBad.status]);
  r = await call(boss, 'PUT', `/api/admin/r2/wm/${vid}/${rev}/a/0`, new Uint8Array(0));
  ok('空的分段：被擋（400）', r.status === 400, r.status);
  await pushAll(vid, rev, { skip: { v: 'b', n: 17 } });
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/ready`, { rev, durs: DURS });
  ok('少傳一段就說傳完了：拒絕（409），說明少了哪一段，水印不啟用', r.status === 409 && /b\/17/.test(r.data.error) && !(await catalogOf(amy)).data.videos.find((v) => v.id === vid).hls, r.data);
  await call(boss, 'PUT', `/api/admin/r2/wm/${vid}/${rev}/b/17`, part('b', 17));
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/ready`, { rev: '不對', durs: DURS });
  ok('批號不對：拒絕（400）', r.status === 400, r.status);
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/ready`, { rev, durs: DURS });
  w = r.data.videos?.find((v) => v.id === vid).wm;
  ok('補上之後說傳完了：自動打開並啟用，記下 40 段、總長與佔用的空間', r.status === 200 && w.on && w.ready && w.ready.n === N && w.ready.rev === rev && Math.abs(w.ready.secs - 158.5) < 0.01 && w.ready.bytes > 0 && r.data.wm.segments === N, { status: r.status, wm: w, err: r.data?.error });

  /* ---------- 啟用之後：會員拿到的是一段一段的，每個人不一樣；原檔只有管理員拿得到 ---------- */
  const cat = await catalogOf(amy);
  c = cat.data.videos.find((v) => v.id === vid);
  ok('網站的片庫清單：這支影片的網址換成播放清單，標明是分段播放，片長用處理時量到的', c.src === `/media/${vid}/index.m3u8` && c.hls === true && Math.abs(c.secs - 158.5) < 0.01, c);
  ok('片庫清單裡沒有批號、沒有儲存桶的位置、沒有 A/B 的順序', !cat.raw.includes(rev) && !/wm\/|"ready"|"durs"/.test(cat.raw), cat.raw.match(/wm\/|"ready"|"durs"/));
  r = await call(guest, 'GET', `/media/${vid}/index.m3u8`);
  ok('訪客要播放清單：被擋（401）', r.status === 401, r.status);
  r = await call(amy, 'GET', `/media/${vid}/index.m3u8`);
  const lines = r.text.split('\n');
  ok('會員的播放清單：40 段，網址只有「第幾段.ts」，看不出是哪一版；不准留快取', r.status === 200 && r.headers.get('content-type') === 'application/vnd.apple.mpegurl' && lines.filter((l) => l.startsWith('#EXTINF')).length === N && lines.includes('0.ts') && lines.includes('39.ts') && lines.includes('#EXT-X-ENDLIST') && !/\/a\/|\/b\/|[ab]\//.test(r.text.replace(/#EXT[^\n]*/g, '')) && !r.text.includes(rev) && /no-store/.test(r.headers.get('cache-control')), r.text.slice(0, 200));
  ok('播放清單裡每一段的長度照處理時交的（最後一段比較短）', lines.includes('#EXTINF:4.000000,') && lines.includes('#EXTINF:2.500000,') && lines.includes('#EXT-X-TARGETDURATION:4'), lines.slice(0, 8));
  r = await call(guest, 'GET', `/media/${vid}/0.ts`);
  ok('訪客拿分段：被擋（401）', r.status === 401, r.status);

  const amySeq = await seqOf(amy, vid), bobSeq = await seqOf(bob, vid);
  ok('會員甲拿到 40 段，每一段都是 A 或 B 其中一版，兩種都有', /^[AB]{40}$/.test(amySeq) && amySeq.includes('A') && amySeq.includes('B'), amySeq);
  ok('會員乙拿到的順序和甲不一樣（這就是各自的記號）', /^[AB]{40}$/.test(bobSeq) && bobSeq !== amySeq, { amySeq, bobSeq });
  ok('同一位會員再抓一次：順序一模一樣', (await seqOf(amy, vid)) === amySeq);
  const app2 = createApp(cfgOf(db, local.bucket));   // 另一台後台（Cloudflare 上隨時會換新的）
  ok('換一台後台（同一個資料庫）：同一位會員的順序還是一樣', (await seqOf(amy, vid, app2)) === amySeq);
  r = await call(amy, 'GET', `/media/${vid}/5.ts`);
  ok('分段的回應：類型是影片分段、不准留快取、內容就是那一版的第 5 段', r.status === 200 && r.headers.get('content-type') === 'video/mp2t' && /no-store/.test(r.headers.get('cache-control')) && r.text === amySeq[5] + '5', { text: r.text, type: r.headers.get('content-type') });
  r = await call(amy, 'GET', `/media/${vid}/5.ts`, undefined, { range: 'bytes=1-1' });
  ok('分段也可以只要其中一部分（Safari 會這樣要）：206，內容正確', r.status === 206 && r.text === '5' && r.headers.get('content-range') === 'bytes 1-1/2', { status: r.status, text: r.text, range: r.headers.get('content-range') });
  r = await call(amy, 'HEAD', `/media/${vid}/5.ts`);
  ok('只問分段的資訊（HEAD）：有長度、沒有內容', r.status === 200 && r.headers.get('content-length') === '2' && r.bytes.length === 0, r.status);
  r = await call(amy, 'GET', `/media/${vid}/40.ts`);
  const rNeg = await call(amy, 'GET', `/media/${vid}/99999.ts`);
  ok('超出範圍的段數：404', r.status === 404 && rNeg.status === 404, [r.status, rNeg.status]);
  r = await call(amy, 'POST', `/media/${vid}/0.ts`, {});
  ok('對分段用其他方法（POST）：405', r.status === 405, r.status);

  r = await call(amy, 'GET', '/media/' + vid);
  ok('啟用之後，會員要沒藏記號的原檔：找不到（404），繞不過水印', r.status === 404, r.status);
  r = await call(amy, 'GET', '/media/' + vid, undefined, { range: 'bytes=0-3' });
  ok('會員用「只要一部分」的方式要原檔：一樣找不到（404）', r.status === 404, r.status);
  r = await call(boss, 'GET', '/media/' + vid);
  ok('管理員還是拿得到原檔（處理工具重做時要用）', r.status === 200 && same(r.bytes, ORIGINAL), r.status);
  const adminSeq = await seqOf(boss, vid);
  ok('管理員看的時候也有自己的順序（管理員外流一樣查得到）', /^[AB]{40}$/.test(adminSeq) && adminSeq !== amySeq && adminSeq !== bobSeq, adminSeq);

  /* ---------- 草稿：會員看不到，管理員可以預覽 ---------- */
  await call(boss, 'PATCH', '/api/admin/videos/' + vid, { status: 'draft' });
  r = await call(amy, 'GET', `/media/${vid}/index.m3u8`);
  const rSeg = await call(amy, 'GET', `/media/${vid}/0.ts`);
  const rAdm = await call(boss, 'GET', `/media/${vid}/0.ts`);
  ok('影片改成草稿：會員拿不到播放清單與分段（404），管理員還可以預覽', r.status === 404 && rSeg.status === 404 && rAdm.status === 200, [r.status, rSeg.status, rAdm.status]);
  await call(boss, 'PATCH', '/api/admin/videos/' + vid, { status: 'published' });

  /* ---------- 校驗：外流的影片比較像誰 ---------- */
  // 模擬讀回的分數：A 是正的、B 是負的，加上一點雜訊；其中幾段讀不到
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const scoresOf = (seq, strength = 0.6, noise = 0.25) => [...seq].map((ch) => (ch === 'A' ? 1 : -1) * strength + (rnd() - 0.5) * 2 * noise);
  r = await call(amy, 'POST', `/api/admin/videos/${vid}/watermark/identify`, { seg: scoresOf(amySeq) });
  ok('一般會員用校驗：被擋（401）', r.status === 401, r.status);
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/identify`, { seg: scoresOf(amySeq) });
  ok('整支外流、是會員甲的：第一名是甲，離亂猜的距離超過「可信」的門檻，起點是第 0 段', r.status === 200 && r.data.top[0].id === amyId && r.data.top[0].name === '小甲' && r.data.top[0].z > r.data.need && r.data.top[0].k0 === 0 && r.data.top[1].z < r.data.need, r.data);
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/identify`, { seg: scoresOf(bobSeq) });
  ok('是會員乙的：第一名是乙', r.data.top[0].id === bobId && r.data.top[0].z > r.data.need, r.data.top);
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/identify`, { seg: scoresOf(adminSeq) });
  ok('是管理員自己看的那一份：第一名是管理員', r.data.top[0].id === 'admin' && r.data.top[0].z > r.data.need, r.data.top);
  const weak = scoresOf(amySeq, 0.2, 0.15).map((x, i) => (i % 9 === 4 ? null : x));
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/identify`, { seg: weak });
  ok('記號很弱、有幾段讀不到：還是認得出是甲', r.data.top[0].id === amyId && r.data.top[0].z > r.data.need, r.data.top);
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/identify`, { seg: scoresOf(amySeq).slice(4, 38) });
  ok('只外流中間一段（第 4 到 37 段，共 34 段）：認得出是甲，而且找到它是從第 4 段開始的', r.data.top[0].id === amyId && r.data.top[0].k0 === 4 && r.data.top[0].z > r.data.need, r.data.top);
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/identify`, { seg: scoresOf(amySeq).slice(11, 23) });
  ok('外流的片段太短（12 段）：最像的雖然是甲，但把握不到門檻——回報「不夠」，不硬認定', r.data.top[0].id === amyId && r.data.top[0].z < r.data.need, { top: r.data.top[0], need: r.data.need });
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/identify`, { seg: Array.from({ length: N }, () => (rnd() - 0.5) * 0.06) });
  ok('沒有藏記號的影片（分數都在 0 附近亂跳）：沒有人超過門檻，不會冤枉人', r.status === 200 && r.data.top[0].z < r.data.need, r.data.top);
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/identify`, { seg: [...scoresOf(amySeq).slice(0, 20), ...scoresOf(bobSeq).slice(20)] });
  // 只有 40 段時，兩人各出一半，每人只有 20 段的證據，可能和第三個人的亂猜分數重疊（一整集 360 段就分得很開）。
  // 所以這裡驗的是：兩位合謀者都看得出嫌疑（分數明顯大於 0），而且不會把第三個人判成超過門檻
  const zOf = (who) => (r.data.top.find((x) => x.id === who) || { z: 0 }).z;
  ok('兩個人各出一半拼起來的：兩位都看得出嫌疑，也沒有冤枉第三個人', zOf(amyId) > 1.5 && zOf(bobId) > 1.5 && r.data.top.filter((x) => x.z >= r.data.need).every((x) => [amyId, bobId].includes(x.id)), r.data);
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/identify`, { seg: [0.5, -0.5] });
  ok('讀到的段數太少：拒絕（400），不硬判', r.status === 400, r.status);

  /* ---------- 關掉、再打開 ---------- */
  r = await call(boss, 'PUT', `/api/admin/videos/${vid}/watermark`, { on: false });
  c = (await catalogOf(amy)).data.videos.find((v) => v.id === vid);
  const rPlain = await call(amy, 'GET', '/media/' + vid), rList = await call(amy, 'GET', `/media/${vid}/index.m3u8`);
  ok('關掉水印：網站改回播整個檔案，播放清單沒有了；做好的分段留著', c.src === '/media/' + vid && !c.hls && rPlain.status === 200 && rList.status === 404 && (await keys(`wm/${vid}/`)).length === N * 2, { src: c.src, plain: rPlain.status, list: rList.status });
  await call(boss, 'PUT', `/api/admin/videos/${vid}/watermark`, { on: true });
  ok('再打開：馬上恢復（不用重做），會員的順序和之前一樣', (await catalogOf(amy)).data.videos.find((v) => v.id === vid).hls === true && (await seqOf(amy, vid)) === amySeq);

  /* ---------- 重做一批：新的啟用、舊的刪掉 ---------- */
  const rev2 = (await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/begin`, {})).data.rev;
  await pushAll(vid, rev2, { tag: '新' });
  ok('新的一批傳到一半：會員看到的還是舊的那一批，不受影響', rev2 !== rev && (await call(amy, 'GET', `/media/${vid}/5.ts`)).text === amySeq[5] + '5');
  r = await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/ready`, { rev: rev2, durs: DURS });
  ok('新的一批傳完：啟用新的，舊的 80 段刪掉，儲存桶裡只剩新的 80 段', r.status === 200 && r.data.wm.removedOld === N * 2 && (await keys(`wm/${vid}/`)).every((k) => k.startsWith(`wm/${vid}/${rev2}/`)) && (await keys(`wm/${vid}/`)).length === N * 2, r.data.wm);
  ok('換了新的一批：會員拿到的是新的內容，A/B 的順序不變（還是同一個人）', (await call(amy, 'GET', `/media/${vid}/5.ts`)).text === amySeq[5] + '5新');

  /* ---------- 清掉、刪影片 ---------- */
  r = await call(boss, 'DELETE', `/api/admin/videos/${vid}/watermark`, {});
  w = r.data.videos.find((v) => v.id === vid).wm;
  ok('清掉水印：做好的分段全部刪掉，設定回到沒開；網站改回播整個檔案', r.status === 200 && r.data.wm.removed === N * 2 && !w.on && !w.ready && (await keys(`wm/${vid}/`)).length === 0 && (await call(amy, 'GET', '/media/' + vid)).status === 200, r.data.wm);
  r = await call(boss, 'PUT', `/api/admin/videos/${vid}/watermark`, { on: true });
  ok('清掉之後在網頁打開：拒絕（400），要用 Mac 重做', r.status === 400, r.status);
  const rev3 = (await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/begin`, {})).data.rev;
  await pushAll(vid, rev3);
  await call(boss, 'POST', `/api/admin/videos/${vid}/watermark/ready`, { rev: rev3, durs: DURS });
  await local.bucket.put('wm/ffffffffffff/aaaaaaaa/a/0.ts', enc.encode('別支影片的'));
  r = await call(boss, 'DELETE', '/api/admin/r2/file', {}, named('作品乙/作品乙_S01_E01.mp4'));
  ok('把影片的檔案從 R2 刪掉：它的水印分段也一起刪掉；別支影片的分段不受影響', r.status === 200 && (await keys(`wm/${vid}/`)).length === 0 && (await keys('wm/ffffffffffff/')).length === 1 && !r.data.videos.some((v) => v.id === vid), { left: (await keys(`wm/${vid}/`)).length });

  /* ---------- 沒有接上 R2 ---------- */
  const app4 = createApp(cfgOf(openD1(join(tmp, 'no-r2.sqlite')), null));
  const boss4 = jar();
  await call(boss4, 'POST', '/api/admin/login', { password: '管理密碼' }, {}, app4);
  const s4 = (await call(boss4, 'GET', '/api/admin/state', undefined, {}, app4)).data;
  r = await call(boss4, 'PUT', `/api/admin/videos/${s4.videos[0].id}/watermark`, { on: true }, {}, app4);
  const rSeg4 = await call(boss4, 'GET', `/media/${s4.videos[0].id}/index.m3u8`, undefined, {}, app4);
  ok('沒有接上 R2：水印的入口回 503、沒有播放清單（404），其他照常', r.status === 503 && rSeg4.status === 404 && s4.videos.length === 1, [r.status, rSeg4.status]);
} catch (e) {
  bad_++;
  console.log('✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  server.close();
  await local.close();
}
console.log(bad_ ? `\n${bad_} 項沒通過（共 ${ok_ + bad_} 項）` : `\n全部通過（${ok_} 項）`);
process.exit(bad_ ? 1 : 0);
