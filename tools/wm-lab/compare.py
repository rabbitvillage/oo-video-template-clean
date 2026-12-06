#!/usr/bin/env python
"""
隱形水印實測：做一張「看得出來嗎」的對照圖
------------------------------------------------------------
用法：compare.py 母片 藏了記號的影片 第幾秒 輸出.png [--box 寬x高+左+上] [--gain 20]

輸出的圖由左到右三格（同一個時間、同一塊畫面，原始大小不縮放）：
  1. 母片（沒藏記號）
  2. 藏了記號的版本
  3. 兩者的差別放大 --gain 倍（預設 20 倍；灰色 = 沒有差別）。這一格才看得到記號長什麼樣子
最後印出這一塊畫面的平均差別（0 到 255 的刻度上差多少）。
只在這台電腦上跑，需要 ffmpeg。
"""
import argparse
import subprocess

import cv2
import numpy as np


def grab(path, t, w, h):
    """取出第 t 秒那一格畫面（RGB）。"""
    out = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(t), '-i', str(path), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(out, np.uint8).reshape(h, w, 3)


def size(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', str(path)], capture_output=True, text=True, check=True).stdout
    w, h = out.strip().split(',')[:2]
    return int(w), int(h)


def main():
    p = argparse.ArgumentParser()
    p.add_argument('original'); p.add_argument('marked'); p.add_argument('t', type=float); p.add_argument('output')
    p.add_argument('--box', default='')      # 例如 640x360+200+100；不給就是整格畫面
    p.add_argument('--gain', type=float, default=20)
    a = p.parse_args()
    w, h = size(a.original)
    o, m = grab(a.original, a.t, w, h), grab(a.marked, a.t, w, h)
    if a.box:
        wh, x, y = a.box.split('+')
        bw, bh = map(int, wh.split('x'))
        x, y = int(x), int(y)
        o, m = o[y:y + bh, x:x + bw], m[y:y + bh, x:x + bw]
    diff = m.astype(np.float32) - o.astype(np.float32)
    amp = np.clip(128 + diff * a.gain, 0, 255).astype(np.uint8)
    gap = np.full((o.shape[0], 8, 3), 0, np.uint8)
    sheet = np.concatenate([o, gap, m, gap, amp], axis=1)
    cv2.imwrite(a.output, cv2.cvtColor(sheet, cv2.COLOR_RGB2BGR))
    print(f'這一塊畫面平均差 {np.abs(diff).mean():.2f}（0 到 255 的刻度），最大差 {np.abs(diff).max():.0f}；圖存在 {a.output}')


if __name__ == '__main__':
    main()
