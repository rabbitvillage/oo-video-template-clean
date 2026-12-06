// 在這台電腦上開「R2 儲存桶」：用 miniflare（Cloudflare 官方的本機執行環境，和正式站是同一個引擎）裡的 R2 模擬。
// 給開發伺服器（tools/dev.mjs）與 R2 的檢查（tests/r2-api.mjs）用。規則和正式的 R2 一樣（例如分段上傳時除了最後一段每段至少 5 MB）。
// 檔案存在指定的資料夾（開發伺服器是專案裡的 .local/r2），只在這台電腦，和 Cloudflare 上的儲存桶無關。
//
// miniflare 是 cf 工具帶進來的（node_modules/miniflare）；設定的寫法和 tools/chat-local.mjs 一樣，用它自己提供的轉換工具。
import { mkdirSync } from 'node:fs';

// 馬上開：回傳 { bucket, close }。bucket 的用法和 Cloudflare 上的 env.MEDIA 相同；用完要 await close()
export async function openBucket(dir) {
  const { Miniflare, convertV4MiniflareOptions } = await import('miniflare');   // 用到才載入：載入它要花一點時間
  mkdirSync(dir, { recursive: true });
  const options = convertV4MiniflareOptions({
    modules: true, script: 'export default { fetch() { return new Response(null, { status: 404 }); } }',
    compatibilityDate: '2026-10-06',   // 和 cloudflare.config.ts 相同
    r2Buckets: ['MEDIA'], r2Persist: dir,
  });
  options.logRequests = false;
  const mf = new Miniflare(options);
  await mf.ready;
  return { bucket: await mf.getR2Bucket('MEDIA'), close: () => mf.dispose() };
}

// 要用到才開：開發伺服器大部分時候碰不到 R2，不用每次啟動都多開一個執行環境。
// 回傳 { bucket, close }；bucket 的每個功能都是「先確定開好了再做」
export function lazyBucket(dir) {
  let opened = null;
  const real = () => (opened ||= openBucket(dir));
  const call = (name) => async (...args) => (await real()).bucket[name](...args);
  const bucket = {};
  for (const name of ['list', 'head', 'get', 'put', 'delete', 'createMultipartUpload', 'resumeMultipartUpload']) bucket[name] = call(name);
  return { bucket, close: async () => { if (opened) await (await opened).close(); } };
}
