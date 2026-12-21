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
// The game starts in the Isometric view at full speed; only the switch to Top-down, which is what is timed, is slowed.
await page.goto(
  `${server.url}?skipstart&preset=${arg('preset', 'pan-large')}${process.argv.includes('--grid') ? '&tdgrid' : ''}${process.argv.includes('--tour') ? '&tdlabel' : ''}${arg('map', '') ? `&map=${arg('map', '')}` : ''}${process.argv.includes('--label') ? '&tdlabel' : ''}${process.argv.includes('--xy') ? '&tdxy' : ''}${arg('core', '') ? `&tdcore=${arg('core', '')}` : ''}${arg('ranges', '') ? `&tdranges=${arg('ranges', '')}` : ''}${arg('sample', '') ? `&tdsample=${arg('sample', '')}` : ''}`,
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
  for (let leg = 0; leg < 12; leg++) {
    await page.mouse.move(800, 500);
    await page.mouse.down();
    for (let i = 1; i <= 30; i++) await page.mouse.move(800 - i * 20, 500 - i * 12);
    await page.mouse.up();
  }
  const frames = await page.evaluate(() => (window as unknown as { __frames: number[] }).__frames);
  const sorted = [...frames].sort((a, b) => a - b);
  const total = frames.reduce((a, b) => a + b, 0);
  console.log(
    `pan: ${frames.length} frames in ${(total / 1000).toFixed(1)} s, median ${sorted[frames.length >> 1].toFixed(1)} ms, ` +
      `95% ${sorted[Math.floor(frames.length * 0.95)].toFixed(1)} ms, worst ${sorted[frames.length - 1].toFixed(1)} ms, ` +
      `over 50 ms: ${frames.filter((f) => f > 50).length}`,
  );
}
const file = path.join(dist, '../.cache', arg('out', 'topdown-time.png'));
fs.writeFileSync(file, await page.screenshot());
console.log(file);
await browser.close();
server.close();
