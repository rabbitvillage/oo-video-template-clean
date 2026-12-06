// R2 上片工具（tools/r2-upload.mjs）的檢查（FR-041）：不連 Cloudflare、不連 PikPak、不碰正式網站
// 用法：node tests/r2-tool.mjs
// 做法：開一台開發伺服器（4180；暫時的資料庫、模擬的 R2 儲存桶放在暫時的資料夾、測試用的管理員密碼、PikPak 故意連不上），
//       在暫時的資料夾做一個「作品資料夾」，然後實際執行工具，看它傳了什麼、印了什麼。不用鑰匙圈：密碼是這裡隨便取的假值。
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 4180, SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-' + '密碼';
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-r2-tool-'));

/* ---------- 這台電腦上的作品資料夾 ---------- */
const MB = 1024 * 1024;
const folder = join(tmp, '作品丙');
mkdirSync(join(folder, 'extras'), { recursive: true });
const BIG = Buffer.from(new Uint8Array(20 * MB + 77).map((_, i) => (i * 13 + (i >> 9)) % 253));   // 20 MB 多：超過一段（16 MB），會分兩段
const put = (name, body) => writeFileSync(join(folder, name), body);
put('作品丙_S01_E01.mp4', BIG);
put('作品丙_S01_E02.mp4', Buffer.from('episode-2'));
put('logo.webp', Buffer.from('logo-v1'));
put('作品丙_S01_E01_Thumbnail.webp', Buffer.from('thumb-1'));
put('作品丙_S01_E01.tc.ass', Buffer.from('[Script Info]\n'));
put('.DS_Store', Buffer.from('x'));          // 隱藏檔：不傳，也不用提
put('筆記.txt', Buffer.from('x'));            // 不收的種類：不傳，要說明
put('空的.mp4', Buffer.alloc(0));             // 空的檔案：不傳，要說明
writeFileSync(join(folder, 'extras', '花絮.mp4'), Buffer.from('x'));   // 子資料夾：不傳，要說明

/* ---------- 暫時的網站（開發伺服器）。PikPak 指到一個連不上的位置：R2 這條線不靠它 ---------- */
const startSite = (port, extra = {}) => new Promise((good, bad) => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(port)], {
    env: { ...process.env, OO_DB: join(mkdtempSync(join(tmpdir(), 'oo-r2-site-')), 't.sqlite'), OO_R2: join(tmp, 'bucket-' + port), ADMIN_PASSWORD: PASSWORD, DAV_URL: 'http://127.0.0.1:9', DAV_AUTH: 'Basic eDp4', NO_AI: '1', NODE_NO_WARNINGS: '1', ...extra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  p.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) good(p); });
  p.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});
const server = await startSite(PORT);
let cookie = '';
const site = async (method, path, body, headers = {}) => {
  const r = await fetch(SITE + path, { method, headers: { 'content-type': 'application/json', cookie, ...headers }, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie(); if (sc.length) cookie = sc[0].split(';')[0];
  return r;
};
await site('POST', '/api/admin/login', { password: PASSWORD });
const inR2 = async () => (await (await site('GET', '/api/admin/r2')).json()).files;
const state = async () => (await site('GET', '/api/admin/state')).json();

/* ---------- 執行工具 ---------- */
const tool = (args, env = {}) => new Promise((done) => {
  const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/r2-upload.mjs', import.meta.url)), ...args], { env: { ...process.env, OO_ADMIN_PASSWORD: PASSWORD, NODE_NO_WARNINGS: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('exit', (code) => done({ code, out, err, all: out + err }));
});
const local = ['--site', SITE];

let other = null;
try {
  let t = await tool([]);
  ok('沒給指令：印出用法，結束碼不是 0', t.code === 1 && /用法/.test(t.err), t);
  t = await tool(['put', folder, '--site', 'https://example.com']);
  ok('--site 指到別的網站：拒絕（密碼與檔案不會送到別的地方）', t.code === 1 && /只能是/.test(t.err), t);
  t = await tool(['put', join(tmp, '沒有這個資料夾'), ...local]);
  ok('資料夾不存在：說找不到，結束碼不是 0', t.code === 1 && /找不到這個資料夾/.test(t.err), t);

  /* 預演 */
  t = await tool(['put', folder, '--dry-run', ...local]);
  ok('預演：說明沒有送出任何東西，列出會傳的 5 個檔案與資料夾名字', t.code === 0 && /【預演】/.test(t.out) && /會傳這 5 個檔案/.test(t.out) && /作品丙_S01_E01\.mp4/.test(t.out) && /分 2 段/.test(t.out) && /作品丙/.test(t.out), t);
  ok('預演：不收的檔案、空的檔案、子資料夾都說明不會傳；隱藏檔不提', /筆記\.txt/.test(t.out) && /空的\.mp4/.test(t.out) && /extras\//.test(t.out) && !/DS_Store/.test(t.out), t.out);
  ok('預演之後：R2 裡什麼都沒有', (await inR2()).length === 0, await inR2());

  /* 正式上傳 */
  t = await tool(['put', folder, ...local]);
  let files = await inR2();
  ok('上傳：結束碼 0，說傳好了 5 個檔案、新登記 2 支草稿', t.code === 0 && /傳好了 5 個檔案/.test(t.out) && /新登記 2 支草稿/.test(t.out), t);
  ok('上傳：畫面上沒有出現管理端的密碼', !t.all.includes(PASSWORD));
  ok('R2 裡剛好是那 5 個檔案，都放在「作品丙/」底下，大小正確', files.length === 5 && files.every((f) => f.name.startsWith('作品丙/')) && files.find((f) => f.name === '作品丙/作品丙_S01_E01.mp4')?.size === BIG.length && !files.some((f) => /筆記|空的|花絮|DS_Store/.test(f.name)), files);
  let s = await state();
  const mine = s.videos.filter((v) => v.source === 'r2').sort((a, b) => a.episode - b.episode);
  ok('片庫：兩支 R2 的草稿，歸在系列「作品丙」，第 1 季第 1、2 集，第 1 集有縮圖與字幕', mine.length === 2 && mine.every((v) => v.status === 'draft' && v.form === 'episode' && v.season === 1) && mine[0].episode === 1 && mine[1].episode === 2 && s.series.some((x) => x.name === '作品丙' && x.id === mine[0].series) && !!mine[0].thumb && mine[0].subs.length === 1 && !!mine[0].logo, mine.map((v) => ({ st: v.status, form: v.form, s: v.season, e: v.episode, thumb: v.thumb, subs: v.subs?.length, logo: v.logo })));
  ok('PikPak 連不上也不影響：管理端照實顯示 PikPak 有問題，R2 的影片照樣在', s.source.ok === false && s.source.r2.files === 2, s.source);
  const back = Buffer.from(await (await fetch(SITE + '/media/' + mine[0].id, { headers: { cookie } })).arrayBuffer());
  ok('分兩段傳上去的那支影片，從網站讀回來和這台電腦上的一模一樣（20 MB）', back.equals(BIG), back.length);
  const part = await fetch(SITE + '/media/' + mine[0].id, { headers: { cookie, range: `bytes=${16 * MB - 5}-${16 * MB + 4}` } });
  ok('跨過兩段交界的地方拖進度：206，內容正確', part.status === 206 && Buffer.from(await part.arrayBuffer()).equals(BIG.subarray(16 * MB - 5, 16 * MB + 5)), part.status);

  /* 重跑、換掉、另一個名字 */
  t = await tool(['put', folder, ...local]);
  ok('同一個資料夾再跑一次：5 個都跳過，沒有重傳，沒有新登記', t.code === 0 && /5 個檔案跳過/.test(t.out) && /沒有需要傳的檔案/.test(t.out) && /新登記 0 支/.test(t.out), t.out);
  put('logo.webp', Buffer.from('logo-version-2'));
  t = await tool(['put', folder, ...local]);
  files = await inR2();
  ok('改過的檔案（大小不同）：只重傳那一個，並說明會換掉', t.code === 0 && /4 個檔案跳過/.test(t.out) && /會換掉/.test(t.out) && /傳好了 1 個檔案/.test(t.out) && files.find((f) => f.name === '作品丙/logo.webp')?.size === 14, { out: t.out, logo: files.find((f) => f.name === '作品丙/logo.webp') });
  t = await tool(['put', folder, '--force', ...local]);
  ok('--force：5 個全部重傳，片庫裡的影片沒有變成兩份', t.code === 0 && /傳好了 5 個檔案/.test(t.out) && (await state()).videos.filter((v) => v.source === 'r2').length === 2, t.out);
  t = await tool(['put', folder, '--as', '作品丙 第二季', ...local]);
  s = await state();
  ok('--as：用指定的名字當 R2 裡的資料夾，也建了同名的系列', t.code === 0 && (await inR2()).filter((f) => f.name.startsWith('作品丙 第二季/')).length === 5 && s.series.some((x) => x.name === '作品丙 第二季') && s.videos.filter((v) => v.source === 'r2').length === 4, { series: s.series.map((x) => x.name), n: s.videos.filter((v) => v.source === 'r2').length });
  t = await tool(['put', folder, '--as', '甲/乙', ...local]);
  ok('--as 的名字裡有斜線：拒絕', t.code === 1 && /名字不對/.test(t.err), t);

  /* 列出、同步 */
  t = await tool(['list', ...local]);
  ok('list：列出 10 個檔案與總大小', t.code === 0 && /現在有 10 個檔案/.test(t.out) && /作品丙\/作品丙_S01_E02\.mp4/.test(t.out), t.out);
  t = await tool(['sync', '--dry-run', ...local]);
  ok('sync 的預演：說明沒有送出任何東西', t.code === 0 && /【預演】/.test(t.out), t.out);
  t = await tool(['sync', ...local]);
  ok('sync：回報 R2 裡的檔案數與影片數，沒有新登記的', t.code === 0 && /共 10 個檔案/.test(t.out) && /影片 4 支/.test(t.out) && /新登記 0 支/.test(t.out), t.out);
  t = await tool(['list', ...local], { OO_ADMIN_PASSWORD: '錯的密碼' });
  ok('管理端密碼不對：說明登入不了，結束碼不是 0，畫面上沒有密碼', t.code === 1 && /沒有讓這台電腦登入/.test(t.err) && !t.all.includes('錯的密碼'), t);

  /* 上傳的入口要標明是檔案、要帶檔名：用一般的 JSON 請求碰不到 */
  const r = await site('PUT', '/api/admin/r2/file', { x: 1 }, { 'x-oo-name': encodeURIComponent('作品丙/偷放的.mp4') });
  ok('用 JSON 的請求打上傳入口：被擋（415），R2 裡沒有多東西', r.status === 415 && (await inR2()).length === 10, r.status);

  /* 沒有接上 R2 的網站 */
  other = await startSite(PORT + 1, { NO_R2: '1' });
  t = await tool(['put', folder, '--site', `http://localhost:${PORT + 1}`]);
  ok('網站沒有接上 R2 儲存桶：照網站說的原因停下來，結束碼不是 0', t.code === 1 && /還沒有接上 R2 儲存桶/.test(t.err), t);
  void readFileSync;
} finally {
  server.kill('SIGTERM');
  if (other) other.kill('SIGTERM');
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
