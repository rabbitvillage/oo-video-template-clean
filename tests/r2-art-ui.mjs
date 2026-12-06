// 作品的橫幅與總封面的畫面檢查（FR-051）：管理端「R2 檔案」頁每個作品的兩格，放圖、換圖、移除，網站真的改用那一張
// 用法：node tests/r2-art-ui.mjs          （加 --shots 會把畫面存到 Docs/preview/）
// 不連 Cloudflare、不連 PikPak：自己開一台開發伺服器（4193；暫時的資料庫、模擬的 R2 儲存桶、PikPak 故意連不上）。
// 影片是當場用瀏覽器錄的一小段畫面，圖片也是當場畫的。
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const PORT = 4193, SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-' + '密碼', WORK = '作品戊';
const shots = process.argv.includes('--shots');
const preview = fileURLToPath(new URL('../Docs/preview/', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'oo-r2-art-ui-'));
let pass = 0, fail = 0;
const t = (name, ok, got) => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };

const server = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], {
  env: { ...process.env, OO_DB: join(tmp, 'ui.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, DAV_URL: 'http://127.0.0.1:9', DAV_AUTH: 'Basic eDp4', NO_AI: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((ok, bad) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) ok(); });
  server.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});
const watchdog = setTimeout(() => { console.log('\n✗ 超過五分鐘沒有跑完，中止。'); server.kill('SIGTERM'); process.exit(1); }, 300000);

const b = await open({ url: `${SITE}/admin.html`, width: 1440, height: 900, dpr: 1, wait: 1500 });
const run = (js) => b.run(js);
const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
const click = async (sel, wait = 900) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; };
const type = (sel, text) => run(`const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
const until = async (js, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await run(js)) return true; await b.sleep(150); } return false; };
const IN = (role) => `[data-r2artin="${role}:${WORK}"]`;

try {
  /* ---------- 當場做一個作品資料夾：一支 3 秒的影片、logo、這一集自己的橫幅；另外畫幾張要從網頁放的圖 ---------- */
  const made = await run(`
    const b64 = (blob) => new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.readAsDataURL(blob); });
    const paint = (w, h, draw) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); draw(c.getContext('2d'), w, h); return c; };
    const scene = (g, w, h, n, a, z) => { const k = g.createLinearGradient(0, 0, w, h); k.addColorStop(0, a); k.addColorStop(1, z); g.fillStyle = k; g.fillRect(0, 0, w, h); g.fillStyle = '#fff'; g.font = '600 ' + Math.round(Math.min(w, h) / 8) + 'px -apple-system, sans-serif'; g.textAlign = 'center'; g.fillText(n, w / 2, h / 2); };
    // 圖片加上雜訊，檔案才會有一兩百 KB（慢速上傳時看得到「正在傳」的樣子）
    const still = (w, h, n, a, z, type) => new Promise((ok) => paint(w, h, (g) => { scene(g, w, h, n, a, z); const d = g.getImageData(0, 0, w, h); for (let i = 0; i < d.data.length; i += 4) { const r = (Math.random() - 0.5) * 40; d.data[i] += r; d.data[i + 1] += r; d.data[i + 2] += r; } g.putImageData(d, 0, 0); g.fillText(n, w / 2, h / 2); }).toBlob(ok, type, 0.92));
    const cv = paint(640, 360, (g, w, h) => scene(g, w, h, '第 0 格', '#1b2a4a', '#5b2a6a'));
    const g = cv.getContext('2d');
    let frame = 0;
    const tick = setInterval(() => scene(g, 640, 360, '第 ' + (++frame) + ' 格', '#1b2a4a', '#5b2a6a'), 40);
    const rec = new MediaRecorder(cv.captureStream(25), { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 600000 });
    const parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    const stopped = new Promise((ok) => (rec.onstop = ok));
    rec.start(200);
    await new Promise((ok) => setTimeout(ok, 3200));
    rec.stop(); await stopped; clearInterval(tick);
    const logo = await new Promise((ok) => paint(600, 200, (x, w) => { x.fillStyle = '#fff'; x.font = '700 110px -apple-system, sans-serif'; x.textAlign = 'center'; x.fillText('作品戊', w / 2, 140); }).toBlob(ok, 'image/webp'));
    return {
      video: await b64(new Blob(parts, { type: 'video/webm' })), logo: await b64(logo),
      own: await b64(await still(1280, 720, '這一集自己的橫幅', '#333', '#666', 'image/jpeg')),
      b1: await b64(await still(1600, 900, '橫幅一', '#0a3d62', '#38ada9', 'image/jpeg')),
      b2: await b64(await still(1600, 900, '橫幅二', '#6a0572', '#ab83a1', 'image/jpeg')),
      p1: await b64(await still(1000, 1500, '總封面', '#b33939', '#ff793f', 'image/jpeg')),
    };
  `);
  const folder = join(tmp, WORK);
  mkdirSync(folder);
  writeFileSync(join(folder, '作品戊_S01_E01.webm'), Buffer.from(made.video, 'base64'));
  writeFileSync(join(folder, '作品戊_S01_E02.webm'), Buffer.from(made.video, 'base64'));
  writeFileSync(join(folder, 'logo.webp'), Buffer.from(made.logo, 'base64'));
  writeFileSync(join(folder, '作品戊_S01_E02_banner.jpg'), Buffer.from(made.own, 'base64'));   // 第 2 集自己的：不算整部作品的橫幅，換圖時不能被刪
  // 另一部作品：唯一的一集有自己的橫幅。整部作品的橫幅沒有任何一集用到，管理端的格子照樣要預覽得到
  const solo = join(tmp, '作品己');
  mkdirSync(solo);
  writeFileSync(join(solo, '作品己_S01_E01.webm'), Buffer.from(made.video, 'base64'));
  writeFileSync(join(solo, '作品己_S01_E01_banner.jpg'), Buffer.from(made.own, 'base64'));
  const pics = join(tmp, 'pics');
  mkdirSync(pics);
  const B1 = join(pics, 'IMG_0001.JPEG'), B2 = join(pics, '第二張.jpg'), P1 = join(pics, 'poster-src.jpg'), BAD = join(pics, '說明.txt');
  writeFileSync(B1, Buffer.from(made.b1, 'base64'));
  writeFileSync(B2, Buffer.from(made.b2, 'base64'));
  writeFileSync(P1, Buffer.from(made.p1, 'base64'));
  writeFileSync(BAD, '不是圖片');

  const put = (dir) => new Promise((done) => {
    const p = spawn(process.execPath, [fileURLToPath(new URL('../tools/r2-upload.mjs', import.meta.url)), 'put', dir, '--site', SITE], { env: { ...process.env, OO_ADMIN_PASSWORD: PASSWORD, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('exit', (code) => done({ code, out }));
  });
  const tool = await put(folder);
  const tool2 = await put(solo);
  t('準備：另一部作品（一集、它自己的橫幅）也傳好了', tool2.code === 0 && /傳好了 2 個檔案/.test(tool2.out), tool2);
  t('準備：上片工具傳好 4 個檔案（兩集影片、logo、第 2 集自己的橫幅），新登記 2 支草稿', tool.code === 0 && /傳好了 4 個檔案/.test(tool.out) && /新登記 2 支草稿/.test(tool.out), tool);

  await type('#pw', PASSWORD);
  await click('#login button', 2000);
  // 哪一支是第 1 集、哪一支是第 2 集（片庫清單裡的季與集）
  const [id, id2] = await run(`const s = await (await fetch('/api/admin/state')).json(); const ep = (n) => s.videos.find((v) => v.folder === '作品戊' && v.episode === n)?.id || null; return [ep(1), ep(2)];`);
  await click('#side [data-view="r2"]', 1500);
  await until(`return !!document.querySelector('[data-r2artslot]');`);

  const slots = () => run(`return Object.fromEntries([...document.querySelectorAll('[data-r2artslot]')].map((s) => { const p = s.querySelector('.r2art__pic'), img = p.querySelector('img'), r = p.getBoundingClientRect();
    return [s.dataset.r2artslot.split(':')[0], { empty: p.classList.contains('is-empty'), busy: p.classList.contains('is-busy'), src: img ? img.getAttribute('src') : null, w: Math.round(r.width), h: Math.round(r.height), text: s.querySelector('.r2art__meta').textContent.replace(/\\s+/g, ' ').trim(), acts: [...s.querySelectorAll('.r2art__acts button')].map((x) => x.textContent.trim()) }]; }));`);
  const bucket = () => run(`const d = await (await fetch('/api/admin/r2')).json(); return d.files.filter((f) => f.name.startsWith(${JSON.stringify(WORK + '/')})).map((f) => ({ name: f.name.slice(${WORK.length + 1}), role: f.role || null, use: !!f.use, src: f.src || null }));`);
  const lib = () => run(`const s = await (await fetch('/api/admin/state')).json(); const v = s.videos.find((x) => x.id === ${JSON.stringify(id)}), w = s.videos.find((x) => x.id === ${JSON.stringify(id2)}); return { banner: v.banner, poster: v.poster, own: w.banner, ownPoster: w.poster };`);
  // 那一格自己的結果（放圖、移除的結果寫在格子的說明裡，不放在頁面上方）
  const note = (role, work = WORK) => run(`const n = document.querySelector('[data-r2artslot="${role}:${work}"] .r2art__msg'); return n ? { text: n.textContent, bad: n.classList.contains('is-bad') } : null;`);
  const boxTop = () => run(`return Math.round(document.querySelector('[data-r2folder="${WORK}"]').getBoundingClientRect().top + scrollY);`);

  /* ---------- 一開始：兩格都是空的，寫著建議的比例 ---------- */
  console.log('\n一開始');
  let s = await slots();
  t('作品裡有「橫幅」「總封面」兩格，都是空的', s.banner?.empty && s.poster?.empty, s);
  t('橫幅這一格是橫式 16:9、總封面是直式 2:3，兩格一樣高', s.banner && Math.abs(s.banner.w / s.banner.h - 16 / 9) < 0.03 && Math.abs(s.poster.w / s.poster.h - 2 / 3) < 0.03 && s.banner.h === s.poster.h, s);
  t('說明寫著建議的大小（1920×1080、1000×1500），總封面寫明沒有時用橫幅裁成直式', /16:9/.test(s.banner.text) && /1920×1080/.test(s.banner.text) && /2:3/.test(s.poster.text) && /1000×1500/.test(s.poster.text) && /用橫幅裁成直式/.test(s.poster.text), s);
  let files = await bucket();
  t('第 2 集自己的橫幅（檔名以影片檔名開頭）不算整部作品的橫幅', !!id && !!id2 && files.find((f) => f.name === '作品戊_S01_E02_banner.jpg')?.role === null, { id, id2, files });
  const ownBanner = (await lib()).own;
  if (shots) await b.shot(join(preview, '管理端-R2-橫幅與總封面-空的.png'));

  /* ---------- 放橫幅：上傳放慢，看得到「正在傳」，圖片在格子裡淡入 ---------- */
  console.log('\n放橫幅');
  const topBefore = await boxTop();
  await b.slowUpload(60);
  await b.files(IN('banner'), [B1]);
  await until(`return !!document.querySelector('.r2art__pic.is-busy');`, 3000);
  await b.sleep(40);
  const busy = await run(`const p = document.querySelector('.r2art__pic.is-busy'); if (!p) return null; const img = p.querySelector('img'); return { slot: p.dataset.r2art, blob: !!img && img.src.startsWith('blob:'), fade: !!img && img.getAnimations().some((a) => a.animationName === 'r2art-in'), opacity: img ? Number(getComputedStyle(img).opacity) : null, bar: !!p.querySelector('.r2art__wait i'), text: p.closest('[data-r2artslot]').textContent, lock: [...document.querySelectorAll('[data-r2art], [data-act="r2-pick-folder"], [data-act="r2-pick-files"]')].every((x) => x.disabled) };`);
  t('選好圖：橫幅那一格馬上換成這張圖（還沒傳完就看得到），圖片正在淡入', busy?.slot === `banner:${WORK}` && busy.blob && busy.fade && busy.opacity < 1, busy);
  t('傳的時候：格子底下有進度條、寫著「正在傳…」，其他上傳按鈕先停用', busy?.bar && /正在傳/.test(busy.text) && busy.lock, busy);
  if (shots) await b.shot(join(preview, '管理端-R2-橫幅與總封面-正在傳.png'));
  await b.slowUpload(0);
  await until(`return !document.querySelector('.r2art__pic.is-busy') && !!document.querySelector('[data-r2artslot="banner:作品戊"] .r2art__msg');`, 30000);
  await b.sleep(800);
  s = await slots();
  files = await bucket();
  let v = await lib();
  const firstBanner = files.find((f) => f.role === 'banner');
  t('傳好：那一格寫「已放上」', /已放上/.test((await note('banner'))?.text || ''), await note('banner'));
  const topAfter = await boxTop();
  t('頁面上方沒有多出結果說明，作品框沒有被往下推（過渡時才不會新舊文字疊在一起）', !(await run(`return !!document.querySelector('.r2note');`)) && topAfter === topBefore, { topBefore, topAfter });
  t('R2 裡多了 banner.jpg（副檔名統一成 jpg，原本的檔名不會出現）', firstBanner?.name === 'banner.jpg' && firstBanner.use && !files.some((f) => /IMG_0001/i.test(f.name)), files);
  t('第 2 集自己的橫幅還在', files.some((f) => f.name === '作品戊_S01_E02_banner.jpg'), files);
  t('格子裡顯示這張圖，下面有「換一張」「移除」', !s.banner.empty && !!s.banner.src && s.banner.acts.join() === '換一張,移除' && /用在首頁主打與播放頁/.test(s.banner.text), s.banner);
  const art = await run(`const r = await fetch(${JSON.stringify(firstBanner?.src || '/art/x')}); return { status: r.status, type: r.headers.get('content-type'), bytes: (await r.arrayBuffer()).byteLength };`);
  t('網站上的圖片網址送得出這張圖（內容和選的那張一樣大）', art.status === 200 && art.type === 'image/jpeg' && art.bytes === readFileSync(B1).length, art);

  /* ---------- 換一張：舊的刪掉、名字換一個（瀏覽器才不會顯示快取裡的舊圖） ---------- */
  console.log('\n換一張橫幅');
  await b.files(IN('banner'), [B2]);
  await until(`return !document.querySelector('.r2art__pic.is-busy') && /已放上/.test(document.querySelector('[data-r2artslot="banner:作品戊"] .r2art__msg')?.textContent || '') && !!document.querySelector('[data-r2artslot="banner:作品戊"] img[src^="blob:"]');`, 30000);
  await b.sleep(800);
  files = await bucket();
  const banners = files.filter((f) => f.role === 'banner');
  t('換好：整部作品的橫幅只剩一張，是 new_banner.jpg（和舊的不同名），舊的 banner.jpg 刪掉了', banners.length === 1 && banners[0].name === 'new_banner.jpg' && !files.some((f) => f.name === 'banner.jpg'), files);
  t('網站上的圖片網址也換了一個', !!banners[0] && banners[0].src !== firstBanner?.src, { before: firstBanner?.src, after: banners[0]?.src });
  const art2 = await run(`const r = await fetch(${JSON.stringify(banners[0]?.src || '/art/x')}); return { status: r.status, bytes: (await r.arrayBuffer()).byteLength };`);
  t('新網址送的是第二張圖', art2.status === 200 && art2.bytes === readFileSync(B2).length, art2);
  t('第 2 集自己的橫幅還是沒被動到', files.some((f) => f.name === '作品戊_S01_E02_banner.jpg'), files);

  /* ---------- 不是圖片：不收 ---------- */
  await b.files(IN('poster'), [BAD]);
  await until(`return !!document.querySelector('[data-r2artslot="poster:作品戊"] .r2art__msg')?.classList.contains('is-bad');`, 5000);
  const bad = await note('poster');
  t('選了不是圖片的檔案：不傳，寫明只收 PNG、WebP、JPEG、AVIF', bad?.bad && /只收 PNG、WebP、JPEG、AVIF/.test(bad.text) && !(await bucket()).some((f) => f.role === 'poster'), bad);

  /* ---------- 放總封面 ---------- */
  console.log('\n放總封面');
  await b.files(IN('poster'), [P1]);
  await until(`return !document.querySelector('.r2art__pic.is-busy') && /已放上/.test(document.querySelector('[data-r2artslot="poster:作品戊"] .r2art__msg')?.textContent || '');`, 30000);
  await b.sleep(800);
  files = await bucket();
  s = await slots();
  v = await lib();
  const poster = files.find((f) => f.role === 'poster');
  t('R2 裡多了 poster.jpg，格子裡顯示這張圖，寫「用在首頁的作品卡片」', poster?.name === 'poster.jpg' && !s.poster.empty && /用在首頁的作品卡片/.test(s.poster.text), { files, slot: s.poster });
  t('片庫裡第 1 集的橫幅、總封面就是剛放的這兩張', v.banner === banners[0]?.src && v.poster === poster?.src, { v, banner: banners[0]?.src, poster: poster?.src });
  t('第 2 集照舊用自己的橫幅（影片自己的圖優先），總封面用整部作品的', !!ownBanner && v.own === ownBanner && v.ownPoster === poster?.src, { v, ownBanner });
  if (shots) await b.shot(join(preview, '管理端-R2-橫幅與總封面-放好了.png'));

  /* ---------- 上架之後，網站的片庫清單用的是這兩張 ---------- */
  console.log('\n網站');
  await click('#side [data-view="videos"]', 1200);
  await click(`#list .row[data-id="${id}"] [data-toggle]`, 1500);
  await click(`#list .row[data-id="${id2}"] [data-toggle]`, 1500);
  const pub = await run(`const r = await fetch('/api/catalog.js', { cache: 'no-store' }); const text = await r.text(); return { hasBanner: text.includes(${JSON.stringify(banners[0]?.src || 'x')}), hasPoster: text.includes(${JSON.stringify(poster?.src || 'x')}), noName: !/IMG_0001|poster-src|new_banner|poster\\.jpg/.test(text) };`);
  t('上架後，網站的片庫清單用這張橫幅與總封面，看不到任何檔名', pub.hasBanner && pub.hasPoster && pub.noName, pub);

  /* ---------- 移除總封面：先展開確認，寫清楚之後用什麼代替 ---------- */
  console.log('\n移除總封面');
  await click('#side [data-view="r2"]', 1500);
  await until(`return !!document.querySelector('[data-r2artslot]');`);
  await click(`[data-r2ask="art:poster:${WORK}"]`, 700);
  const fo = await run(`const el = [...document.querySelectorAll('[data-r2confirm]')].find((x) => x.dataset.r2confirm === ${JSON.stringify('art:poster:' + WORK)}); return el ? { open: !el.classList.contains('is-closed'), text: el.textContent.trim() } : null;`);
  t('按「移除」：展開確認，寫明作品卡片改用橫幅裁成直式、刪了救不回來', fo?.open && /作品卡片改用橫幅裁成直式/.test(fo.text) && /救不回來/.test(fo.text), fo);
  await click(`[data-r2confirm="art:poster:${WORK}"] [data-r2del]`, 2500);
  await until(`return /已移除/.test(document.querySelector('[data-r2artslot="poster:作品戊"] .r2art__msg')?.textContent || '');`, 15000);
  await b.sleep(600);
  files = await bucket();
  s = await slots();
  v = await lib();
  t('移除後：R2 裡沒有總封面了，格子變回空的；橫幅還在', !files.some((f) => f.role === 'poster') && s.poster.empty && files.some((f) => f.role === 'banner') && !s.banner.empty, { files, s });
  t('片庫裡的總封面變回空的（網站的作品卡片會用橫幅）', v.poster === null && v.banner === banners[0]?.src, v);

  /* ---------- 每一集都有自己的橫幅的作品：整部作品的橫幅照樣放得上去、預覽得到 ---------- */
  console.log('\n每一集都有自己的橫幅的作品');
  await b.files('[data-r2artin="banner:作品己"]', [B1]);
  await until(`return !document.querySelector('.r2art__pic.is-busy') && /已放上/.test(document.querySelector('[data-r2artslot="banner:作品己"] .r2art__msg')?.textContent || '');`, 30000);
  await b.sleep(800);
  const soloArt = await run(`const d = await (await fetch('/api/admin/r2')).json(); const f = d.files.find((x) => x.name.startsWith('作品己/') && x.role === 'banner'); if (!f) return null; const r = await fetch(f.src); return { name: f.name, status: r.status, bytes: (await r.arrayBuffer()).byteLength, own: d.files.some((x) => x.name === '作品己/作品己_S01_E01_banner.jpg') };`);
  t('每一集都有自己的橫幅時：整部作品的橫幅照樣預覽得到（網址送得出這張圖），那一集自己的也還在', soloArt?.name === '作品己/banner.jpg' && soloArt.status === 200 && soloArt.bytes === readFileSync(B1).length && soloArt.own, soloArt);

  t('整個過程沒有程式錯誤', b.errors.length === 0, b.errors.map((e) => String(e).split('\n')[0]));
} finally {
  clearTimeout(watchdog);
  b.close();
  server.kill('SIGTERM');
}
console.log(`\n${fail ? '有 ' + fail + ' 項沒通過' : '全部通過'}（共 ${pass + fail} 項）`);
process.exit(fail ? 1 : 0);
