// The Top-down view's painted ground, worked out pixel by pixel (topdown-terrain.ts names the tiles and loads the
// art). Nothing here touches the page, so it runs in a worker (topdown-ground.worker.ts) as well as on it.
import { T } from './projection';
import { noise, rnd, smooth } from './topdown-noise';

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
/** Not explored, or off the map. */
export const UNKNOWN = '?';

/** A ground's place in GROUNDS from its code, -1 for water or unknown. */
export const rank = (code: string) => {
  const r = code.charCodeAt(0) - 97;
  return code !== 's' && code !== 'l' && code !== 'o' && r >= 0 && r < GROUNDS.length ? r : -1;
};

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

/** How much of the high seas' texture is over the ocean's, out at sea. */
export const DEEP = 0.75;

/** How dark the shade is at its darkest. */
export const SHADE = 0.28;
export const SHADOW = [20, 30, 20];

/** How warm a ground's country is, 0 (arctic) to 1 (tropics), by its code: FreeCol's temperatures for them. */
export const WARMTH: Record<string, number> = {
  a: 0.75,
  b: 0.15,
  c: 0.42,
  d: 0.7,
  e: 1,
  f: 0.6,
  g: 0.45,
  h: 0.8,
  i: 0,
};

/**
 * The sea's and the beach's colours by climate, as [how much colour is left, red, green and blue kept]: cold, mild
 * and tropical. The textures are painted tropical: turquoise shallows on yellow sand. In the cold the shallows are
 * dark steel water on grey shingle.
 */
export const SEA_GRADE = [
  [0.4, 0.56, 0.62, 0.78],
  [0.75, 0.8, 0.84, 0.95],
  [1, 1, 1, 1],
];
export const SAND_GRADE = [
  [0.25, 0.7, 0.72, 0.76],
  [0.8, 0.93, 0.92, 0.91],
  [1, 1, 1, 1],
];
/**
 * A lake's colours by climate. The texture is painted turquoise; a lake is darker than the sea's shallows, steel
 * blue in the cold and green in the tropics.
 */
export const LAKE_GRADE = [
  [0.6, 0.5, 0.58, 0.78],
  [0.9, 0.75, 0.62, 0.78],
  [1, 0.7, 0.72, 0.68],
];
/** How much lighter a lake is along its shore. */
export const LAKE_PALE = 0.2;
/** A grade for a warmth of 0 to 1: cold up to 0.1, mild at 0.55, tropical from 0.9. */
const gradeAt = (grades: number[][], warmth: number, out: number[]) => {
  const t = warmth < 0.55 ? Math.max(0, (warmth - 0.1) / 0.45) : 1 + Math.min(1, (warmth - 0.55) / 0.35);
  const i = Math.min(1, Math.floor(t));
  const f = t - i;
  for (let k = 0; k < 4; k++) out[k] = grades[i][k] * (1 - f) + grades[i + 1][k] * f;
  return out;
};
/** A colour (at `o` in `rgb`) graded: greyed toward its own lightness, then tinted. */
const graded = (rgb: ArrayLike<number>, o: number, g: number[], k: number) => {
  const light = 0.3 * rgb[o] + 0.59 * rgb[o + 1] + 0.11 * rgb[o + 2];
  return (light + (rgb[o + k] - light) * g[0]) * g[k + 1];
};

/** What a tile's name says: where it is, the nine tiles' codes and shade, and what its picture is made from. */
export function parseTile(name: string) {
  const [xs, ys, near, shade = '', climate = ''] = name.slice(PAINTED.length).split(':');
  const own = near[4];
  const ranks = new Set<number>();
  for (let i = 0; i < near.length; i++) if (near[i] !== UNKNOWN) ranks.add(rank(near[i]));
  const lands = [...ranks].filter((r) => r >= 0).sort((a, b) => a - b);
  const lake = near.includes('l');
  const wet = near.includes('o') || near.includes('s');
  // A tile with nothing but its own ground about it, or nothing but open sea, is its texture and no more: the
  // texture's file, or 'deep' for the high seas.
  let plain: string | null = null;
  if (!near.includes(UNKNOWN) && lands.length === 1 && !wet && !lake) plain = `tex-${GROUNDS[lands[0]]}`;
  else if (near === 'ooooooooo') plain = 'tex-ocean';
  else if (near === 'sssssssss') plain = 'deep';
  const files = lands.map((r) => `tex-${GROUNDS[r]}`);
  files.push(...lands.filter((r) => r > 0).map((r) => `edge-${GROUNDS[r]}`));
  if (wet && lands.length) files.push('tex-desert', 'edge-coast');
  if (lake) files.push('tex-freshwater');
  if (wet) files.push('tex-ocean', 'tex-highSeas', 'tex-shallows');
  return { x: Number(xs), y: Number(ys), near, shade, climate, own, lands, lake, wet, plain, files };
}

/** A painted tile's picture, T by T, as its pixels' red, green, blue and alpha. `file` gives a file's pixels. */
export function groundPixels(name: string, file: (name: string) => Pixels): Uint8ClampedArray {
  const { x, y, near, shade, climate, own, lands, lake, wet } = parseTile(name);
  const beach = wet;
  const S = TEXTURE_TILES * T;
  const out = new Uint8ClampedArray(T * T * 4);
  const [wx0, wy0] = [x * T - MARGIN, y * T - MARGIN];
  /** Where a pixel of the window is in a texture, which repeats every TEXTURE_TILES tiles. */
  const [texRow, texCol] = [new Int32Array(N), new Int32Array(N)];
  for (let p = 0; p < N; p++) {
    texRow[p] = ((((wy0 + p) % S) + S) % S) * S * 4;
    texCol[p] = ((((wx0 + p) % S) + S) % S) * 4;
  }
  const texAt = (px: number, py: number) => texRow[py] + texCol[px];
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
  const about = (is: number[], px: number, py: number) => {
    const u = (px + 0.5 - MARGIN) / T + 0.5;
    const v = (py + 0.5 - MARGIN) / T + 0.5;
    const tx = u < 1 ? 0 : 1;
    const ty = v < 1 ? 0 : 1;
    const fu = u - tx;
    const fv = v - ty;
    const i = ty * 3 + tx;
    return (is[i] * (1 - fu) + is[i + 1] * fu) * (1 - fv) + (is[i + 3] * (1 - fu) + is[i + 4] * fu) * fv;
  };
  /** Which of the nine tiles are high seas, and which land; one not known is like the tile itself. */
  const nine = near.split('').map((c) => (c === UNKNOWN ? own : c));
  const isDeep = nine.map((c) => (c === 's' ? 1 : 0));
  const isLand = nine.map((c) => (rank(c) >= 0 ? 1 : 0));
  const anyDeep = isDeep.includes(1);
  const isDesert = nine.map((c) => (c === 'a' ? 1 : 0));
  // How warm the nine tiles' country is, 0 to 1; a name that does not say is a tropical coast, as the art is painted.
  const warmth = Array.from({ length: 9 }, (_, n) =>
    climate[n] >= '0' && climate[n] <= '9' ? Number(climate[n]) / 9 : -1,
  );
  const known = warmth.filter((v) => v >= 0);
  const usual = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  for (let n = 0; n < 9; n++) if (warmth[n] < 0) warmth[n] = usual;
  const tropical = warmth.every((v) => v >= 0.9);
  const lakeGrade = [1, 1, 1, 1];
  const [seaGrade, sandGrade] = [
    [1, 1, 1, 1],
    [1, 1, 1, 1],
  ];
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
      if (tropical) return;
      // The climate's colours: the sheet's painted water as the sea, its sand as the beach. A desert's own sand
      // stays as it is.
      const here = about(warmth, px, py);
      gradeAt(SEA_GRADE, here, seaGrade);
      gradeAt(SAND_GRADE, here, sandGrade);
      const wet = sample(water!, px, py);
      const dry = (1 - wet) * (1 - about(isDesert, px, py));
      const [r, g, b] = [img[o], img[o + 1], img[o + 2]];
      const was = [r, g, b];
      for (let k = 0; k < 3; k++)
        img[o + k] = was[k] * (1 - wet - dry) + graded(was, 0, seaGrade, k) * wet + graded(was, 0, sandGrade, k) * dry;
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
  // Swamp is unlike every ground beside it: mixed in patches along its edge it leaves bits of itself standing alone,
  // so it keeps a plain edge.
  const mixOf = (layer: number) => (GROUNDS[layer] === 'swamp' ? 0 : MIX);
  const thinning = (sp: number, gx: number, gy: number, layer: number) =>
    sp > 0.92
      ? 0
      : Math.min(0.7, mixOf(layer) * 0.8 * (1 - smooth(0.5, 0.92, sp)) * (2 - patchAt(gx, gy, layer)) * 0.5);
  for (const layer of lands) {
    if (layer === 0) continue;
    const [tex, sheet] = [file(`tex-${GROUNDS[layer]}`), file(`edge-${GROUNDS[layer]}`)];
    const l = assemble(layer, sheet);
    // Inside the ground the seamless texture; the painting only shows in a band along the edge.
    const small = halved(l.a);
    const within = blur(small, T * 0.13);
    // Both blends are worked out from the pieces themselves, so that neither reaches further than the window.
    const spread = blur(small, T * 0.16);
    for (let i = 0; i < H * H; i++) small[i] = Math.max(small[i], Math.min(1, Math.max(0, (within[i] - 0.72) / 0.25)));
    // The two grounds mix over a band either side of the edge, in patches, so the upper one grows out of the lower
    // one and does not lie on it like a cut-out: its colour seeps outward, and the lower ground shows through its rim.
    if (beach)
      for (let hy = 0; hy < H; hy++)
        for (let hx = 0; hx < H; hx++) {
          const i = hy * H + hx;
          if (small[i] > 0)
            covered[i] = Math.max(covered[i], small[i] * (1 - thinning(spread[i], wx0 + 2 * hx, wy0 + 2 * hy, layer)));
        }
    each((i, px, py, o) => {
      let a = l.a[i] < 1 ? Math.max(l.a[i], inside(within, px, py)) : 1;
      const sp = a < 1 || l.from[i] >= 0 ? sample(spread, px, py) : 1;
      if (a === 0 && sp < 0.08) return;
      // A bit of the edge with little of its ground round it stands alone, cut off where two pieces of the sheet
      // meet: it is left out.
      a *= smooth(0.2, 0.36, sp);
      const [gx, gy] = [wx0 + px, wy0 + py];
      const seep = a < 1 ? Math.min(0.8, mixOf(layer) * smooth(0.08, 0.5, sp) * patchAt(gx, gy, layer) * (1 - a)) : 0;
      a *= 1 - thinning(sp, gx, gy, layer);
      const t = texAt(px, py);
      for (let k = 0; k < 3; k++) {
        const ground = tex.d[t + k];
        // The sheet gives the edge its shape only: its own colours carry a pink rim from the background it was
        // painted on, which showed as specks round every patch.
        img[o + k] = (img[o + k] * (1 - seep) + ground * seep) * (1 - a) + ground * a;
      }
    });
  }
  // A lake lies on the grounds, which run on under it. Its shore is uneven, a little inside its tiles, with pale
  // shallows along it and darker water out in the middle; it has no beach.
  if (lake && lands.length) {
    const fresh = file('tex-freshwater');
    const tiles = new Float32Array(H * H);
    for (let hy = 0; hy < H; hy++)
      for (let hx = 0; hx < H; hx++)
        tiles[hy * H + hx] = code(Math.floor((wx0 + 2 * hx) / T), Math.floor((wy0 + 2 * hy) / T)) === 'l' ? 1 : 0;
    // Blurred wide enough that the outer corners come out round and the inner ones fill in, and two tiles that
    // touch at a corner join into one water: a lake of several tiles is one rounded shape, not a block of squares.
    const rim = blur(tiles, T * 0.25);
    for (let i = 0; i < H * H; i++) covered[i] = Math.max(covered[i], smooth(0.38, 0.48, rim[i]));
    each((_, px, py, o) => {
      const r = sample(rim, px, py);
      if (r < 0.1) return;
      const [wx, wy] = [(wx0 + px) / T, (wy0 + py) / T];
      // The shore bows in and out over a tile or two, with smaller bays on that.
      const v =
        r +
        0.11 * noise(wx / 1.4, wy / 1.4, 74) +
        0.12 * noise(wx / 0.55, wy / 0.55, 71) +
        0.05 * noise(wx / 0.2, wy / 0.2, 72);
      const a = smooth(0.4, 0.46, v + 0.04 * noise(wx / 0.06, wy / 0.06, 73));
      const pale = LAKE_PALE * (1 - smooth(0.46, 0.64, v));
      const dark = 1 - 0.16 * smooth(0.62, 1.05, v);
      const damp = 1 - 0.12 * smooth(0.25, 0.42, v) * (1 - a);
      const t = texAt(px, py);
      gradeAt(LAKE_GRADE, about(warmth, px, py), lakeGrade);
      for (let k = 0; k < 3; k++) {
        const w = graded(fresh.d, t, lakeGrade, k) * dark;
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
    out[p + 3] = 255;
    if (!sea) {
      for (let k = 0; k < 3; k++) out[p + k] = img[o + k];
      return;
    }
    const land = shore ? smooth(0.55, 1, sample(shore, px, py)) : 0;
    const gone = far && water ? sample(water, px, py) * smooth(0.75, 0.3, sample(far, px, py)) : 0;
    let [deep, close, reach] = [0, 0, 0];
    if (land < 1) {
      const [wx, wy] = [(wx0 + px) / T, (wy0 + py) / T];
      if (anyDeep) deep = DEEP * smooth(0.3, 0.7, about(isDeep, px, py) + 0.08 * noise(wx / 2.5, wy / 2.5, 17));
      if (lands.length) close = 0.28 * smooth(0.03, 0.5, about(isLand, px, py));
      // How far the shallows run out varies.
      if (lagoon) {
        const off = sample(lagoon, px, py);
        if (off > 0.03)
          reach =
            0.85 *
            smooth(0.03, 0.6, off * (1 + 0.45 * noise(wx / 1.3, wy / 1.3, 12) + 0.2 * noise(wx / 0.45, wy / 0.45, 13)));
      }
    }
    const t = texAt(px, py);
    if (!tropical) gradeAt(SEA_GRADE, about(warmth, px, py), seaGrade);
    for (let k = 0; k < 3; k++) {
      const clear = tropical ? sea.clear.d[t + k] : graded(sea.clear.d, t, seaGrade, k);
      let w = sea.ocean.d[t + k] * (1 - deep) + sea.high.d[t + k] * deep;
      w = w * (1 - close) + clear * close;
      w = w * (1 - reach) + clear * reach;
      out[p + k] = w * (1 - land) + (img[o + k] * (1 - gone) + clear * gone) * land;
    }
  });
  return out;
}
