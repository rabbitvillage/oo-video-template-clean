// 檢查「單支電影的卡片」那幾項檢查本身（FR-052）：把三條規則各改壞一次，確認檢查抓得到。
// 用法：node meta-tests/risk/movie-poster-rules.mjs
// 為什麼要有：這三條壞掉時，網站照樣打得開、卡片照樣有圖，只是用錯圖，看不出來：
//   一、不屬於任何作品的單支影片有橫幅時，卡片用橫幅、不用管理端截的第一幀（tests/frames-api.mjs 抓）
//   二、作品裡的各集照舊用第一幀，不被改成大家共用的同一張橫幅（tests/frames-api.mjs 抓）
//   三、有總封面的單支電影排進首頁的海報區，用直式卡片（tests/run.mjs 抓）
// 做法和 meta-tests/risk/frames-ui-rules.mjs 一樣：複製到暫時的資料夾、改壞一行、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak。
// 第三條要用首頁的整套檢查：在副本裡另外開一台只放網頁的伺服器（4196），跑完就關掉。約五分鐘。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const PORT = 4196;

// rule：這條規則在防什麼；file：改哪一個檔案；edits：把哪幾行改壞；test：用哪一支檢查；expect：應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '單支影片有橫幅時，卡片用橫幅、不用第一幀', file: 'backend/library.js', test: 'tests/frames-api.mjs', expect: '卡片用橫幅，不用第一幀', edits: [
    ['thumb: !v.series && v.banner && v.thumb && v.thumb === v.frame ? null : v.thumb, tags: v.tags,', 'thumb: v.thumb, tags: v.tags,'],
  ] },
  { rule: '作品裡的各集照舊用第一幀', file: 'backend/library.js', test: 'tests/frames-api.mjs', expect: '歸進作品之後，縮圖換成這一張第一幀', edits: [
    ['thumb: !v.series && v.banner && v.thumb && v.thumb === v.frame ? null : v.thumb, tags: v.tags,', 'thumb: v.banner && v.thumb && v.thumb === v.frame ? null : v.thumb, tags: v.tags,'],
  ] },
  { rule: '有總封面的單支電影排進海報區，用直式卡片', file: 'site/js/home.js', test: 'tests/run.mjs', expect: '海報區有兩張', edits: [
    [`else if (!w && v.poster && v.orient !== 'v') posters.push({ v });`, `else if (false) posters.push({ v });`],
  ] },
];

const run = (dir, file, env) => new Promise((done) => {
  const p = spawn(process.execPath, [file], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { out += d; });
  const timer = setTimeout(() => p.kill('SIGKILL'), 900000);
  p.on('exit', (code) => { clearTimeout(timer); done({ code, failed: out.split('\n').filter((l) => l.trim().startsWith('✗')).map((l) => l.trim().slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') }); });
});

async function trial(rule, test) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-movie-poster-meta-'));
  for (const d of ['backend', 'site', 'tools']) cpSync(join(root, d), join(dir, d), { recursive: true });
  mkdirSync(join(dir, 'tests'));
  for (const f of ['frames-api.mjs', 'run.mjs', 'watch-cases.mjs']) cpSync(join(root, 'tests', f), join(dir, 'tests', f));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  cpSync(join(root, 'instance.config.json'), join(dir, 'instance.config.json'));   // 母版從這裡讀版本設定（tools/instance.mjs）
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    let text = readFileSync(file, 'utf8');
    for (const [from, to] of rule.edits) {
      if (text.split(from).length !== 2) return { stale: true };   // 找不到那一行，或不只一處
      text = text.replace(from, to);
    }
    writeFileSync(file, text);
  }
  if (test !== 'tests/run.mjs') return run(dir, test, {});
  // 首頁的整套檢查：副本裡開一台只放網頁的伺服器（副本的 site/），檢查連到它
  const server = spawn(process.execPath, [join(dir, 'tools/serve.mjs'), String(PORT)], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((ok) => setTimeout(ok, 1500));
  try { return await run(dir, test, { SITE: `http://localhost:${PORT}/` }); } finally { server.kill('SIGTERM'); }
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };
// 對照組：沒有改壞任何東西時，兩支檢查在副本裡都全部通過
for (const test of ['tests/frames-api.mjs', 'tests/run.mjs']) {
  const base = await trial(null, test);
  ok(`對照：沒有改壞任何東西時，副本裡的 ${test} 全部通過`, base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
}
for (const r of RULES) {
  const got = await trial(r, r.test);
  if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一行，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); continue; }
  const hit = got.failed.some((name) => name.includes(r.expect));
  ok(`改壞「${r.rule}」→ ${r.test} 抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
