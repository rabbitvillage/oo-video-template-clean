// 字幕的後台檢查（母版-FR-008；原本影視站 FR-054 的檢查擴充而來）：
//   PikPak 與 R2 的 MKV 都查得到內建字幕；外掛的 .ass 與內建的並列（外掛在前、名字撞到加「（內建）」）；圖片字幕（PGS）列出來但不由後台送；
//   只讀需要的那幾段；抽出來的內容對；字型（外掛的字幕也帶得到）；抽好了記下來（ready）；管理端請後台抽、交瀏覽器抽好的；
//   網址帶版本、換了檔案網址就變；誰能拿；逾時不記成沒有字幕、舊版本的結果升級時不會先不見。
//   FR-057：掃描與 R2 同步都不讀影片檔；播放頁點開時（/api/subs/影片代號）才查，查到的存回共用的掃描結果（壓縮過）
// 用法：node tests/mkv-subs-api.mjs     （要先裝 ffmpeg：測試影片是現做的）
// 不連真的 PikPak：在這台電腦開一個假的 WebDAV（只接受 127.0.0.1）；資料庫與 R2 儲存桶都是暫時的。不需要先開任何伺服器。約一分鐘。
import http from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { idOf } from '../backend/pikpak.js';
import { readHead, readCues, extractText, rangeReader, textTracks } from '../backend/mkv.js';
import { openBucket } from '../tools/r2-local.mjs';
import { unpack } from '../backend/pack.js';

let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

/* ---------- 測試影片（現做） ---------- */
const tmp = mkdtempSync(join(tmpdir(), 'oo-mkvsubs-'));
execFileSync('node', [fileURLToPath(new URL('./fixtures/make-mkv-subs.mjs', import.meta.url)), join(tmp, 'fx')], { stdio: 'ignore' });
const fx = (f) => new Uint8Array(readFileSync(join(tmp, 'fx', f)));
const FONT = new Uint8Array(readFileSync(fileURLToPath(new URL('../site/vendor/jassub/default.woff2', import.meta.url))));
// 「索引裡沒有字幕位置」的檔案：把檔頭目錄裡指向索引的那一筆改掉，後台就找不到索引
const noIndex = (() => {
  const b = fx('with-subs.mkv').slice();
  for (let i = 0; i < 4096; i++) if (b[i] === 0x53 && b[i + 1] === 0xab && b[i + 3] === 0x1c && b[i + 4] === 0x53 && b[i + 5] === 0xbb && b[i + 6] === 0x6b) { b[i + 6] = 0x6c; break; }
  return b;
})();
const dialogues = (t) => t.replace(/\r/g, '').split('\n').filter((l) => l.startsWith('Dialogue:')).sort();
const enc = new TextEncoder();
const EXT = enc.encode('[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,後製的字幕\n');

/* ---------- 先檢查讀 MKV 的共用程式（site/js/mkv.js）本身 ---------- */
{
  const file = fx('with-subs.mkv');
  const read = async (from, len) => file.subarray(from, Math.min(from + len, file.length));
  const head = await readHead(read);
  const nums = textTracks(head).map((t) => t.num);
  const pts = await readCues(read, head, nums);
  const near = await extractText(read, head, nums, { pts, keep: (p) => p.time >= 5000 && p.time < 8000 });
  const lines = dialogues(near.get(nums[0]));
  ok('共用程式：只抽一段時間（播放頁先抽現在附近的）：只有 5 到 8 秒的句子', lines.length > 0 && lines.every((l) => /,0:00:0[5-7]\.\d\d,/.test(l)), lines.slice(0, 3));
  // 讀網址：一段讀不到（伺服器暫時出錯）會再試；明確拒絕（404）不再試
  let calls = 0;
  const flaky = http.createServer((req, res) => {
    calls++;
    if (req.url === '/gone') { res.writeHead(404).end(); return; }
    if (calls === 1) { res.writeHead(503).end(); return; }
    const m = req.headers.range.match(/bytes=(\d+)-(\d+)/);
    res.writeHead(206).end(Buffer.from(file.subarray(Number(m[1]), Number(m[2]) + 1)));
  });
  await new Promise((r) => flaky.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + flaky.address().port;
  const got = await rangeReader(base + '/x', { retries: 2 })(0, 16);
  ok('共用程式：讀網址時一段暫時讀不到（503）會再試，第二次就拿到', calls === 2 && Buffer.from(got).equals(Buffer.from(file.subarray(0, 16))), { calls });
  calls = 0;
  const err = await rangeReader(base + '/gone', { retries: 2 })(0, 16).then(() => null, (e) => e);
  ok('共用程式：明確拒絕（404）不再試，直接告訴呼叫的人', err && err.status === 404 && calls === 1, { calls, status: err && err.status });
  flaky.close();
}

/* ---------- 假的 PikPak ---------- */
const DIR = '/Video/作品乙/';
const FILES = {
  '/': null, '/Video/': null, [DIR]: null,
  [DIR + '作品乙_S01_E01.mkv']: { body: fx('with-subs.mkv') },   // 兩條 ASS＋一個字型
  [DIR + '作品乙_S01_E02.mkv']: { body: fx('srt.mkv') },         // 一條 SRT
  [DIR + '作品乙_S01_E03.mkv']: { body: fx('no-subs.mkv') },     // 沒有字幕
  [DIR + '作品乙_S01_E04.mkv']: { body: noIndex },               // 有字幕，但找不到索引
  [DIR + '作品乙_S01_E05.mkv']: { body: fx('with-subs.mkv') },   // 內建兩條，旁邊又放了一個後製的 .ass：三個都列，外掛在前
  [DIR + '作品乙_S01_E05.tc.ass']: { body: EXT },
  [DIR + '作品乙_S01_E06.mkv']: { body: fx('evil-mime.mkv') },   // 字型附件謊稱是網頁
  [DIR + '作品乙_S01_E07.mkv']: { body: fx('evil-mime.mkv') },   // 內建的軌道沒寫字幕組（名字是「繁體中文」），旁邊的 .tc.ass 也是「繁體中文」：內建的加「（內建）」
  [DIR + '作品乙_S01_E07.tc.ass']: { body: EXT },
  [DIR + '作品乙_S01_E08.mkv']: { body: fx('pgs.mkv') },         // 一條 PGS 圖片字幕（日文）
};
for (const k in FILES) if (FILES[k]) FILES[k].when = 'Mon, 16 Nov 2026 00:00:00 GMT';
const hits = {};   // 每個檔案被 GET 了幾次、讀了多少位元組、有沒有不帶範圍整支讀的
const slow = {};   // 檔案位置 → 讀它時故意晚多少毫秒才回（模擬 PikPak 很慢）
const esc = (p) => p.split('/').map(encodeURIComponent).join('/');
const server = http.createServer((req, res) => {
  const path = decodeURIComponent(req.url);
  if (req.method === 'PROPFIND') {
    if (!(path in FILES) || FILES[path]) { res.writeHead(404).end(); return; }
    const kids = Object.keys(FILES).filter((p) => p !== path && p.startsWith(path) && !p.slice(path.length).replace(/\/$/, '').includes('/'));
    const item = (p) => `<d:response><d:href>${esc(p)}</d:href><d:propstat><d:prop>${FILES[p] ? `<d:resourcetype/><d:getcontentlength>${FILES[p].body.length}</d:getcontentlength>` : '<d:resourcetype><d:collection/></d:resourcetype>'}<d:getlastmodified>${FILES[p] ? FILES[p].when : 'Mon, 16 Nov 2026 00:00:00 GMT'}</d:getlastmodified></d:prop></d:propstat></d:response>`;
    res.writeHead(207, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${[path, ...kids].map(item).join('')}</d:multistatus>`);
    return;
  }
  const f = FILES[path];
  if (!f) { res.writeHead(404).end(); return; }
  // slow[檔案]：晚幾毫秒才回。數字是只慢一次；{ ms, n } 是接下來 n 次都慢（點開時查會再試一次，要兩次都慢才會失敗）
  if (slow[path] && req.headers.range && req.headers.range !== 'bytes=0-0') {
    const s0 = slow[path], ms = typeof s0 === 'object' ? s0.ms : s0;
    if (typeof s0 !== 'object' || --s0.n <= 0) delete slow[path];
    setTimeout(() => server.emit('request', req, res), ms); return;
  }
  const h = (hits[path] ||= { gets: 0, bytes: 0, whole: 0 });
  const m = (req.headers.range || '').match(/^bytes=(\d+)-(\d*)$/);
  if (!m) { h.gets++; h.whole++; h.bytes += f.body.length; res.writeHead(200, { 'content-length': f.body.length }).end(Buffer.from(f.body)); return; }
  const from = Number(m[1]), to = Math.min(m[2] ? Number(m[2]) : f.body.length - 1, f.body.length - 1);
  if (from >= f.body.length) { res.writeHead(416).end(); return; }
  const part = f.body.subarray(from, to + 1);
  if (part.length > 1) { h.gets++; h.bytes += part.length; }   // bytes=0-0 是後台在問臨時網址，不算讀檔
  res.writeHead(206, { 'content-length': part.length, 'content-range': `bytes ${from}-${to}/${f.body.length}` }).end(Buffer.from(part));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;
const sum = (re) => Object.entries(hits).filter(([p]) => re.test(p)).reduce((s, [, h]) => ({ gets: s.gets + h.gets, bytes: s.bytes + h.bytes, whole: s.whole + h.whole }), { gets: 0, bytes: 0, whole: 0 });

/* ---------- R2：一部作品，一支 MKV（一條 ASS＋一條 PGS）、一支 MP4（旁邊一個沒寫語言的 .ass） ---------- */
const r2 = await openBucket(join(tmp, 'r2'));
await r2.bucket.put('lib/作品丙/作品丙_S01_E01.mkv', fx('both.mkv'));
await r2.bucket.put('lib/作品丙/作品丙_S01_E02.mp4', enc.encode('video-2'));
await r2.bucket.put('lib/作品丙/作品丙_S01_E02.ass', EXT);
const r2Id = (name) => idOf('r2:/' + name.split('/').map(encodeURIComponent).join('/'));

const ADMIN = await hashPassword('管理密碼', 1000);
const mk = (db, extra = {}) => createApp({ origin, auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', db, media: r2.bucket, adminHash: ADMIN, passwordRounds: 1000, ...extra });
const db1 = openD1(join(tmp, 'test.sqlite'));
const app = mk(db1);
const jar = () => ({ cookies: {} });
const guest = jar(), amy = jar(), boss = jar();
const callOn = (a) => async (who, method, path, body, headers = {}) => {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const raw = body instanceof Uint8Array;
  const r = await a(new Request('https://video.example.com' + path, { method, headers: { ...(!raw && (method === 'POST' || method === 'PATCH') ? { 'content-type': 'application/json' } : {}), cookie, ...headers }, body: raw ? body : method === 'POST' || method === 'PATCH' ? JSON.stringify(body ?? {}) : undefined }));
  if (!r) return { status: 404, headers: new Headers(), bytes: new Uint8Array(0), text: '' };   // 不歸後台管的網址
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
  return { status: r.status, headers: r.headers, bytes, text, data };
};
const call = callOn(app);
const catalogOf = async (who, a = call) => { const r = await a(who, 'GET', '/api/catalog.js'); return { raw: r.text, data: JSON.parse(r.text.replace(/^window\.OO_CATALOG = /, '').replace(/;\s*$/, '')) }; };
const keys = async (prefix) => (await r2.bucket.list({ prefix })).objects.map((o) => o.key);
const subsOf = (c, id) => (c.videos.find((v) => v.id === id) || {}).subs || [];
const labels = (list) => list.map((s) => s.label).join('|');
const scanOf = async (db) => JSON.parse(await unpack(await db.prepare("SELECT value FROM meta WHERE key = 'scan'").first('value')));   // 存的是壓縮過的（FR-057）

try {
  const ids = {};
  for (let n = 1; n <= 8; n++) ids[n] = await idOf(esc(DIR + `作品乙_S01_E0${n}.mkv`));
  // FR-057：掃描時不讀任何 MKV；片庫清單把還沒查過的標 probe，播放頁點開時才問 /api/subs/影片代號
  let { data: c0 } = await catalogOf(guest);
  ok('掃描時不讀任何 MKV（點開才查）', sum(/\.mkv$/).gets === 0, sum(/\.mkv$/));
  ok('片庫清單：八支 MKV 都標著還沒查（probe），也還沒有內建字幕', c0.videos.length === 8 && c0.videos.every((v) => v.probe === true && !(v.subs || []).some((s) => s.from === 'mkv')), c0.videos.map((v) => [v.probe, (v.subs || []).length]));
  ok('掃描結果壓縮後存進資料庫（gz1: 開頭）', (await db1.prepare("SELECT value FROM meta WHERE key = 'scan'").first('value')).startsWith('gz1:'));
  let r0 = await call(guest, 'GET', '/api/subs/' + ids[1]);
  ok('訪客問字幕清單：被擋（401），也沒有去讀 PikPak', r0.status === 401 && sum(/\.mkv$/).gets === 0, r0.status);
  ok('訪客問不存在（或沒上架）的影片代號：404，和影片內容同一條規則', (await call(guest, 'GET', '/api/subs/000000000000')).status === 404);
  await call(boss, 'POST', '/api/admin/login', { password: '管理密碼' });
  ok('管理員問不存在的影片代號：404', (await call(boss, 'GET', '/api/subs/000000000000')).status === 404);
  r0 = await call(boss, 'GET', '/api/subs/' + ids[1]);
  ok('點開時問字幕清單：這時才查，回傳兩條內建字幕、查好了（checked）', r0.status === 200 && r0.data.checked === true && labels(r0.data.subs) === '繁體中文（測試字幕組）|簡體中文（測試字幕組）' && r0.headers.get('cache-control') === 'private, no-store', r0.data);
  ok('只讀了那一支', Object.keys(hits).filter((p) => p.endsWith('.mkv') && hits[p].gets).join() === DIR + '作品乙_S01_E01.mkv', Object.keys(hits));
  const once = sum(/\.mkv$/).gets;
  r0 = await call(boss, 'GET', '/api/subs/' + ids[1]);
  ok('再問一次：直接給，不再讀', r0.status === 200 && r0.data.subs.length === 2 && sum(/\.mkv$/).gets === once, sum(/\.mkv$/).gets - once);
  const stored1 = (await scanOf(db1)).videos.find((v) => v.id === ids[1]);
  ok('查到的存回共用的掃描結果（別台後台、下一個人都不用再查）', stored1 && stored1.mkv && stored1.mkv.tracks.length === 2 && stored1.subs.filter((x) => x.from === 'mkv').length === 2, stored1 && stored1.mkv);
  for (let n = 2; n <= 8; n++) await call(boss, 'GET', '/api/subs/' + ids[n]);
  let { raw, data: c } = await catalogOf(guest);
  ok('八支都點開過之後：片庫清單不再標 probe', c.videos.every((v) => !v.probe), c.videos.map((v) => v.probe));
  const s1 = subsOf(c, ids[1]);
  ok('片庫清單：PikPak 的八支影片都在', c.videos.length === 8, c.videos.length);
  ok('兩條 ASS 的那一集：繁體排第一，名字是「語言（字幕組）」，標著是內建的（mkv）、文字（ass）、要先抽（prep）、瀏覽器可以自己讀（pull）',
    labels(s1) === '繁體中文（測試字幕組）|簡體中文（測試字幕組）' && s1.every((s) => s.from === 'mkv' && s.format === 'ass' && s.prep === true && s.pull === true && /^\/sub\/[0-9a-f]{12}\?v=\d+-\d+$/.test(s.src)) && s1[0].lang === 'zh-Hant', s1);
  ok('內建的字幕帶著影片檔的大小（瀏覽器自己讀的時候用）', s1.every((s) => s.bytes === FILES[DIR + '作品乙_S01_E01.mkv'].body.length), s1.map((s) => s.bytes));
  ok('SRT 的那一集：一條，語言是英文', labels(subsOf(c, ids[2])) === '英文', subsOf(c, ids[2]));
  ok('沒有字幕的那一集：沒有 subs', !subsOf(c, ids[3]).length, subsOf(c, ids[3]));
  ok('找不到索引的那一集：不抽（要整支讀完才拿得到），沒有 subs', !subsOf(c, ids[4]).length, subsOf(c, ids[4]));
  const s5 = subsOf(c, ids[5]);
  ok('旁邊放了後製 .ass 的 MKV：外掛的排第一（from: file），內建的兩條也列在後面', labels(s5) === '繁體中文|繁體中文（測試字幕組）|簡體中文（測試字幕組）' && s5[0].from === 'file' && !s5[0].prep && s5[1].from === 'mkv', s5);
  ok('外掛字幕的網址帶著字幕檔的版本（大小-修改時間）', /^\/sub\/[0-9a-f]{12}\?v=\d+-\d+$/.test(s5[0].src) && s5[0].src.endsWith(`?v=${EXT.length}-${Date.parse(FILES[DIR + '作品乙_S01_E05.tc.ass'].when)}`), s5[0].src);
  ok('名字撞在一起（旁邊的 .tc.ass 與內建的都是「繁體中文」）：內建的加「（內建）」', labels(subsOf(c, ids[7])) === '繁體中文|繁體中文（內建）', subsOf(c, ids[7]));
  const s8 = subsOf(c, ids[8]);
  ok('PGS 圖片字幕：列出來（日文），格式 pgs、由瀏覽器自己讀（pull）、不用後台抽（沒有 prep）', labels(s8) === '日文' && s8[0].format === 'pgs' && s8[0].pull === true && !s8[0].prep && s8[0].track > 0, s8);
  ok('片庫清單裡沒有檔名', !/作品乙_S01|\.mkv|\.ass/.test(raw), raw.match(/作品乙_S01|\.mkv|\.ass/));
  const probe = sum(/\.mkv$/);
  ok('查有沒有字幕：只讀檔頭與索引（有範圍），沒有整支讀', probe.whole === 0 && probe.gets > 0, probe);
  const most = Math.max(...Object.entries(hits).filter(([p]) => p.endsWith('.mkv')).map(([, h]) => h.bytes));
  ok('查的時候讀的量：每支最多只讀檔頭（256 KB）加索引', most <= 256 * 1024 + 16 * 1024, most);

  // 第二次掃描：檔案沒變，不再讀
  const before = sum(/\.mkv$/).gets;
  let st = await call(boss, 'GET', '/api/admin/state?rescan');
  ok('重新讀取 PikPak、檔案沒變：不再讀任何 MKV', sum(/\.mkv$/).gets === before, sum(/\.mkv$/).gets - before);
  const v4 = st.data.videos.find((v) => v.id === ids[4]);
  ok('管理端看得到「這支 MKV 的字幕沒有索引、讀不出來」（mkvInfo.why = noindex，列出那兩條）', v4 && v4.mkvInfo && v4.mkvInfo.why === 'noindex' && v4.mkvInfo.missed.length === 2, v4 && v4.mkvInfo);
  ok('管理端：查過、沒有字幕的那一支 mkvInfo 沒有原因（不是讀不出來，是本來就沒有）', (st.data.videos.find((v) => v.id === ids[3]) || {}).mkvInfo?.why === null);
  // 換了檔案（修改時間變了）：掃描時照樣不讀，只把那一支標回「還沒查」；點開時才重新查那一支
  FILES[DIR + '作品乙_S01_E03.mkv'].when = 'Tue, 17 Nov 2026 00:00:00 GMT';
  const e3 = hits[DIR + '作品乙_S01_E03.mkv'].gets, others = sum(/E0[124-8]\.mkv$/).gets;
  await call(boss, 'GET', '/api/admin/state?rescan');
  const c3x = (await catalogOf(guest)).data;
  ok('其中一支換了檔案：掃描時不讀，只有那一支標回 probe', hits[DIR + '作品乙_S01_E03.mkv'].gets === e3 && c3x.videos.filter((v) => v.probe).map((v) => v.id).join() === ids[3], c3x.videos.filter((v) => v.probe).map((v) => v.id));
  await call(boss, 'GET', '/api/subs/' + ids[3]);
  ok('點開換過的那一支：只重新查那一支', hits[DIR + '作品乙_S01_E03.mkv'].gets > e3 && sum(/E0[124-8]\.mkv$/).gets === others, { e3: hits[DIR + '作品乙_S01_E03.mkv'].gets - e3, others: sum(/E0[124-8]\.mkv$/).gets - others });

  const [cht, chs] = s1;
  let r = await call(guest, 'GET', cht.src);
  ok('訪客拿內建字幕：被擋（401）', r.status === 401, r.status);
  r = await call(amy, 'POST', '/api/auth/register', { email: 'amy@example.com', name: '小甲', password: 'password123' });
  ok('註冊一位會員', r.status === 200, r.status);
  const e1 = DIR + '作品乙_S01_E01.mkv';
  const g0 = hits[e1].gets;
  r = await call(amy, 'GET', cht.src);
  const orig = new TextDecoder().decode(fx('cht.ass'));
  ok('會員拿繁體：200、文字（text/plain）、不讓瀏覽器猜類型', r.status === 200 && /^text\/plain/.test(r.headers.get('content-type')) && r.headers.get('x-content-type-options') === 'nosniff', { s: r.status, t: r.headers.get('content-type') });
  ok('網址帶著版本：瀏覽器可以記一天（換了檔案網址就不同）', r.headers.get('cache-control') === 'private, max-age=86400', r.headers.get('cache-control'));
  ok('抽出來的 40 句和放進去的原稿一模一樣（時間、樣式、特效、句子裡的逗號）', JSON.stringify(dialogues(r.text)) === JSON.stringify(dialogues(orig)), dialogues(r.text).slice(0, 2));
  ok('樣式區和原稿一樣', r.text.replace(/\r/g, '').split('[Events]')[0].trim() === orig.split('[Events]')[0].trim());
  ok('抽的時候也只讀需要的那幾段（沒有整支讀）', hits[e1].whole === 0 && hits[e1].gets > g0, hits[e1]);
  const fp1 = cht.src.split('?v=')[1];
  const fonts = (r.headers.get('x-oo-fonts') || '').split(',').filter(Boolean);
  ok('回應標頭列出影片裡的字型（一個，網址帶版本）', fonts.length === 1 && fonts[0] === cht.src.split('?')[0] + '/f0?v=' + fp1, fonts);
  ok('抽好的存進 R2：兩條字幕、一個字型、一份目錄', (await keys(`mkvsubs/${ids[1]}/${fp1}/`)).map((k) => k.split('/').pop()).sort().join() === 'f0,index.json,t2.ass,t3.ass', await keys('mkvsubs/'));
  const index = await (await r2.bucket.get(`mkvsubs/${ids[1]}/${fp1}/index.json`)).json();
  ok('目錄記著每一條的說明（語言、名稱），也記著全部的字幕軌道有沒有索引', index.v === 2 && index.tracks.map((t) => t.name).join() === 'cht[測試字幕組],chs[測試字幕組]' && index.all.every((t) => t.indexed) && index.by === 'server', index);
  ({ data: c } = await catalogOf(guest));
  ok('抽好之後：片庫清單改標 ready（不用再叫後台先抽，沒有 prep）', subsOf(c, ids[1]).every((s) => s.ready === true && !s.prep), subsOf(c, ids[1]));
  const g1 = hits[e1].gets;
  r = await call(amy, 'GET', chs.src);
  ok('換成簡體：直接從 R2 給，不再讀 PikPak', r.status === 200 && dialogues(r.text).length === 40 && hits[e1].gets === g1 && r.text.includes('这是简体'), { s: r.status, more: hits[e1].gets - g1 });
  {
    // 正式站有很多台後台，別台手上沒有記著這一份：要從 R2 拿，不能再去讀 PikPak
    const other = callOn(mk(db1)), g2 = hits[e1].gets;
    const r2b = await other(amy, 'GET', cht.src);
    ok('另一台後台（手上沒有記著）：直接從 R2 給，不再讀 PikPak', r2b.status === 200 && dialogues(r2b.text).length === 40 && hits[e1].gets === g2, { s: r2b.status, more: hits[e1].gets - g2 });
  }
  r = await call(amy, 'GET', fonts[0]);
  ok('字型：200、內容和放進去的一樣、類型是 font/woff2', r.status === 200 && Buffer.from(r.bytes).equals(Buffer.from(FONT)) && r.headers.get('content-type') === 'font/woff2', { s: r.status, t: r.headers.get('content-type'), n: r.bytes.length });
  ok('訪客拿字型：被擋（401）', (await call(guest, 'GET', fonts[0])).status === 401);
  ok('不存在的第幾個字型：404', (await call(amy, 'GET', cht.src.split('?')[0] + '/f9')).status === 404);
  r = await call(amy, 'GET', cht.src.split('?')[0]);
  ok('沒帶版本的網址（舊的網頁）：照樣給，但瀏覽器只記 10 分鐘', r.status === 200 && r.headers.get('cache-control') === 'private, max-age=600', r.headers.get('cache-control'));
  ok('/art/ 或 /media/ 後面加 /f0：不歸後台管（不會被當成字型送出）', (await call(amy, 'GET', cht.src.split('?')[0].replace('/sub/', '/art/') + '/f0')).status === 404 && (await call(amy, 'GET', '/media/' + ids[1] + '/f0')).status === 404);
  ok('用圖片的網址（/art/）拿內建字幕：找不到（404）', (await call(amy, 'GET', cht.src.split('?')[0].replace('/sub/', '/art/'))).status === 404);
  ok('PGS 圖片字幕的網址：後台不送（404，瀏覽器自己從影片檔讀）', (await call(amy, 'GET', s8[0].src)).status === 404);

  // 外掛的字幕：送原本的檔案；同一支影片抽好之後，也帶得到影片裡的字型
  r = await call(amy, 'GET', s5[0].src);
  ok('外掛的字幕：送原本的檔案；這支影片還沒抽過，沒有字型標頭（外掛的不用等抽）', r.status === 200 && r.text.includes('後製的字幕') && !r.headers.get('x-oo-fonts') && r.headers.get('cache-control') === 'private, max-age=86400', { s: r.status, f: r.headers.get('x-oo-fonts') });
  r = await call(amy, 'HEAD', s5[1].src);
  ok('HEAD 內建的字幕：先抽好（播放頁打開影片時就叫），200、沒有內容', r.status === 200 && r.bytes.length === 0 && (await keys(`mkvsubs/${ids[5]}/`)).some((k) => k.endsWith('/index.json')), await keys(`mkvsubs/${ids[5]}/`));
  r = await call(amy, 'GET', s5[0].src);
  const extFonts = (r.headers.get('x-oo-fonts') || '').split(',').filter(Boolean);
  ok('同一支影片抽好之後：外掛的字幕也列出影片裡的字型（網址用外掛那一個的代號）', extFonts.length === 1 && extFonts[0].startsWith(s5[0].src.split('?')[0] + '/f0?v='), extFonts);
  r = await call(amy, 'GET', extFonts[0]);
  ok('外掛字幕的字型網址：拿得到影片裡的字型', r.status === 200 && Buffer.from(r.bytes).equals(Buffer.from(FONT)), { s: r.status, n: r.bytes.length });

  // SRT：轉成 .ass
  r = await call(amy, 'GET', subsOf(c, ids[2])[0].src);
  ok('SRT 轉成 .ass：兩句、時間對、斜體與換行轉成 .ass 的寫法', JSON.stringify(dialogues(r.text)) === JSON.stringify(['Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,{\\i1}斜體{\\i0}的一句', 'Dialogue: 0,0:00:05.00,0:00:07.50,Default,,0,0,0,,第二句\\N換行']) && r.text.startsWith('[Script Info]'), dialogues(r.text));

  const e6 = subsOf(c, ids[6]);
  r = await call(amy, 'HEAD', e6[0].src);
  r = await call(amy, 'GET', e6[0].src.split('?')[0] + '/f0');
  ok('字型附件謊稱是網頁（text/html）：照樣當成字型送（font/ttf），不讓瀏覽器當網頁打開', r.status === 200 && r.headers.get('content-type') === 'font/ttf' && r.headers.get('x-content-type-options') === 'nosniff', r.headers.get('content-type'));

  /* ---------- 管理端：請後台抽、交瀏覽器抽好的 ---------- */
  r = await call(amy, 'POST', `/api/admin/subs/${ids[2]}/prepare`, {});
  ok('會員不能用管理端的入口（401）', r.status === 401, r.status);
  r = await call(boss, 'POST', `/api/admin/subs/${ids[2]}/prepare`, {});
  ok('管理端請後台抽（SRT 那一集）：成功', r.status === 200 && r.data.ok === true, r.data);
  r = await call(boss, 'POST', `/api/admin/subs/${ids[3]}/prepare`, {});
  ok('沒有字幕的那一支請後台抽：照實說（404）', r.status === 404, r.status);
  const e7 = ids[7], e7Path = DIR + '作品乙_S01_E07.mkv', e7Bytes = FILES[e7Path].body.length;
  const mine = enc.encode('[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.00,0:00:04.00,Default,,0,0,0,,瀏覽器抽好交上來的\n');
  r = await call(boss, 'PUT', `/api/admin/subs/${e7}/t2.ass`, mine, { 'content-type': 'application/json' });
  ok('交檔案：沒標明是原始資料（application/octet-stream）就不收（415）', r.status === 415, r.status);
  r = await call(boss, 'PUT', `/api/admin/subs/${e7}/t2.ass`, mine, { 'content-type': 'application/octet-stream' });
  ok('交一條字幕：收下', r.status === 200 && r.data.ok, r.data);
  r = await call(boss, 'POST', `/api/admin/subs/${e7}/done`, { bytes: e7Bytes + 1, tracks: [{ num: 2, codec: 'S_TEXT/ASS', name: 'cht' }], fonts: [] });
  ok('交完了，但說的檔案大小和片庫裡的不同（是別的版本抽的）：不收（409）', r.status === 409, r.status);
  r = await call(boss, 'POST', `/api/admin/subs/${e7}/done`, { bytes: e7Bytes, tracks: [{ num: 2, codec: 'S_TEXT/ASS', name: 'cht' }], fonts: [{ mime: 'font/ttf' }] });
  ok('交完了，但說有一個字型、字型沒交上來：不收（400），還不算抽好', r.status === 400 && !(await keys(`mkvsubs/${e7}/`)).some((k) => k.endsWith('index.json')), r.data);
  r = await call(boss, 'PUT', `/api/admin/subs/${e7}/f0`, FONT, { 'content-type': 'application/octet-stream' });
  const e7reads = hits[e7Path].gets;
  r = await call(boss, 'POST', `/api/admin/subs/${e7}/done`, { bytes: e7Bytes, tracks: [{ num: 2, codec: 'S_TEXT/ASS', name: 'cht', lang: '' }], all: [{ num: 2, codec: 'S_TEXT/ASS', name: 'cht', indexed: true }], fonts: [{ mime: 'font/ttf', name: 'x.ttf' }], lines: 1 });
  ok('全部交齊：記成抽好了', r.status === 200 && r.data.ok, r.data);
  ({ data: c } = await catalogOf(guest));
  const s7 = subsOf(c, e7);
  ok('片庫清單：交上來的那一支標 ready', s7[1] && s7[1].ready === true && !s7[1].prep, s7);
  r = await call(amy, 'GET', s7[1].src);
  ok('會員拿到的就是交上來的那一份，後台沒有再去讀 PikPak', r.status === 200 && r.text.includes('瀏覽器抽好交上來的') && hits[e7Path].gets === e7reads, { s: r.status, reads: hits[e7Path].gets - e7reads });

  /* ---------- R2 的影片 ---------- */
  r = await call(boss, 'POST', '/api/admin/r2/sync', {});
  ok('R2 同步：兩支影片登記成草稿', r.status === 200 && r.data.r2.added === 2, r.data && r.data.r2);
  const rid1 = await r2Id('作品丙/作品丙_S01_E01.mkv'), rid2 = await r2Id('作品丙/作品丙_S01_E02.mp4');
  for (const id of [rid1, rid2]) await call(boss, 'PATCH', '/api/admin/videos/' + id, { status: 'published' });
  ({ data: c } = await catalogOf(guest));
  ok('R2 同步時不查 MKV（點開才查）：R2 的 MKV 標 probe、還沒有內建字幕', (c.videos.find((v) => v.id === rid1) || {}).probe === true && !subsOf(c, rid1).length, c.videos.find((v) => v.id === rid1));
  r = await call(amy, 'GET', '/api/subs/' + rid1);
  ok('會員點開 R2 的 MKV：這時才從儲存桶查，回傳兩條', r.status === 200 && r.data.checked && r.data.subs.length === 2, r.data);
  ok('查到的存回 R2 的同步結果（下一次同步照樣沿用）', (JSON.parse(await unpack(await db1.prepare("SELECT value FROM meta WHERE key = 'r2_scan'").first('value'))).videos.find((v) => v.id === rid1) || {}).mkv?.tracks?.length === 2);
  ({ raw, data: c } = await catalogOf(guest));
  const q1 = subsOf(c, rid1), q2 = subsOf(c, rid2);
  ok('R2 的 MKV：查到一條 ASS、一條 PGS；ASS 由後台抽（prep，沒有 pull），PGS 由瀏覽器讀（pull）',
    labels(q1) === '繁體中文（測試字幕組）|英文' && q1[0].format === 'ass' && q1[0].prep && !q1[0].pull && q1[1].format === 'pgs' && q1[1].pull, q1);
  ok('R2 的 MP4 旁邊的 .ass（沒寫語言）：叫「字幕」，外掛的', labels(q2) === '字幕' && q2[0].from === 'file', q2);
  ok('片庫清單裡沒有 R2 的檔名', !/作品丙_S01|\.mkv|\.mp4/.test(raw));
  r = await call(amy, 'GET', q1[0].src);
  ok('R2 的內建字幕：後台從儲存桶抽，內容對', r.status === 200 && JSON.stringify(dialogues(r.text)) === JSON.stringify(dialogues(orig)), { s: r.status, n: dialogues(r.text).length });
  ok('R2 的內建字幕抽好存進 R2', (await keys(`mkvsubs/${rid1}/`)).some((k) => k.endsWith('/index.json')));
  r = await call(amy, 'GET', q2[0].src);
  ok('R2 的外掛字幕：照樣送，網址帶版本可以記一天', r.status === 200 && r.text.includes('後製的字幕') && r.headers.get('cache-control') === 'private, max-age=86400', { s: r.status, cc: r.headers.get('cache-control') });

  // 後製：換一份同名的 .ass（大小變了）→ 下一次掃描網址的版本跟著變
  FILES[DIR + '作品乙_S01_E05.tc.ass'] = { body: enc.encode(new TextDecoder().decode(EXT) + 'Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,改過的\n'), when: 'Wed, 18 Nov 2026 00:00:00 GMT' };
  await call(boss, 'GET', '/api/admin/state?rescan');
  ({ data: c } = await catalogOf(guest));
  const s5b = subsOf(c, ids[5]);
  ok('後製換了一份同名的 .ass：網址的版本變了（瀏覽器不會再用記著的舊字幕）', s5b[0].src.split('?')[0] === s5[0].src.split('?')[0] && s5b[0].src !== s5[0].src, [s5[0].src, s5b[0].src]);
  r = await call(amy, 'GET', s5b[0].src);
  ok('新的網址拿到改過的內容', r.text.includes('改過的'));

  // 影片下架：會員拿不到它的字幕與字型，管理員可以
  r = await call(boss, 'PATCH', '/api/admin/videos/' + ids[1], { status: 'draft' });
  ok('管理員把有內建字幕的那一集改成草稿', r.status === 200, r.status);
  ok('下架後：會員拿不到字幕（404）', (await call(amy, 'GET', cht.src)).status === 404);
  ok('下架後：會員拿不到字型（404）', (await call(amy, 'GET', fonts[0])).status === 404);
  ok('下架後：管理員還拿得到字幕與字型', (await call(boss, 'GET', cht.src)).status === 200 && (await call(boss, 'GET', fonts[0])).status === 200);

  // 原站 FR-054 時抽好的（目錄是舊的寫法，只記軌道編號；資料庫也還沒有「抽好了」的紀錄）：照樣給，而且第一次給的時候記成抽好了
  {
    const db4 = openD1(join(tmp, 'old.sqlite'));
    const old = callOn(mk(db4)), v4 = jar();
    await old(v4, 'POST', '/api/auth/register', { email: 'v4@example.com', name: '看的人', password: 'password123' });
    const e6 = subsOf(c, ids[6])[0], fp6 = e6.src.split('?v=')[1], e6Path = DIR + '作品乙_S01_E06.mkv';
    await r2.bucket.put(`mkvsubs/${ids[6]}/${fp6}/index.json`, JSON.stringify({ tracks: [e6.track], fonts: [{ mime: 'text/html' }], lines: 40, at: 1 }));
    await catalogOf(v4, old);   // 第一次：掃描（不查 MKV）
    await old(v4, 'GET', '/api/subs/' + ids[6]);   // 點開時查：先看 R2 的目錄（找到了就順手記成抽好了，不等它）
    await new Promise((res) => setTimeout(res, 150));
    let c7 = (await catalogOf(v4, old)).data;
    ok('舊的目錄、資料庫原本沒有紀錄：點開時就認得，記成抽好了（片庫清單標 ready）', subsOf(c7, ids[6])[0].ready === true && !subsOf(c7, ids[6])[0].prep, subsOf(c7, ids[6]));
    const before6 = (hits[e6Path] || {}).gets || 0;
    const rr = await old(v4, 'GET', e6.src);
    ok('舊的目錄照樣給（不再讀 PikPak），字型也照樣列出', rr.status === 200 && dialogues(rr.text).length === 40 && (rr.headers.get('x-oo-fonts') || '').split(',').filter(Boolean).length === 1 && ((hits[e6Path] || {}).gets || 0) === before6, { s: rr.status, f: rr.headers.get('x-oo-fonts') });
  }

  // 掃描不讀 MKV（FR-057）：全新的資料庫第一次掃描，掃描結果照樣存進資料庫，一支 MKV 都不讀
  {
    const db2 = openD1(join(tmp, 'limit.sqlite'));
    const before2 = sum(/\.mkv$/).gets;
    const c2 = (await catalogOf(guest, callOn(mk(db2)))).data;
    const saved = await scanOf(db2);
    ok('全新的資料庫第一次掃描：不讀任何 MKV，片庫清單照樣有八支（標 probe，還沒有內建字幕）', sum(/\.mkv$/).gets === before2 && c2.videos.length === 8 && c2.videos.every((v) => v.probe) && c2.videos.filter((v) => (v.subs || []).some((x) => x.from === 'mkv')).length === 0, { reads: sum(/\.mkv$/).gets - before2, n: c2.videos.length });
    ok('掃描結果照樣存進資料庫', saved.videos.length === 8, saved.videos.length);
  }

  // 讀 PikPak 逾時不能記成「沒有字幕」（原站 2026-11-21：ぐらんぶる第 1 季有 3 集被這樣記住，之後永遠不再查）
  // 用 PGS 那一集：它從來沒有被抽過（R2 裡沒有抽好的目錄），查的時候一定要讀 PikPak。抽好過的會先看目錄、不讀 PikPak（上面那幾集）
  {
    const db3 = openD1(join(tmp, 'timeout.sqlite'));
    const e8 = DIR + '作品乙_S01_E08.mkv';
    const hurry0 = callOn(mk(db3, { mkvReadMs: 50 })), b4 = jar();
    await catalogOf(guest, hurry0);
    await hurry0(b4, 'POST', '/api/admin/login', { password: '管理密碼' });
    slow[e8] = 400;   // 只慢一次：點開時查會再試一次，第二次就拿到
    let rr = await hurry0(b4, 'GET', '/api/subs/' + ids[8]);
    ok('點開時讀 PikPak 一段逾時：再試一次就拿到，字幕照樣出現', rr.status === 200 && rr.data.checked && labels(rr.data.subs) === '日文', rr.data);
    await new Promise((res) => setTimeout(res, 500));   // 等那個故意晚回的請求結束
    const db3b = openD1(join(tmp, 'timeout2.sqlite'));
    const hurry = callOn(mk(db3b, { mkvReadMs: 50 })), b5 = jar();
    await catalogOf(guest, hurry);
    await hurry(b5, 'POST', '/api/admin/login', { password: '管理密碼' });
    slow[e8] = { ms: 400, n: 2 };   // 兩次都慢：這一次查不到
    rr = await hurry(b5, 'GET', '/api/subs/' + ids[8]);
    const rec = (await scanOf(db3b)).videos.find((v) => v.id === ids[8]);
    ok('點開時讀 PikPak 一直逾時：這一次沒有內建字幕（checked 是 false），也不記成「沒有字幕」', rr.status === 200 && rr.data.checked === false && !rr.data.subs.length && rec && !rec.mkv, { d: rr.data, mkv: rec && rec.mkv });
    await new Promise((res) => setTimeout(res, 900));
    rr = await hurry(b5, 'GET', '/api/subs/' + ids[8]);
    ok('下一次點開：再查一次，字幕出現', rr.status === 200 && rr.data.checked && labels(rr.data.subs) === '日文', rr.data);

    // 舊版本記下的結果：「沒有字幕」重新查；「有字幕」的（原站 FR-054 的第 2 版）照舊列出來，點開時再查一次升級
    const raw3 = await scanOf(db3b);
    for (const v of raw3.videos) {
      if (v.id === ids[8]) { v.mkv = { tracks: [], why: 'noindex' }; v.subs = []; }
      if (v.id === ids[2]) { v.mkv = { v: 2, tracks: [{ num: 2, lang: 'en', label: '英文', rank: 3 }] }; v.subs = []; }
    }
    await db3b.prepare("UPDATE meta SET value = ? WHERE key = 'scan'").bind(JSON.stringify(raw3)).run();   // 以前沒壓縮的寫法也要讀得懂
    // 換一台後台（手上沒有那一份），掃描時沿用資料庫裡舊版本的結果
    const later2 = callOn(mk(db3b, { mkvReadMs: 50 })), b6 = jar();
    await later2(b6, 'POST', '/api/admin/login', { password: '管理密碼' });
    await later2(b6, 'GET', '/api/admin/state?rescan');
    let c6 = (await catalogOf(guest, later2)).data;
    ok('舊版本的「有字幕」：掃描時照舊列出來（不會先不見），並標 probe 等點開時升級', labels(subsOf(c6, ids[2])) === '英文' && (c6.videos.find((v) => v.id === ids[2]) || {}).probe === true, subsOf(c6, ids[2]));
    const e8Before = hits[e8].gets, e2Path = DIR + '作品乙_S01_E02.mkv';
    rr = await later2(b6, 'GET', '/api/subs/' + ids[8]);
    ok('舊版本記下的「沒有字幕」：點開時重新查，字幕出現', hits[e8].gets > e8Before && labels(rr.data.subs) === '日文', { reads: hits[e8].gets - e8Before, subs: rr.data.subs });
    // SRT 那一集前面請後台抽過（R2 裡有目錄），升級時會先看目錄；把目錄拿掉，才會真的去讀 PikPak、遇到逾時
    for (const k of await keys(`mkvsubs/${ids[2]}/`)) await r2.bucket.delete(k);
    slow[e2Path] = { ms: 400, n: 2 };
    rr = await later2(b6, 'GET', '/api/subs/' + ids[2]);
    ok('舊版本記下的「有字幕」、點開時升級重查讀不到：照舊給原本的字幕（不會先不見）', labels(rr.data.subs) === '英文' && rr.data.subs[0].from === 'mkv' && rr.data.checked === false, rr.data);
    await new Promise((res) => setTimeout(res, 900));
  }
} finally {
  server.close();
  await r2.close();
}
console.log(bad_ ? `\n${bad_} 項沒通過（共 ${ok_ + bad_} 項）` : `\n全部通過（${ok_} 項）`);
process.exit(bad_ ? 1 : 0);
