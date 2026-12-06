/*
 * 廣告版位（母版-FR-007）
 * ------------------------------------------------------------
 * 網站上預先留好四個放廣告的位置，管理端「廣告」那一頁每個位置放一則：一張圖、一個連結、開關、起訖日期。
 *   - 橫幅（wide）：首頁主打區下方、播放頁標題下方各一條。桌機 970×250，手機 320×100（手機圖沒放就用桌機那張）。
 *   - 贊助卡片（card）：混在首頁「影片」格子、播放頁「推薦影片」裡，大小和影片卡片一樣（16:9），底下寫「廣告」。
 * 設定存在資料庫 settings 的 spots（JSON，資料庫結構沒有變）；圖片存在 R2 儲存桶的 spots/，由 /pic/檔名 送出。
 * 片庫清單（/api/catalog.js）只帶「現在正在顯示」的：開著、有圖、今天在起訖日期之內。
 * 日期照流量統計的時區算（backend/stats.js，預設台北），和「流量」頁的每一天是同一個定義。
 *
 * 名稱刻意不用 ad、ads、banner、sponsor 這類字（檔案、網址、樣式、儲存桶的位置都是）：
 * 擋廣告的外掛（EasyList 名單）會把這類名字的區塊整塊藏起來、擋掉這類網址的圖片。和流量統計的 /api/seen 同一個做法。
 *
 * 只收靜態的 PNG、JPEG、WebP、AVIF：會動的圖（APNG、動態 WebP、AVIF 動畫）不收——網站的規矩是畫面不會自己動，
 * 業界的「不可接受的廣告」標準（Better Ads Standards）也把手機上閃爍的動畫廣告列在裡面。
 */
// label 是版位自己的名稱（管理端標題用）；每一則廣告另外有自己的 name（廣告主或活動名稱，網站上寫在「廣告」旁邊）
export const SPOTS = {
  'home-top': { kind: 'wide', label: '首頁・主打區下方的橫幅' },
  'home-feed': { kind: 'card', label: '首頁・影片格子裡的贊助卡片' },
  'watch-top': { kind: 'wide', label: '播放頁・標題下方的橫幅' },
  'watch-feed': { kind: 'card', label: '播放頁・推薦影片裡的贊助卡片' },
};
export const SPOT_PIC_MAX = 3 * 1024 * 1024;   // 一張最多 3 MB（970×250 的兩倍大小，WebP 通常一兩百 KB）
const PREFIX = 'spots/';
const FILE = /^((?:home|watch)-(?:top|feed))-([0-9a-z]{4,14})\.(png|jpg|webp|avif)$/;
const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif' };
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));
const blank = () => ({ on: false, main: '', phone: '', href: '', name: '', title: '', from: '', to: '' });

// 某一個版位現在的設定（沒設定過就是全空、關著）
export const spotOf = (conf, slot) => ({ ...blank(), ...((conf && conf[slot]) || {}) });
export const spotUrl = (file) => (file ? '/pic/' + file : null);
// 「哪一則」：圖片檔名去掉副檔名。換一張圖就是新的一則，流量統計（ad_view、ad_click 的 item）分得開
export const spotItem = (file) => (file ? file.replace(/\.\w+$/, '') : '');

/* 現在的狀態：
   live 正在顯示｜off 關著｜nopic 還沒有圖｜later 還沒到開始日期｜ended 已經過了結束日期 */
export function spotState(s, today) {
  if (!s.main) return 'nopic';
  if (!s.on) return 'off';
  if (s.from && today < s.from) return 'later';
  if (s.to && today > s.to) return 'ended';
  return 'live';
}

// 給網站的（片庫清單裡的 spots）：只有正在顯示的版位，只帶畫得出來需要的欄位
export function spotsPublic(conf, today) {
  const out = {};
  for (const [slot, def] of Object.entries(SPOTS)) {
    const s = spotOf(conf, slot);
    if (spotState(s, today) !== 'live') continue;
    out[slot] = {
      item: spotItem(s.main),
      img: spotUrl(s.main),
      phone: def.kind === 'wide' ? spotUrl(s.phone) : null,
      href: s.href || null,
      name: s.name,
      title: def.kind === 'card' ? s.title : '',
    };
  }
  return out;
}

// 給管理端的：四個版位照固定順序，連同現在的狀態
export function spotsAdmin(conf, today) {
  return Object.entries(SPOTS).map(([slot, def]) => {
    const s = spotOf(conf, slot);
    return { slot, kind: def.kind, label: def.label, ...s, mainUrl: spotUrl(s.main), phoneUrl: spotUrl(s.phone), item: spotItem(s.main), state: spotState(s, today) };
  });
}

// 真的存在的日期（2 月 30 日、13 月都不算）
const goodDay = (d) => { if (!DAY.test(d)) return false; const t = Date.parse(d + 'T00:00:00Z'); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d; };
const goodHref = (h) => {
  if (h.length > 500) return false;
  try { const u = new URL(h); return (u.protocol === 'https:' || u.protocol === 'http:') && !!u.hostname; } catch { return false; }
};

// 檢查管理端送來的修改（只改有送的欄位），回傳新的設定。圖片不經過這裡（見 savePic）
export function cleanSpot(slot, body, prev) {
  const def = SPOTS[slot];
  if (!def) throw fail('沒有這個版位。', 404);
  const s = { ...prev };
  const text = (k, max) => String(body[k] ?? '').trim().slice(0, max);
  if ('on' in body) s.on = body.on === true;
  if ('href' in body) {
    const h = String(body.href ?? '').trim();
    if (h && !goodHref(h)) throw fail('連結要是 https:// 或 http:// 開頭的完整網址。');
    s.href = h;
  }
  if ('name' in body) s.name = text('name', 40);
  if ('title' in body && def.kind === 'card') s.title = text('title', 60);
  for (const k of ['from', 'to']) {
    if (!(k in body)) continue;
    const d = String(body[k] ?? '').trim();
    if (d && !goodDay(d)) throw fail('日期的格式不對。');
    s[k] = d;
  }
  if (s.from && s.to && s.from > s.to) throw fail('結束日期不能早於開始日期。');
  return s;
}

// 從檔案開頭認出是哪一種圖片（不信瀏覽器說的類型）
export function picType(b) {
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 3) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a) return 'png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length >= 16 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp' && ascii(b, 8, 4) === 'avif') return 'avif';   // avis 是 AVIF 動畫，不收
  return null;
}
// 會動的圖：APNG（在影像資料之前有 acTL）、動態 WebP（VP8X 的動畫旗標）
export function moving(b, type) {
  if (type === 'png') {
    for (let i = 8; i + 8 <= b.length;) {
      const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
      const t = ascii(b, i + 4, 4);
      if (t === 'acTL') return true;
      if (t === 'IDAT' || t === 'IEND') return false;
      i += 12 + len;
    }
    return false;
  }
  if (type === 'webp') return b.length > 20 && ascii(b, 12, 4) === 'VP8X' && (b[20] & 0x02) !== 0;
  return false;
}

export function makeSpots({ store, bucket, today }) {
  const load = async () => (await store.getSetting('spots')) || {};
  const save = (conf) => store.setSetting('spots', conf);
  const check = (slot, kind) => {
    const def = SPOTS[slot];
    if (!def) throw fail('沒有這個版位。', 404);
    if (!(kind === 'main' || (kind === 'phone' && def.kind === 'wide'))) throw fail('這個版位沒有這一張圖。', 404);
  };

  return {
    // 管理端用：四個版位的設定與狀態
    async list() { return spotsAdmin(await load(), await today()); },

    // 改文字、連結、日期、開關。關著或沒有圖時照樣可以改，網站上只是不出現
    async update(slot, body) {
      const conf = await load();
      await save({ ...conf, [slot]: cleanSpot(slot, body || {}, spotOf(conf, slot)) });
    },

    // 放一張圖（main：桌機橫幅或卡片的圖；phone：手機的橫幅）。先存進儲存桶、記進設定，再刪掉原本那一張
    async savePic(slot, kind, request) {
      check(slot, kind);
      const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!Object.values(TYPES).includes(type)) throw fail('只收 PNG、JPEG、WebP、AVIF 圖片。', 415);
      if (Number(request.headers.get('content-length') || 0) > SPOT_PIC_MAX) throw fail('圖片太大了，最多 3 MB。', 413);
      const buf = new Uint8Array(await request.arrayBuffer());
      if (buf.length > SPOT_PIC_MAX) throw fail('圖片太大了，最多 3 MB。', 413);
      const ext = picType(buf);
      if (!ext || TYPES[ext] !== type) throw fail('這個檔案不是 PNG、JPEG、WebP 或 AVIF 圖片。');
      if (moving(buf, ext)) throw fail('不收會動的圖片：網站的畫面不會自己動。');
      const file = `${slot}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}.${ext}`;
      await bucket.put(PREFIX + file, buf, { httpMetadata: { contentType: TYPES[ext] } });
      const conf = await load();
      const s = spotOf(conf, slot);
      const old = s[kind];
      s[kind] = file;
      await save({ ...conf, [slot]: s });
      if (old && old !== file) await bucket.delete(PREFIX + old).catch(() => {});
    },

    // 移除一張圖。移除的是主要那張時，這個版位一起關掉（沒有圖就不會出現；之後放新圖，要再打開才會出現）
    async dropPic(slot, kind) {
      check(slot, kind);
      const conf = await load();
      const s = spotOf(conf, slot);
      const old = s[kind];
      s[kind] = '';
      if (kind === 'main') s.on = false;
      await save({ ...conf, [slot]: s });
      if (old) await bucket.delete(PREFIX + old).catch(() => {});
    },

    // 送一張圖給瀏覽器。誰都拿得到（訪客也看得到廣告）；名字不合規定、或儲存桶裡沒有，一律 404
    async send(request, file) {
      const m = file.match(FILE);
      if (!m) return new Response('not found', { status: 404 });
      const headers = {
        'Content-Type': TYPES[m[3]],
        'X-Content-Type-Options': 'nosniff',
        // 每放一次換一個名字，同一個網址的內容永遠不變，可以讓瀏覽器記一年
        'Cache-Control': 'public, max-age=31536000, immutable',
      };
      if (request.method === 'HEAD') {
        const h = await bucket.head(PREFIX + file);
        return h ? new Response(null, { headers: { ...headers, 'Content-Length': String(h.size) } }) : new Response('not found', { status: 404 });
      }
      const o = await bucket.get(PREFIX + file);
      if (!o) return new Response('not found', { status: 404 });
      return new Response(o.body, { headers: { ...headers, 'Content-Length': String(o.size) } });
    },
  };
}
