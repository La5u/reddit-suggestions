// Interactive 1–3 hop neighbor graph for a subreddit, using the bundled data.
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const subInput = document.getElementById('sub-input');
const searchForm = document.getElementById('search');
const openLink = document.getElementById('open-reddit');
const countsEl = document.getElementById('counts');
const emptyEl = document.getElementById('empty');
const hopButtons = [...document.querySelectorAll('.hops button')];

let loadId = 0;
const selection = document.getElementById('selection');
let currentSub = '';
let filteredCenter = false;
let currentDepth = 2;
let openPath = '';

let nodes = [];
let edges = [];
let adjacency = [];
let alpha = 0; // simulation energy (0 = settled)
let rafId = null;

// Viewport transform (world -> screen: screen = world * zoom + pan)
let panX = 0;
let panY = 0;
let zoom = 1;

// Interaction state
let hovered = -1;
let dragged = -1;
let panning = false;
let pointerDownPos = null;
let lastPointer = null;
let didMove = false;

const RADII = [14, 9.5, 6.5, 5];

function palette() {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  return {
    bg: dark ? '#0e1113' : '#ffffff',
    text: dark ? '#e6e8ea' : '#1a1a1b',
    mutedText: dark ? 'rgba(230,232,234,0.35)' : 'rgba(26,26,27,0.32)',
    edge: dark ? 'rgba(255,255,255,0.13)' : 'rgba(0,0,0,0.12)',
    edgeDim: dark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.035)',
    edgeHi: dark ? 'rgba(255,107,53,0.72)' : 'rgba(255,69,0,0.65)',
    nodes: dark
      ? ['#ff5414', '#4da3ff', '#7c8ea6', '#566475']
      : ['#ff4500', '#1d6fe2', '#64748b', '#94a3b8'],
    stroke: dark ? '#0e1113' : '#ffffff',
  };
}

function redditUrl(name) {
  return `https://www.reddit.com/r/${encodeURIComponent(name)}/${openPath}`;
}

function updateOpenLink() {
  if (!currentSub || filteredCenter) {
    openLink.hidden = true;
    return;
  }
  openLink.hidden = false;
  openLink.href = redditUrl(currentSub);
  openLink.textContent = `Open r/${currentSub} ↗`;
}

chrome.storage.local.get(['topAll', 'openPath']).then((s) => {
  openPath = s.openPath ?? (s.topAll ? 'top/?t=all' : '');
  updateOpenLink();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.showAdult && currentSub) loadSub(currentSub, currentDepth, false);
  if (area === 'local' && 'openPath' in changes) {
    openPath = changes.openPath.newValue || '';
    updateOpenLink();
  }
});

function nodeLabel(n) {
  return 'r/' + n.name + (n.adult === null ? ' · Unrated' : n.adult ? ' · 18+' : '');
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}
window.addEventListener('resize', resize);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', draw);

function worldFromScreen(sx, sy) {
  return { x: (sx - panX) / zoom, y: (sy - panY) / zoom };
}

function nodeAt(sx, sy) {
  const { x, y } = worldFromScreen(sx, sy);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const r = (RADII[n.depth] || 5) + 5 / zoom;
    const dx = x - n.x;
    const dy = y - n.y;
    if (dx * dx + dy * dy <= r * r) return i;
  }
  return -1;
}

function initPositions(rawNodes) {
  const byDepth = [[], [], [], []];
  rawNodes.forEach((n, i) => (byDepth[n.depth] || byDepth[3]).push(i));
  const ringR = [0, 120, 235, 340];
  return rawNodes.map((n, i) => {
    if (n.depth === 0) return { ...n, x: 0, y: 0, vx: 0, vy: 0 };
    const ring = byDepth[n.depth] || byDepth[3];
    const pos = ring.indexOf(i);
    const angle = (pos / Math.max(1, ring.length)) * Math.PI * 2 + n.depth * 0.7;
    const r = (ringR[n.depth] || 320) * (0.9 + 0.2 * ((i * 37) % 10) / 10);
    return { ...n, x: Math.cos(angle) * r, y: Math.sin(angle) * r, vx: 0, vy: 0 };
  });
}

function stepPhysics() {
  const N = nodes.length;
  if (!N) return;

  const repel = 3600;
  const springK = 0.045;
  const gravity = 0.012;
  const damping = 0.84;

  // Pairwise repulsion
  for (let i = 0; i < N; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < N; j++) {
      const b = nodes[j];
      let dx = b.x - a.x;
      let dy = b.y - a.y;
      const d2 = dx * dx + dy * dy + 25;
      const d = Math.sqrt(d2);
      const f = (repel / d2) * alpha;
      const fx = (dx / d) * f;
      const fy = (dy / d) * f;
      a.vx -= fx;
      a.vy -= fy;
      b.vx += fx;
      b.vy += fy;
    }
  }

  // Edge springs
  for (let e = 0; e < edges.length; e++) {
    const [u, v, rank] = edges[e];
    const a = nodes[u];
    const b = nodes[v];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const target = 95 + Math.min(rank, 15) * 3;
    const strength = springK * (1 - Math.min(rank, 18) * 0.03) * alpha;
    const f = (d - target) * strength;
    const fx = (dx / d) * f;
    const fy = (dy / d) * f;
    a.vx += fx;
    a.vy += fy;
    b.vx -= fx;
    b.vy -= fy;
  }

  // Center pull + integrate
  for (let i = 0; i < N; i++) {
    const n = nodes[i];
    if (i === dragged) {
      n.vx = 0;
      n.vy = 0;
      continue;
    }
    const pull = i === 0 ? gravity * 4 : gravity;
    n.vx = (n.vx - n.x * pull * alpha) * damping;
    n.vy = (n.vy - n.y * pull * alpha) * damping;
    n.x += n.vx;
    n.y += n.vy;
  }

  alpha *= 0.985;
  if (alpha < 0.008) alpha = 0;
}

function draw() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const p = palette();

  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.translate(panX, panY);
  ctx.scale(zoom, zoom);

  const hasHover = hovered !== -1;
  const hiSet = hasHover ? adjacency[hovered] : null;

  // Edges
  for (let i = 0; i < edges.length; i++) {
    const [u, v] = edges[i];
    const a = nodes[u];
    const b = nodes[v];
    const isHi = hasHover && (u === hovered || v === hovered);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = isHi ? p.edgeHi : hasHover ? p.edgeDim : p.edge;
    ctx.lineWidth = (isHi ? 1.8 : 1) / zoom;
    ctx.stroke();
  }

  // Nodes
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    const r = RADII[n.depth] || 5;
    const isActive = !hasHover || i === hovered || hiSet.has(i);
    ctx.beginPath();
    ctx.arc(n.x, n.y, i === hovered ? r + 2 : r, 0, Math.PI * 2);
    ctx.globalAlpha = isActive ? 1 : 0.22;
    ctx.fillStyle = p.nodes[n.depth] || p.nodes[3];
    ctx.fill();
    ctx.lineWidth = 1.5 / zoom;
    ctx.strokeStyle = p.stroke;
    ctx.stroke();
  }

  // Give the selected node and the center first pick of label space.
  const boxes = [];
  const order = Array.from(nodes.keys());
  if (hasHover) order.unshift(...order.splice(hovered, 1));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const i of order) {
    const n = nodes[i];
    const r = RADII[n.depth] || 5;
    const isActive = !hasHover || i === hovered || hiSet.has(i);
    const fontSize = (n.depth === 0 ? 13 : n.depth === 1 ? 11.5 : 10.5) / Math.pow(zoom, 0.35);
    ctx.font = `${n.depth === 0 || i === hovered ? '600 ' : ''}${fontSize}px system-ui, sans-serif`;
    ctx.globalAlpha = 1;
    ctx.fillStyle = isActive ? p.text : p.mutedText;
    const label = nodeLabel(n);
    const half = ctx.measureText(label).width / 2 + 3 / zoom;
    const left = n.x - half;
    const right = n.x + half;
    const top = n.y + r + 3 / zoom;
    const bottom = top + fontSize * 1.3;
    if (boxes.some((b) => left < b.right && right > b.left && top < b.bottom && bottom > b.top)) continue;
    boxes.push({ left, right, top, bottom });
    ctx.fillText(label, n.x, top);
  }

  ctx.restore();
}

function tick() {
  if (alpha > 0) {
    stepPhysics();
    draw();
    rafId = requestAnimationFrame(tick);
  } else {
    rafId = null;
  }
}

function startSim(energy = 1) {
  alpha = Math.max(alpha, energy);
  if (!rafId) rafId = requestAnimationFrame(tick);
}

async function loadSub(sub, depth = currentDepth, push = true) {
  const clean = (sub || '').trim().replace(/^\/?r\//i, '').replace(/\/.*$/, '');
  if (!clean || !/^[A-Za-z0-9_]+$/.test(clean)) return;

  const id = ++loadId;
  depth = [1, 2, 3].includes(depth) ? depth : 2;
  currentSub = clean;
  filteredCenter = true;
  currentDepth = depth;
  subInput.value = clean;
  hopButtons.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.depth) === depth)));
  document.title = `r/${clean} — Similar Subreddits Graph`;
  updateOpenLink();

  if (push) {
    const url = new URL(location.href);
    url.searchParams.set('sub', clean);
    url.searchParams.set('depth', String(depth));
    history.pushState({ sub: clean, depth }, '', url);
  }

  const data = await chrome.runtime.sendMessage({ type: 'subgraph', sub: clean, depth }).catch(() => null);
  if (id !== loadId) return;
  filteredCenter = !!data?.filtered;
  updateOpenLink();
  hovered = dragged = -1;
  panning = false;
  selection.textContent = '';
  canvas.classList.remove('dragging', 'pointer');
  if (!data || !data.found) {
    nodes = [];
    edges = [];
    adjacency = [];
    countsEl.textContent = '';
    if (data?.filtered) {
      emptyEl.textContent = 'This community is hidden by your 18+ and unrated setting.';
    } else {
      emptyEl.textContent = data ? `No data found for r/${clean}` : 'Graph unavailable. Try again.';
    }
    emptyEl.style.display = 'grid';
    draw();
    return;
  }

  emptyEl.style.display = 'none';
  currentSub = data.center;
  subInput.value = data.center;
  document.title = `r/${data.center} — Similar Subreddits Graph`;
  updateOpenLink();

  nodes = initPositions(data.nodes);
  edges = data.edges;
  adjacency = nodes.map(() => new Set());
  for (const [u, v] of edges) {
    adjacency[u].add(v);
    adjacency[v].add(u);
  }

  // Center viewport
  panX = window.innerWidth / 2;
  panY = window.innerHeight / 2 + 24;
  zoom = depth === 1 ? 1.2 : depth === 2 ? 0.95 : 0.78;

  countsEl.textContent = `${nodes.length} subreddits · ${edges.length} links`;
  startSim(1);
  draw();
}

canvas.addEventListener('keydown', (e) => {
  if (!nodes.length || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === 'Enter' && hovered >= 0) {
    e.preventDefault();
    if (hovered !== 0) loadSub(nodes[hovered].name);
    return;
  }
  const delta = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!delta) return;
  e.preventDefault();
  hovered = hovered < 0 ? 0 : (hovered + delta + nodes.length) % nodes.length;
  const n = nodes[hovered];
  selection.textContent = nodeLabel(n);
  panX = window.innerWidth / 2 - n.x * zoom;
  panY = window.innerHeight / 2 - n.y * zoom;
  draw();
});

// Pointer events
canvas.addEventListener('pointerdown', (e) => {
  if (e.button === 1) {
    const hit = nodeAt(e.clientX, e.clientY);
    if (hit !== -1) {
      e.preventDefault();
      window.open(redditUrl(nodes[hit].name), '_blank', 'noopener,noreferrer');
    }
    return;
  }
  if (e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  pointerDownPos = { x: e.clientX, y: e.clientY };
  lastPointer = pointerDownPos;
  didMove = false;
  const hit = nodeAt(e.clientX, e.clientY);
  if (hit !== -1) {
    dragged = hit;
    canvas.classList.add('dragging');
    startSim(0.35);
  } else {
    panning = true;
    canvas.classList.add('dragging');
  }
});

canvas.addEventListener('pointermove', (e) => {
  if (dragged !== -1) {
    const { x, y } = worldFromScreen(e.clientX, e.clientY);
    nodes[dragged].x = x;
    nodes[dragged].y = y;
    if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 4) didMove = true;
    startSim(0.25);
    draw();
    return;
  }
  if (panning && lastPointer) {
    const dx = e.clientX - lastPointer.x;
    const dy = e.clientY - lastPointer.y;
    panX += dx;
    panY += dy;
    lastPointer = { x: e.clientX, y: e.clientY };
    if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 4) didMove = true;
    draw();
    return;
  }
  const hit = nodeAt(e.clientX, e.clientY);
  if (hit !== hovered) {
    hovered = hit;
    canvas.classList.toggle('pointer', hovered !== -1);
    draw();
  }
});

canvas.addEventListener('pointercancel', () => {
  dragged = -1;
  panning = false;
  pointerDownPos = lastPointer = null;
  canvas.classList.remove('dragging');
});

canvas.addEventListener('pointerup', (e) => {
  if (e.button !== 0) return;
  const clicked = !didMove && dragged !== -1 ? dragged : -1;
  dragged = -1;
  panning = false;
  canvas.classList.remove('dragging');
  if (clicked !== -1) {
    const target = nodes[clicked].name;
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      window.open(redditUrl(target), '_blank', 'noopener,noreferrer');
    } else if (target.toLowerCase() !== currentSub.toLowerCase()) {
      loadSub(target, currentDepth, true);
    }
  }
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextZoom = Math.max(0.25, Math.min(3.5, zoom * factor));
    const ratio = nextZoom / zoom;
    panX = e.clientX - (e.clientX - panX) * ratio;
    panY = e.clientY - (e.clientY - panY) * ratio;
    zoom = nextZoom;
    draw();
  },
  { passive: false }
);

searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  loadSub(subInput.value, currentDepth, true);
});

hopButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const d = Number(btn.dataset.depth);
    if (d !== currentDepth && currentSub) loadSub(currentSub, d, true);
  });
});

window.addEventListener('popstate', () => {
  const params = new URLSearchParams(location.search);
  const sub = params.get('sub') || 'linux';
  const depth = Number(params.get('depth')) || 2;
  loadSub(sub, depth, false);
});

resize();
const params = new URLSearchParams(location.search);
loadSub(params.get('sub') || 'linux', Number(params.get('depth')) || 2, false);
