// The Top-down view's rivers (prototype, with the painted ground of topdown-terrain.ts): one channel per river, drawn
// over the ground and under the trees.
//
// A river runs through a point near the middle of each of its tiles and crosses a tile's side near that side's middle,
// so it reads at a glance which tiles it is on; a small zigzag keeps it from being a canal. It widens with the tiles
// upstream of it, flares where it meets the sea, and simply stops at its source. Its water is a painted strip
// (ui/topdown/river-strip.webp) run along the channel, and the land beside it is a little darker.
//
// Which way a river flows, and so how wide it is, comes from the whole map, so the rivers are worked out once for a
// map (riverNet). A tile's picture is drawn from the stretches of its own tile and the eight round it.
import { T } from './projection';
import { noise, rnd, smooth } from './topdown-noise';
import { image, pixels } from './topdown-terrain';

/** The prefix of a river picture's name: `tdr:<x>:<y>:<what the rivers near it are, in short>`. */
export const RIVER = 'tdr:';

/** How wide rivers are, against the prototype's first try. */
const WIDE = 1.4;
/** A slow drift of the whole channel, and its zigzag: how far (tiles), and how long a swing is (tiles). */
const DRIFT = 0.05;
const SWING = 0.06;
const WAVE = 0.85;
/** How far from the water's edge the drawing reaches, in pixels: the greener land beside it. */
const REACH = T * 0.3;
const DIRS: [number, number][] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

type Point = [number, number];
/** A stretch of channel from `from` to `to`, bending toward `via` (tiles), with its half widths and how far up the river. */
interface Stretch {
  from: Point;
  via: Point;
  to: Point;
  widths: [number, number, number];
  far: [number, number];
}
export interface RiverNet {
  w: number;
  h: number;
  /** The stretches of each river tile, by its index. */
  stretches: Map<number, Stretch[]>;
  /** Where each river meets the sea or a lake, by its last tile's index. */
  mouths: Map<number, Point>;
  /** What stands for the rivers near each tile that has any within a tile of it, by its index. */
  near: Map<number, string>;
  /** Whether a tile is water. */
  water(x: number, y: number): boolean;
  /** The last tiles of the rivers that end in a lake. */
  lakeMouths: Set<number>;
}

let net: RiverNet | null = null;
const fields = new Map<string, Float32Array>();

/**
 * Work out the map's rivers. `rivers` is [x, y, magnitude, style] per river tile, the style's digits the river's size
 * on the tile's N, E, S and W sides; `codes` is every tile's code (topdown-terrain.ts groundCodes).
 */
export function riverNet(
  w: number,
  h: number,
  codes: string,
  rivers: readonly (readonly [number, number, number, string, ...unknown[]])[],
): RiverNet {
  const index = (x: number, y: number) => y * w + x;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  const water = (x: number, y: number) => 'osl'.includes(codes[index(x, y)]);
  const pos = new Map<number, Point>();
  const adj = new Map<number, number[]>();
  const major = new Map<number, boolean>();
  const styles = new Map<number, string>();
  const mouth = new Map<number, Point>();
  const lakeMouth = new Set<number>();
  for (const [x, y, magnitude, style] of rivers) {
    // A river does not run through water: where the map has one on a lake, the rivers beside it end in the lake.
    if (water(x, y)) continue;
    const i = index(x, y);
    pos.set(i, [x + 0.5 + (rnd(x, y, 23) * 2 - 1) * 0.1, y + 0.5 + (rnd(x, y, 24) * 2 - 1) * 0.1]);
    adj.set(i, []);
    major.set(i, magnitude >= 2);
    styles.set(i, style);
  }
  /** Where a river runs off its tile with no river tile or water to run to: an unexplored tile's side. */
  const loose = new Map<number, Point>();
  for (const [i, style] of styles) {
    const [x, y] = [i % w, Math.floor(i / w)];
    DIRS.forEach(([dx, dy], b) => {
      const [nx, ny] = [x + dx, y + dy];
      if (!(Number(style[b] ?? 0) > 0) || !inside(nx, ny)) return;
      const n = index(nx, ny);
      if (adj.has(n)) {
        if (!adj.get(i)!.includes(n)) {
          adj.get(i)!.push(n);
          adj.get(n)!.push(i);
        }
      } else if (water(nx, ny) && !mouth.has(i)) {
        // A lake with no sea beside it is not the sea: the river does not flare into it.
        const inland = codes[n] === 'l';
        if (inland) lakeMouth.add(i);
        // Far enough out to reach the water: a lake's shore is a little inside its tile.
        const out = inland ? 0.72 : 0.66;
        mouth.set(i, [x + 0.5 + out * dx, y + 0.5 + out * dy]);
        pos.set(i, [x + 0.5 + 0.1 * dx, y + 0.5 + 0.1 * dy]);
      } else if (codes[n] === '?' && !loose.has(i)) loose.set(i, [x + 0.5 + 0.5 * dx, y + 0.5 + 0.5 * dy]);
    });
  }
  // Which way is downstream: walk up from the mouths, then, for a river with none, from one of its ends.
  const parent = new Map<number, number | null>();
  const order: number[] = [];
  const walk = (start: number) => {
    const queue = [start];
    parent.set(start, null);
    for (let q = 0; q < queue.length; q++) {
      const a = queue[q];
      order.push(a);
      for (const n of adj.get(a)!)
        if (!parent.has(n)) {
          parent.set(n, a);
          queue.push(n);
        }
    }
  };
  for (const a of mouth.keys()) if (!parent.has(a)) walk(a);
  const rest = [...adj.keys()].sort((a, b) => {
    const key = (i: number) => (loose.has(i) ? 0 : adj.get(i)!.length !== 1 ? 2 : 1) * 2 + (major.get(i) ? 0 : 1);
    return key(a) - key(b) || a - b;
  });
  for (const a of rest) if (!parent.has(a)) walk(a);
  const acc = new Map<number, number>();
  for (const a of order) acc.set(a, 1);
  for (let k = order.length - 1; k >= 0; k--) {
    const p = parent.get(order[k]);
    if (p != null) acc.set(p, acc.get(p)! + acc.get(order[k])!);
  }
  const half = (a: number) => {
    const wide = (0.028 + 0.008 * Math.sqrt(acc.get(a)!)) * WIDE;
    return Math.min(0.075 * WIDE, major.get(a) ? Math.max(wide, 0.055 * WIDE) : wide);
  };
  const far = new Map<number, number>();
  for (const a of order) {
    const p = parent.get(a);
    far.set(
      a,
      p == null ? 0 : far.get(p)! + Math.hypot(pos.get(a)![0] - pos.get(p)![0], pos.get(a)![1] - pos.get(p)![1]),
    );
  }
  const mid = (p: Point, q: Point): Point => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const stretches = new Map<number, Stretch[]>();
  for (const a of order) {
    const [here, down, ha, sa] = [pos.get(a)!, parent.get(a), half(a), far.get(a)!];
    // What runs into this tile: the tiles upstream of it, and any other river tile beside it that it is joined to
    // (two rivers that meet, each with a mouth of its own).
    const ups = adj.get(a)!.filter((n) => parent.get(n) === a || (n !== down && parent.get(a) !== n));
    let end: Point, hend: number, send: number;
    if (mouth.has(a)) [end, hend, send] = [mouth.get(a)!, ha * (lakeMouth.has(a) ? 1.1 : 2.2), sa - 0.6];
    else if (down != null)
      [end, hend, send] = [mid(here, pos.get(down)!), (ha + half(down)) / 2, (sa + far.get(down)!) / 2];
    else if (loose.has(a)) [end, hend, send] = [loose.get(a)!, ha, sa - 0.5];
    else [end, hend, send] = [here, ha * 0.6, sa];
    const list: Stretch[] = [];
    const [x, y] = [a % w, Math.floor(a / w)];
    // A tile that runs out into water and is joined to a river running on elsewhere: its water goes both ways.
    if (mouth.has(a) && down != null) {
      const hd = (ha + half(down)) / 2;
      list.push({
        from: mid(here, pos.get(down)!),
        via: here,
        to: end,
        widths: [hd, Math.max(hd, ha * 0.9), hend],
        far: [(sa + far.get(down)!) / 2, send],
      });
    }
    if (ups.length === 0 && loose.has(a) && down != null) {
      // The river comes in over the side of a tile not yet explored.
      list.push({ from: loose.get(a)!, via: here, to: end, widths: [ha, ha, hend], far: [sa + 0.5, send] });
    } else if (ups.length === 0 && !(mouth.has(a) && down != null)) {
      // A source simply stops, a little narrower, with a slight bend: no spike and no pool.
      const m = mid(here, end);
      const k = (0.1 + 0.1 * rnd(x, y, 25)) * (rnd(x, y, 26) < 0.5 ? -1 : 1);
      const bent: Point = [m[0] + k * (end[1] - here[1]), m[1] - k * (end[0] - here[0])];
      list.push({ from: here, via: bent, to: end, widths: [ha * 0.8, ha * 0.8, hend], far: [sa, send] });
    }
    for (const n of ups) {
      const hn = (ha + half(n)) / 2;
      list.push({
        from: mid(here, pos.get(n)!),
        via: here,
        to: end,
        widths: [hn, Math.max(hn, ha * 0.9), hend],
        far: [(sa + far.get(n)!) / 2, send],
      });
    }
    stretches.set(a, list);
  }
  // What a tile's picture is drawn from, in short, so that it is drawn again when the rivers near it change.
  const brief = new Map<number, string>();
  for (const a of order)
    brief.set(a, `${styles.get(a)}.${acc.get(a)}.${Math.round(far.get(a)! * 50)}.${mouth.has(a) ? 1 : 0}`);
  const near = new Map<number, string>();
  for (const a of order) {
    const [x, y] = [a % w, Math.floor(a / w)];
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        if (inside(x + dx, y + dy) && !near.has(index(x + dx, y + dy))) near.set(index(x + dx, y + dy), '');
  }
  for (const i of near.keys()) {
    const [x, y] = [i % w, Math.floor(i / w)];
    let all = '';
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        all += inside(x + dx, y + dy) ? `${brief.get(index(x + dx, y + dy)) ?? ''}|` : '|';
    let s = 0;
    for (let k = 0; k < all.length; k++) s = (Math.imul(s, 31) + all.charCodeAt(k)) | 0;
    near.set(i, (s >>> 0).toString(36));
  }
  if (fields.size > 4000) fields.clear();
  net = { w, h, stretches, mouths: mouth, near, water, lakeMouths: lakeMouth };
  return net;
}

/** The name of a tile's river picture, null when no river is within a tile of it. */
export function riverSrc(n: RiverNet, x: number, y: number): string | null {
  const sig = n.near.get(y * n.w + x);
  return sig === undefined ? null : `${RIVER}${x}:${y}:${sig}`;
}

interface Field {
  /** Pixels from the water's edge, below 0 in the water; 1000 where no river is near. */
  dist: Float32Array;
  /** Pixels along the river, from its mouth. */
  along: Float32Array;
  /** -1 and 1 at the water's two edges, 0 midstream. */
  across: Float32Array;
  /** Half the channel's width, in pixels. */
  width: Float32Array;
}

/** The rivers over one tile, pixel by pixel. */
function field(n: RiverNet, x: number, y: number): Field {
  const f: Field = {
    dist: new Float32Array(T * T).fill(1000),
    along: new Float32Array(T * T),
    across: new Float32Array(T * T),
    width: new Float32Array(T * T),
  };
  const [ox, oy] = [x * T, y * T];
  const stamp = (px: number, py: number, hw: number, s: number, tx: number, ty: number) => {
    const r = hw + REACH;
    const [xa, xb] = [Math.max(0, Math.floor(px - r - ox)), Math.min(T - 1, Math.ceil(px + r - ox))];
    const [ya, yb] = [Math.max(0, Math.floor(py - r - oy)), Math.min(T - 1, Math.ceil(py + r - oy))];
    for (let qy = ya; qy <= yb; qy++)
      for (let qx = xa; qx <= xb; qx++) {
        const [dx, dy] = [qx + ox - px, qy + oy - py];
        const d = Math.hypot(dx, dy);
        const i = qy * T + qx;
        if (d - hw >= f.dist[i]) continue;
        f.dist[i] = d - hw;
        f.along[i] = s;
        f.width[i] = hw;
        // Inside the water the strip is squeezed to the channel's width.
        f.across[i] = Math.sign(dx * ty - dy * tx) * (d < hw ? d / hw : 1 + (d - hw) / (T * 0.075));
      }
  };
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      if (x + dx < 0 || y + dy < 0 || x + dx >= n.w || y + dy >= n.h) continue;
      for (const st of n.stretches.get((y + dy) * n.w + x + dx) ?? []) {
        const [ax, ay, cx, cy, bx, by] = [...st.from, ...st.via, ...st.to].map((v) => v * T);
        const steps = Math.ceil((Math.hypot(cx - ax, cy - ay) + Math.hypot(bx - cx, by - cy)) / 2) + 1;
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          const u = 1 - t;
          const [tx, ty] = [2 * u * (cx - ax) + 2 * t * (bx - cx), 2 * u * (cy - ay) + 2 * t * (by - cy)];
          const len = Math.max(1e-6, Math.hypot(tx, ty));
          const [qx, qy] = [u * u * ax + 2 * u * t * cx + t * t * bx, u * u * ay + 2 * u * t * cy + t * t * by];
          const s = st.far[0] + (st.far[1] - st.far[0]) * t;
          const wide = u * u * st.widths[0] + 2 * u * t * st.widths[1] + t * t * st.widths[2];
          // Side to side as it goes; how far, and how long each swing is, change along the way. A wide river swings
          // further, or it would look straight.
          const [fx, fy] = [qx / T, qy / T];
          const strong = Math.min(1.5, Math.max(0.75, 1 + 0.8 * noise(fx / 1.6, fy / 1.6, 101)));
          const swing =
            SWING *
            T *
            strong *
            Math.max(1, wide / 0.06) *
            Math.sin(
              (2 * Math.PI * s) / WAVE +
                1.9 * Math.sin((2 * Math.PI * s) / (WAVE * 2.7)) +
                0.8 * Math.sin((2 * Math.PI * s) / (WAVE * 1.37)),
            );
          const driftX = T * DRIFT * (noise(fx / 1.4, fy / 1.4, 94) + 0.35 * noise(fx / 3.3, fy / 3.3, 95));
          const driftY = T * DRIFT * (noise(fx / 1.4, fy / 1.4, 96) + 0.35 * noise(fx / 3.3, fy / 3.3, 97));
          stamp(qx - (ty / len) * swing + driftX, qy + (tx / len) * swing + driftY, wide * T, s * T, tx, ty);
        }
      }
    }
  return f;
}

const keyOf = (n: RiverNet, x: number, y: number) => `${x}:${y}:${n.near.get(y * n.w + x)}`;
/** How far a point (tiles) is from a river's water, in tiles: below 0 in the water, large where no river is near. */
export function riverDistance(fx: number, fy: number): number {
  if (!net) return 1000;
  const [x, y] = [Math.floor(fx), Math.floor(fy)];
  if (x < 0 || y < 0 || x >= net.w || y >= net.h || !net.near.has(y * net.w + x)) return 1000;
  const key = keyOf(net, x, y);
  let dist = fields.get(key);
  if (!dist) fields.set(key, (dist = field(net, x, y).dist));
  return dist[Math.min(T - 1, Math.floor((fy - y) * T)) * T + Math.min(T - 1, Math.floor((fx - x) * T))] / T;
}

let strip: { data: Uint8ClampedArray; w: number } | null = null;
/** Strip pixels to a picture pixel: the strip's water is 20 pixels across. */
const STRIP = 10 / (T * 0.075);
/** The land beside a river is a little darker, in its own colour: a green bank would hide which ground it is. */
const LUSH = [58, 62, 30];

/** The picture a river tile's name stands for, T by T: the water, and the greener land beside it. */
export async function drawRiver(name: string): Promise<HTMLCanvasElement> {
  const [xs, ys] = name.slice(RIVER.length).split(':');
  const [x, y] = [Number(xs), Number(ys)];
  const canvas = Object.assign(document.createElement('canvas'), { width: T, height: T });
  // An overlay on the ground: the map's atlas lets it reach a pixel farther than the ground where tiles overlap.
  canvas.dataset.over = '1';
  const n = net;
  if (!n) return canvas;
  if (!strip) {
    const img = await image('river-strip');
    const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const cg = c.getContext('2d', { willReadFrequently: true })!;
    cg.drawImage(img, 0, 0);
    strip = { data: cg.getImageData(0, 0, img.width, img.height).data, w: img.width };
  }
  const f = field(n, x, y);
  fields.set(keyOf(n, x, y), f.dist);
  // Where the rivers near here meet the sea: the sea comes a little way up the channel, so the river opens into it.
  const mouths: [number, number][] = [];
  let intoLake = false;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const m = x + dx >= 0 && x + dx < n.w ? n.mouths.get((y + dy) * n.w + x + dx) : undefined;
      if (m) mouths.push([m[0] * T, m[1] * T]);
      if (m && n.lakeMouths.has((y + dy) * n.w + x + dx)) intoLake = true;
    }
  // At its mouth a river's water turns to the water it runs into.
  const clear = mouths.length ? await pixels(intoLake ? 'tex-freshwater' : 'tex-shallows') : null;
  const SEA = clear?.w ?? 1;
  const g = canvas.getContext('2d')!;
  const out = g.createImageData(T, T);
  const o = out.data;
  for (let py = 0; py < T; py++)
    for (let px = 0; px < T; px++) {
      const i = py * T + px;
      const dist = f.dist[i];
      if (dist >= REACH - 2) continue;
      const [wx, wy] = [x + (px + 0.5) / T, y + (py + 0.5) / T];
      const across = f.across[i];
      // The ground's own grass overlaps the water's edge unevenly: no bank is drawn.
      const edge = Math.abs(across) + 0.22 * noise(wx / 0.07, wy / 0.07, 99) + 0.12 * noise(wx / 0.2, wy / 0.2, 100);
      const water = smooth(1.02, 0.8, edge);
      let salt = 0;
      for (const [mx, my] of mouths)
        salt = Math.max(
          salt,
          smooth(T * (intoLake ? 0.26 : 0.75), T * (intoLake ? 0.1 : 0.3), Math.hypot(wx * T - mx, wy * T - my)),
        );
      // Only land is greener beside a river: less and less toward a tile of water.
      const [lu, lv] = [wx - 0.5, wy - 0.5];
      const [lx, ly] = [Math.floor(lu), Math.floor(lv)];
      const dry = (ax: number, ay: number) => (ax < 0 || ay < 0 || ax >= n.w || ay >= n.h || n.water(ax, ay) ? 0 : 1);
      const land =
        (dry(lx, ly) * (1 - lu + lx) + dry(lx + 1, ly) * (lu - lx)) * (1 - lv + ly) +
        (dry(lx, ly + 1) * (1 - lu + lx) + dry(lx + 1, ly + 1) * (lu - lx)) * (lv - ly);
      const lush =
        0.22 * smooth(0.5, 0.95, land) * smooth(T * 0.34, T * 0.02, dist + T * 0.1 * noise(wx / 1.1, wy / 1.1, 93));
      // The calm stretch where the channel is narrow, the deep one where it is wide.
      const deep = smooth(0.05, 0.07, f.width[i] / T);
      const sx = ((Math.floor(f.along[i] * STRIP) % strip.w) + strip.w) % strip.w;
      const row = Math.round(Math.max(-9, Math.min(9, across * 10)));
      const [a, b] = [((12 + row) * strip.w + sx) * 4, ((36 + row) * strip.w + sx) * 4];
      // The water over the greener land, as one colour and how much of it covers the ground.
      const cover = water + lush * (1 - water);
      const seaAt = ((((y * T + py) % SEA) + SEA) % SEA) * SEA * 4 + ((((x * T + px) % SEA) + SEA) % SEA) * 4;
      for (let k = 0; k < 3; k++) {
        const fresh = strip.data[a + k] * (1 - deep) + strip.data[b + k] * deep;
        const w = clear ? fresh * (1 - salt) + clear.d[seaAt + k] * salt : fresh;
        o[i * 4 + k] = cover > 0 ? (w * water + LUSH[k] * lush * (1 - water)) / cover : 0;
      }
      // Into a lake the river fades out at the shore: the lake's own water takes over, with no stroke lying on it.
      o[i * 4 + 3] = 255 * cover * (intoLake ? 1 - salt : 1);
    }
  g.putImageData(out, 0, 0);
  return canvas;
}
