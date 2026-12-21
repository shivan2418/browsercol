// The Top-down view's trees, hills and mountains (prototype, with the painted ground of topdown-terrain.ts): small
// painted sprites scattered over their tiles by rule, through the tile-art seam (tile-art.ts).
//
// The sprites stand on a jittered grid that runs across the whole map, so a wood has no seam at a tile's edge; a tile
// draws the ones whose foot is on it, the farthest first. Toward a tile of another kind they thin out, and a slow noise
// opens clearings in big woods. A hill takes the colour of the ground it stands on; a mountain in desert country is a
// bare mesa.
import means from '../topdown/means.json';
import { currentView, T, type Direction } from './projection';
import { noise, rnd, smooth } from './topdown-noise';
import { riverDistance } from './topdown-rivers';
import { registerTileArt, type Placed, type TileArtLayer } from './tile-art';
import { GROUNDS, SAMPLE, artNames, codeAt, image, nameOf, paintedGround, waterAt } from './topdown-terrain';

/** The trees of each forest, by the start of their files' names; a name given twice is picked twice as often. */
const SPECIES: Record<string, string[]> = {
  coniferForest: ['fir'],
  borealForest: ['boreal'],
  broadleafForest: [...Array.from({ length: 24 }, () => 'oak'), 'autumn'],
  mixedForest: ['oak', 'fir'],
  tropicalForest: ['palm', 'jungle'],
  rainForest: ['jungle'],
  scrubForest: ['scrub'],
  wetlandForest: ['swamp'],
};
/** How a kind of tile is scattered: tiles between sprites, how far one strays from its grid point, its sizes. */
interface Scatter {
  step: number;
  jitter: number;
  sizes: [number, number];
  /** How far up the sprite its foot is. */
  foot: number;
  /** The least a sprite needs of its kind round it, between these two. */
  need: [number, number];
}
const TREES: Scatter = { step: 0.17, jitter: 0.45, sizes: [0.8, 1.15], foot: 0.93, need: [0.22, 0.5] };
const SCATTER: Record<string, Scatter> = {
  scrubForest: { ...TREES, step: 0.3 },
  borealForest: { ...TREES, step: 0.22 },
  wetlandForest: { ...TREES, step: 0.22 },
  hills: { step: 1, jitter: 0, sizes: [1.15, 1.4], foot: 0.7, need: [0, 0] },
  mountains: { step: 0.6, jitter: 0.4, sizes: [0.75, 1.35], foot: 0.72, need: [0.4, 0.6] },
};
/**
 * The pass of the map's drawing the sprites are in (tileset.ts staticScene): after the terrain and the fog, in the pass
 * of the unexplored edges, which the Top-down view does not draw, and so before what is on the tiles.
 */
export const SPRITE_PASS = 2;

/** The sizes a sprite comes in: each is drawn once and used many times. */
const SIZES = 4;
/** How far, in tiles, a hill or a peak may reach over the edge of its own kind's tiles. */
const OVER = 0.1;

const DIRECTION: Record<string, Direction> = {
  '0,-1': 'N',
  '1,-1': 'NE',
  '1,0': 'E',
  '1,1': 'SE',
  '0,1': 'S',
  '-1,1': 'SW',
  '-1,0': 'W',
  '-1,-1': 'NW',
};

const loaded = new Map<string, HTMLImageElement>();
let loading: Promise<void> | null = null;
const SPRITE =
  /^(oak|autumn|fir|boreal|jungle|palm|scrub|swamp|hill|knoll[a-zA-Z]+|peak[a-zA-Z]+|range[a-zA-Z0-9]+|mountain|mesa)-\d+$/;
/** Resolves once the sprites are loaded, at once when the painted Top-down view is not on. The map waits for it. */
export function spritesReady(): Promise<void> {
  if (currentView() !== 'topdown' || !paintedGround()) return Promise.resolve();
  loading ??= Promise.all(
    artNames()
      .filter((n) => SPRITE.test(n))
      .map((n) => image(n).then((img) => void loaded.set(n, img))),
  ).then(
    () => undefined,
    () => undefined,
  );
  return loading;
}

const filesOf = new Map<string, string[]>();
/** The sprites whose names start with one of these, in order. */
const files = (stems: string[]): string[] => {
  const key = stems.join();
  let list = filesOf.get(key);
  if (!list) {
    const names = [...loaded.keys()].sort();
    list = stems.flatMap((s) => names.filter((n) => n.startsWith(`${s}-`)));
    filesOf.set(key, list);
  }
  return list;
};

const MEANS = means as Record<string, number[]>;
const pictures = new Map<string, HTMLCanvasElement>();
/**
 * A sprite at a size, flipped or not. The art is twice the size it is drawn at. A hill (`tint`) is in the colour of
 * the ground it stands on. A tree (not `rooted`) has a soft shadow at its foot.
 */
function picture(
  name: string,
  size: number,
  flip: boolean,
  ground: string | null,
  tint: boolean,
  rooted: boolean,
  foot: number,
): HTMLCanvasElement {
  const key = `${name}:${size}:${flip}:${ground}:${tint}`;
  let c = pictures.get(key);
  if (c) return c;
  const img = loaded.get(name)!;
  const [w, h] = [Math.max(2, Math.round((img.width / 2) * size)), Math.max(2, Math.round((img.height / 2) * size))];
  c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  if (flip) g.setTransform(-1, 0, 0, 1, w, 0);
  g.drawImage(img, 0, 0, w, h);
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (tint && ground && MEANS[ground]) {
    // The hill's own green becomes the ground's colour; on ground unlike grass it loses the grass's hue as well.
    const [own, here] = [MEANS.hill, MEANS[ground]];
    const far = Math.min(0.5, 1.6 * Math.max(...here.map((v, i) => Math.abs(v - own[i]))));
    const mean = (here[0] + here[1] + here[2]) / 3;
    const data = g.getImageData(0, 0, w, h);
    const d = data.data;
    for (let i = 0; i < d.length; i += 4) {
      const p = [0, 1, 2].map((k) => Math.min(255, (d[i + k] * here[k]) / own[k]));
      const grey = (p[0] + p[1] + p[2]) / 3;
      // Half the hill's own colour stays, a little darker than the ground: a hill all in the ground's colour glows.
      for (let k = 0; k < 3; k++) {
        const tinted = Math.min(255, p[k] * (1 - far) + ((grey * here[k]) / mean) * far);
        d[i + k] = 0.94 * (0.5 * d[i + k] + 0.5 * tinted);
      }
      // Lit from the upper left, as the peaks are, so it reads as a rise and not as a bush.
      const [px, py] = [((i / 4) % w) / w, Math.floor(i / 4 / w) / h];
      const lit = 0.86 * (1 + 0.5 * Math.max(-0.5, Math.min(0.12, 0.45 - px + 0.9 * (0.4 - py))));
      const dull = (d[i] + d[i + 1] + d[i + 2]) / 3;
      for (let k = 0; k < 3; k++) d[i + k] = Math.min(255, (0.22 * dull + 0.78 * d[i + k]) * lit);
    }
    g.putImageData(data, 0, 0);
  }
  // A tree has a soft shadow at its foot. Hills and peaks have none: a shadow round each one outlines it, and they
  // should run together.
  if (!rooted) {
    const [cx, cy] = [w / 2, Math.min(h - 1, h * foot)];
    const [rx, ry] = [w * 0.34, Math.max(2, h * 0.07)];
    g.globalCompositeOperation = 'destination-over';
    g.setTransform(1, 0, 0, ry / rx, cx, cy);
    const shadow = g.createRadialGradient(0, 0, 0, 0, 0, rx);
    shadow.addColorStop(0, 'rgba(20,30,20,0.34)');
    shadow.addColorStop(0.6, 'rgba(20,30,20,0.16)');
    shadow.addColorStop(1, 'rgba(20,30,20,0)');
    g.fillStyle = shadow;
    g.fillRect(-rx, -rx, 2 * rx, 2 * rx);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = 'source-over';
  }
  pictures.set(key, c);
  return c;
}

/** With `?tdlabel` in the address every land tile says what it is, and the hills and mountains are listed. */
const LABEL = typeof location !== 'undefined' && new URLSearchParams(location.search).has('tdlabel');
const labels = new Map<string, HTMLCanvasElement>();
function label(lines: string[], colour: string): HTMLCanvasElement {
  const key = `${lines.join('|')}:${colour}`;
  let c = labels.get(key);
  if (c) return c;
  c = Object.assign(document.createElement('canvas'), { width: T, height: 11 * lines.length + 2 });
  const g = c.getContext('2d')!;
  g.font = 'bold 10px sans-serif';
  g.textAlign = 'center';
  g.lineJoin = 'round';
  lines.forEach((text, n) => {
    g.strokeStyle = 'rgba(0,0,0,0.9)';
    g.lineWidth = 3;
    g.strokeText(text, T / 2, 10 + 11 * n, T - 2);
    g.fillStyle = colour;
    g.fillText(text, T / 2, 10 + 11 * n, T - 2);
  });
  labels.set(key, c);
  return c;
}
const listed = new Set<string>();
const PEAKS = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('tdpeaks') : null;

/** What was last drawn on each tile, in words, for the side panel to say of the tile under the pointer. */
const drawn = new Map<string, string>();
export const spritesAt = (x: number, y: number): string => drawn.get(`${x},${y}`) ?? '';

/**
 * The middle of a forest tile is one picture of trees (its core), the same whatever is beside the tile: a forest tile
 * always reads as forest, and it is one sprite where it was twenty. Only the loose trees round the core are placed one
 * by one, by what the tile borders. A tile with a river through its middle has no core: its trees stand clear of the
 * water one by one. Every forest has a core. `?tdcore=none` in the address gives none a core, and `?tdcore=some`
 * only the conifer and mixed forests, as it was at first.
 */
const CORE_ASK = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('tdcore') : null;
const CORED = new Set(
  CORE_ASK === 'none' ? [] : CORE_ASK === 'some' ? ['coniferForest', 'mixedForest'] : Object.keys(SPECIES),
);
/** The part of the tile the core's trees stand on: left, top, right, bottom, in tiles. */
const CORE = [0.2, 0.25, 0.8, 0.84] as const;
/** How many cores a forest has, and how far a core's picture reaches left and right of its tile, and above it. */
const CORES = 6;
const [CORE_SIDE, CORE_TOP] = [8, 28];
const cores = new Map<string, HTMLCanvasElement>();
function core(kind: string, list: string[], variant: number, flip: boolean): HTMLCanvasElement {
  const key = `${kind}:${variant}:${flip}`;
  let c = cores.get(key);
  if (c) return c;
  c = Object.assign(document.createElement('canvas'), { width: T + 2 * CORE_SIDE, height: T + CORE_TOP });
  const g = c.getContext('2d')!;
  if (flip) g.setTransform(-1, 0, 0, 1, c.width, 0);
  const { step, jitter, sizes, foot } = SCATTER[kind] ?? TREES;
  const salt = 200 + 7 * variant;
  const trees: [number, number, number, number][] = [];
  for (let j = 0; j * step < 1; j++)
    for (let i = 0; i * step < 1; i++) {
      const u = (i + 0.5 + (rnd(i, j, salt) * 2 - 1) * jitter) * step;
      const v = (j + 0.5 + (rnd(i, j, salt + 1) * 2 - 1) * jitter) * step;
      if (u >= CORE[0] && u < CORE[2] && v >= CORE[1] && v < CORE[3]) trees.push([u, v, i, j]);
    }
  for (const [u, v, i, j] of trees.sort((a, b) => a[1] - b[1])) {
    const size = sizes[0] + ((sizes[1] - sizes[0]) * Math.floor(rnd(i, j, salt + 2) * SIZES)) / (SIZES - 1);
    const name = list[Math.floor(rnd(i, j, salt + 3) * list.length)];
    const pic = picture(name, size, rnd(i, j, salt + 4) < 0.5, null, false, false, foot);
    g.drawImage(pic, Math.round(CORE_SIDE + u * T - pic.width / 2), Math.round(CORE_TOP + v * T - pic.height * foot));
  }
  cores.set(key, c);
  return c;
}

/**
 * Mountains in a row are one ridge: two mountain tiles side by side on the same ground are covered by one picture two
 * tiles long, and so are two above each other where the range is one tile wide. A ridge is never thicker than a
 * tile. Tiles are paired from the west end of a row, or the north end of a column; an odd one out has a mountain of
 * its own. `?tdranges=off` gives every tile its own mountain. What a mountain tile has: the picture of the ridge it
 * is the west or south tile of, 'covered' for the ridge's other tile, or null for a mountain of its own.
 */
const RANGES = typeof location === 'undefined' || new URLSearchParams(location.search).get('tdranges') !== 'off';
/** Each mountain tile's part in a ridge, for the map the codes were last made for: worked out once for the whole map. */
type Part = { tiles: number; along: boolean } | 'covered';
let pairing: { of: unknown; part: Map<number, Part> } | null = null;
/** How long a ridge can be, in tiles. There is no art three tiles long. */
const LONGEST = 6;
function ridge(
  x: number,
  y: number,
  _code: string,
  ground: string,
): { name: string; along: boolean; tiles: number } | 'covered' | null {
  if (!RANGES) return null;
  const map = (globalThis as { __tdCodes?: { w: number; h: number; codes: string; kinds: string } }).__tdCodes;
  if (!map) return null;
  if (pairing?.of !== map) {
    // Tile by tile from the north-west, a mountain not yet in a ridge starts one: east along its row or south down
    // its column, whichever way more mountains on the same ground lie; the stretch of country decides a tie, so that
    // the ridges of one massif run mostly one way. A ridge is as long as the mountains go, up to six tiles.
    const part = new Map<number, Part>();
    const { w, h, codes, kinds } = map;
    const has = (stem: string, code: string) => files([`${stem}${GROUNDS[code.charCodeAt(0) - 97]}`]).length > 0;
    for (let i = 0; i < w * h; i++) {
      if (kinds[i] !== 'm' || part.has(i)) continue;
      const [tx, ty] = [i % w, Math.floor(i / w)];
      const free = (j: number) => kinds[j] === 'm' && codes[j] === codes[i] && !part.has(j);
      const run = (step: number, room: number) => {
        let n = 1;
        while (n < room && n < LONGEST + 4 && free(i + n * step)) n++;
        // Not three long, and nothing that leaves one tile or three over where it could leave two or four.
        let take = Math.min(n, LONGEST);
        if (take === 3) take = 2;
        else if (take > 4 && (n - take === 1 || n - take === 3)) take--;
        return take;
      };
      const [east, south] = [run(1, w - tx), run(w, h - ty)];
      const e = east > 1 && has(`rangeh${east}`, codes[i]) ? east : 0;
      const s = south > 1 && has(`rangev${south}`, codes[i]) ? south : 0;
      if (!e && !s) continue;
      const across = e === s ? rnd(Math.floor(tx / 4), Math.floor(ty / 4), 59) < 0.5 : e > s;
      const tiles = across ? e : s;
      for (let k = 0; k < tiles; k++) part.set(i + k * (across ? 1 : w), 'covered');
      // The west tile draws a ridge across; the south tile draws one down, so that what stands in front of it is
      // drawn after it.
      part.set(across ? i : i + (tiles - 1) * w, { tiles, along: across });
    }
    pairing = { of: map, part };
  }
  const mine = pairing.part.get(y * map.w + x);
  if (!mine) return null;
  if (mine === 'covered') return 'covered';
  const list = files([`range${mine.along ? 'h' : 'v'}${mine.tiles}${ground}`]);
  return { name: list[Math.floor(rnd(x, y, mine.along ? 57 : 58) * list.length)], ...mine };
}

export const topdownSprites: TileArtLayer = {
  id: 'topdown-sprites',
  at({ tile, neighbours, origin }) {
    if (SAMPLE) return [];
    if (!tile.type || loaded.size === 0 || currentView() !== 'topdown' || !paintedGround()) return null;
    const kind = nameOf(tile.type.id);
    const species = SPECIES[kind];
    if (!species && kind !== 'hills' && kind !== 'mountains') {
      const c = LABEL ? codeAt(tile.x, tile.y) : null;
      const g = c ? GROUNDS[c.charCodeAt(0) - 97] : null;
      if (g && !listed.has(`${tile.x},${tile.y}`)) {
        listed.add(`${tile.x},${tile.y}`);
        const w = window as unknown as { __tdRelief?: unknown[] };
        (w.__tdRelief ??= []).push({ x: tile.x, y: tile.y, kind: 'open', ground: g, own: true });
      }
      return g ? [{ pic: label([g], '#fff'), x: origin[0], y: origin[1] + T - 14 }] : null;
    }
    const { step, jitter, sizes, need } = SCATTER[kind] ?? TREES;
    const salt = species ? 11 : kind === 'hills' ? 12 : 13;
    const { x, y } = tile;
    const like = (dx: number, dy: number) => {
      const n = neighbours[DIRECTION[`${dx},${dy}`]];
      return n?.type && nameOf(n.type.id) === kind ? 1 : 0;
    };
    const code = codeAt(x, y);
    const ground = code ? GROUNDS[code.charCodeAt(0) - 97] : null;
    // A hill is painted out of its own ground where there is such a painting (`knoll`), and so needs no tinting.
    const knolls = species ? [] : files([`${kind === 'hills' ? 'knoll' : 'peak'}${ground}`]);
    let list = species
      ? files(species)
      : knolls.length > 0
        ? knolls
        : files([kind === 'mountains' && ground === 'desert' ? 'mesa' : kind.slice(0, -1)]);
    if (list.length === 0) return null;
    // Where a ground has broad mountains (its third sheet, from 12 on) they are the ones used: a mountain is a
    // block of summits about as wide and as high as its tile, and not one thin peak with room round it. `?tdpeaks=pointed` shows the others.
    const broad = knolls.filter((n) => Number(n.slice(n.lastIndexOf('-') + 1)) >= 12);
    const wide = broad.length > 0 && PEAKS !== 'pointed';
    if (knolls.length > 0) list = wide ? broad : knolls.filter((n) => !broad.includes(n));
    const own = knolls.length > 0;
    // A painted hill is in the middle of its picture, so the picture is placed by its middle.
    const foot = own && kind === 'hills' ? 0.5 : (SCATTER[kind] ?? TREES).foot;
    const found: { fy: number; p: Placed }[] = [];
    const reach = Math.ceil(jitter) + 1;
    // Where the sprites' feet are, each with a number of its own to pick its looks by. Trees and peaks stand on a
    // grid that runs across the map; a hill tile has one hill or two of its own, each a separate rise.
    const spots: [number, number, number, number][] = [];
    // A painted mountain is one to a tile, in the tile's middle: a range is a row of different mountains.
    const single = kind === 'mountains' && own;
    if (single) {
      spots.push([
        x + 0.5 + (rnd(x, y, 51) * 2 - 1) * 0.03,
        y + (wide ? 0.92 : 0.8) + (rnd(x, y, 52) * 2 - 1) * 0.03,
        x,
        y,
      ]);
    } else if (kind === 'hills') {
      // A painted hill is one to a tile: two small ones read as dents.
      const two = !own && rnd(x, y, 31) < 0.45;
      const at = two
        ? [
            [own ? 0.36 : 0.3, own ? 0.36 : 0.42],
            [own ? 0.64 : 0.7, own ? 0.64 : 0.7],
          ]
        : [[0.5, own ? 0.52 : 0.6]];
      const mirror = rnd(x, y, 32) < 0.5;
      at.forEach(([u, v], n) =>
        spots.push([
          x + (mirror ? 1 - u : u) + (rnd(x, y, 33 + n) * 2 - 1) * (own ? 0.03 : 0.07),
          y + v + (rnd(x, y, 36 + n) * 2 - 1) * (own ? 0.03 : 0.06),
          x * 2 + n,
          y,
        ]),
      );
    } else
      for (let gy = Math.floor(y / step) - reach; gy <= Math.floor((y + 1) / step) + reach; gy++)
        for (let gx = Math.floor(x / step) - reach; gx <= Math.floor((x + 1) / step) + reach; gx++)
          spots.push([
            (gx + (rnd(gx, gy, salt) * 2 - 1) * jitter) * step,
            (gy + (rnd(gx, gy, salt + 20) * 2 - 1) * jitter) * step,
            gx,
            gy,
          ]);
    const shore = !!species && waterAt(x, y - 1);
    // A forest tile's core, unless a river runs through where it would stand.
    let cored = false;
    // Big woods have clearings and thin patches: there a tile has no core, only loose trees, and fewer of them.
    // Only well inside a wood, with its own kind on every side: at a wood's edge and in a small wood a thin tile
    // looks like no forest at all.
    let inside = !!species;
    for (let dy = -1; dy <= 1 && inside; dy++)
      for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && !like(dx, dy)) inside = false;
    const open = inside
      ? smooth(
          -0.55,
          -0.15,
          noise((x + 0.5) / 2.5, (y + 0.5) / 2.5, 81) + 0.45 * noise((x + 0.5) / 7, (y + 0.5) / 7, 82),
        )
      : 1;
    if (species && CORED.has(kind) && open > 0.5) {
      cored = true;
      for (let v = CORE[1] - 0.2; v <= CORE[3] && cored; v += 0.1)
        for (let u = CORE[0]; u <= CORE[2]; u += 0.1) if (riverDistance(x + u, y + v) < 0.12) cored = false;
    }
    const used: string[] = [];
    const part = kind === 'mountains' && code && ground ? ridge(x, y, code, ground) : null;
    if (part) {
      // The ridge is drawn by its west tile, or its south one, so that what stands in front of it is drawn after it.
      spots.length = 0;
      if (part !== 'covered') {
        const pic = picture(part.name, 1, false, null, false, true, 1);
        used.push(part.name);
        found.push({
          fy: y,
          p: {
            pic,
            x: origin[0] + (part.along ? (part.tiles * T) / 2 : T / 2) - pic.width / 2,
            y: Math.round(origin[1] + 0.97 * T) - (pic.height - 4),
          },
        });
      }
    }
    let coreNote = '';
    if (cored) {
      const variant = (2 * x + 3 * y + Math.floor(rnd(x >> 3, y >> 3, 54) * CORES)) % CORES;
      coreNote = `core ${variant}${rnd(x, y, 55) < 0.5 ? ' flipped' : ''} + `;
    }
    if (cored)
      found.push({
        fy: y + CORE[3],
        p: {
          pic: core(
            kind,
            list,
            (2 * x + 3 * y + Math.floor(rnd(x >> 3, y >> 3, 54) * CORES)) % CORES,
            rnd(x, y, 55) < 0.5,
          ),
          x: origin[0] - CORE_SIDE,
          // With water to the north the trees stand lower on the tile, so their crowns do not hang over the sea.
          y: origin[1] - CORE_TOP + (shore ? 12 : 0),
        },
      });
    // A mountain tile none of the grid's peaks fits on has one of its own in the middle.
    if (kind === 'mountains' && !single && !part) spots.push([x + 0.5, y + 0.62, 1e6 + x, y]);
    for (const [fx, fy, gx, gy] of spots) {
      if (gx >= 1e6 && found.length > 0) continue;
      if (fx < x || fx >= x + 1 || fy < y || fy >= y + 1) continue;
      if (cored && fx - x >= CORE[0] && fx - x < CORE[2] && fy - y >= CORE[1] && fy - y < CORE[3]) continue;
      if (shore && fy - y < 0.55) continue;
      // How much of its own kind is round the sprite: 1 well inside, a half at the edge of another kind's tile.
      const [u, v] = [fx - x - 0.5, fy - y - 0.5];
      const [sx, sy, wx, wy] = [Math.sign(u), Math.sign(v), Math.abs(u), Math.abs(v)];
      let soft =
        (1 - wx) * (1 - wy) + wx * (1 - wy) * like(sx, 0) + (1 - wx) * wy * like(0, sy) + wx * wy * like(sx, sy);
      // In a clearing the loose trees thin out toward its middle, but still stand on every tile: it is a wood.
      if (inside && !cored)
        soft *= 0.35 + 0.65 * smooth(-0.8, -0.3, noise(fx / 2.5, fy / 2.5, 81) + 0.45 * noise(fx / 7, fy / 7, 82));
      // Trees stay off a river, and off the strip just south of it that their crowns would hide; peaks off its water.
      let clear = riverDistance(fx, fy);
      if (clear < 1 && species)
        for (let k = 2; k < T * 0.4; k += 2) clear = Math.min(clear, riverDistance(fx, fy - k / T) + (k * 0.12) / T);
      soft *= species ? smooth(0.02, 0.1, clear) : smooth(0, 0.16, clear);
      if (kind === 'hills' || single ? clear < 0.08 : soft < need[0] + (need[1] - need[0]) * rnd(gx, gy, salt + 40))
        continue;
      // No two mountains side by side are the same picture: the pictures run in step along rows, columns and
      // diagonals, from a start of each stretch of country's own.
      const name = single
        ? list[(2 * x + 3 * y + Math.floor(rnd(x >> 3, y >> 3, 53) * list.length)) % list.length]
        : list[Math.floor(rnd(gx, gy, salt + 60) * list.length)];
      let size = sizes[0] + ((sizes[1] - sizes[0]) * Math.floor(rnd(gx, gy, salt + 80) * SIZES)) / (SIZES - 1);
      if (own)
        size =
          kind === 'hills'
            ? wide
              ? 0.6
              : rnd(gx, gy, salt + 80) < 0.5
                ? 1.05
                : 0.9
            : wide
              ? 0.65
              : 0.62 + 0.05 * Math.floor(rnd(gx, gy, salt + 80) * 3);
      if (kind === 'hills' && spots.length > 1) size *= 0.75;
      if (!species) {
        // A hill or a peak stays on the tiles of its kind: it is as big as fits, and left out if that is too small.
        const img = loaded.get(name)!;
        // A block of mountains keeps to its tile strictly: only its soft foot may cross the edge.
        const over = wide ? 0.03 : kind === 'hills' ? OVER : 1.6 * OVER;
        const side = Math.min(fx - x + like(-1, 0), x + 1 - fx + like(1, 0)) + over;
        const fit = Math.min(
          (4 * side * T) / (img.width * (wide ? 0.84 : own ? 0.7 : 1)),
          (2 * (fy - y + like(0, -1) + over) * T) /
            (img.height * (own ? (kind === 'hills' ? 0.25 : wide ? 0.68 : 0.53) : foot)),
          (2 * (y + 1 - fy + like(0, 1) + over) * T) /
            (img.height * (own ? (kind === 'hills' ? 0.25 : 0.04) : 1 - foot)),
        );
        size = Math.min(size, wide ? Math.floor(fit * 20) / 20 : Math.floor(fit * 10) / 10);
        if (size < (kind === 'hills' || own ? 0.5 : sizes[0])) continue;
      }
      const pic = picture(
        name,
        size,
        // A painted hill or mountain is lit from the upper left: mirrored, its light would come from the other side,
        // and a hill lit from the wrong side reads as a hollow.
        !own && rnd(gx, gy, salt + 100) < 0.5,
        species ? null : ground,
        kind === 'hills' && !own,
        !species,
        foot,
      );
      // Nothing stands in water: not a tree's foot, nor the lower half of a hill or a peak.
      const [half, up, below] = species
        ? [(pic.width * 0.25) / T, 0.04, 0.04]
        : [(pic.width * 0.38) / T, (pic.height * foot * 0.55) / T, (pic.height * (1 - foot) * 0.7) / T];
      let wet = false;
      for (const ax of [fx - half, fx, fx + half])
        for (const ay of [fy - up, fy, fy + below]) if (waterAt(Math.floor(ax), Math.floor(ay))) wet = true;
      if (wet) continue;
      used.push(name);
      found.push({
        fy,
        p: {
          pic,
          x: Math.round(origin[0] + (fx - x) * T - pic.width / 2),
          y: Math.round(origin[1] + (fy - y) * T - pic.height * foot),
        },
      });
    }
    const placed = found.sort((a, b) => a.fy - b.fy).map((f) => f.p);
    drawn.set(
      `${x},${y}`,
      species
        ? `${coreNote}${used.length} loose trees (${[...new Set(used.map((n) => n.replace(/-\d+$/, '')))].join(', ') || 'none'})`
        : used.length
          ? `picture ${used.join(', ')}`
          : part === 'covered'
            ? 'under the ridge of the tile beside it'
            : `no ${kind === 'hills' ? 'hill' : 'mountain'} fits`,
    );
    if (species)
      (globalThis as { __tdTrees?: number }).__tdTrees =
        ((globalThis as { __tdTrees?: number }).__tdTrees ?? 0) + placed.length;
    if (LABEL) {
      const what = species ? [kind.replace('Forest', ' forest')] : [kind === 'hills' ? 'HILL' : 'MOUNTAIN'];
      const old = !species && !own;
      placed.push({
        pic: label(
          [...what, `on ${ground}`, ...(old ? ['OLD ART'] : [])],
          old ? '#ff6a5a' : species ? '#cfe' : '#ffe14a',
        ),
        x: origin[0],
        y: origin[1] + T - (old ? 36 : 25),
      });
      if (!species && !listed.has(`${x},${y}`)) {
        listed.add(`${x},${y}`);
        const w = window as unknown as { __tdRelief?: unknown[] };
        (w.__tdRelief ??= []).push({ x, y, kind, ground, own });
      }
    }
    return placed;
  },
};

if (paintedGround()) registerTileArt(topdownSprites);

/** With `?tdxy` in the address every tile, water too, says its x,y, so that a tile in a screenshot can be named. */
if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('tdxy')) {
  const inner = topdownSprites.at.bind(topdownSprites);
  topdownSprites.at = (c) => {
    const placed = inner(c) ?? [];
    if (currentView() !== 'topdown' || !paintedGround()) return placed.length ? placed : null;
    return [...placed, { pic: label([`${c.tile.x},${c.tile.y}`], '#fff'), x: c.origin[0], y: c.origin[1] + 2 }];
  };
}
