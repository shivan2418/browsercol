// @vitest-environment jsdom
import { Buffer, BufferUsage, Container, Rectangle, Texture } from 'pixi.js';
import { Tilemap, TilemapGeometry } from '@pixi/tilemap';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  Atlas,
  CHUNK,
  ChunkLayer,
  ChunkTilemap,
  chunkOf,
  chunkOrder,
  staticDrawing,
  type ChunkBackend,
  type Item,
  type Page,
} from './map-tilemap';
import { H, W, mapGrid, projection } from './projection';

describe('staticDrawing', () => {
  it('draws the static layers as tilemaps on WebGL, and as sprites on the Canvas and WebGPU renderers', () => {
    expect(staticDrawing({ name: 'webgl' })).toBe('tilemap');
    expect(staticDrawing({ name: 'canvas' })).toBe('sprites');
    expect(staticDrawing({ name: 'webgpu' })).toBe('sprites');
  });
});

describe('chunkOf', () => {
  const key = (x: number, y: number) => chunkOf(x, y).join();

  it('puts 16 by 16 tiles of the grid in a chunk', () => {
    const counts = new Map<string, number>();
    for (let y = 0; y < 200; y++) for (let x = 0; x < 100; x++) counts.set(key(x, y), (counts.get(key(x, y)) ?? 0) + 1);
    expect(Math.max(...counts.values())).toBe(CHUNK * CHUNK);
  });

  it('puts the tiles behind a tile on the screen (its grid N, NW and W neighbours) in its chunk or one drawn before it', () => {
    // A tile's picture spills onto the tiles behind it, so it must be drawn after them.
    const chunk = (x: number, y: number) => {
      const [cu, cv] = chunkOf(x, y);
      return { cu, cv };
    };
    for (let y = 2; y < 80; y++)
      for (let x = 1; x < 60; x++) {
        for (const [bx, by] of (['N', 'NW', 'W'] as const).map((d) => mapGrid.neighbour(x, y, d)))
          expect(chunkOrder(chunk(bx, by), chunk(x, y))).toBeLessThanOrEqual(0);
      }
  });
});

const pic = (w = W, h = H) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const fakePage = (): Page => ({
  g: { clearRect: () => {}, drawImage: () => {} },
  texture: { source: { update: () => {} } } as unknown as Texture,
});

describe('ChunkLayer', () => {
  const grass = pic();
  const water = [pic(), pic()];
  // Tile (0,0) at the map's top left, as for a map one row tall.
  const at = (x: number, y: number) => projection.origin(x, y, 1);
  const item = (x: number, y: number, p: HTMLCanvasElement): [[number, number], Item] => {
    const [ox, oy] = at(x, y);
    const name = p === grass ? 'g' : water.indexOf(p);
    return [[x, y], { key: `i${name},${x},${y}`, pic: p, x: ox, y: oy, dim: false, tile: true, box: [ox, oy, W, H] }];
  };
  const setup = () => {
    const built: string[] = [];
    const released: string[] = [];
    const flushed: number[] = [];
    const backend: ChunkBackend = {
      // What it builds stands for a tilemap, which it lets go of.
      build: (c) => {
        built.push(c.key);
        c.maps = [{} as Tilemap];
      },
      release: (c) => {
        released.push(c.key);
        c.maps = [];
      },
      // How many chunks were built before each flush.
      flush: () => flushed.push(built.length),
      rescale: () => {},
    };
    const root = new Container();
    // The idle work waits until the test runs it.
    const idle: ((more: () => boolean) => void)[] = [];
    const layer = new ChunkLayer(root, backend, (work) => idle.push(work));
    const draw = (items: [[number, number], Item][]) => {
      layer.begin();
      for (const [t, it] of items) layer.push(t, 0, it);
      layer.end();
    };
    return { built, released, flushed, idle, root, layer, draw };
  };
  // Tile (0,0) and tile (40,0), in chunks far apart.
  const scene = (w: HTMLCanvasElement) => [item(0, 0, grass), item(0, 0, w), item(40, 0, grass)];
  const all = new Rectangle(-99999, -99999, 999999, 999999);

  it('builds the chunks on the screen, and the others once they come on it', () => {
    const { built, layer, draw } = setup();
    layer.setView(new Rectangle(0, 0, 300, 300), new Rectangle(0, 0, 300, 300));
    draw(scene(water[0]));
    expect(built).toEqual([chunkOf(0, 0).join()]);
    layer.setView(new Rectangle(...at(40, 0), 300, 300), new Rectangle(...at(40, 0), 300, 300));
    expect(built).toEqual([chunkOf(0, 0).join(), chunkOf(40, 0).join()]);
  });

  it('sends what a refresh built to the GPU once', () => {
    const { flushed, layer, draw } = setup();
    layer.setView(all, all);
    draw(scene(water[0]));
    expect(flushed).toEqual([2]);
    layer.setView(all, all);
    expect(flushed).toEqual([2]);
  });

  it('builds the chunks near the screen when the page is idle, nearest first, as much as there is time for', () => {
    const { built, flushed, idle, layer, draw } = setup();
    // Tiles (0,0), (20,0) and (40,0), in three chunks along a row; the screen on the first.
    const view = new Rectangle(0, 0, 300, 300);
    layer.setView(view, all, all);
    vi.useFakeTimers();
    draw([item(0, 0, grass), item(40, 0, grass), item(20, 0, grass)]);
    expect(built).toEqual([chunkOf(0, 0).join()]);
    // Nothing waits for idle time until the view has been still a moment, so nothing is built mid-drag (#420).
    expect(idle.length).toBe(0);
    vi.advanceTimersByTime(120);
    expect(idle.length).toBe(1);
    // No time to spare: one chunk, the nearer, and the rest waits for the next idle time.
    idle.shift()!(() => false);
    expect(built).toEqual([chunkOf(0, 0).join(), chunkOf(20, 0).join()]);
    expect(flushed).toEqual([1, 2]);
    vi.advanceTimersByTime(120);
    expect(idle.length).toBe(1);
    idle.shift()!(() => true);
    expect(built).toEqual([chunkOf(0, 0).join(), chunkOf(20, 0).join(), chunkOf(40, 0).join()]);
    expect(idle.length).toBe(0);
    // Coming on the screen, they are built already.
    layer.setView(all, all, all);
    expect(built.length).toBe(3);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('builds nothing ahead beyond what it is told to, nor what it would let go of', () => {
    const { built, idle, layer, draw } = setup();
    const view = new Rectangle(0, 0, 300, 300);
    layer.setView(view, view, all);
    draw(scene(water[0]));
    expect(idle.length).toBe(0);
    layer.setView(view, all);
    expect([built.length, idle.length]).toEqual([1, 0]);
  });

  it('shows a chunk when only what spills off its tiles is on the screen', () => {
    const { built, layer, draw } = setup();
    const [[t, tall]] = [item(0, 4, grass)];
    // A picture of tile (0,4) reaching 200 pixels up, over the tiles behind it.
    tall.box = [tall.x, tall.y - 200, W, H + 200];
    const view = new Rectangle(tall.x, tall.y - 200, 50, 50);
    layer.setView(view, view);
    draw([[t, tall]]);
    expect(built).toEqual([chunkOf(0, 4).join()]);
  });

  it('builds again only a chunk whose drawings changed', () => {
    const { built, layer, draw } = setup();
    layer.setView(all, all);
    draw(scene(water[0]));
    built.length = 0;
    draw(scene(water[0]));
    expect(built).toEqual([]);
    // Ground explored or a forest cleared: another picture on tile (40,0).
    draw([item(0, 0, grass), item(0, 0, water[0]), item(40, 0, water[1])]);
    expect(built).toEqual([chunkOf(40, 0).join()]);
  });

  it('gives the pictures of the chunks on the screen, and moves its count on as more come on it', () => {
    const { layer, draw } = setup();
    const near = new Rectangle(0, 0, 300, 300);
    layer.setView(near, all);
    draw(scene(water[0]));
    const shown = layer.shownPictures();
    expect([shown.size, shown.has(grass), shown.has(water[0])]).toEqual([2, true, true]);
    const v = layer.shownVersion;
    layer.setView(near, all);
    expect(layer.shownVersion).toBe(v);
    layer.setView(all, all);
    expect(layer.shownVersion).toBeGreaterThan(v);
  });

  it('lets go of a built chunk once it is well off the screen, and builds it again when it comes back', () => {
    const { built, released, layer, draw } = setup();
    layer.setView(all, all);
    draw(scene(water[0]));
    const far = new Rectangle(90000, 90000, 10, 10);
    layer.setView(far, far);
    expect(released.toSorted()).toEqual([chunkOf(0, 0).join(), chunkOf(40, 0).join()].toSorted());
    built.length = 0;
    layer.setView(all, all);
    expect(built.toSorted()).toEqual(released.toSorted());
  });

  /** A layer whose fake backend notes which chunk each part it builds is. */
  const keyed = () => {
    const keys = new Map<Container, string>();
    const root = new Container();
    const layer = new ChunkLayer(root, {
      build: (c) => c.parts.forEach((part) => part && keys.set(part, c.key)),
      release: () => {},
      flush: () => {},
      rescale: () => {},
    });
    layer.setView(all, all);
    return { keys, root, layer };
  };

  it('stacks the chunks back to front', () => {
    const { keys, root, layer } = keyed();
    layer.begin();
    // One pass: the tiles row by row.
    for (const [t, it] of [item(0, 0, grass), item(40, 2, grass), item(20, 30, grass), item(5, 31, grass)])
      layer.push(t, 0, it);
    layer.end();
    expect(root.children).toHaveLength(1);
    const order = root.children[0].children.map((c) => keys.get(c)!.split(',').map(Number));
    expect(order).toHaveLength(4);
    const sums = order.map(([u, v]) => u + v);
    expect(sums).toEqual(sums.toSorted((a, b) => a - b));
  });

  it("draws a pass for every chunk before the next pass, as a mountain's foot covers the ground in front of it", () => {
    const { keys, root, layer } = keyed();
    layer.begin();
    // The ground of tiles (0,0) and (40,2), in two chunks, in one pass, then the items over them in the next.
    [item(0, 0, grass), item(40, 2, grass), item(0, 0, water[0]), item(40, 2, water[1])].forEach(([t, it], i) =>
      layer.push(t, i < 2 ? 0 : 1, it),
    );
    layer.end();
    expect(root.children).toHaveLength(2);
    const chunks = (n: number) => root.children[n].children.map((c) => keys.get(c));
    expect(chunks(0)).toEqual(chunks(1));
    expect(chunks(0)).toHaveLength(2);
  });
});

describe('Atlas', () => {
  it('sends the GPU only the part of a page drawn on since it was last sent', () => {
    const sent: string[] = [];
    let can = true;
    const page = (): Page => ({
      ...fakePage(),
      texture: { source: { update: () => sent.push('page') } } as unknown as Texture,
      upload: (x, y, w, h) => {
        if (can) sent.push(`${x},${y} ${w}x${h}`);
        return can;
      },
    });
    const atlas = new Atlas(512, 8, page);
    const [a, b] = [atlas.acquire(pic(), false)!, atlas.acquire(pic(), false)!];
    atlas.flush();
    // A new page goes whole.
    expect(sent).toEqual(['page']);
    sent.length = 0;
    // Two pictures side by side in a row are one part.
    atlas.repaint([a.pic, b.pic]);
    expect(sent).toEqual([`${a.slot.x},${a.slot.y} ${a.slot.w + b.slot.w}x${a.slot.h}`]);
    sent.length = 0;
    atlas.flush();
    expect(sent).toEqual([]);
    // A page that cannot send a part is sent whole.
    can = false;
    atlas.repaint([a.pic]);
    expect(sent).toEqual(['page']);
  });

  it('holds each picture once, however many chunks draw it', () => {
    const atlas = new Atlas(512, 8, fakePage);
    const p = pic();
    const a = atlas.acquire(p, true)!;
    const b = atlas.acquire(p, true)!;
    expect(b).toBe(a);
    expect(atlas.size.pictures).toBe(1);
    // The same picture drawn as a whole tile and as itself are two entries: the tile's is drawn bleeding.
    expect(atlas.acquire(p, false)).not.toBe(a);
  });

  it("gives a picture's room back once no chunk draws it, so the water's frames do not fill the atlas", () => {
    const atlas = new Atlas(512, 1, fakePage);
    let frame = pic();
    let e = atlas.acquire(frame, true)!;
    // Many more frames than a 512-pixel page holds, each let go of when the next is drawn.
    for (let i = 0; i < 500; i++) {
      const next = pic();
      const n = atlas.acquire(next, true)!;
      expect(n).not.toBeNull();
      atlas.release(e);
      [frame, e] = [next, n];
    }
    expect(atlas.size).toEqual({ pictures: 1, pages: 1 });
  });

  it('keeps a picture another chunk still draws', () => {
    const atlas = new Atlas(512, 8, fakePage);
    const p = pic();
    const e = atlas.acquire(p, true)!;
    atlas.acquire(p, true);
    atlas.release(e);
    expect(atlas.acquire(p, true)).toBe(e);
  });

  it('leaves a picture out, rather than failing, once its pages are full', () => {
    const atlas = new Atlas(256, 1, fakePage);
    const kept = Array.from({ length: 20 }, () => atlas.acquire(pic(), true));
    expect(kept.filter((e) => e === null).length).toBeGreaterThan(0);
    expect(atlas.size.pages).toBe(1);
  });
});

describe('ChunkTilemap', () => {
  /** What @pixi/tilemap's pipe gives a tilemap to make its vertex buffer with. */
  const indices = new Buffer({ data: new Uint16Array(12), usage: BufferUsage.INDEX });
  const plugin = { createVb: () => new TilemapGeometry(indices), checkIndexBuffer: () => {} };
  const map = () => {
    const m = new ChunkTilemap([Texture.WHITE, Texture.WHITE]);
    m.tile(0, 0, 0, { u: 0, v: 0, tileWidth: 1, tileHeight: 1 });
    m.tile(1, 10, 0, { u: 0, v: 0, tileWidth: 1, tileHeight: 1 });
    return m;
  };

  it('sends the texture numbers as floats, which WebGL 1 can take', () => {
    const m = map();
    m.updateBuffer(plugin as never);
    const self = m as unknown as { vb: TilemapGeometry; vbArray: Float32Array };
    expect(self.vb.attributes.aTextureId.format).toBe('float32');
    // 4 vertices a tile, 13 floats a vertex, the texture number the 11th.
    const ids = [0, 1, 2, 3, 4, 5, 6, 7].map((v) => self.vbArray[v * 13 + 10]);
    expect(ids).toEqual([0, 0, 0, 0, 1, 1, 1, 1]);
    // Written again without new tiles, the floats stay floats.
    m.updateBuffer(plugin as never);
    expect(self.vbArray[4 * 13 + 10]).toBe(1);
  });

  it('draws with its transform within its render group, not the world transform that holds the group again', () => {
    const group = new Container({ isRenderGroup: true });
    const m = map();
    group.addChild(m);
    expect(m.worldTransform).toBe(m.relativeGroupTransform);
    expect(m.worldTransform).not.toBe(group.worldTransform);
  });
});
