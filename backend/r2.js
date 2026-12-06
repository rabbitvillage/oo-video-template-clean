/*
 * R2 的影片：獨立的一條上片管線（FR-041）
 * ------------------------------------------------------------
 * R2 是 Cloudflare 的檔案儲存。放在 R2 的影片和 PikPak 的影片是兩條線：
 *   PikPak   檔案放進網路硬碟 → 後台掃描 → 管理端「從 PikPak 匯入」→ 播放時瀏覽器直接向 PikPak 拿（直連）
 *   R2       用這台電腦的工具（tools/r2-upload.mjs）經由這裡上傳 → 同步時直接登記成草稿 → 播放時一律由後台從 R2 送
 * R2 的影片不靠 PikPak，也不走「從 PikPak 匯入」。每一支都帶著來源標籤 source: 'r2'（管理端看得到，網站的片庫清單不送出去）。
 *
 * 儲存桶裡的擺法和 PikPak 的影片資料夾一樣（規則寫在 backend/pikpak.js 開頭），所以認片名、季與集、圖片、字幕用的是同一套程式：
 *   lib/作品資料夾/影片檔.mp4
 *   lib/作品資料夾/logo.webp、banner.jpg、poster.webp、影片檔名_Thumbnail.webp、影片檔名.tc.ass、影片檔名.nfo、tvshow.nfo
 * 只看 lib/ 底下。儲存桶裡其他位置留給以後別的用途，這裡不會列出來，也不會送出去。
 *
 * 為什麼不是每次都去列儲存桶：R2 裡的東西只會經由這條管線改變，所以只在「同步」時列一次，結果存在資料庫（meta 的 r2_scan），
 * 每一台後台共用；平常送片庫清單完全不碰儲存桶。（列一次算一次寫入類的操作，免費額度每月 100 萬次。）
 *
 * bucket 是 Cloudflare 的 R2 綁定（正式網站是 env.MEDIA，這台電腦是 tools/r2-local.mjs 開的模擬儲存桶），用法相同。
 */
import { idOf, scanLibrary, workArtOf } from './pikpak.js';
import { pack, unpack, PACK_LIMIT } from './pack.js';

export const R2_ROOT = 'r2:/';               // R2 影片的「位置」開頭，和 PikPak 的位置分得開；影片代號由位置算出來，所以兩邊不會撞號
const PREFIX = 'lib/';                       // 片庫在儲存桶裡的位置
export const PART_BYTES = 16 * 1024 * 1024;  // 一段最多 16 MB：比這個大的檔案分段上傳（R2 規定除了最後一段，每段至少 5 MB、而且一樣大）
const OK_EXT = /\.(mp4|m4v|mov|mkv|webm|png|webp|jpe?g|avif|ass|ssa|nfo)$/i;
// 副檔名對應的內容類型（和 backend/app.js 的那一份相同）
const TYPES = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm',
  png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg', jpeg: 'image/jpeg', avif: 'image/avif',
};

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
// 儲存桶自己回報的錯誤（例如分段大小不合規定）：把它說的原因帶給工具，不要只說「出錯了」
const asked = async (job) => { try { return await job(); } catch (e) { throw e.status ? e : fail('R2 沒有接受這個請求：' + String(e.message || e).slice(0, 200), 502); } };

/*
 * 工具交來的名字（作品資料夾/檔名）→ 儲存桶裡的位置。不合規定就拒絕，免得有人把檔案寫到片庫以外的地方。
 * 一定要放在資料夾裡（一部作品一個資料夾）；資料夾最多三層。
 * 名字統一成同一種寫法（NFC）：日文的濁音在 macOS 上可能被拆成兩個字，不統一的話同一個名字會被當成兩個。
 */
export function keyFor(name) {
  const segs = String(name || '').normalize('NFC').split('/');
  if (segs.length < 2 || segs.length > 4) throw fail('檔案要放在作品的資料夾裡，寫成「作品資料夾/檔名」。');
  for (const s of segs) {
    if (!s || s === '.' || s === '..' || s.length > 200 || s !== s.trim() || /[\u0000-\u001f\u007f\\]/.test(s)) throw fail('資料夾或檔名裡有不能用的字。');
  }
  if (!OK_EXT.test(segs[segs.length - 1])) throw fail('只收影片、圖片、字幕（.ass、.ssa）與 .nfo。');
  const key = PREFIX + segs.join('/');
  if (new TextEncoder().encode(key).length > 900) throw fail('資料夾加檔名太長了。');
  return key;
}
// 作品資料夾的名字 → 它在儲存桶裡的開頭（lib/作品資料夾/）。刪除整個作品時用（FR-042）；只收最上層的一個資料夾名字
export function folderFor(name) {
  const s = String(name || '').normalize('NFC');
  if (!s || s === '.' || s === '..' || s.length > 200 || s !== s.trim() || /[\u0000-\u001f\u007f\\/]/.test(s)) throw fail('作品資料夾的名字不對。');
  return PREFIX + s + '/';
}
// 位置（r2:/作品/檔名，每一段編碼過，和 PikPak 的位置同一種寫法）↔ 儲存桶裡的位置（lib/作品/檔名）
const pathOf = (key) => R2_ROOT + key.slice(PREFIX.length).split('/').map(encodeURIComponent).join('/');
export const keyOf = (path) => PREFIX + String(path).slice(R2_ROOT.length).split('/').map((s) => { try { return decodeURIComponent(s); } catch { return s; } }).join('/');
export const isR2 = (path) => String(path || '').startsWith(R2_ROOT);

// 把儲存桶裡 lib/ 底下的東西全部列出來（一次最多 1000 個，一頁一頁讀）
async function listAll(bucket, prefix = PREFIX) {
  const out = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix, limit: 1000, cursor });
    for (const o of page.objects) out.push({ key: o.key, size: o.size, uploaded: +new Date(o.uploaded) || 0 });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && out.length < 20000);
  return out;
}

// 一長串「位置」排成一個一個資料夾，樣子和 PikPak 的 listFolder 回傳的一樣，掃描的程式才能直接用
function foldersOf(objects) {
  const folders = new Map([[R2_ROOT, []]]);
  for (const o of objects) {
    const segs = o.key.slice(PREFIX.length).split('/');
    if (segs.some((s) => !s)) continue;
    let dir = R2_ROOT;
    for (const seg of segs.slice(0, -1)) {
      const next = dir + encodeURIComponent(seg) + '/';
      if (!folders.has(next)) { folders.set(next, []); folders.get(dir).push({ path: next, name: seg, dir: true, bytes: 0, modified: 0 }); }
      dir = next;
    }
    const name = segs[segs.length - 1];
    folders.get(dir).push({ path: dir + encodeURIComponent(name), name, dir: false, bytes: o.size, modified: o.uploaded });
  }
  for (const items of folders.values()) items.sort((a, b) => a.name.localeCompare(b.name));
  return folders;
}

/*
 * 把 R2 那一份併進整份掃描結果（PikPak 的加 R2 的）。part 是 null 代表 R2 沒有東西（或沒有接上）。
 * data：{ at, root, videos, assets: [[代號, 圖片或字幕], …] }。回傳新的一份，原本的不動。
 */
export function withR2(data, part) {
  const videos = data.videos.filter((v) => v.source !== 'r2');
  const assets = data.assets.filter(([, a]) => a.source !== 'r2');
  if (part) {
    videos.push(...part.videos);
    assets.push(...part.assets);
    videos.sort((a, b) => b.modified - a.modified || a.id.localeCompare(b.id));
  }
  return { ...data, videos, assets };
}

// 「Range: bytes=…」→ { start, end }。沒有要求範圍回傳 null；範圍不合理（超出檔案）回傳 false
function rangeOf(header, size) {
  const m = String(header || '').match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) { const n = Number(m[2]); return n > 0 && size > 0 ? { start: Math.max(0, size - n), end: size - 1 } : false; }   // bytes=-500：最後 500 個位元組
  const start = Number(m[1]), end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : false;
}


export function makeR2({ bucket, store, subs = null }) {
  const nfoCache = new Map();   // .nfo 的內容，檔案沒改就不重讀

  // 列出儲存桶，用和 PikPak 相同的規則認出影片、圖片、字幕。prev：上一次同步的結果（MKV 內建字幕查過的沿用）
  async function scan(prev) {
    const objects = await listAll(bucket);
    const folders = foldersOf(objects);
    const cfg = {
      root: R2_ROOT,
      list: async (_, dir) => folders.get(dir) || [],
      open: async (_, path) => { const o = await bucket.get(keyOf(path)); return o ? new Response(o.body) : new Response(null, { status: 404 }); },
    };
    const { videos, assets } = await scanLibrary(cfg, nfoCache);
    // MKV 內建的字幕（母版-FR-008，backend/mkvsubs.js）：只沿用查過的，不讀影片檔。
    // 還沒查過的等觀眾點開時才查（FR-057，backend/app.js 的 withSubs）。以前同步時順便查、最多 20 秒，上傳、刪除完都要等它
    if (subs) await subs.attach(videos, assets, (prev && prev.videos) || [], { limit: 0 }).catch(() => {});
    // 作品共用的橫幅與總封面（FR-051）：每一集都有自己的那一張時，掃描不會用到它，網站就送不出來；
    // 管理端「R2 檔案」頁的兩格要預覽，所以一律登記（只是圖片，網址就是 GET / 回報的那一個）
    for (const [dir, items] of folders) {
      if (dir === R2_ROOT || dir.slice(R2_ROOT.length).split('/').length !== 2) continue;   // 只看作品資料夾的最上層
      const files = items.filter((it) => !it.dir);
      for (const n of workArtOf(files.map((it) => it.name)).keys()) {
        const it = files.find((x) => x.name === n), id = await idOf(it.path);
        if (!assets.has(id)) assets.set(id, { path: it.path, ext: (n.match(/\.([^.]+)$/) || [])[1].toLowerCase() });
      }
    }
    for (const v of videos) v.source = 'r2';
    for (const a of assets.values()) a.source = 'r2';
    return { at: Date.now(), videos, assets: [...assets], objects: objects.length, bytes: objects.reduce((n, o) => n + o.size, 0) };
  }

  // 存進資料庫：壓縮後再存（FR-057；以前沒壓縮、超過 1.5 MB 就存不進去）
  async function save(data) {
    const packed = await pack(JSON.stringify(data));
    if (packed.length >= PACK_LIMIT) throw fail('R2 裡的影片太多，清單放不進資料庫的一格。', 507);
    await store.saveR2(packed);
  }

  const api = {
    // 存在資料庫裡的那一份（沒有同步過就是 null）
    async load() {
      const raw = await store.loadR2();
      if (!raw) return null;
      try { return JSON.parse(await unpack(raw)); } catch { return null; }   // FR-057 起是壓縮過的，以前沒壓縮的也讀得懂（backend/pack.js）
    },

    // 同步：重新列一次儲存桶，存進資料庫給每一台後台用。回傳新的那一份
    async sync() {
      const prev = await api.load().catch(() => null);
      const data = await asked(() => scan(prev));
      await save(data);
      return data;
    },

    /*
     * 點開時查到的 MKV 字幕（FR-057）存回同步結果。v：片庫裡那一支；mkv：查到的結果。
     * 同步結果裡找不到同一個檔案（大小、修改時間不同：剛好換了檔案）就不存，回傳 null；存好了回傳新的那一份
     */
    async keepMkv(v, mkv) {
      const part = await api.load();
      const x = part && part.videos.find((p) => p.path === v.path && p.bytes === v.bytes && p.modified === v.modified);
      if (!x || !subs) return null;
      const assets = new Map(part.assets);
      await subs.attach([x], assets, [{ ...x, mkv }], { limit: 0 });
      for (const a of assets.values()) a.source = 'r2';
      part.assets = [...assets];
      await save(part);
      return part;
    },

    /*
     * 刪除（FR-042；管理端「R2 檔案」那一頁用，入口在 backend/admin.js）。刪了救不回來。
     *   folder 是 false：name 是「作品資料夾/檔名」，刪那一個檔案（不存在回 404）
     *   folder 是 true ：name 是作品資料夾的名字，底下的檔案全部刪掉
     * 只碰得到片庫（lib/）底下的東西。回傳刪掉的每一個檔案在片庫裡的位置（r2:/…），
     * 呼叫的人用它把片庫裡對應的影片一起移除
     */
    async remove(name, folder = false) {
      if (!folder) {
        const k = keyFor(name);
        if (!(await asked(() => bucket.head(k)))) throw fail('R2 裡沒有這個檔案。', 404);
        await asked(() => bucket.delete(k));
        return [pathOf(k)];
      }
      const keys = (await asked(() => listAll(bucket, folderFor(name)))).map((o) => o.key);
      if (!keys.length) throw fail('R2 裡沒有這個作品資料夾。', 404);
      for (let i = 0; i < keys.length; i += 500) await asked(() => bucket.delete(keys.slice(i, i + 500)));   // 一次最多刪 1000 個
      return keys.map(pathOf);
    },

    /*
     * 上片管線的入口（網址在 /api/admin/r2 底下；只有管理員進得來，把關在 backend/admin.js）：
     *   GET    /                 儲存桶裡現有的檔案（名字、大小、上傳時間；作品共用的橫幅與總封面另外標出來，FR-051）
     *   PUT    /file             上傳一個小檔案（一段以內）：內容就是檔案本身
     *   POST   /upload           開始分段上傳，回傳這一次上傳的代號
     *   PUT    /upload/代號/第幾段  上傳其中一段，回傳這一段的憑證（etag）
     *   POST   /upload/代號       全部傳完：{ parts: [{ partNumber, etag }] }，R2 把各段接成一個檔案
     *   DELETE /upload/代號       放棄這一次上傳，已經傳的各段丟掉
     * 檔案的名字（作品資料夾/檔名）放在標頭 x-oo-name（編碼過），不放在網址上：網址會留在執行記錄裡。
     * 同步（POST /sync）要動到片庫，寫在 backend/admin.js。不歸這裡管的回傳 null。
     */
    async handle(request, sub) {
      const method = request.method;
      if (sub === '/' && method === 'GET') {
        const objects = await asked(() => listAll(bucket));
        // 每個作品資料夾最上層「整部作品共用」的橫幅與總封面（FR-051）：標出來，管理端的兩格才知道現在用的是哪一張；
        // 附上它在網站上的圖片網址（/art/代號，和片庫清單裡的同一個）給兩格預覽。不送檔案在儲存桶以外的任何位置
        const top = new Map();
        for (const o of objects) {
          const segs = o.key.slice(PREFIX.length).split('/');
          if (segs.length !== 2) continue;
          if (!top.has(segs[0])) top.set(segs[0], []);
          top.get(segs[0]).push(segs[1]);
        }
        const art = new Map();
        for (const [dir, names] of top) for (const [n, a] of workArtOf(names)) art.set(dir + '/' + n, a);
        const files = await Promise.all(objects.map(async (o) => {
          const name = o.key.slice(PREFIX.length), a = art.get(name);
          const f = { name, size: o.size, uploaded: new Date(o.uploaded).toISOString() };
          if (a) Object.assign(f, { role: a.role, use: a.use, src: '/art/' + (await idOf(pathOf(o.key))) });
          return f;
        }));
        return json({ files, partBytes: PART_BYTES });
      }
      const key = () => {
        let name = '';
        try { name = decodeURIComponent(request.headers.get('x-oo-name') || ''); } catch { throw fail('檔名的寫法不對。'); }
        return keyFor(name);
      };
      // 檔案內容：一定要標明是原始資料（別的網站沒辦法偷偷送出這種請求），而且不能超過一段的大小
      const bytes = async () => {
        if (!(request.headers.get('content-type') || '').includes('application/octet-stream')) throw fail('格式不對。', 415);
        if (Number(request.headers.get('content-length')) > PART_BYTES) throw fail('這一段太大了。', 413);
        const buf = await request.arrayBuffer();
        if (buf.byteLength > PART_BYTES) throw fail('這一段太大了。', 413);
        return buf;
      };
      if (sub === '/file' && method === 'PUT') {
        const k = key(), buf = await bytes();
        const o = await asked(() => bucket.put(k, buf));
        return json({ ok: true, size: o.size });
      }
      if (sub === '/upload' && method === 'POST') {
        const k = key();
        const up = await asked(() => bucket.createMultipartUpload(k));
        return json({ id: up.uploadId, partBytes: PART_BYTES });
      }
      const part = sub.match(/^\/upload\/([\w.~-]{8,1024})\/(\d{1,5})$/);
      if (part && method === 'PUT') {
        const n = Number(part[2]);
        if (n < 1 || n > 10000) throw fail('段數不對。');
        const k = key(), buf = await bytes();
        const done = await asked(async () => (await bucket.resumeMultipartUpload(k, part[1])).uploadPart(n, buf));
        return json({ partNumber: done.partNumber, etag: done.etag });
      }
      const whole = sub.match(/^\/upload\/([\w.~-]{8,1024})$/);
      if (whole && method === 'POST') {
        const k = key();
        let body = {};
        try { body = await request.json(); } catch { /* 下面會擋 */ }
        const parts = Array.isArray(body.parts) ? body.parts.map((p) => ({ partNumber: Number(p?.partNumber), etag: String(p?.etag || '') })) : [];
        if (!parts.length || parts.length > 10000 || parts.some((p) => !Number.isInteger(p.partNumber) || p.partNumber < 1 || !p.etag)) throw fail('各段的清單不對。');
        const o = await asked(async () => (await bucket.resumeMultipartUpload(k, whole[1])).complete(parts));
        return json({ ok: true, size: o.size });
      }
      if (whole && method === 'DELETE') {
        const k = key();
        await asked(async () => (await bucket.resumeMultipartUpload(k, whole[1])).abort());
        return json({ ok: true });
      }
      return null;
    },

    /*
     * 把 R2 裡的一個檔案送給瀏覽器。kind：media 影片、art 圖片、sub 字幕。
     * 一律由後台送，不給任何可以轉傳的網址；誰能拿，呼叫的人（backend/app.js）已經檢查過。
     * 支援拖進度（Range）：只從儲存桶讀瀏覽器要的那一段。
     */
    async send(request, item, kind) {
      const k = keyOf(item.path);
      const headers = {
        'Content-Type': kind === 'sub' ? 'application/octet-stream' : TYPES[item.ext] || 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Cache-Control': kind === 'media' ? 'private, no-store' : 'private, max-age=600',
      };
      if (kind === 'sub') Object.assign(headers, { Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' });   // 和 PikPak 的字幕同一條規則
      // 字幕的網址帶著版本（?v=，母版-FR-008）：換了檔案網址就不同，可以記久一點
      if (kind === 'sub' && new URL(request.url).searchParams.has('v')) headers['Cache-Control'] = 'private, max-age=86400';
      if (request.method === 'HEAD') {
        const h = await bucket.head(k);
        if (!h) return new Response('not found', { status: 404 });
        return new Response(null, { headers: { ...headers, 'Content-Length': String(h.size) } });
      }
      const want = rangeOf(request.headers.get('range'), item.bytes);
      if (want === false) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${item.bytes}` } });
      const o = await bucket.get(k, want ? { range: { offset: want.start, length: want.end - want.start + 1 } } : undefined);
      if (!o) return new Response('not found', { status: 404 });
      // 字幕：整份讀進來再送（很小）。呼叫的人還要再查字型才送出，接著串流送的話中間可能被回收（見 backend/app.js 的 send）
      if (kind === 'sub' && !want) { const buf = await o.arrayBuffer(); return new Response(buf, { headers: { ...headers, 'Content-Length': String(buf.byteLength) } }); }
      if (!want) return new Response(o.body, { headers: { ...headers, 'Content-Length': String(o.size) } });
      return new Response(o.body, { status: 206, headers: { ...headers, 'Content-Length': String(want.end - want.start + 1), 'Content-Range': `bytes ${want.start}-${want.end}/${o.size}` } });
    },
  };
  return api;
}
