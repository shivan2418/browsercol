// The Top-down view's painted ground (prototype, behind the debug switch): each tile's picture is put together from
// seamless ground textures and painted edge sheets (ui/topdown/, made by tools/proto-ground-bench/bake.py).
//
// The grounds have a fixed order, lowest first, and each lies over the ones before it; sand lies under all land. A
// border between two grounds is a piece cut from the upper ground's edge sheet. The pieces are dual-grid cells: one
// per tile corner, chosen by which of the four tiles round the corner have the ground, so a tile's picture is four
// quarters, each the quarter of a corner's cell that falls on the tile. A tile's picture depends only on the tile and
// its eight neighbours, which its name carries, so tiles are drawn one at a time and only when they are needed.
import { T } from './projection';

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
const WATER_TEXTURE: Record<string, string> = { o: 'ocean', h: 'highSeas', l: 'lake' };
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

/** The name of a tile's painted picture, from every tile's code (groundCodes). */
export function paintedSrc(codes: string, shades: string, w: number, h: number, x: number, y: number): string {
  let near = '';
  let shade = '';
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const [nx, ny] = [x + dx, y + dy];
      const inside = nx >= 0 && ny >= 0 && nx < w && ny < h;
      near += inside ? codes[ny * w + nx] : UNKNOWN;
      shade += inside ? shades[ny * w + nx] : '-';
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

/** One step of drawing a tile: a quarter of a texture, or of a sheet's cell (then of the texture, where it fills in). */
export type Step =
  | { k: 'texture'; texture: string; qx: number; qy: number }
  | { k: 'piece'; sheet: string; texture: string; cell: [number, number]; qx: number; qy: number };

const hash = (x: number, y: number, n: number) => {
  let s = Math.imul(x + 1, 2246822519) ^ Math.imul(y + 1, 3266489917) ^ Math.imul(n + 1, 374761393);
  s = Math.imul(s ^ (s >>> 15), 2246822519);
  return (s ^ (s >>> 13)) >>> 0;
};

/** What to draw for a tile, in order, from its name. */
export function stepsOf(name: string): { x: number; y: number; steps: Step[]; shade: string } {
  const [xs, ys, near, shade = ''] = name.slice(PAINTED.length).split(':');
  const [x, y] = [Number(xs), Number(ys)];
  const own = near[4];
  // A neighbour that is not known is taken to be like the tile itself: no border is drawn toward it.
  const at = (dx: number, dy: number) => {
    const c = near[(dy + 1) * 3 + dx + 1];
    return c === UNKNOWN ? own : c;
  };
  const steps: Step[] = [];
  for (let qy = 0; qy < 2; qy++)
    for (let qx = 0; qx < 2; qx++) {
      // The four tiles round this quarter's corner: top-left, top-right, bottom-left, bottom-right.
      const round = [at(qx - 1, qy - 1), at(qx, qy - 1), at(qx - 1, qy), at(qx, qy)];
      // Layer 0 is the sand under all land (the coast sheet); layer i is ground i with every ground above it.
      const caseOf = (layer: number) => round.reduce((k, c, i) => k + (rank(c) >= layer ? 1 << i : 0), 0);
      const sheetOf = (layer: number) => (layer === 0 ? 'coast' : GROUNDS[layer]);
      let from = -1;
      for (let layer = GROUNDS.length - 1; layer >= 0 && from < 0; layer--) if (caseOf(layer) === 15) from = layer;
      if (from < 0) {
        // Water shows in this quarter: the open water nearest in kind to the tile's own.
        const water = rank(own) < 0 ? own : (round.find((c) => rank(c) < 0) ?? 'o');
        steps.push({ k: 'texture', texture: WATER_TEXTURE[water] ?? 'ocean', qx, qy });
      } else steps.push({ k: 'texture', texture: GROUNDS[from], qx, qy });
      for (let layer = from + 1; layer < GROUNDS.length; layer++) {
        const k = caseOf(layer);
        if (k === 0) break;
        // A ground is drawn at a corner only if one of the corner's tiles has it. Without this every ground between
        // the lowest and the highest here would be drawn too, and show as a fringe of the wrong colours round the top one.
        if (layer > 0 && !round.some((c) => rank(c) === layer)) continue;
        const cells = CELLS[k];
        const cell = cells[hash(x + qx, y + qy, layer) % cells.length];
        steps.push({ k: 'piece', sheet: sheetOf(layer), texture: GROUNDS[layer], cell, qx, qy });
      }
    }
  return { x, y, steps, shade: rank(own) >= 0 ? shade : '' };
}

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
const Q = T / 2;
let scratch: HTMLCanvasElement | null = null;

/** How dark the shade is at its darkest. */
const SHADE = 0.28;
let hatPicture: HTMLCanvasElement | null = null;
/** A tile's shade: two tiles square, darkest in the middle, falling off evenly to nothing at the sides. */
function hat(): HTMLCanvasElement {
  if (hatPicture) return hatPicture;
  hatPicture = Object.assign(document.createElement('canvas'), { width: 2 * T, height: 2 * T });
  const g = hatPicture.getContext('2d')!;
  const data = g.createImageData(2 * T, 2 * T);
  for (let py = 0; py < 2 * T; py++)
    for (let px = 0; px < 2 * T; px++) {
      const [u, v] = [1 - Math.abs(px + 0.5 - T) / T, 1 - Math.abs(py + 0.5 - T) / T];
      const i = (py * 2 * T + px) * 4;
      data.data[i] = 20;
      data.data[i + 1] = 30;
      data.data[i + 2] = 20;
      data.data[i + 3] = 255 * SHADE * u * v;
    }
  g.putImageData(data, 0, 0);
  return hatPicture;
}

/** The picture a painted tile's name stands for, T by T. */
export async function drawPainted(name: string): Promise<HTMLCanvasElement> {
  const { x, y, steps, shade } = stepsOf(name);
  const need = new Set<string>();
  for (const s of steps) {
    need.add(`tex-${s.texture}`);
    if (s.k === 'piece') need.add(`edge-${s.sheet}`).add(`fill-${s.sheet}`);
  }
  const names = [...need];
  const got = await Promise.all(names.map(image));
  const loaded = new Map(names.map((n, i) => [n, got[i]]));
  const canvas = Object.assign(document.createElement('canvas'), { width: T, height: T });
  const g = canvas.getContext('2d')!;
  scratch ??= Object.assign(document.createElement('canvas'), { width: Q, height: Q });
  const s2 = scratch.getContext('2d')!;
  // A texture repeats every TEXTURE_TILES tiles, so it runs on unbroken from tile to tile.
  const tx = (((x % TEXTURE_TILES) + TEXTURE_TILES) % TEXTURE_TILES) * T;
  const ty = (((y % TEXTURE_TILES) + TEXTURE_TILES) % TEXTURE_TILES) * T;
  for (const s of steps) {
    const [dx, dy] = [s.qx * Q, s.qy * Q];
    const texture = loaded.get(`tex-${s.texture}`)!;
    if (s.k === 'texture') {
      g.drawImage(texture, tx + dx, ty + dy, Q, Q, dx, dy, Q, Q);
      continue;
    }
    // The cell is centred on the corner, so the tile's quarter is the cell's opposite quarter.
    const sx = (s.cell[0] + 0.5) * T + (1 - s.qx) * Q;
    const sy = (s.cell[1] + 0.5) * T + (1 - s.qy) * Q;
    g.drawImage(loaded.get(`edge-${s.sheet}`)!, sx, sy, Q, Q, dx, dy, Q, Q);
    // Inside the ground the plain texture takes over from the painting: the texture, cut to the sheet's fill.
    s2.globalCompositeOperation = 'copy';
    s2.drawImage(loaded.get(`fill-${s.sheet}`)!, sx, sy, Q, Q, 0, 0, Q, Q);
    s2.globalCompositeOperation = 'source-in';
    s2.drawImage(texture, tx + dx, ty + dy, Q, Q, 0, 0, Q, Q);
    g.drawImage(scratch, dx, dy);
  }
  // The shade of the nine tiles: each darkens the ground round its middle, fading to nothing a tile away, so that
  // side by side they add up to an even shade.
  for (let i = 0; i < shade.length; i++) {
    if (shade[i] === '-') continue;
    g.globalAlpha = shade[i] === 'm' ? 0.8 : 1;
    g.drawImage(hat(), ((i % 3) - 1) * T - T / 2, (Math.floor(i / 3) - 1) * T - T / 2);
  }
  g.globalAlpha = 1;
  return canvas;
}
