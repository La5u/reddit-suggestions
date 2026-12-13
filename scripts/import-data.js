#!/usr/bin/env node
// Converts pipeline output into the extension's data files.
//   node scripts/import-data.js pipeline/out [community-metadata.json] --through 2026-10
//
// Writes data/00.txt .. data/ff.txt: 256 shards picked by a hash of the
// lowercase subreddit name, so each lookup loads one ~100 KB file. Each line
// is "name<TAB>Related1 Related2 ...", searched as text instead of parsed.
'use strict';
const fs = require('fs');
const path = require('path');

const { positionals: [src, communityFile], values } = require('node:util').parseArgs({
  allowPositionals: true, options: { through: { type: 'string' } },
});
if (!src || !fs.existsSync(path.join(src, 'meta.json'))) {
  console.error('usage: import-data.js SUBREDDIT_RELATED_OUT_DIR [community-metadata.json] [--through YYYY-MM]');
  process.exit(1);
}
const meta = JSON.parse(fs.readFileSync(path.join(src, 'meta.json'), 'utf8'));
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

const shards = Array.from({ length: 256 }, () => []);
// Reuse the bundled snapshot when no new metadata file is supplied.
const metadata = JSON.parse(fs.readFileSync(communityFile || path.join(dest, 'communities.json'), 'utf8'));
const communities = Object.create(null);
let subs = 0;
for (const f of fs.readdirSync(src)) {
  if (!/^[a-z0-9_]\.json$/.test(f)) continue;
  const data = JSON.parse(fs.readFileSync(path.join(src, f), 'utf8'));
  for (const [name, related] of Object.entries(data)) {
    if (!allowed(name)) continue;
    const valid = related.filter(allowed);
    if (!valid.length) continue;
    shards[shardOf(name)].push(`${name}\t${valid.join(' ')}`);
    const row = metadata[name];
    const info = Array.isArray(row) ? { subscribers: row[0], over18: row[1] } : row;
    if (Number.isSafeInteger(info?.subscribers) && info.subscribers >= 0 && typeof info.over18 === 'boolean') {
      communities[name] = [info.subscribers, info.over18];
    }
    subs++;
  }
}

if (subs && !Object.keys(communities).length) throw new Error('No matching community metadata');
fs.rmSync(dest, { recursive: true, force: true });
fs.mkdirSync(dest);
shards.forEach((lines, i) => {
  fs.writeFileSync(path.join(dest, `${i.toString(16).padStart(2, '0')}.txt`), lines.join('\n') + '\n');
});
fs.writeFileSync(path.join(dest, 'communities.json'), JSON.stringify(communities));
fs.writeFileSync(path.join(dest, 'meta.json'), JSON.stringify({ created: meta.created, subreddits: subs, through }));

const bytes = fs.readdirSync(dest).reduce((n, f) => n + fs.statSync(path.join(dest, f)).size, 0);
console.log(`imported ${subs} subreddits into 256 shards, ${(bytes / 1e6).toFixed(1)} MB`);
