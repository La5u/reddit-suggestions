// Run with node --test scripts/release.test.js. All writes stay in disposable copies.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { replaceOutput } = require('../pipeline/lib/output');

const root = path.resolve(__dirname, '..');
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'subreddits-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const file = name => path.join(dir, name);
  const write = (name, value) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const read = name => fs.readFileSync(file(name), 'utf8');
  const copy = name => write(name, fs.readFileSync(path.join(root, name), 'utf8'));
  return { dir, file, read, write, copy };
}

test('build preserves unrelated files and validates both archives before replacing either', t => {
  const { dir, file, read, write, copy } = fixture(t);
  for (const name of ['scripts/build.sh', 'manifest.json', 'background.js', 'content.js',
    'graph.html', 'graph.js', 'popup.html', 'popup.js']) copy(name);
  write('icons/icon.png', 'icon');
  write('data/meta.json', { subreddits: 1 });
  write('dist/earlier/notes', 'keep');
  const build = (env = process.env) => spawnSync('bash', ['scripts/build.sh'], { cwd: dir, env, encoding: 'utf8' });
  const result = build();
  assert.equal(result.status, 0, result.stderr);
  const zips = fs.readdirSync(file('dist')).filter(f => f.endsWith('.zip'));
  assert.equal(zips.length, 2);
  assert.equal(read('dist/earlier/notes'), 'keep');
  for (const zip of zips) write('dist/' + zip, 'previous');
  write('bin/unzip', '#!/bin/sh\ncase "$2" in *-chrome.zip) exit 1 ;; esac\n');
  fs.chmodSync(file('bin/unzip'), 0o755);
  assert.notEqual(build({ ...process.env, PATH: file('bin') + ':' + process.env.PATH }).status, 0);
  for (const zip of zips) assert.equal(read('dist/' + zip), 'previous');
  assert.deepEqual(fs.readdirSync(file('dist')).sort(), ['earlier', ...zips].sort());
});

test('scorer rejects unsafe settings and cleans up private baskets even on failure', t => {
  const { dir, file, read, write } = fixture(t);
  write('work/baskets.u32', 'another job');
  write('work/baskets-raw.u32', 'another job');
  write('out/meta.json', 'previous');
  const pairs = 'user\tAlpha\nuser\tBeta\nuser\talpha\n';
  function score(input, ...args) {
    write('pairs.tsv', input);
    const fd = fs.openSync(file('pairs.tsv'), 'r');
    try {
      return spawnSync(process.execPath, [
        path.join(root, 'pipeline/similarity.js'), '--shards', '1', '--min-commenters', '1',
        '--min-overlap', '1', ...args,
      ], { cwd: dir, stdio: [fd, 'pipe', 'pipe'], encoding: 'utf8', timeout: 10000 });
    } finally {
      fs.closeSync(fd);
    }
  }
  for (const args of [[], ['--shards', '0'], ['--top', '1.5'], ['--min-overlap', '2'],
    ['--max-gb', '0.001'], ['--max-gb', 'NaN'], ['--max-subs', '0']]) {
    const result = score(args.length ? pairs : '', ...args);
    assert.equal(result.status, 1, result.error?.message || result.stderr);
    assert.equal(read('out/meta.json'), 'previous');
    assert.deepEqual(fs.readdirSync(file('work')).sort(), ['baskets-raw.u32', 'baskets.u32']);
  }
  const ok = score(pairs, '--scores');
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(JSON.parse(read('out/scores/a.json')), { alpha: [['Beta', 1, 1]] });
  assert.equal(read('work/baskets.u32'), 'another job');
  assert.equal(read('work/baskets-raw.u32'), 'another job');
  write('out/notes', 'unrelated');
  assert.notEqual(score(pairs).status, 0);
  assert.equal(read('out/notes'), 'unrelated');
});

test('import validates the source, lowercases keys and prunes chains of excluded targets', t => {
  const { dir, file, read, write, copy } = fixture(t);
  copy('scripts/import-data.js');
  copy('pipeline/lib/output.js');
  write('pipeline/excluded-communities.txt', 'blocked');
  write('data/meta.json', 'previous');
  const ratings = { alpha: [1, false], BeTa: { subscribers: 2, over18: true }, orphan: [3, false] };
  write('ratings.json', ratings);
  const run = (lists, count = Object.keys(lists).length) => {
    write('src/meta.json', { subreddits: count });
    write('src/a.json', lists);
    return spawnSync(process.execPath, ['scripts/import-data.js', 'src', 'ratings.json', '--through', '2026-10'],
      { cwd: dir, encoding: 'utf8' });
  };
  for (const args of [[{}], [{ alpha: ['Beta'], beta: ['Alpha'] }, 3], [{ alpha: ['Missing'] }],
    [{ alpha: ['Blocked'] }], [{ alpha: ['Alpha'] }], [{ alpha: ['Beta', 'BETA'], beta: ['alpha'] }],
    [{ alpha: ['Beta'], ALPHA: ['Beta'], beta: ['Alpha'] }]]) {
    assert.notEqual(run(...args).status, 0);
    assert.equal(read('data/meta.json'), 'previous');
  }
  const lists = { Alpha: ['Beta', 'Parent'], beta: ['Alpha'], parent: ['Orphan'], orphan: ['Blocked'] };
  for (const invalid of [{}, { ...ratings, ALPHA: [1, true] }, { ...ratings, alpha: [1, 'false'] }]) {
    write('ratings.json', invalid);
    assert.equal(run(lists).status, 1);
    assert.equal(read('data/meta.json'), 'previous');
  }
  write('ratings.json', ratings);
  const result = run(lists);
  assert.equal(result.status, 0, result.stderr);
  const rows = () => fs.readdirSync(file('data')).filter(f => f.endsWith('.txt'))
    .flatMap(f => read('data/' + f).split('\n')).filter(Boolean).sort();
  const original = rows();
  assert.deepEqual(original, ['alpha\tBeta', 'beta\tAlpha']);
  assert.deepEqual(JSON.parse(read('data/communities.json')), { alpha: [1, false], beta: [2, true] });
  assert.deepEqual(JSON.parse(read('data/meta.json')), { subreddits: 2, through: '2026-10' });

  const scored = { ...lists, Alpha: ['Blocked', 'Parent', 'Beta'] };
  const scores = { Alpha: [['Blocked', .9], ['Parent', .7], ['Beta', .4]],
    beta: [['Alpha', .4]], parent: [['Orphan', .2]], orphan: [['Blocked', 0]] };
  for (const invalid of [null, [], [['Beta', .4]], [['Blocked', .9], ['Parent', .7], ['Other', .4]],
    ...[1.1, null, '1', -.1, .5].map(value => [['Blocked', value], ...scores.Alpha.slice(1)])]) {
    write('src/scores/a.json', { ...scores, Alpha: invalid });
    const result = run(scored);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Invalid similarity scores/);
    assert.deepEqual(rows(), original);
  }
  write('src/scores/a.json', scores);
  const imported = run(scored);
  assert.equal(imported.status, 0, imported.stderr);
  assert.deepEqual(rows(), ['alpha\tBeta |0.4', 'beta\tAlpha |0.4']);
});

test('a failed write or install restores the previous output', t => {
  const { dir, file, read, write } = fixture(t);
  write('out/meta.json', 'previous');
  for (const fail of [() => { throw Error('write failed'); }, next => fs.rmdirSync(next)]) {
    assert.throws(() => replaceOutput(file('out'), () => true, fail));
    assert.equal(read('out/meta.json'), 'previous');
    assert.deepEqual(fs.readdirSync(dir), ['out']);
  }
  assert.throws(() => replaceOutput(file('out'), entry => entry.name === 'meta.json',
    () => write('out/notes', 'keep')), /Refusing to overwrite/);
  assert.equal(read('out/notes'), 'keep');
  assert.equal(read('out/meta.json'), 'previous');
});
