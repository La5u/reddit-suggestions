#!/usr/bin/env bash
# Builds the store zips into dist/. manifest.json works in both browsers for
# development; each zip drops the keys the other browser's store warns about:
#   firefox.zip  without background.service_worker
#   chrome.zip   without background.scripts and browser_specific_settings
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p 'require("./manifest.json").version')
files=(manifest.json background.js content.js popup.html popup.js graph.html graph.js icons data)
mkdir -p dist
stage=$(mktemp -d dist/.build.XXXXXXXX)
trap 'rm -r -- "$stage"' EXIT

# build <browser> <manifest keys to delete...>
build() {
  local dir="$stage/$1" archive="related-communities-$version-$1.zip"
  mkdir "$dir"
  cp -r "${files[@]}" "$dir/"
  node -e '
    const fs = require("fs"), [f, ...keys] = process.argv.slice(1), m = JSON.parse(fs.readFileSync(f));
    for (const k of keys) { const [a, b] = k.split("."); b ? delete m[a][b] : delete m[a]; }
    fs.writeFileSync(f, JSON.stringify(m, null, 2) + "\n");
  ' "$dir/manifest.json" "${@:2}"
  (cd "$dir" && zip -qr -X "../$archive" .)
  unzip -tq "$stage/$archive"
  if [[ -d "dist/$archive" ]]; then
    echo "Expected a file at dist/$archive" >&2
    exit 1
  fi
}

# Validate both archives before replacing either one. Keep other releases and assets.
build firefox background.service_worker
build chrome background.scripts browser_specific_settings
for archive in "$stage"/*.zip; do
  mv "$archive" dist/
  ls -l "dist/${archive##*/}"
done
