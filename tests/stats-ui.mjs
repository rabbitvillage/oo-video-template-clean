// 流量頁的畫面檢查（母版-FR-006）：網站真的把事件送到後台、管理員自己的瀏覽不算、流量頁的數字與操作、手機寬度
// 用法：node tests/stats-ui.mjs
// 不連 Cloudflare、不連 PikPak：自己開一台開發伺服器（4195；暫時的資料庫、PikPak 故意連不上、不接 R2）。約一分鐘。
// 「一般訪客」用一般手機的自我介紹，並把「自動化瀏覽器」的旗標關掉（navigator.webdriver），不然網站端不會送（這也是要檢查的一項）。
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const PORT = 4195, SITE = `http://localhost:${PORT}`, PASSWORD = 'test-only-' + '密碼';
const DEMO_VIDEO = '0123456789ab';   // 示範用的影片代號（假值，與畫面端送出的相同）
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const HUMAN = "Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });";   // 一般的瀏覽器
const tmp = mkdtempSync(join(tmpdir(), 'oo-stats-ui-'));
let pass = 0, fail = 0;
const t = (name, ok, got) => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };

const server = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], {
  env: { ...process.env, OO_DB: join(tmp, 'ui.sqlite'), ADMIN_PASSWORD: PASSWORD, DAV_URL: 'http://127.0.0.1:9', DAV_AUTH: 'Basic eDp4', NO_AI: '1', NO_R2: '1', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((ok, bad) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) ok(); });
  server.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});
const watchdog = setTimeout(() => { console.log('\n✗ 超過五分鐘沒有跑完，中止。'); server.kill('SIGTERM'); process.exit(1); }, 300000);

// 管理端的後台（這支程式自己登入，拿統計的數字來對照畫面）
let cookie = '';
async function admin(path, init = {}) {
  if (!cookie) {
    const r = await fetch(SITE + '/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: PASSWORD }) });
    cookie = (r.headers.get('set-cookie') || '').split(';')[0];
  }
  const r = await fetch(SITE + '/api/admin' + path, { ...init, headers: { cookie, ...(init.body ? { 'content-type': 'application/json' } : {}) } });
  return r.json();
}
const today = () => admin('/stats?range=today');
const browsers = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function browser(opts) {
  const b = await open({ width: 1440, height: 900, dpr: 1, wait: 1200, ...opts });
  browsers.push(b);
  const run = (js) => b.run(js);
  // 等到條件成立（js 是一個運算式），最多 ms 毫秒
  const until = async (js, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await run(`return (${js});`).catch(() => false)) return true; await b.sleep(120); } return false; };
  const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  const click = async (sel, wait = 700) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; };
  return { b, run, until, click, center };
}
async function login(x) {
  await x.until(`!!document.querySelector('#pw')`);
  await x.run(`document.querySelector('#pw').value = ${JSON.stringify(PASSWORD)}; document.querySelector('#login').requestSubmit(); return true;`);
  return x.until(`!!document.querySelector('#side [data-view="stats"]') && !document.querySelector('.gate')`);
}

try {
  /* ---------- 還沒有任何紀錄的流量頁 ---------- */
  console.log('流量頁：還沒有紀錄');
  const A = await browser({ url: `${SITE}/admin.html`, ua: MAC, init: HUMAN });
  t('管理端登入', await login(A));
  t('側欄有「流量」這一項（在「會員」與「狀態」之間）', await A.run(`const items = [...document.querySelectorAll('#side .nav__item[data-view]')].map((a) => a.dataset.view); return items.indexOf('stats') === items.indexOf('members') + 1 && items.indexOf('status') === items.indexOf('stats') + 1 && document.querySelector('#side [data-view="stats"]').textContent.trim() === '流量';`));
  await A.click('#side [data-view="stats"]', 300);
  t('打開流量頁：四格、圖表、7 根長條', await A.until(`document.querySelectorAll('#sx-kpis .kpi').length === 4 && document.querySelectorAll('#sx-bars .bar').length === 7`), await A.run(`return document.querySelector('#view').textContent.slice(0, 200)`));
  t('沒有紀錄：瀏覽次數 0，寫著「還沒有任何紀錄」', await A.run(`return document.querySelector('[data-metric="view"] .kpi__num').textContent === '0' && document.querySelector('#sx-chart').textContent.includes('還沒有任何紀錄');`));
  t('側欄的「流量」亮著、網址是 #/stats', await A.run(`return document.querySelector('#side [data-view="stats"]').classList.contains('is-on') && location.hash === '#/stats';`));

  /* ---------- 網站真的送到後台 ---------- */
  console.log('網站送事件');
  const robot = await browser({ url: `${SITE}/`, ua: IPHONE, width: 390, height: 844 });
  await robot.b.sleep(1200);
  t('自動化瀏覽器（navigator.webdriver）打開網站：不送', !(await today()).kinds.view, (await today()).kinds);
  const V = await browser({ url: `${SITE}/`, ua: IPHONE, init: HUMAN, width: 390, height: 844 });
  await V.until(`!!window.OO_STATS`);
  t('一般手機打開首頁：後台記了一次瀏覽（手機、直接進站、訪客）', await (async () => { for (let i = 0; i < 30; i++) { const v = (await today()).kinds.view; if (v && v.total.n === 1) return v.by.dev[0].key === 'mobile' && v.by.ref[0].key === '' && v.by.who[0].key === 'guest'; await sleep(150); } return false; })(), (await today()).kinds.view);
  // 播一支影片（當場錄的三秒畫面）兩秒多，再換頁：開始播放算一次、看了多久在離開頁面時送出
  await V.run(`
    const cv = Object.assign(document.createElement('canvas'), { width: 320, height: 180 });
    const g = cv.getContext('2d');
    let n = 0;
    const tick = setInterval(() => { g.fillStyle = 'hsl(' + (n++ * 9) + ',60%,40%)'; g.fillRect(0, 0, 320, 180); }, 40);
    const rec = new MediaRecorder(cv.captureStream(25), { mimeType: 'video/webm;codecs=vp8' });
    const parts = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    const done = new Promise((ok) => (rec.onstop = ok));
    rec.start(200);
    await new Promise((ok) => setTimeout(ok, 3500));
    rec.stop(); await done; clearInterval(tick);
    const v = Object.assign(document.createElement('video'), { muted: true, playsInline: true, src: URL.createObjectURL(new Blob(parts, { type: 'video/webm' })) });
    document.body.append(v);
    OO_STATS.media(v, '0123456789ab');
    await v.play();
    await new Promise((ok) => setTimeout(ok, 2600));
    v.pause();
    return true;`);
  t('影片開始播：記一次播放', await (async () => { for (let i = 0; i < 20; i++) { const p = (await today()).kinds.play; if (p && p.total.n === 1 && p.by.item[0].key === DEMO_VIDEO) return true; await sleep(150); } return false; })(), (await today()).kinds.play);
  await V.run(`setTimeout(() => { location.href = '/?again'; }, 30); return true;`);
  await V.b.sleep(1500);
  const t1 = await today();
  t('換頁時送出看了多久（2 到 3 秒，只算真的在播的時間）', !!t1.kinds.watch && t1.kinds.watch.total.v >= 2 && t1.kinds.watch.total.v <= 3, t1.kinds.watch);
  t('換到的那一頁也記一次瀏覽，來源是站內換頁', t1.kinds.view.total.n === 2 && t1.kinds.view.by.ref.some((x) => x.key === '=' && x.n === 1), t1.kinds.view);
  t('訪客：同一個人算一位', t1.kinds.view.total.u === 1, t1.kinds.view.total);
  // 管理員自己打開網站：不算
  await A.run(`setTimeout(() => { location.href = '/'; }, 30); return true;`);
  await A.b.sleep(1800);
  t('管理員（登入著管理端）自己打開網站：不算', (await today()).kinds.view.total.n === 2, (await today()).kinds.view.total);

  /* ---------- 流量頁的數字與操作 ---------- */
  console.log('流量頁：數字與操作');
  await A.run(`setTimeout(() => { location.href = '/admin.html#/stats'; }, 30); return true;`);
  await A.b.sleep(1500);
  t('回到流量頁：瀏覽次數 2、訪客 1、播放次數 1', await A.until(`document.querySelector('[data-metric="view"] .kpi__num')?.textContent === '2' && document.querySelector('[data-metric="visitor"] .kpi__num').textContent === '1' && document.querySelector('[data-metric="play"] .kpi__num').textContent === '1'`), await A.run(`return [...document.querySelectorAll('.kpi__num')].map((x) => x.textContent)`));
  t('觀看時數用秒數顯示（不到一分鐘）', await A.run(`return /^[23]秒$/.test(document.querySelector('[data-metric="watch"] .kpi__num').textContent);`), await A.run(`return document.querySelector('[data-metric="watch"] .kpi__num').textContent`));
  t('熱門影片：有一列（已移除的影片，因為這支是當場錄的、不在片庫裡），1 次播放', await A.run(`const rows = document.querySelectorAll('.sxvid'); return rows.length === 1 && rows[0].textContent.includes('已移除的影片') && rows[0].querySelector('.sxvid__n').textContent.startsWith('1');`));
  t('來源：直接進站 1（站內換頁不列）；誰在看：手機 100%', await A.run(`const box = [...document.querySelectorAll('.sxgrid .box')]; const src = box.find((b) => b.querySelector('h2').textContent === '來源'); const who = box.find((b) => b.querySelector('h2').textContent === '誰在看'); return src.querySelectorAll('.sxrow').length === 1 && src.textContent.includes('直接進站') && who.textContent.includes('手機100%');`));

  // 換成「播放次數」：選取的底色滑過去，最後一根（今天）從原本的高度縮到新的高度（不是瞬間換掉）
  const barH = `const i = document.querySelector('#sx-bars .bar:last-child i'); return i.getBoundingClientRect().height;`;
  const h0 = await A.run(barH);
  const playTile = await A.center('[data-metric="play"]');
  await A.b.click(playTile[0], playTile[1]);
  await A.b.sleep(90);
  const hMid = await A.run(barH);
  await A.b.sleep(700);
  const h1 = await A.run(barH);
  t('換成播放次數：今天那一根由高變低，中途有在變（過渡）', h0 > h1 + 20 && hMid < h0 - 1 && hMid > h1 + 1, { h0, hMid, h1 });
  t('換成播放次數：那一格選中、底色移到那一格、圖表標題換掉', await A.run(`const on = document.querySelector('.kpi.is-on'); const ink = document.querySelector('.kpis__ink'); return on.dataset.metric === 'play' && on.getAttribute('aria-selected') === 'true' && Math.abs(parseFloat(getComputedStyle(ink).translate) - on.offsetLeft) < 2 && Math.abs(ink.offsetWidth - on.offsetWidth) < 2 && document.querySelector('#sx-chart h2').textContent === '播放次數';`), await A.run(`const on = document.querySelector('.kpi.is-on'); const ink = document.querySelector('.kpis__ink'); return [on.dataset.metric, getComputedStyle(ink).translate, on.offsetLeft, document.querySelector('#sx-chart h2').textContent]`));
  // 滑鼠移到今天那一根：浮出那一根的數字
  const last = await A.run(`const r = document.querySelector('#sx-bars .bar:last-child').getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.bottom - 10)];`);
  await A.b.move(last[0], last[1]);
  await A.b.sleep(350);
  t('滑鼠移到今天那一根：浮出「1 次播放」與日期，那一根亮起來', await A.run(`const tip = document.querySelector('#sx-tip'); return tip.classList.contains('is-on') && tip.textContent.includes('1 次播放') && /月 \\d+ 日/.test(tip.textContent) && document.querySelector('#sx-bars .bar:last-child').classList.contains('is-hot');`), await A.run(`return document.querySelector('#sx-tip').textContent`));
  await A.b.move(700, 880);
  await A.b.sleep(300);
  t('滑鼠離開圖表：數字收起來', await A.run(`return !document.querySelector('#sx-tip').classList.contains('is-on') && !document.querySelector('#sx-bars .is-hot');`));

  // 換日期範圍
  await A.click('[data-name="stats-range"] [data-value="today"]', 200);
  t('今天：每小時一根（24 根），標題寫「今天到目前為止」', await A.until(`document.querySelectorAll('#sx-bars .bar').length === 24 && document.querySelector('#sx-chart').textContent.includes('今天到目前為止')`));
  t('今天：和「昨天這個時候」比', await A.run(`return document.querySelector('[data-metric="view"] .kpi__delta').textContent.includes('昨天這個時候');`), await A.run(`return document.querySelector('[data-metric="view"] .kpi__delta').textContent`));
  await A.click('[data-name="stats-range"] [data-value="30"]', 200);
  t('30 天：30 根', await A.until(`document.querySelectorAll('#sx-bars .bar').length === 30`));
  await A.click('[data-name="stats-range"] [data-value="90"]', 200);
  t('90 天：90 根，最後一根標著「今天」', await A.until(`document.querySelectorAll('#sx-bars .bar').length === 90 && [...document.querySelectorAll('.plot__x span')].pop().textContent === '今天'`));
  await A.click('[data-name="stats-range"] [data-value="7"]', 200);
  t('回到 7 天：一分鐘內要過的，直接換上（不用再等後台）', await A.until(`document.querySelectorAll('#sx-bars .bar').length === 7 && !document.querySelector('#stx').classList.contains('is-wait')`, 1500));

  // 時區
  await A.run(`const s = document.querySelector('#stats-tz'); s.value = 'Asia/Ho_Chi_Minh'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await A.until(`!!document.querySelector('.toast')`, 5000);
  t('換時區：提示「之後的日子改用胡志明市的午夜分天」，後台也換了', (await A.run(`return document.querySelector('.toast')?.textContent || ''`)).includes('胡志明市') && (await admin('/stats?range=7')).tz === 'Asia/Ho_Chi_Minh');
  await admin('/stats/settings', { method: 'PUT', body: JSON.stringify({ tz: 'Asia/Taipei' }) });

  // 匯入的數字（之後的廣告報表）：出現在「其他數據」
  const day = (await today()).today;
  await admin('/stats/import', { method: 'PUT', body: JSON.stringify({ source: 'adnet', rows: [{ day, kind: 'ad_impressions', dim: 'slot', key: 'home-top', n: 1200 }, { day, kind: 'ad_impressions', dim: 'slot', key: 'watch-side', n: 300 }] }) });
  t('還沒有匯入時沒有「其他數據」這一塊', await A.run(`return ![...document.querySelectorAll('.sxgrid h2')].some((h) => h.textContent === '其他數據');`));
  await A.click('[data-act="stats-reload"]', 200);
  // 版位寫成管理端「廣告」頁的簡稱（母版-FR-007）：home-top 是「首頁橫幅」
  t('匯入之後按重新整理：出現「其他數據」，曝光 1,500、照版位分', await A.until(`[...document.querySelectorAll('.sxo')].some((o) => o.textContent.includes('ad_impressions') && o.textContent.includes('1,500') && o.textContent.includes('照版位分') && o.textContent.includes('首頁橫幅'))`));

  /* ---------- 手機寬度 ---------- */
  console.log('手機寬度');
  const M = await browser({ url: `${SITE}/admin.html#/stats`, width: 390, height: 844 });
  t('手機寬度：登入', await login(M));
  t('手機寬度：四格排成兩排、沒有左右捲動', await M.until(`document.querySelectorAll('#sx-kpis .kpi').length === 4`) && await M.run(`return getComputedStyle(document.querySelector('#sx-kpis')).gridTemplateColumns.split(' ').length === 2 && document.documentElement.scrollWidth <= innerWidth;`), await M.run(`return [getComputedStyle(document.querySelector('#sx-kpis')).gridTemplateColumns, document.documentElement.scrollWidth]`));
  t('手機寬度：下面幾塊排成一欄，順序是 熱門影片、來源、誰在看、地區', await M.run(`const boxes = [...document.querySelectorAll('.sxgrid .box')].map((b) => [b.querySelector('h2').textContent, b.getBoundingClientRect().top]).sort((a, b) => a[1] - b[1]).map((x) => x[0]); return boxes.slice(0, 4).join() === '熱門影片,來源,誰在看,地區';`), await M.run(`return [...document.querySelectorAll('.sxgrid .box')].map((b) => [b.querySelector('h2').textContent, Math.round(b.getBoundingClientRect().top)])`));

  const errors = browsers.flatMap((x) => x.errors);
  t('所有頁面都沒有程式錯誤', errors.length === 0, errors);
} catch (e) {
  t('執行時沒有出錯', false, e.stack);
} finally {
  clearTimeout(watchdog);
  for (const b of browsers) b.close();
  server.kill('SIGTERM');
}
console.log(fail ? `\n流量頁畫面：${fail} 項沒過（共 ${pass + fail} 項）` : `\n流量頁畫面：全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
