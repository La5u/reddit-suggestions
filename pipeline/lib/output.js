'use strict';
const fs = require('fs');
const path = require('path');

// Stage on the destination filesystem. Only replace directories containing
// generated files, and keep the previous copy until the new one is in place.
function replaceOutput(directory, generated, write) {
  const dest = path.resolve(directory);
  const parent = path.dirname(dest);
  fs.mkdirSync(parent, { recursive: true });
  const stage = fs.mkdtempSync(path.join(parent, '.' + path.basename(dest) + '-'));
  const next = path.join(stage, 'next');
  const previous = path.join(stage, 'previous');
  let installed = false;
  try {
    fs.mkdirSync(next);
    const result = write(next);
    // Include files added while the new snapshot was being written.
    const current = fs.lstatSync(dest, { throwIfNoEntry: false });
    if (current) {
      if (!current.isDirectory()) throw new Error('Expected an output directory: ' + dest);
      for (const entry of fs.readdirSync(dest, { withFileTypes: true })) {
        if (!generated(entry, dest)) throw new Error('Refusing to overwrite ' + path.join(dest, entry.name));
      }
      fs.renameSync(dest, previous);
    }
    try {
      fs.renameSync(next, dest);
      installed = true;
    } catch (error) {
      if (fs.existsSync(previous)) fs.renameSync(previous, dest);
      throw error;
    }
    return result;
  } finally {
    // If even rollback failed, leave the backup available for recovery.
    if (installed || !fs.existsSync(previous)) fs.rmSync(stage, { recursive: true });
  }
}

module.exports = { replaceOutput };
