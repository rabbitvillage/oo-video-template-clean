// 檢查「廣告版位的檢查」本身（母版-FR-007）：把後台與網站的規則一條一條故意改壞，確認 tests/spots-api.mjs、tests/spots-ui.mjs 真的會抓到。
// 用法：node meta-tests/risk/spots-rules.mjs          （只跑後台那一半：加 --api；只跑網站那一半：加 --ui）
// 為什麼要有：這些規則壞了，網站照樣顯示得出廣告，看不出來——
//   例如誰都能改廣告、任何內容都能當成圖片送給所有訪客、會動的圖混進來、過期的廣告還掛著、
//   曝光數被灌水（沒看到也算、同一則重複算）、廣告沒有標「廣告」、搜尋結果裡混進廣告、圖片晚到時把整頁往下推。
// 做法和 meta-tests/risk/frames-rules.mjs、frames-ui-rules.mjs 一樣：複製到暫時的資料夾、改壞一處、在那裡跑檢查，
// 應該要「沒通過」，而且是預期的那一項。專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak。
// 後台那一半約一分鐘（四條同時跑）；網站那一半一條一條跑（每一條都要開瀏覽器，同時跑太吃效能），約十分鐘。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const only = process.argv.includes('--api') ? 'api' : process.argv.includes('--ui') ? 'ui' : '';

// rule：這條規則在防什麼；file 裡的 from 換成 to（每一組都要剛好出現一次）；expect：檢查裡應該沒通過的那一項（名字的一部分）
const API = [
  { rule: '只收 PNG、JPEG、WebP、AVIF（GIF 這類不收）', file: 'backend/spots.js',
    edits: [[`if (!Object.values(TYPES).includes(type)) throw fail('只收 PNG、JPEG、WebP、AVIF 圖片。', 415);`, ``]], expect: 'GIF 不收' },
  { rule: '標明的類型要和內容對得上（不然任何內容都會被當成圖片送給訪客）', file: 'backend/spots.js',
    edits: [[`if (!ext || TYPES[ext] !== type) throw fail('這個檔案不是 PNG、JPEG、WebP 或 AVIF 圖片。');`, ``]], expect: '說是 PNG、內容卻是 JPEG' },
  { rule: '會動的圖不收', file: 'backend/spots.js',
    edits: [[`if (moving(buf, ext)) throw fail('不收會動的圖片：網站的畫面不會自己動。');`, ``]], expect: '會動的 PNG' },
  { rule: '一張最多 3 MB', file: 'backend/spots.js',
    edits: [[`if (buf.length > SPOT_PIC_MAX) throw fail('圖片太大了，最多 3 MB。', 413);`, ``]], expect: '超過 3 MB 不收' },
  { rule: '連結只收 https://、http:// 的完整網址（擋掉 javascript: 這類）', file: 'backend/spots.js',
    edits: [[`if (h && !goodHref(h)) throw fail('連結要是 https:// 或 http:// 開頭的完整網址。');`, ``]], expect: '連結不收' },
  { rule: '還沒到開始日期的不出現', file: 'backend/spots.js',
    edits: [[`if (s.from && today < s.from) return 'later';`, ``]], expect: '開始日期是明天' },
  { rule: '過了結束日期的不出現', file: 'backend/spots.js',
    edits: [[`if (s.to && today > s.to) return 'ended';`, ``]], expect: '結束日期是昨天' },
  { rule: '「今天」照流量統計的時區算（不是 UTC）', file: 'backend/app.js',
    edits: [[`partsOf((cfg.clock || Date.now)(), stats ? await stats.tz() : DEFAULT_TZ).day`, `new Date((cfg.clock || Date.now)()).toISOString().slice(0, 10)`]], expect: '過了台北的午夜' },
  { rule: '片庫清單只帶正在顯示的（關著、沒圖的不帶）', file: 'backend/spots.js',
    edits: [[`if (spotState(s, today) !== 'live') continue;`, ``]], expect: '還沒有圖：片庫清單不帶' },
  { rule: '送圖時不准瀏覽器猜類型', file: 'backend/spots.js',
    edits: [[`'X-Content-Type-Options': 'nosniff',`, ``]], expect: '不准瀏覽器猜類型' },
  { rule: '換一張時，舊的那一張要刪掉', file: 'backend/spots.js',
    edits: [[`if (old && old !== file) await bucket.delete(PREFIX + old).catch(() => {});`, ``]], expect: '舊的那一張從儲存桶刪掉' },
  { rule: '移除主圖時版位一起關掉（之後放新圖不會悄悄上線）', file: 'backend/spots.js',
    edits: [[`if (kind === 'main') s.on = false;`, ``]], expect: '移除主圖：版位一起關掉' },
  { rule: '只有管理員能改廣告', file: 'backend/admin.js',
    edits: [[`    if (!signedIn) return json({ error: '請先登入。' }, 401);`, `    if (!signedIn && !path.startsWith('/spots/')) return json({ error: '請先登入。' }, 401);`]], expect: '沒登入不能改' },
  { rule: '改設定一定要是 JSON（只有放圖的入口例外）', file: 'backend/admin.js',
    edits: [[`const spotPic = method === 'PUT' && /^\\/spots\\/[a-z]+-[a-z]+\\/pic$/.test(path);`, `const spotPic = method === 'PUT' && /^\\/spots\\//.test(path);`]], expect: '改設定一定要是 JSON' },
  { rule: '圖片網址只認合規定的名字', file: 'backend/spots.js',
    edits: [[`if (!m) return new Response('not found', { status: 404 });`, ``]], expect: '不合規定的名字一律 404' },
];
const UI = [
  { rule: '大尺寸要露出三成、一般要一半才算看得見', file: 'site/js/spots.js',
    edits: [[`const need = (el) => (el.offsetWidth * el.offsetHeight >= 242500 ? 0.3 : 0.5);`, `const need = () => 0.1;`]], expect: '只露出兩成' },
  { rule: '要連續 1 秒才算一次曝光', file: 'site/js/spots.js',
    edits: [[`      }, 1000));`, `      }, 0));`]], expect: '不到 1 秒就捲走' },
  { rule: '同一頁同一則只算一次（卡片重畫也一樣）', file: 'site/js/spots.js',
    edits: [[`const keyOf = (el) => el.dataset.spot + '|' + el.dataset.item;`, `const keyOf = () => Math.random();`]], expect: '同一則還是只算一次' },
  { rule: '橫幅上面寫「廣告」', file: 'site/js/spots.js',
    edits: [[`<p class="spot__tag" aria-hidden="true">廣告</p>`, ``]], expect: '上面寫「廣告」' },
  { rule: '贊助卡片的小字寫「廣告」', file: 'site/js/spots.js',
    edits: [["<p class=\"card__meta\">廣告${s.name ? ' · ' + esc(s.name) : ''}</p>", "<p class=\"card__meta\">${esc(s.name)}</p>"]], expect: '小字「廣告 · 乙品牌」' },
  { rule: '搜尋與篩選的結果裡不放贊助卡片', file: 'site/js/home.js',
    edits: [[`const sponsor = !q && !s && !w && !picked.length && wide.length >= 3 && window.Spots ?`, `const sponsor = wide.length >= 3 && window.Spots ?`]], expect: '搜尋的結果裡沒有贊助卡片' },
  { rule: '點下去在新分頁打開，標明是付費連結', file: 'site/js/spots.js',
    edits: [[` target="_blank" rel="sponsored noopener"`, ``]], expect: '新分頁打開廣告的網址' },
  { rule: '橫幅的框先佔好位置（圖片晚到不會把下面往下推）', file: 'site/css/home.css',
    edits: [[`.spot--wide { aspect-ratio: 970 / 250; }`, ``]], expect: '先佔好 970:250 的位置' },
  { rule: '手機改用手機的圖', file: 'site/js/spots.js',
    edits: [["${s.phone ? `<source media=\"(max-width: 600px)\" srcset=\"${esc(s.phone)}\">` : ''}", ``]], expect: '手機：首頁橫幅改用手機的圖' },
];

function copy(kind) {
  const dir = mkdtempSync(join(tmpdir(), `oo-spots-${kind}-meta-`));
  for (const d of kind === 'ui' ? ['backend', 'site', 'tools'] : ['backend']) cpSync(join(root, d), join(dir, d), { recursive: true });
  if (kind === 'api') { mkdirSync(join(dir, 'tools')); cpSync(join(root, 'tools/r2-local.mjs'), join(dir, 'tools/r2-local.mjs')); }
  mkdirSync(join(dir, 'tests'));
  cpSync(join(root, `tests/spots-${kind}.mjs`), join(dir, `tests/spots-${kind}.mjs`));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  cpSync(join(root, 'instance.config.json'), join(dir, 'instance.config.json'));   // tools/dev.mjs 從這裡讀版本設定
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  return dir;
}
function trial(kind, rule) {
  const dir = copy(kind);
  if (rule) {
    const file = join(dir, rule.file);
    let text = readFileSync(file, 'utf8');
    for (const [from, to] of rule.edits) {
      if (text.split(from).length !== 2) return Promise.resolve({ stale: true });   // 找不到那一處，或不只一處
      text = text.replace(from, to);
    }
    writeFileSync(file, text);
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, [`tests/spots-${kind}.mjs`], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 400000);
    p.on('exit', (code) => { clearTimeout(timer); done({ code, failed: out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') }); });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };
const judge = (r, got) => {
  if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一處，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
  const hit = got.failed.some((name) => name.includes(r.expect));
  ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}；${got.tail}`);
};

if (only !== 'ui') {
  console.log('後台（tests/spots-api.mjs）');
  const base = await trial('api', null);
  ok('對照：沒有改壞任何東西時，副本裡的後台檢查全部通過', base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}；${base.tail}`);
  for (let i = 0; i < API.length; i += 4) {
    const batch = API.slice(i, i + 4);
    const results = await Promise.all(batch.map((r) => trial('api', r)));
    batch.forEach((r, j) => judge(r, results[j]));
  }
}
if (only !== 'api') {
  console.log('\n網站（tests/spots-ui.mjs，一條一條跑）');
  const base = await trial('ui', null);
  ok('對照：沒有改壞任何東西時，副本裡的畫面檢查全部通過', base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}；${base.tail}`);
  for (const r of UI) judge(r, await trial('ui', r));
}
const n = (only === 'ui' ? 0 : API.length) + (only === 'api' ? 0 : UI.length);
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${n} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
