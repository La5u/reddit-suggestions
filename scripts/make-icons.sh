#!/usr/bin/env bash
# Fill the overlap white and leave the exterior transparent.
set -euo pipefail
cd "$(dirname "$0")/.."
render() {
  local name=$1 size=$2 color=$3
  rsvg-convert -w "$size" -h "$size" -o "icons/$name-$size.png" <<SVG
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
  <path fill="white" d="M8 3.10102 A5.5 5.5 0 0 1 8 12.89898 A5.5 5.5 0 0 1 8 3.10102 Z"/>
  <path fill="$color" fill-rule="evenodd"
        d="M11 8a5.5 5.5 0 1 1-11 0a5.5 5.5 0 1 1 11 0
           M16 8a5.5 5.5 0 1 1-11 0a5.5 5.5 0 1 1 11 0"/>
</svg>
SVG
}

for size in 16 32 48 128; do render icon "$size" '#f43d22'; done
for size in 16 32; do render off "$size" '#85888d'; done
