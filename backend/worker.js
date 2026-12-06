/*
 * 正式網站用的後台入口（跑在 Cloudflare 上）
 * PikPak 帳密（pikpak-auth.js）與管理員密碼的雜湊值（admin-auth.js）：平常是空白，上架時由 tools/deploy.sh 從鑰匙圈暫時寫入。
 */
import { makeWorker } from './worker-core.js';
import AUTH from './pikpak-auth.js';
import ADMIN from './admin-auth.js';

// 聊天室（一場直播一間）：Cloudflare 要從入口檔案看得到這個類別，才會替它開「可以保持連線的小型後台」。設定在 cloudflare.config.ts
export { ChatRoom } from './chat-room.js';

export default makeWorker(AUTH, ADMIN);
