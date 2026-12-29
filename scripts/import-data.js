#!/usr/bin/env node
// Converts pipeline output into the extension's data files.
//   node scripts/import-data.js pipeline/out [community-metadata.json] --through 2026-10
//
// Writes data/00.txt .. data/ff.txt: 256 shards picked by a hash of the
// lowercase subreddit name, so each lookup loads one ~100 KB file. Each line
// is "name<TAB>Related1 Related2 ...", optionally followed by " |score1,score2,...".
'use strict';
const fs = require('fs');
const path = require('path');
const { replaceOutput } = require('../pipeline/lib/output');

const { positionals: [src, communityFile], values } = require('node:util').parseArgs({
  allowPositionals: true, options: { through: { type: 'string' } },
});
if (!src || !fs.existsSync(path.join(src, 'meta.json'))) {
  console.error('usage: import-data.js SUBREDDIT_RELATED_OUT_DIR [community-metadata.json] [--through YYYY-MM]');
  process.exit(1);
}
const meta = JSON.parse(fs.readFileSync(path.join(src, 'meta.json'), 'utf8'));
if (!Number.isSafeInteger(meta.subreddits) || meta.subreddits < 1) {
  throw new Error('Expected a positive subreddit count in meta.json');
}
const through = values.through ?? meta.through;
if (through !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(through)) {
  throw new Error('Expected the last comment month as YYYY-MM');
}
const dest = path.join(__dirname, '..', 'data');

// FNV-1a, must match shardOf() in background.js.
function shardOf(name) {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193);
  return (h >>> 0) & 255;
}

// Archived banned/private names plus RedditGames (reported not found).
const excluded = new Set(
  fs.readFileSync(path.join(__dirname, '../pipeline/excluded-communities.txt'), 'utf8').trim().split(/\s+/)
);
const allowed = (name) => /^\w+$/.test(name) && !excluded.has(name.toLowerCase());

const lists = new Map();
const scoreDir = path.join(src, 'scores');
const withScores = fs.existsSync(scoreDir);
let read = 0;
for (const f of fs.readdirSync(src)) {
  if (!/^[a-z0-9_]\.json$/.test(f)) continue;
  const data = JSON.parse(fs.readFileSync(path.join(src, f), 'utf8'));
  const scores = withScores ? JSON.parse(fs.readFileSync(path.join(scoreDir, f), 'utf8')) : null;
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid shard: ' + f);
  for (const [key, related] of Object.entries(data)) {
    read++;
    const name = key.toLowerCase();
    if (!allowed(name)) continue;
    if (lists.has(name)) throw new Error('Duplicate community: ' + name);
    if (!Array.isArray(related) || !related.length || related.some(n => typeof n !== 'string')) {
      throw new Error('Invalid list for ' + name);
    }
    const rows = scores?.[key];
    if (withScores && (!Array.isArray(rows) || rows.length !== related.length ||
        rows.some((r, i) => !Array.isArray(r) || r[0] !== related[i] || !Number.isFinite(r[1]) ||
          r[1] < 0 || r[1] > 1 || (i > 0 && r[1] > rows[i - 1][1])))) {
      throw new Error('Invalid similarity scores for ' + name);
    }
    // Keep each score with its target throughout exclusion and parent pruning.
    const valid = related.map((target, i) => ({ target, score: rows?.[i][1] }))
      .filter(({ target }) => allowed(target));
    const targets = new Set(valid.map(({ target }) => target.toLowerCase()));
    if (targets.has(name) || targets.size !== valid.length) throw new Error('Duplicate or self-link: ' + name);
    lists.set(name, valid);
  }
}
if (read !== meta.subreddits) throw new Error(`Incomplete input: expected ${meta.subreddits} lists, read ${read}`);
for (const related of lists.values()) {
  for (const { target } of related) {
    if (!lists.has(target.toLowerCase())) throw new Error('Missing list for ' + target);
  }
}

// An exclusion can empty a list, which in turn can empty its parents.
let removed;
do {
  removed = false;
  for (const [name, related] of lists) {
    if (related.some(({ target }) => lists.has(target.toLowerCase()))) continue;
    lists.delete(name);
    removed = true;
  }
} while (removed);
const subs = lists.size;
if (!subs) throw new Error('No usable related lists remain');

// Reuse the bundled snapshot when no new metadata file is supplied.
const source = JSON.parse(fs.readFileSync(communityFile || path.join(dest, 'communities.json'), 'utf8'));
if (!source || typeof source !== 'object' || Array.isArray(source)) throw new Error('Invalid community metadata');
const metadata = Object.create(null);
for (const [key, row] of Object.entries(source)) {
  const name = key.toLowerCase();
  if (!lists.has(name)) continue;
  if (Object.hasOwn(metadata, name)) throw new Error('Duplicate community metadata: ' + name);
  const [members, adult] = Array.isArray(row) ? row : [row?.subscribers, row?.over18];
  if (!Number.isSafeInteger(members) || members < 0 || typeof adult !== 'boolean') {
    throw new Error('Invalid community metadata: ' + name);
  }
  metadata[name] = [members, adult];
}
const communities = Object.create(null);
const shards = Array.from({ length: 256 }, () => []);
for (const [name, related] of lists) {
  const valid = related.filter(({ target }) => lists.has(target.toLowerCase()));
  const names = valid.map(r => r.target).join(' ');
  const suffix = withScores ? ' |' + valid.map(r => r.score).join(',') : '';
  shards[shardOf(name)].push(`${name}\t${names}${suffix}`);
  if (metadata[name]) communities[name] = metadata[name];
}
if (!Object.keys(communities).length) throw new Error('No matching community metadata');

const generated = file => file.isFile() && /^(?:[0-9a-f]{2}\.txt|(?:meta|communities)\.json)$/.test(file.name);
replaceOutput(dest, generated, dir => {
  shards.forEach((lines, i) => {
    fs.writeFileSync(path.join(dir, `${i.toString(16).padStart(2, '0')}.txt`), lines.join('\n') + '\n');
  });
  fs.writeFileSync(path.join(dir, 'communities.json'), JSON.stringify(communities));
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ created: meta.created, subreddits: subs, through }));
});

const bytes = fs.readdirSync(dest).reduce((n, f) => n + fs.statSync(path.join(dest, f)).size, 0);
console.log(`imported ${subs} subreddits into 256 shards, ${(bytes / 1e6).toFixed(1)} MB`);
