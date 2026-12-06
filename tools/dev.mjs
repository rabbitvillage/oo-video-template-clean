#!/usr/bin/env node
/*
 * 本機開發伺服器：網站 ＋ 後台（顯示 PikPak 裡的真實影片）
 * ------------------------------------------------------------
 * 用法：node tools/dev.mjs [連接埠]      預設 4175，然後用瀏覽器開 http://localhost:4175
 *
 * 和 tools/serve.mjs 的差別：
 *   serve.mjs  只送網站的檔案，網站顯示示範資料。功能檢查（tests/run.mjs）用它。
 *   dev.mjs    多了後台：首頁會列出 PikPak 指定資料夾裡的影片，點進去可以播放。
 *
 * - 只接受這台電腦自己的連線（127.0.0.1），別的裝置連不進來。
 * - 帳號密碼從鑰匙圈讀取（要先執行過 sh tools/dav-login.sh），不會印出來，也不會送到瀏覽器。
 * - 要讀哪個資料夾：預設是網路硬碟最上層的 Video。可以用 PIKPAK_ROOT 改，例如 PIKPAK_ROOT=/影片 node tools/dev.mjs
 * - 送影片的方式：預設是轉送。用 MEDIA_MODE=redirect 可以改成直連（影片從 PikPak 直接到瀏覽器）。
 * - 紀錄不顯示檔名，只顯示影片代號。播放與縮圖都會用掉 PikPak 的流量。
 * - 管理端：http://localhost:4175/admin.html。資料存在專案裡的 .local/oo-video.sqlite（只在這台電腦）。
 *   鑰匙圈裡有管理員密碼（sh tools/admin-login.sh）就要登入；沒有就直接進得去，方便開發。
 * - AniList 帶入介紹時要翻譯：這台電腦沒有 Cloudflare 的 AI 綁定，改用已登入的 cf 指令（cf ai run）代為呼叫 Workers AI。
 *   cf 沒登入或沒裝時，翻譯會失敗，介紹改用日文維基百科。設 NO_AI=1 可以關掉翻譯。
 * - R2 的影片（FR-041）：用模擬的 R2 儲存桶，檔案放在專案裡的 .local/r2（只在這台電腦）。要把影片放進去：
 *   node tools/r2-upload.mjs put 作品資料夾 --site http://localhost:4175
 * - 測試用的設定（一般不用）：DAV_URL 換一台 WebDAV 伺服器、DAV_AUTH 換一組帳密、OO_DB 換一個資料庫檔、ADMIN_PASSWORD 指定管理員密碼、
 *   STREAM_FAKE=1 把每個綁好的直播都當成正在播（不連 Cloudflare，檢查與截圖用）；即時輸入的清單是空的時候，順便放三個示範用的。
 */
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { execFileSync, execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { makeStore } from '../backend/store.js';
import { hashPassword } from '../backend/auth.js';
import STREAM_HOST from '../backend/stream-config.js';
import { lazyBucket } from './r2-local.mjs';
import { instance, keychainName } from './instance.mjs';

const root = resolve(fileURLToPath(new URL('../site', import.meta.url)));
const port = Number(process.argv[2]) || 4175;
const types = {
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.vtt': 'text/vtt; charset=utf-8', '.ass': 'application/octet-stream',
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.mp4': 'video/mp4'
};

function readAuth() {
  const run = (args) => execFileSync('/usr/bin/security', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const SERVICE = keychainName('pikpak-webdav');   // 鑰匙圈裡的項目名稱，和 dav-login.sh 一致（有 DAV_AUTH 時用不到）
  try {
    const meta = run(['find-generic-password', '-s', SERVICE]);
    const pass = run(['find-generic-password', '-s', SERVICE, '-w']).replace(/\r?\n$/, '');
    const acct = (meta.match(/"acct"<blob>="([^"]*)"/) || [])[1];
    return acct && pass ? 'Basic ' + Buffer.from(acct + ':' + pass).toString('base64') : null;
  } catch {
    return null;
  }
}

function readAdmin() {
  if (!instance.name) return '';   // 母版沒填服務名稱：沒有鑰匙圈項目可讀，用 ADMIN_PASSWORD
  try { return execFileSync('/usr/bin/security', ['find-generic-password', '-s', keychainName('admin'), '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\r?\n$/, ''); }
  catch { return ''; }
}

const auth = process.env.DAV_AUTH || readAuth();
if (!auth) {
  console.log('鑰匙圈裡還沒有帳號密碼。請先執行：sh tools/dav-login.sh');
  process.exit(2);
}
const cfg = {
  origin: new URL(process.env.DAV_URL || 'https://dav.pikpak.ai').origin,
  auth,
  root: process.env.PIKPAK_ROOT || '/Video',
  mode: process.env.MEDIA_MODE === 'redirect' ? 'redirect' : 'relay',
  allowModeOverride: true,
};
const dbFile = process.env.OO_DB || fileURLToPath(new URL('../.local/oo-video.sqlite', import.meta.url));
mkdirSync(resolve(dbFile, '..'), { recursive: true });
cfg.db = openD1(dbFile);
const adminPassword = process.env.ADMIN_PASSWORD || readAdmin();
if (adminPassword) cfg.adminHash = await hashPassword(adminPassword, 20000);
else cfg.adminOpen = true;
// Workers AI 的替身：和 Cloudflare 上的 env.AI.run(模型, 輸入) 用法相同，實際交給 cf ai run 執行
if (!process.env.NO_AI) cfg.ai = {
  run(model, input) {
    const dir = mkdtempSync(join(tmpdir(), 'oo-ai-'));
    const file = join(dir, 'body.json');
    writeFileSync(file, JSON.stringify(input));
    return new Promise((ok, no) => execFile('cf', ['ai', 'run', model, '--body', '@' + file], { maxBuffer: 8 << 20, timeout: 120000 }, (err, out, errOut) => {
      try { rmSync(file, { force: true }); rmdirSync(dir); } catch {}
      // 失敗時把 cf 自己說的原因帶出去（backend/anilist.js 會寫進執行記錄），不要只留「指令失敗」
      if (err) { no(new Error('cf ai run 失敗：' + (String(errOut || '').trim().split('\n').slice(-3).join(' ') || err.message).slice(0, 300))); return; }
      try { ok(JSON.parse(out)); } catch (e) { no(e); }
    }));
  },
};
// 直播：向 Cloudflare Stream 問每個綁好的直播有沒有在播（backend/streams.js）。
// STREAM_FAKE=1 是檢查與截圖用的假回應：不連 Cloudflare，每個綁好的直播都當成正在播、312 人在看、畫面用示範圖。
cfg.streamHost = STREAM_HOST;
if (process.env.STREAM_FAKE) {
  const pics = ['v01', 'v05', 'v04'].map((n) => readFileSync(join(root, 'media', n + '.webp')));
  const seen = [];   // 每個直播輸入各用一張不同的示範圖
  const reply = (data) => new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
  Object.assign(cfg, {
    streamHost: 'stream.fake', streamTtl: 0,
    streamFetch: async (url) => {
      const [, id, what] = new URL(url).pathname.match(/^\/([0-9a-f]{32})\/(.+)$/) || [];
      if (what === 'lifecycle') { if (!seen.includes(id)) seen.push(id); return reply({ isInput: true, live: true, videoUID: id.split('').reverse().join('') }); }
      if (what === 'views') return reply({ liveViewers: 312 });
      if (what === 'thumbnails/thumbnail.jpg') { const i = Math.max(0, seen.indexOf(id.split('').reverse().join(''))); return new Response(pics[i % pics.length], { headers: { 'Content-Type': 'image/webp' } }); }
      return new Response('not found', { status: 404 });
    },
  });
  // 管理端「綁定直播」是從待用的即時輸入裡挑（FR-034）。清單是空的時候放三個示範用的，才有得挑；
  // 已經有清單（例如用 tools/stream-inputs.mjs sync 交過真的）就不動
  const store = makeStore(cfg.db);
  if (!(await store.listLiveInputs()).length) await store.setLiveInputs([1, 2, 3].map((n) => ({ id: String(n).repeat(32), name: `示範用的即時輸入 ${n}` })));
}
// R2 的影片（FR-041）：這台電腦用模擬的 R2 儲存桶（tools/r2-local.mjs），檔案放在專案裡的 .local/r2，和 Cloudflare 上的儲存桶無關。
// 真的用到 R2 時才會把模擬環境開起來。OO_R2 可以換一個資料夾（檢查用）；NO_R2=1 是完全不接 R2
const r2Local = process.env.NO_R2 ? null : lazyBucket(process.env.OO_R2 || fileURLToPath(new URL('../.local/r2', import.meta.url)));
if (r2Local) cfg.media = r2Local.bucket;
const app = createApp(cfg);

const server = createServer(async (req, res) => {
  // 先問後台：是它管的網址（片庫清單、影片內容）就由它回應
  const stop = new AbortController();
  res.on('close', () => stop.abort());   // 瀏覽器中斷（例如拖進度）時，同時停止向 PikPak 讀取
  const pass = {};
  // x-oo-name：R2 上片管線的檔名。user-agent、origin、sec-fetch-site：流量統計（母版-FR-006）要認裝置、確認是自己網站的頁面送的
  for (const k of ['range', 'accept', 'cookie', 'content-type', 'x-oo-name', 'user-agent', 'origin', 'sec-fetch-site']) if (req.headers[k]) pass[k] = req.headers[k];
  let body;
  if (!['GET', 'HEAD'].includes(req.method)) {
    // 瀏覽器傳到一半中斷（例如在管理端取消上傳）：這個請求就不處理了。不接住的話，整台開發伺服器會跟著停掉
    try { const parts = []; for await (const c of req) parts.push(c); body = Buffer.concat(parts); }
    catch { res.destroy(); return; }
  }
  let out = null;
  try {
    out = await app(new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers: pass, body, signal: stop.signal }));
  } catch {
    out = new Response('error', { status: 500 });
  }
  if (out) {
    const headers = {};
    out.headers.forEach((v, k) => { headers[k] = v; });
    res.writeHead(out.status, headers);
    const kind = req.url.match(/^\/(media|art)\/([0-9a-f]{12})/);
    if (kind) console.log(`${req.method}　${kind[1] === 'art' ? '圖片' : '影片'} ${kind[2]}　${req.headers.range || '從頭'}　→ ${out.status}`);
    if (!out.body) { res.end(); return; }
    Readable.fromWeb(out.body).on('error', () => res.destroy()).pipe(res);
    return;
  }

  // 其餘的是網站本身的檔案（和 serve.mjs 相同）
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    let file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(403).end('Forbidden'); return; }
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(data);
  } catch (e) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('找不到檔案');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`網站＋後台：http://localhost:${port}`);
  console.log(`影片來源：PikPak 的 ${cfg.root} 資料夾；送影片的方式：${cfg.mode === 'redirect' ? '直連' : '轉送'}`);
  console.log(`管理端：http://localhost:${port}/admin.html（${cfg.adminOpen ? '不用登入' : '要登入'}）`);
});

/* ---------- 直播的聊天室（WebSocket 連線）：/api/chat/直播代號 ----------
   正式站上，聊天室是 Cloudflare 的 Durable Objects（backend/chat-room.js）。這台電腦上用 miniflare 跑同一份程式（tools/chat-local.mjs），
   第一次有人連聊天室時才把它開起來。
   把關和正式站的入口（backend/worker-core.js 的 openChat）相同：只收這個網站自己的頁面發起的連線；
   用登入狀態查出這個人是誰、能不能發言（app.chat，和正式站是同一個函式）；再把連線原封不動接到那一間聊天室。
   和正式站不同的一點：這裡的聊天室讀不到會員資料，所以「會員被停用後，原本開著的連線不能再發言」這一條在這台電腦上不會生效（tests/chat-api.mjs 有檢查它）。 */
let chatLocal = null;
server.on('upgrade', async (req, socket, head) => {
  const deny = (code, text) => { socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
  const room = (req.url.match(/^\/api\/chat\/(l[0-9a-f]{10})$/) || [])[1];
  if (!room) { deny(404, 'Not Found'); return; }
  try {
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) { deny(403, 'Forbidden'); return; }
    const pass = await app.chat(new Request(`http://localhost:${port}${req.url}`, { headers: req.headers.cookie ? { cookie: req.headers.cookie } : {} }), room);
    if (pass.status !== 200) { deny(404, 'Not Found'); return; }
    chatLocal ||= import('./chat-local.mjs').then((m) => m.startChat());
    const { url } = await chatLocal;
    const up = connect(Number(url.port), url.hostname, () => {
      up.write([`GET /${room} HTTP/1.1`, `Host: ${url.host}`, 'Upgrade: websocket', 'Connection: Upgrade',
        `Sec-WebSocket-Key: ${req.headers['sec-websocket-key']}`, `Sec-WebSocket-Version: ${req.headers['sec-websocket-version'] || '13'}`,
        `x-oo-who: ${encodeURIComponent(JSON.stringify(pass.who))}`, `x-oo-session: ${pass.session}`, '', ''].join('\r\n'));
      if (head && head.length) up.write(head);
      socket.pipe(up);
      up.pipe(socket);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
    up.on('close', () => socket.destroy());
    socket.on('close', () => up.destroy());
  } catch {
    deny(500, 'Error');
  }
});
// 關掉開發伺服器時，把聊天室的執行環境一起收掉
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => {
  try { if (chatLocal) await (await chatLocal).mf.dispose(); } catch { /* 已經收掉了 */ }
  try { if (r2Local) await r2Local.close(); } catch { /* 已經收掉了 */ }
  process.exit(0);
});
