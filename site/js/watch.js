/*
 * 播放頁
 * ------------------------------------------------------------
 * 網址：watch.html?v=影片編號
 *   - 訪客：播放區顯示「會員專屬」，並跳出註冊視窗。會員：看到播放器。
 *   - 影片的來源是資料裡的 src。沒有 src（示範資料）時，播放區顯示該影片的圖和「尚未提供影片」。
 *   - 播放器的介面是 Video.js 10（開源，放在 vendor/videojs/）；真正播影片的是瀏覽器內建的 <video>。
 *   - 影片有兩種形態：有系列與集數的是「系列中的一集」，其餘都是「單支影片」。由資料決定，不是預設。
 *   - 片名：有 logo 就放 logo，沒有才寫字（SITE.nameOf：.nfo 的片名，沒有時是「未命名影片」）。絕不拿檔名當片名。
 *   - 資料裡沒有的項目（片長、畫質、標籤、說明文案…）就不顯示，不會用假的數字頂替。
 *
 * 觀看進度是示範：只記在這台瀏覽器裡（localStorage 的 oo.watch），
 * 之後接上後台時，把 Progress 這個物件換成呼叫後台即可。
 */
(function () {
  const { SITE, ICON, Shell } = window;
  const { esc, Member } = Shell;
  const root = document.documentElement;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => [...(el || document).querySelectorAll(sel)];
  const app = $('#app');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const ms = (name) => parseFloat(getComputedStyle(root).getPropertyValue(name)) || 0; // 讀 glass.css 的動畫時間
  const v = SITE.byId(new URLSearchParams(location.search).get('v') || '');

  /* ---------- 找不到這支影片 ---------- */
  if (!v) {
    document.title = '找不到影片｜' + SITE.name;
    app.innerHTML = `
      <section class="lost">
        <h1>找不到這支影片</h1>
        <p>${SITE.liveError ? '目前讀不到影片清單，請稍後再試。' : '它可能已經下架，或是網址不完整。'}</p>
        <a class="btn btn--primary" href="index.html">回首頁</a>
      </section>`;
    return;
  }

  /* ---------- 觀看進度（示範：只存在這台瀏覽器） ----------
     每支影片記三件事：at 看到第幾秒、secs 片長、done 是否已看過。最多留 300 支，舊的先丟。 */
  const KEY = 'oo.watch';
  // 真正的會員（SITE.auth）：進度跟著帳號走，存在後台，換一台裝置也接得上；這一頁先記在 SITE.progress，再送給後台
  // 示範會員：只存在這台瀏覽器
  const Progress = SITE.auth ? {
    get(id) { return Object.assign({ at: 0, secs: 0, done: false }, SITE.progress[id]); },
    set(id, patch) {
      const p = SITE.progress[id] = Object.assign({ at: 0, secs: 0, done: false }, SITE.progress[id], patch, { t: Date.now() });
      // keepalive：就算正要離開這一頁，這個請求也會送完
      if (Member.get()) Shell.api('PUT', '/api/me/progress/' + encodeURIComponent(id), { at: p.at, secs: p.secs, done: p.done }, true).catch(() => {});
      return p;
    }
  } : {
    all() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } },
    get(id) { return Object.assign({ at: 0, secs: 0, done: false }, this.all()[id]); },
    set(id, patch) {
      const all = this.all();
      all[id] = Object.assign({ at: 0, secs: 0, done: false }, all[id], patch, { t: Date.now() });
      const ids = Object.keys(all);
      if (ids.length > 300) ids.sort((a, b) => all[a].t - all[b].t).slice(0, ids.length - 300).forEach((k) => delete all[k]);
      try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { /* 無法寫入時，這次有效、下次不記得 */ }
      return all[id];
    }
  };
  let prog = Progress.get(v.id);

  /* ---------- 這支影片的資料 ---------- */
  const series = v.series ? SITE.seriesById(v.series) : null;
  const inSeries = !!series && v.ep != null;                       // 形態：系列中的一集
  const byEp = (a, b) => (a.season || 0) - (b.season || 0) || a.ep - b.ep;
  const eps = inSeries ? SITE.videos.filter((x) => x.series === v.series && x.ep != null).sort(byEp) : [];
  const dims = { w: 0, h: 0 };                                     // 影片實際的寬高，讀到影片後才知道

  // 片名：有 logo 就放 logo，沒有才寫字（.nfo 的片名，沒有時是「未命名影片」）。任何地方都不拿檔名當片名
  const name = SITE.nameOf(v);
  /* 介紹來自 AniList 時，介紹下面的說明（使用者 2026-11-16 指定的內容）：
     ai    AI 從 AniList 的英文介紹翻成日文：可能有錯誤，一切以官方公告為準
     wiki  翻譯沒成功、改用日文維基百科的開頭：標示出處與授權（CC BY-SA 4.0 的要求） */
  const plotNote = (x) => {
    const ref = x.plotRef || {};
    const link = (href, text) => (href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${text}</a>` : text);
    if (x.plotFrom === 'ai') return `<p class="about__note">這段介紹由 AI 從 ${link(ref.anilist, 'AniList')} 的英文介紹翻成日文，可能有錯誤，一切以官方公告為準。</p>`;
    if (x.plotFrom === 'wiki') return `<p class="about__note">這段介紹取自${link(ref.wiki, '日文維基百科')}，依 ${link('https://creativecommons.org/licenses/by-sa/4.0/deed.zh-hant', 'CC BY-SA 4.0')} 授權使用。</p>`;
    return '';
  };
  // 第幾季第幾集與集名：真實影片寫在片名下面（和首頁主打區相同的排法）；
  // 示範資料的片名是每一集自己的名字，所以沿用「系列名 · 第 N 集」寫在片名上面
  const epLine = v.live ? [SITE.epLabel(v), v.epTitle].filter(Boolean).join('　') : '';
  const kicker = !v.live && inSeries ? `${series.name} · 第 ${v.ep} 集` : '';

  // 一行事實：片長 · 拍攝日期 · 畫質 · 直式或橫式。不知道的就不寫。
  // 真實影片的直式或橫式，要等讀到影片才知道；在那之前不顯示（資料裡的預設值不算數）
  const factsOf = () => [
    v.secs ? SITE.clock(v.secs) : '',
    v.date ? SITE.day(v.date) : '',
    v.res || '',
    !v.src || dims.w ? (v.orient === 'v' ? '直式' : '橫式') : ''
  ].filter(Boolean).join(' · ');

  // 檔案資訊：解析度 · 每秒格數 · 檔案格式 · 檔案大小
  const PX = { '4K': [3840, 2160], '1440p': [2560, 1440], '1080p': [1920, 1080], '720p': [1280, 720] };
  const fileOf = () => {
    const px = dims.w ? [dims.w, dims.h] : (PX[v.res] ? (v.orient === 'v' ? PX[v.res].slice().reverse() : PX[v.res]) : null);
    return [
      px ? px[0] + '×' + px[1] : '',
      v.fps ? `每秒 ${v.fps} 格` : '',
      v.ext ? String(v.ext).toUpperCase() : '',
      v.size || ''
    ].filter(Boolean).join(' · ');
  };

  /* ---------- 推薦影片（FR-044）：放在這一頁最下面，下半部才不會空著 ----------
     先放播放熱度最高的幾部（SITE.hot：看過的會員最多的在前），剩下的位置從其他影片裡隨機挑，每次打開都不太一樣。
     同一部作品只推一張：推它看到一半的那一集，沒有就推下一集還沒看完的，都看完了推第一集。
     這支影片所在的作品不推（上面已經有「同系列各集」）。 */
  const REC_MAX = 12, REC_HOT = 4;   // 最多幾張（一排 2、3、4、6 張都剛好排滿）；其中最多幾張照熱度
  const recs = (() => {
    // 一部作品算一個：有後台時是作品（SITE.workOf），示範資料是系列；不屬於任何作品的影片自己算一個
    const unitOf = (x) => SITE.workOf(x) || (x.series && x.ep != null ? 's:' + x.series : 'v:' + x.id);
    const here = unitOf(v);
    const units = new Map();
    for (const x of SITE.videos) {
      const k = unitOf(x);
      if (x.id === v.id || k === here) continue;
      if (!units.has(k)) units.set(k, []);
      units.get(k).push(x);
    }
    const inOrder = (a, b) => (a.season || 0) - (b.season || 0) || (a.ep == null ? 1e9 : a.ep) - (b.ep == null ? 1e9 : b.ep);
    const pickEp = (list) => {
      const all = list.slice().sort(inOrder);
      return all.find((x) => { const p = Progress.get(x.id); return !p.done && p.at >= 5; }) || all.find((x) => !Progress.get(x.id).done) || all[0];
    };
    const rank = new Map((SITE.hot || []).map((id, i) => [id, i]));
    const heat = (list) => Math.min(...list.map((x) => (rank.has(x.id) ? rank.get(x.id) : Infinity)));
    const all = [...units.values()].map((list) => ({ x: pickEp(list), h: heat(list) }));
    const hot = all.filter((u) => u.h < Infinity).sort((a, b) => a.h - b.h).slice(0, REC_HOT);
    const rest = all.filter((u) => !hot.includes(u));
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    return [...hot, ...rest].slice(0, REC_MAX).map((u) => u.x);
  })();

  /* ---------- 畫面 ---------- */
  const RING = '<svg class="ic ic--ring" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/></svg>';
  // 同系列各集的卡片：真實影片每一集的片名都一樣，所以寫集名（沒有集名就寫第幾集）；示範資料寫各集自己的片名
  const epName = (x) => (x.live ? x.epTitle : SITE.nameOf(x)) || '';
  const epMeta = (x) => [epName(x) ? SITE.epLabel(x) : '', x.secs ? SITE.clock(x.secs) : ''].filter(Boolean).join(' · ');
  const epCard = (x) => `<a class="card" ${x.id === v.id ? 'aria-current="true"' : `href="watch.html?v=${encodeURIComponent(x.id)}"`} style="view-transition-name:e-${x.id}">
      <div class="thumb">${Shell.pic(x)}</div>
      <h3 class="card__title">${esc(epName(x) || SITE.epLabel(x))}</h3>
      <p class="card__meta" data-ep-meta="${esc(x.id)}">${esc(epMeta(x))}</p>
    </a>`;
  // 封面（打開影片、還沒按播放時看到的畫面），依序找：
  // 1. 這一集自己的縮圖（v.img：影片旁邊的「影片檔名-thumb.jpg」）：完整顯示，和播放中的排法相同
  // 2. 作品的橫幅：鋪滿播放區
  // 3. 兩種圖都沒有：影片本身的一格畫面（完整顯示，整頁只有這裡會這樣做）；示範資料沒有圖檔的，用程式畫的示意圖（鋪滿）
  const cover = v.banner && !v.img
    ? `<img class="stage__cover is-fill" src="${esc(v.banner)}" alt="">`
    : Shell.pic(v, 'stage__cover' + (!v.img && !v.src ? ' is-fill' : ''), false, true);

  // 推薦影片的卡片；贊助卡片（母版-FR-007）排在第 2 張。最後一排排不滿時藏起來的規則（watch.css）把它也算一張
  const recCards = recs.map((x) => Shell.card(x, { vt: 'rec' }));
  const sponsor = recs.length && window.Spots ? Spots.card('watch-feed') : '';
  if (sponsor) recCards.splice(1, 0, sponsor);

  document.title = name + '｜' + SITE.name;
  app.innerHTML = `
    <section class="watch">
      <div class="stage" id="stage">${cover}</div>
      <div class="about${epLine ? ' has-ep' : ''}">
        ${kicker ? `<p class="about__kicker">${esc(kicker)}</p>` : ''}
        ${v.logo ? `<h1 class="about__title about__title--logo"><img class="about__logo" src="${esc(v.logo)}" alt="${esc(name)}"></h1>` : `<h1 class="about__title">${esc(name)}</h1>`}
        ${epLine ? `<p class="about__ep">${esc(epLine)}</p>` : ''}
        <p class="about__facts" id="facts">${esc(factsOf())}</p>
        ${v.src ? `<div class="about__actions" data-member>
          <button class="btn btn--primary resume" id="main-play" type="button" data-state="play">
            <span class="resume__l" data-for="play">${ICON('play')}<span id="main-play-text">播放</span></span>
            <span class="resume__l" data-for="pause" aria-hidden="true">${ICON('pause')}暫停</span>
          </button>
          <button class="btn btn--quiet seen" id="seen" type="button" aria-pressed="${prog.done ? 'true' : 'false'}"><span class="seen__ic">${RING}${ICON('check', 'ic--check')}</span>已看過</button>
        </div>` : ''}
        ${v.plot ? `<div class="about__desc is-clamped" id="desc"><p${v.plotFrom ? ' lang="ja"' : ''}>${esc(v.plot)}</p><button class="more" type="button" aria-expanded="false">更多</button></div>` : ''}
        ${v.plot ? plotNote(v) : ''}
        ${v.tags && v.tags.length ? `<div class="about__label">標籤</div>
        <div class="taglist">${v.tags.map((t) => `<a class="tag" href="index.html?tag=${encodeURIComponent(t)}#videos">${esc(t)}</a>`).join('')}</div>` : ''}
      </div>
    </section>
    ${window.Spots ? Spots.wide('watch-top') : ''}
    ${eps.length > 1 ? `<section class="sec eps" id="eps">
      <div class="sec__head"><h2>同系列各集</h2></div>
      <div class="shelf">${eps.map(epCard).join('')}</div>
    </section>` : ''}
    <section class="fileinfo" id="file"${fileOf() || v.code ? '' : ' hidden'}>
      <div class="fileinfo__in"><div class="fileinfo__label">檔案資訊</div>${v.code ? `<div class="fileinfo__list" id="file-code">編號　${esc(v.code)}</div>` : ''}<div class="fileinfo__list" id="file-list">${esc(fileOf())}</div></div>
    </section>
    ${recs.length ? `<section class="sec recs" id="recs">
      <div class="sec__head"><h2>推薦影片</h2></div>
      <div class="grid">${recCards.join('')}</div>
    </section>` : ''}`;

  const stage = $('#stage');

  // 推薦影片：會員點下去時，那張圖會放大成下一頁的播放區（Shell 把「播放區」的形變名字借給那張圖）。
  // 這一頁的播放區本來也叫這個名字，同一個名字不能同時在兩個地方（瀏覽器會整個放棄過渡），所以先把播放區的名字拿掉；
  // 按「上一頁」回到這裡時還原。訪客點下去是跳出註冊視窗，不換頁，不用拿掉
  const recsEl = $('#recs');
  if (recsEl) {
    recsEl.addEventListener('click', (e) => {
      if (!e.target.closest('[data-watch]') || !Member.get() || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
      stage.style.viewTransitionName = 'none';
    });
    // 換到別的頁面時（點推薦、點上面的各集、按上一頁都一樣），推薦卡片先拿掉形變名字：
    // 新的一頁常常也推薦同一支影片，名字一樣的話，瀏覽器會讓那張卡片從這裡飛到新一頁的位置，換頁時會看到幾塊卡片亂飛。
    // 被點的那一張不受影響：要放大成播放區的是它裡面的圖（借到「播放區」的名字），不是卡片本身
    addEventListener('pageswap', () => { $$('.card', recsEl).forEach((c) => { c.style.viewTransitionName = 'none'; }); });
    addEventListener('pageshow', () => {
      stage.style.viewTransitionName = '';
      $$('.card[data-watch]', recsEl).forEach((c) => { c.style.viewTransitionName = 'rec-' + c.dataset.watch; });   // 贊助卡片不用還原（它不換頁）
    });
  }
  const resumeBtn = $('#main-play'), resumeText = $('#main-play-text'), seenBtn = $('#seen');

  // 封面：讀到了才淡入。已經在手邊的圖（例如剛從首頁過來、瀏覽器還留著）直接顯示
  (function () {
    const el = $('.stage__cover', stage);
    const show = () => el.classList.add('is-ready');
    if (el.tagName === 'VIDEO') { if (el.readyState >= 2) show(); else el.addEventListener('loadeddata', show, { once: true }); }
    else if (el.complete) show();
    else { el.addEventListener('load', show, { once: true }); el.addEventListener('error', show, { once: true }); }
    // 封面是圖片（橫幅或縮圖）時，瀏覽器不會順便讀到影片的片長與畫質。
    // 所以另外放一個看不見的 <video> 只讀「基本資訊」，讀到就停止，不會把影片抓下來；讀不到也不影響畫面
    // 片長與畫質管理端已經存過的（片庫清單帶著），就不必再開一條連線去讀
    if (el.tagName !== 'VIDEO' && v.src && !v.hls && !(v.secs && v.res)) {
      const probe = document.createElement('video');
      probe.hidden = true; probe.muted = true; probe.preload = 'metadata';
      probe.dataset.frame = v.id; probe.dataset.probe = '1';
      probe.addEventListener('loadedmetadata', () => setTimeout(() => { probe.removeAttribute('src'); probe.load(); }, 0), { once: true });
      probe.src = v.src;
      stage.append(probe);
    }
  })();

  // 讀到影片之後補上的資訊：有變才更新，更新時淡入
  function refresh(el, text) {
    if (!el || el.textContent === text) return;
    el.textContent = text;
    el.classList.remove('is-fresh');
    void el.offsetWidth;
    el.classList.add('is-fresh');
  }

  /* ---------- 播放器的外觀：調成本站的樣子 ----------
     做法與原因寫在 js/skin.js（直播頁 live.js 也用同一份）。 */
  const dress = window.OO_SKIN.dress;

  /* ---------- 播放區：依「是不是會員、有沒有影片」放上對應的那一層 ----------
     封面一直在最底下不重畫；上面那一層才會換。
     這個函式也會在註冊、登入、登出的過渡途中被呼叫，所以「會員專屬 ↔ 播放器」是淡過去的。 */
  let video = null;        // 目前的 <video>（沒有播放器時是 null）
  let started = false;     // 這次進頁面之後，影片是否已經真的開始播
  let firstPlay = true;    // 還沒按過播放
  let target = -1;         // 從上次看到的地方開始播時，要跳到的秒數；-1 代表沒有
  let lastSave = 0;
  let subs = null;         // 這支影片的 .ass 字幕（js/subs.js）；播放器被換掉時要關掉
  const dropSubs = () => { if (subs) { subs.destroy(); subs = null; } };

  /* ---------- 一段一段播的影片（HLS；開了隱形水印的影片，v.hls，FR-043） ----------
     這種影片的網址是播放清單，每一段由後台決定給這位會員哪一版。
     Safari 內建就能播；Chrome、Firefox 用開源的 hls.js（和直播頁同一份，vendor/hlsjs/，用到才載入）。
     先只讀播放清單，按了播放才開始抓影片（和一般影片的 preload="none" 同樣的用意）。 */
  let hls = null;
  const nativeHls = () => !!document.createElement('video').canPlayType('application/vnd.apple.mpegurl');
  let hlsLoading = null;
  const loadHls = () => (hlsLoading ||= new Promise((ok, bad) => {
    if (window.Hls) { ok(window.Hls); return; }
    const sc = document.createElement('script');
    sc.src = 'vendor/hlsjs/hls.min.js';
    sc.onload = () => (window.Hls ? ok(window.Hls) : bad(new Error('hls.js 沒有載入成功')));
    sc.onerror = () => bad(new Error('hls.js 沒有載入成功'));
    document.head.append(sc);
  }).catch((err) => { hlsLoading = null; throw err; }));
  const dropHls = () => { if (hls) { try { hls.destroy(); } catch (err) { /* 已經收掉了 */ } hls = null; } };
  async function attachHls(el, src) {
    let Hls;
    try { Hls = await loadHls(); } catch (err) { if (video === el) fail(); return; }
    if (video !== el) return;                       // 等它載入的時候已經換片或離開了
    if (!Hls.isSupported()) { fail(); return; }
    const h = hls = new Hls({ autoStartLoad: false });
    let begun = false, fixes = 0;
    const begin = () => { if (!begun && hls === h) { begun = true; h.startLoad(-1); } };
    h.on(Hls.Events.ERROR, (name, data) => {
      if (!data.fatal || hls !== h) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && fixes++ < 2) { h.recoverMediaError(); return; }   // 解碼出錯先讓它自己修兩次
      fail();
    });
    h.loadSource(src);
    h.attachMedia(el);
    el.addEventListener('play', begin);
    if (!el.paused) begin();                        // 還沒接好就已經按了播放
  }

  /* ---------- 劇院模式：影片真的開始播之後 ----------
     1. 左側選單自動收起來（寬螢幕；只是這次播放收著，不改「平常要不要收合」的記憶）。
        播放中自己把選單打開的話就讓它開著，不會再收。
     2. 播放區改成影片本身的比例（16:9、4:3、21:9、直式都一樣），並放大到「整個畫面剛好放得下」：
        沒有黑邊，也不用捲動就看得到整個畫面。
     暫停時維持不動（每次暫停版面都跳一下反而干擾）；播完、播不了、換人登入時才回到原本的版面。 */
  let theater = false, sideWas = false;
  // 直接套用（不帶過渡）：給「已經在另一個過渡裡」的情況用
  function applyTheater(on) {
    if (on === theater) return;
    theater = on;
    root.classList.toggle('is-theater', on);
    if (on) {
      const w = (video && video.videoWidth) || dims.w, h = (video && video.videoHeight) || dims.h;
      stage.style.setProperty('--ar', w && h ? (w / h).toFixed(4) : (v.orient === 'v' ? '0.5625' : '1.7778'));
      sideWas = !root.classList.contains('side-off');
      if (sideWas) Shell.setSide(false, false);
    } else {
      if (sideWas && root.classList.contains('side-off')) Shell.setSide(true, false);
      sideWas = false;
    }
  }
  // 帶過渡：選單收起、播放區放大，每一塊各自「移過去」
  function setTheater(on) {
    if (on !== theater) Shell.morph(() => applyTheater(on), { flat: true, flag: 'vt-shift' });
  }

  function renderStage() {
    save(true);
    dropSubs();
    dropHls();
    applyTheater(false);
    video = null; started = false; firstPlay = true; target = -1;
    stage.classList.remove('is-started');
    $$(':scope > :not(.stage__cover):not([data-probe])', stage).forEach((el) => el.remove());
    if (!Member.get()) {
      stage.insertAdjacentHTML('beforeend', `<div class="stage__msg"><strong>會員專屬</strong><span>註冊之後就能觀看這支影片。</span><button class="btn btn--primary" type="button" id="gate">註冊後觀看</button></div>`);
    } else if (!v.src) {
      stage.insertAdjacentHTML('beforeend', `<div class="stage__msg"><strong>尚未提供影片</strong><span>影片準備好之後，就能在這裡觀看。</span></div>`);
    } else {
      // preload="none"：按下播放才開始讀影片，不會平白用掉片源的流量
      // 一段一段播的影片（v.hls）：瀏覽器內建能播（Safari）就直接給網址；不能播（Chrome、Firefox）就先不給，交給 hls.js
      const viaHls = !!v.hls && !nativeHls();
      stage.insertAdjacentHTML('beforeend', `<div class="stage__player"><media-i18n lang="zh-TW"><video-player><video-skin><video ${viaHls ? '' : `src="${esc(v.src)}" `}data-frame="${esc(v.id)}" playsinline preload="none"></video></video-skin></video-player></media-i18n></div>`);
      video = $('.stage__player video', stage); // 注意：封面也可能是一個 <video>，這裡要的是播放器裡的那一支
      if (viaHls) attachHls(video, v.src);
      dress($('video-skin', stage));
      ['play', 'playing', 'pause', 'timeupdate', 'seeked', 'ended', 'durationchange'].forEach((t) => video.addEventListener(t, onMedia));
      video.addEventListener('error', fail);
      if (window.OO_STATS) window.OO_STATS.media(video, v.id);   // 流量統計（母版-FR-006）：開始播放、看了多久
      // 有字幕（影片旁邊的 .ass，或 MKV 內建的）：播放器出現字幕按鈕，字幕畫在影片上面（FR-040、母版-FR-008）。
      // 影片的網址也交過去：還沒抽好的內建字幕、圖片字幕，由這台瀏覽器直接從影片檔讀
      if (window.OO_SUBS) {
        const own = video;
        const put = (list) => { if (subs) { subs.destroy(); subs = null; } if (list && list.length && own.isConnected && video === own) subs = window.OO_SUBS.attach(own, list, { src: v.src, hls: !!v.hls }); };
        if (!v.probe) put(v.subs);
        else {
          /* MKV 還沒查過裡面有哪幾條字幕（FR-057）：現在才請後台查（只讀檔頭與索引，通常一兩秒）。
             等最多 4 秒：先到就直接用完整的清單；沒到就先用手上的（外掛的 .ass），查好時還沒開始播就換成完整的。
             已經在播了就不換（不打斷），下一次打開這一集就是完整的 */
          let done = false;
          const late = setTimeout(() => { if (!done) { done = true; put(v.subs); } }, 4000);
          fetch(`/api/subs/${encodeURIComponent(v.id)}`, { credentials: 'same-origin' })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (!d || !Array.isArray(d.subs)) throw new Error('no list');
              const more = d.subs.length !== (v.subs || []).length;   // 比先用的那一份多了內建的字幕
              if (d.checked) { v.subs = d.subs; v.probe = undefined; }   // 同一頁再換回這支影片時不用再問
              if (!done) { done = true; clearTimeout(late); put(d.subs); return; }
              if (more && own.isConnected && video === own && own.paused && !own.currentTime) put(d.subs);
            })
            .catch(() => { if (!done) { done = true; clearTimeout(late); put(v.subs); } });
        }
      }
      // 播放器的程式如果沒有載入成功（很舊的瀏覽器），改用瀏覽器內建的控制列，至少還能播
      const el = video;
      setTimeout(() => { if (!customElements.get('video-skin') && el.isConnected) el.controls = true; }, 4000);
    }
    syncMain();
  }

  // 影片播不了（來源讀不到、格式不支援）：播放區換成一段看得懂的說明，可以再試一次。
  // 不用播放器內建的錯誤視窗：它顯示的是瀏覽器給的英文技術訊息，而且會多出一顆白色按鈕
  function fail() {
    if (!video) return;
    Shell.morph(() => {
      dropSubs();
      dropHls();
      applyTheater(false);
      video = null; started = false;
      stage.classList.remove('is-started');
      $$(':scope > :not(.stage__cover):not([data-probe])', stage).forEach((el) => el.remove());
      stage.insertAdjacentHTML('beforeend', `<div class="stage__msg"><strong>這支影片目前無法播放</strong><span>可能是影片來源暫時讀不到，或是這個瀏覽器不支援它的格式。</span><button class="btn btn--quiet" type="button" id="retry">再試一次</button></div>`);
      syncMain();
    }, { flat: true });
  }

  function onMedia(e) {
    if (e.target !== video) return;
    if (e.type === 'play' && firstPlay) {
      firstPlay = false;
      // 上次看到一半：從那裡接著播。影片還沒讀進來時先交代「從這裡開始」，讀進來後再確認一次
      if (prog.at >= 5 && !prog.done) {
        target = prog.at;
        const go = () => { try { video.currentTime = target; } catch (err) { /* 還不能跳，等讀到影片再跳 */ } };
        go();
        if (video.readyState < 1) video.addEventListener('loadedmetadata', () => { if (target >= 0 && Math.abs(video.currentTime - target) > 1) go(); }, { once: true });
      }
    }
    // 真的有畫面在動了，才把封面收掉（要接著播的話，等跳到那個位置之後）
    if ((e.type === 'playing' || e.type === 'timeupdate' || e.type === 'seeked') && !started && !video.paused) {
      if (target < 0 || video.currentTime >= target - 1) { started = true; target = -1; stage.classList.add('is-started'); setTheater(true); }
    }
    if (e.type === 'ended') { prog = Progress.set(v.id, { at: 0, secs: video.duration || prog.secs, done: true }); setSeen(true); setTheater(false); }
    else if (e.type === 'pause') save(true);
    else if (e.type === 'timeupdate') save(false);
    syncMain();
  }

  // 記下看到哪裡：播放中每 5 秒記一次，暫停或離開頁面時再記一次。剩不到 5 秒就當作看完
  function save(force) {
    if (!video || !started || !isFinite(video.duration) || video.ended) return;
    const now = Date.now();
    if (!force && now - lastSave < 5000) return;
    lastSave = now;
    const at = video.currentTime, secs = video.duration;
    prog = secs - at < 5 ? Progress.set(v.id, { at: 0, secs, done: true }) : Progress.set(v.id, { at, secs });
    if (prog.done) setSeen(true);
  }
  addEventListener('pagehide', () => save(true));

  /* ---------- 主按鈕：播放／繼續播放 12:34／暫停，底色就是進度 ---------- */
  let kind = '';
  function syncMain() {
    if (!resumeBtn) return;
    const playing = !!video && !video.paused && !video.ended;
    const at = video && started ? (video.ended ? 0 : video.currentTime) : (prog.done ? 0 : prog.at);
    const secs = (video && isFinite(video.duration) && video.duration) || v.secs || prog.secs || 0;
    const now = at >= 5 ? 'resume' : 'play';
    const text = now === 'resume' ? '繼續播放 ' + SITE.clock(at) : '播放';
    // 「播放」和「繼續播放」互換、而且這組字正顯示在按鈕上時，淡出再淡入；只是時間在跳的時候直接換
    if (kind && kind !== now && !playing) swap(resumeText, text); else if (!resumeText.dataset.busy) resumeText.textContent = text;
    kind = now;
    resumeBtn.dataset.state = playing ? 'pause' : 'play';
    resumeBtn.setAttribute('aria-label', playing ? '暫停' : text);
    const ratio = secs > 0 && at > 0 ? Math.min(1, at / secs) : 0;
    resumeBtn.style.setProperty('--at', (ratio * 100).toFixed(2) + '%');
    resumeBtn.classList.toggle('has-progress', ratio > 0);
  }
  function swap(el, text) {
    el.dataset.want = text;
    if (el.dataset.busy) return;
    if (calm.matches || !el.animate || !Shell.shown(el)) { el.textContent = text; return; }
    el.dataset.busy = '1';
    const d = ms('--dur-1') || 120;
    const done = () => { el.textContent = el.dataset.want; delete el.dataset.busy; el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: d, easing: 'ease' }); };
    el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: d, easing: 'ease' }).finished.then(done, done);
  }
  function setSeen(on) { if (seenBtn) seenBtn.setAttribute('aria-pressed', on ? 'true' : 'false'); }

  /* ---------- 說明文案：放得下三行就全部顯示；放不下才收成「更多」，展開和收起時高度是變過去的 ---------- */
  function initDesc() {
    const box = $('#desc');
    if (!box) return;
    const p = $('p', box), more = $('.more', box);
    if (p.scrollHeight <= p.clientHeight + 1) { box.classList.remove('is-clamped'); more.remove(); return; }
    let anim = null;
    more.addEventListener('click', () => {
      const open = box.classList.contains('is-clamped'); // 這一下是要展開
      const from = box.offsetHeight;
      if (anim) anim.cancel();
      const settle = () => { box.classList.toggle('is-clamped', !open); more.textContent = open ? '收起' : '更多'; more.setAttribute('aria-expanded', open ? 'true' : 'false'); };
      // 展開：先換成完整的內容，外框再長高。收起：先量出三行的高度，外框縮到那裡之後才換回三行
      settle();
      const to = box.offsetHeight;
      if (calm.matches || !box.animate) return;
      if (!open) { box.classList.remove('is-clamped'); more.textContent = '收起'; }
      const frames = [{ height: from + 'px' }, { height: to + 'px' }], dur = ms('--dur-3') || 400;
      // 節奏用 glass.css 的 --ease（先快後慢、不回彈）；瀏覽器不認得那種寫法時退回一般的減速
      try { anim = box.animate(frames, { duration: dur, easing: getComputedStyle(root).getPropertyValue('--ease').trim() || 'ease-out' }); }
      catch (err) { anim = box.animate(frames, { duration: dur, easing: 'ease-out' }); }
      anim.finished.then(() => { anim = null; if (!open) settle(); }, () => {});
    });
  }

  /* ---------- 同系列各集：目前這一集如果在畫面外，先捲到看得到的位置 ---------- */
  function initEps() {
    const shelf = $('#eps .shelf');
    if (!shelf) return;
    const cur = $('[aria-current]', shelf);
    if (cur && cur.offsetLeft + cur.offsetWidth > shelf.scrollLeft + shelf.clientWidth) shelf.scrollLeft = cur.offsetLeft - 24;
    const mark = () => shelf.classList.toggle('is-scrolled', shelf.scrollLeft > 4); // 被捲動過的那一排，形變時卡片不各自移動
    shelf.addEventListener('scroll', mark, { passive: true });
    mark();
  }

  /* ---------- 側欄：系列中的一集，標出它所屬的系列；單支影片不標任何一項 ---------- */
  function markNav() {
    // 側欄標出這支影片所在的分組：有後台時是它的分類；示範資料是它的系列
    // 這支影片屬於某一部作品、而且側欄的分支裡有它：展開那個分類，亮的是那部作品
    const shelf = SITE.shelfOf(v), work = SITE.workOf(v);
    const twig = work ? $$('#side [data-work]').find((a) => a.dataset.work === work && a.dataset.in === shelf) : null;
    $$('[data-series]').forEach((a) => a.classList.toggle('is-on', !twig && (SITE.grouped || inSeries) && a.dataset.series === shelf));
    $$('#side [data-work]').forEach((a) => a.classList.toggle('is-on', a === twig));
    Shell.setBranch(twig ? shelf : null);
  }

  /* ---------- 鍵盤：空白鍵播放／暫停，→ 前進 15 秒，← 後退 15 秒 ----------
     整頁都有效，不用先點播放器。掛在最外層、最早的階段，並且攔下來，播放器內建的快捷鍵（左右鍵是 10 秒）就不會再重複作用一次。
     不搶的情況：正在打字；註冊／登入視窗開著；焦點在按鈕或連結上按空白鍵（那是「按下它」）；
     焦點在音量滑桿或選單上按左右鍵（那是調音量、選項目）。 */
  const STEP = 15;
  let hintTimer = 0;
  function hint(text) {
    let el = $('.stage__hint', stage);
    if (!el) { el = document.createElement('div'); el.className = 'stage__hint'; el.setAttribute('aria-hidden', 'true'); stage.append(el); }
    el.textContent = text;
    el.classList.remove('is-on');
    void el.offsetWidth;            // 連按時每一下都重新淡入
    el.classList.add('is-on');
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => el.classList.remove('is-on'), 700);
  }
  addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
    const k = e.key === ' ' || e.code === 'Space' ? 'space' : e.key === 'ArrowRight' ? 'right' : e.key === 'ArrowLeft' ? 'left' : '';
    if (!k || !video || !Member.get() || $('#auth-modal')) return;
    const path = e.composedPath().filter((x) => x.matches);
    if (path.some((x) => /^(INPUT|TEXTAREA|SELECT)$/.test(x.tagName) || x.isContentEditable)) return;
    if (k === 'space') {
      if (path.some((x) => x.matches('button, a[href], summary, [role="button"], [role="slider"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]'))) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (!e.repeat) resumeBtn.click();          // 和按主按鈕完全一樣：播放、暫停、捲回播放區
      return;
    }
    if (path.some((x) => x.matches('media-volume-slider, [role="menu"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="listbox"], [role="option"]'))) return;
    if (!started || !isFinite(video.duration)) return;   // 還沒開始播：左右鍵不做事，也不攔
    e.preventDefault(); e.stopImmediatePropagation();
    const to = Math.max(0, Math.min(video.duration - 0.25, video.currentTime + (k === 'right' ? STEP : -STEP)));
    try { video.currentTime = to; } catch (err) { /* 這一刻還不能跳 */ }
    hint(k === 'right' ? `前進 ${STEP} 秒` : `後退 ${STEP} 秒`);
    syncMain();
  }, true);

  /* ---------- 事件 ---------- */
  document.addEventListener('click', (e) => {
    const gate = e.target.closest('#gate');
    if (gate) { Shell.openAuth('register', 'watch', gate); return; }
    // 播不了之後：「再試一次」把播放器裝回去；按主按鈕則是裝回去並直接播放
    if (e.target.closest('#retry')) { Shell.morph(() => renderStage(), { flat: true }); return; }
    if (e.target.closest('#main-play') && !video && v.src && Member.get()) {
      Shell.morph(() => renderStage(), { flat: true }).then(() => { const p = video && video.play(); if (p && p.catch) p.catch(() => {}); });
      return;
    }
    if (e.target.closest('#main-play') && video) {
      if (video.paused || video.ended) {
        // 播放區不在畫面上時（往下捲過頭了），先捲回來
        if (stage.getBoundingClientRect().bottom < 120) scrollTo({ top: 0 });
        const p = video.play();
        if (p && p.catch) p.catch(() => { /* 播不了的原因，播放器會自己顯示 */ });
      } else video.pause();
      return;
    }
    if (e.target.closest('#seen')) {
      const on = seenBtn.getAttribute('aria-pressed') !== 'true';
      prog = Progress.set(v.id, on ? { done: true, at: 0 } : { done: false });
      setSeen(on);
      syncMain();
    }
  });

  // 註冊、登入、登出：播放區換成對應的樣子（shell.js 會把這個變化包在形變過渡裡）
  document.addEventListener('member:change', () => {
    renderStage();
    if (SITE.auth) { prog = Progress.get(v.id); setSeen(prog.done); syncMain(); }   // 換了一個人：進度換成他的
    markNav();
  });

  // 瀏覽器讀到影片後，shell.js 會把片長、畫質、直式或橫式補到資料上，再發出這個通知
  document.addEventListener('video:facts', (e) => {
    const other = eps.find((x) => x.id === e.detail.id); // 同系列的某一集讀到片長了：更新那張卡片的第二行
    if (other) refresh($(`[data-ep-meta="${other.id}"]`), epMeta(other));
    if (e.detail.id !== v.id) return;
    const el = $$('video[data-frame]', stage).find((x) => x.videoWidth);
    if (el) { dims.w = el.videoWidth; dims.h = el.videoHeight; }
    refresh($('#facts'), factsOf());
    const file = fileOf();
    if (file) { $('#file').hidden = false; refresh($('#file-list'), file); }
    syncMain();
  });

  renderStage();
  markNav();
  initDesc();
  initEps();

  // 訪客：畫面出來之後，註冊視窗從「註冊後觀看」那顆按鈕擴張出來
  if (!Member.get()) requestAnimationFrame(() => requestAnimationFrame(() => { if (!Member.get()) Shell.openAuth('register', 'watch', $('#gate')); }));
})();
