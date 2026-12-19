// The Top-down view's painted ground (prototype, behind the debug switch): each tile's picture is put together from
// seamless ground textures and painted edge sheets (ui/topdown/, made by tools/proto-ground-bench/bake.py).
//
// The grounds have a fixed order, lowest first, and each lies over the ones before it; sand lies under all land. A
// border between two grounds is put together from pieces cut from the upper ground's edge sheet. The pieces are
// dual-grid cells: one per tile corner, chosen by which of the four tiles round the corner have the ground. Either
// side of a border the two grounds mix in patches, and at the coast the sea has shallows: these blends are worked out
// from the pieces as they lie on the map, over the tile and half a tile round it, never piece by piece, so nothing
// steps at a tile's edge. A tile's picture depends only on the tile and its eight neighbours, which its name carries,
// so tiles are drawn one at a time and only when they are needed.
import { T } from './projection';
import { noise, rnd, smooth } from './topdown-noise';

let on = import.meta.env.MODE !== 'test';
/** Whether the Top-down view draws the painted ground. Off in tests, which check the placeholder's flat tiles. */
export const paintedGround = (): boolean => on;
export const setPaintedGround = (next: boolean): void => {
  on = next;
};

/**
 * The prefix of a painted ground tile's name: `td:<x>:<y>:<nine codes, row by row, the tile's own in the middle>:<the
 * same nine tiles' shade>`.
 */
export const PAINTED = 'td:';

/** The grounds, lowest first, by the last word of the tile type's id. Their code is their place here, as a letter. */
export const GROUNDS = [
  'desert',
  'tundra',
  'plains',
  'prairie',
  'savannah',
  'grassland',
  'marsh',
  'swamp',
  'arctic',
] as const;
/** The ground each forest stands on. */
const UNDER: Record<string, string> = {
  borealForest: 'tundra',
  broadleafForest: 'prairie',
  coniferForest: 'grassland',
  mixedForest: 'plains',
  rainForest: 'swamp',
  scrubForest: 'desert',
  tropicalForest: 'savannah',
  wetlandForest: 'marsh',
};
const WATERS: Record<string, string> = { ocean: 'o', highSeas: 'h', lake: 'l', greatRiver: 'l' };
/** The most tiles a water enclosed by land has and is still drawn as a lake. */
const POND = 6;
/** Not explored, or off the map. */
export const UNKNOWN = '?';

const codeOfGround = (name: string) => String.fromCharCode(97 + GROUNDS.indexOf(name as (typeof GROUNDS)[number]));
/** A ground's place in GROUNDS from its code, -1 for water or unknown. */
const rank = (code: string) => {
  const r = code.charCodeAt(0) - 97;
  return code !== 'h' && code !== 'l' && code !== 'o' && r >= 0 && r < GROUNDS.length ? r : -1;
};

/** The last word of a tile type's id: `model.tile.mixedForest` is `mixedForest`. */
export const nameOf = (id: string) => id.slice(id.lastIndexOf('.') + 1);

/**
 * Every tile's code, row by row: its ground's, its water's, or UNKNOWN. A forest has the ground it stands on; hills
 * and mountains take the commonest ground round them, so a range has the country's ground at its feet.
 */
export function groundCodes(
  w: number,
  h: number,
  typeAt: (x: number, y: number) => { id: string; land: boolean } | null,
): string {
  const codes: string[] = Array.from({ length: w * h });
  const relief: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const type = typeAt(x, y);
      const i = y * w + x;
      if (!type) codes[i] = UNKNOWN;
      else {
        const name = nameOf(type.id);
        const ground = UNDER[name] ?? name;
        if (!type.land) codes[i] = WATERS[name] ?? 'o';
        else if (GROUNDS.includes(ground as (typeof GROUNDS)[number])) codes[i] = codeOfGround(ground);
        else {
          codes[i] = '';
          relief.push(i);
        }
      }
    }
  // A lake that touches the sea is an inlet of it.
  for (let i = 0; i < w * h; i++) {
    if (codes[i] !== 'l') continue;
    const [x, y] = [i % w, Math.floor(i / w)];
    const sea = (nx: number, ny: number) =>
      nx >= 0 && ny >= 0 && nx < w && ny < h && 'oh'.includes(codes[ny * w + nx] || '-');
    if (sea(x - 1, y) || sea(x + 1, y) || sea(x, y - 1) || sea(x, y + 1)) codes[i] = 'o';
  }
  // A small water with land all round it is a lake, whatever the map calls it: it gets no beach and no surf.
  const seen = new Uint8Array(w * h);
  for (let start = 0; start < w * h; start++) {
    if ((codes[start] !== 'o' && codes[start] !== 'h') || seen[start]) continue;
    const pond = [start];
    seen[start] = 1;
    let open = false;
    for (let q = 0; q < pond.length; q++) {
      const [x, y] = [pond[q] % w, Math.floor(pond[q] / w)];
      for (const [nx, ny] of [
        [x - 1, y],
        [x + 1, y],
        [x, y - 1],
        [x, y + 1],
      ]) {
        const n = ny * w + nx;
        // Open water: it runs off the map, or to where the map is not yet known.
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || codes[n] === UNKNOWN) open = true;
        else if ((codes[n] === 'o' || codes[n] === 'h') && !seen[n]) {
          seen[n] = 1;
          pond.push(n);
        }
      }
    }
    if (!open && pond.length <= POND) for (const i of pond) codes[i] = 'l';
  }
  for (let pass = 0; pass < 3; pass++)
    for (const i of relief) {
      if (codes[i]) continue;
      const [x, y] = [i % w, Math.floor(i / w)];
      const count = new Map<string, number>();
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++)
        for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
          const c = codes[ny * w + nx];
          if (c && rank(c) >= 0) count.set(c, (count.get(c) ?? 0) + 1);
        }
      let best = '';
      for (const [c, n] of count) if (!best || n > count.get(best)!) best = c;
      codes[i] = best;
    }
  for (const i of relief) codes[i] ||= codeOfGround('grassland');
  latest = { w, h, codes: codes.join('') };
  (globalThis as { __tdCodes?: unknown }).__tdCodes = latest;
  return latest.codes;
}

let latest: { w: number; h: number; codes: string } | null = null;
/** A land tile's ground code on the map groundCodes was last called for, '' for water, unknown or off the map. */
export const codeAt = (x: number, y: number): string => {
  if (!latest || x < 0 || y < 0 || x >= latest.w || y >= latest.h) return '';
  const c = latest.codes[y * latest.w + x];
  return rank(c) >= 0 ? c : '';
};

/**
 * Every tile's shade, row by row: 'f' for a forest, whose floor is in shade, 'm' for mountains, whose feet are, '-'
 * for none. Scrub is too thin to shade the sand.
 */
export function shadeCodes(
  w: number,
  h: number,
  typeAt: (x: number, y: number) => { id: string; forested?: boolean } | null,
): string {
  let shades = '';
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const name = nameOf(typeAt(x, y)?.id ?? '');
      shades += name === 'mountains' ? 'm' : name in UNDER && name !== 'scrubForest' ? 'f' : '-';
    }
  return shades;
}

/** The name of a tile's painted picture, from every tile's code (groundCodes) and shade (shadeCodes). */
export function paintedSrc(codes: string, shades: string, w: number, h: number, x: number, y: number): string {
  const inside = (nx: number, ny: number) => nx >= 0 && ny >= 0 && nx < w && ny < h;
  let near = '';
  let shade = '';
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      near += inside(x + dx, y + dy) ? codes[(y + dy) * w + x + dx] : UNKNOWN;
      shade += inside(x + dx, y + dy) ? shades[(y + dy) * w + x + dx] : '-';
    }
  return `${PAINTED}${x}:${y}:${near}:${shade}`;
}

/** layout.txt of the edge sheets: which tiles of the painted 10x10 sheet hold the ground. */
const LAYOUT = [
  '..........',
  '.XX.XXXXX.',
  '.X.X..X.X.',
  '.XXX.XXXX.',
  '.X...X..X.',
  '.XXX..X.X.',
  '...XX..XX.',
  '.XX...X.X.',
  '.X.XX.XXX.',
  '..........',
];
/** The sheet's cells by case: the cell at (sx, sy) is centred on the corner the tiles (sx, sy)..(sx+1, sy+1) share. */
const CELLS: [number, number][][] = Array.from({ length: 16 }, () => []);
for (let sy = 0; sy < LAYOUT.length - 1; sy++)
  for (let sx = 0; sx < LAYOUT.length - 1; sx++) {
    const has = (x: number, y: number) => (LAYOUT[y][x] === 'X' ? 1 : 0);
    CELLS[has(sx, sy) + has(sx + 1, sy) * 2 + has(sx, sy + 1) * 4 + has(sx + 1, sy + 1) * 8].push([sx, sy]);
  }

const hash = (x: number, y: number, n: number) => {
  let s = Math.imul(x + 1, 2246822519) ^ Math.imul(y + 1, 3266489917) ^ Math.imul(n + 1, 374761393);
  s = Math.imul(s ^ (s >>> 15), 2246822519);
  return (s ^ (s >>> 13)) >>> 0;
};

/** The art's files by name (`tex-plains`, `edge-coast`, `fill-coast`), as the bundler serves them. */
const FILES = import.meta.glob<string>('../topdown/*.webp', { eager: true, query: '?url', import: 'default' });
/** The names of all the art's files. */
export const artNames = (): string[] => Object.keys(FILES).map((p) => p.slice(p.lastIndexOf('/') + 1, -'.webp'.length));
const urlOf = (name: string) => FILES[`../topdown/${name}.webp`];

const images = new Map<string, Promise<HTMLImageElement>>();
export const image = (name: string): Promise<HTMLImageElement> => {
  let p = images.get(name);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`topdown art: ${name}`));
      img.src = urlOf(name);
    });
    images.set(name, p);
  }
  return p;
};

/** How many tiles a texture is across. */
const TEXTURE_TILES = 6;
/**
 * How far round a tile its picture is worked out, in pixels: half a tile, which is as far as the blends reach, and
 * which takes in no more than the eight tiles round it, so a tile's picture changes only when one of those does.
 */
const MARGIN = T / 2;
const N = T + 2 * MARGIN;
/** How strongly two grounds mix either side of their border. */
const MIX = 0.6;

export interface Pixels {
  d: Uint8ClampedArray;
  w: number;
}
const pixelsOf = new Map<string, Promise<Pixels>>();
/** A file's pixels. */
export const pixels = (name: string): Promise<Pixels> => {
  let p = pixelsOf.get(name);
  if (!p) {
    p = image(name).then((img) => {
      const c = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
      const g = c.getContext('2d', { willReadFrequently: true })!;
      g.drawImage(img, 0, 0);
      return { d: g.getImageData(0, 0, img.width, img.height).data, w: img.width };
    });
    pixelsOf.set(name, p);
  }
  return p;
};

const H = N / 2;
/** A picture of the window at half its size: every blend here is wide enough not to lose by being worked out so. */
function halved(src: Float32Array): Float32Array {
  const a = new Float32Array(H * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < H; x++) {
      const i = 2 * y * N + 2 * x;
      a[y * H + x] = (src[i] + src[i + 1] + src[i + N] + src[i + N + 1]) / 4;
    }
  return a;
}
/** A half-size picture blurred, as a Gaussian of `sigma` window pixels near enough. Read it with `sample`. */
function blur(src: Float32Array, sigma: number): Float32Array {
  let a = Float32Array.from(src);
  let b = new Float32Array(H * H);
  const half = sigma / 2;
  const r = Math.max(1, Math.round((Math.sqrt(4 * half * half + 1) - 1) / 2));
  const size = 2 * r + 1;
  for (let i = 0; i < 6; i++) {
    // Three passes of a box, each way: along the rows, then along the columns.
    const [step, line] = i % 2 === 0 ? [1, H] : [H, 1];
    for (let l = 0; l < H; l++) {
      const base = l * line;
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += a[base + (k < 0 ? 0 : k >= H ? H - 1 : k) * step];
      for (let k = 0; k < H; k++) {
        b[base + k * step] = sum / size;
        const [inn, out] = [k + r + 1, k - r];
        sum += a[base + (inn >= H ? H - 1 : inn) * step] - a[base + (out < 0 ? 0 : out) * step];
      }
    }
    [a, b] = [b, a];
  }
  return a;
}
/** A half-size picture's value at a pixel of the window. */
function sample(b: Float32Array, px: number, py: number): number {
  const [u, v] = [
    Math.min(H - 1, Math.max(0, (px + 0.5) / 2 - 0.5)),
    Math.min(H - 1, Math.max(0, (py + 0.5) / 2 - 0.5)),
  ];
  const [x0, y0] = [Math.min(H - 2, Math.floor(u)), Math.min(H - 2, Math.floor(v))];
  const [fu, fv] = [u - x0, v - y0];
  const i = y0 * H + x0;
  return (b[i] * (1 - fu) + b[i + 1] * fu) * (1 - fv) + (b[i + H] * (1 - fu) + b[i + H + 1] * fu) * fv;
}

/** The patches two grounds mix in, 0..2: the same every PATCH pixels, each way. */
const PATCH = 256;
let patches: Float32Array | null = null;
function patchAt(gx: number, gy: number, layer: number): number {
  if (!patches) {
    patches = new Float32Array(PATCH * PATCH);
    // Noise that meets itself at the sides: `cells` bumps across.
    const wave = (x: number, y: number, cells: number, seed: number) => {
      const [u, v] = [(x / PATCH) * cells, (y / PATCH) * cells];
      const [ix, iy] = [Math.floor(u), Math.floor(v)];
      const ease = (t: number) => t * t * (3 - 2 * t);
      const [fu, fv] = [ease(u - ix), ease(v - iy)];
      const at = (dx: number, dy: number) => rnd((ix + dx) % cells, (iy + dy) % cells, seed);
      return ((at(0, 0) * (1 - fu) + at(1, 0) * fu) * (1 - fv) + (at(0, 1) * (1 - fu) + at(1, 1) * fu) * fv) * 2 - 1;
    };
    for (let y = 0; y < PATCH; y++)
      for (let x = 0; x < PATCH; x++)
        patches[y * PATCH + x] = Math.min(2, Math.max(0, 1 + 0.6 * wave(x, y, 10, 50) + 0.3 * wave(x, y, 26, 60)));
  }
  return patches[
    ((((gy + layer * 97) % PATCH) + PATCH) % PATCH) * PATCH + ((((gx + layer * 53) % PATCH) + PATCH) % PATCH)
  ];
}

let deepSea: Promise<HTMLCanvasElement> | null = null;
/** The high seas as they are drawn: their texture, with a little of the ocean's in it. */
const deepPicture = (): Promise<HTMLCanvasElement> =>
  (deepSea ??= Promise.all([image('tex-ocean'), image('tex-highSeas')]).then(([ocean, high]) => {
    const c = Object.assign(document.createElement('canvas'), { width: ocean.width, height: ocean.height });
    const g = c.getContext('2d')!;
    g.drawImage(ocean, 0, 0);
    g.globalAlpha = DEEP;
    g.drawImage(high, 0, 0);
    return c;
  }));
/** How much of the high seas' texture is over the ocean's, out at sea. */
const DEEP = 0.75;

/** Let the page have a turn. A message comes back at once; a timer of no time would wait four milliseconds. */
const pause = (): Promise<void> =>
  new Promise((ok) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => ok();
    channel.port2.postMessage(0);
  });
let queue: Promise<unknown> = Promise.resolve();
let breathed = 0;
/** One tile's picture at a time, and a pause for the page between them when they have taken a while. */
const inTurn = <R>(work: () => R): Promise<R> => {
  const next = queue.then(async () => {
    if (performance.now() - breathed > 12) {
      await pause();
      breathed = performance.now();
    }
    return work();
  });
  queue = next.catch(() => undefined);
  return next;
};

/** How dark the shade is at its darkest. */
const SHADE = 0.28;
const SHADOW = [20, 30, 20];
const hatPictures: (HTMLCanvasElement | null)[] = [null, null];
/** A tile's shade: two tiles square, darkest in the middle, falling off evenly to nothing at the sides. */
function hat(whole = false): HTMLCanvasElement {
  const made = hatPictures[whole ? 1 : 0];
  if (made) return made;
  const hatPicture = Object.assign(document.createElement('canvas'), { width: 2 * T, height: 2 * T });
  hatPictures[whole ? 1 : 0] = hatPicture;
  const g = hatPicture.getContext('2d')!;
  const data = g.createImageData(2 * T, 2 * T);
  for (let py = 0; py < 2 * T; py++)
    for (let px = 0; px < 2 * T; px++) {
      const [u, v] = [1 - Math.abs(px + 0.5 - T) / T, 1 - Math.abs(py + 0.5 - T) / T];
      const i = (py * 2 * T + px) * 4;
      for (let k = 0; k < 3; k++) data.data[i + k] = SHADOW[k];
      data.data[i + 3] = 255 * (whole ? 1 : SHADE) * u * v;
    }
  g.putImageData(data, 0, 0);
  return hatPicture;
}

/** What the drawing has cost, for scripts/topdown-time.ts. */
const cost = (began: number, plain = false) => {
  const took = performance.now() - began;
  const td = ((window as { __td?: Record<string, number> }).__td ??= { tiles: 0, plain: 0, ms: 0, slowest: 0 });
  td.tiles++;
  if (plain) td.plain++;
  td.ms += took;
  td.slowest = Math.max(td.slowest, took);
};

/** The shade of the nine tiles: each darkens the ground round its middle, fading to nothing a tile away. */
function shadeOver(g: CanvasRenderingContext2D, shade: string) {
  for (let i = 0; i < shade.length; i++) {
    if (shade[i] === '-') continue;
    g.globalAlpha = shade[i] === 'm' ? 0.8 : 1;
    g.drawImage(hat(), ((i % 3) - 1) * T - T / 2, (Math.floor(i / 3) - 1) * T - T / 2);
  }
  g.globalAlpha = 1;
}

/** The picture a painted tile's name stands for, T by T. */
export async function drawPainted(name: string): Promise<HTMLCanvasElement> {
  const [xs, ys, near, shade = ''] = name.slice(PAINTED.length).split(':');
  const [x, y] = [Number(xs), Number(ys)];
  const own = near[4];
  const ranks = new Set<number>();
  for (let i = 0; i < near.length; i++) if (near[i] !== UNKNOWN) ranks.add(rank(near[i]));
  const lands = [...ranks].filter((r) => r >= 0).sort((a, b) => a - b);
  const known = !near.includes(UNKNOWN);
  const lake = near.includes('l');
  const wet = near.includes('o') || near.includes('h');
  const S = TEXTURE_TILES * T;
  const [sx, sy] = [(((x * T) % S) + S) % S, (((y * T) % S) + S) % S];
  // A tile with nothing but its own ground about it, or nothing but open sea, is its texture and no more.
  let plain: Promise<CanvasImageSource> | null = null;
  if (known && lands.length === 1 && !wet && !lake) plain = image(`tex-${GROUNDS[lands[0]]}`);
  else if (near === 'ooooooooo') plain = image('tex-ocean');
  else if (near === 'hhhhhhhhh') plain = deepPicture();
  if (plain) {
    const texture = await plain;
    const began = performance.now();
    const canvas = Object.assign(document.createElement('canvas'), { width: T, height: T });
    const g = canvas.getContext('2d')!;
    g.drawImage(texture, sx, sy, T, T, 0, 0, T, T);
    if (rank(own) >= 0) shadeOver(g, shade);
    cost(began, true);
    return canvas;
  }
  const beach = wet;
  const files = lands.map((r) => `tex-${GROUNDS[r]}`);
  files.push(...lands.filter((r) => r > 0).map((r) => `edge-${GROUNDS[r]}`));
  if (beach && lands.length) files.push('tex-desert', 'edge-coast');
  if (lake) files.push('tex-freshwater');
  if (wet) files.push('tex-ocean', 'tex-highSeas', 'tex-shallows');
  const got = await Promise.all(files.map(pixels));
  const file = (n: string) => got[files.indexOf(n)];
  return inTurn(() => {
    const began = performance.now();
    const canvas = Object.assign(document.createElement('canvas'), { width: T, height: T });
    const g = canvas.getContext('2d')!;
    const out = g.createImageData(T, T);
    const [wx0, wy0] = [x * T - MARGIN, y * T - MARGIN];
    /** Where a pixel of the window is in a texture, which repeats every TEXTURE_TILES tiles. */
    const texAt = (px: number, py: number) => (((((wy0 + py) % S) + S) % S) * S + ((((wx0 + px) % S) + S) % S)) * 4;
    /** A tile's code; one not known is null. */
    const code = (tx: number, ty: number) => {
      const [dx, dy] = [tx - x + 1, ty - y + 1];
      const c = dx >= 0 && dy >= 0 && dx < 3 && dy < 3 ? near[dy * 3 + dx] : UNKNOWN;
      return c === UNKNOWN ? null : c;
    };
    /**
     * The four tiles round a corner: top-left, top-right, bottom-left, bottom-right. One not known is taken to be like
     * the highest ground known at the corner (else its water), so no border is drawn toward it, and the tiles that share
     * the corner agree on it.
     */
    const round = (cx: number, cy: number): string[] => {
      const four = [code(cx - 1, cy - 1), code(cx, cy - 1), code(cx - 1, cy), code(cx, cy)];
      let best: string | null = null;
      for (const c of four) if (c && (!best || rank(c) > rank(best))) best = c;
      return four.map((c) => c ?? best ?? own);
    };
    const [cx0, cy0] = [Math.floor(wx0 / T + 0.5), Math.floor(wy0 / T + 0.5)];
    const [cx1, cy1] = [Math.floor((wx0 + N - 1) / T + 0.5), Math.floor((wy0 + N - 1) / T + 0.5)];
    /**
     * A layer over the window, put together from its sheet's pieces: how much of it there is at each pixel, and where
     * in the sheet its painting is (-1 where the layer is whole, or not there: the texture is used).
     */
    const assemble = (layer: number, sheet: Pixels) => {
      const a = new Float32Array(N * N);
      const from = new Int32Array(N * N).fill(-1);
      for (let cy = cy0; cy <= cy1; cy++)
        for (let cx = cx0; cx <= cx1; cx++) {
          const four = round(cx, cy);
          // Layer 0 is the sand under all land; layer i is ground i with every ground above it. A lake is inland:
          // it has no beach, and the grounds round it run on under it.
          let k = 0;
          for (let i = 0; i < 4; i++) if (rank(four[i]) >= layer || four[i] === 'l') k += 1 << i;
          if (k === 0) continue;
          // A ground is drawn at a corner only if one of the corner's tiles has it: otherwise every ground between
          // the lowest and the highest there would show as a fringe of the wrong colours round the top one.
          if (layer > 0 && !four.some((c) => rank(c) === layer)) continue;
          const cell = k === 15 ? null : CELLS[k][hash(cx, cy, layer) % CELLS[k].length];
          const [gx0, gy0] = [(cx - 0.5) * T, (cy - 0.5) * T];
          const [xa, xb] = [Math.max(0, gx0 - wx0), Math.min(N, gx0 + T - wx0)];
          const [ya, yb] = [Math.max(0, gy0 - wy0), Math.min(N, gy0 + T - wy0)];
          for (let py = ya; py < yb; py++) {
            const row = cell
              ? (((cell[1] + 0.5) * T + py + wy0 - gy0) * sheet.w + (cell[0] + 0.5) * T + wx0 - gx0) * 4
              : 0;
            for (let px = xa; px < xb; px++) {
              const i = py * N + px;
              if (!cell) a[i] = 1;
              else if ((a[i] = sheet.d[row + px * 4 + 3] / 255) > 0) from[i] = row + px * 4;
            }
          }
        }
      return { a, from };
    };
    /** How much of a kind of tile is round a pixel: 1 at such a tile's middle, evenly less toward one that is not. */
    const about = (counts: (c: string) => boolean, px: number, py: number) => {
      const [u, v] = [(wx0 + px + 0.5) / T - 0.5, (wy0 + py + 0.5) / T - 0.5];
      const [tx, ty] = [Math.floor(u), Math.floor(v)];
      const [fu, fv] = [u - tx, v - ty];
      const is = (ax: number, ay: number) => (counts(code(ax, ay) ?? own) ? 1 : 0);
      return (
        (is(tx, ty) * (1 - fu) + is(tx + 1, ty) * fu) * (1 - fv) +
        (is(tx, ty + 1) * (1 - fu) + is(tx + 1, ty + 1) * fu) * fv
      );
    };
    /** Every pixel of the tile itself, with where it is in the window. */
    const each = (f: (i: number, px: number, py: number, o: number) => void) => {
      for (let py = MARGIN; py < MARGIN + T; py++)
        for (let px = MARGIN; px < MARGIN + T; px++) f(py * N + px, px, py, ((py - MARGIN) * T + px - MARGIN) * 3);
    };

    // The tile's colours, and, at half size over the whole window, what the blends are worked out from.
    const img = new Float32Array(T * T * 3);
    const covered = new Float32Array(H * H);
    const inside = (b: Float32Array, px: number, py: number) =>
      Math.min(1, Math.max(0, (sample(b, px, py) - 0.72) / 0.25));
    let coast: Float32Array | null = null;
    let water: Float32Array | null = null;
    if (lands.length && beach) {
      // Sand under all land: the beach sheet, and well inside the land the plain sand.
      const [sand, sheet] = [file('tex-desert'), file('edge-coast')];
      const c = assemble(0, sheet);
      coast = halved(c.a);
      const within = blur(coast, T * 0.13);
      water = new Float32Array(H * H);
      for (let hy = 0; hy < H; hy++)
        for (let hx = 0; hx < H; hx++) {
          const s = c.from[2 * hy * N + 2 * hx];
          if (s < 0) continue;
          // The sheet's painted water: bluer than sand.
          const inner = Math.min(1, Math.max(0, (within[hy * H + hx] - 0.72) / 0.25));
          const t = texAt(2 * hx, 2 * hy);
          const [red, blue] = [
            sheet.d[s] * (1 - inner) + sand.d[t] * inner,
            sheet.d[s + 2] * (1 - inner) + sand.d[t + 2] * inner,
          ];
          water[hy * H + hx] = smooth(0.02, 0.2, (blue - red) / 255);
        }
      each((i, px, py, o) => {
        const s = c.from[i];
        const inner = s < 0 ? 1 : inside(within, px, py);
        const t = texAt(px, py);
        for (let k = 0; k < 3; k++) img[o + k] = (s < 0 ? 0 : sheet.d[s + k] * (1 - inner)) + sand.d[t + k] * inner;
      });
    } else if (lands.length) {
      // No water near: the lowest ground here is under everything.
      const under = file(`tex-${GROUNDS[lands[0]]}`);
      each((_, px, py, o) => {
        const t = texAt(px, py);
        for (let k = 0; k < 3; k++) img[o + k] = under.d[t + k];
      });
    }
    // The grounds, lowest first.
    const thinning = (sp: number, gx: number, gy: number, layer: number) =>
      sp > 0.92 ? 0 : Math.min(0.7, MIX * 0.8 * (1 - smooth(0.5, 0.92, sp)) * (2 - patchAt(gx, gy, layer)) * 0.5);
    for (const layer of lands) {
      if (layer === 0) continue;
      const [tex, sheet] = [file(`tex-${GROUNDS[layer]}`), file(`edge-${GROUNDS[layer]}`)];
      const l = assemble(layer, sheet);
      // Inside the ground the seamless texture; the painting only shows in a band along the edge.
      const small = halved(l.a);
      const within = blur(small, T * 0.13);
      // Both blends are worked out from the pieces themselves, so that neither reaches further than the window.
      const spread = blur(small, T * 0.16);
      for (let i = 0; i < H * H; i++)
        small[i] = Math.max(small[i], Math.min(1, Math.max(0, (within[i] - 0.72) / 0.25)));
      // The two grounds mix over a band either side of the edge, in patches, so the upper one grows out of the lower
      // one and does not lie on it like a cut-out: its colour seeps outward, and the lower ground shows through its rim.
      if (beach)
        for (let hy = 0; hy < H; hy++)
          for (let hx = 0; hx < H; hx++) {
            const i = hy * H + hx;
            if (small[i] > 0)
              covered[i] = Math.max(
                covered[i],
                small[i] * (1 - thinning(spread[i], wx0 + 2 * hx, wy0 + 2 * hy, layer)),
              );
          }
      each((i, px, py, o) => {
        const s = l.from[i];
        const inner = s < 0 ? 1 : inside(within, px, py);
        let a = l.a[i] < 1 ? Math.max(l.a[i], inside(within, px, py)) : 1;
        const sp = a < 1 ? sample(spread, px, py) : 1;
        if (a === 0 && sp < 0.08) return;
        const [gx, gy] = [wx0 + px, wy0 + py];
        const seep = a < 1 ? Math.min(0.8, MIX * smooth(0.08, 0.5, sp) * patchAt(gx, gy, layer) * (1 - a)) : 0;
        a *= 1 - thinning(sp, gx, gy, layer);
        const t = texAt(px, py);
        for (let k = 0; k < 3; k++) {
          const ground = tex.d[t + k];
          const col = s < 0 ? ground : sheet.d[s + k] * (1 - inner) + ground * inner;
          img[o + k] = (img[o + k] * (1 - seep) + ground * seep) * (1 - a) + col * a;
        }
      });
    }
    // A lake lies on the grounds, which run on under it: it has no beach, and the ground round it is damp.
    if (lake && lands.length) {
      const fresh = file('tex-freshwater');
      const tiles = new Float32Array(H * H);
      for (let hy = 0; hy < H; hy++)
        for (let hx = 0; hx < H; hx++)
          tiles[hy * H + hx] = code(Math.floor((wx0 + 2 * hx) / T), Math.floor((wy0 + 2 * hy) / T)) === 'l' ? 1 : 0;
      const rim = blur(tiles, T * 0.12);
      for (let i = 0; i < H * H; i++) covered[i] = Math.max(covered[i], smooth(0.35, 0.5, rim[i]));
      each((_, px, py, o) => {
        const r = sample(rim, px, py);
        if (r < 0.02) return;
        const a = smooth(0.35, 0.5, r);
        // A pale line of shallow water at the bank.
        const pale = 0.3 * (1 - smooth(0.45, 0.8, r));
        const damp = 1 - 0.3 * smooth(0.1, 0.35, r) * (1 - a);
        const t = texAt(px, py);
        for (let k = 0; k < 3; k++) {
          const w = fresh.d[t + k];
          img[o + k] = img[o + k] * damp * (1 - a) + (w + (255 - w) * pale) * a;
        }
      });
    }
    // The shade of the nine tiles, on the land: each darkens the ground round its middle, fading to nothing a tile
    // away, so that side by side they add up to an even shade (as shadeOver does for a plain tile).
    if (shade.replaceAll('-', '') !== '')
      each((_, px, py, o) => {
        for (let n = 0; n < 9; n++) {
          if (shade[n] === '-') continue;
          const u = 1 - Math.abs(px + 0.5 - MARGIN - ((n % 3) - 0.5) * T) / T;
          const v = 1 - Math.abs(py + 0.5 - MARGIN - (Math.floor(n / 3) - 0.5) * T) / T;
          if (u <= 0 || v <= 0) continue;
          const a = (shade[n] === 'm' ? 0.8 : 1) * SHADE * u * v;
          for (let k = 0; k < 3; k++) img[o + k] = img[o + k] * (1 - a) + SHADOW[k] * a;
        }
      });
    // The sea: the high seas come in evenly over the ocean, and clear shallows lie toward the land. The beach sheet
    // paints the waterline itself (wet sand, foam, the first pale water); a little further out its painted water
    // becomes the sea's own shallows, so no piece's water shows a seam against its neighbour's.
    const sea = wet ? { ocean: file('tex-ocean'), high: file('tex-highSeas'), clear: file('tex-shallows') } : null;
    const lagoon = sea && coast ? blur(coast, T * 0.16) : null;
    const shore = sea && coast ? blur(coast, T * 0.11) : null;
    let far: Float32Array | null = null;
    if (sea && water) {
      const dry = new Float32Array(H * H);
      for (let i = 0; i < H * H; i++) dry[i] = 1 - (water[i] *= 1 - covered[i]);
      far = blur(dry, T * 0.1);
    }
    each((_, px, py, o) => {
      const p = (o / 3) * 4;
      out.data[p + 3] = 255;
      if (!sea) {
        for (let k = 0; k < 3; k++) out.data[p + k] = img[o + k];
        return;
      }
      const land = shore ? smooth(0.55, 1, sample(shore, px, py)) : 0;
      const gone = far && water ? sample(water, px, py) * smooth(0.75, 0.3, sample(far, px, py)) : 0;
      let [deep, close, reach] = [0, 0, 0];
      if (land < 1) {
        const [wx, wy] = [(wx0 + px) / T, (wy0 + py) / T];
        deep = DEEP * smooth(0.3, 0.7, about((c) => c === 'h', px, py) + 0.08 * noise(wx / 2.5, wy / 2.5, 17));
        if (lands.length)
          close =
            0.28 *
            smooth(
              0.03,
              0.5,
              about((c) => rank(c) >= 0, px, py),
            );
        // How far the shallows run out varies.
        if (lagoon) {
          const off = sample(lagoon, px, py);
          if (off > 0.03)
            reach =
              0.85 *
              smooth(
                0.03,
                0.6,
                off * (1 + 0.45 * noise(wx / 1.3, wy / 1.3, 12) + 0.2 * noise(wx / 0.45, wy / 0.45, 13)),
              );
        }
      }
      const t = texAt(px, py);
      for (let k = 0; k < 3; k++) {
        const clear = sea.clear.d[t + k];
        let w = sea.ocean.d[t + k] * (1 - deep) + sea.high.d[t + k] * deep;
        w = w * (1 - close) + clear * close;
        w = w * (1 - reach) + clear * reach;
        out.data[p + k] = w * (1 - land) + (img[o + k] * (1 - gone) + clear * gone) * land;
      }
    });
    g.putImageData(out, 0, 0);
    cost(began);
    return canvas;
  });
}
