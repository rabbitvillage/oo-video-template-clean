// 管理端後台的檢查：用一個暫時的資料庫，把管理功能整套跑一遍（連真的 PikPak，只讀，用到的流量很少）
// 用法：node tests/admin-api.mjs     （帳密從鑰匙圈讀，要先執行過 sh tools/dav-login.sh；不會印出帳密）
// 不需要開任何伺服器；不會動到本機開發用的資料庫（.local/oo-video.sqlite）。
import { execFileSync } from 'node:child_process';
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { parseNfo } from '../backend/pikpak.js';

import { keychainName } from '../tools/instance.mjs';
const SERVICE = keychainName('pikpak-webdav');   // 這個版本的 PikPak 帳密（instance.config.json 的 name；sh tools/dav-login.sh 存的）
const sec = (args) => execFileSync('/usr/bin/security', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const acct = (sec(['find-generic-password', '-s', SERVICE]).match(/"acct"<blob>="([^"]*)"/) || [])[1];
const pass = sec(['find-generic-password', '-s', SERVICE, '-w']).replace(/\r?\n$/, '');
const file = join(mkdtempSync(join(tmpdir(), 'oo-admin-')), 'test.sqlite');
for (const f of [file, file + '-wal', file + '-shm']) rmSync(f, { force: true });

// 資料庫外面包一層計數：後台向資料庫來回了幾趟（一次 batch 算一趟）。第 13 項用它確認「儲存一支影片」不會再排隊問十幾趟
const raw = openD1(file);
let trips = 0;
const counted = (st) => ({ bind: (...a) => counted(st.bind(...a)), all: () => (trips++, st.all()), first: (c) => (trips++, st.first(c)), run: () => (trips++, st.run()), now: () => st.now() });
const db = { prepare: (sql) => counted(raw.prepare(sql)), batch: (list) => (trips++, raw.batch(list)) };   // 留著：第 11 項要直接改資料庫，模擬「檔案被搬走」
// 後台的設定。第 14 項會用同一個資料庫再開幾台後台（模擬 Cloudflare 上的另一台），所以寫成可以重複用的
const CFG = { origin: 'https://dav.pikpak.ai', auth: 'Basic ' + Buffer.from(acct + ':' + pass).toString('base64'), root: '/Video', mode: 'redirect', db, adminHash: await hashPassword('測試密碼', 1000) };
const app = createApp(CFG);
let cookie = '';
// 第四、五個參數（第 14 項用）：換一台後台來問；later 是後台交出來的「回應之後才做的事」
const call = async (method, path, body, on = app, later = null) => {
  const r = await on(new Request('https://site.example' + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined }), later);
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const text = await r.text();
  try { return { status: r.status, data: JSON.parse(text) }; } catch { return { status: r.status, text }; }
};
const catalog = async (on, later) => { const r = await call('GET', '/api/catalog.js', undefined, on, later); return JSON.parse(r.text.replace(/^window\.OO_CATALOG = /, '').replace(/;\s*$/, '')); };
let pass_ = 0, fail_ = 0;
const ok = (name, cond, got) => { cond ? pass_++ : fail_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

// 1. 第一次啟動：現有影片自動上架
let c = await catalog();
ok('第一次啟動：PikPak 裡現有的影片自動上架，網站看得到', c.videos.length >= 1, c.videos.length);
const vid = c.videos[0]?.id;

// 2. 登入
ok('沒登入：管理功能被擋（401）', (await call('GET', '/api/admin/state')).status === 401);
ok('密碼錯：登入失敗（401）', (await call('POST', '/api/admin/login', { password: '錯的' })).status === 401);
ok('密碼對：登入成功，拿到登入狀態', (await call('POST', '/api/admin/login', { password: '測試密碼' })).status === 200 && cookie.startsWith('oo_admin='));
let s = (await call('GET', '/api/admin/state')).data;
ok('登入後：讀得到全部資料，影片是「已上架」', s.videos?.find((v) => v.id === vid)?.status === 'published', s.videos?.map((v) => v.status));

// 3. 系列、標籤
s = (await call('POST', '/api/admin/series', { name: '生徒会にも穴はある！' })).data;
const sid = s.made;
s = (await call('POST', '/api/admin/groups', { name: '類型' })).data;
const gid = s.made;
s = (await call('POST', '/api/admin/tags', { groupId: gid, name: '動畫' })).data;
const tid = s.made;
ok('新增系列、分組、標籤', !!sid && !!gid && !!tid && s.series.length === 1 && s.tags.length === 1);

// 3.5 分類
ok('一開始就有四個分類：動畫、短片、電影、其他', s.categories?.map((c) => c.name).join() === '動畫,短片,電影,其他', s.categories);
s = (await call('POST', '/api/admin/categories', { name: '紀錄片' })).data;
const cid = s.made;
s = (await call('PATCH', '/api/admin/categories/' + cid, { name: '紀錄' })).data;
s = (await call('PUT', '/api/admin/categories', { ids: [cid, ...s.categories.filter((c) => c.id !== cid).map((c) => c.id)] })).data;
ok('分類可以新增、改名、排順序', s.categories[0]?.id === cid && s.categories[0].name === '紀錄' && s.categories.length === 5, s.categories);
s = (await call('PATCH', '/api/admin/videos/' + vid, { categoryId: cid })).data;
c = await catalog();
ok('影片選了分類：網站的片庫清單帶著分類，而且列出全部分類（包含沒有影片的）', s.videos.find((x) => x.id === vid).category === cid && c.videos.find((x) => x.id === vid)?.category === cid && c.categories.map((x) => x.name).join() === '紀錄,動畫,短片,電影,其他', { categories: c.categories });
s = (await call('DELETE', '/api/admin/categories/' + cid)).data;
ok('刪除分類：影片還在，只是變成未分類', s.categories.length === 4 && s.videos.find((x) => x.id === vid).category === null && s.videos.find((x) => x.id === vid).status === 'published');
s = (await call('PUT', '/api/admin/hero', { auto: false, secs: 12 })).data;
c = await catalog();
ok('推薦輪播的設定：存好，網站清單也帶著', s.hero.auto === false && s.hero.secs === 12 && c.hero.auto === false && c.hero.secs === 12, { admin: s.hero, site: c.hero });
await call('PUT', '/api/admin/hero', { auto: true, secs: 8 });

// 4. 改影片：系列中的一集
s = (await call('PATCH', '/api/admin/videos/' + vid, { form: 'episode', seriesId: sid, season: 1, episode: 1, epTitle: '第一話', plot: '介紹文字', tags: [tid] })).data;
const v = s.videos.find((x) => x.id === vid);
ok('改成「系列中的一集」：片名跟著系列名稱，季、集、集名、介紹、標籤都存好', v.form === 'episode' && v.title === '生徒会にも穴はある！' && v.season === 1 && v.episode === 1 && v.epTitle === '第一話' && v.plot === '介紹文字' && v.tags[0] === '動畫', v);
c = await catalog();
const cv = c.videos.find((x) => x.id === vid);
ok('網站的片庫清單：同步出現系列、集數、標籤', cv?.kind === 'episode' && cv.series === sid && cv.title === '生徒会にも穴はある！' && cv.tags?.[0] === '動畫' && c.series[0]?.name === '生徒会にも穴はある！' && c.tagGroups[0]?.tags[0] === '動畫', { cv, series: c.series, tagGroups: c.tagGroups });
ok('網站的片庫清單沒有檔名與網路硬碟位置', !JSON.stringify(c).includes('.mp4') && !JSON.stringify(c).includes('/video/'));

// 5. 錯誤的輸入
ok('季填了文字：被拒絕並說明原因', (await call('PATCH', '/api/admin/videos/' + vid, { season: 'abc' })).data.error === '季與集要填整數');

// 6. 下架、上架
await call('PATCH', '/api/admin/videos/' + vid, { status: 'unpublished' });
c = await catalog();
ok('下架：網站看不到這支影片', !c.videos.some((x) => x.id === vid));
cookie = '';
ok('下架後：沒登入的人拿不到影片內容（404）', (await call('GET', '/media/' + vid)).status === 404);
await call('POST', '/api/admin/login', { password: '測試密碼' });
await call('PATCH', '/api/admin/videos/' + vid, { status: 'published' });
c = await catalog();
ok('重新上架：網站又看得到', c.videos.some((x) => x.id === vid));

// 7. 版位與區塊
s = (await call('PUT', '/api/admin/placements', { featured: [vid], pinned: [vid] })).data;
c = await catalog();
ok('版位：主打與置頂存好，網站清單也有', s.featured[0] === vid && c.featured[0] === vid && c.pinned[0] === vid);
await call('PUT', '/api/admin/sections', { shorts: false, resume: true });
c = await catalog();
ok('區塊開關：網站清單帶著「直式短片不顯示」', c.sections.shorts === false && c.sections.resume === true);
// 7.5 側欄名稱（FR-048）：只存改過的；前後空白去掉、空的不存、不認得的不存、最多 20 個字
const saved = cookie;
cookie = '';
ok('側欄名稱：沒登入不能改（401）', (await call('PUT', '/api/admin/labels', { live: '偷改' })).status === 401);
cookie = saved;
s = (await call('PUT', '/api/admin/labels', { live: '  現場  ', top: '', group: '類型', videos: '長'.repeat(30), bogus: '不認得', shorts: 5 })).data;
c = await catalog();
ok('側欄名稱：網站清單與管理端都帶著改過的名稱（空白、不認得的、不是文字的都不存）', JSON.stringify(c.labels) === JSON.stringify({ videos: '長'.repeat(20), live: '現場', group: '類型' }) && JSON.stringify(s.labels) === JSON.stringify(c.labels), { catalog: c.labels, admin: s.labels });
s = (await call('PUT', '/api/admin/labels', {})).data;
c = await catalog();
ok('側欄名稱：全部清空就回到預設（清單裡沒有任何改過的名稱）', JSON.stringify(c.labels) === '{}' && JSON.stringify(s.labels) === '{}', { catalog: c.labels, admin: s.labels });

// 7.6 影片編號與匯出 .nfo（FR-049）
s = (await call('PATCH', `/api/admin/videos/${vid}`, { code: '  OO-0001  ', plot: '測試介紹 & <說明>', year: '2026' })).data;
c = await catalog();
ok('影片編號：存好（前後空白去掉），管理端與網站的片庫清單都帶著', s.videos?.find((x) => x.id === vid)?.edit?.code === 'OO-0001' && s.videos.find((x) => x.id === vid).code === 'OO-0001' && c.videos.find((x) => x.id === vid)?.code === 'OO-0001', { admin: s.videos?.find((x) => x.id === vid)?.edit, site: c.videos.find((x) => x.id === vid)?.code });
const saved2 = cookie; cookie = '';
ok('匯出 .nfo：沒登入不能下載（401）', (await call('GET', `/api/admin/videos/${vid}/nfo`)).status === 401);
cookie = saved2;
const nfoRes = await app(new Request(`https://site.example/api/admin/videos/${vid}/nfo`, { headers: { cookie } }));
const nfoText = await nfoRes.text();
const me = s.videos.find((x) => x.id === vid);
const stem = decodeURIComponent(me.path.split('/').pop()).replace(/\.[^.]+$/, '');
const disp = nfoRes.headers.get('content-disposition') || '';
ok('匯出 .nfo：是下載的檔案，檔名和影片同名（副檔名 .nfo）', nfoRes.status === 200 && disp.startsWith('attachment') && decodeURIComponent(disp.split("UTF-8''")[1] || '') === stem + '.nfo' && /xml/.test(nfoRes.headers.get('content-type')), { status: nfoRes.status, disp, stem });
const back = parseNfo(nfoText);
const ep = me.form === 'episode';
ok('匯出 .nfo：網站讀得回來，片名、季、集、介紹（含 & 與 <>）、年份、影片編號都和管理端一樣', !!back && back.kind === (ep ? 'episode' : 'movie') && back.code === 'OO-0001' && back.plot === '測試介紹 & <說明>' && back.year === '2026'
  && (ep ? (back.showtitle || null) === (me.title || null) && back.season === me.season && back.episode === me.episode && (back.title || null) === (me.epTitle || null) : (back.title || null) === (me.title || null)), { back, me: { title: me.title, epTitle: me.epTitle, season: me.season, episode: me.episode } });
ok('匯出 .nfo：裡面沒有影片的檔名', !nfoText.includes(stem), nfoText);
ok('匯出 .nfo：還沒匯入或不存在的影片是 404', (await call('GET', '/api/admin/videos/000000000000/nfo')).status === 404);
s = (await call('PATCH', `/api/admin/videos/${vid}`, { code: null, plot: null, year: null })).data;
c = await catalog();
ok('影片編號：清空之後管理端與網站都沒有編號', !s.videos.find((x) => x.id === vid).code && !('code' in c.videos.find((x) => x.id === vid)));
ok('讀 .nfo：<uniqueid type="oo"> 是影片編號，其他種類的 uniqueid 不算', parseNfo('<movie><uniqueid type="imdb">tt1</uniqueid><uniqueid default="true" type="oo">X&amp;1</uniqueid></movie>').code === 'X&1' && parseNfo('<movie><uniqueid type="imdb">tt1</uniqueid></movie>').code === '');

// 8. 片長與畫面大小
await call('POST', `/api/admin/videos/${vid}/facts`, { secs: 1420.5, width: 1920, height: 1080 });
c = await catalog();
ok('片長與畫質存起來，網站清單直接帶著', c.videos.find((x) => x.id === vid)?.secs === 1420.5 && c.videos.find((x) => x.id === vid)?.res === '1080p');

// 9. 擋掉不是 JSON 的請求（別的網站偷送表單）
const r = await app(new Request('https://site.example/api/admin/sections', { method: 'PUT', headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' }, body: 'shorts=1' }));
ok('不是 JSON 的修改請求被擋下（415）', r.status === 415);

// 10. 刪系列：影片的系列欄位清空
s = (await call('DELETE', '/api/admin/series/' + sid)).data;
ok('刪除系列：影片不再屬於任何系列', s.series.length === 0 && s.videos.find((x) => x.id === vid).series === null);

// 11. 檔案在 PikPak 裡被搬到別的資料夾（改成一部作品一個資料夾）：設定跟著走
// 模擬的方法：把資料庫裡這支影片改成「還記著舊的位置與舊的代號」，等於檔案剛從舊位置搬到現在的位置
s = (await call('GET', '/api/admin/state')).data;
const was = s.videos.find((x) => x.id === vid);
const oldId = 'aaaaaaaaaaaa', oldPath = '/Video/' + was.path.split('/').filter(Boolean).pop();
await db.prepare('UPDATE videos SET id = ?, path = ? WHERE id = ?').bind(oldId, oldPath, vid).run();
await db.prepare('UPDATE video_tags SET video_id = ? WHERE video_id = ?').bind(oldId, vid).run();
await db.prepare('UPDATE placements SET video_id = ? WHERE video_id = ?').bind(oldId, vid).run();
await db.prepare('INSERT INTO progress (member_id, video_id, at, secs, done, updated_at) VALUES (?, ?, ?, ?, ?, ?)').bind('m-test', oldId, 300, 1420, 0, new Date().toISOString()).run();
s = (await call('GET', '/api/admin/state?rescan=1')).data;
const now_ = s.videos.find((x) => x.id === vid);
const prog = await db.prepare('SELECT video_id FROM progress WHERE member_id = ?').bind('m-test').first();
ok('檔案搬到別的資料夾：狀態、分類、標籤、片長、版位、觀看進度都接到新的位置，不必重新匯入', !!now_ && !now_.missing && now_.status === was.status && now_.category === was.category && now_.secs === was.secs && JSON.stringify(now_.tags) === JSON.stringify(was.tags) && s.featured[0] === vid && s.pinned[0] === vid && !s.videos.some((x) => x.id === oldId) && prog?.video_id === vid,
  { now: now_ && { status: now_.status, category: now_.category, missing: now_.missing, tags: now_.tags }, was: { status: was.status, category: was.category, tags: was.tags }, featured: s.featured, old: s.videos.some((x) => x.id === oldId), prog });
c = await catalog();
ok('搬完之後網站清單照常有這支影片', c.videos.some((x) => x.id === vid));

// 12. 同一個資料夾＝同一部作品（FR-038）：檔名認季與集、同資料夾自動歸同一個系列、分類與標籤整個系列共用、匯入時自動建立系列
const { episodeOf } = await import('../backend/pikpak.js');
ok('檔名認季與集：S01_E05、_S01_E11、S02E03、舊寫法 E01_07 都認得；沒寫的、片名剛好長得像的不亂認',
  JSON.stringify([episodeOf('作品名 S01_E05'), episodeOf('さくひん_S01_E11'), episodeOf('作品S02E03'), episodeOf('作品名！E01_07'), episodeOf('第一集'), episodeOf('ROSES01E02x'), episodeOf('My Movie 2024')])
  === JSON.stringify([{ season: 1, episode: 5 }, { season: 1, episode: 11 }, { season: 2, episode: 3 }, { season: 1, episode: 7 }, null, null, null]));
const dirOf = (p) => p.replace(/[^/]+$/, '');
const numbersOf = (v) => episodeOf(decodeURIComponent(v.path.split('/').pop()).replace(/\.[^.]+$/, ''));
s = (await call('GET', '/api/admin/state')).data;
const byDir = new Map();
for (const x of s.videos.filter((x) => x.named && x.folder && !x.missing)) byDir.set(dirOf(x.path), (byDir.get(dirOf(x.path)) || []).concat(x));
const g = [...byDir.values()].filter((list) => list.length >= 2).sort((a, b) => a.length - b.length)[0];
if (!g) console.log('（PikPak 裡沒有「同一個資料夾兩支以上、檔名寫了季與集」的影片，第 12 項其餘的檢查跳過）');
else {
  const find = (st, x) => st.videos.find((y) => y.id === x.id);
  const [a, other] = g;
  s = (await call('POST', '/api/admin/series', { name: '同資料夾測試' })).data;
  const sid2 = s.made;
  // 只設定其中一集：系列、分類、標籤（其中一個是還沒有的標籤，用「new:名稱」）
  s = (await call('PATCH', '/api/admin/videos/' + a.id, { form: 'episode', seriesId: sid2, categoryId: 'c-anime', tags: [tid, 'new:共用標籤'] })).data;
  let mates = g.map((x) => find(s, x));
  ok(`只設定資料夾裡的一集：同資料夾另外 ${g.length - 1} 集自動歸進同一個系列，片名跟著系列`, mates.every((m) => m.form === 'episode' && m.series === sid2 && m.title === '同資料夾測試'), mates.map((m) => [m.form, m.series, m.title]));
  ok('分類與標籤整個系列共用：每一集都有（包含用名稱新增的那個標籤）', mates.every((m) => m.category === 'c-anime' && m.tags.includes('動畫') && m.tags.includes('共用標籤')) && s.tags.some((t) => t.name === '共用標籤') && s.series.find((x) => x.id === sid2).categoryId === 'c-anime', mates.map((m) => [m.category, m.tags]));
  // 前面第 4 項在其中一支手動填過季與集：手動填的優先，其餘的才看檔名
  const typed = (m) => m.edit && m.edit.episode != null;
  ok('季與集從檔名來：沒有手動填的每一集，數字和檔名寫的一樣；手動填過的那一支照手動的', mates.filter((m) => !typed(m)).length >= 1 && mates.every((m) => { const e = numbersOf(m); return typed(m) ? m.season === m.edit.season && m.episode === m.edit.episode : m.season === e.season && m.episode === e.episode; }), mates.map((m) => [m.season, m.episode, typed(m) ? '手動' : '檔名']));
  c = await catalog();
  const shown = g.map((x) => c.videos.find((y) => y.id === x.id)).filter(Boolean);
  ok('網站的片庫清單：已上架的各集都帶著系列、分類、標籤、季與集，而且沒有檔名', shown.length >= 1 && shown.every((m) => m.kind === 'episode' && m.series === sid2 && m.category === 'c-anime' && m.tags.includes('共用標籤') && m.season === find(s, m).season && m.episode === find(s, m).episode) && !JSON.stringify(c).includes('.mp4'), shown.map((m) => [m.kind, m.series, m.category, m.episode]));
  // 從另一集改標籤：整個系列一起變；存過之後，那一集的形態與系列寫進資料庫，不再靠推算
  s = (await call('PATCH', '/api/admin/videos/' + other.id, { tags: [tid] })).data;
  mates = g.map((x) => find(s, x));
  const row = await raw.prepare('SELECT form, series_id FROM videos WHERE id = ?').bind(other.id).first();
  ok('從另一集拿掉一個標籤：同系列每一集一起少了它；那一集的形態與系列也寫進了資料庫', mates.every((m) => m.tags.join() === '動畫') && row.form === 'episode' && row.series_id === sid2, { tags: mates.map((m) => m.tags), row });
  // 手動改回單支影片：離開系列，用自己的分類與標籤
  s = (await call('PATCH', '/api/admin/videos/' + other.id, { form: 'single' })).data;
  const solo = find(s, other);
  ok('把其中一集改回「單支影片」：它離開系列，其他集不受影響', solo.form === 'single' && solo.series === null && solo.category === solo.own.categoryId && find(s, a).series === sid2 && find(s, a).tags.join() === '動畫', { form: solo.form, series: solo.series, category: solo.category });

  // 匯入：把這個資料夾的影片全部從資料庫移除（變回「還沒匯入」），系列也刪掉，再整個資料夾匯入
  for (const x of g) await call('DELETE', '/api/admin/videos/' + x.id);
  await call('DELETE', '/api/admin/series/' + sid2);
  s = (await call('GET', '/api/admin/state')).data;
  const fresh = g.map((x) => find(s, x));
  ok('還沒匯入的檔案：檔名有季與集的先當成「系列中的一集」，帶著資料夾的名字，這時還沒有系列', fresh.every((m) => m.status === 'new' && m.form === 'episode' && m.series === null && m.autoSeries === null && m.folder === g[0].folder), fresh.map((m) => [m.status, m.form, m.series, m.folder]));
  const had = s.series.length, name = g[0].folder.trim().slice(0, 60);
  let out = (await call('POST', '/api/admin/import', { ids: g.map((x) => x.id), status: 'draft' })).data;
  const made = out.series.find((x) => x.name === name);
  mates = g.map((x) => find(out, x));
  ok('匯入一整個資料夾：自動建立一個用資料夾名字的系列，每一集都歸進去，季與集從檔名來', !!made && out.series.length === had + 1 && out.joined.join() === made.id && mates.every((m) => m.status === 'draft' && m.form === 'episode' && m.series === made.id && m.title === made.name && m.episode === numbersOf(m).episode), { made, joined: out.joined, mates: mates.map((m) => [m.status, m.series, m.episode]) });
  // 之後才放進同一個資料夾的新集數：先顯示會加入哪個系列，匯入後加入原本的系列，不會多建一個
  await call('DELETE', '/api/admin/videos/' + a.id);
  s = (await call('GET', '/api/admin/state')).data;
  const late = find(s, a);
  out = (await call('POST', '/api/admin/import', { ids: [a.id], status: 'draft' })).data;
  ok('資料夾已經有系列時再匯入一集：匯入前就顯示會加入那個系列，匯入後在裡面，沒有多建一個系列', late.status === 'new' && late.autoSeries === made.id && late.series === made.id && out.series.length === had + 1 && find(out, a).series === made.id && out.joined.join() === made.id, { late: [late.status, late.autoSeries], n: out.series.length });
  s = (await call('PATCH', '/api/admin/videos/' + a.id, { categoryId: 'c-anime' })).data;
  ok('在任何一集選分類：整個系列每一集都是這個分類', g.every((x) => find(s, x).category === 'c-anime') && s.series.find((x) => x.id === made.id).categoryId === 'c-anime');
  s = (await call('DELETE', '/api/admin/categories/c-anime')).data;
  ok('刪除分類：系列（與裡面每一集）變成未分類，影片都還在', g.every((x) => find(s, x) && find(s, x).category === null) && s.series.find((x) => x.id === made.id).categoryId === null);
}

// 13. 編輯時的速度（FR-037）：資料庫來回的趟數，以及儲存時不重新掃描 PikPak
const any = (await call('GET', '/api/admin/state')).data.videos.find((x) => x.status !== 'new' && !x.missing).id;
trips = 0; await call('GET', '/api/admin/state'); const tState = trips;
trips = 0; await call('PATCH', '/api/admin/videos/' + any, { year: '2026' }); const tSave = trips;
trips = 0; await call('PATCH', '/api/admin/videos/' + any, { status: 'published' }); const tToggle = trips;
trips = 0; await catalog(); const tCatalog = trips;
ok('資料庫來回的趟數：讀全部資料 1 趟、網站的片庫清單 1 趟、儲存一支影片與上下架各 3 趟（以前每次二十幾句分開問）', tState === 1 && tCatalog === 1 && tSave === 3 && tToggle === 3, { tState, tCatalog, tSave, tToggle });
let scans = 0;
const realFetch = globalThis.fetch, realNow = Date.now;
globalThis.fetch = (u, o) => { if (o && o.method === 'PROPFIND') scans++; return realFetch(u, o); };
Date.now = () => realNow() + 5 * 60000;   // 假裝過了 5 分鐘：記著的 PikPak 清單早就超過一分鐘
await call('PATCH', '/api/admin/videos/' + any, { year: null }); const scansOnSave = scans;
scans = 0; await call('GET', '/api/admin/state'); const scansOnLoad = scans;
globalThis.fetch = realFetch; Date.now = realNow;
ok('儲存時不重新掃描 PikPak（用記著的清單）；重新整理管理端時才會重掃', scansOnSave === 0 && scansOnLoad > 0, { scansOnSave, scansOnLoad });

// 14. PikPak 的掃描結果存在資料庫，每一台後台共用（FR-039）
// 「另一台後台」＝用同一個資料庫再 createApp 一次：它手上什麼都沒記，就像 Cloudflare 上剛開的一台
const propfinds = async (run) => { let n = 0; const real = globalThis.fetch; globalThis.fetch = (u, o) => { if (o && o.method === 'PROPFIND') n++; return real(u, o); }; try { return { out: await run(), n }; } finally { globalThis.fetch = real; } };
const scanAt = async () => Number((await raw.prepare("SELECT value FROM meta WHERE key = 'scan_at'").first())?.value) || 0;
const full = await propfinds(() => call('GET', '/api/admin/state?rescan=1'));   // 一次完整的掃描要向 PikPak 問幾次（等一下比對用）
const base = await catalog();
const at0 = await scanAt();
ok('掃描結果存進了資料庫（有掃描的時間）', at0 > 0 && full.n > 0, { at0, n: full.n });

const second = createApp(CFG);
let r2 = await propfinds(() => catalog(second));
ok('另一台後台第一次被問片庫清單：不用掃描 PikPak，內容和原本那一台一樣', r2.n === 0 && r2.out.videos.length === base.videos.length && JSON.stringify(r2.out.videos) === JSON.stringify(base.videos), { n: r2.n, videos: r2.out.videos?.length, error: r2.out.error });
const art = (base.videos.find((x) => x.banner || x.logo || x.thumb) || {});
const artUrl = art.thumb || art.banner || art.logo;
const third = createApp(CFG);
if (artUrl && artUrl.startsWith('/art/')) {
  r2 = await propfinds(() => call('GET', artUrl, undefined, third));
  ok('另一台後台第一次被要一張圖：從資料庫查到圖在哪裡，不用掃描 PikPak', r2.n === 0 && [200, 206, 302].includes(r2.out.status), { n: r2.n, status: r2.out.status });
} else console.log('（片庫裡沒有後台給的圖，「另一台後台要一張圖」這一項跳過）');
r2 = await propfinds(() => call('GET', '/art/000000000000', undefined, third));
ok('亂打的圖片代號：404，而且一分鐘內不會為了它重新掃描 PikPak', r2.n === 0 && r2.out.status === 404, { n: r2.n, status: r2.out.status });

// 清單舊了（假裝過了 5 分鐘）：網站的片庫清單照樣馬上用舊的那一份回應，重新掃描交到背景去做
const clock = Date.now;
Date.now = () => clock() + 5 * 60000;
const jobs = [];
const fourth = createApp(CFG);
r2 = await propfinds(async () => { const out = await catalog(second, (job) => jobs.push(job)); const n1 = jobs.length; const other = await catalog(fourth, (job) => jobs.push(job)); await Promise.all(jobs); return { out, other, n1 }; });
const at1 = await scanAt();
ok('清單舊了：片庫清單先用舊的那一份回應（內容不變），重新掃描交到背景；兩台後台同時發現，也只有一台真的去掃', r2.out.out.videos.length === base.videos.length && r2.out.other.videos.length === base.videos.length && r2.out.n1 === 1 && jobs.length === 2 && r2.n === full.n && at1 > at0, { handed: jobs.length, propfinds: r2.n, oneScan: full.n, newer: at1 > at0 });
jobs.length = 0;
r2 = await propfinds(async () => { const out = await catalog(fourth, (job) => jobs.push(job)); await Promise.all(jobs); return out; });
ok('背景掃完之後再問：別台後台拿到的就是新的那一份，不用再掃', r2.n === 0 && jobs.length === 0 && r2.out.videos.length === base.videos.length, { n: r2.n, handed: jobs.length });

// PikPak 連不上（這一台後台連到一個沒有人在聽的位址，不會真的去碰 PikPak）：有上一次的清單就繼續用
Date.now = () => clock() + 15 * 60000;
const broken = createApp({ ...CFG, origin: 'http://127.0.0.1:9' });
const down = (await call('GET', '/api/admin/state', undefined, broken)).data;
const downCat = await catalog(broken);
Date.now = clock;
ok('PikPak 連不上時：管理端寫明連不上，但清單還是上一次讀到的；網站的片庫清單照常有影片', down.source?.ok === false && down.source.error === 'offline' && down.videos.filter((x) => !x.missing).length >= base.videos.length && downCat.videos.length === base.videos.length && !downCat.error, { source: down.source, admin: down.videos?.length, site: downCat.videos?.length, error: downCat.error });

console.log(`\n${fail_ ? '有 ' + fail_ + ' 項沒通過' : '全部通過'}（共 ${pass_ + fail_} 項）`);
process.exitCode = fail_ ? 1 : 0;
for (const f of [file, file + '-wal', file + '-shm']) rmSync(f, { force: true });
