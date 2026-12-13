// Shows a "Related communities" panel on subreddit pages. Goes at the top or after
// community info (new and old Reddit), or floats in the bottom-right
// corner if chosen or if no sidebar is found. Reddit is a single-page app, so the URL is polled
// (cheap, and skipped while the tab is hidden).

const SUB_RE = /^\/r\/([A-Za-z0-9_]+)(?:\/|$)/; // not multireddits like /r/a+b
const SIDEBARS = ['#right-sidebar-container', '.side'];
const SHOWN = 10;

let current = null; // lowercase subreddit of the panel being shown
let currentName = null; // display casing from URL
let related = [];
let expanded = false;
let collapsed = false;
let enabled = false;
let poll = null;
let requestId = 0;
let position = 'info'; // 'top' | 'info' | 'floating'
let openPath = '';
let byMembers = false;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
let host = null;

function applySettings(s) {
  if ('sort' in s) byMembers = s.sort === 'members';
  if ('showAdult' in s && enabled) {
    requestId++;
    current = null;
    related = [];
    check();
  }
  if ('collapsed' in s) collapsed = !!s.collapsed;
  if ('enabled' in s && enabled !== (s.enabled !== false)) {
    enabled = s.enabled !== false;
    if (enabled) {
      poll = setInterval(check, 500);
      check();
    } else {
      clearInterval(poll);
      requestId++;
      current = currentName = null;
      related = [];
    }
  }
  if ('openPath' in s) openPath = s.openPath || '';
  if ('position' in s) {
    const p = ['top', 'floating'].includes(s.position) ? s.position : 'info';
    if (p !== position) {
      position = p;
      if (host?.isConnected) return mount();
    }
  }
  render();
}

chrome.storage.local.get(['collapsed', 'enabled', 'position', 'topAll', 'openPath', 'sort']).then((s) => {
  applySettings({ enabled: true, openPath: s.topAll ? 'top/?t=all' : '', ...s });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  const s = {};
  for (const [k, { newValue }] of Object.entries(changes)) s[k] = newValue;
  applySettings(s);
});

function subFromUrl() {
  const m = location.pathname.match(SUB_RE);
  return m && m[1].toLowerCase() !== 'all' && m[1].toLowerCase() !== 'popular' ? m[1] : null;
}

function check() {
  if (!enabled || document.hidden) return; // background tabs do no work
  const sub = subFromUrl();
  const key = sub && sub.toLowerCase();
  if (key !== current) {
    const id = ++requestId;
    current = key;
    currentName = sub;
    related = [];
    expanded = false;
    render();
    if (!sub) return;
    chrome.runtime
      .sendMessage({ type: 'related', sub })
      .then((list) => {
        if (requestId !== id) return;
        // Names become URLs below, so only accept valid subreddit names.
        related = (list || []).filter((s) => /^[A-Za-z0-9_]+$/.test(s.name));
        render();
      })
      .catch(() => {});
    return;
  }
  // Reddit re-renders and lazily fills the sidebar; put the panel back if needed.
  if (!enabled || !related.length || !host) return;
  const sidebar = position === 'floating' ? null : findSidebar();
  if (!sidebar) {
    if (!host.isConnected || !host.dataset.floating) mount();
  } else if (position === 'info') {
    const { parent, anchor } = communityInfo(sidebar);
    if (host.parentElement !== parent || host.previousElementSibling !== anchor) mount();
  } else if (host.parentElement !== sidebar || host.previousElementSibling) {
    mount();
  }
}

// Keep both columns together, even when the entire sidebar is one card.
function communityInfo(sidebar) {
  const hasStats = node => {
    const text = node.textContent;
    return /weekly\s+visitors/i.test(text) && /weekly\s+contributions/i.test(text);
  };
  let block = sidebar;
  while (true) {
    const child = [...block.children].find(el => el !== host &&
      !el.matches('script, style, template, [hidden]') && hasStats(el));
    if (!child) break;
    block = child;
  }
  if (block === sidebar) {
    block = sidebar.querySelector('shreddit-subreddit-stats, [data-testid="community-stats"], .titlebox') ||
      sidebar.querySelector('.spacer');
    if (!block) return firstBox(sidebar);
    if (block.matches('.titlebox')) block = block.closest('.spacer') || block;
  }
  // Step out of the stats wrapper before the next widget or divider.
  while (block.parentElement !== sidebar) {
    let next = block.nextElementSibling;
    if (next === host) next = next.nextElementSibling;
    if (next) break;
    block = block.parentElement;
  }
  return { parent: block.parentElement, anchor: block };
}

// A wrapper may contain the entire rail, or just its footer.
function firstBox(parent) {
  const footer = 'footer, [role="contentinfo"], reddit-footer, shreddit-footer, #reddit-footer, .footer-parent';
  while (true) {
    const first = [...parent.children].find(child => child !== host &&
      !child.matches('script, style, template, link, [hidden]'));
    if (!first || first.matches(footer)) return { parent, anchor: null };
    if (!first.querySelector(footer)) return { parent, anchor: first };
    parent = first;
  }
}

function findSidebar() {
  for (const sel of SIDEBARS) {
    const el = document.querySelector(sel);
    if (el) return el;
  }
  return null;
}

function mount() {
  const sidebar = position === 'floating' ? null : findSidebar();
  if (sidebar) {
    delete host.dataset.floating;
    if (position === 'info') {
      const { parent, anchor } = communityInfo(sidebar);
      if (anchor) anchor.after(host);
      else parent.prepend(host);
    } else sidebar.prepend(host);
  } else {
    host.dataset.floating = '1';
    document.body.append(host);
  }
  render();
}

function pageBackground() {
  for (const el of [document.body, document.documentElement]) {
    const bg = getComputedStyle(el).backgroundColor;
    if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)') return bg;
  }
  return 'Canvas';
}

function render() {
  if (!enabled || !current || !related.length) {
    host?.remove();
    return;
  }
  if (!host) {
    host = document.createElement('div');
    host.attachShadow({ mode: 'open' });
    mount();
    return;
  }
  if (!host.isConnected) {
    mount();
    return;
  }

  const floating = !!host.dataset.floating;
  const ranked = byMembers ? [...related].sort((a, b) => (b.members ?? -1) - (a.members ?? -1)) : related;
  const list = expanded ? ranked : ranked.slice(0, SHOWN);
  const root = host.shadowRoot;

  const panel = el('div', { className: `panel ${floating ? 'floating' : position}` });
  if (floating) panel.style.background = pageBackground();
  // Buttons are rebuilt on every render; remember which one had focus.
  const focused = root.activeElement?.dataset.id;
  const graphBtn = el('button', { textContent: 'graph', title: 'Explore similar subreddits in a graph' });
  graphBtn.dataset.id = 'graph';
  graphBtn.onclick = () => {
    if (currentName) chrome.runtime.sendMessage({ type: 'openGraph', sub: currentName }).catch(() => {});
  };
  const toggle = el('button', { textContent: collapsed ? 'show' : 'hide' });
  toggle.dataset.id = 'toggle';
  toggle.onclick = () => {
    collapsed = !collapsed;
    chrome.storage.local.set({ collapsed });
    render();
  };
  panel.append(
    el('header', {}, el('h2', { textContent: 'Related communities' }), el('div', { className: 'actions' }, graphBtn, toggle))
  );

  if (!collapsed) {
    const ul = el('ul');
    for (const { name, members, adult } of list) {
      const row = el('li', {}, el('a', { href: `${location.origin}/r/${name}/${openPath}`, textContent: `r/${name}` }));
      if (adult !== false) row.append(el('small', { textContent: adult ? '18+' : 'Unrated' }));
      if (members !== null) row.append(el('span', {
        textContent: compact.format(members), title: `${members.toLocaleString()} members (snapshot)`,
      }));
      ul.append(row);
    }
    panel.append(ul);
    if (related.length > SHOWN) {
      const more = el('button', { textContent: expanded ? 'show less' : 'show more' });
      more.dataset.id = 'more';
      more.onclick = () => {
        expanded = !expanded;
        render();
      };
      panel.append(more);
    }
  }

  const style = el('style', { textContent: STYLE });
  root.replaceChildren(style, panel);
  if (focused) root.querySelector(`[data-id="${focused}"]`)?.focus();
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const STYLE = `
  :host { all: initial; display: block; font: 14px/1.4 system-ui, sans-serif; color: inherit; }
  .panel {
    border: 1px solid color-mix(in srgb, currentColor 20%, transparent);
    border-radius: 12px; padding: 10px 14px; margin: 0 0 16px;
  }
  .info { margin: 12px 0 16px; }
  .floating { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
    width: 240px; max-height: 70vh; overflow: auto; margin: 0;
    box-shadow: 0 4px 16px rgb(0 0 0 / 0.25); }
  header { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .actions { display: flex; align-items: center; gap: 4px; }
  h2 { font-size: 12px; font-weight: 600; text-transform: uppercase;
    letter-spacing: 0.04em; opacity: 0.7; margin: 0; }
  button { all: unset; cursor: pointer; opacity: 0.7; font-size: 12px; padding: 2px 4px; border-radius: 3px; }
  button:hover { opacity: 1; text-decoration: underline; }
  [data-id="graph"] { opacity: .92; }
  button:focus-visible { opacity: 1; outline: 2px solid Highlight; outline-offset: 1px; }
  ul { list-style: none; margin: 8px 0 4px; padding: 0; }
  li { margin: 5px 0; display: flex; align-items: center; gap: 6px; }
  li a { overflow-wrap: anywhere; }
  span { font-size: 12px; opacity: .7; margin-left: auto; font-variant-numeric: tabular-nums; }
  small { font-size: 10px; font-weight: 600; border: 1px solid; padding: 0 3px; border-radius: 4px; }
  a { color: inherit; text-decoration: none; }
  a:hover { text-decoration: underline; }
`;

window.addEventListener('popstate', check);
document.addEventListener('visibilitychange', check);
