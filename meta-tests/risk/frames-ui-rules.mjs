// 檢查「第一幀縮圖的畫面檢查」本身（FR-047 第 9 節）：把管理端讀影片的看門狗改回以前的固定秒數，確認 tests/frames-ui.mjs 抓得到。
// 用法：node meta-tests/risk/frames-ui-rules.mjs
// 為什麼要有：網頁上傳到 R2 的大檔案，開頭的影片目錄很大，讀基本資訊要很久。以前固定 20 秒（片長）、30 秒（第一幀）就放棄，
// 片長與第一幀永遠讀不到，網站照樣能播，看不出來。
// 做法和 meta-tests/risk/frames-rules.mjs 一樣：複製到暫時的資料夾、改壞一行、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak（檢查自己開假的 PikPak 與 4191）。約十分鐘（三次各三分鐘左右，要依序跑）。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

// rule：這條規則在防什麼；edits：把哪幾行改壞（全部改）；expect：檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '往後找畫面時卡住的，記住不再試（不然每次打開管理端都重試、佔住背景，新上傳的排不到）', file: 'site/js/admin.js', expect: '往後找畫面時卡住的那一支', edits: [
    [`out.why === 'dark' || out.why === 'bad' || out.why === 'stuck') keep();`, `out.why === 'dark' || out.why === 'bad') keep();`],
  ] },
  { rule: '讀影片時，資料還在進來就繼續等（不是固定秒數一到就放棄）', file: 'site/js/admin.js', expect: '開頭讀得很慢的那一支', edits: [
    [`    dog = watchdog(el, () => done(false));`, `    dog = watchdog(el, () => done(false), 20000, 20000);`],
    [`      dog = watchdog(el, () => end({ why: 'net' }));`, `      dog = watchdog(el, () => end({ why: 'net' }), 30000, 30000);`],
  ] },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-frames-ui-meta-'));
  for (const d of ['backend', 'site', 'tools']) cpSync(join(root, d), join(dir, d), { recursive: true });
  mkdirSync(join(dir, 'tests'));
  cpSync(join(root, 'tests/frames-ui.mjs'), join(dir, 'tests/frames-ui.mjs'));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  cpSync(join(root, 'instance.config.json'), join(dir, 'instance.config.json'));   // 母版：tools/dev.mjs 從這裡讀版本設定
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    let text = readFileSync(file, 'utf8');
    for (const [from, to] of rule.edits) {
      if (text.split(from).length !== 2) return Promise.resolve({ stale: true });   // 找不到那一行，或不只一處
      text = text.replace(from, to);
    }
    writeFileSync(file, text);
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, ['tests/frames-ui.mjs'], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 400000);
    p.on('exit', (code) => { clearTimeout(timer); done({ code, failed: out.split('\n').filter((l) => l.trim().startsWith('✗')).map((l) => l.trim().slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') }); });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };
// 兩次都用同一個連接埠（4191），所以依序跑
const base = await trial(null);
ok('對照：沒有改壞任何東西時，副本裡的檢查全部通過（確認這個做法本身沒問題）', base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
for (const r of RULES) {
  const got = await trial(r);
  if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一行，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); continue; }
  const hit = got.failed.some((name) => name.includes(r.expect));
  ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
