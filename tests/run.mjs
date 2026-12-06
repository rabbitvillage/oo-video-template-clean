// 首頁功能檢查：把「使用者會做的操作」自動做一遍，確認結果正確。
// 用法：node tests/run.mjs          （要先在另一個終端機執行 node tools/serve.mjs）
// 看到「全部通過」代表功能沒壞；有 ✗ 的那一行就是壞掉的地方。
// 這裡只檢查「功能對不對」；動畫中途好不好看要用 tools/cast.mjs 錄下來用眼睛看。
import { open, SITE_URL } from '../tools/browser.mjs';
import { WATCH_CASES, KEYS_PAGE, HERO_PAGE } from './watch-cases.mjs'; // 播放頁的檢查項目放在另一個檔案

// 每一組檢查都共用的小工具（在頁面裡執行）
const HELPERS = `
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const key = (el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const input = $('#find-input'), find = $('#find'), html = document.documentElement;
const panelOpen = () => find.classList.contains('is-open');
const type = async (text) => { input.focus(); input.value = text; input.dispatchEvent(new Event('input', { bubbles: true })); await wait(500); };
const cards = () => $$('#grid .card, #shelf .card').length;
const tokens = () => $$('.token').map((b) => b.dataset.untag);
const order = () => $$('#grid .card').map((c) => c.dataset.watch);
const barTop = () => Math.round($('.find__bar').getBoundingClientRect().top);
const leftover = () => html.className.split(' ').filter((c) => c.startsWith('vt-')).join(' '); // 動畫用的暫時標記，結束後應該清乾淨
const out = [];
const t = (name, ok, got) => out.push([name, !!ok, got === undefined ? '' : JSON.stringify(got)]);
`;

const CASES = [
  { name: '中等寬度（800×800，把視窗拉窄）：選單不消失，收成左上角的按鈕', size: { width: 800, height: 800 }, js: `
    const see = (s) => { const el = $(s); const st = getComputedStyle(el); return st.display !== 'none' && st.visibility !== 'hidden' && +st.opacity > 0; };
    const box = (s) => $(s).getBoundingClientRect();
    t('一開始：左上角有選單按鈕，側欄收著，沒有手機的底部選單', see('#side-toggle') && !see('#side') && !see('#dock'), [see('#side-toggle'), see('#side'), see('#dock')]);
    $('#side-toggle').click(); await wait(600);
    t('按按鈕：側欄展開，蓋在內容上面，內容沒有被推開', see('#side') && html.classList.contains('side-open') && Math.round(box('.find__bar').left) === 20, [see('#side'), Math.round(box('.find__bar').left)]);
    $('#side .nav__item[data-nav="videos"]').click(); await wait(1500);
    const title = box('.find__head h2'), btn = box('#side-toggle');
    t('點選單裡的「影片」：側欄收回，捲到影片區，標題沒有被按鈕蓋住', !see('#side') && scrollY > 100 && title.top >= btn.bottom, [see('#side'), Math.round(scrollY), Math.round(title.top), Math.round(btn.bottom)]);
    $('#side-toggle').click(); await wait(500);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true })); await wait(500);
    t('展開後點旁邊的空白：側欄收回', !see('#side'));
    window.scrollTo({ top: 1400, behavior: 'instant' }); await wait(900);
    const bar = box('.find__bar'), tg = box('#side-toggle');
    const apart = bar.left >= tg.right || bar.top >= tg.bottom;
    t('往下捲、搜尋列固定在上方：按鈕和搜尋列排成一列，沒有重疊，也沒有左右捲動', find.classList.contains('is-stuck') && apart && Math.round(bar.left - tg.right) === 8 && html.scrollWidth <= innerWidth, { bar: [Math.round(bar.left), Math.round(bar.top)], btn: [Math.round(tg.right), Math.round(tg.bottom)] });
    return out;` },
  { name: '側欄光標：頁面很短時（搜尋沒有結果），點「影片」再點「首頁」，光標要跟著回到首頁', size: { width: 1366, height: 768 }, js: `
    await type('zzzz'); input.blur(); await wait(400);
    const on = () => ($('#side .nav__item.is-on') || {}).textContent;
    const inkY = () => $('#side .nav__ink').style.getPropertyValue('--y');
    const info = () => ({ on: on(), inkY: inkY(), scrollY: Math.round(scrollY), docH: document.documentElement.scrollHeight, vh: innerHeight });
    $('#side .nav__item[data-nav="videos"]').click(); await wait(1500);
    const a = info();
    t('點「影片」：光標移到「影片」', a.on === '影片', a);
    $('#side .nav__item[data-nav="top"]').click(); await wait(1500);
    const b = info();
    t('再點「首頁」：回到最上面，光標也回到「首頁」', b.on === '首頁' && b.scrollY === 0 && b.inkY === $('#side .nav__item[data-nav="top"]').offsetTop + 'px', b);
    return out;` },
  { name: '找片：打字、選標籤、鍵盤操作', js: `
    await type('海');
    const listed = $$('#find-panel .tag').filter((b) => b.getClientRects().length).map((b) => b.dataset.tag);
    t('打字後標籤面板打開，只列出名稱相符的標籤', panelOpen() && listed.length > 0 && listed.every((n) => n.includes('海')), listed);
    $('.tag[data-tag="海邊"]').click(); await wait(700);
    t('選了打字找到的標籤：面板關閉、字清掉、標籤進搜尋框、游標回到搜尋框', !panelOpen() && input.value === '' && tokens().join() === '海邊' && document.activeElement === input, tokens());
    t('標題旁顯示符合的支數，並出現「清除篩選」', /共 \\d+ 支/.test($('#lib-note').textContent) && !$('#lib-clear').hidden, $('#lib-note').textContent);
    input.focus(); key(input, 'ArrowDown'); await wait(500);
    const first = document.activeElement.dataset.tag;
    key(document.activeElement, 'ArrowRight');
    const second = document.activeElement.dataset.tag;
    t('按 ↓ 進入標籤面板，方向鍵可以在標籤之間移動', panelOpen() && first && second && first !== second, [first, second]);
    document.activeElement.click(); await wait(700);
    t('在面板裡選標籤：面板保持開啟，可以繼續選', panelOpen() && tokens().length === 2, tokens());
    key(document, 'Escape'); await wait(400);
    t('按 Esc 關閉面板，游標回到搜尋框', !panelOpen() && document.activeElement === input);
    key(input, 'Backspace'); await wait(700);
    t('搜尋框是空的時候按 Backspace，移除最後一個標籤', tokens().length === 1, tokens());
    $('#lib-clear').click(); await wait(700);
    t('清除篩選：標籤全部移除、影片全部回來', tokens().length === 0 && cards() === SITE.videos.length && $('#lib-clear').hidden, cards());
    t('動畫結束後沒有殘留的暫時標記', leftover() === '', leftover());
    return out;` },

  { name: '排序', js: `
    $('#videos').scrollIntoView({ block: 'start', behavior: 'instant' }); await wait(300);
    $('#sort-toggle').click(); await wait(300);
    t('按排序鈕打開選單', $('#sort-menu').classList.contains('is-open'));
    $('[data-sort="short"]').click(); await wait(700);
    const secs = order().map((id) => SITE.byId(id).secs);
    t('片長由短到長：照片長排好、選單關閉、按鈕顯示目前的排序', secs.every((s, i) => i === 0 || secs[i - 1] <= s) && !$('#sort-menu').classList.contains('is-open') && $('#sort-label').textContent === '片長由短到長', secs);
    $('#sort-toggle').click(); await wait(250); $('[data-sort="random"]').click(); await wait(700);
    const r1 = order();
    $('#sort-toggle').click(); await wait(250); $('[data-sort="random"]').click(); await wait(700);
    const r2 = order();
    t('隨機推薦：再點一次會換一批順序，影片不會變多或變少', r1.join() !== r2.join() && [...r1].sort().join() === [...r2].sort().join(), [r1.slice(0, 3), r2.slice(0, 3)]);
    $('#sort-toggle').click(); await wait(250); $('[data-sort="new"]').click(); await wait(700);
    const dates = order().map((id) => SITE.byId(id).date);
    t('最新上架：回到依上架日期由新到舊', dates.every((d, i) => i === 0 || dates[i - 1] >= d), dates.slice(0, 4));
    return out;` },

  { name: '會員：註冊視窗、登入、登出', js: `
    $('.hero .btn').click(); await wait(700);
    t('訪客點主打圖的按鈕 → 出現註冊視窗，游標在視窗裡', !!$('#auth-modal') && $('#auth-title').textContent === '註冊會員' && !!document.activeElement.closest('.sheet'), $('#auth-title') && $('#auth-title').textContent);
    key(document, 'Escape'); await wait(700);
    t('按 Esc 關閉視窗，按鈕恢復原狀', !$('#auth-modal') && $('.hero .btn').style.viewTransitionName === '');
    $('#grid .card').click(); await wait(700);
    t('訪客點影片 → 出現註冊視窗，並說明這支影片是會員專屬', !!$('#auth-modal') && $('.sheet__lead').textContent.includes('會員專屬'), $('.sheet__lead') && $('.sheet__lead').textContent);
    const h1 = $('.sheet').getBoundingClientRect().height;
    $('.seg__item[data-value="login"]').click(); await wait(700);
    t('切到「登入」：標題改變、暱稱欄位收起來（視窗變矮）', $('#auth-title').textContent === '登入' && $('.sheet').getBoundingClientRect().height < h1);
    $('.seg__item[data-value="register"]').click(); await wait(700);
    $('[name=nick]').value = '小魚';
    $('#auth-form').requestSubmit(); await wait(900);
    t('送出後變成會員：視窗關閉、側欄出現帳號、出現「繼續觀看」', !$('#auth-modal') && html.classList.contains('is-member') && $('#account').textContent.includes('小魚') && $('#resume').getClientRects().length > 0, $('#account') && $('#account').textContent.trim());
    t('帳號那一列沒有殘留動畫用的名字', $('#account').style.viewTransitionName === '');
    $('#account').click(); await wait(400);
    t('點帳號打開選單', $('#account-menu').classList.contains('is-open'));
    $('[data-logout]').click(); await wait(900);
    t('登出後回到訪客：「繼續觀看」收起來', !html.classList.contains('is-member') && $('#resume').getClientRects().length === 0);
    return out;` },

  { name: '版面：側欄收合、主打圖、畫面不跳', js: `
    const left0 = Math.round($('.hero__title').getBoundingClientRect().left);
    $('#side-toggle').click(); await wait(700);
    const left1 = Math.round($('.hero__title').getBoundingClientRect().left);
    t('收合側欄：內容往左補滿', html.classList.contains('side-off') && left1 < left0, [left0, left1]);
    $('#side-toggle').click(); await wait(700);
    t('再按一次：側欄回來，內容回到原位', !html.classList.contains('side-off') && Math.round($('.hero__title').getBoundingClientRect().left) === left0);
    const title0 = $('.hero__title').textContent;
    $$('.hero__dot')[1].click(); await wait(800);
    t('點主打圖右下角第二條線：換成另一支影片', $('.hero__title').textContent !== title0 && getComputedStyle($('#hero-dots')).getPropertyValue('--i').trim() === '1', $('.hero__title').textContent);
    $('.side [data-series="city"]').click(); await wait(800);
    t('點側欄的系列：只剩那個系列，「影片」區被帶到畫面上方', $('#lib-title').textContent === '城市夜行' && barTop() === 40, [$('#lib-title').textContent, barTop()]);
    const top0 = barTop();
    await type('縮時');
    t('結果變少、頁面變短時：找片列留在原地，畫面不會跳', barTop() === top0 && cards() >= 1, [top0, barTop(), cards()]);
    input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); await wait(400);
    key(document, 'Escape'); await wait(300);
    window.scrollTo({ top: 0, behavior: 'instant' }); await wait(300);
    t('往回捲到最上面：為了不跳而墊的空白已經收掉', $('#hold').getBoundingClientRect().height === 0, $('#hold').getBoundingClientRect().height);
    $('.side [data-nav="videos"]').click(); await wait(900);
    t('點側欄「影片」：離開系列，回到全部影片', $('#lib-title').textContent === '影片' && cards() === SITE.videos.length, cards());
    t('動畫結束後沒有殘留的暫時標記', leftover() === '', leftover());
    return out;` },

  { name: '找片列固定在畫面上方', js: `
    $('#videos').scrollIntoView({ block: 'start', behavior: 'instant' }); await wait(300);
    const top0 = barTop();
    window.scrollBy({ top: 700, behavior: 'instant' }); await wait(500);
    t('往下捲：找片列留在畫面上方同一個位置，後面墊上底色', barTop() === top0 && find.classList.contains('is-stuck') && getComputedStyle($('.find__scrim')).opacity === '1', [top0, barTop()]);
    let under = null; // 找一張正好捲到固定列後面的影片
    for (let i = 0; i < 8 && !under; i++) {
      under = $$('#grid .card').find((c) => { const r = c.getBoundingClientRect(); return r.top < 20 && r.bottom > 24; });
      if (!under) { window.scrollBy({ top: 50, behavior: 'instant' }); await wait(150); }
    }
    const hit = under && document.elementFromPoint(Math.round(under.getBoundingClientRect().left + 50), 20);
    t('捲到固定列後面、看不見的影片不會被點到', under && hit && !hit.closest('.card'), hit && hit.className);
    $('#sort-toggle').click(); await wait(400); $('[data-sort="short"]').click(); await wait(800);
    const c1 = Math.round($('#grid .card').getBoundingClientRect().top);
    t('捲到下面再換排序：回到第一支影片，找片列沒有移動', barTop() === top0 && c1 > top0 && c1 < 200, [barTop(), c1]);
    window.scrollBy({ top: 700, behavior: 'instant' }); await wait(500);
    $('#find-toggle').click(); await wait(500);
    $('.tag[data-tag="雲海"]').click(); await wait(800);
    const c2 = Math.round($('#grid .card, #shelf .card').getBoundingClientRect().top);
    t('捲到下面再選標籤：找片列沒有移動、面板還開著，結果回到最前面（不是一片空白）', barTop() === top0 && panelOpen() && c2 > 0 && c2 < innerHeight, [barTop(), c2]);
    $('#find-toggle').click(); await wait(500);
    $('#lib-clear').click(); await wait(800);
    window.scrollTo({ top: 0, behavior: 'instant' }); await wait(500);
    t('捲回最上面：找片列回到原本的位置，底色收掉', !find.classList.contains('is-stuck') && getComputedStyle($('.find__scrim')).opacity === '0' && barTop() > top0, barTop());
    $('#side-toggle').click(); await wait(700);
    $('#videos').scrollIntoView({ block: 'start', behavior: 'instant' }); await wait(300);
    window.scrollBy({ top: 300, behavior: 'instant' }); await wait(700);
    const tr = $('#side-toggle').getBoundingClientRect(), hr = $('#lib-title').getBoundingClientRect();
    t('側欄收合時：標題往右讓開，不會被左上角的收合鈕蓋住', hr.left >= tr.right, [Math.round(tr.right), Math.round(hr.left)]);
    t('動畫結束後沒有殘留的暫時標記', leftover() === '', leftover());
    return out;` },

  { name: '手機尺寸（390×844）：只有搜尋那一條固定', size: { width: 390, height: 844 }, js: `
    $('#videos').scrollIntoView({ block: 'start', behavior: 'instant' }); await wait(300);
    window.scrollBy({ top: 700, behavior: 'instant' }); await wait(500);
    t('往下捲：搜尋那一條停在距離上緣 12px，標題已經捲走', barTop() === 12 && $('#lib-title').getBoundingClientRect().bottom <= 0, barTop());
    $('#find-toggle').click(); await wait(500);
    $('.tag[data-tag="海邊"]').click(); await wait(800);
    const c = Math.round($('#grid .card, #shelf .card').getBoundingClientRect().top);
    t('從固定的搜尋列選標籤：搜尋列沒有移動，結果回到最前面', barTop() === 12 && tokens().length === 1 && c > 0 && c < innerHeight, [barTop(), tokens(), c]);
    const tools = $('.find__tools').getBoundingClientRect(), bar = $('.find__bar').getBoundingClientRect();
    t('「排序」「標籤」兩顆按鈕留在搜尋列的右上角', Math.round(bar.right - tools.right) === 4 && Math.round(tools.top - bar.top) === 4, [Math.round(bar.right - tools.right), Math.round(tools.top - bar.top)]);
    return out;` },
];

// 需要「真的滑鼠點擊」的檢查：動畫進行中連續快速點擊，每一下都要被接住
async function rapidClicks(b) {
  const out = [];
  await b.run(`document.querySelector('#videos').scrollIntoView({ block: 'start', behavior: 'instant' }); await new Promise((r) => setTimeout(r, 300)); document.querySelector('#find-toggle').click(); await new Promise((r) => setTimeout(r, 600));`);
  const center = (sel) => b.run(`const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
  const tags = ['城市', '夜晚', '夜景'];
  const pts = [];
  for (const n of tags) pts.push(await center(`.tag[data-tag="${n}"]`));
  for (const [x, y] of pts) { await b.click(x, y); await b.sleep(120); }
  await b.sleep(900);
  const a = await b.run(`return { tokens: [...document.querySelectorAll('.token')].map((x) => x.dataset.untag), open: document.querySelector('#find').classList.contains('is-open') };`);
  out.push(['每 0.12 秒連點三個標籤（動畫還在跑）：三個都選到，面板沒有被誤關', a.tokens.length === 3 && a.open, JSON.stringify(a)]);
  const [fx, fy] = await center('#find-toggle');
  await b.click(fx, fy); await b.sleep(500);
  const [sx, sy] = await center('#side-toggle');
  for (let i = 0; i < 3; i++) { await b.click(sx, sy); await b.sleep(120); }
  await b.sleep(900);
  const s = await b.run(`const h = document.documentElement; return { off: h.classList.contains('side-off'), left: h.className.split(' ').filter((c) => c.startsWith('vt-')).join(' ') };`);
  out.push(['每 0.12 秒連按三次側欄收合鈕：三次都有作用（最後是收合狀態），沒有殘留標記', s.off && s.left === '', JSON.stringify(s)]);
  return out;
}

// 播放頁：鍵盤操作與劇院模式。用真的鍵盤按，並把影片換成「會記下每一次播放、暫停、跳轉」的替身，
// 這樣才知道每個鍵是不是只作用一次（播放器自己也有快捷鍵，不能兩邊都動）
async function playbackKeys(b) {
  const out = [];
  const t = (name, ok, got) => out.push([name, !!ok, got === undefined ? '' : JSON.stringify(got)]);
  for (let i = 0; i < 40 && !(await b.run(`return !!customElements.get('video-skin');`)); i++) await b.sleep(250);
  await b.sleep(500);
  const before = await b.run(`
    const vid = document.querySelector('.stage__player video');
    window.__st = { duration: 1000, currentTime: 250, paused: true, ended: false, readyState: 4, videoWidth: 1920, videoHeight: 1080 };
    window.__calls = { play: 0, pause: 0, seeks: [] };
    for (const k of ['duration', 'paused', 'ended', 'readyState', 'videoWidth', 'videoHeight']) Object.defineProperty(vid, k, { configurable: true, get: () => __st[k] });
    Object.defineProperty(vid, 'currentTime', { configurable: true, get: () => __st.currentTime, set: (x) => { __st.currentTime = x; __calls.seeks.push(Math.round(x)); } });
    vid.play = () => { __calls.play++; __st.paused = false; ['play', 'playing', 'timeupdate'].forEach((x) => vid.dispatchEvent(new Event(x))); return Promise.resolve(); };
    vid.pause = () => { __calls.pause++; __st.paused = true; vid.dispatchEvent(new Event('pause')); };
    const r = document.querySelector('#stage').getBoundingClientRect();
    return { w: Math.round(r.width), side: !document.documentElement.classList.contains('side-off') };`);
  const look = () => b.run(`const r = document.querySelector('#stage').getBoundingClientRect(); const h = document.documentElement;
    return { theater: h.classList.contains('is-theater'), sideOff: h.classList.contains('side-off'), w: Math.round(r.width), ratio: +(r.width / r.height).toFixed(2), bottom: Math.round(r.bottom), vh: innerHeight, calls: __calls, at: __st.currentTime, hint: (document.querySelector('.stage__hint.is-on') || {}).textContent || '', saved: localStorage.getItem('oo.side') };`);

  await b.key(' '); await b.sleep(900);
  let s = await look();
  t('空白鍵（還沒播）：開始播放，只播一次', s.calls.play === 1 && s.calls.pause === 0, s.calls);
  t('開始播放後：左側選單自動收起，而且沒有改掉「平常要不要收合」的記憶', before.side && s.theater && s.sideOff && s.saved !== 'off', { before, theater: s.theater, sideOff: s.sideOff, saved: s.saved });
  t('播放區變大，維持影片本身的比例（16:9），整個畫面不用捲動就看得到', s.w > before.w && Math.abs(s.ratio - 1.78) < 0.02 && s.bottom <= s.vh, { before: before.w, now: s.w, ratio: s.ratio, bottom: s.bottom, vh: s.vh });
  // 播放中的選單按鈕：收成播放區左邊的細把手，移上去才長回來
  const tog = () => b.run(`const r = document.querySelector('#side-toggle').getBoundingClientRect(), st = document.querySelector('#stage').getBoundingClientRect(); return { l: Math.round(r.left), top: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), r: Math.round(r.right), stage: Math.round(st.left) };`);
  let g = await tog();
  t('播放中：選單按鈕收成播放區左邊的一條細把手，沒有蓋在影片上', g.w <= 8 && g.r <= g.stage, g);
  await b.move(g.l + 3, g.top + 20); await b.sleep(700);
  g = await tog();
  t('滑鼠移到把手上：長回原本大小的按鈕，仍然沒有蓋到影片', g.w === 40 && g.h === 40 && g.r <= g.stage, g);
  await b.move(g.l + 38, g.top + 20); await b.sleep(300);
  t('滑鼠在按鈕邊上：按鈕留著，不會一進一出地閃', (await tog()).w === 40, await tog());
  await b.move(700, 500); await b.sleep(700);
  g = await tog();
  t('滑鼠移開：又收回細把手', g.w <= 8 && g.r <= g.stage, g);
  await b.key('ArrowRight'); await b.sleep(300);
  s = await look();
  t('→：前進 15 秒，只跳一次，畫面中央出現「前進 15 秒」', s.calls.seeks.join() === '265' && s.hint === '前進 15 秒', { seeks: s.calls.seeks, hint: s.hint });
  await b.key('ArrowLeft'); await b.sleep(300); await b.key('ArrowLeft'); await b.sleep(300);
  s = await look();
  t('← 按兩次：每次後退 15 秒', s.calls.seeks.join() === '265,250,235' && s.hint === '後退 15 秒', { seeks: s.calls.seeks, hint: s.hint });
  await b.key(' '); await b.sleep(700);
  s = await look();
  t('空白鍵（播放中）：暫停一次；選單維持收著、播放區不變', s.calls.pause === 1 && s.calls.play === 1 && s.theater && s.sideOff, s.calls);
  await b.run(`document.querySelector('#seen').focus(); return 1;`);
  await b.key(' '); await b.sleep(500);
  s = await look();
  const seen = await b.run(`return document.querySelector('#seen').getAttribute('aria-pressed');`);
  t('焦點在「已看過」按鈕上按空白鍵：是按下那顆按鈕，不會順便播放', seen === 'true' && s.calls.play === 1 && s.calls.pause === 1, { seen, calls: s.calls });
  await b.run(`document.activeElement.blur(); return 1;`);
  await b.key(' '); await b.sleep(700);
  g = await tog();
  await b.click(g.l + 3, g.top + 20); await b.sleep(900);
  s = await look(); g = await tog();
  t('播放中按一下把手：選單展開，按鈕回到原本的樣子；影片照常播', !s.sideOff && s.theater && g.w === 40 && s.calls.play === 2 && s.calls.pause === 1, { sideOff: s.sideOff, w: g.w, calls: s.calls });
  await b.move(700, 500);
  await b.run(`__st.ended = true; __st.paused = true; document.querySelector('.stage__player video').dispatchEvent(new Event('ended')); return 1;`);
  await b.sleep(900);
  s = await look();
  t('播完：左側選單回來，播放區回到原本的大小', s.calls.play === 2 && !s.theater && !s.sideOff && s.w === before.w, { theater: s.theater, sideOff: s.sideOff, w: s.w, before: before.w });
  return out;
}

// 首頁：推薦輪播用滾輪與觸控滑動。用真的滾輪、真的手指，才知道圖片是不是跟著走、放開後停在哪一支
async function heroSlide(b) {
  const out = [];
  const t = (name, ok, got) => out.push([name, !!ok, got === undefined ? '' : JSON.stringify(got)]);
  await b.sleep(600);
  // at：現在是第幾支；x：三張圖各自離原位多遠（百分比，0 就是正在畫面上）
  const look = () => b.run(`const im = [...document.querySelectorAll('.hero__img')];
    return { at: [...document.querySelectorAll('.hero__dot')].findIndex((d) => d.getAttribute('aria-selected') === 'true'), op: +getComputedStyle(document.querySelector('#hero-text')).opacity, anims: document.querySelector('#hero-text').getAnimations().length, x: im.map((i) => Math.round(parseFloat(i.style.translate))), name: (document.querySelector('.hero__title') || {}).textContent, y: Math.round(scrollY), paused: document.querySelector('#hero-dots').classList.contains('is-paused') };`);
  await b.move(700, 300); await b.sleep(200);   // 滑鼠先停在主打區上：自動輪播停住，檢查過程不會自己換
  let s = await look();
  t('一開始：第一支在畫面上，其餘排在外面', s.at === 0 && s.x[0] === 0 && s.x[1] === 100, s);
  for (let i = 0; i < 4; i++) { await b.wheel(700, 300, 40, 0); await b.sleep(16); }
  s = await look();
  t('滾輪往右滾一點（160px）：圖片跟著移動，還沒換', s.at === 0 && s.x[0] < -5 && s.x[0] > -20 && s.x[1] === s.x[0] + 100, s);
  await b.sleep(900);
  s = await look();
  t('滾得不夠多就停下：滑回原來那一支', s.at === 0 && s.x[0] === 0, s);
  for (let i = 0; i < 8; i++) { await b.wheel(700, 300, 60, 0); await b.sleep(16); }
  await b.sleep(900);
  s = await look();
  t('滾輪往右滾超過四分之一個畫面：滑到第二支，片名與短線跟著換', s.at === 1 && s.x[1] === 0 && s.name === '第二支', s);
  t('換過去之後文字一直看得見（不透明），而且沒有殘留的動畫壓在上面', s.op === 1 && s.anims === 0, { op: s.op, anims: s.anims });
  for (let i = 0; i < 6; i++) { await b.wheel(700, 300, 0, 60); await b.sleep(16); }
  await b.sleep(500);
  s = await look();
  t('滾輪上下滾：捲的是頁面，輪播不動', s.y > 100 && s.at === 1 && s.x[1] === 0, s);
  await b.run(`scrollTo(0, 0); return 1;`); await b.sleep(400);
  for (let i = 0; i < 8; i++) { await b.wheel(700, 300, -60, 0); await b.sleep(16); }
  await b.sleep(900);
  for (let i = 0; i < 8; i++) { await b.wheel(700, 300, -60, 0); await b.sleep(16); }
  await b.sleep(900);
  s = await look();
  t('往左滾兩次：回到第一支，再往前是最後一支（頭尾相接）；連續換兩次之後文字仍然看得見', s.at === 2 && s.x[2] === 0 && s.op === 1 && s.anims === 0, s);
  // 觸控：手指從右往左拖
  await b.touch('touchStart', 1000, 300);
  for (let x = 980; x >= 700; x -= 20) { await b.touch('touchMove', x, 300); await b.sleep(16); }
  s = await look();
  t('手指往左拖 300px：圖片貼著手指走，還沒放開就還沒換', s.at === 2 && s.x[2] < -12 && s.x[2] > -28, s);
  await b.touch('touchEnd', 700, 300);
  await b.sleep(900);
  s = await look();
  t('放開：滑到下一支（最後一支的下一支是第一支）；文字看得見', s.at === 0 && s.x[0] === 0 && s.name === '第一支' && s.op === 1 && s.anims === 0, s);
  await b.touch('touchStart', 800, 300);
  for (let x = 790; x >= 740; x -= 10) { await b.touch('touchMove', x, 300); await b.sleep(60); }
  await b.sleep(200);
  await b.touch('touchEnd', 740, 300);
  await b.sleep(900);
  s = await look();
  t('慢慢拖一小段就放開：滑回原來那一支', s.at === 0 && s.x[0] === 0, s);
  await b.touch('touchStart', 800, 300);
  for (let y = 290; y >= 200; y -= 15) { await b.touch('touchMove', 802, y); await b.sleep(16); }
  await b.touch('touchEnd', 802, 200);
  await b.sleep(500);
  s = await look();
  t('手指上下滑：輪播不動', s.at === 0 && s.x[0] === 0, s);
  return out;
}

let fail = 0, total = 0;
const report = (name, rows, errors) => {
  console.log('\n' + name);
  rows.forEach(([what, ok, got]) => { total++; if (!ok) fail++; console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || !got ? '' : `\n      實際結果：${got}`}`); });
  errors.forEach((e) => { fail++; console.log('  ✗ 頁面發生程式錯誤：' + String(e).split('\n')[0]); });
};

for (const c of [...CASES, ...WATCH_CASES]) {
  // 每一組都開一個全新的瀏覽器，互不影響；size 是視窗大小，沒寫就是桌面。
  // path 是要打開的頁面（沒寫就是首頁）；init 是搶在網頁自己的程式之前先做的準備（見 watch-cases.mjs）
  const b = await open({ ...(c.size || {}), ...(c.path ? { url: new URL(c.path, SITE_URL).href } : {}), ...(c.init ? { init: c.init } : {}) });
  try {
    // 有 then 的那一組會換頁：第一段只做動作（換頁時它會被中斷，屬於正常），等新的一頁載入後才執行第二段並回報
    if (c.then) { await b.run(HELPERS + c.js).catch(() => {}); await b.sleep(1500); }
    report(c.name, await b.run(HELPERS + (c.then || c.js)), b.errors);
  }
  catch (e) { total++; fail++; console.log(`\n${c.name}\n  ✗ 這一組跑到一半出錯：${String(e.message).split('\n')[0]}`); }
  finally { b.close(); }
}
{
  const b = await open({ url: new URL(HERO_PAGE.path, SITE_URL).href, init: HERO_PAGE.init });
  try { report('首頁：推薦輪播用滾輪與觸控滑動（用真的滾輪與手指）', await heroSlide(b), b.errors); }
  catch (e) { total++; fail++; console.log(`\n首頁：推薦輪播用滾輪與觸控滑動\n  ✗ 這一組跑到一半出錯：${String(e.message).split('\n')[0]}`); }
  finally { b.close(); }
}
{
  const b = await open({ url: new URL(KEYS_PAGE.path, SITE_URL).href, init: KEYS_PAGE.init });
  try { report('播放頁：鍵盤操作與劇院模式（用真的鍵盤按）', await playbackKeys(b), b.errors); }
  catch (e) { total++; fail++; console.log(`\n播放頁：鍵盤操作與劇院模式\n  ✗ 這一組跑到一半出錯：${String(e.message).split('\n')[0]}`); }
  finally { b.close(); }
}
{
  const b = await open();
  try { report('連續快速點擊（用真的滑鼠點）', await rapidClicks(b), b.errors); }
  catch (e) { total++; fail++; console.log(`\n連續快速點擊\n  ✗ 這一組跑到一半出錯：${String(e.message).split('\n')[0]}`); }
  finally { b.close(); }
}

console.log(fail ? `\n有 ${fail} 項沒通過（共 ${total} 項）` : `\n全部通過（共 ${total} 項）`);
process.exit(fail ? 1 : 0);
