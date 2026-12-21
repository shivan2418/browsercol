// Tileset mode: the client Engine's map (MapJson.java) turned into a list of
// draw operations in the order FreeCol's MapViewer paints, with the images
// its ImageLibrary would pick, at FreeCol's default "normal" graphics
// quality, with the animated water and rivers at the frame it is told. FreeCol makes
// some images by masking others (terrain transitions, beaches, rivers);
// those come as a Recipe that map.ts composites and caches by id.
import { MAP_KEY_FAMILIES, MAP_KEYS } from './map-keys';
import { currentView, mapGrid, neighbourOnScreen, projection, type Direction, type MapViewKind } from './projection';
import { flatSrc, lookOf, riverSides } from './topdown-art';
import { riverNet, riverSrc, type RiverNet } from './topdown-rivers';
import { groundCodes, paintedGround, paintedSrc, shadeCodes } from './topdown-terrain';
import type { Resources } from './resources';
import type { Cursor } from './view';

export interface TileType {
  id: string;
  land: boolean;
  forested: boolean;
  name: string;
}

/** The client's view of the map, as MapJson.java writes it. */
export interface MapView {
  w: number;
  h: number;
  /**
   * The map's shape (#559): w and h are the box round its tiles, and the tiles outside an Isometric shape's diamond
   * are not on the map (they read '.' like an unexplored one). Without it, a Top-down shape.
   */
  shape?: 'topDown' | 'isometric';
  /** An Isometric shape's half-height rows. */
  rows?: number;
  turn: string;
  /** The season and year of the turn, e.g. Spring 1493. */
  turnLabel: string;
  ourTurn: boolean;
  /** Whether the player is still colonial: not a rebel, an independent nation or retired. */
  colonial: boolean;
  /** Whether the player still has a Europe: it goes with independence. */
  europe: boolean;
  /** The id of the player's nation, e.g. model.nation.dutch. */
  nation: string;
  /** FreeCol's status line: the score, the gold, the tax and the year. */
  statusLine: string;
  /** The info panel's end turn message and its button's label (infoPanel.endTurn, endTurnAction.name). */
  endTurn?: { text: string; button: string };
  types: TileType[];
  /** One character per tile: 'A' + type index, '.' if unexplored. */
  tiles: string;
  /** One character per tile: '1' if the player can see it now. */
  seen: string;
  /** Whether the tiles the player cannot see are greyed: the game's fog of war and the display fog of war option. */
  fog?: boolean;
  /** One character per tile: 'A' + regionNames index, '.' if unexplored or in no region. */
  regions?: string;
  regionNames?: string[];
  /** One character per tile: 'A' + players index, '.' if unexplored or nobody's. */
  owners: string;
  /** The tile owners: the nation's name and colour. */
  players: { name: string; rgb: number }[];
  /** [x, y, magnitude, style, forest mask]; style digits face NE, SE, SW, NW. */
  rivers: [number, number, number, string, string][];
  /** [x, y, zIndex] per complete road. */
  roads: [number, number, number][];
  /** [x, y, zIndex, kind, key] in zIndex order per tile. */
  items: [number, number, number, 'centered' | 'tile', string][];
  settlements: Settlement[];
  units: Unit[];
  active: [number, number] | null;
  activeUnit: ActiveUnit | null;
}

/** A step of a path: its tile and the turns to get there, or null off the map. */
export type PathStep = [number, number, number] | null;

/** What FreeCol's InfoPanel shows of the active unit, and its way to its destination. */
export interface ActiveUnit {
  id: string;
  label: string;
  /** Moves left, as FreeCol writes them, e.g. "1 2/3". */
  moves: string;
  /** The panel's line under the label: "Moves: 1 2/3", or Europe's name while in Europe. */
  status: string;
  /** The unit's picture: resource keys, best first. */
  keys: string[];
  /** The units aboard, with their pictures. */
  units: { name: string; keys: string[] }[];
  /** The goods aboard: the label ("100 Food"), the amount and the goods icon. */
  goods: { name: string; amount: number; keys: string[] }[];
  /** [x, y, turns] per step to the destination (null for a step off the map, e.g. Europe), or null without one. */
  path: PathStep[] | null;
}

export interface Settlement {
  x: number;
  y: number;
  /** Resource keys, most specific first. */
  keys: string[];
  /** The owner's colour. */
  rgb: number;
  /** The name as the player knows it. */
  name: string;
  /** -1 for native settlements. */
  population: number;
  /** The production bonus. */
  bonus: number;
  /** The preferred size change. */
  sizeChange: number;
  /** Null for colonies. */
  chips: Chips | null;
  /** The label text's colour on the owner's colour (ImageLibrary.makeForegroundColor). */
  fg?: number;
  /** Whether it is the player's own. */
  own?: boolean;
  /** For the player's own colony, what it builds and in how many turns, as the modern labels show it. */
  building?: string | null;
}

/** The unit MapViewer shows in front on a tile. */
export interface Unit {
  x: number;
  y: number;
  /** Resource keys, most specific first. */
  keys: string[];
  /** The owner's colour. */
  rgb: number;
  /** The occupation chip's text. */
  chip: string;
  /** The chip text's colour. */
  fg: number;
  /** Units on the tile. */
  stack: number;
  /** Drawn in grayscale: sentried, or out of sight. */
  fade: boolean;
}

/** What a native settlement's chips show; the alarm chip once the player has made contact. */
export interface Chips {
  capital: boolean;
  /** The settlement chip's text colour on the owner's. */
  fg: number;
  mission: { rgb: number; expert: boolean } | null;
  alarm: { fg: number; worthScouting: boolean } | null;
}

/** An image file, one made by drawing others in order onto a tile-sized canvas, or one of the animated water's. */
export type Src = string | Recipe | Animated;
export interface Recipe {
  /** Same id, same image: map.ts's cache key. */
  id: string;
  /** The picture's size; a tile's (the Isometric view's, 128x64) if not given. */
  size?: [number, number];
  steps: Step[];
}
/**
 * A picture of the animated water or a river, which shows another image at each frame (#408): the same id at every
 * frame, so the map draws it as one picture whose pixels change, shared by every tile it is on.
 */
export interface Animated {
  id: string;
  /** What it shows at a frame. */
  animate(ticks: Ticks): Src;
  /**
   * A river's or delta's picture is not composited per frame: its canvas is drawn straight from these (#410), the
   * water's frame through the shape, the pebbles under it, all in the tile's mask, which is `animate`'s recipe
   * without a canvas per shape and frame. The same pixels, up to rounding.
   */
  layers?: WaterLayers;
}

/** What a river's picture is made of: the water's frame is the only part that changes. */
export interface WaterLayers {
  /** The water's frame at a tick: an image file. */
  water(ticks: Ticks): string;
  /** Where the water is kept, at the water's alpha: its mask drawn at 0.9. */
  shape: Src;
  /** Drawn under the water. */
  under: Src;
  /** Where the whole is kept: the river's fade and the tile's own shape. */
  keep: Src;
}

export const isAnimated = (src: Src): src is Animated => typeof src !== 'string' && 'animate' in src;

/** What a picture shows at a frame: an animated one's image then, else itself. */
export const frameAt = (src: Src, ticks: Ticks): Src => (isAnimated(src) ? src.animate(ticks) : src);

/** Draw an image (scaled about the centre if asked), keep only where a mask is opaque, or cut away where it is. */
export type Step = { draw: Src; alpha?: number; scale?: number; fit?: [number, number] } | { mask: Src } | { cut: Src };

/**
 * Where an image sits on its tile, as TileViewer and MapViewer place it:
 * at the top left, bottom-aligned (overlays and forests, taller than a tile),
 * centred, centred but not reaching below the tile (settlements), or centred
 * and raised (units).
 */
export type Anchor = 'tile' | 'bottom' | 'center' | 'large' | 'unit';

export type Op =
  | {
      k: 'image';
      x: number;
      y: number;
      src: Src;
      at: Anchor;
      dim?: true;
      fade?: true;
      marker?: true;
      /** One of the animated base tiles' (MapViewer paints them first, below the rest), which animatedBase draws again. */
      base?: true;
      /**
       * Over the shader water (#409), what covers a water tile at the shore: its coast's sand, and the land and beach
       * its transitions bring onto it. The water's shallows and foam reach to where it shows.
       */
      shore?: true;
    }
  /** FreeCol's fog of war: 20% black over the tile's diamond. */
  | { k: 'fog'; x: number; y: number }
  /** A road to the neighbours with roads (RoadPainter), in color.map.road. */
  | { k: 'road'; x: number; y: number; dirs: Direction[]; color: number }
  /** A unit's occupation chip in its owner's colour, with a line per unit on the tile. */
  | { k: 'chip'; x: number; y: number; text: string; bg: number; fg: number; stack: number }
  /** A native settlement's chips in a row beside it, each the first chip's width plus 2 along, as TileViewer spaces them. */
  | { k: 'chips'; x: number; y: number; chips: { text: string; bg: number; fg: number }[]; dim?: true }
  /**
   * A colony's population in the tile's centre, in its production bonus's
   * color.map.productionBonus.N, and emphasised when the colony would rather grow.
   */
  | { k: 'population'; x: number; y: number; population: number; color: number; emph?: true; dim?: true }
  /** A settlement's name below the tile, in the owner's colour. */
  | { k: 'label'; x: number; y: number; name: string; rgb: number; dim?: true }
  /**
   * MapViewer's modern settlement label, across the tile's bottom edge: the name (and what the player's colony
   * builds) on the owner's colour at half alpha, with the population (italic when the colony would rather grow)
   * or a capital's star on its left, and the production bonus or the mission's cross on its right.
   */
  | {
      k: 'modernLabel';
      x: number;
      y: number;
      lines: string[];
      rgb: number;
      fg: number;
      left: { text: string; italic: boolean } | { capital: true } | null;
      right: { text: string } | { mission: { rgb: number; fg: number; expert: boolean } } | null;
      dim?: true;
    }
  /** A step of the active unit's path, centre to centre: green, or yellow if it ends on a later turn. */
  | { k: 'pathLine'; x: number; y: number; to: [number, number]; turns: number }
  /** A path step's mark in the tile's centre, with the turns to get there if any. */
  | { k: 'pathMark'; x: number; y: number; turns: number }
  /** The View menu's map grid: the tile's outline. */
  | { k: 'grid'; x: number; y: number }
  /** The View menu's borders: the sides of an owned tile (NE, SE, SW, NW) that face another owner, in the owner's colour. */
  | { k: 'border'; x: number; y: number; sides: Direction[]; rgb: number }
  /** The tile text option: the tile type's name, its owner or its region, in the tile's centre. */
  | { k: 'tileName'; x: number; y: number; name: string }
  /** The Debug menu's text over a tile (coordinates, colony value, AI missions): a line each, centred on the tile. */
  | { k: 'debugText'; x: number; y: number; lines: string[] }
  /** The Debug menu's AI defence map: a tile tinted in a colour. */
  | { k: 'tint'; x: number; y: number; rgb: number };

/** FreeCol's colony labels option: none, classic (the population in the settlement, the name below) or modern. */
export type ColonyLabels = 0 | 1 | 2;

export type { Direction };
/** All the directions, in FreeCol's order. */
export const DIRECTIONS: readonly Direction[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

// The map's resource keys, from map-keys.ts, where the families the map
// draws live: the prefixes are the ones build-art.ts copies the art of,
// so a key the map draws is never missing from the site.
const {
  tile: TILE,
  tileOverlay: TILE_OVERLAY,
  tileForest: TILE_FOREST,
  aboveTile: ABOVE_TILE,
  mask: MASK,
  productionBonus: PRODUCTION_BONUS,
  mission: MISSION,
  settlementChip: SETTLEMENT_CHIP,
  alarmChip: ALARM_CHIP,
} = MAP_KEY_FAMILIES;
const { tileMask: TILE_MASK, road: ROAD, cross: CROSS } = MAP_KEYS;

const BEACH = `${TILE}model.tile.beach`;
const RIVER_WATER = `${TILE}river.water`;
const RIVER_PEBBLES = `${TILE}river.pebbles`;
const UNEXPLORED = 'model.tile.unexplored';
/** ImageLibrary.getMissionChip's text colours if the Tileset has none: Java's Color.GRAY and BLACK. */
const MISSION_FG = { normal: 0x808080, expert: 0x000000 };

/** ImageLibrary.variationSeedUsing. */
const seedOf = (x: number, y: number) => x * 6841 + y * 7919;
const lower = (ds: Direction[]) =>
  ds
    .map((d) => d.toLowerCase())
    .sort()
    .join('_');
const terrainKey = (id: string) => `${TILE}${id}.center`;

/**
 * The Top-down view's size for a picture of the map's art on a tile (#530): FreeCol's art is made for a 128x64 diamond,
 * so a unit, a settlement or a resource is drawn smaller, centred in a tile-sized picture of its own.
 */
export const UNIT_FIT: [number, number] = [58, 58];
const SETTLEMENT_FIT: [number, number] = [56, 56];
const ITEM_FIT: [number, number] = [40, 40];
const fitted = (path: string, box: [number, number]): Recipe => ({
  id: `fit:${path}:${box.join('x')}`,
  size: [projection.tile.w, projection.tile.h],
  steps: [{ draw: path, fit: box }],
});

/** What draws a unit on its tile: its image, the first of its keys the art has, then its occupation chip. */
export function unitOps(u: Unit, res: Resources): Op[] {
  const { x, y, rgb, chip, fg, stack, fade } = u;
  const key = u.keys.find((k) => res.has(k));
  const ops: Op[] = [];
  const fadeNow = fade ? { fade: true as const } : {};
  if (key && currentView() === 'topdown')
    ops.push({ k: 'image', x, y, src: fitted(res.path(key)!, UNIT_FIT), at: 'center', ...fadeNow });
  else if (key) ops.push({ k: 'image', x, y, src: res.path(key)!, at: 'unit', ...fadeNow });
  ops.push({ k: 'chip', x, y, text: chip, bg: rgb, fg, stack });
  return ops;
}

/**
 * The frames of the terrain animations, in ticks (TileViewer counts 125 ms as one): water, which is the
 * ocean and its beaches, and rivers, with the deltas. The first frame, 0, is the still map.
 */
export interface Ticks {
  water: number;
  river: number;
}

/** Which of the terrain animates: none, the water, or the water and the rivers too. */
export type TerrainAnimation = 'off' | 'water' | 'all';

/** The terrain's animation frame time in milliseconds, TileViewer's. */
export const TICK_MS = 125;

/** Still water and rivers: the first frame. */
export const STILL: Ticks = { water: 0, river: 0 };

/**
 * How the map draws its water (the ocean, lakes and high seas; not rivers): FreeCol's painted frames, or a surface a
 * shader colours under the tiles (#409, map-water.ts), over which the water tiles draw only their coasts' sand.
 */
export type WaterDrawing = 'flipbook' | 'surface';

/**
 * A mask made by map.ts rather than loaded: opaque along the tile's side facing `d`, fading to nothing at the line
 * through its centre. A river's mouth over the shader water fades out with it.
 */
export const FADE = 'fade:';
export const fadeFrom = (d: Direction): string => `${FADE}${d}`;

/**
 * The map's draw operations without its units, which a move that changes only units leaves as they were. The
 * scene is `base`, `below`, the units, then `above`.
 */
export interface StaticScene {
  topRivers?: RiverNet;
  /** The animated base tiles, marked `base`, which MapViewer paints first. */
  base: Op[];
  /** The terrain, transitions, fog, items and settlements, under the units. */
  below: Op[];
  /** Over the units: the art above the tiles and the settlement labels. */
  above: Op[];
}

/** The scene's static part: everything but the units. */
export function staticScene(
  map: MapView,
  res: Resources,
  colonyLabels: ColonyLabels = 1,
  water: WaterDrawing = 'flipbook',
): StaticScene {
  const { ops, baseEnd, unitsAt, topRivers } = build(map, res, colonyLabels, water);
  return { topRivers, base: ops.slice(0, baseEnd), below: ops.slice(baseEnd, unitsAt), above: ops.slice(unitsAt) };
}

/** The scene's units in `map.units` order, which go between the static scene's `below` and `above`. */
export const unitScene = (map: MapView, res: Resources): Op[] => map.units.flatMap((u) => unitOps(u, res));

/** The fields of a map view the static scene is drawn from: all that scene() reads but the units. */
export const STATIC_FIELDS = [
  'w',
  'h',
  'types',
  'tiles',
  'seen',
  'fog',
  'rivers',
  'roads',
  'items',
  'settlements',
] as const satisfies readonly (keyof MapView)[];

/** Whether two plain JSON values are the same. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  for (const k of ka) if (!same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  return true;
}

/**
 * Whether two map views draw the same static scene, so differ at most in their units. What the player sees now
 * matters only while the fog of war shows.
 */
export function sameStaticScene(a: MapView, b: MapView): boolean {
  if (a === b) return true;
  for (const k of STATIC_FIELDS) {
    if (k === 'seen' && a.fog === false && b.fog === false) continue;
    if (!same(a[k], b[k])) return false;
  }
  return true;
}

/**
 * What gives the static scene of a map view: the one it gave last, the same object, while the map views differ
 * only in their units, else a new one.
 */
export function staticScenes(): (
  map: MapView,
  res: Resources,
  colonyLabels: ColonyLabels,
  water?: WaterDrawing,
) => StaticScene {
  let kept: {
    map: MapView;
    res: Resources;
    colonyLabels: ColonyLabels;
    water: WaterDrawing;
    view: MapViewKind;
    scene: StaticScene;
  } | null = null;
  return (map, res, colonyLabels, water = 'flipbook') => {
    if (
      kept &&
      kept.res === res &&
      kept.colonyLabels === colonyLabels &&
      kept.water === water &&
      kept.view === currentView() &&
      sameStaticScene(kept.map, map)
    )
      return kept.scene;
    kept = { map, res, colonyLabels, water, view: currentView(), scene: staticScene(map, res, colonyLabels, water) };
    return kept.scene;
  };
}

/** The map's draw operations; the animated water's pictures are Animated (frameAt gives one frame). */
export function scene(map: MapView, res: Resources, colonyLabels: ColonyLabels = 1): Op[] {
  const { base, below, above } = staticScene(map, res, colonyLabels);
  return [...base, ...below, ...unitScene(map, res), ...above];
}

/**
 * Which pass of the map's drawing an op is in: each loop over the tiles is one, and the settlements' labels another.
 * A picture may cover any tile round it, so what draws the map in pieces draws each pass for all of them before the
 * next (map-tilemap.ts).
 */
export const passOf = new WeakMap<Op, number>();

/**
 * The scene's operations but the units, and where they go: after the animated base tiles (the first `baseEnd`,
 * marked `base`), at `unitsAt`.
 */
function build(
  map: MapView,
  res: Resources,
  colonyLabels: ColonyLabels,
  waterDrawing: WaterDrawing,
): { ops: Op[]; baseEnd: number; unitsAt: number; topRivers?: RiverNet } {
  const { w, h } = map;
  const ops: Op[] = [];
  /** The Top-down view (#530): placeholder terrain, flat colours, in place of the Isometric view's art. */
  const top = currentView() === 'topdown';

  /** A tile's place in the row-major per-tile strings and lookups. */
  const index = (x: number, y: number) => y * w + x;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;
  const step = (x: number, y: number, d: Direction): [number, number] | null => {
    const [nx, ny] = neighbourOnScreen(x, y, d);
    return inside(nx, ny) ? [nx, ny] : null;
  };
  const typeAt = (x: number, y: number): TileType | null => {
    const c = map.tiles.charCodeAt(index(x, y)) - 65;
    return c >= 0 ? map.types[c] : null;
  };
  const explored = (p: [number, number] | null) => !!p && typeAt(...p) !== null;
  /** Tile.isLand: unexplored tiles have no type, so are not land. */
  const land = (p: [number, number] | null) => !!p && !!typeAt(...p)?.land;
  /** Drawn as seen: in sight, or anywhere when the fog of war does not show. */
  const seen = (x: number, y: number) => map.fog === false || map.seen[index(x, y)] === '1';

  const rivers = new Map<number, { magnitude: number; style: string; mask: string }>();
  for (const [x, y, magnitude, style, mask] of map.rivers) rivers.set(index(x, y), { magnitude, style, mask });
  const riverAt = (p: [number, number] | null) => (p ? rivers.get(index(...p)) : undefined);
  const roads = new Set(map.roads.map(([x, y]) => index(x, y)));

  const first = (keys: string[]) => keys.find((k) => res.has(k));

  /** Image with its alpha cut to a mask (ImageUtils.imageWithAlphaFromMask). */
  const masked = (img: Src, mask: Src): Recipe => ({
    id: `mask:${srcId(img)}:${srcId(mask)}`,
    steps: [{ draw: img }, { mask }],
  });

  /** ImageResource.getVariationNumberForTick: the frame of an animation's art. */
  const frame = (key: string, tick: number) => tick % res.variations(key);

  // BeachTileAnimationImageCreator: the beach, with the ocean over it except
  // where the mask for the land sides cuts it away, and over that again by an
  // alpha that goes up and down with the frame.
  const beachKey = (dirs: Direction[]) => {
    const pre = lower(dirs.filter((d) => projection.isFace(d)));
    return lower(dirs.filter((d) => projection.isFace(d) || pre === '' || !pre.includes(d.toLowerCase())));
  };
  const water = (x: number, y: number, type: TileType, ticks: Ticks): Src | null => {
    const n = frame(terrainKey(type.id), ticks.water);
    const ocean = res.path(terrainKey(type.id), n);
    if (!ocean) return null;
    const dirs = DIRECTIONS.filter((d) => land(step(x, y, d)));
    const key = beachKey(dirs);
    const beach = res.path(BEACH);
    const mask = res.path(`${MASK}beach.${key}`);
    const tileMask = res.path(TILE_MASK);
    if (dirs.length === 0 || !beach || !mask || !tileMask) return ocean;
    const over = masked(ocean, mask);
    const alpha = 0.05 * (n <= 10 ? n : 10 - (n - 10));
    return {
      id: `beach:${ocean}:${key}`,
      steps: [{ draw: beach }, { draw: over }, ...(alpha > 0 ? [{ draw: over, alpha }] : []), { mask: tileMask }],
    };
  };

  /**
   * Under the shader water (#409), a coast's sand: FreeCol's beach where the beach's mask cuts its ocean away, so the
   * water shows through where FreeCol's painted ocean would be. Open water draws nothing.
   */
  const sand = (x: number, y: number): Recipe | null => {
    const dirs = DIRECTIONS.filter((d) => land(step(x, y, d)));
    if (!dirs.length) return null;
    const key = beachKey(dirs);
    const beach = res.path(BEACH);
    const mask = res.path(`${MASK}beach.${key}`);
    const tileMask = res.path(TILE_MASK);
    if (!beach || !mask || !tileMask) return null;
    return { id: `sand:${beach}:${mask}`, steps: [{ draw: beach }, { cut: mask }, { mask: tileMask }] };
  };

  // BaseTileTransitionImageCreator at normal quality: nice corners, no mask variations.
  const transition = (x: number, y: number, d: Direction, nice: boolean): Recipe | null => {
    const tile: [number, number] = [x, y];
    const b = step(x, y, d);
    if (!b || !explored(b) || !explored(tile)) return null;
    const type = typeAt(x, y)!;
    const btype = typeAt(...b)!;
    const special = nice && (d === 'NW' || d === 'SE');
    if (type === btype && !special) return null;
    const imageKey = land(b) || !land(tile) ? terrainKey(btype.id) : BEACH;
    const image = res.path(imageKey);
    const own = res.path(terrainKey(type.id));
    const mask = res.path(`${MASK}${d.toLowerCase()}`);
    if (!image || !own || !mask) return null;
    if (image === own && !special) return null;
    const src = res.path(imageKey, 0)!;
    if (!special) return { id: `transition:${image}:${mask}`, steps: [{ draw: src }, { mask }] };

    const beachNe = specialBeach(tile, b, 'NE');
    const beachSw = specialBeach(tile, b, 'SW');
    const steps: Step[] = [];
    if (land(tile) || land(b)) steps.push({ draw: src });
    else {
      for (const [on, dir] of [
        [beachNe, 'ne'],
        [beachSw, 'sw'],
      ] as const) {
        const beach = res.path(BEACH, 0);
        const beachMask = res.path(`${MASK}special.beach.${dir}`);
        if (on && beach && beachMask) steps.push({ draw: masked(beach, beachMask) });
      }
    }
    for (const t of [transition(...b, 'NE', false), transition(...b, 'SW', false)]) if (t) steps.push({ draw: t });
    steps.push({ mask });
    const ne = step(...b, 'NE');
    const sw = step(...b, 'SW');
    const id = [image, ne ? typeAt(...ne)?.id : null, sw ? typeAt(...sw)?.id : null, beachNe, beachSw, mask];
    return { id: `corner:${id.join(':')}`, steps };
  };
  const specialBeach = (tile: [number, number], b: [number, number], d: Direction) =>
    !land(tile) && !land(b) && (land(step(...tile, d)) || land(step(...b, d)));
  const transitions = (x: number, y: number) => {
    for (const d of ['NE', 'SW', 'NW', 'SE'] as Direction[]) {
      const t = transition(x, y, d, true);
      // Over the shader water, a water tile's transitions (the land and the beach reaching onto it) are shore too.
      const coast = waterDrawing === 'surface' && !land([x, y]) && DIRECTIONS.some((n) => land(step(x, y, n)));
      const shore = coast ? { shore: true as const } : {};
      if (t) ops.push({ k: 'image', x, y, src: t, at: 'tile', ...shore });
    }
  };

  // TileViewer.hasRiverDelta: water with a river flowing in from the land.
  const deltas = (x: number, y: number): Direction[] =>
    land([x, y]) || !explored([x, y])
      ? []
      : projection.faces.filter((d) => {
          const b = step(x, y, d);
          const river = land(b) ? riverAt(b) : undefined;
          return !!river && Number(river.style[projection.faces.indexOf(mapGrid.opposite(d))] ?? 0) > 0;
        });
  // DeltaAnimationImageCreator: the pebbles in their mask, the river water in its, both kept in the tile's.
  const delta = (d: Direction, ticks: Ticks): Recipe | null => {
    const dir = d.toLowerCase();
    const [pebbles, waterImg, waterMask, pebblesMask, tileMask] = [
      res.path(RIVER_PEBBLES),
      res.path(RIVER_WATER, frame(RIVER_WATER, ticks.river)),
      res.path(`${MASK}river.delta.${dir}`),
      res.path(`${MASK}river.delta.pebbles.${dir}`),
      res.path(TILE_MASK),
    ];
    if (!pebbles || !waterImg || !waterMask || !pebblesMask || !tileMask) return null;
    // Over the shader water, the river's own water fades out from the land it comes from, so the river runs into the
    // sea or lake as one body of water rather than ending in a patch of FreeCol's darker river water.
    const fading = waterDrawing === 'surface';
    const water: Src = fading
      ? { id: `mouth:${waterImg}:${dir}`, steps: [{ draw: waterImg }, { mask: waterMask }, { mask: fadeFrom(d) }] }
      : masked(waterImg, waterMask);
    return {
      id: `delta:${waterImg}:${dir}${fading ? ':fading' : ''}`,
      steps: [{ draw: masked(pebbles, pebblesMask) }, { draw: water, alpha: 0.9 }, { mask: tileMask }],
    };
  };

  /** A mask drawn at the river water's alpha, 0.9, which the water is kept in. */
  const faded = (mask: Src): Recipe => ({ id: `faded:${srcId(mask)}`, steps: [{ draw: mask, alpha: 0.9 }] });
  const deltaLayers = (d: Direction): WaterLayers | null => {
    const dir = d.toLowerCase();
    const [pebbles, waterMask, pebblesMask, tileMask] = [
      res.path(RIVER_PEBBLES),
      res.path(`${MASK}river.delta.${dir}`),
      res.path(`${MASK}river.delta.pebbles.${dir}`),
      res.path(TILE_MASK),
    ];
    if (!pebbles || !waterMask || !pebblesMask || !tileMask) return null;
    return {
      water: (t) => res.path(RIVER_WATER, frame(RIVER_WATER, t.river))!,
      shape: faded(waterMask),
      under: masked(pebbles, pebblesMask),
      keep: tileMask,
    };
  };

  // RiverAnimationImageCreator: river water and pebbles in
  // the shape of the river's mask, fading out at a slightly larger mask.
  const river = (x: number, y: number, ticks: Ticks): Recipe | null => {
    const r = riverAt([x, y])!;
    const conns = projection.faces.filter((_, i) => r.style[i] !== '0');
    const shape = lower(conns);
    const minor = r.magnitude <= 1 ? '.minor' : '';
    const toMajor =
      r.magnitude > 1
        ? []
        : conns.filter((d) => {
            const n = step(x, y, d);
            return !!n && ((riverAt(n)?.magnitude ?? 0) > 1 || (land([x, y]) && !land(n)));
          });
    const [pebbles, waterImg, base, tileMask] = [
      res.path(RIVER_PEBBLES),
      res.path(RIVER_WATER, frame(RIVER_WATER, ticks.river)),
      res.path(`${MASK}river${minor}${shape ? '.' + shape : ''}`),
      res.path(TILE_MASK),
    ];
    if (!pebbles || !waterImg || !base || !tileMask) return null;
    const extra = toMajor.map((d) => res.path(`${MASK}river.to_major.${d.toLowerCase()}`)).filter((m) => m !== null);
    const mask: Src = extra.length
      ? { id: `riverMask:${base}:${extra.join(',')}`, steps: [base, ...extra].map((m) => ({ draw: m })) }
      : base;
    const larger: Recipe = {
      id: `larger:${srcId(mask)}`,
      steps: [{ draw: mask, scale: 1.25 }, { draw: mask }],
    };
    return {
      id: `river:${waterImg}:${srcId(mask)}`,
      steps: [{ draw: pebbles }, { draw: masked(waterImg, mask), alpha: 0.9 }, { mask: larger }, { mask: tileMask }],
    };
  };
  const riverLayers = (x: number, y: number): WaterLayers | null => {
    const recipe = river(x, y, STILL);
    if (!recipe) return null;
    // river()'s own steps, taken apart: the pebbles, the masked water, the larger mask, the tile's mask.
    const [under, shape, larger, tileMask] = [
      (recipe.steps[0] as { draw: Src }).draw,
      ((recipe.steps[1] as { draw: Recipe }).draw.steps[1] as { mask: Src }).mask,
      (recipe.steps[2] as { mask: Src }).mask,
      (recipe.steps[3] as { mask: Src }).mask,
    ];
    return {
      water: (t) => res.path(RIVER_WATER, frame(RIVER_WATER, t.river))!,
      shape: faded(shape),
      under,
      keep: { id: `keep:${srcId(larger)}:${srcId(tileMask)}`, steps: [{ draw: larger }, { mask: tileMask }] },
    };
  };

  /** The pass the ops pushed now are in, and how many ops have their pass noted. */
  let pass = 0;
  let noted = 0;
  const endPass = () => {
    for (; noted < ops.length; noted++) passOf.set(ops[noted], pass);
    pass++;
  };
  /** A pass over the tiles, row by row. */
  const each = (f: (x: number, y: number) => void) => {
    projection.eachTile(w, h, f);
    endPass();
  };
  const terrain = (x: number, y: number, type: TileType | null) => {
    const src = res.forSeed(terrainKey(type?.id ?? UNEXPLORED), seedOf(x, y));
    if (src) ops.push({ k: 'image', x, y, src, at: 'tile' });
  };
  /** Every tile's ground, for the painted ground: worked out the first time a tile asks. */
  let codes: string | null = null;
  let shades: string | null = null;
  let net: RiverNet | null = null;
  /** The Top-down view's terrain: a flat colour and a marker for the type, with the river's lines (topdown-art.ts). */
  const flat = (x: number, y: number) => {
    const type = typeAt(x, y);
    const look = lookOf(type);
    const r = riverAt([x, y]);
    const river = r ? riverSides(r.style, projection.faces) || '-' : '';
    if (type && paintedGround()) {
      // The painted ground (topdown-terrain.ts), with its rivers over it (topdown-rivers.ts).
      // Its trees, hills and mountains are sprites (topdown-sprites.ts).
      codes ??= groundCodes(w, h, typeAt);
      shades ??= shadeCodes(w, h, typeAt);
      ops.push({ k: 'image', x, y, src: paintedSrc(codes, shades, w, h, x, y), at: 'tile' });
      net ??= riverNet(w, h, codes, map.rivers);
      const over = riverSrc(net, x, y);
      // A whole tile's picture like the ground: the next tile's ground overlaps this one's edge, and so must its river.
      if (over) ops.push({ k: 'image', x, y, src: over, at: 'tile' });
    } else ops.push({ k: 'image', x, y, src: flatSrc(look.colour, look.marker, river), at: 'tile' });
  };
  const animated = (x: number, y: number) => {
    const type = typeAt(x, y);
    return !!type && (!type.land || !!riverAt([x, y]));
  };

  /**
   * A picture that changes with the frame, as one Animated picture: its id is the still frame's, so tiles that show
   * the same thing (all the open ocean of a type, a beach of the same shape) share it. Art with one frame stays a
   * plain picture.
   */
  const animatedSrc = (at: (ticks: Ticks) => Src | null, layers?: () => WaterLayers | null): Src | null => {
    const still = at(STILL);
    const next = at({ water: 1, river: 1 });
    if (!still || !next || srcId(next) === srcId(still)) return still;
    return { id: `anim:${srcId(still)}`, animate: (ticks) => at(ticks) ?? still, layers: layers?.() ?? undefined };
  };

  // MapViewer paints the animated base tiles below the rest: water with its
  // beaches and deltas, and land with a river.
  if (!top)
    each((x, y) => {
      const type = typeAt(x, y);
      if (!type) return;
      if (!type.land) {
        if (waterDrawing === 'surface') {
          const src = sand(x, y);
          if (src) ops.push({ k: 'image', x, y, src, at: 'tile', shore: true });
        } else {
          const src = animatedSrc((t) => water(x, y, type, t));
          if (src) ops.push({ k: 'image', x, y, src, at: 'tile' });
        }
        const ds = deltas(x, y);
        if (ds.length) transitions(x, y);
        for (const d of ds) {
          const src = animatedSrc(
            (t) => delta(d, t),
            () => deltaLayers(d),
          );
          if (src) ops.push({ k: 'image', x, y, src, at: 'tile' });
        }
      } else if (riverAt([x, y])) {
        terrain(x, y, type);
        transitions(x, y);
        const src = animatedSrc(
          (t) => river(x, y, t),
          () => riverLayers(x, y),
        );
        if (src) ops.push({ k: 'image', x, y, src, at: 'tile' });
      }
    });
  for (const op of ops) if (op.k === 'image') op.base = true;
  const baseEnd = ops.length;
  each((x, y) => {
    if (top) flat(x, y);
    else if (!animated(x, y)) terrain(x, y, typeAt(x, y));
  });
  if (!top)
    each((x, y) => {
      if (explored([x, y]) && !riverAt([x, y]) && !deltas(x, y).length) transitions(x, y);
    });
  each((x, y) => {
    if (explored([x, y]) && !seen(x, y)) ops.push({ k: 'fog', x, y });
  });
  each((x, y) => {
    if (top || !explored([x, y])) return;
    for (const d of DIRECTIONS) {
      const n = step(x, y, d);
      if (!n || explored(n)) continue;
      const src = res.forSeed(`${TILE}${UNEXPLORED}.border.${d}`, seedOf(x, y));
      if (src) ops.push({ k: 'image', x, y, src, at: 'tile' });
    }
  });

  // TileViewer.displayTileItems and the settlement, per explored tile.
  const itemsAt = new Map<number, { z: number; op: () => void }[]>();
  const addItem = (x: number, y: number, z: number, op: () => void) => {
    const i = index(x, y);
    itemsAt.set(i, [...(itemsAt.get(i) ?? []), { z, op }]);
  };
  const roadColor = res.color(ROAD);
  for (const [x, y, z] of map.roads) {
    addItem(x, y, z, () =>
      ops.push({
        k: 'road',
        x,
        y,
        dirs: DIRECTIONS.filter((d) => {
          const n = step(x, y, d);
          return !!n && roads.has(index(...n));
        }),
        color: roadColor,
      }),
    );
  }
  for (const [x, y, z, kind, key] of map.items) {
    const src = res.path(key);
    const dim = seen(x, y) ? {} : { dim: true as const };
    // The Top-down view draws what is centred on the tile, smaller; what fills a diamond does not fit a square.
    if (src && top) {
      if (kind !== 'tile')
        addItem(x, y, z, () => ops.push({ k: 'image', x, y, src: fitted(src, ITEM_FIT), at: 'center', ...dim }));
    } else if (src)
      addItem(x, y, z, () => ops.push({ k: 'image', x, y, src, at: kind === 'tile' ? 'tile' : 'center', ...dim }));
  }
  const settlements = new Map(map.settlements.map((s) => [index(s.x, s.y), s]));
  each((x, y) => {
    const type = typeAt(x, y);
    if (!type) return;
    const dim = seen(x, y) ? {} : { dim: true as const };
    const items = (itemsAt.get(index(x, y)) ?? []).sort((a, b) => a.z - b.z);
    const upTo = (z: number) => {
      while (items.length && items[0].z < z) items.shift()!.op();
    };
    upTo(100);
    const overlay = top ? null : res.forSeed(`${TILE_OVERLAY}${type.id}`, seedOf(x, y));
    if (overlay) ops.push({ k: 'image', x, y, src: overlay, at: 'bottom', ...dim });
    upTo(200);
    if (type.forested && !top) {
      const r = riverAt([x, y]);
      const styled = r && `${TILE_FOREST}${type.id}.s${r.mask === '0000' ? '0100' : r.mask}`;
      const src = res.path(styled && res.has(styled) ? styled : `${TILE_FOREST}${type.id}`);
      if (src) ops.push({ k: 'image', x, y, src, at: 'bottom', ...dim });
    }
    upTo(Infinity);
    const s = settlements.get(index(x, y));
    const key = s && first(s.keys);
    if (s && key) {
      if (top) ops.push({ k: 'image', x, y, src: fitted(res.path(key)!, SETTLEMENT_FIT), at: 'center', ...dim });
      else ops.push({ k: 'image', x, y, src: res.path(key)!, at: 'large', ...dim });
      // TileViewer.displaySettlementWithChipsOrPopulationNumber: the number with classic labels, the chips
      // unless modern.
      const { rgb, population, bonus, sizeChange, chips } = s;
      const emph = sizeChange > 0 ? { emph: true as const } : {};
      const color = res.color(`${PRODUCTION_BONUS}${bonus}`);
      if (population >= 0 && colonyLabels === 1)
        ops.push({ k: 'population', x, y, population, color, ...emph, ...dim });
      if (chips && colonyLabels !== 2) ops.push({ k: 'chips', x, y, chips: nativeChips(rgb, chips), ...dim });
    }
  });

  // ImageLibrary's settlement, mission and alarm chips.
  function nativeChips(rgb: number, { capital, fg, mission, alarm }: Chips) {
    const chips = [{ text: res.string(`${SETTLEMENT_CHIP}${capital ? 'capital' : 'normal'}`), bg: rgb, fg }];
    if (mission) {
      const kind = mission.expert ? 'expert' : 'normal';
      const crossFg = res.color(`${MISSION}${kind}`, MISSION_FG[kind]);
      chips.push({ text: res.string(CROSS), bg: mission.rgb, fg: crossFg });
    }
    if (alarm) {
      const text = res.string(`${ALARM_CHIP}${alarm.worthScouting ? 'contacted' : 'scouted'}`);
      chips.push({ text, bg: rgb, fg: alarm.fg });
    }
    return chips;
  }

  // The units go here: over the settlements, under what is above the tiles.
  const unitsAt = ops.length;

  each((x, y) => {
    const type = typeAt(x, y);
    const src = type && !top && res.forSeed(`${ABOVE_TILE}${type.id}`, seedOf(x, y));
    if (src) ops.push({ k: 'image', x, y, src, at: 'center' });
  });

  for (const s of map.settlements) {
    const { x, y, rgb, name } = s;
    if (!explored([x, y]) || colonyLabels === 0) continue;
    const dim = seen(x, y) ? {} : { dim: true as const };
    if (colonyLabels === 1) {
      ops.push({ k: 'label', x, y, name, rgb, ...dim });
      continue;
    }
    // MapViewer.displaySettlementLabels, modern.
    const own = s.building ? [s.building] : [];
    const left =
      s.population >= 0
        ? { text: String(s.population), italic: s.sizeChange > 0 }
        : s.chips?.capital
          ? { capital: true as const }
          : null;
    const mission = s.chips?.mission;
    const right =
      s.population >= 0 && s.own && s.bonus !== 0
        ? { text: s.bonus > 0 ? `+${s.bonus}` : String(s.bonus) }
        : mission
          ? { mission: { rgb: mission.rgb, fg: foregroundOf(mission.rgb), expert: mission.expert } }
          : null;
    ops.push({
      k: 'modernLabel',
      x,
      y,
      lines: [name, ...own],
      rgb,
      fg: s.fg ?? foregroundOf(rgb),
      left,
      right,
      ...dim,
    });
  }
  endPass();
  return { ops, baseEnd, unitsAt, topRivers: net ?? undefined };
}

/**
 * What MapViewer draws over the map: the cursor (image.tile.unitSelect on
 * the active unit, tileSelect on a selected tile), then the active unit's
 * path, as displayPath does: the lines, then the marks.
 */
export function overlay(cursor: Cursor | null, path: PathStep[] | null, res: Resources): Op[] {
  const ops: Op[] = [];
  const src = cursor && res.path(cursor.kind === 'unit' ? `${TILE}unitSelect` : `${TILE}tileSelect`);
  if (cursor && src)
    ops.push({
      k: 'image',
      x: cursor.at[0],
      y: cursor.at[1],
      src,
      at: 'center',
      marker: true,
    });
  // displayPath draws nothing for a path of one step, and no line through a step off the map.
  if (!path || path.length < 2) return ops;
  for (let i = 1; i < path.length; i++) {
    const [from, to] = [path[i - 1], path[i]];
    if (from && to) ops.push({ k: 'pathLine', x: from[0], y: from[1], to: [to[0], to[1]], turns: to[2] });
  }
  for (const step of path) if (step) ops.push({ k: 'pathMark', x: step[0], y: step[1], turns: step[2] });
  return ops;
}

/**
 * The operations of an overlay that blink: the cursor. The unit cursor blinks with the active unit in FreeCol's
 * style; the tile cursor, shown when no unit is left to move, always blinks, so the player sees where they are.
 * They are drawn on a layer of their own, between the overlay and the units.
 */
export const isCursorMarker = (op: Op): boolean => op.k === 'image' && op.marker === true;

/** ImageLibrary.makeForegroundColor: black on a light colour, white on a dark one. */
export const foregroundOf = (rgb: number): number =>
  ((rgb >> 16) & 0xff) * 0.3 + ((rgb >> 8) & 0xff) * 0.59 + (rgb & 0xff) * 0.11 >= 126 ? 0x000000 : 0xffffff;

/** The tile text option (displayTileText): nothing, the tile type's name, its owner or its region. */
export type TileText = 0 | 1 | 2 | 3;

/** The View menu's display switches. */
export interface ViewModes {
  grid: boolean;
  borders: boolean;
  tileText: TileText;
}

export const NO_MODES: ViewModes = { grid: false, borders: false, tileText: 0 };

/** What the View menu's switches add to the map: the grid, the borders between owners, the tiles' names. */
export function viewModeOps(
  map: Pick<MapView, 'w' | 'h' | 'types' | 'tiles' | 'owners' | 'players' | 'regions' | 'regionNames'>,
  modes: ViewModes,
): Op[] {
  const ops: Op[] = [];
  if (!modes.grid && !modes.borders && !modes.tileText) return ops;
  const { w, h } = map;
  projection.eachTile(w, h, (x, y) => {
    const i = y * w + x;
    if (modes.grid) ops.push({ k: 'grid', x, y });
    if (modes.borders) {
      const owner = map.players[map.owners.charCodeAt(i) - 65];
      if (owner) {
        const sides = projection.faces.filter((d) => {
          const [nx, ny] = neighbourOnScreen(x, y, d);
          const other = nx >= 0 && ny >= 0 && nx < w && ny < h ? map.owners.charCodeAt(ny * w + nx) : Number.NaN;
          return other !== map.owners.charCodeAt(i);
        });
        if (sides.length) ops.push({ k: 'border', x, y, sides, rgb: owner.rgb });
      }
    }
    // TileViewer.displayOptionalTileText.
    const name =
      modes.tileText === 1
        ? map.types[map.tiles.charCodeAt(i) - 65]?.name
        : modes.tileText === 2
          ? map.players[map.owners.charCodeAt(i) - 65]?.name
          : modes.tileText === 3
            ? map.regionNames?.[(map.regions?.charCodeAt(i) ?? 0) - 65]
            : undefined;
    if (name) ops.push({ k: 'tileName', x, y, name });
  });
  return ops;
}

export const srcId = (src: Src) => (typeof src === 'string' ? src : src.id);

/**
 * What the Debug menu has the map show over its tiles, as the Engine worked it out (DebugInspection.overlay):
 * text at tiles ([x, y, text]; a line each) and tints of tiles ([x, y, rgb]).
 */
export interface DebugOverlay {
  labels: readonly (readonly [number, number, string])[];
  tints: readonly (readonly [number, number, number])[];
}

export const NO_OVERLAY: DebugOverlay = { labels: [], tints: [] };

/** MapViewer.displayDebugAiDefensiveMap's tint: Color(r, g, b, 150) on the tile's fog shape. */
export const TINT_ALPHA = 150 / 255;

/** The operations of the Debug menu's overlay: the tints, then the text over them. */
export function debugOverlayOps(overlay: DebugOverlay): Op[] {
  return [
    ...overlay.tints.map(([x, y, rgb]): Op => ({ k: 'tint', x, y, rgb })),
    ...overlay.labels.map(([x, y, text]): Op => ({ k: 'debugText', x, y, lines: text.split('\n') })),
  ];
}
