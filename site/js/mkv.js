/*
 * 讀 MKV 裡面的字幕（母版-FR-008；最早是原本影視站的 FR-054）
 * ------------------------------------------------------------
 * MKV 可以把字幕軌道與字幕組用的字型包在影片檔裡。瀏覽器不會顯示這種字幕，所以要先把它讀出來。
 *
 * 這一份程式後台與瀏覽器共用（同一個檔案，不是兩份）：
 *   後台     backend/mkv.js 只有一行，轉接到這裡（Cloudflare 與這台電腦的開發伺服器都一樣）
 *   瀏覽器   播放頁（js/subs.js）與管理端（js/admin.js）用到時才載入：import('./mkv.js')
 * 所以這裡只用各種執行環境都有的標準功能（fetch、Blob、DecompressionStream…），不碰 Node 或瀏覽器專有的東西。
 *
 * 字幕的每一句散在整支影片裡（和影像、聲音交錯放），正常要把整支讀完才拿得到。
 * 但 MKV 在檔尾的索引（Cues）裡記下了每一句字幕的位置與長度（mkvmerge、ffmpeg 做的檔案都有），
 * 所以照索引只讀字幕那幾小段（實測 569 MB 的一集只讀約 20 MB），不必把影片下載下來。
 * 索引裡沒有字幕位置的檔案就讀不出來（要整支讀完，太耗流量）：當成沒有內建字幕，管理端會說明要另外放同名的 .ass。
 *
 * 這個檔案只管「怎麼解讀 MKV」，不管檔案在哪裡：呼叫的人給一個 read(從第幾個位元組, 讀幾個位元組) → Uint8Array。
 * 下面的 rangeReader（網址）、blobReader（這台電腦的檔案）是兩種現成的 read。
 * 檔案格式的規格：Matroska（EBML），https://www.matroska.org/technical/elements.html
 *
 * 字幕的種類：
 *   文字字幕  S_TEXT/ASS、S_TEXT/SSA、S_TEXT/UTF8（SRT，轉成 .ass）：抽成一份完整的 .ass，交給 JASSUB 畫（extractText）
 *   圖片字幕  S_HDMV/PGS（藍光的字幕，每一句是一張圖）：太大，不整條抽出來；播放頁照索引只讀現在時間附近的那幾句（readBlocks、js/pgs.js）
 *   DVD 的 VobSub 等其他種類不處理。
 */

// 用到的 EBML 元素代號
export const E = {
  EBML: 0x1A45DFA3, DocType: 0x4282, Segment: 0x18538067, SeekHead: 0x114D9B74, Seek: 0x4DBB, SeekID: 0x53AB, SeekPosition: 0x53AC,
  Info: 0x1549A966, TimestampScale: 0x2AD7B1, Tracks: 0x1654AE6B, TrackEntry: 0xAE, TrackNumber: 0xD7, TrackType: 0x83,
  CodecID: 0x86, CodecPrivate: 0x63A2, Name: 0x536E, Language: 0x22B59C, LanguageBCP47: 0x22B59D, FlagDefault: 0x88, FlagForced: 0x55AA, FlagEnabled: 0xB9,
  ContentEncodings: 0x6D80, ContentEncoding: 0x6240, ContentEncodingScope: 0x5032, ContentEncodingType: 0x5033,
  ContentCompression: 0x5034, ContentCompAlgo: 0x4254, ContentCompSettings: 0x4255,
  Cues: 0x1C53BB6B, CuePoint: 0xBB, CueTime: 0xB3, CueTrackPositions: 0xB7, CueTrack: 0xF7, CueClusterPosition: 0xF1,
  CueRelativePosition: 0xF0, CueDuration: 0xB2,
  Attachments: 0x1941A469, AttachedFile: 0x61A7, FileName: 0x466E, FileMimeType: 0x4660, FileData: 0x465C,
  Cluster: 0x1F43B675, SimpleBlock: 0xA3, BlockGroup: 0xA0, Block: 0xA1, BlockDuration: 0x9B,
};
const SUBTITLE = 0x11;                      // 軌道種類：字幕
const TEXT_CODECS = /^S_TEXT\/(ASS|SSA|UTF8)$/;
export const PGS_CODEC = 'S_HDMV/PGS';
const HEAD_BYTES = 256 * 1024;            // 先讀檔頭這麼多：軌道資訊通常都在裡面
const MAX_CUES = 8 * 1024 * 1024;         // 索引最多讀 8 MB（實測一集約 0.5 到 0.7 MB）
const MAX_FONTS = 40 * 1024 * 1024;       // 附件（字型）最多讀 40 MB
const td = new TextDecoder();

// code 是文字：這個檔案自己判斷的「看不懂、太大、沒有索引」。讀不到（逾時、斷線）的錯誤沒有這種 code，是暫時的
const fail = (message, code) => Object.assign(new Error(message), { code });
export const unreadable = (e) => typeof (e && e.code) === 'string';

// EBML 的「長度可變的數字」：id 要保留開頭的標記位元，長度與數值不保留
function vint(b, p, keepMarker = false) {
  const first = b[p];
  if (first === undefined || first === 0) return null;
  let len = 1, mask = 0x80;
  while (!(first & mask)) { len++; mask >>= 1; }
  if (p + len > b.length) return null;
  let v = keepMarker ? first : first & (mask - 1);
  let all1 = v === mask - 1;
  for (let i = 1; i < len; i++) { v = v * 256 + b[p + i]; if (b[p + i] !== 0xff) all1 = false; }
  return { v, len, unknown: !keepMarker && all1 };   // unknown：長度不明（直播錄下來的檔案常見）
}
const uint = (b, p, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[p + i]; return v; };
const text = (b, e) => td.decode(b.subarray(e.data, e.end)).replace(/\0+$/, '');

// 一個範圍裡的子元素。超出手上資料的那一個也會給（end 可能大於 b.length），由呼叫的人決定要不要另外讀
function* kids(b, from, to) {
  let p = from;
  while (p < to && p < b.length) {
    const id = vint(b, p, true);
    if (!id) return;
    const sz = vint(b, p + id.len);
    if (!sz) return;
    const data = p + id.len + sz.len;
    const size = sz.unknown ? Infinity : sz.v;
    yield { id: id.v, at: p, data, size, end: data + size };
    if (!isFinite(size)) return;
    p = data + size;
  }
}

// 讀一個完整的元素（先讀它的頭，知道多長，再讀內容）
async function element(read, at, max) {
  const h = await read(at, 16);
  const id = vint(h, 0, true), sz = id && vint(h, id.len);
  if (!id || !sz || sz.unknown) throw fail('MKV 的結構看不懂。', 'format');
  if (sz.v > max) throw fail('這一段太大，不讀。', 'size');
  const body = await read(at + id.len + sz.len, sz.v);
  return { id: id.v, body };
}

// 軌道的壓縮方式（ContentEncodings）。只認「壓縮」；有加密的軌道讀不了
function encodingOf(b, e) {
  const out = [];
  for (const enc of kids(b, e.data, e.end)) {
    if (enc.id !== E.ContentEncoding) continue;
    const x = { scope: 1, type: 0, algo: 0, settings: null };
    for (const f of kids(b, enc.data, enc.end)) {
      if (f.id === E.ContentEncodingScope) x.scope = uint(b, f.data, f.size);
      if (f.id === E.ContentEncodingType) x.type = uint(b, f.data, f.size);
      if (f.id === E.ContentCompression) for (const g of kids(b, f.data, f.end)) {
        if (g.id === E.ContentCompAlgo) x.algo = uint(b, g.data, g.size);
        if (g.id === E.ContentCompSettings) x.settings = b.slice(g.data, g.end);
      }
    }
    out.push(x);
  }
  return out;
}
// 照軌道的壓縮方式還原一段資料。0 是 zlib（mkvmerge 預設會把文字字幕這樣壓）、3 是「標頭壓縮」（把每段都一樣的開頭拿掉）；其他的不認得
export async function unpack(data, encodings, scopeBit = 1) {
  let d = data;
  for (const x of encodings.slice().reverse()) {
    if (!(x.scope & scopeBit)) continue;
    if (x.type !== 0) throw fail('字幕軌道有加密，讀不了。', 'encrypted');
    if (x.algo === 3) { const s = x.settings || new Uint8Array(0); const n = new Uint8Array(s.length + d.length); n.set(s); n.set(d, s.length); d = n; }
    else if (x.algo === 0) d = new Uint8Array(await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    else throw fail('字幕軌道的壓縮方式不認得。', 'encoding');
  }
  return d;
}

/*
 * 讀檔頭：軌道、時間單位、索引與附件在哪裡。不是 MKV（或看不懂）回傳 null。
 * 回傳 { segStart, scale, tracks: [{ num, type, codec, name, lang, def, forced, priv, encodings }], cuesAt, attachAt }
 * scale：時間單位（奈秒）。一般是 1000000，也就是時間以毫秒記
 */
export async function readHead(read) {
  const b = await read(0, HEAD_BYTES);
  const ebml = [...kids(b, 0, 64)][0];
  if (!ebml || ebml.id !== E.EBML) return null;
  let doc = '';
  for (const f of kids(b, ebml.data, ebml.end)) if (f.id === E.DocType) doc = text(b, f);
  if (doc !== 'matroska' && doc !== 'webm') return null;
  const seg = [...kids(b, ebml.end, ebml.end + 64)][0];
  if (!seg || seg.id !== E.Segment) return null;
  const S = seg.data;   // 檔頭裡記的位置都從這裡算起
  const head = { segStart: S, scale: 1000000, tracks: [], cuesAt: null, attachAt: null, tracksAt: null };
  let tracksEl = null, tracksBuf = b;
  for (const e of kids(b, S, b.length)) {
    if (e.id === E.SeekHead && e.end <= b.length) {
      for (const s of kids(b, e.data, e.end)) {
        if (s.id !== E.Seek) continue;
        let id = 0, pos = null;
        for (const f of kids(b, s.data, s.end)) { if (f.id === E.SeekID) id = uint(b, f.data, f.size); if (f.id === E.SeekPosition) pos = uint(b, f.data, f.size); }
        if (pos === null) continue;
        if (id === E.Cues) head.cuesAt = S + pos;
        if (id === E.Attachments) head.attachAt = S + pos;
        if (id === E.Tracks) head.tracksAt = S + pos;
      }
    }
    if (e.id === E.Info && e.end <= b.length) for (const f of kids(b, e.data, e.end)) if (f.id === E.TimestampScale) head.scale = uint(b, f.data, f.size);
    if (e.id === E.Tracks) tracksEl = e;
    if (e.id === E.Attachments && head.attachAt === null) head.attachAt = e.at;
    if (e.id === E.Cues && head.cuesAt === null) head.cuesAt = e.at;
    if (e.id === E.Cluster) break;
  }
  // 軌道資訊比先讀的那一段還長（字幕的樣式很多時會這樣）：另外把它整個讀進來
  if ((!tracksEl || tracksEl.end > b.length) && (tracksEl || head.tracksAt !== null)) {
    const at = tracksEl ? tracksEl.at : head.tracksAt;
    const { id, body } = await element(read, at, 16 * 1024 * 1024);
    if (id !== E.Tracks) return head;
    tracksBuf = body; tracksEl = { data: 0, end: body.length };
  }
  if (!tracksEl) return head;
  for (const t of kids(tracksBuf, tracksEl.data, tracksEl.end)) {
    if (t.id !== E.TrackEntry) continue;
    const tr = { num: 0, type: 0, codec: '', name: '', lang: '', def: true, forced: false, enabled: true, priv: null, encodings: [] };
    let bcp = '';
    for (const f of kids(tracksBuf, t.data, t.end)) {
      if (f.id === E.TrackNumber) tr.num = uint(tracksBuf, f.data, f.size);
      if (f.id === E.TrackType) tr.type = uint(tracksBuf, f.data, f.size);
      if (f.id === E.CodecID) tr.codec = text(tracksBuf, f);
      if (f.id === E.Name) tr.name = text(tracksBuf, f);
      if (f.id === E.Language) tr.lang = text(tracksBuf, f);
      if (f.id === E.LanguageBCP47) bcp = text(tracksBuf, f);
      if (f.id === E.FlagDefault) tr.def = uint(tracksBuf, f.data, f.size) === 1;
      if (f.id === E.FlagForced) tr.forced = uint(tracksBuf, f.data, f.size) === 1;
      if (f.id === E.FlagEnabled) tr.enabled = uint(tracksBuf, f.data, f.size) === 1;
      if (f.id === E.CodecPrivate) tr.priv = tracksBuf.slice(f.data, f.end);
      if (f.id === E.ContentEncodings) tr.encodings = encodingOf(tracksBuf, f);
    }
    if (bcp) tr.lang = bcp;
    head.tracks.push(tr);
  }
  return head;
}

const plainTrack = (t) => t.type === SUBTITLE && t.enabled && t.encodings.every((x) => x.type === 0);   // 沒有加密的字幕軌道
// 能抽的文字字幕軌道
export const textTracks = (head) => (head ? head.tracks.filter((t) => plainTrack(t) && TEXT_CODECS.test(t.codec)) : []);
// 圖片字幕（藍光 PGS）軌道
export const pgsTracks = (head) => (head ? head.tracks.filter((t) => plainTrack(t) && t.codec === PGS_CODEC) : []);
// 軌道的格式：ass（文字，抽成 .ass）或 pgs（圖片）
export const formatOf = (t) => (t.codec === PGS_CODEC ? 'pgs' : 'ass');

/*
 * 讀索引：每一句字幕在檔案裡的位置。回傳 [{ track, time, dur, at }]（照時間排），at 是「Cluster 的 ID 之後」的位置
 * （索引記的是從 Cluster 內容開始算的距離，中間還隔著 Cluster 的長度欄位，長度 1 到 8 個位元組，讀的時候試出來）。
 * time、dur 是 MKV 的時間單位（head.scale 奈秒；一般就是毫秒）
 */
export async function readCues(read, head, nums) {
  if (head.cuesAt === null) return [];
  const { id, body } = await element(read, head.cuesAt, MAX_CUES);
  if (id !== E.Cues) return [];
  const want = new Set(nums);
  const out = [];
  const S = head.segStart;   // 索引裡的位置都從 Segment 的內容開始處算起
  for (const cp of kids(body, 0, body.length)) {
    if (cp.id !== E.CuePoint) continue;
    let time = 0;
    for (const f of kids(body, cp.data, cp.end)) {
      if (f.id === E.CueTime) time = uint(body, f.data, f.size);
      if (f.id !== E.CueTrackPositions) continue;
      let track = 0, cl = null, rel = null, dur = null;
      for (const g of kids(body, f.data, f.end)) {
        if (g.id === E.CueTrack) track = uint(body, g.data, g.size);
        if (g.id === E.CueClusterPosition) cl = uint(body, g.data, g.size);
        if (g.id === E.CueRelativePosition) rel = uint(body, g.data, g.size);
        if (g.id === E.CueDuration) dur = uint(body, g.data, g.size);
      }
      if (want.has(track) && cl !== null && rel !== null) out.push({ track, time, dur, at: S + cl + 4 + rel });
    }
  }
  return out.sort((a, b) => a.time - b.time || a.at - b.at);
}

/*
 * 照索引讀出一批字幕區塊的內容。回傳和 pts 一一對應的陣列：{ start, dur, raw }，讀不懂的那一句是 null。
 * 相近的位置合成一次讀取（相隔不到 gap 就併在一起；實測 48 KB 最快，加大反而慢、讀更多），每一句多讀 tail 位元組確保整段讀得到；
 * 同時最多 parallel 個讀取。size：檔案大小（最後一段不讀超過檔尾）。統計（讀了幾段、幾句、幾句讀不懂）放在 stats。
 */
export async function readBlocks(read, pts, { size = Infinity, gap = 48 * 1024, tail = 4096, parallel = 6, stats = {} } = {}) {
  const order = pts.map((p, i) => i).sort((a, b) => pts[a].at - pts[b].at);
  const spans = [];
  for (const i of order) {
    const p = pts[i], last = spans[spans.length - 1];
    if (last && p.at - last.to < gap) { last.to = Math.max(last.to, p.at + tail); last.idx.push(i); }
    else spans.push({ from: p.at, to: p.at + tail, idx: [i] });
  }
  for (const sp of spans) sp.to = Math.min(sp.to, size);
  stats.spans = (stats.spans || 0) + spans.length;
  stats.lines = (stats.lines || 0) + pts.length;
  const out = new Array(pts.length).fill(null);
  let bad = 0;
  // 在 buf 裡（buf 從檔案的 base 位置開始）找出 p 那一句：Cluster 長度欄位試 1 到 8 個位元組，找到 SimpleBlock 或 BlockGroup、而且軌道編號對得上的那一個
  async function one(buf, base, p) {
    for (const L of [8, 1, 2, 3, 4, 5, 6, 7]) {
      let b = buf, off = p.at + L - base;
      if (off < 0 || off + 4 > b.length) continue;
      if (b[off] !== E.SimpleBlock && b[off] !== E.BlockGroup) continue;
      const sz = vint(b, off + 1);
      if (!sz || sz.unknown || sz.v > 8 * 1024 * 1024) continue;
      let data = off + 1 + sz.len, end = data + sz.v;
      if (end > b.length) { b = await read(p.at + L, 1 + sz.len + sz.v); off = 0; data = 1 + sz.len; end = data + sz.v; if (end > b.length) continue; }
      let block = null, dur = p.dur;
      if (b[off] === E.SimpleBlock) block = { s: data, e: end };
      else for (const f of kids(b, data, end)) { if (f.id === E.Block) block = { s: f.data, e: f.end }; if (f.id === E.BlockDuration) dur = uint(b, f.data, f.size); }
      if (!block) continue;
      const tn = vint(b, block.s);
      if (!tn || tn.v !== p.track) continue;
      return { start: p.time, dur, raw: b.slice(block.s + tn.len + 3, block.e) };
    }
    return null;
  }
  for (let i = 0; i < spans.length; i += parallel) {
    await Promise.all(spans.slice(i, i + parallel).map(async (sp) => {
      const buf = await read(sp.from, sp.to - sp.from);
      for (const k of sp.idx) {
        const x = await one(buf, sp.from, pts[k]);
        if (x) out[k] = x; else bad++;
      }
    }));
  }
  stats.bad = (stats.bad || 0) + bad;
  return out;
}

// 時間（MKV 的單位）→ .ass 的 0:00:00.00
function clock(t, scale) {
  const cs = Math.max(0, Math.round((t * scale) / 1e7));   // 百分之一秒
  const s = Math.floor(cs / 100);
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}
// SRT 的一句（可能有 <i>、<b> 這類標記）→ .ass 的一句
const srtLine = (s) => s.replace(/\r/g, '').replace(/<\s*(\/?)\s*([ibu])\s*>/gi, (_, end, tag) => `{\\${tag.toLowerCase()}${end ? 0 : 1}}`).replace(/<[^>]*>/g, '').replace(/\n/g, '\\N');
const SRT_HEAD = '[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Noto Sans CJK TC,64,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,3,1,2,60,60,50,1\n';
const EVENTS = '\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';

/*
 * 把幾條文字字幕軌道抽成 .ass。回傳 Map(軌道編號 → .ass 文字)。
 * keep：只抽「索引裡的哪幾句」（例如播放頁先抽現在時間附近的，讓字幕馬上出現；沒給就是全部）。
 * pts：已經讀好的索引（readCues 的結果；沒給就自己讀）。其他設定見 readBlocks。
 * 讀不懂的超過一成：多半是這個檔案的結構和預期不同，寧可不給（丟出 code 'format'），也不要給一份缺一大塊的字幕。
 */
export async function extractText(read, head, nums, { keep = null, pts = null, stats = {}, ...opts } = {}) {
  const tracks = new Map(textTracks(head).filter((t) => nums.includes(t.num)).map((t) => [t.num, t]));
  let all = (pts || (await readCues(read, head, [...tracks.keys()]))).filter((p) => tracks.has(p.track));
  if (!all.length) throw fail('索引裡沒有字幕的位置。', 'noindex');
  if (keep) all = all.filter(keep);
  const got = await readBlocks(read, all, { ...opts, stats });
  const bad = got.filter((x) => !x).length;
  if (bad > all.length / 10) throw fail(`有 ${bad} 句讀不懂。`, 'format');
  const out = new Map();
  for (const [num, t] of tracks) {
    const lines = [];
    for (let i = 0; i < all.length; i++) {
      const x = got[i];
      if (!x || all[i].track !== num) continue;
      const body = td.decode(await unpack(x.raw, t.encodings, 1));
      const dur = x.dur ?? 5000000000 / head.scale;   // 沒有寫多長的（很少見）：顯示 5 秒
      const start = clock(x.start, head.scale), end = clock(x.start + dur, head.scale);
      if (t.codec === 'S_TEXT/UTF8') { lines.push({ order: x.start, line: `Dialogue: 0,${start},${end},Default,,0,0,0,,${srtLine(body)}` }); continue; }
      // ASS、SSA：MKV 裡每一句是「讀取順序, 圖層, 樣式, 名字, 左, 右, 上下, 效果, 文字」，時間另外記
      const f = body.split(',');
      if (f.length < 9) continue;
      lines.push({ order: Number(f[0]), line: `Dialogue: ${f[1]},${start},${end},${f.slice(2).join(',')}` });
    }
    lines.sort((a, b) => a.order - b.order);
    let headText;
    if (t.codec === 'S_TEXT/UTF8') headText = SRT_HEAD;
    else headText = td.decode(t.priv ? await unpack(t.priv, t.encodings, 2) : new Uint8Array(0)).replace(/\r\n/g, '\n').replace(/\s*$/, '\n');
    const hasEvents = /^\[Events\]/im.test(headText);
    out.set(num, headText + (hasEvents ? '' : EVENTS) + lines.map((x) => x.line).join('\n') + '\n');
  }
  return out;
}

/*
 * 圖片字幕（PGS）：讀出一批區塊的內容（js/pgs.js 解成圖）。pts 是 readCues 裡這條軌道的幾句（通常是現在時間附近的）。
 * 回傳和 pts 一一對應的陣列：{ time 毫秒, data }，讀不懂的那一句是 null。
 * 一般一個區塊就是一整句（一個「顯示組」）；有些檔案把一句拆成好幾個同一時間的區塊，由 js/pgs.js 依時間接起來
 */
export async function readPgs(read, head, track, pts, opts = {}) {
  const got = await readBlocks(read, pts, opts);
  return Promise.all(got.map(async (x) => (x ? { time: (x.start * head.scale) / 1e6, data: await unpack(x.raw, track.encodings, 1) } : null)));
}

const FONT_MIME = /font|truetype|opentype|sfnt/i;
const FONT_EXT = /\.(ttf|otf|ttc|woff2?)$/i;
// 讀附件裡的字型（字幕組常把用到的字型包在檔案裡）。回傳 [{ name, mime, data }]
export async function readFonts(read, head) {
  if (head.attachAt === null) return [];
  const { id, body } = await element(read, head.attachAt, MAX_FONTS);
  if (id !== E.Attachments) return [];
  const out = [];
  for (const a of kids(body, 0, body.length)) {
    if (a.id !== E.AttachedFile) continue;
    let name = '', mime = '', data = null;
    for (const f of kids(body, a.data, a.end)) {
      if (f.id === E.FileName) name = text(body, f);
      if (f.id === E.FileMimeType) mime = text(body, f);
      if (f.id === E.FileData) data = body.slice(f.data, f.end);
    }
    if (data && (FONT_MIME.test(mime) || FONT_EXT.test(name))) out.push({ name, mime, data });
  }
  return out;
}

/*
 * 一支影片「抽完的結果」：每一條文字字幕的 .ass 與字型。後台存進 R2、管理端在瀏覽器抽好交給後台，都是這個樣子。
 * 只抽索引裡查得到位置的文字字幕（查不到的那條要整支讀完才拿得到）。
 * 回傳 { texts: Map(軌道編號 → .ass), fonts: [{ name, mime, data }], tracks: [抽了的軌道的說明], all: [全部字幕軌道的說明，含 indexed], lines }
 */
export async function extractAll(read, head, { size = Infinity, stats = {} } = {}) {
  const tt = textTracks(head), pg = pgsTracks(head);
  if (!tt.length) throw fail('這支影片沒有文字字幕。', 'none');
  const pts = await readCues(read, head, [...tt, ...pg].map((t) => t.num));
  const has = new Set(pts.map((p) => p.track));
  const use = tt.filter((t) => has.has(t.num));
  if (!use.length) throw fail('索引裡沒有字幕的位置。', 'noindex');
  const texts = await extractText(read, head, use.map((t) => t.num), { pts, size, stats });
  const fonts = await readFonts(read, head).catch((e) => { if (unreadable(e)) return []; throw e; });
  return { texts, fonts, tracks: use.map(describe), all: [...tt, ...pg].map((t) => ({ ...describe(t), indexed: has.has(t.num) })), lines: stats.lines || 0 };
}
// 軌道的說明（不含內容）：後台用它決定選單上的名字（backend/mkvsubs.js 的 labelOf）
export const describe = (t) => ({ num: t.num, codec: t.codec, lang: t.lang, name: t.name, def: t.def, forced: t.forced, format: formatOf(t) });

/*
 * 讀網址的 read：用 Range 只要需要的那一段。
 *   size      檔案大小（知道的話，最後一段不要超過檔尾：PikPak 對超出檔尾的請求回 416）
 *   timeout   一段最多等多久（毫秒）
 *   retries   一段讀不到（逾時、斷線、伺服器暫時出錯）再試幾次：PikPak 偶爾有一段卡住，不要因為一段就整支失敗
 *   init      其他 fetch 設定（例如 credentials）
 *   signal    整件事的期限（例如整支最多讀 90 秒）：到了就不再讀、也不再試
 * 伺服器不理會範圍、整個給的時候（不該發生），自己切。
 */
export function rangeReader(url, { size = Infinity, timeout = 15000, retries = 2, init = {}, fetcher = fetch, stats = {}, signal = null } = {}) {
  return async (from, len) => {
    const end = Math.min(from + len, size) - 1;
    if (end < from) return new Uint8Array(0);
    let last = null;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (signal && signal.aborted) throw signal.reason || new Error('超過期限');
      if (attempt) await new Promise((r) => setTimeout(r, 300 * attempt));
      try {
        const each = AbortSignal.timeout(timeout);
        const r = await fetcher(url, { ...init, headers: { ...(init.headers || {}), Range: `bytes=${from}-${end}` }, signal: signal ? AbortSignal.any([signal, each]) : each });
        if (r.status === 206 || r.status === 200) {
          const b = new Uint8Array(await r.arrayBuffer());
          stats.reads = (stats.reads || 0) + 1; stats.bytes = (stats.bytes || 0) + b.length;
          return r.status === 200 ? b.subarray(from, end + 1) : b;
        }
        await r.body?.cancel().catch(() => {});
        last = Object.assign(new Error('讀取失敗：' + r.status), { status: r.status });
        if (r.status < 500 && r.status !== 429) break;   // 明確拒絕（找不到、沒有權限）：再試也一樣
      } catch (e) { last = e; if (signal && signal.aborted) break; }
    }
    throw last;
  };
}

// 讀這台電腦上的檔案（瀏覽器的 File、Blob）的 read
export const blobReader = (blob) => async (from, len) => new Uint8Array(await blob.slice(from, Math.min(from + len, blob.size)).arrayBuffer());
