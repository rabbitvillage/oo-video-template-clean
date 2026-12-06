/*
 * 共用外框：側欄、手機底部導覽、註冊／登入視窗、訪客與會員兩種狀態，以及全站共用的「形變過渡」
 * ------------------------------------------------------------
 * 注意：這裡的「會員」只是介面示範。
 *   - 按下註冊／登入後，只在這台瀏覽器記住一個暱稱，用來切換「訪客畫面／會員畫面」。
 *   - Email 與密碼不會被讀取、送出或儲存。
 *   之後接上真正的會員系統時，把 Member 這個物件換成呼叫後端即可。
 */
(function () {
  const { SITE, ICON, SCENES, Seg } = window;
  const root = document.documentElement;
  const page = document.body.dataset.page || 'home';
  const KEY = 'oo.member';
  const $ = (sel, el) => (el || document).querySelector(sel);
  const $$ = (sel, el) => [...(el || document).querySelectorAll(sel)];

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // 有填 img（site/media 裡的圖檔）就用圖檔；沒填的才用程式畫的示意圖
  const thumb = (v, grain) => v.img || SCENES.sceneURL(v.scene, v.seed, grain !== false);
  // 影片的圖，依序找：這一集的縮圖（v.img）→ 作品的橫幅 → 空白。
  // 真實影片的卡片不拿影片本身的畫面當圖：一張卡片就是一條通往 PikPak 的影片連線，影片一多，
  // 瀏覽器的連線被縮圖佔滿，真正要播的那支排不到，換頁也跟著卡。
  // cls：要加在圖上的類別（主打大圖、播放頁封面用）
  // frame：只有播放頁的封面傳 true。縮圖與橫幅都沒有時，才用影片的一格畫面（第 5 秒），整頁最多一條連線；
  //        真正的會員制下訪客拿不到影片內容，所以訪客不用
  const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  const pic = (v, cls, grain, frame) => {
    const c = cls ? ` class="${cls}"` : '', lazy = cls ? '' : ' loading="lazy" decoding="async"';
    const still = `<video${c} src="${esc(v.src)}#t=5" data-frame="${v.id}" muted playsinline preload="metadata" disablepictureinpicture disableremoteplayback tabindex="-1" aria-hidden="true"></video>`;
    if (!v.img && v.live) {
      // 一段一段播的影片（v.hls，開了隱形水印的，FR-043）網址是播放清單，抓不到一格畫面當封面，所以不用
      return frame && v.src && !v.hls && !v.banner && !(SITE.auth && !Member.get()) ? still : `<img${c} src="${esc(v.banner || BLANK)}" alt=""${lazy}>`;
    }
    return !v.img && v.src ? still : `<img${c} src="${thumb(v, grain)}" alt=""${lazy}>`;
  };
  // 卡片第二行：示範資料是「系列名稱 · 片長」；真實影片是「第幾季第幾集 · 片長」。都還不知道時，顯示日期。
  const facts = (v) => {
    const s = SITE.seriesById(v.series);
    const head = v.live ? SITE.epLabel(v) : (s ? s.name : '');
    return [head, v.secs ? SITE.clock(v.secs) : ''].filter(Boolean).join(' · ') || SITE.day(v.date);
  };
  const home = (hash, query) => (page === 'home' ? '#' + hash : 'index.html' + (query || '') + '#' + hash);
  const shown = (el) => !!el && el.isConnected && el.getClientRects().length > 0;
  let query = '';

  /* ----------------------------------------------------------
     形變過渡
     把「畫面要怎麼變」交給瀏覽器：它會記下變化前的畫面，套用變化，再把前後接起來。
     位置或大小有改變的東西會從舊的樣子移過去、變過去，而不是瞬間跳過去。
     瀏覽器不支援、或使用者要求減少動態時，就直接套用變化。
       flat：true 代表影片卡片不要各自移動（例如標籤面板還開著時，卡片會被它蓋住，交叉淡化就好）
       flag：這次過渡期間，暫時掛在 <html> 上的類別，讓樣式可以針對這一種變化調整
     ---------------------------------------------------------- */
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  // 重新整理時：片庫資料還沒到之前，頁面先畫出留位（index.html 裡的 .skel）。
  // 留位真的被看到過（OO_PAINTED，見 index.html 最上面），內容到了就淡入，不是突然跳出來；
  // 資料馬上就到、留位沒畫出來過的情況（例如從播放頁回來的換頁過渡）不淡入，直接就是完成的畫面。
  if (window.OO_PAINTED && !calm.matches) {
    root.classList.add('is-arriving');
    setTimeout(() => root.classList.remove('is-arriving'), 700);
  }
  const VT_FLAGS = ['vt-flat', 'vt-hero', 'vt-shift', 'vt-close']; // 所有會暫時掛上去的類別
  let vtSeq = 0;    // 第幾次過渡。使用者連續操作時，前一次還沒跑完就會開始下一次
  let vtNow = null; // 正在進行的那一次過渡
  function morph(change, opts) {
    const o = opts || {};
    if (!document.startViewTransition || calm.matches) { change(); return Promise.resolve(); }
    const flat = o.flat !== undefined ? o.flat : !!$('.find.is-open');
    const flags = [flat ? 'vt-flat' : '', o.flag || ''].filter(Boolean);
    const mine = ++vtSeq;
    // 換成「這一次」需要的類別（前一次如果還在跑，它的類別在這裡被換掉）
    VT_FLAGS.forEach((f) => root.classList.toggle(f, flags.includes(f)));
    // 收尾時只有「最後一次」可以清掉類別：前一次被打斷時也會跑到這裡，不能讓它把下一次的類別清掉
    const done = () => { if (mine !== vtSeq) return; vtNow = null; VT_FLAGS.forEach((f) => root.classList.remove(f)); };
    try {
      vtNow = document.startViewTransition(change);
      vtNow.ready.catch(() => {}); // 這一次還沒播完就被下一次取代時，瀏覽器會回報「被略過」；這是預期中的事，不當成錯誤
      return vtNow.finished.then(done, done);
    } catch (e) { done(); change(); return Promise.resolve(); }
  }

  /*
   * 過渡進行中也要能點
   * 過渡的那 0.4 秒內，整個畫面被瀏覽器拿去做動畫，這時的點擊會落在「整頁」上，而不是真正的按鈕：
   * 連點兩個標籤，第二下會沒反應，還會被當成「點了面板外面」把面板關掉。
   * 所以遇到這種點擊：立刻把動畫跳到結尾（畫面馬上恢復可以點），再把這一下轉交給游標底下真正的元素。
   * 回應使用者永遠比把動畫播完重要。
   */
  document.addEventListener('click', (e) => {
    if (!vtNow || e.target !== root || !e.isTrusted) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const x = e.clientX, y = e.clientY;
    vtNow.skipTransition();
    const pass = (tries) => {
      const el = document.elementFromPoint(x, y);
      // 用「送出一個點擊事件」而不是 el.click()：游標底下如果是圖示（SVG），它沒有 click() 可以呼叫
      if (el && el !== root) { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y })); return; }
      if (tries > 0) requestAnimationFrame(() => pass(tries - 1)); // 有些瀏覽器要等下一格畫面才恢復
    };
    pass(2);
  }, true);

  /*
   * 把形變用的名字「借」給某個元素，回傳一個歸還的函式。
   * 用法：變化前把名字借給「按下去的東西」，變化後名字回到「新出現的東西」上，
   *      瀏覽器就會把前者擴張、變形成後者（例如按鈕變成視窗、標籤飛進搜尋框）。
   */
  const lent = new WeakMap(); // 元素 → { orig: 借之前它原本的名字, n: 第幾次借 }
  function lend(el, name) {
    if (!shown(el)) return () => {};
    const st = lent.get(el) || { orig: el.style.viewTransitionName, n: 0 };
    const my = ++st.n;
    lent.set(el, st);
    el.style.viewTransitionName = name;
    // 同一個元素被連續借了兩次時（例如視窗還在縮回去，使用者又點了同一個按鈕），
    // 只有「最後一次借」的那一方可以歸還，而且一律還原成最初的名字
    return () => {
      const s = lent.get(el);
      if (!s || s.n !== my) return;
      el.style.viewTransitionName = s.orig;
      lent.delete(el);
    };
  }

  /* ---------- 會員狀態 ----------
     後台有資料庫時（SITE.auth）是真正的會員：登入狀態由後台的小餅乾決定，這裡只記「目前是誰」。
     沒有後台時是示範會員：只存在這台瀏覽器裡。 */
  let memory = SITE.auth ? SITE.me : null;
  const Member = {
    get() {
      if (SITE.auth) return memory;
      try { return JSON.parse(localStorage.getItem(KEY)) || memory; } catch (e) { return memory; }
    },
    set(m) {
      memory = m;
      if (SITE.auth) SITE.me = m;
      else try { localStorage.setItem(KEY, JSON.stringify(m)); } catch (e) { /* 無法寫入時只留在記憶體 */ }
      sync();
    },
    clear() {
      memory = null;
      if (SITE.auth) { SITE.me = null; SITE.progress = {}; }
      else try { localStorage.removeItem(KEY); } catch (e) { /* 同上 */ }
      sync();
    }
  };

  // 和後台說話（會員的註冊、登入、觀看進度）。失敗時丟出後台寫的原因；field 是出錯的那一欄
  async function api(method, path, body, keepalive) {
    let r;
    try {
      r = await fetch(path, { method, credentials: 'same-origin', keepalive: !!keepalive, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    } catch (e) { throw new Error('連不上網站，請檢查網路後再試。'); }
    let data = {};
    try { data = await r.json(); } catch (e) { /* 沒有內容 */ }
    if (!r.ok) throw Object.assign(new Error(data.error || '出了點問題，請再試一次。'), { field: data.field, status: r.status });
    return data;
  }

  function sync() {
    root.classList.toggle('is-member', !!Member.get());
    renderSide();
    renderDock();
    document.dispatchEvent(new CustomEvent('member:change'));
  }

  /* ---------- 影片卡片：一張圖、一行標題、一行說明 ----------
     每張卡片有自己的形變名字（c-影片編號），重新排列時瀏覽器才知道「這張是原本的哪一張」。
     opts.at：觀看進度（繼續觀看用）；opts.fresh：true 代表這張是新出現的，用淡入的方式出現。
     opts.vt：形變名字的開頭（沒給是 c，繼續觀看是 r）。播放頁的推薦影片用 rec，才不會和首頁的卡片同名、換頁時被配成一對 */
  function card(v, opts) {
    const o = opts || {};
    const left = o.at ? Math.max(1, Math.round(v.secs * (1 - o.at) / 60)) : 0;
    // 片名：有 logo 就把 logo 疊在圖的左下角、下面不再寫片名；沒有 logo 才寫字（.nfo 的片名，或「未命名影片」）。
    // 例外：這一集有自己的縮圖（v.img）時不疊 logo。縮圖是自己設計的構圖（上面常常已經有集數、標題），
    //       再疊一層 logo 和底部的暗色漸層會蓋住它；這時片名改用文字寫在圖的下面。
    //       o.ep：這張卡片是在「某一部作品裡面」列出來的一集。片名大家都一樣，所以改寫集名（沒有集名就寫第幾集），圖上也不疊 logo
    const name = o.ep ? (v.epTitle || SITE.epLabel(v) || SITE.nameOf(v)) : SITE.nameOf(v);
    const over = !!v.logo && !v.img && !o.ep;
    // 作品裡的一集、而且沒有集名：第一行已經寫了「第幾季第幾集」，第二行就只寫片長，不重複
    const bare = !!o.ep && !v.epTitle && !!SITE.epLabel(v);
    const logo = over ? `<img class="thumb__logo" src="${esc(v.logo)}" alt="" loading="lazy" decoding="async">` : '';
    return `<a class="card${o.fresh ? ' is-new' : ''}" href="watch.html?v=${v.id}" data-watch="${v.id}"${over ? ` aria-label="${esc(name)}"` : ''} style="view-transition-name:${o.vt || (o.at ? 'r' : 'c')}-${v.id}">
      <div class="thumb${over ? ' has-logo' : ''}">${pic(v)}${logo}${o.at ? `<span class="thumb__bar"><i style="width:${Math.round(o.at * 100)}%"></i></span>` : ''}</div>
      ${over ? '' : `<h3 class="card__title">${esc(name)}</h3>`}
      <p class="card__meta"${o.at || bare ? '' : ` data-facts="${v.id}"`}>${o.at ? `剩 ${left} 分鐘` : esc(bare ? (v.secs ? SITE.clock(v.secs) : SITE.day(v.date)) : facts(v))}</p>
    </a>`;
  }

  /* ---------- 單支電影的直式卡片（FR-052） ----------
     不屬於任何作品、但有總封面（poster）的影片，和作品卡片排在同一區，用直式的總封面，像動畫作品那樣。
     點下去直接到播放頁（它只有一支，沒有各集可以列）。形變名字和一般卡片相同（c-影片編號）：
     篩選、排序時它和其他卡片一起移動；換頁到播放頁時也和一般卡片一樣。 */
  function movieCard(v, opts) {
    const o = opts || {};
    return `<a class="card card--work card--movie${o.fresh ? ' is-new' : ''}" href="watch.html?v=${v.id}" data-watch="${v.id}" style="view-transition-name:c-${v.id}">
      <div class="thumb thumb--poster"><img src="${esc(v.poster)}" alt="" loading="lazy" decoding="async"></div>
      <h3 class="card__title">${esc(SITE.nameOf(v))}</h3>
      <p class="card__meta" data-facts="${v.id}">${esc(facts(v))}</p>
    </a>`;
  }

  /* ---------- 作品卡片：一部作品一張直式海報，像資料夾一樣收著它的各集 ----------
     圖：作品資料夾裡的海報（poster）；沒有海報就用橫幅裁成直式，再把 logo 疊在下方。
     下面兩行：作品名稱、「幾季 · 幾集」。點下去列出這部作品的各集（首頁的 home.js 負責）。 */
  function workCard(sid, opts) {
    const o = opts || {};
    const s = SITE.seriesById(sid), list = SITE.workVideos(sid);
    if (!s || !list.length) return '';
    const head = list.find((v) => v.poster) || list.find((v) => v.banner) || list[0];
    const logo = (list.find((v) => v.logo) || {}).logo;
    const seasons = new Set(list.map((v) => (v.season == null ? 1 : v.season))).size;
    const shelf = SITE.shelfOf(list[0]);
    const img = head.poster
      ? `<img src="${esc(head.poster)}" alt="" loading="lazy" decoding="async">`
      : `<img src="${esc(head.banner || BLANK)}" alt="" loading="lazy" decoding="async">${logo ? `<img class="thumb__logo" src="${esc(logo)}" alt="" loading="lazy" decoding="async">` : ''}`;
    return `<a class="card card--work${o.fresh ? ' is-new' : ''}" href="index.html?${shelf ? 'series=' + encodeURIComponent(shelf) + '&' : ''}work=${encodeURIComponent(sid)}#videos" data-work="${esc(sid)}" style="view-transition-name:w-${esc(sid)}">
      <div class="thumb thumb--poster${head.poster || !logo ? '' : ' has-logo'}">${img}</div>
      <h3 class="card__title">${esc(s.name)}</h3>
      <p class="card__meta">${seasons} 季 · ${list.length} 集</p>
    </a>`;
  }

  // 選單裡要不要有「直式短片」：片庫裡有直式影片、而且管理端沒有關掉這個區塊，才出現（不然點了沒有地方可去）
  const L = SITE.labels;   // 側欄固定項目的名稱（FR-048，管理端可以改）
  const hasShorts = () => !(SITE.sections && SITE.sections.shorts === false) && SITE.videos.some((v) => v.orient === 'v');

  /* ---------- 側欄：站名、三個區塊、分組（管理端的分類；示範資料是系列）、最下面是帳號 ----------
     程式裡 data-series、state.series 這些名字指的都是「側欄的分組」（SITE.shelves），不一定是系列 */
  function renderSide() {
    const el = $('#side');
    if (!el) return;
    const m = Member.get();
    el.innerHTML = `
      <a class="brand" href="index.html">${esc(SITE.name)}</a>
      <nav class="nav" aria-label="主選單">
        <span class="nav__ink"></span>
        <a class="nav__item" href="${home('top')}" data-nav="top">${ICON('home')}${esc(L.top)}</a>
        <a class="nav__item" href="${home('videos')}" data-nav="videos">${ICON('film')}${esc(L.videos)}</a>
        ${!hasShorts() ? '' : `<a class="nav__item" href="${home('shorts')}" data-nav="shorts">${ICON('phone')}${esc(L.shorts)}</a>`}
        ${SITE.shelves.length ? `<div class="nav__label">${esc(L.group)}</div>` : ''}
        ${/* 直播：永遠都在，排在所有分類的上面；點了到直播的清單頁（live.html），在那裡選要看哪一場。
             有直播正在播時右邊亮一個紅點（使用者 2026-11-17：「左側菜單要永久存在，讓人可以點進去選」） */
          SITE.liveMenu ? `<a class="nav__item" href="live.html" data-nav="live">${esc(L.live)}${SITE.streams.length ? '<i class="live-dot" role="img" aria-label="直播中"></i>' : ''}</a>` : ''}
        ${SITE.shelves.map((s) => {
          // 分類底下的作品：點了分類才展開（樹狀的分支），再點作品就只看那一部
          const works = SITE.worksIn(s.id);
          return `<a class="nav__item" href="${home('videos', '?series=' + s.id)}" data-series="${s.id}"${works.length ? ' aria-expanded="false"' : ''}>${esc(s.name)}</a>${!works.length ? '' : `
        <div class="nav__branch" data-branch="${s.id}"><div class="nav__twigs">${works.map((w) => `<a class="nav__item nav__item--twig" href="${home('videos', '?series=' + s.id + '&work=' + encodeURIComponent(w.id))}" data-work="${esc(w.id)}" data-in="${s.id}">${esc(w.name)}</a>`).join('')}</div></div>`}`;
        }).join('')}
      </nav>
      <div class="side__foot">
        ${m ? `<div class="menu" id="account-menu">${SITE.auth ? `<button class="nav__item" data-auth="password">${ICON('lock')}更改密碼</button>` : ''}<button class="nav__item" data-logout>${ICON('logout')}登出</button></div>
               <button class="nav__item" id="account" aria-haspopup="true" aria-expanded="false"><span class="avatar">${esc(m.name.slice(0, 1))}</span>${esc(m.name)}</button>`
            : `<button class="nav__item" data-auth="login">${ICON('user')}登入／註冊</button>`}
      </div>`;
    $$('[data-search]').forEach((i) => { i.value = query; });
  }

  /* 側欄的選取底色：找到目前選中的項目，把那塊底「滑」過去。第一次出現時直接就位，不滑。 */
  function placeInk() {
    const nav = $('#side .nav');
    if (!nav) return;
    const ink = $('.nav__ink', nav), on = $('.nav__item.is-on', nav);
    if (!on) { ink.style.setProperty('--on', 0); return; }
    const first = ink.style.getPropertyValue('--on') !== '1';
    if (first) ink.style.transition = 'none';
    ink.style.setProperty('--y', on.offsetTop + 'px');
    ink.style.height = on.offsetHeight + 'px';
    ink.style.setProperty('--on', 1);
    if (first) { void ink.offsetWidth; ink.style.transition = ''; }
  }

  /* 側欄的分支（分類底下的作品）：open 是要展開的那個分類（null 就全部收起）。
     展開、收起是用高度慢慢變的；這段時間底下的項目會跟著上下移動，所以選取底色每一格都重新對位，才不會落在舊的位置 */
  let inkFollow = 0;
  function setBranch(open) {
    let changed = false;
    $$('#side .nav__branch').forEach((b) => {
      const on = b.dataset.branch === open;
      if (b.classList.contains('is-open') !== on) changed = true;
      b.classList.toggle('is-open', on);
      const head = b.previousElementSibling;
      if (head) head.setAttribute('aria-expanded', on ? 'true' : 'false');
    });
    placeInk();
    if (!changed) return;
    const until = performance.now() + 520;
    cancelAnimationFrame(inkFollow);
    const step = () => {
      placeInk();
      if (performance.now() < until) { inkFollow = requestAnimationFrame(step); return; }
      reveal(open);
    };
    inkFollow = requestAnimationFrame(step);
  }
  /* 展開完成後（FR-057）：展開的作品超出選單下緣時，選單慢慢捲到看得到它們；作品太多放不下時，捲到分類那一項在最上面為止 */
  function reveal(open) {
    const nav = $('#side .nav'), b = open && $(`#side .nav__branch[data-branch="${open}"]`);
    if (!nav || !b || nav.scrollHeight <= nav.clientHeight) return;
    const head = b.previousElementSibling;
    const bottom = b.offsetTop + b.offsetHeight + 4, top = (head ? head.offsetTop : b.offsetTop) - 4;
    if (bottom <= nav.scrollTop + nav.clientHeight) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    nav.scrollTo({ top: Math.min(top, bottom - nav.clientHeight), behavior: reduce ? 'auto' : 'smooth' });
  }

  /* ---------- 手機底部導覽 ---------- */
  function renderDock() {
    const el = $('#dock');
    if (!el) return;
    el.innerHTML = `
      <a class="dock__item" href="${home('top')}" data-nav="top">${ICON('home')}${esc(L.top)}</a>
      <a class="dock__item" href="${home('videos')}" data-nav="videos">${ICON('film')}${esc(L.videos)}</a>
      ${!hasShorts() ? '' : `<a class="dock__item" href="${home('shorts')}" data-nav="shorts">${ICON('phone')}${esc(L.custom.shorts ? L.shorts : '短片')}</a>`}
      ${Member.get() ? `<button class="dock__item" data-logout>${ICON('logout')}登出</button>`
                     : `<button class="dock__item" data-auth="login">${ICON('user')}登入</button>`}`;
  }

  /* ---------- 提示訊息 ---------- */
  let toastTimer = 0;
  function toast(msg) {
    let t = $('#toast');
    if (t) t.remove();
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast panel';
    t.setAttribute('role', 'status');
    t.textContent = msg;
    document.body.appendChild(t);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.classList.add('is-out'); setTimeout(() => t.remove(), 220); }, 2400);
  }

  /* ---------- 會員選單（只有「登出」）：從帳號那一列長出來 ---------- */
  function toggleMenu(force) {
    const menu = $('#account-menu'), btn = $('#account');
    if (!menu || !btn) return;
    const open = force === undefined ? !menu.classList.contains('is-open') : force;
    menu.classList.toggle('is-open', open);
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  /* ---------- 註冊／登入視窗 ----------
     開啟：視窗從「按下去的那個東西」擴張出來。
     關閉：縮回原本那個東西；登入成功時，縮到側欄最下面的帳號那一列。 */
  const COPY = {
    register: { title: '註冊會員', lead: '註冊之後就能觀看全部影片。', cta: '建立帳號' },
    login: { title: '登入', lead: '歡迎回來。', cta: '登入' },
    password: { title: '更改密碼', lead: '改好之後，下次登入請用新的密碼。', cta: '更改密碼' }
  };
  // 視窗最下面的小字：示範模式的說明，或是目前註冊方式的說明
  const authNote = (mode) => (!SITE.auth ? '示範模式：輸入的內容不會被送出，也不會被儲存。'
    : mode !== 'register' ? ''
      : { approval: '註冊之後，要等管理員核准才能登入。', invite: '目前需要邀請碼才能註冊。', closed: '目前暫停註冊。已經有帳號的話，請直接登入。' }[SITE.registration] || '');
  let authTrigger = null, lastFocus = null;

  function setAuthMode(mode) {
    const modal = $('#auth-modal');
    if (!modal) return;
    const c = COPY[mode] || COPY.register;
    $('#auth-title', modal).textContent = c.title;
    $('.sheet__lead', modal).textContent = modal.dataset.reason === 'watch' && mode === 'register' ? '這支影片是會員專屬，註冊之後就能觀看。' : c.lead;
    const submit = $('button[type=submit]', modal);
    submit.textContent = c.cta;
    submit.disabled = SITE.auth && mode === 'register' && SITE.registration === 'closed';
    modal.dataset.mode = mode;
    $$('[data-only]', modal).forEach((f) => { f.hidden = !f.dataset.only.split(' ').includes(mode); });
    const note = $('.sheet__note', modal);
    note.textContent = authNote(mode);
    note.hidden = !note.textContent;
    setAuthError('');
  }

  // 視窗裡的錯誤訊息；field 是出錯的那一欄，游標移過去
  function setAuthError(msg, field) {
    const el = $('#auth-error');
    if (!el) return;
    el.textContent = msg;
    el.hidden = !msg;
    const input = field && $(`#auth-form [name="${field}"]`);
    if (input) { input.focus(); input.select(); }
  }

  function openAuth(mode, reason, trigger) {
    const host = $('#modal-root');
    if (!host || $('#auth-modal')) return;
    const login = mode === 'login';
    const real = SITE.auth;   // 真正的會員制：欄位讓瀏覽器記住密碼、新密碼要夠長
    lastFocus = document.activeElement;
    authTrigger = trigger || null;
    const giveBack = lend(authTrigger, 'sheet'); // 變化前：名字在按下去的東西上
    morph(() => {
      giveBack();                                // 變化後：名字回到視窗上
      host.innerHTML = `
      <div class="modal" id="auth-modal" data-reason="${reason || ''}">
        <div class="modal__dim" data-close></div>
        <div class="sheet panel" role="dialog" aria-modal="true" aria-labelledby="auth-title">
          <button class="sheet__x" data-close aria-label="關閉">${ICON('x')}</button>
          <h2 id="auth-title"></h2>
          <p class="sheet__lead"></p>
          <div class="seg" data-name="auth" role="tablist" aria-label="註冊或登入" data-only="register login">
            <span class="seg__blob"></span>
            <button class="seg__item${login ? '' : ' is-on'}" data-value="register" role="tab" type="button">註冊</button>
            <button class="seg__item${login ? ' is-on' : ''}" data-value="login" role="tab" type="button">登入</button>
          </div>
          <form id="auth-form" novalidate>
            <label class="field" data-only="register"><span>暱稱</span><input name="nick" maxlength="16" autocomplete="${real ? 'nickname' : 'off'}"></label>
            <label class="field" data-only="register login"><span>Email</span><input name="email" type="email" autocomplete="${real ? 'username' : 'off'}"></label>
            <label class="field" data-only="register login"><span>密碼${real ? '<i data-only="register">至少 8 個字</i>' : ''}</span><input name="pw" type="password" autocomplete="${real ? (login ? 'current-password' : 'new-password') : 'off'}"></label>
            ${real && SITE.registration === 'invite' ? '<label class="field" data-only="register"><span>邀請碼</span><input name="invite" maxlength="16" autocomplete="off" autocapitalize="characters"></label>' : ''}
            ${real ? `<label class="field" data-only="password"><span>目前的密碼</span><input name="old" type="password" autocomplete="current-password"></label>
            <label class="field" data-only="password"><span>新的密碼<i>至少 8 個字</i></span><input name="new" type="password" autocomplete="new-password"></label>` : ''}
            <p class="sheet__err" id="auth-error" role="alert" hidden></p>
            <button class="btn btn--primary btn--block" type="submit"></button>
          </form>
          <p class="sheet__note"></p>
        </div>
      </div>`;
      setAuthMode(mode === 'password' ? 'password' : login ? 'login' : 'register');
      Seg.init(host);
      const first = $('.field:not([hidden]) input', host);
      if (first) first.focus({ preventScroll: true });
    }, { flat: true });
  }

  /* opts.change：關閉的同時要一起發生的變化（例如登入成功）；opts.to：回傳視窗要縮回去的目標 */
  function closeAuth(opts) {
    const modal = $('#auth-modal');
    if (!modal) return;
    const o = opts || {};
    let giveBack = () => {};
    morph(() => {
      modal.remove();
      if (o.change) o.change();
      const target = [o.to && o.to(), authTrigger].find(shown);
      giveBack = lend(target, 'sheet');
      authTrigger = null;
    }, { flat: true, flag: 'vt-close' }).then(() => giveBack()); // vt-close：縮回去時的淡出節奏和展開時相反（見 glass.css）
    if (lastFocus && lastFocus.isConnected) lastFocus.focus({ preventScroll: true });
  }

  /* ---------- 事件 ---------- */
  // 前往播放頁時借出去的形變名字。從播放頁按「上一頁」回來時，瀏覽器可能直接拿出這一頁原本的畫面，
  // 這時要把名字還回去，否則下一次點別的影片會有兩個東西同名，過渡就不會播
  let leaving = null;
  addEventListener('pageshow', () => { if (leaving) { leaving(); leaving = null; } });

  document.addEventListener('click', (e) => {
    const t = e.target;
    const auth = t.closest('[data-auth]');
    if (auth) { e.preventDefault(); toggleMenu(false); openAuth(auth.dataset.auth, '', auth.closest('.menu') ? $('#account') : auth); return; }
    if (t.closest('[data-close]')) { closeAuth(); return; }

    // 進入直播：訪客不前往，註冊視窗從這顆按鈕擴張出來（和影片一樣）。
    // 會員照連結前往直播頁（live.html）；走之前把「播放區」的形變名字借給直播輪播的那張大圖，換頁時它會放大成直播頁的播放區
    const live = t.closest('[data-live]');
    if (live) {
      if (!Member.get()) { e.preventDefault(); openAuth('register', 'watch', live); return; }
      if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button)) {
        const im = live.closest('.hero') && $('.hero__img.is-on:not(.is-blank)', live.closest('.hero'));
        if (im) leaving = lend(im, 'player');
      }
      return;
    }

    const watch = t.closest('[data-watch]');
    if (watch) {
      // 訪客：不前往播放頁，註冊視窗從這張影片的圖（或這顆按鈕）擴張出來
      if (!Member.get()) { e.preventDefault(); openAuth('register', 'watch', $('.thumb', watch) || watch); return; }
      // 會員：照連結前往播放頁（watch.html）。走之前把「播放區」的形變名字借給這張影片的圖
      // （主打區的按鈕則是借給主打大圖），換頁時瀏覽器就會把這張圖放大成播放頁的播放區。
      // 按著 ⌘、Ctrl、Shift、Alt 或用中鍵是要開在新分頁，這一頁不會離開，所以不借
      if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button)) {
        // 首頁可能有兩個輪播（上面是直播）：只找這顆按鈕所在的那一個輪播裡的大圖
        leaving = lend($('.thumb', watch) || (watch.closest('.hero') && $('.hero__img.is-on', watch.closest('.hero'))) || null, 'player');
      }
      return;
    }

    if (t.closest('[data-logout]')) {
      toggleMenu(false);
      if (SITE.auth) api('POST', '/api/auth/logout').catch(() => {});   // 後台把登入狀態清掉；就算沒連上，這一頁也先登出
      morph(() => Member.clear());
      toast('已登出');
      return;
    }
    if (t.closest('#account')) { toggleMenu(); return; }
    if (!t.closest('.menu')) toggleMenu(false);
  });

  document.addEventListener('submit', async (e) => {
    if (e.target.id !== 'auth-form') return;
    e.preventDefault();
    const f = e.target.elements;
    if (!SITE.auth) {
      // 示範模式：只取暱稱；Email 與密碼完全不讀取
      const nick = (f.nick.value || '').trim() || '會員';
      closeAuth({ change: () => Member.set({ name: nick }), to: () => $('#account') });
      toast(`歡迎，${nick}`);
      return;
    }
    // 真正的會員：交給後台；等回應的時候按鈕先停用，失敗就把原因寫在視窗裡
    const mode = $('#auth-modal').dataset.mode, btn = $('button[type=submit]', e.target);
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      if (mode === 'password') {
        await api('POST', '/api/auth/password', { old: f.old.value, password: f.new.value });
        closeAuth();
        toast('密碼已更改');
        return;
      }
      const out = mode === 'login'
        ? await api('POST', '/api/auth/login', { email: f.email.value, password: f.pw.value })
        : await api('POST', '/api/auth/register', { email: f.email.value, name: f.nick.value, password: f.pw.value, invite: f.invite ? f.invite.value : '' });
      if (out.pending) { closeAuth(); toast('註冊好了，等管理員核准後就能登入'); return; }
      SITE.progress = out.progress || {};
      closeAuth({ change: () => Member.set(out.me), to: () => $('#account') });
      toast(`歡迎，${out.me.name}`);
    } catch (err) {
      btn.disabled = false;
      morph(() => setAuthError(err.message, err.field), { flat: true });   // 視窗長高，把原因顯示出來
    }
  });

  document.addEventListener('seg:change', (e) => {
    if (e.detail.name === 'auth') morph(() => setAuthMode(e.detail.value), { flat: true }); // 視窗的高度跟著變形
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeAuth(); toggleMenu(false); return; }
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey) {
      const box = $$('[data-search]').find(shown); // 按 / 直接跳到搜尋框
      if (box) { e.preventDefault(); box.focus(); }
    }
    if (e.key === 'Tab') { // 視窗開著時，Tab 只在視窗內循環
      const modal = $('#auth-modal');
      if (!modal) return;
      const f = $$('button, input', modal).filter(shown);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      else if (!modal.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    }
  });

  // 搜尋：首頁邊打邊篩選；其他頁按 Enter 回首頁搜尋
  document.addEventListener('input', (e) => {
    if (!e.target.matches('[data-search]')) return;
    query = e.target.value.trim();
    $$('[data-search]').forEach((i) => { if (i !== e.target) i.value = e.target.value; });
    document.dispatchEvent(new CustomEvent('search', { detail: query }));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches || !e.target.matches('[data-search]')) return;
    if (page !== 'home') location.href = 'index.html?q=' + encodeURIComponent(e.target.value.trim()) + '#videos';
  });

  /* ---------- 側欄的收合按鈕：狀態會記住；收合時內容「移過去」補滿，不是瞬間跳過去 ---------- */
  const toggle = $('#side-toggle');
  function setSide(open, save) {
    root.classList.toggle('side-off', !open);
    if (toggle) {
      const label = open ? '收合選單' : '展開選單';
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.setAttribute('aria-label', label);
      toggle.title = label;
    }
    if (save) {
      try { localStorage.setItem('oo.side', open ? 'on' : 'off'); } catch (e) { /* 無法寫入時，這次有效、下次不記得 */ }
    }
  }
  // 中等寬度（把視窗拉窄時）：側欄蓋在內容上面展開、收回，不改變版面，也不動「寬螢幕時要不要收合」的記憶
  const mid = matchMedia('(min-width: 601px) and (max-width: 900px)');
  function setDrawer(open) {
    root.classList.toggle('side-open', open);
    if (!toggle) return;
    const label = open ? '收合選單' : '展開選單';
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    if (open) requestAnimationFrame(placeInk);
  }
  if (toggle) {
    toggle.innerHTML = ICON('sidebar');
    // vt-shift：整個版面左右移動的變化。告訴樣式表「找片列裡的東西要整塊一起走」（見 home.css）
    toggle.addEventListener('click', () => {
      if (mid.matches) { setDrawer(!root.classList.contains('side-open')); return; }
      morph(() => setSide(root.classList.contains('side-off'), true), { flag: 'vt-shift' });
    });
    const fit = () => { if (mid.matches) setDrawer(false); else { root.classList.remove('side-open'); setSide(!root.classList.contains('side-off'), false); } };
    mid.addEventListener('change', fit);
    fit();
    // 展開時：點選單裡的連結、點旁邊的空白、按 Esc，都收回去
    document.addEventListener('click', (e) => {
      if (!root.classList.contains('side-open') || e.target.closest('#side-toggle')) return;
      if (!e.target.closest('#side') || e.target.closest('#side a')) setDrawer(false);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && root.classList.contains('side-open')) setDrawer(false); });
  }

  /* ---------- 真實影片：瀏覽器讀到影片後，補上片長、畫質、直式或橫式 ----------
     用影片畫面當縮圖時，瀏覽器會順便讀到這些資訊。補到資料上，再更新畫面上寫著這支影片的那一行。
     video:facts 事件讓各頁知道「這支影片的資訊更新了」；turned 代表直式、橫式的判斷改變了。 */
  document.addEventListener('loadedmetadata', (e) => {
    const el = e.target, id = el && el.dataset ? el.dataset.frame : '';
    const v = id ? SITE.byId(id) : null;
    if (!v) return;
    const was = v.orient;
    if (isFinite(el.duration) && el.duration > 0 && !v.secs) v.secs = Math.round(el.duration);
    if (el.videoWidth && el.videoHeight) {
      v.orient = el.videoHeight > el.videoWidth ? 'v' : 'h';
      const p = Math.min(el.videoWidth, el.videoHeight);
      if (!v.res) v.res = p >= 2160 ? '4K' : p >= 1440 ? '1440p' : p >= 1080 ? '1080p' : p >= 720 ? '720p' : p + 'p';
    }
    $$(`[data-facts="${id}"]`).forEach((p) => { p.textContent = facts(v); });
    if (v.orient !== was) {   // 直式、橫式的判斷變了：選單裡的「直式短片」跟著出現或消失；目前選中的項目照舊
      const on = $('#side .nav__item.is-on');
      const key = on && (on.dataset.nav ? '[data-nav="' + on.dataset.nav + '"]' : on.dataset.series ? '[data-series="' + on.dataset.series + '"]' : '');
      renderSide(); renderDock();
      if (key) $$(key).forEach((a) => a.classList.add('is-on'));
      placeInk();
    }
    document.dispatchEvent(new CustomEvent('video:facts', { detail: { id, turned: v.orient !== was } }));
  }, true);

  window.Shell = { Member, api, setSide, setBranch, card, workCard, movieCard, thumb, pic, facts, esc, toast, openAuth, morph, lend, placeInk, shown, setQuery(q) { query = q; $$('[data-search]').forEach((i) => { i.value = q; }); } };
  sync();
})();
