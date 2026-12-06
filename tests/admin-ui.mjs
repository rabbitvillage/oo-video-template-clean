// 管理端畫面的檢查：自己開一台開發伺服器（4176，暫時的資料庫、測試用的管理員密碼），用滑鼠點、打字，把主要流程走一遍
// 用法：node tests/admin-ui.mjs     （連真的 PikPak，只讀；帳密從鑰匙圈讀，要先執行過 sh tools/dav-login.sh）
// 不會動到本機開發用的資料庫（.local/oo-video.sqlite）。
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const PORT = 4176, PASSWORD = 'test-only-' + '密碼';
const UI_TMP = mkdtempSync(join(tmpdir(), 'oo-ui-'));
const server = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], {
  // OO_R2：暫時的模擬 R2。管理端會在背景截第一幀存進 R2（FR-047），不要寫進這台電腦共用的 .local/r2
  env: { ...process.env, OO_DB: join(UI_TMP, 'ui.sqlite'), OO_R2: join(UI_TMP, 'bucket'), ADMIN_PASSWORD: PASSWORD, NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((ok, bad) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) ok(); });
  server.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});

// 先註冊一位會員：「會員」那一頁要有人，才能檢查「綁定直播」（暫時的資料庫，檢查完就丟掉）
await fetch(`http://localhost:${PORT}/api/auth/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'live-test@example.com', name: '測試主播', password: 'password123' }) });

let pass = 0, fail = 0;
const t = (name, ok, got) => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const b = await open({ url: `http://localhost:${PORT}/admin.html`, width: 1440, height: 900, dpr: 1, wait: 1500 });
const run = (js) => b.run(js);
const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
const click = async (sel, wait = 800) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; };
const type = (sel, text) => run(`const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
const key = (sel, k) => run(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true })); return true;`);

try {
  console.log('\n管理端：登入');
  t('沒登入：出現登入畫面，看不到管理內容', await run(`return !!document.querySelector('.gate #pw') && !document.querySelector('#side .nav');`));
  await type('#pw', '錯的密碼');
  await click('#login button', 1500);
  t('密碼錯：留在登入畫面，寫出「密碼不對」', await run(`return document.querySelector('#err')?.textContent === '密碼不對。';`), await run(`return document.querySelector('#err')?.textContent;`));
  await type('#pw', PASSWORD);
  await click('#login button', 4000);
  t('密碼對：進到「影片」，側欄光標在「影片」', await run(`return !document.querySelector('.gate') && document.querySelector('#side .nav__item.is-on')?.dataset.view === 'videos';`));

  console.log('\n管理端：影片');
  const first = await run(`return { rows: document.querySelectorAll('.row').length, state: document.querySelector('.row .state')?.textContent.trim() };`);
  t('第一次使用：PikPak 裡現有的影片自動上架', first.rows >= 1 && first.state.startsWith('已上架'), first);
  t('沒選影片時，右邊寫著怎麼用', await run(`return document.querySelector('#edit .edit__empty')?.textContent.includes('點一支影片');`));
  await click('.row[data-id] .row__title', 1000);
  const ed = await run(`return { sel: !!document.querySelector('.row.is-sel'), file: document.querySelector('.edit__file')?.textContent, save: document.querySelector('#edit [data-act="save"]')?.disabled };`);
  t('點一支影片：編輯面板打開，那一列標成選取，檔案位置是看得懂的文字，還沒修改時不能按儲存', ed.sel && /PikPak：\/video\/.+\.mp4/.test(ed.file) && !ed.file.includes('%') && ed.save === true, ed);
  const quiet = await run(`const f = [...document.querySelectorAll('#edit input, #edit textarea, #edit select, #q')]; return { n: f.length, ok: f.every((el) => el.hasAttribute('data-1p-ignore') && el.getAttribute('autocomplete') === 'off') };`);
  t('編輯面板與搜尋的每個欄位都標了「密碼管理工具請忽略」，不會跳出自動填入', quiet.n >= 8 && quiet.ok, quiet);
  await run(`const s = document.querySelector('#f-cat'); s.value = 'c-anime'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await click('#edit .seg__item[data-value="episode"]', 700);
  await run(`const s = document.querySelector('#f-series'); s.value = '__new'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await b.sleep(500);
  await type('#f-newseries', '測試作品');
  await click('[data-act="make-series"]', 1200);
  await type('#f-season', '2'); await type('#f-episode', '3'); await type('#f-ep', '測試集名');
  await type('#f-tag', '測試標籤'); await key('#f-tag', 'Enter'); await b.sleep(300);
  t('改成「系列中的一集」：系列、季、集、標籤都填好，可以按儲存', await run(`return document.querySelector('#f-series').selectedOptions[0]?.textContent === '測試作品' && document.querySelector('#title-fold').classList.contains('is-closed') && [...document.querySelectorAll('#tagbox .chip')].some((c) => c.textContent.includes('測試標籤')) && !document.querySelector('#edit [data-act="save"]').disabled;`));
  await click('#edit .edit__x', 900);
  t('還沒儲存就關閉：面板不關，提醒「有修改還沒儲存」', await run(`return !!document.querySelector('.edit__dirty') && !!document.querySelector('#f-series');`));
  await click('.edit__dirty [data-act="save"]', 2000);
  const saved = await run(`return { title: document.querySelector('.row .row__title')?.textContent, meta: document.querySelector('.row .row__meta')?.textContent, chips: [...document.querySelectorAll('.row .chip')].map((c) => c.textContent), toast: document.querySelector('.toast')?.textContent };`);
  t('儲存：清單上的片名變成系列名稱，第二行是「動畫 · 第 2 季 · 第 3 集　測試集名」，標籤出現', saved.title === '測試作品' && saved.meta.startsWith('動畫 · 第 2 季 · 第 3 集　測試集名') && saved.chips.includes('測試標籤'), saved);
  t('清單與編輯面板都不拿影片本身當小圖（會讓畫面停住，FR-037）；沒有圖的放影片圖示', await run(`return document.querySelectorAll('#view video, #edit video').length === 0 && [...document.querySelectorAll('#list .mini')].every((m) => m.querySelector('img, .mini__none'));`), await run(`return document.querySelectorAll('#view video, #edit video').length;`));
  // 同一個資料夾＝同一部作品（FR-038）：剛剛只設定了第一列那一集，同資料夾、檔名寫了季與集的其他影片應該一起歸進「測試作品」
  const firstId = await run(`return document.querySelector('#list .row').dataset.id;`);
  const fam = await run(`const st = await (await fetch('/api/admin/state')).json(); const dir = (v) => v.path.replace(/[^/]+$/, ''); const me = st.videos.find((v) => v.id === ${JSON.stringify(firstId)});
    const mates = st.videos.filter((v) => v.named && dir(v) === dir(me) && v.id !== me.id);
    return { named: me.named, n: mates.length, series: mates.every((v) => v.form === 'episode' && v.series === me.series && v.title === '測試作品'), shared: mates.every((v) => v.category === 'c-anime' && v.tags.includes('測試標籤')),
      numbers: mates.every((v) => { const m = decodeURIComponent(v.path).match(/S(\\d+)[\\s._-]?E(\\d+)(?=\\.[^.]+$)/i) || decodeURIComponent(v.path).match(/E(\\d+)_(\\d+)(?=\\.[^.]+$)/i); return m && v.season === Number(m[1]) && v.episode === Number(m[2]); }),
      rows: [...document.querySelectorAll('#list .row')].filter((r) => r.querySelector('.row__title').textContent === '測試作品').length, label: [...document.querySelectorAll('#edit .js-shared')].map((x) => x.textContent) };`);
  if (fam.named && fam.n >= 1) {
    t(`只設定一集：同資料夾另外 ${fam.n} 集自動歸進同一個系列，片名、分類、標籤都一樣，季與集各自從檔名來`, fam.series && fam.shared && fam.numbers && fam.rows === fam.n + 1, fam);
    t('編輯面板上，分類與標籤寫著「整個系列共用」', fam.label.join() === '整個系列共用,整個系列共用', fam.label);
  } else console.log('  （PikPak 裡第一支影片的資料夾沒有其他「檔名寫了季與集」的影片，「同資料夾歸同一系列」這兩項跳過）');
  await click('#edit .edit__x', 1000);
  t('關閉面板：回到「點一支影片」', await run(`return !!document.querySelector('#edit .edit__empty') && !document.querySelector('.row.is-sel');`));

  // 過渡動畫進行中的點擊（FR-037）：動畫期間瀏覽器點不到參與動畫的東西，以前這幾下會被吃掉。用真的滑鼠點，不是程式呼叫 click
  const selected = () => run(`return [...document.querySelectorAll('#list .row')].findIndex((r) => r.classList.contains('is-sel')) + 1;`);
  if (await run(`return document.querySelectorAll('#list .row').length >= 3;`)) {
    const pts = [];
    for (const n of [1, 2, 3]) pts.push(await center(`#list .row:nth-child(${n}) .row__title`));
    for (const p of pts) { await b.click(p[0], p[1]); await b.sleep(120); }
    await b.sleep(900);
    t('動畫還在跑就連點第 1、2、3 列（間隔 0.12 秒）：每一下都算數，最後打開的是第 3 列', await selected() === 3, await selected());
    const p2 = await center('#list .row:nth-child(2) .row__title'); await b.click(p2[0], p2[1]); await b.sleep(150);
    const py = await center('#f-year'); await b.click(py[0], py[1]); await b.sleep(700);
    t('換到第 2 列後 0.15 秒就點面板裡的「年份」欄位：游標進得去', await run(`return document.activeElement && document.activeElement.id === 'f-year';`) && await selected() === 2, await run(`return document.activeElement && (document.activeElement.id || document.activeElement.tagName);`));
    await click('#edit .edit__x', 1000);
  } else console.log('  （影片不到 3 支，「動畫中連點」這兩項跳過）');

  await click('.row [data-toggle]', 1500);
  t('按開關下架：狀態變「已下架」', await run(`return document.querySelector('.row .state')?.textContent.trim().startsWith('已下架');`));
  let cat = await (await fetch(`http://localhost:${PORT}/api/catalog.js`)).text();
  // 同資料夾的其他集也叫「測試作品」而且還在架上，所以要用這一支的代號來看，不能看片名
  t('下架後：網站的片庫清單裡沒有它', !cat.includes(`"id":"${firstId}"`) && /"id":"[0-9a-f]{12}"/.test(cat));
  await click('.row [data-toggle]', 1500);
  cat = await (await fetch(`http://localhost:${PORT}/api/catalog.js`)).text();
  t('再按一次上架：網站的片庫清單有分類、系列、集數與標籤', cat.includes('"title":"測試作品"') && cat.includes('"season":2') && cat.includes('測試標籤') && cat.includes('"category":"c-anime"'));

  await click('.seg__item[data-value="draft"]', 900);
  t('篩選「草稿」：沒有符合的影片', await run(`return document.querySelectorAll('#list .row').length === 0 && !!document.querySelector('#list .empty');`));
  await click('.seg__item[data-value="all"]', 900);

  console.log('\n管理端：影片編號與匯出 .nfo（FR-049）');
  await click(`.row[data-id="${firstId}"] .row__title`, 1200);
  t('編輯面板最上面（檔案位置下面）有「影片編號」欄位', await run(`const f = document.querySelector('#f-code'); return !!f && document.querySelector('.edit__file').nextElementSibling.contains(f);`));
  await type('#f-code', 'OO-0001');
  await run(`document.querySelector('[data-nfo]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`); await b.sleep(300);
  await click('[data-nfo]', 900);
  t('還沒儲存就按「匯出 .nfo」：不下載，提醒先儲存', await run(`return !!document.querySelector('.edit__dirty') && document.querySelector('.toast')?.textContent.includes('先儲存');`), await run(`return document.querySelector('.toast')?.textContent;`));
  await click('.edit__dirty [data-act="save"]', 2000);
  const nfoGot = await run(`const a = document.querySelector('[data-nfo]'); const r = await fetch(a.href); return { href: a.getAttribute('href'), dl: a.hasAttribute('download'), status: r.status, disp: r.headers.get('content-disposition'), text: await r.text() };`);
  t('儲存之後：「匯出 .nfo」下載的檔案寫著影片編號與系列、季、集', nfoGot.dl && nfoGot.status === 200 && /^attachment/.test(nfoGot.disp) && nfoGot.text.includes('<uniqueid type="oo" default="true">OO-0001</uniqueid>') && nfoGot.text.includes('<showtitle>測試作品</showtitle>') && nfoGot.text.includes('<season>2</season>'), nfoGot);
  await click('#edit .edit__x', 900);
  const page = await open({ url: `http://localhost:${PORT}/watch.html?v=${firstId}`, width: 1440, height: 900, dpr: 1, wait: 3000 });
  const shown = await page.run(`return { code: document.querySelector('#file-code')?.textContent, hidden: document.querySelector('#file')?.hidden };`);
  page.close();
  t('播放頁的「檔案資訊」多一行「編號　OO-0001」', shown.code === '編號　OO-0001' && shown.hidden === false, shown);

  console.log('\n管理端：版位、標籤與系列、匯入');
  await click('#side [data-view="placements"]', 1200);
  t('換到「版位」：側欄光標跟著移動', await run(`return document.querySelector('#side .nav__item.is-on')?.dataset.view === 'placements';`));
  await run(`const s = document.querySelector('[data-add="featured"]'); s.value = s.options[1]?.value || ''; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await b.sleep(1500);
  t('加入首頁推薦輪播：清單出現這支影片，編號 1', await run(`return document.querySelector('[data-sortable="featured"] .order__n')?.textContent === '1';`));
  await click('[data-hero-auto]', 1500);
  cat = await (await fetch(`http://localhost:${PORT}/api/catalog.js`)).text();
  t('關掉「自動輪播」：秒數選單變成不能選，網站清單帶著這個設定', cat.includes('"hero":{"auto":false') && await run(`return document.querySelector('#hero-secs').disabled;`));
  await click('[data-hero-auto]', 1500);
  await click('[data-section="shorts"]', 1500);
  cat = await (await fetch(`http://localhost:${PORT}/api/catalog.js`)).text();
  t('關掉「直式短片」：網站清單帶著這個設定', cat.includes('"shorts":false'));
  await click('#side [data-view="taxonomy"]', 1200);
  // 分類是整個系列共用的：只在一集選了「動畫」，同系列每一集都算在「動畫」裡（FR-038）
  const inAnime = 1 + (fam.named ? fam.n : 0);
  t(`分類：列出四個分類，「動畫」裡有 ${inAnime} 支影片（「測試作品」整個系列）`, await run(`const rows = [...document.querySelectorAll('[data-sortable="categories"] .name')]; return rows.map((r) => r.querySelector('input').value).join() === '動畫,短片,電影,其他' && rows[0].querySelector('.count').textContent === '${inAnime} 支';`), await run(`return [...document.querySelectorAll('[data-sortable="categories"] .name')].map((r) => r.querySelector('input').value + r.querySelector('.count').textContent);`));
  await type('#new-category-name', '紀錄片'); await click('[data-act="add-category"]', 1500);
  t('新增分類「紀錄片」：出現在清單最後', await run(`return [...document.querySelectorAll('[data-sortable="categories"] input')].pop()?.value === '紀錄片';`));
  await click('[data-sortable="categories"] .name:last-child [data-del]', 500);
  await click('[data-sortable="categories"] .name:last-child [data-del]', 1500);
  t('刪除要按兩次：按兩次之後「紀錄片」不見了', await run(`return [...document.querySelectorAll('[data-sortable="categories"] input')].map((x) => x.value).join() === '動畫,短片,電影,其他';`));
  // 側欄名稱（FR-048）：在管理端改「直播」與小標題「分類」，網站的側欄跟著變；清空就回到預設
  const setLabel = (k, v) => run(`const el = document.querySelector('[data-label="${k}"]'); el.value = ${JSON.stringify(v)}; el.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  t('側欄名稱：列出五個固定項目，沒改過的是空的、預設名稱寫在框裡', await run(`const f = [...document.querySelectorAll('[data-label]')]; return f.map((x) => x.dataset.label).join() === 'top,videos,shorts,group,live' && f.every((x) => !x.value) && f.map((x) => x.placeholder).join() === '首頁,影片,直式短片,分類,直播';`), await run(`return [...document.querySelectorAll('[data-label]')].map((x) => [x.dataset.label, x.value, x.placeholder]);`));
  await setLabel('live', '現場節目'); await b.sleep(1200);
  await setLabel('group', '影片類型'); await b.sleep(1200);
  await setLabel('top', '<b>總覽</b>'); await b.sleep(1200);
  cat = await (await fetch(`http://localhost:${PORT}/api/catalog.js`)).text();
  t('側欄名稱：改了「直播」「分類」「首頁」，網站清單帶著改過的名稱', cat.includes('"labels":{"top":"<b>總覽</b>","live":"現場節目","group":"影片類型"}'), cat.match(/"labels":\{[^}]*\}/)?.[0]);
  const site = await open({ url: `http://localhost:${PORT}/index.html`, width: 1440, height: 900, dpr: 1, wait: 2500 });
  const side = await site.run(`return { live: document.querySelector('#side [data-nav="live"]')?.textContent.trim(), group: document.querySelector('#side .nav__label')?.textContent, top: document.querySelector('#side [data-nav="top"]')?.textContent.trim(), bold: !!document.querySelector('#side [data-nav="top"] b'), videos: document.querySelector('#side [data-nav="videos"]')?.textContent.trim(), dock: document.querySelector('#dock [data-nav="top"]')?.textContent.trim() };`);
  site.close();
  t('網站側欄：「現場節目」「影片類型」「<b>總覽</b>」照原樣顯示（不當成網頁標記），沒改的「影片」照舊', side.live === '現場節目' && side.group === '影片類型' && side.top === '<b>總覽</b>' && !side.bold && side.videos === '影片' && side.dock === '<b>總覽</b>', side);
  for (const k of ['live', 'group', 'top']) { await setLabel(k, '   '); await b.sleep(1200); }
  cat = await (await fetch(`http://localhost:${PORT}/api/catalog.js`)).text();
  t('側欄名稱：清空就回到預設（清單裡沒有改過的名稱，框裡也是空的）', cat.includes('"labels":{}') && await run(`return [...document.querySelectorAll('[data-label]')].every((x) => !x.value);`), cat.match(/"labels":\{[^}]*\}/)?.[0]);
  // 上面多了「側欄名稱」那一塊（FR-048），「新增分組」可能在畫面外：先捲到看得到的地方再點
  await run(`document.querySelector('[data-act="add-group"]').scrollIntoView({ block: 'center', behavior: 'instant' }); return true;`); await b.sleep(300);
  t('「新增分組」按鈕在畫面裡（捲過去之後）', await run(`const r = document.querySelector('[data-act="add-group"]').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight;`));
  await type('#new-group-name', '測試分組'); await click('[data-act="add-group"]', 1500);
  t('標籤與系列：新增分組，系列與標籤也都列出來', await run(`return [...document.querySelectorAll('.group__head input')].some((x) => x.value === '測試分組') && [...document.querySelectorAll('[data-sortable="series"] input')].some((x) => x.value === '測試作品') && [...document.querySelectorAll('.group .chip')].some((x) => x.textContent.includes('測試標籤'));`));
  await click('#side [data-view="import"]', 1200);
  t('匯入：列出還沒匯入的檔案（沒有時寫明怎麼做）', await run(`return document.querySelectorAll('[data-pick]').length > 0 || !!document.querySelector('.list .empty');`));

  // 匯入一整個資料夾（FR-038）：找一個「不是測試作品那個」的資料夾，把它的影片從資料庫移除（變回還沒匯入），再用畫面匯入
  const folder = await run(`const st = await (await fetch('/api/admin/state')).json(); const dir = (v) => v.path.replace(/[^/]+$/, ''); const me = st.videos.find((v) => v.id === ${JSON.stringify(firstId)});
    const groups = new Map(); for (const v of st.videos.filter((v) => v.named && v.folder && !v.missing && dir(v) !== dir(me))) groups.set(dir(v), (groups.get(dir(v)) || []).concat(v));
    const g = [...groups.values()].filter((x) => x.length >= 2).sort((a, b) => a.length - b.length)[0];
    if (!g) return null;
    for (const v of g) await fetch('/api/admin/videos/' + v.id, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: '{}' });
    return { name: g[0].folder, n: g.length, ids: g.map((v) => v.id) };`);
  if (folder) {
    await run(`location.reload(); return true;`);
    await b.sleep(3500);
    const listed = await run(`const rows = [...document.querySelectorAll('.pick')]; return { n: rows.length, videos: document.querySelectorAll('#view video').length, meta: rows.map((r) => r.querySelector('.row__meta').textContent), sorted: rows.map((r) => Number((r.querySelector('.row__meta').textContent.match(/第 (\\d+) 集/) || [])[1])) };`);
    t(`匯入頁：列出那個資料夾的 ${folder.n} 個檔案，每一列寫著第幾季第幾集與「建立系列「資料夾名」」，照集數排，不用影片當小圖`, listed.n === folder.n && listed.videos === 0 && listed.meta.every((m) => /第 \d+ 季 · 第 \d+ 集，建立系列「/.test(m) && m.includes(folder.name)) && listed.sorted.every((n, i) => !i || n >= listed.sorted[i - 1]), listed);
    await run(`document.querySelectorAll('.pick').forEach((el) => { el.__same = true; }); return true;`);
    await click('.pick:nth-child(1) .row__title', 500);
    const one = await run(`const rows = [...document.querySelectorAll('.pick')]; return { on: rows.filter((r) => r.classList.contains('is-on')).length, aria: rows[0].getAttribute('aria-checked'), same: rows.every((r) => r.__same === true), count: document.querySelector('#pick-count').textContent, canImport: !document.querySelector('[data-act="import-draft"]').disabled };`);
    t('勾一個檔案：只有那一列打勾、底下寫「已選 1 個」、匯入按鈕可以按；整頁沒有重畫（每一列還是原來那一個）', one.on === 1 && one.aria === 'true' && one.same && one.count.startsWith('已選 1 個') && one.canImport, one);
    await click('[data-act="pick-all"]', 500);
    const all = await run(`const rows = [...document.querySelectorAll('.pick')]; return { on: rows.filter((r) => r.classList.contains('is-on')).length, same: rows.every((r) => r.__same === true), count: document.querySelector('#pick-count').textContent, box: document.querySelector('[data-act="pick-all"]').classList.contains('is-on') };`);
    t('按全選：全部打勾，一樣沒有重畫', all.on === folder.n && all.same && all.count.startsWith(`已選 ${folder.n} 個`) && all.box, all);
    await click('[data-act="import-draft"]', 2000);
    const imported = await run(`const st = await (await fetch('/api/admin/state')).json(); const ids = ${JSON.stringify(folder.ids)}; const vs = ids.map((id) => st.videos.find((v) => v.id === id)); const s = st.series.find((x) => x.name === ${JSON.stringify(folder.name.trim().slice(0, 60))});
      return { toast: document.querySelector('.toast')?.textContent || '', series: !!s, all: !!s && vs.every((v) => v.status === 'draft' && v.form === 'episode' && v.series === s.id && v.title === s.name && v.season != null && v.episode != null), left: document.querySelectorAll('.pick').length };`);
    t('匯入成草稿：提示寫出歸到哪個系列；自動建立用資料夾名字的系列，每一集都在裡面，季與集已經有了', imported.toast.includes(`已匯入 ${folder.n} 支影片，歸到系列「`) && imported.series && imported.all && imported.left === 0, imported);
  } else console.log('  （PikPak 裡沒有第二個「兩支以上、檔名寫了季與集」的資料夾，「匯入一整個資料夾」這幾項跳過）');
  await click('#side [data-view="members"]', 1000);
  t('會員：有「註冊方式」與「會員名單」', await run(`return !!document.querySelector('[data-name="registration"]') && [...document.querySelectorAll('.box h2')].some((h) => h.textContent === '會員名單');`));

  console.log('\n管理端：會員的直播（一個帳號一個直播，從待用的即時輸入挑）');
  const liveBtn = '.member [data-mact^="live:"]';
  const saveBtn = '.member [data-mact^="live-save:"]';
  const before = await run(`const m = document.querySelector('.member'), f = m && m.querySelector('.member__live'); return { n: document.querySelectorAll('.member').length, btn: m?.querySelector('[data-mact^="live:"]')?.textContent, closed: f?.classList.contains('is-closed'), inert: f?.firstElementChild.inert, h: f?.getBoundingClientRect().height };`);
  t('會員那一列有「綁定直播」；設定平常收著，不佔高度', before.n === 1 && before.btn === '綁定直播' && before.closed === true && before.inert === true && before.h === 0, before);
  await click(liveBtn, 900);
  const opened = await run(`const f = document.querySelector('.member__live'); return { closed: f.classList.contains('is-closed'), inert: f.firstElementChild.inert, h: Math.round(f.getBoundingClientRect().height), expanded: document.querySelector('.member [data-mact^="live:"]').getAttribute('aria-expanded'), quiet: [...f.querySelectorAll('input')].every((el) => el.hasAttribute('data-1p-ignore')) };`);
  t('按「綁定直播」：設定展開，欄位不會跳出密碼管理工具', !opened.closed && !opened.inert && opened.h > 40 && opened.expanded === 'true' && opened.quiet, opened);
  // 這一段讀出選單現在的樣子：能不能選、列了哪些名字、選著哪一個、說明寫什麼
  const liveSet = () => run(`const f = document.querySelector('.member__live'), s = f.querySelector('[data-live-input]'); return { tag: s.tagName, disabled: s.disabled, options: [...s.options].map((o) => o.textContent), value: s.value, note: f.querySelector('.live-set__note').textContent, closed: f.classList.contains('is-closed'), toast: document.querySelector('.toast')?.textContent || '' };`);
  const empty = await liveSet();
  t('還沒有待用的即時輸入：選單不能選，說明寫出要在這台電腦執行哪一個指令再建一批', empty.tag === 'SELECT' && empty.disabled && empty.options.join() === '沒有待用的即時輸入' && empty.note.includes('node tools/stream-inputs.mjs create 5'), empty);
  await click(saveBtn, 1200);
  const stuck = await liveSet();
  t('沒有待用的時候按儲存：說明為什麼不行，設定還開著', stuck.toast.includes('沒有待用的即時輸入') && !stuck.closed, stuck);

  // 交一份清單給後台（tools/stream-inputs.mjs 做的就是這件事），重新整理頁面之後管理端就看得到
  const IN_A = 'ab'.repeat(16), IN_B = 'cd'.repeat(16);
  const put = await run(`const r = await fetch('/api/admin/live-inputs', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ inputs: [{ id: '${IN_A}', name: 'oo-video-live-01' }, { id: '${IN_B}', name: 'oo-video-live-02' }] }) }); return r.status;`);
  await run(`location.reload(); return true;`);
  await b.sleep(3500);
  await click('#side [data-view="members"]', 1000);
  await click(liveBtn, 900);
  const two = await liveSet();
  t('清單裡有兩個待用：選單列出它們的名字（不是識別碼），說明寫「還有 2 個待用」', put === 200 && !two.disabled && two.options.join() === '選一個即時輸入…,oo-video-live-01,oo-video-live-02' && two.value === '' && two.note.includes('還有 2 個待用') && !two.note.includes(IN_A.slice(0, 8)), { put, ...two });
  await click(saveBtn, 1200);
  const unpicked = await liveSet();
  t('沒選就按儲存：提醒先選一個，設定還開著', unpicked.toast === '先選一個即時輸入' && !unpicked.closed, unpicked);
  await run(`const s = document.querySelector('[data-live-input]'); s.value = '${IN_A}'; s.dispatchEvent(new Event('change', { bubbles: true })); return true;`);
  await type('[data-live-title]', '測試節目');
  await type('[data-live-about]', '邊吃湯圓邊聊這一季的新番。'); await type('[data-live-bio]', '平常放動畫。');
  await click(saveBtn, 1800);
  const bound = await run(`const m = document.querySelector('.member'); return { chip: m.querySelector('[data-live-chip]')?.textContent, btn: m.querySelector('[data-mact^="live:"]').textContent, closed: m.querySelector('.member__live').classList.contains('is-closed'), remove: !!m.querySelector('[data-mact^="live-remove:"]') };`);
  t('選一個再儲存：這個帳號出現「直播：測試節目」，按鈕變成「直播設定」，設定收回去', bound.chip === '直播：測試節目' && bound.btn === '直播設定' && bound.closed && bound.remove, bound);
  await click(liveBtn, 900);
  const mine = await liveSet();
  t('再打開：選單選著這個帳號現在綁的那一個，待用的剩 1 個', mine.value === IN_A && mine.options.join() === '選一個即時輸入…,oo-video-live-01,oo-video-live-02' && mine.note.includes('還有 1 個待用'), mine);
  const texts = await run(`const f = document.querySelector('.member__live'), a = f.querySelector('[data-live-about]'), b = f.querySelector('[data-live-bio]'); return { about: a.value, bio: b.value, aMax: a.maxLength, bMax: b.maxLength, tag: a.tagName, labels: [...f.querySelectorAll('.live-set__texts span')].map((x) => x.textContent), quiet: a.hasAttribute('data-1p-ignore') && b.hasAttribute('data-1p-ignore') };`);
  t('節目介紹與主播的自我介紹（直播頁資訊區用）：兩格多行的欄位，存下來了，再打開還在', texts.tag === 'TEXTAREA' && texts.about === '邊吃湯圓邊聊這一季的新番。' && texts.bio === '平常放動畫。' && texts.aMax === 300 && texts.bMax === 200 && texts.labels.length === 2 && texts.quiet, texts);
  await click('.member [data-mact^="live-remove:"]', 500);
  await click('.member [data-mact^="live-remove:"]', 1800);
  const unbound = await run(`const m = document.querySelector('.member'); return { chip: m.querySelector('[data-live-chip]')?.textContent || null, btn: m.querySelector('[data-mact^="live:"]').textContent };`);
  t('解除綁定要按兩次：按兩次之後「直播」的標記不見，按鈕變回「綁定直播」', unbound.chip === null && unbound.btn === '綁定直播', unbound);
  await click(liveBtn, 900);
  const back = await liveSet();
  t('解除綁定之後：那個即時輸入回到待用（又是 2 個）', back.value === '' && back.note.includes('還有 2 個待用'), back);

  await click('#side [data-view="status"]', 1200);
  t('狀態：PikPak 連線正常，列出影片資料夾、網站上的內容與觀看統計', await run(`const tx = document.querySelector('#view').textContent; return document.querySelector('.facts .dot')?.classList.contains('is-published') && tx.includes('影片資料夾') && /已上架 [1-9]\\d*/.test(tx) && tx.includes('還沒有會員看過影片');`), await run(`return document.querySelector('#view').textContent.replace(/\\s+/g, ' ').slice(0, 300);`));

  t('整個過程沒有程式錯誤', b.errors.length === 0, b.errors.map((e) => String(e).split('\n')[0]));
} finally {
  b.close();
  server.kill();
}
console.log(`\n${fail ? '有 ' + fail + ' 項沒通過' : '全部通過'}（共 ${pass + fail} 項）`);
process.exitCode = fail ? 1 : 0;
