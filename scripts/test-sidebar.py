"""Run with python3 scripts/test-sidebar.py using Playwright and local Chromium."""
from pathlib import Path
import json
import shutil
import tempfile

from playwright.sync_api import expect, sync_playwright

extension = Path(__file__).resolve().parents[1]
stats = '<div id="stats"><b>Weekly visitors</b><b>Weekly contributions</b></div>'
bookmarks = '<aside><h3>Community Bookmarks</h3></aside>'
layouts = [
    f'<hr>{stats}<section>Extra wrapper</section><hr id="divider">{bookmarks}',
    f'<div id="stats">291K 5.4K</div><hr id="divider">{bookmarks}',
    f'<stats-card><template shadowrootmode="open">{stats}<hr id="divider">{bookmarks}</template></stats-card>',
    f'{stats}<section><hr id="divider"><div>{bookmarks}</div></section>',
    '<h3>Communauté</h3><hr><section id="stats"><span>Visiteurs hebdomadaires</span>'
    '<b>Contributions hebdomadaires</b></section><hr id="divider"><h3>Favoris de la communauté</h3>',
    '<h3>Community</h3><hr><section id="stats" data-testid="community-stats">123</section>'
    '<hr id="divider"><h3>Links</h3>',
]


def rating_cases():
    # Find a mixed list in this snapshot without tying the test to a particular rating.
    data = extension / 'data'
    info = json.loads((data / 'communities.json').read_text())
    cases = {}
    for shard in sorted(data.glob('??.txt')):
        for line in shard.read_text().splitlines():
            if not line:
                continue
            sub, names = line.partition(' |')[0].split('\t')
            flags = [info.get(name.lower(), [None, None])[1] for name in names.split()]
            if info.get(sub, [None, None])[1] is not False:
                if False in flags:
                    cases['hidden'] = sub
            elif False not in flags:
                cases['filtered'] = sub
            else:
                if True in flags[:10]:
                    cases['mixed'] = (sub, names.split()[flags.index(True)])
                if None in flags[:10]:
                    cases['unrated'] = (sub, names.split()[flags.index(None)])
            if len(cases) == 4:
                return cases
    if {'mixed', 'hidden', 'filtered'} <= cases.keys():
        return cases  # A fully rated dataset has no unrated example.
    raise AssertionError('Expected mixed, hidden and fully filtered lists')


with tempfile.TemporaryDirectory() as profile, sync_playwright() as pw:
    context = pw.chromium.launch_persistent_context(
        profile, executable_path=shutil.which('chromium-browser') or shutil.which('chromium'),
        args=['--mute-audio', '--disable-features=DisableLoadExtensionCommandLineSwitch',
              f'--disable-extensions-except={extension}', f'--load-extension={extension}'])
    try:
        page = context.pages[0]
        page.set_default_timeout(6000)
        context.route('https://*.reddit.com/**', lambda r: r.fulfill(
            content_type='text/html', body='<div id="right-sidebar-container" style="width:300px"></div>'))
        worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
        # Fail one metadata read, then one shard read. A single navigation must recover.
        worker.evaluate('''() => {
            const original = globalThis.fetch;
            const data = chrome.runtime.getURL('data/');
            const calls = globalThis.readAttempts = {meta: 0, shard: 0};
            globalThis.fetch = async (url, ...args) => {
                // Chromium also fetches the toolbar icons during extension startup.
                if (typeof url !== 'string' || !url.startsWith(data)) return original(url, ...args);
                const key = url === data + 'communities.json' ? 'meta' : url.endsWith('.txt') ? 'shard' : null;
                if (!key) return original(url, ...args);
                if (++calls[key] === 1) throw Error('Simulated read failure');
                return original(url, ...args);
            };
            updateAction(true);
        }''')
        page.goto('https://www.reddit.com/r/linux/')
        page.locator('.panel a').first.wait_for()
        attempts = worker.evaluate('readAttempts')
        assert attempts == {'meta': 2, 'shard': 2}, attempts
        print('Sidebar recovered from both read failures without reload')

        sort = page.locator('[data-id=sort]')
        expect(sort).to_have_accessible_name('Relevance. Switch to member count, largest first')
        expect(page.locator('.panel select')).to_have_count(0)
        expect(page.locator('.actions [data-id=toggle]')).to_have_count(0)
        links = page.locator('.panel a')
        more = page.locator('[data-id=more]')
        more.click()
        rows = links.evaluate_all('''links => links.map(a => {
            const title = a.querySelector('span')?.title;
            return [a.textContent, title ? Number(title.replace(/[^0-9]/g, '')) : -1];
        })''')
        relevance = [text for text, _ in rows]
        members = [text for text, _ in sorted(rows, key=lambda row: row[1], reverse=True)]
        assert len(rows) > 10 and relevance != members
        sort.press('Space')
        expect(sort).to_have_accessible_name('Members. Switch to relevance')
        expect(more).to_have_text('show less')
        expect(links).to_have_text(members)
        expect(sort).to_be_focused()
        page.reload()
        expect(sort).to_have_text('Members')
        expect(links).to_have_text(members[:10])
        sort.click()
        expect(sort).to_have_text('Relevance')
        expect(links).to_have_text(relevance[:10])
        print('Sidebar sorts the full list and remembers the selection across reloads')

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
            styles = page.locator('.actions > *').evaluate_all('''controls => controls.map(control => {
                const s = getComputedStyle(control);
                return [s.color, s.fontWeight, s.fontSize];
            })''')
            assert len(styles) == 2 and styles[0] == styles[1]
            assert panel['y'] + panel['height'] <= divider['y']
        page.goto('https://old.reddit.com/r/linux/')
        page.locator('#right-sidebar-container').evaluate('''rail => {
            rail.className = 'side';
            rail.removeAttribute('id');
            rail.innerHTML = '<div class="spacer">Search</div>' +
                '<div class="spacer"><div class="titlebox">Community</div></div>' +
                '<div class="spacer" id="mods">Moderators</div>';
        }''')
        page.locator('.panel.info').wait_for()
        assert page.locator('.panel').evaluate('''p => {
            const host = p.getRootNode().host;
            return host.previousElementSibling.querySelector('.titlebox') && host.nextElementSibling.id === 'mods';
        }''')
        print('Sidebar geometry passed on modern, French, shadow DOM and old Reddit layouts')

        cases = rating_cases()
        if 'unrated' in cases:
            sub, unknown = cases['unrated']
            page.goto(f'https://www.reddit.com/r/{sub}/')
            link = page.locator(f'.panel a[href$="/r/{unknown}/"]')
            expect(link.locator('small')).to_have_text('Unrated')
            expect(link.locator('sup')).to_have_count(0)
            worker.evaluate('chrome.storage.local.set({showAdult: false})')
            expect(link).to_have_count(0)
            worker.evaluate("chrome.storage.local.remove('showAdult')")
            expect(link).to_be_visible()
            print('Unknown ratings stay distinct from 18+ and follow the same switch')
        sub, adult = cases['mixed']
        page.goto(f'https://www.reddit.com/r/{sub}/')
        page.locator('.panel a').first.wait_for()
        link = page.locator(f'.panel a[href$="/r/{adult}/"]')
        mark = link.locator('sup')
        mark.wait_for()
        assert mark.inner_text() == '18+'
        assert '18+' in link.aria_snapshot().splitlines()[0]
        assert mark.evaluate('''m => {
            const s = getComputedStyle(m);
            const name = getComputedStyle(m.parentElement);
            return s.borderWidth === '0px' && parseFloat(s.fontSize) < parseFloat(name.fontSize);
        }''')
        worker.evaluate('chrome.storage.local.set({showAdult: false})')
        link.wait_for(state='detached')
        page.locator('.panel a').first.wait_for()
        assert link.count() == 0
        print('18+ visible and labeled by default, opt-out passed')

        page.goto(f'https://www.reddit.com/r/{cases["hidden"]}/')
        page.locator('.panel a').first.wait_for()
        button = page.locator('[data-id=graph]')
        assert button.count() == 0
        worker.evaluate('chrome.storage.local.set({showAdult: true})')
        button.wait_for()
        with context.expect_page(timeout=5000) as opened:
            button.click()
        graph = opened.value
        graph.set_default_timeout(6000)
        graph.locator('#counts').wait_for()
        worker.evaluate('chrome.storage.local.set({showAdult: false})')
        graph.locator('#empty').wait_for()
        assert 'hidden' in graph.locator('#empty').inner_text()
        assert graph.locator('#open-reddit').is_hidden()
        graph.locator('#sub-input').fill(cases['filtered'])
        graph.locator('#sub-input').press('Enter')
        graph.get_by_text('hides all related communities', exact=False).wait_for()
        assert graph.locator('#open-reddit').is_visible()
        graph.close()
        page.locator('.panel a').first.wait_for()
        assert button.count() == 0
        print('Hidden centers keep safe links and filtered neighbors get the correct message')

        # Replay the 0.2.0 worker's array response before the async handler answers.
        worker.evaluate('''() => {
            let first = true;
            chrome.runtime.onMessage.addListener((msg, sender, reply) => {
                if (msg.type !== 'related') return;
                reply(first ? [] : [{name: 'LegacyResult', adult: false, members: 42}]);
                first = false;
            });
        }''')
        for center, available in [('linux', True), (cases['hidden'], False)]:
            page.goto(f'https://www.reddit.com/r/{center}/')
            page.locator('.panel a[href$="/r/LegacyResult/"]').wait_for()
            assert button.count() == int(available)
        print('Upgraded sidebar handles a cached 0.2.0 worker and checks graph availability')
    finally:
        context.close()
