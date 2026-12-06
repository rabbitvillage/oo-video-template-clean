#!/usr/bin/env node
/*
 * PikPak WebDAV 連線測試（從這台電腦出發）
 * ------------------------------------------------------------
 * 用法：
 *   node tools/dav-check.mjs                     自動在網路硬碟裡找一支影片來測
 *   node tools/dav-check.mjs "/資料夾/檔名.mp4"    指定要測的影片（從網路硬碟最上層算起的路徑）
 *
 * 帳號密碼從這台 Mac 的「鑰匙圈」讀取，要先執行一次：sh tools/dav-login.sh
 *
 * 這支程式不會印出、也不會存下：帳號、密碼、臨時下載網址、檔名、資料夾名。
 * 只印副檔名、檔案大小、狀態碼、速度這類不含內容的資訊。
 * 它只讀取，不會上傳、移動或刪除網路硬碟裡的任何東西。
 */
import { execFileSync } from 'node:child_process';

const BASE = new URL(process.env.DAV_URL || 'https://dav.pikpak.ai');
const ORIGIN = BASE.origin;
const ROOT = BASE.pathname.replace(/\/+$/, '');   // 多數情況是空字串
import { keychainName } from './instance.mjs';
const SERVICE = keychainName('pikpak-webdav');          // 鑰匙圈裡的項目名稱，和 dav-login.sh 一致
const VIDEO = /\.(mp4|m4v|mov|mkv|webm|avi|ts|m2ts|flv|wmv)$/i;
const MB = 1024 * 1024;
const SPEED_BYTES = (Number(process.env.DAV_SPEED_MB) || 32) * MB;   // 測速時讀多少（會算進 PikPak 的流量額度）；可用 DAV_SPEED_MB 改小
const MAX_FOLDERS = 40;        // 自動找影片時，最多看幾個資料夾

// 選用：每個請求多帶一個標頭，寫法是「名稱: 內容」。透過測試用的轉送程式連線時，用它帶測試暗號。
const EXTRA = (() => {
  const m = (process.env.DAV_HEADER || '').match(/^([^:\s]+)\s*:\s*(.+)$/);
  return m ? { [m[1]]: m[2] } : {};
})();
const H = (h = {}) => ({ ...EXTRA, ...h });

const out = (s = '') => console.log(s);
const size = (n) => (n >= 1024 * MB ? (n / 1024 / MB).toFixed(2) + ' GB' : (n / MB).toFixed(1) + ' MB');
const extOf = (p) => ((p.match(/\.([a-z0-9]{2,5})$/i) || [])[1] || '無').toLowerCase();
const plain = (p) => { try { return decodeURIComponent(p); } catch { return p; } };
const drop = (r) => r.body?.cancel().catch(() => {});

// 從鑰匙圈讀出帳密，組成登入用的標頭。讀不到就回傳 null。
function readAuth() {
  const run = (args) => execFileSync('/usr/bin/security', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const meta = run(['find-generic-password', '-s', SERVICE]);
    const pass = run(['find-generic-password', '-s', SERVICE, '-w']).replace(/\r?\n$/, '');
    const acct = (meta.match(/"acct"<blob>="([^"]*)"/) || [])[1];
    if (!acct || !pass) return null;
    return 'Basic ' + Buffer.from(acct + ':' + pass).toString('base64');
  } catch {
    return null;
  }
}

async function call(url, init = {}, ms = 30000) {
  const t0 = performance.now();
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  return { r, ms: Math.round(performance.now() - t0) };
}

// 一、不帶帳密，確認伺服器在不在
async function probe() {
  out('一、伺服器（這一步不帶帳號密碼）');
  try {
    const a = await call(ORIGIN + ROOT + '/', { method: 'OPTIONS', headers: H() });
    await drop(a.r);
    out(`  ${BASE.host} 有回應，花了 ${a.ms} 毫秒`);
    const colo = a.r.headers.get('x-oo-colo');
    if (colo) out(`  這次是經由測試用的轉送程式連線，由 Cloudflare 的 ${colo} 機房處理`);
    const dav = a.r.headers.get('dav');
    out(`  是不是 WebDAV 伺服器：${dav ? '是（等級 ' + dav + '）' : '回應裡沒有標示'}`);
    const b = await call(ORIGIN + ROOT + '/', { method: 'PROPFIND', headers: H({ Depth: '0' }) });
    await drop(b.r);
    const how = (b.r.headers.get('www-authenticate') || '').split(' ')[0];
    out(`  不帶帳密讀取：狀態 ${b.r.status}${b.r.status === 401 ? '（正常，代表需要登入）' : ''}${how ? '，登入方式 ' + how : ''}`);
    return true;
  } catch (e) {
    out(`  連不上 ${BASE.host}：${e.cause?.code || e.name}`);
    return false;
  }
}

// 向伺服器要一個路徑的內容。depth '1' 是資料夾裡的東西，'0' 是這個路徑自己。
const ASK = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/></d:prop></d:propfind>';
async function propfind(path, auth, depth) {
  const { r } = await call(ORIGIN + path, {
    method: 'PROPFIND',
    headers: H({ Authorization: auth, Depth: depth, 'Content-Type': 'application/xml; charset=utf-8' }),
    body: ASK,
  });
  if (r.status !== 207) {
    await drop(r);
    throw Object.assign(new Error('propfind'), { status: r.status });
  }
  const xml = await r.text();
  const self = plain(path).replace(/\/+$/, '');
  const items = [];
  for (const m of xml.matchAll(/<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi)) {
    const block = m[1];
    const href = (block.match(/<(?:[\w-]+:)?href\b[^>]*>([^<]*)</i) || [])[1];
    if (!href) continue;
    const p = new URL(href.trim().replace(/&amp;/g, '&'), ORIGIN + '/').pathname;   // 保留伺服器給的編碼
    items.push({
      path: p,
      name: plain(p),
      self: plain(p).replace(/\/+$/, '') === self,
      dir: /<(?:[\w-]+:)?collection\b/i.test(block),
      bytes: Number((block.match(/<(?:[\w-]+:)?getcontentlength\b[^>]*>\s*(\d+)/i) || [])[1] || 0),
    });
  }
  return items;
}

// 二、登入後一層一層看資料夾，找出影片檔
async function find(auth) {
  const queue = [ROOT + '/'];
  const seen = { folders: 0, files: 0, kinds: {}, more: false };
  const videos = [];
  while (queue.length && seen.folders < MAX_FOLDERS && videos.length < 12) {
    const dir = queue.shift();
    let items;
    try {
      items = (await propfind(dir, auth, '1')).filter((it) => !it.self);
    } catch (e) {
      if (!seen.folders) throw e;   // 最上層就失敗，才算整個失敗
      continue;
    }
    seen.folders++;
    for (const it of items) {
      if (it.dir) { queue.push(it.path.endsWith('/') ? it.path : it.path + '/'); continue; }
      seen.files++;
      if (!VIDEO.test(it.name)) continue;
      const k = extOf(it.name);
      seen.kinds[k] = (seen.kinds[k] || 0) + 1;
      videos.push(it);
    }
  }
  seen.more = queue.length > 0;
  return { seen, videos };
}

// 優先挑瀏覽器最容易播的格式裡最小的一支，省流量
function pick(videos) {
  const easy = videos.filter((v) => /\.(mp4|m4v|mov)$/i.test(v.name) && v.bytes >= 50 * MB).sort((a, b) => a.bytes - b.bytes);
  return easy[0] || [...videos].sort((a, b) => b.bytes - a.bytes)[0];
}

// 三、對一支影片做三項測試
async function test(v, auth) {
  const url = ORIGIN + v.path;
  const res = { redirect: false, direct: false, seek: false, mbps: 0, relay: '' };
  out(`三、用來測試的影片：副檔名 .${extOf(v.name)}，大小 ${size(v.bytes)}`);

  // 1. 伺服器怎麼給檔案：自己送，還是轉到另一個臨時網址
  const a = await call(url, { headers: H({ Authorization: auth, Range: 'bytes=0-1023' }), redirect: 'manual' });
  await drop(a.r);
  res.relay = a.r.headers.get('x-oo-colo') || '';
  if (res.relay) {
    out(`  給檔案的方式：經由 Cloudflare 的 ${res.relay} 機房轉送（狀態 ${a.r.status}），內容來自 ${a.r.headers.get('x-oo-via') || '未標示'}`);
    out(`  Cloudflare 向 PikPak 要到回應花了 ${a.r.headers.get('x-oo-wait-ms') || '?'} 毫秒；內容類型：${a.r.headers.get('content-type') || '未標示'}`);
  } else if (a.r.status >= 300 && a.r.status < 400) {
    const loc = a.r.headers.get('location');
    res.redirect = true;
    out(`  給檔案的方式：轉到另一個臨時網址（狀態 ${a.r.status}，主機 ${loc ? new URL(loc, url).host : '未提供'}）`);
    if (loc) {
      const d = await call(new URL(loc, url).href, { headers: { Range: 'bytes=0-1023' } });   // 故意不帶帳密
      await drop(d.r);
      res.direct = d.r.status === 206 || d.r.status === 200;
      out(`  臨時網址不帶帳密能不能讀：${res.direct ? '可以' : '不行'}（狀態 ${d.r.status}，類型 ${d.r.headers.get('content-type') || '未標示'}）`);
    }
  } else {
    out(`  給檔案的方式：伺服器自己送（狀態 ${a.r.status}），沒有轉到別的網址`);
    out(`  內容類型：${a.r.headers.get('content-type') || '未標示'}；分段讀取：${a.r.headers.get('accept-ranges') || '回應裡沒有聲明'}`);
  }

  // 2. 拖進度：從影片正中間讀一小段
  const mid = Math.floor(v.bytes / 2);
  const b = await call(url, { headers: H({ Authorization: auth, Range: `bytes=${mid}-${mid + 65535}` }) });
  const got = (await b.r.arrayBuffer().catch(() => new ArrayBuffer(0))).byteLength;
  res.seek = b.r.status === 206 && (b.r.headers.get('content-range') || '').startsWith(`bytes ${mid}-`);
  out(`  拖進度（從正中間開始讀）：${res.seek ? '可以' : '不行'}（狀態 ${b.r.status}，收到 ${got} 位元組，等了 ${b.ms} 毫秒）`);

  // 3. 速度：從頭連續讀一段
  const want = Math.min(SPEED_BYTES, v.bytes);
  const t0 = performance.now();
  const c = await fetch(url, { headers: H({ Authorization: auth, Range: `bytes=0-${want - 1}` }), signal: AbortSignal.timeout(180000) });
  const t1 = performance.now();
  let n = 0;
  let broke = '';
  try {
    if (c.body) for await (const chunk of c.body) n += chunk.length;
  } catch (e) {
    broke = e.cause?.code || e.code || e.name;   // 讀到一半連線斷掉
  }
  const secs = Math.max((performance.now() - t1) / 1000, 0.001);
  res.mbps = (n * 8) / 1e6 / secs;
  res.broke = broke;
  out(`  速度：讀了 ${size(n)}，花 ${secs.toFixed(1)} 秒，約 ${res.mbps.toFixed(0)} Mbps（每秒 ${(n / MB / secs).toFixed(1)} MB）；開始回應前等了 ${Math.round(t1 - t0)} 毫秒（狀態 ${c.status}）`);
  if (broke) out(`  注意：原本要讀 ${size(want)}，讀到 ${size(n)} 時連線中斷（${broke}）`);
  out(`  這次測試大約用掉 ${size(n + got + 2048)} 的 PikPak 流量。`);
  return res;
}

// ---- 開始 ----
const now = new Date();
out(`PikPak WebDAV 連線測試　${now.toLocaleDateString('sv-SE')} ${now.toLocaleTimeString('sv-SE')}`);
out();
if (!(await probe())) process.exit(1);
out();

const auth = readAuth();
if (!auth) {
  out('二、帳號密碼');
  out('  鑰匙圈裡還沒有帳號密碼，所以只做了上面不需要登入的檢查。');
  out('  請先在終端機執行：sh tools/dav-login.sh');
  process.exit(2);
}

out('二、登入並瀏覽網路硬碟');
let target;
try {
  const arg = process.argv[2];
  if (arg) {
    const p = ROOT + '/' + arg.split('/').filter(Boolean).map(encodeURIComponent).join('/');
    const me = (await propfind(p, auth, '0'))[0];
    if (!me || me.dir) { out('  指定的路徑不是一個檔案。'); process.exit(1); }
    out('  登入成功，找到指定的檔案。');
    target = { path: p, name: arg, bytes: me.bytes };
  } else {
    const { seen, videos } = await find(auth);
    const kinds = Object.entries(seen.kinds).map(([k, n]) => `.${k} ${n} 支`).join('、') || '沒有找到影片檔';
    out(`  登入成功。看了 ${seen.folders} 個資料夾、${seen.files} 個檔案${seen.more ? '（還有資料夾沒看完）' : ''}`);
    out(`  看到的影片檔：${kinds}`);
    target = pick(videos);
  }
} catch (e) {
  if (e.status === 401 || e.status === 403) {
    out(`  登入失敗（狀態 ${e.status}）：帳號或密碼不被接受。請重新執行 sh tools/dav-login.sh`);
    process.exit(3);
  }
  out(`  瀏覽失敗：${e.status ? '狀態 ' + e.status : e.cause?.code || e.name}`);
  process.exit(1);
}
out();

if (!target) {
  out('三、沒有找到可以測試的影片。可以指定一支：node tools/dav-check.mjs "/資料夾/檔名.mp4"');
  process.exit(1);
}

let res;
try {
  res = await test(target, auth);
} catch (e) {
  out(`  測試中斷：${e.cause?.code || e.name}`);
  process.exit(1);
}
out();
out('四、摘要');
out('  登入：成功');
out(`  拖進度：${res.seek ? '可以' : '不行'}`);
out(`  速度：約 ${res.mbps.toFixed(0)} Mbps${res.broke ? '（連續讀取時曾中斷）' : ''}`);
if (res.relay) out(`  路線：這台電腦 → Cloudflare 的 ${res.relay} 機房 → PikPak`);
else out(`  直連（影片不經後台、直接給觀眾）：${res.redirect ? (res.direct ? '可行' : '有臨時網址，但不帶帳密讀不到') : '不可行，伺服器沒有給臨時網址'}`);
