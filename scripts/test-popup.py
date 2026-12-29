"""Run with python3 scripts/test-popup.py using Playwright and local Chromium."""
from pathlib import Path
import shutil
import tempfile

from playwright.sync_api import expect, sync_playwright

extension = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as profile, sync_playwright() as pw:
    context = pw.chromium.launch_persistent_context(
        profile, executable_path=shutil.which('chromium-browser') or shutil.which('chromium'),
        args=['--mute-audio', '--disable-features=DisableLoadExtensionCommandLineSwitch',
              f'--disable-extensions-except={extension}', f'--load-extension={extension}'])
    try:
        worker = context.service_workers[0] if context.service_workers else context.wait_for_event('serviceworker')
        popup = context.pages[0]
        popup.set_default_timeout(5000)
        popup.goto(worker.url.rsplit('/', 1)[0] + '/popup.html')
        enabled = popup.get_by_role('switch', name='Similar Subreddits')
        adult = popup.get_by_role('switch', name='Show 18+', exact=True)
        position = popup.get_by_role('combobox', name='Position')
        links = popup.get_by_role('combobox', name='Open links to')
        expect(enabled).to_be_checked()
        expect(adult).to_be_checked()
        expect(adult).to_have_accessible_description('Also includes communities without a known age rating.')
        expect(position).to_have_value('info')
        expect(popup.get_by_role('combobox')).to_have_count(2)
        expect(links).to_have_value('')
        version = popup.locator('#version')
        expect(version).to_have_text('v' + worker.evaluate('chrome.runtime.getManifest().version'))
        details = popup.locator('#meta')
        expect(details).to_be_hidden()
        version.click()
        expect(details).to_be_visible()
        expect(details).to_contain_text('subreddits')
        expect(version).to_have_attribute('aria-expanded', 'true')
        version.press('Enter')
        expect(details).to_be_hidden()

        worker.evaluate("chrome.storage.local.set({topAll: true, collapsed: true, sort: 'members'})")
        popup.reload()
        expect(links).to_have_value('top/?t=all')
        reddit = context.new_page()
        reddit.route('**/*', lambda route: route.fulfill(
            content_type='text/html', body='<shreddit-app><div id="right-sidebar-container"></div></shreddit-app>'))
        reddit.goto('https://www.reddit.com/r/linux/')
        expect(reddit.locator('.panel.info a').first).to_be_visible()
        sort = reddit.locator('[data-id=sort]')
        expect(sort).to_have_text('Members')
        toggle = reddit.locator('[data-id=toggle]')
        expect(toggle).to_have_count(0)
        position.select_option('top')
        expect(reddit.locator('.panel.top a').first).to_be_visible()
        expect(toggle).to_have_count(0)
        position.select_option('floating')
        first = reddit.locator('.panel.floating a').first
        expect(toggle).to_have_accessible_name('Expand suggestions')
        expect(sort).to_have_count(0)
        expect(first).to_have_count(0)
        toggle.press('Enter')
        expect(first).to_be_visible()
        expect(toggle).to_have_attribute('aria-expanded', 'true')
        expect(toggle).to_be_focused()
        expect(sort).to_have_text('Members')
        print('Saved sort restored, collapse limited to floating mode')
        base = first.get_attribute('href').removesuffix('top/?t=all')
        expect(first).to_have_attribute('href', base + 'top/?t=all')
        times = ['top/?t=' + t for t in ('hour', 'day', 'week', 'month', 'year', 'all')]
        for path in ['hot/', 'new/', 'rising/', *times, '']:
            links.select_option(path)
            expect(first).to_have_attribute('href', base + path)
        print('All ten link destinations passed, including overriding legacy Top with Reddit default')

        adult.press('Space')
        expect(adult).not_to_be_checked()
        enabled.press('Space')
        expect(first).to_have_count(0)
        popup.reload()
        expect(enabled).to_be_enabled()
        expect(enabled).not_to_be_checked()
        for control in [position, links, adult]:
            expect(control).to_be_disabled()
        enabled.press('Space')
        expect(position).to_have_value('floating')
        expect(sort).to_have_text('Members')
        expect(links).to_have_value('')
        expect(adult).not_to_be_checked()
        expect(first).to_be_visible()
        print('Settings persisted through disable, reopen and keyboard re-enable')

        popup.emulate_media(forced_colors='active')
        for menu in [position, links]:
            expect(menu).to_have_css('appearance', 'auto')
        for switch, initial in [(enabled, True), (adult, False)]:
            expect(switch).to_have_css('appearance', 'auto')
            switch.press('Space')
            expect(switch).to_be_checked(checked=not initial)
            switch.press('Space')
            expect(switch).to_be_checked(checked=initial)
        print('Both high-contrast switches use native controls and respond to Space')
    finally:
        context.close()
