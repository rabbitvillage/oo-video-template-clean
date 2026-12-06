/*
 * 資料庫的結構
 * ------------------------------------------------------------
 * 正式網站用 Cloudflare 的 D1，這台電腦用內建的 SQLite（backend/sqlite-d1.js），寫法完全相同。
 * 後台第一次碰到資料庫時，會自動補做還沒做過的結構變更（migrate），不用另外下指令。
 *
 * 要改結構：在 MIGRATIONS 最後面加一組（不要改已經存在的組），每一句是一個獨立的 SQL 指令。
 * 以後加會員、觀看進度，就是在這裡加新的一組。
 */
export const MIGRATIONS = [
  // 第 1 組（2026-11-15）：管理端
  [
    // 影片：PikPak 裡的一個影片檔，加上管理端的設定。
    // 文字欄位是 NULL 代表「沿用影片旁邊的 .nfo」；空字串代表「刻意留白」。
    `CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      form TEXT,
      title TEXT,
      ep_title TEXT,
      series_id TEXT,
      season INTEGER,
      episode INTEGER,
      plot TEXT,
      year TEXT,
      secs REAL,
      width INTEGER,
      height INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      published_at TEXT
    )`,
    `CREATE TABLE IF NOT EXISTS series (id TEXT PRIMARY KEY, name TEXT NOT NULL, note TEXT, sort INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS tag_groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS tags (id TEXT PRIMARY KEY, group_id TEXT, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS video_tags (video_id TEXT NOT NULL, tag_id TEXT NOT NULL, PRIMARY KEY (video_id, tag_id))`,
    // 版位：slot 是位置的名稱（featured 首頁主打、pinned 置頂），sort 是順序
    `CREATE TABLE IF NOT EXISTS placements (slot TEXT NOT NULL, video_id TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (slot, video_id))`,
    // 其他設定：一個名稱對一段 JSON
    `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  ],
  // 第 2 組（2026-11-15）：會員
  [
    // 會員：status 是 active（可以登入）、pending（等管理員核准）、disabled（停用）；role 是 member 或 admin
    // 密碼只存雜湊值。fail_count、locked_until：連續輸入錯誤密碼時暫時鎖住，防止有人一直猜
    `CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      pass_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      role TEXT NOT NULL DEFAULT 'member',
      invite TEXT,
      fail_count INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      created_at TEXT NOT NULL,
      last_login_at TEXT
    )`,
    // 觀看進度：哪位會員、哪支影片、看到第幾秒、片長、是否看完
    `CREATE TABLE IF NOT EXISTS progress (
      member_id TEXT NOT NULL,
      video_id TEXT NOT NULL,
      at REAL NOT NULL DEFAULT 0,
      secs REAL NOT NULL DEFAULT 0,
      done INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (member_id, video_id)
    )`,
    // 邀請碼：max_uses 是最多可以用幾次（0 = 不限），used 是已經用了幾次
    `CREATE TABLE IF NOT EXISTS invites (code TEXT PRIMARY KEY, note TEXT, max_uses INTEGER NOT NULL DEFAULT 1, used INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL)`,
  ],
  // 第 3 組（2026-11-15）：分類
  [
    // 分類：首頁左側選單用的大類（動畫、短片、電影、其他…），在管理端新增、改名、刪除、排順序。每支影片最多屬於一個分類
    `CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, name TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0)`,
    `ALTER TABLE videos ADD COLUMN category_id TEXT`,
    // 一開始先放四個，之後都可以在管理端改
    `INSERT OR IGNORE INTO categories (id, name, sort) VALUES ('c-anime', '動畫', 0), ('c-short', '短片', 1), ('c-movie', '電影', 2), ('c-other', '其他', 3)`,
  ],
  // 第 4 組（2026-11-16）：從 AniList 帶入的介紹資料（backend/anilist.js 整理好的一段 JSON；NULL = 沒有連結 AniList）
  // 系列中的一集連結在系列上（整部作品共用）；單支影片連結在影片上
  [
    `ALTER TABLE series ADD COLUMN anilist TEXT`,
    `ALTER TABLE videos ADD COLUMN anilist TEXT`,
  ],
  // 第 5 組（2026-11-17）：直播。做法是「一個帳號一個直播」：一位會員最多綁一個直播，一個直播輸入也只能綁在一位會員上
  [
    // member_id 是這個直播屬於哪位會員（當主鍵，所以同一位會員不可能有第二筆）
    // id 是直播自己的代號（之後網站的網址用它，不用把會員代號露出去）
    // input_id 是 Cloudflare Stream「即時輸入」的識別碼（32 個字，0-9、a-f）；不能重複，所以一個直播輸入只屬於一個帳號
    // title 是節目名稱，空字串代表還沒填
    // 開播用的金鑰不存在這裡，只留在 Cloudflare 後台
    `CREATE TABLE IF NOT EXISTS lives (
      member_id TEXT PRIMARY KEY,
      id TEXT NOT NULL UNIQUE,
      input_id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
  ],
  // 第 6 組（2026-11-17）：即時輸入的清單。Cloudflare 上有哪些即時輸入，由這台電腦的 tools/stream-inputs.mjs 整份交過來；
  // 管理端「綁定直播」從裡面還沒綁給帳號的（待用的）挑一個，不用再到 Cloudflare 後台複製識別碼
  [
    // input_id 是 Cloudflare 的即時輸入識別碼（32 個字）；name 是在 Cloudflare 上取的名字（例如 oo-video-live-01）；
    // created_at 是它在 Cloudflare 上建立的時間。有沒有綁給帳號不記在這裡，看 lives 就知道。
    // 開播用的金鑰不存在這裡，只留在 Cloudflare 後台
    `CREATE TABLE IF NOT EXISTS live_inputs (input_id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT '')`,
  ],
  // 第 7 組（2026-11-17）：直播頁的資訊區（FR-035）。都加在 lives 上：一個帳號一個直播，這一列就是他的頻道
  [
    `ALTER TABLE lives ADD COLUMN about TEXT NOT NULL DEFAULT ''`,   // 節目介紹（管理端填，空字串 = 沒填）
    `ALTER TABLE lives ADD COLUMN bio TEXT NOT NULL DEFAULT ''`,     // 主播的自我介紹（同上）
    // 下面兩欄由後台自己記（backend/streams.js）：發現開播時寫入，發現停播時清掉。
    // video_uid 是現在這一場的影片代號（Cloudflare 每一場給一個）；started_at 是「網站第一次發現這一場在播」的時間，
    // 直播頁用它顯示幾點開播、播了多久。Cloudflare 公開的網址問不到真正的開播時間，所以可能比實際晚一點
    `ALTER TABLE lives ADD COLUMN video_uid TEXT`,
    `ALTER TABLE lives ADD COLUMN started_at TEXT`,
  ],
  // 第 8 組（2026-11-17）：分類與標籤改成「整個系列共用」（FR-038）。
  // 系列中的一集不再各自記分類與標籤，改記在系列上；單支影片照舊記在影片上（videos.category_id、video_tags）
  [
    `ALTER TABLE series ADD COLUMN category_id TEXT`,
    `CREATE TABLE IF NOT EXISTS series_tags (series_id TEXT NOT NULL, tag_id TEXT NOT NULL, PRIMARY KEY (series_id, tag_id))`,
    // 把現有的資料接過來：系列的分類 = 這個系列裡最多集選的那個分類；系列的標籤 = 各集標籤全部合在一起。
    // 各集原本的那一份留著不刪（之後不再使用；改回單支影片時還在）
    `UPDATE series SET category_id = (SELECT v.category_id FROM videos v WHERE v.series_id = series.id AND v.form = 'episode' AND v.category_id IS NOT NULL GROUP BY v.category_id ORDER BY COUNT(*) DESC, v.category_id LIMIT 1)`,
    `INSERT OR IGNORE INTO series_tags (series_id, tag_id) SELECT DISTINCT v.series_id, t.tag_id FROM video_tags t JOIN videos v ON v.id = t.video_id JOIN series s ON s.id = v.series_id WHERE v.form = 'episode'`,
  ],
  // 第 9 組（2026-11-18）：隱形水印（FR-043）。R2 影片的可選項目，一支一支決定要不要開
  [
    // wm：這支影片的水印設定（JSON；NULL = 沒有）。{ on 管理員要不要開, ready 做好的那一批 { rev 批號, n 幾段, durs 每一段幾秒, secs, bytes, at } }
    // 樣子與用法見 backend/wm.js。每位會員的 A/B 順序不存在這裡，是用 meta 裡的 wm_secret 現算的
    `ALTER TABLE videos ADD COLUMN wm TEXT`,
  ],
  // 第 10 組（2026-11-19）：沒有縮圖的影片，用影片的第一幀當縮圖（FR-047）
  [
    // frame：截好的那一張在 R2 儲存桶裡的名字（frames/這個名字.jpg；NULL = 還沒有）。
    // 名字跟著這一列走，所以 PikPak 裡搬檔、影片代號變了也還接得上。截圖與上傳由管理端頁面做，見 backend/frames.js
    `ALTER TABLE videos ADD COLUMN frame TEXT`,
  ],
  // 第 11 組（2026-11-19）：影片編號（FR-049）。管理端自己填的文字（例如 OO-0001），播放頁的「檔案資訊」顯示；
  // NULL = 沿用影片旁邊 .nfo 的 <uniqueid type="oo">（和其他文字欄位相同）
  [
    `ALTER TABLE videos ADD COLUMN code TEXT`,
  ],
];

export async function migrate(db) {
  await db.prepare('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)').run();
  const row = await db.prepare("SELECT value FROM meta WHERE key = 'schema'").first();
  for (let v = row ? Number(row.value) : 0; v < MIGRATIONS.length; v++) {
    await db.batch([
      ...MIGRATIONS[v].map((sql) => db.prepare(sql)),
      db.prepare("INSERT INTO meta (key, value) VALUES ('schema', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(String(v + 1)),
    ]);
  }
}
