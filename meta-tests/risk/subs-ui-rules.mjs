// 檢查「播放頁字幕的畫面檢查」本身（母版-FR-008）：把播放頁的字幕規則一條一條故意改壞，確認 tests/subs-ui.mjs 真的會抓到。
// 用法：node meta-tests/risk/subs-ui-rules.mjs
// 為什麼要有：這些規則壞了，字幕常常「看起來還是有」，只是體驗變差（提示閃一下、提示一直不收、後製的字幕沒有優先、
// 後台壞了就沒有字幕、圖片字幕的位置或顏色不對、讀不到時按了「再試一次」沒反應）。
// 做法和其他 meta-tests 一樣：把網站複製到暫時的資料夾、改壞一處、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動（字幕元件、播放器等第三方的檔案用連結，不複製）。要先裝 ffmpeg。同時跑 3 個，約五分鐘。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

const RULES = [
  { rule: '後台很快給的字幕不出現「準備中」提示（等超過半秒才提示，不要閃一下）', file: 'site/js/subs.js',
    from: `}, 500);\n      } else if (kind === 'fail')`, to: `}, 0);\n      } else if (kind === 'fail')`, expect: '不閃一下' },
  { rule: '完整的字幕到了，提示要收起來', file: 'site/js/subs.js',
    from: `const finish = () => { if (job0 === setting) { full = true; failed.delete(i); say(''); } };`, to: `const finish = () => { if (job0 === setting) { full = true; failed.delete(i); } };`, expect: '提示' },   // 提示一直不收：第一個抓到的可能是「不閃一下」或「提示收起來」，都是提示沒收
  { rule: '同語言的字幕：外掛的（後製放的）優先', file: 'site/js/subs.js',
    from: `for (const group of [idx.filter((i) => list[i].from !== 'mkv'), idx.filter((i) => list[i].from === 'mkv')])`, to: `for (const group of [idx])`, expect: '開外掛的' },
  { rule: '還沒抽好、後台又給不出來：瀏覽器自己從影片檔讀', file: 'site/js/subs.js',
    from: `const own = !s.ready && s.prep && s.pull && media;`, to: `const own = false;`, expect: '瀏覽器自己從影片檔讀' },
  { rule: '讀不到時「再試一次」要有作用', file: 'site/js/subs.js',
    from: `note.addEventListener('click', (e) => {`, to: `note.addEventListener('nothing', (e) => {`, expect: '按「再試一次」' },
  { rule: '字幕組包在影片裡的字型要交給字幕元件', file: 'site/js/subs.js',
    from: `fonts,               // 字幕組包在影片裡的字型`, to: `fonts: [],           // 字幕組包在影片裡的字型`, expect: '字幕組字型有下載' },
  { rule: '圖片字幕：換句之前先清掉畫面（兩句之間是空的）', file: 'site/js/pgs.js',
    from: `ctx.clearRect(0, 0, canvas.width, canvas.height);\n      const sx`, to: `const sx`, expect: '兩句之間' },
  { rule: '圖片字幕：顏色照 YCbCr 換算（亮度從 16 起算）', file: 'site/js/pgs.js',
    from: `const Y = 1.164 * (y - 16)`, to: `const Y = (y - 16)`, expect: '白色方塊出現' },
  { rule: '圖片字幕：位置照影片實際畫面的比例縮放', file: 'site/js/pgs.js',
    from: `box.x + it.x * sx, box.y + it.y * sy`, to: `box.x + it.x, box.y + it.y`, expect: '黃色方塊' },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-subs-ui-meta-'));
  mkdirSync(join(dir, 'site'));
  for (const name of readdirSync(join(root, 'site'))) {
    if (name === 'vendor') symlinkSync(join(root, 'site/vendor'), join(dir, 'site/vendor'));
    else cpSync(join(root, 'site', name), join(dir, 'site', name), { recursive: true });
  }
  for (const d of ['tools', 'tests/fixtures']) mkdirSync(join(dir, d), { recursive: true });
  for (const f of ['tools/browser.mjs', 'tests/subs-ui.mjs', 'tests/fixtures/make-mkv-subs.mjs', 'package.json']) cpSync(join(root, f), join(dir, f));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) return Promise.resolve({ stale: true });
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, ['tests/subs-ui.mjs'], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 300000);
    p.on('exit', (code) => { clearTimeout(timer); done({ code, failed: out.split('\n').filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') }); });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };
const base = await trial(null);
ok('對照：沒有改壞任何東西時，副本裡的檢查全部通過（確認這個做法本身沒問題）', base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
for (let i = 0; i < RULES.length; i += 3) {
  const batch = RULES.slice(i, i + 3);
  const results = await Promise.all(batch.map(trial));
  batch.forEach((r, j) => {
    const got = results[j];
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一段，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
