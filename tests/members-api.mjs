// 會員後台的檢查：用一個暫時的資料庫，把註冊、登入、觀看進度、管理端的會員管理整套跑一遍（連真的 PikPak，只讀，流量很少）
// 用法：node tests/members-api.mjs   （帳密從鑰匙圈讀，要先執行過 sh tools/dav-login.sh；不會印出帳密）
// 不需要開任何伺服器；不會動到本機開發用的資料庫（.local/oo-video.sqlite）。
import { execFileSync } from 'node:child_process';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';

import { keychainName } from '../tools/instance.mjs';
const SERVICE = keychainName('pikpak-webdav');   // 這個版本的 PikPak 帳密（instance.config.json 的 name；sh tools/dav-login.sh 存的）
const sec = (args) => execFileSync('/usr/bin/security', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const acct = (sec(['find-generic-password', '-s', SERVICE]).match(/"acct"<blob>="([^"]*)"/) || [])[1];
const pass = sec(['find-generic-password', '-s', SERVICE, '-w']).replace(/\r?\n$/, '');
const file = join(mkdtempSync(join(tmpdir(), 'oo-members-')), 'test.sqlite');

// 假的 Cloudflare Stream（不連網）：air 裡有的直播輸入才算正在播；views 是各自的觀看人數（沒有就回 404，和真的一樣）；
// thumbs 是有沒有畫面可以拿（沒有時回 204，和真的一樣）；down 是整個連不上
const air = new Set(), views = {}, net = { thumbs: true, down: false };
const VID = (id) => 'f'.repeat(31) + id[0];   // 這個直播輸入「這一場」的影片代號
const streamFetch = async (url) => {
  if (net.down) throw new Error('連不上');
  const [, id, what] = new URL(url).pathname.match(/^\/([0-9a-f]{32})\/(.+)$/) || [];
  const reply = (data) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });
  if (what === 'lifecycle') return reply({ isInput: true, live: air.has(id), videoUID: air.has(id) ? VID(id) : null });
  if (what === 'views') return id in views ? reply({ liveViewers: views[id] }) : new Response('404 not found', { status: 404 });
  if (what === 'thumbnails/thumbnail.jpg') return net.thumbs ? new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } }) : new Response(null, { status: 204 });
  return new Response('not found', { status: 404 });
};
const app = createApp({ origin: 'https://dav.pikpak.ai', auth: 'Basic ' + Buffer.from(acct + ':' + pass).toString('base64'), root: '/Video', mode: 'redirect', db: openD1(file), adminHash: await hashPassword('管理密碼', 1000), passwordRounds: 1000,
  streamHost: 'stream.test', streamFetch, streamTtl: 0 });
// 每個「人」有自己的餅乾罐：訪客、會員甲、會員乙、管理員
const jar = () => ({ cookies: {} });
const guest = jar(), amy = jar(), bob = jar(), boss = jar();
const call = async (who, method, path, body) => {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const r = await app(new Request('https://site.example' + path, { method, headers: { ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}), cookie, range: 'bytes=0-' }, body: method !== 'GET' ? JSON.stringify(body === undefined ? {} : body) : undefined }));
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const text = await r.text();
  try { return { status: r.status, data: JSON.parse(text) }; } catch { return { status: r.status, text }; }
};
const catalog = async (who) => JSON.parse((await call(who, 'GET', '/api/catalog.js')).text.replace(/^window\.OO_CATALOG = /, '').replace(/;\s*$/, ''));
let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

let c = await catalog(guest);
const vid = c.videos[0]?.id;
ok('訪客：片庫清單看得到影片，但沒有登入的人；註冊方式預設是開放', c.videos.length >= 1 && c.auth === true && c.me === null && c.registration === 'open', { auth: c.auth, me: c.me, reg: c.registration });
ok('訪客：拿不到影片內容（401）', (await call(guest, 'GET', '/media/' + vid)).status === 401);
ok('訪客：圖片（logo、橫幅）照常拿得到', !c.videos[0].banner || (await call(guest, 'GET', c.videos[0].banner)).status === 302);

// 註冊
let r = await call(amy, 'POST', '/api/auth/register', { email: 'not-an-email', name: '甲', password: 'password123' });
ok('註冊：Email 格式不對被拒絕', r.status === 400 && r.data.field === 'email', r);
r = await call(amy, 'POST', '/api/auth/register', { email: 'Amy@Example.com', name: '甲', password: 'short' });
ok('註冊：密碼少於 8 個字被拒絕', r.status === 400 && r.data.field === 'pw', r);
r = await call(amy, 'POST', '/api/auth/register', { email: 'Amy@Example.com', name: '小甲', password: 'password123' });
ok('註冊成功：直接是登入狀態，回傳暱稱與 Email（統一成小寫）', r.status === 200 && r.data.me?.name === '小甲' && r.data.me.email === 'amy@example.com' && r.data.me.role === 'member' && !!amy.cookies.oo_session, r);
ok('回應裡沒有密碼或雜湊值', !JSON.stringify(r.data).includes('pbkdf2') && !JSON.stringify(r.data).includes('password123'));
r = await call(bob, 'POST', '/api/auth/register', { email: 'amy@example.com', name: '乙', password: 'password123' });
ok('同一個 Email 不能註冊兩次', r.status === 409, r);
c = await catalog(amy);
ok('會員：片庫清單帶著「目前登入的是誰」', c.me?.name === '小甲', c.me);
ok('會員：拿得到影片內容', (await call(amy, 'GET', '/media/' + vid)).status === 302);

// 觀看進度
ok('訪客不能存觀看進度（401）', (await call(guest, 'PUT', '/api/me/progress/' + vid, { at: 10, secs: 100 })).status === 401);
await call(amy, 'PUT', '/api/me/progress/' + vid, { at: 754.2, secs: 1420, done: false });
c = await catalog(amy);
ok('會員存觀看進度：下次載入帶著看到第幾秒', c.progress[vid]?.at === 754.2 && c.progress[vid].secs === 1420 && c.progress[vid].done === false, c.progress);
// 播放熱度（FR-044）：片庫清單的 hot 是「看過的會員數」由多到少的影片代號；只給順序，不給人數、也不給是誰
{
  const g = await catalog(guest);
  ok('播放熱度：有人看過的影片列在 hot 裡（訪客拿到的片庫清單也有）', Array.isArray(g.hot) && g.hot[0] === vid, g.hot);
  ok('播放熱度：只有影片代號，沒有人數、沒有會員', g.hot.every((x) => typeof x === 'string' && /^[0-9a-f]{12}$/.test(x)) && !JSON.stringify(g.hot).includes('amy'), g.hot);
  ok('播放熱度：沒有人看過的影片不列', g.videos.filter((x) => x.id !== vid).every((x) => !g.hot.includes(x.id)), g.hot);
}

// 登出、登入
await call(amy, 'POST', '/api/auth/logout', {});
ok('登出後：拿不到影片內容', (await call(amy, 'GET', '/media/' + vid)).status === 401);
r = await call(amy, 'POST', '/api/auth/login', { email: 'amy@example.com', password: 'wrong-' + 'password' });
ok('登入：密碼錯被拒絕，而且不說是 Email 還是密碼錯', r.status === 401 && r.data.error === 'Email 或密碼不對。', r);
r = await call(amy, 'POST', '/api/auth/login', { email: 'nobody@example.com', password: 'password123' });
ok('登入：沒有這個帳號，回答和密碼錯一樣', r.status === 401 && r.data.error === 'Email 或密碼不對。', r);
r = await call(amy, 'POST', '/api/auth/login', { email: 'AMY@example.com', password: 'password123' });
ok('登入成功：回傳會員與觀看進度', r.status === 200 && r.data.progress[vid]?.at === 754.2, r);

// 改密碼
r = await call(amy, 'POST', '/api/auth/password', { old: 'nope', password: 'newpassword' + '456' });
ok('改密碼：目前的密碼不對被拒絕', r.status === 403, r);
r = await call(amy, 'POST', '/api/auth/password', { old: 'password123', password: 'newpassword' + '456' });
ok('改密碼成功，之後要用新密碼登入', r.status === 200 && (await call(jar(), 'POST', '/api/auth/login', { email: 'amy@example.com', password: 'password123' })).status === 401 && (await call(jar(), 'POST', '/api/auth/login', { email: 'amy@example.com', password: 'newpassword' + '456' })).status === 200);

// 管理端：會員
ok('一般會員進不了管理端（401）', (await call(amy, 'GET', '/api/admin/state')).status === 401);
await call(boss, 'POST', '/api/admin/login', { password: '管理密碼' });
let s = (await call(boss, 'GET', '/api/admin/state')).data;
const amyId = s.members?.find((m) => m.email === 'amy@example.com')?.id;
ok('管理端：會員名單有這位會員，沒有密碼雜湊值', !!amyId && s.registration === 'open' && !JSON.stringify(s.members).includes('pbkdf2'), s.members);
ok('管理端：觀看統計算出這支影片有 1 位會員看過、0 位看完；來源狀態是正常', s.stats?.[vid]?.viewers === 1 && s.stats[vid].finished === 0 && s.source?.ok === true && s.source.files >= 1 && s.source.direct === true, { stats: s.stats, source: s.source });
ok('管理員（用管理端密碼登入）也拿得到影片內容', (await call(boss, 'GET', '/media/' + vid)).status === 302);

s = (await call(boss, 'PATCH', '/api/admin/members/' + amyId, { status: 'disabled' })).data;
ok('停用會員：立刻拿不到影片，也不能登入', (await call(amy, 'GET', '/media/' + vid)).status === 401 && (await call(jar(), 'POST', '/api/auth/login', { email: 'amy@example.com', password: 'newpassword' + '456' })).status === 403);
await call(boss, 'PATCH', '/api/admin/members/' + amyId, { status: 'active' });
ok('恢復會員：原本的登入狀態又能用', (await call(amy, 'GET', '/media/' + vid)).status === 302);

r = await call(boss, 'POST', `/api/admin/members/${amyId}/password`, {});
ok('重設密碼：管理端拿到一組臨時密碼，會員用它登入', r.status === 200 && r.data.password?.length === 10 && (await call(jar(), 'POST', '/api/auth/login', { email: 'amy@example.com', password: r.data.password })).status === 200, r.status);

await call(boss, 'PATCH', '/api/admin/members/' + amyId, { role: 'admin' });
ok('設成管理員：這位會員用自己的帳號就進得了管理端', (await call(amy, 'GET', '/api/admin/state')).status === 200);
r = await call(amy, 'PATCH', '/api/admin/members/' + amyId, { role: 'member' });
ok('管理員不能拿掉自己的管理員身分', r.status === 400, r);
await call(boss, 'PATCH', '/api/admin/members/' + amyId, { role: 'member' });

// 註冊方式
await call(boss, 'PUT', '/api/admin/registration', { mode: 'approval' });
r = await call(bob, 'POST', '/api/auth/register', { email: 'bob@example.com', name: '乙', password: 'password123' });
ok('註冊後要核准：註冊完還不能登入', r.status === 200 && r.data.pending === true && !bob.cookies.oo_session && (await call(bob, 'POST', '/api/auth/login', { email: 'bob@example.com', password: 'password123' })).status === 403, r);
s = (await call(boss, 'GET', '/api/admin/state')).data;
const bobId = s.members.find((m) => m.email === 'bob@example.com').id;
await call(boss, 'PATCH', '/api/admin/members/' + bobId, { status: 'active' });
ok('管理員核准後：可以登入', (await call(bob, 'POST', '/api/auth/login', { email: 'bob@example.com', password: 'password123' })).status === 200);

await call(boss, 'PUT', '/api/admin/registration', { mode: 'invite' });
r = await call(jar(), 'POST', '/api/auth/register', { email: 'c@example.com', name: '丙', password: 'password123' });
ok('要邀請碼：沒有邀請碼不能註冊', r.status === 403 && r.data.field === 'invite', r);
s = (await call(boss, 'POST', '/api/admin/invites', { note: '朋友', maxUses: 1 })).data;
const code = s.made;
ok('邀請碼：有碼可以註冊；只能用 1 次的碼，第二個人不能用', /^[A-Z0-9]{8}$/.test(code)
  && (await call(jar(), 'POST', '/api/auth/register', { email: 'c@example.com', name: '丙', password: 'password123', invite: code.toLowerCase() })).status === 200
  && (await call(jar(), 'POST', '/api/auth/register', { email: 'd@example.com', name: '丁', password: 'password123', invite: code })).status === 403);

await call(boss, 'PUT', '/api/admin/registration', { mode: 'closed' });
ok('暫停註冊：不能註冊', (await call(jar(), 'POST', '/api/auth/register', { email: 'e@example.com', name: '戊', password: 'password123' })).status === 403);
await call(boss, 'PUT', '/api/admin/registration', { mode: 'open' });

// 連續輸入錯誤密碼
for (let i = 0; i < 8; i++) await call(jar(), 'POST', '/api/auth/login', { email: 'bob@example.com', password: 'wrong-' + i });
r = await call(jar(), 'POST', '/api/auth/login', { email: 'bob@example.com', password: 'password123' });
ok('連續 8 次密碼錯：暫時鎖住，連正確的密碼也要等（429）', r.status === 429, r);

// 偽造的登入狀態
const fake = jar(); fake.cookies.oo_session = `${amyId}.${Date.now() + 1e9}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
ok('偽造的登入狀態沒有用', (await call(fake, 'GET', '/media/' + vid)).status === 401 && (await catalog(fake)).me === null);

// 直播：一個帳號一個直播（FR-033）。IN1、IN2 是假的直播輸入識別碼，格式和 Cloudflare 給的一樣（32 個字）；這裡不會連到 Cloudflare
const IN1 = 'a'.repeat(32), IN2 = 'b'.repeat(32);
const liveOf = (st, id) => st.members.find((m) => m.id === id).live;
r = await call(amy, 'PUT', `/api/admin/members/${amyId}/live`, { inputId: IN1 });
ok('直播：一般會員不能自己綁定（401）', r.status === 401, r);
r = await call(boss, 'PUT', `/api/admin/members/${amyId}/live`, { inputId: '不是識別碼' });
ok('直播：識別碼格式不對被拒絕，並說明要 32 個字', r.status === 400 && r.data.error.includes('32 個字'), r);
s = (await call(boss, 'PUT', `/api/admin/members/${amyId}/live`, { inputId: IN1.toUpperCase(), title: '甲的節目' })).data;
const lv = liveOf(s, amyId);
ok('直播：綁定成功，名單上這個帳號帶著直播（識別碼統一成小寫、有節目名稱、有自己的代號）', lv?.inputId === IN1 && lv.title === '甲的節目' && /^l[0-9a-f]{10}$/.test(lv.id), lv);
ok('直播：沒綁的帳號是「沒有直播」', liveOf(s, bobId) === null, liveOf(s, bobId));
r = await call(boss, 'PUT', `/api/admin/members/${bobId}/live`, { inputId: IN1 });
ok('直播：同一個直播輸入不能綁第二個帳號（409）', r.status === 409 && r.data.error.includes('另一個帳號'), r);
s = (await call(boss, 'PUT', `/api/admin/members/${amyId}/live`, { inputId: IN2 })).data;
ok('直播：同一個帳號再綁一次是「換掉」不是「多一個」：直播代號不變、節目名稱保留、整份名單只有一個直播', liveOf(s, amyId).id === lv.id && liveOf(s, amyId).inputId === IN2 && liveOf(s, amyId).title === '甲的節目' && s.members.filter((m) => m.live).length === 1, s.members.map((m) => m.live));
s = (await call(boss, 'PUT', `/api/admin/members/${bobId}/live`, { inputId: IN1, title: '乙的節目' })).data;
ok('直播：甲換掉之後，原本那個直播輸入可以綁給乙；兩個帳號各有一個', liveOf(s, bobId)?.inputId === IN1 && liveOf(s, amyId).inputId === IN2 && s.members.filter((m) => m.live).length === 2, s.members.map((m) => m.live));
s = (await call(boss, 'PUT', `/api/admin/members/${amyId}/live`, { title: '改名的節目' })).data;
ok('直播：只改節目名稱，識別碼不變', liveOf(s, amyId).title === '改名的節目' && liveOf(s, amyId).inputId === IN2, liveOf(s, amyId));
r = await call(boss, 'PUT', '/api/admin/members/m0000000000/live', { inputId: 'c'.repeat(32) });
ok('直播：找不到的帳號被拒絕（404）', r.status === 404, r);
ok('直播：網站的片庫清單裡沒有直播輸入識別碼', !JSON.stringify(await catalog(guest)).includes(IN1) && !JSON.stringify(await catalog(amy)).includes(IN2));
s = (await call(boss, 'DELETE', `/api/admin/members/${amyId}/live`)).data;
ok('直播：解除綁定後這個帳號沒有直播，別人的不受影響', liveOf(s, amyId) === null && liveOf(s, bobId)?.inputId === IN1, s.members.map((m) => m.live));

// 即時輸入的清單（FR-034）：這台電腦的 tools/stream-inputs.mjs 把 Cloudflare 上有哪些整份交過來，管理端從還沒綁的（待用的）挑。這時乙綁著 IN1
const IN3 = 'c'.repeat(32);
ok('即時輸入的清單：一開始是空的', Array.isArray(s.liveInputs) && s.liveInputs.length === 0, s.liveInputs);
r = await call(amy, 'PUT', '/api/admin/live-inputs', { inputs: [{ id: IN3, name: '偷加的' }] });
ok('即時輸入的清單：一般會員不能交（401）', r.status === 401, r);
r = await call(boss, 'PUT', '/api/admin/live-inputs', { inputs: [{ id: IN2, name: 'oo-video-live-02' }, { id: '不是識別碼', name: '壞的' }] });
ok('即時輸入的清單：裡面有格式不對的識別碼就整份不收（400），原本的清單不變', r.status === 400 && (await call(boss, 'GET', '/api/admin/state')).data.liveInputs.length === 0, r);
s = (await call(boss, 'PUT', '/api/admin/live-inputs', { inputs: [
  { id: IN2, name: 'oo-video-live-02', createdAt: '2026-11-17T09:00:00.123456Z' },
  { id: IN1.toUpperCase(), name: 'oo-video-live-01', createdAt: '2026-11-17T08:00:00Z', rtmps: { streamKey: '不該被存下來的金鑰' } },
  { id: IN3 },
] })).data;
const inp = (st, id) => st.liveInputs.find((x) => x.id === id);
ok('即時輸入的清單：收下整份，照名字排；已經綁的帶著是哪個帳號，沒綁的是待用',
  s.liveInputs.length === 3 && inp(s, IN1)?.memberId === bobId && inp(s, IN1).name === 'oo-video-live-01' && inp(s, IN2)?.memberId === null && inp(s, IN3)?.name === '' && s.liveInputs.map((x) => x.id).join() === [IN3, IN1, IN2].join(), s.liveInputs);
ok('即時輸入的清單：只留識別碼、名字、建立時間，多帶的欄位（例如開播金鑰）不會存下來', !JSON.stringify(s).includes('不該被存下來') && inp(s, IN2).createdAt === '2026-11-17T09:00:00.123Z' && inp(s, IN3).createdAt === '', s.liveInputs);
s = (await call(boss, 'PUT', `/api/admin/members/${amyId}/live`, { inputId: IN2, title: '甲的節目' })).data;
ok('即時輸入的清單：待用的綁給帳號之後就不是待用', inp(s, IN2).memberId === amyId && s.liveInputs.filter((x) => !x.memberId).map((x) => x.id).join() === IN3, s.liveInputs);
s = (await call(boss, 'DELETE', `/api/admin/members/${amyId}/live`)).data;
ok('即時輸入的清單：解除綁定之後回到待用', inp(s, IN2).memberId === null, s.liveInputs);
s = (await call(boss, 'PUT', '/api/admin/live-inputs', { inputs: [{ id: IN3, name: 'oo-video-live-03' }] })).data;
ok('即時輸入的清單：再交一次是整份換掉；不在新清單裡的不見了，但已經綁好的帳號不受影響', s.liveInputs.length === 1 && inp(s, IN3).name === 'oo-video-live-03' && liveOf(s, bobId)?.inputId === IN1, { list: s.liveInputs, bob: liveOf(s, bobId) });
ok('即時輸入的清單：網站的片庫清單裡沒有這份清單，也沒有任何識別碼', !('liveInputs' in (await catalog(amy))) && !JSON.stringify(await catalog(amy)).includes(IN3) && !JSON.stringify(await catalog(guest)).includes(IN3));

// 刪除會員
s = (await call(boss, 'DELETE', '/api/admin/members/' + bobId)).data;
ok('刪除會員：名單裡沒有了', !s.members.some((m) => m.id === bobId));
r = await call(boss, 'PUT', `/api/admin/members/${amyId}/live`, { inputId: IN1 });
ok('刪除會員：他的直播綁定一起拿掉，那個直播輸入可以再綁給別的帳號', r.status === 200 && liveOf(r.data, amyId)?.inputId === IN1, r.status);

// 直播：現在有哪些正在播（跟著片庫清單一起給網站，首頁的直播輪播用）。這時甲綁著 IN1，還沒有人在播
const amyLive = liveOf(r.data, amyId).id;
const raw = (path) => app(new Request('https://site.example' + path));
c = await catalog(guest);
ok('直播清單：沒有人在播時是空的', Array.isArray(c.streams) && c.streams.length === 0, c.streams);
air.add(IN1); views[IN1] = 312;
c = await catalog(guest);
ok('直播清單：綁好的直播輸入一開播，訪客的片庫清單就有這一場（直播代號、主播暱稱、人數、底圖網址）', c.streams.length === 1 && c.streams[0].id === amyLive && c.streams[0].host === '小甲' && c.streams[0].title === '' && c.streams[0].viewers === 312 && c.streams[0].poster === `/api/streams/${amyLive}/poster`, c.streams);
ok('直播清單：不含直播輸入識別碼與影片代號（知道識別碼的人就能直接看）', !JSON.stringify(c).includes(IN1) && !JSON.stringify(c).includes(VID(IN1)));
ok('直播清單：訪客拿不到播放用的網址', !('src' in c.streams[0]), c.streams[0]);
// 直播頁的資訊區（FR-035）：節目介紹、主播的自我介紹、主播加入的年月、這一場幾點開播
const since1 = c.streams[0].since;
ok('資訊區：一發現開播就記下開播時間（就是現在），也給主播加入的年月；兩段介紹還沒填是空的', Math.abs(Date.parse(since1) - Date.now()) < 5000 && c.streams[0].joined === new Date().toISOString().slice(0, 7) && c.streams[0].about === '' && c.streams[0].bio === '', c.streams[0]);
await new Promise((res) => setTimeout(res, 30));
ok('資訊區：同一場再問一次，開播時間還是第一次記的那個', (await catalog(guest)).streams[0].since === since1);
const cm = await catalog(amy), ca = await catalog(boss);
ok('直播清單：登入的會員與管理員才拿得到播放用的網址（直播頁交給播放器用）', cm.me?.email === 'amy@example.com' && cm.streams[0]?.src === `https://stream.test/${IN1}/manifest/video.m3u8` && ca.streams[0]?.src === cm.streams[0].src, { me: cm.me, member: cm.streams[0], admin: ca.streams[0] });
// 聊天室的通行證（backend/app.js 的 chat）：這個人是誰、能不能發言、能不能刪訊息。這時甲的直播正在播
const chatPass = (who, id = amyLive) => app.chat(new Request('https://site.example/api/chat/' + id, { headers: { cookie: Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ') } }), id);
const dan = jar();
await call(dan, 'POST', '/api/auth/register', { email: 'dan@example.com', name: '丁丁', password: 'password123' });
let cp = await chatPass(guest);
ok('聊天室：訪客進得去，但只能看', cp.status === 200 && cp.who.role === 'guest' && cp.who.post === false && cp.who.mod === false, cp);
cp = await chatPass(amy);
ok('聊天室：這場直播綁的那個帳號是「主播」，可以發言；這一場的代號是 Cloudflare 給這一場的影片代號', cp.status === 200 && cp.who.role === 'host' && cp.who.name === '小甲' && cp.who.id === amyId && cp.who.post === true && cp.who.mod === false && cp.session === VID(IN1), cp);
cp = await chatPass(dan);
ok('聊天室：其他會員是「會員」，可以發言、不能刪訊息', cp.status === 200 && cp.who.role === 'member' && cp.who.name === '丁丁' && cp.who.post === true && cp.who.mod === false, cp);
cp = await chatPass(boss);
ok('聊天室：管理員可以發言，也可以刪訊息', cp.status === 200 && cp.who.role === 'admin' && cp.who.post === true && cp.who.mod === true, cp);
ok('聊天室：沒有這場直播就沒有聊天室（404）', (await chatPass(amy, 'l0000000000')).status === 404);
let p = await raw(c.streams[0].poster);
ok('底圖：後台代拿這一場的畫面，回的是圖片', p.status === 200 && p.headers.get('content-type') === 'image/jpeg' && (await p.arrayBuffer()).byteLength === 3, p.status);
net.thumbs = false;
ok('底圖：Cloudflare 還沒有畫面時回 404（網站改用沒有底圖的樣子）', (await raw(c.streams[0].poster)).status === 404);
net.thumbs = true;
ok('底圖：沒有這一場直播時回 404', (await raw('/api/streams/l0000000000/poster')).status === 404);
delete views[IN1];
c = await catalog(guest);
ok('直播清單：Cloudflare 沒有給人數時，人數是「不知道」而不是 0', c.streams.length === 1 && c.streams[0].viewers === null, c.streams);
await call(boss, 'PUT', `/api/admin/members/${amyId}/live`, { title: '週五晚間直播' });
c = await catalog(guest);
ok('直播清單：節目名稱是管理端填的那一個', c.streams[0]?.title === '週五晚間直播', c.streams);
s = (await call(boss, 'PUT', `/api/admin/members/${amyId}/live`, { about: '  邊吃湯圓邊聊這一季的新番。 ', bio: '平常放動畫。' })).data;
ok('資訊區：管理端可以填節目介紹與主播的自我介紹（前後的空白去掉）；節目名稱與直播輸入不受影響', liveOf(s, amyId).about === '邊吃湯圓邊聊這一季的新番。' && liveOf(s, amyId).bio === '平常放動畫。' && liveOf(s, amyId).title === '週五晚間直播' && liveOf(s, amyId).inputId === IN1, liveOf(s, amyId));
c = await catalog(guest);
ok('資訊區：直播清單帶著這兩段介紹；改介紹不會動到開播時間', c.streams[0]?.about === '邊吃湯圓邊聊這一季的新番。' && c.streams[0].bio === '平常放動畫。' && c.streams[0].since === since1, c.streams[0]);
s = (await call(boss, 'PUT', `/api/admin/members/${amyId}/live`, { about: '字'.repeat(400), bio: '字'.repeat(400) })).data;
ok('資訊區：太長的介紹只留前面（節目介紹 300 個字、自我介紹 200 個字）', liveOf(s, amyId).about.length === 300 && liveOf(s, amyId).bio.length === 200, [liveOf(s, amyId).about.length, liveOf(s, amyId).bio.length]);
s = (await call(boss, 'PUT', `/api/admin/members/${amyId}/live`, { about: '', bio: '' })).data;
ok('資訊區：兩段介紹可以清空', liveOf(s, amyId).about === '' && liveOf(s, amyId).bio === '', liveOf(s, amyId));
await call(boss, 'PATCH', '/api/admin/members/' + amyId, { status: 'disabled' });
c = await catalog(guest);
ok('直播清單：停用的帳號就算正在推流，也不出現在網站上', c.streams.length === 0, c.streams);
await call(boss, 'PATCH', '/api/admin/members/' + amyId, { status: 'active' });
net.down = true;
c = await catalog(guest);
ok('直播清單：連不上 Cloudflare 時當成沒有直播，片庫清單照常有影片', c.streams.length === 0 && c.videos.length >= 1, { streams: c.streams, videos: c.videos.length });
net.down = false;
c = await catalog(guest);
ok('資訊區：一時連不上 Cloudflare 不會把開播時間洗掉，連上之後還是原本那個時間', c.streams[0]?.since === since1, { since1, now: c.streams[0]?.since });
air.delete(IN1);
c = await catalog(guest);
ok('直播清單：停止推流之後，清單裡就沒有這一場', c.streams.length === 0, c.streams);
ok('聊天室：直播沒有在播的時候沒有聊天室（404）', (await chatPass(amy)).status === 404);
await new Promise((res) => setTimeout(res, 30));
air.add(IN1);
c = await catalog(guest);
ok('資訊區：停播之後再開播是新的一場，開播時間重新記', c.streams.length === 1 && Date.parse(c.streams[0].since) > Date.parse(since1), { since1, now: c.streams[0]?.since });
air.delete(IN1);

console.log(`\n${bad_ ? '有 ' + bad_ + ' 項沒通過' : '全部通過'}（共 ${ok_ + bad_} 項）`);
process.exitCode = bad_ ? 1 : 0;
for (const f of [file, file + '-wal', file + '-shm']) rmSync(f, { force: true });
