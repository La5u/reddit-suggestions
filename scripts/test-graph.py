"""Run with python3 scripts/test-graph.py using Playwright and local Chromium."""
from pathlib import Path
import tempfile
from playwright.sync_api import sync_playwright

extension = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    ctx = pw.chromium.launch_persistent_context(
        tmp, executable_path='/usr/bin/chromium-browser',
        args=['--disable-features=DisableLoadExtensionCommandLineSwitch',
              f'--disable-extensions-except={extension}', f'--load-extension={extension}'])
    try:
        worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
        page = ctx.pages[0]
        page.set_default_timeout(6000)
        page.goto(worker.url.rsplit('/', 1)[0] + '/graph.html?sub=linux')
        page.locator('#counts').wait_for()
        for width, height in [(800, 600), (390, 760), (1440, 900), (1280, 800)]:
            page.set_viewport_size(dict(width=width, height=height))
            page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
            assert page.evaluate("""() => {
                const top = document.querySelector('header').getBoundingClientRect().bottom;
                const bottom = document.querySelector('#status').getBoundingClientRect().top;
                return nodes.length > 1 && nodes.every((n, i) => {
                    const x = n.x * spreadX * zoom + panX;
                    const y = n.y * spreadY * zoom + panY;
                    return x > 0 && x < innerWidth && y > top && y < bottom && nodeAt(x, y) === i;
                });
            }""")
        assert page.evaluate("""() => {
            const original = ctx.fillText;
            let labels = 0;
            ctx.fillText = text => { if (text.startsWith('r/')) labels++; };
            try { draw(); } finally { ctx.fillText = original; draw(); }
            return labels >= nodes.length * .9;
        }""")
        # Exercise a rated center without depending on which communities are in the snapshot.
        assert page.evaluate("""() => {
            const original = ctx.fillText, rating = nodes[0].adult;
            const drawn = [];
            ctx.fillText = (text, x) => {
                const half = ctx.measureText(text).width / 2;
                drawn.push({ text, left: x - half, right: x + half, color: ctx.fillStyle });
            };
            try {
                nodes[0].adult = true;
                draw();
                const [name, mark] = drawn;
                return name.text === 'r/' + nodes[0].name && mark.text === '18+' &&
                    name.right < mark.left && name.color !== mark.color && nodeLabel(nodes[0]).includes('18+');
            } finally { nodes[0].adult = rating; ctx.fillText = original; draw(); }
        }""")
        x, y = page.evaluate('[nodes[1].x * spreadX + panX, nodes[1].y * spreadY + panY]')
        page.mouse.move(x, y)
        assert page.evaluate('hovered') == 1
        page.mouse.down()
        page.mouse.move(x + 55, y + 25, steps=4)
        assert page.evaluate('dragged') == 1
        page.mouse.up()
        page.mouse.wheel(0, -120)
        page.evaluate('()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
        assert page.evaluate('zoom') > 1
        print('Graph sizing, labels and pointer interactions passed')
    finally:
        ctx.close()
