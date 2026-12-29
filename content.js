// Shows a "Similar subreddits" panel on subreddit pages. Goes at the top or after
// community info (new and old Reddit), or floats in the bottom-right corner if chosen.
// Reddit is a single-page app, so the URL is polled (cheap, and skipped while the tab is hidden).

const SUB_RE = /^\/r\/([A-Za-z0-9_]+)(?:\/|$)/; // not multireddits like /r/a+b
const SIDEBARS = ['#right-sidebar-container', '.side'];
const SHOWN = 10;

let current = null; // lowercase subreddit of the panel being shown
let currentName = null; // display casing from URL
let related = [];
let canGraph = false;
let expanded = false;
let floatingCollapsed = false;
let enabled = false;
let poll = null;
let requestId = 0;
let position = 'info'; // 'top' | 'info' | 'floating'
let openPath = '';
let byMembers = false;
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
let host = null;
let observedRail = null;
let placementDirty = true;
const railObserver = new MutationObserver(() => { placementDirty = true; });
const observeOptions = { childList: true, subtree: true, characterData: true };

function applySettings(s) {
  if ('sort' in s) byMembers = s.sort === 'members';
  if ('showAdult' in s && enabled) {
    requestId++;
    current = null;
    related = [];
    check();
  }
  if ('collapsed' in s) floatingCollapsed = !!s.collapsed;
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

async function requestRelated(sub, id) {
  for (const delay of [0, 500, 1500]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (requestId !== id || !chrome.runtime?.id) return;
    let result;
    try {
      result = await chrome.runtime.sendMessage({ type: 'related', sub, withGraphStatus: true });
      // Chromium can keep the 0.2.0 worker alive after updating the sidebar.
      // Only that worker needs a separate graph check and retries on empty lists.
      if (Array.isArray(result)) {
        if (requestId !== id) return;
        if (!result.length) continue;
        const graph = await chrome.runtime.sendMessage({ type: 'subgraph', sub, depth: 1 }).catch(() => null);
        result = { rows: result, graphBlocked: !graph?.found };
      }
    } catch { continue; }
    if (requestId !== id) return;
    if (!Array.isArray(result?.rows)) continue;
    related = result.rows.filter(row => /^[A-Za-z0-9_]+$/.test(row.name));
    canGraph = !result.graphBlocked;
    render();
    return;
  }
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
    requestRelated(sub, id);
    return;
  }
  // Reddit re-renders and lazily fills the sidebar; put the panel back if needed.
  if (!enabled || !related.length || !host) return;
  if (position === 'floating') {
    if (!host.isConnected || !host.dataset.floating || !isRedditApp()) mount();
    return;
  }
  const sidebar = findSidebar();
  if (!sidebar) {
    if (host.isConnected) host.remove();
  } else if (position === 'info') {
    if (!placementDirty && host.isConnected && sidebar === observedRail) return;
    const { parent, anchor } = communityInfo(sidebar);
    if (host.parentNode !== parent || host.previousElementSibling !== anchor) mount();
  } else if (host.parentElement !== sidebar || host.previousElementSibling) {
    mount();
  }
}

// Walk open component roots as well as ordinary markup. A custom element's
// textContent alone can omit all the labels Reddit actually displays.
function sidebarLabels(sidebar) {
  const labels = {};
  let seenContent = false;
  function visit(root) {
    for (const child of root.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = child.data.trim();
        if (text) seenContent = true;
        if (/weekly\s*visitors|visiteurs\s+hebdomadaires/i.test(text)) {
          labels.visitors = root;
          labels.divider = null;
        }
        if (/weekly\s*contributions|contributions\s+hebdomadaires/i.test(text)) {
          labels.contributions = root;
          labels.divider = null;
        }
        if (/^(community\s*bookmarks|favoris de la communauté)$/i.test(text)) labels.bookmarks = root;
      } else if (child.nodeType === Node.ELEMENT_NODE && child !== host &&
                 !child.matches('script, style, template, [hidden]')) {
        if (!labels.stats && child.matches('shreddit-subreddit-stats, [data-testid="community-stats"], .titlebox')) {
          labels.stats = child;
          labels.divider = null;
        }
        if (child.matches('shreddit-subreddit-header')) labels.header = child;
        if (child.matches('hr, [role="separator"], shreddit-divider')) {
          labels.divider = child;
          if (seenContent && !labels.firstDivider) labels.firstDivider = child;
        }
        if (child.shadowRoot) {
          railObserver.observe(child.shadowRoot, observeOptions);
          visit(child.shadowRoot);
        }
        visit(child);
      }
      if (labels.bookmarks) break;
    }
  }
  visit(sidebar);
  return labels;
}

function previousWidget(node) {
  const prev = node.previousElementSibling;
  return prev === host ? prev.previousElementSibling : prev;
}

function communityInfo(sidebar) {
  railObserver.disconnect();
  observedRail = sidebar;
  placementDirty = false;
  railObserver.observe(sidebar, observeOptions);
  const { visitors, contributions, bookmarks, divider, stats, header, firstDivider } = sidebarLabels(sidebar);
  const up = node => node.parentNode || node.host;
  // The last divider before Bookmarks is the insertion point. Ignore any
  // earlier dividers above the stats, even with wrappers between sections.
  if (bookmarks && divider) {
    return { parent: divider.parentNode, anchor: previousWidget(divider) };
  }

  // Keep the entire stats row intact, including separately rendered columns.
  let block;
  if (visitors && contributions) {
    const ancestors = new Set();
    for (let n = visitors; n && n !== sidebar; n = up(n)) ancestors.add(n);
    for (let n = contributions; n && n !== sidebar; n = up(n)) {
      if (ancestors.has(n)) { block = n; break; }
    }
    if (!block) block = contributions;
  }
  // Old Reddit also wraps search and ads in .spacer. Prefer the actual title box.
  block ||= stats || header || sidebar.querySelector('.spacer');
  if (!block && bookmarks) {
    for (let node = bookmarks; node && node !== sidebar; node = up(node)) {
      const prev = previousWidget(node);
      if (prev && !prev.matches('svg, button, span, [hidden], script, style')) {
        return { parent: node.parentNode, anchor: prev };
      }
    }
  }
  if (!block && firstDivider) {
    return { parent: firstDivider.parentNode, anchor: previousWidget(firstDivider) };
  }
  if (!block || block === sidebar) return firstBox(sidebar);
  if (block.matches?.('.titlebox')) block = block.closest('.spacer') || block;
  while (block.parentNode !== sidebar) {
    if (block.host) { block = block.host; continue; }
    let next = block.nextElementSibling;
    if (next === host) next = next.nextElementSibling;
    if (next || (block.parentElement && parseFloat(getComputedStyle(block.parentElement).borderBottomWidth))) break;
    block = block.parentNode;
  }
  return { parent: block.parentNode, anchor: block };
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
  railObserver.disconnect();
  observedRail = null;
  if (position === 'floating') {
    if (!isRedditApp()) {
      // CAPTCHA, block and error pages keep the /r/ URL but aren't Reddit's app;
      // floating there would cover the page. Retry on the next poll.
      host.remove();
      return;
    }
    host.dataset.floating = '1';
    document.body.append(host);
  } else {
    const sidebar = findSidebar();
    if (!sidebar) {
      host.remove();
      return;
    }
    delete host.dataset.floating;
    if (position === 'info') {
      const { parent, anchor } = communityInfo(sidebar);
      if (anchor) anchor.after(host);
      else parent.prepend(host);
    } else sidebar.prepend(host);
  }
  render();
}

function isRedditApp() {
  return !!document.querySelector('shreddit-app, #header, .side');
}

function render() {
  if (!enabled || !current || !related.length) {
    railObserver.disconnect();
    observedRail = null;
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
  const showList = !floating || !floatingCollapsed;
  const ranked = byMembers ? [...related].sort((a, b) => (b.members ?? -1) - (a.members ?? -1)) : related;
  const list = expanded ? ranked : ranked.slice(0, SHOWN);
  const root = host.shadowRoot;

  const panel = el('div', { className: `panel ${floating ? 'floating' : position}` });
  // A direct sibling of the community card needs its own surface. Within
  // the card, let the existing background and following divider show through.
  const inside = !floating && position === 'info' &&
    (host.parentNode !== findSidebar() || host.nextElementSibling?.matches('hr, [role="separator"], shreddit-divider'));
  panel.classList.add(inside ? 'embedded' : 'card');
  // Controls are rebuilt on every render; remember which one had focus.
  const focused = root.activeElement?.dataset.id;
  const actions = el('div', { className: 'actions' });
  if (showList) {
    const label = byMembers ? 'Members' : 'Relevance';
    const title = byMembers ? 'Switch to relevance' : 'Switch to member count, largest first';
    const sort = el('button', { textContent: label, title, ariaLabel: `${label}. ${title}` });
    sort.dataset.id = 'sort';
    sort.onclick = () => chrome.storage.local.set({ sort: byMembers ? 'relevance' : 'members' });
    actions.append(sort);
  }
  if (canGraph) {
    const graphBtn = el('button', { textContent: 'Graph', title: 'Explore similar subreddits in a graph' });
    graphBtn.dataset.id = 'graph';
    graphBtn.onclick = () => {
      if (currentName) chrome.runtime.sendMessage({ type: 'openGraph', sub: currentName }).catch(() => {});
    };
    actions.append(graphBtn);
  }
  if (floating) {
    const title = showList ? 'Collapse suggestions' : 'Expand suggestions';
    const toggle = el('button', {
      textContent: showList ? '−' : '+', title, ariaLabel: title, ariaExpanded: String(showList),
    });
    toggle.dataset.id = 'toggle';
    toggle.onclick = () => chrome.storage.local.set({ collapsed: showList });
    actions.append(toggle);
  }
  panel.append(el('header', {}, el('h2', { textContent: 'Similar subreddits' }), actions));

  if (showList) {
    const ul = el('ul');
    for (const { name, members, adult } of list) {
      const row = el('a', { href: `${location.origin}/r/${name}/${openPath}`, textContent: `r/${name}` });
      if (adult) row.append(el('sup', { textContent: '18+', title: 'Adult community (18+)' }));
      else if (adult !== false) row.append(el('small', { textContent: 'Unrated' }));
      if (members !== null) row.append(el('span', {
        textContent: compact.format(members), title: `${members.toLocaleString()} members (snapshot)`,
      }));
      ul.append(el('li', {}, row));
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
  :host {
    all: initial; display: block; font-family: inherit;
    font-size: 14px; line-height: 20px; color: inherit; color-scheme: inherit;
    --surface: light-dark(#f6f8f9, #0e1113);
    --muted: var(--color-neutral-content-weak, light-dark(#576f76, #8ba2ad));
    --line: var(--color-neutral-border-weak, color-mix(in srgb, currentColor 12%, transparent));
  }
  .panel { color: var(--color-neutral-content, inherit); container-type: inline-size; }
  /* The original divider keeps its margin below us. Restore the same
     breathing room between the stats and our new divider. */
  .embedded { margin-block-start: 16px; padding: 13px 16px 0; border-block-start: 1px solid var(--line); }
  .card {
    background: var(--color-neutral-background-weak, var(--surface));
    border-radius: var(--radius-4, 16px); padding: 16px 12px; margin-block-end: 16px;
  }
  .info.card { margin-block-start: 16px; }
  .floating { position: fixed; right: 16px; bottom: 16px; z-index: 2147483647;
    width: 276px; max-width: calc(100vw - 56px); max-height: 70vh; overflow: auto; margin: 0;
    box-shadow: var(--elevation-md, 0 4px 16px rgb(0 0 0 / 0.18)); }
  header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
    gap: 4px; margin-inline-end: -5px; }
  .actions { display: flex; align-items: center; gap: 2px; }
  h2 { font-size: 12px; line-height: 16px; font-weight: 700; text-transform: uppercase;
    color: var(--muted); margin: 0; }
  .floating h2 { text-transform: none; }
  @container (max-width: 262px) { h2 { text-transform: none; } }
  button { all: unset; cursor: pointer; color: var(--muted); font-size: 12px; line-height: 16px;
    padding: 3px 5px; border-radius: 999px; }
  [data-id="sort"]::after {
    content: ''; display: inline-block; width: 5px; height: 5px;
    margin-inline-start: 6px; vertical-align: 3px;
    border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg);
  }
  [data-id="toggle"] { font-size: 16px; width: 14px; text-align: center; }
  :is(button, a):hover { background: var(--color-neutral-background-hover, color-mix(in srgb, currentColor 7%, transparent)); }
  :is(button, a):focus-visible { outline: 2px solid Highlight; outline-offset: 1px; }
  ul { list-style: none; margin: 8px 0 0; padding: 0; }
  li { margin: 0; }
  a { display: flex; align-items: center; gap: 6px; padding: 4px 8px; margin-inline: -8px;
    border-radius: 8px; color: inherit; text-decoration: none; overflow-wrap: anywhere; }
  span { font-size: 12px; color: var(--muted); margin-left: auto; font-variant-numeric: tabular-nums; white-space: nowrap; }
  sup { align-self: flex-start; margin-block-start: 2px; margin-inline-start: -3px; white-space: nowrap;
    color: var(--muted); font-size: 10px; font-weight: 500; line-height: 1; }
  [data-id="more"] { margin-top: 6px; margin-left: -5px; font-weight: 600; }
  small { font-size: 10px; line-height: 14px; font-weight: 600; color: var(--muted);
    border: 1px solid color-mix(in srgb, currentColor 35%, transparent);
    padding: 0 4px; border-radius: 4px; flex-shrink: 0; }
`;

window.addEventListener('popstate', check);
document.addEventListener('visibilitychange', check);
