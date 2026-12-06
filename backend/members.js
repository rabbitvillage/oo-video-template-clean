/*
 * 會員：註冊、登入、登出、改密碼、觀看進度
 * ------------------------------------------------------------
 *   POST /api/auth/register   { email, name, password, invite? }
 *   POST /api/auth/login      { email, password }
 *   POST /api/auth/logout
 *   POST /api/auth/password   { old, password }           要先登入
 *   PUT  /api/me/progress/影片代號   { at, secs, done }     要先登入
 * 註冊與登入成功時回傳 { me, progress }，網站直接換上，不用重新載入。
 *
 * 登入狀態是一個有簽章的小餅乾（oo_session = 會員代號.到期時間.簽章），30 天有效。
 * 簽章的鑰匙第一次使用時隨機產生，存在資料庫裡（只有後台讀得到）。
 * 每次請求都會回資料庫確認這位會員還是「可以登入」的狀態，所以停用會員立刻生效。
 *
 * 註冊方式由管理端決定（settings.registration）：
 *   open 開放註冊、approval 註冊後要管理員核准、invite 要邀請碼、closed 暫停註冊。
 */
import { hashPassword, verifyPassword } from './auth.js';
import { REGISTRATION } from './store.js';

const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const json = (data, status = 200, extra = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
});
const COOKIE = 'oo_session', DAYS = 30;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
// 現在的註冊方式（從已經讀出來的設定裡看，不用再問資料庫）
export const modeOf = (settings) => (REGISTRATION.includes(settings.registration) ? settings.registration : 'open');
export const publicMember = (m) => (m ? { id: m.id, name: m.name, email: m.email, role: m.role } : null);

export function makeMembers({ store, passwordRounds = 100000 }) {
  let keyP = null;
  const key = () => (keyP ||= store.secret('session_secret', () => b64(crypto.getRandomValues(new Uint8Array(32))))
    .then((s) => crypto.subtle.importKey('raw', enc.encode(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']))
    .catch((e) => { keyP = null; throw e; }));
  const sign = async (text) => b64(await crypto.subtle.sign('HMAC', await key(), enc.encode(text)));
  const cookie = (value, secure, age) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
  const issue = async (id, secure) => {
    const exp = Date.now() + DAYS * 864e5;
    return cookie(`${id}.${exp}.${await sign(id + '.' + exp)}`, secure, DAYS * 86400);
  };

  // 這個請求是哪位會員發的（沒登入、登入過期、已停用，都是 null）
  async function memberOf(request) {
    const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)oo_session=(m[0-9a-f]{10})\.(\d+)\.([\w-]+)/);
    if (!m || Number(m[2]) < Date.now()) return null;
    if ((await sign(m[1] + '.' + m[2])) !== m[3]) return null;
    const row = await store.memberById(m[1]);
    return row && row.status === 'active' ? row : null;
  }

  const mode = async () => modeOf((await store.snapshot()).settings);
  const session = async (row, secure) => json({ me: publicMember(row), progress: await store.progressOf(row.id) }, 200, { 'Set-Cookie': await issue(row.id, secure) });

  async function handle(request, url) {
    const path = url.pathname, method = request.method, secure = url.protocol === 'https:';
    // 改東西的請求一定要是 JSON：別的網站用一般表單偷送的請求會被擋下
    if (method !== 'GET' && !(request.headers.get('content-type') || '').includes('application/json')) return json({ error: '格式不對。' }, 415);
    let body = {};
    try { body = await request.json(); } catch { /* 沒有內容 */ }
    try {
      if (path === '/api/auth/register' && method === 'POST') {
        const how = await mode();
        if (how === 'closed') return json({ error: '目前暫停註冊。' }, 403);
        const email = String(body.email || '').trim().toLowerCase();
        const name = String(body.name || '').trim().slice(0, 16) || '會員';
        const password = String(body.password || '');
        if (!EMAIL.test(email)) return json({ error: '請輸入正確的 Email。', field: 'email' }, 400);
        if (password.length < 8) return json({ error: '密碼至少要 8 個字。', field: 'pw' }, 400);
        if (password.length > 200) return json({ error: '密碼太長了。', field: 'pw' }, 400);
        if (await store.memberByEmail(email)) return json({ error: '這個 Email 已經註冊過了，請直接登入。', field: 'email' }, 409);
        const code = String(body.invite || '').trim().toUpperCase();
        if (how === 'invite' && !(code && (await store.useInvite(code)))) return json({ error: '邀請碼不對，或是已經用完了。', field: 'invite' }, 403);
        const id = await store.createMember({ email, name, passHash: await hashPassword(password, passwordRounds), status: how === 'approval' ? 'pending' : 'active', invite: how === 'invite' ? code : null });
        if (how === 'approval') return json({ pending: true });
        await store.loginOk(id);
        return session(await store.memberById(id), secure);
      }

      if (path === '/api/auth/login' && method === 'POST') {
        const email = String(body.email || '').trim().toLowerCase();
        const row = EMAIL.test(email) ? await store.memberByEmail(email) : null;
        const wrong = () => json({ error: 'Email 或密碼不對。' }, 401);
        if (!row) return wrong();
        if (row.locked_until && Date.parse(row.locked_until) > Date.now()) return json({ error: '密碼錯太多次了，請 15 分鐘後再試。' }, 429);
        if (!(await verifyPassword(String(body.password || ''), row.pass_hash))) { await store.loginFail(row.id); return wrong(); }
        if (row.status === 'pending') return json({ error: '帳號還在等管理員核准。' }, 403);
        if (row.status !== 'active') return json({ error: '這個帳號已經停用。' }, 403);
        await store.loginOk(row.id);
        return session(row, secure);
      }

      if (path === '/api/auth/logout' && method === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': cookie('', secure, 0) });

      const me = await memberOf(request);
      if (!me) return json({ error: '請先登入。' }, 401);

      if (path === '/api/auth/password' && method === 'POST') {
        const next = String(body.password || '');
        if (!(await verifyPassword(String(body.old || ''), me.pass_hash))) return json({ error: '目前的密碼不對。', field: 'old' }, 403);
        if (next.length < 8) return json({ error: '新的密碼至少要 8 個字。', field: 'new' }, 400);
        if (next.length > 200) return json({ error: '密碼太長了。', field: 'new' }, 400);
        await store.setPassword(me.id, await hashPassword(next, passwordRounds));
        return json({ ok: true });
      }

      const p = path.match(/^\/api\/me\/progress\/([\w-]{1,40})$/);
      if (p && method === 'PUT') { await store.saveProgress(me.id, p[1], body); return json({ ok: true }); }

      return json({ error: '沒有這個功能。' }, 404);
    } catch (e) {
      return json({ error: e.status ? e.message : '後台出錯了，請稍後再試。' }, e.status || 500);
    }
  }

  return { handle, memberOf, mode };
}
