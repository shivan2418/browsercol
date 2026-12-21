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
import { DEEP, GROUNDS, PAINTED, SHADE, SHADOW, UNKNOWN, WARMTH, parseTile, rank, type Pixels } from './topdown-ground';
import { groundWorkers, type GroundWorkers } from './topdown-ground-client';

let on = import.meta.env.MODE !== 'test';
/** Whether the Top-down view draws the painted ground. Off in tests, which check the placeholder's flat tiles. */
export const paintedGround = (): boolean => on;
export const setPaintedGround = (next: boolean): void => {
  on = next;
};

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
/**
 * The game has one kind of hills and one of mountains, on no ground of their own. Here they stand on dry ground only:
 * beside wet ground or ice they take the dry ground of the same climate.
 */
const STANDS_IN: Record<string, string> = { g: 'f', h: 'e', i: 'b' };
const WATERS: Record<string, string> = { ocean: 'o', highSeas: 's', lake: 'l', greatRiver: 'l' };
/** The most tiles a water enclosed by land has and is still drawn as a lake. */
const POND = 6;
const codeOfGround = (name: string) => String.fromCharCode(97 + GROUNDS.indexOf(name as (typeof GROUNDS)[number]));
/** The last word of a tile type's id: `model.tile.mixedForest` is `mixedForest`. */
export const nameOf = (id: string) => id.slice(id.lastIndexOf('.') + 1);

/** Debug: `?tdsample=cdfe` paints the land as a patchwork of those ground codes, with nothing standing on it. */
export const SAMPLE =
  typeof location !== 'undefined' ? (new URLSearchParams(location.search).get('tdsample') ?? '') : '';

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
  const woods: string[] = Array.from({ length: w * h }, () => '-');
  const relief: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const type = typeAt(x, y);
      const i = y * w + x;
      if (!type) codes[i] = UNKNOWN;
      else {
        const name = nameOf(type.id);
        const ground = UNDER[name] ?? name;
        if (name in UNDER) woods[i] = 'f';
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
      nx >= 0 && ny >= 0 && nx < w && ny < h && 'os'.includes(codes[ny * w + nx] || '-');
    if (sea(x - 1, y) || sea(x + 1, y) || sea(x, y - 1) || sea(x, y + 1)) codes[i] = 'o';
  }
  // A small water with land all round it is a lake, whatever the map calls it: it gets no beach and no surf.
  const seen = new Uint8Array(w * h);
  for (let start = 0; start < w * h; start++) {
    if ((codes[start] !== 'o' && codes[start] !== 's') || seen[start]) continue;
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
        else if ((codes[n] === 'o' || codes[n] === 's') && !seen[n]) {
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
          const c = STANDS_IN[codes[ny * w + nx]] ?? codes[ny * w + nx];
          if (c && rank(c) >= 0) count.set(c, (count.get(c) ?? 0) + 1);
        }
      let best = '';
      for (const [c, n] of count) if (!best || n > count.get(best)!) best = c;
      codes[i] = best;
    }
  for (const i of relief) codes[i] ||= codeOfGround('grassland');
  const kinds: string[] = Array.from({ length: w * h }, () => '-');
  for (const i of relief) {
    const name = nameOf(typeAt(i % w, Math.floor(i / w))!.id);
    kinds[i] = name === 'mountains' ? 'm' : name === 'hills' ? 'h' : '-';
  }
  if (SAMPLE) {
    // A made-up patchwork of the asked grounds over the land, for seeing how they meet (`?tdsample=cdfe`).
    const hash = (a: number, b: number) => ((Math.imul(a, 73856093) ^ Math.imul(b, 19349663)) >>> 0) % 997;
    for (let i = 0; i < w * h; i++) {
      if (!codes[i] || 'osl'.includes(codes[i]) || codes[i] === UNKNOWN) continue;
      const [x, y] = [i % w, Math.floor(i / w)];
      const cx = Math.floor((x + (hash(y, 7) % 2)) / 4);
      const cy = Math.floor((y + (hash(x, 3) % 2)) / 3);
      codes[i] = SAMPLE[hash(cx, cy) % SAMPLE.length];
      kinds[i] = '-';
    }
  }
  latest = { w, h, codes: codes.join(''), kinds: kinds.join(''), woods: woods.join('') };
  (globalThis as { __tdCodes?: unknown }).__tdCodes = latest;
  return latest.codes;
}

let latest: { w: number; h: number; codes: string; kinds: string; woods: string } | null = null;
/** The map groundCodes was last called for: its codes, its hills and mountains, and 'f' where a forest stands. */
export const latestMap = () => latest;
/** 'm' for a mountain tile, 'h' for a hill tile, '' for any other, on the map groundCodes was last called for. */
export const reliefAt = (x: number, y: number): string => {
  if (!latest || x < 0 || y < 0 || x >= latest.w || y >= latest.h) return '';
  const k = latest.kinds[y * latest.w + x];
  return k === '-' ? '' : k;
};
/** A land tile's ground code on the map groundCodes was last called for, '' for water, unknown or off the map. */
export const codeAt = (x: number, y: number): string => {
  if (!latest || x < 0 || y < 0 || x >= latest.w || y >= latest.h) return '';
  const c = latest.codes[y * latest.w + x];
  return rank(c) >= 0 ? c : '';
};

/** The ground a tile is painted on (a forest's, a hill's or a mountain's too), or '' for water and off the map. */
export const groundNameAt = (x: number, y: number): string => {
  const c = codeAt(x, y);
  return c ? (GROUNDS[c.charCodeAt(0) - 97] ?? '') : '';
};

/** Whether a tile is water on the map groundCodes was last called for. Off the map is not. */
export const waterAt = (x: number, y: number): boolean =>
  !!latest && x >= 0 && y >= 0 && x < latest.w && y < latest.h && 'osl'.includes(latest.codes[y * latest.w + x]);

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

/**
 * How warm the country round every tile is, 0 (arctic) to 9 (tropics), row by row: the warmth of the land within
 * a few tiles, nearer land counting more. The sea takes its colour from it. Where no land is near it is '-'.
 */
export function warmthCodes(codes: string, w: number, h: number): string {
  if (warm && warm.w === w && warm.codes === codes) {
    // Keep the newest string: against itself the next comparison is by identity, not letter by letter.
    warm.codes = codes;
    return warm.out;
  }
  const R = 4;
  const weight: number[] = [];
  for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) weight.push(Math.exp(-(dx * dx + dy * dy) / 8));
  let out = '';
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let [sum, total] = [0, 0];
      for (let dy = -R; dy <= R; dy++) {
        if (y + dy < 0 || y + dy >= h) continue;
        for (let dx = -R; dx <= R; dx++) {
          if (x + dx < 0 || x + dx >= w) continue;
          const t = WARMTH[codes[(y + dy) * w + x + dx]];
          if (t === undefined) continue;
          const k = weight[(dy + R) * (2 * R + 1) + dx + R];
          sum += t * k;
          total += k;
        }
      }
      out += total ? String(Math.round((9 * sum) / total)) : '-';
    }
  warm = { codes, w, out };
  return out;
}
let warm: { codes: string; w: number; out: string } | null = null;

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
  // A coast or a lake is painted in the colours of its climate: the nine tiles' warmth is part of what its picture is.
  let climate = '';
  if (/[osl]/.test(near) && /[a-i]/.test(near)) {
    const warmth = warmthCodes(codes, w, h);
    climate = ':';
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) climate += inside(x + dx, y + dy) ? warmth[(y + dy) * w + x + dx] : '-';
  }
  return `${PAINTED}${x}:${y}:${near}:${shade}${climate}`;
}

/** The art's files by name (`tex-plains`, `edge-coast`, `fill-coast`), as the bundler serves them. */
const FILES = import.meta.glob('../topdown/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<
  string,
  string
>;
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

export type { Pixels };
export { GROUNDS, PAINTED, UNKNOWN };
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
  const now = performance.now();
  const td = ((window as { __td?: Record<string, number> }).__td ??= { tiles: 0, plain: 0, from: began, to: now });
  td.tiles++;
  if (plain) td.plain++;
  // From the first tile's start to the last tile's end: they are worked out side by side.
  td.to = now;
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

let pool: GroundWorkers | null = null;
/** What works out the tiles' pictures: workers where the browser runs them, else the page itself. */
const workers = () => (pool ??= groundWorkers(pixels));

/** The picture a painted tile's name stands for, T by T. */
/** With `?tdgrid` in the address, each tile's top and left edges are drawn, to see what spills over a tile. */
const GRID = typeof location !== 'undefined' && new URLSearchParams(location.search).has('tdgrid');
const grid = (g: CanvasRenderingContext2D) => {
  if (!GRID) return;
  g.fillStyle = 'rgba(255,255,255,0.75)';
  g.fillRect(0, 0, T, 1);
  g.fillRect(0, 0, 1, T);
};
export async function drawPainted(name: string): Promise<HTMLCanvasElement> {
  const tile = parseTile(name);
  const canvas = Object.assign(document.createElement('canvas'), { width: T, height: T });
  const g = canvas.getContext('2d')!;
  // A tile with nothing but its own ground about it, or nothing but open sea, is its texture and no more.
  if (tile.plain) {
    const texture = await (tile.plain === 'deep' ? deepPicture() : image(tile.plain));
    const began = performance.now();
    const S = texture.width;
    g.drawImage(texture, (((tile.x * T) % S) + S) % S, (((tile.y * T) % S) + S) % S, T, T, 0, 0, T, T);
    if (rank(tile.own) >= 0) shadeOver(g, tile.shade);
    cost(began, true);
    grid(g);
    return canvas;
  }
  const began = performance.now();
  const data = await workers().draw(name, tile.files);
  g.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, T, T), 0, 0);
  cost(began);
  grid(g);
  return canvas;
}
