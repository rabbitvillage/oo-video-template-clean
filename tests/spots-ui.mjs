// 廣告版位的畫面檢查（母版-FR-007）
//   一、管理端「廣告」頁：四個版位、放圖（桌機、手機、卡片）、連結與名稱、開關、期間、移除；網站真的改用那一張
//   二、網站（示範資料＋示範廣告）：橫幅與贊助卡片的位置、比例、標「廣告」、搜尋與篩選時卡片不出現、手機改用手機的圖、
//       曝光照「看得見」的標準算（露出夠多、連續 1 秒、一則只算一次）、點擊（含中鍵）、沒有廣告時什麼都不畫
// 用法：node tests/spots-ui.mjs          （加 --shots 會把畫面存到 Docs/preview/，或 SHOTS_DIR 指定的資料夾）
// 不連 Cloudflare、不連 PikPak、不連外：自己開一台開發伺服器（暫時的資料庫、模擬的 R2 儲存桶、PikPak 故意連不上）
// 與一台示範資料的網站。連接埠跟作業系統要沒人用的（固定的會被別的工作階段佔走）。圖片是當場畫的；廣告的連結用 .invalid 網域（永遠連不到任何地方）。
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { open } from '../tools/browser.mjs';

const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const PORT = await freePort();
let DEMO_PORT = await freePort();
while (DEMO_PORT === PORT) DEMO_PORT = await freePort();
const SITE = `http://localhost:${PORT}`, DEMO = `http://localhost:${DEMO_PORT}`, PASSWORD = 'test-only-' + '密碼';
const shots = process.argv.includes('--shots');
// 截圖放哪裡：預設 Docs/preview/；SHOTS_DIR 可以換一個資料夾（母版本身不放截圖）
const preview = process.env.SHOTS_DIR || fileURLToPath(new URL('../Docs/preview/', import.meta.url));
if (shots) mkdirSync(preview, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'oo-spots-ui-'));
let pass = 0, fail = 0;
const t = (name, ok, got) => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };

const start = (args, env, ready) => new Promise((ok, bad) => {
  const p = spawn(process.execPath, args, { env: { ...process.env, NODE_NO_WARNINGS: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', (d) => { if (String(d).includes(ready)) ok(p); });
  p.on('exit', (c) => bad(new Error('伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('伺服器啟動太久')), 20000);
});
const server = await start([fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)],
  { OO_DB: join(tmp, 'ui.sqlite'), OO_R2: join(tmp, 'bucket'), ADMIN_PASSWORD: PASSWORD, DAV_URL: 'http://127.0.0.1:9', DAV_AUTH: 'Basic eDp4', NO_AI: '1' }, '網站＋後台');
const demo = spawn(process.execPath, [fileURLToPath(new URL('../tools/serve.mjs', import.meta.url)), String(DEMO_PORT)], { stdio: 'ignore' });
const watchdog = setTimeout(() => { console.log('\n✗ 超過五分鐘沒有跑完，中止。'); server.kill('SIGTERM'); demo.kill('SIGTERM'); process.exit(1); }, 300000);

// 記下網站送出的廣告事件：stats.js 放好 OO_STATS 的那一刻，把 track 換成記錄（示範資料的網站本來就不送任何東西）
const RECORD = `(() => { let real; window.__ads = []; Object.defineProperty(window, 'OO_STATS', { configurable: true, get() { return real; },
  set(v) { real = Object.assign({}, v, { track: (k, o) => { if (/^ad_/.test(k)) window.__ads.push({ k, slot: o.slot, item: o.item }); } }); } }); })();`;
// 示範廣告：四個版位都放，圖是當場畫的（data: 網址）。手機圖只有首頁橫幅有
const PAINT = `const paint = (w, h, a, z, text) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
  const k = g.createLinearGradient(0, 0, w, h); k.addColorStop(0, a); k.addColorStop(1, z); g.fillStyle = k; g.fillRect(0, 0, w, h);
  g.fillStyle = '#fff'; g.font = '600 ' + Math.round(h * 0.22) + 'px -apple-system, sans-serif'; g.textAlign = 'center'; g.fillText(text, w / 2, h * 0.6); return c.toDataURL('image/png'); };`;
const DEMO_SPOTS = `${PAINT}
  window.OO_DEMO_SPOTS = {
    'home-top': { item: 'home-top-t1', img: paint(1940, 500, '#20344a', '#3d2f52', '首頁橫幅'), phone: paint(960, 300, '#4a2034', '#523d2f', '手機橫幅'), href: 'https://example.invalid/home', name: '甲廣告商', title: '' },
    'home-feed': { item: 'home-feed-t1', img: paint(1280, 720, '#2f3f2a', '#1d2b33', '首頁卡片'), phone: null, href: 'https://example.invalid/card', name: '乙品牌', title: '冬季限定的一杯' },
    'watch-top': { item: 'watch-top-t1', img: paint(1940, 500, '#3a2a20', '#20283a', '播放頁橫幅'), phone: null, href: 'https://example.invalid/watch', name: '丙廣告商', title: '' },
    'watch-feed': { item: 'watch-feed-t1', img: paint(1280, 720, '#2a2f3f', '#33201d', '播放頁卡片'), phone: null, href: '', name: '丁品牌', title: '沒有連結的卡片' },
  };`;
const MEMBER = `try { localStorage.setItem('oo.member', JSON.stringify({ name: '小魚', email: 'fish@example.com' })); } catch (e) {}`;

let b = null;
try {
  /* ==========================================================
     一、管理端「廣告」頁
     ========================================================== */
  console.log('\n管理端「廣告」頁');
  b = await open({ url: `${SITE}/admin.html`, width: 1440, height: 900, dpr: 1, wait: 1500 });
  const run = (js) => b.run(js);
  const until = async (js, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await run(js)) return true; await b.sleep(150); } return false; };
  const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  const click = async (sel, wait = 700) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; };
  const typeIn = (sel, text) => run(`const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  const box = (slot) => run(`const x = document.querySelector('[data-spotbox="${slot}"]'); if (!x) return null; const sw = x.querySelector('[data-spot-on]');
    const pics = Object.fromEntries([...x.querySelectorAll('.spotpic')].map((p) => { const btn = p.querySelector('.spotpic__pic'), img = btn.querySelector('img'), r = btn.getBoundingClientRect();
      return [p.className.match(/spotpic--(\\w+)/)[1], { empty: btn.classList.contains('is-empty'), src: img ? img.getAttribute('src') : null, ratio: r.width / r.height, msg: (p.querySelector('.spotpic__msg') || {}).textContent || '', acts: !!p.querySelector('.spotpic__acts') }]; }));
    return { title: x.querySelector('h2').textContent, state: x.querySelector('.spotstate').textContent, live: x.querySelector('.spotstate').classList.contains('is-live'), on: sw.getAttribute('aria-checked') === 'true', disabled: sw.disabled, vt: x.style.viewTransitionName, pics,
      fields: Object.fromEntries([...x.querySelectorAll('[data-spot-field]')].map((f) => [f.dataset.spotField, f.value])) };`);
  const state = (slot) => run(`const s = await (await fetch('/api/admin/state')).json(); return s.spots.find((x) => x.slot === '${slot}');`);
  const catalog = () => run(`const t = await (await fetch('/api/catalog.js', { credentials: 'omit' })).text(); return JSON.parse(t.replace(/^window\\.OO_CATALOG = /, '').replace(/;\\s*$/, '')).spots;`);
  const toastText = () => run(`return [...document.querySelectorAll('.toast')].map((x) => x.textContent).join(' / ');`);

  // 當場畫要放的圖（瀏覽器畫好交給這台電腦存成檔案，再用「選擇檔案」放進去）
  const made = await run(`${PAINT}
    const blob = (w, h, a, z, text, type) => new Promise((ok) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d');
      const k = g.createLinearGradient(0, 0, w, h); k.addColorStop(0, a); k.addColorStop(1, z); g.fillStyle = k; g.fillRect(0, 0, w, h);
      g.fillStyle = '#fff'; g.font = '600 ' + Math.round(h * 0.22) + 'px -apple-system, sans-serif'; g.textAlign = 'center'; g.fillText(text, w / 2, h * 0.6); c.toBlob(ok, type, 0.9); });
    const b64 = (x) => new Promise((ok) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.readAsDataURL(x); });
    return { wide: await b64(await blob(1940, 500, '#20344a', '#3d2f52', '冬季新品上市', 'image/png')), wide2: await b64(await blob(1940, 500, '#4a2a20', '#20344a', '換一張', 'image/png')),
      phone: await b64(await blob(960, 300, '#4a2034', '#523d2f', '手機的圖', 'image/jpeg')), card: await b64(await blob(1280, 720, '#2f3f2a', '#1d2b33', '贊助卡片', 'image/webp')) };`);
  const file = (name, b64) => { const p = join(tmp, name); writeFileSync(p, Buffer.from(b64, 'base64')); return p; };
  const WIDE = file('冬季橫幅.png', made.wide), WIDE2 = file('第二張.png', made.wide2), PHONE = file('手機.jpg', made.phone), CARD = file('卡片.webp', made.card);
  const GIF = join(tmp, '會動的.gif'); writeFileSync(GIF, Buffer.from('GIF89a' + 'x'.repeat(200)));
  const BIG = join(tmp, '太大.png'); writeFileSync(BIG, Buffer.alloc(3 * 1024 * 1024 + 10, 1));

  await typeIn('#pw', PASSWORD);
  await click('#login button', 2000);
  t('側欄有「廣告」，在「版位」下面', await run(`const a = [...document.querySelectorAll('#side .nav__item[data-view]')].map((x) => x.dataset.view); return a.indexOf('spots') === a.indexOf('placements') + 1 && document.querySelector('#side [data-view="spots"]').textContent.includes('廣告');`));
  await click('#side [data-view="spots"]', 1200);
  await until(`return document.querySelectorAll('[data-spotbox]').length === 4;`);
  t('四個版位各一個框，照順序', await run(`return [...document.querySelectorAll('[data-spotbox]')].map((x) => x.dataset.spotbox).join() === 'home-top,home-feed,watch-top,watch-feed';`));
  let x = await box('home-top');
  t('框的標題是版位的名稱', x.title === '首頁・主打區下方的橫幅', x.title);
  t('一開始：還沒有圖，開關不能按', /還沒有圖/.test(x.state) && x.disabled && !x.on, x);
  t('橫幅有桌機與手機兩格：比例 970:250、320:100', Math.abs(x.pics.wide.ratio - 970 / 250) < 0.05 && Math.abs(x.pics.phone.ratio - 320 / 100) < 0.05, x.pics);
  let c = await box('home-feed');
  t('贊助卡片一格 16:9，多一個「標題」欄位', Math.abs(c.pics.card.ratio - 16 / 9) < 0.05 && !c.pics.phone && 'title' in c.fields && !('title' in x.fields), c);
  t('每個框自己是一個過渡的整體（有形變名字）', x.vt === 'spot-home-top', x.vt);
  t('欄位都標了不要自動填入（1Password 等）', await run(`return [...document.querySelectorAll('[data-spot-field]')].every((f) => f.hasAttribute('data-1p-ignore'));`));
  if (shots) await b.shot(join(preview, '管理端-廣告-一開始.png'));

  // 放圖之前先擋掉不收的
  await b.files('[data-spot-file="home-top:main"]', [GIF]);
  await until(`return !!document.querySelector('[data-spotbox="home-top"] .spotpic__msg');`);
  x = await box('home-top');
  t('GIF 在瀏覽器就擋下，說明寫在那一格', /只收 PNG/.test(x.pics.wide.msg) && x.pics.wide.empty, x.pics.wide);
  await b.files('[data-spot-file="home-top:main"]', [BIG]);
  await b.sleep(500);
  x = await box('home-top');
  t('超過 3 MB 擋下', /太大/.test(x.pics.wide.msg), x.pics.wide);

  // 放桌機的圖
  await b.files('[data-spot-file="home-top:main"]', [WIDE]);
  await until(`const m = document.querySelector('[data-spotbox="home-top"] .spotpic--wide .spotpic__msg'); return m && /已放上/.test(m.textContent);`);
  x = await box('home-top');
  let s = await state('home-top');
  t('放好：格子裡是這張圖，說明「已放上」，後台記著檔名', !x.pics.wide.empty && !!x.pics.wide.src && /已放上/.test(x.pics.wide.msg) && /^home-top-.+\.png$/.test(s.main), { pic: x.pics.wide, s });
  t('放好圖但還關著：狀態寫「關著」，開關可以按了', /關著/.test(x.state) && !x.disabled && !x.on, x);
  t('有圖之後出現「換一張」「移除」', x.pics.wide.acts, x.pics.wide);
  t('關著：網站的片庫清單沒有它', !(await catalog())['home-top']);

  // 連結：不合格的不收，欄位回到存著的值
  await typeIn('[data-spotbox="home-top"] [data-spot-field="href"]', 'example.com');
  await b.sleep(900);
  t('連結不是完整網址：提示原因，欄位回到原本的值（空的）', /網址/.test(await toastText()) && (await box('home-top')).fields.href === '' && (await state('home-top')).href === '', await toastText());
  await typeIn('[data-spotbox="home-top"] [data-spot-field="href"]', 'https://example.invalid/winter');
  await b.sleep(700);
  await typeIn('[data-spotbox="home-top"] [data-spot-field="name"]', '甲廣告商');
  await b.sleep(700);
  s = await state('home-top');
  t('連結與名稱離開欄位就存好', s.href === 'https://example.invalid/winter' && s.name === '甲廣告商', s);

  // 打開
  let vt = await run(`window.__vt = 0; const o = document.startViewTransition.bind(document); document.startViewTransition = (f) => { window.__vt++; return o(f); }; return true;`);
  await click('[data-spotbox="home-top"] [data-spot-on]', 900);
  x = await box('home-top');
  t('打開：狀態「網站上正在顯示」（綠點），提示說已經出現', x.on && x.live && /正在顯示/.test(x.state) && /已經出現/.test(await toastText()), [x, await toastText()]);
  t('改完整頁用過渡換上（不是瞬間換掉）', vt && (await run('return window.__vt;')) >= 1);
  let cat = await catalog();
  t('網站的片庫清單帶著首頁橫幅：圖、連結、名稱', cat['home-top'] && cat['home-top'].img === '/pic/' + s.main && cat['home-top'].href === 'https://example.invalid/winter' && cat['home-top'].name === '甲廣告商', cat);

  // 手機的圖
  await b.files('[data-spot-file="home-top:phone"]', [PHONE]);
  await until(`const m = document.querySelector('[data-spotbox="home-top"] .spotpic--phone .spotpic__msg'); return m && /已放上/.test(m.textContent);`);
  t('手機的圖放好，片庫清單帶著', !!(await catalog())['home-top'].phone);

  // 期間：開始日期是明天 → 還沒開始；清掉 → 又出現
  const tomorrow = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  await typeIn('[data-spotbox="home-top"] [data-spot-field="from"]', tomorrow);
  await b.sleep(900);
  x = await box('home-top');
  t('開始日期在之後：狀態「還沒開始」，網站上不出現', /還沒開始/.test(x.state) && !x.live && !(await catalog())['home-top'], x.state);
  await typeIn('[data-spotbox="home-top"] [data-spot-field="from"]', '');
  await b.sleep(900);
  t('清掉日期：又出現', (await box('home-top')).live && !!(await catalog())['home-top']);

  // 贊助卡片
  await b.files('[data-spot-file="home-feed:main"]', [CARD]);
  await until(`const m = document.querySelector('[data-spotbox="home-feed"] .spotpic__msg'); return m && /已放上/.test(m.textContent);`);
  await typeIn('[data-spotbox="home-feed"] [data-spot-field="title"]', '冬季限定的一杯');
  await b.sleep(600);
  await typeIn('[data-spotbox="home-feed"] [data-spot-field="href"]', 'https://example.invalid/cup');
  await b.sleep(600);
  await click('[data-spotbox="home-feed"] [data-spot-on]', 900);
  cat = await catalog();
  t('贊助卡片：WebP 收下、標題與連結存好、打開後網站拿得到', cat['home-feed'] && cat['home-feed'].title === '冬季限定的一杯' && /\.webp$/.test(cat['home-feed'].img), cat['home-feed']);
  if (shots) { await run(`scrollTo(0, 0);`); await b.sleep(300); await b.shot(join(preview, '管理端-廣告-放好兩則.png')); }

  // 換一張：舊的網址不再用
  const before = (await state('home-top')).main;
  await b.files('[data-spot-file="home-top:main"]', [WIDE2]);
  await until(`const m = document.querySelector('[data-spotbox="home-top"] .spotpic--wide .spotpic__msg'); return m && /已放上/.test(m.textContent);`);
  s = await state('home-top');
  t('換一張：新的檔名，舊的圖片網址 404', s.main !== before && (await run(`return (await fetch('/pic/${before}')).status;`)) === 404, [before, s.main]);

  // 移除手機的圖：要按兩次
  await click('[data-spotbox="home-top"] .spotpic--phone [data-spot-drop]', 400);
  t('移除按第一次：還沒移除（要再按一次）', !!(await state('home-top')).phone && /再按一次/.test(await toastText()));
  await click('[data-spotbox="home-top"] .spotpic--phone [data-spot-drop]', 1000);
  s = await state('home-top');
  t('按第二次才移除；桌機的圖照常顯示', !s.phone && s.state === 'live' && (await box('home-top')).pics.phone.empty, s);

  /* ---------- 網站（真的後台）：訪客看到首頁橫幅，圖片網址拿得到 ---------- */
  console.log('\n網站（開發伺服器，訪客）');
  const g = await open({ url: `${SITE}/`, width: 1440, height: 900, dpr: 1, wait: 1500 });
  try {
    const r = await g.run(`const sec = document.querySelector('#spot-home-top'); if (!sec) return null; const a = sec.querySelector('a.spot'), img = a.querySelector('img');
      await new Promise((ok) => (img.complete ? ok() : img.addEventListener('load', ok, { once: true })));
      return { next: sec.nextElementSibling && sec.nextElementSibling.id, tag: (sec.querySelector('.spot__tag') || {}).textContent || '', href: a.getAttribute('href'), target: a.target, rel: a.rel, label: a.getAttribute('aria-label'), loaded: img.naturalWidth, src: img.currentSrc };`);
    t('首頁有橫幅，排在「影片」前面，上面寫「廣告」', r && r.next === 'videos' && r.tag === '廣告', r);
    t('點下去在新分頁打開廣告的網址（sponsored、noopener）', r && r.href === 'https://example.invalid/winter' && r.target === '_blank' && /sponsored/.test(r.rel) && /noopener/.test(r.rel), r);
    t('讀螢幕軟體聽得到「廣告：甲廣告商」', r && r.label === '廣告：甲廣告商', r);
    t('圖片從 /pic/ 拿得到', r && r.loaded === 1940 && /\/pic\/home-top-/.test(r.src), r);
  } finally { g.close(); }

  // 移除主圖：這個位置一起關掉，網站上整塊不見
  await click('[data-spotbox="home-top"] .spotpic--wide [data-spot-drop]', 300);
  await click('[data-spotbox="home-top"] .spotpic--wide [data-spot-drop]', 1000);
  x = await box('home-top');
  t('移除主圖：開關關掉、寫「還沒有圖」，網站上不出現', !x.on && /還沒有圖/.test(x.state) && !(await catalog())['home-top'], x);
  b.close(); b = null;

  /* ==========================================================
     二、網站（示範資料＋示範廣告）
     ========================================================== */
  console.log('\n網站：位置與比例（桌機，會員）');
  b = await open({ url: `${DEMO}/`, width: 1442, height: 900, dpr: 1, wait: 1500, init: RECORD + MEMBER + DEMO_SPOTS });
  const R = (js) => b.run(js);
  let h = await R(`const sec = document.querySelector('#spot-home-top'), a = sec && sec.querySelector('.spot'), grid = document.querySelector('#grid'), r = a && a.getBoundingClientRect();
    const order = [...document.querySelectorAll('#app > section')].map((s) => s.id).filter(Boolean);
    const cards = [...grid.children], card = grid.querySelector('.spot-card');
    return { order, w: r && r.width, h: r && r.height, cardAt: cards.indexOf(card), cardMeta: card && card.querySelector('.card__meta').textContent, cardTitle: card && card.querySelector('.card__title').textContent,
      cardWatch: card && card.hasAttribute('data-watch'), cardVt: card && card.style.viewTransitionName, cardRatio: card && card.querySelector('.thumb').getBoundingClientRect().width / card.querySelector('.thumb').getBoundingClientRect().height,
      left: r && Math.round(r.left), gridLeft: Math.round(grid.getBoundingClientRect().left), gridRight: Math.round(grid.getBoundingClientRect().right), right: r && Math.round(r.right) };`);
  t('首頁的順序：繼續觀看 → 廣告橫幅 → 影片', h.order.indexOf('resume') + 1 === h.order.indexOf('spot-home-top') && h.order.indexOf('spot-home-top') + 1 === h.order.indexOf('videos'), h.order);
  t('橫幅是 970:250，和影片格子同一條左右邊線', Math.abs(h.w / h.h - 970 / 250) < 0.02 && h.left === h.gridLeft && h.right === h.gridRight, h);
  t('贊助卡片在「影片」格子的第 4 格，小字「廣告 · 乙品牌」，有標題', h.cardAt === 3 && h.cardMeta === '廣告 · 乙品牌' && h.cardTitle === '冬季限定的一杯', h);
  t('贊助卡片和影片卡片一樣是 16:9、不會被當成影片（沒有 data-watch）、有自己的形變名字', Math.abs(h.cardRatio - 16 / 9) < 0.02 && !h.cardWatch && h.cardVt === 'sp-home-feed', h);
  // 圖片還沒到（或讀不到）時：框照樣是 970:250，下面的內容不會在圖片到了之後被往下推
  const reserve = await R(`const a = document.querySelector('#spot-home-top .spot'), im = a.querySelector('img'), old = im.src, next = document.querySelector('#videos');
    const top0 = next.getBoundingClientRect().top; im.src = 'data:,'; await new Promise((r) => setTimeout(r, 250));
    const r = a.getBoundingClientRect(), top1 = next.getBoundingClientRect().top; im.src = old; await new Promise((r) => setTimeout(r, 250));
    return { ratio: r.width / r.height, moved: Math.round(top1 - top0) };`);
  t('圖片還沒到也先佔好 970:250 的位置（下面的「影片」不會被推動）', Math.abs(reserve.ratio - 970 / 250) < 0.02 && reserve.moved === 0, reserve);

  // 搜尋、篩選時不出現；清除後回來
  await R(`const i = document.querySelector('#find-input'); i.value = '海'; i.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  await b.sleep(600);
  t('搜尋的結果裡沒有贊助卡片', await R(`return !document.querySelector('#grid .spot-card') && document.querySelectorAll('#grid .card').length > 0;`));
  await R(`const i = document.querySelector('#find-input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  await b.sleep(600);
  t('清掉搜尋：贊助卡片回到第 4 格', await R(`return [...document.querySelector('#grid').children].indexOf(document.querySelector('#grid .spot-card')) === 3;`));
  await R(`document.querySelector('#side [data-series]:not([data-series="all"])').click(); return true;`);
  await b.sleep(900);
  t('點側欄的分組：篩選後的清單沒有贊助卡片', await R(`return !document.querySelector('#grid .spot-card');`));
  b.close(); b = null;

  /* ---------- 曝光：露出夠多、連續 1 秒才算；一則只算一次 ---------- */
  console.log('\n網站：曝光與點擊');
  // 重新開一頁：前面的步驟捲動過，橫幅可能已經算過一次（一頁一則只算一次），這一段要從乾淨的一頁開始。一打開時橫幅在畫面下面
  b = await open({ url: `${DEMO}/`, width: 1442, height: 900, dpr: 1, wait: 1500, init: RECORD + MEMBER + DEMO_SPOTS });
  const ads = () => R(`return window.__ads.slice();`);
  const placeAt = (sel, ratio) => R(`document.documentElement.style.scrollBehavior = 'auto'; const el = document.querySelector(${JSON.stringify(sel)}); const r = el.getBoundingClientRect();
    scrollTo(0, Math.max(0, r.top + scrollY - innerHeight + r.height * ${ratio})); return true;`);   // 讓這一塊從下緣露出 ratio 那麼多
  await R(`document.documentElement.style.scrollBehavior = 'auto'; return true;`);
  await b.sleep(1400);
  let log = await ads();
  t('橫幅不在畫面上：不算曝光', !log.some((a) => a.slot === 'home-top'), log);
  await placeAt('#spot-home-top .spot', 0.2);
  await b.sleep(1400);
  log = await ads();
  t('只露出兩成（大尺寸要三成）：停再久也不算', !log.some((a) => a.slot === 'home-top'), log);
  await placeAt('#spot-home-top .spot', 0.4);
  await b.sleep(500);
  await placeAt('#spot-home-top .spot', 0.1);
  await b.sleep(900);
  log = await ads();
  t('露出夠多但不到 1 秒就捲走：不算', !log.some((a) => a.slot === 'home-top'), log);
  await placeAt('#spot-home-top .spot', 0.4);
  await b.sleep(1400);
  log = await ads();
  t('露出四成、停 1 秒以上：算一次曝光（版位與哪一則都對）', log.filter((a) => a.k === 'ad_view' && a.slot === 'home-top' && a.item === 'home-top-t1').length === 1, log);
  await R(`scrollTo(0, 0); return true;`);
  await b.sleep(400);
  await placeAt('#spot-home-top .spot', 1);
  await b.sleep(1400);
  t('捲走再回來：同一頁同一則不重複算', (await ads()).filter((a) => a.k === 'ad_view' && a.slot === 'home-top').length === 1, await ads());
  await placeAt('#grid .spot-card', 0.6);
  await b.sleep(1400);
  t('贊助卡片（小尺寸）露出六成、停 1 秒：算一次', (await ads()).filter((a) => a.k === 'ad_view' && a.slot === 'home-feed').length === 1, await ads());
  // 打字篩選讓卡片重畫：同一則不再算
  await R(`const i = document.querySelector('#find-input'); i.value = 'x'; i.dispatchEvent(new Event('input', { bubbles: true })); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
  await b.sleep(400);
  await placeAt('#grid .spot-card', 0.8);
  await b.sleep(1400);
  t('卡片重畫成新的元素：同一則還是只算一次', (await ads()).filter((a) => a.k === 'ad_view' && a.slot === 'home-feed').length === 1, await ads());

  // 點擊：真的滑鼠點一下（新分頁開到 .invalid，不會連到任何地方）；中鍵也算
  const ct = await R(`const el = document.querySelector('#spot-home-top .spot'); el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  await b.click(ct[0], ct[1]);
  await b.sleep(400);
  t('點橫幅：算一次點擊', (await ads()).filter((a) => a.k === 'ad_click' && a.slot === 'home-top').length === 1, await ads());
  await R(`document.querySelector('#grid .spot-card').dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })); return true;`);
  t('用滑鼠中鍵開新分頁也算點擊', (await ads()).some((a) => a.k === 'ad_click' && a.slot === 'home-feed'), await ads());
  if (shots) {
    await R(`document.documentElement.style.scrollBehavior = 'auto'; const s = document.querySelector('#spot-home-top'); scrollTo(0, s.getBoundingClientRect().top + scrollY - 420); return true;`);
    await b.sleep(500); await b.shot(join(preview, '網站-廣告-首頁橫幅.png'));
    await R(`const s = document.querySelector('#grid .spot-card'); scrollTo(0, s.getBoundingClientRect().top + scrollY - 420); return true;`);
    await b.sleep(500); await b.shot(join(preview, '網站-廣告-首頁贊助卡片.png'));
  }
  b.close(); b = null;

  /* ---------- 播放頁 ---------- */
  console.log('\n網站：播放頁');
  b = await open({ url: `${DEMO}/watch.html?v=v01`, width: 1442, height: 900, dpr: 1, wait: 1600, init: RECORD + MEMBER + DEMO_SPOTS });
  const W = (js) => b.run(js);
  const w = await W(`const sec = document.querySelector('#spot-watch-top'), grid = document.querySelector('#recs .grid'), card = grid && grid.querySelector('.spot-card');
    return { prev: sec && sec.previousElementSibling && sec.previousElementSibling.className, next: sec && sec.nextElementSibling && sec.nextElementSibling.id, ratio: sec && (() => { const r = sec.querySelector('.spot').getBoundingClientRect(); return r.width / r.height; })(),
      at: card ? [...grid.children].indexOf(card) : -1, tag: card && card.tagName, meta: card && card.querySelector('.card__meta').textContent };`);
  t('播放頁的橫幅在影片標題那一塊下面、「同系列各集」上面', w.prev === 'watch' && w.next === 'eps' && Math.abs(w.ratio - 970 / 250) < 0.02, w);
  t('推薦影片的第 2 張是贊助卡片；沒有連結的卡片不能點（不是連結）', w.at === 1 && w.tag === 'DIV' && w.meta === '廣告 · 丁品牌', w);
  const recsCards = await W(`return [...document.querySelectorAll('#recs .grid > .card')].filter((c) => getComputedStyle(c).display !== 'none').length;`);
  t('推薦影片照樣排滿整排（贊助卡片也算一張）', recsCards > 0 && recsCards % 3 === 0, recsCards);
  if (shots) {
    await W(`document.documentElement.style.scrollBehavior = 'auto'; const s = document.querySelector('#spot-watch-top'); scrollTo(0, s.getBoundingClientRect().top + scrollY - 380); return true;`);
    await b.sleep(500); await b.shot(join(preview, '網站-廣告-播放頁橫幅.png'));
  }
  b.close(); b = null;

  /* ---------- 手機 ---------- */
  console.log('\n網站：手機');
  b = await open({ url: `${DEMO}/`, width: 390, height: 844, dpr: 2, wait: 1500, init: MEMBER + DEMO_SPOTS });
  let m = await b.run(`const a = document.querySelector('#spot-home-top .spot'), img = a.querySelector('img'); await new Promise((ok) => (img.complete ? ok() : img.addEventListener('load', ok, { once: true })));
    const r = a.getBoundingClientRect(); return { ratio: r.width / r.height, phone: img.currentSrc === window.OO_DEMO_SPOTS['home-top'].phone, full: Math.round(r.width) };`);
  t('手機：首頁橫幅改用手機的圖，比例 320:100', Math.abs(m.ratio - 3.2) < 0.03 && m.phone, m);
  if (shots) {
    await b.run(`document.documentElement.style.scrollBehavior = 'auto'; const s = document.querySelector('#spot-home-top'); scrollTo(0, s.getBoundingClientRect().top + scrollY - 300); return true;`);
    await b.sleep(500); await b.shot(join(preview, '網站-廣告-手機首頁.png'));
  }
  b.close(); b = null;
  b = await open({ url: `${DEMO}/watch.html?v=v01`, width: 390, height: 844, dpr: 2, wait: 1600, init: MEMBER + DEMO_SPOTS });
  m = await b.run(`const r = document.querySelector('#spot-watch-top .spot').getBoundingClientRect(); return { ratio: r.width / r.height };`);
  t('手機：播放頁橫幅沒有手機圖，照桌機那張的比例（970:250）', Math.abs(m.ratio - 970 / 250) < 0.03, m);
  b.close(); b = null;

  /* ---------- 沒有廣告：什麼都不畫 ---------- */
  console.log('\n網站：沒有廣告');
  b = await open({ url: `${DEMO}/`, width: 1442, height: 900, dpr: 1, wait: 1500, init: MEMBER });
  const none = await b.run(`return { spots: document.querySelectorAll('.spot, .spot-sec, .spot-card').length, order: [...document.querySelectorAll('#app > section')].map((s) => s.id).filter(Boolean) };`);
  t('沒有設定廣告：首頁沒有任何廣告的區塊，順序和原本一樣', none.spots === 0 && none.order.join() === 'top,resume,videos,shorts', none);
  b.close(); b = null;
  b = await open({ url: `${DEMO}/watch.html?v=v01`, width: 1442, height: 900, dpr: 1, wait: 1500, init: MEMBER });
  t('沒有設定廣告：播放頁也沒有', (await b.run(`return document.querySelectorAll('.spot, .spot-sec, .spot-card').length;`)) === 0);
} finally {
  if (b) b.close();
  clearTimeout(watchdog);
  server.kill('SIGTERM');
  demo.kill('SIGTERM');
}
console.log(`\n廣告版位畫面：${pass} 項通過，${fail} 項沒過`);
process.exit(fail ? 1 : 0);
