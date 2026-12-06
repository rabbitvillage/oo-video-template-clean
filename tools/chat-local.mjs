// 在這台電腦上開「聊天室」：用 miniflare（Cloudflare 官方的本機執行環境，和正式站是同一個引擎）跑 backend/chat-room.js。
// 給開發伺服器（tools/dev.mjs）與聊天室的檢查（tests/chat-api.mjs）用。資料只在記憶體裡，關掉就沒有了。
//
// miniflare 是 cf 工具帶進來的（node_modules/miniflare），這個版本的設定寫法是新的；
// 這裡用它自己提供的轉換工具，從舊的寫法轉過去，再把聊天室的程式補進要載入的檔案清單。
// 入口是 tests/chat-worker.mjs：它只把連線交給那一間聊天室，身分由呼叫的人放在標頭裡。
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));

// d1：要不要另外給聊天室一個資料庫（檢查「被停用的會員不能發言」時用；開發伺服器不用，它的會員資料不在這種資料庫裡）
// 回傳 { mf, url }：mf 是 miniflare 本身（用完要 await mf.dispose()），url 是它在這台電腦上的網址
export async function startChat({ d1 = false } = {}) {
  const options = convertV4MiniflareOptions({
    modules: true, modulesRoot: root, scriptPath: join(root, 'tests/chat-worker.mjs'),
    compatibilityDate: '2026-10-06',   // 和 cloudflare.config.ts 相同
    durableObjects: { CHAT: { className: 'ChatRoom', useSQLite: true } },
    ...(d1 ? { d1Databases: { DB: 'chat-test' } } : {}),
  });
  options.logRequests = false;
  options.workers[0].config.manifest.modules['backend/chat-room.js'] = { type: 'esm', contents: readFileSync(join(root, 'backend/chat-room.js'), 'utf8') };
  const mf = new Miniflare(options);
  const url = await mf.ready;
  return { mf, url };
}
