#!/usr/bin/env node
/*
 * R2 的上片工具：把這台電腦上一個「作品資料夾」裡的影片、圖片、字幕傳進 R2 儲存桶，再請網站登記成草稿（FR-041）
 * ------------------------------------------------------------
 * R2 的影片是獨立的一條線：不放 PikPak、不走管理端的「從 PikPak 匯入」，只經過這支工具。
 *
 * 用法：
 *   node tools/r2-upload.mjs put 作品資料夾 --dry-run   預演：只列出會傳哪些檔案，不連網站、不送出任何東西
 *   node tools/r2-upload.mjs put 作品資料夾             上傳，傳完自動同步（登記成草稿，不會自動上架）
 *   node tools/r2-upload.mjs list                      列出 R2 裡現有的檔案（只讀；整部作品的橫幅與總封面會標出來，FR-051）
 *   node tools/r2-upload.mjs sync                      只同步：請網站重新讀一次 R2 裡有什麼（在別的地方增刪過檔案之後用）
 *   可以加的選項：
 *     --as 名字     在 R2 裡用另一個資料夾名字（預設用這台電腦上那個資料夾的名字；它也會是新系列的名字）
 *     --force       R2 裡已經有同名、同大小的檔案也重傳（預設跳過，所以中斷之後重跑一次就會接著傳）
 *     --site http://localhost:4175   改傳給這台電腦的開發伺服器（預設是正式網站）
 *
 * 作品資料夾裡的擺法和 PikPak 的影片資料夾一樣（規則寫在 Docs/custom-queries/README.md 的「影片旁邊要放的檔案」）：
 *   影片（mp4、m4v、mov、mkv、webm），檔名寫 S01_E01 就會認出第 1 季第 1 集
 *   logo.webp、banner.jpg、poster.webp、影片檔名_Thumbnail.webp、影片檔名.tc.ass、影片檔名.nfo、tvshow.nfo
 * 只傳這個資料夾直接裡面的檔案；子資料夾與其他種類的檔案會列出來說明沒有傳。
 *
 * - 檔案是經由網站管理端的入口傳進 R2 的，所以要用管理員身分：管理端的密碼從鑰匙圈讀（sh tools/admin-login.sh），不會印出來。
 *   不需要 Cloudflare 的金鑰。密碼與檔案只會送到正式網站，或這台電腦自己。
 * - 大檔案切成一段一段傳（一段的大小由網站決定，目前 16 MB），同時傳 3 段；某一段失敗會自動再試。
 * - 這支工具只會「上傳」「列出」「同步」，不會刪除 R2 裡的任何東西。
 * - 測試用的設定（一般不用，tests/r2-tool.mjs 在用）：傳給這台電腦的網站時，管理端密碼可以用 OO_ADMIN_PASSWORD 指定。
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

import { site as SITE_URL, keychainName } from './instance.mjs';
const SITE = SITE_URL;   // 這個版本的正式網址（instance.config.json 的 domain）；母版是空的
const OK_EXT = /\.(mp4|m4v|mov|mkv|webm|png|webp|jpe?g|avif|ass|ssa|nfo)$/i;   // 和 backend/r2.js 收的種類相同
const VIDEO = /\.(mp4|m4v|mov|mkv|webm)$/i;
const isLocal = (u) => { try { const x = new URL(u); return x.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(x.hostname); } catch { return false; } };
const stop = (msg) => { console.error(msg); process.exit(1); };
const sizeText = (n) => (n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(2) + ' GB' : n >= 1024 ** 2 ? (n / 1024 ** 2).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const option = (name) => { const i = args.indexOf(name); if (i < 0) return ''; const v = args[i + 1] || ''; args.splice(i, 2); return v; };
const dry = flag('--dry-run');
const force = flag('--force');
const as = option('--as');
const site = (option('--site') || SITE).replace(/\/+$/, '');
const [cmd, folderArg] = args;
if (site !== SITE && !isLocal(site)) stop(`--site 只能是 ${SITE || '這個版本的正式網址'}，或這台電腦的開發伺服器（http://localhost:連接埠）。`);

const keychain = (service) => {
  try { return execFileSync('/usr/bin/security', ['find-generic-password', '-s', service, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\r?\n$/, ''); }
  catch { return ''; }
};

// 用管理員身分呼叫網站。這台電腦的開發伺服器沒設密碼時本來就進得去，不用登入
let cookie = '';
async function signIn() {
  if (!site) stop('這個版本還沒設定正式網址（instance.config.json 的 domain）。要連這台電腦的開發伺服器，加 --site http://localhost:連接埠。');   // 母版沒填網域：只能連這台電腦的開發伺服器
  const me = await fetch(site + '/api/admin/me').then((r) => r.json()).catch(() => null);
  if (!me) stop(`連不上網站（${site}）。`);
  if (me.signedIn) return;
  const password = (isLocal(site) && process.env.OO_ADMIN_PASSWORD) || keychain(keychainName('admin'));
  if (!password) stop('鑰匙圈裡沒有管理端的密碼。請先執行：sh tools/admin-login.sh');
  const r = await fetch(site + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
  if (!r.ok) stop(`網站的管理端沒有讓這台電腦登入（${r.status}）。鑰匙圈裡的管理端密碼可能和網站上的不一樣（改過密碼之後要重新上架才會生效）。`);
  cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
}

/*
 * 呼叫上片管線的入口。name：檔案的名字（作品資料夾/檔名），放在標頭、編碼過；bytes：檔案內容；json：其他資料。
 * 連不上、或網站與 R2 暫時出錯（5 開頭的狀態）會再試，最多 4 次；網站明確拒絕的（4 開頭）不再試。
 */
async function r2(method, path, { name, bytes, json } = {}) {
  const headers = { cookie };
  if (name) headers['x-oo-name'] = encodeURIComponent(name);
  if (bytes) headers['content-type'] = 'application/octet-stream';
  else if (method !== 'GET') headers['content-type'] = 'application/json';
  let last = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    let res = null, data = null;
    try {
      res = await fetch(site + '/api/admin/r2' + path, { method, headers, body: bytes || (method !== 'GET' ? JSON.stringify(json || {}) : undefined), signal: AbortSignal.timeout(300000) });
      data = await res.json().catch(() => null);
    } catch (e) { last = '連線中斷（' + (e.name === 'TimeoutError' ? '等太久' : e.message) + '）'; }
    if (res) {
      if (res.ok && data) return data;
      if (res.status === 404) stop(`網站（${site}）還沒有 R2 的上片入口：要先把這一版上架。`);
      if (res.status === 503 && data?.error) stop(`網站（${site}）說：${data.error}`);   // 還沒有接上 R2 儲存桶
      if (res.status === 401) stop('網站說這台電腦沒有登入管理端（401）。請確認鑰匙圈裡的管理端密碼是對的：sh tools/admin-login.sh');
      last = `網站回 ${res.status}${data?.error ? '：' + data.error : ''}`;
      if (res.status < 500 || res.status === 507) break;   // 明確拒絕的（檔名不對、太大…）不用再試
    }
    if (attempt < 4) await new Promise((ok) => setTimeout(ok, attempt * 1500));
  }
  throw new Error(last || '沒有回應');
}

// 讀出作品資料夾裡要傳的檔案
function plan(folder, partBytes) {
  const dir = resolve(folder);
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { stop(`找不到這個資料夾：${dir}`); }
  const into = (as || basename(dir)).normalize('NFC').trim();
  if (!into || into.includes('/')) stop('資料夾的名字不對。可以用 --as 指定在 R2 裡要用的名字（不能有斜線）。');
  const files = [], skipped = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.')) continue;   // .DS_Store 之類
    if (e.isDirectory()) { skipped.push(e.name + '/（子資料夾，沒有傳）'); continue; }
    if (!e.isFile()) continue;
    if (!OK_EXT.test(e.name)) { skipped.push(e.name + '（不是影片、圖片、字幕或 .nfo，沒有傳）'); continue; }
    const size = statSync(join(dir, e.name)).size;
    if (!size) { skipped.push(e.name + '（空的檔案，沒有傳）'); continue; }
    files.push({ file: join(dir, e.name), name: `${into}/${e.name.normalize('NFC')}`, short: e.name, size, parts: size > partBytes ? Math.ceil(size / partBytes) : 1, video: VIDEO.test(e.name) });
  }
  return { dir, into, files, skipped };
}
const table = (files) => files.map((f) => `  ${f.video ? '影片' : '　　'} ${f.short}　${sizeText(f.size)}${f.parts > 1 ? `（分 ${f.parts} 段）` : ''}${f.note ? '　' + f.note : ''}`).join('\n');

// 傳一個檔案。小的一次傳完；大的分段，同時傳 3 段
async function upload(f, partBytes) {
  if (f.parts === 1) {
    const fh = await open(f.file);
    try { const buf = Buffer.alloc(f.size); await fh.read(buf, 0, f.size, 0); await r2('PUT', '/file', { name: f.name, bytes: buf }); }
    finally { await fh.close(); }
    return;
  }
  const { id } = await r2('POST', '/upload', { name: f.name });
  const fh = await open(f.file);
  const done = [];
  let next = 1, shown = 0;
  const worker = async () => {
    for (;;) {
      const n = next++;
      if (n > f.parts) return;
      const off = (n - 1) * partBytes, len = Math.min(partBytes, f.size - off);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, off);
      const got = await r2('PUT', `/upload/${id}/${n}`, { name: f.name, bytes: buf });
      done.push({ partNumber: got.partNumber, etag: got.etag });
      const pct = Math.floor((done.length / f.parts) * 10);
      if (pct > shown) { shown = pct; console.log(`    已傳 ${done.length}/${f.parts} 段`); }
    }
  };
  try {
    await Promise.all([worker(), worker(), worker()]);
    const out = await r2('POST', `/upload/${id}`, { name: f.name, json: { parts: done.sort((a, b) => a.partNumber - b.partNumber) } });
    if (out.size !== f.size) throw new Error(`傳完的大小不對（R2 裡是 ${out.size}，這台電腦上是 ${f.size}）`);
  } catch (e) {
    await r2('DELETE', `/upload/${id}`, { name: f.name }).catch(() => {});   // 傳到一半失敗：把已經傳的各段丟掉，不佔空間
    throw e;
  } finally { await fh.close(); }
}

async function sync() {
  const s = await r2('POST', '/sync');
  const drafts = (s.videos || []).filter((v) => v.source === 'r2' && v.status === 'draft').length;
  console.log(`已同步（${site}）：R2 裡共 ${s.r2.objects} 個檔案（${sizeText(s.r2.bytes)}），其中影片 ${s.r2.videos} 支；這次新登記 ${s.r2.added} 支草稿。`);
  if (drafts) console.log(`片庫裡現在有 ${drafts} 支 R2 的草稿。到管理端（${site}/admin.html）找帶「R2」標籤的影片，確認後再上架。`);
}

if (cmd === 'put') {
  if (!folderArg) stop('要傳哪一個資料夾？例如：node tools/r2-upload.mjs put "/路徑/作品名" --dry-run');
  if (dry) {
    const p = plan(folderArg, 16 * 1024 * 1024);
    console.log(`【預演】沒有連網站，沒有送出任何東西。\n資料夾：${p.dir}\n在 R2 裡的資料夾名字（也是新系列的名字）：${p.into}`);
    console.log(p.files.length ? `正式執行時會傳這 ${p.files.length} 個檔案，共 ${sizeText(p.files.reduce((n, f) => n + f.size, 0))}：\n${table(p.files)}` : '這個資料夾裡沒有可以傳的檔案。');
    if (p.skipped.length) console.log('不會傳的：\n' + p.skipped.map((s) => '  ' + s).join('\n'));
    console.log(`正式執行時：用管理員身分登入 ${site}，把檔案傳進 R2 儲存桶；R2 裡已經有同名、同大小的會跳過${force ? '（這次加了 --force，會重傳）' : ''}。\n傳完後請網站同步：影片登記成草稿，不會自動上架。`);
  } else {
    await signIn();
    const info = await r2('GET', '');
    const p = plan(folderArg, info.partBytes);
    if (!p.files.length) stop('這個資料夾裡沒有可以傳的檔案（影片、圖片、.ass 字幕、.nfo）。');
    const have = new Map(info.files.map((f) => [f.name, f.size]));
    const todo = p.files.filter((f) => force || have.get(f.name) !== f.size);
    const same = p.files.length - todo.length;
    for (const f of todo) if (have.has(f.name)) f.note = '（R2 裡已有同名的，大小不同，會換掉）';
    console.log(`資料夾：${p.dir}\n在 R2 裡的資料夾名字：${p.into}`);
    if (same) console.log(`R2 裡已經有、大小也一樣的 ${same} 個檔案跳過。`);
    if (p.skipped.length) console.log('不會傳的：\n' + p.skipped.map((s) => '  ' + s).join('\n'));
    let sent = 0;
    for (const [i, f] of todo.entries()) {
      console.log(`（${i + 1}/${todo.length}）${f.short}　${sizeText(f.size)}${f.parts > 1 ? `，分 ${f.parts} 段` : ''}${f.note || ''}`);
      try { await upload(f, info.partBytes); sent++; }
      catch (e) { console.error(`這個檔案沒有傳成功：${e.message}\n已經傳好的 ${sent} 個檔案留在 R2 裡；修正之後再執行一次同樣的指令，會從沒傳好的接著傳。`); process.exit(1); }
    }
    console.log(todo.length ? `傳好了 ${sent} 個檔案。` : '沒有需要傳的檔案。');
    await sync();
  }
} else if (cmd === 'list') {
  await signIn();
  const info = await r2('GET', '');
  const total = info.files.reduce((n, f) => n + f.size, 0);
  console.log(info.files.length ? `R2 裡現在有 ${info.files.length} 個檔案，共 ${sizeText(total)}（${site}）：\n${info.files.map((f) => `  ${f.name}　${sizeText(f.size)}　${f.uploaded.slice(0, 10)}${f.role ? `　← 整部作品的${f.role === 'banner' ? '橫幅' : '總封面'}${f.use ? '' : '（有好幾張，這張沒用到）'}` : ''}`).join('\n')}` : `R2 裡現在沒有檔案（${site}）。`);
} else if (cmd === 'sync') {
  if (dry) console.log(`【預演】沒有送出任何東西。正式執行時會請網站（${site}）重新讀一次 R2 裡有什麼，把還沒登記的影片登記成草稿。`);
  else { await signIn(); await sync(); }
} else {
  stop('用法：node tools/r2-upload.mjs put 作品資料夾 [--dry-run] [--as 名字] [--force] ｜ list ｜ sync　（說明在這個檔案開頭）');
}
