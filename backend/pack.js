/*
 * 大段文字壓縮後再存進資料庫的一格（FR-057）
 * ------------------------------------------------------------
 * PikPak 的掃描結果（meta 的 scan）與 R2 的同步結果（meta 的 r2_scan）是一整份 JSON，影片越多越大：
 * 2026-11-23 這台電腦 459 支影片時約 278 KB。以前超過 600 KB（scan）或 1.5 MB（r2_scan）就存不進去，
 * scan 存不進去時每一台後台各自重新掃描，網站與管理端都會變慢。
 * 現在先用 gzip 壓縮、再寫成文字（base64）存；這種 JSON 重複的字很多，大約只剩十分之一。
 *
 * 存的格式：「gz1:」開頭＋壓縮後的 base64。讀的時候不是這個開頭的，就是以前沒壓縮的 JSON，照原樣用（上架後舊的那一份照樣讀得懂）。
 * Cloudflare 與這台電腦的 Node 都有 CompressionStream，不用另外裝東西。
 */
const MARK = 'gz1:';
export const PACK_LIMIT = 1800000;   // 壓縮後超過這個長度就不存（D1 一格最多 2 MB，留一點餘裕）

async function through(bytes, stream) {
  const out = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}
// base64：一次轉一小段，避免很長的字串一次丟給 String.fromCharCode 時超過參數上限
function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(text) {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

// 文字 → 要存的那一段（壓縮過）
export async function pack(text) {
  return MARK + toB64(await through(new TextEncoder().encode(text), new CompressionStream('gzip')));
}
// 存著的那一段 → 原本的文字。以前沒壓縮的照原樣回傳；null 回傳 null
export async function unpack(raw) {
  if (raw == null) return null;
  if (!raw.startsWith(MARK)) return raw;
  return new TextDecoder().decode(await through(fromB64(raw.slice(MARK.length)), new DecompressionStream('gzip')));
}
