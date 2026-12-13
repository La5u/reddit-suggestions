"""Record the Similar Subreddits demo on the RSDEMO headless Hyprland output.
Chromium must already run there with --remote-debugging-port=9333."""
import math, signal, subprocess, sys, time
from playwright.sync_api import sync_playwright

OUT = sys.argv[1] if len(sys.argv) > 1 else 'raw.mp4'
START, MID = 'SideProject', 'indiehackers'
HOP = sys.argv[2] if len(sys.argv) > 2 else 'SaaS'

CURSOR_JS = r"""
(() => {
  if (window.__fakeCursor) return;
  const c = document.createElement('div');
  c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2 L4 19 L8.5 15 L11.5 22 L14.5 20.7 L11.6 14 L17.5 14 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  Object.assign(c.style, {position:'fixed', left:'0', top:'0', zIndex:2147483647, pointerEvents:'none',
    transform:'translate(-100px,-100px)', filter:'drop-shadow(0 1px 2px rgba(0,0,0,.35))'});
  document.documentElement.appendChild(c);
  window.__fakeCursor = c;
  const move = e => { c.style.transform = `translate(${e.clientX - 4}px, ${e.clientY - 2}px)`; };
  addEventListener('mousemove', move, true);
  addEventListener('pointermove', move, true);
})();
"""

pos = {'x': 640.0, 'y': 330.0}


def ease(t):
    return 0.5 - 0.5 * math.cos(math.pi * t)


def glide(page, target, dur=0.7):
    """Move the mouse smoothly (wall-clock timed); target is (x, y) or a callable (for moving nodes)."""
    sx, sy = pos['x'], pos['y']
    t0 = time.time()
    while True:
        k = min(1.0, (time.time() - t0) / dur)
        tx, ty = target() if callable(target) else target
        e = ease(k)
        pos['x'], pos['y'] = sx + (tx - sx) * e, sy + (ty - sy) * e
        page.mouse.move(pos['x'], pos['y'])
        if k >= 1:
            break
        time.sleep(1 / 60)


def center(loc):
    b = loc.bounding_box()
    return b['x'] + min(b['width'] / 2, 70), b['y'] + b['height'] / 2


def click(page, target, dur=0.7):
    glide(page, target, dur)
    time.sleep(0.15)
    page.mouse.down(); time.sleep(0.08); page.mouse.up()


def prime(page):
    page.evaluate(CURSOR_JS)
    page.mouse.move(pos['x'], pos['y'])


def smooth_scroll(page, dy, dur=1.0):
    n = int(dur * 60)
    last = 0
    for i in range(1, n + 1):
        cur = dy * ease(i / n)
        page.mouse.wheel(0, cur - last)
        last = cur
        time.sleep(dur / n)


def scroll_to_panel(page, top=None):
    """Smoothly scroll page and sidebar so the whole suggestions panel is visible."""
    panel = page.locator('.panel').first
    page.locator('.panel h2').first.wait_for(timeout=15000)
    for attempt in range(4):
        panel.evaluate("p => p.scrollIntoView({behavior: 'smooth', block: 'center'})")
        time.sleep(0.9)
        b = panel.bounding_box()
        if b and b['y'] > 60 and b['y'] + b['height'] < page.evaluate('innerHeight') - 10:
            break
        print('panel not centred yet', b, flush=True)
    ok = panel.evaluate("""p => {
        const r = p.getBoundingClientRect();
        const hit = y => { const e = document.elementFromPoint(r.left + 20, y); return e && (e === p.getRootNode().host || p.getRootNode().host.contains(e)); };
        return [hit(r.top + 12), hit(r.bottom - 12)];
    }""")
    print('panel visible', ok, flush=True)


events = []
T0 = [0.0]


def mark(name, page=None):
    e = {'t': round(time.time() - T0[0], 3), 'event': name}
    if page is not None:
        b = page.locator('.panel').first.bounding_box()
        vh = page.evaluate('innerHeight')
        top = 1080 - vh * 1.5  # browser chrome height in screen px (DPR 1.5)
        e['box'] = [b['x'] * 1.5, top + b['y'] * 1.5, b['width'] * 1.5, b['height'] * 1.5]
    events.append(e)
    print(e, flush=True)


def node_xy(page, name):
    return tuple(page.evaluate("""name => {
        const i = nodes.findIndex(n => n.name.toLowerCase() === name.toLowerCase());
        const r = canvas.getBoundingClientRect();
        const n = nodes[i];
        return [r.left + n.x * spreadX * zoom + panX, r.top + n.y * spreadY * zoom + panY];
    }""", name))


with sync_playwright() as pw:
    browser = pw.chromium.connect_over_cdp('http://127.0.0.1:9333')
    ctx = browser.contexts[0]
    page = ctx.pages[0]
    for extra in ctx.pages[1:]:
        extra.close()
    page.bring_to_front()
    page.goto(f'https://www.reddit.com/r/{START}/', wait_until='domcontentloaded')
    page.locator('.panel h2').first.wait_for(timeout=20000)
    time.sleep(3)
    page.evaluate('scrollTo(0, 0)')
    prime(page)
    time.sleep(1)

    rec = subprocess.Popen(['wf-recorder', '-o', 'RSDEMO', '-y', '-f', OUT, '-c', 'utvideo', '-x', 'yuv420p', '-r', '30'],
                           stdout=subprocess.DEVNULL, stderr=open(OUT + '.log', 'w'))
    try:
        T0[0] = time.time()
        time.sleep(0.6)
        # 1. Reveal the sidebar panel and go straight to one suggestion.
        scroll_to_panel(page)
        mark('panel1', page)
        time.sleep(0.5)
        target = page.locator(f'.panel a:text-is("r/{MID}")').first
        glide(page, center(target), 0.8)
        time.sleep(0.25)
        click(page, center(target), 0.05)
        mark('click1')
        page.wait_for_url(f'**/r/{MID}/**', timeout=20000)
        page.wait_for_load_state('domcontentloaded')
        prime(page)
        page.locator('.panel h2').first.wait_for(timeout=20000)
        time.sleep(0.5)
        scroll_to_panel(page)
        mark('panel2', page)
        time.sleep(0.9)
        # 2. Open the graph.
        with ctx.expect_page() as info:
            click(page, center(page.locator('button[data-id=graph]').first), 0.6)
            mark('graphclick')
        g = info.value
        g.wait_for_load_state()
        prime(g)
        g.locator('#counts').wait_for()
        time.sleep(1.3)
        click(g, lambda: node_xy(g, HOP), 0.7)
        mark('nodeclick')
        time.sleep(1.6)
        cx, cy = node_xy(g, HOP)
        glide(g, (cx + 40, cy + 30), 0.4)
        for _ in range(6):
            g.mouse.wheel(0, -120); time.sleep(0.08)
        time.sleep(1.8)
        mark('end')
        time.sleep(4)
    finally:
        import json; json.dump(events, open(OUT + '.events.json', 'w'), indent=1)
        rec.send_signal(signal.SIGINT)
        rec.wait(timeout=30)
    print('recorded', OUT)
