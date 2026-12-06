// 播放頁（watch.html）的檢查項目。由 tests/run.mjs 載入，和首頁的檢查一起跑：node tests/run.mjs
//
// 每一組可以寫：
//   path  要打開的頁面（沒寫就是首頁）
//   size  視窗大小（沒寫就是桌面）
//   init  搶在網頁自己的程式之前先執行的準備動作：先當成會員、先放一份片庫資料、先放觀看進度
//   then  第二段檢查。第一段（js）會換頁時用：第一段只負責做動作，換到新的一頁之後才執行這一段並回報結果
//
// 三種片庫資料：
//   DEMO  強制使用示範資料（就算連到有後台的伺服器也一樣）。示範資料的影片都屬於某個系列
//   LIVE  一支和真實影片同樣形狀、但旁邊沒有 .nfo 與圖片的假影片：沒有片名、系列、標籤，片長和畫質還不知道
//   SHOW  同一部作品的兩集，旁邊有 .nfo、logo 與橫幅：有片名、季、集、集名、介紹
// 假影片的來源是讀不到的網址，所以不會用到任何真實片源的流量；
// 「播放中」的狀態是直接設定給播放器的（見 fake），因為檢查用的瀏覽器不一定能解碼真實影片。
// 真的能不能播、能不能拖進度，要用有後台的伺服器（node tools/dev.mjs）在瀏覽器裡實際播一次。

const MEMBER = `try { localStorage.setItem('oo.member', JSON.stringify({ name: '測試' })); } catch (e) {}\n`;
const catalog = (data) => `Object.defineProperty(window, 'OO_CATALOG', { configurable: true, get: () => (${JSON.stringify(data)}), set() {} });\n`;
const DEMO = catalog(null);
const FAKE = { id: 'aaaaaaaaaaaa', title: '', ext: 'mp4', size: '194 MB', date: '2026-11-13', src: '/media/aaaaaaaaaaaa' };
const LIVE = catalog({ source: 'test', videos: [FAKE] });
const PLOT = '這是一段用來檢查的介紹文字。'.repeat(12);
const EP1 = { id: 'cccccccccccc', kind: 'episode', title: '示範作品', epTitle: '開場', season: 1, episode: 1, plot: PLOT, logo: 'media/favicon.svg', banner: 'media/v04.webp', ext: 'mp4', size: '100 MB', date: '2026-11-12', src: '/media/cccccccccccc' };
const EP2 = { id: 'bbbbbbbbbbbb', kind: 'episode', title: '示範作品', epTitle: '第一次見面', season: 1, episode: 2, plot: PLOT, logo: 'media/favicon.svg', banner: 'media/v04.webp', ext: 'mp4', size: '120 MB', date: '2026-11-13', src: '/media/bbbbbbbbbbbb' };
const SHOW = catalog({ source: 'test', videos: [EP2, EP1] });
// 同一部作品，但第 1 集有自己的縮圖（使用者放在影片旁邊的「影片檔名_Thumbnail.webp」，後台給的欄位叫 thumb）；第 2 集沒有
const EP1T = { ...EP1, thumb: 'media/v05.webp' };
const SHOW_T = catalog({ source: 'test', videos: [EP2, EP1T] });
// 兩個 .ass 字幕（FR-040）。網址讀不到，不會真的下載
const SUBS = [{ src: '/sub/ffffffffffff', lang: 'zh-Hant', label: '繁體中文' }, { src: '/sub/eeeeeeeeeeee', lang: 'ja', label: '日文' }];
const SEEN_HALF = `try { localStorage.setItem('oo.watch', JSON.stringify({ ${FAKE.id}: { at: 754, secs: 1420, done: false, t: 1 } })); } catch (e) {}\n`;

// 推薦影片（FR-044）：和正式站同樣的組成——四部作品（各有幾集）加一支單支影片，全部在同一個分類。
// hot 是後台給的熱門順序：作品丙的第 2 集最熱門，其次是單支影片；作品甲、乙、丁沒有人看過
const REC = (wi, e) => ({ id: `${'rstu'[wi]}rec${String(e).padStart(8, '0')}`, kind: 'episode', series: 'rs' + wi, category: 'c1', title: ['作品甲', '作品乙', '作品丙', '作品丁'][wi], season: 1, episode: e, banner: 'media/v04.webp', ext: 'mp4', size: '400 MB', date: '2026-11-1' + e, src: '/media/none', secs: 1420, orient: 'h' });
const REC_SINGLE = { id: 'vrec00000001', kind: null, series: null, category: 'c1', title: '一支單獨的影片', banner: 'media/v05.webp', ext: 'mp4', size: '520 MB', date: '2026-11-18', src: '/media/none', secs: 260, orient: 'h' };
const REC_VIDEOS = [[0, 6], [1, 4], [2, 5], [3, 3]].flatMap(([wi, n]) => Array.from({ length: n }, (_, i) => REC(wi, i + 1))).concat(REC_SINGLE);
const RECS = catalog({ source: 'test', videos: REC_VIDEOS, categories: [{ id: 'c1', name: '動畫' }], series: [0, 1, 2, 3].map((i) => ({ id: 'rs' + i, name: ['作品甲', '作品乙', '作品丙', '作品丁'][i] })), hot: [REC(2, 2).id, REC_SINGLE.id] });
// 作品乙看到第 3 集的一半（第 1、2 集看完了）：推薦作品乙時要推第 3 集
const REC_SEEN = `try { localStorage.setItem('oo.watch', JSON.stringify({ ${REC(1, 1).id}: { at: 1420, secs: 1420, done: true, t: 1 }, ${REC(1, 2).id}: { at: 1420, secs: 1420, done: true, t: 2 }, ${REC(1, 3).id}: { at: 600, secs: 1420, done: false, t: 3 } })); } catch (e) {}\n`;
// 推薦區的小工具：每張卡片是哪一支、哪一部作品；看得到的（最後一排排不滿時會收起來）
const R = `
const recCards = () => $$('#recs .card');
const recIds = () => recCards().map((c) => c.dataset.watch);
const workOfId = (id) => SITE.workOf(SITE.byId(id)) || id;
const seen = () => recCards().filter((c) => c.getClientRects().length).length;
const rowsOk = () => { const tops = recCards().filter((c) => c.getClientRects().length).map((c) => Math.round(c.getBoundingClientRect().top)); const per = {}; tops.forEach((y) => { per[y] = (per[y] || 0) + 1; }); return Object.values(per); };
`;

// 播放頁各組共用的小工具（接在 run.mjs 的共用工具後面）
const W = `
const ready = async () => { for (let i = 0; i < 40 && !customElements.get('video-skin'); i++) await wait(250); await wait(400); };
const skin = () => $('video-skin').shadowRoot;
const css = (el, p) => getComputedStyle(el).getPropertyValue(p);
const main = () => ({ state: $('#main-play').dataset.state, text: $('#main-play-text').textContent, at: $('#main-play').style.getPropertyValue('--at'), on: $('#main-play').classList.contains('has-progress') });
const saved = (id) => (JSON.parse(localStorage.getItem('oo.watch') || '{}')[id] || {});
const fake = (vid, st) => { for (const k in st) Object.defineProperty(vid, k, { configurable: true, get: () => st[k], set() {} }); };
const fire = (vid, ...types) => types.forEach((x) => vid.dispatchEvent(new Event(x)));
const L = (s) => Math.round($(s).getBoundingClientRect().left);
`;

// 三支影片、兩個分類、開著自動輪播（每 5 秒）的片庫：檢查首頁的推薦輪播與側欄的分類
const H = (id, title, category) => ({ id, title, category, kind: null, ext: 'mp4', size: '100 MB', date: '2026-11-15', src: '/media/' + id, banner: 'media/v04.webp', thumb: 'media/v05.webp' });
const HA = H('111111111111', '第一支', 'c1'), HB = H('222222222222', '第二支', 'c1'), HC = H('333333333333', '第三支', null);
const CAROUSEL = catalog({ source: 'test', videos: [HA, HB, HC], categories: [{ id: 'c1', name: '動畫' }, { id: 'c2', name: '電影' }], featured: [HA.id, HB.id, HC.id], hero: { auto: true, secs: 5 } });

// 一部作品（兩季共三集，屬於「動畫」）加兩支單支影片：檢查首頁的作品海報卡、側欄的作品分支、按名稱與按系列排序
const WK = (id, season, episode, epTitle, date) => ({ id, kind: 'episode', series: 's1', category: 'c1', title: '作品甲', epTitle, season, episode, ext: 'mp4', size: '100 MB', date, src: '/media/' + id, banner: 'media/v04.webp', logo: 'media/favicon.svg', thumb: 'media/v05.webp', secs: 600 });
const W1 = WK('aaaaaaaaaa01', 1, 1, '開場', '2026-11-10'), W2 = WK('aaaaaaaaaa02', 1, 2, '', '2026-11-12'), W3 = WK('aaaaaaaaaa03', 2, 1, '新的一季', '2026-11-11');
const SA = { id: 'bbbbbbbbbb01', kind: null, category: 'c1', title: '丙片', ext: 'mp4', size: '100 MB', date: '2026-11-13', src: '/media/bbbbbbbbbb01', banner: 'media/v04.webp', secs: 900 };
const SB = { id: 'bbbbbbbbbb02', kind: null, category: null, title: '乙片', ext: 'mp4', size: '100 MB', date: '2026-11-14', src: '/media/bbbbbbbbbb02', banner: 'media/v04.webp', secs: 300 };
const WORKS = catalog({ source: 'test', videos: [SB, SA, W2, W3, W1], categories: [{ id: 'c1', name: '動畫' }, { id: 'c2', name: '電影' }], series: [{ id: 's1', name: '作品甲' }], featured: [SB.id], hero: { auto: false, secs: 8 } });
// 同一份片庫，再加兩支有總封面（poster）的單支影片（FR-052）：一支橫式的電影（排進海報區，用直式卡片），一支直式短片（照舊在直式短片區）
const SM = { id: 'dddddddddd01', kind: null, category: 'c2', title: '丁電影', ext: 'mp4', size: '2 GB', date: '2026-11-15', src: '/media/dddddddddd01', banner: 'media/v04.webp', poster: 'media/v01.webp', secs: 6000, orient: 'h' };
const SV = { id: 'dddddddddd02', kind: null, category: 'c1', title: '戊短片', ext: 'mp4', size: '20 MB', date: '2026-11-09', src: '/media/dddddddddd02', poster: 'media/v02.webp', thumb: 'media/v05.webp', secs: 40, orient: 'v' };
const MOVIES = catalog({ source: 'test', videos: [SM, SB, SA, W2, W3, W1, SV], categories: [{ id: 'c1', name: '動畫' }, { id: 'c2', name: '電影' }], series: [{ id: 's1', name: '作品甲' }], featured: [SB.id], hero: { auto: false, secs: 8 } });

// 和 CAROUSEL 同樣的三支影片與兩個分類（不開自動輪播），再加上「正在播的直播」（一個帳號一個）：
// 檢查首頁最上面的直播輪播與側欄的「直播」。三場各測一種情況：有節目名稱有人數有底圖、都沒有、底圖的網址拿不到
const ST = (id, title, host, viewers, poster) => ({ id, title, host, viewers, poster });
const STREAMS3 = [ST('l000000000a', '甲的節目', '主播甲', 312, 'media/v01.webp'), ST('l000000000b', '', '主播乙', null, null), ST('l000000000c', '丙的節目', '主播丙', 5, 'media/no-such-picture.webp')];
// 會員拿到的清單多一個播放用的網址（src）。這裡給的是讀不到的網址，不會連到 Cloudflare、不會用到觀看分鐘數
const STREAMS_SRC = STREAMS3.map((s) => ({ ...s, src: '/media/no-such-live.m3u8' }));
const NO_HLS = `HTMLMediaElement.prototype.canPlayType = () => '';\n`;   // 假裝這個瀏覽器「內建」不能播直播的格式（例如 Firefox）
// 一份讀得到、格式正確的播放清單（直接寫在網址裡，不連網）：hls.js 讀得進去；裡面指到的畫質清單不存在，要按了播放才會去抓
const M3U8 = 'data:application/vnd.apple.mpegurl,' + encodeURIComponent('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2"\nhttp://localhost:9/no-such-level.m3u8\n');
const STREAMS_M3U8 = STREAMS3.map((s) => ({ ...s, src: M3U8 }));
// 直播頁的資訊區（FR-035）：第一場什麼都有（節目介紹、主播的自我介紹、加入的年月、12 分鐘前開播）；另外兩場照舊什麼都沒填
const STREAMS_INFO = STREAMS_SRC.map((s, i) => (i ? s : { ...s, about: '冬至特別節目。\n邊吃湯圓邊聊這一季的新番。', bio: '平常放動畫，也放自己剪的短片。', joined: '2026-11', since: new Date(Date.now() - 12 * 60000 - 5000).toISOString() }));
const NO_MSE = `for (const k of ['MediaSource', 'ManagedMediaSource']) Object.defineProperty(window, k, { value: undefined, configurable: true });\n`;   // 再假裝連 hls.js 需要的功能都沒有
// 假的聊天室連線：檢查時由這裡扮演後台。window.__chat 是每一次開的連線（重新連線會多一個），
// 每個連線的 sent 是頁面送出去的內容；用 push(資料) 假裝後台送東西進來
const CHAT = `window.__chat = []; window.OO_CHAT_SOCKET = (url) => {
  const s = { url, sent: [], readyState: 0, send(d) { this.sent.push(d); }, close() { this.readyState = 3; if (this.onclose) this.onclose({ code: 1000 }); },
    push(data) { this.onmessage({ data: typeof data === 'string' ? data : JSON.stringify(data) }); } };
  window.__chat.push(s);
  setTimeout(() => { s.readyState = 1; if (s.onopen) s.onopen({}); }, 0);
  return s;
};\n`;
const WITH_LIVE = (streams) => catalog({ source: 'test', videos: [HA, HB, HC], categories: [{ id: 'c1', name: '動畫' }, { id: 'c2', name: '電影' }], featured: [HA.id, HB.id, HC.id], hero: { auto: false, secs: 8 }, streams });

// 給 run.mjs 的「首頁：推薦輪播用滾輪與觸控滑動」用（要用真的滾輪與手指，寫在 run.mjs）
export const HERO_PAGE = { path: 'index.html', init: CAROUSEL + MEMBER };
// 給 run.mjs 的「播放頁：鍵盤與劇院模式」用（那一組要用真的鍵盤，寫在 run.mjs）
export const KEYS_PAGE = { path: 'watch.html?v=' + FAKE.id, init: LIVE + MEMBER };

export const WATCH_CASES = [
  { name: '播放頁：推薦影片（和正式站同樣組成的資料，側欄開著）', path: 'watch.html?v=' + REC(0, 1).id, size: { width: 1442, height: 900 }, init: RECS + MEMBER + REC_SEEN, js: W + R + `
    await wait(800);
    const ids = recIds();
    t('最下面有「推薦影片」，在檔案資訊的下面', $('#recs .sec__head h2').textContent === '推薦影片' && $('#file').compareDocumentPosition($('#recs')) === Node.DOCUMENT_POSITION_FOLLOWING, $('#recs') && $('#recs').textContent.slice(0, 20));
    t('不推這支影片所在的作品（上面已經有「同系列各集」）', ids.every((id) => workOfId(id) !== 'rs0'), ids.map(workOfId));
    t('其他三部作品與單支影片都在，一部作品只有一張', ids.length === 4 && new Set(ids.map(workOfId)).size === 4, ids);
    t('最熱門的排最前面：作品丙（推它的第 1 集，沒看過的作品從頭看），其次是單支影片', ids[0] === '${REC(2, 1).id}' && ids[1] === '${REC_SINGLE.id}', ids);
    t('作品乙看到第 3 集的一半：推第 3 集', ids.includes('${REC(1, 3).id}') && !ids.includes('${REC(1, 1).id}'), ids);
    t('一排放得下三張：只放三張，最後一排排不滿的那張先收起來', seen() === 3 && rowsOk().join() === '3', { seen: seen(), rows: rowsOk() });
    t('卡片和首頁同一種（圖、片名、一行說明），點下去前往那支影片', recCards().every((c) => c.querySelector('.thumb') && c.getAttribute('href') === 'watch.html?v=' + c.dataset.watch), recCards().map((c) => c.getAttribute('href')));
    const names = $$('[style*="view-transition-name"]').map((el) => el.style.viewTransitionName).filter(Boolean);
    t('形變名字沒有重複（重複的話換頁過渡會整個失效）', names.length === new Set(names).size, names.filter((n, i) => names.indexOf(n) !== i));
    t('推薦卡片的形變名字用 rec- 開頭，不和首頁的卡片（c-）同名', recCards().every((c) => c.style.viewTransitionName === 'rec-' + c.dataset.watch), recCards().map((c) => c.style.viewTransitionName));
    return out;` },
  { name: '播放頁：推薦影片（側欄收起來、一排放得下更多張）', path: 'watch.html?v=' + REC(0, 1).id, size: { width: 1442, height: 900 }, init: "try { localStorage.setItem('oo.side', 'off'); } catch (e) {}\n" + RECS + MEMBER, js: W + R + `
    await wait(800);
    t('四張全部放出來，排成一排', seen() === 4 && rowsOk().join() === '4', { seen: seen(), rows: rowsOk() });
    return out;` },
  { name: '播放頁：推薦影片（單支影片、手機 390×844）', path: 'watch.html?v=' + REC_SINGLE.id, size: { width: 390, height: 844 }, init: RECS + MEMBER, js: W + R + `
    await wait(800);
    const ids = recIds();
    t('單支影片：不推它自己，四部作品各一張', !ids.includes('${REC_SINGLE.id}') && ids.length === 4 && new Set(ids.map(workOfId)).size === 4, ids);
    t('手機一排兩張：四張排成兩排，左右沒有超出畫面', seen() === 4 && rowsOk().join() === '2,2' && document.documentElement.scrollWidth <= innerWidth, { rows: rowsOk(), sw: document.documentElement.scrollWidth });
    return out;` },
  { name: '播放頁：推薦影片（沒有後台的示範資料）', path: 'watch.html?v=v01', init: DEMO + MEMBER, js: W + R + `
    await wait(800);
    const ids = recIds();
    t('示範資料：推其他系列各一張，不推這支影片的系列', ids.length > 0 && ids.every((id) => SITE.byId(id).series !== SITE.byId('v01').series) && new Set(ids.map((id) => SITE.byId(id).series)).size === ids.length, ids.map((id) => SITE.byId(id).series));
    return out;` },
  { name: '播放頁：只有一部作品時沒有推薦區', path: 'watch.html?v=' + EP2.id, init: SHOW + MEMBER, js: W + R + `
    await wait(600);
    t('沒有別的影片可以推：不出現「推薦影片」這一塊', !$('#recs'));
    return out;` },
  { name: '播放頁：訪客點推薦影片', path: 'watch.html?v=' + REC(0, 1).id, init: RECS, js: W + R + `
    await wait(900);
    key(document, 'Escape'); await wait(700);   // 訪客打開播放頁會自動跳出註冊視窗：先關掉
    const closed = !$('#auth-modal');
    const card = recCards()[0];
    card.scrollIntoView({ block: 'center' }); await wait(300);
    card.click(); await wait(900);
    t('不換頁，跳出註冊視窗', closed && location.search.includes('${REC(0, 1).id}') && !!$('#auth-modal'), { closed, url: location.href });
    t('播放區的形變名字還在（訪客不換頁，不用拿掉）', getComputedStyle($('#stage')).viewTransitionName === 'player', getComputedStyle($('#stage')).viewTransitionName);
    return out;` },
  { name: '播放頁：會員點推薦影片，前往那支影片', path: 'watch.html?v=' + REC(0, 1).id, init: RECS + MEMBER, js: W + R + `
    await wait(800);
    const card = recCards()[0];
    card.scrollIntoView({ block: 'center' }); await wait(300);
    // 點下去之後、換頁之前，記下播放區和那張圖各自的形變名字（同一個名字不能同時在兩個地方）
    document.addEventListener('click', () => { sessionStorage.setItem('rec-names', JSON.stringify({ stage: getComputedStyle($('#stage')).viewTransitionName, thumb: card.querySelector('.thumb').style.viewTransitionName })); });
    // 離開這一頁的那一刻（pageswap，在播放頁自己的處理之後）：記下推薦卡片的形變名字
    addEventListener('pageswap', () => { sessionStorage.setItem('rec-swap', JSON.stringify(recCards().map((c) => getComputedStyle(c).viewTransitionName))); });
    sessionStorage.setItem('went', card.dataset.watch);
    card.click();
    await new Promise(() => {});`, then: W + R + `
    await wait(600);
    const id = sessionStorage.getItem('went'), names = JSON.parse(sessionStorage.getItem('rec-names') || '{}');
    t('換頁之前：那張圖借到「播放區」的名字，這一頁的播放區先讓出來', names.thumb === 'player' && names.stage === 'none', names);
    const swap = JSON.parse(sessionStorage.getItem('rec-swap') || '[]');
    t('離開的那一刻：推薦卡片都拿掉了形變名字（新的一頁也推薦同一支時，才不會從舊位置飛過去）', swap.length > 0 && swap.every((n) => n === 'none'), swap);
    t('前往那支影片的播放頁', new URLSearchParams(location.search).get('v') === id && $('.about__title') && !$('#auth-modal'), location.href);
    t('新的一頁也有推薦區，而且不推這支影片所在的作品', !!$('#recs') && recIds().every((x) => workOfId(x) !== workOfId(id)), recIds());
    t('換頁之後沒有殘留的暫時標記', leftover() === '', leftover());
    return out;` },
  { name: '播放頁：訪客看到註冊視窗，註冊後才看得到內容', path: 'watch.html?v=v04', init: DEMO, js: W + `
    await wait(600);
    t('訪客打開播放頁：自動出現註冊視窗，並說明這支影片是會員專屬', !!$('#auth-modal') && $('.sheet__lead').textContent.includes('會員專屬'), $('.sheet__lead') && $('.sheet__lead').textContent);
    t('播放區顯示「會員專屬」，沒有播放器', $('.stage__msg strong').textContent === '會員專屬' && !!$('#gate') && !$('.stage__player'));
    key(document, 'Escape'); await wait(700);
    t('按 Esc 關閉視窗，「註冊後觀看」按鈕恢復原狀', !$('#auth-modal') && $('#gate').style.viewTransitionName === '');
    $('#gate').click(); await wait(700);
    t('點「註冊後觀看」：註冊視窗再打開', !!$('#auth-modal'));
    $('[name=nick]').value = '小魚';
    $('#auth-form').requestSubmit(); await wait(900);
    t('註冊後變成會員：視窗關閉，播放區換成會員看到的內容（示範資料沒有片源，顯示「尚未提供影片」）', !$('#auth-modal') && html.classList.contains('is-member') && $('.stage__msg strong').textContent === '尚未提供影片' && !$('#gate'), $('.stage__msg') && $('.stage__msg').innerText);
    t('側欄仍然標著這支影片所屬的系列', ($('.nav__item.is-on') || {}).textContent === '山與遠方', ($('.nav__item.is-on') || {}).textContent);
    $('#account').click(); await wait(400);
    $('[data-logout]').click(); await wait(900);
    t('登出後回到「會員專屬」', !html.classList.contains('is-member') && $('.stage__msg strong').textContent === '會員專屬' && !!$('#gate'));
    t('動畫結束後沒有殘留的暫時標記', leftover() === '', leftover());
    return out;` },

  { name: '播放頁：系列中的一集（示範資料）', path: 'watch.html?v=v04', init: DEMO + MEMBER, js: W + `
    await wait(500);
    const v = SITE.byId('v04');
    t('會員打開播放頁：不會跳出註冊視窗', !$('#auth-modal'));
    t('片名上方有一行「系列名 · 第 N 集」', $('.about__kicker').textContent === '山與遠方 · 第 4 集' && $('.about__title').textContent === v.title, $('.about__kicker') && $('.about__kicker').textContent);
    t('一行事實：片長 · 拍攝日期 · 畫質 · 直式或橫式', $('#facts').textContent === '18:05 · 2026.11.08 · 4K · 橫式', $('#facts').textContent);
    const hrefs = $$('.taglist .tag').map((a) => a.getAttribute('href'));
    t('標籤齊全，點了會回首頁並套用該標籤', hrefs.length === v.tags.length && hrefs[0] === 'index.html?tag=' + encodeURIComponent(v.tags[0]) + '#videos', hrefs.slice(0, 2));
    const eps = $$('#eps .card'), cur = $('#eps .card[aria-current]');
    t('「同系列各集」依集數排成一排，目前這一集有標記、而且不是連結', eps.map((c) => c.querySelector('.card__meta').textContent.split(' · ')[0]).join() === '第 1 集,第 2 集,第 3 集,第 4 集,第 5 集' && cur === eps[3] && !cur.hasAttribute('href') && eps[0].getAttribute('href') === 'watch.html?v=v07', eps.map((c) => c.getAttribute('href')));
    t('最下面是檔案資訊', $('#file-list').textContent === '3840×2160 · 每秒 30 格 · 2.4 GB' && !$('#file').hidden, $('#file-list').textContent);
    t('還沒有片源的影片：顯示「尚未提供影片」，沒有播放與已看過的按鈕', $('.stage__msg strong').textContent === '尚未提供影片' && !$('#main-play') && !$('#seen'));
    t('播放區、片名、各集的左緣對齊同一條線', L('#stage') === L('.about__title') && L('#stage') === L('#eps .card'), [L('#stage'), L('.about__title'), L('#eps .card')]);
    const sb = $('#stage').getBoundingClientRect();
    t('播放區是 16:9，而且片名留在第一個畫面裡', Math.abs(sb.width / sb.height - 16 / 9) < 0.01 && $('.about__title').getBoundingClientRect().bottom < innerHeight, [Math.round(sb.width), Math.round(sb.height)]);
    const box = $('#desc'), more = $('#desc .more');
    const h0 = box.offsetHeight, y0 = $('#eps').getBoundingClientRect().top;
    t('說明文案超過三行：收成三行，行尾有「更多」', box.classList.contains('is-clamped') && more.textContent === '更多' && h0 === 72, h0);
    more.click(); await wait(700);
    t('按「更多」：文案完整展開，下面的內容往下讓位，按鈕變成「收起」', box.offsetHeight > h0 && $('#eps').getBoundingClientRect().top > y0 && more.textContent === '收起' && more.getAttribute('aria-expanded') === 'true', box.offsetHeight);
    more.click(); await wait(700);
    t('按「收起」：回到三行', box.offsetHeight === h0 && box.classList.contains('is-clamped') && more.textContent === '更多', box.offsetHeight);
    const left0 = L('.about__title');
    $('#side-toggle').click(); await wait(700);
    t('收合側欄：內容往左補滿，播放區不會比畫面高', html.classList.contains('side-off') && L('.about__title') < left0 && $('#stage').getBoundingClientRect().bottom < innerHeight, [left0, L('.about__title')]);
    $('#side-toggle').click(); await wait(700);
    t('動畫結束後沒有殘留的暫時標記', leftover() === '', leftover());
    return out;` },

  { name: '播放頁：單支影片與播放器（和真實影片同樣形狀、沒有 .nfo 的資料）', path: 'watch.html?v=' + FAKE.id, init: LIVE + MEMBER, js: W + `
    await ready();
    const id = '${FAKE.id}';
    t('沒有片名時寫「未命名影片」（不拿檔名代替），網頁標題也是', $('.about__title').textContent === '未命名影片' && document.title.startsWith('未命名影片'), [$('.about__title').textContent, document.title]);
    t('單支影片：沒有季與集那一行、沒有同系列各集、沒有標籤，側欄不標任何一項', !$('.about__kicker') && !$('.about__ep') && !$('#eps') && !$('.taglist') && !$('.nav__item.is-on'));
    t('還不知道的資料不顯示：一行事實只有日期，檔案資訊只有格式與大小', $('#facts').textContent === '2026.11.13' && $('#file-list').textContent === 'MP4 · 194 MB', [$('#facts').textContent, $('#file-list').textContent]);
    let vid = $('.stage__player video');
    t('會員看到播放器，影片來源直接交給它；按下播放之前不會先讀影片', !!vid && vid.getAttribute('src') === '${FAKE.src}' && vid.preload === 'none' && !$('.stage__msg'));
    const tips = [...skin().querySelectorAll('media-tooltip-label')].map((e) => e.textContent.trim());
    t('播放器的介面是繁體中文', tips.includes('播放') && tips.includes('全螢幕'), tips.slice(0, 4));
    const bar = skin().querySelector('.video-controls'), mid = skin().querySelector('.video-controls-center-play');
    t('控制列是本站的小圓角與純半透明底色', css(bar, 'border-radius') === '6px' && css(bar, 'background-color') === 'rgba(24, 24, 26, 0.58)', [css(bar, 'border-radius'), css(bar, 'background-color')]);
    t('中央播放鍵是半透明的小圓角（白色主要按鈕只留給「播放」）', css(mid, 'border-radius') === '8px' && css(mid, 'background-color') === 'rgba(24, 24, 26, 0.58)', [css(mid, 'border-radius'), css(mid, 'background-color')]);
    t('主按鈕一開始是「播放」，沒有進度', main().state === 'play' && main().text === '播放' && !main().on, main());
    const st = { duration: 1000, currentTime: 250, paused: false, ended: false, readyState: 4 };
    fake(vid, st); fire(vid, 'play', 'playing', 'timeupdate'); await wait(400);
    t('播放中：主按鈕變成「暫停」，亮的那一段跟著進度走，封面收掉', main().state === 'pause' && main().on && main().at === '25.00%' && $('#stage').classList.contains('is-started'), main());
    st.paused = true; fire(vid, 'pause'); await wait(400);
    t('暫停：主按鈕變成「繼續播放 4:10」，並記下看到哪裡', main().state === 'play' && main().text === '繼續播放 4:10' && Math.round(saved(id).at) === 250, [main(), saved(id)]);
    $('#seen').click(); await wait(400);
    t('按「已看過」：打勾並記下來', $('#seen').getAttribute('aria-pressed') === 'true' && saved(id).done === true, saved(id));
    $('#seen').click(); await wait(300);
    t('再按一次取消', $('#seen').getAttribute('aria-pressed') === 'false' && saved(id).done === false, saved(id));
    document.dispatchEvent(new CustomEvent('member:change')); await wait(300); // 換一個全新的播放器，接著真的去讀那個讀不到的來源
    $('#main-play').click(); await wait(1800);
    t('影片來源讀不到：播放區換成看得懂的說明，可以再試一次', ($('.stage__msg strong') || {}).textContent === '這支影片目前無法播放' && !!$('#retry') && !$('.stage__player'), $('.stage__msg') && $('.stage__msg').innerText);
    $('#retry').click(); await wait(800);
    t('按「再試一次」：播放器回來', !!$('.stage__player video') && !$('.stage__msg'));
    t('動畫結束後沒有殘留的暫時標記', leftover() === '', leftover());
    return out;` },

  { name: '播放頁：有 .nfo、logo 與橫幅的作品（片名規則）', path: 'watch.html?v=' + EP2.id, init: SHOW + MEMBER, js: W + `
    await ready();
    const logo = $('.about__title img.about__logo');
    t('有 logo：片名的位置放 logo，不寫片名文字；logo 的替代文字是片名', !!logo && logo.getAttribute('src') === '${EP2.logo}' && logo.alt === '示範作品' && $('.about__title').textContent.trim() === '', $('.about__title').innerHTML);
    t('片名下面一行是「第幾季 · 第幾集　集名」，上面沒有另外一行', $('.about__ep').textContent === '第 1 季 · 第 2 集　第一次見面' && !$('.about__kicker'), $('.about__ep') && $('.about__ep').textContent);
    const tops = ['.about__title', '.about__ep', '#facts', '.about__actions', '#desc'].map((s) => Math.round($(s).getBoundingClientRect().top));
    t('由上到下：logo → 季與集 → 一行事實 → 主按鈕 → 介紹', tops.every((y, i) => i === 0 || y > tops[i - 1]), tops);
    const cover = $('.stage__cover');
    t('還沒開始播放時，封面用橫幅並鋪滿播放區', cover.tagName === 'IMG' && cover.getAttribute('src') === '${EP2.banner}' && cover.classList.contains('is-fill'), cover.outerHTML.slice(0, 90));
    t('介紹來自 .nfo，超過三行收成「更多」', $('#desc').classList.contains('is-clamped') && $('#desc p').textContent.startsWith('這是一段用來檢查的介紹文字') && !!$('#desc .more'));
    const eps = $$('#eps .card');
    t('同系列各集：寫的是集名與第幾季第幾集，依集數排列，目前這一集有標記', eps.map((c) => c.querySelector('.card__title').textContent).join() === '開場,第一次見面' && eps[0].querySelector('.card__meta').textContent === '第 1 季 · 第 1 集' && eps[1].hasAttribute('aria-current') && eps[0].getAttribute('href') === 'watch.html?v=${EP1.id}', eps.map((c) => c.innerText));
    t('側欄列出這部作品，並標出它', ($('.nav__item.is-on') || {}).textContent === '示範作品', ($('.nav__item.is-on') || {}).textContent);
    t('網頁標題用片名', document.title === '示範作品｜' + SITE.name, document.title);
    return out;` },

  { name: '首頁：推薦輪播與側欄的分類（有後台時的資料）', path: 'index.html', init: CAROUSEL + MEMBER, js: `
    await wait(700);
    const dots = $('#hero-dots'), at = () => $$('.hero__dot').findIndex((d) => d.getAttribute('aria-selected') === 'true');
    const name = () => ($('.hero__title') || {}).textContent;
    t('推薦輪播：三支影片，從第一支開始；自動輪播開著，白線照設定的 5 秒慢慢填滿', at() === 0 && name() === '第一支' && dots.classList.contains('is-auto') && getComputedStyle(dots, '::after').animationName === 'hero-fill' && getComputedStyle(dots, '::after').animationDuration === '5s', [at(), name(), getComputedStyle(dots, '::after').animationDuration]);
    // 檢查時把停留時間縮短成 0.7 秒，不用真的等 5 秒
    dots.style.setProperty('--secs', '0.7'); dots.classList.remove('is-auto'); void dots.offsetWidth; dots.classList.add('is-auto');
    await wait(1100);
    t('時間到：自動換到下一支（圖、片名、白線的位置都換）', at() === 1 && name() === '第二支' && $$('.hero__img')[1].classList.contains('is-on') && dots.style.getPropertyValue('--i') === '1', [at(), name()]);
    $('#top').dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    const held = at(); await wait(1600);
    t('滑鼠停在主打區上：先停住，不會換', at() === held && dots.classList.contains('is-paused'), [held, at()]);
    $('#top').dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    await wait(1300);
    t('滑鼠移開：繼續輪播；輪到最後一支之後回到第一支', at() !== held && !dots.classList.contains('is-paused'), [held, at()]);
    $('#top').dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    $$('.hero__dot')[0].click(); await wait(700);
    t('自己點右下角的短線：馬上換到那一支', at() === 0 && name() === '第一支', [at(), name()]);
    await wait(600);
    t('換過之後主打區的文字一直看得見（不透明），沒有殘留的動畫', getComputedStyle($('#hero-text')).opacity === '1' && $('#hero-text').getAnimations().length === 0, [getComputedStyle($('#hero-text')).opacity, $('#hero-text').getAnimations().length]);
    t('沒有換頁過渡的殘留標記', leftover() === '', leftover());
    t('側欄用分類，不列系列：標題是「分類」，照管理端的順序列出全部分類（包含還沒有影片的）', $('#side .nav__label').textContent === '分類' && $$('#side [data-series]').map((a) => a.textContent).join() === '動畫,電影', $$('#side [data-series]').map((a) => a.textContent));
    $('#side [data-series="c1"]').click(); await wait(1200);
    t('點「動畫」：只列出這個分類的兩支影片，標題換成「動畫」，側欄標出它', cards() === 2 && $('.find__head h2').textContent === '動畫' && ($('#side .nav__item.is-on') || {}).textContent === '動畫', [cards(), $('.find__head h2').textContent]);
    $('#side [data-series="c2"]').click(); await wait(1200);
    t('點還沒有影片的「電影」：寫明「電影」還沒有影片', cards() === 0 && !$('#empty').hidden && $('#empty').textContent === '「電影」還沒有影片。', [cards(), $('#empty').textContent]);
    return out;` },

  { name: '首頁：作品收成海報卡、側欄的作品分支、按名稱與按系列排序', path: 'index.html', init: WORKS + MEMBER, js: `
    await wait(700);
    const posters = () => $$('#works .card--work'), eps = () => $$('#grid .card');
    const names = () => eps().map((c) => (c.querySelector('.card__title') || {}).textContent);
    const p = posters()[0];
    t('同一部作品的三集收成一張直式海報卡：寫作品名稱與「2 季 · 3 集」；另外兩支單支影片照舊各一張', posters().length === 1 && p.querySelector('.card__title').textContent === '作品甲' && p.querySelector('.card__meta').textContent === '2 季 · 3 集' && eps().length === 2, [posters().length, p && p.textContent.trim(), names()]);
    const box = p.querySelector('.thumb').getBoundingClientRect();
    t('海報卡是直的（寬比高是 2:3）；沒有海報圖時用橫幅，logo 疊在下方', Math.abs(box.width / box.height - 2 / 3) < 0.02 && !!p.querySelector('.thumb__logo'), [Math.round(box.width), Math.round(box.height)]);
    t('排序選單多了「按名稱」與「按系列」', ['按名稱', '按系列'].every((n) => $$('[data-sort] span').some((x) => x.textContent === n)), $$('[data-sort] span').map((x) => x.textContent));
    t('預設「最新上架」：單支影片新的在前（乙片、丙片）', names().join() === '乙片,丙片', names());
    $('[data-sort="name"]').click(); await wait(700);
    t('按名稱：照名稱排（丙片的筆畫比乙片多，排後面）', names().join() === ['乙片', '丙片'].sort((a, b) => a.localeCompare(b, 'zh-Hant')).join(), names());
    // 側欄：分類點了才展開
    const branch = () => $('#side .nav__branch[data-branch="c1"]');
    t('側欄一開始：分類底下的作品分支收著（高度 0）；沒有作品的分類沒有分支', !!branch() && !branch().classList.contains('is-open') && branch().getBoundingClientRect().height < 1 && !$('#side .nav__branch[data-branch="c2"]'), branch() && branch().getBoundingClientRect().height);
    $('#side [data-series="c1"]').click(); await wait(900);
    const twigs = $$('#side .nav__branch.is-open [data-work]');
    t('點「動畫」：底下展開作品分支，列出「作品甲」；亮的是「動畫」', branch().classList.contains('is-open') && branch().getBoundingClientRect().height > 20 && twigs.map((x) => x.textContent).join() === '作品甲' && ($('#side .nav__item.is-on') || {}).textContent === '動畫' && $('#side [data-series="c1"]').getAttribute('aria-expanded') === 'true', [branch().getBoundingClientRect().height, twigs.map((x) => x.textContent)]);
    t('這時影片區是「動畫」的內容：一張作品海報卡加一支單支影片', posters().length === 1 && names().join() === '丙片', [posters().length, names()]);
    twigs[0].click(); await wait(900);
    const ink = $('#side .nav__ink').getBoundingClientRect(), on = $('#side .nav__item.is-on');
    t('點分支裡的「作品甲」：標題換成作品名稱，列出它的三集，照季、集的順序（不是照上架時間）', $('.find__head h2').textContent === '作品甲' && posters().length === 0 && eps().map((c) => c.dataset.watch).join() === '${W1.id},${W2.id},${W3.id}', eps().map((c) => c.dataset.watch));
    t('作品裡的卡片寫集名；沒有集名的寫第幾季第幾集，第二行不重複', names().join() === '開場,第 1 季 · 第 2 集,新的一季' && eps()[1].querySelector('.card__meta').textContent === '10:00' && eps()[0].querySelector('.card__meta').textContent === '第 1 季 · 第 1 集 · 10:00', [names(), eps().map((c) => c.querySelector('.card__meta').textContent)]);
    t('側欄亮的是分支裡的「作品甲」，選取底色也在它上面', !!on && on.textContent === '作品甲' && Math.abs(ink.top - on.getBoundingClientRect().top) < 2, [on && on.textContent, Math.round(ink.top), on && Math.round(on.getBoundingClientRect().top)]);
    $('#side [data-series="c2"]').click(); await wait(900);
    t('點別的分類（電影）：原本的分支收起來；選取底色跟到「電影」上', !branch().classList.contains('is-open') && branch().getBoundingClientRect().height < 1 && Math.abs($('#side .nav__ink').getBoundingClientRect().top - $('#side [data-series="c2"]').getBoundingClientRect().top) < 2, [branch().getBoundingClientRect().height, Math.round($('#side .nav__ink').getBoundingClientRect().top), Math.round($('#side [data-series="c2"]').getBoundingClientRect().top)]);
    $('#side [data-nav="videos"]').click(); await wait(900);
    posters()[0].click(); await wait(900);
    t('回到全部，直接點海報卡：同樣打開作品，側欄自動展開到它所在的分類', $('.find__head h2').textContent === '作品甲' && eps().length === 3 && branch().classList.contains('is-open') && ($('#side .nav__item.is-on') || {}).textContent === '作品甲', [$('.find__head h2').textContent, eps().length]);
    $('#lib-clear').click(); await wait(900);
    t('按「清除篩選」：回到全部，海報卡回來，分支收起', $('.find__head h2').textContent === '影片' && posters().length === 1 && !branch().classList.contains('is-open'), [$('.find__head h2').textContent, posters().length]);
    t('沒有換頁過渡的殘留標記', leftover() === '', leftover());
    return out;` },

  { name: '首頁：有總封面的單支電影也用直式卡片，和作品卡片排在一起（FR-052）', path: 'index.html', init: MOVIES + MEMBER, js: `
    await wait(700);
    const posters = () => $$('#works .card'), movie = () => $('#works .card--movie');
    const m = movie();
    t('海報區有兩張：最新的「丁電影」（直式卡片）在前，作品甲的海報卡在後', posters().length === 2 && posters()[0] === m && posters()[1].dataset.work === 's1', posters().map((c) => c.className + '|' + (c.dataset.work || c.dataset.watch)));
    const box = m ? m.querySelector('.thumb').getBoundingClientRect() : { width: 0, height: 1 };
    t('丁電影的卡片是直的（2:3），圖是它的總封面，下面寫片名', !!m && Math.abs(box.width / box.height - 2 / 3) < 0.02 && m.querySelector('.thumb img').getAttribute('src') === 'media/v01.webp' && m.querySelector('.card__title').textContent === '丁電影', m && [Math.round(box.width), Math.round(box.height), m.querySelector('.thumb img').getAttribute('src'), m.querySelector('.card__title').textContent]);
    t('點下去直接到播放頁（它只有一支，不是打開作品）', !!m && m.getAttribute('href') === 'watch.html?v=dddddddddd01' && !m.dataset.work, m && m.getAttribute('href'));
    t('丁電影不再出現在下面一般的影片卡片裡；乙片、丙片照舊', !$('#grid [data-watch="dddddddddd01"]') && $$('#grid .card').length === 2, $$('#grid .card').map((c) => c.dataset.watch));
    t('有總封面的直式短片照舊在直式短片區，不排進海報區', !!$('#shelf [data-watch="dddddddddd02"]') && !$('#works [data-watch="dddddddddd02"]'), [!!$('#shelf [data-watch="dddddddddd02"]'), !!$('#works [data-watch="dddddddddd02"]')]);
    t('直式卡片和其他卡片一樣有自己的形變名字（篩選、排序時會移動）', !!m && m.style.viewTransitionName === 'c-dddddddddd01', m && m.style.viewTransitionName);
    $('#side [data-series="c2"]').click(); await wait(1200);
    t('點「電影」：只剩丁電影的直式卡片', posters().length === 1 && posters()[0] === movie() && $$('#grid .card').length === 0, posters().map((c) => c.dataset.watch || c.dataset.work));
    $('#side [data-series="c1"]').click(); await wait(1200);
    t('點「動畫」：丁電影的卡片收掉，作品甲的海報卡還在', !movie() && posters().length === 1 && posters()[0].dataset.work === 's1', posters().map((c) => c.dataset.watch || c.dataset.work));
    t('沒有換頁過渡的殘留標記', leftover() === '', leftover());
    return out;` },

  { name: '播放頁：側欄展開到這支影片所在的作品', path: 'watch.html?v=' + W2.id, init: WORKS + MEMBER, js: W + `
    await ready();
    const on = $('#side .nav__item.is-on'), br = $('#side .nav__branch[data-branch="c1"]');
    t('播放作品裡的一集：側欄的「動畫」展開，亮的是「作品甲」', !!br && br.classList.contains('is-open') && !!on && on.textContent === '作品甲', [on && on.textContent]);
    t('分支裡的作品是連回首頁那部作品的連結', /index\\.html\\?series=c1&work=s1#videos$/.test(on.getAttribute('href')), on.getAttribute('href'));
    return out;` },

  { name: '每一集自己的縮圖：播放頁', path: 'watch.html?v=' + EP1.id, init: SHOW_T + MEMBER, js: W + `
    await ready();
    const cover = $('.stage__cover');
    t('有這一集的縮圖：打開影片時的封面用縮圖，不用作品的橫幅；完整顯示、不裁切，而且看得見', cover.tagName === 'IMG' && cover.getAttribute('src') === '${EP1T.thumb}' && !cover.classList.contains('is-fill') && cover.classList.contains('is-ready'), cover.outerHTML.slice(0, 120));
    const pics = $$('#eps .card .thumb').map((x) => x.querySelector('img, video'));
    t('同系列各集：有縮圖的第 1 集用縮圖，沒有縮圖的第 2 集用作品的橫幅；都不開影片連線', pics.length === 2 && pics[0].getAttribute('src') === '${EP1T.thumb}' && pics[1].tagName === 'IMG' && pics[1].getAttribute('src') === '${EP2.banner}' && !document.querySelector('#eps video'), pics.map((p) => p.outerHTML.slice(0, 70)));
    return out;` },

  { name: '每一集自己的縮圖：首頁', path: 'index.html', init: SHOW_T + MEMBER, js: `
    await wait(900);
    const pic = (id) => { const c = $('a.card[data-watch="' + id + '"] .thumb'); return c && c.querySelector('img:not(.thumb__logo), video'); };
    const a = pic('${EP1.id}'), b = pic('${EP2.id}');
    t('卡片：有縮圖的第 1 集用縮圖，沒有縮圖的第 2 集用作品的橫幅；整頁沒有任何卡片去開影片連線', !!a && a.getAttribute('src') === '${EP1T.thumb}' && !!b && b.tagName === 'IMG' && b.getAttribute('src') === '${EP2.banner}' && !document.querySelector('video'), [a && a.outerHTML.slice(0, 70), b && b.outerHTML.slice(0, 70)]);
    const ca = $('a.card[data-watch="${EP1.id}"]'), cb = $('a.card[data-watch="${EP2.id}"]');
    t('有自己縮圖的卡片不疊 logo，片名用文字寫在圖的下面；沒有縮圖的照舊把 logo 疊在橫幅上', !ca.querySelector('.thumb__logo') && !ca.querySelector('.thumb.has-logo') && (ca.querySelector('.card__title') || {}).textContent === '${EP1.title}' && !!cb.querySelector('.thumb__logo') && !cb.querySelector('.card__title'), [ca.innerHTML.slice(0, 160), cb.innerHTML.slice(0, 160)]);
    t('載入完成：留位已經換成真正的內容，頁尾看得見', !$('.skel') && getComputedStyle($('.foot')).visibility === 'visible' && !document.documentElement.classList.contains('is-arriving'));
    const hero = $('.hero img:not(.hero__logo), .hero video');
    t('主打區仍然用作品的橫幅，不受單集縮圖影響', !!hero && hero.getAttribute('src') === '${EP2.banner}', hero && hero.outerHTML.slice(0, 70));
    return out;` },

  { name: '播放頁：下次回來，從上次的地方接著播', path: 'watch.html?v=' + FAKE.id, init: LIVE + MEMBER + SEEN_HALF, js: W + `
    await ready();
    t('主按鈕顯示「繼續播放 12:34」，亮的那一段是上次的進度', main().text === '繼續播放 12:34' && main().on && main().at === '53.10%', main());
    const vid = $('.stage__player video');
    fire(vid, 'play'); await wait(200);
    t('按下播放：從上次的位置開始，不是從頭', Math.round(vid.currentTime) === 754, vid.currentTime);
    return out;` },

  { name: '播放頁：手機尺寸（390×844）', path: 'watch.html?v=v04', size: { width: 390, height: 844 }, init: DEMO + MEMBER, js: W + `
    await wait(500);
    const sb = $('#stage').getBoundingClientRect();
    t('播放區貼齊螢幕左右兩邊', Math.round(sb.left) === 0 && Math.round(sb.width) === innerWidth, [Math.round(sb.left), Math.round(sb.width)]);
    t('標籤排在說明文案的下面，沒有擠在右邊', $('.about__label').getBoundingClientRect().top > $('#desc').getBoundingClientRect().bottom && L('.about__label') === L('.about__title'), [L('.about__label'), L('.about__title')]);
    t('整頁沒有左右捲動', document.documentElement.scrollWidth <= innerWidth, document.documentElement.scrollWidth);
    const cur = $('#eps .card[aria-current]').getBoundingClientRect();
    t('同系列各集：目前這一集在畫面內', cur.left >= 0 && cur.right <= innerWidth, [Math.round(cur.left), Math.round(cur.right)]);
    return out;` },

  { name: '播放頁：找不到影片', path: 'watch.html?v=nope', init: DEMO, js: W + `
    await wait(500);
    t('網址裡的影片不存在：顯示「找不到這支影片」與回首頁的按鈕，不會跳出註冊視窗', $('.lost h1').textContent === '找不到這支影片' && $('.lost .btn').getAttribute('href') === 'index.html' && !$('#auth-modal'));
    return out;` },

  { name: '從首頁進播放頁', init: DEMO + MEMBER, js: `
    await wait(500);
    const card = $('#grid .card');
    sessionStorage.setItem('went', card.dataset.watch);
    card.click();                       // 會員點影片：這一頁會離開
    await new Promise(() => {});`, then: W + `
    await wait(600);
    const id = sessionStorage.getItem('went');
    t('會員在首頁點影片：前往播放頁，網址帶著那支影片', location.pathname.endsWith('/watch.html') && new URLSearchParams(location.search).get('v') === id, location.href);
    t('播放頁顯示的是同一支影片，沒有跳出註冊視窗', $('.about__title').textContent === SITE.nameOf(SITE.byId(id)) && !$('#auth-modal'), $('.about__title') && $('.about__title').textContent);
    t('換頁之後沒有殘留的暫時標記', leftover() === '', leftover());
    return out;` },
  { name: '首頁：直播輪播（同時三場直播，一個帳號一個）', path: 'index.html', init: WITH_LIVE(STREAMS3) + MEMBER, js: `
    await wait(900);
    const live = $('.hero--live'), anime = $('#featured');
    const txt = (el, s) => ((el && el.querySelector(s) || {}).textContent || '').trim();
    const liveAt = () => $$('.hero--live .hero__dot').findIndex((d) => d.getAttribute('aria-selected') === 'true');
    const seen = $$('.hero').filter((h) => getComputedStyle(h).display !== 'none');
    t('有直播在播：首頁最上面只留直播輪播這一個，主打影片的輪播不顯示（不佔位置，也沒有去載入它的圖）', !!live && live.id === 'top' && Math.round(live.getBoundingClientRect().top) === 0 && seen.length === 1 && seen[0] === live && !!anime && anime.hidden && anime.getBoundingClientRect().height === 0 && anime.querySelectorAll('img, .hero__dot').length === 0 && txt(anime, '#hero-text') === '', [seen.length, anime && anime.hidden, anime && anime.querySelectorAll('img').length]);
    const gap = Math.round($('#videos').getBoundingClientRect().top - live.getBoundingClientRect().bottom);
    t('直播輪播下面直接接影片區，中間沒有空一大塊', gap > -80 && gap < 80 && !$('.hero__fade'), gap);
    t('直播輪播的文字：紅點與「直播中 · 主播甲」、節目名稱、觀看人數、「進入直播」', !!live.querySelector('.hero__kicker .live-dot') && txt(live, '.hero__kicker') === '直播中 · 主播甲' && txt(live, '.hero__title') === '甲的節目' && txt(live, '.hero__meta') === '312 人正在觀看' && txt(live, '.btn [data-member]') === '進入直播' && live.querySelector('.btn').getAttribute('href') === 'live.html?id=l000000000a', [txt(live, '.hero__kicker'), txt(live, '.hero__title'), txt(live, '.hero__meta'), live.querySelector('.btn').getAttribute('href')]);
    t('一場直播一條短線：三場就是三條，從第一場開始', $$('.hero--live .hero__dot').length === 3 && !$('#live-dots').hidden && liveAt() === 0, [$$('.hero--live .hero__dot').length, liveAt()]);
    const side = $$('#side .nav > .nav__item, #side .nav > .nav__label').map((x) => x.textContent.trim());
    t('側欄：「直播」排在所有分類的上面（「動畫」之前），右邊有紅點', side.indexOf('直播') === side.indexOf('分類') + 1 && side.indexOf('直播') < side.indexOf('動畫') && !!$('#side [data-nav="live"] .live-dot'), side);
    t('捲在最上面時，側欄亮的是「首頁」，不是「直播」', (($('#side .nav__item.is-on') || {}).textContent || '').trim() === '首頁');
    $$('.hero--live .hero__dot')[1].click(); await wait(900);
    t('點直播輪播的第二條短線：換到第二場。沒填節目名稱的寫「主播乙 的直播」，不知道人數就沒有那一行', liveAt() === 1 && txt(live, '.hero__title') === '主播乙 的直播' && txt(live, '.hero__kicker') === '直播中 · 主播乙' && !live.querySelector('.hero__meta'), [liveAt(), txt(live, '.hero__title')]);
    const imgs = $$('.hero--live .hero__img');
    t('底圖：有圖的用圖；沒有底圖的、圖拿不到的，都不顯示破圖', imgs[0].getAttribute('src') === 'media/v01.webp' && !imgs[0].classList.contains('is-blank') && [imgs[1], imgs[2]].every((im) => im.classList.contains('is-blank') && !im.hasAttribute('src')), imgs.map((im) => [im.getAttribute('src'), im.className]));
    let vtOk = true;
    if (document.startViewTransition) { const vt = document.startViewTransition(() => {}); try { await vt.ready; } catch (e) { vtOk = false; } await vt.finished.catch(() => {}); }
    t('整頁的形變過渡照常開始（沒有兩個東西用同一個過渡名稱）', vtOk);
    t('影片區照常：三支影片都在，沒有因為主打影片的輪播不顯示而少掉', $$('#grid .card, #shelf .card, #works .card').length >= 3, $$('#grid .card, #shelf .card, #works .card').length);
    t('整個過程沒有程式錯誤留下的殘缺：直播輪播的文字看得見', getComputedStyle($('#live-text')).opacity === '1' && $('#live-text').getAnimations().length === 0);
    t('側欄的「直播」連到直播的清單頁', $('#side [data-nav="live"]').getAttribute('href') === 'live.html');
    return out;` },
  { name: '從首頁的側欄點「直播」（先選了分類、捲下去）', path: 'index.html', init: WITH_LIVE(STREAMS_SRC) + MEMBER, js: `
    await wait(900);
    $('#side [data-series="c1"]').click(); await wait(1300);
    $('#side [data-nav="live"]').click();
    return out;`, then: W + `
    await wait(600);
    const rows = $$('#lives .card').map((c) => [c.getAttribute('href'), c.querySelector('.card__title').textContent, c.querySelector('.card__meta').textContent]);
    t('到了直播的清單頁（不是被留在首頁）：標題「直播」，寫著有幾場正在播', location.pathname.endsWith('/live.html') && !location.search && $('#lives h2').textContent === '直播' && $('#lives .sec__note').textContent === '3 場正在播' && document.title.startsWith('直播｜'), [location.href, document.title]);
    t('一場一張卡片：節目名稱、主播與人數，點了去看那一場', JSON.stringify(rows) === JSON.stringify([['live.html?id=l000000000a', '甲的節目', '主播甲 · 312 人正在觀看'], ['live.html?id=l000000000b', '主播乙 的直播', '主播乙'], ['live.html?id=l000000000c', '丙的節目', '主播丙 · 5 人正在觀看']]), rows);
    t('側欄亮的是「直播」，右邊有紅點', (($('#side .nav__item.is-on') || {}).textContent || '').trim() === '直播' && !!$('#side [data-nav="live"] .live-dot'));
    t('換頁之後沒有殘留的暫時標記', leftover() === '', leftover());
    return out;` },
  { name: '直播的清單頁：沒有人在播', path: 'live.html', init: WITH_LIVE([]), js: `
    await wait(900);
    const side = $$('#side .nav > .nav__item, #side .nav > .nav__label').map((x) => x.textContent.trim());
    t('沒有人在播也進得來：寫「目前沒有直播在播」，沒有卡片', $('#lives h2').textContent === '直播' && $('#lives .empty').textContent.startsWith('目前沒有直播在播') && !$('#lives .card') && !$('#lives .sec__note'));
    t('側欄的「直播」還在（排在「動畫」上面、亮著），只是沒有紅點', side.indexOf('直播') === side.indexOf('分類') + 1 && (($('#side .nav__item.is-on') || {}).textContent || '').trim() === '直播' && !$('.live-dot'), side);
    t('訪客也看得到這一頁，不會跳出註冊視窗', !$('#auth-modal'));
    return out;` },
  { name: '首頁：直播輪播（訪客）', path: 'index.html', init: WITH_LIVE(STREAMS3), js: `
    await wait(900);
    const btn = $('.hero--live .btn');
    const seen = (el) => !!el && getComputedStyle(el).display !== 'none';
    t('訪客看得到直播輪播，按鈕寫「註冊後觀看」', !!$('.hero--live') && seen(btn.querySelector('[data-guest]')) && !seen(btn.querySelector('[data-member]')) && btn.querySelector('[data-guest]').textContent === '註冊後觀看');
    btn.click(); await wait(900);
    t('訪客按下去：不會離開首頁，跳出註冊視窗', !!$('#auth-modal') && location.pathname.endsWith('/index.html'), location.pathname);
    return out;` },
  { name: '首頁：只有一場直播', path: 'index.html', init: WITH_LIVE([STREAMS3[0]]) + MEMBER, js: `
    await wait(700);
    t('只有一場：有直播輪播，但不出現短線', !!$('.hero--live') && $$('.hero--live .hero__img').length === 1 && $('#live-dots').hidden === true && getComputedStyle($('#live-dots')).display === 'none');
    return out;` },
  { name: '直播頁：會員看到播放器、這一場的資料與其他正在播的直播', path: 'live.html?id=l000000000a', init: WITH_LIVE(STREAMS_SRC) + MEMBER, js: W + `
    await ready();
    const txt = (s) => (($(s) || {}).textContent || '').trim();
    const stage = $('#stage'), vid = $('.stage__player video'), btn = $('#main-play');
    t('這一場的資料：紅點與「直播中 · 主播甲」、節目名稱、觀看人數；分頁標題是節目名稱', !!$('.about__kicker .live-dot') && txt('.about__kicker') === '直播中 · 主播甲' && txt('.about__title') === '甲的節目' && txt('.about__facts') === '312 人正在觀看' && document.title.startsWith('甲的節目｜'), [txt('.about__kicker'), txt('.about__title'), txt('.about__facts'), document.title]);
    t('播放區裡是播放器，來源是這一場直播；進來不會自己開始播', !!vid && vid.getAttribute('src') === '/media/no-such-live.m3u8' && vid.getAttribute('preload') === 'none' && vid.paused && !$('.stage__msg') && !stage.classList.contains('is-started'));
    t('主按鈕是「觀看直播」；沒有「已看過」、介紹、標籤、檔案資訊', btn.dataset.state === 'play' && btn.getAttribute('aria-label') === '觀看直播' && !$('#seen') && !$('#desc') && !$('.taglist') && !$('.fileinfo'));
    const hide = (s) => getComputedStyle(skin().querySelector(s));
    t('播放器：直播沒有片長，進度條與時間看不見，倒轉、快轉 10 秒不出現；外觀照舊是本站的樣子', hide('.video-time-slider-group').visibility === 'hidden' && hide('.video-controls-center-seek').display === 'none' && hide('.video-controls-center-play').borderRadius === '8px', [hide('.video-time-slider-group').visibility, hide('.video-controls-center-seek').display, hide('.video-controls-center-play').borderRadius]);
    const rest = $$('#others .card').map((c) => [c.getAttribute('href'), c.querySelector('.card__title').textContent, c.querySelector('.card__meta').textContent]);
    t('其他正在播的直播：另外兩場各一張卡片，寫節目名稱、主播與人數（不知道人數就只寫主播）', txt('#others h2') === '其他正在播的直播' && JSON.stringify(rest) === JSON.stringify([['live.html?id=l000000000b', '主播乙 的直播', '主播乙'], ['live.html?id=l000000000c', '丙的節目', '主播丙 · 5 人正在觀看']]), rest);
    t('側欄亮的是「直播」', (($('#side .nav__item.is-on') || {}).textContent || '').trim() === '直播');
    fake(vid, { paused: false, ended: false, videoWidth: 1920, videoHeight: 1080 }); fire(vid, 'play', 'playing'); await wait(1100);
    t('開始有畫面：封面收掉，主按鈕變成「暫停」，進入劇院模式（選單收起）', stage.classList.contains('is-started') && btn.dataset.state === 'pause' && btn.getAttribute('aria-label') === '暫停' && html.classList.contains('is-theater') && html.classList.contains('side-off'), [stage.className, btn.dataset.state, html.className]);
    fake(vid, { paused: true }); fire(vid, 'pause'); await wait(300);
    t('暫停：主按鈕變回「觀看直播」', btn.dataset.state === 'play');
    fire(vid, 'ended'); await wait(1100);
    t('主播停止推流：播放區寫「直播已經結束」，有回首頁的按鈕；離開劇院模式，選單回來', txt('.stage__msg strong') === '直播已經結束' && ($('.stage__msg a') || {}).getAttribute('href') === 'index.html' && !$('.stage__player') && !html.classList.contains('is-theater') && !html.classList.contains('side-off'), [txt('.stage__msg strong'), html.className]);
    t('過程中沒有殘留的暫時標記', leftover() === '', leftover());
    return out;` },
  { name: '直播頁：播不了的時候', path: 'live.html?id=l000000000a', init: WITH_LIVE(STREAMS_SRC) + MEMBER, js: W + `
    await ready();
    const txt = (s) => (($(s) || {}).textContent || '').trim();
    t('瀏覽器內建能播時，先用內建的；這時還沒有載入 hls.js', $('.stage__player video').dataset.via === 'native' && typeof window.Hls === 'undefined');
    $('#main-play').click();
    for (let i = 0; i < 40 && !$('#retry'); i++) await wait(300);
    t('按了播放但直播連不上：內建的出錯後自動換 hls.js 再試一次，還是不行才寫出看得懂的說明，可以再試一次', txt('.stage__msg strong') === '這場直播目前無法播放' && !!$('#retry') && !$('.stage__player') && typeof window.Hls === 'function', [txt('.stage__msg'), typeof window.Hls]);
    $('#retry').click(); await wait(900);
    t('按「再試一次」：播放器裝回去', !!$('.stage__player video') && !$('.stage__msg'));
    return out;` },
  { name: '直播頁：訪客', path: 'live.html?id=l000000000a', init: WITH_LIVE(STREAMS3), js: W + `
    await wait(1500);
    const txt = (s) => (($(s) || {}).textContent || '').trim();
    t('訪客：播放區寫「會員專屬」，沒有播放器，也看不到主按鈕', txt('.stage__msg strong') === '會員專屬' && !!$('#gate') && !$('.stage__player') && getComputedStyle($('.about__actions')).display === 'none');
    t('訪客：自動跳出註冊視窗；這一場的資料照樣看得到', !!$('#auth-modal') && txt('.about__title') === '甲的節目');
    return out;` },
  { name: '直播頁：瀏覽器內建不能播直播的格式（例如 Firefox）', path: 'live.html?id=l000000000a', init: NO_HLS + WITH_LIVE(STREAMS_M3U8) + MEMBER, js: W + `
    await ready();
    for (let i = 0; i < 30 && !(($('.stage__player video') || {}).src || '').startsWith('blob:'); i++) await wait(200);
    const vid = $('.stage__player video');
    t('改用 hls.js：播放器照樣出現，hls.js 自動載入並接到播放器上（來源由它提供）', !!vid && vid.dataset.via === 'hlsjs' && vid.src.startsWith('blob:') && typeof window.Hls === 'function' && !!document.querySelector('script[src="vendor/hlsjs/hls.min.js"]'), vid && [vid.dataset.via, vid.src.slice(0, 5), typeof window.Hls]);
    t('版面和內建的播法一樣：主按鈕是「觀看直播」，播放器是直播的外觀（沒有進度條）', $('#main-play').dataset.state === 'play' && getComputedStyle(skin().querySelector('.video-time-slider-group')).visibility === 'hidden');
    return out;` },
  { name: '直播頁：兩種播法都不行的瀏覽器', path: 'live.html?id=l000000000a', init: NO_HLS + NO_MSE + WITH_LIVE(STREAMS_SRC) + MEMBER, js: W + `
    await wait(1500);
    const txt = (s) => (($(s) || {}).textContent || '').trim();
    t('寫明原因與該換哪些瀏覽器，不是一片黑；不會去載入 hls.js', txt('.stage__msg strong') === '這個瀏覽器不能播放直播' && txt('.stage__msg span').includes('Safari') && !$('.stage__player') && typeof window.Hls === 'undefined', txt('.stage__msg'));
    return out;` },
  { name: '直播頁：網址上的直播沒有在播', path: 'live.html?id=l999999999z', init: WITH_LIVE([STREAMS_SRC[0]]) + MEMBER, js: W + `
    await wait(900);
    const txt = (s) => (($(s) || {}).textContent || '').trim();
    t('不在「正在播」的清單裡：寫「這場直播目前沒有在播」，有回首頁的按鈕', txt('.lost h1') === '這場直播目前沒有在播' && ($('.lost .btn') || {}).getAttribute('href') === 'index.html' && !$('#stage'), txt('.lost'));
    return out;` },
  { name: '直播頁：只有這一場在播', path: 'live.html?id=l000000000a', init: WITH_LIVE([STREAMS_SRC[0]]) + MEMBER, js: W + `
    await ready();
    t('只有這一場：沒有「其他正在播的直播」那一排', !!$('#stage') && !$('#others'));
    return out;` },
  { name: '直播頁：右側的聊天室（會員）', path: 'live.html?id=l000000000a', size: { width: 1440, height: 900 }, init: CHAT + WITH_LIVE(STREAMS_SRC) + MEMBER, js: W + `
    await ready();
    const chat = $('#chat'), list = $('#chat-list'), sock = window.__chat[0];
    const box = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width) }; };
    const texts = () => $$('.msg', list).map((m) => m.querySelector('.msg__name').textContent + '：' + m.querySelector('.msg__text').textContent);
    const c = box(chat), st = box($('#stage')), side = box($('#side'));
    t('聊天室在右邊，和左邊的側欄對稱（同樣的上下邊距與寬度的留白）；播放區讓出位置，沒有被蓋住', !chat.hidden && html.classList.contains('has-chat') && getComputedStyle(chat).position === 'fixed' && c.w === 320 && c.r === innerWidth - 24 && c.t === side.t && c.b === side.b && st.r <= c.l - 24, { c, st, side });
    t('連到這一場的聊天室', sock && sock.url.endsWith('/api/chat/l000000000a'), sock && sock.url);
    sock.push({ t: 'hello', you: { name: '測試', role: 'member', post: true, mod: false }, list: [{ id: 1, at: 1, name: '阿明', role: 'member', text: '來了來了' }, { id: 2, at: 2, name: '主播甲', role: 'host', text: '大家晚安' }] });
    await wait(200);
    t('剛連上：列出前面的對話；主播的名字旁邊有「主播」', texts().join('|') === '阿明：來了來了|主播甲主播：大家晚安' && $$('.msg small', list).length === 1, texts());
    t('會員有輸入框與送出鍵；沒有刪除鍵', !!$('#chat-input') && !!$('#chat-send') && !$('[data-del-msg]') && $('#chat-input').maxLength === 200);
    const inp = $('#chat-input');
    inp.focus(); inp.value = '  畫面很清楚  ';
    key(inp, 'Enter'); await wait(150);
    t('打字按 Enter：送給後台，輸入框清空', sock.sent.length === 1 && JSON.parse(sock.sent[0]).t === 'say' && JSON.parse(sock.sent[0]).text === '畫面很清楚' && inp.value === '', sock.sent);
    sock.push({ t: 'msg', m: { id: 3, at: 3, name: '測試', role: 'member', text: '畫面很清楚' } }); await wait(500);
    const lastRow = $$('.msg', list).pop();
    t('後台把這一則送回來：出現在最下面，而且捲在最下面', texts().length === 3 && lastRow.dataset.mid === '3' && Math.abs(list.scrollHeight - list.scrollTop - list.clientHeight) < 4, [texts().length, list.scrollHeight, list.scrollTop, list.clientHeight]);
    sock.push({ t: 'msg', m: { id: 3, at: 3, name: '測試', role: 'member', text: '畫面很清楚' } }); await wait(100);
    t('同一則送來兩次不會重複出現', texts().length === 3);
    inp.value = '太快了'; $('#chat-send').click(); await wait(100);
    sock.push({ t: 'err', why: 'fast' }); await wait(150);
    t('說得太快被後台擋下：寫出原因，字放回輸入框', !$('#chat-note').hidden && $('#chat-note').textContent.includes('太快') && inp.value === '太快了', [$('#chat-note').textContent, inp.value]);
    sock.push({ t: 'del', id: 1 }); await wait(500);
    t('管理員刪了一則：那一則從畫面上消失', texts().join('|') === '主播甲主播：大家晚安|測試：畫面很清楚', texts());
    sock.push('pong'); await wait(50);
    t('連線保持用的回應不會被當成訊息', texts().length === 2);
    fake($('.stage__player video'), { paused: false, ended: false, videoWidth: 1920, videoHeight: 1080 }); fire($('.stage__player video'), 'play', 'playing'); await wait(1100);
    const c2 = box(chat), st2 = box($('#stage'));
    t('開始播放（劇院模式）：聊天室留在原位，播放區在剩下的寬度裡放大，兩者不重疊', html.classList.contains('is-theater') && c2.l === c.l && c2.w === 320 && st2.r <= c2.l - 24 && st2.w > st.w, { c2, st2, was: st.w });
    sock.onclose({ code: 1006 }); await wait(300);
    t('連線中斷：寫出「重新連線中」', $('#chat-note').textContent.includes('重新連線'), $('#chat-note').textContent);
    await wait(1200);
    t('一秒後自動重新連線', window.__chat.length === 2 && window.__chat[1].url === sock.url, window.__chat.length);
    window.__chat[1].push({ t: 'hello', you: { name: '測試', role: 'member', post: true, mod: false }, list: [{ id: 2, at: 2, name: '主播甲', role: 'host', text: '大家晚安' }, { id: 4, at: 4, name: '阿哲', role: 'member', text: '斷線時說的話' }] }); await wait(200);
    t('重新連上：對話換成後台最新的那一份（斷線時漏掉的補回來），提示消失', texts().join('|') === '主播甲主播：大家晚安|阿哲：斷線時說的話' && $('#chat-note').hidden, texts());
    return out;` },
  { name: '直播頁：聊天室（訪客只能看、管理員可以刪）', path: 'live.html?id=l000000000a', init: CHAT + WITH_LIVE(STREAMS_SRC) + MEMBER, js: W + `
    await ready();
    const list = $('#chat-list'), sock = window.__chat[0];
    sock.push({ t: 'hello', you: { name: '', role: 'guest', post: false, mod: false }, list: [] }); await wait(200);
    t('還沒有人說話時寫明；訪客沒有輸入框，是一顆「登入後才能發言」', list.textContent.includes('還沒有人說話') && !$('#chat-input') && ($('#chat-form [data-auth="login"]') || {}).textContent === '登入後才能發言');
    sock.push({ t: 'msg', m: { id: 9, at: 9, name: '阿明', role: 'member', text: '訪客也看得到' } }); await wait(300);
    t('訪客看得到別人的發言；提示消失', $$('.msg', list).length === 1 && !list.textContent.includes('還沒有人說話'));
    sock.push({ t: 'hello', you: { name: '管理員', role: 'admin', post: true, mod: true }, list: [{ id: 9, at: 9, name: '阿明', role: 'member', text: '訪客也看得到' }] }); await wait(200);
    const del = $('[data-del-msg="9"]');
    t('管理員：每一則有刪除鍵', !!del && !!$('#chat-input'));
    del.click(); await wait(100);
    t('刪除要按兩次：第一次只是變紅，還沒送出', del.classList.contains('is-armed') && sock.sent.length === 0, sock.sent);
    del.click(); await wait(100);
    t('第二次才送出刪除', sock.sent.length === 1 && JSON.parse(sock.sent[0]).t === 'del' && JSON.parse(sock.sent[0]).id === 9, sock.sent);
    return out;` },
  { name: '直播頁：聊天室在窄的畫面（手機 390×844）', path: 'live.html?id=l000000000a', size: { width: 390, height: 844 }, init: CHAT + WITH_LIVE(STREAMS_SRC) + MEMBER, js: W + `
    await ready();
    const chat = $('#chat'), r = chat.getBoundingClientRect(), about = $('.about').getBoundingClientRect();
    t('放不下左右並排：聊天室接在節目資料下面，不是浮在旁邊；沒有左右捲動', getComputedStyle(chat).position === 'static' && r.top >= about.bottom && r.left >= 0 && r.right <= innerWidth && html.scrollWidth <= innerWidth, [getComputedStyle(chat).position, Math.round(r.top), Math.round(about.bottom), html.scrollWidth]);
    return out;` },
  { name: '直播頁：沒有後台的示範資料沒有聊天室', path: 'live.html?id=l000000000a', init: WITH_LIVE(STREAMS_SRC) + MEMBER, js: W + `
    await ready();
    t('聊天室不出現，版面和沒有聊天室時一樣', $('#chat').hidden && !html.classList.contains('has-chat') && Math.round($('#stage').getBoundingClientRect().right) === innerWidth - 48);
    return out;` },
  { name: '直播頁：標題右邊的資訊區（主播、這場直播）', path: 'live.html?id=l000000000a', size: { width: 1440, height: 900 }, init: CHAT + WITH_LIVE(STREAMS_INFO) + MEMBER, js: W + `
    await ready();
    const txt = (s) => (($(s) || {}).textContent || '').replace(/\\s+/g, ' ').trim();
    const box = (s) => { const r = $(s).getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width) }; };
    t('標題那一塊照舊：直播中 · 主播甲、節目名稱、觀看人數、主按鈕', txt('.about__kicker') === '直播中 · 主播甲' && txt('.about__title') === '甲的節目' && txt('.about__facts') === '312 人正在觀看' && !!$('.about__main #main-play'));
    t('「主播」那一塊：頭像是暱稱的第一個字，暱稱旁邊有「主播」，下面是加入的年月與自我介紹', txt('#info-host .info__label') === '主播' && txt('.host__avatar') === '主' && txt('.host__name') === '主播甲主播' && txt('.host__name small') === '主播' && txt('.host__meta') === '2026 年 11 月加入' && txt('#info-host .info__text') === '平常放動畫，也放自己剪的短片。', [txt('#info-host')]);
    const facts = $$('#info-show .facts dt').filter((d) => !d.hidden).map((d) => d.textContent + '＝' + d.nextElementSibling.textContent);
    t('「這場直播」那一塊：節目介紹（換行照著顯示）、幾點開播與播了多久、觀看人數', txt('#info-show .info__label') === '這場直播' && $('#info-show .info__text').textContent.includes('冬至特別節目。\\n邊吃湯圓') && getComputedStyle($('#info-show .info__text')).whiteSpace === 'pre-line' && facts.length === 2 && /^開播＝\\d\\d:\\d\\d，已經播了 1[2-9] 分鐘$/.test(facts[0]) && facts[1] === '觀看＝312 人', facts);
    const left = box('.about__main'), info = box('#info'), st = box('#stage'), chat = box('#chat'), a = box('#info-host'), b = box('#info-show');
    t('資訊區在標題的右邊、同一排，沒有超出播放區的寬度，也沒有被聊天室蓋住', info.l >= left.r && Math.abs(info.t - left.t) <= 4 && info.r <= st.r + 1 && info.r <= chat.l - 24, { left, info, st, chat });
    t('這個寬度（側欄開著）右邊放不下兩塊並排：「這場直播」排在「主播」下面，左邊對齊', b.t >= a.b && b.l === a.l, { a, b });
    const sock = window.__chat[0];
    t('聊天室還沒連上時，不顯示「聊天室幾個人」那一列', $('#info-people').hidden && $('#info-people-label').hidden);
    sock.push({ t: 'hello', you: { name: '測試', role: 'member', post: true, mod: false }, list: [], n: 8 }); await wait(150);
    t('聊天室連上：資訊區多一列「聊天室 8 人」', !$('#info-people').hidden && !$('#info-people-label').hidden && txt('#info-people-label') === '聊天室' && txt('#info-people') === '8 人', txt('#info-show .facts'));
    sock.push({ t: 'n', n: 9 }); await wait(100);
    t('有人進來：人數跟著變成 9 人；這個通知不會變成一則聊天訊息', txt('#info-people') === '9 人' && $$('.msg').length === 0, txt('#info-people'));
    fake($('.stage__player video'), { paused: false, ended: false, videoWidth: 1920, videoHeight: 1080 }); fire($('.stage__player video'), 'play', 'playing'); await wait(1200);
    const a2 = box('#info-host'), b2 = box('#info-show'), info2 = box('#info'), left2 = box('.about__main');
    t('開始播放（劇院模式，側欄收起）：右邊變寬，兩塊改成左右並排，仍然在標題右邊', html.classList.contains('is-theater') && Math.abs(a2.t - b2.t) <= 2 && b2.l >= a2.r && info2.l >= left2.r && info2.r <= box('#chat').l - 24, { a2, b2, info2, left2 });
    return out;` },
  { name: '直播頁：資訊區沒有資料可放的時候', path: 'live.html?id=l000000000b', init: WITH_LIVE(STREAMS_SRC) + MEMBER, js: W + `
    await ready();
    const txt = (s) => (($(s) || {}).textContent || '').replace(/\\s+/g, ' ').trim();
    t('沒填介紹、不知道加入時間：「主播」只有頭像、暱稱與「主播」，沒有空的那幾行', txt('.host__name') === '主播乙主播' && !$('.host__meta') && !$('#info-host .info__text'), txt('#info-host'));
    t('沒有節目介紹、開播時間、人數，也沒有聊天室：不出現「這場直播」那一塊', !$('#info-show') && !!$('#info-host'));
    return out;` },
  { name: '直播頁：資訊區在窄的畫面（手機 390×844）', path: 'live.html?id=l000000000a', size: { width: 390, height: 844 }, init: WITH_LIVE(STREAMS_INFO) + MEMBER, js: W + `
    await ready();
    const r = (s) => $(s).getBoundingClientRect();
    t('放不下左右並排：資訊區接在標題與主按鈕下面，兩塊上下疊；沒有左右捲動', r('#info').top >= r('.about__main').bottom && r('#info-show').top >= r('#info-host').bottom && r('#info').right <= innerWidth && html.scrollWidth <= innerWidth, [Math.round(r('#info').top), Math.round(r('.about__main').bottom), html.scrollWidth]);
    return out;` },
  { name: '直播頁：彈幕（聊天室的新訊息飛過畫面）', path: 'live.html?id=l000000000a', size: { width: 1440, height: 900 }, init: CHAT + WITH_LIVE(STREAMS_INFO) + MEMBER, js: W + `
    await ready();
    const sock = window.__chat[0], sw = $('#dm-toggle'), vid = $('.stage__player video');
    const layer = () => $('.danmaku'), dms = () => $$('.danmaku .dm');
    const say = (id, name, role, text) => sock.push({ t: 'msg', m: { id, at: id, name, role, text } });
    t('聊天室標題的右邊有「彈幕」的開關，預設是開著的', !!sw && sw.textContent.trim() === '彈幕' && sw.getAttribute('role') === 'switch' && sw.getAttribute('aria-checked') === 'true' && !!sw.closest('.chat__head') && getComputedStyle(sw.querySelector('.switch')).backgroundColor === 'rgb(48, 209, 88)', sw && [sw.textContent, sw.getAttribute('aria-checked')]);
    const slot = layer().assignedSlot;
    t('彈幕那一層放在播放器裡面（全螢幕時進去的是播放器裡的容器，這一層跟著進去）', layer().parentElement.tagName === 'VIDEO-SKIN' && !!slot && !!slot.closest('media-container'), [layer().parentElement.tagName, !!slot]);
    sock.push({ t: 'hello', you: { name: '測試', role: 'member', post: true, mod: false }, list: [{ id: 1, at: 1, name: '阿明', role: 'member', text: '來了來了' }, { id: 2, at: 2, name: '主播甲', role: 'host', text: '大家晚安' }], n: 3 });
    say(3, '阿哲', 'member', '還沒按播放時說的話'); await wait(300);
    t('剛連上拿到的舊訊息不飛；還沒開始播（封面還在）時的新訊息也不飛，只出現在聊天室', dms().length === 0 && $$('.msg').length === 3, dms().length);
    fake(vid, { paused: false, ended: false, videoWidth: 1920, videoHeight: 1080 }); fire(vid, 'play', 'playing'); await wait(1200);
    const st = $('#stage').getBoundingClientRect(), lr = layer().getBoundingClientRect();
    t('這一層蓋在畫面上面三分之二，不擋滑鼠（點畫面照樣是暫停、播放）', Math.abs(lr.left - st.left) < 2 && Math.abs(lr.top - st.top) < 2 && Math.abs(lr.width - st.width) < 2 && Math.abs(lr.height - st.height * 0.66) < 3 && getComputedStyle(layer()).pointerEvents === 'none', [Math.round(lr.height), Math.round(st.height)]);
    say(4, '阿明', 'member', '畫面很清楚'); await wait(60);
    say(5, '主播甲', 'host', '大家晚安，今天邊吃湯圓邊聊'); await wait(700);
    const two = dms();
    const x1 = two.map((d) => d.getBoundingClientRect().left); await wait(400);
    const x2 = two.map((d) => d.getBoundingClientRect().left);
    t('畫面在播之後的新訊息：聊天室裡多一則，畫面上也飛出同一句話；主播的話前面有「主播」', two.length === 2 && two[0].textContent === '畫面很清楚' && two[1].textContent === '主播大家晚安，今天邊吃湯圓邊聊' && two[1].querySelector('small').textContent === '主播' && !two[0].querySelector('small') && $$('.msg').length === 5, two.map((d) => d.textContent));
    t('字從右邊往左邊移動', x1.length === 2 && x1.every((x, i) => x2[i] < x - 20) && x1[0] < st.right + 2, { x1, x2 });
    t('接連兩則各走一條跑道（上下錯開），不會疊在一起', two.length === 2 && two[1].getBoundingClientRect().top >= two[0].getBoundingClientRect().bottom - 1, two.map((d) => Math.round(d.getBoundingClientRect().top)));
    t('字夠大也看得清楚：白字、有陰影、不換行', two.length === 2 && parseFloat(getComputedStyle(two[0]).fontSize) >= 15 && getComputedStyle(two[0]).whiteSpace === 'nowrap' && getComputedStyle(two[0]).textShadow !== 'none' && getComputedStyle(two[0]).color === 'rgb(255, 255, 255)', two[0] && getComputedStyle(two[0]).fontSize);
    for (let i = 0; i < 60; i++) say(100 + i, '灌水', 'member', '第 ' + i + ' 則一口氣送很多');
    await wait(300);
    t('一口氣來很多則：畫面上不會被字蓋滿（放不下的那幾則只留在聊天室）', dms().length <= 40 && dms().length < 62 && $$('.msg').length === 65, [dms().length, $$('.msg').length]);
    sw.click(); await wait(500);
    t('關掉彈幕：開關變成關著，記在這個瀏覽器裡；畫面上的字整層淡出', sw.getAttribute('aria-checked') === 'false' && localStorage.getItem('oo.danmaku') === '0' && layer().classList.contains('is-off') && getComputedStyle(layer()).opacity === '0' && getComputedStyle(sw.querySelector('.switch')).backgroundColor !== 'rgb(48, 209, 88)', [sw.getAttribute('aria-checked'), getComputedStyle(layer()).opacity]);
    const before = dms().length; say(200, '阿明', 'member', '關掉之後說的話'); await wait(300);
    t('關著的時候：新訊息只出現在聊天室，畫面上不再多字', dms().length <= before && $$('.msg').pop().querySelector('.msg__text').textContent === '關掉之後說的話', [before, dms().length]);
    sw.click(); await wait(3600);
    say(201, '阿明', 'member', '再打開之後'); await wait(400);
    t('再打開：開關回到開著，那一層淡回來，新訊息又飛出來', sw.getAttribute('aria-checked') === 'true' && localStorage.getItem('oo.danmaku') === '1' && !layer().classList.contains('is-off') && getComputedStyle(layer()).opacity === '1' && dms().some((d) => d.textContent === '再打開之後'), dms().map((d) => d.textContent));
    await wait(200);
    t('整個過程沒有改到播放器：還是同一個、沒有變成錯誤說明', $('.stage__player video') === vid && !$('.stage__msg'));
    return out;` },
  { name: '直播頁：彈幕上次關掉了', path: 'live.html?id=l000000000a', init: "try { localStorage.setItem('oo.danmaku', '0'); } catch (e) {}\n" + CHAT + WITH_LIVE(STREAMS_INFO) + MEMBER, js: W + `
    await ready();
    const sock = window.__chat[0], sw = $('#dm-toggle'), vid = $('.stage__player video');
    t('這次進來開關是關著的，那一層看不見', sw.getAttribute('aria-checked') === 'false' && $('.danmaku').classList.contains('is-off') && getComputedStyle($('.danmaku')).opacity === '0');
    fake(vid, { paused: false, ended: false, videoWidth: 1920, videoHeight: 1080 }); fire(vid, 'play', 'playing'); await wait(1200);
    sock.push({ t: 'hello', you: { name: '測試', role: 'member', post: true, mod: false }, list: [], n: 1 });
    sock.push({ t: 'msg', m: { id: 1, at: 1, name: '阿明', role: 'member', text: '來了來了' } }); await wait(300);
    t('關著的時候訊息不飛，聊天室照常', $$('.danmaku .dm').length === 0 && $$('.msg').length === 1);
    return out;` },
  { name: '直播頁：訪客沒有彈幕', path: 'live.html?id=l000000000a', init: CHAT + WITH_LIVE(STREAMS3), js: W + `
    await wait(1500);
    t('訪客看不到播放器，所以沒有彈幕那一層，也看不到開關；聊天室與資訊區照樣看得到', !$('.danmaku') && getComputedStyle($('#dm-toggle')).display === 'none' && !$('#chat').hidden && !!$('#info-host'));
    return out;` },
  { name: '從首頁的直播輪播進直播頁', path: 'index.html', init: WITH_LIVE(STREAMS_SRC) + MEMBER, js: `
    await wait(900);
    $('.hero--live .btn').click();
    return out;`, then: W + `
    await ready();
    t('會員按「進入直播」：前往直播頁，網址帶著那一場的代號，顯示的是同一場', location.pathname.endsWith('/live.html') && new URLSearchParams(location.search).get('id') === 'l000000000a' && $('.about__title').textContent === '甲的節目' && !$('#auth-modal'), location.href);
    t('換頁之後沒有殘留的暫時標記', leftover() === '', leftover());
    return out;` },
  // .ass 字幕（FR-040）：字幕網址是讀不到的假網址，這裡只檢查「沒按播放之前」的樣子與開關；真的畫出字幕要在瀏覽器裡實際播一次
  { name: '播放頁：有 .ass 字幕的影片（還沒按播放）', path: 'watch.html?v=' + FAKE.id, init: catalog({ source: 'test', videos: [{ ...FAKE, subs: SUBS }] }) + MEMBER, js: W + `
    await ready();
    const vid = $('.stage__player video');
    const tr = [...vid.querySelectorAll('track')].map((x) => [x.kind, x.label, x.srclang, x.track.mode]);
    t('每個字幕放一條空的字幕軌：名字是語言，第一個（繁體中文）打開、其他關著', JSON.stringify(tr) === JSON.stringify([['subtitles', '繁體中文', 'zh-Hant', 'showing'], ['subtitles', '日文', 'ja', 'disabled']]), tr);
    t('字幕軌的內容是空的 media/empty.vtt（不會用瀏覽器內建的方式顯示任何字）', [...vid.querySelectorAll('track')].every((x) => x.src.endsWith('/media/empty.vtt')));
    const cb = skin().querySelector('media-captions-button');
    t('播放器出現字幕按鈕', cb && cb.getAttribute('data-availability') === 'available', cb && cb.getAttribute('data-availability'));
    const cv = $('canvas.subs');
    t('影片後面有一層字幕畫布，影片還沒開始播時看不到、滑鼠點得穿', cv && cv.previousElementSibling === vid && css(cv, 'opacity') === '0' && css(cv, 'pointer-events') === 'none', cv && [css(cv, 'opacity'), css(cv, 'pointer-events')]);
    t('沒按播放之前：不下載字幕元件、字型與字幕檔', !performance.getEntriesByType('resource').some((e) => /vendor\\/jassub|\\/sub\\//.test(e.name)), performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /jassub|\\/sub\\//.test(n)));
    t('網站上的字幕資料只有網址、語言、名字（沒有檔名）', JSON.stringify(SITE.byId('${FAKE.id}').subs) === JSON.stringify(${JSON.stringify(SUBS)}));
    vid.querySelectorAll('track')[0].track.mode = 'disabled'; vid.querySelectorAll('track')[1].track.mode = 'showing';
    await wait(200);
    t('換成日文：記在這台瀏覽器（名字與語言，下次進來直接開日文；母版-FR-008）', (() => { try { const p = JSON.parse(localStorage.getItem('oo.subs')); return p.label === '日文' && p.lang === 'ja'; } catch (e) { return false; } })(), localStorage.getItem('oo.subs'));
    vid.querySelectorAll('track')[0].track.mode = 'showing';
    await wait(200);
    t('兩條同時被打開（瀏覽器自己自動選字幕時會這樣）：保留原本開著的日文，關掉另一條', [...vid.querySelectorAll('track')].map((x) => x.track.mode).join() === 'disabled,showing', [...vid.querySelectorAll('track')].map((x) => x.track.mode));
    fire(vid, 'error'); await wait(900);
    t('影片播不了、播放器被換成說明：字幕軌與畫布一起拿掉', !$('canvas.subs') && !$('track') && !!$('#retry'), [!!$('canvas.subs'), !!$('track'), !!$('#retry')]);
    return out;` },
  { name: '播放頁：字幕上次關掉了', path: 'watch.html?v=' + FAKE.id, init: "try { localStorage.setItem('oo.subs', 'off'); } catch (e) {}\n" + catalog({ source: 'test', videos: [{ ...FAKE, subs: SUBS }] }) + MEMBER, js: W + `
    await ready();
    const modes = [...$$('.stage__player track')].map((x) => x.track.mode);
    t('上次關掉：兩條都關著，字幕按鈕還在（可以再打開）', modes.join() === 'disabled,disabled' && skin().querySelector('media-captions-button').getAttribute('data-availability') === 'available', modes);
    t('畫布是關著的樣子', $('canvas.subs').classList.contains('is-off'));
    return out;` },
  { name: '播放頁：上次選的語言這支影片沒有', path: 'watch.html?v=' + FAKE.id, init: "try { localStorage.setItem('oo.subs', '英文'); } catch (e) {}\n" + catalog({ source: 'test', videos: [{ ...FAKE, subs: SUBS }] }) + MEMBER, js: W + `
    await ready();
    const modes = [...$$('.stage__player track')].map((x) => x.track.mode);
    t('改開第一個（繁體中文）', modes.join() === 'showing,disabled', modes);
    return out;` },
  { name: '播放頁：沒有字幕的影片', path: 'watch.html?v=' + FAKE.id, init: LIVE + MEMBER, js: W + `
    await ready();
    const a = skin().querySelector('media-captions-button').getAttribute('data-availability');
    t('沒有字幕軌、沒有字幕畫布、播放器的字幕按鈕不能用', !$('track') && !$('canvas.subs') && a !== 'available', a);
    return out;` },
  { name: '首頁：沒有直播在播', path: 'index.html', init: WITH_LIVE([]) + MEMBER, js: `
    await wait(700);
    const side = $$('#side .nav > .nav__item').map((x) => x.textContent.trim());
    t('沒有直播：首頁的內容和原本一樣（沒有直播輪播、動畫輪播在最上面、圖的上緣沒有多一層淡出）', !$('.hero--live') && $('#hero-text').closest('.hero').id === 'top' && !$('.hero__fade') && Math.round($('#top').getBoundingClientRect().top) === 0);
    t('沒有直播：側欄的「直播」還在（永遠都在，可以點進去），只是沒有紅點', side.includes('直播') && $('#side [data-nav="live"]').getAttribute('href') === 'live.html' && !$('.live-dot'), side);
    return out;` },
];
