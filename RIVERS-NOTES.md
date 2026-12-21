# Top-down rivers

Start with `.cache/river.png` and `.cache/river-iso.png`, both at 12,13 on America. FreeCol+ has a dark water core and broken, pebbly edges. Its masks and the pebbles under the moving water give it detail even on a narrow bend. I used the contrast but left the surrounding soil visible. A strip of grass would make desert and prairie look alike.

## How it works

* `ui/src/topdown-rivers.ts` keeps the earlier run's tapered sources, narrower width cap and shared trunk. The banks follow a small displacement in map coordinates so different arms agree where they meet. At a split, both outlets now start at the incoming curve's endpoint. The control point alone didn't guarantee contact.
* `riverAtlas` packs a 65 by 65 grid for each river tile and the water tiles at mouths. The last sample on one quad matches the first on the next. Red is signed distance to the bank. Green and blue store cosine and sine of distance upstream so filtering across a full turn doesn't reverse the current. Alpha fades each outlet independently. The sea gets a wider, longer outlet than a lake.
* `ui/src/topdown-current.ts` draws those quads as one indexed Pixi mesh using `ShaderSurface`. A crest travels about 6.5 map pixels per second in the network's distance units. Light varies across the crest. A pale inner shelf meets a translucent dark edge. The shader reads one texture and animation changes only `uTime`.
* `tileset.ts` passes the network with the static scene. `map.ts` keeps the canvas pictures for panels and fallback, including missing WebGL/high precision, oversized fields and failed shader checks. It moves painted ground to layer 8 below the mesh only when installation succeeds. Trees, roads, resources and units stay above. The smaller animated atlas ran out of room in my first attempt. Layer 8 shares the full static atlas. `map-tilemap.ts` repeats square edge pixels even at integer zoom to fix dark lines at 2x.

## Checks

`just test-engine`, `./dev.sh -C ui pnpm exec vp check --fix`, the four requested test files, the full UI suite (1,380 tests), `just build`, and `just browser smoke`, `play` and `tileset` passed. `topdown.test.ts` covers a four-way join, a split with two outlets, the texture size limit and byte equality across a crossing.

I inspected built-game Chromium shots in `.cache/` using `just browser topdown-time --browsers chromium --map america --at 12,13 --out river.png` with the following variations. These are local captures, not tracked assets.

| Zoom | Location | Files and observations |
| --- | --- | --- |
| 0.25 | 39,52 | `quarter.png`, trunk visible but small forest streams are hard to follow |
| 0.5 | 39,40 | `half.png`, compact Amazon joins under trees |
| 0.75 | 60,40 and 42,59 | `delta.png`, `lakes.png`, coast and lake checks during tuning |
| 1 | 12,13 and 42,59 | `river.png`, `river-iso.png` with `--iso`, `fresh.png` for final lake fade |
| 1.5 | 45,62 and 48,39 | `lake.png`, `coast.png` during tuning, `mouth.png` for final outlets |
| 2 | 12,13 | `earlier.png` and `double.png` about a second apart show moving highlights. `zoom2.png` after the ground padding fix shows the grid gone. |

I didn't see breaks at river tile boundaries in these views. I didn't repeat the entire zoom sweep after the last mouth adjustment.

## Cost and remaining problems

Before the last shore and padding changes, I temporarily instrumented the game's WebGL2 context in the screenshot script at 2x. Over 24 stationary animation callbacks, `drawElements` with `uChannel` ran 12 times, once every other callback, never twice. I read `uTime` advancing from 21.319 to 21.685 seconds. There were zero `texImage2D` or `texSubImage2D` calls. I removed the probe. At 12,13 with `--pan --out pan.png`, 791 frame intervals took 20.5 seconds, median 16.7 ms, p95 66.7 ms, worst 99.9 ms, 137 above 50 ms. That's whole-game frame timing, not GPU time. The long tail is poor. I didn't measure a baseline or test the actual netbook.

The delta still has a square elbow and a sharp colour change at the bright beach. The fade follows the curve, not the exact painted coastline. At 2x some highlights look evenly spaced and the banks can look outlined. I'd sample the terrain's shore mask next and vary crest spacing over longer distances. I'd also profile exploration on slow hardware: a changed network rebuilds the whole packed field on the main thread. The field is capped at 4096 per side or the device limit. I didn't force shader failure, test context loss, or check every cyclic network, zoom and device pixel ratio combination.
