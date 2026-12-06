// 檢查「字幕後台的檢查」本身（母版-FR-008；原站 FR-054 那一份擴充而來）：把後台的規則一條一條故意改壞，確認 tests/mkv-subs-api.mjs 真的會抓到。
// 用法：node meta-tests/risk/mkv-subs-rules.mjs
// 為什麼要有：這些規則壞了，字幕多半照樣顯示得出來，看不出來（例如字型被當成網頁送出、掃描時又去讀 MKV 讓管理端卡住（FR-057）、
// 下架的影片字幕還拿得到、後製換了 .ass 觀眾還看到舊的、管理端交上來的是別的檔案抽的）。
// 做法和 meta-tests/risk/frames-rules.mjs 一樣：複製到暫時的資料夾、改壞一行、在那裡跑檢查，應該要「沒通過」，而且是預期的那一項。
// 專案裡的檔案完全不動。不連 Cloudflare、不連 PikPak。要先裝 ffmpeg。約五分鐘。
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));

// rule：這條規則在防什麼；file：哪個檔案；from → to：把哪一段改壞；expect：檢查裡應該沒通過的那一項（名字的一部分）
const RULES = [
  { rule: '字型的內容類型只收字型類的（附件謊稱是網頁時，不能讓瀏覽器把它當網頁打開）', file: 'backend/mkvsubs.js',
    from: `FONT_TYPE.test(f.mime) ? f.mime : 'font/ttf'`, to: `f.mime`, expect: '謊稱是網頁' },
  { rule: '送字幕與字型時不准瀏覽器猜類型', file: 'backend/mkvsubs.js',
    from: `Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff',\n  });`, to: `Vary: 'Cookie',\n  });`, expect: '不讓瀏覽器猜類型' },
  { rule: '旁邊有後製的 .ass 的 MKV：外掛的與內建的都列（以前只列外掛的）', file: 'backend/mkvsubs.js',
    from: `v.subs = (v.subs || []).filter((s) => s.from !== 'mkv');`, to: `v.subs = (v.subs || []).filter((s) => s.from !== 'mkv'); if (v.subs.length) return;`, expect: '旁邊放了後製 .ass 的 MKV' },
  { rule: '名字撞在一起時內建的加「（內建）」（不要讓觀眾看到兩個一模一樣的名字）', file: 'backend/mkvsubs.js',
    from: `for (const s of subs) if (s.from === 'mkv' && files.has(s.label)) s.label += '（內建）';`, to: ``, expect: '名字撞在一起' },
  { rule: '檔案沒變就沿用上一次查到的（不然每次掃描後，每一支都要在點開時重新讀一次）', file: 'backend/mkvsubs.js',
    from: `if (p && p.mkv && p.bytes === v.bytes && p.modified === v.modified) {`, to: `if (false) {`, expect: '只有那一支標回 probe' },
  { rule: '檔案換了（修改時間不同）要重新查，不能沿用舊的', file: 'backend/mkvsubs.js',
    from: `if (p && p.mkv && p.bytes === v.bytes && p.modified === v.modified) {`, to: `if (p && p.mkv) {`, expect: '只有那一支標回 probe' },
  { rule: '索引裡查不到每一句位置的字幕不列出來（要整支讀完才拿得到）', file: 'backend/mkvsubs.js',
    from: `const tracks = subs.filter((t) => indexed.has(t.num)).map(`, to: `const tracks = subs.map(`, expect: '找不到索引' },
  { rule: '抽好的存在 R2，之後直接從 R2 給，不再讀 PikPak', file: 'backend/mkvsubs.js',
    from: `const o = await bucket.get(base + 'index.json');`, to: `const o = null;`, expect: '另一台後台（手上沒有記著）' },
  { rule: '抽好了要記下來（片庫清單標 ready，播放頁就不用先叫後台抽）', file: 'backend/mkvsubs.js',
    from: `if (store) await store.markSubs(vid, fp).catch(() => {});`, to: ``, expect: '改標 ready' },
  { rule: '管理端交上來的：檔案大小要和片庫裡的一樣（不然是別的版本抽的）', file: 'backend/mkvsubs.js',
    from: `if (Number(info.bytes) !== video.bytes) throw`, to: `if (false) throw`, expect: '說的檔案大小和片庫裡的不同' },
  { rule: '管理端交上來的：說有的字型都要已經交上來，才算抽好', file: 'backend/mkvsubs.js',
    from: 'for (let i = 0; i < fonts.length; i++) if (!(await bucket.head(base + `f${i}`)))', to: 'for (let i = 0; i < 0; i++) if (!(await bucket.head(base + `f${i}`)))', expect: '字型沒交上來' },
  { rule: '管理端交檔案一定要標明是原始資料（別的網站沒辦法偷偷送出這種請求）', file: 'backend/admin.js',
    from: `if (!(request.headers.get('content-type') || '').includes('application/octet-stream')) return json({ error: '格式不對。' }, 415);\n          if (Number(request.headers.get('content-length')) > 48`,
    to: `if (Number(request.headers.get('content-length')) > 48`, expect: '沒標明是原始資料' },
  { rule: '字幕跟著它的影片走：影片下架，會員就拿不到它的字幕與字型', file: 'backend/app.js',
    from: `if ((await store.statusOf(m[1] === 'sub' ? item.video : m[2])) !== 'published')`, to: `if ((await store.statusOf(m[1] === 'sub' ? 'x' : m[2])) === 'nope')`, expect: '下架後：會員拿不到字幕' },
  { rule: '訪客拿不到內建字幕', file: 'backend/app.js',
    from: `else if (!me && !admin) return new Response('請先登入', { status: 401, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });\n      }\n      // 字幕（母版-FR-008`,
    to: `else if (!me && !admin && m[1] !== 'sub') return new Response('請先登入', { status: 401, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });\n      }\n      // 字幕（母版-FR-008`, expect: '訪客拿內建字幕' },
  { rule: '外掛字幕的網址帶著字幕檔的版本（後製換了同名的 .ass，觀眾不會還看到記著的舊字幕）', file: 'backend/pikpak.js',
    from: 'src: `/sub/${sid}?v=${s.file.bytes}-${s.file.modified}`', to: `src: '/sub/' + sid`, expect: '外掛字幕的網址帶著字幕檔的版本' },
  { rule: '只有帶著版本的網址才讓瀏覽器記一天（舊的網址照舊只記 10 分鐘）', file: 'backend/mkvsubs.js',
    from: `new URL(request.url).searchParams.has('v') ? 'private, max-age=86400' : 'private, max-age=600'`, to: `'private, max-age=86400'`, expect: '沒帶版本的網址' },
  // FR-057：點開才查
  { rule: '掃描時不讀任何 MKV（以前掃描時順便查，管理端打開要多等最多 15 秒）', file: 'backend/app.js',
    from: `await mkvSubs.attach(videos, assets, prev, { limit: 0 }).catch(() => {});`, to: `await mkvSubs.attach(videos, assets, prev, { limit: 99 }).catch(() => {});`, expect: '掃描時不讀任何 MKV' },
  { rule: 'R2 同步時不讀任何 MKV（以前同步時順便查，上傳、刪除完要多等最多 20 秒）', file: 'backend/r2.js',
    from: `(prev && prev.videos) || [], { limit: 0 })`, to: `(prev && prev.videos) || [], { limit: 99 })`, expect: 'R2 同步時不查 MKV' },
  { rule: '問字幕清單先看人：訪客不能讓後台去讀 PikPak', file: 'backend/app.js',
    from: `else if (!me && !admin) return json({ error: '請先登入' }, 401);`, to: ``, expect: '訪客問字幕清單' },
  { rule: '點開時查到的存回共用的掃描結果（別台後台、下一個人都不用再查）', file: 'backend/app.js',
    from: `if (await store.saveScanIf(data.at, packed, s.at)) { adopt(data); return; }`, to: `adopt(data); return;`, expect: '查到的存回共用的掃描結果' },
  { rule: '點開時查到的 R2 字幕存回 R2 的同步結果（下一次同步才沿用得到）', file: 'backend/r2.js',
    from: `      await save(part);\n      return part;`, to: `      return part;`, expect: '存回 R2 的同步結果' },
  { rule: '掃描結果壓縮後才存（以前沒壓縮，影片一多就存不進去，每一台都要各自重新掃描）', file: 'backend/app.js',
    from: `const packed = await pack(JSON.stringify(data));\n      if (packed.length < PACK_LIMIT) await store.saveScan`, to: `const packed = JSON.stringify(data);\n      if (packed.length < PACK_LIMIT) await store.saveScan`, expect: '壓縮後存進資料庫' },
  { rule: '讀 PikPak 逾時不能記成「沒有字幕」（逾時錯誤的 code 是數字，只有 mkv.js 自己的「看不懂」才算）', file: 'site/js/mkv.js',
    from: `export const unreadable = (e) => typeof (e && e.code) === 'string';`, to: `export const unreadable = (e) => !!(e && e.code);`, expect: '點開時讀 PikPak 一直逾時' },
  { rule: '舊版本記下的結果要再查一次（升級）', file: 'backend/app.js',
    from: `const needsProbe = (v) => v && v.ext === 'mkv' && !(v.mkv && v.mkv.v === PROBE_V);`, to: `const needsProbe = (v) => v && v.ext === 'mkv' && !v.mkv;`, expect: '舊版本記下的「沒有字幕」' },
  { rule: '升級重查讀不到時，舊的「有字幕」照舊列出（不會先不見）', file: 'backend/mkvsubs.js',
    from: `        v.mkv = p.mkv;\n        touched.add(v);`, to: `        v.mkv = p.mkv.v === PROBE_V ? p.mkv : null;\n        touched.add(v);`, expect: '不會先不見' },
  { rule: '讀網址時一段讀不到會再試，但明確拒絕的（404）不再試', file: 'site/js/mkv.js',
    from: `if (r.status < 500 && r.status !== 429) break;`, to: ``, expect: '明確拒絕（404）不再試' },
  { rule: '時間照 MKV 的時間單位換算', file: 'site/js/mkv.js',
    from: `const cs = Math.max(0, Math.round((t * scale) / 1e7));`, to: `const cs = Math.max(0, Math.round((t * 1000000) / 1e6));`, expect: '和放進去的原稿一模一樣' },
];

function trial(rule) {
  const dir = mkdtempSync(join(tmpdir(), 'oo-mkvsubs-meta-'));
  cpSync(join(root, 'backend'), join(dir, 'backend'), { recursive: true });
  for (const d of ['tools', 'tests/fixtures', 'site/js', 'site/vendor/jassub']) mkdirSync(join(dir, d), { recursive: true });
  for (const f of ['tools/r2-local.mjs', 'tests/mkv-subs-api.mjs', 'tests/fixtures/make-mkv-subs.mjs', 'site/js/mkv.js', 'site/vendor/jassub/default.woff2', 'package.json']) cpSync(join(root, f), join(dir, f));
  symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  if (rule) {
    const file = join(dir, rule.file);
    const text = readFileSync(file, 'utf8');
    if (text.split(rule.from).length !== 2) return Promise.resolve({ stale: true });   // 找不到那一段，或不只一處
    writeFileSync(file, text.replace(rule.from, rule.to));
  }
  return new Promise((done) => {
    const p = spawn(process.execPath, ['tests/mkv-subs-api.mjs'], { cwd: dir, env: { ...process.env, NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => p.kill('SIGKILL'), 240000);
    p.on('exit', (code) => { clearTimeout(timer); done({ code, failed: out.split('\n').filter((l) => l.startsWith('✗')).map((l) => l.slice(2)), tail: out.trim().split('\n').slice(-3).join(' ／ '), crash: out.trim().split('\n').filter((l) => !l.startsWith('✓') && !l.startsWith('[mkvsubs]')).slice(-14).join('\n      ') }); });
  });
}

let pass = 0, fail = 0;
const ok = (name, cond, got) => { cond ? pass++ : fail++; console.log(`${cond ? '✓' : '✗'} ${name}${cond ? '' : '\n    實際：' + got}`); };
const base = await trial(null);
ok('對照：沒有改壞任何東西時，副本裡的檢查全部通過（確認這個做法本身沒問題）', base.code === 0 && base.failed.length === 0, `沒通過的：${base.failed.join('｜') || '（沒有）'}　${base.tail}`);
// 同時跑 3 份（4 份時機器太忙，偶爾有一份在中途讀取被打斷，看起來像檢查壞了）
for (let i = 0; i < RULES.length; i += 3) {
  const batch = RULES.slice(i, i + 3);
  const results = await Promise.all(batch.map(trial));
  batch.forEach((r, j) => {
    const got = results[j];
    if (got.stale) { ok(`改壞「${r.rule}」`, false, `在 ${r.file} 找不到要改壞的那一段，或它出現不只一次（規則的寫法變了）：請更新這份檔案裡的清單`); return; }
    const hit = got.failed.some((name) => name.includes(r.expect));
    ok(`改壞「${r.rule}」→ 檢查抓得到`, got.code !== 0 && hit, hit ? `結束碼 ${got.code}` : `預期沒通過的是「${r.expect}」；實際沒通過的：${got.failed.map((n) => n.slice(0, 40)).join('｜') || '（沒有）'}\n      ${got.crash}`);
  });
}
console.log(fail ? `\n${fail} 項沒通過（共 ${pass + fail} 項）` : `\n全部通過（${pass} 項）：${RULES.length} 條規則改壞之後，檢查都抓得到`);
process.exit(fail ? 1 : 0);
