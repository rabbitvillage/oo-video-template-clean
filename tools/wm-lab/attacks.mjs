#!/usr/bin/env node
/*
 * 隱形水印實測：模擬盜錄的人會對影片做的事
 * ------------------------------------------------------------
 * 用法：node tools/wm-lab/attacks.mjs 輸入影片 輸出資料夾 [只跑哪幾種，用逗號分開]
 * 例如：node tools/wm-lab/attacks.mjs .local/wm-lab/out/A.mp4 .local/wm-lab/out/attacks/A
 *
 * 每一種做法各輸出一個檔案（檔名是做法的代號），之後交給讀記號的程式，看記號還讀不讀得回來。
 * 只在這台電腦上轉檔，不連網路。需要 ffmpeg（影片轉檔工具）。
 *
 * 做法照「常見、而且對水印傷害由小到大」排：
 *   重新壓縮（畫質高 → 低）、縮小解析度、裁掉邊緣、改每秒格數、調亮度與色彩、
 *   視窗播放再螢幕錄影（縮小放在黑邊裡、再壓縮兩次）、左右翻轉、裁掉片頭（段落對不齊）。
 * 模擬不了的：拿手機對著螢幕翻拍（有透視變形、摩爾紋、反光），那個要真的拍才知道。
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// vf：畫面的處理；crf：壓縮的程度（數字越大畫質越差、檔案越小）；extra：其他參數；pre：放在輸入前面的參數
export const ATTACKS = [
  { id: 'h264-crf23', name: '重新壓縮（畫質高）', crf: 23 },
  { id: 'h264-crf30', name: '重新壓縮（畫質低）', crf: 30 },
  { id: 'h264-crf36', name: '重新壓縮（畫質很差）', crf: 36 },
  { id: '720p-crf26', name: '縮成 720p 再壓縮', vf: 'scale=-2:720:flags=bicubic', crf: 26 },
  { id: '480p-crf28', name: '縮成 480p 再壓縮', vf: 'scale=-2:480:flags=bicubic', crf: 28 },
  { id: '360p-crf30', name: '縮成 360p 再壓縮', vf: 'scale=-2:360:flags=bicubic', crf: 30 },
  { id: 'crop5', name: '四邊各裁掉 5%，再放大回原本的大小', vf: 'crop=iw*0.9:ih*0.9,scale=1920:1080:flags=bicubic', crf: 23 },
  { id: 'crop15', name: '四邊各裁掉 15%（不放大）', vf: 'crop=iw*0.7:ih*0.7', crf: 23 },
  { id: 'fps30', name: '改成每秒 30 格', vf: 'fps=30', crf: 23 },
  { id: 'color', name: '調亮、加對比與飽和度', vf: 'eq=brightness=0.06:contrast=1.15:saturation=1.25', crf: 23 },
  { id: 'blur-noise', name: '輕微模糊加雜訊', vf: 'gblur=sigma=1.2,noise=alls=8:allf=t', crf: 26 },
  // 視窗播放再螢幕錄影：畫面縮成 1600×900 放在 1920×1080 的黑底中間、色彩略變，高位元率錄下來，再轉成 720p 上傳（壓縮兩次）
  { id: 'screenrec', name: '視窗播放再螢幕錄影，之後轉成 720p（壓縮兩次）', vf: 'scale=1600:900:flags=bilinear,pad=1920:1080:160:90:black,eq=contrast=1.05:saturation=1.1:gamma=0.95', crf: 20, then: { vf: 'scale=-2:720:flags=bicubic', crf: 27 } },
  { id: 'hflip', name: '左右翻轉', vf: 'hflip', crf: 23 },
  { id: 'cut-head', name: '裁掉開頭 1.7 秒（段落的起點對不齊）', pre: ['-ss', '1.7'], crf: 23 },
];

function ffmpeg(args) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' });
  if (r.error) throw new Error('找不到 ffmpeg：' + r.error.message);
  if (r.status !== 0) throw new Error('ffmpeg 失敗：' + (r.stderr || '').trim().split('\n').slice(-3).join(' '));
}
// 轉一次：畫面照 vf 處理，用 H.264 壓縮（盜版最常見的格式），聲音原封不動
const encode = (input, output, { vf, crf, pre = [] }) => ffmpeg([...pre, '-i', input, ...(vf ? ['-vf', vf] : []), '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-pix_fmt', 'yuv420p', '-c:a', 'copy', output]);

export function runAttacks(input, outDir, only = null) {
  mkdirSync(outDir, { recursive: true });
  const done = [];
  for (const a of ATTACKS) {
    if (only && !only.includes(a.id)) continue;
    const out = join(outDir, a.id + '.mp4');
    const t0 = Date.now();
    if (a.then) {
      const mid = join(outDir, a.id + '.step1.mp4');
      encode(input, mid, a);
      encode(mid, out, a.then);
    } else encode(input, out, a);
    done.push({ ...a, file: out, bytes: statSync(out).size, secs: (Date.now() - t0) / 1000 });
  }
  return done;
}

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] || '')) {   // 直接執行這個檔案時（路徑有中文，不能直接比網址）
  const [input, outDir, only] = process.argv.slice(2);
  if (!input || !outDir) { console.error('用法：node tools/wm-lab/attacks.mjs 輸入影片 輸出資料夾 [代號,代號…]'); process.exit(1); }
  for (const a of runAttacks(input, outDir, only ? only.split(',') : null)) console.log(`${a.id.padEnd(12)} ${(a.bytes / 1024 / 1024).toFixed(1).padStart(7)} MB  ${a.secs.toFixed(1).padStart(6)} 秒  ${a.name}`);
}
