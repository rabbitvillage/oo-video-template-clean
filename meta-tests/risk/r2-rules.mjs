// 檢查「R2 的檢查」本身（FR-041）：把後台的把關規則一條一條故意改壞，確認 tests/r2-api.mjs 真的會抓到。
// 用法：node meta-tests/risk/r2-rules.mjs
// 為什麼要有：檢查全部通過，有可能只是因為它根本沒有碰到那條規則（寫這份的時候就抓到兩條這樣的）。
// 做法：把 backend/、tools/r2-local.mjs、tests/r2-api.mjs 複製到暫時的資料夾，改壞其中一行，在那裡跑檢查，應該要「沒通過」，
//       而且沒通過的要是預期的那一項。專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak。全部跑完約一到兩分鐘。
// 規則的寫法改了（找不到要改壞的那一行）時，這裡會說是哪一條，請跟著更新下面的清單。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

// rule：這條規則在防什麼；from → to：把哪一行改壞；expect：檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '全新的資料庫第一次啟動，不可以把 R2 的影片自動上架', file: 'backend/app.js',
    from: `lib.videos.filter((v) => v.source !== 'r2').map((v) => ({ id: v.id, path: v.path })), 'published')`, to: `lib.videos.map((v) => ({ id: v.id, path: v.path })), 'published')`, expect: '全新的資料庫先同步 R2' },
  { rule: 'R2 先登記過草稿，不可以讓 PikPak 的影片失去「第一次啟動自動上架」', file: 'backend/app.js',
    from: `!snap.videos.some((r) => !isR2(r.path)) && lib.videos.length`, to: `!snap.videos.length && lib.videos.length`, expect: 'PikPak 回來之後' },
  { rule: '檔名一樣，也不可以把 PikPak 影片的設定（包含已上架）接到 R2 的影片上', file: 'backend/app.js',
    from: `movedVideos(lib.videos.filter((v) => v.source !== 'r2'), snap.videos.filter((r) => !isR2(r.path)))`, to: `movedVideos(lib.videos, snap.videos)`, expect: '設定沒有被搬到 R2 的影片上' },
  { rule: 'R2 裡還沒登記的影片，不可以出現在「從 PikPak 匯入」那一頁', file: 'backend/app.js',
    from: `const items = every.filter((v) => !(v.source === 'r2' && v.status === 'new'));`, to: `const items = every;`, expect: '不會把它列成「還沒匯入的檔案」' },
  { rule: 'R2 的影片不可以從「從 PikPak 匯入」的入口匯入（更不可以直接上架）', file: 'backend/admin.js',
    from: `x.status === 'new' && x.source !== 'r2');`, to: `x.status === 'new');`, expect: '硬要匯入它' },
  { rule: 'R2 同步不可以讓過期的 PikPak 清單看起來像剛讀的（PikPak 連不上時要照實顯示）', file: 'backend/app.js',
    from: `at: (base.at || 0) + 1,`, to: `at: Date.now(),`, expect: 'PikPak 連不上：管理端照實顯示' },
  { rule: 'R2 的影片一律由後台從儲存桶送', file: 'backend/app.js',
    from: `        return r2 ? await r2.send(request, item, m[1]) : new Response('not found', { status: 404 });`, to: ``, expect: '會員從頭播' },
  { rule: '上傳的檔名不可以跳出片庫的位置', file: 'backend/r2.js',
    from: `if (!s || s === '.' || s === '..' || s.length > 200 || s !== s.trim() || /[\\u0000-\\u001f\\u007f\\\\]/.test(s)) throw fail('資料夾或檔名裡有不能用的字。');`,
    to: `if (!s || s === '.' || s.length > 200 || s !== s.trim() || /[\\u0000-\\u001f\\u007f\\\\]/.test(s)) throw fail('資料夾或檔名裡有不能用的字。');`, expect: '想跳出片庫' },
  { rule: '上傳只收影片、圖片、字幕與 .nfo', file: 'backend/r2.js',
    from: `if (!OK_EXT.test(segs[segs.length - 1])) throw fail('只收影片、圖片、字幕（.ass、.ssa）與 .nfo。');`, to: ``, expect: '不是影片、圖片、字幕' },
  { rule: '上傳的內容一定要標明是檔案（別的網站偷送不出這種請求）', file: 'backend/r2.js',
    from: `if (!(request.headers.get('content-type') || '').includes('application/octet-stream')) throw fail('格式不對。', 415);`, to: ``, expect: '被擋（415）' },
  { rule: '一次上傳不可以超過一段的大小', file: 'backend/r2.js',
    from: `if (buf.byteLength > PART_BYTES) throw fail('這一段太大了。', 413);`, to: ``, also: [`if (Number(request.headers.get('content-length')) > PART_BYTES) throw fail('這一段太大了。', 413);`], expect: '被擋（413）' },
  { rule: '片庫以外的東西（儲存桶裡其他位置）不可以被列出來或當成影片', file: 'backend/r2.js',
    from: `async function listAll(bucket, prefix = PREFIX) {`, to: `async function listAll(bucket, prefix = '') {`, expect: '片庫以外的東西' },
  // 刪除（FR-042）
  { rule: '刪整個作品只刪那一個資料夾，名字開頭一樣的另一個作品不可以被波及', file: 'backend/r2.js',
    from: `return PREFIX + s + '/';`, to: `return PREFIX + s;`, expect: '名字開頭一樣的另一個作品' },
  { rule: '刪整個作品的名字不可以有斜線、..、空的（不可以拿來刪別的位置）', file: 'backend/r2.js',
    from: `if (!s || s === '.' || s === '..' || s.length > 200 || s !== s.trim() || /[\\u0000-\\u001f\\u007f\\\\/]/.test(s)) throw fail('作品資料夾的名字不對。');`, to: ``, expect: '刪整個作品、名字不對' },
  { rule: '刪檔案時，片庫裡只移除這一次刪掉的影片，別的影片不可以被順便移除', file: 'backend/admin.js',
    from: `x.source === 'r2' && x.missing && gone.has(x.path));`, to: `x.source === 'r2' && x.missing);`, expect: '刪一張圖片' },
  { rule: '刪掉影片的檔案時，片庫裡那一支要一起移除（不留一筆已上架卻播不了的影片）', file: 'backend/admin.js',
    from: `            await store.removeVideo(x.id);`, to: ``, expect: '片庫裡那一支一起移除' },
];

// 做一份暫時的副本，改壞指定的那一行（rule 是 null 就是不改，當對照），在那裡跑檢查
function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-r2-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  mkdirSync(join(dir, 'tools')); mkdirSync(join(dir, 'tests'));
  cpSync(join(root, 'tools/r2-local.mjs'), join(dir, 'tools/r2-local.mjs'));
  cpSync(join(root, 'tests/r2-api.mjs'), join(dir, 'tests/r2-api.mjs'));
  cpSync(join(root, 'package.json'), join(dir, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    let text = readFileSync(file, 'utf8');
    for (const from of [rule.from, ...(rule.also || [])]) {
      if (text.split(from).length !== 2) return Promise.resolve({ stale: true });   // 找不到那一行，或不只一處
      text = text.replace(from, from === rule.from ? rule.to : '');
    }
    writeFileSync(file, text);
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, ['tests/r2-api.mjs'], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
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
// 一次跑四條，省時間（每一條各用自己的暫時資料夾、隨機的連接埠）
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
