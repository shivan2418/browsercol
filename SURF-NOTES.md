# Top-down surf

Baseline: built 3f33ced4, Chromium, America. Pictures are local in `.cache/`.

| Tile | Zoom | Before | After |
| --- | --- | --- | --- |
| 48,41 | 2 | before-coast.png | after-coast.png |
| 28,18 | 1.5 | before28.png | after28w-1.png |
| 18,5 | 1 | before18.png | after18w0.png |
| 22,22 | 0.5 | before22.png | after22w2.png |

Both coast runs have seven more frames, `-1.png` through `-7.png`, taken with `--frames 7 --every 800`. Compare `before-sheet.png` and `after-sheet.png` left to right. The new crest reaches the point in frames 2 to 4. Its foam thins out instead of suddenly switching pattern. The shader now changes wave number only where the foam is transparent. A ripple widens into a wash near the beach, with a weaker grey wash in the cold. Waves arrive every 7.5 seconds. The raw distance keeps the wash off the land tiles.

`just browser topdown-time --browsers chromium --map america --at 48,41 --wheel -2 --profile --pan --out before48.png` measures the whole view. The shot comes **after** the drag. Before: 300 idle animation frames in five seconds, 1310 ms main thread busy. Drag median 16.7 ms, p95 33.4 ms, 17 draws/frame, 265 uploads during the drag.

`before-sheet.png` enlarges the point just east of the river. The foam cuts off sharply and leaves a wedge of blue at the tip. In `ui/src/topdown-surf.ts`, I filtered the signed distance across the whole map once, with a spread of about ten pixels. That pulls the waterline in at points and pushes it out into bays. `ui/src/topdown-surf.test.ts` checks both directions. This approximates the painted curve without reading back the art.

## Checks and limits

Repeating the profile with `--out after48.png` gave 298 idle frames and 1280 ms busy. Drag median and p95 were again 16.7 and 33.4 ms, with 17 draws/frame and 265 uploads. The map took 1.3 s to draw in both runs. One run each on a shared machine says little about small differences. These counts include the whole map. I didn't measure GPU time or isolate idle uploads. The surf still uses one mesh and the same size texture. Only the time uniform changes on the existing 125 ms coastal tick.

I also looked at `after48w1.png` at 0.75 and `after22w3.png` at 0.25. I saw no surf seams at the six sampled zooms. The river still crosses the sand at 48,41. The staircase is obvious at 0.75. At 0.25 I can hardly distinguish the wash from the painted shallows. At 2 the tip still has a little blue gap during the approach, and the foam sometimes looks like a soft glow. It doesn't track every bump in the sand.

`vp check --fix`, the 73 targeted tests, all 1,388 UI tests and `just build` passed. I checked one zoom per location before and after, plus the two extra zooms above. I didn't test a physical netbook, other browsers, WebGL failure or the off switch. Lake exclusion and layer order rely on the existing mesh selection and map code. I didn't run the Engine tests or general browser suite.
