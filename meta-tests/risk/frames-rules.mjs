// 檢查「第一幀縮圖的檢查」本身（FR-047）：把後台的把關規則一條一條故意改壞，確認 tests/frames-api.mjs 真的會抓到。
// 用法：node meta-tests/risk/frames-rules.mjs
// 為什麼要有：這些規則壞了，網站照樣顯示得出圖，看不出來（例如誰都能把任意內容存成「圖片」給所有訪客、自己放的縮圖被蓋掉）。
// 做法和 meta-tests/risk/wm-rules.mjs 一樣：複製到暫時的資料夾、改壞一行、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak。約半分鐘。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

// rule：這條規則在防什麼；from → to：把哪一行改壞；expect：檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '只收標明 image/jpeg 的內容（別的網站用表單偷送的請求擋得下）', file: 'backend/frames.js',
    from: `if ((request.headers.get('content-type') || '').split(';')[0].trim() !== 'image/jpeg') throw fail('第一幀要用 JPEG 傳。', 415);`, to: ``, expect: '沒有標明是 JPEG' },
  { rule: '標成 JPEG 但內容不是的，不收（不然任何內容都會被當成圖片送給訪客）', file: 'backend/frames.js',
    from: `if (buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) throw fail('這不是 JPEG 圖片。');`, to: ``, expect: '標成 JPEG 但內容不是' },
  { rule: '一張最多 2 MB', file: 'backend/frames.js',
    from: `if (buf.length > FRAME_MAX) throw fail('圖片太大了。', 413);`, to: ``, expect: '超過 2 MB' },
  { rule: '送出時不准瀏覽器猜類型', file: 'backend/frames.js',
    from: `'X-Content-Type-Options': 'nosniff',`, to: ``, expect: '不准瀏覽器猜類型' },
  { rule: '自己放的縮圖永遠優先，第一幀只在沒有縮圖時用', file: 'backend/library.js',
    from: `thumb: s ? s.thumb || frameUrl(r?.frame) : null,`, to: `thumb: s ? frameUrl(r?.frame) || s.thumb : null,`, expect: '有自己縮圖的第 1 集就算存了第一幀' },
  { rule: '只有管理員能存（第一幀的入口在管理端的登入檢查後面）', file: 'backend/admin.js',
    from: `    if (!signedIn) return json({ error: '請先登入。' }, 401);`, to: `    if (!signedIn && !path.endsWith('/frame')) return json({ error: '請先登入。' }, 401);`, expect: '訪客存第一幀' },
  { rule: '換一張時，舊的那一張要刪掉（不留著佔空間）', file: 'backend/frames.js',
    from: `if (old && old !== name) await bucket.delete(PREFIX + old + '.jpg').catch(() => {});`, to: ``, expect: '舊的那一張從儲存桶刪掉' },
  { rule: '影片從清單移除時，它的第一幀一起刪', file: 'backend/admin.js',
    from: `if (frames) await frames.drop(v[1]); `, to: ``, expect: '它的第一幀也從儲存桶刪掉' },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-frames-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  mkdirSync(join(dir, 'tools')); mkdirSync(join(dir, 'tests'));
  cpSync(join(root, 'tools/r2-local.mjs'), join(dir, 'tools/r2-local.mjs'));
  cpSync(join(root, 'tests/frames-api.mjs'), join(dir, 'tests/frames-api.mjs'));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) return Promise.resolve({ stale: true });   // 找不到那一行，或不只一處
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, ['tests/frames-api.mjs'], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 120000);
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
