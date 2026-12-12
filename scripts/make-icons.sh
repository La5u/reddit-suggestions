#!/usr/bin/env bash
# Use even-odd fill to leave the intersection and background transparent.
set -euo pipefail
cd "$(dirname "$0")/.."
for size in 16 32 48 128; do
  rsvg-convert -w "$size" -h "$size" -o "icons/icon-$size.png" <<'SVG'
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">
  <path fill="#f43d22" fill-rule="evenodd"
        d="M10 8a5 5 0 1 1-10 0a5 5 0 1 1 10 0
           M16 8a5 5 0 1 1-10 0a5 5 0 1 1 10 0"/>
</svg>
SVG
done
