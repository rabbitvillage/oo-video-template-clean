// 檢查「流量統計的檢查」本身（母版-FR-006）：把後台的規則一條一條故意改壞，確認 tests/stats-api.mjs 真的會抓到。
// 用法：node meta-tests/risk/stats-rules.mjs
// 為什麼要有：這些規則壞了，流量頁照樣有數字，看不出來（例如管理員自己的瀏覽被算進去、IP 被存下來、數字重複算、別的網站能灌假資料）。
// 做法和 meta-tests/risk/frames-rules.mjs 一樣：複製到暫時的資料夾、改壞一行、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak。約一分鐘。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const F = 'backend/stats.js';

// rule：這條規則在防什麼；from → to：把哪一段改壞；expect：檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '管理員自己的瀏覽不算', from: `if (role === 'admin') return;`, to: ``, expect: '用管理端密碼登入的人：不記' },
  { rule: '搜尋引擎、無畫面瀏覽器這類程式不算', from: `if (isBot(ua)) return;`, to: ``, expect: '搜尋引擎、無畫面瀏覽器' },
  { rule: '只收自己網站的頁面送的（別的網站不能灌假資料）', from: `if ((origin && origin !== url.origin) || (site && site !== 'same-origin')) return new Response(null, { status: 403 });`, to: ``, expect: '別的網站的頁面送的' },
  { rule: '不存 IP：訪客只記算出來的代號', from: `const vid = await visitorOf(day, ip, ua);`, to: `const vid = ip || await visitorOf(day, ip, ua);`, expect: '資料庫裡找不到任何一個 IP' },
  { rule: '鹽每天換一個（隔天就認不出是同一個人）', from: `const key = 'stats_salt:' + day;`, to: `const key = 'stats_salt:always';`, expect: '同一個人隔天再來' },
  { rule: '同一位訪客一分鐘最多記 120 件', from: `if (flooded(vid, ts)) return;`, to: ``, expect: '只記 120 件' },
  { rule: '彙整好的訪客數要算不重複的（同一個人一天看好幾頁只算一位）', from: `SELECT ?, '', kind, 'all', '', COUNT(*), COUNT(DISTINCT vid), SUM(n)`, to: `SELECT ?, '', kind, 'all', '', COUNT(*), COUNT(vid), SUM(n)`, expect: '訪客 8（每天各算一次' },
  { rule: '過了午夜 10 分鐘才彙整前一天（晚到的幾件要算到）', from: `const cutoff = partsOf(ts - 10 * 60000, tz).day;`, to: `const cutoff = partsOf(ts, tz).day;`, expect: '過了午夜 5 分鐘' },
  { rule: '一件一件的紀錄只留 90 天', from: `q('DELETE FROM stat_events WHERE day < ? AND day <= ?', addDays(today, -KEEP_DAYS), now),`, to: ``, expect: '一件一件紀錄刪掉了' },
  { rule: '換時區時，把彙整進度往回退（換的那一兩天要重算）', from: `q("UPDATE meta SET value = MIN(value, ?) WHERE key = 'stats_rolled'", addDays(today, -2)),`, to: ``, expect: '彙整進度退回兩天前' },
  { rule: '匯入一定要有來源的名字（不能冒充網站自己量的）', from: `if (!SOURCE.test(source)) throw fail('來源的名字只能用`, to: `if (false) throw fail('來源的名字只能用`, expect: '沒有來源' },
  { rule: '「看了多久」的秒數有範圍（0 秒、超過 6 小時不收）', from: `watch: { name: '看了多久', value: [1, 6 * 3600] },`, to: `watch: { name: '看了多久', value: [0, 1e9] },`, expect: '0 秒、超過 6 小時' },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-stats-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  mkdirSync(join(dir, 'tests'));
  cpSync(join(root, 'tests/stats-api.mjs'), join(dir, 'tests/stats-api.mjs'));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, F);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) return Promise.resolve({ stale: true });   // 找不到那一段，或不只一處
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, ['tests/stats-api.mjs'], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 180000);
    p.on('exit', (code) => { clearTimeout(timer); done({ code, failed: out.split('\n').filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') }); });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };
const base = await trial(null);
ok('對照：沒有改壞任何東西時，副本裡的檢查全部通過（確認這個做法本身沒問題）', base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
for (let i = 0; i < RULES.length; i += 4) {
  const batch = RULES.slice(i, i + 4);
  const results = await Promise.all(batch.map(trial));
  batch.forEach((r, j) => {
    const got = results[j];
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${F} 找不到要改壞的那一段，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
