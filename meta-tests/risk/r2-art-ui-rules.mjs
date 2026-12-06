// 檢查「作品的橫幅與總封面的畫面檢查」本身（FR-051）：把三條規則各改壞一次，確認 tests/r2-art-ui.mjs 抓得到。
// 用法：node meta-tests/risk/r2-art-ui-rules.mjs
// 為什麼要有：這三條壞掉時，網站照樣打得開、格子照樣有圖，看不出來，但會刪錯檔案或顯示錯的圖：
//   一、某一集自己的橫幅（檔名以影片檔名開頭）被當成整部作品的：換圖時會被一起刪掉
//   二、換圖時新名字和舊的相同：先傳好的新圖，接著被「刪掉舊的那一張」刪掉，結果兩張都沒有
//   三、每一集都有自己的橫幅時，整部作品的那張沒有登記：管理端的格子預覽不到
// 做法和 meta-tests/risk/frames-ui-rules.mjs 一樣：複製到暫時的資料夾、改壞一行、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak（檢查自己開 4193）。約三分鐘（四次，要依序跑）。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

// rule：這條規則在防什麼；file：改哪一個檔案；edits：把哪幾行改壞（全部改）；expect：檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '某一集自己的橫幅不算整部作品的（換圖時不能被刪）', file: 'backend/pikpak.js', expect: '第 2 集自己的橫幅（檔名以影片檔名開頭）不算', edits: [
    [`names.filter((n) => re.test(n) && !stems.some((s) => startsAs(n, s)))`, `names.filter((n) => re.test(n))`],
  ] },
  { rule: '換圖時新名字和舊的不同（不然新傳的會被當成舊的刪掉）', file: 'site/js/admin.js', expect: '換好：整部作品的橫幅只剩一張', edits: [
    ["const base = [`${role}.${e}`, `new_${role}.${e}`, `${Date.now()}_${role}.${e}`].find((n) => !old.some((f) => f.name === dir + '/' + n));", 'const base = `${role}.${e}`;'],
  ] },
  { rule: '每一集都有自己的橫幅時，整部作品的那一張照樣登記（管理端預覽得到）', file: 'backend/r2.js', expect: '每一集都有自己的橫幅時', edits: [
    [`        if (!assets.has(id)) assets.set(id, { path: it.path`, `        if (false) assets.set(id, { path: it.path`],
  ] },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-r2-art-meta-'));
  for (const d of ['backend', 'site', 'tools']) cpSync(join(root, d), join(dir, d), { recursive: true });
  mkdirSync(join(dir, 'tests'));
  cpSync(join(root, 'tests/r2-art-ui.mjs'), join(dir, 'tests/r2-art-ui.mjs'));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  cpSync(join(root, 'instance.config.json'), join(dir, 'instance.config.json'));   // 母版的開發伺服器從這裡讀版本設定（tools/dev.mjs）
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
    const p = spawn(process.execPath, ['tests/r2-art-ui.mjs'], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 330000);
    p.on('exit', (code) => { clearTimeout(timer); done({ code, failed: out.split('\n').filter((l) => l.trim().startsWith('✗')).map((l) => l.trim().slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ ') }); });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };
// 每一次都用同一個連接埠（4193），所以依序跑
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
