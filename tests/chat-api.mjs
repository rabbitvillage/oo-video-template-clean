// 聊天室的檢查：用 miniflare（和 Cloudflare 上同一個執行環境）把真的聊天室（backend/chat-room.js）開起來，
// 幾個人連上去照規則走一遍；再檢查後台入口對連線的把關。
// 用法：node tests/chat-api.mjs      （不用開任何伺服器；不連網；不會動到任何資料庫）
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startChat } from '../tools/chat-local.mjs';
import { makeWorker } from '../backend/worker-core.js';
import { openD1 } from '../backend/sqlite-d1.js';

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const { mf } = await startChat({ d1: true });
// 會員資料表（聊天室發言前會查這位會員還能不能用）：甲、乙是可以登入的，丙等一下會被停用
const db = await mf.getD1Database('DB');
await db.exec("CREATE TABLE members (id TEXT PRIMARY KEY, status TEXT NOT NULL)");
await db.exec("INSERT INTO members (id, status) VALUES ('m00000000a1', 'active'), ('m00000000b2', 'active'), ('m00000000c3', 'active'), ('m00000000d4', 'active')");

// 一個人連進某一間聊天室。回傳 { got 收到的每一則, say 發言, send 送任意內容, last 最後一則, close }
async function join_(room, who, session = 's1') {
  const res = await mf.dispatchFetch(`http://chat/${room}`, { headers: { Upgrade: 'websocket', 'x-oo-who': encodeURIComponent(JSON.stringify(who)), 'x-oo-session': session } });
  if (res.status !== 101) return { status: res.status };
  const ws = res.webSocket, got = [];
  ws.addEventListener('message', (e) => { try { got.push(JSON.parse(e.data)); } catch { got.push(e.data); } });
  ws.addEventListener('close', (e) => got.push({ t: 'closed', code: e.code }));
  ws.accept();
  await wait(150);
  // last：最後收到的一則（「現在有幾個人」的通知不算，它是有人進出時穿插進來的）；people：最後一次被告知的人數
  const rest = () => got.filter((x) => !(x && x.t === 'n'));
  const people = () => { const x = [...got].reverse().find((y) => y && (y.t === 'n' || y.t === 'hello')); return x ? x.n : undefined; };
  return { status: 101, got, ws, say: (text) => ws.send(JSON.stringify({ t: 'say', text })), send: (data) => ws.send(typeof data === 'string' ? data : JSON.stringify(data)), last: () => rest()[rest().length - 1], people, close: () => ws.close(1000, 'bye') };
}
const A = { id: 'm00000000a1', name: '小甲', role: 'host', post: true, mod: false };
const B = { id: 'm00000000b2', name: '阿明', role: 'member', post: true, mod: false };
const C = { id: 'm00000000c3', name: '小丙', role: 'member', post: true, mod: false };
const BOSS = { id: 'admin', name: '管理員', role: 'admin', post: true, mod: true };
const GUEST = { id: '', name: '', role: 'guest', post: false, mod: false };

try {
  // 1. 連線
  const r = await mf.dispatchFetch('http://chat/room1', { headers: { 'x-oo-who': encodeURIComponent(JSON.stringify(A)) } });
  ok('不是 WebSocket 的請求：不接（426）', r.status === 426, r.status);
  const a = await join_('room1', A), b = await join_('room1', B), g = await join_('room1', GUEST);
  ok('剛連上：告訴你是誰、能不能發言，以及目前的訊息（一開始是空的）', a.got[0]?.t === 'hello' && a.got[0].you.name === '小甲' && a.got[0].you.role === 'host' && a.got[0].you.post === true && a.got[0].list.length === 0, a.got[0]);
  ok('訪客連得上，但標記成不能發言', g.got[0]?.you.role === 'guest' && g.got[0].you.post === false, g.got[0]);

  // 2. 發言
  a.say('大家晚安'); await wait(250);
  const m1 = b.last();
  ok('有人發言：每個人（包含訪客與自己）都收到，帶著暱稱與「主播」的身分', [a, b, g].every((x) => x.last()?.t === 'msg' && x.last().m.text === '大家晚安') && m1.m.name === '小甲' && m1.m.role === 'host' && Number.isInteger(m1.m.id) && m1.m.at > 0, m1);
  ok('送出去的訊息不帶會員代號', !JSON.stringify(m1).includes('m00000000a1'));
  g.say('我是訪客'); await wait(200);
  ok('訪客發言：被擋下並說明原因，別人沒有收到', g.last()?.t === 'err' && g.last().why === 'guest' && b.last().m.text === '大家晚安', g.last());
  b.say('   '); await wait(150);
  ok('空白的訊息：被擋下', b.last()?.t === 'err' && b.last().why === 'empty', b.last());
  b.say('字'.repeat(201)); await wait(150);
  ok('超過 200 個字：被擋下', b.last()?.t === 'err' && b.last().why === 'long', b.last());
  b.say('  第一行\n\n第二行   後面  '); await wait(250);
  ok('換行與連續的空白收成一個空白；剛好 200 個字以內可以送', a.last()?.t === 'msg' && a.last().m.text === '第一行 第二行 後面' && a.last().m.role === 'member', a.last());
  b.say('馬上再一則'); await wait(200);
  ok('同一個人兩秒內連續發言：第二則被擋下', b.last()?.t === 'err' && b.last().why === 'fast', b.last());
  await wait(2000);
  b.say('兩秒後'); await wait(250);
  ok('隔兩秒之後可以再發言', a.last()?.t === 'msg' && a.last().m.text === '兩秒後', a.last());
  b.send('這不是 JSON'); b.send({ t: '怪東西' }); await wait(200);
  ok('看不懂的內容：不理會，也不會壞掉', a.last().m.text === '兩秒後' && b.last().m.text === '兩秒後');
  b.send('ping'); await wait(200);
  ok('連線保持用的 ping：回 pong', b.last() === 'pong', b.last());

  // 3. 後來才進來的人
  const late = await join_('room1', C);
  ok('後來才進來的人：看得到前面的對話，舊的在前', late.got[0].list.map((m) => m.text).join('|') === '大家晚安|第一行 第二行 後面|兩秒後', late.got[0].list);
  const other = await join_('room2', B);
  ok('別場直播是另一間聊天室，看不到這一間的訊息', other.got[0].list.length === 0, other.got[0].list);

  // 4. 刪除
  const boss = await join_('room1', BOSS);
  const target = late.got[0].list[1].id;
  b.send({ t: 'del', id: target }); await wait(200);
  ok('一般會員不能刪訊息', a.last()?.t !== 'del', a.last());
  boss.send({ t: 'del', id: target }); await wait(250);
  ok('管理員刪除一則：每個人都收到「這一則被刪掉了」', [a, b, g].every((x) => x.last()?.t === 'del' && x.last().id === target), a.last());
  const after = await join_('room1', GUEST);
  ok('刪掉之後，新進來的人看不到那一則', after.got[0].list.map((m) => m.text).join('|') === '大家晚安|兩秒後', after.got[0].list);

  // 5. 帳號被停用
  late.say('我還能說話'); await wait(250);
  ok('可以登入的會員：照常發言', a.last()?.t === 'msg' && a.last().m.text === '我還能說話', a.last());
  await db.exec("UPDATE members SET status = 'disabled' WHERE id = 'm00000000c3'");
  await wait(2100);
  late.say('被停用之後'); await wait(400);
  ok('會員被停用之後：原本開著的連線不能再發言，並且被請出去', late.got.some((x) => x.t === 'err' && x.why === 'gone') && late.got.some((x) => x.t === 'closed') && a.last().m.text === '我還能說話', late.got.slice(-3));

  // 6. 只留最近 200 則
  const D = { id: 'm00000000d4', name: '灌水', role: 'member', post: true, mod: false };
  for (let i = 1; i <= 205; i++) { const x = await join_('room3', D); x.say('第 ' + i + ' 則'); await wait(20); x.close(); }
  await wait(300);
  const full = await join_('room3', GUEST);
  ok('只留最近 200 則：發了 205 則，新進來的人拿到第 6 到第 205 則', full.got[0].list.length === 200 && full.got[0].list[0].text === '第 6 則' && full.got[0].list[199].text === '第 205 則', [full.got[0].list.length, full.got[0].list[0]?.text, full.got[0].list[199]?.text]);

  // 7. 換了一場直播
  const next = await join_('room1', A, 's2');
  ok('同一個帳號開了新的一場：上一場的對話清掉，從空的開始', next.got[0].list.length === 0, next.got[0].list);
  next.say('新的一場'); await wait(250);
  const again = await join_('room1', B, 's2');
  ok('同一場再進來的人：對話還在', again.got[0].list.map((m) => m.text).join('|') === '新的一場', again.got[0].list);

  // 7.5 聊天室裡現在有幾個人（直播頁的資訊區顯示，FR-035）。用一間沒人用過的
  const p1 = await join_('room9', A);
  ok('人數：第一個人連上，被告知現在 1 個人', p1.got[0].n === 1, p1.got[0]);
  const p2 = await join_('room9', B);
  ok('人數：第二個人進來，他自己和原本在的人都知道現在 2 個人', p2.got[0].n === 2 && p1.people() === 2, [p2.got[0].n, p1.people()]);
  const p2b = await join_('room9', B);
  ok('人數：同一位會員再開一個分頁，還是 2 個人', p2b.got[0].n === 2 && p1.people() === 2, [p2b.got[0].n, p1.people()]);
  const pg1 = await join_('room9', GUEST), pg2 = await join_('room9', GUEST);
  ok('人數：訪客一條連線算一個（再來兩位訪客就是 4 個人）', pg2.got[0].n === 4 && p1.people() === 4 && pg1.people() === 4, [pg2.got[0].n, p1.people(), pg1.people()]);
  p2b.close(); await wait(300);
  ok('人數：同一位會員關掉其中一個分頁，人數不變', p1.people() === 4 && pg2.people() === 4, [p1.people(), pg2.people()]);
  p2.close(); pg1.close(); await wait(400);
  ok('人數：有人離開，還在的人被告知剩 2 個人', p1.people() === 2 && pg2.people() === 2, [p1.people(), pg2.people()]);
  ok('人數的通知不會被當成聊天訊息（不帶訊息內容）', p1.got.filter((x) => x.t === 'n').every((x) => Object.keys(x).sort().join() === 'n,t'), p1.got.filter((x) => x.t === 'n'));
} finally {
  await mf.dispose();
}

// 8. 後台入口的把關（backend/worker-core.js）。聊天室換成一個只記錄「有沒有被叫到」的替身
{
  const file = join(mkdtempSync(join(tmpdir(), 'oo-chat-')), 'test.sqlite');
  let reached = 0;
  const env = { DB: openD1(file), ASSETS: { fetch: () => new Response('asset') }, CHAT: { getByName: () => ({ fetch: () => { reached++; return new Response('room'); } }) } };
  const worker = makeWorker('Basic dGVzdDp0ZXN0', '');
  const call = (headers) => worker.fetch(new Request('https://site.example/api/chat/l0000000000', { headers }), env);
  ok('入口：不是 WebSocket 的請求不接（426）', (await call({})).status === 426);
  ok('入口：別的網站的頁面發起的連線不接（403）', (await call({ Upgrade: 'websocket', Origin: 'https://evil.example' })).status === 403);
  ok('入口：沒有在播的直播沒有聊天室（404），而且沒有去叫聊天室', (await call({ Upgrade: 'websocket', Origin: 'https://site.example' })).status === 404 && reached === 0, reached);
  for (const f of [file, file + '-wal', file + '-shm']) rmSync(f, { force: true });
}

console.log(`\n${fail ? '有 ' + fail + ' 項沒通過' : '全部通過'}（共 ${pass + fail} 項）`);
process.exit(fail ? 1 : 0);
