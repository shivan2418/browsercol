// The Top-down view's trees, hills and mountains (prototype, with the painted ground of topdown-terrain.ts): small
// painted sprites scattered over their tiles by rule, through the tile-art seam (tile-art.ts).
//
// The sprites stand on a jittered grid that runs across the whole map, so a wood has no seam at a tile's edge; a tile
// draws the ones whose foot is on it, the farthest first. Toward a tile of another kind they thin out, and a slow noise
// opens clearings in big woods. A hill takes the colour of the ground it stands on; a mountain in desert country is a
// bare mesa.
import means from '../topdown/means.json';
import { currentView, T, type Direction } from './projection';
import { registerTileArt, type Placed, type TileArtLayer } from './tile-art';
import { GROUNDS, artNames, codeAt, image, nameOf, paintedGround } from './topdown-terrain';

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
  hills: { step: 0.42, jitter: 0.4, sizes: [0.7, 1.3], foot: 0.72, need: [0.4, 0.6] },
  mountains: { step: 0.6, jitter: 0.4, sizes: [0.75, 1.35], foot: 0.72, need: [0.4, 0.6] },
};
/**
 * The pass of the map's drawing the sprites are in (tileset.ts staticScene): after the terrain and the fog, in the pass
 * of the unexplored edges, which the Top-down view does not draw, and so before what is on the tiles.
 */
export const SPRITE_PASS = 2;

/** The sizes a sprite comes in: each is drawn once and used many times. */
const SIZES = 4;

/** A number in 0..1 from three whole numbers. */
const rnd = (x: number, y: number, n: number) => {
  let s = Math.imul(x + 7919, 2246822519) ^ Math.imul(y + 104729, 3266489917) ^ Math.imul(n + 1, 374761393);
  s = Math.imul(s ^ (s >>> 15), 2246822519);
  s = Math.imul(s ^ (s >>> 13), 3266489917);
  return ((s ^ (s >>> 16)) >>> 0) / 4294967296;
};
/** Smooth noise in -1..1, one bump to a unit. */
const noise = (x: number, y: number, n: number) => {
  const [ix, iy] = [Math.floor(x), Math.floor(y)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const [u, v] = [ease(x - ix), ease(y - iy)];
  const at = (dx: number, dy: number) => rnd(ix + dx, iy + dy, n);
  return ((at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v) * 2 - 1;
};
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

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
const SPRITE = /^(oak|autumn|fir|boreal|jungle|palm|scrub|swamp|hill|mountain|mesa)-\d+$/;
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
/** A sprite at a size, flipped or not, and (a hill) in a ground's colour. The art is twice the size it is drawn at. */
function picture(name: string, size: number, flip: boolean, ground: string | null): HTMLCanvasElement {
  const key = `${name}:${size}:${flip}:${ground}`;
  let c = pictures.get(key);
  if (c) return c;
  const img = loaded.get(name)!;
  const [w, h] = [Math.max(2, Math.round((img.width / 2) * size)), Math.max(2, Math.round((img.height / 2) * size))];
  c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d', { willReadFrequently: ground !== null })!;
  g.imageSmoothingQuality = 'high';
  if (flip) g.setTransform(-1, 0, 0, 1, w, 0);
  g.drawImage(img, 0, 0, w, h);
  g.setTransform(1, 0, 0, 1, 0, 0);
  if (ground && MEANS[ground]) {
    // The hill's own green becomes the ground's colour; on ground unlike grass it loses the grass's hue as well.
    const [own, here] = [MEANS.hill, MEANS[ground]];
    const far = Math.min(0.5, 1.6 * Math.max(...here.map((v, i) => Math.abs(v - own[i]))));
    const mean = (here[0] + here[1] + here[2]) / 3;
    const data = g.getImageData(0, 0, w, h);
    const d = data.data;
    for (let i = 0; i < d.length; i += 4) {
      const p = [0, 1, 2].map((k) => Math.min(255, (d[i + k] * here[k]) / own[k]));
      const grey = (p[0] + p[1] + p[2]) / 3;
      for (let k = 0; k < 3; k++) d[i + k] = Math.min(255, p[k] * (1 - far) + ((grey * here[k]) / mean) * far);
    }
    g.putImageData(data, 0, 0);
  }
  pictures.set(key, c);
  return c;
}

export const topdownSprites: TileArtLayer = {
  id: 'topdown-sprites',
  at({ tile, neighbours, origin }) {
    if (!tile.type || loaded.size === 0 || currentView() !== 'topdown' || !paintedGround()) return null;
    const kind = nameOf(tile.type.id);
    const species = SPECIES[kind];
    if (!species && kind !== 'hills' && kind !== 'mountains') return null;
    const { step, jitter, sizes, foot, need } = SCATTER[kind] ?? TREES;
    const salt = species ? 11 : kind === 'hills' ? 12 : 13;
    const { x, y } = tile;
    const like = (dx: number, dy: number) => {
      const n = neighbours[DIRECTION[`${dx},${dy}`]];
      return n?.type && nameOf(n.type.id) === kind ? 1 : 0;
    };
    const code = codeAt(x, y);
    const ground = code ? GROUNDS[code.charCodeAt(0) - 97] : null;
    const list = species
      ? files(species)
      : files([kind === 'mountains' && ground === 'desert' ? 'mesa' : kind.slice(0, -1)]);
    if (list.length === 0) return null;
    const found: { fy: number; p: Placed }[] = [];
    const reach = Math.ceil(jitter) + 1;
    for (let gy = Math.floor(y / step) - reach; gy <= Math.floor((y + 1) / step) + reach; gy++)
      for (let gx = Math.floor(x / step) - reach; gx <= Math.floor((x + 1) / step) + reach; gx++) {
        const fx = (gx + (rnd(gx, gy, salt) * 2 - 1) * jitter) * step;
        const fy = (gy + (rnd(gx, gy, salt + 20) * 2 - 1) * jitter) * step;
        if (fx < x || fx >= x + 1 || fy < y || fy >= y + 1) continue;
        // How much of its own kind is round the sprite: 1 well inside, a half at the edge of another kind's tile.
        const [u, v] = [fx - x - 0.5, fy - y - 0.5];
        const [sx, sy, wx, wy] = [Math.sign(u), Math.sign(v), Math.abs(u), Math.abs(v)];
        let soft =
          (1 - wx) * (1 - wy) + wx * (1 - wy) * like(sx, 0) + (1 - wx) * wy * like(0, sy) + wx * wy * like(sx, sy);
        // Big woods have clearings and thin patches.
        if (species)
          soft *= 0.25 + 0.75 * smooth(-0.8, -0.3, noise(fx / 2.5, fy / 2.5, 81) + 0.45 * noise(fx / 7, fy / 7, 82));
        if (soft < need[0] + (need[1] - need[0]) * rnd(gx, gy, salt + 40)) continue;
        const name = list[Math.floor(rnd(gx, gy, salt + 60) * list.length)];
        const size = sizes[0] + ((sizes[1] - sizes[0]) * Math.floor(rnd(gx, gy, salt + 80) * SIZES)) / (SIZES - 1);
        const pic = picture(name, size, rnd(gx, gy, salt + 100) < 0.5, kind === 'hills' ? ground : null);
        found.push({
          fy,
          p: {
            pic,
            x: Math.round(origin[0] + (fx - x) * T - pic.width / 2),
            y: Math.round(origin[1] + (fy - y) * T - pic.height * foot),
          },
        });
      }
    return found.sort((a, b) => a.fy - b.fy).map((f) => f.p);
  },
};

if (paintedGround()) registerTileArt(topdownSprites);
