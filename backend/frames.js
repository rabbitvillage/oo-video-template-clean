/*
 * 第一幀縮圖（FR-047）
 * ------------------------------------------------------------
 * 影片旁邊沒有縮圖（影片檔名_Thumbnail.webp 這類）時，用影片的第一幀當這支影片在網站上的縮圖。
 *
 * 誰截：管理端頁面（site/js/admin.js 的 probeFrames）。它本來就會在背景一支一支讀影片的片長，
 *   讀完片長之後，對沒有縮圖、也還沒截過的影片，在瀏覽器裡解出第一幀、畫成 JPEG，傳到這裡。
 *   Cloudflare 的後台不能解影片，所以一定是瀏覽器截；PikPak 的臨時網址允許網頁讀畫面（回應帶 Access-Control-Allow-Origin: *）。
 *   第一幀整格是黑的（片頭淡入）時，管理端往後找第一格有畫面的，見 site/js/admin.js 的 grabFrame。
 * 存在哪：R2 儲存桶的 frames/名字.jpg（不在片庫 lib/ 底下，所以 R2 的掃描、上片、刪除作品都碰不到它），
 *   名字記在資料庫 videos.frame。每截一次換一個新名字，舊的那張刪掉；網址因此可以讓瀏覽器長期記住。
 * 誰能看：和影片旁邊的縮圖一樣，任何人都拿得到（訪客的卡片也要有圖）；只收 JPEG，送出時標明是圖片、不准瀏覽器猜類型。
 * 用在哪：backend/library.js 把它當成這支影片的 thumb（自己放的縮圖永遠優先），網站和管理端不用分辨。
 */
const PREFIX = 'frames/';
export const FRAME_MAX = 2 * 1024 * 1024;   // 一張最多 2 MB（寬 1280 的 JPEG 通常一兩百 KB）
const NAME = /^([0-9a-f]{12})-([0-9a-z]{4,12})$/;

export const frameUrl = (name) => (name ? `/frame/${name}.jpg` : null);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export function makeFrames({ store, bucket }) {
  return {
    // 存一張新的第一幀：檢查是不是 JPEG、大小，存進儲存桶、記進資料庫，再刪掉舊的那一張。回傳網址
    async save(id, request) {
      if ((request.headers.get('content-type') || '').split(';')[0].trim() !== 'image/jpeg') throw fail('第一幀要用 JPEG 傳。', 415);
      const size = Number(request.headers.get('content-length') || 0);
      if (size > FRAME_MAX) throw fail('圖片太大了。', 413);
      if ((await store.frameOf(id)) === undefined) throw fail('找不到這支影片', 404);
      const buf = new Uint8Array(await request.arrayBuffer());
      if (buf.length > FRAME_MAX) throw fail('圖片太大了。', 413);
      if (buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) throw fail('這不是 JPEG 圖片。');
      const name = `${id}-${Date.now().toString(36)}`;
      await bucket.put(PREFIX + name + '.jpg', buf, { httpMetadata: { contentType: 'image/jpeg' } });
      const old = await store.setFrame(id, name);
      if (old && old !== name) await bucket.delete(PREFIX + old + '.jpg').catch(() => {});
      return frameUrl(name);
    },

    // 影片從資料庫移除時，它的第一幀也刪掉（這張圖只是從影片截出來的，隨時可以再截）
    async drop(id) {
      const name = await store.frameOf(id);
      if (name) await bucket.delete(PREFIX + name + '.jpg').catch(() => {});
    },

    // 送一張第一幀給瀏覽器。名字不合規定、或儲存桶裡沒有，一律 404
    async send(request, name) {
      if (!NAME.test(name)) return new Response('not found', { status: 404 });
      const headers = {
        'Content-Type': 'image/jpeg',
        'X-Content-Type-Options': 'nosniff',
        // 每截一次換一個名字，所以同一個網址的內容永遠不變，可以讓瀏覽器記一年
        'Cache-Control': 'public, max-age=31536000, immutable',
      };
      if (request.method === 'HEAD') {
        const h = await bucket.head(PREFIX + name + '.jpg');
        return h ? new Response(null, { headers: { ...headers, 'Content-Length': String(h.size) } }) : new Response('not found', { status: 404 });
      }
      const o = await bucket.get(PREFIX + name + '.jpg');
      if (!o) return new Response('not found', { status: 404 });
      return new Response(o.body, { headers: { ...headers, 'Content-Length': String(o.size) } });
    },
  };
}
