#!/usr/bin/env python
"""
隱形水印實測：藏記號、讀記號、算準確率
------------------------------------------------------------
用的是 Video Seal（Meta 公開的影片隱形水印工具，MIT 授權；程式與模型都在專案的 .local/wm-lab，只在這台電腦）。
這支程式只做實測，不是網站的一部分，不連網路。

做法（「兩版交錯」）：
  每支影片事先做兩版，肉眼看不出差別：A 版藏一串固定的 256 個記號，B 版藏完全相反的那一串。
  影片切成幾秒一段；給某位會員的影片，每一段挑 A 或 B，挑的順序就是他的編號。
  拿到外流的影片後，讀出每一格畫面藏的記號，和 A 那一串比：越像 A 分數越正，越像 B 分數越負；
  一段裡的分數平均起來，正的就是 A、負的就是 B。只要判斷正負，所以就算每個記號只讀對六七成也夠。

用法（都用 .local/wm-lab/venv 裡的 Python 跑）：
  wm.py embed  輸入影片 輸出影片 --variant A|B [--crf 18] [--seg 4]     藏記號，輸出 H.264；每 --seg 秒一個可以切開的點
  wm.py detect 輸入影片 輸出.json [--every 1]                           讀每一格的記號，存成分數
  wm.py eval   分數.json --pattern 0110… --seg 4 [--shift auto]          照段落判斷 A/B，和應該的順序比
"""
import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

LAB = Path(os.environ.get('WM_LAB') or Path(__file__).resolve().parents[2] / '.local' / 'wm-lab')
NBITS = 256
SEED = 20261117   # A 版那一串記號是用這個數字固定產生的（B 版是它的相反）


def msg_a():
    """A 版藏的 256 個記號（0 或 1）。固定的：每次執行都一樣。"""
    return np.random.RandomState(SEED).randint(0, 2, NBITS).astype(np.float32)


def probe(path):
    """影片的寬、高、每秒格數、總長度。"""
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate,avg_frame_rate:format=duration', '-of', 'json', str(path)], capture_output=True, text=True, check=True).stdout
    d = json.loads(out)
    s = d['streams'][0]
    rate = s['r_frame_rate']
    n, m = (float(x) for x in rate.split('/'))
    # 有些檔案（例如瀏覽器錄的 webm）記的每秒格數不正常（1000 或 0）：改用整支影片的平均
    if not m or not (1 <= n / m <= 120):
        rate = s.get('avg_frame_rate') or '24/1'
        n, m = (float(x) for x in rate.split('/'))
        if not m or not (1 <= n / m <= 120):
            rate, n, m = '24/1', 24.0, 1.0
    return {'w': int(s['width']), 'h': int(s['height']), 'fps': n / m, 'rate': rate, 'secs': float(d['format']['duration'])}


def frames(path, w, h, vf=None, passthrough=True):
    """用 ffmpeg 把影片解成一格一格的畫面（RGB），一格一格交出來。
    passthrough=True：影片裡有幾格就交幾格（讀記號時用）。
    passthrough=False：照 vf 指定的固定節奏重排（藏記號時用：片源每秒格數不固定的話，這樣聲音和畫面才不會越差越多）。"""
    # -fps_mode passthrough：影片裡有幾格就交出幾格，不照時間補格或丟格。
    # 不加的話 ffmpeg 會把畫格重排成固定的節奏，接起來的影片（兩版交錯）會被補一格、丟一格，
    # 之後「每隔幾格讀一格」讀到的就不是原本那幾格了（2026-11-18 實測時因此量到假性偏弱的分數）
    cmd = ['ffmpeg', '-v', 'error', '-i', str(path)] + (['-vf', vf] if vf else []) + (['-fps_mode', 'passthrough'] if passthrough else []) + ['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE)
    size = w * h * 3
    while True:
        buf = p.stdout.read(size)
        if len(buf) < size:
            break
        yield np.frombuffer(buf, np.uint8).reshape(h, w, 3)
    p.stdout.close()
    p.wait()


def load_model(device):
    """載入 Video Seal 1.0（256 個記號）。模型檔在 .local/wm-lab/ckpts，不會去網路上抓。"""
    import torch
    sys.path.insert(0, str(LAB / 'videoseal'))
    from videoseal.utils.cfg import setup_model_from_model_card
    model = setup_model_from_model_card(LAB / 'cards' / 'videoseal_1.0.local.yaml')
    model.eval()
    model.to(device)
    return model


def pick_device(want):
    import torch
    if want != 'auto':
        return torch.device(want)
    return torch.device('mps' if torch.backends.mps.is_available() else 'cpu')


def cmd_embed(a):
    import torch
    info = probe(a.input)
    w, h, fps = info['w'], info['h'], info['fps']
    device = pick_device(a.device)
    model = load_model(device)
    bits = msg_a() if a.variant == 'A' else 1 - msg_a()
    msgs = torch.tensor(bits).unsqueeze(0).to(device)
    gop = max(1, round(fps * a.seg))
    # 輸出 H.264。每 --seg 秒固定一個關鍵格、不跨段參考，之後才能在那些點切開、兩版互換
    enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{w}x{h}', '-r', info['rate'], '-i', '-',
                            '-c:v', 'libx264', '-preset', 'medium', '-crf', str(a.crf), '-pix_fmt', 'yuv420p',
                            '-g', str(gop), '-keyint_min', str(gop), '-sc_threshold', '0', '-x264-params', 'open-gop=0', str(a.output)], stdin=subprocess.PIPE)
    t0 = time.time()
    spent = 0.0
    n = 0
    batch = []

    def flush():
        nonlocal spent, n
        if not batch:
            return
        t = time.time()
        clip = torch.from_numpy(np.stack(batch)).to(device).permute(0, 3, 1, 2).float() / 255.0
        with torch.no_grad():
            out = model.embed(clip, msgs=msgs, is_video=True, lowres_attenuation=True)['imgs_w']
        out = (out.clamp(0, 1) * 255.0).round().byte().permute(0, 2, 3, 1).cpu().numpy()
        spent += time.time() - t
        enc.stdin.write(out.tobytes())
        n += len(batch)
        batch.clear()

    # --cfr：把片源重排成固定的每秒格數再藏（正式處理整集時用；實測的兩分鐘短片不需要）
    source = frames(a.input, w, h, vf=f"fps={info['rate']}", passthrough=False) if a.cfr else frames(a.input, w, h)
    for f in source:
        batch.append(f)
        if len(batch) == a.chunk:
            flush()
            if n % (a.chunk * 20) == 0:
                print(f'  已處理 {n} 格（{n / fps:.0f} 秒的影片），藏記號每秒 {n / spent:.1f} 格', flush=True)
    flush()
    enc.stdin.close()
    enc.wait()
    total = time.time() - t0
    stats = {'variant': a.variant, 'device': str(device), 'frames': n, 'video_secs': n / fps, 'embed_secs': spent, 'total_secs': total, 'embed_fps': n / spent if spent else 0, 'w': w, 'h': h, 'fps': fps, 'crf': a.crf, 'seg': a.seg}
    Path(str(a.output) + '.json').write_text(json.dumps(stats, ensure_ascii=False, indent=1))
    print(f'{a.variant} 版：{n} 格（{n / fps:.1f} 秒），藏記號花 {spent:.1f} 秒（每秒 {stats["embed_fps"]:.1f} 格，在 {device} 上），連解碼與壓縮共 {total:.1f} 秒')


def cmd_detect(a):
    import torch
    info = probe(a.input)
    w, h, fps = info['w'], info['h'], info['fps']
    device = pick_device(a.device)
    model = load_model(device)
    sign = torch.tensor(msg_a() * 2 - 1).to(device)   # A 那一串：1 → +1，0 → -1
    scores, agree, batch, idx = [], [], [], []
    t0 = time.time()

    def flush():
        if not batch:
            return
        clip = torch.from_numpy(np.stack(batch)).to(device).permute(0, 3, 1, 2).float() / 255.0
        with torch.no_grad():
            logits = model.detect(clip, is_video=True)['preds'][:, 1:]   # 每一格 256 個數字：正的偏向 1，負的偏向 0（第一個是別的用途，不用）
        s = (torch.tanh(logits) * sign).mean(dim=1)                     # 和 A 那一串有多像：+1 完全是 A，-1 完全是 B，0 看不出來
        k = ((logits > 0).float() * 2 - 1 == sign).float().mean(dim=1)  # 256 個裡面有幾成和 A 一樣
        scores.extend(s.cpu().tolist())
        agree.extend(k.cpu().tolist())
        batch.clear()

    for i, f in enumerate(frames(a.input, w, h)):
        if i % a.every:
            continue
        batch.append(f)
        idx.append(i)
        if len(batch) == a.chunk:
            flush()
    flush()
    out = {'input': str(a.input), 'fps': fps, 'w': w, 'h': h, 'every': a.every, 'frames': idx, 'scores': scores, 'agree': agree, 'secs': time.time() - t0, 'device': str(device)}
    Path(a.output).write_text(json.dumps(out))
    print(f'讀了 {len(idx)} 格，花 {out["secs"]:.1f} 秒（每秒 {len(idx) / out["secs"]:.1f} 格）；整支影片的平均分數 {np.mean(scores):+.3f}')


def decide(times, scores, seg, shift, nseg):
    """照段落平均分數。times：每一格的時間（秒）；shift：段落的起點往後挪幾秒。回傳每一段的平均分數（沒有畫面的段落是 nan）。"""
    k = np.floor((times + shift) / seg).astype(int)
    out = np.full(nseg, np.nan)
    for j in range(nseg):
        m = k == j
        if m.any():
            out[j] = scores[m].mean()
    return out


def cmd_eval(a):
    d = json.loads(Path(a.scores).read_text())
    times = np.array(d['frames']) / d['fps']
    scores = np.array(d['scores'])
    pattern = np.array([int(c) for c in a.pattern])   # 1 = 這一段給的是 A，0 = B
    nseg = len(pattern)
    want = pattern * 2 - 1
    # 影片的開頭可能被裁掉、段落的起點對不上：把起點挪一挪，挑「每一段的分數離 0 最遠」的那個位置（不用知道正確答案）
    shifts = np.arange(0, a.seg, 0.1) if a.shift == 'auto' else [float(a.shift)]
    best = max(shifts, key=lambda s: np.nanmean(np.abs(decide(times, scores, a.seg, s, nseg + 1))))
    seg_scores = decide(times, scores, a.seg, best, nseg + 1)
    # 挪了起點之後，第一段可能只剩一點點：答案的順序也可能整個往後一格，兩種都比，取對得多的
    results = []
    for lag in (0, 1):
        got = seg_scores[lag:lag + nseg]
        ok = np.sign(got) == want[:len(got)]
        valid = ~np.isnan(got)
        results.append((int((ok & valid).sum()), int(valid.sum()), lag, got))
    right, total, lag, got = max(results, key=lambda r: r[0] / max(1, r[1]))
    margin = np.abs(got[~np.isnan(got)])
    res = {'right': right, 'total': total, 'accuracy': right / max(1, total), 'shift': float(best), 'lag': lag,
           'margin_min': float(margin.min()) if len(margin) else 0.0, 'margin_mean': float(margin.mean()) if len(margin) else 0.0,
           'frame_agree_mean': float(np.mean(np.where(np.array(d['scores']) >= 0, d['agree'], 1 - np.array(d['agree'])))),
           'seg_scores': [None if np.isnan(x) else round(float(x), 3) for x in got]}
    if a.json:
        print(json.dumps(res, ensure_ascii=False))
    else:
        print(f'{right}/{total} 段判斷正確（{res["accuracy"] * 100:.0f}%）；每段分數離 0 的距離：最小 {res["margin_min"]:.3f}、平均 {res["margin_mean"]:.3f}；每一格 256 個記號平均讀對 {res["frame_agree_mean"] * 100:.0f}%；段落起點挪 {best:.1f} 秒')
    return res


def main():
    p = argparse.ArgumentParser(description='隱形水印實測')
    sub = p.add_subparsers(dest='cmd', required=True)
    e = sub.add_parser('embed')
    e.add_argument('input'); e.add_argument('output')
    e.add_argument('--variant', choices=['A', 'B'], required=True)
    e.add_argument('--crf', type=int, default=18)
    e.add_argument('--seg', type=float, default=4.0)
    e.add_argument('--chunk', type=int, default=16)
    e.add_argument('--device', default='auto')
    e.add_argument('--cfr', action='store_true')
    e.set_defaults(fn=cmd_embed)
    d = sub.add_parser('detect')
    d.add_argument('input'); d.add_argument('output')
    d.add_argument('--every', type=int, default=1)   # 每幾格讀一格。不要用 2 或 4：壓縮後的畫格是四格一個週期（一格清楚、三格被壓得比較兇），會剛好只讀到同一種
    d.add_argument('--chunk', type=int, default=16)
    d.add_argument('--device', default='auto')
    d.set_defaults(fn=cmd_detect)
    v = sub.add_parser('eval')
    v.add_argument('scores')
    v.add_argument('--pattern', required=True)
    v.add_argument('--seg', type=float, default=4.0)
    v.add_argument('--shift', default='auto')
    v.add_argument('--json', action='store_true')
    v.set_defaults(fn=cmd_eval)
    a = p.parse_args()
    a.fn(a)


if __name__ == '__main__':
    main()
