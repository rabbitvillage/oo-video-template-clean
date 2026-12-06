/*
 * 流量統計：把「看了哪一頁、開始播哪支影片、看了多久」送給後台（母版-FR-006；後台是 backend/stats.js 的 /api/seen）
 * ------------------------------------------------------------
 * - 只在有後台的網站送（片庫清單來自後台、有會員系統時，SITE.auth）。示範資料的網站、自動化的瀏覽器都不送。
 * - 不用 cookie、不在瀏覽器存任何東西。送的只有：哪一種頁面（<body> 的 data-page）、影片或直播的代號、
 *   從哪個網站連進來（只送網域的部分）、是不是觸控螢幕（分出 iPad 用）、看了幾秒。是誰、從哪裡連線，由後台判斷，不經過這裡。
 * - 用 sendBeacon 送：不等回應、不擋畫面，離開頁面的那一刻送也送得出去。
 *
 * 給其他程式用（之後的廣告版位就是這樣接）：
 *   OO_STATS.track(種類, { item, slot, n })   送一件事。種類要先登記在 backend/stats.js 的 KINDS（例如 ad_view、ad_click）
 *   OO_STATS.media(video, 代號)                 一個 <video> 開始真的在播算一次播放，並記下真的在播的秒數（播放頁、直播頁用）
 */
(function () {
  const SITE = window.SITE;
  const on = !!(SITE && SITE.auth) && !navigator.webdriver;
  const page = document.body.dataset.page || 'other';
  const params = new URLSearchParams(location.search);
  const here = page === 'watch' ? params.get('v') || '' : page === 'live' ? params.get('id') || '' : '';
  const touch = navigator.maxTouchPoints > 1 ? 1 : 0;

  function track(kind, o) {
    if (!on) return;
    const x = o || {};
    const body = JSON.stringify({ k: kind, p: page, i: x.item !== undefined ? x.item : here, s: x.slot || '', n: x.n, r: x.ref || '', t: touch });
    try { if (navigator.sendBeacon && navigator.sendBeacon('/api/seen', body)) return; } catch (e) { /* 改用下面的 */ }
    fetch('/api/seen', { method: 'POST', body, keepalive: true, credentials: 'same-origin' }).catch(() => {});
  }

  // 從哪裡連進來：只送網域那一段（https://www.google.com），網址後面的搜尋字、路徑都不送
  const from = () => { try { return document.referrer ? new URL(document.referrer).origin : ''; } catch (e) { return ''; } };
  // 這一頁：一進來送一次。瀏覽器先在背景準備好、還沒真的打開的頁面（預先轉譯），等打開了才算。
  // 按「上一頁」回來、瀏覽器直接拿出暫存的頁面時（往返快取）再算一次，來源當成站內
  function arrive() { track('view', { ref: from() }); }
  if (document.prerendering) document.addEventListener('prerenderingchange', arrive, { once: true }); else arrive();
  addEventListener('pageshow', (e) => { if (e.persisted) track('view', { ref: location.origin }); });

  /* 影片：畫面真的在動了（playing）算一次播放；同一頁、同一支只算一次（播不了按「再試一次」不重複算）。
     看了多久：只加「真的在播」的時間——暫停、拖進度、卡住都不算；離開頁面或切到背景時把累積的秒數送出去 */
  const played = new Set();
  function media(video, id) {
    if (!on || !video || video.__ooStats) return;
    video.__ooStats = true;
    let last = null, secs = 0;
    // 從上一次記下的位置播到現在的時間。一次跳超過 3 秒的是拖進度，不算
    const add = () => { const t = video.currentTime; if (last !== null) { const d = t - last; if (d > 0 && d < 3) secs += d; } last = t; };
    video.addEventListener('playing', () => {
      last = video.currentTime;
      if (!played.has(id)) { played.add(id); track('play', { item: id }); }
    });
    video.addEventListener('timeupdate', () => { if (!video.paused && !video.seeking) add(); });
    video.addEventListener('pause', () => { add(); last = null; });   // 按暫停之前最後那一小段也算
    video.addEventListener('seeking', () => { last = null; });
    const flush = () => {
      if (!video.paused) add();
      if (secs >= 1) { track('watch', { item: id, n: Math.min(Math.round(secs), 6 * 3600) }); secs = 0; }
    };
    addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  }

  window.OO_STATS = { track, media };
})();
