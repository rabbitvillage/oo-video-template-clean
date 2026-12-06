/*
 * 隱形水印：R2 影片的可選項目（FR-043）
 * ------------------------------------------------------------
 * 不是每支影片都要。管理端把某支 R2 影片的「水印」打開之後：
 *   1. 這台電腦上的工具（tools/wm-process.mjs）把那支影片做成兩版，肉眼看不出差別：A 版藏一串記號、B 版藏相反的那一串，
 *      各切成幾秒一段，傳到儲存桶的 wm/影片代號/批號/a/第幾段.ts 與 …/b/第幾段.ts。
 *      （藏記號要用顯示晶片與轉檔工具，Cloudflare 上跑不動，所以這一步只能在這台電腦做。）
 *   2. 之後這支影片改成一段一段播（HLS）。每位會員的每一段，由後台決定給 A 還是 B；
 *      網址上看不出是哪一版，會員也選不了。給的順序就是他的記號。
 *   3. 拿到外流的影片：用工具讀出每一段比較像 A 還是 B，交給這裡的「校驗」（identify），和每位會員該有的順序比對，就知道是誰。
 * 沒開的影片照舊（整個檔案由後台送）。水印只能事後追查，不能阻止盜錄。
 *
 * 每位會員的順序怎麼來：用一把只存在資料庫裡的鑰匙，對「誰｜哪支影片｜第幾組」算雜湊，一次得到 256 段的 A/B。
 * 同一個人看同一支影片，每次都一樣；不同人、不同影片之間看起來像亂數，互不相關。鑰匙不會離開後台。
 *
 * 一支影片的水印設定存在資料庫 videos.wm（JSON）：
 *   { on: 要不要照水印的方式送, ready: 做好的那一批（沒有就是 null）{ rev 批號, n 幾段, durs 每一段幾秒, secs 總長, bytes 佔多少, at 做好的時間 } }
 * 處理工具傳完一批（ready）時會順便打開；之後管理端可以關掉、再打開。
 * 兩個都有（on 而且 ready）才會真的照水印的方式送。
 */
const enc = new TextEncoder();
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const hexOf = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export const WM_PREFIX = 'wm/';        // 水印的分段在儲存桶裡的位置（片庫是 lib/，兩邊分開）
export const WM_PART_BYTES = 16 * 1024 * 1024;
const ID = /^[0-9a-f]{12}$/, REV = /^[0-9a-f]{8}$/;
export const wmKey = (id, rev, variant, n) => `${WM_PREFIX}${id}/${rev}/${variant}/${n}.ts`;

// 資料庫裡那一欄（JSON 文字或已經解開的）→ 固定的樣子。看不懂的一律當成沒有
export function wmInfo(raw) {
  let x = raw;
  if (typeof raw === 'string') { try { x = JSON.parse(raw); } catch { x = null; } }
  if (!x || typeof x !== 'object') return { on: false, ready: null };
  const r = x.ready;
  const ok = r && REV.test(r.rev) && Number.isInteger(r.n) && r.n > 0 && Array.isArray(r.durs) && r.durs.length === r.n;
  return { on: !!x.on, ready: ok ? { rev: r.rev, n: r.n, durs: r.durs, secs: Number(r.secs) || 0, bytes: Number(r.bytes) || 0, at: r.at || null } : null };
}
// 這支影片現在是不是照水印的方式送
export const wmActive = (wm) => !!(wm && wm.on && wm.ready);

// 「Range: bytes=…」→ { start, end }；沒有要求範圍回傳 null；範圍不合理回傳 false（和 backend/r2.js 的同一個算法）
function rangeOf(header, size) {
  const m = String(header || '').match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) { const n = Number(m[2]); return n > 0 && size > 0 ? { start: Math.max(0, size - n), end: size - 1 } : false; }
  const start = Number(m[1]), end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start <= end && start < size ? { start, end } : false;
}

export function makeWm({ store, bucket }) {
  // 鑰匙：第一次用到時產生、存在資料庫（meta 的 wm_secret），之後每一台後台都用同一把
  let keyP = null;
  const key = () => (keyP ||= store.secret('wm_secret', () => hexOf(crypto.getRandomValues(new Uint8Array(32))))
    .then((s) => crypto.subtle.importKey('raw', enc.encode(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']))
    .catch((e) => { keyP = null; throw e; }));
  const blocks = new Map();   // 算過的記著（這一台後台），同一個人播同一支影片不用每一段重算
  async function block(who, id, j) {
    const k = `${who}|${id}|${j}`;
    let b = blocks.get(k);
    if (!b) {
      b = new Uint8Array(await crypto.subtle.sign('HMAC', await key(), enc.encode(k)));
      if (blocks.size > 5000) blocks.clear();
      blocks.set(k, b);
    }
    return b;
  }
  // 這個人看這支影片的第 n 段，給哪一版：true = A，false = B
  async function isA(who, id, n) {
    const b = await block(who, id, Math.floor(n / 256)), i = n % 256;
    return ((b[i >> 3] >> (7 - (i & 7))) & 1) === 1;
  }
  // 這個人看這支影片，前 count 段該有的順序：+1 = A，-1 = B
  async function signs(who, id, count) {
    const out = new Int8Array(count);
    for (let n = 0; n < count; n++) out[n] = (await isA(who, id, n)) ? 1 : -1;
    return out;
  }

  // 把儲存桶裡某個開頭底下的東西全部刪掉，回傳刪了幾個
  async function wipe(prefix) {
    let n = 0, cursor;
    do {
      const page = await bucket.list({ prefix, limit: 1000, cursor });
      const keys = page.objects.map((o) => o.key);
      if (keys.length) await bucket.delete(keys);
      n += keys.length;
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    return n;
  }

  return {
    signs,

    /*
     * 送給播放器。n 是 null：播放清單（每一段的網址都一樣是「第幾段.ts」，看不出是哪一版）；n 是數字：第 n 段。
     * who 是看的人（會員代號，或用管理端密碼登入的 'admin'）；誰能看，呼叫的人（backend/app.js）已經檢查過。
     * 每個人拿到的內容不一樣，所以一律不准任何地方留快取。
     */
    async serve(request, id, ready, n, who) {
      if (n === null) {
        const lines = ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${Math.ceil(Math.max(...ready.durs))}`, '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD'];
        ready.durs.forEach((d, i) => lines.push(`#EXTINF:${Number(d).toFixed(6)},`, `${i}.ts`));
        lines.push('#EXT-X-ENDLIST', '');
        return new Response(request.method === 'HEAD' ? null : lines.join('\n'), { headers: { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'private, no-store', Vary: 'Cookie' } });
      }
      if (n >= ready.n) return new Response('not found', { status: 404 });
      const k = wmKey(id, ready.rev, (await isA(who, id, n)) ? 'a' : 'b', n);
      const headers = { 'Content-Type': 'video/mp2t', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', Vary: 'Cookie' };
      const asked = request.headers.get('range');
      if (request.method === 'HEAD' || asked) {
        const h = await bucket.head(k);
        if (!h) return new Response('not found', { status: 404 });
        if (request.method === 'HEAD') return new Response(null, { headers: { ...headers, 'Content-Length': String(h.size) } });
        const want = rangeOf(asked, h.size);
        if (want === false) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${h.size}` } });
        if (want) {
          const o = await bucket.get(k, { range: { offset: want.start, length: want.end - want.start + 1 } });
          if (!o) return new Response('not found', { status: 404 });
          return new Response(o.body, { status: 206, headers: { ...headers, 'Content-Length': String(want.end - want.start + 1), 'Content-Range': `bytes ${want.start}-${want.end}/${h.size}` } });
        }
      }
      const o = await bucket.get(k);
      if (!o) return new Response('not found', { status: 404 });
      return new Response(o.body, { headers: { ...headers, 'Content-Length': String(o.size) } });
    },

    /* ---------- 下面是管理端用的（入口在 backend/admin.js，只有管理員） ---------- */

    // 開始傳新的一批：給一個批號。新舊兩批放在不同的位置，傳到一半不會影響正在播的那一批
    begin() { return hexOf(crypto.getRandomValues(new Uint8Array(4))); },

    // 收下一段（A 或 B 的第 n 段）
    async put(request, id, rev, variant, n) {
      if (!ID.test(id) || !REV.test(rev) || !['a', 'b'].includes(variant) || !(n >= 0 && n < 100000)) throw fail('這一段的位置不對。');
      if (!(request.headers.get('content-type') || '').includes('application/octet-stream')) throw fail('格式不對。', 415);
      if (Number(request.headers.get('content-length')) > WM_PART_BYTES) throw fail('這一段太大了。', 413);
      const buf = await request.arrayBuffer();
      if (!buf.byteLength) throw fail('這一段是空的。');
      if (buf.byteLength > WM_PART_BYTES) throw fail('這一段太大了。', 413);
      const o = await bucket.put(wmKey(id, rev, variant, n), buf);
      return { ok: true, size: o.size };
    },

    /*
     * 全部傳完：確認 A、B 兩版每一段都在，回傳要存進資料庫的 ready；順手把這支影片其他批（舊的、傳到一半放棄的）刪掉。
     * info：{ rev, durs: 每一段幾秒, secs: 總長 }
     */
    async finish(id, info) {
      const rev = String(info?.rev || ''), durs = Array.isArray(info?.durs) ? info.durs.map(Number) : [];
      if (!REV.test(rev)) throw fail('批號不對。');
      if (!durs.length || durs.length > 20000 || durs.some((d) => !(d > 0 && d < 60))) throw fail('每一段的長度清單不對。');
      const have = new Map();
      let cursor, bytes = 0;
      do {
        const page = await bucket.list({ prefix: `${WM_PREFIX}${id}/${rev}/`, limit: 1000, cursor });
        for (const o of page.objects) { have.set(o.key, o.size); bytes += o.size; }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      const missing = [];
      for (let n = 0; n < durs.length; n++) for (const v of ['a', 'b']) if (!have.get(wmKey(id, rev, v, n))) missing.push(`${v}/${n}`);
      if (missing.length) throw fail(`還有 ${missing.length} 段沒有傳到（例如 ${missing.slice(0, 3).join('、')}），先不啟用。`, 409);
      // 舊的批次：列出這支影片底下所有的，批號不是這一批的都刪掉
      let gone = 0;
      cursor = undefined;
      do {
        const page = await bucket.list({ prefix: `${WM_PREFIX}${id}/`, limit: 1000, cursor });
        const old = page.objects.map((o) => o.key).filter((k) => !k.startsWith(`${WM_PREFIX}${id}/${rev}/`));
        if (old.length) await bucket.delete(old);
        gone += old.length;
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      return { ready: { rev, n: durs.length, durs, secs: Number(info.secs) || durs.reduce((a, b) => a + b, 0), bytes, at: new Date().toISOString() }, removedOld: gone };
    },

    // 把這支影片做好的分段全部刪掉（關掉水印並清空，或影片本身被刪掉時）。回傳刪了幾個
    clear(id) { if (!ID.test(id)) throw fail('影片代號不對。'); return wipe(`${WM_PREFIX}${id}/`); },

    /*
     * 校驗：外流的影片比較像誰的。
     *   seg：工具讀出來的每一段分數（連續的段落；+ 像 A、- 像 B、越接近 0 越看不出來；讀不到的是 null）。
     *        外流的可能只是其中一小段，所以不知道它的第一段是原片的第幾段：每一個可能的起點都試。
     *   people：[{ id, name }]，要比對的人（全部會員，加上用管理端密碼看的 'admin'）。
     * 算法：把每個人、每個起點該有的順序（+1／-1）和分數相乘再加總。對的人會加出很大的正數；
     *       不對的人（順序和分數無關）加出來在 0 附近。除以「分數平方和的平方根」之後就是「離亂猜幾個標準差」（z）。
     * 回傳最像的幾位，與判斷「可信」所需要的 z（比對的組合越多，門檻越高）。
     */
    async identify(id, ready, seg, people) {
      const s = (Array.isArray(seg) ? seg : []).map((x) => (x === null || x === undefined || Number.isNaN(Number(x)) ? 0 : Number(x)));
      if (s.length < 4 || s.length > 20000) throw fail('讀到的段數太少，沒辦法比對（至少要 4 段）。');
      const N = ready.n, L = s.length;
      const results = [];
      for (const p of people) {
        const e = await signs(p.id, id, N);
        // 起點 k0：外流片段的第 0 段對到原片的第 k0 段。允許外流的片段比原片早開始一點（負的），或超出結尾，超出的部分不算
        let best = null;
        for (let k0 = -Math.min(L - 4, 2); k0 <= N - 4; k0++) {
          let sum = 0, sq = 0, used = 0, agree = 0;
          for (let i = 0; i < L; i++) {
            const n = k0 + i;
            if (n < 0 || n >= N || s[i] === 0) continue;
            sum += s[i] * e[n]; sq += s[i] * s[i]; used++;
            if (Math.sign(s[i]) === e[n]) agree++;
          }
          if (used < 4 || !sq) continue;
          const z = sum / Math.sqrt(sq);
          if (!best || z > best.z) best = { z, k0, used, agree };
        }
        if (best) results.push({ id: p.id, name: p.name, ...best });
      }
      results.sort((a, b) => b.z - a.z);
      const tried = Math.max(1, people.length * (N + 2));
      const need = Math.sqrt(2 * Math.log(tried / 0.001));   // 全部組合裡，亂猜碰巧超過它的機會約千分之一
      return { top: results.slice(0, 5).map((r) => ({ ...r, z: Math.round(r.z * 100) / 100 })), need: Math.round(need * 100) / 100, tried, segments: L, total: N };
    },
  };
}
