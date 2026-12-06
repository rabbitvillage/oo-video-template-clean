/*
 * 片庫資料（目前是示範資料）
 * ------------------------------------------------------------
 * 整個網站的畫面都從這份資料產生。之後接上真正的片源（例如 PikPak 網盤）時，
 * 只要把這裡換成「向後端要資料」，畫面的程式不用改。
 *
 * 每支影片只用到「不需要人工寫介紹」也拿得到的資訊：
 *   檔名當標題、資料夾當系列、片長、直式或橫式、解析度、檔案大小、上架日期。
 * 另外每支影片可以掛多個「標籤」，標籤依屬性分組（地點、時段、主題…），是觀眾找片的主要依據。
 */
(function () {
  const series = [
    { id: 'sea', name: '海邊日記', note: '沿著海岸線拍下的清晨與黃昏' },
    { id: 'far', name: '山與遠方', note: '往高處走、往遠處去的那些日子' },
    { id: 'city', name: '城市夜行', note: '天黑之後才醒過來的城市' },
    { id: 'home', name: '窗邊小事', note: '在家附近就能拍到的日常' }
  ];

  // img：影片的圖片（放在 site/media/，PNG、WebP、JPG 都可以）。首頁主打大圖和影片縮圖都用這一張。
  //      建議橫式 1920×1080、直式 1080×1920。要換圖：把新圖蓋掉同名檔案，或改這裡的檔名。
  // scene / seed：沒有填 img 的影片，用程式畫的示意圖當佔位（之後全部換成 img 就用不到了）
  // plot：說明文案（選填）。有寫才會出現在播放頁，超過三行會收成「更多」。示範資料只有 v04 寫了一段
  // src：影片的來源網址（選填）。示範資料都沒有，播放頁會顯示「尚未提供影片」；真實影片的 src 由後台提供（見最下面）
  const videos = [
    { id: 'v01', title: '清晨的漁港，一個人的散步', series: 'sea', ep: 3, img: 'media/v01.webp', scene: 'harbor', seed: 14, secs: 760, orient: 'h', res: '4K', fps: 60, size: '1.8 GB', date: '2026-11-10' },
    { id: 'v02', title: '淡水的夕陽只有 40 秒', series: 'sea', ep: 2, scene: 'sunset', seed: 21, secs: 40, orient: 'v', res: '4K', fps: 60, size: '168 MB', date: '2026-11-06' },
    { id: 'v03', title: '傍晚的海面，慢慢暗下來', series: 'sea', ep: 1, scene: 'sunset', seed: 3, secs: 372, orient: 'h', res: '4K', fps: 30, size: '820 MB', date: '2026-10-28' },
    { id: 'v04', title: '山上的雲海，等了三小時', series: 'far', ep: 4, img: 'media/v04.webp', scene: 'mountains', seed: 4, secs: 1085, orient: 'h', res: '4K', fps: 30, size: '2.4 GB', date: '2026-11-08',
      plot: '凌晨三點從登山口出發，走到觀景台的時候天還沒亮，山谷裡什麼都看不到。等到第三個小時，雲才從稜線後面慢慢湧上來，把整個山谷填滿。這支影片把那段等待縮成十八分鐘，保留了現場的風聲。後半段換到另一側的山脊，拍雲海退去之後露出來的村落與梯田，最後停在太陽完全升起的那一刻。' },
    { id: 'v05', title: '第一次看到下雪', series: 'far', ep: 3, img: 'media/v05.webp', scene: 'snow', seed: 12, secs: 556, orient: 'h', res: '1080p', fps: 60, size: '640 MB', date: '2026-11-03' },
    { id: 'v06', title: '森林裡的鳥叫聲', series: 'far', ep: 2, scene: 'forest', seed: 20, secs: 30, orient: 'v', res: '4K', fps: 30, size: '96 MB', date: '2026-10-30' },
    { id: 'v07', title: '老家屋頂上的夏天星空', series: 'far', ep: 1, scene: 'stars', seed: 9, secs: 372, orient: 'h', res: '4K', fps: 24, size: '910 MB', date: '2026-10-21' },
    { id: 'v08', title: '城市夜騎，一路綠燈', series: 'city', ep: 4, scene: 'city', seed: 31, secs: 504, orient: 'h', res: '4K', fps: 60, size: '1.3 GB', date: '2026-11-09' },
    { id: 'v09', title: '凌晨三點的便利商店', series: 'city', ep: 3, scene: 'city', seed: 18, secs: 45, orient: 'v', res: '1080p', fps: 30, size: '74 MB', date: '2026-11-05' },
    { id: 'v10', title: '雨聲與窗：30 分鐘白噪音', series: 'city', ep: 2, scene: 'rain', seed: 6, secs: 1800, orient: 'h', res: '4K', fps: 30, size: '3.1 GB', date: '2026-11-01' },
    { id: 'v11', title: '天台上的城市縮時', series: 'city', ep: 1, scene: 'city', seed: 5, secs: 200, orient: 'h', res: '4K', fps: 30, size: '540 MB', date: '2026-10-19' },
    { id: 'v12', title: '下雨天的咖啡店角落', series: 'home', ep: 6, scene: 'cafe', seed: 10, secs: 860, orient: 'h', res: '4K', fps: 30, size: '1.9 GB', date: '2026-11-07' },
    { id: 'v13', title: '窗邊的貓，看了一下午的夕陽', series: 'home', ep: 5, scene: 'cat', seed: 16, secs: 58, orient: 'v', res: '1080p', fps: 30, size: '88 MB', date: '2026-11-04' },
    { id: 'v14', title: '阿嬤的灶腳：一碗肉燥飯', series: 'home', ep: 4, scene: 'kitchen', seed: 15, secs: 465, orient: 'h', res: '4K', fps: 30, size: '1.1 GB', date: '2026-11-02' },
    { id: 'v15', title: '外婆家後面的那片花田', series: 'home', ep: 3, scene: 'field', seed: 13, secs: 288, orient: 'h', res: '4K', fps: 60, size: '760 MB', date: '2026-10-26' },
    { id: 'v16', title: '自己畫的 15 秒小動畫', series: 'home', ep: 2, scene: 'anime', seed: 17, secs: 15, orient: 'v', res: '1080p', fps: 24, size: '22 MB', date: '2026-10-24' },
    { id: 'v17', title: '沙漠露營的第一晚', series: 'far', ep: 5, scene: 'dunes', seed: 8, secs: 52, orient: 'v', res: '4K', fps: 60, size: '210 MB', date: '2026-11-11' },
    { id: 'v18', title: '挑戰一分鐘煎好荷包蛋', series: 'home', ep: 1, scene: 'kitchen', seed: 22, secs: 59, orient: 'v', res: '1080p', fps: 30, size: '92 MB', date: '2026-10-17' }
  ];

  /*
   * 標籤：依「屬性」分組。之後標籤再多，也只要往這裡加，首頁會自動照組別排好。
   *   - 要新增一種屬性，就多加一組。
   *   - keepOrder: true 代表這一組照這裡寫的順序排（例如時段有先後）；
   *     沒寫的話，影片數最多的標籤會排在前面。
   */
  const tagGroups = [
    { id: 'place', name: '地點', tags: ['海邊', '漁港', '山上', '森林', '沙漠', '城市', '街頭', '天台', '咖啡店', '便利商店', '鄉下', '老家', '家裡', '廚房'] },
    { id: 'time', name: '時段', keepOrder: true, tags: ['清晨', '白天', '黃昏', '夜晚', '深夜'] },
    { id: 'season', name: '季節', keepOrder: true, tags: ['春', '夏', '秋', '冬'] },
    { id: 'weather', name: '天氣', tags: ['晴天', '多雲', '下雨', '下雪', '起霧', '有風'] },
    { id: 'subject', name: '主題', tags: ['散步', '日出', '夕陽', '雲海', '星空', '海浪', '船', '鳥', '貓', '街景', '夜景', '燈光', '倒影', '剪影', '騎車', '料理', '咖啡', '花', '植物', '露營', '旅行', '日常', '家人', '手作', '動畫', '雨聲', '白噪音'] },
    { id: 'shot', name: '拍法', tags: ['手持', '定點', '縮時', '空拍', '第一人稱', '長鏡頭'] },
    { id: 'sound', name: '聲音', tags: ['環境音', '配樂', '有旁白'] }
  ];

  // 每支影片掛了哪些標籤（之後由後台或上傳時填寫）
  const tagsOf = {
    v01: ['海邊', '漁港', '清晨', '秋', '多雲', '散步', '日出', '船', '海浪', '鳥', '手持', '長鏡頭', '環境音'],
    v02: ['海邊', '黃昏', '夏', '晴天', '夕陽', '海浪', '剪影', '定點', '環境音'],
    v03: ['海邊', '黃昏', '秋', '多雲', '夕陽', '海浪', '倒影', '縮時', '定點', '配樂'],
    v04: ['山上', '清晨', '冬', '起霧', '雲海', '日出', '旅行', '縮時', '配樂'],
    v05: ['山上', '白天', '冬', '下雪', '旅行', '手持', '有旁白'],
    v06: ['森林', '白天', '春', '晴天', '鳥', '植物', '白噪音', '定點', '環境音'],
    v07: ['鄉下', '老家', '夜晚', '夏', '晴天', '星空', '夜景', '縮時', '長鏡頭', '環境音'],
    v08: ['城市', '街頭', '夜晚', '秋', '晴天', '騎車', '夜景', '街景', '燈光', '第一人稱', '環境音'],
    v09: ['城市', '便利商店', '深夜', '冬', '晴天', '街景', '夜景', '燈光', '日常', '手持', '環境音'],
    v10: ['城市', '夜晚', '春', '下雨', '雨聲', '白噪音', '燈光', '倒影', '定點', '長鏡頭', '環境音'],
    v11: ['城市', '天台', '夜晚', '夏', '多雲', '夜景', '街景', '燈光', '縮時', '配樂'],
    v12: ['城市', '咖啡店', '白天', '春', '下雨', '咖啡', '雨聲', '日常', '定點', '環境音'],
    v13: ['家裡', '黃昏', '秋', '晴天', '貓', '夕陽', '剪影', '日常', '定點', '環境音'],
    v14: ['家裡', '廚房', '老家', '白天', '冬', '料理', '家人', '日常', '手持', '有旁白'],
    v15: ['鄉下', '老家', '白天', '春', '晴天', '花', '植物', '家人', '空拍', '配樂'],
    v16: ['家裡', '動畫', '手作', '配樂'],
    v17: ['沙漠', '夜晚', '秋', '有風', '露營', '星空', '旅行', '手持', '有旁白'],
    v18: ['家裡', '廚房', '白天', '夏', '料理', '日常', '定點', '有旁白']
  };
  videos.forEach((v) => { v.tags = tagsOf[v.id] || []; });

  const byId = (id) => videos.find((v) => v.id === id);
  const seriesById = (id) => series.find((s) => s.id === id);

  /* 片長顯示：760 秒 → 12:40 */
  function clock(secs) {
    const s = Math.max(0, Math.round(secs));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(r).padStart(2, '0');
  }
  /* 總長度的白話寫法：4380 秒 → 1 小時 13 分 */
  function longTime(secs) {
    const m = Math.round(secs / 60);
    if (m < 1) return secs + ' 秒';
    return m >= 60 ? Math.floor(m / 60) + ' 小時 ' + (m % 60 ? (m % 60) + ' 分' : '') : m + ' 分鐘';
  }
  const day = (d) => d.replace(/-/g, '.');

  /*
   * 真實影片
   * 有後台時，api/catalog.js 會先放好 window.OO_CATALOG（PikPak 網路硬碟裡的影片清單）。
   * 這時整個片庫只有後台給的影片：上面的示範影片、系列、標籤全部不出現（使用者 2026-11-15 要求「只維持整站一部片」）。
   * 示範資料只在「沒有後台」時使用（這台電腦的 tools/serve.mjs，自動檢查用它）。
   * 每一支真實影片都標著 live: true。
   * 片名、季、集、介紹都來自放在影片旁邊的 .nfo；logo、橫幅、縮圖來自放在影片旁邊的圖片。
   * 影片的檔名不會出現在網站上：沒有 .nfo 時，片名是空的，畫面上用 logo 或「未命名影片」。
   * 片長、畫質、直式或橫式，等瀏覽器讀到影片後才補上。
   * .nfo 寫明是某部作品的一集時，那部作品就成為一個「系列」（側欄會列出來）；沒寫的都是「單支影片」。
   * src 是可以直接交給播放器的網址；logo、banner、img 是圖片網址，沒有就是 null。
   */
  const live = window.OO_CATALOG || null;
  const liveVideos = [];
  if (live) {
    series.length = 0;
    tagGroups.length = 0;
    videos.length = 0;
    // 管理端建立的系列（有代號）；.nfo 寫明是某部作品的一集、但沒有指定系列的，依作品名稱自動成為一個系列
    (live.series || []).forEach((s) => series.push({ id: s.id, name: s.name, note: s.note || '' }));
    const showIds = new Map(); // 作品名稱 → 系列代號
    (live.videos || []).forEach((v) => {
      let sid = v.series || null;
      if (!sid && v.kind === 'episode' && v.title) {
        if (!showIds.has(v.title)) {
          showIds.set(v.title, 'show' + showIds.size);
          series.push({ id: showIds.get(v.title), name: v.title, note: '' });
        }
        sid = showIds.get(v.title);
      }
      liveVideos.push({
        live: true, id: v.id, title: v.title || '', epTitle: v.epTitle || '', src: v.src, ext: v.ext, size: v.size, date: v.date,
        hls: !!v.hls,   // 一段一段播的影片（開了隱形水印的，FR-043）：網址是播放清單，播放頁要用另一種方式播
        series: sid, cat: v.category || null, season: v.season == null ? null : v.season, ep: v.episode == null ? null : v.episode,
        plot: v.plot || '', plotFrom: v.plotFrom || null, plotRef: v.plotRef || null, year: v.year || '', code: v.code || '', logo: v.logo || null, banner: v.banner || null, poster: v.poster || null, img: v.thumb || null,
        secs: v.secs || null, res: v.res || null, fps: null, orient: v.orient || 'h', tags: v.tags || [],
        // 字幕（FR-040）：每一個是 { src 網址, lang 語言, label 選單上的名字 }。沒有就是空的
        subs: Array.isArray(v.subs) ? v.subs.filter((x) => x && x.src) : [],
        // MKV 還沒查過內建字幕（FR-057）：播放頁打開時向後台問一次完整的字幕清單
        probe: !!v.probe
      });
    });
    videos.push(...liveVideos);
    // 管理端的標籤分組
    (live.tagGroups || []).forEach((g, i) => tagGroups.push({ id: 'live' + i, name: g.name, tags: g.tags.slice() }));
  }

  /*
   * 側欄的分組（首頁左側選單「首頁、影片」下面那一串，手機是影片區上面的一排按鈕）
   * 有後台時是管理端的「分類」（動畫、短片、電影、其他…，可以在管理端新增、改名、刪除），每支影片最多屬於一個；
   * 分類全部列出來，就算裡面還沒有影片。系列不放在側欄，只用在播放頁（第幾集、同系列各集）。
   * 沒有後台時（示範資料）沒有分類，沿用示範的系列。
   */
  const byCat = !!(live && live.categories);
  const shelves = byCat ? live.categories.map((c) => ({ id: c.id, name: c.name })) : series;
  const shelfOf = (v) => (v ? (byCat ? v.cat : v.series) : null);
  const shelfById = (id) => shelves.find((s) => s.id === id);

  /*
   * 側欄固定項目的名稱（FR-048）：管理端「分類、系列與標籤」頁可以改，沒改的用預設名稱。
   * custom 記著哪些是改過的（手機底部導覽的「短片」是預設名稱的縮寫，改過就照改的名稱）
   */
  const custom = (live && live.labels) || {};
  const labels = { top: '首頁', videos: '影片', shorts: '直式短片', live: '直播', group: byCat ? '分類' : '系列', ...custom, custom };

  /*
   * 作品（首頁把同一部作品的各集收成一張海報卡，像資料夾一樣；側欄的分類點開之後列出裡面的作品）
   * 一部作品就是一個系列（管理端建立的，或 .nfo 寫明的）。沒有系列的影片不屬於任何作品，照舊一支一張卡片。
   * 只有有後台、側欄用分類時才這樣收：示範資料的側欄本來就是系列清單，不再多收一層。
   */
  const grouped = byCat;
  const workOf = (v) => (grouped && v && v.series && seriesById(v.series) ? v.series : null);
  const workVideos = (sid) => videos.filter((v) => workOf(v) === sid);
  // 一個分組（分類）底下有哪些作品：照作品名稱排
  const worksIn = (shelfId) => (!grouped ? [] : series.filter((s) => videos.some((v) => v.series === s.id && shelfOf(v) === shelfId))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant')));

  // 畫面上要寫片名的地方都用這個：沒有片名時寫「未命名影片」，絕不拿檔名代替
  const nameOf = (v) => (v && v.title) || '未命名影片';
  // 第幾季第幾集：3 季 2 集 → 「第 3 季 · 第 2 集」；只有集數 → 「第 2 集」；都沒有 → 空的
  const epLabel = (v) => (v && v.ep != null ? (v.season != null ? `第 ${v.season} 季 · ` : '') + `第 ${v.ep} 集` : '');

  window.SITE = {
    name: 'OO影視站',           // 網站名稱（暫定，改這一行即可）
    tagline: '我們自己拍的影片，會員專屬',
    series, videos, tagGroups,
    live: !!live,                             // true 代表目前顯示的是真實影片
    liveError: live ? live.error || '' : '',  // 後台讀不到影片時的原因
    // 首頁主打：管理端排好的順序（沒排就用最新的 3 支）；沒有後台時是示範的三支
    featured: !live ? ['v04', 'v01', 'v05'] : live.featured && live.featured.length ? live.featured : liveVideos.slice(0, 3).map((v) => v.id),
    pinned: live && live.pinned ? live.pinned : [],                   // 置頂：「最新上架」排序時排在最前面
    // 播放熱度（FR-044）：看過的會員最多的在前（後台只給順序）。播放頁的「推薦影片」照這個排；沒有後台時是示範的順序
    hot: !live ? ['v07', 'v03', 'v11', 'v15'] : live.hot || [],
    sections: live && live.sections ? live.sections : {},             // 首頁各區塊要不要顯示（false = 不顯示）
    shelves, shelfOf, shelfById, shelfLabel: labels.group,   // 側欄的分組，見上面的說明
    labels,                                                            // 側欄固定項目的名稱，見上面的說明
    grouped, workOf, workVideos, worksIn,                              // 作品（海報卡與側欄的分支），見上面的說明
    // 首頁推薦輪播：要不要自動換下一支、每支停留幾秒（管理端的「版位」設定）。沒有後台時不自動換
    hero: live && live.hero ? live.hero : { auto: false, secs: 8 },
    // 真正的會員（後台有資料庫時）：auth 是 true，me 是目前登入的人（沒登入是 null），
    // progress 是他的觀看進度（影片代號 → 看到第幾秒、片長、是否看完），registration 是現在的註冊方式。
    // 沒有後台時 auth 是 false，會員是示範的（只存在瀏覽器裡）
    auth: !!(live && live.auth),
    me: (live && live.me) || null,
    progress: (live && live.progress) || {},
    registration: (live && live.registration) || 'open',
    // 正在播的直播（一個帳號一個直播）：每一項是 { id, title 節目名稱, host 主播暱稱, viewers 觀看人數或 null, poster 底圖網址或 null }。
    // 有後台時由後台給（它向 Cloudflare Stream 問有沒有在播，見 backend/streams.js）；沒有在播就是空的，首頁不出現直播輪播。
    // 沒有後台時（示範資料）沒有直播；自動檢查與截圖要用時，在頁面載入前先放好 window.OO_DEMO_STREAMS
    streams: (live ? live.streams : window.OO_DEMO_STREAMS) || [],
    // 廣告版位（母版-FR-007）：現在正在顯示的廣告，版位 → { item, img, phone, href, name, title }（見 js/spots.js、backend/spots.js）。
    // 有後台時由後台給；沒有後台時（示範資料）沒有廣告，自動檢查與截圖要用時，在頁面載入前先放好 window.OO_DEMO_SPOTS
    spots: (live ? live.spots : window.OO_DEMO_SPOTS) || {},
    // 側欄要不要有「直播」這一項：有後台的網站永遠都有（沒有人在播時也在，點進去是直播的清單頁）；
    // 沒有後台的示範資料沒有直播功能，所以沒有這一項（除非檢查時放了 OO_DEMO_STREAMS）
    liveMenu: !!live || Array.isArray(window.OO_DEMO_STREAMS),
    // 會員的「繼續觀看」：真正的會員用他自己的進度（看到一半、還沒看完的，最近看的在前）；示範會員用固定的三支
    get resume() {
      if (!live) return [{ id: 'v12', at: 0.64 }, { id: 'v08', at: 0.32 }, { id: 'v14', at: 0.88 }];
      if (!this.auth || !this.me) return [];
      return Object.entries(this.progress)
        .filter(([id, p]) => !p.done && p.at >= 5 && p.secs > 0 && byId(id))
        .sort((a, b) => (b[1].t || 0) - (a[1].t || 0)).slice(0, 8)
        .map(([id, p]) => ({ id, at: Math.min(1, p.at / p.secs) }));
    },
    byId, seriesById, clock, longTime, day, nameOf, epLabel
  };
})();
