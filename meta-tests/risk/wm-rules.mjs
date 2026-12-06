// 檢查「隱形水印的檢查」本身（FR-043）：把後台的把關規則一條一條故意改壞，確認 tests/wm-api.mjs 真的會抓到。
// 用法：node meta-tests/risk/wm-rules.mjs
// 為什麼要有：這是防盜功能，某一條規則壞了（例如會員拿得到沒藏記號的原檔、每個人的順序都一樣），網站照樣能播，看不出來。
// 做法和 meta-tests/risk/r2-rules.mjs 一樣：複製到暫時的資料夾、改壞一行、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak。約一到兩分鐘。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

// rule：這條規則在防什麼；from → to：把哪一行改壞；expect：檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '開了水印之後，會員不可以拿到沒藏記號的原檔', file: 'backend/app.js',
    from: `if (row && wmActive(wmInfo(row.wm)) && !(await isAdmin(request))) return new Response('not found', { status: 404 });`, to: ``, expect: '會員要沒藏記號的原檔' },
  { rule: '每位會員的 A/B 順序要不一樣（順序就是他的記號）', file: 'backend/wm.js',
    from: 'const k = `${who}|${id}|${j}`;', to: 'const k = `${id}|${j}`;', expect: '會員乙拿到的順序和甲不一樣' },
  { rule: '草稿的分段不可以給會員', file: 'backend/app.js',
    from: `if (row.status !== 'published') { if (!admin) return new Response('not found', { status: 404 }); }`, to: `if (false) { /* 改壞：草稿也照給 */ }`, expect: '影片改成草稿' },
  { rule: '少一段就不可以啟用（不然有人會播到一半壞掉）', file: 'backend/wm.js',
    from: 'if (missing.length) throw fail(`還有 ${missing.length} 段沒有傳到（例如 ${missing.slice(0, 3).join(\'、\')}），先不啟用。`, 409);', to: ``, expect: '少傳一段就說傳完了' },
  { rule: '還沒用 Mac 處理過的影片，不可以在網頁上打開水印', file: 'backend/admin.js',
    from: `if (on && !(cur.ready && cur.ready.n)) return json({ error: '這支影片還沒有做好的隱形水印版本。要加的話，用這台 Mac 上的「OO 水印」上傳它所在的作品資料夾。' }, 400);`, to: ``, expect: '還沒用 Mac 處理過就在網頁打開' },
  { rule: '只有 R2 的影片可以開水印', file: 'backend/admin.js',
    from: `if (!String(row.path).startsWith('r2:/')) return json({ error: '只有放在 R2 的影片可以加隱形水印。' }, 400);`, to: ``, expect: 'PikPak 的影片開水印' },
  { rule: '校驗不可以冤枉人：證據不夠時不能超過門檻', file: 'backend/wm.js',
    from: `const need = Math.sqrt(2 * Math.log(tried / 0.001));`, to: `const need = 1;`, expect: '沒有藏記號的影片' },
  { rule: '影片的檔案被刪掉時，它的水印分段要一起刪（不留著佔空間）', file: 'backend/admin.js',
    from: `if (wm && (x.wm.on || x.wm.ready)) await wm.clear(x.id);`, to: ``, expect: '它的水印分段也一起刪掉' },
  { rule: '重做一批之後，舊的那一批要刪掉', file: 'backend/wm.js',
    from: `if (old.length) await bucket.delete(old);`, to: ``, expect: '舊的 80 段刪掉' },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-wm-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  mkdirSync(join(dir, 'tools')); mkdirSync(join(dir, 'tests'));
  cpSync(join(root, 'tools/r2-local.mjs'), join(dir, 'tools/r2-local.mjs'));
  cpSync(join(root, 'tests/wm-api.mjs'), join(dir, 'tests/wm-api.mjs'));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) return Promise.resolve({ stale: true });   // 找不到那一行，或不只一處
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, ['tests/wm-api.mjs'], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 150000);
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
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一行，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}　${got.tail}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
