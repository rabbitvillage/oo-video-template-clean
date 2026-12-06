#!/usr/bin/env node
/*
 * 本機串流轉送（開發與測試用）
 * ------------------------------------------------------------
 * 用法：node tools/dav-serve.mjs [連接埠]      預設 4174，然後用瀏覽器開 http://localhost:4174
 *
 * 做的事：從 PikPak 的 WebDAV 邊讀影片、邊送給這台電腦上的瀏覽器，支援拖進度。
 * 這和之後正式後台要做的「串流轉送」是同一件事，只是跑在自己的電腦上，方便開發與測試。
 *
 * - 只接受這台電腦自己的連線（127.0.0.1），別的裝置連不進來。
 * - 帳號密碼從鑰匙圈讀取（要先執行過 sh tools/dav-login.sh），不會印出來，也不會送到瀏覽器。
 * - 頁面與紀錄都不顯示檔名，只顯示副檔名與大小。
 * - 只讀取，不會改動網路硬碟裡的東西。播放會用掉 PikPak 的流量額度。
 */
import http from 'node:http';
import { Readable } from 'node:stream';
import { execFileSync } from 'node:child_process';

const PORT = Number(process.argv[2] || 4174);
const ORIGIN = new URL(process.env.DAV_URL || 'https://dav.pikpak.ai').origin;
import { keychainName } from './instance.mjs';
const SERVICE = keychainName('pikpak-webdav');   // 鑰匙圈裡的項目名稱，和 dav-login.sh 一致
// 副檔名對應的內容類型。PikPak 給的類型是通用的二進位檔，所以這裡自己補上正確的。
const TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm' };
const MB = 1024 * 1024;

const plain = (p) => { try { return decodeURIComponent(p); } catch { return p; } };
const extOf = (p) => ((plain(p).match(/\.([a-z0-9]{2,5})$/i) || [])[1] || '').toLowerCase();
const size = (n) => (n >= 1024 * MB ? (n / 1024 / MB).toFixed(2) + ' GB' : (n / MB).toFixed(1) + ' MB');

function readAuth() {
  const run = (args) => execFileSync('/usr/bin/security', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const meta = run(['find-generic-password', '-s', SERVICE]);
    const pass = run(['find-generic-password', '-s', SERVICE, '-w']).replace(/\r?\n$/, '');
    const acct = (meta.match(/"acct"<blob>="([^"]*)"/) || [])[1];
    return acct && pass ? 'Basic ' + Buffer.from(acct + ':' + pass).toString('base64') : null;
  } catch {
    return null;
  }
}

// 讀一個資料夾裡有什麼（和 dav-check.mjs 的做法相同）
const ASK = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/></d:prop></d:propfind>';
async function listDir(path, auth) {
  const r = await fetch(ORIGIN + path, {
    method: 'PROPFIND',
    headers: { Authorization: auth, Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
    body: ASK,
    signal: AbortSignal.timeout(30000),
  });
  if (r.status !== 207) {
    await r.body?.cancel().catch(() => {});
    throw Object.assign(new Error('list'), { status: r.status });
  }
  const xml = await r.text();
  const self = plain(path).replace(/\/+$/, '');
  const items = [];
  for (const m of xml.matchAll(/<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi)) {
    const href = (m[1].match(/<(?:[\w-]+:)?href\b[^>]*>([^<]*)</i) || [])[1];
    if (!href) continue;
    const p = new URL(href.trim().replace(/&amp;/g, '&'), ORIGIN + '/').pathname;
    if (plain(p).replace(/\/+$/, '') === self) continue;
    items.push({
      path: p,
      dir: /<(?:[\w-]+:)?collection\b/i.test(m[1]),
      bytes: Number((m[1].match(/<(?:[\w-]+:)?getcontentlength\b[^>]*>\s*(\d+)/i) || [])[1] || 0),
    });
  }
  return items;
}

// 一層一層找影片，瀏覽器最容易播的格式排前面
async function findVideos(auth) {
  const queue = ['/'];
  const found = [];
  let folders = 0;
  while (queue.length && folders < 20 && found.length < 30) {
    const dir = queue.shift();
    folders++;
    let items;
    try {
      items = await listDir(dir, auth);
    } catch (e) {
      if (folders === 1) throw e;
      continue;
    }
    for (const it of items) {
      if (it.dir) queue.push(it.path.endsWith('/') ? it.path : it.path + '/');
      else if (TYPES[extOf(it.path)]) found.push(it);
    }
  }
  const rank = (v) => (/^(mp4|m4v|mov)$/.test(extOf(v.path)) ? 0 : 1);
  return found.sort((a, b) => rank(a) - rank(b) || b.bytes - a.bytes);
}

const auth = readAuth();
if (!auth) {
  console.log('鑰匙圈裡還沒有帳號密碼。請先執行：sh tools/dav-login.sh');
  process.exit(2);
}
let videos;
try {
  videos = await findVideos(auth);
} catch (e) {
  console.log(`連不上或登入失敗（${e.status ? '狀態 ' + e.status : e.cause?.code || e.name}）`);
  process.exit(1);
}

const label = (v) => `.${extOf(v.path)}　${size(v.bytes)}`;
const page = (n) => `<!doctype html>
<html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>PikPak 串流測試</title>
<style>
  body { margin: 0; padding: 24px; background: #0b0b0c; color: #e8e8ea; font: 14px/1.7 -apple-system, system-ui, sans-serif; }
  h1 { font-size: 16px; font-weight: 600; margin: 0 0 12px; }
  video { display: block; width: 100%; max-height: 72vh; background: #000; border-radius: 8px; }
  p { margin: 12px 0 0; color: #a0a0a8; }
  a { color: #e8e8ea; margin-right: 16px; }
  a.on { font-weight: 600; text-decoration: none; }
</style>
<h1>PikPak 串流測試（只在這台電腦上看得到）</h1>
${videos.length
    ? `<video id="v" controls playsinline preload="metadata" src="/media/${n}"></video>
<p>目前播放：第 ${n + 1} 支　${label(videos[n])}</p>
<p>${videos.map((v, i) => `<a class="${i === n ? 'on' : ''}" href="/?n=${i}">第 ${i + 1} 支　${label(v)}</a>`).join('')}</p>`
    : '<p>網路硬碟裡沒有找到影片。</p>'}
</html>`;

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/') {
    const n = Math.min(Math.max(Number(u.searchParams.get('n')) || 0, 0), Math.max(videos.length - 1, 0));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(page(n));
    return;
  }
  const m = u.pathname.match(/^\/media\/(\d+)$/);
  const v = m && videos[Number(m[1])];
  if (!v || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404);
    res.end();
    return;
  }

  // 瀏覽器中斷（例如拖進度）時，同時停止向 PikPak 讀取，免得白白用掉流量
  const stop = new AbortController();
  res.on('close', () => stop.abort());
  const headers = { Authorization: auth };
  if (req.headers.range) headers.Range = req.headers.range;
  let up;
  try {
    up = await fetch(ORIGIN + v.path, { method: req.method, headers, signal: stop.signal });
  } catch {
    if (!res.headersSent) res.writeHead(502);
    res.end();
    return;
  }
  const out = { 'Content-Type': TYPES[extOf(v.path)], 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  for (const k of ['content-length', 'content-range']) {
    const x = up.headers.get(k);
    if (x) out[k] = x;
  }
  res.writeHead(up.status, out);
  console.log(`${req.method}　第 ${Number(m[1]) + 1} 支　${req.headers.range || '從頭'}　→ ${up.status}`);
  if (req.method === 'HEAD' || !up.body) {
    res.end();
    return;
  }
  Readable.fromWeb(up.body).on('error', () => res.destroy()).pipe(res);
}).listen(PORT, '127.0.0.1', () => {
  console.log(`本機串流測試：http://localhost:${PORT}　找到 ${videos.length} 支影片`);
});
