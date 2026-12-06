#!/usr/bin/env node
/*
 * 隱形水印的處理工具：先在這台 Mac 上處理，再上傳（FR-043）
 * ------------------------------------------------------------
 * 給它這台電腦上的一個「作品資料夾」：裡面的影片先在 Mac 上做成 A、B 兩版（肉眼看不出差別，藏的記號相反），
 * 再把圖片與字幕、原片、兩個版本一起傳到 R2，啟用隱形水印並直接上架（FR-045）。要加水印的影片不經過網頁的上傳入口。
 * 沒有縮圖的影片，自動從影片裡截一張畫面當縮圖（影片檔名_Thumbnail.jpg），一起傳上去（FR-045）。
 * 也負責「校驗」：外流的影片是哪位會員的。
 *
 * 平常不用打這些指令：打開這台 Mac 上的「OO 水印」應用程式（apps/OO 水印.app），選作品資料夾、按「開始處理」就好，它在背後用的就是這支工具。
 *
 * 用法：
 *   node tools/wm-process.mjs put 作品資料夾 --dry-run      預演：列出會處理哪些影片、大概要多久，不處理也不上傳
 *   node tools/wm-process.mjs put 作品資料夾                處理並上傳
 *   node tools/wm-process.mjs status                       R2 裡哪些影片有隱形水印（只讀）
 *   node tools/wm-process.mjs identify 外流的影片 影片代號    校驗：讀回每一段是 A 還是 B，問網站最像哪位會員
 *   可以加的選項：
 *     --json        輸出改成一行一個 JSON 事件（給「OO 水印」應用程式讀）
 *     --as 名字      在 R2 裡用另一個作品資料夾名字（預設用這台電腦上那個資料夾的名字）
 *     --force       已經有隱形水印的影片也重做一次（預設跳過）
 *     --site http://localhost:4175   對這台電腦的開發伺服器做（預設是正式網站）
 *     --crf 21      壓縮的程度（數字越大檔案越小、畫質越差；預設 21）
 *     --seg 4       一段幾秒（預設 4）
 *
 * 開始處理之前（很快）：
 *   - 沒有縮圖的影片各截一張（已經有水印、這次跳過的也一樣），和圖片、字幕、.nfo 一起先傳
 *   - 已經有水印、還是草稿的影片直接上架（管理員按過「下架」的不動）
 * 一支影片的步驟：
 *   1. 用 Video Seal 做 A、B 兩版（tools/wm-lab/wm.py；在 .local/wm-lab/venv 裡跑）
 *   2. 兩版各切成一段一段（每段從關鍵格開始，所以可以互換），聲音兩版共用同一份
 *   3. 原片傳到 R2 的片庫（R2 裡已經有同名、同大小的就跳過），請網站同步：登記成草稿
 *   4. 兩個版本一段一段傳到 R2（wm/影片代號/批號/a 或 b/第幾段.ts），全部到了才請網站啟用
 *   5. 啟用之後才上架（上架之前是草稿，會員看不到；所以會員永遠不會拿到沒有水印的原片）
 * 之後每位會員拿到的每一段是 A 還是 B，由網站後台決定（backend/wm.js），這支工具不知道、也不需要知道。
 *
 * - 管理端的密碼從鑰匙圈讀（sh tools/admin-login.sh），不會印出來。密碼與檔案只會送到正式網站，或這台電腦自己。
 * - 需要 ffmpeg 與 .local/wm-lab（Video Seal、模型、Python 環境）。裝法與實測結果見 Docs/plan/隱形水印實測結果-2026-11-18.md。
 * - 一集 24 分鐘的 1080p 影片約 30 到 40 分鐘；工作檔暫時佔 2 到 3 GB（.local/wm-lab/work/），每一支做完或停下來都會刪掉。
 * - 只傳資料夾直接裡面的檔案（和網頁上傳相同的種類）；子資料夾不傳。這支工具不會刪除 R2 裡的任何檔案。
 * - 測試用的設定（一般不用）：對這台電腦的網站時，管理端密碼可以用 OO_ADMIN_PASSWORD 指定。
 */
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { site as SITE_URL, keychainName } from './instance.mjs';
const SITE = SITE_URL;   // 這個版本的正式網址（instance.config.json 的 domain）；母版是空的
const here = dirname(fileURLToPath(import.meta.url));
const LAB = resolve(here, '../.local/wm-lab');
const PY = join(LAB, 'venv/bin/python');
const WM = join(here, 'wm-lab/wm.py');
const PART_MAX = 16 * 1024 * 1024;   // 一段最大多少（和 backend/wm.js 相同）
const VIDEO = /\.(mp4|m4v|mov|mkv|webm)$/i;
const OK_EXT = /\.(mp4|m4v|mov|mkv|webm|png|webp|jpe?g|avif|ass|ssa|nfo)$/i;   // 和網頁上傳收的種類相同（backend/r2.js）
const isLocal = (u) => { try { const x = new URL(u); return x.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(x.hostname); } catch { return false; } };
const sizeText = (n) => (n >= 1024 ** 3 ? (n / 1024 ** 3).toFixed(2) + ' GB' : n >= 1024 ** 2 ? (n / 1024 ** 2).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const clock = (s) => { s = Math.round(s); const m = Math.floor(s / 60); return m ? `${m} 分 ${s % 60} 秒` : `${s} 秒`; };

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true; };
const option = (name) => { const i = args.indexOf(name); if (i < 0) return ''; const v = args[i + 1] || ''; args.splice(i, 2); return v; };
const dry = flag('--dry-run'), force = flag('--force');
// --json：給「OO 水印」應用程式讀。標準輸出只放一行一個 JSON 事件，給人看的文字一律改印到錯誤輸出
const asJson = flag('--json');
const emit = (o) => { if (asJson) process.stdout.write(JSON.stringify(o) + '\n'); };
if (asJson) console.log = (...a) => process.stderr.write(a.join(' ') + '\n');
// reason：錯誤的種類，給應用程式決定標題與右上角的連線狀態。offline 連不上網站；login 連得上但管理端登入不了；
// feature 連得上但網站還沒有隱形水印的功能；site 連得上但網站說暫時不能用；沒有 reason 就是和網站無關的錯誤
const stop = (msg, reason) => { console.error(msg); emit({ type: 'fatal', message: msg, ...(reason ? { reason } : {}) }); process.exit(1); };
const site = (option('--site') || SITE).replace(/\/+$/, '');
const as = option('--as');
const crf = Number(option('--crf') || 21), SEG = Number(option('--seg') || 4);
const [cmd, ...rest] = args;
if (site !== SITE && !isLocal(site)) stop(`--site 只能是 ${SITE || '這個版本的正式網址'}，或這台電腦的開發伺服器（http://localhost:連接埠）。`);
if (!(crf >= 14 && crf <= 30)) stop('--crf 要在 14 到 30 之間。');
if (!(SEG >= 2 && SEG <= 10)) stop('--seg 要在 2 到 10 之間。');

const keychain = (service) => {
  try { return execFileSync('/usr/bin/security', ['find-generic-password', '-s', service, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace(/\r?\n$/, ''); }
  catch { return ''; }
};
let cookie = '';
async function signIn() {
  if (!site) stop('這個版本還沒設定正式網址（instance.config.json 的 domain）。要連這台電腦的開發伺服器，加 --site http://localhost:連接埠。');   // 母版沒填網域：只能連這台電腦的開發伺服器
  const me = await fetch(site + '/api/admin/me').then((r) => r.json()).catch(() => null);
  if (!me) stop(`連不上網站（${site}）。`, 'offline');
  if (me.signedIn) return;
  const password = (isLocal(site) && process.env.OO_ADMIN_PASSWORD) || keychain(keychainName('admin'));
  if (!password) stop('鑰匙圈裡沒有管理端的密碼。請先執行：sh tools/admin-login.sh', 'login');
  const r = await fetch(site + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) }).catch(() => null);
  if (!r) stop(`連不上網站（${site}）。`, 'offline');
  if (!r.ok) stop(`網站的管理端沒有讓這台電腦登入（${r.status}）。鑰匙圈裡的管理端密碼可能和網站上的不一樣（改過密碼之後要重新上架才會生效）。`, 'login');
  cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
}
// 呼叫管理端。name：R2 的檔名（放在標頭）；bytes：檔案內容。連不上或網站暫時出錯（5 開頭）會再試，最多 4 次；網站明確拒絕的（4 開頭）不再試
async function api(method, path, { json, bytes, name } = {}) {
  const headers = { cookie };
  if (name) headers['x-oo-name'] = encodeURIComponent(name);
  if (bytes) headers['content-type'] = 'application/octet-stream';
  else if (method !== 'GET') headers['content-type'] = 'application/json';
  let last = '';
  for (let attempt = 1; attempt <= 4; attempt++) {
    let res = null, data = null;
    try {
      res = await fetch(site + '/api/admin' + path, { method, headers, body: bytes || (method !== 'GET' ? JSON.stringify(json || {}) : undefined), signal: AbortSignal.timeout(300000) });
      data = await res.json().catch(() => null);
    } catch (e) { last = '連線中斷（' + (e.name === 'TimeoutError' ? '等太久' : e.message) + '）'; }
    if (res) {
      if (res.ok && data) return data;
      if (res.status === 503 && data?.error) stop(`網站（${site}）說：${data.error}`, 'site');
      if (res.status === 401) stop('網站說這台電腦沒有登入管理端（401）。請確認鑰匙圈裡的管理端密碼是對的：sh tools/admin-login.sh', 'login');
      last = `網站回 ${res.status}${data?.error ? '：' + data.error : ''}`;
      if (res.status < 500) break;
    }
    if (attempt < 4) await new Promise((ok) => setTimeout(ok, attempt * 1500));
  }
  throw new Error(last || '沒有回應');
}
// 網站有沒有隱形水印的功能（還沒上架含 FR-043 的版本就沒有）：問一個不存在的影片，看它回的是「找不到這支影片」還是「沒有這個功能」
async function needFeature() {
  const r = await fetch(site + '/api/admin/videos/000000000000/watermark/identify', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' }).catch(() => null);
  const d = r ? await r.json().catch(() => ({})) : {};
  if (!r) stop(`連不上網站（${site}）。`, 'offline');
  if (/沒有這個功能/.test(d.error || '')) stop(`網站（${site}）還沒有隱形水印的功能：要先把含 FR-043 的版本上架。`, 'feature');
}
const run = (cmdName, argv, opt = {}) => {
  const r = spawnSync(cmdName, argv, { encoding: 'utf8', maxBuffer: 64 << 20, ...opt });
  if (r.error) throw new Error(`執行不了 ${cmdName}：${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmdName} 失敗：${(r.stderr || r.stdout || '').trim().split('\n').slice(-3).join(' ／ ')}`);
  return r.stdout;
};
// 跑比較久的指令（藏記號）：它印的進度交給 onLine
let running = null;   // 正在跑的子程式，按停止時要一起收掉
const live = (cmdName, argv, env = {}, onLine = null) => new Promise((ok, no) => {
  const p = spawn(cmdName, argv, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  running = p;
  let tail = '';
  p.stdout.on('data', (d) => { for (const l of String(d).split('\n')) if (l.trim()) { console.log('    ' + l.trim()); if (onLine) onLine(l.trim()); } });
  p.stderr.on('data', (d) => { tail = (tail + d).slice(-2000); });
  p.on('error', (e) => no(new Error(`執行不了 ${cmdName}：${e.message}`)));
  p.on('exit', (code) => { if (running === p) running = null; code === 0 ? ok() : no(new Error(`${cmdName} 失敗：${tail.trim().split('\n').filter((l) => !/Warning|warn|objc\[/.test(l)).slice(-3).join(' ／ ')}`)); });
});
const nameOf = (v) => [v.title || '未命名影片', v.season != null ? `第 ${v.season} 季` : '', v.episode != null ? `第 ${v.episode} 集` : ''].filter(Boolean).join(' ');
const r2Videos = async () => (await api('GET', '/state?keep')).videos.filter((v) => v.source === 'r2' && !v.missing && v.status !== 'new');
const toolState = () => ({ ffmpeg: spawnSync('ffmpeg', ['-version']).status === 0, lab: existsSync(PY) && existsSync(join(LAB, 'ckpts/y_256b_img.pth')) });
function needTools() {
  const t = toolState();
  if (!t.ffmpeg) stop('這台電腦沒有 ffmpeg（影片轉檔工具）。安裝：brew install ffmpeg');
  if (!t.lab) stop(`找不到藏記號的工具（${LAB}）。裝法見 Docs/plan/隱形水印實測結果-2026-11-18.md。`);
}
// R2 裡這個檔案在片庫裡的位置（和 backend/r2.js 的算法相同），用來找出網站登記的是哪一支
const pathOf = (into, base) => 'r2:/' + [into, base].map(encodeURIComponent).join('/');
// 刪掉一個資料夾裡的檔案與它（只有一層子資料夾），不用整個遞迴刪除
function clearDir(dir) {
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { for (const g of readdirSync(p)) unlinkSync(join(p, g)); rmdirSync(p); } else unlinkSync(p);
  }
  rmdirSync(dir);
}

/* ---------- 讀作品資料夾 ---------- */
function scanFolder(folder) {
  const dir = resolve(folder);
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { stop(`找不到這個資料夾：${dir}`); }
  const into = (as || basename(dir)).normalize('NFC').trim();
  if (!into || into.includes('/') || into === '.' || into === '..') stop('作品資料夾的名字不對（不能有斜線）。可以用 --as 指定在 R2 裡要用的名字。');
  const videos = [], assets = [], skipped = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name, 'ja'))) {
    if (e.name.startsWith('.')) continue;
    if (e.isDirectory()) { skipped.push(e.name + '/（子資料夾，沒有傳）'); continue; }
    if (!e.isFile()) continue;
    if (!OK_EXT.test(e.name)) { skipped.push(e.name + '（不是影片、圖片、字幕或 .nfo，沒有傳）'); continue; }
    const size = statSync(join(dir, e.name)).size;
    if (!size) { skipped.push(e.name + '（空的檔案，沒有傳）'); continue; }
    (VIDEO.test(e.name) ? videos : assets).push({ file: join(dir, e.name), base: e.name.normalize('NFC'), size });
  }
  return { dir, into, videos, assets, skipped };
}
// 這支影片有沒有縮圖：同一個資料夾裡，檔名是「影片檔名」或「影片檔名加 -thumb、_Thumbnail」的圖片（和 backend/pikpak.js 的規則相同）
const IMAGE = /\.(png|webp|jpe?g|avif)$/i;
const stemOf = (name) => name.replace(/\.[^.]+$/, '');
const hasThumb = (base, names) => {
  const stem = stemOf(base).normalize('NFC').toLowerCase();
  return names.some((n) => {
    const x = n.normalize('NFC').toLowerCase();
    return IMAGE.test(x) && x.startsWith(stem) && !/[\p{L}\p{N}]/u.test(x.charAt(stem.length)) && /^[-_.]?thumb(nail)?$|^$/i.test(stemOf(x).slice(stem.length));
  });
};
// 自動截的縮圖叫什麼（這台電腦的 ffmpeg 不能輸出 webp，所以用 jpg）
const thumbName = (base) => stemOf(base) + '_Thumbnail.jpg';
// 從影片約五分之一的地方開始，在接下來的 60 格裡挑最有代表性的一格（避開黑畫面與轉場的閃光），寬度最多 1280
function makeThumb(file, secs, out) {
  const at = secs && secs > 2 ? Math.min(secs * 0.2, secs - 1) : 0;
  const grab = (t) => { run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(t), '-i', file, '-vf', "thumbnail=60,scale='min(1280,iw)':-2", '-frames:v', '1', '-q:v', '3', out]); return existsSync(out) && statSync(out).size > 0; };
  if (!grab(at) && !grab(0)) throw new Error('截不到畫面');
}
const secsOf = (file) => { try { return Number(JSON.parse(run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file])).format.duration) || null; } catch { return null; } };

/* ---------- 上傳一個檔案到 R2 的片庫：一段以內一次傳完；比較大的切段、同時傳 3 段 ---------- */
async function uploadFile(f, name, partBytes, onBytes = () => {}) {
  if (f.size <= partBytes) {
    await api('PUT', '/r2/file', { name, bytes: await readFile(f.file) });
    onBytes(f.size);
    return;
  }
  const { id } = await api('POST', '/r2/upload', { name });
  const fh = await open(f.file);
  const count = Math.ceil(f.size / partBytes), parts = [];
  let next = 0, sent = 0;
  const worker = async () => {
    for (;;) {
      const n = next++;
      if (n >= count) return;
      const len = Math.min(partBytes, f.size - n * partBytes), buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, n * partBytes);
      const got = await api('PUT', `/r2/upload/${id}/${n + 1}`, { name, bytes: buf });
      parts.push({ partNumber: got.partNumber, etag: got.etag });
      sent += len;
      onBytes(sent);
    }
  };
  try {
    await Promise.all([worker(), worker(), worker()]);
    const out = await api('POST', `/r2/upload/${id}`, { name, json: { parts: parts.sort((a, b) => a.partNumber - b.partNumber) } });
    if (out.size !== f.size) throw new Error(`傳完的大小不對（R2 裡是 ${out.size}，這台電腦上是 ${f.size}）`);
  } catch (e) {
    await api('DELETE', `/r2/upload/${id}`, { name }).catch(() => {});
    throw e;
  } finally { await fh.close(); }
}

/* ---------- 一支影片：先在 Mac 上做兩版，再上傳、登記、啟用 ---------- */
// 每一步在整支裡佔的比例（照實測的時間大約分配）
const SPAN = { '藏記號（A 版）': [0, 38], '藏記號（B 版）': [38, 76], 切段: [76, 78], 上傳原片: [78, 88], 上傳兩個版本: [88, 100] };
let workNow = null;   // 正在用的工作資料夾：停下來時要刪
async function processOne(plan, f, have, partBytes, key) {
  const tell = (stage, pct) => {
    const raw = Math.max(0, Math.min(100, pct)), [a, b] = SPAN[stage] || [0, 100];
    emit({ type: 'stage', id: key, stage, pct: Math.round(raw), overall: Math.round((a + ((b - a) * raw) / 100) * 10) / 10 });
  };
  const work = join(LAB, 'work', createHash('sha1').update(plan.into + '/' + f.base).digest('hex').slice(0, 12));
  clearDir(work);
  mkdirSync(work, { recursive: true });
  workNow = work;
  const t0 = Date.now();
  console.log(`\n■ ${f.base}（${sizeText(f.size)}）`);
  const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate,avg_frame_rate:format=duration', '-of', 'json', f.file]));
  const vs = probe.streams.find((s) => s.codec_type === 'video');
  if (!vs) throw new Error('這個檔案裡沒有影像');
  const hasAudio = probe.streams.some((s) => s.codec_type === 'audio');
  const secs = Number(probe.format.duration);
  // 1. 做 A、B 兩版
  console.log(`  1/4 藏記號：${vs.width}×${vs.height}，${clock(secs)}，做 A、B 兩版…`);
  const rate = (r) => { const [n, d] = String(r || '').split('/').map(Number); return d ? n / d : 0; };
  const fps = rate(vs.r_frame_rate) >= 1 && rate(vs.r_frame_rate) <= 120 ? rate(vs.r_frame_rate) : rate(vs.avg_frame_rate) || 24;
  const frames = Math.max(1, Math.round(secs * fps));
  for (const variant of ['A', 'B']) {
    const stage = `藏記號（${variant} 版）`;
    tell(stage, 0);
    await live(PY, [WM, 'embed', f.file, join(work, variant + '.mp4'), '--variant', variant, '--crf', String(crf), '--seg', String(SEG), '--cfr'], { PYTHONWARNINGS: 'ignore' },
      (line) => { const m = line.match(/已處理 (\d+) 格/); if (m) tell(stage, (Number(m[1]) / frames) * 100); });
  }
  // 2. 切段。聲音先轉成一份，兩版用同一份（一模一樣，換版本時聲音才不會有接縫）
  console.log('  2/4 切成一段一段…');
  tell('切段', 0);
  if (hasAudio) run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', f.file, '-vn', '-c:a', 'aac', '-b:a', '160k', '-ac', '2', join(work, 'audio.m4a')]);
  const durs = {};
  for (const variant of ['a', 'b']) {
    const dir = join(work, variant);
    mkdirSync(dir, { recursive: true });
    run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', join(work, variant.toUpperCase() + '.mp4'), ...(hasAudio ? ['-i', join(work, 'audio.m4a'), '-map', '0:v', '-map', '1:a'] : ['-map', '0:v']), '-c', 'copy',
      '-f', 'hls', '-hls_time', String(SEG), '-hls_list_size', '0', '-hls_playlist_type', 'vod', '-hls_segment_type', 'mpegts', '-hls_segment_filename', join(dir, '%d.ts'), join(dir, 'index.m3u8')]);
    durs[variant] = readFileSync(join(dir, 'index.m3u8'), 'utf8').split('\n').filter((l) => l.startsWith('#EXTINF:')).map((l) => Number(l.slice(8).split(',')[0]));
  }
  if (durs.a.length !== durs.b.length || durs.a.some((d, i) => Math.abs(d - durs.b[i]) > 0.002)) throw new Error('A、B 兩版切出來的段落不一樣（段數或長度），不能互換。請回報這個情況。');
  const n = durs.a.length;
  for (const variant of ['a', 'b']) for (let i = 0; i < n; i++) {
    const size = statSync(join(work, variant, i + '.ts')).size;
    if (size > PART_MAX) throw new Error(`第 ${i} 段有 ${sizeText(size)}，超過一段的上限（16 MB）。用大一點的 --crf（例如 ${crf + 3}）再做一次。`);
  }
  // 3. 原片傳到片庫（R2 裡已經有同名、同大小的就跳過），請網站同步：登記成草稿
  const name = plan.into + '/' + f.base;
  if (have.get(name) !== f.size) {
    console.log(`  3/4 上傳原片（${sizeText(f.size)}）…`);
    tell('上傳原片', 0);
    await uploadFile(f, name, partBytes, (b) => tell('上傳原片', (b / f.size) * 100));
  } else console.log('  3/4 R2 裡已經有這支原片，不重傳');
  await api('POST', '/r2/sync');
  const v = (await r2Videos()).find((x) => x.path === pathOf(plan.into, f.base));
  if (!v) throw new Error('原片傳上去了，但網站沒有登記到這支影片（同步之後找不到）。');
  // 4. 兩個版本一段一段傳上去，全部到了才請網站啟用
  console.log(`  4/4 上傳兩個版本（${n} 段 × 2）…`);
  tell('上傳兩個版本', 0);
  const { rev } = await api('POST', `/videos/${v.id}/watermark/begin`);
  const jobs = [];
  for (let i = 0; i < n; i++) for (const variant of ['a', 'b']) jobs.push([variant, i]);
  let next = 0, done = 0;
  const worker = async () => {
    for (;;) {
      const j = next++;
      if (j >= jobs.length) return;
      const [variant, i] = jobs[j];
      await api('PUT', `/r2/wm/${v.id}/${rev}/${variant}/${i}`, { bytes: await readFile(join(work, variant, i + '.ts')) });
      tell('上傳兩個版本', (++done / jobs.length) * 100);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  const out = await api('POST', `/videos/${v.id}/watermark/ready`, { json: { rev, durs: durs.a, secs } });
  // 片長與畫面大小順便存起來（開了水印之後，管理端沒辦法再用瀏覽器直接讀原檔的片長）
  await api('POST', `/videos/${v.id}/facts`, { json: { secs, width: vs.width, height: vs.height } }).catch(() => {});
  clearDir(work);
  workNow = null;
  console.log(`  完成：${out.wm.segments} 段已啟用，兩個版本在 R2 佔 ${sizeText(out.wm.bytes)}。花了 ${clock((Date.now() - t0) / 1000)}。`);
  return { id: v.id, title: nameOf(v), segments: out.wm.segments, bytes: out.wm.bytes, took: Math.round((Date.now() - t0) / 1000) };
}

/* ---------- 校驗 ---------- */
async function identify(file, id) {
  if (!existsSync(file)) stop('找不到這個檔案：' + file);
  needTools();
  await signIn();
  const v = (await r2Videos()).find((x) => x.id === id);
  if (!v) stop('找不到這支 R2 的影片：' + id + '（用 status 看代號）');
  if (!v.wm || !v.wm.ready) stop('這支影片沒有做好的隱形水印，沒有東西可以比對。');
  const seg = v.wm.ready.durs[0];
  const out = join(LAB, 'work', `identify-${id}-${Date.now()}.json`);
  mkdirSync(dirname(out), { recursive: true });
  console.log(`讀「${file}」每一格藏的記號…`);
  await live(PY, [WM, 'detect', file, out, '--every', '3'], { PYTHONWARNINGS: 'ignore' });
  const d = JSON.parse(readFileSync(out, 'utf8'));
  unlinkSync(out);
  // 照段落平均。外流的影片開頭可能被裁過，段落的起點對不上：把起點挪一挪，挑「每一段的分數離 0 最遠」的位置
  const segScores = (shift) => {
    const sums = new Map();
    d.frames.forEach((f, i) => { const k = Math.floor((f / d.fps + shift) / seg); const e = sums.get(k) || { s: 0, n: 0 }; e.s += d.scores[i]; e.n++; sums.set(k, e); });
    const last = Math.max(...sums.keys());
    return Array.from({ length: last + 1 }, (_, k) => (sums.has(k) && sums.get(k).n >= 3 ? sums.get(k).s / sums.get(k).n : null));
  };
  let best = null;
  for (let shift = 0; shift < seg; shift += 0.1) {
    const s = segScores(shift), strength = s.filter((x) => x !== null).reduce((a, x) => a + Math.abs(x), 0) / Math.max(1, s.filter((x) => x !== null).length);
    if (!best || strength > best.strength) best = { shift, s, strength };
  }
  const res = await api('POST', `/videos/${id}/watermark/identify`, { json: { seg: best.s } });
  console.log(`影片：${nameOf(v)}；讀到 ${best.s.filter((x) => x !== null).length} 段（一段 ${seg.toFixed(2)} 秒），每一段的分數離 0 平均 ${best.strength.toFixed(3)}。`);
  if (best.strength < 0.05) console.log('  注意：分數幾乎都在 0 附近——這支影片很可能沒有藏記號，或畫質太差讀不到。');
  console.log(`比對了 ${res.tried} 種可能（每位會員 × 每個起點）。「可信」的門檻是 ${res.need}（離亂猜幾個標準差）。最像的幾位：`);
  for (const [i, p] of res.top.entries()) console.log(`  ${i + 1}. ${p.name}（${p.id}）　${p.z}　${p.used} 段裡 ${p.agree} 段和他的順序一樣，對到原片的第 ${p.k0} 段起`);
  const [a, b] = res.top;
  if (a && a.z >= res.need && (!b || b.z < res.need)) console.log(`結論：是「${a.name}」（${a.id}）的那一份。`);
  else if (a && a.z >= res.need) console.log('結論：超過門檻的不只一位——可能是幾個人的影片拼起來的。超過門檻的每一位都有嫌疑。');
  else console.log('結論：證據不夠，不能認定是誰。可能的原因：片段太短（一般要 3 分鐘以上）、不是這支影片、沒有藏記號、或畫質太差。');
}

/* ---------- 指令 ---------- */
if (cmd === 'put') {
  if (!rest[0]) stop('要處理哪一個作品資料夾？例如：node tools/wm-process.mjs put "/路徑/作品名" --dry-run');
  const plan = scanFolder(rest[0]);
  if (!plan.videos.length) stop('這個資料夾裡沒有影片（mp4、m4v、mov、mkv、webm）。');
  await signIn();
  await needFeature();
  const info = await api('GET', '/r2');
  const have = new Map(info.files.map((x) => [x.name, x.size]));
  const known = new Map((await r2Videos()).map((v) => [v.path, v]));
  // 已經有隱形水印、R2 裡的原片也和這台電腦上的一樣：跳過（--force 才重做）
  const items = plan.videos.map((f) => {
    const v = known.get(pathOf(plan.into, f.base));
    const done = !!(v && v.wm && v.wm.ready && have.get(plan.into + '/' + f.base) === f.size);
    return { ...f, secs: secsOf(f.file), skip: done && !force };
  });
  const todo = items.filter((x) => !x.skip);
  const assets = plan.assets.filter((a) => have.get(plan.into + '/' + a.base) !== a.size);
  // 沒有縮圖的影片（這台電腦的資料夾裡沒有，R2 的同一個資料夾裡也沒有）：自動截一張
  const near = [...plan.assets.map((a) => a.base), ...info.files.filter((x) => x.name.startsWith(plan.into + '/')).map((x) => x.name.slice(plan.into.length + 1))];
  const thumbs = items.filter((x) => !hasThumb(x.base, near));
  // 已經有水印、這次跳過、還是草稿的：直接上架（管理員按過「下架」的不動）
  const drafts = items.filter((x) => x.skip).map((x) => known.get(pathOf(plan.into, x.base))).filter((v) => v && v.status === 'draft' && v.wm && v.wm.on);
  const est = todo.reduce((n, x) => n + (x.secs || 1440) * 1.6, 0);
  emit({ type: 'plan', dir: plan.dir, into: plan.into, items: items.map((x) => ({ name: x.base, size: x.size, secs: x.secs, skip: x.skip })), assets: plan.assets.length, assetsToSend: assets.length, thumbs: thumbs.length, publish: drafts.length, skipped: plan.skipped, est });
  console.log(`作品資料夾：${plan.dir}\n在 R2 裡的名字：${plan.into}`);
  for (const x of items) console.log(`  ${x.skip ? '跳過（已經有隱形水印）' : '要處理'}　${x.base}　${sizeText(x.size)}${x.secs ? '，' + clock(x.secs) : ''}`);
  if (plan.assets.length) console.log(`圖片、字幕與 .nfo：${plan.assets.length} 個${assets.length < plan.assets.length ? `（${plan.assets.length - assets.length} 個 R2 裡已經有了）` : ''}`);
  if (plan.skipped.length) console.log('不會傳的：' + plan.skipped.join('、'));
  if (thumbs.length) console.log(`沒有縮圖、會自動截一張：${thumbs.map((x) => x.base).join('、')}`);
  if (drafts.length) console.log(`已經有水印、還是草稿，會直接上架：${drafts.length} 支`);
  if (dry) {
    console.log(`【預演】沒有處理也沒有上傳。正式執行時會處理 ${todo.length} 支，大約要 ${clock(est)}；做好之後直接上架。`);
    process.exit(0);
  }
  // 結束的回報裡，already 是已經有水印、跳過的支數（skipped 是讀資料夾時「不會傳的檔案」清單，不要撞名）
  if (!todo.length && !thumbs.length && !drafts.length && !assets.length) { console.log('沒有要處理的影片。'); emit({ type: 'end', done: 0, failed: 0, already: items.length, thumbs: 0, published: 0 }); process.exit(0); }
  if (todo.length) needTools();
  else if (thumbs.length && !toolState().ffmpeg) stop('這台電腦沒有 ffmpeg（影片轉檔工具）。安裝：brew install ffmpeg');
  // 按停止（應用程式送 SIGTERM）或 Ctrl+C：收掉正在跑的子程式、刪掉這一支的工作檔，再結束。
  // 沒做完的那一支不會啟用（原片如果已經傳上去，會是一支沒有水印的草稿；下次選同一個資料夾會接著做）
  let current = null;
  const quit = () => {
    if (running) { try { running.kill('SIGTERM'); } catch { /* 已經結束了 */ } }
    setTimeout(() => {
      try { if (workNow) clearDir(workNow); } catch { /* 刪不掉就留著，下次開始前會先清掉 */ }
      emit({ type: 'stopped', id: current });
      process.exit(143);
    }, 300);
  };
  process.on('SIGTERM', quit);
  process.on('SIGINT', quit);
  // 上架：失敗不算這一支沒做完（水印已經啟用了），寫明原因，到管理端按「上架」就好
  let published = 0;
  const publish = async (id, base) => {
    try { await api('PATCH', `/videos/${id}`, { json: { status: 'published' } }); published++; return true; }
    catch (e) { console.error(`  「${base}」沒有上架成功：${e.message}（到管理端按「上架」即可）`); emit({ type: 'note', message: `「${base}」沒有上架成功，到管理端按「上架」即可。` }); return false; }
  };
  // 沒有縮圖的影片先各截一張（很快），和圖片、字幕、.nfo 一起先傳（很小）
  let thumbsMade = 0;
  if (thumbs.length) {
    const tmp = join(LAB, 'work', 'thumbs-' + createHash('sha1').update(plan.into).digest('hex').slice(0, 12));
    clearDir(tmp);
    mkdirSync(tmp, { recursive: true });
    workNow = tmp;
    for (const [i, x] of thumbs.entries()) {
      emit({ type: 'note', message: `截縮圖（${i + 1}／${thumbs.length}）…` });
      const out = join(tmp, i + '.jpg');
      try {
        makeThumb(x.file, x.secs, out);
        await uploadFile({ file: out, size: statSync(out).size }, plan.into + '/' + thumbName(x.base), info.partBytes);
        thumbsMade++;
        console.log(`  縮圖：${thumbName(x.base)}`);
      } catch (e) { console.error(`  「${x.base}」截不到縮圖：${e.message}`); }
    }
    clearDir(tmp);
    workNow = null;
  }
  if (assets.length) {
    emit({ type: 'note', message: `上傳圖片與字幕（${assets.length} 個）…` });
    for (const a of assets) await uploadFile(a, plan.into + '/' + a.base, info.partBytes);
  }
  // 已經有水印的草稿：網站先同步一次（剛傳的縮圖才會算進去），再上架
  if (thumbsMade || assets.length || drafts.length) await api('POST', '/r2/sync');
  if (drafts.length) {
    emit({ type: 'note', message: `上架已經有水印的影片（${drafts.length} 支）…` });
    for (const v of drafts) await publish(v.id, nameOf(v));
  }
  let finished = 0, failed = 0;
  for (const [i, f] of todo.entries()) {
    current = f.base;
    emit({ type: 'start', id: f.base, name: f.base, index: i, total: todo.length, bytes: f.size, secs: f.secs });
    try {
      const out = await processOne(plan, f, have, info.partBytes, f.base);
      finished++;
      // 水印啟用之後才上架
      const isLive = await publish(out.id, f.base);
      emit({ type: 'done', id: f.base, name: f.base, title: out.title, videoId: out.id, segments: out.segments, bytes: out.bytes, took: out.took, isLive });
    } catch (e) {
      failed++;
      try { if (workNow) clearDir(workNow); } catch { /* 留著，下次開始前會先清掉 */ }
      workNow = null;
      console.error(`  這一支沒有做完：${e.message}`);
      emit({ type: 'error', id: f.base, name: f.base, message: e.message });
    }
  }
  current = null;
  emit({ type: 'end', done: finished, failed, already: items.length - todo.length, thumbs: thumbsMade, published });
  process.exit(failed ? 1 : 0);
} else if (cmd === 'status') {
  // R2 裡哪些影片有隱形水印。只讀
  const tools = toolState();
  await signIn();
  await needFeature();
  const list = (await r2Videos()).filter((v) => v.wm && v.wm.ready).map((v) => ({ id: v.id, name: nameOf(v), file: decodeURIComponent(String(v.path).split('/').pop() || ''),
    bytes: v.bytes, secs: v.secs || null, published: v.status === 'published', on: v.wm.on, ready: { n: v.wm.ready.n, bytes: v.wm.ready.bytes, at: v.wm.ready.at } }));
  if (asJson) emit({ type: 'status', site, at: new Date().toISOString(), tools, videos: list });
  else {
    console.log(`網站：${site}　工具：ffmpeg ${tools.ffmpeg ? '有' : '沒有'}、藏記號的工具 ${tools.lab ? '有' : '沒有'}`);
    console.log(list.length ? list.map((v) => `  ${v.id}　${v.on ? '已啟用' : '關著'}　${v.name}（${v.ready.n} 段，${sizeText(v.ready.bytes)}）`).join('\n') : '  還沒有影片有隱形水印。');
  }
} else if (cmd === 'identify') {
  if (rest.length < 2) stop('用法：node tools/wm-process.mjs identify 外流的影片 影片代號');
  await identify(resolve(rest[0]), rest[1]);
} else {
  stop('用法：node tools/wm-process.mjs put 作品資料夾 [--dry-run] ｜ status ｜ identify 外流的影片 影片代號　（說明在這個檔案開頭；加 --json 給應用程式讀）');
}
