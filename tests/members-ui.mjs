// 會員畫面的檢查：自己開一台開發伺服器（4177，暫時的資料庫、測試用的管理員密碼），用滑鼠點、打字，把會員的流程走一遍
// 用法：node tests/members-ui.mjs   （連真的 PikPak，只讀；帳密從鑰匙圈讀，要先執行過 sh tools/dav-login.sh）
// 不會動到本機開發用的資料庫（.local/oo-video.sqlite）。
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { open } from '../tools/browser.mjs';

const PORT = 4177, ADMIN = 'test-only-管理密碼', BASE = `http://localhost:${PORT}`;
const server = spawn(process.execPath, [fileURLToPath(new URL('../tools/dev.mjs', import.meta.url)), String(PORT)], {
  env: { ...process.env, OO_DB: join(mkdtempSync(join(tmpdir(), 'oo-mui-')), 'ui.sqlite'), ADMIN_PASSWORD: ADMIN, MEDIA_MODE: 'redirect', NODE_NO_WARNINGS: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
await new Promise((ok, bad) => {
  server.stdout.on('data', (d) => { if (String(d).includes('網站＋後台')) ok(); });
  server.on('exit', (c) => bad(new Error('開發伺服器沒有啟動（' + c + '）')));
  setTimeout(() => bad(new Error('開發伺服器啟動太久')), 20000);
});

let pass = 0, fail = 0;
const t = (name, ok, got) => { ok ? pass++ : fail++; console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : '\n      實際結果：' + JSON.stringify(got)}`); };
const b = await open({ url: BASE + '/', width: 1440, height: 900, dpr: 1, wait: 3500 });
const run = (js) => b.run(js);
const center = (sel) => run(`const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);
const click = async (sel, wait = 800) => { const c = await center(sel); if (!c) return false; await b.click(c[0], c[1]); await b.sleep(wait); return true; };
const type = (sel, text) => run(`const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', { bubbles: true })); return true;`);
const goto = async (path, wait = 3000) => { await run(`setTimeout(() => { location.href = ${JSON.stringify(BASE + path)}; }, 0); return true;`).catch(() => {}); await b.sleep(wait); };
const media = (id) => run(`const r = await fetch('/media/${id}', { redirect: 'manual', headers: { Range: 'bytes=0-' } }); return r.type === 'opaqueredirect' ? 'PikPak' : r.status;`);

try {
  console.log('\n會員：訪客');
  const g = await run(`return { auth: SITE.auth, me: SITE.me, member: document.documentElement.classList.contains('is-member'), id: SITE.videos.find((v) => v.live)?.id, heroImg: document.querySelector('.hero img:not(.hero__logo)')?.getAttribute('src') };`);
  const vid = g.id;
  t('網站知道現在是真正的會員制，而且還沒有人登入', g.auth === true && g.me === null && g.member === false && !!vid, g);
  t('網站上只有 PikPak 裡的影片，沒有填空的影片、系列與標籤', await run(`return SITE.videos.length >= 1 && SITE.videos.every((v) => v.live) && SITE.series.length === 0 && SITE.tagGroups.length === 0 && !document.querySelector('#side [data-nav="shorts"]');`), await run(`return [SITE.videos.length, SITE.series.length, SITE.tagGroups.length];`));
  t('左側選單用分類：動畫、短片、電影、其他', await run(`return document.querySelector('#side .nav__label')?.textContent === '分類' && [...document.querySelectorAll('#side [data-series]')].map((a) => a.textContent).join() === '動畫,短片,電影,其他';`), await run(`return [...document.querySelectorAll('#side [data-series]')].map((a) => a.textContent);`));
  t('訪客拿不到影片內容', (await media(vid)) === 401, await media(vid));
  t('訪客的卡片用橫幅當圖片，不去讀影片', await run(`const c = document.querySelector('a.card[data-watch="${vid}"] .thumb'); return !!c && !c.querySelector('video') && /^\\/art\\//.test(c.querySelector('img:not(.thumb__logo)')?.getAttribute('src') || '');`));

  console.log('\n會員：註冊');
  await click('.hero [data-watch]', 1200);
  t('訪客點「註冊後觀看」：註冊視窗打開，沒有「示範模式」的字', await run(`const m = document.querySelector('#auth-modal'); return !!m && m.dataset.mode === 'register' && document.querySelector('.sheet__note').hidden;`));
  await type('[name=nick]', '小魚'); await type('[name=email]', 'fish@example.com'); await type('[name=pw]', 'short');
  await click('#auth-form button[type=submit]', 1500);
  t('密碼太短：視窗留著，寫出原因，游標回到密碼欄', await run(`return !!document.querySelector('#auth-modal') && document.querySelector('#auth-error').textContent === '密碼至少要 8 個字。' && document.activeElement.name === 'pw';`), await run(`return document.querySelector('#auth-error')?.textContent;`));
  await type('[name=pw]', 'password123');
  await click('#auth-form button[type=submit]', 2500);
  t('註冊成功：視窗關閉，側欄最下面出現暱稱，網站變成會員的樣子', await run(`return !document.querySelector('#auth-modal') && document.querySelector('#account')?.textContent.includes('小魚') && document.documentElement.classList.contains('is-member');`));
  t('會員拿得到影片內容（轉到 PikPak）', (await media(vid)) === 'PikPak', await media(vid));

  await goto('/', 3500);
  t('會員的首頁：卡片與主打區都用圖片，沒有任何一張去開影片連線', await run(`return document.querySelectorAll('a.card[data-watch]').length >= 1 && !document.querySelector('video');`), await run(`return document.querySelectorAll('video').length;`));

  console.log('\n會員：觀看進度跟著帳號');
  await goto('/watch.html?v=' + vid, 4000);
  t('會員的播放頁：除了播放器（按下播放才讀取），沒有別的影片連線', await run(`const p = document.querySelector('.stage__player video'); return !!p && p.preload === 'none' && [...document.querySelectorAll('video')].every((x) => x === p || x.dataset.probe);`), await run(`return [...document.querySelectorAll('video')].map((x) => x.outerHTML.slice(0, 80));`));
  t('會員打開播放頁：有播放器，沒有跳出註冊視窗', await run(`return !!document.querySelector('.stage__player video') && !document.querySelector('#auth-modal');`));
  await click('#seen', 1500);
  await goto('/watch.html?v=' + vid, 4000);
  t('按「已看過」再重新載入：還是「已看過」（存在後台，不是這台瀏覽器）', await run(`return document.querySelector('#seen')?.getAttribute('aria-pressed') === 'true' && !localStorage.getItem('oo.watch');`));

  console.log('\n會員：登出、登入、改密碼');
  await click('#account', 600);
  await click('[data-logout]', 1500);
  t('登出：播放區換成「會員專屬」', await run(`return !document.documentElement.classList.contains('is-member') && document.querySelector('.stage__msg strong')?.textContent === '會員專屬';`));
  await goto('/', 3500);
  t('重新載入後仍然是訪客，拿不到影片內容', (await run(`return SITE.me;`)) === null && (await media(vid)) === 401);
  await click('#side [data-auth="login"]', 1200);
  await type('[name=email]', 'fish@example.com'); await type('[name=pw]', 'wrong-password');
  await click('#auth-form button[type=submit]', 1500);
  t('登入密碼錯：寫出「Email 或密碼不對」', await run(`return document.querySelector('#auth-error')?.textContent === 'Email 或密碼不對。';`), await run(`return document.querySelector('#auth-error')?.textContent;`));
  await type('[name=pw]', 'password123');
  await click('#auth-form button[type=submit]', 2500);
  t('登入成功：出現暱稱，觀看進度也回來了', await run(`return document.querySelector('#account')?.textContent.includes('小魚') && SITE.progress['${vid}']?.done === true;`));
  await run(`await Shell.api('PUT', '/api/me/progress/${vid}', { at: 300, secs: 1420, done: false }); return 1;`);   // 當作他看到 5 分鐘的地方
  await click('#account', 600);
  await click('[data-auth="password"]', 1200);
  t('帳號選單的「更改密碼」：視窗只有兩個密碼欄，沒有註冊／登入的切換', await run(`const m = document.querySelector('#auth-modal'); return !!m && m.dataset.mode === 'password' && m.querySelector('.seg').hidden && !m.querySelector('[name=old]').closest('.field').hidden && m.querySelector('[name=email]').closest('.field').hidden;`));
  await type('[name=old]', 'password123'); await type('[name=new]', 'newpassword456');
  await click('#auth-form button[type=submit]', 2500);
  t('改密碼成功：視窗關閉，提示「密碼已更改」', await run(`return !document.querySelector('#auth-modal') && document.querySelector('.toast')?.textContent === '密碼已更改';`));

  console.log('\n管理端：會員');
  await goto('/admin.html', 3000);
  t('一般會員打開管理端：要輸入管理端密碼', await run(`return !!document.querySelector('.gate #pw');`));
  // 會員先登出：接下來是「管理員在自己的瀏覽器管理別人」
  await run(`await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); return true;`);
  const tryLogin = (pw) => run(`const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'fish@example.com', password: ${JSON.stringify('PW')} }) }); await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); return r.status;`.replace('PW', pw));
  await type('#pw', ADMIN);
  await click('#login button', 4000);
  await click('#side [data-view="members"]', 1200);
  const row = await run(`const r = document.querySelector('.member'); return { name: r?.querySelector('.row__title')?.textContent, meta: r?.querySelector('.row__meta')?.textContent, state: r?.querySelector('.state')?.textContent.trim(), reg: document.querySelector('[data-name="registration"] .is-on')?.dataset.value };`);
  t('會員名單：有這位會員、Email、狀態「可以登入」；註冊方式是「開放註冊」', row.name === '小魚' && row.meta.includes('fish@example.com') && row.state === '可以登入' && row.reg === 'open', row);
  await click('[data-mact^="disable:"]', 1800);
  const off = { state: await run(`return document.querySelector('.member .state')?.textContent.trim();`), login: await tryLogin('newpassword456') };
  t('按「停用」：狀態變「已停用」，他不能登入了', off.state === '已停用' && off.login === 403, off);
  await click('[data-mact^="enable:"]', 1800);
  t('按「恢復」：狀態回到「可以登入」', (await run(`return document.querySelector('.member .state')?.textContent.trim();`)) === '可以登入');
  await click('[data-mact^="reset:"]', 600);
  await click('[data-mact^="reset:"]', 2500);
  const temp = await run(`return document.querySelector('.temp .code')?.textContent || '';`);
  t('「重設密碼」按兩次：這位會員下面出現一組臨時密碼', temp.length === 10, temp);
  await click('.seg__item[data-value="invite"]', 1500);
  t('註冊方式改成「要邀請碼」：邀請碼的區塊展開', await run(`return !document.querySelector('#invite-fold').classList.contains('is-closed') && document.querySelector('#reg-note').textContent.includes('邀請碼');`));
  await click('[data-act="add-invite"]', 1800);
  const code = await run(`return document.querySelector('#invite-fold .code')?.textContent || '';`);
  t('產生邀請碼：清單出現 8 個字的邀請碼', /^[A-Z0-9]{8}$/.test(code), code);
  await run(`await fetch('/api/admin/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); return true;`);
  await goto('/', 3500);
  await click('#side [data-auth="login"]', 1200);
  await click('#auth-modal .seg__item[data-value="register"]', 900);
  t('網站的註冊視窗：多了「邀請碼」一欄，並寫明需要邀請碼', await run(`const f = document.querySelector('[name=invite]'); return !!f && !f.closest('.field').hidden && document.querySelector('.sheet__note').textContent.includes('邀請碼');`));
  await click('#auth-modal .seg__item[data-value="login"]', 900);
  await type('[name=email]', 'fish@example.com'); await type('[name=pw]', temp);
  await click('#auth-form button[type=submit]', 2500);
  t('會員用臨時密碼登入成功', await run(`return !!document.querySelector('#account')?.textContent.includes('小魚');`), await run(`return document.querySelector('#auth-error')?.textContent;`));

  t('登入之後不用重新載入，首頁就出現「繼續觀看」，裡面是他看到一半的那支影片', await run(`const s = document.querySelector('#resume'); return !!s && !s.hidden && s.getClientRects().length > 0 && s.querySelectorAll('a.card[data-watch="${vid}"]').length === 1;`));

  t('整個過程沒有程式錯誤', b.errors.length === 0, b.errors.map((e) => String(e).split('\n')[0]));
} finally {
  b.close();
  server.kill();
}
console.log(`\n${fail ? '有 ' + fail + ' 項沒通過' : '全部通過'}（共 ${pass + fail} 項）`);
process.exitCode = fail ? 1 : 0;
