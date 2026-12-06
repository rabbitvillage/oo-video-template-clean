/*
 * 流量統計（母版-FR-006）
 * ------------------------------------------------------------
 * 網站的頁面把「發生了什麼事」送過來（看了哪一頁、開始播哪支影片、看了多久），這裡記下來；
 * 管理端的「流量」頁（site/js/admin.js 的 renderStats）向這裡要統計。
 *
 * 網址：
 *   POST   /api/seen                   網站送來的一件事（site/js/stats.js 用 sendBeacon 送）。
 *                                      任何人都送得到，所以只收「看得懂、而且是自己網站的頁面送的」，其他的照樣回 204、不記
 *   GET    /api/admin/stats            一段日期的統計：?range=today|7|30|90（天數，含今天），或 ?from=YYYY-MM-DD&to=YYYY-MM-DD
 *   PUT    /api/admin/stats/import     從外面匯入每天的數字（預留給之後的廣告報表）：{ source, rows: [{ day, kind, dim, key, n, v }], replace }
 *   DELETE /api/admin/stats/import     刪掉某個來源匯入的數字：{ source, from, to }（from、to 不給 = 這個來源全部）
 *   PUT    /api/admin/stats/settings   每天從哪個時區的午夜算起：{ tz }（例如 Asia/Taipei）
 *   /api/admin/ 底下的要管理員：登入檢查在 backend/admin.js，這裡的 admin() 只管內容
 *
 * 隱私：不用 cookie、不在瀏覽器存任何東西、不記 IP。
 *   訪客是用「當天的隨機鹽 + IP + 瀏覽器」算出來的代號，只用來數「這一天有幾個人」。鹽每天換一個、舊的刪掉，
 *   代號就再也算不回是誰；同一個人隔天再來，算一位新的訪客（所以好幾天加起來的「訪客」是每天的人數相加）。
 *   管理員自己的瀏覽不算（用管理端密碼登入的、或是管理員身分的會員）；明顯是程式的（搜尋引擎、無畫面瀏覽器…）也不算。
 *
 * 存法（兩張表，都在同一個資料庫）：
 *   stat_events  一件事一列，留 KEEP_DAYS 天。今天、還沒彙整的日子、每小時的圖，直接從這裡算
 *   stat_daily   每天的總數：每一種事件 × 每一種分法（DIMS：哪一頁、哪支影片、從哪裡來、裝置…）× 每一個值，一列。
 *                過完一天，就把那一天算好放進來（rollup），之後查那一天只讀這裡。
 *                src 是空字串的是網站自己量的；其他的是從外面匯入的（src = 來源的名字，例如之後的廣告聯播網）
 * 資料表有自己的一套結構編號（meta 的 stats_schema），和 backend/schema.js 那一套分開：
 *   每個版本可能在 schema.js 加自己的組（業主交付版的第 12 組是會員制度），流量統計放進哪個版本都不會和它們撞號。
 *   要改結構：在下面的 MIGRATIONS 最後面加一組（不要改已經存在的組）。
 */

// 事件的種類。網站送來沒有登記的種類一律不收；要加新的一種，在這裡加一行，管理端就看得到（不認得的種類列在「其他數據」）。
// value：這一種事件帶一個數字（例如秒數），[最小, 最大]；沒有的話每一件算 1
export const KINDS = {
  view: { name: '看了一頁' },                          // page 哪一種頁面（頁面 <body> 的 data-page：home 首頁、watch 播放頁、live 直播頁…）；item 影片或直播的代號
  play: { name: '開始播放' },                          // item 影片或直播的代號
  watch: { name: '看了多久', value: [1, 6 * 3600] },   // item 同上；n 是秒數（只算真的在播的時間；離開頁面或切到背景時送一次）
  // 廣告（預留，還沒有廣告）：slot 是版位的名字（例如 home-top），item 是哪一則廣告
  ad_view: { name: '廣告出現在畫面上' },
  ad_click: { name: '點了廣告' },
};
// 分法：統計時可以照哪一欄分開來看（stat_events 裡同名的欄位）
export const DIMS = ['page', 'item', 'slot', 'ref', 'dev', 'os', 'br', 'cc', 'who'];

export const KEEP_DAYS = 90;            // 一件一件的紀錄留幾天（每天的總數一直留著）
export const DEFAULT_TZ = 'Asia/Taipei';
const ONLINE_MIN = 30;                  // 「最近幾分鐘內來過的訪客」
const TOP = 20;                         // 每一種分法回傳前幾名
const MAX_SPAN = 366;                   // 一次最多查幾天
const LIMIT = 120;                      // 同一位訪客一分鐘最多記幾件（再多就是有人在灌）

const MIGRATIONS = [
  // 第 1 組（2026-11-21）：流量統計（母版-FR-006）
  [
    // 一件事一列。ts 是毫秒；day、hr 是照設定的時區算的「哪一天、幾點」（記下來的當時就算好，之後換時區也不會改到以前的）。
    // vid 是當天的訪客代號（見最上面）；who 是 guest 訪客或 member 會員；ref 是從哪裡進來：'' 直接進站、'=' 站內換頁、其他是網域；
    // dev 裝置、os 作業系統、br 瀏覽器、cc 國家或地區（兩個字母，'' 是不知道）；n 是這件事的數字（見 KINDS 的 value，沒有就是 1）
    `CREATE TABLE IF NOT EXISTS stat_events (
      ts INTEGER NOT NULL,
      day TEXT NOT NULL,
      hr INTEGER NOT NULL,
      kind TEXT NOT NULL,
      page TEXT NOT NULL DEFAULT '',
      item TEXT NOT NULL DEFAULT '',
      slot TEXT NOT NULL DEFAULT '',
      vid TEXT NOT NULL,
      who TEXT NOT NULL DEFAULT 'guest',
      ref TEXT NOT NULL DEFAULT '',
      dev TEXT NOT NULL DEFAULT '',
      os TEXT NOT NULL DEFAULT '',
      br TEXT NOT NULL DEFAULT '',
      cc TEXT NOT NULL DEFAULT '',
      n REAL NOT NULL DEFAULT 1
    )`,
    `CREATE INDEX IF NOT EXISTS stat_events_day ON stat_events (day, kind)`,
    // 每天的總數。dim 是分法（'all' 是整天的總數，key 是空字串）；n 是件數、u 是不重複的訪客數、v 是數字的總和（秒數、金額…）。
    // 匯入的資料（src 不是空字串）：n、v 照來源給的，u 一律是 0
    `CREATE TABLE IF NOT EXISTS stat_daily (
      day TEXT NOT NULL,
      src TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL,
      dim TEXT NOT NULL,
      key TEXT NOT NULL DEFAULT '',
      n REAL NOT NULL DEFAULT 0,
      u INTEGER NOT NULL DEFAULT 0,
      v REAL NOT NULL DEFAULT 0,
      PRIMARY KEY (day, src, kind, dim, key)
    )`,
  ],
];

/* ---------- 看得懂的值 ---------- */
const PAGE = /^[a-z][a-z0-9-]{0,23}$/;
const ITEM = /^[0-9a-z][0-9a-z_-]{0,39}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SOURCE = /^[a-z0-9][a-z0-9_-]{0,23}$/;     // 匯入的來源名字
const IKIND = /^[a-z][a-z0-9_]{0,31}$/;          // 匯入的種類：管理員送的，不用事先登記
const IDIM = /^[a-z][a-z0-9_]{0,15}$/;
// 明顯是程式的瀏覽器。「bot」分大小寫：有一個手機牌子叫 CUBOT，不能被當成機器人
const BOT_CASE = /bot\b|Bot\b|bot\/|Bot\//;
const BOT = /crawl|spider|slurp|headless|lighthouse|pagespeed|prerender|facebookexternalhit|embedly|python-|curl\/|wget\/|httpclient|java\/|go-http|okhttp|node-fetch|undici|axios\/|phantomjs|selenium|puppeteer|playwright/i;
export const isBot = (ua) => !ua || BOT_CASE.test(ua) || BOT.test(ua);

/* ---------- 從瀏覽器的自我介紹（User-Agent）認出裝置、系統、瀏覽器 ----------
   touch：頁面說這是觸控螢幕。iPad 預設用「電腦版」的自我介紹（和 Mac 一樣），只能靠這個分出來 */
export function deviceOf(ua, touch) {
  if (/iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua)) || (/Macintosh/.test(ua) && touch)) return 'tablet';
  if (/Mobi|iPhone|iPod|Android|Windows Phone|BlackBerry|Opera Mini/i.test(ua)) return 'mobile';
  return 'desktop';
}
export function osOf(ua, touch) {
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  if (/CrOS/.test(ua)) return 'chromeos';
  if (/Macintosh|Mac OS X/.test(ua)) return 'mac';
  if (/Windows/.test(ua)) return 'windows';
  if (/Linux/.test(ua)) return 'linux';
  return 'other';
}
// 順序有關係：LINE、Facebook 這些 App 裡的瀏覽器，自我介紹裡也寫著 Safari 或 Chrome
export function browserOf(ua) {
  if (/\bLine\//.test(ua)) return 'line';
  if (/FBAN|FBAV|FB_IAB|FBIOS/.test(ua)) return 'facebook';
  if (/Instagram/.test(ua)) return 'instagram';
  if (/SamsungBrowser/.test(ua)) return 'samsung';
  if (/Edg(e|A|iOS)?\//.test(ua)) return 'edge';
  if (/OPR\/|Opera/.test(ua)) return 'opera';
  if (/Firefox\/|FxiOS/.test(ua)) return 'firefox';
  if (/CriOS|Chrome\//.test(ua)) return 'chrome';
  if (/Safari\//.test(ua)) return 'safari';
  return 'other';
}
// 從哪裡進來：只留網域（不留網址的其他部分）。沒有 = 直接進站（打網址、書籤、App）；是自己的網站 = 站內換頁
export function refOf(raw, selfHost) {
  if (!raw) return '';
  let u;
  try { u = new URL(String(raw).slice(0, 300)); } catch { return ''; }
  if (!/^(https?|android-app):$/.test(u.protocol) || !u.hostname) return '';
  const bare = (h) => h.toLowerCase().replace(/^(www|m|mobile)\./, '');
  const host = bare(u.hostname);
  return host === bare(String(selfHost || '').replace(/:\d+$/, '')) ? '=' : host.slice(0, 80);
}

/* ---------- 日期：一律是「這個網站設定的時區」裡的哪一天、幾點 ---------- */
const clocks = new Map();
export function validTz(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return true; } catch { return false; }
}
export function partsOf(ts, tz) {
  let f = clocks.get(tz);
  if (!f) { f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }); clocks.set(tz, f); }
  const p = {};
  for (const x of f.formatToParts(new Date(ts))) p[x.type] = x.value;
  return { day: `${p.year}-${p.month}-${p.day}`, hr: Number(p.hour) % 24 };
}
// 真的存在的日期（2026-02-30、2026-13-01 都不算）
const realDay = (d) => { const t = DAY.test(d) ? Date.parse(d + 'T00:00:00Z') : NaN; return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d; };
export const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export function daysBetween(from, to) {
  const out = [];
  for (let d = from; d <= to && out.length <= MAX_SPAN; d = addDays(d, 1)) out.push(d);
  return out;
}

const enc = new TextEncoder();
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const blank = () => ({ n: 0, u: 0, v: 0 });
const add = (a, r) => { a.n += Number(r.n) || 0; a.u += Number(r.u) || 0; a.v += Number(r.v) || 0; return a; };
const round = (a) => ({ n: Math.round(a.n * 100) / 100, u: a.u, v: Math.round(a.v * 100) / 100 });
// 不用記的值：沒有影片、沒有版位的事件，不放進「照影片分」「照版位分」
const SKIP = { item: " AND item <> ''", slot: " AND slot <> ''" };

/*
 * db：資料庫（D1 或 backend/sqlite-d1.js）；store：backend/store.js（meta 這張表由它建）
 * who(request)：這個請求是誰——'admin' 管理員（不記）、'member' 會員、'guest' 訪客。由 backend/app.js 給（它知道怎麼看登入狀態）
 * clock：現在幾點（毫秒）；檢查用它把時間往後撥。沒給就是現在的時間
 */
export function makeStats({ db, store, who, clock = Date.now }) {
  const q = (sql, ...a) => db.prepare(sql).bind(...a);
  const all = async (sql, ...a) => (await q(sql, ...a).all()).results || [];
  const one = (sql, ...a) => q(sql, ...a).first();
  let ready = null;
  const init = () => (ready ||= (async () => {
    await store.init();
    const row = await one("SELECT value FROM meta WHERE key = 'stats_schema'");
    for (let v = row ? Number(row.value) : 0; v < MIGRATIONS.length; v++) {
      await db.batch([...MIGRATIONS[v].map((sql) => db.prepare(sql)),
        q("INSERT INTO meta (key, value) VALUES ('stats_schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(v + 1))]);
    }
  })().catch((e) => { ready = null; throw e; }));

  /* ---------- 時區（存在 meta 的 stats_tz；這一台後台記一分鐘，不用每一件都去讀） ---------- */
  let conf = { tz: DEFAULT_TZ, at: -Infinity };
  async function tzNow() {
    if (clock() - conf.at < 60000) return conf.tz;
    const row = await one("SELECT value FROM meta WHERE key = 'stats_tz'");
    conf = { tz: row && validTz(row.value) ? row.value : DEFAULT_TZ, at: clock() };
    return conf.tz;
  }

  /* ---------- 當天的鹽：每天一個隨機值，存在 meta（stats_salt:日期）。好幾台後台同時建立時，先寫進去的那一個算數 ---------- */
  let salt = { day: '', value: '' };
  async function saltOf(day) {
    if (salt.day === day) return salt.value;
    const key = 'stats_salt:' + day;
    const [, got] = await db.batch([
      q('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)', key, hex(crypto.getRandomValues(new Uint8Array(16)))),
      q('SELECT value FROM meta WHERE key = ?', key),
    ]);
    salt = { day, value: got.results[0].value };
    return salt.value;
  }
  async function visitorOf(day, ip, ua) {
    const raw = await crypto.subtle.digest('SHA-256', enc.encode((await saltOf(day)) + '|' + ip + '|' + ua));
    return hex(new Uint8Array(raw).slice(0, 8));
  }

  // 同一位訪客一分鐘內送太多：只在這一台後台數（Cloudflare 上有很多台，所以只擋得住明顯在灌的）
  const recent = new Map();
  function flooded(vid, ts) {
    const minute = Math.floor(ts / 60000);
    const r = recent.get(vid);
    if (!r || r.minute !== minute) {
      if (recent.size > 5000) recent.clear();
      recent.set(vid, { minute, n: 1 });
      return false;
    }
    return ++r.n > LIMIT;
  }

  /* ---------- 彙整：過完的日子還沒算好的，算好放進 stat_daily ----------
     過了午夜 10 分鐘才算前一天（午夜前一刻送出、晚一點才寫進來的那幾件也要算到）。一次最多 31 天，剩下的下一次再做。
     同一天重算也沒關係：先刪掉那一天再整天重新放。順便刪掉太舊的一件一件紀錄、與已經用不到的鹽 */
  let rolledSeen = { day: '', at: -Infinity };
  const rolledDay = async () => ((await one("SELECT value FROM meta WHERE key = 'stats_rolled'")) || {}).value || '';
  function rollStatements(day) {
    const list = [q("DELETE FROM stat_daily WHERE src = '' AND day = ?", day),
      q("INSERT INTO stat_daily (day, src, kind, dim, key, n, u, v) SELECT ?, '', kind, 'all', '', COUNT(*), COUNT(DISTINCT vid), SUM(n) FROM stat_events WHERE day = ? GROUP BY kind", day, day)];
    for (const dim of DIMS) {
      list.push(q(`INSERT INTO stat_daily (day, src, kind, dim, key, n, u, v) SELECT ?, '', kind, '${dim}', ${dim}, COUNT(*), COUNT(DISTINCT vid), SUM(n) FROM stat_events WHERE day = ?${SKIP[dim] || ''} GROUP BY kind, ${dim}`, day, day));
    }
    list.push(q("INSERT INTO meta (key, value) VALUES ('stats_rolled', ?) ON CONFLICT(key) DO UPDATE SET value = MAX(value, excluded.value)", day));
    return list;
  }
  async function rollup() {
    await init();
    const tz = await tzNow();
    const ts = clock();
    const cutoff = partsOf(ts - 10 * 60000, tz).day;   // 這一天（含）之後的還不算
    const today = partsOf(ts, tz).day;
    const rolled = await rolledDay();
    const days = (await all('SELECT DISTINCT day FROM stat_events WHERE day < ? AND day > ? ORDER BY day LIMIT 31', cutoff, rolled)).map((r) => r.day);
    for (const day of days) await db.batch(rollStatements(day));
    const now = days.length ? days[days.length - 1] : rolled;
    if (now) await db.batch([
      q('DELETE FROM stat_events WHERE day < ? AND day <= ?', addDays(today, -KEEP_DAYS), now),
      q("DELETE FROM meta WHERE key LIKE 'stats_salt:%' AND key < ?", 'stats_salt:' + addDays(today, -1)),
    ]);
    rolledSeen = { day: now, at: ts };
    return days;
  }
  // 記一件事之後：這一台後台超過十分鐘沒看過彙整進度、而且前一天還沒算，就順便算（在背景，不讓送事件的人等）
  async function maybeRoll(day) {
    const ts = clock();
    if (ts - rolledSeen.at < 10 * 60000) return;
    rolledSeen = { day: rolledSeen.day, at: ts };
    if ((await rolledDay()) < addDays(day, -1)) await rollup();
  }

  /* ---------- 網站送來的一件事：POST /api/seen ---------- */
  function clean(body) {
    if (!body || typeof body !== 'object') return null;
    const kind = String(body.k || '');
    const spec = Object.hasOwn(KINDS, kind) ? KINDS[kind] : null;
    if (!spec) return null;
    let n = 1;
    if (spec.value) {
      n = Number(body.n);
      if (!(n >= spec.value[0] && n <= spec.value[1])) return null;
      n = Math.round(n * 10) / 10;
    }
    const str = (x) => (typeof x === 'string' ? x : '');
    return {
      kind, n,
      page: PAGE.test(str(body.p)) ? body.p : 'other',
      item: ITEM.test(str(body.i)) ? body.i : '',
      slot: ITEM.test(str(body.s)) ? body.s : '',
      ref: kind === 'view' ? str(body.r) : '',
      touch: body.t === 1 || body.t === true,
    };
  }
  async function record(request, url, ev) {
    const ua = request.headers.get('user-agent') || '';
    if (isBot(ua)) return;
    await init();
    const role = await who(request);
    if (role === 'admin') return;
    const ts = clock();
    const { day, hr } = partsOf(ts, await tzNow());
    const ip = request.headers.get('cf-connecting-ip') || (request.headers.get('x-forwarded-for') || '').split(',')[0].trim();
    const vid = await visitorOf(day, ip, ua);
    if (flooded(vid, ts)) return;
    const raw = String((request.cf && request.cf.country) || request.headers.get('cf-ipcountry') || '').toUpperCase();
    const cc = /^[A-Z][A-Z0-9]$/.test(raw) && raw !== 'XX' ? raw : '';
    await q(`INSERT INTO stat_events (ts, day, hr, kind, page, item, slot, vid, who, ref, dev, os, br, cc, n) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ts, day, hr, ev.kind, ev.page, ev.item, ev.slot, vid, role === 'member' ? 'member' : 'guest',
      ev.kind === 'view' ? refOf(ev.ref, url.host) : '', deviceOf(ua, ev.touch), osOf(ua, ev.touch), browserOf(ua), cc, ev.n).run();
    await maybeRoll(day);
  }
  // later：把「回應之後才做的事」交出去（Cloudflare 上是 waitUntil）。沒有就等寫完再回應（這台電腦與檢查）
  async function hit(request, url, later) {
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    // 只收自己網站的頁面送的：瀏覽器會帶上「從哪個網站送的」，對不上就不收
    const origin = request.headers.get('origin');
    const site = request.headers.get('sec-fetch-site');
    if ((origin && origin !== url.origin) || (site && site !== 'same-origin')) return new Response(null, { status: 403 });
    let ev = null;
    try {
      const text = await request.text();
      if (text.length <= 2048) ev = clean(JSON.parse(text));
    } catch { /* 看不懂 */ }
    if (!ev) return new Response(null, { status: 400 });
    const job = record(request, url, ev).catch(() => { /* 記不了就算了，不影響看網站的人 */ });
    if (later) later(job); else await job;
    return new Response(null, { status: 204 });
  }

  /* ---------- 統計：GET /api/admin/stats ---------- */
  async function report(params) {
    await init();
    await rollup().catch(() => { /* 算不了就先用一件一件的紀錄 */ });
    const tz = await tzNow();
    const ts = clock();
    const { day: today, hr: hour } = partsOf(ts, tz);
    const range = String(params.get('range') || '');
    let from, to;
    if (range === 'today') from = to = today;
    else if (/^\d{1,3}$/.test(range) && Number(range) >= 1 && Number(range) <= MAX_SPAN) { to = today; from = addDays(today, -(Number(range) - 1)); }
    else if (realDay(params.get('from') || '') && realDay(params.get('to') || '')) { from = params.get('from'); to = params.get('to'); }
    else throw fail('要給日期範圍：range=today、7、30、90，或 from=YYYY-MM-DD&to=YYYY-MM-DD');
    if (from > to) throw fail('開始的日期在結束的日期之後');
    const days = daysBetween(from, to);
    if (days.length > MAX_SPAN) throw fail(`一次最多查 ${MAX_SPAN} 天`);
    const hourly = days.length === 1;
    const sameHours = hourly && to === today;          // 只看今天：和「昨天的這個時候」比，不和昨天一整天比
    const prevTo = addDays(from, -1), prevFrom = addDays(from, -days.length);
    const rolled = await rolledDay();

    const list = [
      // 已經彙整好的日子：整天的總數（含前一段，用來比較）與各種分法（只要這一段）
      q("SELECT day, kind, dim, key, n, u, v FROM stat_daily WHERE src = '' AND day <= ? AND ((dim = 'all' AND day BETWEEN ? AND ?) OR (dim <> 'all' AND day BETWEEN ? AND ?))", rolled, prevFrom, to, from, to),
      // 還沒彙整的日子（今天、昨天…）：直接從一件一件的紀錄算，算法和彙整一樣
      q("SELECT day, kind, 'all' AS dim, '' AS key, COUNT(*) AS n, COUNT(DISTINCT vid) AS u, SUM(n) AS v FROM stat_events WHERE day > ? AND day BETWEEN ? AND ? GROUP BY day, kind", rolled, prevFrom, to),
      ...DIMS.map((dim) => q(`SELECT day, kind, '${dim}' AS dim, ${dim} AS key, COUNT(*) AS n, COUNT(DISTINCT vid) AS u, SUM(n) AS v FROM stat_events WHERE day > ? AND day BETWEEN ? AND ?${SKIP[dim] || ''} GROUP BY day, kind, ${dim}`, rolled, from, to)),
      // 從外面匯入的
      q("SELECT src, day, kind, dim, key, n, u, v FROM stat_daily WHERE src <> '' AND day BETWEEN ? AND ?", prevFrom, to),
      // 最近 30 分鐘內來過的訪客
      q('SELECT COUNT(DISTINCT vid) AS c FROM stat_events WHERE day >= ? AND ts >= ?', addDays(today, -1), ts - ONLINE_MIN * 60000),
      // 只看一天：每小時的數字；只看今天：昨天到這個時候為止的數字
      q('SELECT hr, kind, COUNT(*) AS n, COUNT(DISTINCT vid) AS u, SUM(n) AS v FROM stat_events WHERE day = ? GROUP BY hr, kind', hourly ? from : ''),
      q('SELECT kind, COUNT(*) AS n, COUNT(DISTINCT vid) AS u, SUM(n) AS v FROM stat_events WHERE day = ? AND ts <= ? GROUP BY kind', sameHours ? addDays(today, -1) : '', ts - 864e5),
    ];
    const res = (await db.batch(list)).map((r) => r.results || []);
    const site = [...res[0], ...res.slice(1, 2 + DIMS.length).flat()];
    const [importedRows, [online], hours, sameRows] = res.slice(2 + DIMS.length);

    const idx = new Map(days.map((d, i) => [d, i]));
    const slots = hourly ? 24 : days.length;
    const kinds = {};
    const kindOf = (k) => (kinds[k] ||= { total: blank(), prev: blank(), series: Array.from({ length: slots }, blank), by: {} });
    for (const r of site) {
      if (r.dim === 'all') {
        if (r.day >= from) { const k = kindOf(r.kind); add(k.total, r); if (!hourly) add(k.series[idx.get(r.day)], r); }
        else if (!sameHours) add(kindOf(r.kind).prev, r);
      } else {
        const by = (kindOf(r.kind).by[r.dim] ||= new Map());
        add(by.get(r.key) || by.set(r.key, { key: r.key, ...blank() }).get(r.key), r);
      }
    }
    if (hourly) for (const r of hours) add(kindOf(r.kind).series[r.hr], r);
    if (sameHours) for (const r of sameRows) add(kindOf(r.kind).prev, r);
    const order = (kind) => (a, b) => (kind === 'watch' ? b.v - a.v : b.n - a.n) || b.u - a.u || (a.key < b.key ? -1 : 1);
    for (const [kind, k] of Object.entries(kinds)) {
      k.total = round(k.total); k.prev = round(k.prev); k.series = k.series.map(round);
      for (const dim of Object.keys(k.by)) k.by[dim] = [...k.by[dim].values()].sort(order(kind)).slice(0, TOP).map((e) => ({ key: e.key, ...round(e) }));
    }

    // 匯入的：每天的總數用 dim 'all' 那一列；那一天沒有給總數，就把同一天第一種分法的各列加起來
    const imported = {};
    const sums = new Map();
    for (const r of importedRows) {
      const src = (imported[r.src] ||= {});
      const k = (src[r.kind] ||= { total: blank(), prev: blank(), series: days.map(blank), by: {} });
      const id = r.src + '\n' + r.kind + '\n' + r.day;
      const s = sums.get(id) || sums.set(id, { k, day: r.day, all: null, dims: new Map() }).get(id);
      if (r.dim === 'all') s.all = add(s.all || blank(), r);
      else {
        add(s.dims.get(r.dim) || s.dims.set(r.dim, blank()).get(r.dim), r);
        if (r.day >= from) { const by = (k.by[r.dim] ||= new Map()); add(by.get(r.key) || by.set(r.key, { key: r.key, ...blank() }).get(r.key), r); }
      }
    }
    for (const s of sums.values()) {
      const total = s.all || s.dims.get([...s.dims.keys()].sort()[0]) || blank();
      if (s.day >= from) { add(s.k.total, total); add(s.k.series[idx.get(s.day)], total); } else add(s.k.prev, total);
    }
    for (const src of Object.values(imported)) {
      for (const [kind, k] of Object.entries(src)) {
        k.total = round(k.total); k.prev = round(k.prev); k.series = k.series.map(round);
        for (const dim of Object.keys(k.by)) k.by[dim] = [...k.by[dim].values()].sort(order(kind)).slice(0, TOP).map((e) => ({ key: e.key, ...round(e) }));
      }
    }

    return {
      tz, today, hour, from, to, days, hourly,
      prev: { from: sameHours ? addDays(today, -1) : prevFrom, to: sameHours ? addDays(today, -1) : prevTo, sameHours },
      online: online ? online.c : 0, onlineMin: ONLINE_MIN,
      kinds, imported,
      names: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.name])),
      keep: KEEP_DAYS, rolled: rolled || null,
    };
  }

  /* ---------- 從外面匯入每天的數字：PUT /api/admin/stats/import ----------
     用途：之後接廣告時，廣告聯播網的報表（每天、每個版位的曝光、點擊、收入）照這個格式交進來，和網站自己量的放在一起看。
     rows 的每一列：day 哪一天、kind 什麼數字、dim 照什麼分（不給 = 'all'，整天的總數）、key 分到哪一個（例如版位的名字）、n 件數、v 數值。
     同一天、同一種、同一個分法與值再匯入一次會蓋掉；replace: true 會先把這個來源在這幾天的數字全部刪掉再放 */
  async function importRows(body) {
    await init();
    const source = String(body.source || '').trim().toLowerCase();
    if (!SOURCE.test(source)) throw fail('來源的名字只能用英文小寫、數字、- 與 _，最多 24 個字（例如 adnet）');
    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (!rows.length || rows.length > 500) throw fail('一次要給 1 到 500 列');
    const num = (x, name, i) => {
      if (x === undefined || x === null || x === '') return 0;
      const n = Number(x);
      if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw fail(`第 ${i + 1} 列的 ${name} 不是數字`);
      return n;
    };
    const clean = rows.map((r, i) => {
      const day = String(r.day || ''), kind = String(r.kind || '');
      const dim = r.dim === undefined || r.dim === null || r.dim === '' || r.dim === 'all' ? 'all' : String(r.dim);
      const key = dim === 'all' ? '' : String(r.key ?? '').trim().slice(0, 80);
      if (!realDay(day)) throw fail(`第 ${i + 1} 列的日期不對（要 YYYY-MM-DD）`);
      if (!IKIND.test(kind)) throw fail(`第 ${i + 1} 列的 kind 只能用英文小寫、數字與 _（例如 ad_revenue）`);
      if (dim !== 'all' && !IDIM.test(dim)) throw fail(`第 ${i + 1} 列的 dim 只能用英文小寫、數字與 _（例如 slot）`);
      if (dim !== 'all' && !key) throw fail(`第 ${i + 1} 列有 dim 但沒有 key`);
      return [day, source, kind, dim, key, num(r.n, 'n', i), num(r.v, 'v', i)];
    });
    const daysOf = [...new Set(clean.map((c) => c[0]))].sort();
    // 整批放進一道指令（json_each 把 JSON 陣列一列一列展開）：Cloudflare 一次請求能下的資料庫指令有上限，一列一道的話 500 列加「先刪掉」可能不夠
    const at = (i) => `json_extract(value, '$[${i}]')`;
    await db.batch([
      ...(body.replace ? [q('DELETE FROM stat_daily WHERE src = ? AND day IN (SELECT value FROM json_each(?))', source, JSON.stringify(daysOf))] : []),
      q(`INSERT INTO stat_daily (day, src, kind, dim, key, n, u, v) SELECT ${at(0)}, ${at(1)}, ${at(2)}, ${at(3)}, ${at(4)}, ${at(5)}, 0, ${at(6)} FROM json_each(?) WHERE true
        ON CONFLICT(day, src, kind, dim, key) DO UPDATE SET n = excluded.n, v = excluded.v`, JSON.stringify(clean)),
    ]);
    return { source, rows: clean.length, from: daysOf[0], to: daysOf[daysOf.length - 1] };
  }
  async function dropImport(params, body) {
    await init();
    const get = (k) => params.get(k) || (body && body[k]) || '';
    const source = String(get('source')).trim().toLowerCase();
    if (!SOURCE.test(source)) throw fail('要給來源的名字（source）');
    const from = get('from'), to = get('to');
    if ((from || to) && !(realDay(from) && realDay(to))) throw fail('from、to 要一起給，格式是 YYYY-MM-DD');
    const r = from ? await q('DELETE FROM stat_daily WHERE src = ? AND day BETWEEN ? AND ?', source, from, to).run() : await q('DELETE FROM stat_daily WHERE src = ?', source).run();
    return { source, removed: (r.meta && r.meta.changes) || 0 };
  }

  /* ---------- 時區：PUT /api/admin/stats/settings ----------
     換時區只影響之後：已經記下來的日子不會重新分。換的那一兩天可能有幾件落在已經彙整過的日子，所以把彙整進度往回退兩天，讓它重算 */
  async function setTz(tz) {
    await init();
    if (!validTz(tz)) throw fail('不認得這個時區');
    const today = partsOf(clock(), tz).day;
    await db.batch([
      q("INSERT INTO meta (key, value) VALUES ('stats_tz', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", tz),
      q("UPDATE meta SET value = MIN(value, ?) WHERE key = 'stats_rolled'", addDays(today, -2)),
    ]);
    conf = { tz, at: clock() };
    rolledSeen = { day: '', at: -Infinity };
    return { tz };
  }

  // 管理端的入口（登入檢查已經在 backend/admin.js 做過）。sub 是 /api/admin/stats 後面那一段
  async function admin(method, sub, url, body) {
    if (sub === '/' && method === 'GET') return report(url.searchParams);
    if (sub === '/import' && method === 'PUT') return importRows(body || {});
    if (sub === '/import' && method === 'DELETE') return dropImport(url.searchParams, body);
    if (sub === '/settings' && method === 'PUT') return setTz(String((body || {}).tz || ''));
    throw fail('沒有這個功能。', 404);
  }

  // tz：現在用的時區。廣告版位（母版-FR-007）的起訖日期也照這個時區的「今天」算，和流量頁的每一天一致
  return { hit, admin, report, rollup, init, tz: tzNow };
}
