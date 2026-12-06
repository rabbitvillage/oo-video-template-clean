/*
 * 圖片字幕（藍光的 PGS）的播放（母版-FR-008）
 * ------------------------------------------------------------
 * PGS 的每一句是一張圖。一條字幕可以有上百 MB（Fate Zero 一集一條 122 MB），所以不整條讀下來：
 * 照 MKV 的索引只讀「現在時間附近」的那幾句（前幾句、後面約 30 句），播到快沒有時再往後讀；拖進度就從新的位置讀。
 * 讀檔用 js/mkv.js（和後台共用的那一份）；影片檔是 PikPak 的話，直接向 PikPak 的臨時網址讀（和播放影片同一條路）。
 *
 * 一句（一個「顯示組」）是幾個段：畫面組成（PCS，這一句要放哪幾張圖、放在哪裡）、視窗（WDS）、調色盤（PDS）、圖（ODS，壓縮過的點陣）、結束。
 * 同一段落（epoch）裡後面的句子可以沿用前面的圖與調色盤（例如只換調色盤做淡入淡出），所以從最近的「完整的一句」開始依序解。
 * 顏色是 YCbCr：高畫質（高度大於 576）用 BT.709、標準畫質用 BT.601 換成 RGB。
 *
 * 畫在影片上面的一層畫布：大小跟著 <video>，圖照影片實際畫面的位置與比例縮放（左右或上下有黑邊時也對得上）。
 * 規格參考：https://blog.thescorpius.com/index.php/2017/07/15/presentation-graphic-stream-sup-files-bluray-subtitle-format/
 */
import { readHead, pgsTracks, readCues, readPgs, rangeReader } from './mkv.js';

const AHEAD = 30, BEHIND = 4;   // 一次讀現在這一句的前 4 句、後 30 句

// 一個顯示組的內容 → 段的清單
function segments(data) {
  const out = [];
  let p = 0;
  while (p + 3 <= data.length) {
    const type = data[p], size = (data[p + 1] << 8) | data[p + 2];
    out.push({ type, body: data.subarray(p + 3, p + 3 + size) });
    p += 3 + size;
  }
  return out;
}
const u16 = (b, p) => (b[p] << 8) | b[p + 1];

// 調色盤：YCbCr＋透明度 → RGBA（打包成一個 32 位元的數，小端序，和 ImageData 的記憶體排法相同）
function rgba(y, cr, cb, a, hd) {
  const Y = 1.164 * (y - 16), Cr = cr - 128, Cb = cb - 128;
  const [r, g, b] = hd ? [Y + 1.793 * Cr, Y - 0.213 * Cb - 0.533 * Cr, Y + 2.112 * Cb] : [Y + 1.596 * Cr, Y - 0.392 * Cb - 0.813 * Cr, Y + 2.017 * Cb];
  const c = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return ((a << 24) | (c(b) << 16) | (c(g) << 8) | c(r)) >>> 0;
}

// 解開壓縮過的點陣（每一行：一般的點直接寫顏色編號；0 開頭的是「連續幾個同色」或「這一行結束」）
function unpackImage(rle, w, h, pal) {
  const out = new Uint32Array(w * h);
  let x = 0, y = 0, p = 0;
  while (p < rle.length && y < h) {
    let b = rle[p++];
    if (b !== 0) { if (x < w) out[y * w + x] = pal[b]; x++; continue; }
    b = rle[p++];
    if (b === 0) { x = 0; y++; continue; }
    let len, color = 0;
    const flag = b & 0xc0;
    if (flag === 0x00) len = b & 0x3f;
    else if (flag === 0x40) len = ((b & 0x3f) << 8) | rle[p++];
    else if (flag === 0x80) { len = b & 0x3f; color = rle[p++]; }
    else { len = ((b & 0x3f) << 8) | rle[p++]; color = rle[p++]; }
    const c = pal[color], end = Math.min(x + len, w);
    if (c) for (let i = x; i < end; i++) out[y * w + i] = c;
    x += len;
  }
  return new ImageData(new Uint8ClampedArray(out.buffer), w, h);
}

/*
 * 解一個顯示組。state：這個段落到目前為止的圖與調色盤（依序解，跨句沿用）。
 * 回傳 { w, h, items: [{ image, x, y }] }（沒有任何圖就是要清掉畫面）
 */
function decodeSet(data, state) {
  const segs = segments(data);
  const pcsSeg = segs.find((s) => s.type === 0x16);
  if (!pcsSeg) return null;
  const b = pcsSeg.body;
  const pcs = { w: u16(b, 0), h: u16(b, 2), state: b[7], paletteId: b[9], objects: [] };
  let p = 11;
  for (let i = 0; i < b[10]; i++) {
    const o = { id: u16(b, p), x: u16(b, p + 4), y: u16(b, p + 6), crop: null };
    const cropped = b[p + 3] & 0x40;
    p += 8;
    if (cropped) { o.crop = { x: u16(b, p), y: u16(b, p + 2), w: u16(b, p + 4), h: u16(b, p + 6) }; p += 8; }
    pcs.objects.push(o);
  }
  if (pcs.state & 0x80) { state.palettes.clear(); state.objects.clear(); }   // 新的段落：之前的圖與調色盤都不算了
  const hd = pcs.h > 576;
  for (const s of segs) {
    const d = s.body;
    if (s.type === 0x14) {
      const id = d[0];
      const pal = state.palettes.get(id) || new Uint32Array(256);
      for (let q = 2; q + 5 <= d.length; q += 5) pal[d[q]] = rgba(d[q + 1], d[q + 2], d[q + 3], d[q + 4], hd);
      state.palettes.set(id, pal);
    } else if (s.type === 0x15) {
      const id = u16(d, 0), seq = d[3];
      if (seq & 0x80) state.objects.set(id, { w: u16(d, 7), h: u16(d, 9), parts: [d.subarray(11)] });   // 第一段：帶著寬高
      else { const o = state.objects.get(id); if (o) o.parts.push(d.subarray(4)); }
    }
  }
  const pal = state.palettes.get(pcs.paletteId) || new Uint32Array(256);
  const items = [];
  for (const o of pcs.objects) {
    const obj = state.objects.get(o.id);
    if (!obj || !obj.w || !obj.h) continue;
    const rle = obj.parts.length === 1 ? obj.parts[0] : (() => { const n = new Uint8Array(obj.parts.reduce((a, x) => a + x.length, 0)); let q = 0; for (const x of obj.parts) { n.set(x, q); q += x.length; } return n; })();
    let image = unpackImage(rle, obj.w, obj.h, pal);
    let x = o.x, y = o.y;
    if (o.crop) {   // 只放圖的一部分
      const c = document.createElement('canvas'); c.width = obj.w; c.height = obj.h;
      c.getContext('2d').putImageData(image, 0, 0);
      image = c.getContext('2d').getImageData(o.crop.x, o.crop.y, Math.min(o.crop.w, obj.w - o.crop.x), Math.min(o.crop.h, obj.h - o.crop.y));
    }
    items.push({ image, x, y });
  }
  return { w: pcs.w, h: pcs.h, items, full: !!(pcs.state & 0xc0) };
}

/*
 * 開始播一條圖片字幕。opts：{ video, canvas, media 影片的網址, bytes 影片檔大小, track 軌道編號, onReady(), onFail(錯誤) }
 * 回傳 { destroy() }
 */
export function startPgs({ video, canvas, media, bytes, track, onReady = () => {}, onFail = () => {} }) {
  let dead = false, head = null, tr = null, read = null, shown = -2, raf = 0, ready = false, pause = 0;
  // groups：每一句（顯示組）一筆 { ms 開始時間（毫秒）, pts 它的區塊（通常一個）}，照時間排。sets 和它一一對應：{ data, full }（讀到才有）
  let groups = null;
  const sets = [];
  const loading = new Set();
  const cache = new Map();   // 第幾句 → 解好的圖（ImageBitmap）；只留最近的
  const ctx = canvas.getContext('2d');

  // 畫布跟著 <video> 的位置與大小；回傳影片實際畫面在畫布裡的範圍
  function fit() {
    const w = video.clientWidth, h = video.clientHeight, dpr = window.devicePixelRatio || 1;
    Object.assign(canvas.style, { left: video.offsetLeft + 'px', top: video.offsetTop + 'px', width: w + 'px', height: h + 'px' });
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); shown = -2; }
    const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
    const s = Math.min(w / vw, h / vh);
    return { x: ((w - vw * s) / 2) * dpr, y: ((h - vh * s) / 2) * dpr, w: vw * s * dpr, h: vh * s * dpr };
  }

  // 從最近的「完整的一句」開始依序解到第 i 句（中間的要都讀到了才行）。回傳解好的結果，還不能解回傳 null
  function decodeAt(i) {
    // 沒有任何圖的一句（清掉畫面）：不用前面的資料
    const own = sets[i] && sets[i].data && segments(sets[i].data).find((s) => s.type === 0x16);
    if (own && own.body[10] === 0) return { w: u16(own.body, 0), h: u16(own.body, 2), items: [] };
    let k = i;
    while (k >= 0 && sets[k] && sets[k].data && !(sets[k].full ??= ((segments(sets[k].data).find((s) => s.type === 0x16)?.body[7] ?? 0) & 0xc0) !== 0)) k--;
    if (k < 0 || !sets[k] || !sets[k].data) return null;
    const state = { palettes: new Map(), objects: new Map() };
    let out = null;
    for (let j = k; j <= i; j++) { if (!sets[j] || !sets[j].data) return null; out = decodeSet(sets[j].data, state); }
    return out;
  }
  async function bitmapOf(i) {
    if (cache.has(i)) return cache.get(i);
    const d = decodeAt(i);
    if (!d) return null;
    const out = { w: d.w, h: d.h, items: await Promise.all(d.items.map(async (it) => ({ x: it.x, y: it.y, bmp: await createImageBitmap(it.image) }))) };
    cache.set(i, out);
    if (cache.size > 24) { const old = cache.keys().next().value; cache.get(old).items.forEach((x) => x.bmp.close && x.bmp.close()); cache.delete(old); }
    return out;
  }

  // 現在這個時間是第幾句（最後一個「開始時間 ≤ 現在」的）；還沒到第一句是 -1
  function indexAt(ms) {
    let lo = 0, hi = groups.length - 1, at = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (groups[mid].ms <= ms) { at = mid; lo = mid + 1; } else hi = mid - 1; }
    return at;
  }
  // 讀第 from 到 to 句裡還沒讀的。讀不到時停 3 秒再試（不要每一格都重讀）
  async function fetchRange(from, to) {
    from = Math.max(0, from); to = Math.min(groups.length - 1, to);
    const want = [];
    for (let i = from; i <= to; i++) if (!sets[i] && !loading.has(i)) want.push(i);
    if (!want.length || Date.now() < pause) return;
    want.forEach((i) => loading.add(i));
    try {
      const flat = want.flatMap((i) => groups[i].pts);
      const got = await readPgs(read, head, tr, flat, { size: bytes || Infinity });
      let k = 0;
      for (const i of want) {
        const parts = groups[i].pts.map(() => got[k++]).filter(Boolean).map((g) => g.data);
        const n = parts.reduce((a, x) => a + x.length, 0), data = new Uint8Array(n);
        let q = 0;
        for (const x of parts) { data.set(x, q); q += x.length; }
        sets[i] = { data: n ? data : null };
      }
    } catch (e) { pause = Date.now() + 3000; throw e; }
    finally { want.forEach((i) => loading.delete(i)); }
  }

  let drawing = false;
  async function draw() {
    if (dead || !groups || drawing) return;
    drawing = true;
    try {
      const ms = video.currentTime * 1000, i = indexAt(ms);
      // 往前讀：後面 AHEAD 句裡有還沒讀的，就先讀起來（不等畫完）
      let missing = false;
      for (let k = Math.max(0, i); k < Math.min(groups.length, i + AHEAD); k++) if (!sets[k] && !loading.has(k)) { missing = true; break; }
      if (i >= 0 && !sets[i] && !loading.has(i)) missing = true;
      if (missing) fetchRange(i - BEHIND, i + AHEAD).then(() => { shown = -2; tick(); }).catch(onError);
      if (i === shown) return;
      const box = fit();
      if (i < 0) { ctx.clearRect(0, 0, canvas.width, canvas.height); shown = i; return; }
      const bm = await bitmapOf(i);
      if (!bm) return;   // 還沒讀到：讀到時會再畫
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const sx = box.w / bm.w, sy = box.h / bm.h;
      for (const it of bm.items) ctx.drawImage(it.bmp, box.x + it.x * sx, box.y + it.y * sy, it.bmp.width * sx, it.bmp.height * sy);
      shown = i;
      if (!ready) { ready = true; onReady(); }
    } finally { drawing = false; }
  }
  let failedOnce = false;
  function onError(e) { if (!dead && !ready && !failedOnce) { failedOnce = true; onFail(e); } }
  // 跟著影片的每一格畫（支援 requestVideoFrameCallback 的瀏覽器）；不支援的用畫面更新的時機
  function tick() {
    if (dead) return;
    draw().catch(onError);
  }
  function loop() {
    if (dead) return;
    tick();
    raf = video.requestVideoFrameCallback ? video.requestVideoFrameCallback(loop) : requestAnimationFrame(loop);
  }
  const onSeek = () => { shown = -2; tick(); };
  const ro = new ResizeObserver(() => { shown = -2; tick(); });

  (async () => {
    read = rangeReader(await (async () => {
      const r = await fetch(media, { headers: { Range: 'bytes=0-0' }, credentials: 'same-origin' });
      await r.body?.cancel().catch(() => {});
      if (!r.ok) throw Object.assign(new Error('影片檔讀不到（' + r.status + '）'), { status: r.status });
      return r.url || new URL(media, location.href).href;
    })(), { size: bytes || Infinity, timeout: 15000, retries: 2 });
    head = await readHead(read);
    tr = head && pgsTracks(head).find((t) => t.num === track);
    if (!tr) throw new Error('影片裡找不到這條字幕');
    const unit = head.scale / 1e6;   // 一個時間單位是幾毫秒
    const pts = await readCues(read, head, [tr.num]);
    if (!pts.length) throw new Error('索引裡沒有這條字幕的位置');
    // 同一個時間的區塊是同一句（有些檔案把一句拆成好幾個區塊）
    groups = [];
    for (const p of pts) {
      const last = groups[groups.length - 1];
      if (last && last.pts[0].time === p.time) last.pts.push(p); else groups.push({ ms: p.time * unit, pts: [p] });
    }
    if (dead) return;
    const i = indexAt(video.currentTime * 1000);
    await fetchRange(i - BEHIND, i + AHEAD);
    if (dead) return;
    // 一開始在第一句之前：畫面上沒有字幕也算準備好了
    if (indexAt(video.currentTime * 1000) < 0 && !ready) { ready = true; onReady(); }
    video.addEventListener('seeked', onSeek);
    ro.observe(video);
    loop();
  })().catch(onError);

  return {
    destroy() {
      dead = true;
      if (raf) { if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(raf); cancelAnimationFrame(raf); }
      video.removeEventListener('seeked', onSeek);
      ro.disconnect();
      cache.forEach((x) => x.items.forEach((y) => y.bmp.close && y.bmp.close()));
      cache.clear();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    },
  };
}
