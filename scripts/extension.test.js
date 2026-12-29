// Run with node --test scripts/extension.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function background(fetch, preferences = {}) {
  const event = { addListener() {} };
  let handler;
  const ctx = { fetch, chrome: {
    runtime: { getURL: (s) => s, onMessage: { addListener(fn) { handler = fn; } }, onInstalled: event, onStartup: event },
    storage: { local: { get: async () => preferences }, onChanged: event },
  } };
  vm.runInNewContext(fs.readFileSync('background.js', 'utf8'), ctx);
  ctx.send = msg => new Promise(resolve => assert.equal(handler(msg, {}, resolve), true));
  return ctx;
}

test('failed shards are retried and invalid names never reach the graph', async () => {
  let calls = 0;
  const bg = background(async () => ({
    ok: ++calls > 1,
    text: () => 'linux\tUnix a:t5_123\n',
    json: () => ({}),
  }));
  await assert.rejects(bg.related('linux'), /Shard unavailable/);
  assert.deepEqual([...await bg.related('linux')], ['Unix']);
  assert.equal((await bg.subgraph('linux', 1, { showAdult: true })).nodes.length, 2);
});

for (const file of ['.txt', 'communities.json']) {
  test('failed ' + file + ' read signals a retry, an empty result does not', async () => {
    let attempts = 0;
    const bg = background(async path => {
      if (path.endsWith(file) && ++attempts === 1) return { ok: false };
      return {
        ok: true, text: () => 'linux\tSafe Adult Unknown\n',
        json: () => ({ linux: [20, false], safe: [0, false], adult: [1, true] }),
      };
    });
    const msg = { type: 'related', sub: 'Linux', withGraphStatus: true };
    assert.equal(await bg.send(msg), null);
    const answer = await bg.send(msg);
    assert.equal(attempts, 2);
    assert.equal(answer.graphBlocked, null);
    assert.deepEqual(Array.from(answer.rows, r => r.name), ['Safe', 'Adult', 'Unknown']);
    const missing = await bg.send({ ...msg, sub: 'missing' });
    assert.equal(missing.rows.length, 0);
    assert.equal(missing.graphBlocked, 'missing');
  });
}

test('sidebar and graph show marked 18+ and unrated communities by default and respect opt-out', async () => {
  const preferences = {};
  const bg = background(async () => ({
    ok: true, text: () => 'linux\tSafe Adult Unknown\n',
    json: () => ({ linux: [1000, false], safe: [0, false], adult: [123, true] }),
  }), preferences);
  for (const setting of [undefined, false, true]) {
    if (setting !== undefined) preferences.showAdult = setting;
    const { rows } = await bg.send({ type: 'related', sub: 'linux', withGraphStatus: true });
    const graph = await bg.send({ type: 'subgraph', sub: 'linux', depth: 1 });
    const expected = setting === false ? ['Safe'] : ['Safe', 'Adult', 'Unknown'];
    assert.deepEqual(Array.from(rows, r => r.name), expected);
    assert.deepEqual(Array.from(graph.nodes.slice(1), n => n.name), expected);
    assert.equal(rows[0].members, 0);
    if (setting !== false) {
      assert.equal(graph.nodes[2].adult, true);
      assert.equal(graph.nodes[3].adult, null);
      assert.equal(graph.nodes[3].members, null);
    }
  }
});

test('filtered graph centers cannot reveal adult or unrated communities', async () => {
  const bg = background(async () => ({
    ok: true, text: () => 'adult\tSafe\nunknown\tSafe\nsafe\tAdult Unknown\n',
    json: () => ({ safe: [10, false], adult: [123, true] }),
  }), { showAdult: false });
  for (const center of ['adult', 'unknown']) {
    const sidebar = await bg.send({ type: 'related', sub: center, withGraphStatus: true });
    assert.equal(sidebar.graphBlocked, 'center');
    assert.deepEqual(Array.from(sidebar.rows, r => r.name), ['Safe']);
    const hidden = await bg.send({ type: 'subgraph', sub: center, depth: 1 });
    assert.equal(hidden.graphBlocked, 'center');
    assert.equal(hidden.filtered, true);
    assert.equal(hidden.nodes.length, 0);
    assert.equal((await bg.subgraph(center, 1, { showAdult: true })).nodes.length, 2);
  }
  const hidden = await bg.subgraph('safe', 1, { showAdult: false });
  assert.equal(hidden.graphBlocked, 'neighbors');
  assert.equal(hidden.nodes.length, 0);
  assert.equal((await bg.subgraph('missing', 1)).graphBlocked, 'missing');
});

test('0.2.0 sidebars still receive an array from an upgraded worker', async () => {
  const bg = background(async () => ({
    ok: true, text: () => 'linux\tSafe Adult\n',
    json: () => ({ linux: [10, false], safe: [0, false], adult: [1, true] }),
  }), { showAdult: false });
  const rows = await bg.send({ type: 'related', sub: 'Linux' });
  assert.ok(Array.isArray(rows));
  assert.deepEqual(Array.from(rows, r => r.name), ['Safe']);
});

test('undirected graph edges keep the stronger rank in either direction', async () => {
  const bg = background(async () => ({
    ok: true, text: () => 'alpha\tBeta Gamma\nbeta\tAlpha Gamma\ngamma\tBeta Alpha\n',
    json: () => ({ alpha: [1, false], beta: [2, false], gamma: [3, false] }),
  }));
  const graph = await bg.subgraph('alpha', 1);
  assert.equal(graph.edges.length, 3);
  assert.ok(graph.edges.every(edge => edge.length === 3));
  assert.equal(graph.edges.find(([a, b]) => a === 1 && b === 2)[2], 0);
  assert.equal(graph.edges.find(([a, b]) => a === 0 && b === 2)[2], 1);
});

test('similarity scores stay with the right edge after filtering and merging', async () => {
  const bg = background(async () => ({
    ok: true, text: () => 'alpha\tAdult Beta Gamma |0.9,0.6,0.25\nbeta\tAlpha Gamma |0.6,0.1\ngamma\tAlpha Beta |0.25,0.1\n',
    json: () => ({ alpha: [1, false], adult: [2000, true], beta: [2, false], gamma: [3, false] }),
  }), { showAdult: false });
  const msg = { type: 'related', sub: 'Alpha', withGraphStatus: true };
  assert.deepEqual(Array.from((await bg.send(msg)).rows, r => r.name), ['Beta', 'Gamma']);
  const graph = await bg.send({ type: 'subgraph', sub: 'Alpha', depth: 1 });
  assert.deepEqual(Array.from(graph.edges, e => [...e]), [[0, 1, 0, .6], [0, 2, 0, .25], [1, 2, 1, .1]]);
});

test('every bundled list is reachable and contains valid targets', () => {
  const bg = background();
  const excluded = new Set(fs.readFileSync('pipeline/excluded-communities.txt', 'utf8').trim().split(/\s+/));
  const keys = new Set();
  const targets = new Set();
  for (let shard = 0; shard < 256; shard++) {
    const file = 'data/' + shard.toString(16).padStart(2, '0') + '.txt';
    for (const line of fs.readFileSync(file, 'utf8').trimEnd().split('\n')) {
      if (!line) continue; // Small datasets can leave a shard empty.
      const [row, suffix] = line.split(' |');
      const [key, list] = row.split('\t');
      assert.match(key, /^[a-z0-9_]+$/);
      assert.equal(bg.shardOf(key), shard);
      assert.ok(!excluded.has(key), key);
      assert.ok(!keys.has(key));
      keys.add(key);
      const names = list.toLowerCase().split(' ');
      if (suffix !== undefined) {
        const scores = suffix.split(',').map(Number);
        assert.equal(scores.length, names.length);
        assert.ok(scores.every((s, i) => s >= 0 && s <= (i ? scores[i - 1] : 1)));
      }
      assert.equal(new Set([key, ...names]).size, names.length + 1);
      for (const name of names) targets.add(name);
    }
  }
  assert.equal(keys.size, require('../data/meta.json').subreddits);
  for (const target of targets) assert.ok(keys.has(target), target);
});
