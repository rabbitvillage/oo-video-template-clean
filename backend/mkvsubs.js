/*
 * 字幕的後台：MKV 內建的字幕什麼時候查、怎麼抽、存在哪裡、怎麼送（母版-FR-008；最早是原本影視站的 FR-054，只有 PikPak）
 * ------------------------------------------------------------
 * 怎麼讀 MKV 寫在 site/js/mkv.js（後台與瀏覽器共用同一份）；這裡把它接到網站上。PikPak 與 R2 的影片做法相同。
 *
 * 一支影片的字幕清單（片庫清單裡影片的 subs）＝ 影片旁邊同名的字幕檔（外掛；backend/pikpak.js 掃描時找的）＋ MKV 裡內建的字幕。
 *   外掛的排前面（後製放進去的通常就是要用的），再來是內建的文字字幕、內建的圖片字幕；同一群裡繁體中文排第一。
 *   名字撞在一起時，內建的加上「（內建）」，還撞就加編號。
 *   每一個字幕的資料：{ src, lang, label, from: 'file' 外掛 | 'mkv' 內建, format: 'ass' | 'pgs', … }，給網站與之後的手機版共用（說明在母版-FR-008）。
 *
 * 1. 查（點開時，FR-057）：MKV 讀檔頭與索引（每支約 0.3 到 1 MB，只讀一次），記下有哪幾條「索引裡查得到每一句位置」的字幕。
 *    結果跟著掃描結果存（影片的 mkv 欄），檔案大小與修改時間沒變就不再查。
 *    PikPak 與 R2 都一樣：掃描、同步時只沿用查過的（attach 的 limit 是 0），不讀影片檔；觀眾點開一支還沒查過的 MKV，
 *    播放頁來問 /api/subs/影片代號，backend/app.js 的 withSubs 這時才查，查到的寫回共用的那一份。
 *    以前是掃描時順便查（PikPak 每輪最多 15 秒、R2 同步最多 20 秒），管理端打開、R2 上傳刪除都要等它，影片一多就卡住
 *    讀不到（逾時、斷線）不記成「沒有字幕」，下一次再查；看不懂、沒有索引才記住（原站 FR-054 第 11 節）。
 * 2. 抽（文字字幕）：照索引只讀字幕那幾段，把這支影片的每一條文字字幕與包在裡面的字型一次抽完，
 *    存進 R2（mkvsubs/影片代號/大小-修改時間/），之後直接從 R2 給。抽好的記在資料庫 meta 的 subs_ready（影片代號 → 大小-修改時間），
 *    片庫清單照這個標 ready（抽好了）或 prep（第一次要時後台要先抽）。誰來抽：
 *      後台自己     R2 的影片（從儲存桶讀，可靠）；PikPak 的也是後台讀（每一段讀不到再試兩次、整支最多 90 秒），
 *                  但 Cloudflare 讀 PikPak 常卡住（原站 FR-054 第 12 節），所以有時要等下一次再試
 *      管理端頁面    背景替還沒抽的影片請後台抽（prepare），不花管理員的流量；後台讀不到的 PikPak 影片，
 *                  管理員按「用這台電腦準備」才由他的瀏覽器直接向 PikPak 讀、抽好交上來（putFile、finish）
 *      播放頁        還沒抽好的 PikPak 影片（pull）：觀眾的瀏覽器自己直接向 PikPak 讀來看，不等後台；抽到的不交上來（只有管理員交的才收）
 * 3. 圖片字幕（PGS）不抽、不存：太大（Fate Zero 一集一條就 122 MB）。播放頁照索引只讀現在時間附近的那幾句（site/js/pgs.js）。
 * 4. 送：/sub/字幕代號 是 .ass 文字，回應標頭 X-OO-Fonts 列出字型的網址；/sub/字幕代號/f第幾個 是字型。
 *    外掛的字幕也帶得到同一支影片抽好的字型（後製的 .ass 常是從影片裡拿出來改的，字幕組的字型照樣用得到）。
 *    誰能拿和影片同一條規則：在 backend/app.js 先檢查過才會到這裡。
 */
import { readHead, textTracks, pgsTracks, readCues, extractAll, describe, unreadable, rangeReader } from './mkv.js';
import { idOf, resolveLink, openMedia, subLabel } from './pikpak.js';
import { isR2, keyOf } from './r2.js';

const READ_MS = 10000;              // 查的時候向 PikPak 讀一段最多等多久（cfg.mkvReadMs 可以改，給檢查用）
const EXTRACT_MS = 90000;           // 抽一整支最多花多久（一般 R2 幾秒、PikPak 十幾到三十幾秒）
/* 查的結果的版本。
   2：原站 FR-054 第 11 節（讀 PikPak 逾時不再記成「沒有字幕」）。
   3：母版-FR-008：也記圖片字幕（PGS）、旁邊有外掛字幕的 MKV 也查、記下沒有索引的軌道。
   舊版本的結果照舊沿用（不會因為要升級就先不見），同時排進「要再查一次」；再查成功才換成新的 */
export const PROBE_V = 3;
const PREFIX = 'mkvsubs/';
const MAX_ASS = 24 * 1024 * 1024;     // 交上來的一條字幕最大多少（卡拉 OK 特效很多的一條約 4 MB）
const MAX_FONT = 40 * 1024 * 1024;    // 交上來的一個字型最大多少（和 site/js/mkv.js 讀附件的上限相同）
const fail = (message, status = 502) => Object.assign(new Error(message), { status });
// 字型的內容類型只收字型類的；檔案裡寫別的（例如寫成網頁）一律當成 font/ttf 送，免得瀏覽器把它當網頁打開
const FONT_TYPE = /^(font\/[\w.+-]+|application\/(x-)?(font-[\w.+-]+|truetype-font|vnd\.ms-opentype|font-sfnt))$/i;
export const fpOf = (v) => `${v.bytes}-${v.modified}`;   // 一支影片檔的「版本」：大小與修改時間。檔案換了就是另一版，要重新抽
const baseOf = (vid, fp) => `${PREFIX}${vid}/${fp}/`;
// 抽好的目錄（index.json）裡有沒有這一條。舊的目錄（原站 FR-054）只記軌道編號，新的記軌道的說明
const hasTrack = (index, num) => (index.tracks || []).some((t) => (typeof t === 'number' ? t : t.num) === num);

// 軌道名稱與語言 → 選單上的名字。例如「cht&jpn[MoezakuraSub]」→「繁體中文＋日文（MoezakuraSub）」
export function labelOf(track) {
  const name = String(track.name || '');
  const group = (name.match(/\[([^\]]{1,40})\]/) || [])[1] || '';
  let lab = subLabel('.' + name.replace(/\[[^\]]*\]/g, ' '));
  if (lab.label === '字幕' || lab.lang === 'zh') {
    // 名稱看不出來（或只看得出「中文」）：改看軌道標的語言（zh-Hant、chi、jpn…）
    const byLang = subLabel('.' + String(track.lang || '').replace(/^chi$|^zho$/, 'zh'));
    if (byLang.label !== '字幕' && (lab.label === '字幕' || byLang.rank < lab.rank)) lab = byLang;
  }
  return { lang: lab.lang, rank: lab.rank, label: group ? `${lab.label}（${group}）` : lab.label };
}

// 名字撞在一起的：內建的加「（內建）」（外掛的保持原名，那是管理員自己放的），還撞就加編號
export function relabel(subs) {
  const files = new Set(subs.filter((s) => s.from !== 'mkv').map((s) => s.label));
  for (const s of subs) if (s.from === 'mkv' && files.has(s.label)) s.label += '（內建）';
  const count = new Map();
  for (const s of subs) {
    const n = (count.get(s.label) || 0) + 1;
    count.set(s.label, n);
    if (n > 1) s.label = `${s.label} ${n}`;
  }
  return subs;
}

export function makeMkvSubs({ cfg, bucket = null, store = null }) {
  const busy = new Map();     // 正在抽的影片：同一台後台同時有好幾個人要，只抽一次
  const memo = new Map();     // 抽好的目錄（這一台記著，少讀一次 R2）；沒有 R2 時（這台電腦的部分檢查）抽好的內容也記在這裡。最多 16 支
  const remember = (base, got) => { memo.set(base, got); if (memo.size > 16) memo.delete(memo.keys().next().value); return got; };

  /*
   * 一支影片檔的讀取工具。item：{ path, bytes }
   *   R2：直接從儲存桶讀那一段
   *   PikPak：先拿一次臨時網址，之後每一段都直接向它要（帳密只給 WebDAV，不帶到臨時網址）；沒拿到臨時網址時每一段都經由 WebDAV 要
   * timeout、retries：一段最多等多久、讀不到再試幾次（查的時候不再試：背景掃描只有 30 秒；抽的時候再試兩次，一段卡住不要整支失敗）
   */
  async function readerOf(item, { timeout = cfg.mkvReadMs ?? READ_MS, retries = 0, signal = null } = {}) {
    const size = item.bytes || Infinity;
    if (isR2(item.path)) {
      if (!bucket) throw fail('這個網站沒有接上 R2 儲存桶。', 503);
      const key = keyOf(item.path);
      return async (from, len) => {
        const end = Math.min(from + len, size);
        if (end <= from) return new Uint8Array(0);
        const o = await bucket.get(key, { range: { offset: from, length: end - from } });
        if (!o) throw fail('R2 裡沒有這個檔案。', 404);
        return new Uint8Array(await o.arrayBuffer());
      };
    }
    const url = await resolveLink(cfg, item.path);
    if (url) return rangeReader(url, { size, timeout, retries, signal });
    return rangeReader(cfg.origin + item.path, { size, timeout, retries, signal, fetcher: (_, init) => openMedia(cfg, item.path, { range: init.headers.Range, signal: init.signal }) });
  }

  // 抽好的目錄（沒有就是 null）。這一台記過的直接給。
  // 從 R2 找到的，順手在資料庫記成「抽好了」（這一台每支只記一次）：以前抽好的（原站 FR-054 時還沒有這個紀錄）、或紀錄不見了，也會變成 ready
  const marked = new Set();
  async function bundleOf(vid, fp) {
    const base = baseOf(vid, fp);
    if (memo.has(base)) return memo.get(base);
    if (!bucket) return null;
    const o = await bucket.get(base + 'index.json');
    if (!o) return null;
    const index = await o.json();
    if (store && !marked.has(base)) { marked.add(base); store.markSubs(vid, fp).catch(() => { marked.delete(base); }); }
    return remember(base, { index, get: async (name) => { const x = await bucket.get(base + name); return x ? new Uint8Array(await x.arrayBuffer()) : null; } });
  }

  // 查一支：有哪幾條讀得出來的字幕。讀不到（逾時、斷線）丟出錯誤，下一次再查；看不懂、沒有字幕回傳空的，不再查
  // opts：讀的時候的設定（retries 讀不到再試幾次）。點開時查（FR-057）再試一次：看的人在等，一段卡住不要整支放棄
  async function probe(v, opts = {}) {
    // 已經抽好的（例如管理員的瀏覽器交上來的）：用它記下的軌道，不必再讀影片（PikPak 從 Cloudflare 讀常卡住）
    const known = await bundleOf(v.id, fpOf(v)).catch(() => null);
    if (known && Array.isArray(known.index.all)) {
      const tracks = known.index.all.filter((t) => t.indexed).map((t) => ({ ...t, mkvLang: t.lang, ...labelOf(t) }));
      return { v: PROBE_V, tracks, missed: known.index.all.filter((t) => !t.indexed) };
    }
    const read = await readerOf(v, opts);
    let head;
    try { head = await readHead(read); } catch (e) { if (unreadable(e)) return { v: PROBE_V, tracks: [], why: 'format' }; throw e; }
    if (!head) return { v: PROBE_V, tracks: [], why: 'format' };
    const subs = [...textTracks(head), ...pgsTracks(head)];
    if (!subs.length) return { v: PROBE_V, tracks: [] };
    let pts;
    try { pts = await readCues(read, head, subs.map((t) => t.num)); } catch (e) { if (unreadable(e)) return { v: PROBE_V, tracks: [], why: 'noindex', missed: subs.map(describe) }; throw e; }
    const indexed = new Set(pts.map((p) => p.track));
    const tracks = subs.filter((t) => indexed.has(t.num)).map((t) => ({ ...describe(t), mkvLang: t.lang, ...labelOf(t) }));
    const missed = subs.filter((t) => !indexed.has(t.num)).map(describe);
    // why：有字幕軌道，但索引裡全都查不到每一句的位置（要整支讀完才拿得到，不抽）。missed：查不到的那幾條（管理端說明用）
    return { v: PROBE_V, tracks, why: tracks.length ? undefined : 'noindex', missed: missed.length ? missed : undefined };
  }

  // 把查到的內建字幕放進影片的字幕清單（v.subs，外掛的在前），並登記每一個的代號（assets）。可以重複呼叫：內建的那幾個每次重新放
  async function place(v, assets) {
    v.subs = (v.subs || []).filter((s) => s.from !== 'mkv');
    const tracks = v.mkv && v.mkv.tracks ? v.mkv.tracks : [];
    const fp = fpOf(v), pull = !isR2(v.path);   // PikPak 的影片：瀏覽器可以自己直接向 PikPak 讀（R2 的文字字幕一律由後台抽）
    const list = tracks.slice().sort((a, b) => ((a.format === 'pgs') - (b.format === 'pgs')) || a.rank - b.rank || a.num - b.num);
    for (const t of list) {
      const sid = await idOf(v.path + '#mkv' + t.num);
      const format = t.format === 'pgs' ? 'pgs' : 'ass';
      assets.set(sid, { kind: 'sub', video: v.id, path: v.path, ext: 'mkv', track: t.num, format, bytes: v.bytes, modified: v.modified });
      const s = { src: `/sub/${sid}?v=${fp}`, lang: t.lang, label: t.label, from: 'mkv', format, track: t.num, bytes: v.bytes };
      if (format === 'ass') s.prep = true;            // 第一次要時後台要先抽（十幾秒）；抽好之後 backend/library.js 改標 ready
      if (pull || format === 'pgs') s.pull = true;    // 瀏覽器可以自己從影片檔讀（圖片字幕一律這樣讀）
      v.subs.push(s);
    }
    relabel(v.subs);
  }

  /*
   * 掃描之後呼叫：替 MKV 補上檔案裡內建的字幕（videos、assets 直接改）。
   * prev：上一次的掃描結果（大小與修改時間沒變的，直接沿用上一次查到的，不再讀檔案）
   * limit：這一次最多查幾支還沒查過的（0：只沿用，不讀檔案；FR-057 起掃描與同步都是 0，查改到點開時）
   * until：過了這個時間（毫秒）就不再開始查新的一批，已經在查的查完為止
   * 回傳這一次新查到結果的支數（0 代表沒有新的，不用再存一次）
   */
  async function attach(videos, assets, prev = [], { limit = 0, until = Infinity } = {}) {
    const before = new Map(prev.map((v) => [v.path, v]));
    const todo = [], touched = new Set();
    for (const v of videos) {
      if (v.ext !== 'mkv') continue;
      const p = before.get(v.path);
      if (p && p.mkv && p.bytes === v.bytes && p.modified === v.modified) {
        v.mkv = p.mkv;
        touched.add(v);
        if (p.mkv.v === PROBE_V) continue;   // 這一版查過的：不再讀
      }
      if (todo.length < limit) todo.push(v);
    }
    let got = 0;
    for (let i = 0; i < todo.length && Date.now() < until; i += 4) {
      await Promise.all(todo.slice(i, i + 4).map(async (v) => {
        try { v.mkv = await probe(v); touched.add(v); got++; }
        catch (e) { console.warn('[mkvsubs] 這一支這次查不到，下一次再查：', v.id, (e && (e.name || e.message)) || e); }   // 記錄裡只有影片代號，沒有檔名
      }));
    }
    for (const v of touched) await place(v, assets);
    return got;
  }

  // 把抽好的放進 R2（先放內容、最後才放 index.json：index.json 在，代表全部都放好了），並記在資料庫「這一版抽好了」
  async function save(vid, fp, files, index) {
    const base = baseOf(vid, fp);
    if (bucket) {
      for (const [name, data] of files) await bucket.put(base + name, data);
      await bucket.put(base + 'index.json', JSON.stringify(index));
    }
    if (store) await store.markSubs(vid, fp).catch(() => {});
    return remember(base, { index, get: async (name) => files.get(name) || null });
  }

  /*
   * 把一支影片的每一條文字字幕與字型抽出來（已經抽過就直接拿）。item：字幕代號登記的那一筆，或影片本身
   * （要有 video 或 id、path、bytes、modified）。回傳 { index, get(名字) }
   */
  async function ensure(item) {
    const vid = item.video || item.id, fp = fpOf(item);
    const have = await bundleOf(vid, fp);
    if (have) return have;
    const base = baseOf(vid, fp);
    if (busy.has(base)) return busy.get(base);
    const job = (async () => {
      // 一段最多等 15 秒、讀不到再試兩次；整支最多 90 秒（cfg.mkvExtractMs 可以改，給檢查用）：PikPak 一直卡住時早一點放棄，下次再試
      const read = await readerOf(item, { timeout: 15000, retries: 2, signal: AbortSignal.timeout(cfg.mkvExtractMs ?? EXTRACT_MS) });
      const head = await readHead(read);
      if (!head) throw fail('這個檔案看不懂。', 404);
      const stats = {};
      let all;
      try { all = await extractAll(read, head, { size: item.bytes || Infinity, stats }); } catch (e) { if (unreadable(e)) throw fail('這支影片沒有讀得出來的文字字幕。', 404); throw e; }
      const enc = new TextEncoder(), files = new Map();
      for (const [num, ass] of all.texts) files.set(`t${num}.ass`, enc.encode(ass));
      all.fonts.forEach((f, i) => files.set(`f${i}`, f.data));
      return save(vid, fp, files, { v: 2, tracks: all.tracks, all: all.all, fonts: all.fonts.map((f) => ({ mime: f.mime || 'font/ttf', name: f.name })), lines: all.lines, at: Date.now(), by: 'server' });
    })();
    busy.set(base, job);
    try { return await job; } finally { busy.delete(base); }
  }

  /*
   * 管理員的瀏覽器抽好交上來的（site/js/admin.js；PikPak 的影片從 Cloudflare 讀常卡住，所以由瀏覽器讀）。video：片庫裡的那一支
   *   putFile(video, 名字, 內容)：一個檔案（t軌道編號.ass 或 f第幾個）。先放進 R2，還不算抽好
   *   finish(video, info)：全部交完了。info：{ bytes 讀的那個檔案的大小, tracks, all, fonts: [{ mime, name }], lines }
   *     大小要和片庫裡的一樣（不然是別的檔案）；每一條字幕、每一個字型都要已經交上來，才寫 index.json、記成抽好了
   */
  async function putFile(video, name, buf) {
    if (!bucket) throw fail('這個網站沒有接上 R2 儲存桶，放不了抽好的字幕。', 503);
    const m = String(name).match(/^(t\d{1,3}\.ass|f\d{1,3})$/);
    if (!m) throw fail('檔名不對。', 400);
    if (buf.byteLength > (name.startsWith('t') ? MAX_ASS : MAX_FONT)) throw fail('檔案太大了。', 413);
    await bucket.put(baseOf(video.id, fpOf(video)) + name, buf);
    return { ok: true };
  }
  async function finish(video, info) {
    if (!bucket) throw fail('這個網站沒有接上 R2 儲存桶，放不了抽好的字幕。', 503);
    if (Number(info.bytes) !== video.bytes) throw fail('交上來的字幕是從另一個版本的檔案抽的（大小不同），請重新整理管理端再試。', 409);
    const num = (x) => Number.isInteger(x) && x > 0 && x < 1000;
    const desc = (t) => ({ num: t.num, codec: String(t.codec || '').slice(0, 40), lang: String(t.lang || '').slice(0, 40), name: String(t.name || '').slice(0, 200), def: !!t.def, forced: !!t.forced, format: t.format === 'pgs' ? 'pgs' : 'ass', ...(t.indexed !== undefined ? { indexed: !!t.indexed } : {}) });
    const tracks = (Array.isArray(info.tracks) ? info.tracks : []).filter((t) => t && num(t.num)).slice(0, 60).map(desc);
    const all = (Array.isArray(info.all) ? info.all : []).filter((t) => t && num(t.num)).slice(0, 60).map(desc);
    const fonts = (Array.isArray(info.fonts) ? info.fonts : []).slice(0, 60).map((f) => ({ mime: String((f && f.mime) || 'font/ttf').slice(0, 80), name: String((f && f.name) || '').slice(0, 200) }));
    if (!tracks.length) throw fail('沒有交上任何字幕。', 400);
    const base = baseOf(video.id, fpOf(video));
    for (const t of tracks) if (!(await bucket.head(base + `t${t.num}.ass`))) throw fail(`第 ${t.num} 軌的字幕還沒交上來。`, 400);
    for (let i = 0; i < fonts.length; i++) if (!(await bucket.head(base + `f${i}`))) throw fail(`第 ${i + 1} 個字型還沒交上來。`, 400);
    const index = { v: 2, tracks, all, fonts, lines: Number(info.lines) || 0, at: Date.now(), by: 'admin' };
    await bucket.put(base + 'index.json', JSON.stringify(index));
    memo.delete(base);
    if (store) await store.markSubs(video.id, fpOf(video)).catch(() => {});
    return { ok: true };
  }

  // 這支影片抽好的字型的網址（外掛與內建的字幕都用同一份）。sid：網址上的字幕代號；v：版本（網址上的 ?v=）
  const fontUrls = (x, sid, fp) => x.index.fonts.map((_, i) => `/sub/${sid}/f${i}?v=${fp}`).join(',');
  const common = (request) => ({
    // 網址帶著版本（?v=）的：內容不會變（檔案換了網址就不同），可以記久一點；沒帶的（舊的網頁）照舊只記 10 分鐘
    'Cache-Control': new URL(request.url).searchParams.has('v') ? 'private, max-age=86400' : 'private, max-age=600',
    Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff',
  });

  /*
   * 送內建的字幕（font 是 null）或字型（font 是第幾個）。item：字幕代號登記的那一筆；sid：網址上的字幕代號
   * 圖片字幕（PGS）不由後台送（瀏覽器自己從影片檔讀，見最上面第 3 點）
   */
  async function serve(request, item, sid, font = null) {
    if (item.format === 'pgs') return new Response('not found', { status: 404 });
    const x = await ensure(item);
    const head = request.method === 'HEAD', fp = fpOf(item);
    if (font === null) {
      if (!hasTrack(x.index, item.track)) return new Response('not found', { status: 404 });
      const body = await x.get(`t${item.track}.ass`);
      if (!body) return new Response('not found', { status: 404 });
      return new Response(head ? null : body, { headers: { ...common(request), 'Content-Type': 'text/plain; charset=utf-8', 'X-OO-Fonts': fontUrls(x, sid, fp) } });
    }
    return sendFont(request, x, font);
  }
  async function sendFont(request, x, font) {
    const f = x.index.fonts[font];
    const body = f && (await x.get(`f${font}`));
    if (!body) return new Response('not found', { status: 404 });
    return new Response(request.method === 'HEAD' ? null : body, { headers: { ...common(request), 'Cache-Control': 'private, max-age=86400', 'Content-Type': FONT_TYPE.test(f.mime) ? f.mime : 'font/ttf' } });
  }
  /*
   * 外掛字幕所屬的影片抽好的字型：video 是片庫裡的那一支。沒有抽好（或不是 MKV）回傳 null。
   *   fontsFor(video, sid)        → 給 X-OO-Fonts 的網址（字幕代號用外掛那一個的）
   *   fontOf(request, video, i)   → 送第 i 個字型
   * 只看已經抽好的，不會為了外掛的字幕去抽（外掛的字幕不用等）
   */
  async function fontsFor(video, sid) {
    if (!video || video.ext !== 'mkv' || !(video.mkv && video.mkv.tracks && video.mkv.tracks.some((t) => t.format !== 'pgs'))) return null;
    const x = await bundleOf(video.id, fpOf(video)).catch(() => null);
    return x && x.index.fonts.length ? fontUrls(x, sid, fpOf(video)) : null;
  }
  async function fontOf(request, video, font) {
    const x = video && video.ext === 'mkv' ? await bundleOf(video.id, fpOf(video)).catch(() => null) : null;
    return x ? sendFont(request, x, font) : new Response('not found', { status: 404 });
  }

  return { attach, probe, ensure, serve, putFile, finish, fontsFor, fontOf };
}
