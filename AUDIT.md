# Similar Subreddits 0.2.0 audit · 28 December 2026

Reviewed the working tree at `3fcd5ac`, including local edits. The sidebar and graph now use quieter 18+ markers. Filtering is unchanged.

The alternative `web-ext build` command included this report and a test file named `HANDOFF.md`. [The packaging config](web-ext-config.mjs#L2) now excludes root Markdown files. A second build confirmed that both disappeared. The store build already uses an explicit file list.

## Fix before the next build or data refresh

1. **Protect release files.** [The build](scripts/build.sh#L24) deletes all of `dist/`, including old releases, notes and the demo. A test file disappeared in an isolated build. Assemble each archive in a temporary directory, verify it, then replace only that archive.
2. **Reject empty or incomplete imports.** [The scorer](pipeline/similarity.js#L196) deletes its output directory. Empty input and `--shards 0` both exited successfully with zero lists. [The importer](scripts/import-data.js#L44) then accepts zero lists and replaces the bundled data. It also kept a link to a list emptied by exclusions in a small fixture. Validate positive numeric options, normalize keys before hashing, prune references to removed lists, and check a staged dataset before replacing the previous one.
3. **Isolate concurrent runs.** [The scorer](pipeline/similarity.js#L227) shares two fixed basket filenames across runs in the same work directory. A forced memory-limit error left `baskets.u32` behind. Use a private directory per run and clean it on failure as well as success.

## Fix before the next release

| What users see | Evidence and suggested change |
| --- | --- |
| Both switches vanish in Windows-style high contrast | Chromium forced-colors mode hides the thumb but leaves `appearance: none`. In [popup.html](popup.html#L36), match the specificity of `input[role=switch]` when restoring native appearance. Check both states with keyboard focus. |
| A temporary read error leaves the sidebar blank | Failing the first shard or metadata read produced one request and no results after 30 further checks. [The worker](background.js#L16) turns failure into empty data, which [the sidebar](content.js#L74) accepts as success. Return a distinct failure so the existing bounded retries run. Keep unknown ratings hidden by default. |
| The graph button leads to a blocked result | With defaults, 7,753 adult or unrated centers have visible recommendations but [cannot be graph centers](background.js#L68). Return center eligibility with sidebar results. Keep allowed suggestions and omit the unavailable action. |
| The graph says “No data found” when filtering removed everything | 711 non-adult centers have only filtered neighbors. Distinguish an empty filtered list from a missing key in [the response](background.js#L131) and [the message](graph.js#L380). Never show excluded names in the explanation. |
| “Below community info” lands in the wrong place | In fixtures, [placement](content.js#L125) picked the Search spacer on old Reddit and a divider above French stats. Prefer the actual title box or stats component before generic spacers and dividers. Add both layouts to the tests. |

## Next improvements

- **Make graph selection predictable.** At 320 × 480, seven of 75 three-hop r/linux nodes selected another node when clicked at their center. [Hit testing](graph.js#L139) takes the first match. Prefer the nearest center, add a fit control and test small screens. [Invalid searches](graph.js#L350) silently keep the previous graph. Show an inline error and accept pasted Reddit URLs.
- **Keep the stronger direction of a link.** [Edge deduplication](background.js#L108) keeps the first rank encountered. In the default two-hop r/linux graph, 47 of 161 links ranked higher in reverse. Six same-depth links were hidden at rest as a result. For example, r/linuxmemes ranked r/linuxmasterrace fourth and the reverse ranked first. Keep the better rank for each pair.
- **Explain the shortlist.** “Most members” reorders at most 20 already-related communities. A note such as “Suggested by shared commenters. Numbers show member counts.” explains why a small community can rank first.
- **Give missing ratings their own switch.** The current setting groups 28,163 adult communities with 368 missing ratings. Keep both off by default and identify the ratings as a snapshot.
- **Align the [README](README.md#L18) with the app.** The snapshot spans August–October 2026. Floating mode requires explicit selection. The middle position is below community info. Document member sorting, age filtering and the metadata file. Pass `--through YYYY-MM` when importing a new month so the popup keeps its date.

## What held up

- **Privacy and permissions.** The only manifest permission is storage. The content script matches HTTPS Reddit subdomains. Lookups use packaged files and settings stay local. The offline checks observed no unexpected web requests. Reddit and GitHub links open on user action. The panel is part of Reddit's page, so visible results and markers can reveal the preference to page scripts.
- **Data.** All 133,068 lists and 2,132,949 references passed checks for placement, names, duplicates, self-links, exclusions and missing targets. All 132,700 metadata records had valid shapes. Reimporting the local three-month output reproduced the bundled data byte for byte. The synthetic pipeline recovered all 450 topic communities and placed every top-ten result in its expected cluster. Six scores matched an independent calculation with one and four shards.
- **Speed.** On this machine, the median Chromium r/linux lookup took 46 ms with the worker's data caches cleared and 0.8 ms warm. A stopped worker restarted and returned 20 results. Three-hop worker responses took about 41 ms. The eight-shard limit applies to lists. The worker also parses the 3.77 MB metadata file. Measure browser heap before changing the format.
- **Verification.** All four Node tests, the Chromium sidebar and graph tests and 84 graph data checks passed. Both isolated archives matched their sources across 271 files each and passed CRC checks. Firefox's add-on linter reported zero errors, warnings or notices.

## Limits

Chromium 159 exercised the unpacked Chrome archive on intercepted pages, including sorting, placement, navigation, filtering, keyboard and pointer input. Firefox 162 installed the test ZIP, expanded the sidebar, opened the graph tab and hid flagged entries by default. A separate disposable copy preset the opt-in to check the Firefox marker. The Firefox driver restricted inspection of the popup and graph pages.

Live signed-out Reddit returned a challenge on www and a login block on old Reddit. Current live placement and the accuracy of individual ratings were not verified. No release was published.
