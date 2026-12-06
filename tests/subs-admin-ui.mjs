// 管理端字幕的畫面檢查（母版-FR-008）：背景請網站替內建字幕準備、網站讀不到時「用這台電腦準備」、編輯面板的「字幕」一段、加入後製字幕檔、「R2 檔案」頁一次加好幾個字幕檔
// 用法：node tests/subs-admin-ui.mjs [--shots]     （要先裝 ffmpeg；--shots 把畫面存成圖，會印出位置）
// 不連 Cloudflare、不連真的 PikPak：在這台電腦開一個假的 WebDAV（只接受 127.0.0.1），再開一台開發伺服器（跟作業系統要沒人用的連接埠；
// 暫時的資料庫、暫時的模擬 R2），用無畫面的瀏覽器操作管理端。約兩分鐘。
import http from 'node:http';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const SHOTS = process.argv.includes('--shots');
let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

const tmp = mkdtempSync(join(tmpdir(), 'oo-subs-admin-'));
execFileSync('node', [fileURLToPath(new URL('./fixtures/make-mkv-subs.mjs', import.meta.url)), join(tmp, 'fx')], { stdio: 'ignore' });
const fx = (f) => readFileSync(join(tmp, 'fx', f));
const noIndex = (() => {   // 有字幕、但索引裡沒有字幕的位置（讀不出來）
  const b = Buffer.from(fx('with-subs.mkv'));
  for (let i = 0; i < 4096; i++) if (b[i] === 0x53 && b[i + 1] === 0xab && b[i + 3] === 0x1c && b[i + 4] === 0x53 && b[i + 5] === 0xbb && b[i + 6] === 0x6b) { b[i + 6] = 0x6c; break; }
  return b;
})();

/* ---------- 假的 PikPak（WebDAV） ---------- */
const DIR = '/Video/作品乙/';
const FILES = { '/': null, '/Video/': null, [DIR]: null,
  [DIR + '作品乙_S01_E01.mkv']: fx('with-subs.mkv'),   // 兩條 ASS：背景請網站準備
  [DIR + '作品乙_S01_E04.mkv']: fx('evil-mime.mkv'),   // 一條 ASS：這一支讓「請網站準備」失敗（頁面裡攔下來回 502），要用「用這台電腦準備」
  [DIR + '作品乙_S01_E02.mkv']: fx('pgs.mkv'),         // 只有 PGS（不用準備）
  [DIR + '作品乙_S01_E03.mkv']: noIndex,               // 讀不出來
};
const davReads = {};
const esc = (p) => p.split('/').map(encodeURIComponent).join('/');
const dav = http.createServer((req, res) => {
  const path = decodeURIComponent(req.url);
  if (req.method === 'PROPFIND') {
    if (!(path in FILES) || FILES[path]) { res.writeHead(404).end(); return; }
    const kids = Object.keys(FILES).filter((p) => p !== path && p.startsWith(path) && !p.slice(path.length).replace(/\/$/, '').includes('/'));
    const item = (p) => `<d:response><d:href>${esc(p)}</d:href><d:propstat><d:prop>${FILES[p] ? `<d:resourcetype/><d:getcontentlength>${FILES[p].length}</d:getcontentlength>` : '<d:resourcetype><d:collection/></d:resourcetype>'}<d:getlastmodified>Mon, 16 Nov 2026 00:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response>`;
    res.writeHead(207, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${[path, ...kids].map(item).join('')}</d:multistatus>`);
    return;
  }
  const f = FILES[path];
  if (!f) { res.writeHead(404).end(); return; }
  davReads[path] = (davReads[path] || 0) + 1;
  const m = (req.headers.range || '').match(/^bytes=(\d+)-(\d*)$/);
  if (!m) { res.writeHead(200, { 'content-length': f.length }).end(f); return; }
  const from = Number(m[1]), to = Math.min(m[2] ? Number(m[2]) : f.length - 1, f.length - 1);
  if (from >= f.length) { res.writeHead(416).end(); return; }
  res.writeHead(206, { 'content-length': to - from + 1, 'content-range': `bytes ${from}-${to}/${f.length}` }).end(f.subarray(from, to + 1));
});
await new Promise((r) => dav.listen(0, '127.0.0.1', r));

/* ---------- 開發伺服器 ---------- */
const PORT = await freePort(), SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-' + '密碼';
const server = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], {
  env: { ...process.env, OO_DB: join(tmp, 'ui.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, DAV_URL: `http://127.0.0.1:${dav.address().port}`, DAV_AUTH: 'Basic eDp4', PIKPAK_ROOT: '/Video', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) resolve(); });
  server.on('exit', (c) => reject(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => reject(new Error('開發伺服器啟動太久')), 20000);
});
const watchdog = setTimeout(() => { console.log('\n✗ 超過五分鐘沒有跑完，中止。'); server.kill('SIGTERM'); process.exit(1); }, 300000);

// 管理員身分直接呼叫後台（準備 R2 的檔案用）
let cookie = '';
const admin = async (method, path, body, headers = {}) => {
  const raw = body instanceof Uint8Array;
  const r = await fetch(SITE + '/api/admin' + path, { method, headers: { cookie, ...(raw ? {} : { 'content-type': 'application/json' }), ...headers }, body: raw ? body : body === undefined ? undefined : JSON.stringify(body) });
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
  return { status: r.status, data: await r.json().catch(() => null) };
};

let b = null;
try {
  await admin('POST', '/login', { password: PASSWORD });
  let r = await admin('PUT', '/r2/file', new Uint8Array(fx('both.mkv')), { 'content-type': 'application/octet-stream', 'x-oo-name': encodeURIComponent('作品丙/作品丙_S01_E01.mkv') });
  ok('準備：R2 放一支 MKV（一條 ASS＋一條 PGS）', r.status === 200, r);
  r = await admin('POST', '/r2/sync', {});
  ok('準備：同步，登記成草稿', r.status === 200 && r.data.r2.added === 1, r.data && r.data.r2);
  // FR-057：掃描與同步都不查 MKV 字幕，點開時才查。先確認還沒查，再像觀眾點開一樣每一支問一次 /api/subs/影片代號
  const pre = (await admin('GET', '/state')).data;
  const mkvs = pre.videos.filter((v) => v.ext === 'mkv' && v.status !== 'new');
  ok('準備：掃描、同步時都還沒查 MKV 字幕（點開才查）', mkvs.length === 5 && mkvs.every((v) => !v.mkvInfo && v.mkvTodo), mkvs.map((v) => [!!v.mkvInfo, v.mkvTodo]));
  for (const v of mkvs) await fetch(SITE + '/api/subs/' + v.id, { headers: { cookie } });
  const st0 = (await admin('GET', '/state')).data;
  const byName = (n) => st0.videos.find((v) => decodeURIComponent(v.path).endsWith(n));
  const e1 = byName('作品乙_S01_E01.mkv'), e2 = byName('作品乙_S01_E02.mkv'), e3 = byName('作品乙_S01_E03.mkv'), e4 = byName('作品乙_S01_E04.mkv'), q1 = byName('作品丙_S01_E01.mkv');
  ok('準備：PikPak 四支已上架、R2 一支草稿，點開過之後都查過內建字幕', e1 && e2 && e3 && e4 && q1 && e1.status === 'published' && q1.status === 'draft' && e1.mkvInfo && e4.mkvInfo && q1.mkvInfo, [e1, e2, e3, e4, q1].map((v) => v && [v.status, !!v.mkvInfo]));

  /* ---------- 打開管理端：背景準備 ---------- */
  // 記下頁面送出的每一個請求（方法與網址），檢查管理端有沒有一個一個把抽好的檔案交上去
  // 第四支（e4）的「請網站準備」在頁面裡攔下來回 502：模擬 Cloudflare 讀 PikPak 卡住
  const SPY = `window.__reqs = []; const f0 = window.fetch; window.fetch = function (u, o) { const m = ((o && o.method) || 'GET') + ' ' + String(u instanceof Request ? u.url : u).replace(location.origin, ''); try { window.__reqs.push(m); } catch (e) {} if (m === 'POST /api/admin/subs/${e4.id}/prepare') return Promise.resolve(new Response(JSON.stringify({ error: 'PikPak 讀取失敗：TimeoutError' }), { status: 502, headers: { 'content-type': 'application/json' } })); return f0.apply(this, arguments); };`;
  b = await open({ url: `${SITE}/admin.html`, width: 1440, height: 900, wait: 1500, init: SPY });
  await b.run(`const el = document.querySelector('#pw'); el.focus(); el.value = ${JSON.stringify(PASSWORD)}; el.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('#login button').click(); return true;`);
  // 等背景把兩支（R2 的、PikPak 的，都是請網站準備）準備好
  let ready = null;
  for (let i = 0; i < 60 && !ready; i++) {
    await sleep(500);
    const s = (await admin('GET', '/state?keep')).data;
    const ids = [e1.id, q1.id].map((id) => s.videos.find((v) => v.id === id));
    if (ids.every((v) => v.subs.filter((x) => x.format === 'ass' && x.from === 'mkv').every((x) => x.ready))) ready = ids;
  }
  ok('打開管理端：背景把 PikPak 與 R2 的內建文字字幕都準備好了（ready）', !!ready, ready && ready.map((v) => v.subs));
  await sleep(1500);   // 讓第四支的「請網站準備」也跑完（會失敗）
  const net = await b.run(`return window.__reqs.filter((n) => /\\/api\\/admin\\/subs\\//.test(n)).map((n) => n.replace(/^(GET|POST|PUT) /, ''));`);
  const puts = await b.run(`return window.__reqs.filter((n) => n.startsWith('PUT /api/admin/subs/'));`);
  ok('背景準備一律請網站自己讀（PikPak、R2 都是 prepare），不用這台電腦的流量：沒有交任何檔案', net.includes(`/api/admin/subs/${e1.id}/prepare`) && net.includes(`/api/admin/subs/${q1.id}/prepare`) && !puts.length, { puts, net });
  ok('只有 PGS 的那一支、讀不出來的那一支：不用準備', !net.some((n) => n.includes(e2.id) || n.includes(e3.id)), net);

  /* ---------- 編輯面板的「字幕」一段 ---------- */
  const openRow = async (id) => {
    await b.run(`location.hash = '#/videos'; return true;`);
    await sleep(500);
    const c = await b.run(`const el = document.querySelector('.row[data-id="${id}"] .row__title') || document.querySelector('.row[data-id="${id}"]'); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2];`);
    if (!c) {   // 作品收著：先全部打開
      await b.run(`const f = document.querySelector('#fold-all'); if (f) f.click(); return true;`);
      await sleep(600);
    }
    const c2 = await b.run(`const el = document.querySelector('.row[data-id="${id}"]'); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + 20, r.top + r.height / 2];`);
    if (c2) await b.click(c2[0], c2[1]);
    await sleep(900);
    return b.run(`const box = document.querySelector('#subs-box'); if (!box) return null; return { label: box.querySelector('.label').textContent, rows: [...box.querySelectorAll('#facts-subs dt')].map((d) => [d.textContent, d.nextElementSibling.textContent]), lead: [...box.querySelectorAll('.lead')].map((p) => p.textContent).join(' '), add: !!box.querySelector('[data-act="sub-add"]') };`);
  };
  let box = await openRow(e1.id);
  ok('PikPak 的 MKV：「字幕」一段列出兩條內建的，都「已準備好」', box && JSON.stringify(box.rows) === JSON.stringify([['繁體中文（測試字幕組）', '影片內建・已準備好'], ['簡體中文（測試字幕組）', '影片內建・已準備好']]), box);
  ok('PikPak 的影片：寫出後製字幕要放的確切檔名（影片檔名.ass、加語言的例子）', box && box.lead.includes('「作品乙_S01_E01.ass」') && box.lead.includes('「作品乙_S01_E01.tc.ass」') && !box.add, box && box.lead);
  if (SHOTS) { await b.run(`document.querySelector('#subs-box').scrollIntoView({ block: 'center' }); return true;`); await sleep(300); await b.shot(join(tmp, 'admin-1-pikpak.png')); }
  box = await openRow(e2.id);
  ok('只有 PGS 的 MKV：寫「圖片字幕」，不用準備', box && box.rows.length === 1 && box.rows[0][0] === '日文' && /圖片字幕/.test(box.rows[0][1]), box);
  box = await openRow(e3.id);
  if (SHOTS) { await b.run(`document.querySelector('#subs-box').scrollIntoView({ block: 'center' }); return true;`); await sleep(300); await b.shot(join(tmp, 'admin-1b-noindex.png')); }
  ok('讀不出來的 MKV（沒有索引）：說明有幾條讀不出來、要放同名的 .ass', box && !box.rows.length && /有 2 條字幕，但沒有索引/.test(box.lead) && /同名的 \.ass/.test(box.lead), box);
  /* ---------- 網站讀不到的 PikPak 影片：用這台電腦準備 ---------- */
  box = await openRow(e4.id);
  ok('網站沒讀到的那一支：寫「網站這次沒有讀到」，出現「用這台電腦準備」', box && /網站這次沒有讀到/.test(box.rows[0] && box.rows[0][1]) && await b.run(`return !!document.querySelector('#subs-box [data-act="sub-pull"]');`), box);
  if (SHOTS) { await b.run(`document.querySelector('#subs-box').scrollIntoView({ block: 'center' }); return true;`); await sleep(300); await b.shot(join(tmp, 'admin-1c-pull.png')); }
  const pb = await b.run(`const el = document.querySelector('#subs-box [data-act="sub-pull"]'); el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
  await b.click(pb[0], pb[1]);
  let pulled = null;
  for (let i = 0; i < 40 && !pulled; i++) { await sleep(300); pulled = await b.run(`const box = document.querySelector('#subs-box'); const d = box && box.querySelector('#facts-subs dd'); return d && d.textContent === '影片內建・已準備好' && !box.querySelector('[data-act="sub-pull"]') ? d.textContent : null;`); }
  const puts2 = await b.run(`return window.__reqs.filter((n) => n.startsWith('PUT /api/admin/subs/') || n.startsWith('POST /api/admin/subs/${e4.id}/done'));`);
  ok('按「用這台電腦準備」：瀏覽器讀好交給網站（PUT 字幕與字型，最後 done），變成「已準備好」、按鈕收起來', !!pulled && puts2.includes(`PUT /api/admin/subs/${e4.id}/t2.ass`) && puts2.includes(`PUT /api/admin/subs/${e4.id}/f0`) && puts2.includes(`POST /api/admin/subs/${e4.id}/done`), { pulled, puts2 });
  const e4now = (await admin('GET', '/state?keep')).data.videos.find((v) => v.id === e4.id);
  ok('網站記成抽好了（ready）', e4now && e4now.subs.every((x) => x.from !== 'mkv' || x.ready), e4now && e4now.subs);

  box = await openRow(q1.id);
  ok('R2 的 MKV：一條文字（已準備好）、一條圖片字幕，有「加入字幕檔」按鈕', box && JSON.stringify(box.rows.map((x) => x[0])) === JSON.stringify(['繁體中文（測試字幕組）', '英文']) && box.rows[0][1] === '影片內建・已準備好' && box.add, box);

  /* ---------- 加入後製字幕檔：檔名不一樣，存成「影片檔名.語言.ass」 ---------- */
  const picked = join(tmp, '[某字幕組] 作品丙 - 01 [CHT].ass');
  writeFileSync(picked, '[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,後製的繁體字幕\n');
  await b.files('#sub-file', [picked]);
  let added = null;
  for (let i = 0; i < 30 && !added; i++) { await sleep(300); added = await b.run(`const box = document.querySelector('#subs-box'); const rows = box ? [...box.querySelectorAll('#facts-subs dt')].map((d) => [d.textContent, d.nextElementSibling.textContent]) : []; return rows.length === 3 ? rows : null;`); }
  ok('加入字幕檔之後：外掛的「繁體中文」排第一，內建的兩個在後面', added && JSON.stringify(added.map((x) => x[0])) === JSON.stringify(['繁體中文', '繁體中文（測試字幕組）', '英文']) && added[0][1].startsWith('外掛'), added);
  const files = (await admin('GET', '/r2')).data.files.map((f) => f.name);
  ok('存成「作品丙_S01_E01.tc.ass」放在影片旁邊（從原本檔名的 CHT 認出繁體）', files.includes('作品丙/作品丙_S01_E01.tc.ass'), files);
  if (SHOTS) { await sleep(400); await b.run(`document.querySelector('#subs-box').scrollIntoView({ block: 'center' }); return true;`); await sleep(300); await b.shot(join(tmp, 'admin-2-r2-added.png')); }

  /* ---------- 「R2 檔案」頁：一次選好幾個字幕檔 ---------- */
  const many = ['作品丙_S01_E01.sc.ass', '不認識的檔名.ass', '作品乙_S01_E01.ja.ass'].map((n) => { const p = join(tmp, n); writeFileSync(p, '[Script Info]\n[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,' + n + '\n'); return p; });
  await b.run(`location.hash = '#/r2'; return true;`);
  await sleep(1500);
  await b.files('#r2-files', many);
  await sleep(900);
  const plan = await b.run(`const p = document.querySelector('#r2-plan'); if (!p) return null; return { title: p.querySelector('h2').textContent, folder: !!p.querySelector('#r2-into'), rows: [...p.querySelectorAll('.r2file')].map((r) => [r.querySelector('.r2file__name > span').textContent, r.querySelector('.state').textContent, r.querySelector('.r2file__name small').textContent]), fits: [...p.querySelectorAll('.r2file .state')].every((el) => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= p.getBoundingClientRect().right), sum: p.querySelector('#r2-plan-sum').textContent };`);
  ok('只選字幕檔：標題「準備加入字幕」，不用填資料夾', plan && plan.title === '準備加入字幕' && !plan.folder, plan);
  const rowOf = (n) => (plan ? plan.rows.find((x) => x[0] === n) || [] : []);
  ok('同名的 R2 影片：狀態「新加入」，下面一行寫「放在「作品丙_S01_E01.mkv」旁邊」', rowOf('作品丙_S01_E01.sc.ass')[1] === '新加入' && rowOf('作品丙_S01_E01.sc.ass')[2] === '放在「作品丙_S01_E01.mkv」旁邊', plan && plan.rows);
  ok('配不到的：「配不到」與原因；PikPak 的影片：要放進 PikPak', rowOf('不認識的檔名.ass')[1] === '配不到' && /沒有檔名相同的影片/.test(rowOf('不認識的檔名.ass')[2]) && rowOf('作品乙_S01_E01.ja.ass')[1] === 'PikPak 的影片' && /PikPak/.test(rowOf('作品乙_S01_E01.ja.ass')[2]), plan && plan.rows);
  ok('每一列的狀態都放得下，沒有超出框', plan && plan.fits, plan && plan.fits);
  ok('底下一行：會傳 1 個、2 個配不到', plan && /會傳 1 個字幕檔/.test(plan.sum) && /2 個配不到/.test(plan.sum), plan && plan.sum);
  if (SHOTS) await b.shot(join(tmp, 'admin-3-r2-plan.png'));
  const start = await b.run(`const el = document.querySelector('#r2-plan [data-act="r2-start"]'); const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
  await b.click(start[0], start[1]);
  let note = null;
  for (let i = 0; i < 30 && !note; i++) { await sleep(300); note = await b.run(`const n = document.querySelector('.r2note'); return n ? n.textContent : null;`); }
  ok('傳好：「放好了 1 個字幕檔」', note && /放好了 1 個字幕檔/.test(note), note);
  const files2 = (await admin('GET', '/r2')).data.files.map((f) => f.name);
  ok('字幕檔放在影片的資料夾裡；配不到的沒有傳', files2.includes('作品丙/作品丙_S01_E01.sc.ass') && !files2.some((n) => n.includes('不認識') || n.includes('作品乙')), files2);
  const q1now = (await admin('GET', '/state?keep')).data.videos.find((v) => v.id === q1.id);
  ok('那一支影片的字幕：外掛的繁、簡在前，內建的在後', JSON.stringify(q1now.subs.map((s) => s.label)) === JSON.stringify(['繁體中文', '簡體中文', '繁體中文（測試字幕組）', '英文']), q1now.subs.map((s) => s.label));
  ok('整個過程沒有程式錯誤', !b.errors.length, b.errors);
} finally {
  clearTimeout(watchdog);
  if (b) b.close();
  server.kill('SIGTERM');
  dav.close();
}
if (SHOTS) console.log('\n截圖在：' + tmp);
console.log(bad_ ? `\n${bad_} 項沒通過（共 ${ok_ + bad_} 項）` : `\n全部通過（${ok_} 項）`);
process.exit(bad_ ? 1 : 0);
