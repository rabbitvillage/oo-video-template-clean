// AniList 帶入的檢查（FR-030、FR-032）：用一個暫時的資料庫，把「搜尋 → 帶入 → 網站顯示 → 解除連結」整套跑一遍
// 用法：node tests/anilist-api.mjs
// - 查詢在管理端頁面（瀏覽器）做，所以這裡把頁面用的 site/js/anilist-client.js 載進來，配上假的 AniList、Wikidata、維基百科回應；
//   查到的資料再交給後台，後台的 Workers AI 也換成假的（不連網、不花 AI 額度），結果每次都一樣。
// - PikPak 用真的（只讀，帳密從鑰匙圈讀，要先執行過 sh tools/dav-login.sh），因為要有真的影片才能帶入。
// - 不會動到本機開發用的資料庫（.local/oo-video.sqlite）。
// - 這裡檢查不到「正式站的後台能不能連到某個網站」；那要看正式站的執行記錄（Docs/custom-queries/README.md）。
import { execFileSync } from 'node:child_process';
import { rmSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../backend/app.js';
import { openD1 } from '../backend/sqlite-d1.js';
import { hashPassword } from '../backend/auth.js';
import { cleanDescription, pickTags, cleanMedia, cleanWiki } from '../backend/anilist.js';
import FEATURES from '../backend/features.js';

let pass_ = 0, fail_ = 0;
const ok = (name, cond, got) => { cond ? pass_++ : fail_++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '　實際：' + JSON.stringify(got)}`); };

// 後台帶入時會寫一行執行記錄；收起來檢查，不印在畫面上
const logs = [];
for (const k of ['log', 'warn']) { const real = console[k].bind(console); console[k] = (...a) => (String(a[0]).startsWith('[anilist]') ? logs.push(k + ' ' + a.join(' ')) : real(...a)); }

/* ---------- 1. 假的 AniList、Wikidata、維基百科；載入管理端頁面用的查詢程式 ---------- */
const MEDIA = {
  id: 191656, siteUrl: 'https://anilist.co/anime/191656', format: 'TV', episodes: 12, seasonYear: 2026, isAdult: false,
  title: { native: '生徒会にも穴はある！', romaji: 'Seitokai ni mo Ana wa Aru!', english: 'Even the Student Council Has Its Holes!' },
  description: 'This is Fujinasu Academy.<br><br>\nUme Mizunoe joins the student council.\n<br><br>\n(Source: Official Site)',
  coverImage: { extraLarge: 'https://s4.anilist.co/cover.png', large: null }, bannerImage: 'https://s4.anilist.co/banner.jpg',
  tags: [{ name: 'School Club', rank: 100 }, { name: 'Slapstick', rank: 95 }, { name: 'Orphan', rank: 20, isMediaSpoiler: true }, { name: 'Meta', rank: 50 }],
  characters: { nodes: [{ name: { full: 'Ume Mizunoe', native: '水之江梅' } }, { name: { full: 'Komaro Michinoku', native: '陸奥こまろ' } }] },
};
let aniMode = 'ok', wikiDown = false;
const seen = [];
const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const fakeFetch = async (url, init = {}) => {
  url = String(url);
  seen.push({ url, init });
  if (url === 'https://graphql.anilist.co') {
    if (aniMode === 'net') throw new TypeError('Failed to fetch');
    if (aniMode === '429') return reply({ data: null, errors: [{ message: 'Too Many Requests.', status: 429 }] }, 429);
    if (aniMode === '403') return reply({ data: null, errors: [{ message: 'The AniList API has been temporarily disabled.', status: 403 }] }, 403);
    if (aniMode === 'html') return new Response('<html><title>Access denied</title></html>', { status: 403, headers: { 'Content-Type': 'text/html' } });
    if (aniMode === '500') return reply({ data: null, errors: [{ message: 'Internal Server Error', status: 500 }] }, 500);
    const { query, variables } = JSON.parse(init.body);
    // 和真的 AniList 一樣：片名後面帶了副標題（中間有空白）就找不到
    if (query.includes('Page(')) return reply({ data: { Page: { media: variables.s.startsWith('生徒会') && !/\s/.test(variables.s) ? [{ ...MEDIA, coverImage: { medium: 'https://s4.anilist.co/m.png' } }] : [] } } });
    return variables.id === MEDIA.id ? reply({ data: { Media: MEDIA } }) : reply({ data: { Media: null }, errors: [{ message: 'Not Found.', status: 404 }] }, 404);
  }
  if (wikiDown && /wikidata|wikipedia/.test(url)) return reply({ error: 'too many requests' }, 429);
  if (url.includes('wikidata.org') && url.includes('list=search')) return reply({ query: { search: url.includes(encodeURIComponent('P8729=191656')) ? [{ title: 'Q1' }] : [] } });
  // 動畫本身沒有日文維基條目，要經「原作」（P144）找到漫畫的條目
  if (url.includes('wbgetentities') && url.endsWith('ids=Q1')) return reply({ entities: { Q1: { sitelinks: {}, claims: { P144: [{ mainsnak: { datavalue: { value: { id: 'Q2' } } } }] } } } });
  if (url.includes('wbgetentities') && url.endsWith('ids=Q2')) return reply({ entities: { Q2: { sitelinks: { jawiki: { title: '生徒会にも穴はある!' } }, claims: {} } } });
  if (url.includes('ja.wikipedia.org')) return reply({ query: { pages: { 1: { title: '生徒会にも穴はある!', extract: '『生徒会にも穴はある！』は、日本の漫画。\n\n== あらすじ ==\n私立藤成学園の生徒会が舞台。\n\n== 書誌情報 ==\n単行本。' } } } });
  return reply({}, 404);
};
const page = { fetch: fakeFetch, console: { warn() {} } };   // 假的瀏覽器視窗：只有連線與主控台
new Function('window', readFileSync(new URL('../site/js/anilist-client.js', import.meta.url), 'utf8'))(page);
const AL = page.OO_ANILIST;
const fails = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

/* ---------- 2. 不連網的小功能 ---------- */
ok('整理英文介紹：換行標記變成換行，去掉最後的出處說明', cleanDescription('A<br><br>\nB &amp; C<i>!</i>\n<br><br>\n(Source: Official Site)') === 'A\n\nB & C!', cleanDescription('A<br><br>\nB &amp; C<i>!</i>\n<br><br>\n(Source: Official Site)'));
const picked = pickTags([
  { name: 'School Club', rank: 100 }, { name: 'Orphan', rank: 90, isMediaSpoiler: true }, { name: 'Twist', rank: 95, isGeneralSpoiler: true },
  { name: 'Nudity', rank: 82 }, { name: 'Meta', rank: 50 }, { name: 'Shounen', rank: 60 }, { name: 'Sexual Content', rank: 99, isAdult: true }, { name: 'Brand New Tag', rank: 70 },
]);
ok('標籤：不要劇透、不要限制級、只要相關度 60 以上，依相關度排序', picked.map((t) => t.name).join() === 'School Club,Nudity,Brand New Tag,Shounen', picked);
ok('標籤：換成中文；對照表沒有的保留英文', picked.map((t) => t.zh).join() === '社團,裸露,Brand New Tag,少年向', picked);
const wp = AL.wikiParts('冒頭の説明。\n\n== 沿革 ==\n連載の話。\n\n== あらすじ ==\n私立藤成学園が舞台。\n\n== 登場人物 ==\n=== 生徒会 ===\n陸奥こまろ 生徒会庶務。\n\n== 書誌情報 ==\n単行本。');
ok('維基百科：開頭介紹只取第一段', wp.intro === '冒頭の説明。', wp.intro);
ok('維基百科：翻譯參考資料包含劇情與登場人物（含子段落），不含沿革與書誌', wp.ref.includes('藤成学園') && wp.ref.includes('生徒会庶務') && !wp.ref.includes('連載の話') && !wp.ref.includes('単行本'), wp.ref);

// 後台把頁面交來的資料當成外來資料檢查
const dirty = cleanMedia({
  ...MEDIA, siteUrl: 'https://evil.example/anime', coverImage: { extraLarge: 'https://evil.example/x.png', large: 'https://s4.anilist.co/large.png' }, bannerImage: 'javascript:alert(1)',
  title: { native: 'あ'.repeat(1000), romaji: 42 }, episodes: '12', tags: [{ name: 'School Club', rank: '100', isAdult: 'yes' }, { rank: 99 }, null],
  characters: { nodes: [{ name: { full: 'A', native: 'あ' } }, { name: { full: 'B' } }, null] },
});
ok('交來的資料：作品頁連結由後台依代號自己組，不採用交來的網址', dirty.siteUrl === 'https://anilist.co/anime/191656', dirty.siteUrl);
ok('交來的資料：圖片只收 AniList 自己的網址', dirty.cover === 'https://s4.anilist.co/large.png' && dirty.banner === null, { cover: dirty.cover, banner: dirty.banner });
ok('交來的資料：文字有長度上限，型別不對的欄位當作沒有', dirty.title.native.length === 300 && dirty.title.romaji === '' && dirty.episodes === null, { native: dirty.title.native.length, romaji: dirty.title.romaji, episodes: dirty.episodes });
ok('交來的資料：標籤與人名對照表只留完整的項目', dirty.tags.length === 1 && dirty.tags[0].rank === 100 && dirty.tags[0].isAdult === false && dirty.names.join() === 'A = あ', { tags: dirty.tags, names: dirty.names });
ok('交來的資料：沒有作品代號就擋下', [null, {}, { id: 'abc' }, { id: -1 }, 'x'].every((x) => { try { cleanMedia(x); return false; } catch (e) { return e.status === 400; } }));
const cw = cleanWiki({ title: '生徒会にも穴はある!', text: '開頭。', ref: '', url: 'https://evil.example/' });
ok('交來的維基百科：條目連結由後台依條目名稱自己組；沒有內容就當作沒有', cw.url === 'https://ja.wikipedia.org/wiki/' + encodeURIComponent('生徒会にも穴はある!') && cw.ref === '開頭。' && cleanWiki({ title: 'x' }) === null && cleanWiki(null) === null, cw);

/* ---------- 3. 管理端頁面的查詢（假的 AniList、Wikidata、維基百科） ---------- */
let found1 = await AL.search('生徒会にも穴はある');
let list = found1.results;
ok('搜尋：回傳候選（日文名稱、年份、集數、封面），並說明拿什麼字去找', list[0]?.id === 191656 && list[0].native === '生徒会にも穴はある！' && list[0].year === 2026 && list[0].episodes === 12 && !!list[0].cover && found1.used === '生徒会にも穴はある', found1);
const askedBefore = seen.length;
ok('搜尋：沒找到時回傳空的清單；沒打字就不查', (await AL.search('nothing')).results.length === 0 && (await AL.search('   ')).results.length === 0 && seen.length === askedBefore + 1, seen.length - askedBefore);
found1 = await AL.search('生徒会にも穴はある！ 副標題很長的那一種');
ok('搜尋：片名帶副標題找不到時，只用空白前面的主要名稱再找一次，並說明改用了什麼字', found1.results[0]?.id === 191656 && found1.used === '生徒会にも穴はある！', found1);
const two = await AL.search('nothing here');
ok('搜尋：主要名稱也找不到時，回傳空的清單', two.results.length === 0 && two.used === 'nothing here', two);
const found = await AL.collect(191656);
ok('查作品：取得 AniList 的作品資料', found.media.id === 191656 && found.media.tags.length === 4 && found.media.characters.nodes.length === 2, found.media);
ok('查作品：動畫沒有日文維基條目時，經原作找到條目，切出開頭介紹與翻譯參考資料', found.wiki?.title === '生徒会にも穴はある!' && found.wiki.text === '『生徒会にも穴はある！』は、日本の漫画。' && found.wiki.ref.includes('私立藤成学園') && !found.wiki.ref.includes('単行本'), found.wiki);
const sent = seen.filter((x) => x.url === 'https://graphql.anilist.co').map((x) => x.init);
ok('送給 AniList 的只有查詢內容：不帶登入資料，沒有多餘的標頭', sent.length > 0 && sent.every((i) => i.method === 'POST' && i.credentials === undefined && Object.keys(i.headers).sort().join() === 'Accept,Content-Type' && Object.keys(JSON.parse(i.body)).sort().join() === 'query,variables'), sent[0]);

let e;
aniMode = '429'; e = await fails(() => AL.collect(191656));
ok('AniList 查詢次數用完：說明要等一分鐘', e?.status === 429 && e.message.includes('一分鐘後'), e?.message);
aniMode = '403'; e = await fails(() => AL.search('生徒会'));
ok('AniList 拒絕查詢（403）：說明是被拒絕，並附上 AniList 自己的說法', e?.status === 403 && e.message.includes('拒絕') && e.message.includes('temporarily disabled'), e?.message);
aniMode = 'html'; e = await fails(() => AL.search('生徒会'));
ok('AniList 回的不是資料而是擋下的網頁（403）：一樣說明是被拒絕', e?.status === 403 && e.message.includes('拒絕'), e?.message);
aniMode = '500'; e = await fails(() => AL.search('生徒会'));
ok('AniList 故障（500）：說明是對方故障', e?.status === 500 && e.message.includes('故障'), e?.message);
aniMode = 'net'; e = await fails(() => AL.search('生徒会'));
ok('連不上 AniList（網路或瀏覽器擋住）：說明是連不上', e?.status === 0 && e.message.includes('連不上'), e?.message);
aniMode = 'ok';
e = await fails(() => AL.collect(1));
ok('找不到作品：回報找不到', e?.status === 404 && e.message.includes('找不到'), e?.message);
e = await fails(() => AL.collect('abc'));
ok('作品代號不對：擋下來，不去查', e?.status === 400, e?.message);
wikiDown = true;
const noWiki = await AL.collect(191656);
ok('維基百科查不到或被限流：不算失敗，照樣取得作品資料，只是沒有參考資料', noWiki.media.id === 191656 && noWiki.wiki === null, noWiki.wiki);
wikiDown = false;
ok('頁面只查了 AniList、Wikidata、維基百科，沒有連到別的地方', seen.every((x) => /^https:\/\/(graphql\.anilist\.co|www\.wikidata\.org|ja\.wikipedia\.org)(\/|$)/.test(x.url)), [...new Set(seen.map((x) => new URL(x.url).host))]);

/* ---------- 4. 整套流程（暫時的資料庫，真的 PikPak，假的 Workers AI） ---------- */
let aiDown = false, aiInput = null;
const fakeAi = { async run(model, input) { aiInput = { model, input }; if (aiDown) throw new Error('AI 暫時不能用'); return { choices: [{ message: { content: 'ここは私立藤成学園。水之江梅は生徒会に入る。' } }] }; } };

// 記下後台自己連出去的主機：應該只有 PikPak，不會有 AniList 或維基百科
const backendHosts = new Set();
const realFetch = globalThis.fetch;
globalThis.fetch = (u, i) => { try { backendHosts.add(new URL(String((u && u.url) || u)).host); } catch { /* 不是網址 */ } return realFetch(u, i); };

import { keychainName } from '../tools/instance.mjs';
const SERVICE = keychainName('pikpak-webdav');   // 這個版本的 PikPak 帳密（instance.config.json 的 name；sh tools/dav-login.sh 存的）
const sec = (args) => execFileSync('/usr/bin/security', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const acct = (sec(['find-generic-password', '-s', SERVICE]).match(/"acct"<blob>="([^"]*)"/) || [])[1];
const pass = sec(['find-generic-password', '-s', SERVICE, '-w']).replace(/\r?\n$/, '');
const file = join(mkdtempSync(join(tmpdir(), 'oo-anilist-')), 'test.sqlite');
const app = createApp({ origin: 'https://dav.pikpak.ai', auth: 'Basic ' + Buffer.from(acct + ':' + pass).toString('base64'), root: '/Video', mode: 'redirect', db: openD1(file), adminHash: await hashPassword('測試密碼', 1000), ai: fakeAi });
let cookie = '';
const call = async (method, path, body) => {
  const r = await app(new Request('https://site.example' + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body ? JSON.stringify(body) : undefined }));
  const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
  const text = await r.text();
  try { return { status: r.status, data: JSON.parse(text) }; } catch { return { status: r.status, text }; }
};
const catalog = async () => { const r = await call('GET', '/api/catalog.js'); return JSON.parse(r.text.replace(/^window\.OO_CATALOG = /, '').replace(/;\s*$/, '')); };

await catalog();   // 第一次啟動：PikPak 裡的影片自動上架
await call('POST', '/api/admin/login', { password: '測試密碼' });
let s = (await call('GET', '/api/admin/state')).data;
const [a, b] = s.videos.filter((v) => !v.missing);
ok('準備：PikPak 裡至少有兩支影片', !!a && !!b, s.videos.length);
const before = s.videos.find((v) => v.id === a.id);

// 母版預設關著 AniList（backend/features.js）：後台不收、管理端不顯示
ok('預設關著：功能開關是 false，管理端拿到的狀態也寫著沒打開', FEATURES.anilist === false && s.features?.anilist === false, { FEATURES, features: s.features });
let off = await call('POST', `/api/admin/videos/${a.id}/anilist`, found);
const offDel = await call('DELETE', `/api/admin/videos/${a.id}/anilist`);
ok('預設關著：帶入與解除連結的網址都回 404，資料庫沒有寫進任何東西', off.status === 404 && offDel.status === 404 && !(await call('GET', '/api/admin/state')).data.videos.find((x) => x.id === a.id).anilist, [off.status, offDel.status]);
// 下面測打開之後的樣子（只改這個程式裡的開關，不改檔案）
FEATURES.anilist = true;
ok('打開之後：管理端拿到的狀態寫著打開', (await call('GET', '/api/admin/state')).data.features?.anilist === true);

// 單支影片：帶入（頁面查到的資料原樣交給後台）
s = (await call('PATCH', '/api/admin/videos/' + a.id, { form: 'single', title: null, plot: null, year: null })).data;
let r = await call('POST', `/api/admin/videos/${a.id}/anilist`, found);
let v = r.data.videos?.find((x) => x.id === a.id);
ok('帶入（單支影片）：成功，連結在影片上', r.status === 200 && v?.anilist?.id === 191656 && v.anilist.on === 'video', r.data.error || v?.anilist);
ok('片名：沒有手動片名時，沒有 .nfo 片名就用日文原名', v.title === (before.nfo.title || '生徒会にも穴はある！'), v.title);
ok('介紹：用 AI 翻成的日文，記下來源是 AI', v.plot === 'ここは私立藤成学園。水之江梅は生徒会に入る。' && v.plotFrom === 'ai', { plot: v.plot, from: v.plotFrom });
const msg = aiInput && aiInput.input.messages[1].content;
ok('翻譯：交給模型的資料有人名對照表、整理過的英文介紹、維基百科的劇情段落', aiInput?.model === '@cf/qwen/qwen3.8-27b' && msg.includes('Ume Mizunoe = 水之江梅') && msg.includes('This is Fujinasu Academy.\n\nUme Mizunoe joins') && !msg.includes('(Source') && msg.includes('私立藤成学園の生徒会が舞台') && !msg.includes('単行本'), msg);
ok('執行記錄：帶入成功時記一行（作品代號、介紹來源、有沒有維基百科）', logs.some((l) => l.startsWith('log [anilist] 帶入 191656：介紹來源 ai，維基百科 有')), logs);
ok('年份：沒有自己的年份時用 AniList 的', v.year === (before.nfo.year || '2026'), v.year);
const al = r.data;
const group = al.groups.find((g) => g.name === 'AniList');
const autoNames = v.autoTagIds.map((t) => al.tags.find((x) => x.id === t)?.name);
ok('標籤：自動加入，名稱是中文，放在「AniList」分組；劇透與相關度不夠的不加', !!group && autoNames.join() === '社團,鬧劇' && v.autoTagIds.every((t) => al.tags.find((x) => x.id === t).groupId === group.id), { autoNames, groups: al.groups });
ok('標籤：自動加入的不算在「自己加的標籤」裡（管理端改標籤時不會被存進去）', !v.tagIds.some((t) => v.autoTagIds.includes(t)), v.tagIds);
ok('圖片：自己的橫幅優先；沒有才用 AniList 的橫幅', v.banner === (before.banner || 'https://s4.anilist.co/banner.jpg'), v.banner);
ok('圖片：海報卡依序用自己的海報 → 自己的橫幅 → AniList 封面', v.poster === (before.poster || (before.banner ? null : 'https://s4.anilist.co/cover.png')), v.poster);

let c = await catalog();
let cv = c.videos.find((x) => x.id === a.id);
ok('網站：介紹、來源、AniList 連結都送到網站', cv?.plot === v.plot && cv.plotFrom === 'ai' && cv.plotRef?.anilist === 'https://anilist.co/anime/191656' && cv.plotRef.wiki === null, cv);
ok('網站：自動加入的標籤出現在影片與標籤分組裡', cv.tags.includes('社團') && cv.tags.includes('鬧劇') && c.tagGroups.some((g) => g.name === 'AniList' && g.tags.includes('社團')), { tags: cv.tags, groups: c.tagGroups });

// 自己填的介紹優先
s = (await call('PATCH', '/api/admin/videos/' + a.id, { plot: '我自己寫的介紹' })).data;
cv = (await catalog()).videos.find((x) => x.id === a.id);
ok('自己填的介紹優先，網站不會加 AI 翻譯的說明', cv.plot === '我自己寫的介紹' && cv.plotFrom === null && cv.plotRef === null, cv);
s = (await call('PATCH', '/api/admin/videos/' + a.id, { plot: null })).data;

// 系列中的一集：連結在系列上，同系列每一集共用
s = (await call('POST', '/api/admin/series', { name: '生徒会にも穴はある！' })).data;
const sid = s.made;
for (const x of [a, b]) s = (await call('PATCH', '/api/admin/videos/' + x.id, { form: 'episode', seriesId: sid, plot: null })).data;
aiDown = true;   // 這次翻譯失敗：介紹要改用日文維基百科
r = await call('POST', `/api/admin/videos/${b.id}/anilist`, found);
const va = r.data.videos.find((x) => x.id === a.id), vb = r.data.videos.find((x) => x.id === b.id);
ok('系列中的一集：連結在系列上，同系列的另一集也用同一份資料', vb?.anilist?.on === 'series' && va?.anilist?.on === 'series' && va.anilist.id === 191656, { va: va?.anilist, vb: vb?.anilist, err: r.data.error });
ok('系列中的一集：片名仍是系列名稱', va.title === '生徒会にも穴はある！' && vb.title === '生徒会にも穴はある！');
ok('翻譯失敗：介紹改用日文維基百科的開頭，記下來源是維基百科', vb.plot === (vb.nfo.plot || '『生徒会にも穴はある！』は、日本の漫画。') && (vb.nfo.plot ? true : vb.plotFrom === 'wiki'), { plot: vb.plot, from: vb.plotFrom });
ok('執行記錄：翻譯失敗時記下原因（之後才查得到為什麼）', logs.some((l) => l.startsWith('warn [anilist] 帶入 191656：介紹來源 wiki') && l.includes('翻譯出錯：AI 暫時不能用')), logs);
c = await catalog();
cv = c.videos.find((x) => x.id === b.id);
ok('網站：維基百科的介紹帶著條目連結（標示出處與授權用）', cv.plotFrom !== 'wiki' || cv.plotRef?.wiki?.startsWith('https://ja.wikipedia.org/wiki/'), cv.plotRef);
aiDown = false;

// 交來的資料不對、舊版頁面
r = await call('POST', `/api/admin/videos/${b.id}/anilist`, { media: { id: 'abc' } });
ok('交來的資料沒有作品代號：擋下來，原本的資料不動', r.status === 400 && (await call('GET', '/api/admin/state')).data.videos.find((x) => x.id === b.id).anilist?.id === 191656, r.data);
r = await call('POST', `/api/admin/videos/${b.id}/anilist`, { anilistId: 191656 });
ok('舊版頁面（只交作品代號）：請管理員重新整理頁面', r.status === 409 && r.data.error.includes('重新整理'), r.data);
r = await call('GET', '/api/admin/anilist?q=x');
ok('舊版頁面（請後台代為搜尋）：請管理員重新整理頁面', r.status === 409 && r.data.error.includes('重新整理'), r.data);

// 解除連結
s = (await call('DELETE', `/api/admin/videos/${b.id}/anilist`)).data;
const ua = s.videos.find((x) => x.id === a.id);
ok('解除連結（系列）：同系列每一集都不再用 AniList 的資料、自動標籤也拿掉', !ua.anilist && ua.autoTagIds.length === 0 && ua.plotFrom === null && !ua.tags.includes('社團'), ua);
s = (await call('PATCH', '/api/admin/videos/' + a.id, { form: 'single', seriesId: null })).data;
const back = s.videos.find((x) => x.id === a.id);
ok('改回單支影片：影片自己的 AniList 連結還在', back.anilist?.on === 'video', back.anilist);
s = (await call('DELETE', `/api/admin/videos/${a.id}/anilist`)).data;
const gone = s.videos.find((x) => x.id === a.id);
ok('解除連結（單支影片）：片名回到 .nfo（或空白），絕不用檔名', !gone.anilist && gone.title === (gone.nfo.title || null), gone.title);
ok('後台沒有自己連去 AniList、Wikidata 或維基百科（那些由頁面查）', backendHosts.size > 0 && ![...backendHosts].some((h) => /anilist|wikidata|wikipedia/.test(h)), [...backendHosts]);

globalThis.fetch = realFetch;
for (const f of [file, file + '-wal', file + '-shm']) rmSync(f, { force: true });
console.log(`\n${fail_ ? '有 ' + fail_ + ' 項沒通過' : '全部通過'}（共 ${pass_ + fail_} 項）`);
process.exit(fail_ ? 1 : 0);
