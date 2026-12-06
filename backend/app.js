/*
 * 後台的核心：網站與管理端向它要資料
 * ------------------------------------------------------------
 *   /api/catalog.js   片庫清單。網站載入時先讀它。
 *   /media/影片代號    影片內容，支援拖進度。
 *   /art/圖片代號      影片的 logo、橫幅、縮圖（放在影片旁邊的圖片）。
 *   /frame/名字.jpg    沒有縮圖的影片，從它截出來的第一幀（FR-047，見 backend/frames.js）。任何人都拿得到，和縮圖一樣。
 *   /pic/檔名          廣告版位的圖片（母版-FR-007，見 backend/spots.js）。任何人都拿得到；現在正在顯示的廣告跟著片庫清單一起給（spots）。
 *   /sub/字幕代號      影片旁邊的 .ass 字幕（FR-040）。和影片內容同一條規則：只給登入的會員與管理員。
 *                     一律由後台轉送（字幕很小；而且播放頁要用程式讀它，PikPak 的臨時網址不允許別的網站用程式讀）。
 *                     MKV 內建的文字字幕（母版-FR-008）也從這裡給，第一次要時才抽出來存進 R2；
 *                     字型是 /sub/字幕代號/f第幾個（外掛的字幕也帶得到同一支影片抽好的字型）。見 backend/mkvsubs.js
 *   /api/admin/…      管理端（見 backend/admin.js）。
 *   /api/auth/…、/api/me/…   會員：註冊、登入、觀看進度（見 backend/members.js）。
 *   /api/streams/直播代號/poster   正在播的直播的畫面，給首頁的直播輪播當底圖（見 backend/streams.js）。
 *                             正在播的直播清單不另外開網址，跟著片庫清單一起給（streams）。
 *   /api/subs/影片代號  這支影片的字幕清單（FR-057）：MKV 還沒查過裡面有哪幾條字幕的，這時才查（觀眾點開影片時，播放頁來問）。
 *                     和影片內容同一條規則。查到的存回共用的掃描結果，下一個人打開就不用再查
 *   /api/seen         流量統計：網站的頁面送來「看了哪一頁、開始播放、看了多久」（母版-FR-006，見 backend/stats.js）。
 *                     管理端看統計是 /api/admin/stats（經過管理端的登入檢查）。
 *
 * 這份程式不管跑在哪裡都一樣：自己的電腦（tools/dev.mjs）或 Cloudflare（backend/worker.js）。
 * 帳密、資料庫、要讀哪個資料夾，都由外面傳進來（cfg），這裡不保存、不印出。
 * 影片的檔名與在網路硬碟裡的位置，不會送到網站上（只有登入後的管理端看得到）。
 *
 * 有資料庫（cfg.db）時：網站只看得到管理端「已上架」的影片，內容以管理端填的為準；
 *   影片內容只有登入的會員（或管理員）拿得到；片庫清單會順便帶上「目前登入的是誰」與他的觀看進度。
 * 沒有資料庫時：PikPak 資料夾裡的影片全部顯示（最早的做法，保留給沒有資料庫的情況）。
 *
 * 影片有兩個來源（FR-041）：PikPak（下面兩種送法），與 R2（cfg.media 是 R2 儲存桶；獨立的上片管線，見 backend/r2.js）。
 *   R2 的影片、圖片、字幕一律由後台從儲存桶送，沒有直連。網址一樣是 /media、/art、/sub 加代號，網站不用分辨是哪一種。
 *
 * PikPak 的檔案有兩種送法（cfg.mode）：
 *   relay     轉送：後台邊從 PikPak 讀、邊送給瀏覽器。
 *   redirect  直連：後台只告訴瀏覽器 PikPak 的臨時網址，檔案從 PikPak 直接到瀏覽器。正式網站用這個。
 */
import { scanLibrary, openMedia, resolveLink } from './pikpak.js';
import { makeStore } from './store.js';
import { merge, movedVideos, publicCatalog, adminState, sizeText } from './library.js';
import { makeAdmin } from './admin.js';
import { makeSessions } from './auth.js';
import { makeMembers, publicMember, modeOf } from './members.js';
import { makeAniList } from './anilist.js';
import FEATURES from './features.js';
import { makeStreams } from './streams.js';
import { makeR2, withR2, isR2 } from './r2.js';
import { makeWm, wmInfo, wmActive } from './wm.js';
import { makeFrames } from './frames.js';
import { makeStats, partsOf, DEFAULT_TZ } from './stats.js';
import { makeSpots, spotsPublic, spotsAdmin } from './spots.js';
import { makeMkvSubs, PROBE_V } from './mkvsubs.js';
import { pack, unpack, PACK_LIMIT } from './pack.js';

// 副檔名對應的內容類型。PikPak 給的類型是通用的二進位檔，轉送時自己補上正確的。
const TYPES = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm',
  png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', avif: 'image/avif',
};
const reason = (e) => (e.status === 401 || e.status === 403 ? 'auth' : e.status === 404 ? 'folder' : 'offline');

export function createApp(cfg) {
  let cache = null;               // 這一台後台手上的掃描結果（見下面「PikPak 的掃描結果」）
  const nfoCache = new Map();     // .nfo 的內容，檔案沒改就不重讀
  const links = new Map();        // 檔案位置 → 臨時網址（直連時用）
  const store = cfg.db ? makeStore(cfg.db) : null;
  const sessions = makeSessions(cfg.adminHash);
  const members = store && makeMembers({ store, passwordRounds: cfg.passwordRounds });
  // 直播：要有資料庫（綁定存在那裡）與 Cloudflare Stream 的客戶子網域（cfg.streamHost）才有；沒有就是整站沒有直播
  const streams = store && cfg.streamHost ? makeStreams({ store, host: cfg.streamHost, fetcher: cfg.streamFetch, ttl: cfg.streamTtl }) : null;
  // MKV 內建的字幕（母版-FR-008）：掃描時查有哪幾條，第一次要時才抽；抽好的存在 R2（沒有 R2 時這一台自己記著）。見 backend/mkvsubs.js
  const mkvSubs = makeMkvSubs({ cfg, bucket: cfg.media || null, store });
  // R2 的影片（FR-041）：獨立的一條上片管線，見 backend/r2.js。要有資料庫與 R2 儲存桶（cfg.media）才有；沒有就是整站沒有 R2 的影片
  const r2 = store && cfg.media ? makeR2({ bucket: cfg.media, store, subs: mkvSubs }) : null;
  // 隱形水印（FR-043）：R2 影片的可選項目，見 backend/wm.js。有 R2 才有
  const wm = r2 ? makeWm({ store, bucket: cfg.media }) : null;
  // 第一幀縮圖（FR-047）：圖存在 R2 儲存桶，所以也要有 R2 才有；沒有就是沒有縮圖的影片照舊用橫幅
  const frames = store && cfg.media ? makeFrames({ store, bucket: cfg.media }) : null;
  // 是不是管理員：這台電腦開發時免登入、用管理端密碼登入、或是有「管理員」身分的會員
  const isAdmin = async (request, me) => !!cfg.adminOpen || (await sessions.check(request)) || (me || (await members.memberOf(request)))?.role === 'admin';
  // 流量統計（母版-FR-006）：要有資料庫才有，見 backend/stats.js。
  // 看的人是誰：管理員自己的瀏覽不算（用管理端密碼登入、或管理員身分的會員；這台電腦「免登入」的開發模式不算管理員，才看得到數字）
  const stats = store && makeStats({
    db: cfg.db, store, clock: cfg.clock,
    who: async (request) => {
      if (await sessions.check(request)) return 'admin';
      const me = await members.memberOf(request);
      return me ? (me.role === 'admin' ? 'admin' : 'member') : 'guest';
    },
  });
  // 廣告版位（母版-FR-007）：設定存在資料庫、圖片存在 R2 儲存桶，所以兩樣都要有才有；沒有就是整站沒有廣告。
  // 起訖日期照流量統計的時區算「今天」（和流量頁的每一天同一個定義）
  const today = async () => partsOf((cfg.clock || Date.now)(), stats ? await stats.tz() : DEFAULT_TZ).day;
  const spots = store && cfg.media ? makeSpots({ store, bucket: cfg.media, today }) : null;

  /*
   * PikPak 的掃描結果（裡面有哪些影片與圖片）存一份在資料庫，每一台後台共用（FR-039）。
   * 以前每一台後台各記各的、超過一分鐘就自己重掃，而 Cloudflare 上同時有很多台、隨時會換新的，
   * 結果是網站的片庫清單常常要先等一輪 PikPak（實測中位 1.6 秒）才回應。
   * cache 是這一台手上的那一份；at 是掃描的時間，用它和資料庫裡那一份比新舊。
   */
  const STALE = 60000;            // 掃描結果超過一分鐘就算舊了
  const EMPTY = { at: 0, videos: [], assets: new Map(), byId: new Map() };
  // 把一份掃描結果（剛掃到的，或從資料庫讀回來的）變成這一台手上的那一份
  const adopt = (data) => (cache = { at: data.at, root: data.root, videos: data.videos, assets: new Map(data.assets), byId: new Map(data.videos.map((v) => [v.id, v])) });

  // 資料庫裡存的那一段 → 一份掃描結果（FR-057 起是壓縮過的；以前沒壓縮的也讀得懂，見 backend/pack.js）
  const fromRaw = async (raw) => JSON.parse(await unpack(raw));

  // 把一份新的掃描結果存進資料庫給每一台用，並換成這一台手上的那一份
  async function share(data) {
    if (store) {
      // 壓縮後再存（FR-057）：以前沒壓縮、超過 600 KB 就不存，影片一多每一台都要各自重新掃描。
      // 資料庫一格最多放 2 MB；壓縮後還是太大才不存（這一台自己記著，其他台各自掃描，只是慢）
      const packed = await pack(JSON.stringify(data));
      if (packed.length < PACK_LIMIT) await store.saveScan(data.at, packed).catch(() => {});
      else console.warn('[scan] 掃描結果壓縮後仍太大，這次不存進資料庫：', packed.length);
    }
    return adopt(data);
  }
  // 真的去掃描 PikPak，並存進資料庫給每一台用。
  // R2 的影片不用重新列儲存桶：把上片管線存好的那一份併進來（FR-041）
  async function rescan() {
    const { videos, assets, root } = await scanLibrary(cfg, nfoCache);
    // MKV 內建的字幕（母版-FR-008；原站 FR-054）：掃描時只沿用查過的，不讀任何影片檔。
    // 還沒查過的，等觀眾點開那一集時才查（母版-FR-009；原站 FR-057，/api/subs/影片代號）。以前掃描時順便查新的，每一輪最多多等 15 秒，
    // 管理端打開時要等掃描做完才看得到畫面，影片一多就整頁空白好幾秒
    const prev = await latestVideos();
    const part = r2 ? await r2.load().catch(() => null) : null;
    await mkvSubs.attach(videos, assets, prev, { limit: 0 }).catch(() => {});
    return share(withR2({ at: Date.now(), root, videos, assets: [...assets] }, part));
  }
  // 沿用查過的 MKV 字幕時，拿最新的那一份比：別台後台剛查到、存回資料庫的，不會因為這一台手上的比較舊而丟掉
  async function latestVideos() {
    if (store) {
      try {
        const s = await store.loadScanWithAt(cache ? cache.at : null);
        if (s.raw && (!cache || s.at > cache.at)) return (await fromRaw(s.raw)).videos;
      } catch { /* 讀不到就用手上的 */ }
    }
    return cache ? cache.videos : [];
  }
  // R2 的上片管線同步（FR-041）：重新列一次儲存桶，把新的那一份併進共用的掃描結果。
  // PikPak 的部分沿用資料庫裡共用的那一份，不為了 R2 重掃（R2 的影片不靠 PikPak）；全新的資料庫會先掃一次，掃不到就從空的開始
  // 時間只比原本那一份多 1 毫秒：夠讓別台後台知道「有新的」而換上（它們比的是誰比較新），
  // 又不會把 PikPak 的掃描時間變成「剛剛」——那會讓過期的 PikPak 清單被當成新的，PikPak 連不上時管理端還誤顯示正常
  async function syncR2() {
    const part = await r2.sync();
    const base = (await library('db').catch(() => null)) || EMPTY;
    await share(withR2({ at: (base.at || 0) + 1, root: base.root, videos: base.videos, assets: [...base.assets] }, part));
    return part;
  }

  /*
   * 點開影片才查 MKV 內建的字幕（FR-057）
   * 掃描與 R2 同步都不再讀影片檔；播放頁打開一支還沒查過的 MKV 時來問（/api/subs/影片代號），這時才讀檔頭與索引（約 0.3 到 1 MB）。
   * 查到的寫回共用的掃描結果（PikPak 的）或 R2 的同步結果（R2 的），之後片庫清單直接帶著，下一個人打開就不用再查。
   * 同一台後台同時有好幾個人打開同一支，只查一次。
   */
  const probing = new Map();
  const needsProbe = (v) => v && v.ext === 'mkv' && !(v.mkv && v.mkv.v === PROBE_V);
  // 改共用的那一份：讀資料庫最新的一份 → change(data) → 時間沒被別台換掉才存（被換掉就重讀再改一次）
  async function patchShared(change) {
    if (!store) { if (cache) { const data = { at: cache.at, root: cache.root, videos: cache.videos, assets: [...cache.assets] }; if (await change(data)) adopt(data); } return; }
    for (let i = 0; i < 3; i++) {
      const s = await store.loadScanWithAt();
      if (!s.raw) return;
      const data = await fromRaw(s.raw);
      if (!(await change(data))) return;
      data.at = s.at + 1;   // 和 R2 同步一樣只多 1 毫秒：別台知道「有新的」而換上，又不把 PikPak 的掃描時間變成「剛剛」
      const packed = await pack(JSON.stringify(data));
      if (packed.length >= PACK_LIMIT) return;
      if (await store.saveScanIf(data.at, packed, s.at)) { adopt(data); return; }
    }
  }
  async function probeNow(v) {
    const mkv = await mkvSubs.probe(v, { retries: 1 });   // 讀不到（逾時、斷線）會丟出錯誤：不記下來，下一個人打開時再查
    const same = (x) => x.path === v.path && x.bytes === v.bytes && x.modified === v.modified;
    if (v.source === 'r2') {
      if (!r2) return;
      const part = await r2.keepMkv(v, mkv);
      if (part) await patchShared(async (data) => { Object.assign(data, withR2(data, part)); return true; });
      return;
    }
    await patchShared(async (data) => {
      const x = data.videos.find(same);
      if (!x) return false;
      const assets = new Map(data.assets);
      await mkvSubs.attach([x], assets, [{ ...x, mkv }], { limit: 0 });
      data.assets = [...assets];
      return true;
    });
  }
  // 這支影片（片庫裡的那一份），需要的話先查好它的 MKV 字幕。回傳 { video, checked 查好了沒 }；找不到回傳 null
  async function withSubs(id) {
    let lib = await library(false), v = lib.byId.get(id);
    if (!v && store) { lib = await library('db'); v = lib.byId.get(id); }
    if (!v) return null;
    if (!needsProbe(v)) return { video: v, checked: true };
    if (!probing.has(id)) probing.set(id, probeNow(v).finally(() => probing.delete(id)));
    try { await probing.get(id); } catch (e) {
      console.warn('[mkvsubs] 點開時查不到，下一次打開再查：', id, (e && (e.name || e.message)) || e);   // 記錄裡只有影片代號，沒有檔名
      return { video: v, checked: false };
    }
    const now = (await library(false)).byId.get(id) || v;
    return { video: now, checked: !needsProbe(now) };
  }

  // 在背景重新掃描。先在資料庫佔位，半分鐘內已經有別台在掃就不重複掃。失敗就繼續用舊的那一份，下一次再試
  async function refresh() {
    try { if (await store.claimScan(Date.now(), 30000)) await rescan(); } catch { /* 下一次再試 */ }
  }

  // 給「送影片、送圖片」與沒有資料庫時用：拿一份掃描結果。
  //   how：false 手上有就用手上的；'db' 重新向資料庫要共用的那一份；true 重新掃描 PikPak
  async function library(how) {
    if (!store) {   // 沒有資料庫：只記在這一台，一分鐘內不重掃（最早的做法）
      if (how !== true && cache && Date.now() - cache.at < STALE) return cache;
      return rescan();
    }
    if (how === true) return rescan();
    if (how !== 'db' && cache) return cache;
    const raw = await store.loadScan();
    return raw ? adopt(await fromRaw(raw)) : rescan();
  }

  /*
   * PikPak 的影片加上資料庫的設定。第一次使用資料庫時，把 PikPak 裡現有的影片全部設成「已上架」，網站看起來和以前一樣。
   * how：這一次要多新的 PikPak 清單
   *   true     一定重新掃描（管理端按「重新讀取 PikPak」）
   *   'fresh'  超過一分鐘就先重新掃描再回應（打開管理端：管理員要看到剛放進去的檔案）
   *   'lazy'   先用記著的那一份馬上回應；超過一分鐘的話，回應之後在背景重新掃描，下一次就是新的（網站的片庫清單，FR-039）
   *   'keep'   記著的那一份不管多久都用（存完東西回傳資料：存的是設定，PikPak 裡的檔案沒有變，FR-037）
   * later：把「回應之後才做的事」交出去的方法（Cloudflare 上是 waitUntil，不交出去的話回應一送出工作就被中斷）；
   *        沒給就讓它自己在背景跑（這台電腦）
   */
  async function combined(how, admin = false, later = null) {
    // 全部資料一趟讀完（管理端要的會員、直播等也在這一趟），資料庫裡共用的掃描結果也順便看：比手上的新才換
    const read = () => store.snapshot({ admin, scanAt: cache ? cache.at : 0 });
    let snap = await read();
    if (snap.scan.raw && snap.scan.at > (cache ? cache.at : 0)) { try { adopt(await fromRaw(snap.scan.raw)); } catch { /* 存壞了就當成沒有，下面會重掃 */ } }
    let lib = cache, error = null;
    const old = !lib || Date.now() - lib.at > STALE;
    if (how === true || !lib || (how !== 'keep' && how !== 'lazy' && old)) {
      // 掃不到（PikPak 連不上、帳密不對）：有上一次的就繼續用上一次的，並把原因帶出去
      try { lib = await rescan(); } catch (e) { error = reason(e); lib = lib || EMPTY; }
    } else if (how === 'lazy' && old) {
      const job = refresh();
      if (later) later(job);
    }
    // lib.root：PikPak 真的掃到過才算數。手上只有 R2 那一份時（PikPak 還沒掃成功過）先不做，免得把「第一次」用掉、PikPak 的影片之後不會自動上架
    if (!snap.settings.bootstrapped && !error && (lib.root || !r2)) {
      // 只有 PikPak 的影片：R2 的影片一律從草稿開始，由上片管線登記（FR-041）。
      // 「資料庫裡還沒有影片」也只看 PikPak 的：先登記過 R2 的草稿，不算
      if (!snap.videos.some((r) => !isR2(r.path)) && lib.videos.length) await store.importVideos(lib.videos.filter((v) => v.source !== 'r2').map((v) => ({ id: v.id, path: v.path })), 'published');
      await store.setSetting('bootstrapped', true);
      snap = await read();
    }
    // 檔案被搬到別的資料夾（例如改成一部作品一個資料夾）：把原本的設定接到新的位置，不必重新匯入、重新上架
    if (!error && lib.videos.length) {
      // R2 的影片不參加（FR-041）：兩條線各管各的，不會因為檔名一樣，就把 PikPak 影片的設定（包含「已上架」）接到 R2 的影片上
      const moved = movedVideos(lib.videos.filter((v) => v.source !== 'r2'), snap.videos.filter((r) => !isR2(r.path)));
      if (moved.length) {
        for (const m of moved) await store.moveVideo(m.from, m.to, m.path);
        snap = await read();
      }
    }
    return { lib, snap, items: merge(lib, snap), error };
  }

  // 片庫裡的一支 MKV（管理端準備內建字幕用）。手上那一份沒有就向資料庫要共用的那一份
  async function mkvVideo(id) {
    let v = (await library(false)).byId.get(id);
    if (!v && store) v = (await library('db')).byId.get(id);
    if (!v || v.ext !== 'mkv') throw Object.assign(new Error('找不到這支 MKV。'), { status: 404 });
    return v;
  }

  const admin = store && makeAdmin({
    store,
    adminHash: cfg.adminHash,
    isAdmin,
    members,
    anilist: makeAniList(),            // 整理管理端頁面交來的 AniList 資料（backend/anilist.js）；後台不自己連 AniList
    ai: cfg.ai || null,                // Workers AI：把英文介紹翻成日文。沒有時改用日文維基百科的介紹
    r2: r2 && { handle: r2.handle, sync: syncR2, remove: r2.remove },   // R2 的上片管線（FR-041）與刪除（FR-042）；沒有接上 R2 儲存桶時是 null
    wm,                                // 隱形水印（FR-043）；沒有接上 R2 儲存桶時是 null
    frames,                            // 第一幀縮圖（FR-047）；沒有接上 R2 儲存桶時是 null
    stats,                             // 流量統計（母版-FR-006）：/api/admin/stats/…
    spots,                             // 廣告版位（母版-FR-007）：/api/admin/spots/…；沒有接上 R2 儲存桶時是 null
    // MKV 內建的字幕（母版-FR-008）：/api/admin/subs/…。管理端頁面在背景替還沒抽好的影片準備（請後台抽，或交瀏覽器抽好的）
    subs: {
      prepare: async (id) => {
        const v = await mkvVideo(id);
        try { await mkvSubs.ensure(v); } catch (e) {
          if (e.status) throw e;   // 自己判斷的（沒有字幕、看不懂…）照原本的說
          // 讀影片檔逾時、斷線：說清楚是哪裡讀不到（管理端寫在「字幕」一段，PikPak 的會出現「用這台電腦準備」）
          throw Object.assign(new Error(`${isR2(v.path) ? 'R2' : 'PikPak'} 太慢或暫時連不上`), { status: 502 });
        }
        return { ok: true };
      },
      putFile: async (id, name, buf) => mkvSubs.putFile(await mkvVideo(id), name, buf),
      finish: async (id, info) => mkvSubs.finish(await mkvVideo(id), info),
    },
    // 現況：合併好的影片清單與資料庫的全部設定（改影片、匯入前先看一眼用）
    load: async (how) => { const { items, snap } = await combined(how); return { items, snap }; },
    state: async (how) => {
      const { items: every, snap, error } = await combined(how, true);
      // R2 的影片不走「從 PikPak 匯入」：還沒登記的（上片管線傳到一半）先不列出來，同步完就會登記成草稿（FR-041）
      const items = every.filter((v) => !(v.source === 'r2' && v.status === 'new'));
      const lives = new Map(snap.lives.map((l) => [l.member_id, l]));   // 一個帳號一個直播：用會員代號就找得到
      return {
        // 來源狀態：PikPak 連不連得上、讀的是哪個資料夾、裡面有幾支影片、清單是什麼時候讀的；
        // r2 是有沒有接上 R2 儲存桶、裡面有幾支影片（沒接上是 null）
        ...adminState(items, snap, { ok: !error, error, root: cfg.root, files: items.filter((v) => !v.missing && v.source !== 'r2').length, scannedAt: cache && cache.root ? new Date(cache.at).toISOString() : null, direct: cfg.mode === 'redirect',   // cache.root：PikPak 真的讀成功過才有時間；手上只有 R2 那一份時是「還沒讀過」
          r2: r2 ? { files: items.filter((v) => v.source === 'r2' && !v.missing).length } : null }),
        stats: snap.stats,
        members: snap.members.map((m) => ({ id: m.id, email: m.email, name: m.name, status: m.status, role: m.role, invite: m.invite, createdAt: m.created_at, lastLoginAt: m.last_login_at,
          // 這個帳號的直播（沒有綁就是 null）：直播代號、Cloudflare 的直播輸入識別碼、節目名稱
          live: lives.has(m.id) ? { id: lives.get(m.id).id, inputId: lives.get(m.id).input_id, title: lives.get(m.id).title, about: lives.get(m.id).about || '', bio: lives.get(m.id).bio || '' } : null })),
        // 即時輸入的清單（Cloudflare 上有哪些）：memberId 是 null 的就是待用的，「綁定直播」從這些裡面挑
        liveInputs: snap.liveInputs.map((i) => ({ id: i.input_id, name: i.name, createdAt: i.created_at, memberId: i.member_id || null })),
        invites: snap.invites.map((i) => ({ code: i.code, note: i.note || '', maxUses: i.max_uses, used: i.used })),
        registration: modeOf(snap.settings),
        // 這個版本打開了哪些可選的功能（backend/features.js）：管理端照這個決定要不要顯示入口
        features: { anilist: !!FEATURES.anilist },
        // 廣告版位（母版-FR-007）：四個版位的設定與現在的狀態；沒有接上 R2 儲存桶時是 null（管理端「廣告」頁照實說）
        spots: spots ? spotsAdmin(snap.settings.spots, await today()) : null,
      };
    },
  });

  // 片庫清單：寫成一小段程式，網頁用一行 <script> 就能在其他程式執行前拿到資料
  async function catalogScript(request, later) {
    let data;
    try {
      if (store) {
        // 'lazy'：用記著的 PikPak 清單馬上回應，不讓每個來看網站的人等掃描；清單舊了就在背景更新（FR-039）
        const { items, snap, error, lib } = await combined('lazy', false, later);
        // 掃不到 PikPak、手上也沒有任何一份（第一次）：照實說原因。有上一次的就照常顯示
        data = error && !lib.at ? { source: 'pikpak', videos: [], error } : publicCatalog(items, snap);
        // 會員：目前登入的是誰、他的觀看進度、現在的註冊方式（網站據此決定註冊視窗的樣子）
        const me = await members.memberOf(request);
        Object.assign(data, { auth: true, me: publicMember(me), progress: me ? await store.progressOf(me.id) : {}, registration: modeOf(snap.settings) });
        // 正在播的直播（一個帳號一個）。問不到就當成沒有，不影響片庫清單。
        // 播放用的網址只給登入的會員與管理員（和影片內容同一條規則）
        data.streams = streams ? await streams.list(!!me || (await isAdmin(request, me))).catch(() => []) : [];
        // 廣告版位（母版-FR-007）：只帶現在正在顯示的（開著、有圖、今天在起訖日期之內）。訪客與會員都一樣
        data.spots = spots ? spotsPublic(snap.settings.spots, await today()) : {};
      } else {
        const { videos } = await library();
        data = {
          source: 'pikpak',
          videos: videos.map((v) => ({
            id: v.id, src: '/media/' + v.id, ext: v.ext, size: sizeText(v.bytes), date: v.date,
            kind: v.kind, title: v.title, epTitle: v.epTitle, season: v.season, episode: v.episode,
            plot: v.plot, year: v.year, logo: v.logo, banner: v.banner, thumb: v.thumb,
            subs: v.subs && v.subs.length ? v.subs : undefined,
          })),
        };
      }
    } catch (e) {
      // 讀不到時仍然回應，讓網站顯示原因，而不是退回示範資料
      data = { source: 'pikpak', videos: [], error: reason(e) };
    }
    return new Response('window.OO_CATALOG = ' + JSON.stringify(data) + ';\n', {
      headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }

  // /api/subs/影片代號（FR-057）：{ subs 和片庫清單裡同一種寫法, checked 這支 MKV 查好了沒（false：這次讀不到，下次打開再查） }
  async function subsList(request, id) {
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', Vary: 'Cookie' } });
    try {
      let row = null;
      if (store) {
        // 先看人，再查檔案：沒資格看這支影片的人，不會讓後台去讀 PikPak
        const me = await members.memberOf(request);
        const admin = await isAdmin(request, me);
        if ((await store.statusOf(id)) !== 'published') { if (!admin) return json({ error: 'not found' }, 404); }
        else if (!me && !admin) return json({ error: '請先登入' }, 401);
        row = await store.wmOf(id).catch(() => null);
      }
      const got = await withSubs(id);
      if (!got) return json({ error: 'not found' }, 404);
      const v = got.video, fp = `${v.bytes}-${v.modified}`;
      const ready = store ? (await store.subsReadyOf(id)) === fp : false;
      // 和片庫清單（backend/library.js）同樣的整理：抽好的標 ready；開了隱形水印的不列要從影片檔讀的圖片字幕
      let subs = (v.subs || []).map((x) => (x.from === 'mkv' && x.format === 'ass' && ready ? (({ prep, ...rest }) => ({ ...rest, ready: true }))(x) : x));
      if (wmActive(wmInfo(row && row.wm))) subs = subs.filter((x) => x.format !== 'pgs');
      return json({ subs, checked: got.checked });
    } catch (e) {
      return json({ error: 'upstream error' }, e.status >= 400 ? e.status : 502);
    }
  }

  // 把一個檔案送給瀏覽器（直連或轉送）
  async function send(request, path, ext, mode, image, sub = false) {
    if (sub) {
      // 字幕：原封不動轉送，文字編碼（UTF-8、UTF-16、GBK、Big5）由播放頁自己判斷（site/js/subs.js）
      const up = await openMedia(cfg, path, { signal: request.signal });
      if (!up.ok) { await up.body?.cancel().catch(() => {}); return new Response('upstream error', { status: up.status >= 400 ? up.status : 502 }); }
      // 網址帶著字幕檔的版本（?v=，母版-FR-008）：換了檔案網址就不同，可以記久一點；沒帶的（舊的網頁）照舊只記 10 分鐘
      const keep = new URL(request.url).searchParams.has('v') ? 'private, max-age=86400' : 'private, max-age=600';
      // 先整份讀進來再送（字幕很小，最大幾 MB）：直接接著上游的串流送，中間又要等 R2 查字型時，
      // 這台電腦的 Node 偶爾會把沒人參考的上游回應回收、順手取消它的內容，字幕就送不出去（2026-11-22 檢查時遇到）
      if (request.method === 'HEAD') { await up.body?.cancel().catch(() => {}); return new Response(null, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': keep, Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' } }); }
      const buf = await up.arrayBuffer();
      return new Response(buf, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': keep, Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff', 'Content-Length': String(buf.byteLength) } });
    }
    if (mode === 'redirect') {
      let hit = links.get(path);
      if (!hit || hit.until < Date.now()) {
        const url = await resolveLink(cfg, path);
        hit = url ? { url, until: Date.now() + 10 * 60 * 1000 } : null;
        if (hit) links.set(path, hit);
      }
      // Vary: Cookie：瀏覽器記住的轉址只在同一個登入狀態下有效，登出之後不會沿用
      if (hit) return new Response(null, { status: 302, headers: { Location: hit.url, 'Cache-Control': 'private, max-age=300', Vary: 'Cookie' } });
      // 拿不到臨時網址，就退回轉送
    }
    const head = request.method === 'HEAD';
    const up = await openMedia(cfg, path, { range: request.headers.get('range') || undefined, method: head ? 'HEAD' : 'GET', signal: request.signal });
    const headers = new Headers({
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': image ? 'private, max-age=600' : 'private, no-store',
    });
    for (const k of ['content-length', 'content-range']) {
      const x = up.headers.get(k);
      if (x) headers.set(k, x);
    }
    return new Response(head ? null : up.body, { status: up.status, headers });
  }

  /*
   * 聊天室的通行證：這個請求的人是誰、能不能發言、能不能刪別人的訊息。
   * 聊天室本身（backend/chat-room.js）跑在 Cloudflare 的另一個執行環境裡，讀不到登入狀態，所以由這裡先查好交給它。
   * 正式站的入口（worker-core.js）與這台電腦的開發伺服器（tools/dev.mjs）都呼叫這一個，判斷只有一套。
   *   status 404：沒有這場直播，或它沒有在播（沒在播就沒有聊天室）
   *   who.role：host 主播（這場直播綁的那個帳號）、admin 管理員、member 會員、guest 訪客（只能看）
   *   session：這一場的代號。換了一場，聊天室會把上一場的內容清掉
   */
  async function chat(request, liveId) {
    const s = streams ? await streams.find(liveId) : null;
    if (!s) return { status: 404 };
    const me = await members.memberOf(request);
    const admin = await isAdmin(request, me);
    const who = me ? { id: me.id, name: me.name, role: me.id === s.member ? 'host' : admin ? 'admin' : 'member', post: true, mod: admin }
      : admin ? { id: 'admin', name: '管理員', role: 'admin', post: true, mod: true }   // 用管理端密碼登入、沒有會員身分
      : { id: '', name: '', role: 'guest', post: false, mod: false };
    return { status: 200, who, session: s.video || s.id };
  }

  handle.chat = chat;   // 後台除了處理請求的 handle，另外帶著 chat 這個工具
  return handle;

  // 回傳 null 代表「這個網址不歸後台管」，由呼叫的人去找網站的檔案
  // later：把「回應之後才做的事」交出去的方法（Cloudflare 上是 waitUntil）；這台電腦不用給
  async function handle(request, later = null) {
    const url = new URL(request.url);
    if (url.pathname === '/api/catalog.js') {
      return request.method === 'GET' ? catalogScript(request, later) : new Response(null, { status: 405 });
    }
    // 流量統計（母版-FR-006）：網站的頁面送來的一件事。寫進資料庫的工作交給 later，回應不用等它
    if (url.pathname === '/api/seen') return stats ? stats.hit(request, url, later) : new Response('not found', { status: 404 });
    if (url.pathname.startsWith('/api/admin/') || url.pathname === '/api/admin') {
      if (!admin) return new Response(JSON.stringify({ error: '後台沒有接上資料庫。' }), { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
      return admin(request, url);
    }
    if (members && (url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/api/me/'))) return members.handle(request, url);
    const poster = url.pathname.match(/^\/api\/streams\/(l[0-9a-f]{10})\/poster$/);
    if (poster) return streams && request.method === 'GET' ? streams.poster(poster[1]) : new Response('not found', { status: 404 });
    // 這支影片的字幕清單（FR-057）：還沒查過的 MKV 這時才查。誰能拿和影片內容同一條規則
    const subsAsk = url.pathname.match(/^\/api\/subs\/([0-9a-f]{12})$/);
    if (subsAsk) {
      if (request.method !== 'GET') return new Response(null, { status: 405 });
      return subsList(request, subsAsk[1]);
    }
    // 開了隱形水印的影片（FR-043）：/media/代號/index.m3u8 是播放清單，/media/代號/第幾段.ts 是一段影片。
    // 誰能看和一般影片同一條規則；每一段給 A 版還是 B 版，由後台依「看的人」決定（backend/wm.js）
    const seg = url.pathname.match(/^\/media\/([0-9a-f]{12})\/(index\.m3u8|(\d{1,5})\.ts)$/);
    if (seg) {
      if (!wm) return new Response('not found', { status: 404 });
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
      try {
        const row = await store.wmOf(seg[1]);
        const info = row ? wmInfo(row.wm) : null;
        if (!row || !wmActive(info)) return new Response('not found', { status: 404 });
        const me = await members.memberOf(request);
        const admin = await isAdmin(request, me);
        if (row.status !== 'published') { if (!admin) return new Response('not found', { status: 404 }); }
        else if (!me && !admin) return new Response('請先登入', { status: 401, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        // 看的人：會員用自己的代號；用管理端密碼登入、沒有會員身分的，記成 admin
        return await wm.serve(request, seg[1], info.ready, seg[3] === undefined ? null : Number(seg[3]), me ? me.id : 'admin');
      } catch (e) {
        return new Response('upstream error', { status: e.status >= 400 ? e.status : 502 });
      }
    }
    // 第一幀縮圖（FR-047）：和影片旁邊的縮圖一樣，誰都拿得到
    const fr = url.pathname.match(/^\/frame\/([0-9a-z-]{1,40})\.jpg$/);
    if (fr) {
      if (!frames) return new Response('not found', { status: 404 });
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
      try { return await frames.send(request, fr[1]); } catch { return new Response('upstream error', { status: 502 }); }
    }
    // 廣告版位的圖片（母版-FR-007）：和縮圖一樣，誰都拿得到（訪客也會看到廣告）。名字的規矩見 backend/spots.js
    // /pic/ 底下的網址都由這裡回應：不合規定的名字一律 404，不會落到網站的檔案去找
    const pic = url.pathname.match(/^\/pic\/(.{1,200})$/);
    if (pic) {
      if (!spots) return new Response('not found', { status: 404 });
      if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
      try { return await spots.send(request, pic[1]); } catch { return new Response('upstream error', { status: 502 }); }
    }
    // 第三段只有字幕的字型才有：/sub/字幕代號/f第幾個（母版-FR-008）
    const m = url.pathname.match(/^\/(media|art|sub)\/([0-9a-f]{12})(?:\/f(\d{1,3}))?$/);
    if (!m || (m[3] !== undefined && m[1] !== 'sub')) return null;
    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
    // 開發時可以在網址後面加 ?mode=redirect 或 ?mode=relay，臨時換一種送法來比較
    const ask = cfg.allowModeOverride ? url.searchParams.get('mode') : null;
    const mode = ask === 'redirect' || ask === 'relay' ? ask : cfg.mode || 'relay';
    try {
      let lib = null;   // 找到它的那一份掃描結果（字幕要用它找所屬的影片）
      const find = async (how) => {
        lib = await library(how);
        if (m[1] === 'media') return lib.byId.get(m[2]);
        const a = lib.assets.get(m[2]);
        // 字幕只從 /sub/ 給、圖片只從 /art/ 給：字幕不能繞過會員檢查，從圖片的網址拿到
        return a && (a.kind === 'sub') === (m[1] === 'sub') ? a : null;
      };
      // 手上那一份找不到：可能是別台後台剛掃到的新檔案，先向資料庫要共用的那一份；
      // 還是沒有、而且那一份已經超過一分鐘，才重新掃描 PikPak（一分鐘內不為了找不到的代號重掃，免得亂打的網址讓後台一直去掃）
      let item = await find(false);
      if (!item && store) item = await find('db');
      if (!item && (!cache || Date.now() - cache.at > STALE)) item = await find(true);
      if (!item) return new Response('not found', { status: 404 });
      // 影片內容：已上架的給登入的會員與管理員；還沒上架的只給管理員（管理端要預覽）
      // 字幕跟著它的影片走：影片是不是已上架、看的人有沒有登入
      if (store && m[1] !== 'art') {
        const me = await members.memberOf(request);
        const admin = await isAdmin(request, me);
        if ((await store.statusOf(m[1] === 'sub' ? item.video : m[2])) !== 'published') { if (!admin) return new Response('not found', { status: 404 }); }
        else if (!me && !admin) return new Response('請先登入', { status: 401, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
      // 字幕（母版-FR-008，backend/mkvsubs.js）
      if (m[1] === 'sub') {
        const font = m[3] === undefined ? null : Number(m[3]);
        // MKV 內建的字幕與它的字型
        if (item.track != null) return await mkvSubs.serve(request, item, m[2], font);
        const video = lib && lib.byId.get(item.video);
        // 外掛字幕所屬的影片抽好的字型（後製的 .ass 常是從影片裡拿出來改的，用得到字幕組的字型）
        if (font !== null) return await mkvSubs.fontOf(request, video, font);
        // 外掛的字幕本身：照原本的方式送（R2 從儲存桶、PikPak 轉送），另外帶上影片抽好的字型
        const res = item.source === 'r2' ? (r2 ? await r2.send(request, item, 'sub') : new Response('not found', { status: 404 })) : await send(request, item.path, item.ext, mode, false, true);
        const fonts = res.ok ? await mkvSubs.fontsFor(video, m[2]).catch(() => null) : null;
        if (fonts) res.headers.set('X-OO-Fonts', fonts);
        return res;
      }
      // R2 的影片、圖片（FR-041）：一律由後台從儲存桶送，沒有直連，也不給任何可以轉傳的網址
      if (item.source === 'r2') {
        // 開了隱形水印的影片（FR-043）：沒有藏記號的原檔只給管理員（處理工具要抓它）；會員只能拿一段一段、藏了記號的
        if (m[1] === 'media' && wm && store) {
          const row = await store.wmOf(m[2]);
          if (row && wmActive(wmInfo(row.wm)) && !(await isAdmin(request))) return new Response('not found', { status: 404 });
        }
        return r2 ? await r2.send(request, item, m[1]) : new Response('not found', { status: 404 });
      }
      return await send(request, item.path, item.ext, mode, m[1] === 'art', m[1] === 'sub');
    } catch (e) {
      return new Response('upstream error', { status: e.status >= 400 ? e.status : 502 });
    }
  }
}
