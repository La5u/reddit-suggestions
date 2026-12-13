// Run with node --test scripts/extension.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function background(fetch) {
  const event = { addListener() {} };
  const ctx = { fetch, chrome: {
    runtime: { getURL: (s) => s, onMessage: event, onInstalled: event, onStartup: event },
    storage: { onChanged: event },
  } };
  vm.runInNewContext(fs.readFileSync('background.js', 'utf8'), ctx);
  return ctx;
}

test('failed shards are retried and invalid names never reach the graph', async () => {
  let calls = 0;
  const bg = background(async () => ({
    ok: ++calls > 1,
    text: () => 'linux\tUnix a:t5_123\n',
  }));
  assert.equal((await bg.related('linux')).length, 0);
  assert.deepEqual([...await bg.related('linux')], ['Unix']);
  assert.equal((await bg.subgraph('linux', 1, { showAdult: true })).nodes.length, 2);
});

test('age preference covers sidebar and graph, retaining unknown counts only on opt-in', async () => {
  const bg = background(async () => ({
    ok: true, text: () => 'linux\tSafe Adult Unknown\n',
    json: () => ({ linux: [1000, false], safe: [0, false], adult: [123, true] }),
  }));
  const rows = await (await bg.recommendations({})).lookup('linux');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].members, 0);
  assert.equal((await bg.subgraph('linux', 1)).nodes.length, 2);
  const filtered = await (await bg.recommendations({ showAdult: true })).lookup('linux');
  assert.deepEqual(Array.from(filtered, row => row.name), ['Safe', 'Adult', 'Unknown']);
  const graph = await bg.subgraph('linux', 1, { showAdult: true });
  assert.equal(graph.nodes.length, 4);
  assert.equal(graph.nodes[2].adult, true);
  assert.equal(graph.nodes[3].members, null);
});

test('filtered graph centers cannot reveal adult or unrated communities', async () => {
  const bg = background(async () => ({
    ok: true, text: () => 'adult\tSafe\nunknown\tSafe\n',
    json: () => ({ safe: [10, false], adult: [123, true] }),
  }));
  for (const center of ['adult', 'unknown']) {
    const hidden = await bg.subgraph(center, 1);
    assert.ok(hidden.filtered);
    assert.equal(hidden.nodes.length, 0);
    assert.equal((await bg.subgraph(center, 1, { showAdult: true })).nodes.length, 2);
  }
  assert.equal((await bg.subgraph('missing', 1)).found, false);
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
