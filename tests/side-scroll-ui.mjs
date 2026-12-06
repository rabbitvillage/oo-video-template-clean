// 左側選單的捲動（FR-057）：分類展開之後選單比側欄高，選單要自己能捲，底下的分類還點得到。
// 起因（2026-11-23 使用者）：「動畫左側的菜單展開的時候，它沒有自己的滾動條…點了動畫展開之後，無法再點底下的電影或其他。」
// 用法：node tests/side-scroll-ui.mjs      （要先開 node tools/serve.mjs，預設 4173；SITE=網址 可以換）
// 不連 PikPak、不用正式站的資料：頁面載入前塞一份假的片庫清單（「動畫」底下 24 部作品，另外有「電影」「其他」）。約 15 秒。
import { open, SITE_URL } from '../tools/browser.mjs';

const WORKS = 24;
const videos = [], series = [];
for (let i = 1; i <= WORKS; i++) {
  series.push({ id: 'sw' + i, name: `測試作品 ${String(i).padStart(2, '0')}`, note: '' });
  videos.push({ id: ('a' + String(i).padStart(11, '0')).slice(0, 12), src: '/media/x', ext: 'mp4', size: '1 MB', date: '2026-11-23', kind: 'episode', series: 'sw' + i, category: 'c-anime', title: `測試作品 ${i}`, season: 1, episode: 1, tags: [] });
}
videos.push({ id: 'b00000000001', src: '/media/y', ext: 'mp4', size: '1 MB', date: '2026-11-23', kind: null, series: null, category: 'c-movie', title: '測試電影', tags: [] });
videos.push({ id: 'b00000000002', src: '/media/z', ext: 'mp4', size: '1 MB', date: '2026-11-23', kind: null, series: null, category: 'c-other', title: '測試其他', tags: [] });
const CATALOG = { source: 'pikpak', videos, series, categories: [{ id: 'c-anime', name: '動畫' }, { id: 'c-movie', name: '電影' }, { id: 'c-other', name: '其他' }], tagGroups: [], featured: [], pinned: [], auth: false, me: null, progress: {}, streams: [] };
// 網頁自己的 <script src="api/catalog.js"> 也會設 window.OO_CATALOG：只收第一次（這一份）
const init = `(()=>{let keep=null;Object.defineProperty(window,'OO_CATALOG',{configurable:true,get(){return keep},set(v){if(!keep)keep=v}});window.OO_CATALOG=${JSON.stringify(CATALOG)};})();`;

let pass = 0, fail = 0;
const t = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : '　實際：' + JSON.stringify(got)}`); };

const b = await open({ url: SITE_URL, init, width: 1280, height: 640, wait: 1500 });
try {
  const state = () => b.run(`const n = document.querySelector('#side .nav'), side = document.querySelector('#side').getBoundingClientRect();
    const top = [...n.querySelectorAll(':scope > .nav__item')];
    const hit = (el) => { const r = el.getBoundingClientRect(); if (r.bottom <= side.top || r.top >= side.bottom) return false; const h = document.elementFromPoint(r.left + 20, Math.min(r.top + r.height / 2, side.bottom - 2)); return !!h && el.contains(h); };
    const foot = document.querySelector('#side .side__foot').getBoundingClientRect();
    return { names: top.map((a) => a.textContent.trim()), scroll: n.scrollHeight > n.clientHeight + 1, top: Math.round(n.scrollTop),
      movie: hit(top.find((a) => a.textContent.trim() === '電影')), other: hit(top.find((a) => a.textContent.trim() === '其他')),
      footIn: foot.bottom <= side.bottom + 1 && foot.top >= side.top, overflow: getComputedStyle(n).overflowY,
      twigs: [...document.querySelectorAll('#side .nav__branch.is-open .nav__item--twig')].length };`);
  let s = await state();
  t('準備：側欄有「動畫」「電影」「其他」，一開始不用捲、都點得到', s.names.includes('動畫') && s.movie && s.other && !s.scroll, s);
  const at = await b.run(`const a = [...document.querySelectorAll('#side .nav > .nav__item')].find((x) => x.textContent.trim() === '動畫'); const r = a.getBoundingClientRect(); return [r.left + 30, r.top + r.height / 2];`);
  await b.click(at[0], at[1]);
  await b.sleep(1400);
  s = await state();
  t(`點「動畫」展開 ${WORKS} 部作品：選單比側欄高，選單自己可以捲（overflow-y 是 auto）`, s.twigs === WORKS && s.scroll && s.overflow === 'auto', s);
  t('展開之後：選單自己慢慢捲到看得到展開的作品（不是停在原地）', s.top > 0, s.top);
  t('展開之後：最下面的帳號列還在側欄裡（沒有被擠出去）', s.footIn, s);
  // 用「真的滾輪」在選單上往下捲
  const box = await b.run(`const r = document.querySelector('#side .nav').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];`);
  const pageY0 = await b.run(`return Math.round(window.scrollY);`);   // 點分類時頁面本來就會捲到影片區，所以和滾輪之前比
  await b.wheel(box[0], box[1], 0, 3000);
  await b.sleep(1200);
  await b.wheel(box[0], box[1], 0, 600);   // 選單已經捲到底，再滾一次（新的一次滾動）：不能傳給頁面
  await b.sleep(700);
  s = await state();
  t('在選單上用滾輪往下捲：底下的「電影」「其他」都點得到', s.movie && s.other, s);
  const pageY = await b.run(`return Math.round(window.scrollY);`);
  t('捲選單不會連帶捲動整頁（捲到底也不會傳給頁面）', pageY === pageY0, [pageY0, pageY]);
  const om = await b.run(`const a = [...document.querySelectorAll('#side .nav > .nav__item')].find((x) => x.textContent.trim() === '其他'); const r = a.getBoundingClientRect(); return [r.left + 30, r.top + r.height / 2];`);
  await b.click(om[0], om[1]);
  await b.sleep(1200);
  const now = await b.run(`return { on: (document.querySelector('#side .nav__item.is-on') || {}).textContent?.trim() || null, cards: [...document.querySelectorAll('#grid .card')].map((c) => c.dataset.watch) };`);
  t('點「其他」：真的換到「其他」這個分類（側欄選的是它，格子裡只剩它的影片）', now.on === '其他' && now.cards.join() === 'b00000000002', now);
  t('頁面沒有程式錯誤', !b.errors.length, b.errors);
} finally {
  b.close();
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）`);
process.exit(fail ? 1 : 0);
