#!/usr/bin/env node
/*
 * 隱形水印實測：把結果整理成一張表
 * ------------------------------------------------------------
 * 用法：node tools/wm-lab/summary.mjs 片名 [片名…]        （加 --md 輸出成文件用的表格）
 * 讀 .local/wm-lab/out/片名/report.json（由 run.mjs 產生），印出每一種模擬盜錄之後：
 *   判斷正確的段數、最弱一段的分數、平均分數、「不可靠」的段數。
 *
 * 「不可靠」怎麼算：沒藏記號的影片照樣讀一次，每一段也會有一個很小的分數（雜訊）。
 * 取那些分數裡離 0 最遠的一個，乘以 3 當門檻；某一段的分數離 0 比門檻還近，就算不可靠
 * ——它這次也許判斷對了，但那和丟銅板差不多，實際追查時不能算數。
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const LAB = resolve(dirname(fileURLToPath(import.meta.url)), '../../.local/wm-lab');
const args = process.argv.slice(2);
const md = args.includes('--md');
const names = args.filter((a) => !a.startsWith('--'));
if (!names.length) { console.error('用法：node tools/wm-lab/summary.mjs 片名 [片名…] [--md]'); process.exit(1); }

for (const name of names) {
  const r = JSON.parse(readFileSync(join(LAB, 'out', name, 'report.json'), 'utf8'));
  const noise = Math.max(...r.detect.unmarked.seg_scores.filter((x) => x !== null).map(Math.abs));
  const floor = noise * 3;
  const rows = Object.entries(r.detect).filter(([id]) => id !== 'unmarked').map(([id, d]) => {
    const s = d.seg_scores.filter((x) => x !== null).map(Math.abs);
    return { id, label: d.label, right: d.right, total: d.total, min: Math.min(...s), mean: s.reduce((a, b) => a + b, 0) / s.length, weak: s.filter((x) => x < floor).length, agree: d.frame_agree_mean };
  });
  // 如果一段不是 4 秒、而是更短：把每一段再切成 2 等分、4 等分，各自判斷，看還對不對（同樣長度的影片就能藏更多位元）
  // 段落越短，沒藏記號時的雜訊也越大，所以門檻要用同樣長度的段落重新量（一樣是離 0 最遠的那個乘以 3）
  const floorAt = (parts) => {
    const sc = JSON.parse(readFileSync(join(LAB, 'out', name, 'scores', 'unmarked.json'), 'utf8'));
    const sums = new Map();
    sc.frames.forEach((f, i) => { const sub = Math.floor(f / sc.fps / (r.seg / parts)); const e = sums.get(sub) || { sum: 0, n: 0 }; e.sum += sc.scores[i]; e.n++; sums.set(sub, e); });
    return 3 * Math.max(...[...sums.values()].filter((e) => e.n >= 3).map((e) => Math.abs(e.sum / e.n)));
  };
  const floors = { 2: floorAt(2), 4: floorAt(4) };
  const shorter = (id, d, parts) => {
    const sc = JSON.parse(readFileSync(join(LAB, 'out', name, 'scores', id + '.json'), 'utf8'));
    const pat = id === 'pure-A' ? '1'.repeat(r.nseg) : id === 'pure-B' ? '0'.repeat(r.nseg) : r.member;
    const sums = new Map();
    sc.frames.forEach((f, i) => {
      const t = f / sc.fps + d.shift;
      const sub = Math.floor(t / (r.seg / parts)), k = Math.floor(sub / parts) - d.lag;
      if (k < 0 || k >= pat.length) return;
      const e = sums.get(sub) || { sum: 0, n: 0, want: pat[k] === '1' ? 1 : -1 };
      e.sum += sc.scores[i]; e.n++; sums.set(sub, e);
    });
    const list = [...sums.values()].filter((e) => e.n >= 3);
    return { right: list.filter((e) => Math.sign(e.sum) === e.want).length, total: list.length, weak: list.filter((e) => Math.abs(e.sum / e.n) < floors[parts]).length };
  };
  for (const x of rows) { x.s2 = shorter(x.id, r.detect[x.id], 2); x.s1 = shorter(x.id, r.detect[x.id], 4); }
  const q = r.quality || {};
  const e = r.embed || {};
  const head = `${name}：${r.width}×${r.height}，每秒 ${r.fps.toFixed(3)} 格，${r.nseg} 段（每段 ${r.seg.toFixed(3)} 秒）`;
  const speed = e.A ? `藏記號：每秒 ${e.A.embed_fps.toFixed(0)} 格（${e.A.device}）；${e.A.video_secs.toFixed(0)} 秒的影片，一版連解碼與壓縮共 ${e.A.total_secs.toFixed(0)} 秒` : '';
  const qual = q.A ? `畫質（和母片比）：沒藏記號 VMAF ${q.O.vmaf.toFixed(1)}／PSNR ${q.O.psnr.toFixed(1)}；A 版 VMAF ${q.A.vmaf.toFixed(1)}／PSNR ${q.A.psnr.toFixed(1)}（最差的一格 ${q.A.psnrMin.toFixed(1)}）` : '';
  const base = `沒藏記號的對照：判斷對 ${r.detect.unmarked.right}/${r.detect.unmarked.total} 段（亂猜的水準），各段分數離 0 最遠 ${noise.toFixed(3)} → 不可靠的門檻 ${floor.toFixed(3)}（2 秒一段時 ${floors[2].toFixed(3)}，1 秒一段時 ${floors[4].toFixed(3)}）`;
  if (md) {
    console.log(`\n### ${head}\n\n- ${speed}\n- ${qual}\n- ${base}\n- 兩版交界的地方解碼錯誤：${r.memberDecodeErrors} 行\n`);
    console.log('| 做法 | 4 秒一段：判斷正確 | 最弱一段 | 平均 | 不可靠 | 2 秒一段：正確（不可靠） | 1 秒一段：正確（不可靠） |\n|---|---|---|---|---|---|---|');
    for (const x of rows) console.log(`| ${x.label} | ${x.right}/${x.total} | ${x.min.toFixed(3)} | ${x.mean.toFixed(3)} | ${x.weak} | ${x.s2.right}/${x.s2.total}（${x.s2.weak}） | ${x.s1.right}/${x.s1.total}（${x.s1.weak}） |`);
  } else {
    console.log(`\n${head}\n${speed}\n${qual}\n${base}\n兩版交界的地方解碼錯誤：${r.memberDecodeErrors} 行`);
    for (const x of rows) console.log(`  ${String(x.right).padStart(2)}/${x.total}　最弱 ${x.min.toFixed(3)}　平均 ${x.mean.toFixed(3)}　不可靠 ${String(x.weak).padStart(2)} 段｜2 秒一段 ${String(x.s2.right).padStart(2)}/${x.s2.total}（不可靠 ${x.s2.weak}）｜1 秒一段 ${String(x.s1.right).padStart(3)}/${x.s1.total}（不可靠 ${x.s1.weak}）　${x.label}`);
  }
}
