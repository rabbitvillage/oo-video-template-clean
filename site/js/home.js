/*
 * 首頁
 * ------------------------------------------------------------
 * 直播輪播（有直播正在播時才有）→ 動畫的推薦輪播（主打圖，鋪滿畫面）→ 繼續觀看（會員才有）→ 影片 → 直式短片
 * 兩個輪播是同一套程式（下面的 carousel）；直播輪播一場直播一張圖、一條短線，做法是「一個帳號一個直播」。
 *
 * 找片的工具集中在「影片」標題旁邊那一條「找片列」：
 *   - 平常只佔一行：搜尋框，加上「排序」和「標籤」兩顆按鈕。
 *   - 按「標籤」或開始打字，標籤面板才浮出來。面板是浮在影片上面的，
 *     不會把下面的影片往下推，所以往下捲動瀏覽時的版面不受影響。
 *   - 已選的標籤會變成搜尋框裡的小方塊，點一下就移除。
 * 側欄的「系列」也是篩選同一份內容，可以和搜尋、標籤、排序同時使用。
 *
 * 過渡的原則（Shell.morph）：
 *   「點一下」造成的變化（選標籤、換系列、換排序、清除、換主打）→ 影片會移到新位置，不是瞬間跳過去。
 *   「打字」造成的變化 → 立刻更新，不等動畫（打字時每一下都等動畫會變鈍）；新出現的影片用淡入。
 */
(function () {
  const { SITE, ICON, Shell } = window;
  const { esc, thumb, pic, card, workCard, movieCard, morph, lend, shown } = Shell;
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => [...(el || document).querySelectorAll(sel)];
  const params = new URLSearchParams(location.search);

  /* ---------- 標籤：先算好每個標籤屬於哪一組、各有幾支影片 ---------- */
  const groupOf = {}, countOf = {}, tagId = {};
  SITE.tagGroups.forEach((g) => g.tags.forEach((t) => { groupOf[t] = g.id; countOf[t] = 0; tagId[t] = 't' + Object.keys(tagId).length; }));
  SITE.videos.forEach((v) => v.tags.forEach((t) => { if (t in countOf) countOf[t] += 1; }));
  const tagRows = SITE.tagGroups.map((g) => {
    const used = g.tags.filter((t) => countOf[t] > 0); // 沒有任何影片的標籤不顯示
    return { name: g.name, tags: g.keepOrder ? used : used.slice().sort((a, b) => countOf[b] - countOf[a]) };
  }).filter((g) => g.tags.length);

  /* ---------- 排序方式 ---------- */
  const SORTS = [
    { id: 'new', name: '最新上架' },
    { id: 'name', name: '按名稱' },
    { id: 'series', name: '按系列' },
    { id: 'random', name: '隨機推薦', hint: '再點一次換一批' },
    { id: 'short', name: '片長由短到長' },
    { id: 'long', name: '片長由長到短' }
  ];

  const state = {
    series: SITE.shelfById(params.get('series')) ? params.get('series') : 'all',   // 目前選的側欄分組（分類；示範資料是系列）
    work: SITE.grouped && SITE.seriesById(params.get('work')) && SITE.workVideos(params.get('work')).length ? params.get('work') : null,   // 現在打開的是哪一部作品（像打開資料夾）；null 就是沒有打開
    q: params.get('q') || '',
    tags: new Set(params.getAll('tag').filter((t) => t in groupOf)),
    sort: 'new',
    dice: {} // 隨機推薦用：每支影片抽到的號碼
  };
  const newest = (a, b) => b.date.localeCompare(a.date);
  // 置頂（管理端的版位）：「最新上架」排序時排在最前面，彼此照管理端排的順序
  const pinRank = new Map((SITE.pinned || []).map((id, i) => [id, i]));
  const pinFirst = (a, b) => (pinRank.has(a.id) ? pinRank.get(a.id) : 1e9) - (pinRank.has(b.id) ? pinRank.get(b.id) : 1e9);
  const show = (key) => !SITE.sections || SITE.sections[key] !== false;   // 管理端可以關掉首頁的某些區塊
  const featured = SITE.featured.map(SITE.byId);
  const streams = SITE.streams;   // 正在播的直播（一個帳號一個），見 catalog.js。有的話，首頁最上面是直播輪播
  // 有直播在播時，首頁最上面只留直播的輪播，主打影片的輪播不顯示（使用者 2026-11-17：「我們在直播時只要留一個 Hero 頁面就好」，FR-036）。
  // 沒有人在播時才顯示主打影片的輪播。直播開始、結束之後，重新整理首頁才會換過來
  const showFeatured = featured.length > 0 && !streams.length;
  const liveName = (s) => s.title || (s.host ? s.host + ' 的直播' : '直播');   // 節目名稱；沒填就用「某某 的直播」
  const findHint = tagRows.length ? '搜尋片名或標籤' : '搜尋片名';   // 真實影片目前還沒有標籤
  // 主打圖上的那一行資訊：片長與畫質。都還不知道時（真實影片剛載入），先顯示日期。
  const heroMeta = (v) => [v.secs ? SITE.clock(v.secs) : '', v.res || ''].filter(Boolean).join(' · ') || SITE.day(v.date);

  /* ---------- 畫面骨架 ---------- */
  $('#app').innerHTML = `
  ${streams.length ? `<section class="hero hero--live" id="top" aria-label="直播">
    ${streams.map((s) => `<img class="hero__img${s.poster ? '' : ' is-blank'}"${s.poster ? ` src="${esc(s.poster)}"` : ''} alt="">`).join('')}
    <a class="hero__brand only-mobile" href="index.html">${esc(SITE.name)}</a>
    <div class="hero__text" id="live-text"></div>
    <div class="hero__dots" id="live-dots" role="tablist" aria-label="切換直播"${streams.length > 1 ? '' : ' hidden'}>
      ${streams.map((s, i) => `<button class="hero__dot" role="tab" data-i="${i}" aria-label="${esc(liveName(s))}"></button>`).join('')}
    </div>
  </section>` : ''}

  <section class="hero" id="${streams.length ? 'featured' : 'top'}" aria-label="主打影片"${showFeatured ? '' : ' hidden'}>
    ${showFeatured ? featured.map((v) => (v.banner ? `<img class="hero__img" src="${esc(v.banner)}" alt="">` : pic(v, 'hero__img', false))).join('') : ''}
    ${streams.length ? '' : `<a class="hero__brand only-mobile" href="index.html">${esc(SITE.name)}</a>`}
    <div class="hero__text" id="hero-text"></div>
    <div class="hero__dots" id="hero-dots" role="tablist" aria-label="切換主打影片">
      ${showFeatured ? featured.map((v, i) => `<button class="hero__dot" role="tab" data-i="${i}" aria-label="${esc(SITE.nameOf(v))}"></button>`).join('') : ''}
    </div>
  </section>

  ${show('resume') ? `<section class="sec" id="resume" data-member${SITE.resume.length ? '' : ' hidden'}>
    <div class="sec__head"><h2>繼續觀看</h2></div>
    <div class="grid" id="resume-grid">${SITE.resume.map((r) => card(SITE.byId(r.id), { at: r.at })).join('')}</div>
  </section>` : ''}

  ${window.Spots ? Spots.wide('home-top') : ''}

  <section class="sec" id="videos">
    <div class="find" id="find">
      <div class="find__scrim" aria-hidden="true"></div>
      <div class="find__head">
        <h2 id="lib-title"></h2><span class="sec__note" id="lib-note" aria-live="polite"></span>
        <button class="text-btn" id="lib-clear" hidden>清除篩選</button>
      </div>
      <div class="find__bar">
        <div class="find__field">
          ${ICON('search')}
          <span class="find__picked" id="find-picked"></span>
          <input data-search id="find-input" type="text" inputmode="search" enterkeyhint="search" placeholder="${findHint}" autocomplete="off" aria-label="${findHint}" aria-controls="find-panel">
        </div>
        <div class="find__tools">
          <div class="find__sort">
            <button class="find__toggle" id="sort-toggle" aria-haspopup="true" aria-expanded="false" aria-controls="sort-menu">${ICON('sort', 'ic--sort')}<span id="sort-label"></span>${ICON('chevD', 'ic--chev')}</button>
            <div class="menu menu--down" id="sort-menu" role="menu" aria-label="排序方式">
              ${SORTS.map((s) => `<button class="nav__item menu__item" role="menuitemradio" data-sort="${s.id}">${ICON('check')}<span>${s.name}</span>${s.hint ? `<small>${s.hint}</small>` : ''}</button>`).join('')}
            </div>
          </div>
          <button class="find__toggle" id="find-toggle" aria-expanded="false" aria-controls="find-panel"${tagRows.length && show('tags') ? '' : ' hidden'}>標籤${ICON('chevD', 'ic--chev')}</button>
        </div>
      </div>
      <div class="find__panel panel" id="find-panel">
        <div class="tags">
          ${tagRows.map((g) => `
          <div class="tags__row" role="group" aria-label="${esc(g.name)}">
            <span class="tags__label">${esc(g.name)}</span>
            <div class="tags__list">${g.tags.map((t) => `<button class="tag" data-tag="${esc(t)}" aria-pressed="false">${esc(t)}</button>`).join('')}</div>
          </div>`).join('')}
        </div>
        <p class="find__none" id="find-none" hidden>沒有名稱相符的標籤。</p>
      </div>
    </div>
    <div class="mtools only-mobile"${SITE.shelves.length ? '' : ' hidden'}>
      <div class="mfilter">
        <button data-series="all">全部</button>
        ${SITE.shelves.map((s) => `<button data-series="${s.id}">${esc(s.name)}</button>`).join('')}
      </div>
    </div>
    <div class="grid grid--posters" id="works"></div>
    <div class="grid" id="grid"></div>
    <p class="empty" id="empty" hidden>找不到符合的影片。</p>
  </section>

  <section class="sec" id="shorts">
    <div class="sec__head">
      <h2>${esc(SITE.labels.shorts)}</h2>
      <div class="sec__nav" id="shelf-nav" hidden>
        <button class="icon-btn" id="shelf-prev" aria-label="往前看">${ICON('chevL')}</button>
        <button class="icon-btn" id="shelf-next" aria-label="往後看">${ICON('chevR')}</button>
      </div>
    </div>
    <div class="shelf" id="shelf"></div>
  </section>`;

  /* ---------- 主打區：推薦輪播 ----------
     影片與順序來自管理端的「版位 → 首頁推薦輪播」。
     圖片排成一長條、左右滑動（頭尾相接）。換的方法有四種：
       1. 觸控板兩指左右滑、滑鼠滾輪左右滾（或按住 Shift 滾）：圖片跟著手指移動，放開後滑到最近的那一支。
          上下滾照常是捲頁面，不會被輪播搶走。
       2. 觸控螢幕左右拖：同樣跟著手指走，放開時帶著手指的速度滑過去。
       3. 點右下角的短線。
       4. 開了自動輪播時，每隔幾秒自動滑到下一支。
     滑動用彈簧的算法（從目前的位置與速度出發），所以滑到一半可以隨時再滑、再點，不會跳一下。
     文字在決定換哪一支的那一刻交替（舊的往上淡出、新的從下面淡入），右下角的白線滑到新位置。
     自動輪播的節奏就是那條白線：它由左到右慢慢填滿（CSS 動畫，長度是停留的秒數），填滿就換下一支。
     這些時候先停住（白線也停）：正在滑、滑鼠停在主打區上、鍵盤焦點在裡面、主打區捲出畫面、切到別的分頁、註冊視窗開著。
     使用者要求減少動態時不自動換，換的時候也不滑、直接換。只有一支影片時不輪播。 */
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  // 直播的底圖拿不到時（Cloudflare 還沒有這一場的畫面）：不顯示破圖，留主打區原本的深色底
  $$('.hero--live .hero__img').forEach((im) => im.addEventListener('error', () => { im.removeAttribute('src'); im.classList.add('is-blank'); }));
  // 動畫輪播的文字：片名有 logo 就放 logo；沒有才寫字（.nfo 的片名，或「未命名影片」），絕不拿檔名代替
  // 真實影片照 Infuse 的排法：片名（logo）→ 第幾季第幾集與集名 → 片長與畫質 → 播放鍵
  function featuredHtml(i) {
    const v = featured[i], s = SITE.seriesById(v.series);
    const name = SITE.nameOf(v);
    const title = v.logo
      ? `<h1 class="hero__title hero__title--logo"><img class="hero__logo" src="${esc(v.logo)}" alt="${esc(name)}"></h1>`
      : `<h1 class="hero__title">${esc(name).replace('，', '，<br>').replace('：', '：<br>')}</h1>`;
    const ep = v.live ? [SITE.epLabel(v), v.epTitle].filter(Boolean).map(esc).join('　') : '';
    return `
      ${!v.live && s ? `<div class="hero__kicker">${esc(s.name)} · 第 ${v.ep} 集</div>` : ''}
      ${title}
      ${ep ? `<div class="hero__ep">${ep}</div>` : ''}
      <div class="hero__meta" id="hero-meta">${heroMeta(v)}</div>
      <a class="btn btn--primary" href="watch.html?v=${v.id}" data-watch="${v.id}">${ICON('play')}<span data-guest>註冊後觀看</span><span data-member>開始觀看</span></a>`;
  }
  // 直播輪播的文字：紅點與「直播中 · 主播暱稱」→ 節目名稱 → 觀看人數（Cloudflare 有給才寫）→ 進入直播
  function liveHtml(i) {
    const s = streams[i];
    return `
      <div class="hero__kicker hero__kicker--live"><i class="live-dot"></i>直播中${s.host ? ' · ' + esc(s.host) : ''}</div>
      <h1 class="hero__title">${esc(liveName(s))}</h1>
      ${s.viewers != null ? `<div class="hero__meta">${Number(s.viewers)} 人正在觀看</div>` : ''}
      <a class="btn btn--primary" href="live.html?id=${encodeURIComponent(s.id)}" data-live="${esc(s.id)}">${ICON('play')}<span data-guest>註冊後觀看</span><span data-member>進入直播</span></a>`;
  }

  // 一個輪播。heroEl：那一塊（.hero）；N：裡面有幾項；renderText(i)：第 i 項的文字（HTML）。
  // 首頁有兩種輪播，用的是同一套：直播輪播（有直播在播時）與主打影片的輪播（沒有直播在播時）。同一時間只顯示其中一個。
  // 各自記自己的位置、速度與暫停的原因。回傳 at()：現在是第幾項
  function carousel(heroEl, N, renderText) {
    const heroText = $('.hero__text', heroEl), heroImgs = $$('.hero__img', heroEl), heroDots = $$('.hero__dot', heroEl), heroDotsEl = $('.hero__dots', heroEl);
    const wrap = (i) => ((i % N) + N) % N;
    let heroAt = -1;
    // 「現在是第幾支」：短線、白線的位置、文字。fade：文字要不要交替（第一次顯示不用）
    // 文字的交替分兩段：舊的往上淡出（textOut）→ 換內容 → 新的從下面淡入（textIn）。
    // 淡出那一段播完之後會停在「透明」的狀態（不然換內容之前會閃回來），所以淡入一開始就要把它撤掉；
    // 不撤的話，淡入播完之後它還壓在上面，文字會出現一下又消失。
    let textOut = null, textIn = null;
    function showHero(i, fade) {
      if (i === heroAt) return;
      heroAt = i;
      heroImgs.forEach((im, n) => im.classList.toggle('is-on', n === i));
      heroDots.forEach((d, n) => d.setAttribute('aria-selected', n === i ? 'true' : 'false'));
      heroDotsEl.style.setProperty('--i', i);
      // 前一次的交替還沒播完：兩段都撤掉，從現在的樣子重新開始
      if (textOut) { textOut.onfinish = null; textOut.cancel(); textOut = null; }
      if (textIn) { textIn.cancel(); textIn = null; }
      if (!fade || still.matches || !heroText.animate) { heroText.innerHTML = renderText(i); return; }
      const out = textOut = heroText.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '0 -8px' }], { duration: 120, easing: 'ease', fill: 'forwards' });
      out.onfinish = () => {
        heroText.innerHTML = renderText(heroAt);
        textIn = heroText.animate([{ opacity: 0, translate: '0 12px' }, { opacity: 1, translate: '0 0' }], { duration: 400, easing: 'cubic-bezier(.2, .8, .2, 1)' });
        out.cancel();   // 淡入已經接手（從透明開始），淡出那一段可以撤了
        if (textOut === out) textOut = null;
      };
    }

    // 圖片的位置。pos 是「現在在第幾支」，可以有小數（滑到一半）；每張圖放在離 pos 最近的那一側，所以頭尾相接
    let pos = 0, vel = 0, goal = 0, raf = 0, last = 0;
    function place() {
      heroImgs.forEach((im, n) => {
        let d = (n - pos) % N;
        if (d > N / 2) d -= N; else if (d <= -N / 2) d += N;
        im.style.translate = (d * 100).toFixed(3) + '% 0';
        im.style.visibility = Math.abs(d) < 1 ? '' : 'hidden';
      });
    }
    // 彈簧：從目前的位置與速度滑向 goal，不會彈過頭（臨界阻尼，約 0.45 秒到位）
    const W0 = 14;
    function tick(t) {
      const dt = Math.min(0.032, (t - last) / 1000 || 0.016);
      last = t;
      vel += (-W0 * W0 * (pos - goal) - 2 * W0 * vel) * dt;
      pos += vel * dt;
      if (Math.abs(pos - goal) < 0.0004 && Math.abs(vel) < 0.004) { pos = goal = wrap(goal); vel = 0; raf = 0; place(); return; }
      place();
      raf = requestAnimationFrame(tick);
    }
    // 滑到第 to 支（to 可以超出範圍，例如最後一支的下一支）。v：出發時的速度（每秒幾支）
    function slideTo(to, v) {
      goal = to;
      showHero(wrap(to), true);
      restartFill();
      if (still.matches) { cancelAnimationFrame(raf); raf = 0; pos = goal = wrap(to); vel = 0; place(); return; }
      vel = v || 0;
      if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); }
    }
    // 手指（或滾輪）開始帶著圖片走：彈簧先停，從目前的位置接手
    function grab() { cancelAnimationFrame(raf); raf = 0; vel = 0; }

    const autoHero = SITE.hero.auto && N > 1 && !still.matches;
    // 白線重新從頭填
    function restartFill() {
      if (!autoHero) return;
      heroDotsEl.classList.remove('is-auto');
      void heroDotsEl.offsetWidth;
      heroDotsEl.classList.add('is-auto');
    }
    // 換到第 i 支：走比較近的那個方向
    function goHero(i) {
      i = wrap(i);
      if (i === heroAt && !raf) return;
      const base = Math.round(pos);
      let d = (i - wrap(base)) % N;
      if (d > N / 2) d -= N; else if (d < -N / 2) d += N;
      slideTo(base + d, vel);
    }
    heroDots.forEach((d) => d.addEventListener('click', () => goHero(+d.dataset.i)));
    if (N) { showHero(0, false); place(); }
    const why = new Set();   // 現在因為哪些原因停住
    const pause = (key, on) => { if (on) why.add(key); else why.delete(key); heroDotsEl.classList.toggle('is-paused', why.size > 0); };
    if (autoHero) {
      heroDotsEl.style.setProperty('--secs', SITE.hero.secs);
      heroDotsEl.addEventListener('animationend', (e) => { if (e.animationName === 'hero-fill') slideTo(Math.round(pos) + 1, 0); });
      heroEl.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') pause('hover', true); });
      heroEl.addEventListener('pointerleave', () => pause('hover', false));
      heroEl.addEventListener('focusin', () => pause('focus', true));
      heroEl.addEventListener('focusout', () => pause('focus', false));
      document.addEventListener('visibilitychange', () => pause('hidden', document.hidden));
      new IntersectionObserver(([en]) => pause('away', !en.isIntersecting), { threshold: 0.35 }).observe(heroEl);
      new MutationObserver(() => pause('modal', !!$('#auth-modal'))).observe($('#modal-root'), { childList: true });
      restartFill();
    }
    if (N > 1) {
      const width = () => heroEl.clientWidth || 1;
      // 放開之後要停在哪一支：照放開時的速度往前推一點（輕輕一甩也會過去）；
      // 推算出來離原位超過 15% 個畫面就換到那一側的下一支，不到就回原位。一次最多換一支
      const land = (from, v) => { const d = pos + v * 0.18 - from; return Math.abs(d) > 0.15 ? from + Math.sign(d) : from; };

      /* 滾輪、觸控板：左右滾才是輪播；上下滾照常捲頁面。
         圖片跟著滾動量走；滾超過四分之一個畫面就直接換過去，沒超過、停下來時滑回最近的那一支。
         觸控板放開手指後還會繼續送出一串慣性的滾動：已經決定換哪一支之後，那一串不再理會；
         滾動量又明顯變大，才算新的一次滑動。 */
      let acc = 0, from = 0, rolling = false, locked = false, idle = 0, lastAbs = 0, lockedAt = 0;
      const endWheel = () => {
        if (rolling && !locked) slideTo(land(from, 0), 0);
        rolling = locked = false; acc = 0; lastAbs = 0;
        pause('wheel', false);
      };
      heroEl.addEventListener('wheel', (e) => {
        const dx = e.deltaMode === 1 ? e.deltaX * 16 : e.deltaX;
        if (Math.abs(dx) <= Math.abs(e.deltaY)) return;
        e.preventDefault();
        clearTimeout(idle);
        idle = setTimeout(endWheel, 110);
        const abs = Math.abs(dx);
        if (locked && abs > lastAbs * 1.6 + 6 && performance.now() - lockedAt > 260) { locked = false; rolling = false; acc = 0; }
        lastAbs = abs;
        if (locked) return;
        if (!rolling) { rolling = true; grab(); from = Math.round(pos); pause('wheel', true); }
        acc += dx;
        if (still.matches) {   // 減少動態：不跟手，滾到一定的量就直接換
          if (Math.abs(acc) > 60) { locked = true; lockedAt = performance.now(); slideTo(from + Math.sign(acc), 0); }
          return;
        }
        pos = from + acc / width();
        place();
        if (Math.abs(acc) > width() * 0.25) { locked = true; lockedAt = performance.now(); slideTo(from + Math.sign(acc), Math.max(-6, Math.min(6, dx / width() / 0.016))); }
      }, { passive: false });

      /* 觸控螢幕：左右拖。先看出是左右還是上下（移動超過 10px 才決定），上下就放手讓頁面捲。
         拖的時候圖片貼著手指；放開時帶著手指的速度滑到最近（或被甩過去）的那一支。 */
      let sx = 0, sy = 0, dragging = false, down = false, pid = 0, moved = false;
      const track = [];   // 最近幾次移動的位置與時間，放開時用來算速度
      heroEl.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse') return;
        down = true; dragging = false; moved = false; pid = e.pointerId; sx = e.clientX; sy = e.clientY; track.length = 0;
      });
      heroEl.addEventListener('pointermove', (e) => {
        if (!down || e.pointerId !== pid) return;
        const dx = e.clientX - sx, dy = e.clientY - sy;
        if (!dragging) {
          if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
          if (Math.abs(dx) <= Math.abs(dy)) { down = false; return; }
          dragging = moved = true; grab(); from = pos; sx = e.clientX; pause('drag', true);
          try { heroEl.setPointerCapture(pid); } catch (err) { /* 抓不到也沒關係，只是手指滑出主打區時不再跟 */ }
          return;
        }
        pos = from - (e.clientX - sx) / width();
        track.push({ x: e.clientX, t: e.timeStamp });
        if (track.length > 5) track.shift();
        place();
      });
      const drop = (e) => {
        if (!down || e.pointerId !== pid) return;
        down = false;
        if (!dragging) return;
        dragging = false;
        pause('drag', false);
        const a = track[0], b = track[track.length - 1];
        const v = a && b && b.t > a.t && e.timeStamp - b.t < 80 ? -((b.x - a.x) / width()) / ((b.t - a.t) / 1000) : 0;
        slideTo(land(Math.round(from), v), Math.max(-8, Math.min(8, v)));
      };
      heroEl.addEventListener('pointerup', drop);
      heroEl.addEventListener('pointercancel', drop);
      // 拖完放開的那一下不算點擊（不然會順便按到「開始觀看」）
      heroEl.addEventListener('click', (e) => { if (moved) { moved = false; e.preventDefault(); e.stopPropagation(); } }, true);
    }
    return { at: () => heroAt };
  }
  if (streams.length) carousel($('.hero--live'), streams.length, liveHtml);
  const hero = carousel($('#hero-text').closest('.hero'), showFeatured ? featured.length : 0, featuredHtml);   // 有直播在播時這一塊不顯示，裡面是空的

  /* ---------- 找片列與標籤面板 ---------- */
  const videosSec = $('#videos'), find = $('#find'), panel = $('#find-panel'), toggle = $('#find-toggle'), input = $('#find-input');
  const pickedEl = $('#find-picked'), noTag = $('#find-none');
  const sortToggle = $('#sort-toggle'), sortMenu = $('#sort-menu'), sortLabel = $('#sort-label');
  const works = $('#works');
  const grid = $('#grid'), shelf = $('#shelf'), shortsSec = $('#shorts'), empty = $('#empty');
  const title = $('#lib-title'), note = $('#lib-note'), clear = $('#lib-clear');
  let spy = 'top';
  let onScreen = new Set(); // 目前畫面上有哪些影片（用來判斷哪些是「新出現的」）

  /*
   * 面板有三種狀態：
   *   null      關著（平常都是這樣，找片列只佔一行）
   *   'browse'  按「標籤」打開：會一直開著，可以連續選好幾個
   *   'type'    打字時自動打開：只列出名稱相符的標籤，選了一個就自動收起來
   * 面板的出現與消失用樣式的過渡處理（從找片列下緣滑出來），隨時可以打斷。
   */
  let panelMode = null;
  const lift = () => videosSec.classList.toggle('is-finding', !!panelMode || sortMenu.classList.contains('is-open'));

  function setPanel(mode, jump) {
    if (mode && (!tagRows.length || !show('tags'))) mode = null;   // 沒有任何標籤、或管理端關掉了標籤時，面板不用打開
    const wasOpen = !!panelMode;
    panelMode = mode;
    find.classList.toggle('is-open', !!mode);
    toggle.setAttribute('aria-expanded', mode ? 'true' : 'false');
    lift();
    // 剛打開時，如果面板有一部分在畫面下方看不到，就把「影片」區帶到畫面上方
    if (mode && !wasOpen && panel.getBoundingClientRect().bottom > innerHeight - 16) videosSec.scrollIntoView({ block: 'start', behavior: jump || 'smooth' });
  }

  function setSort(open) {
    sortMenu.classList.toggle('is-open', open);
    sortToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    lift();
  }

  /* 面板裡的標籤跟著搜尋框的字即時篩選：只留下名稱裡有這些字的。回傳還剩幾個。 */
  function filterPanel() {
    const q = state.q.toLowerCase();
    let left = 0;
    $$('.tags__row', panel).forEach((row) => {
      let n = 0;
      $$('.tag', row).forEach((b) => { const hit = !q || b.dataset.tag.toLowerCase().includes(q); b.hidden = !hit; if (hit) n += 1; });
      row.hidden = !n;
      left += n;
    });
    noTag.hidden = left > 0;
    return left;
  }

  function markNav() {
    $$('[data-nav]').forEach((a) => a.classList.toggle('is-on', state.series === 'all' && !state.work && a.dataset.nav === spy));
    // 打開了某一部作品時，亮的是分支裡的那部作品，不是上面的分類
    $$('[data-series]').forEach((a) => a.classList.toggle('is-on', a.dataset.series === state.series && !state.work));
    $$('#side [data-work]').forEach((a) => a.classList.toggle('is-on', a.dataset.work === state.work && a.dataset.in === state.series));
    Shell.setBranch(state.series !== 'all' ? state.series : null); // 選中的分類展開它的作品分支，其餘收起；側欄的選取底色滑到新的項目
  }

  /*
   * 標籤的規則：
   *   同一組裡選了多個 → 符合其中一個就算（例如 海邊 或 山上）
   *   不同組之間       → 每一組都要符合（例如 地點是海邊，而且 時段是清晨）
   * skipGroup：計算「這個標籤還有沒有影片」時，先不看它自己那一組。
   */
  function fitsTags(v, skipGroup) {
    const need = {};
    state.tags.forEach((t) => { const g = groupOf[t]; if (g !== skipGroup) (need[g] = need[g] || []).push(t); });
    return Object.values(need).every((list) => list.some((t) => v.tags.includes(t)));
  }

  // 一部作品裡各集的順序：季、集由小到大
  const epOrder = (a, b) => (a.season == null ? 1e9 : a.season) - (b.season == null ? 1e9 : b.season) || (a.ep == null ? 1e9 : a.ep) - (b.ep == null ? 1e9 : b.ep) || a.date.localeCompare(b.date);
  const byName = (a, b) => SITE.nameOf(a).localeCompare(SITE.nameOf(b), 'zh-Hant') || epOrder(a, b);
  const seriesName = (v) => (SITE.seriesById(v.series) || {}).name || '';
  // inWork：正在某一部作品裡面。這時「最新上架、按名稱、按系列」都照集數排（各集的片名一樣、通常也是同時上架）
  function order(inWork) {
    if (inWork && !['short', 'long', 'random'].includes(state.sort)) return epOrder;
    if (state.sort === 'name') return byName;
    // 按系列：有系列的排前面，照系列名稱，同一個系列裡照季、集；沒有系列的排後面，照名稱
    if (state.sort === 'series') return (a, b) => (a.series ? 0 : 1) - (b.series ? 0 : 1) || seriesName(a).localeCompare(seriesName(b), 'zh-Hant') || byName(a, b);
    if (state.sort === 'short') return (a, b) => a.secs - b.secs || newest(a, b);
    if (state.sort === 'long') return (a, b) => b.secs - a.secs || newest(a, b);
    if (state.sort === 'random') return (a, b) => state.dice[a.id] - state.dice[b.id];
    return (a, b) => pinFirst(a, b) || newest(a, b);
  }
  const pickedTags = () => SITE.tagGroups.flatMap((g) => g.tags.filter((t) => state.tags.has(t))); // 照分組的順序排

  /*
   * 畫面不要跳
   * 篩選之後影片變少，頁面會變短。如果短到「目前捲到的位置」已經不存在，瀏覽器會自動把畫面往回拉，
   * 找片列和標籤面板就會在滑鼠底下跳走，下一下就點錯標籤。
   * 做法：在頁尾上方墊一塊「剛好夠高」的空白（index.html 裡的 #hold），讓畫面留在原地；
   * 使用者往回捲、用不到的時候再把它收掉，所以不會多出一大段可以捲的空白。
   */
  const hold = $('#hold');
  let holdH = 0;
  let land = null; // 這次更新完要把哪個區塊帶到畫面上方：{ to: 區塊, keep: 頁面不夠高時要不要墊高到剛好到得了 }
  const setHold = (h) => { holdH = Math.max(0, Math.ceil(h)); hold.style.height = holdH + 'px'; };
  const contentHeight = () => document.documentElement.scrollHeight - hold.offsetHeight; // 不含空白的頁面高度
  function holdScroll(y) {            // y：要保住的捲動位置
    hold.style.height = '200vh';      // 先墊得很高再量，量的過程中畫面才不會被瀏覽器拉走
    setHold(y + window.innerHeight - contentHeight());
  }
  function settle(y) {                // 每次重畫完呼叫。y：重畫之前捲到的位置
    if (!hold) return;
    holdScroll(y);
    if (!land) return;
    const { to, keep, at } = land;
    land = null;
    // 這個區塊的上緣要落在距離畫面上緣多少的位置：有指定就照指定的，沒有就用整頁共用的間距
    const pad = at !== undefined ? at : (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0);
    const target = Math.max(0, Math.round(to.getBoundingClientRect().top + window.scrollY - pad));
    if (keep) holdScroll(Math.max(y, target));
    window.scrollTo({ top: target, behavior: 'instant' });
    holdScroll(window.scrollY);
  }
  const trimHold = () => {            // 往回捲或視窗變高時，把用不到的空白收掉（只會變小，不會變大）
    if (!holdH) return;
    const need = window.scrollY + window.innerHeight - contentHeight();
    if (need < holdH) setHold(need);
  };
  if (hold) { window.addEventListener('scroll', trimHold, { passive: true }); window.addEventListener('resize', trimHold); }

  /*
   * 找片列固定在畫面上方
   * 「固定」本身是樣式表做的（home.css 裡 .find 的 position: sticky）。這裡只負責判斷現在是不是已經固定住了，
   * 固定住時在 .find 掛上 is-stuck：後面墊上底色，側欄收合時標題往右讓出按鈕的位置。
   * 判斷方式：「影片」區的上緣已經捲到固定位置或更上面。剛好落在固定位置時也算，兩種狀態看起來才會一樣。
   */
  let stickAt = parseFloat(getComputedStyle(find).top) || 0; // 固定在距離上緣多少的位置（桌面 40，手機是負的）
  let stuck = null;
  function markStuck() {
    const now = videosSec.getBoundingClientRect().top <= stickAt + 0.5;
    if (now === stuck) return;
    stuck = now;
    find.classList.toggle('is-stuck', now);
  }
  window.addEventListener('scroll', markStuck, { passive: true });
  window.addEventListener('resize', () => { stickAt = parseFloat(getComputedStyle(find).top) || 0; markStuck(); });

  /* moving：true 代表這次是包在形變過渡裡（卡片會自己移動）；false 代表立刻更新（新卡片用淡入） */
  function render(moving) {
    const scrollWas = window.scrollY;
    const q = state.q.toLowerCase();
    const s = state.series !== 'all' ? SITE.shelfById(state.series) : null;
    const w = state.work ? SITE.seriesById(state.work) : null;   // 打開的作品
    const base = (v) => (w ? SITE.workOf(v) === w.id : (!s || SITE.shelfOf(v) === s.id)) && (!q || (v.title + ' ' + (v.epTitle || '') + ' ' + ((SITE.seriesById(v.series) || {}).name || '') + ' ' + v.tags.join(' ')).toLowerCase().includes(q));
    const pool = SITE.videos.filter(base);                       // 先看系列與關鍵字
    const hits = pool.filter((v) => fitsTags(v)).sort(order(!!w));  // 再套上標籤，最後排序
    // 沒有打開作品時：同一部作品的各集收成一張海報卡（順序跟著它排最前面的那一集），其餘的影片照舊一支一張
    // 有總封面的單支電影（不屬於任何作品、橫式的）也排進海報區，用直式卡片（FR-052）；順序照它在清單裡的位置，和作品卡片穿插
    const folders = [], loose = [], posters = [];
    hits.forEach((v) => {
      const sid = w ? null : SITE.workOf(v);
      if (sid) { if (!folders.includes(sid)) { folders.push(sid); posters.push({ sid }); } }
      else if (!w && v.poster && v.orient !== 'v') posters.push({ v });
      else loose.push(v);
    });
    const wide = loose.filter((v) => v.orient === 'h'), tall = loose.filter((v) => v.orient === 'v');
    const picked = pickedTags();

    title.textContent = w ? w.name : s ? s.name : SITE.labels.videos;
    note.textContent = q || s || w || picked.length ? `共 ${hits.length} 支` : '';
    clear.hidden = !(q || s || w || picked.length);

    // 已選的標籤：變成搜尋框裡的小方塊，點一下就移除。每個小方塊有自己的形變名字，標籤才能「飛」進來
    pickedEl.innerHTML = picked.map((t) => `<button class="token" data-untag="${esc(t)}" style="view-transition-name:tk-${tagId[t]}" aria-label="移除標籤「${esc(t)}」">${esc(t)}${ICON('x')}</button>`).join('');

    // 面板裡：選中的亮起來；再選下去就沒有影片的，先變淡、不能點，避免點了卻什麼都沒有
    $$('.tag', panel).forEach((b) => {
      const t = b.dataset.tag, on = state.tags.has(t);
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      b.disabled = !on && !pool.some((v) => v.tags.includes(t) && fitsTags(v, groupOf[t]));
    });

    // 排序按鈕上的字、選單裡的勾
    sortLabel.textContent = SORTS.find((x) => x.id === state.sort).name;
    $$('[data-sort]', sortMenu).forEach((b) => { const on = b.dataset.sort === state.sort; b.classList.toggle('is-on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); });

    const fresh = (v) => !moving && !onScreen.has(v.id);
    works.innerHTML = posters.map((p) => (p.sid ? workCard(p.sid, { fresh: !moving && !onScreen.has('w-' + p.sid) }) : movieCard(p.v, { fresh: fresh(p.v) }))).join('');
    const cards = wide.map((v) => card(v, { fresh: fresh(v), ep: !!w }));
    // 贊助卡片（母版-FR-007）：只在完整的清單裡出現（沒有搜尋、標籤、分類、打開的作品），排在橫式影片的第 4 格。
    // 前面至少要有 3 支影片才放，才是「混在格子裡」；搜尋或篩選的結果裡不放
    const sponsor = !q && !s && !w && !picked.length && wide.length >= 3 && window.Spots ? Spots.card('home-feed', { fresh: !moving && !onScreen.has('sp') }) : '';
    if (sponsor) cards.splice(3, 0, sponsor);
    grid.innerHTML = cards.join('');
    shelf.innerHTML = tall.map((v) => card(v, { fresh: fresh(v), ep: !!w })).join('');
    onScreen = new Set(loose.map((v) => v.id).concat(posters.map((p) => (p.sid ? 'w-' + p.sid : p.v.id)), sponsor ? ['sp'] : []));
    shelf.scrollLeft = 0;
    shortsSec.hidden = !tall.length || !show('shorts');
    empty.hidden = hits.length > 0;
    if (!SITE.liveError) empty.textContent = s && !w && !q && !picked.length ? `「${s.name}」還沒有影片。` : '找不到符合的影片。';
    updateShelfNav();
    markNav();
    settle(scrollWas);
    markStuck();
  }

  /* 把一次「點一下造成的變化」包成形變過渡：影片會移到新位置 */
  /*
   * 找片列固定在上方、而且已經往下捲了一段的時候，改變篩選或排序：
   * 結果整批換掉了，停在原本捲到的地方沒有意義（可能只剩一片空白），所以把「影片」區帶回最前面，從第一支開始看。
   * 帶回去的位置就是找片列固定的位置，所以找片列本身不會動，手指或滑鼠底下的東西不會跑掉。
   */
  const backToTop = () => {
    if (!land && videosSec.getBoundingClientRect().top < stickAt - 0.5) land = { to: videosSec, keep: true, at: stickAt };
  };
  const change = (fn, opts) => morph(() => { fn(); backToTop(); render(true); filterPanel(); }, opts);

  /* 選或取消一個標籤。from：被點的那顆標籤；選取時它會「飛」進搜尋框變成小方塊 */
  function pick(name, from) {
    const adding = !state.tags.has(name);
    const giveBack = adding ? lend(from, 'tk-' + tagId[name]) : () => {};
    // 面板開著時卡片有一部分被面板蓋住，所以卡片不各自移動、只交叉淡化（morph 會自己判斷），
    // 動的只有那顆標籤：它飛進搜尋框變成小方塊
    change(() => {
      giveBack();
      if (adding) state.tags.add(name); else state.tags.delete(name);
      if (state.q) { state.q = ''; Shell.setQuery(''); } // 這個標籤是打字找到的，選了之後把字清掉
      if (panelMode === 'type') { setPanel(null); input.focus({ preventScroll: true }); }
    });
  }

  function reset() {
    change(() => { state.series = 'all'; state.work = null; state.q = ''; state.tags.clear(); Shell.setQuery(''); });
  }

  /*
   * 直式短片的「往前／往後」按鈕
   * 短片排成一列，放不下的在右邊。用觸控板或手機可以直接滑，但用滑鼠滾輪沒辦法橫向捲動，
   * 所以內容比畫面寬時，在標題右邊出現兩顆按鈕；到頭或到尾時，那一顆會變淡不能按。
   */
  const shelfNav = $('#shelf-nav'), shelfPrev = $('#shelf-prev'), shelfNext = $('#shelf-next');
  function updateShelfNav() {
    const max = shelf.scrollWidth - shelf.clientWidth;
    shelfNav.hidden = max <= 4;
    shelfPrev.disabled = shelf.scrollLeft <= 4;
    shelfNext.disabled = shelf.scrollLeft >= max - 4;
    shelf.classList.toggle('is-scrolled', shelf.scrollLeft > 4);
  }
  function stepShelf(dir) {
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    shelf.scrollBy({ left: dir * Math.max(200, shelf.clientWidth * 0.8), behavior: calm ? 'auto' : 'smooth' });
  }
  shelfPrev.addEventListener('click', () => stepShelf(-1));
  shelfNext.addEventListener('click', () => stepShelf(1));
  shelf.addEventListener('scroll', () => requestAnimationFrame(updateShelfNav), { passive: true });
  new ResizeObserver(updateShelfNav).observe(shelf);

  /* ---------- 點擊 ---------- */
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (panelMode && !t.closest('#find')) setPanel(null);                                  // 點找片列以外的地方，面板收起來
    if (sortMenu.classList.contains('is-open') && !t.closest('.find__sort')) setSort(false); // 排序選單也是

    const tag = t.closest('.tag');
    if (tag) { pick(tag.dataset.tag, tag); return; }
    const untag = t.closest('[data-untag]');
    if (untag) { pick(untag.dataset.untag); return; }

    const sortItem = t.closest('[data-sort]');
    if (sortItem) {
      const id = sortItem.dataset.sort;
      setSort(false);
      if (id === state.sort && id !== 'random') return;
      change(() => {
        state.sort = id;
        if (id === 'random') SITE.videos.forEach((v) => { state.dice[v.id] = Math.random(); }); // 每點一次重新抽一批
      });
      return;
    }
    if (t.closest('#sort-toggle')) { if (panelMode) setPanel(null); setSort(!sortMenu.classList.contains('is-open')); return; }

    if (t.closest('#find-toggle')) {
      setSort(false);
      setPanel(panelMode === 'browse' ? null : 'browse');
      filterPanel();
      if (panelMode && matchMedia('(hover: hover)').matches) input.focus({ preventScroll: true }); // 打開後可以直接打字找標籤（手機不自動跳出鍵盤）
      return;
    }
    if (t.closest('.find__bar') && !t.closest('button, .menu')) { input.focus(); return; }

    const wk = SITE.grouped ? t.closest('[data-work]') : null;
    if (wk) { // 打開一部作品（點海報卡，或側欄分支裡的作品）：列出它的各集，側欄展開到它所在的分類
      e.preventDefault();
      const sid = wk.dataset.work, first = SITE.workVideos(sid)[0];
      change(() => {
        state.work = sid;
        state.series = wk.dataset.in || (first && SITE.shelfOf(first)) || 'all';
        land = { to: videosSec, keep: true, at: stuck ? stickAt : undefined };
      });
      return;
    }
    const s = t.closest('[data-series]');
    if (s) { // 換系列：影片移到新位置，同時把「影片」區帶到畫面上方（如果正開著某一部作品，回到這個分類的全部內容）
      e.preventDefault();
      // 已經固定住時（手機上標題已經捲走），落點用固定的位置，找片列才不會動；還沒固定時照一般的落點
      change(() => { state.series = s.dataset.series; state.work = null; land = { to: videosSec, keep: true, at: stuck ? stickAt : undefined }; });
      return;
    }
    const nav = t.closest('[data-nav]:not([data-nav="live"])');   // 側欄的「直播」是連到另一頁（直播的清單頁），照連結走，不在這裡處理
    if (nav && (state.series !== 'all' || state.work)) { // 離開系列與作品；搜尋與標籤保留
      e.preventDefault();
      const to = document.getElementById(nav.dataset.nav);
      change(() => { state.series = 'all'; state.work = null; if (to) land = { to, keep: false }; });
      return;
    }
    if (t.closest('#lib-clear')) reset();
  });

  /* ---------- 打字：影片即時篩選；同時列出名稱相符的標籤，方便直接點選 ---------- */
  function onQuery() {
    backToTop();
    render(false);
    const left = filterPanel();
    if (panelMode !== 'browse') setPanel(state.q && left ? 'type' : null);
  }
  document.addEventListener('search', (e) => { state.q = e.detail; onQuery(); });
  input.addEventListener('focus', () => { if (state.q && !panelMode) onQuery(); });

  /* ---------- 鍵盤 ----------
     搜尋框：↓ 進到標籤；框是空的時候按 Backspace，移除最後一個已選的標籤
     標籤面板：←→ 前後移動，↑↓ 換到上下一排最接近的標籤；在第一排按 ↑ 回到搜尋框
     Esc：收起面板或選單，回到搜尋框 */
  const liveTags = () => $$('.tag', panel).filter((b) => !b.disabled && shown(b));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!panelMode) { setPanel('browse'); filterPanel(); }
      const first = liveTags()[0];
      if (first) first.focus();
    } else if (e.key === 'Backspace' && !input.value && state.tags.size) {
      pick(pickedTags().pop());
    }
  });
  panel.addEventListener('keydown', (e) => {
    const tags = liveTags(), i = tags.indexOf(document.activeElement);
    if (i < 0 || !/^Arrow/.test(e.key)) return;
    e.preventDefault();
    if (e.key === 'ArrowRight') { (tags[i + 1] || tags[i]).focus(); return; }
    if (e.key === 'ArrowLeft') { if (i === 0) input.focus(); else tags[i - 1].focus(); return; }
    // 上下：找「另一排裡，水平位置最接近」的那一顆
    const here = tags[i].getBoundingClientRect(), down = e.key === 'ArrowDown';
    const rows = tags.map((b) => ({ b, r: b.getBoundingClientRect() })).filter((x) => (down ? x.r.top > here.top + 4 : x.r.top < here.top - 4));
    if (!rows.length) { if (!down) input.focus(); return; }
    const edge = down ? Math.min(...rows.map((x) => x.r.top)) : Math.max(...rows.map((x) => x.r.top));
    const mid = here.left + here.width / 2;
    rows.filter((x) => Math.abs(x.r.top - edge) < 4).sort((a, b) => Math.abs(a.r.left + a.r.width / 2 - mid) - Math.abs(b.r.left + b.r.width / 2 - mid))[0].b.focus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (sortMenu.classList.contains('is-open')) { setSort(false); sortToggle.focus(); }
    else if (panelMode) { setPanel(null); input.focus({ preventScroll: true }); }
  });

  /* ---------- 捲動時，側欄標出目前所在的區塊 ----------
     捲到最上面是「首頁」，捲到最底是最後一個區塊；其餘時候，取頂端已經越過畫面 40% 高的最後一個區塊。
     頁面很短、捲不太動時，點「影片」會捲到最底，光標也就跟著移到「影片」。 */
  function spyNow() {
    const ids = ['top', 'videos', 'shorts'].filter((id) => { const el = document.getElementById(id); return el && el.getClientRects().length; });
    if (!ids.length) return spy;
    const max = document.documentElement.scrollHeight - innerHeight;
    if (scrollY <= 2) return ids[0];
    if (scrollY >= max - 2) return ids[ids.length - 1];
    const line = innerHeight * 0.4;
    return ids.filter((id) => document.getElementById(id).getBoundingClientRect().top <= line).pop() || ids[0];
  }
  let spyFrame = 0;
  function updateSpy() {
    spyFrame = 0;
    const now = spyNow();
    if (now !== spy) { spy = now; markNav(); }
  }
  const queueSpy = () => { if (!spyFrame) spyFrame = requestAnimationFrame(updateSpy); };
  addEventListener('scroll', queueSpy, { passive: true });
  addEventListener('resize', queueSpy);
  queueSpy();
  document.addEventListener('member:change', () => {
    // 登入、登出：「繼續觀看」換成這個人自己的進度（沒有看到一半的影片就整區收起來）
    const sec = $('#resume');
    if (sec) {
      const list = SITE.resume;
      sec.hidden = !list.length;
      $('#resume-grid').innerHTML = list.map((r) => card(SITE.byId(r.id), { at: r.at })).join('');
    }
    markNav();
  });

  /* ---------- 真實影片：沒有影片或讀不到時的說明；讀到片長與方向後更新畫面 ---------- */
  if (SITE.live && !SITE.videos.length) {
    empty.textContent = {
      auth: '後台連不上 PikPak：帳號或密碼不被接受。',
      folder: '在 PikPak 裡找不到指定的影片資料夾。',
      offline: '目前連不上 PikPak，請稍後再試。'
    }[SITE.liveError] || '影片資料夾裡還沒有影片。';
  }
  document.addEventListener('video:facts', (e) => {
    const { id, turned } = e.detail;
    const now = featured[hero.at()];
    if (now && now.id === id) { const m = $('#hero-meta'); if (m) m.textContent = heroMeta(now); }
    if (turned) morph(() => render(true));   // 發現是直式影片：移到「直式短片」那一區
  });

  if (state.q) Shell.setQuery(state.q);
  onScreen = new Set(SITE.videos.map((v) => v.id)); // 第一次顯示不算「新出現」，不用淡入
  render(false);
  filterPanel();
})();
