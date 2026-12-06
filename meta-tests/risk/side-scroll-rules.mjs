// 檢查「左側選單捲動的檢查」本身（FR-057）：把側欄的規則一條一條故意改壞，確認 tests/side-scroll-ui.mjs 真的會抓到。
// 用法：node meta-tests/risk/side-scroll-rules.mjs
// 做法和其他 *-rules.mjs 一樣：把網站檔案與檢查複製到暫時的資料夾、改壞一行、在那裡開一個網站、跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 PikPak、不連 Cloudflare。約一分鐘。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

const RULES = [
  { rule: '選單比側欄高時，選單自己可以捲', file: 'site/css/glass.css',
    from: `.side .nav { flex: 1 1 auto; min-height: 0; overflow-y: auto;`, to: `.side .nav { flex: 1 1 auto; min-height: 0; overflow-y: visible;`, expect: '選單自己可以捲' },
  { rule: '選單要能縮（不然整份選單撐開側欄，底下的分類被擠出去）', file: 'site/css/glass.css',
    from: `.side .nav { flex: 1 1 auto; min-height: 0;`, to: `.side .nav { flex: 0 0 auto; min-height: auto;`, expect: '帳號列還在側欄裡' },
  { rule: '選單裡的項目不能被壓扁（選單能縮之後，項目要維持原本的高度、改用捲的）', file: 'site/css/glass.css',
    from: `.side .nav > * { flex-shrink: 0; }`, to: ``, expect: '底下的「電影」「其他」都點得到' },
  { rule: '捲到底不傳給頁面', file: 'site/css/glass.css',
    from: ` overscroll-behavior: contain;`, to: ``, expect: '不會連帶捲動整頁' },
  { rule: '展開之後選單自己捲到看得到展開的作品', file: 'site/js/shell.js',
    from: `      reveal(open);\n`, to: ``, expect: '選單自己慢慢捲到' },
];

const freePort = () => new Promise((ok) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });

async function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-side-meta-'));
  cpSync(join(root, 'site'), join(dir, 'site'), { recursive: true });
  mkdirSync(join(dir, 'tools'), { recursive: true });
  mkdirSync(join(dir, 'tests'), { recursive: true });
  for (const f of ['tools/serve.mjs', 'tools/browser.mjs', 'tests/side-scroll-ui.mjs', 'package.json']) cpSync(join(root, f), join(dir, f));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) return { stale: true };
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  const port = await freePort();
  const web = spawn(process.execPath, [join(dir, 'tools/serve.mjs'), String(port)], { cwd: dir, stdio: 'ignore' });
  for (let i = 0; i < 40; i++) { try { await fetch(`http://localhost:${port}/`); break; } catch { await new Promise((r) => setTimeout(r, 150)); } }
  const out = await new Promise((done) => {
    const p = spawn(process.execPath, ['tests/side-scroll-ui.mjs'], { cwd: dir, env: { ...process.env, SITE: `http://localhost:${port}/`, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    p.stdout.on('data', (d) => { text += d; });
    p.stderr.on('data', (d) => { text += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 90000);
    p.on('exit', (code) => { clearTimeout(timer); done({ code, text }); });
  });
  web.kill();
  return { code: out.code, failed: out.text.split('\n').filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.text.trim().split('\n').slice(-3).join(' ／ ') };
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };
const base = await trial(null);
ok('對照：沒有改壞任何東西時，副本裡的檢查全部通過', base.code === 0 && !base.failed.length, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
for (const r of RULES) {
  const got = await trial(r);
  if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一段，或它出現不只一次：請更新這份檔案裡的清單`); continue; }
  const hit = got.failed.some((n) => n.includes(r.expect));
  ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.join('｜') || '（沒有）'}　${got.tail}`);
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
