/*
 * 直播：現在有哪些帳號正在播
 * ------------------------------------------------------------
 * 做法是「一個帳號一個直播」（資料表 lives，見 backend/schema.js 第 5 組；綁定在管理端的「會員」）。
 * 這裡替每一個綁好的直播輸入向 Cloudflare Stream 問三件事（都是公開的網址，不需要金鑰）：
 *   GET https://客戶子網域/直播輸入識別碼/lifecycle   → { live: true 或 false, videoUID: 這一場的影片代號 }
 *   GET https://客戶子網域/直播輸入識別碼/views       → { liveViewers: 人數 }。沒有回數字就當成不知道，網站不顯示人數
 *   GET https://客戶子網域/影片代號/thumbnails/thumbnail.jpg → 這一場的畫面，給首頁的直播輪播當底圖
 *
 * 問到的結果記 15 秒，這段時間內不重複問。問不到（逾時、出錯）就當成沒有在播，不會拖慢或弄壞片庫清單。
 * 停用或等核准的帳號，就算正在推流，也不會出現在網站上。
 *
 * 送到網站的資料：直播自己的代號、節目名稱、主播暱稱、人數、底圖的網址（/api/streams/代號/poster），
 * 以及直播頁資訊區要的：節目介紹、主播的自我介紹、主播加入的年月、這一場幾點開播（FR-035）。
 * 開播時間是「這個後台第一次發現這一場在播」的時間（記在 lives.started_at）：Cloudflare 公開的網址問不到真正的開播時間。
 * 有人打開網站才會去問，所以開播後一直沒有人來看的話，記到的時間會比實際晚。
 * 直播輸入識別碼與影片代號不會給訪客：目前沒有開「播放需要簽章網址」，知道識別碼的人就能直接看。
 * 底圖因此由後台代拿再送出（一張小圖片，不是影片），網址裡才不會帶著影片代號。
 * 登入的會員與管理員另外拿到播放清單的網址（src），直播頁才播得了；影片本身從 Cloudflare 直接到瀏覽器，不經過這個後台。
 */
export function makeStreams({ store, host, fetcher, ttl = 15000 }) {
  const ask = fetcher || ((url, init) => fetch(url, init));
  let cache = null;      // { at, list }：最近一次問到的結果
  let asking = null;     // 正在問的那一次（同時進來的請求共用，不重複問）

  // 問一個網址。逾時或出錯都回 null
  async function get(path, ms = 2500) {
    try {
      const r = await ask(`https://${host}${path}`, { signal: AbortSignal.timeout(ms) });
      return r.ok ? r : null;
    } catch { return null; }
  }
  const json = async (path) => { const r = await get(path); if (!r) return null; try { return await r.json(); } catch { return null; } };

  async function look() {
    const rows = await store.liveHosts();
    const list = await Promise.all(rows.filter((l) => l.status === 'active').map(async (l) => {
      const life = await json(`/${l.input_id}/lifecycle`);
      // Cloudflare 明確說沒有在播：把記著的「這一場」清掉。問不到（逾時、出錯）時不動它，免得一次連不上就把開播時間洗掉
      if (life && life.live === false && l.video_uid) await store.markOffAir(l.member_id).catch(() => {});
      if (!life || life.live !== true) return null;
      const views = await json(`/${l.input_id}/views`);
      const n = views && Number.isInteger(views.liveViewers) && views.liveViewers >= 0 ? views.liveViewers : null;
      const video = typeof life.videoUID === 'string' && /^[0-9a-f]{32}$/.test(life.videoUID) ? life.videoUID : null;
      // 幾點開播：第一次發現這一場（影片代號沒看過）時記下來，之後都用記著的那個時間
      const mark = video || 'live';
      const since = l.video_uid === mark ? l.started_at : await store.markOnAir(l.member_id, mark).catch(() => null);
      return { id: l.id, member: l.member_id, title: l.title, host: l.name, viewers: n, input: l.input_id, video,
        about: l.about || '', bio: l.bio || '', joined: String(l.joined || '').slice(0, 7), since: since || null };
    }));
    return list.filter(Boolean);
  }

  // 現在正在播的直播（後台內部用，帶著影片代號）
  async function onAir() {
    if (!host) return [];
    if (cache && Date.now() - cache.at < ttl) return cache.list;
    asking ||= look().then((list) => { cache = { at: Date.now(), list }; return list; }).catch(() => []).finally(() => { asking = null; });
    return asking;
  }

  return {
    // 給網站的清單。訪客拿到的不含直播輸入識別碼與影片代號；
    // canWatch（登入的會員或管理員）才多一個 src：直播的播放清單網址（HLS），直播頁交給播放器用。它裡面有直播輸入識別碼
    async list(canWatch) {
      return (await onAir()).map((s) => ({
        id: s.id, title: s.title, host: s.host, viewers: s.viewers, poster: s.video ? `/api/streams/${s.id}/poster` : null,
        // 直播頁的資訊區：節目介紹、主播的自我介紹、主播是哪一年哪一月加入的（例如 2026-11）、這一場幾點開播
        about: s.about, bio: s.bio, joined: s.joined, since: s.since,
        ...(canWatch ? { src: `https://${host}/${s.input}/manifest/video.m3u8` } : {}),
      }));
    },
    // 一場正在播的直播（後台內部用）：主人的會員代號 member、這一場的影片代號 video。沒有在播就是 null。聊天室用它認主播、分辨是不是新的一場
    async find(id) { return (await onAir()).find((x) => x.id === id) || null; },
    // 一場直播的底圖。這一場沒有在播、Cloudflare 還沒有畫面、或回來的不是圖片：404（網站會改用沒有底圖的樣子）
    async poster(id) {
      const s = (await onAir()).find((x) => x.id === id);
      const up = s && s.video ? await get(`/${s.video}/thumbnails/thumbnail.jpg?width=1920&height=1080&fit=crop`, 4000) : null;
      if (!up || !(up.headers.get('content-type') || '').startsWith('image/')) return new Response('not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
      return new Response(up.body, { status: 200, headers: { 'Content-Type': up.headers.get('content-type'), 'Cache-Control': 'public, max-age=30' } });
    },
  };
}
