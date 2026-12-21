// How long the Top-down view's painted terrain takes to draw (prototype): a big revealed map opened in the Top-down
// view, timed until its tiles' pictures stop being made, with a shot in .cache/topdown-time.png.
// Run in the web image:
//   DEV_VARIANT=web ./dev.sh node ui/scripts/topdown-time.ts [--slow 4] [--at 60,40]
import fs from 'node:fs';
import path from 'node:path';
import { browserNames, launchBrowser, waitForResult } from './common.ts';
import { dist, serveDist } from './serve-dist.ts';

const arg = (name: string, or: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : or;
};
const slow = Number(arg('slow', '1'));
const at = arg('at', '').split(',').map(Number);
// --url http://…/: shoot a running dev server and not the last build, so a change needs no build to be seen.
const server = arg('url', '') ? { url: arg('url', ''), close: () => {} } : await serveDist();
const browser = await launchBrowser(browserNames()[0]);
const [vw, vh] = arg('size', '1366x768').split('x').map(Number);
const page = await browser.newPage({ viewport: { width: vw, height: vh } });
page.on('pageerror', (e) => console.log('page error:', e.message));
// --still: the terrain animations option off, as a baseline: nothing moves, so nothing is drawn while idle.
if (process.argv.includes('--still'))
  await page.addInitScript(() =>
    localStorage.setItem('freecol.prefs', JSON.stringify({ freecol: { 'model.option.useTerrainAnimations': false } })),
  );
// The game starts in the Isometric view at full speed; only the switch to Top-down, which is what is timed, is slowed.
await page.goto(
  `${server.url}?skipstart&preset=${arg('preset', 'pan-large')}${process.argv.includes('--grid') ? '&tdgrid' : ''}${process.argv.includes('--tour') ? '&tdlabel' : ''}${arg('map', '') ? `&map=${arg('map', '')}` : ''}${process.argv.includes('--label') ? '&tdlabel' : ''}${process.argv.includes('--xy') ? '&tdxy' : ''}${arg('core', '') ? `&tdcore=${arg('core', '')}` : ''}${arg('ranges', '') ? `&tdranges=${arg('ranges', '')}` : ''}${arg('sample', '') ? `&tdsample=${arg('sample', '')}` : ''}${arg('river', '') ? `&tdriver=${arg('river', '')}` : ''}${arg('surf', '') === 'off' ? '&tdsurf=0' : ''}`,
);
await waitForResult(page, 900000);
await new Promise((ok) => setTimeout(ok, 3000));
if (slow > 1) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
}
// --iso: stay in the Isometric view, FreeCol's own art, to shoot the same place for comparison.
const iso = process.argv.includes('--iso');
if (!iso) await page.selectOption('#map-view', 'topdown');
const stats = () =>
  page.evaluate(
    () => (window as unknown as { __td?: { tiles: number; plain: number; from: number; to: number } }).__td,
  );
let last = -1;
for (let quiet = iso ? 4 : 0; quiet < 4;) {
  await new Promise((ok) => setTimeout(ok, 500));
  const s = await stats();
  quiet = s && s.tiles === last ? quiet + 1 : 0;
  last = s?.tiles ?? -1;
}
const end = (await stats()) ?? { tiles: 0, plain: 0, from: 0, to: 0 };
console.log(
  `cpu x${slow}: ${end.tiles} tiles, ${end.plain} of them plain, drawn in ${((end.to - end.from) / 1000).toFixed(1)} s`,
);
if (at.length === 2) {
  await page.evaluate(
    ([x, y]) => (window as unknown as { fcReveal: (x: number, y: number) => unknown }).fcReveal(x, y),
    at,
  );
  await new Promise((ok) => setTimeout(ok, 1500));
}
if (at.length === 2 && !iso)
  console.log(
    await page.evaluate(([x, y]) => {
      const c = (globalThis as unknown as { __tdCodes: { w: number; codes: string } }).__tdCodes;
      let rows = '';
      for (let dy = -5; dy <= 5; dy++) rows += `${c.codes.slice((y + dy) * c.w + x - 8, (y + dy) * c.w + x + 9)}\n`;
      return rows;
    }, at),
  );
await page.mouse.move(503, 371);
await page.waitForTimeout(300);
console.log(
  'tile under the pointer:',
  await page
    .locator('#tile-at')
    .textContent()
    .catch(() => null),
  '|',
  await page
    .locator('#tile-ground')
    .textContent({ timeout: 1000 })
    .catch(() => null),
  '|',
  await page
    .locator('#tile-art')
    .textContent({ timeout: 1000 })
    .catch(() => null),
);
console.log('tree sprites placed:', await page.evaluate(() => (globalThis as { __tdTrees?: number }).__tdTrees));
// --columns d: where mountains on that ground code stand two above each other with none beside them.
if (arg('columns', '')) {
  console.log(
    'columns',
    await page.evaluate(
      (g) => {
        const c = (globalThis as unknown as { __tdCodes: { w: number; h: number; codes: string; kinds: string } })
          .__tdCodes;
        const m = (x: number, y: number) =>
          x >= 0 && y >= 0 && x < c.w && y < c.h && c.kinds[y * c.w + x] === 'm' && c.codes[y * c.w + x] === g;
        const lone = (x: number, y: number) => m(x, y) && !m(x - 1, y) && !m(x + 1, y);
        const out: string[] = [];
        for (let y = 0; y < c.h; y++)
          for (let x = 0; x < c.w; x++) if (lone(x, y) && lone(x, y + 1) && !lone(x, y - 1)) out.push(`${x},${y}`);
        return out.slice(0, 12).join(' ');
      },
      arg('columns', ''),
    ),
  );
}
// --find hg: where tiles of the first ground code have a tile of the second beside them.
if (arg('find', '')) {
  console.log(
    'found',
    await page.evaluate(([a, b]) => {
      const c = (globalThis as unknown as { __tdCodes: { w: number; h: number; codes: string } }).__tdCodes;
      const out: string[] = [];
      for (let y = 1; y < c.h - 1; y++)
        for (let x = 1; x < c.w - 1; x++)
          if (c.codes[y * c.w + x] === a && [-1, 1, -c.w, c.w].some((d) => c.codes[y * c.w + x + d] === b))
            out.push(`${x},${y}`);
      return out.slice(0, 40).join(' ');
    }, arg('find', '').split('')),
  );
}
// --mosaic: shots of the whole map, a window at a time, for stitching into one picture (tools/proto-ground-bench).
if (process.argv.includes('--mosaic')) {
  const size = await page.evaluate(() => {
    const c = (globalThis as unknown as { __tdCodes: { w: number; h: number } }).__tdCodes;
    return [c.w, c.h];
  });
  const [sx, sy] = arg('step', '12x5').split('x').map(Number);
  // Nothing lies over the map: the panels and buttons drawn on top of it are hidden.
  const canvas = await page.evaluate(() => {
    const maps = [...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth - a.clientWidth);
    const c = maps[0];
    const r = c.getBoundingClientRect();
    for (const e of document.body.querySelectorAll<HTMLElement>('*')) {
      if (e === c || e.contains(c) || e.tagName === 'CANVAS') continue;
      const b = e.getBoundingClientRect();
      const over = b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top;
      if (over && ['absolute', 'fixed'].includes(getComputedStyle(e).position)) e.style.visibility = 'hidden';
    }
    return [r.left, r.top, r.right, r.bottom];
  });
  const shots: unknown[] = [];
  for (let ty = Math.floor(sy / 2); ty < size[1] + sy; ty += sy)
    for (let tx = Math.floor(sx / 2); tx < size[0] + sx; tx += sx) {
      const [x, y] = [Math.min(tx, size[0] - 1), Math.min(ty, size[1] - 1)];
      const where = await page.evaluate(
        ([ax, ay]) => (window as unknown as { fcReveal: (x: number, y: number) => unknown }).fcReveal(ax, ay),
        [x, y],
      );
      await new Promise((ok) => setTimeout(ok, 2000));
      const name = `mosaic-${x}-${y}.png`;
      fs.writeFileSync(path.join(dist, '../.cache', name), await page.screenshot());
      shots.push({ x, y, where, name });
    }
  fs.writeFileSync(path.join(dist, '../.cache', 'mosaic.json'), JSON.stringify({ size, vw, vh, canvas, shots }));
  console.log(`mosaic: ${shots.length} shots of ${size[0]}x${size[1]} tiles`);
}
// --tour: a labelled shot of a hill and of a mountain on each ground the map has them on.
if (process.argv.includes('--tour')) {
  type Relief = { x: number; y: number; kind: string; ground: string; own: boolean };
  const all = await page.evaluate(() => (window as unknown as { __tdRelief?: Relief[] }).__tdRelief ?? []);
  const groups = new Map<string, Relief[]>();
  for (const r of all) {
    const key = `${r.kind}-${r.ground}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const only = arg('only', '');
  for (const [key, list] of groups) {
    if (only && !only.split(',').includes(key)) continue;
    // The one with the most of its kind near it.
    const near = (a: Relief) => list.filter((b) => Math.abs(a.x - b.x) <= 2 && Math.abs(a.y - b.y) <= 2).length;
    const inner = list.filter((r) => r.x > 12 && r.y > 8 && r.x < 188 && r.y < 112);
    const best = (inner.length ? inner : list).reduce((a, b) => (near(b) > near(a) ? b : a));
    const where = await page.evaluate(
      ([x, y]) => (window as unknown as { fcReveal: (x: number, y: number) => unknown }).fcReveal(x, y),
      [best.x, best.y],
    );
    await new Promise((ok) => setTimeout(ok, 2500));
    fs.writeFileSync(path.join(dist, '../.cache', `tour-${key}.png`), await page.screenshot());
    console.log(`tour ${key}: ${list.length} tiles, shown ${best.x},${best.y} at ${JSON.stringify(where)}`);
  }
}
// --wheel n: turn the mouse wheel n notches over the map before the shot (negative zooms in).
if (arg('wheel', '')) {
  await page.mouse.move(500, 300);
  for (let i = 0; i < Math.abs(Number(arg('wheel', '0'))); i++) {
    await page.mouse.wheel(0, 100 * Math.sign(Number(arg('wheel', '0'))));
    await new Promise((ok) => setTimeout(ok, 300));
  }
  await new Promise((ok) => setTimeout(ok, 2500));
}
// --profile: a processor profile of five idle seconds and of the drag (--pan): where the time goes, by function.
const profiler = process.argv.includes('--profile') ? await page.context().newCDPSession(page) : null;
type Profile = {
  nodes: { id: number; children?: number[]; callFrame: { functionName: string; url: string; lineNumber: number } }[];
  samples: number[];
  timeDeltas: number[];
};
const hot = (label: string, profile: Profile) => {
  const self = new Map<string, number>();
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  let total = 0;
  profile.samples.forEach((id, i) => {
    const f = byId.get(id)!.callFrame;
    const name = `${f.functionName || '(anonymous)'} ${f.url.split('/').pop()?.split('?')[0] ?? ''}:${f.lineNumber + 1}`;
    self.set(name, (self.get(name) ?? 0) + profile.timeDeltas[i]);
    total += profile.timeDeltas[i];
  });
  // The Engine's time (FreeCol's Java, compiled), by the first of the game's own functions that called into it.
  const parent = new Map<number, number>();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const engine = (id: number) => /^(java|net\.sf|org\.)/.test(byId.get(id)!.callFrame.functionName);
  const callers = new Map<string, number>();
  profile.samples.forEach((id, i) => {
    if (!engine(id)) return;
    let at: number | undefined = id;
    const chain: string[] = [];
    while (at !== undefined && chain.length < 3) {
      if (!engine(at)) {
        const f = byId.get(at)!.callFrame;
        chain.push(`${f.functionName || '(anonymous)'}:${f.lineNumber + 1}`);
      }
      at = parent.get(at);
    }
    const key = chain.join(' < ');
    callers.set(key, (callers.get(key) ?? 0) + profile.timeDeltas[i]);
  });
  const engineMs = [...callers.values()].reduce((a, b) => a + b, 0) / 1000;
  if (engineMs > 20) {
    console.log(`${label}: Engine ${engineMs.toFixed(0)} ms, called from`);
    for (const [name, t] of [...callers].sort((a, b) => b[1] - a[1]).slice(0, 5))
      console.log(`  ${(t / 1000).toFixed(0).padStart(6)} ms  ${name}`);
  }
  const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 14);
  console.log(`${label}: ${(total / 1000).toFixed(0)} ms sampled`);
  for (const [name, t] of top) console.log(`  ${(t / 1000).toFixed(0).padStart(6)} ms  ${name}`);
};
if (profiler) {
  await profiler.send('Performance.enable');
  const busy = async () => {
    const { metrics } = (await profiler.send('Performance.getMetrics')) as {
      metrics: { name: string; value: number }[];
    };
    return metrics.find((m) => m.name === 'TaskDuration')!.value;
  };
  const before = await busy();
  await profiler.send('Profiler.enable');
  await profiler.send('Profiler.start');
  const frames = await page.evaluate(
    () =>
      new Promise<number>((done) => {
        let n = 0;
        const end = performance.now() + 5000;
        const tick = (now: number) => {
          n++;
          if (now < end) requestAnimationFrame(tick);
          else done(n);
        };
        requestAnimationFrame(tick);
      }),
  );
  console.log(`idle: ${frames} frames in 5 s, main thread busy ${(((await busy()) - before) * 1000).toFixed(0)} ms`);
  hot('idle', ((await profiler.send('Profiler.stop')) as { profile: Profile }).profile);
  await profiler.send('Profiler.start');
}
// --pan: drag the map a long way and say how long the frames took.
if (process.argv.includes('--pan')) {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[] };
    w.__frames = [];
    let last = performance.now();
    const tick = (now: number) => {
      w.__frames.push(now - last);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  // What the GPU is sent while the map moves, whatever the machine: textures uploaded, and draws.
  await page.evaluate(() => {
    const w = window as unknown as { __gl: { uploads: number; megapixels: number; draws: number } };
    w.__gl = { uploads: 0, megapixels: 0, draws: 0 };
    const proto = WebGL2RenderingContext.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
    for (const name of ['texSubImage2D', 'texImage2D']) {
      const real = proto[name];
      proto[name] = function (this: unknown, ...a: unknown[]) {
        const src = a[a.length - 1] as { width?: number; height?: number } | null;
        const [sw, sh] =
          a.length >= 9
            ? [a[name === 'texImage2D' ? 3 : 4], a[name === 'texImage2D' ? 4 : 5]]
            : [src?.width, src?.height];
        w.__gl.uploads++;
        w.__gl.megapixels += (Number(sw ?? 0) * Number(sh ?? 0)) / 1e6;
        return real.apply(this, a);
      };
    }
    for (const name of ['drawElements', 'drawElementsInstanced', 'drawArrays']) {
      const real = proto[name];
      proto[name] = function (this: unknown, ...a: unknown[]) {
        w.__gl.draws++;
        return real.apply(this, a);
      };
    }
  });
  // The middle button pans; the left one held is a Go To. West over land: four legs away, four back, four away.
  for (let leg = 0; leg < 12; leg++) {
    const way = leg >= 4 && leg < 8 ? -1 : 1;
    const [x, y] = way > 0 ? [200, 140] : [800, 500];
    await page.mouse.move(x, y);
    await page.mouse.down({ button: 'middle' });
    for (let i = 1; i <= 30; i++) await page.mouse.move(x + way * i * 20, y + way * i * 12);
    await page.mouse.up({ button: 'middle' });
  }
  const gpu = await page.evaluate(
    () => (window as unknown as { __gl: { uploads: number; megapixels: number; draws: number } }).__gl,
  );
  const frames = await page.evaluate(() => (window as unknown as { __frames: number[] }).__frames);
  const sorted = [...frames].sort((a, b) => a - b);
  const total = frames.reduce((a, b) => a + b, 0);
  console.log(
    `pan: ${frames.length} frames in ${(total / 1000).toFixed(1)} s, median ${sorted[frames.length >> 1].toFixed(1)} ms, ` +
      `95% ${sorted[Math.floor(frames.length * 0.95)].toFixed(1)} ms, worst ${sorted[frames.length - 1].toFixed(1)} ms, ` +
      `over 50 ms: ${frames.filter((f) => f > 50).length}`,
  );
  console.log(
    `pan: ${gpu.uploads} texture uploads of ${gpu.megapixels.toFixed(0)} megapixels in all, ${(gpu.draws / frames.length).toFixed(0)} draws a frame`,
  );
  if (profiler) hot('drag', ((await profiler.send('Profiler.stop')) as { profile: Profile }).profile);
}
const file = path.join(dist, '../.cache', arg('out', 'topdown-time.png'));
fs.writeFileSync(file, await page.screenshot());
// --frames n: n more shots, --every ms apart (default 700), as name-1.png and on, to see what moves.
for (let i = 1; i <= Number(arg('frames', '0')); i++) {
  await page.waitForTimeout(Number(arg('every', '700')));
  fs.writeFileSync(file.replace(/\.png$/, `-${i}.png`), await page.screenshot());
}
console.log(file);
await browser.close();
server.close();
