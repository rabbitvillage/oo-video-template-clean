/*
 * 直播頁
 * ------------------------------------------------------------
 * 網址：live.html（直播的清單頁，側欄的「直播」連到這裡）、live.html?id=直播代號（看某一場）
 * 看某一場時，版面和影片的播放頁（watch.js）是同一套：上面是播放區，下面是小字、大標題、一行資訊、主按鈕；樣式也用 watch.css。
 *   - 這一場的資料來自片庫清單裡的 SITE.streams（正在播的直播；一個帳號一個直播）。清單裡沒有這個代號：直播已經結束或還沒開始。
 *   - 訪客：播放區顯示「會員專屬」，並跳出註冊視窗。會員：看到播放器。
 *   - 播放器和影片是同一個（Video.js 10）；真正播的是瀏覽器內建的 <video>，來源是直播的播放清單（HLS）。
 *     瀏覽器內建能播這種格式就用內建的；不能播、或內建播到出錯，就改用開源的 hls.js（見下面「怎麼播」）。
 *     兩種都不行的瀏覽器會看到一段說明，不會是一片黑。
 *   - 進來不會自己開始播，按了才播（和影片一樣，也不會平白用掉觀看分鐘數）。
 *   - 直播沒有片長：沒有進度條、沒有「已看過」、不記觀看進度。暫停之後再按播放，回到最新的畫面。
 *   - 開始播之後進入劇院模式（選單收起、播放區放大），做法和影片的播放頁相同。
 *   - 同時還有別的直播在播：最下面多一排「其他正在播的直播」。
 *   - 標題右邊是資訊區：「主播」（頭像、暱稱、加入的年月、自我介紹）與「這場直播」（節目介紹、幾點開播、觀看與聊天室的人數）。
 *   - 右側是聊天室；聊天室的新訊息同時會像彈幕一樣飛過畫面，開關在聊天室標題的右邊（FR-035，見下面「資訊區」「彈幕」兩段）。
 */
(function () {
  const { SITE, ICON, Shell } = window;
  const { esc, Member } = Shell;
  const root = document.documentElement;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => [...(el || document).querySelectorAll(sel)];
  const app = $('#app');
  const id = new URLSearchParams(location.search).get('id') || '';
  const s = SITE.streams.find((x) => x.id === id);
  const nameOf = (x) => x.title || (x.host ? x.host + ' 的直播' : '直播');   // 節目名稱；沒填就用「某某 的直播」（和首頁相同）
  const watching = (x) => (x.viewers != null ? `${Number(x.viewers)} 人正在觀看` : '');
  // 側欄亮的是「直播」（有直播在播時才有這一項）
  const markNav = () => { const a = $('#side [data-nav="live"]'); if (a) { a.classList.add('is-on'); Shell.placeInk(); } };

  // 一場直播的卡片（清單頁，以及直播頁最下面的「其他正在播的直播」）：圖、節目名稱、主播與人數
  const card = (x) => `<a class="card" href="live.html?id=${encodeURIComponent(x.id)}">
      <div class="thumb">${x.poster ? `<img src="${esc(x.poster)}" alt="" loading="lazy" decoding="async">` : ''}</div>
      <h3 class="card__title">${esc(nameOf(x))}</h3>
      <p class="card__meta">${esc([x.host, watching(x)].filter(Boolean).join(' · '))}</p>
    </a>`;
  // 圖拿不到（Cloudflare 還沒有這一場的畫面）：拿掉，不顯示破圖
  const dropBroken = (sel) => $$(sel).forEach((im) => im.addEventListener('error', () => im.remove(), { once: true }));

  /* ---------- 網址沒有指定哪一場：直播的清單頁 ----------
     側欄的「直播」連到這裡，永遠都進得來：有直播在播就列出來讓人選，沒有就寫明現在沒有。 */
  if (!id) {
    const list = SITE.streams;
    document.title = SITE.labels.live + '｜' + SITE.name;
    app.innerHTML = `
      <section class="sec lives" id="lives">
        <div class="sec__head"><h2>${esc(SITE.labels.live)}</h2>${list.length ? `<span class="sec__note">${list.length} 場正在播</span>` : ''}</div>
        ${list.length ? `<div class="grid">${list.map(card).join('')}</div>` : '<p class="empty">目前沒有直播在播。開播之後，重新整理這一頁就會出現。</p>'}
      </section>`;
    dropBroken('#lives .thumb img');
    markNav();
    document.addEventListener('member:change', markNav);   // 登入、登出時側欄會重畫，再標一次
    return;
  }

  /* ---------- 這一場不在「正在播」的清單裡 ---------- */
  if (!s) {
    document.title = '直播已經結束｜' + SITE.name;
    app.innerHTML = `
      <section class="lost">
        <h1>這場直播目前沒有在播</h1>
        <p>它可能已經結束，或是還沒開始。</p>
        <a class="btn btn--primary" href="index.html">回首頁</a>
      </section>`;
    markNav();
    document.addEventListener('member:change', markNav);
    return;
  }

  const name = nameOf(s);
  const others = SITE.streams.filter((x) => x.id !== s.id);
  const chatOn = SITE.auth || typeof window.OO_CHAT_SOCKET === 'function';   // 有後台的網站才有聊天室（下面「聊天室」那一段）

  /* ---------- 資訊區：標題右邊的兩塊，「主播」與「這場直播」（FR-035）----------
     和影片播放頁右邊的「標籤」同一種寫法：一行小字的標題，下面是內容；沒有外框與底色。
     內容來自片庫清單裡這一場的資料：host 暱稱、joined 加入的年月、bio 自我介紹、about 節目介紹、since 幾點開播、viewers 觀看人數。
     兩段介紹在管理端「會員 → 直播設定」填，沒填的就不顯示；聊天室的人數由聊天室的連線告訴這一頁（見 setPeople）。
     開播時間是「網站第一次發現這一場在播」的時間，可能比實際晚一點（backend/streams.js）。 */
  const joinedText = (ym) => { const m = /^(\d{4})-(\d{2})$/.exec(ym || ''); return m ? `${m[1]} 年 ${Number(m[2])} 月加入` : ''; };
  const sinceAt = s.since ? Date.parse(s.since) : NaN;
  const two = (n) => String(n).padStart(2, '0');
  // 「17:48，已經播了 12 分鐘」。不是今天開播的，前面加上月日
  function sinceText() {
    if (!(sinceAt > 0)) return '';
    const d = new Date(sinceAt), now = new Date();
    const clock = (d.toDateString() === now.toDateString() ? '' : `${d.getMonth() + 1} 月 ${d.getDate()} 日 `) + `${two(d.getHours())}:${two(d.getMinutes())}`;
    const mins = Math.max(0, Math.floor((now - d) / 60000));
    const ran = mins < 1 ? '剛開播' : mins < 60 ? `已經播了 ${mins} 分鐘` : `已經播了 ${Math.floor(mins / 60)} 小時${mins % 60 ? ` ${mins % 60} 分鐘` : ''}`;
    return `${clock}，${ran}`;
  }
  function infoHtml() {
    const host = s.host ? `<section class="info__sec" id="info-host">
        <h2 class="info__label">主播</h2>
        <div class="host">
          <span class="host__avatar" aria-hidden="true">${esc(String(s.host).slice(0, 1))}</span>
          <div><div class="host__name">${esc(s.host)}<small>主播</small></div>${joinedText(s.joined) ? `<div class="host__meta">${joinedText(s.joined)}</div>` : ''}</div>
        </div>
        ${s.bio ? `<p class="info__text">${esc(s.bio)}</p>` : ''}
      </section>` : '';
    const facts = [
      sinceText() ? `<dt>開播</dt><dd id="info-since">${sinceText()}</dd>` : '',
      s.viewers != null ? `<dt>觀看</dt><dd>${Number(s.viewers)} 人</dd>` : '',
      chatOn ? '<dt id="info-people-label" hidden>聊天室</dt><dd id="info-people" hidden></dd>' : '',
    ].join('');
    const show = s.about || facts ? `<section class="info__sec" id="info-show">
        <h2 class="info__label">這場直播</h2>
        ${s.about ? `<p class="info__text">${esc(s.about)}</p>` : ''}
        ${facts ? `<dl class="facts">${facts}</dl>` : ''}
      </section>` : '';
    return host || show ? `<div class="info" id="info">${host}${show}</div>` : '';
  }

  document.title = name + '｜' + SITE.name;
  app.innerHTML = `
    <section class="watch">
      <div class="stage" id="stage">${s.poster ? `<img class="stage__cover is-fill" src="${esc(s.poster)}" alt="">` : ''}</div>
      <div class="about about--live">
        <div class="about__main">
          <p class="about__kicker about__kicker--live"><i class="live-dot"></i>直播中${s.host ? ' · ' + esc(s.host) : ''}</p>
          <h1 class="about__title">${esc(name)}</h1>
          ${watching(s) ? `<p class="about__facts">${watching(s)}</p>` : ''}
          <div class="about__actions" data-member>
            <button class="btn btn--primary resume" id="main-play" type="button" data-state="play" aria-label="觀看直播">
              <span class="resume__l" data-for="play">${ICON('play')}<span>觀看直播</span></span>
              <span class="resume__l" data-for="pause" aria-hidden="true">${ICON('pause')}暫停</span>
            </button>
          </div>
        </div>
        ${infoHtml()}
      </div>
    </section>
    <aside class="chat panel" id="chat" aria-label="聊天室" hidden>
      <div class="chat__head"><h2>聊天室</h2>
        <button class="chat__dm" id="dm-toggle" type="button" role="switch" aria-checked="false" data-member>彈幕<span class="switch" aria-hidden="true"></span></button>
      </div>
      <div class="chat__list" id="chat-list" role="log" aria-live="polite" aria-label="聊天訊息"></div>
      <p class="chat__note" id="chat-note" role="status" hidden></p>
      <div class="chat__form" id="chat-form"></div>
    </aside>
    ${others.length ? `<section class="sec eps" id="others">
      <div class="sec__head"><h2>其他正在播的直播</h2></div>
      <div class="shelf">${others.map(card).join('')}</div>
    </section>` : ''}`;

  const stage = $('#stage'), mainBtn = $('#main-play');
  // 底圖：讀到了才淡入；拿不到（Cloudflare 還沒有這一場的畫面）就拿掉，播放區是黑的。其他直播的卡片同理，不顯示破圖
  const cover = $('.stage__cover', stage);
  if (cover) {
    const show = () => cover.classList.add('is-ready');
    if (cover.complete && cover.naturalWidth) show();
    else { cover.addEventListener('load', show, { once: true }); cover.addEventListener('error', () => cover.remove(), { once: true }); }
  }
  dropBroken('#others .thumb img');

  // 資訊區：「已經播了幾分鐘」每半分鐘更新一次
  const sinceEl = $('#info-since');
  if (sinceEl) setInterval(() => { sinceEl.textContent = sinceText(); }, 30000);
  // 資訊區：聊天室裡現在有幾個人。聊天室連上、有人進出時會告訴這一頁；還不知道（或連不上）就不顯示那一列
  function setPeople(n) {
    const label = $('#info-people-label'), value = $('#info-people');
    if (!label || !value) return;
    const known = Number.isInteger(n) && n >= 0;
    if (known) value.textContent = `${n} 人`;
    label.hidden = value.hidden = !known;
  }

  let video = null;        // 目前的 <video>（沒有播放器時是 null）
  let started = false;     // 這次進頁面之後，是否已經真的有畫面在播
  let pausedAt = 0;        // 什麼時候按了暫停（再按播放時，停得夠久就跳回最新的畫面）

  /* ---------- 怎麼播：兩種播法，為的是相容性（使用者 2026-11-17：「以相容性去做」）----------
     直播的格式是 HLS。
       native  瀏覽器內建：Safari、新的 Chrome 與 Edge。能用就先用它（2026-11-17 使用者用 Chrome 實際看到畫面）。
       hlsjs   開源的 hls.js 1.7.4（vendor/hlsjs/，用 tools/vendor-hlsjs.mjs 放進來的）：
               內建不能播的瀏覽器（例如 Firefox、舊版 Chrome）用它；內建播到出錯時，也會自動換成它再試一次。
               用到的時候才載入那個檔案（約 0.6 MB）。它需要瀏覽器有 MediaSource（iPhone 是 ManagedMediaSource）。
     兩種都不行：播放區寫明原因。
     不管哪一種，都是按了播放才開始抓影片的片段，不會平白用掉觀看分鐘數。 */
  const hasNative = () => !!document.createElement('video').canPlayType('application/vnd.apple.mpegurl');
  const hasMse = () => !!(window.MediaSource || window.ManagedMediaSource);
  const firstChoice = () => (hasNative() ? 'native' : hasMse() ? 'hlsjs' : '');
  let mode = firstChoice();   // 現在用哪一種；空的是都不行
  let hls = null;           // hls.js 的播放物件（用 hls.js、而且已經接好時才有）
  let hlsStarted = false;   // 已經叫 hls.js 開始抓片段了
  let wantPlay = false;     // 使用者已經按了播放，但 hls.js 還沒接好：接好之後自動開始
  let triedBoth = false;    // 內建出錯之後，已經換 hls.js 試過了
  let fixes = 0;            // hls.js 自己修復錯誤的次數（最多兩次，之後就當作播不了）
  let hlsLoading = null;
  const loadHls = () => (hlsLoading ||= new Promise((ok, bad) => {
    if (window.Hls) { ok(window.Hls); return; }
    const sc = document.createElement('script');
    sc.src = 'vendor/hlsjs/hls.min.js';
    sc.onload = () => (window.Hls ? ok(window.Hls) : bad(new Error('hls.js 沒有載入成功')));
    sc.onerror = () => bad(new Error('hls.js 沒有載入成功'));
    document.head.append(sc);
  }).catch((err) => { hlsLoading = null; throw err; }));

  // 把 hls.js 接到播放器的 <video> 上。先只讀播放清單，不抓片段（autoStartLoad: false）；按了播放才開始
  async function attach() {
    const el = video;
    let Hls;
    try { Hls = await loadHls(); } catch (err) { if (video === el) fail(); return; }
    if (video !== el || !el.isConnected) return;      // 等它載入的時候，播放區已經換成別的了
    if (!Hls.isSupported()) { mode = ''; renderStage(); return; }
    const h = hls = new Hls({ autoStartLoad: false });
    h.on(Hls.Events.ERROR, (name, data) => {
      if (hls !== h || !data || !data.fatal) return;  // 不嚴重的錯誤 hls.js 會自己重試
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && fixes < 2) { fixes += 1; h.recoverMediaError(); return; }
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && started && fixes < 2) { fixes += 1; h.startLoad(); return; }
      fail();
    });
    h.on(Hls.Events.MEDIA_ATTACHED, () => { if (hls === h && wantPlay) { wantPlay = false; play(); } });
    h.loadSource(s.src);
    h.attachMedia(el);
  }
  const dropHls = () => { if (hls) { const h = hls; hls = null; try { h.destroy(); } catch (err) { /* 已經收掉了 */ } } hlsStarted = false; };

  /* ---------- 劇院模式：真的開始播之後，選單收起、播放區放大（和 watch.js 相同的做法，樣式在 watch.css） ---------- */
  let theater = false, sideWas = false;
  function applyTheater(on) {
    if (on === theater) return;
    theater = on;
    root.classList.toggle('is-theater', on);
    if (on) {
      const w = video && video.videoWidth, h = video && video.videoHeight;
      stage.style.setProperty('--ar', w && h ? (w / h).toFixed(4) : '1.7778');
      sideWas = !root.classList.contains('side-off');
      if (sideWas) Shell.setSide(false, false);
    } else {
      if (sideWas && root.classList.contains('side-off')) Shell.setSide(true, false);
      sideWas = false;
    }
  }
  const setTheater = (on) => { if (on !== theater) Shell.morph(() => applyTheater(on), { flat: true, flag: 'vt-shift' }); };

  /* ---------- 彈幕：聊天室的新訊息同時從畫面右邊飛到左邊（FR-035）----------
     - 字放在播放器裡面的一層（.danmaku），只用畫面上面三分之二，下面留給播放器的按鈕；不擋滑鼠。
       這一層是 <video-skin> 的子元素：播放器進全螢幕時，進去的是它裡面的容器，放在這裡全螢幕才看得到。
       子母畫面（把影片縮成小視窗）裡沒有彈幕，那個小視窗只放得了影片本身。
     - 只飛「新來的」訊息：剛連上時拿到的舊訊息只在聊天室裡。畫面真的在播之後才飛（封面還在的時候不飛）。
     - 一則一條跑道，由上往下找空的；同一條跑道要等前一則的尾巴進場之後才放下一則。
       全部都滿、而且要等超過一秒半：這一則不飛（聊天室裡照樣看得到），畫面才不會被字蓋滿。
     - 位置用「畫面寬度」當單位（cqi），所以播到一半放大、進全螢幕，字會跟著走，不會停在半路。
     - 開關在聊天室標題的右邊，記在這個瀏覽器裡（oo.danmaku）。系統設定了「減少動態效果」的人，預設是關的。 */
  const DM_KEY = 'oo.danmaku';
  const dmSaved = (() => { try { return localStorage.getItem(DM_KEY); } catch (err) { return null; } })();
  let dmOn = dmSaved ? dmSaved === '1' : !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let dmLayer = null;      // 目前播放器裡的那一層（沒有播放器時是 null）
  const dmLanes = [];      // 每一條跑道「什麼時候可以放下一則」的時間
  function syncDm() {
    const btn = $('#dm-toggle');
    if (btn) { btn.setAttribute('aria-checked', String(dmOn)); btn.setAttribute('aria-label', dmOn ? '彈幕：開著' : '彈幕：關著'); }
    if (dmLayer) dmLayer.classList.toggle('is-off', !dmOn);
  }
  function setDm(on) {
    dmOn = !!on;
    try { localStorage.setItem(DM_KEY, dmOn ? '1' : '0'); } catch (err) { /* 不能存就只在這一頁有效 */ }
    syncDm();   // 關掉時整層淡出（樣式裡的過渡），飛到一半的字跟著不見；之後的新訊息不再放上去
  }
  function fly(m) {
    const layer = dmLayer;
    if (!layer || !dmOn || !started || document.hidden || layer.childElementCount >= 40) return;
    const el = document.createElement('span');
    el.className = 'dm';
    el.innerHTML = (ROLE[m.role] ? `<small>${ROLE[m.role]}</small>` : '') + esc(m.text);
    layer.append(el);
    const W = layer.clientWidth, w = el.offsetWidth, h = el.offsetHeight + 6;
    if (!W || !w) { el.remove(); return; }
    const TOP = 10;   // 第一條跑道離畫面上緣留一點距離
    const count = Math.max(1, Math.floor((layer.clientHeight - TOP) / h));
    const now = performance.now(), speed = Math.min(260, Math.max(110, W / 9));   // 每秒走幾個像素：大約九秒橫越畫面
    let lane = 0;
    for (let i = 0; i < count; i++) { if ((dmLanes[i] || 0) <= now) { lane = i; break; } if ((dmLanes[i] || 0) < (dmLanes[lane] || 0)) lane = i; }
    const delay = Math.max(0, (dmLanes[lane] || 0) - now);
    if (delay > 1500) { el.remove(); return; }
    dmLanes[lane] = now + delay + ((w + 32) / speed) * 1000;
    el.style.top = TOP + lane * h + 'px';
    const run = el.animate([{ transform: 'translateX(100cqi)' }, { transform: 'translateX(-100%)' }], { duration: ((W + w) / speed) * 1000, delay, easing: 'linear', fill: 'both' });
    run.onfinish = run.oncancel = () => el.remove();
  }

  // 播放區換成一段說明（會員專屬、不能播、已結束…）。封面留著當底
  function message(html) {
    applyTheater(false);
    dropHls();
    video = null; started = false;
    dmLayer = null; dmLanes.length = 0;
    stage.classList.remove('is-started');
    $$(':scope > :not(.stage__cover)', stage).forEach((el) => el.remove());
    if (html) stage.insertAdjacentHTML('beforeend', `<div class="stage__msg">${html}</div>`);
    syncMain();
  }
  const canPlay = () => !!mode;

  /* ---------- 播放區：依「是不是會員、這個瀏覽器能不能播」放上對應的那一層 ---------- */
  function renderStage() {
    wantPlay = false; fixes = 0;
    if (!Member.get()) { message('<strong>會員專屬</strong><span>註冊之後就能觀看這場直播。</span><button class="btn btn--primary" type="button" id="gate">註冊後觀看</button>'); return; }
    if (!s.src) { message('<strong>這場直播目前無法播放</strong><span>請重新整理頁面再試一次。</span>'); return; }
    if (!canPlay()) { message('<strong>這個瀏覽器不能播放直播</strong><span>請改用新版的 Safari、Chrome、Edge 或 Firefox。</span>'); return; }
    message('');
    // 內建：播放清單直接交給 <video>；preload="none"，按下播放才開始連到直播。
    // hls.js：<video> 先不給來源，由 attach() 把 hls.js 接上去。data-via 記著這次用的是哪一種
    stage.insertAdjacentHTML('beforeend', `<div class="stage__player"><media-i18n lang="zh-TW"><video-player><video-skin><video ${mode === 'native' ? `src="${esc(s.src)}" preload="none" ` : ''}data-via="${mode}" playsinline></video><div class="danmaku" aria-hidden="true"></div></video-skin></video-player></media-i18n></div>`);
    video = $('.stage__player video', stage);
    dmLayer = $('.danmaku', stage);
    syncDm();
    if (mode === 'hlsjs') attach();
    window.OO_SKIN.dress($('video-skin', stage), { live: true });
    ['play', 'playing', 'pause', 'timeupdate', 'ended'].forEach((t) => video.addEventListener(t, onMedia));
    video.addEventListener('error', fail);
    if (window.OO_STATS) window.OO_STATS.media(video, s.id);   // 流量統計（母版-FR-006）：開始看直播、看了多久
    // 播放器的程式如果沒有載入成功（很舊的瀏覽器），改用瀏覽器內建的控制列，至少還能播
    const el = video;
    setTimeout(() => { if (!customElements.get('video-skin') && el.isConnected) el.controls = true; }, 4000);
    syncMain();
  }

  // 播不了（直播剛好結束、來源讀不到）：換成一段看得懂的說明，可以再試一次
  function fail() {
    if (!video) return;
    // 內建的播法出錯：這個瀏覽器用得了 hls.js、而且還沒試過，就換成它接著播（使用者不用再按一次）
    if (mode === 'native' && !triedBoth && hasMse()) {
      triedBoth = true; mode = 'hlsjs';
      video = null;   // 舊的那個 <video> 不再理會：它出錯時可能連續通知好幾次，不能讓後面那幾次把剛換上的 hls.js 又判成播不了
      Shell.morph(() => renderStage(), { flat: true }).then(() => { if (video) { if (hls) play(); else wantPlay = true; } });
      return;
    }
    wantPlay = false;
    video = null;     // 同上：接下來要換成說明，這個 <video> 之後的通知都不理會
    Shell.morph(() => message('<strong>這場直播目前無法播放</strong><span>可能是直播剛好結束了，或是暫時連不上。</span><button class="btn btn--quiet" type="button" id="retry">再試一次</button>'), { flat: true });
  }

  function onMedia(e) {
    if (e.target !== video) return;
    // 真的有畫面在動了，才把封面收掉、進入劇院模式
    if ((e.type === 'playing' || e.type === 'timeupdate') && !started && !video.paused) { started = true; stage.classList.add('is-started'); setTheater(true); }
    if (e.type === 'play' && mode === 'hlsjs') {
      if (hls) { if (!hlsStarted) { hlsStarted = true; hls.startLoad(-1); } }   // -1：從最新的畫面開始
      else wantPlay = true;                                                    // 按的是播放器自己的播放鍵，而 hls.js 還沒接好
    }
    if (e.type === 'pause') pausedAt = Date.now();
    if (e.type === 'ended') {   // 主播停止推流：直播結束
      Shell.morph(() => message('<strong>直播已經結束</strong><span>謝謝收看。</span><a class="btn btn--quiet" href="index.html">回首頁</a>'), { flat: true });
      return;
    }
    syncMain();
  }

  // 主按鈕：觀看直播 ↔ 暫停
  function syncMain() {
    if (!mainBtn) return;
    const playing = !!video && !video.paused && !video.ended;
    mainBtn.dataset.state = playing ? 'pause' : 'play';
    mainBtn.setAttribute('aria-label', playing ? '暫停' : '觀看直播');
  }

  function play() {
    if (!video) return;
    // 暫停超過 10 秒再回來：跳到最新的畫面（直播看的是現在，不是剛才停下來的地方）
    if (started && pausedAt && Date.now() - pausedAt > 10000) {
      try {
        const r = video.seekable;
        const edge = hls && hls.liveSyncPosition != null ? hls.liveSyncPosition : (r && r.length ? r.end(r.length - 1) : null);
        if (edge != null) video.currentTime = edge;
      } catch (err) { /* 這一刻還不能跳，就照原本的位置播 */ }
    }
    if (mode === 'hlsjs' && !hls) wantPlay = true;   // hls.js 還沒接好：接好之後自動開始
    if (stage.getBoundingClientRect().bottom < 120) scrollTo({ top: 0 });   // 播放區不在畫面上時（往下捲過頭了），先捲回來
    const p = video.play();
    if (p && p.catch) p.catch(() => { /* 播不了的原因由 error 事件處理 */ });
  }

  /* ---------- 鍵盤：空白鍵播放／暫停（整頁都有效，和影片的播放頁相同；直播沒有前進後退） ---------- */
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    if (!(e.key === ' ' || e.code === 'Space') || !video || !Member.get() || $('#auth-modal')) return;
    const path = e.composedPath().filter((x) => x.matches);
    if (path.some((x) => /^(INPUT|TEXTAREA|SELECT)$/.test(x.tagName) || x.isContentEditable)) return;
    if (path.some((x) => x.matches('button, a[href], summary, [role="button"], [role="slider"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]'))) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (!e.repeat) mainBtn.click();
  }, true);

  /* ---------- 事件 ---------- */
  document.addEventListener('click', (e) => {
    const gate = e.target.closest('#gate');
    if (gate) { Shell.openAuth('register', 'watch', gate); return; }
    // 「再試一次」是從頭來過：先用內建的播法，不行再換 hls.js
    const again = () => { mode = firstChoice(); triedBoth = false; renderStage(); };
    if (e.target.closest('#retry')) { Shell.morph(again, { flat: true }); return; }
    if (!e.target.closest('#main-play')) return;
    // 播不了之後按主按鈕：把播放器裝回去並直接播
    if (!video && Member.get() && s.src && firstChoice()) { Shell.morph(again, { flat: true }).then(play); return; }
    if (video) { if (video.paused || video.ended) play(); else video.pause(); }
  });

  /* ---------- 聊天室（右側的面板）----------
     一場直播一間。後台是 Cloudflare 的 Durable Objects（backend/chat-room.js），用 WebSocket 連著：/api/chat/直播代號。
     發言的人就是網站的會員（後台用登入狀態認，這裡不用另外報名字）；訪客看得到，但要登入才能發言。
     訊息的格式寫在 backend/chat-room.js 最上面。
     有後台的網站才有聊天室；沒有後台的示範資料沒有（檢查時可以先放好 window.OO_CHAT_SOCKET 當作假的連線）。 */
  const chatBox = $('#chat'), chatList = $('#chat-list'), chatForm = $('#chat-form'), chatNote = $('#chat-note');
  const ROLE = { host: '主播', admin: '管理員' };
  const WHY = { fast: '說得太快了，等兩秒再送。', long: '太長了，一則最多 200 個字。', empty: '', guest: '登入後才能發言。', gone: '這個帳號現在不能發言。' };
  let sock = null, you = null, tries = 0, pingTimer = 0, retryTimer = 0, sentText = '', leaving = false;
  const note = (text) => { chatNote.textContent = text || ''; chatNote.hidden = !text; };
  const atBottom = () => chatList.scrollHeight - chatList.scrollTop - chatList.clientHeight < 60;
  const toBottom = () => { chatList.scrollTop = chatList.scrollHeight; };
  const rowHtml = (m, fresh) => `<div class="msg${fresh ? ' is-new' : ''}" data-mid="${Number(m.id)}">
      <span class="avatar">${esc(String(m.name || '?').slice(0, 1))}</span>
      <div><div class="msg__name">${esc(m.name)}${ROLE[m.role] ? `<small>${ROLE[m.role]}</small>` : ''}</div><div class="msg__text">${esc(m.text)}</div></div>
      ${you && you.mod ? `<button class="icon-btn msg__del" type="button" data-del-msg="${Number(m.id)}" aria-label="刪除${esc(m.name)}的這一則">${ICON('x')}</button>` : ''}
    </div>`;
  const emptyHint = () => { if (!$('.msg', chatList)) chatList.innerHTML = '<p class="chat__empty">還沒有人說話。</p>'; };
  // 輸入的地方：能發言的人是輸入框與送出鍵；訪客是一顆「登入後才能發言」（按了跳出登入視窗）
  function drawForm() {
    const can = !!(you && you.post);
    chatForm.classList.toggle('chat__form--guest', !can);
    chatForm.innerHTML = can
      ? `<input id="chat-input" type="text" maxlength="200" placeholder="說點什麼…" aria-label="聊天訊息" autocomplete="off" enterkeyhint="send"><button class="chat__send" id="chat-send" type="button" aria-label="送出">${ICON('up')}</button>`
      : '<button class="btn btn--quiet" type="button" data-auth="login">登入後才能發言</button>';
  }
  function onChat(data) {
    if (data === 'pong') return;
    let msg;
    try { msg = JSON.parse(data); } catch (err) { return; }
    if (msg.t === 'hello') {          // 剛連上（或重新連上）：整份換成後台給的最近訊息
      you = msg.you || null;
      chatList.innerHTML = (msg.list || []).map((m) => rowHtml(m, false)).join('');
      emptyHint();
      drawForm();
      toBottom();
      note('');
      setPeople(msg.n);
    } else if (msg.t === 'n') {       // 有人進來或離開：資訊區的人數跟著變
      setPeople(msg.n);
    } else if (msg.t === 'msg' && msg.m) {
      if ($(`.msg[data-mid="${Number(msg.m.id)}"]`, chatList)) return;
      const stick = atBottom();
      const hint = $('.chat__empty', chatList);
      if (hint) hint.remove();
      chatList.insertAdjacentHTML('beforeend', rowHtml(msg.m, true));
      const rows = $$('.msg', chatList);
      if (rows.length > 200) rows.slice(0, rows.length - 200).forEach((el) => el.remove());
      if (stick) toBottom();          // 正在往上翻舊訊息的人，不會被新訊息拉回最下面
      if (sentText && msg.m.text === sentText.replace(/\s+/g, ' ').trim()) sentText = '';
      fly(msg.m);                     // 同一則也飛過畫面（彈幕開著、而且畫面在播的時候）
    } else if (msg.t === 'del') {
      const el = $(`.msg[data-mid="${Number(msg.id)}"]`, chatList);
      if (el) { el.classList.add('is-out'); setTimeout(() => { el.remove(); emptyHint(); }, 200); }
    } else if (msg.t === 'err') {      // 剛才那一則沒有送出：說明原因，把字放回輸入框
      note(WHY[msg.why] || '');
      const box = $('#chat-input');
      if (box && sentText && !box.value) box.value = sentText;
      sentText = '';
      if (msg.why === 'guest' || msg.why === 'gone') { you = Object.assign({}, you, { post: false }); drawForm(); }
    }
  }
  function openChat() {
    clearTimeout(retryTimer);
    const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/chat/' + encodeURIComponent(s.id);
    let ws;
    try { ws = typeof window.OO_CHAT_SOCKET === 'function' ? window.OO_CHAT_SOCKET(url) : new WebSocket(url); } catch (err) { lost(); return; }
    sock = ws;
    ws.onopen = () => { if (sock !== ws) return; tries = 0; clearInterval(pingTimer); pingTimer = setInterval(() => { try { ws.send('ping'); } catch (err) { /* 斷了，等 onclose */ } }, 30000); };
    ws.onmessage = (e) => { if (sock === ws) onChat(e.data); };
    ws.onclose = () => { if (sock === ws) lost(); };
    ws.onerror = () => { /* 接著一定會有 onclose，在那裡處理 */ };
  }
  // 連線斷了：隔一下再連（1、2、4… 最多 15 秒）。連續五次都連不上（多半是直播已經結束，聊天室關了）就不再試
  function lost() {
    clearInterval(pingTimer);
    sock = null;
    if (leaving) return;
    tries += 1;
    if (tries > 5) { note('聊天室目前連不上。'); setPeople(null); return; }
    note(you ? '連線中斷，重新連線中…' : '');
    retryTimer = setTimeout(openChat, Math.min(15000, 1000 * 2 ** (tries - 1)));
  }
  function say() {
    const box = $('#chat-input');
    if (!box) return;
    const text = box.value.trim();
    if (!text) return;
    if (!sock || sock.readyState !== 1) { note('連線中斷，重新連線中…'); return; }
    sentText = text;
    sock.send(JSON.stringify({ t: 'say', text }));
    box.value = '';
    note('');
    toBottom();
  }
  if (chatOn) {
    root.classList.add('has-chat');
    chatBox.hidden = false;
    drawForm();
    openChat();
    chatBox.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.target.id === 'chat-input') { e.preventDefault(); say(); } });
    syncDm();
    chatBox.addEventListener('click', (e) => {
      if (e.target.closest('#dm-toggle')) { setDm(!dmOn); return; }
      if (e.target.closest('#chat-send')) { say(); const box = $('#chat-input'); if (box) box.focus(); return; }
      // 刪除要按兩次：第一次變紅，三秒內再按才真的刪（和管理端相同的做法）
      const del = e.target.closest('[data-del-msg]');
      if (!del) return;
      if (!del.classList.contains('is-armed')) { del.classList.add('is-armed'); del.setAttribute('aria-label', '再按一次刪除'); setTimeout(() => del.classList.remove('is-armed'), 3000); return; }
      if (sock && sock.readyState === 1) sock.send(JSON.stringify({ t: 'del', id: Number(del.dataset.delMsg) }));
    });
    addEventListener('pagehide', () => { leaving = true; clearTimeout(retryTimer); clearInterval(pingTimer); if (sock) { try { sock.close(); } catch (err) { /* 已經關了 */ } } });
  }

  // 註冊、登入、登出：播放區換成對應的樣子（shell.js 會把這個變化包在形變過渡裡）。
  // 剛登入的人，片庫清單還是訪客那一份、沒有播放用的網址：重新載入這一頁拿會員的那一份
  document.addEventListener('member:change', () => {
    if (Member.get() && !s.src && SITE.auth) { location.reload(); return; }
    renderStage();
    markNav();
    // 聊天室的身分是連線當下決定的：換了人（登入、登出）就重新連一次
    if (chatOn && sock) { const old = sock; sock = null; clearInterval(pingTimer); try { old.close(); } catch (err) { /* 已經關了 */ } tries = 0; openChat(); }
  });

  renderStage();
  markNav();

  // 訪客：畫面出來之後，註冊視窗從「註冊後觀看」那顆按鈕擴張出來
  if (!Member.get()) requestAnimationFrame(() => requestAnimationFrame(() => { if (!Member.get()) Shell.openAuth('register', 'watch', $('#gate')); }));
})();
