#!/usr/bin/env bash
# Use even-odd fill to leave the intersection and background transparent.
set -euo pipefail
cd "$(dirname "$0")/.."
render() {
  local name=$1 size=$2 color=$3
  rsvg-convert -w "$size" -h "$size" -o "icons/$name-$size.png" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
  <path fill="$color" fill-rule="evenodd"
        d="M12 8a6 6 0 1 1-12 0a6 6 0 1 1 12 0
           M16 8a6 6 0 1 1-12 0a6 6 0 1 1 12 0"/>
</svg>
SVG
}

for size in 16 32 48 128; do render icon "$size" '#f43d22'; done
for size in 16 32; do render off "$size" '#85888d'; done
