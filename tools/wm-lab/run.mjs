#!/usr/bin/env node
/*
 * 隱形水印實測：把整個流程跑一遍
 * ------------------------------------------------------------
 * 用法：node tools/wm-lab/run.mjs 片名 [步驟,步驟…]
 *   片名：.local/wm-lab/out/片名/clip.mp4 要先準備好（兩分鐘的母片）
 *   步驟（不給就全部做）：embed 藏記號、member 組出「某位會員拿到的影片」、quality 量畫質、
 *                        attack 模擬盜錄、detect 讀回記號、report 整理成表
 *
 * 流程：
 *   1. embed    母片各做一份 A 版、B 版（藏的記號相反），另外做一份沒藏記號的對照
 *   2. member   A、B 各切成 4 秒一段；照一位假想會員的編號（30 個 0/1），每一段挑 A 或 B，接成他拿到的影片
 *   3. quality  A 版和母片比：畫質掉了多少（和「沒藏記號、只是壓縮」的對照比較）
 *   4. attack   對那位會員的影片做各種盜錄會做的事（tools/wm-lab/attacks.mjs）
 *   5. detect   每一份讀回記號，照段落判斷 A/B，和他的編號比對
 *   6. report   結果存成 .local/wm-lab/out/片名/report.json
 *
 * 只在這台電腦上跑，不連網路。需要 ffmpeg 與 .local/wm-lab/venv（Video Seal）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ATTACKS, runAttacks } from './attacks.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const LAB = resolve(here, '../../.local/wm-lab');
const PY = join(LAB, 'venv/bin/python');
const WM = join(here, 'wm.py');
const SEG = 4;   // 一段幾秒

const [name, stepArg] = process.argv.slice(2);
if (!name) { console.error('用法：node tools/wm-lab/run.mjs 片名 [embed,member,quality,attack,detect,report]'); process.exit(1); }
const steps = stepArg ? stepArg.split(',') : ['embed', 'member', 'quality', 'attack', 'detect', 'report'];
const dir = join(LAB, 'out', name);
const clip = join(dir, 'clip.mp4');
if (!existsSync(clip)) { console.error('找不到母片：' + clip); process.exit(1); }

const sh = (cmd, args, opt = {}) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 << 20, ...opt });
  if (r.status !== 0) throw new Error(`${cmd} 失敗：${(r.stderr || r.stdout || '').trim().split('\n').slice(-4).join(' ／ ')}`);
  return r;
};
const ff = (args) => sh('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const py = (args) => { const r = sh(PY, [WM, ...args], { env: { ...process.env, PYTHONWARNINGS: 'ignore' } }); return r.stdout.trim(); };
const probe = (f) => JSON.parse(sh('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=r_frame_rate,width,height:format=duration,size', '-of', 'json', f]).stdout);
const info = probe(clip);
const [fn, fd] = info.streams[0].r_frame_rate.split('/').map(Number);
const fps = fn / fd;
const gop = Math.round(fps * SEG);     // 一段幾格
const segSecs = gop / fps;             // 一段實際幾秒（每秒 23.976 格時是 4.004 秒）
const nseg = Math.floor(Number(info.format.duration) / segSecs);

// 假想的會員編號：每一段給 A（1）還是 B（0）。用固定的算法產生，每次執行都一樣；長度就是段數
function pattern(n, seed = 0x2f6e2b1) {
  let s = seed, out = '';
  for (let i = 0; i < n; i++) { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; out += s & 1; }
  return out;
}
const MEMBER = pattern(nseg);
const report = existsSync(join(dir, 'report.json')) ? JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) : {};
const save = () => writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 1));
Object.assign(report, { name, fps, seg: segSecs, nseg, member: MEMBER, width: info.streams[0].width, height: info.streams[0].height });
const log = (s) => console.log(s);

if (steps.includes('embed')) {
  log(`【藏記號】${name}：${info.streams[0].width}×${info.streams[0].height}，每秒 ${fps.toFixed(3)} 格，${nseg} 段`);
  report.embed = {};
  for (const v of ['A', 'B']) {
    log(py(['embed', clip, join(dir, v + '.mp4'), '--variant', v, '--crf', '18', '--seg', String(SEG)]).split('\n').pop());
    report.embed[v] = JSON.parse(readFileSync(join(dir, v + '.mp4.json'), 'utf8'));
  }
  // 對照：沒藏記號，用一模一樣的壓縮設定
  ff(['-i', clip, '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-g', String(gop), '-keyint_min', String(gop), '-sc_threshold', '0', '-x264-params', 'open-gop=0', join(dir, 'O.mp4')]);
  save();
}

if (steps.includes('member')) {
  // A、B 各切成一段一段（每段從關鍵格開始，所以兩版可以互換），聲音用母片的
  for (const v of ['A', 'B']) {
    mkdirSync(join(dir, 'hls', v), { recursive: true });
    ff(['-i', join(dir, v + '.mp4'), '-i', clip, '-map', '0:v', '-map', '1:a', '-c', 'copy', '-f', 'hls', '-hls_time', String(SEG), '-hls_list_size', '0', '-hls_playlist_type', 'vod',
      '-hls_segment_type', 'mpegts', '-hls_segment_filename', join(dir, 'hls', v, 'seg_%03d.ts'), join(dir, 'hls', v, 'index.m3u8')]);
  }
  // 這位會員的播放清單：每一段照他的編號挑 A 或 B
  const lines = readFileSync(join(dir, 'hls', 'A', 'index.m3u8'), 'utf8').split('\n');
  let i = 0;
  const list = lines.map((l) => (/^seg_\d+\.ts$/.test(l.trim()) ? `${(MEMBER[i++] ?? '1') === '1' ? 'A' : 'B'}/${l.trim()}` : l)).join('\n');
  writeFileSync(join(dir, 'hls', 'member.m3u8'), list);
  report.segments = i;
  // 他實際拿到的影片：照清單把各段接起來（不重新壓縮）
  ff(['-allowed_extensions', 'ALL', '-protocol_whitelist', 'file,crypto,data', '-i', join(dir, 'hls', 'member.m3u8'), '-c', 'copy', join(dir, 'member.mp4')]);
  // 接起來的影片從頭解到尾，有沒有錯誤（兩版交界的地方最容易出問題）
  const check = spawnSync('ffmpeg', ['-hide_banner', '-v', 'error', '-i', join(dir, 'member.mp4'), '-f', 'null', '-'], { encoding: 'utf8' });
  report.memberDecodeErrors = (check.stderr || '').trim().split('\n').filter(Boolean).length;
  log(`【會員的影片】${i} 段照編號 ${MEMBER} 接好；從頭解到尾的錯誤訊息：${report.memberDecodeErrors} 行`);
  save();
}

if (steps.includes('quality')) {
  // 和母片比：PSNR、SSIM 越高越像；VMAF 是照人眼感受算的分數（滿分 100）
  // 兩支影片照「第幾格」對齊，不照時間（母片的第一格不一定從 0 秒開始，照時間對會錯開一格，分數會假性地很差）。
  // 藏記號的版本是經過一格一格重排的，開頭可能比母片多出重複的幾格：先把多的丟掉
  const count = (f) => Number(sh('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', f]).stdout.trim().split(',')[0]);
  const base = count(clip);
  const metric = (file) => {
    const extra = Math.max(0, count(file) - base);
    const pair = `[0:v]select='gte(n\\,${extra})',setpts=N/FRAME_RATE/TB[a];[1:v]setpts=N/FRAME_RATE/TB[b];[a][b]`;
    const run = (filter) => spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-i', clip, '-lavfi', pair + filter, '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 << 20 }).stderr;
    const v = run('libvmaf=n_threads=8'), p = run('psnr'), m = run('ssim');
    return { vmaf: Number((v.match(/VMAF score: ([\d.]+)/) || [])[1]), psnr: Number((p.match(/average:([\d.]+)/) || [])[1]), psnrMin: Number((p.match(/min:([\d.]+)/) || [])[1]), ssim: Number((m.match(/All:([\d.]+)/) || [])[1]), droppedLeadingFrames: extra };
  };
  report.quality = { O: metric(join(dir, 'O.mp4')), A: metric(join(dir, 'A.mp4')), B: metric(join(dir, 'B.mp4')) };
  for (const [k, q] of Object.entries(report.quality)) log(`【畫質】${k === 'O' ? '沒藏記號（對照）' : k + ' 版'}：VMAF ${q.vmaf.toFixed(1)}　PSNR ${q.psnr.toFixed(1)}（最差的一格 ${q.psnrMin.toFixed(1)}）　SSIM ${q.ssim.toFixed(4)}`);
  save();
}

if (steps.includes('attack')) {
  const done = runAttacks(join(dir, 'member.mp4'), join(dir, 'attacks'));
  report.attacks = Object.fromEntries(done.map((a) => [a.id, { name: a.name, bytes: a.bytes }]));
  log(`【模擬盜錄】做了 ${done.length} 種`);
  save();
}

if (steps.includes('detect')) {
  mkdirSync(join(dir, 'scores'), { recursive: true });
  const run = (id, file, pat) => {
    const out = join(dir, 'scores', id + '.json');
    py(['detect', file, out, '--every', '3']);   // 每 3 格讀 1 格：和壓縮的四格週期錯開，各種畫格都讀得到
    return JSON.parse(py(['eval', out, '--pattern', pat, '--seg', String(segSecs), '--json']).split('\n').pop());
  };
  report.detect = {};
  // 對照組：整支都是 A、整支都是 B、沒藏記號的、會員那一份（沒被動過）
  const cases = [['pure-A', join(dir, 'A.mp4'), '1'.repeat(nseg), '整支都是 A 版'], ['pure-B', join(dir, 'B.mp4'), '0'.repeat(nseg), '整支都是 B 版'],
    ['unmarked', join(dir, 'O.mp4'), MEMBER, '沒藏記號的對照（應該讀不出來）'], ['member', join(dir, 'member.mp4'), MEMBER, '會員那一份，沒被動過'],
    ...ATTACKS.filter((a) => existsSync(join(dir, 'attacks', a.id + '.mp4'))).map((a) => [a.id, join(dir, 'attacks', a.id + '.mp4'), MEMBER, a.name])];
  for (const [id, file, pat, label] of cases) {
    const r = run(id, file, pat);
    report.detect[id] = { label, ...r };
    log(`【讀回】${label.padEnd(26, '　')} ${String(r.right).padStart(2)}/${r.total} 段　每段分數離 0：最小 ${r.margin_min.toFixed(3)}、平均 ${r.margin_mean.toFixed(3)}　每格記號讀對 ${(r.frame_agree_mean * 100).toFixed(0)}%`);
    save();
  }
}

if (steps.includes('report')) { save(); log('結果存在 ' + join(dir, 'report.json')); }
