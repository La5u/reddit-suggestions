"""Run with python3 scripts/test-graph.py using Playwright and local Chromium."""
from pathlib import Path
import re
import shutil
import tempfile
from playwright.sync_api import expect, sync_playwright

extension = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
    ctx = pw.chromium.launch_persistent_context(
        tmp, executable_path=shutil.which('chromium-browser') or shutil.which('chromium'),
        args=['--mute-audio', '--disable-features=DisableLoadExtensionCommandLineSwitch',
              f'--disable-extensions-except={extension}', f'--load-extension={extension}'])
    try:
        worker = ctx.service_workers[0] if ctx.service_workers else ctx.wait_for_event('serviceworker')
        page = ctx.pages[0]
        page.set_default_timeout(6000)
        page.goto(worker.url.rsplit('/', 1)[0] + '/graph.html?sub=linux')
        page.locator('#counts').wait_for()
        assert page.evaluate("""() => {
            const radius = members => nodeRadius({ depth: 1, members });
            const sizes = [0, 1000, 1e5, 1e6, 5e7].map(radius);
            return radius(null) === sizes[0] && sizes[0] > 0 &&
                sizes.every((r, i) => !i || sizes[i - 1] < r) &&
                radius(1e9) < nodes[0].radius &&
                nodes.every(n => n.radius === nodeRadius(n));
        }""")
        # Compare isolated springs at identical positions. Real scores take precedence over rank.
        assert page.evaluate("""() => {
            const saved = { nodes, edges, alpha, stroke: ctx.stroke };
            const sample = edge => {
                nodes = [0, 200].map((x, depth) => ({
                    x, depth, name: 'test', radius: 5, y: 0, vx: 0, vy: 0, adult: false
                }));
                edges = [graphLink(edge)];
                let width, opacity;
                ctx.stroke = () => { width ??= ctx.lineWidth; opacity ??= ctx.globalAlpha; };
                draw();
                alpha = 1;
                stepPhysics();
                const pull = nodes[0].vx;
                while (alpha > 0) stepPhysics();
                return { width, opacity, pull, distance: Math.abs(nodes[0].x - nodes[1].x) };
            };
            const stronger = (a, b) => a.width > b.width && a.opacity > b.opacity &&
                a.pull > b.pull && a.distance < b.distance;
            try {
                return stronger(sample([0, 1, 0]), sample([0, 1, 8])) &&
                    stronger(sample([0, 1, 8, .64]), sample([0, 1, 0, .04]));
            } finally {
                ({ nodes, edges, alpha } = saved);
                ctx.stroke = saved.stroke;
                draw();
            }
        }""")
        print('Node sizes and link width, opacity, force and distance passed for scores and rank fallback')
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

        page.set_viewport_size(dict(width=320, height=480))
        counts = page.locator('#counts')
        previous = counts.inner_text()
        page.locator('[data-depth="3"]').click()
        expect(counts).not_to_have_text(previous)
        assert page.evaluate('nodes.some(n => n.depth === 3)')
        separated = '''() => nodes.length > 1 && nodes.every((n, i) =>
            nodeAt(n.x * spreadX * zoom + panX, n.y * spreadY * zoom + panY) === i &&
            nodes.slice(i + 1).every(m =>
                Math.hypot((n.x - m.x) * spreadX, (n.y - m.y) * spreadY) >= n.radius + m.radius))'''
        assert page.evaluate(separated)
        target = page.evaluate('nodes[7].name')
        x, y = page.evaluate('[nodes[7].x * spreadX + panX, nodes[7].y * spreadY + panY]')
        page.mouse.click(x, y)
        open_link = page.locator('#open-reddit')
        expect(open_link).to_have_text(f'Open r/{target} ↗')
        page.evaluate("loadSub('worldnews', 3, false)")
        assert page.evaluate(separated)
        print('Three-hop graph at 320 × 480 selects the nearest node')

        search = page.locator('#sub-input')
        error = page.locator('#search-error')
        for invalid in ['not valid', '', 'r/', 'https://notreddit.com/r/linux', 'https://www.reddit.com/user/example']:
            previous = page.url
            search.fill(invalid)
            search.press('Enter')
            error.wait_for()
            assert page.url == previous and search.get_attribute('aria-invalid') == 'true'
        for value, key in [('https://www.reddit.com/r/python/comments/123/?q=x#post', 'python'),
                           ('old.reddit.com/r/linux/', 'linux'), ('/r/python', 'python'), ('linux', 'linux')]:
            search.fill(value)
            search.press('Enter')
            expect(open_link).to_have_text(re.compile(f'Open r/{key} ↗', re.I))
            assert error.is_hidden() and search.input_value().lower() == key
        print('Graph search handles Reddit URLs, paths, names and invalid input')
    finally:
        ctx.close()
