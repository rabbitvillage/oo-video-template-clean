// 「建立即時輸入」這支工具（tools/stream-inputs.mjs）的檢查：不連真的 Cloudflare，也不碰正式網站
// 用法：node tests/stream-inputs.mjs
// 做法：在這台電腦開一個假的 Cloudflare（照它的回應格式，建立時回應裡帶著假的開播金鑰），
//       再開一台開發伺服器（4178，暫時的資料庫、測試用的管理員密碼、不連 PikPak），然後實際執行工具，看它送了什麼、印了什麼。
// 不用鑰匙圈：金鑰與管理端密碼都是這裡隨便取的假值。
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 4178, SITE = `http://localhost:${PORT}`;
const TOKEN = 'fake-token-' + 'for-tests-only', PASSWORD = 'test-only-' + '密碼', KEY = 'SECRET-STREAM-KEY', ACCOUNT = 'f'.repeat(32);
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

/* ---------- 假的 Cloudflare ---------- */
const hexId = (n) => n.toString(16).padStart(32, '0');
let seq = 0;
// 回應的樣子照 Cloudflare 的文件：建立與列出都帶著開播金鑰（真的「列出」不帶，這裡故意帶，確認工具會丟掉）
const make = (name) => ({ uid: hexId(++seq), meta: { name }, created: '2026-11-17T08:00:00.451415Z', modified: '2026-11-17T08:00:00.451415Z',
  rtmps: { url: 'rtmps://live.cloudflare.com:443/live/', streamKey: KEY + '-' + seq }, srt: { passphrase: KEY + '-srt-' + seq },
  recording: { mode: 'automatic', requireSignedURLs: false }, enabled: true });
const inputs = [make('oo-video-live-test'), make('oo-video-live-02')];   // 一開始 Cloudflare 上已經有兩個
const seen = [];   // 假 Cloudflare 收到的請求：{ method, path, auth, body }
const cloud = createServer(async (req, res) => {
  let raw = ''; for await (const c of req) raw += c;
  const body = raw ? JSON.parse(raw) : null;
  seen.push({ method: req.method, path: req.url, auth: req.headers.authorization || '', body });
  const send = (status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (req.headers.authorization !== 'Bearer ' + TOKEN) return send(403, { success: false, errors: [{ code: 10000, message: 'Authentication error' }], result: null });
  if (req.url === '/accounts' && req.method === 'GET') return send(200, { success: true, errors: [], result: [{ id: ACCOUNT, name: '假帳戶' }] });
  if (req.url === `/accounts/${ACCOUNT}/stream/live_inputs` && req.method === 'GET') return send(200, { success: true, errors: [], result: inputs });
  if (req.url === `/accounts/${ACCOUNT}/stream/live_inputs` && req.method === 'POST') { const one = make(body?.meta?.name || ''); one.recording = { ...one.recording, ...body?.recording }; inputs.push(one); return send(200, { success: true, errors: [], result: one }); }
  send(404, { success: false, errors: [{ code: 7003, message: 'No route' }], result: null });
});
await new Promise((r) => cloud.listen(0, '127.0.0.1', r));
const API = `http://127.0.0.1:${cloud.address().port}`;

/* ---------- 暫時的網站（開發伺服器） ---------- */
const server = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], {
  env: { ...process.env, OO_DB: join(mkdtempSync(join(tmpdir(), 'oo-stream-')), 't.sqlite'), ADMIN_PASSWORD: PASSWORD, DAV_URL: 'http://127.0.0.1:9', DAV_AUTH: 'Basic eDp4', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((good, bad) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) good(); });
  server.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});
let cookie = '';
const site = async (method, path, body) => {
  const r = await fetch(SITE + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie(); if (sc.length) cookie = sc[0].split(';')[0];
  return { status: r.status, data: await r.json().catch(() => null) };
};
await site('POST', '/api/admin/login', { password: PASSWORD });
const onSite = async () => (await site('GET', '/api/admin/state')).data.liveInputs;

/* ---------- 執行工具 ---------- */
const tool = (args, env = {}) => new Promise((done) => {
  const base = { ...process.env, OO_INSTANCE: fileURLToPath(new URL('./fixtures/instance.json', import.meta.url)), OO_STREAM_API: API, OO_STREAM_TOKEN: TOKEN, OO_ADMIN_PASSWORD: PASSWORD, ...env };
  delete base.CLOUDFLARE_ACCOUNT_ID;
  for (const k of Object.keys(base)) if (base[k] === null) delete base[k];
  const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/stream-inputs.mjs', import.meta.url)), ...args], { env: base, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('exit', (code) => done({ code, out }));
});
const everything = [];   // 工具印過的所有字，最後一起檢查有沒有洩漏
const run = async (args, env) => { const r = await tool(args, env); everything.push(r.out); return r; };
const posts = () => seen.filter((x) => x.method === 'POST');

try {
  // 1. 預演，沒有金鑰
  let r = await run(['create', '3', '--dry-run', '--site', SITE], { OO_STREAM_TOKEN: null });
  ok('預演（還沒有金鑰）：印出會送的 3 個請求，名字從 01 示意，說明是預演', r.code === 0 && r.out.includes('【預演】') && (r.out.match(/POST /g) || []).length === 3 && r.out.includes('"name":"oo-video-live-01"') && r.out.includes('"name":"oo-video-live-03"') && r.out.includes('"recording":{"mode":"automatic"}'), r);
  ok('預演（還沒有金鑰）：完全沒有連到 Cloudflare，網站的清單也沒變', seen.length === 0 && (await onSite()).length === 0, { seen, site: await onSite() });

  // 2. 預演，有金鑰：只讀現有的清單，算出真正的名字
  r = await run(['create', '3', '--dry-run', '--site', SITE]);
  ok('預演（有金鑰）：名字接在 Cloudflare 上現有的最大號碼後面（已經有 02，所以是 03、04、05）', r.code === 0 && ['03', '04', '05'].every((n) => r.out.includes(`"name":"oo-video-live-${n}"`)) && !r.out.includes('"name":"oo-video-live-01"'), r);
  ok('預演（有金鑰）：只讀不寫，沒有建立任何東西，網站的清單也沒變', seen.length > 0 && posts().length === 0 && inputs.length === 2 && (await onSite()).length === 0, { posts: posts(), n: inputs.length });

  // 3. 數量不對
  const before = seen.length;
  r = await run(['create', '21', '--site', SITE]);
  ok('數量超過 20：不做，也不連 Cloudflare', r.code === 1 && seen.length === before && r.out.includes('1 到 20'), r);
  r = await run(['create', '--site', SITE]);
  ok('沒給數量：不做，並說明怎麼用', r.code === 1 && seen.length === before, r);

  // 4. 正式建立
  r = await run(['create', '3', '--site', SITE]);
  const sent = posts();
  ok('建立 3 個：向 Cloudflare 送出 3 個建立請求，名字是 03、04、05，設定是「播放與錄影開」，沒有多帶別的設定',
    r.code === 0 && sent.length === 3 && sent.map((x) => x.body.meta.name).join() === 'oo-video-live-03,oo-video-live-04,oo-video-live-05' && sent.every((x) => JSON.stringify(x.body) === JSON.stringify({ meta: { name: x.body.meta.name }, recording: { mode: 'automatic' } }) && x.path === `/accounts/${ACCOUNT}/stream/live_inputs`), { code: r.code, out: r.out, sent });
  ok('建立 3 個：每個請求都帶著金鑰；工具只會「讀」與「建立」，沒有修改或刪除', seen.every((x) => x.auth === 'Bearer ' + TOKEN && ['GET', 'POST'].includes(x.method)), seen.map((x) => x.method + ' ' + x.path));
  let list = await onSite();
  ok('建立之後：Cloudflare 上全部的即時輸入（原本 2 個加新的 3 個）都交給了網站，全部是待用', list.length === 5 && list.every((x) => x.memberId === null) && ['oo-video-live-test', 'oo-video-live-02', 'oo-video-live-03', 'oo-video-live-04', 'oo-video-live-05'].every((n) => list.some((x) => x.name === n)) && r.out.includes('待用 5 個'), list);
  ok('建立之後：網站收到的只有識別碼、名字、建立時間，沒有開播金鑰', !JSON.stringify((await site('GET', '/api/admin/state')).data).includes(KEY) && list.every((x) => Object.keys(x).sort().join() === 'createdAt,id,memberId,name'), list[0]);

  // 5. 列出
  r = await run(['list']);
  ok('列出：寫出 5 個的名字，識別碼只顯示前 8 個字', r.code === 0 && r.out.includes('現在有 5 個') && r.out.includes('oo-video-live-05') && r.out.includes(hexId(5).slice(0, 8) + '…') && !r.out.includes(hexId(5)), r);

  // 6. 只同步
  inputs.push(make('手動在後台建的'));
  r = await run(['sync', '--dry-run', '--site', SITE]);
  ok('同步的預演：寫出會交的 6 個，但網站的清單沒變', r.code === 0 && r.out.includes('【預演】') && r.out.includes('手動在後台建的') && (await onSite()).length === 5, r);
  r = await run(['sync', '--site', SITE]);
  ok('同步：把 Cloudflare 上現有的 6 個整份交給網站', r.code === 0 && (await onSite()).length === 6 && r.out.includes('共 6 個'), r);
  inputs.splice(0, 1);   // 有一個在 Cloudflare 上被刪掉了
  r = await run(['sync', '--site', SITE]);
  list = await onSite();
  ok('同步：Cloudflare 上已經沒有的，網站的清單也跟著沒有', r.code === 0 && list.length === 5 && !list.some((x) => x.name === 'oo-video-live-test'), list);

  // 7. 出錯的時候
  r = await run(['list'], { OO_STREAM_TOKEN: 'wrong-token' });
  ok('金鑰不對：停下來，說明可能的原因與怎麼重設', r.code === 1 && r.out.includes('Cloudflare 沒有接受') && r.out.includes('sh tools/stream-login.sh'), r);
  r = await run(['list'], { OO_STREAM_TOKEN: '貼錯東西 不是金鑰' });
  ok('存進去的不像金鑰（有空白或中文）：不送出去，請使用者重存', r.code === 1 && r.out.includes('看起來不對') && r.out.includes('sh tools/stream-login.sh'), r);
  r = await run(['list'], { OO_STREAM_TOKEN: null });
  ok('沒有金鑰：停下來，說明要先執行哪一個指令', r.code === 1 && r.out.includes('sh tools/stream-login.sh'), r);
  r = await run(['sync', '--site', SITE], { OO_ADMIN_PASSWORD: '錯的密碼' });
  ok('管理端密碼不對：停下來並說明，網站的清單沒變', r.code === 1 && r.out.includes('沒有讓這台電腦登入') && (await onSite()).length === 5, r);

  // 8. 金鑰與密碼只送到該去的地方
  const n = seen.length;
  r = await run(['create', '1', '--site', 'https://example.com']);
  ok('--site 指到別的網站：直接拒絕，什麼都沒送', r.code === 1 && seen.length === n && r.out.includes('--site 只能是'), r);
  r = await run(['list'], { OO_STREAM_API: 'https://example.com/client/v4' });
  ok('Cloudflare 的網址被換成別的網站：直接拒絕，什麼都沒送', r.code === 1 && seen.length === n && r.out.includes('只能指到這台電腦'), r);

  // 9. 洩漏檢查：工具從頭到尾印過的字
  const all = everything.join('\n');
  ok('工具印出的所有內容裡：沒有開播金鑰、沒有 Cloudflare 的金鑰、沒有管理端密碼', !all.includes(KEY) && !all.includes(TOKEN) && !all.includes('wrong-token') && !all.includes('貼錯東西') && !all.includes(PASSWORD) && !all.includes('錯的密碼'), all.match(/SECRET[^\s"]*|fake-token[^\s"]*|test-only[^\s"]*/g));
  ok('工具印出的所有內容裡：沒有完整的即時輸入識別碼（只有前 8 個字）', !inputs.some((x) => all.includes(x.uid)), inputs.filter((x) => all.includes(x.uid)).map((x) => x.meta.name));
} finally {
  server.kill('SIGTERM');
  cloud.close();
}
console.log(`\n即時輸入工具：${pass} 項通過，${fail} 項沒過`);
process.exit(fail ? 1 : 0);
