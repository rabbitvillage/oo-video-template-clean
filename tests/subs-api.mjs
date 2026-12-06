// .ass 字幕的後台檢查（FR-040）：認得影片旁邊的字幕、選單上的名字、只給會員、圖片的網址拿不到字幕、檔名不外洩
// 用法：node tests/subs-api.mjs
// 不連真的 PikPak：在這台電腦開一個假的 WebDAV（只接受 127.0.0.1），資料庫是暫時的。不需要先開任何伺服器。
import http from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { subLabel } from '../backend/pikpak.js';

let ok_ = 0, bad_ = 0;
const ok = (name, cond, got) => { cond ? ok_++ : bad_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

/* ---------- 選單上的名字：只看檔名裡的語言，認不出就是「字幕」 ---------- */
const L = (rest) => subLabel(rest).label;
ok('語言：.tc、.cht、.zh-Hant、_繁體 → 繁體中文', ['.tc', '.cht', '.zh-Hant', '_繁體'].every((x) => L(x) === '繁體中文'), ['.tc', '.cht', '.zh-Hant', '_繁體'].map(L));
ok('語言：.sc、.chs、.zh-CN、.简体 → 簡體中文', ['.sc', '.chs', '.zh-CN', '.简体'].every((x) => L(x) === '簡體中文'), ['.sc', '.chs', '.zh-CN', '.简体'].map(L));
ok('語言：.ja、.jpn → 日文；.en → 英文；.zh → 中文', L('.ja') === '日文' && L('.jpn') === '日文' && L('.en') === '英文' && L('.zh') === '中文');
ok('雙語：.tc.ja、_繁日、.tcjp、.简日双语', L('.tc.ja') === '繁體中文＋日文' && L('_繁日') === '繁體中文＋日文' && L('.tcjp') === '繁體中文＋日文' && L('.简日双语') === '簡體中文＋日文', [L('.tc.ja'), L('_繁日'), L('.tcjp'), L('.简日双语')]);
ok('認不出語言（沒有後綴、字幕組名字）→「字幕」，不拿檔名', L('') === '字幕' && L(' [SweetSub]') === '字幕' && L('.final') === '字幕');

/* ---------- 假的 PikPak ---------- */
const enc = new TextEncoder();
const TC = enc.encode('[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,這是繁體字幕\n');
const JA = (() => { const t = '﻿[Script Info]\nScriptType: v4.00+\n[Events]\nDialogue: 0,0:00:01.00,0:00:03.00,Default,日本語の字幕\n'; const b = new Uint8Array(t.length * 2); for (let i = 0; i < t.length; i++) { b[i * 2] = t.charCodeAt(i) & 255; b[i * 2 + 1] = t.charCodeAt(i) >> 8; } return b; })();
const ODD = enc.encode('[Script Info]\n');
const FILES = {
  '/': null,
  '/Video/': null,
  '/Video/作品甲/': null,
  '/Video/作品甲/作品甲_S01_E01.mp4': enc.encode('video-1'),
  '/Video/作品甲/作品甲_S01_E01.tc.ass': TC,
  '/Video/作品甲/作品甲_S01_E01.ja.ass': JA,
  '/Video/作品甲/作品甲_S01_E02.mp4': enc.encode('video-2'),
  '/Video/作品甲/作品甲_S01_E02 [字幕組].ass': ODD,
  '/Video/作品甲/作品甲_S01_E03.mp4': enc.encode('video-3'),
  '/Video/作品甲/作品甲_S01_E03_banner.jpg': enc.encode('jpg'),
};
const esc = (p) => p.split('/').map(encodeURIComponent).join('/');
const server = http.createServer((req, res) => {
  const path = decodeURIComponent(req.url);
  if (req.method === 'PROPFIND') {
    if (!(path in FILES) || FILES[path]) { res.writeHead(404).end(); return; }
    const kids = Object.keys(FILES).filter((p) => p !== path && p.startsWith(path) && !p.slice(path.length).replace(/\/$/, '').includes('/'));
    const item = (p) => `<d:response><d:href>${esc(p)}</d:href><d:propstat><d:prop>${FILES[p] ? `<d:resourcetype/><d:getcontentlength>${FILES[p].length}</d:getcontentlength>` : '<d:resourcetype><d:collection/></d:resourcetype>'}<d:getlastmodified>Mon, 16 Nov 2026 00:00:00 GMT</d:getlastmodified></d:prop></d:propstat></d:response>`;
    res.writeHead(207, { 'content-type': 'application/xml' }).end(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${[path, ...kids].map(item).join('')}</d:multistatus>`);
    return;
  }
  const body = FILES[path];
  if (!body) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-length': body.length }).end(req.method === 'HEAD' ? undefined : Buffer.from(body));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;

const file = join(mkdtempSync(join(tmpdir(), 'oo-subs-')), 'test.sqlite');
const app = createApp({ origin, auth: 'Basic dGVzdDp0ZXN0', root: '/Video', mode: 'redirect', db: openD1(file), adminHash: await hashPassword('管理密碼', 1000), passwordRounds: 1000 });
const jar = () => ({ cookies: {} });
const guest = jar(), amy = jar(), boss = jar();
const call = async (who, method, path, body) => {
  const cookie = Object.entries(who.cookies).map(([k, v]) => `${k}=${v}`).join('; ');
  const r = await app(new Request('https://site.example' + path, { method, headers: { ...(method !== 'GET' ? { 'content-type': 'application/json' } : {}), cookie }, body: method !== 'GET' ? JSON.stringify(body ?? {}) : undefined }));
  for (const sc of r.headers.getSetCookie ? r.headers.getSetCookie() : []) { const [k, v] = sc.split(';')[0].split('='); if (v) who.cookies[k] = v; else delete who.cookies[k]; }
  const bytes = new Uint8Array(await r.arrayBuffer());
  const text = new TextDecoder().decode(bytes);
  let data = null; try { data = JSON.parse(text); } catch { /* 不是 JSON */ }
  return { status: r.status, headers: r.headers, bytes, text, data };
};
const catalogOf = async (who) => { const r = await call(who, 'GET', '/api/catalog.js'); return { raw: r.text, data: JSON.parse(r.text.replace(/^window\.OO_CATALOG = /, '').replace(/;\s*$/, '')) }; };

try {
  const { raw, data: c } = await catalogOf(guest);
  const withSubs = c.videos.filter((v) => v.subs);
  ok('片庫清單：三支影片都上架了，其中兩支有字幕', c.videos.length === 3 && withSubs.length === 2, { n: c.videos.length, subs: withSubs.length, error: c.error });
  const two = withSubs.find((v) => v.subs.length === 2), one = withSubs.find((v) => v.subs.length === 1);
  ok('有兩個字幕的那一集：繁體中文排第一、日文第二，語言代碼正確', two && two.subs[0].label === '繁體中文' && two.subs[0].lang === 'zh-Hant' && two.subs[1].label === '日文' && two.subs[1].lang === 'ja', two && two.subs);
  ok('認不出語言的字幕：名字是「字幕」', one && one.subs[0].label === '字幕' && one.subs[0].lang === '', one && one.subs);
  // 網址後面帶著字幕檔的版本（大小-修改時間，母版-FR-008）：後製換了同名的 .ass，網址就不同
  ok('字幕網址是 /sub/ 加 12 個字的代號，後面帶版本（?v=大小-修改時間）；標著是外掛的（from: file）', withSubs.flatMap((v) => v.subs).every((s) => /^\/sub\/[0-9a-f]{12}\?v=\d+-\d+$/.test(s.src) && s.from === 'file' && s.format === 'ass'));
  ok('沒有字幕的影片：清單裡沒有 subs 這一欄', c.videos.filter((v) => !v.subs).length === 1);
  ok('片庫清單裡完全沒有檔名（作品甲_S01、.ass、字幕組都不出現）', !/作品甲_S01|\.ass|字幕組/.test(raw), raw.match(/作品甲_S01|\.ass|字幕組/));

  const tc = two.subs[0].src, ja = two.subs[1].src;
  let r = await call(guest, 'GET', tc);
  ok('訪客拿字幕：被擋（401）', r.status === 401, r.status);
  r = await call(amy, 'POST', '/api/auth/register', { email: 'amy@example.com', name: '小甲', password: 'password123' });
  ok('註冊一位會員', r.status === 200, r.status);
  r = await call(amy, 'GET', tc);
  ok('會員拿字幕：200，內容和 PikPak 裡的一模一樣', r.status === 200 && Buffer.from(r.bytes).equals(Buffer.from(TC)), { status: r.status, len: r.bytes.length });
  ok('字幕的回應：不讓瀏覽器猜類型、只存在這個人的瀏覽器、跟著登入狀態', r.headers.get('x-content-type-options') === 'nosniff' && /private/.test(r.headers.get('cache-control') || '') && /Cookie/.test(r.headers.get('vary') || ''), Object.fromEntries(r.headers));
  r = await call(amy, 'GET', ja);
  ok('UTF-16 的字幕也原封不動送出（文字編碼由播放頁判斷）', r.status === 200 && Buffer.from(r.bytes).equals(Buffer.from(JA)), r.bytes.length);
  r = await call(amy, 'GET', tc.split('?')[0].replace('/sub/', '/art/'));
  ok('用圖片的網址（/art/）拿字幕：找不到（404），繞不過會員檢查', r.status === 404, r.status);
  const banner = c.videos.find((v) => v.banner)?.banner;
  r = banner ? await call(amy, 'GET', banner.replace('/art/', '/sub/')) : { status: 404 };
  ok('用字幕的網址（/sub/）拿圖片：找不到（404）', r.status === 404, r.status);
  r = await call(amy, 'GET', '/sub/' + two.id);
  ok('用影片代號當字幕代號：找不到（404）', r.status === 404, r.status);
  r = await call(amy, 'GET', '/sub/000000000000');
  ok('不存在的字幕代號：404', r.status === 404, r.status);

  // 影片下架之後：會員拿不到它的字幕，管理員還拿得到（管理端要預覽）
  r = await call(boss, 'POST', '/api/admin/login', { password: '管理密碼' });
  r = await call(boss, 'PATCH', '/api/admin/videos/' + two.id, { status: 'draft' });
  ok('管理員把那一集改成草稿', r.status === 200, r.status);
  r = await call(amy, 'GET', tc);
  ok('影片下架後：會員拿不到它的字幕（404）', r.status === 404, r.status);
  r = await call(boss, 'GET', tc);
  ok('影片下架後：管理員還拿得到（200）', r.status === 200, r.status);
  const after = (await catalogOf(amy)).data;
  ok('影片下架後：網站的片庫清單裡沒有那一集，也沒有它的字幕', !after.videos.some((v) => v.id === two.id) && !(await catalogOf(amy)).raw.includes(tc));
} finally {
  server.close();
}
console.log(bad_ ? `\n${bad_} 項沒通過（共 ${ok_ + bad_} 項）` : `\n全部通過（${ok_} 項）`);
process.exit(bad_ ? 1 : 0);
