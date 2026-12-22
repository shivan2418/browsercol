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
