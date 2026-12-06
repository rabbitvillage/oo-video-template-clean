/*
 * 播放器的外觀：調成本站的樣子（影片的播放頁 watch.js 與直播頁 live.js 共用）
 * ------------------------------------------------------------
 * 播放器是 Video.js 10（開源，放在 vendor/videojs/）。官方開放的設定只管得到外框圓角、字體、主色（寫在 watch.css）。
 * 控制列是全圓角、中央播放鍵是白色圓形，這兩樣官方沒有開放設定，
 * 所以在播放器自己的樣式區（shadow root）裡多放一張樣式表，覆寫它的佈景設定值：
 *   - 控制列與選單：本站的小圓角，底色和側欄是同一種純半透明
 *   - 中央播放鍵：改成半透明的小圓角方塊。白色主要按鈕留給介紹區的「播放」，一個畫面只有一顆
 * 這不是官方保證的做法，升級播放器後要重新檢查（tests/run.mjs 有對應的檢查項目）。
 * 最後一行用 @layer：播放鍵的圓角在它那邊標了「優先」，要放在最前面的分層裡才蓋得過。
 *
 * 直播（dress 的第二個參數給 { live: true }）再多放一張：直播沒有「片長」，
 * 所以進度條、時間、倒轉與快轉 10 秒都不顯示。進度條那一組只是變成看不見、位置還留著，右邊的按鈕才會待在右邊。
 */
(function () {
  const SKIN_CSS = `
    .media-skin {
      --media-controls-radius: 6px;
      --media-control-radius: 4px;
      --media-popup-radius: 8px;
      --media-dialog-radius: 8px;
      --media-menu-item-radius: 4px;
      --media-popover: rgba(24, 24, 26, .58);
      --media-backdrop-filter-surface: blur(40px) saturate(150%);
      --media-background: transparent;
    }
    .media-slider-thumb { border-radius: 99px; }
    .video-controls-center-play { --media-primary: rgba(24, 24, 26, .58); --media-primary-foreground: #fff; -webkit-backdrop-filter: blur(40px) saturate(150%); backdrop-filter: blur(40px) saturate(150%); }
    @media (prefers-reduced-transparency: reduce), (prefers-contrast: more) {
      .media-skin { --media-popover: #1c1c1e; --media-backdrop-filter-surface: none; }
      .video-controls-center-play { --media-primary: #1c1c1e; -webkit-backdrop-filter: none; backdrop-filter: none; }
    }
    @layer oo-first { .video-controls-center-play { border-radius: 8px !important; } }`;
  const LIVE_CSS = `
    .video-time-slider-group { visibility: hidden !important; pointer-events: none !important; }
    .video-controls-center-seek { display: none !important; }`;
  let base = null, live = null;
  const sheet = (css) => { const s = new CSSStyleSheet(); s.replaceSync(css); return s; };

  window.OO_SKIN = {
    // skin：頁面上的 <video-skin>。播放器的程式可能還沒載入完，所以等它準備好再套（最多等約一秒）
    dress(skin, opts) {
      const apply = (tries) => {
        if (!skin.isConnected) return;
        const sr = skin.shadowRoot;
        if (!sr) { if (tries > 0) requestAnimationFrame(() => apply(tries - 1)); return; }
        base ||= sheet(SKIN_CSS);
        const add = [base];
        if (opts && opts.live) add.push(live ||= sheet(LIVE_CSS));
        const missing = add.filter((s) => !sr.adoptedStyleSheets.includes(s));
        if (missing.length) sr.adoptedStyleSheets = [...missing, ...sr.adoptedStyleSheets];
      };
      customElements.whenDefined('video-skin').then(() => apply(60));
    },
  };
})();
