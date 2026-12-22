# Top-down surf

Baseline: built 3f33ced4, Chromium, America. Pictures are local in `.cache/`.

| Tile | Zoom | Before |
| --- | --- | --- |
| 48,41 | 2 | before-coast.png and before-coast-1.png through before-coast-7.png, 800 ms apart |
| 28,18 | 1.5 | before28.png |
| 18,5 | 1 | before18.png |
| 22,22 | 0.5 | before22.png |

`just browser topdown-time --browsers chromium --map america --at 48,41 --wheel -2 --profile --pan --out before48.png` measures the whole view. The shot comes **after** the drag. Before: 300 idle animation frames in five seconds, 1310 ms main thread busy. Drag median 16.7 ms, p95 33.4 ms, 17 draws/frame, 265 uploads during the drag.

Plan: check corner rounding through `surfField` in `ui/src/topdown-surf.test.ts`, then change the distance and wave profile in `ui/src/topdown-surf.ts`. Check the motion separately in built frames and repeat the drag.
