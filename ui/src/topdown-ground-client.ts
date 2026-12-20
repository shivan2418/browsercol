// The page's side of the painted ground's workers (topdown-ground.worker.ts): a few workers share the tiles out, each
// sent a file's pixels once, before the first tile that needs it. Where the browser starts no worker, or one fails,
// the page works the tiles out itself, one at a time with pauses, so it stays alive meanwhile.
import { groundPixels, type Pixels } from './topdown-ground';
import type { GroundReply, GroundRequest } from './topdown-ground.worker';

export interface GroundWorkers {
  /** A tile's pixels (groundPixels), from the files it is made from. */
  draw(tile: string, files: string[]): Promise<Uint8ClampedArray>;
}

const spawnWorker = () => new Worker(new URL('./topdown-ground.worker.ts', import.meta.url), { type: 'module' });

/** Let the page have a turn. A message comes back at once; a timer of no time would wait four milliseconds. */
const pause = (): Promise<void> =>
  new Promise((ok) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => ok();
    channel.port2.postMessage(0);
  });

export function groundWorkers(
  pixels: (name: string) => Promise<Pixels>,
  spawn: () => Worker = spawnWorker,
  count = Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)),
): GroundWorkers {
  interface Hand {
    worker: Worker;
    busy: number;
    has: Set<string>;
  }
  const hands: Hand[] = [];
  const waiting = new Map<number, { ok: (d: Uint8ClampedArray | null) => void; hand: Hand }>();
  let failed = false;
  let next = 0;
  const fail = (hand: Hand) => {
    failed = true;
    for (const [id, w] of waiting)
      if (w.hand === hand) {
        waiting.delete(id);
        w.ok(null);
      }
  };
  const start = () => {
    try {
      for (let i = 0; i < count; i++) {
        const hand: Hand = { worker: spawn(), busy: 0, has: new Set() };
        hand.worker.onmessage = (e: MessageEvent<GroundReply>) => {
          const w = waiting.get(e.data.id);
          waiting.delete(e.data.id);
          hand.busy--;
          w?.ok(e.data.data);
        };
        hand.worker.onerror = () => fail(hand);
        hands.push(hand);
      }
    } catch {
      failed = true;
    }
  };

  // On the page: one tile at a time, and a pause between them when they have taken a while.
  let queue: Promise<unknown> = Promise.resolve();
  let breathed = 0;
  const onPage = (tile: string, got: Map<string, Pixels>): Promise<Uint8ClampedArray> => {
    const turn = queue.then(async () => {
      if (performance.now() - breathed > 12) {
        await pause();
        breathed = performance.now();
      }
      return groundPixels(tile, (n) => got.get(n)!);
    });
    queue = turn.catch(() => undefined);
    return turn;
  };

  return {
    async draw(tile, files) {
      const got = new Map<string, Pixels>();
      await Promise.all(files.map(async (f) => got.set(f, await pixels(f))));
      if (!failed && hands.length === 0) start();
      if (failed || hands.length === 0) return onPage(tile, got);
      const hand = hands.reduce((a, b) => (b.busy < a.busy ? b : a));
      for (const f of files)
        if (!hand.has.has(f)) {
          hand.has.add(f);
          hand.worker.postMessage({ art: f, pixels: got.get(f)! } satisfies GroundRequest);
        }
      const id = next++;
      hand.busy++;
      const data = await new Promise<Uint8ClampedArray | null>((ok) => {
        waiting.set(id, { ok, hand });
        hand.worker.postMessage({ id, tile } satisfies GroundRequest);
      });
      return data ?? onPage(tile, got);
    },
  };
}
