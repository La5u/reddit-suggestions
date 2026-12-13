"""Run with python3 scripts/test-sidebar.py using Playwright and local Chromium."""
from pathlib import Path
import shutil
import tempfile

from playwright.sync_api import sync_playwright

extension = Path(__file__).resolve().parents[1]
stats = '<div id="stats"><b>Weekly visitors</b><b>Weekly contributions</b></div>'
bookmarks = '<aside><h3>Community Bookmarks</h3></aside>'
layouts = [
    f'<hr>{stats}<section>Extra wrapper</section><hr id="divider">{bookmarks}',
    f'<div id="stats">291K 5.4K</div><hr id="divider">{bookmarks}',
    f'<stats-card><template shadowrootmode="open">{stats}<hr id="divider">{bookmarks}</template></stats-card>',
    f'{stats}<section><hr id="divider"><div>{bookmarks}</div></section>',
]

with tempfile.TemporaryDirectory() as profile, sync_playwright() as pw:
    context = pw.chromium.launch_persistent_context(
        profile, executable_path=shutil.which('chromium-browser') or shutil.which('chromium'),
        args=['--disable-features=DisableLoadExtensionCommandLineSwitch',
              f'--disable-extensions-except={extension}', f'--load-extension={extension}'])
    try:
        page = context.pages[0]
        page.set_default_timeout(6000)
        context.route('**/*', lambda r: r.fulfill(
            content_type='text/html', body='<div id="right-sidebar-container" style="width:300px"></div>'))
        page.goto('https://www.reddit.com/r/linux/')
        for layout in layouts:
            page.locator('#right-sidebar-container').evaluate(
                '(rail, html) => rail.setHTMLUnsafe(html)', f'<section>{layout}</section>')
            page.locator('.panel.info').wait_for()
            assert page.locator('.panel.embedded').evaluate('''panel => {
                const style = getComputedStyle(panel);
                return style.borderInlineStartWidth === '0px' && style.borderBottomWidth === '0px' &&
                       style.borderRadius === '0px' && style.backgroundColor === 'rgba(0, 0, 0, 0)';
            }''')
            stats_box = page.locator('#stats').bounding_box()
            panel = page.locator('.panel.info').bounding_box()
            divider = page.locator('#divider').bounding_box()
            assert stats_box['y'] + stats_box['height'] + 16 <= panel['y']
            heading = page.locator('.panel h2').bounding_box()
            assert heading['x'] - panel['x'] == 16
            assert heading['y'] - panel['y'] == 17
            styles = page.locator('.actions button').evaluate_all('''buttons => buttons.map(button => {
                const s = getComputedStyle(button);
                return [s.color, s.fontWeight, s.fontSize];
            })''')
            assert len(styles) == 2 and styles[0] == styles[1]
            assert panel['y'] + panel['height'] <= divider['y']
        print('Sidebar geometry passed for all four layouts')
    finally:
        context.close()
