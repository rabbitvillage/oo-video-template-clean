/*
 * 管理員的密碼與登入狀態
 * ------------------------------------------------------------
 * 密碼不存原文，只存「雜湊值」（pbkdf2$次數$鹽$結果），由 tools/deploy.sh 上架時從鑰匙圈算好帶進來。
 * 登入成功後發一個有簽章的小餅乾（oo_admin），30 天內不用再登入；簽章的鑰匙由雜湊值推出來，不用另外設定。
 * 這裡只用網頁標準的加密功能，在這台電腦（Node）和 Cloudflare 上都能跑。
 */
const enc = new TextEncoder();
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
}

export async function hashPassword(password, iterations = 100000) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${iterations}$${b64(salt)}$${b64(await pbkdf2(password, salt, iterations))}`;
}

export async function verifyPassword(password, stored) {
  const [kind, iter, salt, want] = String(stored || '').split('$');
  if (kind !== 'pbkdf2' || !password) return false;
  const got = b64(await pbkdf2(String(password), unb64(salt), Number(iter)));
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

const COOKIE = 'oo_admin';
const DAYS = 30;

export function makeSessions(stored) {
  const keyP = stored
    ? crypto.subtle.digest('SHA-256', enc.encode('oo-admin-session:' + stored)).then((raw) => crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']))
    : null;
  const sign = async (text) => b64(await crypto.subtle.sign('HMAC', await keyP, enc.encode(text)));
  return {
    enabled: !!stored,
    async issue(secure) {
      const exp = Date.now() + DAYS * 864e5;
      const value = `${exp}.${await sign(String(exp))}`;
      return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${secure ? '; Secure' : ''}`;
    },
    clear: (secure) => `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`,
    async check(request) {
      if (!keyP) return false;
      const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)oo_admin=(\d+)\.([\w-]+)/);
      if (!m || Number(m[1]) < Date.now()) return false;
      return (await sign(m[1])) === m[2];
    },
  };
}
