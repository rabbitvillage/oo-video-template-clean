// R2 影片在「正式站的執行環境」裡的檢查（FR-041）：用 miniflare（Cloudflare 官方的本機執行環境，和正式站是同一個引擎）
// 跑正式站的後台入口（backend/worker-core.js），接上模擬的 R2 儲存桶與 D1 資料庫，實際上傳、同步、上架、拖進度。
// 用法：node tests/r2-worker.mjs
// 為什麼另外有這一份：tests/r2-api.mjs 是在 Node 裡直接呼叫後台；回應的標頭（長度、範圍）在 Cloudflare 的引擎裡會不會被改掉，
// 要在同一個引擎裡跑才知道。不連 Cloudflare、不連 PikPak（對外的連線一律回「連不上」），資料只在記憶體裡。
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { hashPassword } from '../backend/auth.js';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const same = (a, b) => Buffer.from(a).equals(Buffer.from(b));

// 入口：和 backend/worker.js 一樣交給 makeWorker，只是帳密用假的（PikPak 反正連不上）、管理員密碼用這裡取的
const PASSWORD = 'test-only-' + '密碼';
const entry = `import { makeWorker } from '../backend/worker-core.js';\nexport default makeWorker('Basic eDp4', ${JSON.stringify(await hashPassword(PASSWORD, 1000))});\n`;
const options = convertV4MiniflareOptions({
  modules: true, modulesRoot: root, scriptPath: join(root, 'tests/chat-worker.mjs'),   // 先借一個存在的檔案當入口，下面換掉
  compatibilityDate: '2026-10-06',   // 和 cloudflare.config.ts 相同
  r2Buckets: ['MEDIA'], d1Databases: { DB: 'r2-worker-test' },
  outboundService: () => new Response(null, { status: 503 }),   // 後台對外的連線（PikPak）：一律連不上
});
options.logRequests = false;
const manifest = options.workers[0].config.manifest;
manifest.mainModule = 'tests/r2-entry.mjs';
manifest.modules = { 'tests/r2-entry.mjs': { type: 'esm', contents: entry } };
// 後台的程式全部放進去。不放的三個：worker.js（真的入口，帶真的帳密）、chat-room.js（聊天室）、sqlite-d1.js（只給這台電腦的 Node 用）
for (const f of readdirSync(join(root, 'backend'))) {
  if (f.endsWith('.js') && !['worker.js', 'chat-room.js', 'sqlite-d1.js'].includes(f)) manifest.modules['backend/' + f] = { type: 'esm', contents: readFileSync(join(root, 'backend', f), 'utf8') };
}
// 讀 MKV 字幕的共用程式（母版-FR-008）：後台的 backend/mkv.js 轉接到它，和瀏覽器共用同一份
manifest.modules['site/js/mkv.js'] = { type: 'esm', contents: readFileSync(join(root, 'site/js/mkv.js'), 'utf8') };
const mf = new Miniflare(options);
await mf.ready;

const jar = () => ({ cookies: {} });
const guest = jar(), amy = jar(), boss = jar();
const call = async (who, method, path, body, extra = {}) => {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const raw = body instanceof Uint8Array;
  const bare = method === 'GET' || method === 'HEAD';
  const headers = { cookie, ...(bare ? {} : { 'content-type': raw ? 'application/octet-stream' : 'application/json' }), ...extra };
  const r = await mf.dispatchFetch('https://site.example' + path, { method, headers, body: bare ? undefined : raw ? body : JSON.stringify(body ?? {}) });
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
  return { status: r.status, headers: r.headers, bytes, text, data };
};
const named = (name) => ({ 'x-oo-name': encodeURIComponent(name) });

const MB = 1024 * 1024;
const BIG = new Uint8Array(11 * MB + 321).map((_, i) => (i * 7 + (i >> 11)) % 251);
const LOGO = new TextEncoder().encode('r2-logo');
const EP1 = '作品乙/作品乙_S01_E01.mp4';

try {
  let r = await call(guest, 'PUT', '/api/admin/r2/file', LOGO, named('作品乙/logo.webp'));
  ok('正式站的入口：訪客上傳被擋（401）', r.status === 401, r.status);
  r = await call(boss, 'POST', '/api/admin/login', { password: PASSWORD });
  ok('管理員登入', r.status === 200 && !!boss.cookies.oo_admin, r.status);

  r = await call(boss, 'PUT', '/api/admin/r2/file', LOGO, named('作品乙/logo.webp'));
  ok('小檔案一次傳完', r.status === 200 && r.data.size === LOGO.length, { status: r.status, data: r.data });
  r = await call(boss, 'POST', '/api/admin/r2/upload', {}, named(EP1));
  const id = r.data?.id;
  const parts = [];
  for (let n = 1, off = 0; off < BIG.length; n++, off += 5 * MB) {
    const p = await call(boss, 'PUT', `/api/admin/r2/upload/${id}/${n}`, BIG.slice(off, off + 5 * MB), named(EP1));
    if (p.status === 200) parts.push(p.data);
  }
  r = await call(boss, 'POST', `/api/admin/r2/upload/${id}`, { parts }, named(EP1));
  ok('大檔案分三段傳、接成一個，大小正確', parts.length === 3 && r.status === 200 && r.data.size === BIG.length, { parts: parts.length, status: r.status, data: r.data });
  // 後台一看到長度就拒絕，不等內容傳完；這時連線偶爾會直接斷掉、拿不到回應（12 次裡遇過 1 次），所以拿不到就再試
  r = null;
  for (let i = 0; i < 4 && !r; i++) { try { r = await call(boss, 'PUT', '/api/admin/r2/file', new Uint8Array(17 * MB), named('作品乙/too-big.mp4')); } catch { /* 再試 */ } }
  ok('一次傳超過一段的大小：被擋（413）', !!r && r.status === 413, r && r.status);
  ok('被擋下的那個檔案沒有進到儲存桶', !(await (await mf.getR2Bucket('MEDIA')).head('lib/作品乙/too-big.mp4')));

  r = await call(boss, 'POST', '/api/admin/r2/sync', {});
  const v = r.data?.videos?.find((x) => x.source === 'r2');
  ok('同步：登記成 1 支草稿，帶著來源標籤與系列；PikPak 連不上也照樣成功', r.status === 200 && r.data.r2.added === 1 && v?.status === 'draft' && v.form === 'episode' && v.season === 1 && v.episode === 1 && !!v.logo, { status: r.status, r2: r.data?.r2, v: v && [v.status, v.form, v.season, v.episode, v.logo] });
  r = await call(boss, 'GET', '/api/admin/state');
  ok('管理端的來源狀態：PikPak 有問題（連不上），R2 已接上、1 支影片', r.data.source.ok === false && r.data.source.r2?.files === 1, r.data.source);
  r = await call(boss, 'PATCH', '/api/admin/videos/' + v.id, { status: 'published' });
  ok('上架', r.status === 200, r.status);

  const media = '/media/' + v.id;
  r = await call(guest, 'GET', media, undefined, { range: 'bytes=0-' });
  ok('訪客拿影片：被擋（401）', r.status === 401, r.status);
  r = await call(amy, 'POST', '/api/auth/register', { email: 'amy@example.com', name: '小甲', password: 'password123' });
  ok('註冊一位會員', r.status === 200, { status: r.status, data: r.data });
  r = await call(amy, 'GET', '/api/catalog.js');
  ok('網站的片庫清單裡有這支影片，沒有儲存桶的位置與檔名', r.text.includes(media) && !/r2:|lib\/|作品乙_S01/.test(r.text), r.text.slice(0, 200));

  r = await call(amy, 'GET', media, undefined, { range: 'bytes=0-' });
  ok('從頭播（bytes=0-）：206，整支影片內容正確', r.status === 206 && same(r.bytes, BIG), { status: r.status, len: r.bytes.length });
  ok('引擎送出的標頭：範圍與總長度、這一段的長度、類型、可以拖進度、不快取', r.headers.get('content-range') === `bytes 0-${BIG.length - 1}/${BIG.length}` && r.headers.get('content-length') === String(BIG.length) && r.headers.get('content-type') === 'video/mp4' && r.headers.get('accept-ranges') === 'bytes' && r.headers.get('cache-control') === 'private, no-store', Object.fromEntries(r.headers));
  const at = 7 * MB + 13;
  r = await call(amy, 'GET', media, undefined, { range: `bytes=${at}-${at + 999}` });
  ok('拖進度（中間 1000 個位元組）：206，剛好那一段，長度的標頭是 1000', r.status === 206 && same(r.bytes, BIG.slice(at, at + 1000)) && r.headers.get('content-range') === `bytes ${at}-${at + 999}/${BIG.length}` && r.headers.get('content-length') === '1000', { status: r.status, range: r.headers.get('content-range'), len: r.headers.get('content-length') });
  r = await call(amy, 'GET', media, undefined, { range: 'bytes=-500' });
  ok('最後 500 個位元組：206，內容正確', r.status === 206 && same(r.bytes, BIG.slice(-500)), { status: r.status, len: r.bytes.length });
  r = await call(amy, 'GET', media, undefined, { range: `bytes=${BIG.length + 5}-` });
  ok('從結尾之後開始：416', r.status === 416, r.status);
  r = await call(amy, 'GET', media);
  ok('不指定範圍：200，整支影片，有長度的標頭', r.status === 200 && same(r.bytes, BIG) && r.headers.get('content-length') === String(BIG.length), { status: r.status, len: r.headers.get('content-length') });
  r = await call(amy, 'HEAD', media);
  ok('只問資訊（HEAD）：200，沒有內容', r.status === 200 && r.bytes.length === 0, { status: r.status, len: r.headers.get('content-length') });
  console.log(`  （HEAD 在這個引擎裡回報的長度標頭：${r.headers.get('content-length')}）`);
  r = await call(amy, 'GET', media + '?mode=redirect', undefined, { range: 'bytes=0-9' });
  ok('要求直連：沒有轉址，照樣由後台送（206）', r.status === 206 && !r.headers.get('location') && same(r.bytes, BIG.slice(0, 10)), { status: r.status, location: r.headers.get('location') });
  r = await call(guest, 'GET', v.logo);
  ok('圖片：類型與內容正確', r.status === 200 && r.headers.get('content-type') === 'image/webp' && same(r.bytes, LOGO), { status: r.status, type: r.headers.get('content-type') });
} catch (e) {
  bad_++;
  console.log('✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  await mf.dispose();
}
console.log(bad_ ? `\n${bad_} 項沒通過（共 ${ok_ + bad_} 項）` : `\n全部通過（${ok_} 項）`);
process.exit(bad_ ? 1 : 0);
