// Looks up related subreddits in the bundled data. Data is split into 256
// shards (data/00.txt .. data/ff.txt) by a hash of the lowercase name; each
// line is "name<TAB>Related1 Related2 ..." with optional scores at the end.
// Each lookup searches a single shard without parsing the whole file.

const CACHE_SIZE = 8;
const cache = new Map(); // shard -> Promise<string>, oldest first

// FNV-1a, must match shardOf() in scripts/import-data.js.
function shardOf(name) {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193);
  return (h >>> 0) & 255;
}

function load(shard) {
  let text = cache.get(shard);
  if (text) {
    cache.delete(shard);
  } else {
    const file = `data/${shard.toString(16).padStart(2, '0')}.txt`;
    text = fetch(chrome.runtime.getURL(file))
      .then((r) => {
        if (!r.ok) throw new Error('Shard unavailable');
        return r.text();
      })
      .then((t) => '\n' + t) // so every line, including the first, starts with \n
      .catch((error) => {
        if (cache.get(shard) === text) cache.delete(shard);
        throw error; // A failed read must reach the sidebar's retry loop.
      });
  }
  cache.set(shard, text);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
  return text;
}

async function related(name, describe = name => name) {
  const text = await load(shardOf(name));
  const start = text.indexOf(`\n${name}\t`);
  if (start === -1) return [];
  const from = start + name.length + 2;
  const end = text.indexOf('\n', from);
  // The optional suffix is one non-name token, ignored by older workers.
  const [names, values] = text.slice(from, end === -1 ? undefined : end).split(' |');
  const scores = values?.split(',').map(Number);
  return names.split(' ').map((s, i) => /^\w+$/.test(s) ? describe(s, scores?.[i]) : null).filter(Boolean);
}

let metadata;
async function recommendations({ showAdult = true }) {
  metadata ??= fetch(chrome.runtime.getURL('data/communities.json'))
    .then((r) => {
      if (!r.ok) throw new Error('Community metadata unavailable');
      return r.json();
    })
    .catch((error) => {
      metadata = null;
      throw error;
    });
  const info = await metadata;
  const describe = (name, score) => {
    const row = info[name.toLowerCase()];
    const result = { name, members: row?.[0] ?? null, adult: row?.[1] ?? null };
    if (score !== undefined) result.score = score;
    return result;
  };
  const visible = row => showAdult === true || row.adult === false;
  const lookup = async key => {
    const all = await related(key, describe);
    const rows = all.filter(visible);
    // A hidden center can still have visible recommendations in the sidebar.
    let graphBlocked = null;
    if (!all.length) graphBlocked = 'missing';
    else if (!visible(describe(key))) graphBlocked = 'center';
    else if (!rows.length) graphBlocked = 'neighbors';
    return { rows, graphBlocked };
  };
  return { describe, lookup };
}

async function subgraph(startName, maxDepth = 2, filters = {}) {
  const { describe, lookup } = await recommendations(filters);
  const depthCap = Math.max(1, Math.min(3, Number(maxDepth) || 2));
  const branchByDepth = depthCap === 1 ? [12] : depthCap === 2 ? [8, 4] : [6, 4, 3];
  const MAX_NODES = 75;

  const startKey = startName.toLowerCase();
  const start = await lookup(startKey);
  if (start.graphBlocked) {
    return { found: false, graphBlocked: start.graphBlocked, filtered: start.graphBlocked === 'center',
      nodes: [], edges: [] };
  }
  const neighbors = async key => (key === startKey ? start : await lookup(key)).rows;
  const nodes = [{ key: startKey, name: startName, depth: 0 }];
  const index = new Map([[startKey, 0]]);
  const lists = new Map();
  const treeEdges = new Set();

  // BFS up to depthCap, adding up to `limit` *new* neighbors per node.
  let cursor = 0;
  while (cursor < nodes.length) {
    const u = cursor;
    const cur = nodes[cursor++];
    if (cur.depth >= depthCap) continue;
    const rel = await neighbors(cur.key);
    lists.set(cur.key, rel);
    const limit = branchByDepth[cur.depth] || 0;
    let added = 0;
    for (let i = 0; i < rel.length && added < limit; i++) {
      const { name } = rel[i];
      const key = name.toLowerCase();
      if (!index.has(key)) {
        if (nodes.length >= MAX_NODES) break;
        const v = nodes.length;
        index.set(key, v);
        nodes.push({ key, name, depth: cur.depth + 1 });
        treeEdges.add(`${Math.min(u, v)}:${Math.max(u, v)}`);
        added++;
      }
    }
  }

  // Fetch lists for leaf nodes too so cross-edges reveal clusters.
  await Promise.all(
    nodes.map(async (n) => {
      if (!lists.has(n.key)) lists.set(n.key, await neighbors(n.key));
    })
  );

  // Keep all BFS tree edges plus strong cross-edges (top 6) so clusters stay readable.
  const pairs = new Map();
  for (const n of nodes) {
    const u = index.get(n.key);
    const rel = lists.get(n.key) || [];
    for (let rank = 0; rank < rel.length; rank++) {
      const { name: targetName, score } = rel[rank];
      const targetKey = targetName.toLowerCase();
      const v = index.get(targetKey);
      if (v === undefined || v === u) continue;
      if (v === 0 && nodes[0].name === startKey) nodes[0].name = targetName;
      const a = Math.min(u, v);
      const b = Math.max(u, v);
      const ek = `${a}:${b}`;
      if (rank >= 6 && !treeEdges.has(ek)) continue;
      // Each endpoint has its own ranking. Preserve the stronger direction.
      const previous = pairs.get(ek);
      if (!previous || rank < previous[2]) {
        pairs.set(ek, score === undefined ? [a, b, rank] : [a, b, rank, score]);
      }
    }
  }

  return {
    center: nodes[0].name,
    found: true,
    nodes: nodes.map(({ name, depth }) => ({ ...describe(name), depth })),
    edges: [...pairs.values()],
  };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'related' && typeof msg.sub === 'string' && msg.sub) {
    chrome.storage.local.get('showAdult')
      .then(recommendations)
      .then(({ lookup }) => lookup(msg.sub.toLowerCase()))
      // Older content scripts still expect an array during an upgrade.
      .then(result => sendResponse(msg.withGraphStatus ? result : result.rows), () => sendResponse(null));
    return true;
  }
  if (msg?.type === 'subgraph' && typeof msg.sub === 'string' && msg.sub) {
    chrome.storage.local.get('showAdult')
      .then(s => subgraph(msg.sub, msg.depth, s)).then(sendResponse, () => sendResponse(null));
    return true;
  }
  if (msg?.type === 'openGraph' && typeof msg.sub === 'string' && msg.sub) {
    const url = chrome.runtime.getURL(`graph.html?sub=${encodeURIComponent(msg.sub)}`);
    chrome.tabs.create({ url });
  }
});

function updateAction(enabled) {
  const prefix = enabled ? 'icons/icon-' : 'icons/off-';
  chrome.action.setIcon({ path: { 16: prefix + '16.png', 32: prefix + '32.png' } });
  const title = chrome.runtime.getManifest().action.default_title;
  chrome.action.setTitle({ title: enabled ? title : title + ' (off)' });
}

function restoreAction() {
  chrome.storage.local.get('enabled').then((s) => updateAction(s.enabled !== false));
}

chrome.runtime.onInstalled.addListener(restoreAction);
chrome.runtime.onStartup.addListener(restoreAction);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.enabled) updateAction(changes.enabled.newValue !== false);
});
