# Similar Subreddits for Reddit

Browser extension that shows similar subreddits on subreddit pages.
All the data ships with the extension, so it makes no network requests.

The [pipeline](pipeline) scores subreddits by their shared commenters.
Version 0.3.0 uses comments from August through October 2026.

## Install (development)

- **Firefox:** `about:debugging` → This Firefox → Load Temporary Add-on →
  pick `manifest.json`.
- **Chrome:** `chrome://extensions` → Developer mode → Load unpacked →
  pick this directory.

Then open any subreddit, e.g. `reddit.com/r/linux`.

## How it works

- `content.js` checks the subreddit URL every 500 ms to follow Reddit's
  in-page navigation. Checks pause in background tabs and stop when disabled.
  Suggestions appear below community stats by default.
- `background.js` finds the subreddit in one of 256 data shards
  (`data/00.txt` .. `data/ff.txt`, ~120 KB each, picked by a hash of the
  name). A string search finds `name<TAB>Related1 Related2 ...`, optionally
  followed by ` |score1,score2,...`. The cache holds up to eight shards.
- Use the popup to turn suggestions on or off, move them to the top of
  the sidebar or a floating panel, and choose how links open, including
  the time range for Top posts. Settings stay in `chrome.storage.local`.
- **Show 18+** defaults to on. Switching it off hides both adult and unrated
  communities in suggestions and the graph. The labels reflect the bundled
  snapshot. Unrated means the community's age rating was unavailable.
- Click **Relevance** or **Members** in the panel header to switch the order.
  Members puts the largest communities first. The choice applies across
  subreddits. Only the floating panel has a collapse button.
- Click Graph to explore up to three hops. Click a node to recenter or focus
  the canvas and use arrow keys and Enter. Zoom or select a node to see
  labels hidden in dense areas. Ctrl-click or middle-click to open Reddit.
  The orange node is the current community. Other nodes grow with member
  count on a logarithmic scale. Color shows hop distance. Stronger links
  are thicker and pull nodes closer together. This snapshot
  uses the better of the two recommendation ranks to estimate strength.

## Permissions

- `storage` saves the extension settings on this device.
- Runs on `https://*.reddit.com/*` only. No other sites, no tabs or history
  access, and no network requests: all data ships with the extension.

## Icons

`scripts/make-icons.sh` renders `icons/` (needs rsvg-convert).

## Release

`scripts/build.sh` writes `dist/similar-subreddits-<version>-{firefox,chrome}.zip`.
`manifest.json` works in both browsers; each zip drops the background key
the other browser's store warns about. Store screenshots (1280×800) are in
`store/screenshots/`.

## Updating the data

```sh
pipeline/run.sh RC_YYYY-MM.zst -- --scores
node scripts/import-data.js pipeline/out community-metadata.json --through YYYY-MM
```

Replace `YYYY-MM` with the last month of comments. Omit the metadata file
to reuse the bundled counts and ratings. With `--scores`, the graph uses
weighted cosine similarity directly. Older outputs without a `scores/`
directory still work.

## License

MIT
