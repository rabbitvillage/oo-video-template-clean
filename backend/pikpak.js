/*
 * 和 PikPak 網路硬碟溝通的部分（透過 WebDAV）
 * ------------------------------------------------------------
 * 只用到各種執行環境都有的標準功能（fetch、URL、Response…），
 * 所以同一份程式可以跑在自己的電腦上（開發用），之後也可以跑在 Cloudflare 上（正式用）。
 *
 * 只讀取，不會上傳、移動或刪除網路硬碟裡的東西。
 *
 * 設定 cfg：
 *   origin  WebDAV 伺服器，例如 https://dav.pikpak.ai
 *   auth    登入用的標頭內容（由呼叫的人從安全的地方取得，這裡不保存、不印出）
 *   root    只讀這個資料夾底下的影片，例如 /Video（大小寫不同也認得）
 *
 * 影片的介紹資料與圖片，放在影片旁邊（和 Kodi、Infuse 等播放軟體的習慣相容）：
 *   影片自己的介紹    和影片同名的 .nfo，例如 第一集.mp4 → 第一集.nfo
 *   整部作品的介紹    資料夾裡的 tvshow.nfo。有它，資料夾裡的影片就是這部作品的各集
 *   電影的介紹        資料夾裡只有一支影片時，也可以用 movie.nfo
 *   logo             檔名以 logo 結尾的圖片，例如 片名_logo.webp、clearlogo.png
 *   橫幅（主打大圖）   檔名以 banner、fanart、backdrop 或 background 結尾的圖片，例如 片名_banner.jpg
 *   海報（直式）      檔名以 poster、folder 或 cover 結尾的圖片，例如 poster.webp。首頁把整部作品收成一張卡片時用它
 *   單集縮圖          影片檔名加上 -thumb 或 _Thumbnail 的圖片（大小寫都可以），例如 第一集-thumb.jpg、第一集_Thumbnail.webp
 *   字幕（.ass、.ssa）  和影片同名，後面可以加語言，例如 第一集.ass、第一集.tc.ass、第一集.ja.ass（見下面的 subLabel，FR-040）。
 *                     影片已經上架之後再放也可以（後製字幕）：下一次掃描就會出現。MKV 裡內建的字幕也會列出來，排在這些後面（母版-FR-008，backend/mkvsubs.js）
 * 圖片放在影片所在的資料夾，就套用到那個資料夾裡的每一支影片；放在上一層，就套用到底下所有資料夾。
 * 檔名開頭和某支影片的檔名相同的圖片，只套用到那一支影片，而且優先使用。
 *
 * 影片的檔名不會送到網站上：片名只從 .nfo 來。
 * 例外只有一個：檔名裡的「第幾季、第幾集」（S01_E01）會被認出來當成季與集的數字（見下面的 episodeOf）。
 */
const VIDEO = /\.(mp4|m4v|mov|mkv|webm)$/i;
const IMAGE = /\.(png|webp|jpe?g|avif)$/i;
const LOGO = /(^|[\s._-])(clear)?logo\.(png|webp|jpe?g|avif)$/i;
const BANNER = /(^|[\s._-])(banner|fanart|backdrop|background)\.(png|webp|jpe?g|avif)$/i;
const POSTER = /(^|[\s._-])(poster|folder|cover)\.(png|webp|jpe?g|avif)$/i;
const SUB = /\.(ass|ssa)$/i;
// PikPak 給檔案時會轉到另一個臨時網址。只接受轉到它自己的網域，避免被帶到別的地方。
const PIKPAK_HOST = /(^|\.)(mypikpak\.net|mypikpak\.com|pikpak\.ai)$/;
const ASK = '<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getlastmodified/></d:prop></d:propfind>';

const plain = (p) => { try { return decodeURIComponent(p); } catch { return p; } };
const fail = (status, what) => Object.assign(new Error(what), { status });
const stemOf = (name) => name.replace(/\.[^.]+$/, '');
const extOf = (name) => (name.match(/\.([^.]+)$/) || [])[1]?.toLowerCase() || '';
const parentOf = (dir) => dir.replace(/[^/]+\/$/, '');
// name 是不是以 base 開頭、而且 base 後面緊接著的不是文字或數字（第1集 不會被當成 第10集 的開頭）
const startsAs = (name, base) => {
  const n = name.toLowerCase(), b = base.toLowerCase();
  return n.startsWith(b) && !/[\p{L}\p{N}]/u.test(n.charAt(b.length));
};

/*
 * 一個資料夾裡「整部作品共用」的橫幅與海報（FR-051；管理端「R2 檔案」頁每個作品的兩格用）。
 * 規則和下面 scanLibrary 的 pick 相同：檔名以 banner…／poster… 結尾，而且不是以這個資料夾裡某支影片的檔名開頭（那種只給那一支影片）。
 * 同一種有好幾張時，掃描用名字排第一的那一張（和 scanLibrary 的排法相同），那一張 use 是 true。
 * names：這個資料夾裡的檔名。回傳 Map(檔名 → { role: 'banner' 橫幅 | 'poster' 海報, use })
 */
export function workArtOf(names) {
  const stems = names.filter((n) => VIDEO.test(n)).map(stemOf);
  const out = new Map();
  for (const [role, re] of [['banner', BANNER], ['poster', POSTER]]) {
    names.filter((n) => re.test(n) && !stems.some((s) => startsAs(n, s))).sort((a, b) => a.localeCompare(b))
      .forEach((n, i) => out.set(n, { role, use: i === 0 }));
  }
  return out;
}

/*
 * 從影片的檔名認出「第幾季、第幾集」（FR-038）。認不出來回傳 null。
 *   標準寫法  S01_E01（S 季、E 集；中間可以是底線、空白、點、減號，或直接相連），例如 作品名_S01_E11.mp4、作品名 S01E05.mp4
 *   舊的寫法  E01_01（前面是季、後面是集），例如 作品名E01_07.mp4
 * 前後要不是英文字母或數字，才不會把片名裡剛好長得像的字當成集數。
 * 網站上只會出現認出來的兩個數字，檔名本身還是不會送出去。
 */
export function episodeOf(stem) {
  const m = String(stem).match(/(?:^|[^A-Za-z0-9])S(\d{1,3})[\s._-]?E(\d{1,4})(?![A-Za-z0-9])/i)
    || String(stem).match(/(?:^|[^A-Za-z0-9])E(\d{1,3})_(\d{1,4})(?![A-Za-z0-9])/i);
  return m ? { season: Number(m[1]), episode: Number(m[2]) } : null;
}

// 代號：由檔案位置算出來的 12 個字。網站只會看到代號，看不到檔案在網路硬碟裡的位置與檔名。
export async function idOf(path) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(path));
  return [...new Uint8Array(d)].slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 讀一個資料夾：回傳裡面的資料夾與檔案
export async function listFolder(cfg, path) {
  const r = await fetch(cfg.origin + path, {
    method: 'PROPFIND',
    headers: { Authorization: cfg.auth, Depth: '1', 'Content-Type': 'application/xml; charset=utf-8' },
    body: ASK,
    signal: AbortSignal.timeout(20000),
  });
  if (r.status !== 207) {
    await r.body?.cancel().catch(() => {});
    throw fail(r.status, 'list');
  }
  const xml = await r.text();
  const self = plain(path).replace(/\/+$/, '');
  const items = [];
  for (const m of xml.matchAll(/<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi)) {
    const block = m[1];
    const href = (block.match(/<(?:[\w-]+:)?href\b[^>]*>([^<]*)</i) || [])[1];
    if (!href) continue;
    const p = new URL(href.trim().replace(/&amp;/g, '&'), cfg.origin + '/').pathname;   // 保留伺服器給的編碼
    if (plain(p).replace(/\/+$/, '') === self) continue;                                // 資料夾自己
    const when = (block.match(/<(?:[\w-]+:)?getlastmodified\b[^>]*>([^<]*)</i) || [])[1];
    items.push({
      path: p,
      name: plain(p).replace(/\/+$/, '').split('/').pop(),
      dir: /<(?:[\w-]+:)?collection\b/i.test(block),
      bytes: Number((block.match(/<(?:[\w-]+:)?getcontentlength\b[^>]*>\s*(\d+)/i) || [])[1] || 0),
      modified: when ? Date.parse(when) || 0 : 0,
    });
  }
  return items;
}

// 找出設定的資料夾在網路硬碟裡實際的位置。名稱大小寫不同（Video／video）也認得。
async function findRoot(cfg) {
  let path = '/';
  for (const seg of String(cfg.root || '').split('/').filter(Boolean)) {
    const hit = (await listFolder(cfg, path)).find((x) => x.dir && x.name.toLowerCase() === seg.toLowerCase());
    if (!hit) throw fail(404, 'folder');
    path = hit.path.endsWith('/') ? hit.path : hit.path + '/';
  }
  return path;
}

/*
 * 字幕檔名裡影片檔名後面那一段 → 字幕選單上的名字與語言（FR-040）。
 * 例如 第一集.tc.ass 的「.tc」→ 繁體中文。認得的寫法見 LANGS；同一個檔案寫了兩種語言（第一集.tc.ja.ass、第一集_繁日.ass）就是雙語。
 * 認不出語言時名字是「字幕」，絕不拿檔名當名字。
 */
const LANGS = [
  { lang: 'zh-Hant', label: '繁體中文', codes: ['tc', 'cht', 'big5', 'zh-hant', 'zh-tw', 'zh-hk', 'hant', 'zht', 'trad', '繁', '繁體', '繁体', '繁中', '正體'], chars: '繁' },
  { lang: 'zh-Hans', label: '簡體中文', codes: ['sc', 'chs', 'gb', 'zh-hans', 'zh-cn', 'hans', 'zhs', 'simp', '简', '簡', '简体', '簡體', '简中', '簡中'], chars: '简簡' },
  { lang: 'ja', label: '日文', codes: ['ja', 'jp', 'jpn', 'jap', '日', '日文', '日語', '日语', '日本語'], chars: '日' },
  { lang: 'en', label: '英文', codes: ['en', 'eng', 'english', '英', '英文'], chars: '英' },
  { lang: 'zh', label: '中文', codes: ['zh', 'chi', 'chn', 'zho', '中', '中文'], chars: '' },
];
export function subLabel(rest) {
  const hit = new Set();
  // zh-hant、zh-tw 這種中間有減號的先整個認，再把剩下的拆開
  let text = String(rest).toLowerCase();
  for (const L of LANGS) for (const c of L.codes) if (c.includes('-') && text.includes(c)) { hit.add(L); text = text.split(c).join(' '); }
  for (const tok of text.split(/[\s._&+\-\[\]()（）【】、,]+/).filter(Boolean)) {
    const L = LANGS.find((x) => x.codes.includes(tok));
    if (L) { hit.add(L); continue; }
    // 繁日、简日双语 這種中文寫在一起的：一個字一個字認
    if (/[\u3400-\u9fff]/.test(tok)) for (const x of LANGS) if (x.chars && [...x.chars].some((ch) => tok.includes(ch))) hit.add(x);
    // tcjp、jptc、scjp 這種英文寫在一起的
    if (/^[a-z]{4,6}$/.test(tok)) {
      for (const a of LANGS) for (const b of LANGS) {
        if (a !== b && a.codes.some((x) => tok.startsWith(x) && b.codes.includes(tok.slice(x.length)))) { hit.add(a); hit.add(b); }
      }
    }
  }
  // 「中文」只在沒有更明確的繁／簡時才算
  const list = LANGS.filter((x) => hit.has(x) && !(x.lang === 'zh' && (hit.has(LANGS[0]) || hit.has(LANGS[1]))));
  if (!list.length) return { lang: '', label: '字幕', rank: 9 };
  return { lang: list[0].lang, label: list.map((x) => x.label).join('＋'), rank: LANGS.indexOf(list[0]) + (list.length > 1 ? 0.5 : 0) };
}

/* ---------- .nfo（介紹資料）：只讀需要的幾個欄位 ---------- */
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const clean = (s) => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    if (e[0] !== '#') return ENTITY[e.toLowerCase()];
    const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : m;
  })
  .trim();

export function parseNfo(xml) {
  const text = String(xml).replace(/^﻿/, '');
  const kind = /<episodedetails[\s>]/i.test(text) ? 'episode'
    : /<tvshow[\s>]/i.test(text) ? 'tvshow'
      : /<(movie|musicvideo)[\s>]/i.test(text) ? 'movie' : null;
  if (!kind) return null;
  const one = (tag) => {
    const m = text.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
    return m ? clean(m[1]) : '';
  };
  const num = (tag) => {
    const n = parseInt(one(tag), 10);
    return Number.isFinite(n) ? n : null;
  };
  return {
    kind,
    title: one('title'),
    showtitle: one('showtitle'),
    season: kind === 'episode' ? num('season') : null,
    episode: kind === 'episode' ? num('episode') : null,
    plot: one('plot') || one('outline'),
    year: one('year') || (one('premiered') || one('aired')).slice(0, 4),
    // 影片編號（FR-049）：<uniqueid type="oo">。管理端「匯出 .nfo」寫的就是這一個
    code: (() => { const m = text.match(/<uniqueid\s[^>]*type\s*=\s*["']oo["'][^>]*>([\s\S]*?)<\/uniqueid>/i); return m ? clean(m[1]) : ''; })(),
  };
}

// 讀一個 .nfo。內容沒變（大小與修改時間相同）就用上次讀到的結果，不重複向 PikPak 要。
async function readNfo(cfg, file, cache) {
  if (!file || file.bytes > 512 * 1024) return null;
  const key = `${file.path}|${file.modified}|${file.bytes}`;
  if (cache.has(key)) return cache.get(key);
  let info = null;
  try {
    const r = await (cfg.open || openMedia)(cfg, file.path, { signal: AbortSignal.timeout(20000) });
    if (r.ok) info = parseNfo(await r.text());
    else await r.body?.cancel().catch(() => {});
  } catch {
    info = null;
  }
  cache.set(key, info);
  return info;
}

/*
 * 掃描影片資料夾：找出所有影片，以及每支影片的介紹資料與圖片。
 * 回傳 videos（最新的排前面）與 assets（圖片代號 → 圖片在網路硬碟的位置）。
 * nfoCache 由呼叫的人保存，下次掃描時沿用。
 */
export async function scanLibrary(cfg, nfoCache = new Map()) {
  // cfg.list、cfg.open：換一個地方讀資料夾與檔案。R2 的影片用同一套規則認（backend/r2.js，FR-041），它給這兩個與 cfg.root；沒給就是 PikPak
  const list = cfg.list || listFolder;
  const root = cfg.list ? cfg.root : await findRoot(cfg);
  const folders = new Map();   // 資料夾位置 → 裡面的東西
  const queue = [root];
  while (queue.length && folders.size < 60) {
    const dir = queue.shift();
    let items;
    try {
      items = await list(cfg, dir);
    } catch (e) {
      if (!folders.size) throw e;   // 指定的資料夾本身就讀不到，才算失敗
      continue;
    }
    folders.set(dir, items);
    for (const it of items) if (it.dir) queue.push(it.path.endsWith('/') ? it.path : it.path + '/');
  }

  const files = (dir) => (folders.get(dir) || []).filter((it) => !it.dir);
  const videoStems = (dir) => files(dir).filter((it) => VIDEO.test(it.name)).map((it) => stemOf(it.name));
  // 從影片所在的資料夾開始，一層一層往上，直到影片資料夾為止
  const chainOf = (dir) => {
    const out = [];
    for (let d = dir; folders.has(d); d = parentOf(d)) {
      out.push(d);
      if (d === root) break;
    }
    return out;
  };

  const assets = new Map();
  const asset = async (file) => {
    if (!file) return null;
    const id = await idOf(file.path);
    assets.set(id, { path: file.path, ext: extOf(file.name) });
    return '/art/' + id;
  };

  const jobs = [];
  for (const [dir, items] of folders) {
    for (const f of items) {
      if (f.dir || !VIDEO.test(f.name)) continue;
      const stem = stemOf(f.name);
      // 找一張圖：這支影片專屬的優先，其次是大家共用的（不屬於同資料夾裡其他影片的）
      const pick = (re) => {
        for (const d of chainOf(dir)) {
          const hits = files(d).filter((it) => re.test(it.name));
          const mine = d === dir && hits.find((it) => startsAs(it.name, stem));
          if (mine) return mine;
          const others = videoStems(d).filter((s) => s.toLowerCase() !== stem.toLowerCase());
          const shared = hits.find((it) => !others.some((s) => startsAs(it.name, s)));
          if (shared) return shared;
        }
        return null;
      };
      const here = files(dir);
      const thumb = here.find((it) => IMAGE.test(it.name) && startsAs(it.name, stem) && /^[-_.]?thumb(nail)?$|^$/i.test(stemOf(it.name).slice(stem.length)));
      const ownNfo = here.find((it) => it.name.toLowerCase() === stem.toLowerCase() + '.nfo')
        || (videoStems(dir).length === 1 ? here.find((it) => it.name.toLowerCase() === 'movie.nfo') : null);
      const showNfo = chainOf(dir).map((d) => files(d).find((it) => it.name.toLowerCase() === 'tvshow.nfo')).find(Boolean);
      const named = episodeOf(stem);
      // 字幕：和影片同名的 .ass、.ssa（後面可以加語言）。繁體中文排第一，網站預設開第一個
      const subFiles = here.filter((it) => SUB.test(it.name) && startsAs(it.name, stem))
        .map((it) => ({ file: it, ...subLabel(stemOf(it.name).slice(stem.length)) }))
        .sort((a, b) => a.rank - b.rank || a.file.name.localeCompare(b.file.name));
      jobs.push(async () => {
        const vid = await idOf(f.path);
        // 同一個名字出現兩次（例如兩個都認不出語言）：後面的加上編號，字幕 2、字幕 3
        const seen = new Map();
        const subs = [];
        for (const s of subFiles) {
          const sid = await idOf(s.file.path);
          assets.set(sid, { path: s.file.path, ext: extOf(s.file.name), kind: 'sub', video: vid });
          const n = (seen.get(s.label) || 0) + 1;
          seen.set(s.label, n);
          // from：外掛的字幕檔（MKV 內建的是 'mkv'，見 backend/mkvsubs.js）。
          // 網址帶著字幕檔的版本（大小與修改時間，母版-FR-008）：後製換了一份同名的 .ass，網址就不同，瀏覽器不會還用記著的舊字幕
          subs.push({ src: `/sub/${sid}?v=${s.file.bytes}-${s.file.modified}`, lang: s.lang, label: n > 1 ? `${s.label} ${n}` : s.label, from: 'file', format: 'ass' });
        }
        const nfo = await readNfo(cfg, ownNfo, nfoCache);
        const show = await readNfo(cfg, showNfo, nfoCache);
        // 是不是某部作品的一集：同名 .nfo 寫明是單集，或資料夾裡有作品的 tvshow.nfo
        const kind = nfo?.kind === 'episode' ? 'episode'
          : nfo?.kind === 'movie' ? 'movie'
            : show?.kind === 'tvshow' ? 'episode' : null;
        return {
          id: vid,
          path: f.path,
          ext: extOf(f.name),
          bytes: f.bytes,
          modified: f.modified,
          date: new Date(f.modified || Date.now()).toISOString().slice(0, 10),
          kind,
          // 片名：單集用作品名稱，電影用自己的名稱。沒有 .nfo 就是空的（網站不會拿檔名代替）
          title: (kind === 'episode' ? nfo?.showtitle || show?.title : nfo?.title) || null,
          epTitle: kind === 'episode' && nfo?.kind === 'episode' ? nfo.title || null : null,
          season: nfo?.season ?? null,
          episode: nfo?.episode ?? null,
          // 檔名寫的季與集（S01_E01）。和 .nfo 分開放：.nfo 有寫的以 .nfo 為準（見 backend/library.js）
          fileSeason: named ? named.season : null,
          fileEpisode: named ? named.episode : null,
          plot: nfo?.plot || show?.plot || null,
          year: nfo?.year || show?.year || null,
          code: nfo?.code || null,   // 影片編號（FR-049）：只看這支影片自己的 .nfo，不看 tvshow.nfo
          logo: await asset(pick(LOGO)),
          banner: await asset(pick(BANNER)),
          poster: await asset(pick(POSTER)),
          thumb: await asset(thumb),
          subs,
        };
      });
    }
  }
  // 同時最多處理 4 支影片的介紹資料，不要一次對 PikPak 發太多請求
  const videos = [];
  for (let i = 0; i < jobs.length; i += 4) videos.push(...(await Promise.all(jobs.slice(i, i + 4).map((job) => job()))));
  videos.sort((a, b) => b.modified - a.modified || a.id.localeCompare(b.id));
  return { videos, assets, root };   // root：影片資料夾實際的位置（直接放在這一層的影片不屬於任何「作品的資料夾」）
}

// 向 PikPak 要一個檔案的臨時網址。這個網址不帶帳密也能讀，實測約 24 小時有效。
// 伺服器沒有給臨時網址時回傳 null。
export async function resolveLink(cfg, path) {
  const r = await fetch(cfg.origin + path, {
    headers: { Authorization: cfg.auth, Range: 'bytes=0-0' },
    redirect: 'manual',
    signal: AbortSignal.timeout(20000),
  });
  await r.body?.cancel().catch(() => {});
  const loc = r.headers.get('location');
  if (!(r.status >= 300 && r.status < 400 && loc)) return null;
  const next = new URL(loc, cfg.origin);
  if (!PIKPAK_HOST.test(next.hostname)) throw fail(502, 'unexpected host');
  return next.href;
}

// 讀取檔案內容，可以指定範圍（拖進度時用）。
// 先向 WebDAV 要，再跟著轉到臨時網址。帳密只給 WebDAV，不會帶到臨時網址。
export async function openMedia(cfg, path, { range, method = 'GET', signal } = {}) {
  const first = { Authorization: cfg.auth };
  if (range) first.Range = range;
  let res = await fetch(cfg.origin + path, { method, headers: first, redirect: 'manual', signal });
  for (let hop = 0; hop < 3 && res.status >= 300 && res.status < 400 && res.headers.get('location'); hop++) {
    const next = new URL(res.headers.get('location'), cfg.origin);
    if (!PIKPAK_HOST.test(next.hostname)) throw fail(502, 'unexpected host');
    await res.body?.cancel().catch(() => {});
    res = await fetch(next, { method, headers: range ? { Range: range } : {}, redirect: 'manual', signal });
  }
  return res;
}
