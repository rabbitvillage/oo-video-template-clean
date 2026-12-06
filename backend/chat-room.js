/*
 * 聊天室：一場直播一間（Cloudflare Durable Objects『可以保持連線的小型後台』）
 * ------------------------------------------------------------
 * 只跑在 Cloudflare 的執行環境裡（這台電腦開發與檢查時，由 miniflare 用同一個執行環境跑，見 tools/dev.mjs、tests/chat-api.mjs）。
 * 外面連不到它：一律先經過後台的入口（backend/worker-core.js 的 /api/chat/直播代號），
 * 入口用會員的登入狀態查出「這個人是誰、能不能發言」，放在標頭裡交進來。所以這裡相信標頭的內容。
 *
 * 連線是 WebSocket『瀏覽器和後台之間一直開著的連線』，用「休眠」的做法：沒有人說話時聊天室會休眠、不計費，連線照樣留著。
 * 休眠之後記憶體裡的東西會不見，所以：每條連線自己的資料放在連線的附件上（serializeAttachment），訊息放在聊天室自己的資料庫裡。
 *
 * 訊息的格式（都是一行 JSON 文字）：
 *   瀏覽器 → 聊天室   { t: 'say', text }      發言
 *                     { t: 'del', id }        刪除一則（只有管理員可以）
 *                     ping                    瀏覽器每隔一陣子送一次，聊天室不用醒來就會回 pong，讓連線不被中途的設備切掉
 *   聊天室 → 瀏覽器   { t: 'hello', you, list, n } 剛連上：你是誰、能不能發言、最近的訊息，以及聊天室裡現在有幾個人
 *                     { t: 'n', n }               有人進來或離開：現在有幾個人
 *                     { t: 'msg', m }             有人發言。m = { id, at, name, role, text }
 *                     { t: 'del', id }            有一則被刪掉了
 *                     { t: 'err', why }           你剛才那一則沒有送出：fast 太快、long 太長、empty 空的、guest 還沒登入、gone 帳號不能用了
 * role：host 主播、admin 管理員、member 會員、guest 訪客（只能看）。
 *
 * 規則（使用者 2026-11-17 同意的方案）：一則最多 200 個字；同一個人兩則之間至少隔 2 秒；保留最近 200 則；
 * 換了一場直播（session 不同）就把上一場的內容清掉；最後一個人離開一小時後也清掉。
 */
import { DurableObject } from 'cloudflare:workers';

const KEEP = 200, MAX_LEN = 200, GAP_MS = 2000, IDLE_MS = 60 * 60 * 1000;

export class ChatRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec('CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, uid TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL)');
      this.sql.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // 最近的訊息，舊的在前。不含會員代號（瀏覽器用不到）
  recent() {
    return this.sql.exec('SELECT id, at, name, role, text FROM messages ORDER BY id DESC LIMIT ?', KEEP).toArray().reverse();
  }

  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('要用 WebSocket 連線', { status: 426 });
    let who;
    try { who = JSON.parse(decodeURIComponent(request.headers.get('x-oo-who') || '')); } catch { return new Response('bad request', { status: 400 }); }
    if (!who || typeof who !== 'object') return new Response('bad request', { status: 400 });
    // 換了一場直播：上一場的內容清掉，從空的開始
    const session = request.headers.get('x-oo-session') || '';
    const last = this.sql.exec("SELECT value FROM meta WHERE key = 'session'").toArray()[0];
    if (session && (!last || last.value !== session)) {
      this.sql.exec('DELETE FROM messages');
      this.sql.exec("INSERT INTO meta (key, value) VALUES ('session', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", session);
    }
    const me = { id: String(who.id || ''), name: String(who.name || '').slice(0, 32), role: ['host', 'admin', 'member'].includes(who.role) ? who.role : 'guest', post: !!who.post, mod: !!who.mod, at: 0 };
    if (me.role === 'guest') me.post = me.mod = false;
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);      // 休眠式的接法：不要呼叫 server.accept()，那樣聊天室就不能休眠
    server.serializeAttachment(me);
    await this.ctx.storage.deleteAlarm();  // 有人在了，取消「沒有人就清掉」的鬧鐘
    const n = this.people();
    server.send(JSON.stringify({ t: 'hello', you: { name: me.name, role: me.role, post: me.post, mod: me.mod }, list: this.recent(), n }));
    this.everyone({ t: 'n', n }, server);  // 告訴原本就在的人：人數變了
    return new Response(null, { status: 101, webSocket: client });
  }

  // 聊天室裡現在有幾個人（直播頁的資訊區顯示）。同一位會員開好幾個分頁只算一個；訪客沒有身分，一條連線算一個。
  // except 是正要離開的那一條連線，不算在內
  people(except) {
    const ids = new Set();
    let guests = 0;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || ws.readyState !== 1) continue;
      const a = ws.deserializeAttachment();
      if (a && a.id) ids.add(a.id); else guests += 1;
    }
    return ids.size + guests;
  }

  send(ws, data) { try { ws.send(JSON.stringify(data)); } catch { /* 這條連線剛好斷了 */ } }
  everyone(data, except) { const text = JSON.stringify(data); for (const ws of this.ctx.getWebSockets()) { if (ws === except) continue; try { ws.send(text); } catch { /* 同上 */ } } }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 4000) return;
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const me = ws.deserializeAttachment();
    if (!me || !msg || typeof msg !== 'object') return;

    if (msg.t === 'del') {
      const id = Number(msg.id);
      if (!me.mod || !Number.isInteger(id)) return;
      this.sql.exec('DELETE FROM messages WHERE id = ?', id);
      this.everyone({ t: 'del', id });
      return;
    }
    if (msg.t !== 'say') return;
    if (!me.post) { this.send(ws, { t: 'err', why: 'guest' }); return; }
    // 連續的空白與換行收成一個空白；字數照「看到的字」算，不是照位元組
    const text = String(msg.text ?? '').replace(/\s+/g, ' ').trim();
    if (!text) { this.send(ws, { t: 'err', why: 'empty' }); return; }
    if ([...text].length > MAX_LEN) { this.send(ws, { t: 'err', why: 'long' }); return; }
    const now = Date.now();
    if (now - (me.at || 0) < GAP_MS) { this.send(ws, { t: 'err', why: 'fast' }); return; }
    me.at = now;
    ws.serializeAttachment(me);            // 先記下這一次的時間，後面就算要等資料庫，連續送也擋得住
    // 會員被停用、被刪掉之後，原本開著的連線不能再發言（管理員用管理端密碼登入、沒有會員身分的，不用查）
    if (this.env.DB && /^m[0-9a-f]{10}$/.test(me.id)) {
      const row = await this.env.DB.prepare('SELECT status FROM members WHERE id = ?').bind(me.id).first();
      if (!row || row.status !== 'active') { this.send(ws, { t: 'err', why: 'gone' }); try { ws.close(4001, 'gone'); } catch { /* 已經關了 */ } return; }
    }
    const id = this.sql.exec('INSERT INTO messages (at, uid, name, role, text) VALUES (?, ?, ?, ?, ?) RETURNING id', now, me.id, me.name, me.role, text).one().id;
    this.sql.exec('DELETE FROM messages WHERE id <= ?', id - KEEP);   // 只留最近 KEEP 則
    this.everyone({ t: 'msg', m: { id, at: now, name: me.name, role: me.role, text } });
  }

  // 有人離開：告訴還在的人現在剩幾個。最後一個人離開的話，一小時後還是沒有人，就把內容清掉
  async left(ws) {
    this.everyone({ t: 'n', n: this.people(ws) }, ws);
    if (this.ctx.getWebSockets().filter((x) => x !== ws && x.readyState === 1).length === 0) await this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
  }
  async webSocketClose(ws, code, reason) {
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code, reason); } catch { /* 已經關了 */ }
    await this.left(ws);
  }
  async webSocketError(ws) { await this.left(ws); }
  async alarm() {
    if (this.ctx.getWebSockets().length > 0) return;
    this.sql.exec('DELETE FROM messages');
    this.sql.exec('DELETE FROM meta');
  }
}
