// The Top-down view's painted ground, worked out off the page: a tile's picture takes a millisecond or two of
// arithmetic, and a map has thousands (topdown-ground-client.ts starts a few of these and shares the tiles out).
import { groundPixels, type Pixels } from './topdown-ground';

/** To the worker: a file's pixels, once, before the first tile that needs it; or a tile to work out. */
export type GroundRequest = { art: string; pixels: Pixels } | { id: number; tile: string };
/** From the worker: a tile's pixels, or null when working it out failed. */
export interface GroundReply {
  id: number;
  data: Uint8ClampedArray | null;
}

const art = new Map<string, Pixels>();
self.onmessage = (e: MessageEvent<GroundRequest>) => {
  const m = e.data;
  if ('art' in m) {
    art.set(m.art, m.pixels);
    return;
  }
  let data: Uint8ClampedArray | null = null;
  try {
    data = groundPixels(m.tile, (n) => art.get(n)!);
  } catch {
    data = null;
  }
  const reply: GroundReply = { id: m.id, data };
  (self as unknown as Worker).postMessage(reply, data ? [data.buffer] : []);
};
