// 「OO 水印」應用程式的檢查（FR-043）：不開視窗，用程式的檢查模式照按鈕的流程真的跑——
//   打開 → 選作品資料夾 → 開始處理 → 先在 Mac 上做兩版、再上傳、啟用 → 處理完成；
//   另一個資料夾：開始處理 → 做到一部分按停止 → 什麼都沒有傳上去、工作檔刪掉、處理程序都收掉；
//   出錯時（連不上、登入不了、網站還沒有水印功能）：標題照原因寫，右上角的連線狀態和標題不矛盾；
//   做好的直接上架、沒有縮圖的自動截一張（FR-045）；已經有水印、只缺縮圖或還是草稿的：「補上」
// 用法：node tests/wm-app.mjs        （約 3 到 5 分鐘；要先 sh tools/build-wm-app.sh，需要 ffmpeg 與 .local/wm-lab，沒有就略過）
// 不連 Cloudflare、不連 PikPak、不碰正式網站：自己開一台開發伺服器（4188；暫時的資料庫、模擬的 R2 儲存桶）。
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const APP = join(root, 'apps/OO 水印.app/Contents/MacOS/OOWatermark');
const CLIP = join(root, '.local/wm-lab/out/wingit/clip.mp4');
if (!existsSync(APP) || !existsSync(CLIP) || !existsSync(join(root, '.local/wm-lab/venv/bin/python')) || spawnSync('ffmpeg', ['-version']).status !== 0) {
  console.log('略過：還沒有建好應用程式（sh tools/build-wm-app.sh），或這台電腦沒有實測用的工具與影片。');
  process.exit(0);
}
const PORT = 4188, SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-' + '密碼';
let pass = 0, fail = 0;
const t = (name, ok, got) => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-wm-app-'));
const ff = (args) => { if (spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]).status !== 0) throw new Error('ffmpeg 失敗'); };
const folder = (name, from) => {
  const dir = join(tmp, name);
  mkdirSync(dir);
  ff(['-ss', String(from), '-t', '14', '-i', CLIP, '-c:v', 'libx264', '-preset', 'fast', '-crf', '16', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', join(dir, `${name}_S01_E01.mp4`)]);
  ff(['-ss', String(from + 5), '-i', CLIP, '-frames:v', '1', '-q:v', '3', join(dir, 'banner.jpg')]);
  return dir;
};
const one = folder('作品癸', 50), two = folder('作品子', 70);

const server = spawn(process.execPath, [join(root, 'tools/dev.mjs'), String(PORT)], {
  env: { ...process.env, OO_DB: join(tmp, 't.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, DAV_URL: 'http://127.0.0.1:9', DAV_AUTH: 'Basic eDp4', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((ok, bad) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) ok(); });
  server.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});
const watchdog = setTimeout(() => { console.log('\n✗ 超過 12 分鐘沒有跑完，中止。'); server.kill('SIGTERM'); process.exit(1); }, 720000);

let cookie = '';
const api = async (method, path, body) => {
  const r = await fetch(SITE + '/api/admin' + path, { method, headers: { 'content-type': 'application/json', cookie }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  const sc = r.headers.getSetCookie(); if (sc.length) cookie = sc[0].split(';')[0];
  return r.json();
};
// 用檢查模式開應用程式：它印的每一行就是畫面最上面那一塊的變化
// env：要換掉的設定（例如換網站、換密碼）
const app = (...args) => new Promise((done) => {
  const env = typeof args.at(-1) === 'object' ? args.pop() : {};
  const p = spawn(APP, ['--check', ...args], { env: { ...process.env, OO_WM_SITE: SITE, OO_ADMIN_PASSWORD: PASSWORD, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('exit', (code) => done({ code, lines: out.split('\n').filter(Boolean), err }));
});
const work = () => (existsSync(join(root, '.local/wm-lab/work')) ? readdirSync(join(root, '.local/wm-lab/work')).filter((f) => !f.startsWith('identify-')) : []);

try {
  await api('POST', '/login', { password: PASSWORD });

  console.log('\n打開程式');
  let r = await app('status');
  t('畫面最上面寫「選一個作品資料夾」', r.code === 0 && r.lines[0] === 'STATUS idle 選一個作品資料夾', r);
  t('右上角寫「已連上 localhost」', r.lines[1] === 'SITE 已連上 localhost', r.lines);

  console.log('\n出錯時：標題照原因寫，右上角不矛盾');
  r = await app('status', { OO_ADMIN_PASSWORD: '不對的密碼' });
  t('密碼不對：標題「管理端登入不了」，右上角「已連上」', r.lines[0] === 'STATUS problem 管理端登入不了' && r.lines[1] === 'SITE 已連上 localhost', r.lines);
  const closed = createServer();   // 先占一個連接埠再關掉，確定那裡沒有網站
  await new Promise((ok) => closed.listen(0, '127.0.0.1', ok));
  const closedPort = closed.address().port;
  await new Promise((ok) => closed.close(ok));
  r = await app('status', { OO_WM_SITE: `http://localhost:${closedPort}` });
  t('連不上：標題「連不上網站」，右上角「連不上」', r.lines[0] === 'STATUS problem 連不上網站' && r.lines[1] === 'SITE 連不上 localhost', r.lines);
  // 假的舊版網站：登入正常，但問隱形水印時回「沒有這個功能」（上架含 FR-043 的版本之前的正式站就是這樣）
  const old = createServer((q, s) => {
    s.setHeader('content-type', 'application/json');
    if (q.url === '/api/admin/me') return s.end(JSON.stringify({ signedIn: true, ready: true }));
    s.statusCode = 404;
    s.end(JSON.stringify({ error: '沒有這個功能。' }));
  });
  await new Promise((ok) => old.listen(0, '127.0.0.1', ok));
  r = await app('status', { OO_WM_SITE: `http://localhost:${old.address().port}` });
  await new Promise((ok) => old.close(ok));
  t('網站還沒有水印功能：標題「網站還不能用隱形水印」，右上角「已連上」', r.lines[0] === 'STATUS problem 網站還不能用隱形水印' && r.lines[1] === 'SITE 已連上 localhost', r.lines);

  console.log('\n選資料夾、開始處理到完成');
  r = await app('put', one);
  const stages = r.lines.filter((l) => l.startsWith('STAGE')).map((l) => l.split(' ')[2]);
  t('選了資料夾：寫「「作品癸」：1 支要處理」', r.lines.includes('PLAN planned 「作品癸」：1 支要處理'), r.lines);
  t('按「開始處理」：先傳圖片，再依序是藏記號（A 版）、藏記號（B 版）、切段、上傳原片、上傳兩個版本', r.lines.some((l) => l.startsWith('NOTE 上傳圖片與字幕')) && ['藏記號（A', '藏記號（B', '切段', '上傳原片', '上傳兩個版本'].every((s, i, all) => stages.findIndex((x) => x.startsWith(s)) === i), stages);
  t('做完：畫面寫「處理完成」', r.lines.includes('END done 處理完成') && r.lines.at(-1) === 'AFTER done 處理完成', r.lines.slice(-3));
  const v = (await api('GET', '/state?keep')).videos.find((x) => x.source === 'r2' && x.folder === '作品癸');
  t('網站那邊：隱形水印已打開並啟用，而且直接上架了', v && v.status === 'published' && v.wm.on && v.wm.ready?.n > 0, v && { status: v.status, wm: v.wm });
  const thumb = '作品癸/作品癸_S01_E01_Thumbnail.jpg';
  t('沒有縮圖：自動截了一張傳上去，網站也認得（這支影片有 thumb）', (await api('GET', '/r2')).files.some((f) => f.name === thumb) && !!v.thumb, v && v.thumb);
  t('按「開始處理」之後先截縮圖，畫面寫「截縮圖（1／1）…」', r.lines.includes('NOTE 截縮圖（1／1）…'), r.lines.filter((l) => l.startsWith('NOTE')));
  t('這台電腦上的工作檔已經刪掉', work().length === 0, work());
  r = await app('status');
  t('再打開程式：還是「選一個作品資料夾」（下面的清單有這支）', r.lines[0] === 'STATUS idle 選一個作品資料夾', r.lines);

  console.log('\n已經有水印、只缺縮圖又還是草稿：「補上」');
  await fetch(SITE + '/api/admin/r2/file', { method: 'DELETE', headers: { cookie, 'x-oo-name': encodeURIComponent(thumb) } });
  await api('PATCH', '/videos/' + v.id, { status: 'draft' });
  await api('POST', '/r2/sync');
  r = await app('put', one);
  t('選同一個資料夾：寫「都已經有隱形水印了」，按「補上」', r.lines.includes('PLAN planned-fix 「作品癸」的影片都已經有隱形水印了'), r.lines);
  t('補上之後：畫面寫「補好了」，沒有重做水印', r.lines.includes('END fixed 補好了') && !r.lines.some((l) => l.startsWith('STAGE')), r.lines);
  const v2 = (await api('GET', '/state?keep')).videos.find((x) => x.id === v.id);
  t('縮圖補回來了，影片也上架了；水印還是同一批', (await api('GET', '/r2')).files.some((f) => f.name === thumb) && v2.status === 'published' && !!v2.thumb && v2.wm.ready?.rev === v.wm.ready?.rev, v2 && { status: v2.status, thumb: v2.thumb, rev: [v.wm.ready?.rev, v2.wm.ready?.rev] });
  await api('PATCH', '/videos/' + v.id, { status: 'unpublished' });
  r = await app('put', one);
  const v3 = (await api('GET', '/state?keep')).videos.find((x) => x.id === v.id);
  t('管理員按過「下架」的：不會被自動上架回去，也沒有東西要補', r.lines.includes('PLAN planned-none 「作品癸」的影片都已經有隱形水印了') && v3.status === 'unpublished', { lines: r.lines, status: v3.status });

  console.log('\n另一個資料夾：處理到一半按停止');
  r = await app('stop', two);
  await new Promise((ok) => setTimeout(ok, 1500));
  const leftover = spawnSync('pgrep', ['-f', 'tools/wm-lab/wm.py embed']).stdout?.toString().trim();
  const files = (await api('GET', '/r2')).files.map((f) => f.name);
  t('按「停止」之後：回到「「作品子」：1 支要處理」，可以再按開始', r.lines.includes('STOP') && r.lines.at(-1) === 'AFTER planned 「作品子」：1 支要處理', r.lines);
  t('停止之後：影片還沒傳上去、網站上沒有登記（藏記號時就停了）', !files.includes('作品子/作品子_S01_E01.mp4') && !(await api('GET', '/state?keep')).videos.some((x) => x.folder === '作品子'), files);
  t('停止之後：這台電腦上的工作檔刪掉了', work().length === 0, work());
  t('停止之後：藏記號的程式也收掉了，沒有留在背景跑', !leftover, leftover);
} catch (e) {
  fail++;
  console.log('  ✗ 檢查中途出錯：' + (e.stack || e.message));
} finally {
  clearTimeout(watchdog);
  server.kill('SIGTERM');
}
console.log(`\n${fail ? '有 ' + fail + ' 項沒通過' : '全部通過'}（共 ${pass + fail} 項）`);
process.exit(fail ? 1 : 0);
