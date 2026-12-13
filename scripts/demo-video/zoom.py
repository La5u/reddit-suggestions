"""Apply eased zooms on the sidebar panel to the raw capture.
usage: zoom.py raw.mkv events.json out.mp4"""
import json, subprocess, sys
import numpy as np, cv2

src, evf, out = sys.argv[1:4]
W, H, FPS = 1920, 1080, 30
LEAD = float(sys.argv[4]) if len(sys.argv) > 4 else 0.0  # seconds recorder started late vs T0
ev = {e['event']: e for e in json.load(open(evf))}


def ease(x):
    x = min(1.0, max(0.0, x))
    return x * x * (3 - 2 * x)


def target(box):
    x, y, w, h = box
    z = min(1.9, H / (h + 140), W / (w + 700))
    return z, x + w / 2, y + h / 2


segs = []
z1 = target(ev['panel1']['box'])
segs.append((ev['panel1']['t'], ev['click1']['t'] + 0.35, z1, 0.8, 0.7))
z2 = target(ev['panel2']['box'])
segs.append((ev['panel2']['t'], ev['graphclick']['t'] + 0.15, z2, 0.8, 0.6))
print('segments', segs)


def view(t):
    t += LEAD
    z, cx, cy = 1.0, W / 2, H / 2
    for start, end, (tz, tx, ty), tin, tout in segs:
        if start <= t <= end + tout:
            k = ease((t - start) / tin) if t < end else 1 - ease((t - end) / tout)
            z = 1 + (tz - 1) * k
            cx = W / 2 + (tx - W / 2) * k
            cy = H / 2 + (ty - H / 2) * k
    return z, cx, cy


dec = subprocess.Popen(['ffmpeg', '-v', 'error', '-nostdin', '-i', src, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
                       stdout=subprocess.PIPE)
enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}',
                        '-r', str(FPS), '-i', '-', '-c:v', 'libopenh264', '-profile:v', 'high', '-b:v', '12M',
                        '-maxrate', '16M', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out],
                       stdin=subprocess.PIPE)
i = 0
while True:
    if 'end' in ev and i / FPS > ev['end']['t'] + 0.4:
        break
    buf = dec.stdout.read(W * H * 3)
    if len(buf) < W * H * 3:
        break
    f = np.frombuffer(buf, np.uint8).reshape(H, W, 3)
    z, cx, cy = view(i / FPS)
    if z > 1.001:
        cw, ch = W / z, H / z
        x0 = min(max(cx - cw / 2, 0), W - cw)
        y0 = min(max(cy - ch / 2, 0), H - ch)
        M = np.float32([[z, 0, -x0 * z], [0, z, -y0 * z]])
        f = cv2.warpAffine(f, M, (W, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    enc.stdin.write(np.ascontiguousarray(f).tobytes())
    i += 1
enc.stdin.close(); enc.wait(); dec.kill(); dec.wait()
print('frames', i)
