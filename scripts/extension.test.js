// Run with node --test scripts/extension.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function background(fetch) {
  const event = { addListener() {} };
  let handler;
  const ctx = { fetch, chrome: {
    runtime: { getURL: (s) => s, onMessage: { addListener(fn) { handler = fn; } }, onInstalled: event, onStartup: event },
    storage: { local: { get: async () => ({}) }, onChanged: event },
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
    assert.deepEqual(Array.from(answer.rows, r => r.name), ['Safe']);
    const missing = await bg.send({ ...msg, sub: 'missing' });
    assert.equal(missing.rows.length, 0);
    assert.equal(missing.graphBlocked, 'missing');
  });
}

test('age preference covers sidebar and graph, retaining unknown counts only on opt-in', async () => {
  const bg = background(async () => ({
    ok: true, text: () => 'linux\tSafe Adult Unknown\n',
    json: () => ({ linux: [1000, false], safe: [0, false], adult: [123, true] }),
  }));
  const { rows } = await (await bg.recommendations({})).lookup('linux');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].members, 0);
  assert.equal((await bg.subgraph('linux', 1)).nodes.length, 2);
  const unfiltered = await (await bg.recommendations({ showAdult: true })).lookup('linux');
  assert.deepEqual(Array.from(unfiltered.rows, row => row.name), ['Safe', 'Adult', 'Unknown']);
  const graph = await bg.subgraph('linux', 1, { showAdult: true });
  assert.equal(graph.nodes.length, 4);
  assert.equal(graph.nodes[2].adult, true);
  assert.equal(graph.nodes[3].members, null);
});

test('filtered graph centers cannot reveal adult or unrated communities', async () => {
  const bg = background(async () => ({
    ok: true, text: () => 'adult\tSafe\nunknown\tSafe\nsafe\tAdult Unknown\n',
    json: () => ({ safe: [10, false], adult: [123, true] }),
  }));
  for (const center of ['adult', 'unknown']) {
    const sidebar = await bg.send({ type: 'related', sub: center, withGraphStatus: true });
    assert.equal(sidebar.graphBlocked, 'center');
    assert.deepEqual(Array.from(sidebar.rows, r => r.name), ['Safe']);
    const hidden = await bg.subgraph(center, 1);
    assert.equal(hidden.graphBlocked, 'center');
    assert.equal(hidden.filtered, true);
    assert.equal(hidden.nodes.length, 0);
    assert.equal((await bg.subgraph(center, 1, { showAdult: true })).nodes.length, 2);
  }
  const hidden = await bg.subgraph('safe', 1);
  assert.equal(hidden.graphBlocked, 'neighbors');
  assert.equal(hidden.nodes.length, 0);
  assert.equal((await bg.subgraph('missing', 1)).graphBlocked, 'missing');
});

test('0.2.0 sidebars still receive an array from an upgraded worker', async () => {
  const bg = background(async () => ({
    ok: true, text: () => 'linux\tSafe Adult\n',
    json: () => ({ linux: [10, false], safe: [0, false], adult: [1, true] }),
  }));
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
  assert.equal(graph.edges.find(([a, b]) => a === 1 && b === 2)[2], 0);
  assert.equal(graph.edges.find(([a, b]) => a === 0 && b === 2)[2], 1);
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
      const [key, list] = line.split('\t');
      assert.match(key, /^[a-z0-9_]+$/);
      assert.equal(bg.shardOf(key), shard);
      assert.ok(!excluded.has(key), key);
      assert.ok(!keys.has(key));
      keys.add(key);
      const names = list.toLowerCase().split(' ');
      assert.equal(new Set([key, ...names]).size, names.length + 1);
      for (const name of names) targets.add(name);
    }
  }
  assert.equal(keys.size, require('../data/meta.json').subreddits);
  for (const target of targets) assert.ok(keys.has(target), target);
});
