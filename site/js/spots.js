/*
 * 廣告版位（母版-FR-007）：首頁與播放頁的橫幅、混在影片格子裡的贊助卡片
 * ------------------------------------------------------------
 * 內容來自片庫清單的 SITE.spots：只有「現在正在顯示」的版位（管理端「廣告」頁設定；後台見 backend/spots.js）。
 * 某個版位沒有廣告，就整塊不畫：版面和沒有廣告時一模一樣，不留空位。
 *   橫幅     Spots.wide(版位)：一整段，上面一行小字「廣告」。桌機 970:250；手機有另外的圖時改用它（320:100）
 *   贊助卡片 Spots.card(版位)：和影片卡片同一個樣子（16:9 圖、標題），小字寫「廣告 · 名稱」
 * 位置與大小在畫面畫出來的那一刻就定了（固定比例的框），圖片載入時不會把下面的內容往下推。
 * 不會自己換、不會動。點下去在新分頁打開廣告的網址（rel="sponsored"：告訴搜尋引擎這是付費的連結）。
 *
 * 流量統計（母版-FR-006 的 OO_STATS，這裡只負責「什麼時候算一次」）：
 *   ad_view   照業界「看得見」的標準：廣告露出一半以上（970×250 這種大尺寸露出三成）、連續 1 秒，才算一次。
 *             同一頁、同一則只算一次；分頁切到背景時不算。
 *   ad_click  點了廣告（滑鼠中鍵開新分頁也算）。
 * 名稱刻意不用 ad、ads、banner 這類字（擋廣告的外掛會把那種名字的區塊整塊藏起來，見 backend/spots.js 開頭）。
 */
(function () {
  const SITE = window.SITE;
  const all = (SITE && SITE.spots) || {};
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = (slot) => all[slot] || null;

  // 外框：有連結就是 <a>（新分頁打開），沒有連結就只是一張圖
  const open = (s, slot, cls, rest) => (s.href
    ? `<a class="${cls}" href="${esc(s.href)}" target="_blank" rel="sponsored noopener" data-spot="${slot}" data-item="${esc(s.item)}"${rest}>`
    : `<div class="${cls}" data-spot="${slot}" data-item="${esc(s.item)}"${rest}>`);
  const close = (s) => (s.href ? '</a>' : '</div>');
  const said = (s, more) => esc(['廣告' + (s.name ? '：' + s.name : ''), more].filter(Boolean).join('，'));

  function wide(slot) {
    const s = get(slot);
    if (!s) return '';
    return `<section class="sec spot-sec" id="spot-${slot}" aria-label="廣告">
      <p class="spot__tag" aria-hidden="true">廣告</p>
      ${open(s, slot, 'spot spot--wide' + (s.phone ? ' has-phone' : ''), ` aria-label="${said(s)}"`)}<picture>${s.phone ? `<source media="(max-width: 600px)" srcset="${esc(s.phone)}">` : ''}<img src="${esc(s.img)}" alt="" decoding="async"></picture>${close(s)}
    </section>`;
  }

  // fresh：這張卡片是剛出現的（首頁打字篩選時新出現的卡片淡入，和影片卡片一樣）
  function card(slot, opts) {
    const s = get(slot);
    if (!s) return '';
    const o = opts || {};
    return `${open(s, slot, 'card spot-card' + (o.fresh ? ' is-new' : ''), ` style="view-transition-name:sp-${slot}" aria-label="${said(s, s.title)}"`)}
      <div class="thumb"><img src="${esc(s.img)}" alt="" loading="lazy" decoding="async"></div>
      ${s.title ? `<h3 class="card__title">${esc(s.title)}</h3>` : ''}
      <p class="card__meta">廣告${s.name ? ' · ' + esc(s.name) : ''}</p>
    ${close(s)}`;
  }

  /* ---------- 流量統計：什麼時候算一次 ---------- */
  const count = (kind, el) => { if (window.OO_STATS) window.OO_STATS.track(kind, { slot: el.dataset.spot, item: el.dataset.item }); };
  const keyOf = (el) => el.dataset.spot + '|' + el.dataset.item;
  const counted = new Set();   // 這一頁已經算過「看見」的（版位＋哪一則）。首頁篩選時卡片重畫成新的元素，也不會再算一次
  const timers = new Map();    // 正在數那 1 秒的元素
  const ratios = new Map();    // 每個元素最近一次露出多少
  const need = (el) => (el.offsetWidth * el.offsetHeight >= 242500 ? 0.3 : 0.5);   // 970×250 以上算大尺寸
  function judge(el) {
    if (!el.isConnected) ratios.delete(el);
    const seen = el.isConnected && (ratios.get(el) || 0) >= need(el) - 0.001 && document.visibilityState === 'visible';
    if (seen && !timers.has(el) && !counted.has(keyOf(el))) {
      timers.set(el, setTimeout(() => {
        timers.delete(el);
        ratios.delete(el);
        if (io) io.unobserve(el);
        if (counted.has(keyOf(el))) return;
        counted.add(keyOf(el));
        count('ad_view', el);
      }, 1000));
    } else if (!seen && timers.has(el)) {
      clearTimeout(timers.get(el));
      timers.delete(el);
    }
  }
  const io = 'IntersectionObserver' in window
    ? new IntersectionObserver((list) => list.forEach((en) => { ratios.set(en.target, en.intersectionRatio); judge(en.target); }), { threshold: [0, 0.3, 0.5, 0.75, 1] })
    : null;
  const watch = (root) => {
    if (!io) return;
    (root.matches && root.matches('[data-spot]') ? [root] : [...root.querySelectorAll('[data-spot]')]).forEach((el) => { if (!counted.has(keyOf(el))) io.observe(el); });
  };
  document.addEventListener('visibilitychange', () => { for (const el of [...ratios.keys()]) judge(el); });
  // 首頁篩選時卡片會整批重畫：新畫出來的廣告接著看；被拿掉的，正在數的那 1 秒作廢
  new MutationObserver((list) => list.forEach((m) => {
    m.addedNodes.forEach((n) => { if (n.nodeType === 1) watch(n); });
    if (m.removedNodes.length) for (const el of [...timers.keys(), ...ratios.keys()]) if (!el.isConnected) judge(el);
  })).observe(document.documentElement, { childList: true, subtree: true });
  if (document.body) watch(document.body);

  // 點了廣告。滑鼠中鍵（在新分頁打開）不會觸發 click，另外接 auxclick
  const clicked = (e) => { const el = e.target.closest && e.target.closest('a[data-spot]'); if (el) count('ad_click', el); };
  document.addEventListener('click', clicked, true);
  document.addEventListener('auxclick', (e) => { if (e.button === 1) clicked(e); }, true);

  window.Spots = { get, wide, card };
})();
