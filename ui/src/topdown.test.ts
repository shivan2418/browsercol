import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { resources } from './resources';
import {
  currentView,
  isometric,
  mapGrid,
  neighbourOnScreen,
  projection,
  setView,
  T,
  topDown,
  boxTop,
  nameTop,
  type Direction,
} from './projection';
import { staticScene, UNIT_FIT, unitScene, type MapView, type Op, type Recipe } from './tileset';
import fs from 'node:fs';
import path from 'node:path';
import { drawFlat, flatSrc, FLAT, hasColour, lookOf, riverSides } from './topdown-art';
import { riverAtlas, riverNet } from './topdown-rivers';
import { initialView, reduce, switchView, type MapFacts, type ViewEvent } from './view';

it('tapers the three headwaters and carries them into one shared outlet at a four-way junction', () => {
  const { stretches } = riverNet(4, 3, 'aaaaaaaoaaaa', [
    [1, 0, 1, '0010'],
    [0, 1, 1, '0100'],
    [1, 2, 1, '1000'],
    [1, 1, 2, '1211'],
    [2, 1, 2, '0202'],
  ]);
  for (const i of [1, 4, 9]) expect(stretches.get(i)![0].widths[0]).toBe(0);
  const junction = stretches.get(5)!;
  const outlet = junction.find((s) => s.to[0] > 1.8)!;
  expect(junction.filter((s) => s.to[0] > 1.8)).toHaveLength(1);
  for (const arm of junction.filter((s) => s !== outlet)) {
    expect(arm.to).toEqual(outlet.from);
    expect(arm.far[1]).toBe(outlet.far[0]);
    expect(arm.widths[2]).toBe(outlet.widths[0]);
  }
});

it('feeds both outlets at the same point when a tributary enters a delta', () => {
  const n = riverNet(3, 2, 'ooaaaa', [
    [0, 1, 1, '1100'],
    [1, 1, 1, '1101'],
    [2, 1, 1, '0001'],
  ]);
  const delta = n.stretches.get(4)!;
  const incoming = delta.find((s) => s.from[0] > 1.8)!;
  expect(
    delta.filter(
      (s) =>
        s !== incoming && s.from[0] === incoming.to[0] && s.from[1] === incoming.to[1] && s.far[0] === incoming.far[1],
    ),
  ).toHaveLength(2);
});

it('cuts both beaches when a single river tile drains north and east', () => {
  const n = riverNet(3, 2, 'aoaaao', [
    [0, 1, 1, '0100'],
    [1, 1, 2, '2201'],
  ]);
  const { positions } = riverAtlas(n, 512)!;
  const corners = positions.flatMap((x, i) => (i % 8 === 0 ? [[x, positions[i + 1]]] : []));
  expect(corners).toContainEqual([64, 0]);
  expect(corners).toContainEqual([128, 64]);
});

it('keeps a disconnected channel fresh beside a sea outlet', () => {
  const n = riverNet(3, 2, 'aaaaoa', [
    [0, 0, 1, '0100'],
    [1, 0, 1, '0101'],
    [2, 0, 1, '0001'],
    [0, 1, 1, '0100'],
  ]);
  const { data, cols } = riverAtlas(n, 512)!;
  // The length of the packed current is one in fresh water.
  let min = 1;
  for (let y = 0; y < 64; y++)
    for (let x = 65; x < 129; x++) {
      const i = 4 * (y * cols + x);
      if (data[i] < 128) min = Math.min(min, Math.hypot(data[i + 1] - 127.5, data[i + 2] - 127.5) / 127.5);
    }
  expect(min).toBeGreaterThan(0.99);
});

it("takes on the lake's water toward a lake's lip, and none of it upstream", () => {
  const n = riverNet(4, 1, 'aaal', [
    [0, 0, 1, '0100'],
    [1, 0, 1, '0101'],
    [2, 0, 1, '0101'],
  ]);
  const { data, cols } = riverAtlas(n, 512)!;
  // How near still water the channel is, 0 to 1, at a point of the atlas: the length of its phase vector.
  const still = (x: number, y: number) => {
    const i = 4 * (y * cols + x);
    return data[i] < 128 ? (1 - Math.hypot(data[i + 1] - 127.5, data[i + 2] - 127.5) / 127.5) / 0.75 : -1;
  };
  const along = (quadX: number, quadY: number, x: number) => {
    let most = -1;
    for (let y = 0; y < 65; y++) most = Math.max(most, still(quadX * 65 + x, quadY * 65 + y));
    return most;
  };
  // Two quads to a row: the first tile is far upstream, the third runs into the lake.
  expect(along(0, 0, 8)).toBeLessThan(0.02);
  expect(along(0, 1, 60)).toBeGreaterThan(0.75);
  expect(along(0, 1, 60)).toBeGreaterThan(along(0, 1, 10));
});

it('shares bank and current samples on both sides of a river crossing', () => {
  const n = riverNet(3, 1, 'aao', [
    [0, 0, 1, '0100'],
    [1, 0, 1, '0101'],
  ]);
  expect(riverAtlas(n, 64)).toBeNull();
  const { data, cols } = riverAtlas(n, 512)!;
  let wet = 0;
  for (let y = 0; y <= 64; y++) {
    const i = 4 * (cols * y + 64);
    expect(data.slice(i, i + 4)).toEqual(data.slice(i + 4, i + 8));
    if (data[i] < 128) wet++;
  }
  expect(wet).toBeGreaterThan(3);
  expect(wet).toBeLessThan(10);
});

afterEach(() => {
  setView('isometric');
  vi.unstubAllGlobals();
});

// The Top-down view (#530): 64x64 squares, north up, the map a rectangle.
describe('the top-down projection', () => {
  const [w, h] = [7, 5];

  it('puts tile (x, y) at (x, y) times 64, and the whole map in a rectangle', () => {
    expect(topDown.tile).toEqual({ w: 64, h: 64 });
    expect(topDown.origin(3, 2, h)).toEqual([192, 128]);
    expect(topDown.centre(3, 2, h)).toEqual([224, 160]);
    expect(topDown.mapSize(w, h)).toEqual([448, 320]);
    expect(topDown.blockSize()).toEqual([192, 192]);
    expect(topDown.block(2, 1)).toEqual([128, 64]);
  });

  it('round-trips every tile through its middle and the points near its corners', () => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [cx, cy] = topDown.centre(x, y, h);
        for (const [dx, dy] of [
          [0, 0],
          [31, 31],
          [-31, -31],
          [31, -31],
          [-31, 31],
        ])
          expect(topDown.tileAt(w, h, cx + dx, cy + dy)).toEqual([x, y]);
      }
    }
  });

  it('hits the tile by its box, and nothing off the map', () => {
    expect(topDown.tileAt(w, h, 0, 0)).toEqual([0, 0]);
    expect(topDown.tileAt(w, h, 63.9, 63.9)).toEqual([0, 0]);
    expect(topDown.tileAt(w, h, 64, 0)).toEqual([1, 0]);
    expect(topDown.tileAt(w, h, 447, 319)).toEqual([6, 4]);
    expect(topDown.tileAt(w, h, 448, 10)).toBeNull();
    expect(topDown.tileAt(w, h, 10, 320)).toBeNull();
    expect(topDown.tileAt(w, h, -1, 10)).toBeNull();
    expect(topDown.tileAt(w, h, 10, -1)).toBeNull();
  });

  it("keeps the camera on the map's rectangle, and says how far down the rows a point is", () => {
    expect(topDown.keepOn(w, h, [100, 100])).toEqual([100, 100]);
    expect(topDown.keepOn(w, h, [-50, 900])).toEqual([0, 320]);
    expect(topDown.keepOn(w, h, [9000, -5])).toEqual([448, 0]);
    expect(topDown.rowFraction(h, 100, 0)).toBe(0);
    expect(topDown.rowFraction(h, 100, 160)).toBeCloseTo(0.5);
    expect(topDown.rowFraction(h, 100, 999)).toBe(1);
  });

  it('draws the tiles row by row, all inside the map size', () => {
    const seen: [number, number][] = [];
    topDown.eachTile(3, 2, (x, y) => seen.push([x, y]));
    expect(seen).toEqual([
      [0, 0],
      [1, 0],
      [2, 0],
      [0, 1],
      [1, 1],
      [2, 1],
    ]);
    const [mw, mh] = topDown.mapSize(w, h);
    topDown.eachTile(w, h, (x, y) => {
      const [ox, oy] = topDown.origin(x, y, h);
      expect(ox).toBeGreaterThanOrEqual(0);
      expect(ox + T).toBeLessThanOrEqual(mw);
      expect(oy + T).toBeLessThanOrEqual(mh);
    });
  });

  it('has no turn between the grid and the screen: the neighbour in a direction is where it shows', () => {
    setView('topdown');
    expect(currentView()).toBe('topdown');
    const dirs: Direction[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    for (const d of dirs) {
      expect(projection.onScreen(d)).toBe(d);
      expect(projection.inGrid(d)).toBe(d);
      expect(neighbourOnScreen(4, 4, d)).toEqual(mapGrid.neighbour(4, 4, d));
    }
    // On the screen a neighbour's middle is a tile away in that direction: N is up, E is right.
    const at = (x: number, y: number) => projection.centre(x, y, 9);
    const [cx, cy] = at(4, 4);
    for (const d of dirs) {
      const [nx, ny] = neighbourOnScreen(4, 4, d);
      const [px, py] = at(nx, ny);
      expect([Math.sign(px - cx), Math.sign(py - cy)]).toEqual(mapGrid.neighbour(0, 0, d));
    }
    expect(projection.faces).toEqual(['N', 'E', 'S', 'W']);
    expect(projection.isFace('N')).toBe(true);
    expect(projection.isFace('NE')).toBe(false);
  });

  it('outlines a tile as a square in its box, and a smaller one about the same middle', () => {
    expect(topDown.outline([64, 128])).toEqual([
      [64, 128],
      [128, 128],
      [128, 192],
      [64, 192],
    ]);
    expect(topDown.outline([0, 0], 64, 0.5)).toEqual([
      [16, 16],
      [48, 16],
      [48, 48],
      [16, 48],
    ]);
    // The minimap's tile is `width` wide.
    expect(topDown.outline([8, 8], 4)[2]).toEqual([12, 12]);
  });

  it("gives the sides' ends and middles and the places roads and rivers leave by", () => {
    expect(topDown.edge('N')).toEqual([
      [0, 0],
      [64, 0],
    ]);
    expect(topDown.edge('E')).toEqual([
      [64, 0],
      [64, 64],
    ]);
    expect(topDown.edgeMidpoint('S')).toEqual([0, 32]);
    expect(topDown.edgeMidpoint('W')).toEqual([-32, 0]);
    expect(topDown.anchor('N')).toEqual([32, 0]);
    expect(topDown.anchor('E')).toEqual([64, 32]);
    expect(topDown.anchor('SE')).toEqual([64, 64]);
    expect(topDown.anchor('NW')).toEqual([0, 0]);
  });

  it('measures how far in a tile a point is: 0 at the middle, 1 on the square', () => {
    expect(topDown.inset(32, 32)).toBe(0);
    expect(topDown.inset(0, 32)).toBe(1);
    expect(topDown.inset(64, 0)).toBe(1);
    expect(topDown.fromAbove(3, 5)).toEqual([3, 5]);
  });

  it('counts a step by the stride: an edge step is as long here as in the Isometric view', () => {
    // An edge step is (64, 0) here and (64, 32) there, which are half of each view's stride.
    expect(topDown.stride).toEqual({ w: 2 * T, h: 2 * T });
    expect(isometric.stride).toEqual({ w: 128, h: 64 });
  });
});

describe('settlement labels', () => {
  it('sit inside the square tile along its bottom edge in the Top-down view, and as before in the Isometric one', () => {
    // Isometric: the name's top at the tile's bottom, the box centred on it.
    expect(nameTop(100, 13)).toBe(164);
    expect(boxTop(100, 20)).toBe(154);
    setView('topdown');
    expect(nameTop(100, 13)).toBe(100 + 64 - 15);
    expect(boxTop(100, 20)).toBe(144);
    // Both end inside the tile's box.
    expect(nameTop(100, 13) + 13).toBeLessThanOrEqual(164);
    expect(boxTop(100, 20) + 20).toBeLessThanOrEqual(164);
  });
});

describe('switching the Map view', () => {
  const facts = (more: Partial<MapFacts> = {}): MapFacts => ({
    w: 20,
    h: 20,
    types: [],
    tiles: '',
    owners: '',
    players: [],
    active: null,
    activeUnit: null,
    ...more,
  });
  const events: ViewEvent[] = [
    { k: 'map', map: facts() },
    { k: 'resize', width: 640, height: 480 },
  ];
  const play = (...more: ViewEvent[]) => [...events, ...more].reduce(reduce, initialView);

  it('keeps the camera on the tile it was centred on, both ways', () => {
    const at: [number, number] = [5, 11];
    const iso = play({ k: 'centre', at: projection.centre(...at, 20) });
    const top = switchView(iso, 'topdown');
    expect(currentView()).toBe('topdown');
    expect(top.centre).toEqual(topDown.centre(...at, 20));
    const back = switchView(top, 'isometric');
    expect(currentView()).toBe('isometric');
    expect(back.centre).toEqual(isometric.centre(...at, 20));
  });

  it('does nothing when the view is on that already', () => {
    const v = play();
    expect(switchView(v, 'isometric')).toBe(v);
  });

  it('lets the camera reach every edge of the rectangle, at every zoom, by pan and by centre', () => {
    const top = switchView(play(), 'topdown');
    const [mw, mh] = [20 * T, 20 * T];
    for (const zoom of [0.5, 1, 2]) {
      let v = reduce(top, { k: 'zoomTo', zoom, at: [320, 240] });
      const [hw, hh] = [320 / zoom, 240 / zoom];
      // A pan far to each side: the view's edge meets the map's, and a pan back moves it again.
      const left = reduce(v, { k: 'pan', dx: 1e6, dy: 0 });
      expect(left.centre[0]).toBeCloseTo(Math.min(hw, mw / 2));
      const right = reduce(v, { k: 'pan', dx: -1e6, dy: 0 });
      expect(right.centre[0]).toBeCloseTo(Math.max(mw - hw, mw / 2));
      const up = reduce(v, { k: 'pan', dx: 0, dy: 1e6 });
      expect(up.centre[1]).toBeCloseTo(Math.min(hh, mh / 2));
      const down = reduce(v, { k: 'pan', dx: 0, dy: -1e6 });
      expect(down.centre[1]).toBeCloseTo(Math.max(mh - hh, mh / 2));
      // Resting at the right edge scrolls on from short of it, and stops at it.
      // (A map no wider than the view stays in its middle.)
      if (mw <= 2 * hw) continue;
      v = reduce(right, { k: 'pan', dx: 30 * zoom, dy: 0 });
      expect(v.centre[0]).toBeLessThan(right.centre[0]);
      expect(reduce(v, { k: 'pan', dx: -30 * zoom, dy: 0 }).centre[0]).toBeCloseTo(right.centre[0]);
    }
  });

  it("keeps the camera on the map's rectangle in the Top-down view", () => {
    const top = switchView(play(), 'topdown');
    const far = reduce(top, { k: 'centre', at: [90000, -90000] });
    expect(far.centre[0]).toBeLessThanOrEqual(20 * T);
    expect(far.centre[1]).toBeGreaterThanOrEqual(0);
  });
});

describe('the placeholder art', () => {
  const type = (id: string, land = true, forested = false) => ({ id: `model.tile.${id}`, land, forested });

  it('gives each terrain a colour, and hills, mountains, forest and marsh a marker', () => {
    expect(lookOf(type('hills')).marker).toBe('hills');
    expect(lookOf(type('mountains')).marker).toBe('mountains');
    expect(lookOf(type('mixedForest', true, true)).marker).toBe('forest');
    expect(lookOf(type('swamp')).marker).toBe('marsh');
    expect(lookOf(type('plains')).marker).toBe('none');
    expect(lookOf(type('plains')).colour).not.toBe(lookOf(type('ocean', false)).colour);
    // A type it has no colour for is told apart by land and water.
    expect(lookOf(type('unheardOf', true)).colour).not.toBe(lookOf(type('unheardOf', false)).colour);
    expect(lookOf(null).colour).toBe(0);
  });

  it("gives every tile type of the classic rules a colour of its own, none near the colony panel's paper", () => {
    const spec = fs.readFileSync(
      path.resolve(import.meta.dirname, '../../freecol/data/rules/classic/specification.xml'),
      'utf8',
    );
    const types = [...spec.matchAll(/<tile-type\s+id="([^"]+)"([^>]*)>/g)].map((m) => ({
      id: m[1],
      land: !/is-water="true"/.test(m[2]),
      forested: /is-forest="true"/.test(m[2]),
    }));
    expect(types.length).toBeGreaterThanOrEqual(23);
    for (const t of types) {
      const { colour } = lookOf(t);
      // Forests share one colour; the others are listed.
      expect(t.forested || hasColour(t.id), t.id).toBe(true);
      expect(colour, t.id).toBeGreaterThan(0);
      // Paper is about 0xf0e4c4: no tile's colour is that light in all three channels.
      expect(Math.min((colour >> 16) & 255, (colour >> 8) & 255, colour & 255), t.id).toBeLessThan(0xd8);
    }
    expect(lookOf(types.find((t) => t.id.endsWith('arctic'))!).marker).toBe('ice');
    // A type the rules do not have still gets one, by land and water.
    expect(lookOf({ id: 'mod.tile.moss', land: true, forested: false }).colour).toBeGreaterThan(0);
  });

  it('names the picture by what it shows, and draws it a tile big', () => {
    const name = flatSrc(0x7bbd4c, 'hills', riverSides('1010', ['N', 'E', 'S', 'W']));
    expect(name).toBe(`${FLAT}7bbd4c:hills:NS`);
    expect(riverSides('0000', ['N', 'E', 'S', 'W'])).toBe('');
    // A canvas that takes any drawing call and keeps the fills it was asked for.
    const fills: unknown[] = [];
    const context = new Proxy(
      {},
      {
        get: (_, key) => (typeof key === 'string' && key !== 'fillStyle' ? () => {} : undefined),
        set: (_, key, value) => {
          if (key === 'fillStyle') fills.push(value);
          return true;
        },
      },
    );
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
    const pic = drawFlat(name);
    expect([pic.width, pic.height]).toEqual([T, T]);
    // The ground first, in the type's colour.
    expect(fills[0]).toBe('rgb(123, 189, 76)');
  });
});

describe('the top-down scene', () => {
  const props = `
image.unit.model.unit.caravel=resources/caravel.png
image.tileitem.model.resource.ore=resources/ore.png
image.tileoverlay.model.tile.hills=resources/hills0.png
image.tile.model.tile.plains.center=resources/plains0.png
color.map.road=urn:color:0x804000
`;
  const res = resources(
    [{ dir: 'default', props }],
    ['caravel', 'ore', 'hills0', 'plains0'].map((f) => `default/resources/${f}.png`),
  );
  const map: MapView = {
    w: 3,
    h: 2,
    turn: 'Spring 1492',
    turnLabel: 'Spring 1492',
    nation: 'model.nation.dutch',
    statusLine: '',
    ourTurn: true,
    colonial: true,
    europe: true,
    types: [
      { id: 'model.tile.plains', land: true, forested: false, name: 'Plains' },
      { id: 'model.tile.ocean', land: false, forested: false, name: 'Ocean' },
      { id: 'model.tile.hills', land: true, forested: false, name: 'Hills' },
    ],
    tiles: 'ABC' + 'A.A',
    seen: '111' + '110',
    owners: '......',
    players: [],
    rivers: [[0, 0, 1, '0100', '0000']],
    roads: [[0, 1, 150]],
    items: [
      [2, 0, 400, 'centered', 'image.tileitem.model.resource.ore'],
      [0, 0, 300, 'tile', 'image.tileitem.model.resource.ore'],
    ],
    settlements: [],
    units: [
      { x: 1, y: 0, keys: ['image.unit.model.unit.caravel'], rgb: 0xff8000, chip: '-', fg: 0, stack: 1, fade: false },
    ],
    active: [1, 0],
    activeUnit: null,
  };
  const of = (ops: Op[], x: number, y: number) => ops.filter((op) => op.x === x && op.y === y);
  const imageSrc = (op: Op | undefined) => (op?.k === 'image' ? op.src : undefined);
  const isFlat = (op: Op) => op.k === 'image' && typeof op.src === 'string' && op.src.startsWith(FLAT);
  const ground = () => {
    const s = staticScene(map, res);
    return [...s.base, ...s.below, ...s.above];
  };

  it('draws a flat tile for every tile, with no animated base, transitions or art for diamonds', () => {
    setView('topdown');
    expect(staticScene(map, res).base).toEqual([]);
    const tiles = ground().filter(isFlat);
    expect(tiles).toHaveLength(6);
    for (const op of tiles) expect(op.k === 'image' && op.at).toBe('tile');
    // The river on (0, 0), whose style 0100 crosses the E side; the unexplored (1, 1) is black.
    expect(imageSrc(of(tiles, 0, 0)[0])).toBe(flatSrc(lookOf(map.types[0]).colour, 'none', 'E'));
    expect(imageSrc(of(tiles, 1, 1)[0])).toBe(flatSrc(0, 'none', ''));
    // No diamond overlay for the hills: they are marked on the tile.
    expect(ground().some((op) => imageSrc(op) === 'default/resources/hills0.png')).toBe(false);
  });

  it('draws what is centred on a tile smaller, centred, and leaves out what fills a diamond', () => {
    setView('topdown');
    const fitted = (x: number, y: number) => of(ground(), x, y).filter((op) => !isFlat(op) && op.k === 'image');
    expect(fitted(2, 0)).toHaveLength(1);
    const op = fitted(2, 0)[0];
    expect(op.k === 'image' && op.at).toBe('center');
    const src = imageSrc(op);
    expect(typeof src !== 'string' && src?.id).toContain('fit:');
    // The item that fills a tile on (0, 0) is left out.
    expect(fitted(0, 0)).toHaveLength(0);
  });

  it('draws the road, and the units fitted on the tile', () => {
    setView('topdown');
    expect(of(ground(), 0, 1).some((op) => op.k === 'road')).toBe(true);
    const unit = unitScene(map, res).find((op) => op.k === 'image');
    expect(unit?.k === 'image' && unit.at).toBe('center');
  });

  it('fits a unit to most of the square, whatever its shape, never past it', () => {
    setView('topdown');
    expect(UNIT_FIT[0]).toBeGreaterThanOrEqual(48);
    expect(UNIT_FIT[1]).toBeGreaterThanOrEqual(48);
    expect(Math.max(...UNIT_FIT)).toBeLessThanOrEqual(64);
    const unit = unitScene(map, res).find((op) => op.k === 'image');
    const recipe = (unit?.k === 'image' ? unit.src : null) as Recipe;
    expect(recipe.size).toEqual([64, 64]);
    expect(recipe.steps[0]).toMatchObject({ fit: UNIT_FIT });
  });

  it('draws the Isometric scene as before in the other view', () => {
    // Without the river, whose art the test's few pictures leave out.
    const iso = staticScene({ ...map, rivers: [] }, res);
    expect(iso.below.some((op) => imageSrc(op) === 'default/resources/plains0.png')).toBe(true);
    expect([...iso.base, ...iso.below, ...iso.above].some(isFlat)).toBe(false);
  });
});
