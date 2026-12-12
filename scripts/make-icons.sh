#!/usr/bin/env bash
# Transparent circles with a darker shared audience.
set -euo pipefail
cd "$(dirname "$0")/.."
for size in 16 32 48 128; do
  rsvg-convert -w "$size" -h "$size" -o "icons/icon-$size.png" <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
  <g fill="#fa4328">
    <circle cx="5" cy="8" r="5"/>
    <circle cx="11" cy="8" r="5"/>
  </g>
  <path fill="#941332" d="M8 4 A5 5 0 0 1 8 12 A5 5 0 0 1 8 4"/>
</svg>
SVG
done
