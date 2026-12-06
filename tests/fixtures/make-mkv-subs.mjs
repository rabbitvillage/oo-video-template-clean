// 做 MKV 內建字幕檢查（tests/mkv-subs-api.mjs、tests/subs-ui.mjs）用的測試影片，放在指定的資料夾。要先裝 ffmpeg。
// 用法：node tests/fixtures/make-mkv-subs.mjs <資料夾>
// 做出來的：
//   with-subs.mkv    20 秒的測試畫面＋兩條 ASS 字幕（繁、簡，各 40 句，含特效）＋一個字型附件（網站自己的 default.woff2）
//   srt.mkv          同樣的畫面＋一條 SRT 字幕（MKV 裡的 S_TEXT/UTF8）
//   no-subs.mkv      只有畫面
//   evil-mime.mkv    一條 ASS 字幕（軌道名稱只有 cht，沒有字幕組）＋一個謊稱是網頁（text/html）的字型附件
//   pgs.mkv          同樣的畫面＋一條 PGS 圖片字幕（日文）：三句，每句是一塊不同顏色的方塊（方塊的位置、顏色見下面的 PGS_CUES）
//   both.mkv         一條 ASS（繁）＋一條 PGS（英文）
//   cht.ass、chs.ass  放進去之前的字幕原稿（比對抽出來的內容用）；pgs.sup 放進去之前的 PGS
// 原本影視站的 FR-054 做了前四支；pgs.mkv、both.mkv 是母版-FR-008 加的
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// PGS 的三句：第幾秒出現、第幾秒消失、方塊的位置與大小（畫面 1920×1080 的座標）、顏色（RGB）
export const PGS_CUES = [
  { from: 1, to: 4, x: 760, y: 900, w: 400, h: 80, rgb: [255, 255, 255] },
  { from: 6, to: 9, x: 200, y: 100, w: 300, h: 60, rgb: [255, 220, 0] },
  { from: 12, to: 16, x: 1200, y: 880, w: 500, h: 100, rgb: [0, 200, 255] },
];

/* ---------- 最小的 PGS（藍光字幕）寫法：每一句兩組（出現、消失），每組是幾個「段」 ----------
   .sup 檔的每一段：'PG'、顯示時間（4 bytes，90 kHz）、解碼時間（4）、種類（1）、長度（2）、內容。
   種類：0x16 畫面組成（PCS）、0x17 視窗（WDS）、0x14 調色盤（PDS）、0x15 圖（ODS，壓縮過的點陣）、0x80 結束 */
const u16 = (n) => [(n >> 8) & 255, n & 255];
const u24 = (n) => [(n >> 16) & 255, (n >> 8) & 255, n & 255];
const u32 = (n) => [(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
function segment(pts, type, body) { return [0x50, 0x47, ...u32(pts), ...u32(0), type, ...u16(body.length), ...body]; }
// RGB → 調色盤用的 YCbCr（BT.709，藍光 1080p 用這一套）
function ycc([r, g, b]) {
  const y = 16 + 0.1826 * r + 0.6142 * g + 0.0620 * b, cb = 128 - 0.1006 * r - 0.3386 * g + 0.4392 * b, cr = 128 + 0.4392 * r - 0.3989 * g - 0.0403 * b;
  return [y, cr, cb].map((v) => Math.max(0, Math.min(255, Math.round(v))));
}
// 一整塊同一個顏色（調色盤第 1 色）的點陣，用 PGS 的壓縮寫法：每一行「w 個第 1 色」，再換行
function rle(w, h) {
  const out = [];
  for (let row = 0; row < h; row++) {
    if (w < 64) out.push(0x00, 0x80 | w, 1); else out.push(0x00, 0xC0 | (w >> 8), w & 255, 1);
    out.push(0x00, 0x00);
  }
  return out;
}
export function makeSup(cues = PGS_CUES) {
  const bytes = [];
  cues.forEach((c, i) => {
    const on = c.from * 90000, off = c.to * 90000;
    // 出現：畫面組成（一個圖，放在 x, y）、視窗、調色盤、圖、結束
    bytes.push(...segment(on, 0x16, [...u16(1920), ...u16(1080), 0x10, ...u16(i * 2), 0x80, 0x00, 0x00, 1, ...u16(0), 0, 0x00, ...u16(c.x), ...u16(c.y)]));
    bytes.push(...segment(on, 0x17, [1, 0, ...u16(c.x), ...u16(c.y), ...u16(c.w), ...u16(c.h)]));
    bytes.push(...segment(on, 0x14, [0, 0, 1, ...ycc(c.rgb), 255]));
    const data = rle(c.w, c.h);
    bytes.push(...segment(on, 0x15, [...u16(0), 0, 0xC0, ...u24(data.length + 4), ...u16(c.w), ...u16(c.h), ...data]));
    bytes.push(...segment(on, 0x80, []));
    // 消失：沒有任何圖的畫面組成、視窗、結束
    bytes.push(...segment(off, 0x16, [...u16(1920), ...u16(1080), 0x10, ...u16(i * 2 + 1), 0x00, 0x00, 0x00, 0]));
    bytes.push(...segment(off, 0x17, [1, 0, ...u16(c.x), ...u16(c.y), ...u16(c.w), ...u16(c.h)]));
    bytes.push(...segment(off, 0x80, []));
  });
  return new Uint8Array(bytes);
}

if (import.meta.url === new URL(process.argv[1], 'file:').href || fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const out = resolve(process.argv[2] || '.');
  mkdirSync(out, { recursive: true });
  const font = fileURLToPath(new URL('../../site/vendor/jassub/default.woff2', import.meta.url));
  const head = (title) => `[Script Info]\nTitle: ${title}\nScriptType: v4.00+\nPlayResX: 640\nPlayResY: 360\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Liberation Sans,28,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,20,1\nStyle: Top,Liberation Sans,22,&H0000E0FF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,8,20,20,20,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
  const t = (s) => `0:00:${String(Math.floor(s)).padStart(2, '0')}.${String(Math.round((s % 1) * 100)).padStart(2, '0')}`;
  const lines = (word) => Array.from({ length: 40 }, (_, i) => {
    const s = i * 0.5;
    return i % 5 === 0
      ? `Dialogue: 1,${t(s)},${t(s + 0.9)},Top,,0,0,0,,{\\an8\\fad(100,100)}${word} 上方 ${i}`
      : `Dialogue: 0,${t(s)},${t(s + 0.45)},Default,,0,0,0,,${word}第 ${i} 句，逗號,也要對`;
  }).join('\n') + '\n';
  writeFileSync(join(out, 'cht.ass'), head('繁體測試') + lines('這是繁體'));
  writeFileSync(join(out, 'chs.ass'), head('简体测试') + lines('这是简体'));
  writeFileSync(join(out, 'sub.srt'), '1\n00:00:01,000 --> 00:00:03,000\n<i>斜體</i>的一句\n\n2\n00:00:05,000 --> 00:00:07,500\n第二句\n換行\n');
  writeFileSync(join(out, 'pgs.sup'), makeSup());

  const ff = (args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  const video = ['-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=10:duration=20'];
  const x264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '20', '-pix_fmt', 'yuv420p'];
  ff([...video, '-i', join(out, 'cht.ass'), '-i', join(out, 'chs.ass'),
    '-map', '0:v', '-map', '1', '-map', '2', ...x264, '-c:s', 'copy',
    '-metadata:s:s:0', 'language=chi', '-metadata:s:s:0', 'title=cht[測試字幕組]',
    '-metadata:s:s:1', 'language=chi', '-metadata:s:s:1', 'title=chs[測試字幕組]',
    '-attach', font, '-metadata:s:t', 'mimetype=font/woff2', '-metadata:s:t', 'filename=LiberationSans.woff2',
    join(out, 'with-subs.mkv')]);
  ff([...video, '-i', join(out, 'sub.srt'), '-map', '0:v', '-map', '1', ...x264, '-c:s', 'srt',
    '-metadata:s:s:0', 'language=eng', join(out, 'srt.mkv')]);
  ff([...video, ...x264, join(out, 'no-subs.mkv')]);
  // 附件謊稱自己是網頁（text/html）：後台送出時一定要當成字型，不能讓瀏覽器把它當網頁打開
  ff([...video, '-i', join(out, 'cht.ass'), '-map', '0:v', '-map', '1', ...x264, '-c:s', 'copy',
    '-metadata:s:s:0', 'title=cht', '-attach', font, '-metadata:s:t', 'mimetype=text/html', '-metadata:s:t', 'filename=evil.ttf',
    join(out, 'evil-mime.mkv')]);
  // -copyts：保留 .sup 原本的時間（不加的話 ffmpeg 會把每個輸入都從 0 開始算，字幕整體早 1 秒）
  ff(['-copyts', ...video, '-i', join(out, 'pgs.sup'), '-map', '0:v', '-map', '1', ...x264, '-c:s', 'copy',
    '-metadata:s:s:0', 'language=jpn', join(out, 'pgs.mkv')]);
  ff(['-copyts', ...video, '-i', join(out, 'cht.ass'), '-i', join(out, 'pgs.sup'), '-map', '0:v', '-map', '1', '-map', '2', ...x264, '-c:s', 'copy',
    '-metadata:s:s:0', 'language=chi', '-metadata:s:s:0', 'title=cht[測試字幕組]', '-metadata:s:s:1', 'language=eng',
    join(out, 'both.mkv')]);
  console.log('測試影片做好了：' + out);
}
