// 隱形水印從頭到尾的實際測試（FR-043）：先在 Mac 上處理作品資料夾、上傳、啟用，再真的以會員身分抓影片、做盜錄處理、校驗是誰
// 用法：node tests/wm-e2e.mjs            （約 6 到 8 分鐘；需要 ffmpeg 與 .local/wm-lab，沒有就略過）
// 不連 Cloudflare、不連 PikPak、不碰正式網站：自己開一台開發伺服器（4184；暫時的資料庫、模擬的 R2 儲存桶、PikPak 故意連不上）。
// 影片用實測留下的兩分鐘公開動畫（.local/wm-lab/out/wingit/clip.mp4）。
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const CLIP = join(root, '.local/wm-lab/out/wingit/clip.mp4');
if (!existsSync(CLIP) || !existsSync(join(root, '.local/wm-lab/venv/bin/python')) || spawnSync('ffmpeg', ['-version']).status !== 0) {
  console.log('略過：這台電腦沒有實測用的工具或影片（.local/wm-lab、ffmpeg）。這個測試只能在裝好那些東西的電腦上跑。');
  process.exit(0);
}
const ff = (args) => { const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' }); if (r.status !== 0) throw new Error('ffmpeg 失敗：' + r.stderr.trim().split('\n').slice(-2).join(' ')); };
const PORT = 4184, SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-' + '密碼';
let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const tmp = mkdtempSync(join(tmpdir(), 'oo-wm-e2e-'));

const server = spawn(process.execPath, [join(root, 'tools/dev.mjs'), String(PORT)], {
  env: { ...process.env, OO_DB: join(tmp, 't.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, DAV_URL: 'http://127.0.0.1:9', DAV_AUTH: 'Basic eDp4', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverErr = '';
server.stderr.on('data', (d) => { serverErr = (serverErr + d).slice(-4000); });   // 伺服器的錯誤訊息留著，出錯時印出來
await new Promise((good, bad) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) good(); });
  server.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});
const watchdog = setTimeout(() => { console.log('\n✗ 超過 20 分鐘沒有跑完，中止。'); server.kill('SIGTERM'); process.exit(1); }, 20 * 60000);

const jar = () => ({ cookie: '' });
const boss = jar(), amy = jar(), bob = jar();
// 這個測試中間會同步跑 ffmpeg 好幾十秒，期間伺服器會把閒置的連線關掉；下一個請求如果拿到那條舊連線會直接失敗，所以連線失敗時重送一次
const call = async (who, method, path, body) => {
  const send = () => fetch(SITE + path, { method, headers: { ...(method === 'GET' ? {} : { 'content-type': 'application/json' }), cookie: who.cookie }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) });
  let r;
  try { r = await send(); } catch { await new Promise((ok) => setTimeout(ok, 300)); r = await send(); }
  const sc = r.headers.getSetCookie(); if (sc.length) who.cookie = sc.map((c) => c.split(';')[0]).join('; ');
  return r;
};
const tool = (script, args) => new Promise((done) => {
  const p = spawn(process.execPath, [join(root, 'tools', script), ...args, '--site', SITE], { env: { ...process.env, OO_ADMIN_PASSWORD: PASSWORD, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('exit', (code) => done({ code, out }));
});
// 以某位會員的身分把整支影片抓下來（播放清單 → 每一段），接成一個檔案：這就是他「存下來」的那一份
const grab = async (who, id, file) => {
  const list = await (await call(who, 'GET', `/media/${id}/index.m3u8`)).text();
  const segs = list.split('\n').filter((l) => /^\d+\.ts$/.test(l.trim()));
  const parts = [];
  for (const s of segs) { const r = await call(who, 'GET', `/media/${id}/${s.trim()}`); if (r.status !== 200) throw new Error('抓分段失敗：' + r.status); parts.push(Buffer.from(await r.arrayBuffer())); }
  writeFileSync(file, Buffer.concat(parts));
  return segs.length;
};

try {
  /* ---------- 準備：這台電腦上的作品資料夾（一支兩分鐘的影片、一張橫幅、一個不收的檔案、一個子資料夾）、兩位會員 ---------- */
  const folder = join(tmp, '水印測試作品');
  mkdirSync(join(folder, 'extras'), { recursive: true });
  copyFileSync(CLIP, join(folder, '水印測試作品_S01_E01.mp4'));
  ff(['-ss', '20', '-i', CLIP, '-frames:v', '1', '-q:v', '3', join(folder, 'banner.jpg')]);
  writeFileSync(join(folder, '筆記.txt'), 'x');
  await call(boss, 'POST', '/api/admin/login', { password: PASSWORD });
  await call(amy, 'POST', '/api/auth/register', { email: 'amy@example.com', name: '小甲', password: 'password123' });
  await call(bob, 'POST', '/api/auth/register', { email: 'bob@example.com', name: '小乙', password: 'password123' });

  /* ---------- 預演：只列出來，不處理也不上傳 ---------- */
  let t = await tool('wm-process.mjs', ['put', folder, '--dry-run']);
  let s = await (await call(boss, 'GET', '/api/admin/state?keep')).json();
  ok('預演：列出要處理這一支、圖片 1 個、不會傳的（筆記.txt、子資料夾）、沒有縮圖會自動截、做好直接上架；網站上什麼都沒有多', t.code === 0 && /【預演】/.test(t.out) && /要處理　水印測試作品_S01_E01\.mp4/.test(t.out) && /圖片、字幕與 \.nfo：1 個/.test(t.out) && /筆記\.txt/.test(t.out) && /extras\//.test(t.out) && /沒有縮圖、會自動截一張：水印測試作品_S01_E01\.mp4/.test(t.out) && /做好之後直接上架/.test(t.out) && !s.videos.some((v) => v.source === 'r2'), t.out);

  /* ---------- 處理並上傳 ---------- */
  console.log('  （開始真的處理：藏記號、切段、上傳，約 4 分鐘）');
  const t0 = Date.now();
  t = await tool('wm-process.mjs', ['put', folder, '--seg', '2', '--crf', '23']);
  s = await (await call(boss, 'GET', '/api/admin/state?keep')).json();
  const v = s.videos.find((x) => x.source === 'r2');
  const id = v && v.id;
  let w = v && v.wm;
  ok(`處理完成（花了 ${Math.round((Date.now() - t0) / 1000)} 秒）：網站登記了這支影片，隱形水印已打開並啟用，而且直接上架了；60 段、一段 2 秒`, t.code === 0 && /段已啟用/.test(t.out) && v && v.status === 'published' && w.on && w.ready && w.ready.n === 60 && Math.abs(w.ready.durs[0] - 2) < 0.01, { code: t.code, out: t.out.slice(-500), v: v && { status: v.status, wm: w } });
  const r2 = await (await call(boss, 'GET', '/api/admin/r2')).json();
  ok('R2 的片庫裡有原片、橫幅，和自動截的縮圖（筆記.txt、子資料夾沒有傳）', r2.files.map((f) => f.name).sort().join() === ['水印測試作品/banner.jpg', '水印測試作品/水印測試作品_S01_E01.mp4', '水印測試作品/水印測試作品_S01_E01_Thumbnail.jpg'].join(), r2.files.map((f) => f.name));
  ok('網站認得這張縮圖（片庫清單的這支影片有 thumb）', !!(v && v.thumb), v && { thumb: v.thumb });
  ok('工具的畫面上沒有出現管理端的密碼', !t.out.includes(PASSWORD));
  ok('做完之後，這台電腦上的工作檔已經刪掉', !existsSync(join(root, '.local/wm-lab/work')) || readdirSync(join(root, '.local/wm-lab/work')).filter((f) => !f.startsWith('identify-')).length === 0, existsSync(join(root, '.local/wm-lab/work')) && readdirSync(join(root, '.local/wm-lab/work')));
  ok('片長與畫面大小順便記下來了', v && Math.abs(v.secs - 120) < 0.5 && v.width === 1920, v && v.secs);
  t = await tool('wm-process.mjs', ['put', folder, '--dry-run']);
  ok('同一個資料夾再預演一次：這一支已經有隱形水印，跳過', t.code === 0 && /跳過（已經有隱形水印）　水印測試作品_S01_E01\.mp4/.test(t.out), t.out);
  t = await tool('wm-process.mjs', ['status']);
  ok('status：列出這支影片已啟用', t.code === 0 && t.out.includes(id) && /已啟用/.test(t.out), t.out);
  await call(boss, 'PATCH', '/api/admin/videos/' + id, { status: 'published' });

  /* ---------- 兩位會員各自存一份；確認是能播的正常影片，而且兩份不一樣 ---------- */
  const amyTs = join(tmp, 'amy.ts'), bobTs = join(tmp, 'bob.ts');
  const nA = await grab(amy, id, amyTs), nB = await grab(bob, id, bobTs);
  const dec = (f) => spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-i', f, '-f', 'null', '-'], { encoding: 'utf8' }).stderr.trim().split('\n').filter(Boolean).length;
  const info = (f) => JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,width,height:format=duration', '-of', 'json', f], { encoding: 'utf8' }).stdout);
  const ia = info(amyTs);
  ok('會員甲、乙各抓到 60 段；接起來從頭解到尾沒有錯誤，長度與畫格數和原片一樣', nA === 60 && nB === 60 && dec(amyTs) === 0 && dec(bobTs) === 0 && Math.abs(Number(ia.format.duration) - 120) < 0.3 && Number(ia.streams[0].nb_read_frames) === 2880, { nA, nB, errA: dec(amyTs), dur: ia.format.duration, frames: ia.streams[0].nb_read_frames });
  const r = await call(amy, 'GET', '/media/' + id);
  ok('會員要沒藏記號的原檔：拿不到（404）', r.status === 404, r.status);

  /* ---------- 盜錄處理之後校驗 ---------- */
  const leakA = join(tmp, 'leak-amy.mp4'), leakB = join(tmp, 'leak-bob.mp4'), plain = join(tmp, 'plain.mp4');
  ff(['-i', amyTs, '-vf', 'scale=-2:720:flags=bicubic', '-c:v', 'libx264', '-preset', 'medium', '-crf', '26', '-c:a', 'copy', leakA]);                                  // 甲的：縮成 720p 再壓縮
  ff(['-ss', '14.6', '-i', bobTs, '-vf', 'crop=iw*0.9:ih*0.9,eq=brightness=0.05:saturation=1.2', '-c:v', 'libx264', '-preset', 'medium', '-crf', '28', '-an', leakB]);   // 乙的：裁掉開頭 14.6 秒、裁邊、調色、畫質低
  ff(['-i', CLIP, '-vf', 'scale=-2:720', '-c:v', 'libx264', '-crf', '26', '-an', plain]);                                                                            // 沒藏記號的原片
  t = await tool('wm-process.mjs', ['identify', leakA, id]);
  ok('甲的那一份（縮成 720p 再壓縮）：校驗的結論是「小甲」', t.code === 0 && /結論：是「小甲」/.test(t.out), t.out.slice(-700));
  t = await tool('wm-process.mjs', ['identify', leakB, id]);
  ok('乙的那一份（裁掉開頭、裁邊、調色、畫質低）：校驗的結論是「小乙」', t.code === 0 && /結論：是「小乙」/.test(t.out), t.out.slice(-700));
  t = await tool('wm-process.mjs', ['identify', plain, id]);
  ok('沒藏記號的原片：結論是證據不夠，沒有認定任何人', t.code === 0 && /結論：證據不夠/.test(t.out) && !/結論：是「/.test(t.out), t.out.slice(-700));
} catch (e) {
  fail++;
  console.log('✗ 測試中途出錯：' + (e.stack || e.message) + (serverErr.trim() ? '\n  伺服器印出的錯誤：' + serverErr.trim().split('\n').slice(-6).join(' ／ ') : ''));
} finally {
  clearTimeout(watchdog);
  server.kill('SIGTERM');
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
