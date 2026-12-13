"""Apply eased zooms on the sidebar panel to the raw capture.
usage: zoom.py raw.mkv events.json out.mp4"""
import json, subprocess, sys
import numpy as np, cv2

src, evf, out = sys.argv[1:4]
W, H, FPS = 1920, 1080, 30
CROP_BOTTOM = 28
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
segs.append((ev['panel1']['t'], ev['click1']['t'] + 0.25, z1, 0.6, 0.5))
z2 = target(ev['panel2']['box'])
segs.append((ev['panel2']['t'], ev['graphclick']['t'] + 0.1, z2, 0.6, 0.5))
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


# Mouse click sound: a sharp press transient and a softer release 70 ms later.
SR = 48000
dur = ev['end']['t'] + 0.5
audio = np.zeros(int(SR * dur), np.float32)
rng = np.random.default_rng(1)


def transient(amp, ms=12, tone=3200):
    n = int(SR * ms / 1000)
    t = np.arange(n) / SR
    env = np.exp(-t * 550)
    noise = np.diff(rng.standard_normal(n + 1)).astype(np.float32)  # high-passed noise
    return amp * env * (0.6 * noise / 2 + 0.4 * np.sin(2 * np.pi * tone * t))


for name in ('click1', 'graphclick', 'nodeclick'):
    if name in ev:
        for off, amp, tone in ((-0.09, 0.55, 3200), (-0.01, 0.3, 2600)):  # press at mousedown, release at mouseup
            i0 = int((ev[name]['t'] - LEAD + off) * SR)
            c = transient(amp, tone=tone)
            if 0 <= i0 < len(audio) - len(c):
                audio[i0:i0 + len(c)] += c
wav = out + '.clicks.wav'
import wave
with wave.open(wav, 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((np.clip(audio, -1, 1) * 32767).astype('<i2').tobytes())

dec = subprocess.Popen(['ffmpeg', '-v', 'error', '-nostdin', '-i', src, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
                       stdout=subprocess.PIPE)
enc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}',
                        '-r', str(FPS), '-i', '-', '-i', wav, '-c:a', 'aac', '-b:a', '128k', '-shortest', '-c:v', 'libopenh264', '-profile:v', 'high', '-b:v', '12M',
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
    z = max(z, H / (H - CROP_BOTTOM))  # always hide the strip at the bottom (status bar)
    if z > 1.001:
        cw, ch = W / z, H / z
        x0 = min(max(cx - cw / 2, 0), W - cw)
        y0 = min(max(cy - ch / 2, 0), H - CROP_BOTTOM - ch)
        M = np.float32([[z, 0, -x0 * z], [0, z, -y0 * z]])
        f = cv2.warpAffine(f, M, (W, H), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
    enc.stdin.write(np.ascontiguousarray(f).tobytes())
    i += 1
enc.stdin.close(); enc.wait(); dec.kill(); dec.wait()
print('frames', i)
