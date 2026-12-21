// The Top-down view's rivers (prototype, with the painted ground of topdown-terrain.ts): one channel per river, drawn
// over the ground and under the trees.
//
// A river runs through a point near the middle of each of its tiles and crosses a tile's side near that side's middle,
// so it reads at a glance which tiles it is on. It widens with the tiles
// upstream of it, flares where it meets the sea, and tapers at its source. The fallback uses a painted strip
// (ui/topdown/river-strip.webp) run along the channel, and the land beside it is a little darker.
//
// Which way a river flows, and so how wide it is, comes from the whole map, so the rivers are worked out once for a
// map (riverNet). A tile's picture is drawn from the stretches of its own tile and the eight round it.
import { latestMap, warmthCodes } from './topdown-terrain';
import { T } from './projection';
import { noise, rnd, smooth } from './topdown-noise';
import { image, pixels } from './topdown-terrain';

/** The prefix of a river picture's name: `tdr:<x>:<y>:<what the rivers near it are, in short>`. */
export const RIVER = 'tdr:';

/** How far from the water's edge the drawing reaches, in pixels: the greener land beside it. */
const REACH = T * 0.3;
const TIDAL_TILES = 2;
/** How far up a river the water of the lake it runs into shows, in tiles. */
const LAKE_TILES = 1.3;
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
  /** Channel distance to salt water from either end, in tiles. */
  tide?: [number, number];
  /** Channel distance to the lake it runs into from either end, in tiles. */
  fresh?: [number, number];
}
export interface RiverNet {
  w: number;
  h: number;
  /** The stretches of each river tile, by its index. */
  stretches: Map<number, Stretch[]>;
  /** Where each river meets the sea or a lake, by its last tile's index. */
  mouths: Map<number, Point[]>;
  /** What stands for the rivers near each tile that has any within a tile of it, by its index. */
  near: Map<number, string>;
  /** Whether a tile is water. */
  water(x: number, y: number): boolean;
  /** Outlet endpoints in lakes. */
  lakeMouths: Set<Point>;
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
  const mouth = new Map<number, Point[]>();
  const lakeMouth = new Set<Point>();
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
      } else if (water(nx, ny)) {
        // A lake with no sea beside it is not the sea: the river does not flare into it.
        const inland = codes[n] === 'l';
        // Far enough out to run on into the water and thin away there: a lake's shore is a little inside its tile.
        // Into the sea it runs on across the beach, which lies inside the sea's tile, to the water beyond it.
        const out = inland ? 0.7 : 0.76;
        const tip: Point = [x + 0.5 + out * dx, y + 0.5 + out * dy];
        if (inland) lakeMouth.add(tip);
        const tips = mouth.get(i) ?? [];
        tips.push(tip);
        mouth.set(i, tips);
        if (tips.length === 1) pos.set(i, [x + 0.5 + 0.1 * dx, y + 0.5 + 0.1 * dy]);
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
    const wide = 0.035 + 0.01 * Math.sqrt(acc.get(a)!);
    return Math.min(0.078, major.get(a) ? Math.max(wide, 0.062) : wide);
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
    const tips = mouth.get(a) ?? [];
    const lip = (tip: Point) => (lakeMouth.has(tip) ? ha : ha * 1.6);
    if (tips.length) [end, hend, send] = [tips[0], lip(tips[0]), sa - 0.6];
    else if (down != null)
      [end, hend, send] = [mid(here, pos.get(down)!), (ha + half(down)) / 2, (sa + far.get(down)!) / 2];
    else if (loose.has(a)) [end, hend, send] = [loose.get(a)!, ha, sa - 0.5];
    else [end, hend, send] = [here, ha * 0.6, sa];
    const list: Stretch[] = [];
    const [x, y] = [a % w, Math.floor(a / w)];
    // A tile that runs out into water and is joined to a river running on elsewhere: its water goes both ways.
    if (tips.length > 1 || (tips.length && down != null)) {
      if (down != null) {
        const hd = (ha + half(down)) / 2;
        const branch = mid(here, pos.get(down)!);
        if (ups.length === 0 && tips.length === 1) {
          // Nothing else runs into it: an arm of the river beside it, which bends through this tile and out.
          list.push({ from: branch, via: here, to: end, widths: [hd, ha, hend], far: [sa + 0.5, send] });
          stretches.set(a, list);
          continue;
        }
        list.push({
          from: here,
          via: mid(here, branch),
          to: branch,
          widths: [ha, (ha + hd) / 2, hd],
          far: [sa, (sa + far.get(down)!) / 2],
        });
      }
      // Carry the incoming bend partway into each outlet instead of drawing a T.
      for (const tip of tips) {
        const via = mid(here, tip);
        for (const n of ups) {
          const upstream = pos.get(n)!;
          via[0] += 0.17 * (here[0] - upstream[0]);
          via[1] += 0.17 * (here[1] - upstream[1]);
        }
        list.push({ from: here, via, to: tip, widths: [ha, ha, lip(tip)], far: [sa, send] });
      }
      // A control point need not lie on the curve. End each tributary at the actual fork.
      for (const n of ups) {
        const from = mid(here, pos.get(n)!);
        const hn = (ha + half(n)) / 2;
        list.push({
          from,
          via: mid(from, here),
          to: here,
          widths: [hn, (hn + ha) / 2, ha],
          far: [(sa + far.get(n)!) / 2, sa],
        });
      }
      stretches.set(a, list);
      continue;
    }
    if (ups.length === 0 && loose.has(a) && down != null) {
      // The river comes in over the side of a tile not yet explored.
      list.push({ from: loose.get(a)!, via: here, to: end, widths: [ha, ha, hend], far: [sa + 0.5, send] });
    } else if (ups.length === 0) {
      // Grow from a point, with a slight bend.
      const m = mid(here, end);
      const k = (0.1 + 0.1 * rnd(x, y, 25)) * (rnd(x, y, 26) < 0.5 ? -1 : 1);
      const bent: Point = [m[0] + k * (end[1] - here[1]), m[1] - k * (end[0] - here[0])];
      list.push({ from: here, via: bent, to: end, widths: [0, Math.min(ha, hend), hend], far: [sa, send] });
    }
    // Round the arms into a single trunk just past the centre. Running each curve all
    // the way to the next tile leaves a broad fan of water between them.
    const join = ups.length > 1 ? mid(here, mid(here, end)) : end;
    const sj = ups.length > 1 ? sa + (send - sa) / 4 : send;
    const hj = ups.length > 1 ? ha : hend;
    if (ups.length > 1)
      list.push({ from: join, via: mid(join, end), to: end, widths: [ha, ha, hend], far: [sj, send] });
    for (const n of ups) {
      const hn = (ha + half(n)) / 2;
      list.push({
        from: mid(here, pos.get(n)!),
        via: here,
        to: join,
        widths: [hn, ha, hj],
        far: [(sa + far.get(n)!) / 2, sj],
      });
    }
    stretches.set(a, list);
  }
  markTides(stretches, mouth, lakeMouth);
  // What a tile's picture is drawn from, in short, so that it is drawn again when the rivers near it change.
  const brief = new Map<number, string>();
  for (const a of order) brief.set(a, JSON.stringify(stretches.get(a)));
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

/** Walk back along joined stretches. A nearby river across a spit of land stays fresh. */
function markTides(stretches: Map<number, Stretch[]>, mouth: Map<number, Point[]>, lakeMouth: Set<Point>) {
  // Adjacent tiles compute their shared midpoint separately, so key by coordinates.
  const edges = new Map<string, Stretch[]>();
  for (const list of stretches.values())
    for (const st of list) {
      for (const p of [st.from, st.to]) {
        const key = p.join();
        const at = edges.get(key) ?? [];
        at.push(st);
        edges.set(key, at);
      }
    }
  // A walk from the mouths of one kind up the channels, as far as that water shows.
  const walk = (lakes: boolean, reach: number) => {
    const distance = new Map<string, number>();
    const visit = (p: Point, d: number) => {
      const key = p.join();
      // The sea's tint stops at a lake's mouth; a lake's own walk starts there.
      if ((lakeMouth.has(p) && d > 0) || d >= (distance.get(key) ?? reach)) return;
      distance.set(key, d);
      for (const st of edges.get(key) ?? []) {
        const other = st.from.join() === key ? st.to : st.from;
        visit(other, d + Math.hypot(other[0] - p[0], other[1] - p[1]));
      }
    };
    for (const tips of mouth.values()) for (const tip of tips) if (lakeMouth.has(tip) === lakes) visit(tip, 0);
    return distance;
  };
  const [salt, fresh] = [walk(false, TIDAL_TILES), walk(true, LAKE_TILES)];
  for (const list of stretches.values())
    for (const st of list) {
      const [from, to] = [st.from.join(), st.to.join()];
      const [a, b] = [salt.get(from), salt.get(to)];
      if (a !== undefined || b !== undefined) st.tide = [a ?? TIDAL_TILES, b ?? TIDAL_TILES];
      const [c, d] = [fresh.get(from), fresh.get(to)];
      if (c !== undefined || d !== undefined) st.fresh = [c ?? LAKE_TILES, d ?? LAKE_TILES];
    }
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
  opacity: Float32Array;
  /** How near the sea the river is here, 0 to 1: it grows lighter toward its mouth, and is the sea's colour there. */
  sea: Float32Array;
}

/** Spread the current past the lip, in the frame of the beach it cut. Fade
 * across it as well as along it so the painted water shows between streaks. */
function plume(f: Field, size: number, [x, y]: Point, [dx, dy]: Point, lipWidth: number, phaseOrigin: number) {
  for (let j = 1; j < T; j++)
    for (let i = 1; i < T; i++) {
      const along = (i - x) * dx + (j - y) * dy;
      if (along <= 0) continue;
      const side = (i - x) * dy - (j - y) * dx;
      const width = lipWidth + along * 0.68;
      const across = side / width;
      if (Math.abs(side) > width + 6 || along >= 42) continue;
      const p = j * size + i;
      const outward = smooth(0, 15, along);
      const streak = noise(across * 4, along / 18, 114);
      const fade = smooth(42, 0, along) * smooth(0, 12, Math.min(i, j, T - i, T - j));
      const alpha = fade * (1 - outward * smooth(0.12, 1, Math.abs(across))) * (1 - outward * (0.33 - 0.32 * streak));
      // A second arm can enter this same square. Keep its channel and the stronger current.
      if (f.dist[p] < 4 && f.dist[p] < Math.hypot(side, along) - lipWidth - 0.5 && f.opacity[p] > alpha) continue;
      f.dist[p] = Math.abs(side) - width;
      f.width[p] = width;
      f.along[p] = phaseOrigin - along * (1 + 0.22 * across * across);
      f.across[p] = across;
      f.opacity[p] = alpha;
      f.sea[p] = 1;
    }
}

/** The rivers over one tile, pixel by pixel. */
function field(n: RiverNet, x: number, y: number, size = T): Field {
  const f: Field = {
    dist: new Float32Array(size * size).fill(1000),
    along: new Float32Array(size * size),
    across: new Float32Array(size * size),
    width: new Float32Array(size * size),
    opacity: new Float32Array(size * size),
    sea: new Float32Array(size * size),
  };
  const [ox, oy] = [x * T, y * T];
  const stamp = (
    px: number,
    py: number,
    hw: number,
    s: number,
    tx: number,
    ty: number,
    opacity: number,
    sea: number,
  ) => {
    const r = hw + (size === T ? REACH : 8);
    const [xa, xb] = [Math.max(0, Math.floor(px - r - ox)), Math.min(size - 1, Math.ceil(px + r - ox))];
    const [ya, yb] = [Math.max(0, Math.floor(py - r - oy)), Math.min(size - 1, Math.ceil(py + r - oy))];
    for (let qy = ya; qy <= yb; qy++)
      for (let qx = xa; qx <= xb; qx++) {
        const [dx, dy] = [qx + ox - px, qy + oy - py];
        const d = Math.sqrt(dx * dx + dy * dy);
        const i = qy * size + qx;
        if (d - hw >= f.dist[i]) continue;
        f.dist[i] = d - hw;
        f.along[i] = s;
        f.width[i] = hw;
        f.opacity[i] = opacity;
        f.sea[i] = sea;
        // Inside the water the strip is squeezed to the channel's width.
        f.across[i] = Math.sign(dx * ty - dy * tx) * (d < hw ? d / hw : 1 + (d - hw) / (T * 0.075));
      }
  };
  const fans: (() => void)[] = [];
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      if (x + dx < 0 || y + dy < 0 || x + dx >= n.w || y + dy >= n.h) continue;
      const tile = (y + dy) * n.w + x + dx;
      for (const st of n.stretches.get(tile) ?? []) {
        const outlet = n.mouths.get(tile)?.includes(st.to);
        const lake = n.lakeMouths.has(st.to);
        const [ax, ay, cx, cy, bx, by] = [...st.from, ...st.via, ...st.to].map((v) => v * T);
        const steps =
          Math.ceil((Math.hypot(cx - ax, cy - ay) + Math.hypot(bx - cx, by - cy)) / (size === T ? 2 : 0.8)) + 1;
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          const u = 1 - t;
          const [tx, ty] = [2 * u * (cx - ax) + 2 * t * (bx - cx), 2 * u * (cy - ay) + 2 * t * (by - cy)];
          const [qx, qy] = [u * u * ax + 2 * u * t * cx + t * t * bx, u * u * ay + 2 * u * t * cy + t * t * by];
          const s = st.far[0] + (st.far[1] - st.far[0]) * t;
          const wide = u * u * st.widths[0] + 2 * u * t * st.widths[1] + t * t * st.widths[2];
          // Warp in map space so branches with different tangents still meet.
          const [fx, fy] = [qx / T, qy / T];
          const driftX = 5 * noise(fx / 0.52, fy / 0.52, 94) + 1.8 * noise(fx / 0.21, fy / 0.21, 95);
          const driftY = 5 * noise(fx / 0.52, fy / 0.52, 96) + 1.8 * noise(fx / 0.21, fy / 0.21, 97);
          const tide = st.tide ? u * st.tide[0] + t * st.tide[1] : TIDAL_TILES;
          // A lake arm can start at a tidal fork. Lose the tint before its shore.
          const salt = smooth(TIDAL_TILES, 0, tide) * (lake ? smooth(0.55, 0, t) : 1);
          // Toward a lake the river takes the lake's water the same way, and thins away out in it.
          const still = st.fresh ? smooth(LAKE_TILES, 0, u * st.fresh[0] + t * st.fresh[1]) : 0;
          const sea = Math.max(salt, still);
          const opacity = lake ? smooth(2, 12, Math.hypot(qx - bx, qy - by)) : 1;
          // It opens out toward the water it runs into, more so into a lake, which has no beach to cut.
          const hw = wide * T * (1 + 0.35 * sea * sea + 0.55 * still * still);
          stamp(qx + driftX, qy + driftY, hw, s * T, tx, ty, opacity, sea);
          if (outlet && !lake && k === steps && Math.floor(fx) === x && Math.floor(fy) === y)
            fans.push(() => plume(f, size, [qx + driftX - ox, qy + driftY - oy], [-dx, -dy], hw, s * T));
        }
      }
    }
  for (const draw of fans) draw();
  return f;
}

/**
 * The colour of a river's deep water by the ground it runs through, in the open and under forest. Never the lakes'
 * turquoise: a river is dark. Green-black in the jungle, brown-green in swamp and dry country, slate blue on
 * grass, steel blue in the snow, where it is the darkest thing on the white.
 */
const TONES: Record<string, [number[], number[]]> = {
  a: [
    [0.3, 0.3, 0.2],
    [0.26, 0.28, 0.18],
  ],
  b: [
    [0.1, 0.22, 0.36],
    [0.08, 0.2, 0.3],
  ],
  c: [
    [0.1, 0.27, 0.36],
    [0.07, 0.23, 0.27],
  ],
  d: [
    [0.11, 0.28, 0.36],
    [0.08, 0.23, 0.26],
  ],
  e: [
    [0.2, 0.27, 0.17],
    [0.12, 0.25, 0.13],
  ],
  f: [
    [0.09, 0.27, 0.36],
    [0.07, 0.22, 0.26],
  ],
  g: [
    [0.14, 0.25, 0.2],
    [0.12, 0.23, 0.15],
  ],
  h: [
    [0.15, 0.22, 0.13],
    [0.11, 0.22, 0.12],
  ],
  i: [
    [0.1, 0.21, 0.37],
    [0.1, 0.21, 0.37],
  ],
};

/** Pack just the river tiles and the water they enter. Both quads at a crossing
 * sample the same row of map points, including both ends, at texel centres. */
export function riverAtlas(n: RiverNet, max: number) {
  const tiles = new Set(n.stretches.keys());
  for (const tips of n.mouths.values()) for (const [x, y] of tips) tiles.add(Math.floor(y) * n.w + Math.floor(x));
  const size = T + 1;
  const span = Math.ceil(Math.sqrt(tiles.size));
  const cols = span * size;
  if (!span || cols > Math.min(max, 4096)) return null;
  const rows = Math.ceil(tiles.size / span) * size;
  const data = new Uint8Array(cols * rows * 4);
  const positions: number[] = [],
    uv: number[] = [],
    tones: number[] = [],
    warms: number[] = [],
    lakes: number[] = [],
    indices: number[] = [];
  // The water's colour at a tile corner: that of the country round it, so it changes gradually along the river.
  const land = latestMap();
  const toneAt = (cx: number, cy: number) => {
    const sum = [0, 0, 0];
    let count = 0;
    for (const [tx, ty] of [
      [cx - 1, cy - 1],
      [cx, cy - 1],
      [cx - 1, cy],
      [cx, cy],
    ]) {
      if (!land || tx < 0 || ty < 0 || tx >= land.w || ty >= land.h) continue;
      const i = ty * land.w + tx;
      const tone = TONES[land.codes[i]];
      if (!tone) continue;
      const t = land.woods[i] === 'f' ? tone[1] : tone[0];
      for (let k = 0; k < 3; k++) sum[k] += t[k];
      count++;
    }
    return count ? sum.map((v) => v / count) : TONES.c[0];
  };
  // How warm the country is at a tile corner, 0 to 1: the sea a river runs into has its climate's colours.
  const warmth = land ? warmthCodes(land.codes, land.w, land.h) : '';
  const warmAt = (cx: number, cy: number) => {
    let [sum, count] = [0, 0];
    for (const [tx, ty] of [
      [cx - 1, cy - 1],
      [cx, cy - 1],
      [cx - 1, cy],
      [cx, cy],
    ]) {
      if (!land || tx < 0 || ty < 0 || tx >= land.w || ty >= land.h) continue;
      const c = warmth[ty * land.w + tx];
      if (c === '-') continue;
      sum += Number(c) / 9;
      count++;
    }
    return count ? sum / count : 1;
  };
  // Whether the water near a tile corner is a lake's (1) or the sea's (0): a river takes the colour of the one it
  // runs into.
  const lakeAt = (cx: number, cy: number) => {
    let [fresh, salt] = [0, 0];
    for (let ty = cy - 2; ty < cy + 2; ty++)
      for (let tx = cx - 2; tx < cx + 2; tx++) {
        if (!land || tx < 0 || ty < 0 || tx >= land.w || ty >= land.h) continue;
        const c = land.codes[ty * land.w + tx];
        if (c === 'l') fresh++;
        else if (c === 'o' || c === 's') salt++;
      }
    return fresh + salt ? fresh / (fresh + salt) : 0;
  };
  let slot = 0;
  for (const tile of [...tiles].sort((a, b) => a - b)) {
    const x = tile % n.w,
      y = Math.floor(tile / n.w);
    const ox = (slot % span) * size,
      oy = Math.floor(slot / span) * size;
    const v = slot++ * 4;
    indices.push(v, v + 1, v + 2, v, v + 2, v + 3);
    for (const [dx, dy] of [
      [0, 0],
      [T, 0],
      [T, T],
      [0, T],
    ]) {
      positions.push(x * T + dx, y * T + dy);
      tones.push(...toneAt(x + dx / T, y + dy / T));
      warms.push(warmAt(x + dx / T, y + dy / T));
      lakes.push(lakeAt(x + dx / T, y + dy / T));
      uv.push((ox + dx + 0.5) / cols, (oy + dy + 0.5) / rows);
    }
    const f = field(n, x, y, size);
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const p = j * size + i,
          k = 4 * ((oy + j) * cols + ox + i);
        if (f.dist[p] >= 8) {
          data[k] = 255;
          continue;
        }
        const wx = x * T + i,
          wy = y * T + j;
        const d = f.dist[p] + 0.65 * noise(wx / 4, wy / 4, 99);
        data[k] = Math.max(0, Math.min(255, Math.round(128 + 16 * d)));
        // Store a unit vector so bilinear filtering works across a phase wrap.
        const phase = (f.along[p] * 2 * Math.PI) / 28;
        // The vector's length holds how near the sea it is: 1 inland, a quarter at the mouth.
        const len = 1 - 0.75 * f.sea[p];
        data[k + 1] = Math.round(127.5 + 127.5 * len * Math.cos(phase));
        data[k + 2] = Math.round(127.5 + 127.5 * len * Math.sin(phase));
        data[k + 3] = Math.round(255 * f.opacity[p]);
      }
  }
  return { cols, rows, data, positions, uv, tones, warms, lakes, indices };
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
  const clear = f.sea.some((v) => v > 0) ? await pixels('tex-shallows') : null;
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
      const salt = f.sea[i];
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
      o[i * 4 + 3] = 255 * cover * f.opacity[i];
    }
  g.putImageData(out, 0, 0);
  return canvas;
}
