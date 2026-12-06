/*
 * 管理端的後台功能：網址都在 /api/admin/ 底下，資料一律用 JSON 傳
 * ------------------------------------------------------------
 *   POST /login  /logout      登入、登出（密碼見 backend/auth.js）
 *   GET  /me                  是否已登入
 *   GET  /state[?rescan]      全部資料：影片（含還沒匯入的檔案）、系列、標籤、版位、區塊開關
 *   POST /import              匯入：{ ids, status }，預設是草稿。檔名寫了季與集（S01_E01）的，同一個資料夾歸到同一個系列（沒有就用資料夾名字建一個）
 *   R2 的上片管線 /r2/…       獨立於上面的匯入（FR-041）：GET /r2 列出儲存桶裡的檔案；PUT /r2/file、/r2/upload/… 上傳（見 backend/r2.js）；
 *                             POST /r2/sync 同步：重新列一次儲存桶，還沒登記的影片直接登記成草稿。
 *                             DELETE /r2/file、/r2/folder 刪除一個檔案或整個作品資料夾（FR-042；影片檔被刪時，片庫裡那一支一起移除）。
 *                             用的人：這台電腦的 tools/r2-upload.mjs，與管理端「R2 檔案」那一頁（site/js/admin.js）
 *   PATCH/DELETE /videos/代號  改影片的內容、狀態、標籤；DELETE 只從資料庫移除，PikPak 裡的檔案不動。
 *                             系列中的一集：分類與標籤存在系列上，同系列每一集共用。標籤可以寫「new:名稱」，後台順手建立
 *   隱形水印 /videos/代號/watermark…  R2 影片的可選項目（FR-043）：開關、處理工具交分段、校驗。見下面那一段與 backend/wm.js
 *   POST /videos/代號/facts    存片長與畫面大小
 *   GET  /videos/代號/nfo      匯出這支影片的 .nfo（FR-049，下載的檔名和影片同名；見 backend/nfo.js）
 *   PUT /videos/代號/frame     存這支影片的第一幀（內容是 JPEG 本身，FR-047；見 backend/frames.js）
 *   MKV 內建的字幕 /subs/代號/…（母版-FR-008）：POST prepare 請後台抽；PUT t軌道.ass、f第幾個 交瀏覽器抽好的檔案；POST done 交完了（見下面那一段）
 *   POST /videos/代號/anilist  帶入 AniList 的資料：{ media, wiki }，由管理端頁面在瀏覽器查好再交來（後台不自己連 AniList，
 *                             見 backend/anilist.js）。系列中的一集存在系列上（整部作品共用），單支影片存在影片上
 *   DELETE /videos/代號/anilist 解除 AniList 的連結（自動加入的標籤也跟著拿掉）
 *   PUT  /placements          版位：{ featured, pinned }
 *   PUT  /sections            首頁各區塊要不要顯示
 *   PUT  /labels              側欄固定項目的名稱（首頁、影片、直式短片、直播、分組小標題「分類」），空的用預設名稱
 *   PUT  /hero                首頁推薦輪播：{ auto, secs }
 *   分類 /categories、系列 /series、標籤分組 /groups、標籤 /tags：POST 新增、PATCH /代號 修改、DELETE /代號 刪除、PUT 排順序（{ ids }）
 *   會員 /members/代號：PATCH 改狀態（核准、停用）、身分（會員或管理員）、暱稱；DELETE 刪除；POST …/password 重設成一組臨時密碼
 *   直播 /members/代號/live：一個帳號一個直播。PUT 綁定或修改（{ inputId, title, about, bio }，inputId 是 Cloudflare Stream 即時輸入的識別碼；
 *                             about 是節目介紹、bio 是主播的自我介紹，直播頁的資訊區用）；
 *                             DELETE 解除綁定。開播金鑰不經過這裡，只留在 Cloudflare 後台
 *   PUT /live-inputs          即時輸入的清單，整份換掉：{ inputs: [{ id, name, createdAt }] }。由這台電腦的 tools/stream-inputs.mjs 交過來；
 *                             管理端「綁定直播」從裡面還沒綁的（待用的）挑。後台自己不連 Cloudflare，也沒有 Cloudflare 的金鑰
 *   PUT /registration         註冊方式：{ mode }
 *   邀請碼 /invites：POST 新增（{ note, maxUses }），DELETE /代號 刪除
 *   流量統計 /stats/…（母版-FR-006）：GET /stats 一段日期的統計；PUT、DELETE /stats/import 匯入或刪掉外面來的每天數字（預留給廣告）；
 *                             PUT /stats/settings 每天從哪個時區的午夜算起。內容見 backend/stats.js 的 admin()，回傳的是統計本身，不是全部資料
 *   廣告版位 /spots/版位（母版-FR-007，見 backend/spots.js）：PUT 改開關、連結、名稱、標題、起訖日期（只改有送的欄位）；
 *                             PUT /spots/版位/pic?k=main|phone 放一張圖（內容是圖片本身，標明 image/png、jpeg、webp 或 avif），DELETE 同一個網址移除那一張
 * 每個「改東西」的功能，成功後都回傳最新的全部資料，畫面直接換上就好（流量統計除外，見上一行）。
 */
import { makeSessions, verifyPassword, hashPassword } from './auth.js';
import { REGISTRATION } from './store.js';
import { LABEL_KEYS } from './library.js';
import { nfoOf, nfoName } from './nfo.js';
import FEATURES from './features.js';

const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
});

export function makeAdmin({ store, state, load, adminHash, isAdmin, members, anilist, ai, r2 = null, wm = null, frames = null, stats = null, spots = null, subs = null }) {
  const sessions = makeSessions(adminHash);

  /*
   * 把還沒登記的檔案登記成影片。「從 PikPak 匯入」與 R2 的上片管線（FR-041）都用它。
   * 同一個資料夾＝同一部作品（FR-038）：檔名寫了季與集（S01_E01）的，直接歸到那個資料夾的系列；
   * 資料夾還沒有系列，就用資料夾的名字建一個（已經有同名的系列就用它；之後可以在「分類與標籤」改名）。季與集不用存，隨時從檔名認。
   * 回傳 joined：這一批歸進了哪些系列
   */
  async function importItems(pick, snap, status) {
    const made = new Map(), joined = [];
    const rows = [];
    for (const x of pick) {
      let seriesId = null;
      if (x.named) {
        const dir = x.path.replace(/[^/]+$/, '');
        seriesId = x.autoSeries || made.get(dir) || null;
        if (!seriesId && x.folder) {
          const name = x.folder.trim().slice(0, 60);
          const same = snap.series.find((z) => z.name === name);
          seriesId = same ? same.id : await store.createSeries(name);
          made.set(dir, seriesId);
        }
        if (seriesId && !joined.includes(seriesId)) joined.push(seriesId);
      }
      rows.push({ id: x.id, path: x.path, seriesId });
    }
    await store.importVideos(rows, status);
    return joined;
  }

  return async function admin(request, url) {
    const path = url.pathname.slice('/api/admin'.length) || '/';
    const method = request.method;
    const secure = url.protocol === 'https:';
    const body = async () => { try { return await request.json(); } catch { return {}; } };

    if (path === '/login' && method === 'POST') {
      if (await isAdmin(request)) return json({ ok: true });
      if (!sessions.enabled) return json({ error: '管理端還沒有設定密碼。' }, 503);
      const { password } = await body();
      if (!(await verifyPassword(password, adminHash))) return json({ error: '密碼不對。' }, 401);
      return json({ ok: true }, 200, { 'Set-Cookie': await sessions.issue(secure) });
    }
    if (path === '/logout' && method === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': sessions.clear(secure) });

    const signedIn = await isAdmin(request);
    if (path === '/me') return json({ signedIn, ready: signedIn || sessions.enabled });
    if (!signedIn) return json({ error: '請先登入。' }, 401);
    // 改東西的請求一定要是 JSON：別的網站用一般表單偷送的請求會被擋下。
    // 例外只有 R2 上片管線的兩個「檔案內容」入口：內容是檔案本身，由 backend/r2.js 自己把關（要標明是原始資料、要帶檔名的標頭，別的網站同樣送不出來）
    // 第一幀縮圖（FR-047）也是：內容是 JPEG 本身，backend/frames.js 只收標明 image/jpeg 的（別的網站要送這種類型，瀏覽器會先問過、被擋下）
    const upload = method === 'PUT' && /^\/r2\/(file|upload\/[\w.~-]+\/\d+|wm\/[0-9a-f]{12}\/[0-9a-f]{8}\/[ab]\/\d+)$/.test(path);
    const framePut = method === 'PUT' && /^\/videos\/[0-9a-f]{12}\/frame$/.test(path);
    // 廣告版位的圖片（母版-FR-007）也是：內容是圖片本身，backend/spots.js 只收標明 image/png、jpeg、webp、avif 的（同樣要先問過瀏覽器才送得出來）
    const spotPic = method === 'PUT' && /^\/spots\/[a-z]+-[a-z]+\/pic$/.test(path);
    // 瀏覽器抽好的 MKV 內建字幕（母版-FR-008）也是：內容是檔案本身，只收標明 application/octet-stream 的（下面那一段自己把關）
    const subsPut = method === 'PUT' && /^\/subs\/[0-9a-f]{12}\/(t\d{1,3}\.ass|f\d{1,3})$/.test(path);
    if (method !== 'GET' && !upload && !framePut && !spotPic && !subsPut && !(request.headers.get('content-type') || '').includes('application/json')) return json({ error: '格式不對。' }, 415);

    try {
      // 存完東西，把最新的全部資料回給畫面。PikPak 的清單用記著的那一份（'keep'），不讓每一次儲存都等 PikPak
      const done = async (extra) => json({ ...(await state('keep')), ...extra });
      // 打開管理端：PikPak 的清單超過一分鐘就先重掃（'fresh'），管理員才看得到剛放進去的檔案；按「重新讀取 PikPak」一定重掃
      // ?keep：用記著的那一份、不去掃 PikPak（管理端的「R2 檔案」頁定時來看水印的處理進度時用，FR-043）
      if (path === '/state' && method === 'GET') return json(await state(url.searchParams.has('rescan') ? true : url.searchParams.has('keep') ? 'keep' : 'fresh'));

      // 流量統計（母版-FR-006）：交給 backend/stats.js。回傳的是統計本身（不是全部資料），只有「流量」那一頁用
      if (path === '/stats' || path.startsWith('/stats/')) {
        if (!stats) return json({ error: '後台沒有接上資料庫。' }, 503);
        return json(await stats.admin(method, path.slice('/stats'.length) || '/', url, method === 'GET' ? null : await body()));
      }

      // R2 的上片管線（FR-041）：獨立於「從 PikPak 匯入」。上傳的入口在 backend/r2.js；這裡只有「同步」，因為它要動到片庫
      if (path === '/r2' || path.startsWith('/r2/')) {
        if (!r2) return json({ error: '這個網站還沒有接上 R2 儲存桶。' }, 503);
        if (path === '/r2/sync' && method === 'POST') {
          // 重新列一次儲存桶；裡面還沒登記的影片直接登記成草稿（歸系列的規則和匯入相同），不經過「從 PikPak 匯入」那一頁
          const part = await r2.sync();
          const { items, snap } = await load('keep');
          const fresh = items.filter((x) => x.source === 'r2' && x.status === 'new');
          const joined = await importItems(fresh, snap, 'draft');
          return done({ r2: { objects: part.objects, bytes: part.bytes, videos: part.videos.length, added: fresh.length }, joined });
        }
        // 刪除（FR-042）：DELETE /r2/file 刪一個檔案，DELETE /r2/folder 刪整個作品資料夾；名字放在標頭 x-oo-name（編碼過）。刪了救不回來。
        // 刪掉的如果是影片檔，片庫裡那一支也一起移除（它的標籤、版位跟著拿掉），不留一筆「找不到檔案」；其他影片不動
        if (method === 'DELETE' && (path === '/r2/file' || path === '/r2/folder')) {
          let name = '';
          try { name = decodeURIComponent(request.headers.get('x-oo-name') || ''); } catch { return json({ error: '檔名的寫法不對。' }, 400); }
          const gone = new Set(await r2.remove(name, path === '/r2/folder'));
          const part = await r2.sync();
          const dropped = (await load('keep')).items.filter((x) => x.source === 'r2' && x.missing && gone.has(x.path));
          for (const x of dropped) {
            if (wm && (x.wm.on || x.wm.ready)) await wm.clear(x.id);   // 影片沒了，它做好的水印分段也一起刪掉（FR-043），不留著佔空間
            await store.removeVideo(x.id);
          }
          return done({ r2: { objects: part.objects, bytes: part.bytes, videos: part.videos.length, removed: gone.size, dropped: dropped.length } });
        }
        // 隱形水印的分段（FR-043）：處理工具把 A、B 兩版一段一段傳上來。位置是 wm/影片代號/批號/a 或 b/第幾段
        const part = path.match(/^\/r2\/wm\/([0-9a-f]{12})\/([0-9a-f]{8})\/(a|b)\/(\d{1,5})$/);
        if (part && method === 'PUT') {
          if (!wm) return json({ error: '這個網站還沒有接上 R2 儲存桶。' }, 503);
          return json(await wm.put(request, part[1], part[2], part[3], Number(part[4])));
        }
        return (await r2.handle(request, path.slice(3) || '/')) || json({ error: '沒有這個功能。' }, 404);
      }

      /*
       * MKV 內建的字幕（母版-FR-008，見 backend/mkvsubs.js）。管理端頁面在背景替還沒抽好的影片準備，觀眾第一次看就不用等：
       *   POST /subs/代號/prepare            請後台自己抽（R2 的影片從儲存桶讀，可靠）。回傳 { ok }
       *   PUT  /subs/代號/t軌道.ass、f第幾個   管理員的瀏覽器抽好交上來的一個檔案（PikPak 的影片：Cloudflare 讀 PikPak 常卡住，改由瀏覽器讀）。
       *                                      內容是檔案本身，一定要標明 application/octet-stream（別的網站沒辦法偷偷送出這種請求）
       *   POST /subs/代號/done               全部交完了：{ bytes, tracks, all, fonts, lines }。檢查都交齊了才記成抽好了
       * 回傳的是這一件事的結果，不是全部資料（背景做的事，不用每做完一支就把整份資料重送一次）
       */
      const sb = path.match(/^\/subs\/([0-9a-f]{12})\/(prepare|done|t\d{1,3}\.ass|f\d{1,3})$/);
      if (sb) {
        if (!subs) return json({ error: '後台沒有接上資料庫。' }, 503);
        if (sb[2] === 'prepare' && method === 'POST') return json(await subs.prepare(sb[1]));
        if (sb[2] === 'done' && method === 'POST') return json(await subs.finish(sb[1], await body()));
        if (method === 'PUT' && sb[2] !== 'prepare' && sb[2] !== 'done') {
          if (!(request.headers.get('content-type') || '').includes('application/octet-stream')) return json({ error: '格式不對。' }, 415);
          if (Number(request.headers.get('content-length')) > 48 * 1024 * 1024) return json({ error: '檔案太大了。' }, 413);
          return json(await subs.putFile(sb[1], sb[2], await request.arrayBuffer()));
        }
        return json({ error: '沒有這個功能。' }, 404);
      }

      // AniList：帶入、解除連結。搜尋與查詢由管理端頁面在瀏覽器做（FR-032）；這裡只收查好的資料
      // 這個版本沒有打開 AniList（backend/features.js）：這些網址一律當作不存在
      if (!FEATURES.anilist && (path === '/anilist' || /^\/videos\/[^/]+\/anilist$/.test(path))) return json({ error: '這個版本沒有啟用 AniList。' }, 404);
      const OLD_PAGE = '管理端頁面是舊版，請重新整理頁面再試。';
      if (path === '/anilist' && method === 'GET') return json({ error: OLD_PAGE }, 409);   // 舊版頁面才會問這個網址
      const al = path.match(/^\/videos\/([0-9a-f]{12})\/anilist$/);
      if (al && (method === 'POST' || method === 'DELETE')) {
        const it = (await load('keep')).items.find((x) => x.id === al[1]);
        if (!it || it.status === 'new') return json({ error: '請先匯入這支影片。' }, 400);
        const [kind, id] = it.form === 'episode' && it.series ? ['series', it.series] : ['videos', it.id];
        if (method === 'DELETE') { await store.setAniList(kind, id, null); return done(); }
        const input = await body();
        if (input.anilistId !== undefined && !input.media) return json({ error: OLD_PAGE }, 409);   // 舊版頁面只交作品代號
        const data = await anilist.collect(input, ai);
        data.tagIds = await store.aniListTags(data.tags.map((t) => t.zh));
        await store.setAniList(kind, id, data);
        return done();
      }

      /*
       * 隱形水印（FR-043）：R2 影片的可選項目。先在這台 Mac 上用「OO 水印」應用程式處理好，它再把原片與兩個版本傳上來（apps/wm/、tools/wm-process.mjs）。
       *   POST   /videos/代號/watermark/begin      處理工具開始傳新的一批：回傳批號
       *   POST   /videos/代號/watermark/ready      處理工具傳完了：{ rev, durs, secs }。確認每一段都在才啟用（同時打開），舊的那一批刪掉
       *   PUT    /videos/代號/watermark            { on }：在管理端關掉或再打開。只有已經做好的才能打開
       *   DELETE /videos/代號/watermark            關掉，並把做好的分段全部刪掉（刪了要用 Mac 重做才有）
       *   POST   /videos/代號/watermark/identify   校驗：{ seg: 每一段的分數 }，回傳最像哪幾位會員
       */
      const w = path.match(/^\/videos\/([0-9a-f]{12})\/watermark(\/begin|\/ready|\/identify)?$/);
      if (w) {
        if (!wm) return json({ error: '這個網站還沒有接上 R2 儲存桶。' }, 503);
        const row = await store.wmOf(w[1]);
        if (!row) return json({ error: '找不到這支影片' }, 404);
        if (!String(row.path).startsWith('r2:/')) return json({ error: '只有放在 R2 的影片可以加隱形水印。' }, 400);
        const cur = JSON.parse(row.wm || 'null') || {};
        // 開或關。還沒做好的不能打開：水印要先在這台 Mac 上處理（網站自己做不了）
        if (!w[2] && method === 'PUT') {
          const on = !!(await body()).on;
          if (on && !(cur.ready && cur.ready.n)) return json({ error: '這支影片還沒有做好的隱形水印版本。要加的話，用這台 Mac 上的「OO 水印」上傳它所在的作品資料夾。' }, 400);
          await store.setWm(w[1], { ...cur, on });
          return done();
        }
        if (!w[2] && method === 'DELETE') { const removed = await wm.clear(w[1]); await store.setWm(w[1], null); return done({ wm: { removed } }); }
        if (w[2] === '/begin' && method === 'POST') return json({ rev: wm.begin() });
        if (w[2] === '/ready' && method === 'POST') {
          const out = await wm.finish(w[1], await body());
          await store.setWm(w[1], { ...cur, ready: out.ready, on: true });   // 在 Mac 上處理好、傳上來，就是要用：直接打開
          return done({ wm: { segments: out.ready.n, bytes: out.ready.bytes, removedOld: out.removedOld } });
        }
        if (w[2] === '/identify' && method === 'POST') {
          const ready = (cur.ready && cur.ready.n) ? cur.ready : null;
          if (!ready) return json({ error: '這支影片還沒有做好的水印，沒有東西可以比對。' }, 400);
          const people = [...(await store.memberNames()), { id: 'admin', name: '管理員（用管理端密碼登入）' }];
          return json(await wm.identify(w[1], ready, (await body()).seg, people));
        }
        return json({ error: '沒有這個功能。' }, 404);
      }

      const fp = framePut && path.match(/^\/videos\/([0-9a-f]{12})\/frame$/);
      if (fp) {
        if (!frames) return json({ error: '這個網站還沒有接上 R2 儲存桶，第一幀沒有地方放。' }, 503);
        return json({ ok: true, thumb: await frames.save(fp[1], request) });
      }
      // 廣告版位（母版-FR-007）：一個版位一則。改完回傳最新的全部資料（裡面的 spots 是四個版位的設定與狀態）
      const sp = path.match(/^\/spots\/([a-z]+-[a-z]+)(\/pic)?$/);
      if (sp && (method === 'PUT' || (sp[2] && method === 'DELETE'))) {
        if (!spots) return json({ error: '這個網站還沒有接上 R2 儲存桶，廣告的圖片沒有地方放。' }, 503);
        const kind = url.searchParams.get('k') || 'main';
        if (!sp[2]) await spots.update(sp[1], await body());
        else if (method === 'PUT') await spots.savePic(sp[1], kind, request);
        else await spots.dropPic(sp[1], kind);
        return done();
      }
      // 匯出 .nfo（FR-049）：寫的是已經存好的資料（還沒按儲存的修改不算）
      const nf = path.match(/^\/videos\/([0-9a-f]{12})\/nfo$/);
      if (nf && method === 'GET') {
        const { items, snap } = await load('keep');
        const it = items.find((x) => x.id === nf[1]);
        if (!it || it.status === 'new') return json({ error: '找不到這支影片' }, 404);
        const cat = (snap.categories || []).find((c) => c.id === it.category);
        return new Response(nfoOf(it, cat ? cat.name : ''), { headers: {
          'content-type': 'text/xml; charset=utf-8',
          'content-disposition': `attachment; filename="video.nfo"; filename*=UTF-8''${encodeURIComponent(nfoName(it.path))}`,
          'cache-control': 'no-store',
        } });
      }
      const v = path.match(/^\/videos\/([0-9a-f]{12})(\/facts)?$/);
      if (v && v[2] && method === 'POST') { await store.saveFacts(v[1], await body()); return json({ ok: true }); }
      if (v && !v[2] && method === 'PATCH') {
        const patch = await body();
        const { items, snap } = await load('keep');
        const it = items.find((x) => x.id === v[1]);
        if (!it || it.status === 'new') return json({ error: '找不到這支影片' }, 404);
        const known = { categories: new Set(snap.categories.map((c) => c.id)), series: new Set(snap.series.map((x) => x.id)) };
        // 標籤裡用「new:名稱」寫的是還沒有的標籤：先建好（同名的沿用已有的），換成代號
        if (Array.isArray(patch.tags)) {
          const ids = [];
          for (const t of patch.tags.map(String)) ids.push(t.startsWith('new:') ? await store.createTag(null, t.slice(4)) : t);
          patch.tags = ids;
        }
        // 存完之後，這支影片是不是系列中的一集、屬於哪個系列：這次選的 → 原本存的 → 照資料夾自動歸的（FR-038）
        const form = patch.form === 'single' || patch.form === 'episode' ? patch.form : it.form;
        const picked = 'seriesId' in patch ? patch.seriesId || null : (it.edit && it.edit.seriesId) || null;
        if (picked && !known.series.has(picked)) return json({ error: '找不到這個系列' }, 400);
        const seriesId = form === 'episode' ? picked || it.autoSeries || null : null;
        // 系列中的一集：分類與標籤是整個系列共用的，存在系列上，同系列每一集一起變
        let shared = null;
        if (seriesId) {
          for (const k of ['categoryId', 'tags']) if (k in patch) { (shared ||= { seriesId })[k] = patch[k]; delete patch[k]; }
          // 照資料夾自動歸進來的：存的時候把形態與系列寫進資料庫，之後不靠推算
          if (!picked) Object.assign(patch, { form: 'episode', seriesId });
        }
        await store.updateVideo(v[1], patch, { known, shared });
        return done();
      }
      if (v && !v[2] && method === 'DELETE') { if (frames) await frames.drop(v[1]); await store.removeVideo(v[1]); return done(); }

      if (path === '/import' && method === 'POST') {
        const { ids = [], status = 'draft' } = await body();
        const want = new Set(ids);
        const { items, snap } = await load('keep');
        // R2 的影片不走這裡：它由自己的上片管線登記（下面的 /r2/sync，FR-041）
        const pick = items.filter((x) => want.has(x.id) && x.status === 'new' && x.source !== 'r2');
        const joined = await importItems(pick, snap, status);   // 同一個資料夾歸同一個系列的規則在 importItems
        return done({ joined });   // joined：這次匯入的影片歸進了哪些系列（畫面上提示用）
      }
      if (path === '/placements' && method === 'PUT') {
        const b = await body();
        for (const slot of ['featured', 'pinned']) if (Array.isArray(b[slot])) await store.setSlot(slot, b[slot]);
        return done();
      }
      if (path === '/sections' && method === 'PUT') {
        const b = await body();
        const clean = {};
        for (const k of ['resume', 'shorts', 'tags']) if (k in b) clean[k] = !!b[k];
        await store.setSetting('sections', clean);
        return done();
      }
      // 側欄固定項目的名稱（FR-048）：只存改過的，空白或沒給就用網站的預設名稱
      if (path === '/labels' && method === 'PUT') {
        const b = await body();
        const clean = {};
        for (const k of LABEL_KEYS) {
          const n = typeof b[k] === 'string' ? b[k].trim().slice(0, 20) : '';
          if (n) clean[k] = n;
        }
        await store.setSetting('labels', clean);
        return done();
      }

      if (path === '/hero' && method === 'PUT') {
        const b = await body();
        await store.setSetting('hero', { auto: b.auto !== false, secs: [5, 8, 12, 20].includes(Number(b.secs)) ? Number(b.secs) : 8 });
        return done();
      }

      // 直播：一個帳號一個直播（規則在 store.setLive：同一個帳號只會有一筆，同一個直播輸入不能綁兩個帳號）
      const live = path.match(/^\/members\/(m[0-9a-f]{10})\/live$/);
      if (live && method === 'PUT') { await store.setLive(live[1], await body()); return done(); }
      if (live && method === 'DELETE') { await store.removeLive(live[1]); return done(); }
      // 即時輸入的清單：這台電腦的 tools/stream-inputs.mjs 把 Cloudflare 上現有的整份交過來（後台自己不連 Cloudflare，也沒有它的金鑰）
      if (path === '/live-inputs' && method === 'PUT') { await store.setLiveInputs((await body()).inputs); return done(); }

      // 會員
      const mem = path.match(/^\/members\/(m[0-9a-f]{10})(\/password)?$/);
      if (mem && mem[2] && method === 'POST') {
        if (!(await store.memberById(mem[1]))) return json({ error: '找不到這位會員。' }, 404);
        const temp = [...crypto.getRandomValues(new Uint8Array(10))].map((b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
        await store.setPassword(mem[1], await hashPassword(temp));
        return json({ ...(await state('keep')), password: temp });   // 臨時密碼只在這一次回應裡出現，後台不保存原文
      }
      if (mem && !mem[2] && method === 'PATCH') {
        const b = await body();
        const self = await members.memberOf(request);
        if (self && self.id === mem[1] && (b.status && b.status !== 'active' || b.role && b.role !== 'admin')) return json({ error: '不能停用自己，或拿掉自己的管理員身分。' }, 400);
        await store.updateMember(mem[1], b);
        return done();
      }
      if (mem && !mem[2] && method === 'DELETE') {
        const self = await members.memberOf(request);
        if (self && self.id === mem[1]) return json({ error: '不能刪除自己。' }, 400);
        await store.removeMember(mem[1]);
        return done();
      }
      if (path === '/registration' && method === 'PUT') {
        const { mode } = await body();
        if (!REGISTRATION.includes(mode)) return json({ error: '沒有這種註冊方式。' }, 400);
        await store.setSetting('registration', mode);
        return done();
      }
      if (path === '/invites' && method === 'POST') { const b = await body(); const made = await store.createInvite(b.note, b.maxUses); return json({ ...(await state('keep')), made }); }
      const inv = path.match(/^\/invites\/([A-Z0-9]{8})$/);
      if (inv && method === 'DELETE') { await store.removeInvite(inv[1]); return done(); }

      // 系列、標籤分組、標籤：新增、修改、刪除、排順序
      const r = path.match(/^\/(categories|series|groups|tags)(?:\/([\w-]+))?$/);
      if (r) {
        const [, kind, id] = r;
        const b = method === 'DELETE' ? {} : await body();
        if (method === 'POST' && !id) {
          const made = kind === 'categories' ? await store.createCategory(b.name)
            : kind === 'series' ? await store.createSeries(b.name, b.note)
            : kind === 'groups' ? await store.createGroup(b.name) : await store.createTag(b.groupId, b.name);
          return json({ ...(await state('keep')), made });
        }
        if (method === 'PUT' && !id && Array.isArray(b.ids)) {
          await (kind === 'categories' ? store.orderCategories(b.ids) : kind === 'series' ? store.orderSeries(b.ids) : kind === 'groups' ? store.orderGroups(b.ids) : store.orderTags(b.ids));
          return done();
        }
        if (method === 'PATCH' && id) {
          await (kind === 'categories' ? store.updateCategory(id, b) : kind === 'series' ? store.updateSeries(id, b) : kind === 'groups' ? store.updateGroup(id, b.name) : store.updateTag(id, b));
          return done();
        }
        if (method === 'DELETE' && id) {
          await (kind === 'categories' ? store.removeCategory(id) : kind === 'series' ? store.removeSeries(id) : kind === 'groups' ? store.removeGroup(id) : store.removeTag(id));
          return done();
        }
      }
      return json({ error: '沒有這個功能。' }, 404);
    } catch (e) {
      return json({ error: e.status ? e.message : '後台出錯了，請稍後再試。' }, e.status || 500);
    }
  };
}
