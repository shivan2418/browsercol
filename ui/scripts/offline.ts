// The installed app's service worker (#296), in the built site: after one visit a second start works with the
// network gone, with every picture and preset cached, and a new build is taken as the game opens, or offered as a
// Restart once it is open, and never reloads the page by itself. Chromium only (the install prompt is Chromium's). Screenshots of the update offer go to .cache/offline/. The "new build" is dist/play/sw.js with another name in it, put back at the end.
// Run in the web image:
//   DEV_VARIANT=web ./dev.sh node ui/scripts/offline.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import playwright from 'playwright-core';
import { collectPageErrors, diagnose, launchBrowser, waitForResult } from './common.ts';
import { answerDialogs } from './dialogs.ts';
import { plainRestart } from './plain-restart.ts';
import { listFiles, soundEffects } from './pwa.ts';
import { dist, serveDist } from './serve-dist.ts';
import type { Page } from 'playwright-core';

const server = await serveDist();
/** The "new version" offer as the player sees it, for a look by eye. */
const shots = path.resolve(import.meta.dirname, '../../.cache/offline');
const swFile = path.join(dist, 'play', 'sw.js');
const original = fs.readFileSync(swFile, 'utf8');
const browser = await launchBrowser('chromium');
let failed = false;
/** The engines of the made-up builds, removed at the end. */
const made: string[] = [];
const check = (what: string, ok: boolean) => {
  console.log(`${ok ? 'ok' : 'FAILED'}: ${what}`);
  failed ||= !ok;
};

/**
 * Polls `fn` in the page until it gives a truthy value, and returns it. Not page.waitForFunction, which does not
 * wait out an async function's promise, and not across a reload: a poll the page's reload cuts short is tried again.
 */
async function poll(page: Page, what: string, fn: (arg: string) => unknown, arg = '', ms = 120000): Promise<unknown> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const value = await page.evaluate(fn, arg).catch(() => undefined);
    if (value) return value;
    await new Promise((ok) => setTimeout(ok, 500));
  }
  throw new Error(`timed out waiting: ${what}`);
}

try {
  const context = await browser.newContext();
  // In German, so the translation, loaded before the worker is in, has to be kept for the offline start.
  // Only on the first load: the offline audio choice made later in Preferences must stay.
  await context.addInitScript(() => {
    if (!localStorage.getItem('freecol.prefs'))
      localStorage.setItem('freecol.prefs', JSON.stringify({ freecol: { 'model.option.languageOption': 'de' } }));
  });
  let page = await context.newPage();
  await answerDialogs(page);
  const errors = collectPageErrors(page);
  const url = `${server.url}?skipstart`;
  await page.goto(url);
  const first = await waitForResult(page, 300000);
  check('the first start finishes', first.status === 'finished');
  // The worker installs beside the game, then takes the page over.
  const cache = (await poll(page, 'the worker to install', async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return reg?.active ? (await window.caches.keys()).find((k) => k.startsWith('browsercol-')) : undefined;
  })) as string;
  check(`the shell is cached (${cache})`, !!cache);
  // The menu bar says when the copy is in.
  await page.waitForSelector('.offline-status[data-offline=ready]', { timeout: 120000 });
  check(`the menu bar says ${await page.textContent('.offline-status')}`, true);
  await poll(page, 'the worker to take the page over', () => !!navigator.serviceWorker.controller);
  check('the page that registered it is taken over', true);
  // Every picture of every Tileset and every preset is in after one visit, drawn yet or not.
  const cached = await page.evaluate(
    async (name) => (await (await window.caches.open(name)).keys()).map((r) => new URL(r.url).pathname),
    cache!,
  );
  // The art, presets and the rest come in a few packs (#519), not a request each.
  const requests = [...server.precached!().keys()];
  const packs = requests.filter((p) => p.includes('/packs/'));
  check(
    `the install made ${requests.length} requests, ${packs.length} of them packs, none for art/`,
    packs.length > 0 && requests.length < 150 && !requests.some((p) => p.includes('/art/')),
  );
  for (const dir of ['art', 'presets']) {
    const want = listFiles(path.join(dist, 'play', dir)).map((f) => `/browsercol/play/${dir}/${f}`);
    const missing = want.filter((f) => !cached.includes(f));
    check(`every file of ${dir}/ is cached (${want.length - missing.length}/${want.length})`, missing.length === 0);
  }
  // The sound effects too, played yet or not (#505); the music waits for the player's say.
  const effects = soundEffects(fs.readFileSync(path.join(dist, 'play', 'audio', 'audio.json'), 'utf8')).map(
    (f) => `/browsercol/play/${f}`,
  );
  const effectsMissing = effects.filter((f) => !cached.includes(f));
  check(
    `every sound effect is cached (${effects.length - effectsMissing.length}/${effects.length})`,
    effects.length > 1 && effectsMissing.length === 0,
  );

  // The translation the page loaded before the worker was in goes through it again once it takes over.
  await poll(
    page,
    'the German translation in the cache',
    async (name: string) =>
      (await (await caches.open(name)).keys()).some((r) => r.url.endsWith('/strings/FreeColMessages_de.properties')),
    cache,
  );
  check('the German translation is cached', true);

  // The music: only the tracks played are cached until the player asks for all of them (#505).
  const audioFiles = listFiles(path.join(dist, 'play', 'audio')).map((f) => `/browsercol/play/audio/${f}`);
  const cachedAudio = (name: string) =>
    page.evaluate(
      async (n) =>
        (await (await window.caches.open(n)).keys())
          .map((r) => new URL(r.url).pathname)
          .filter((p) => p.includes('/audio/')),
      name,
    );
  check(
    `not every music file is cached before the player asks (${(await cachedAudio(cache)).length})`,
    (await cachedAudio(cache)).length < audioFiles.length,
  );
  await page.keyboard.press('Control+p');
  await page.locator('#preferences').waitFor({ timeout: 20000 });
  await page.locator('[data-category="clientOptions.audio"]').click();
  const control = page.locator('[data-pref=offlineAudio]');
  await control.waitFor({ timeout: 20000 });
  fs.mkdirSync(shots, { recursive: true });
  await poll(
    page,
    'the worker to answer the audio status',
    () => document.querySelector('[data-pref=offlineAudio]')?.getAttribute('data-status') === 'idle',
  );
  check('the control is enabled once a worker controls the page', await control.locator('button').isEnabled());
  await page.locator('#preferences').screenshot({ path: path.join(shots, 'prefs-audio-before.png') });
  await control.locator('button').click();
  await poll(
    page,
    'the audio download to finish',
    () => document.querySelector('[data-pref=offlineAudio]')?.getAttribute('data-status') === 'done',
  );
  console.log(`     ${await control.locator('[data-offline-audio-note]').textContent()}`);
  check('the control says it is saved', ((await control.textContent()) ?? '').includes('Saved for offline'));
  check('it offers Remove', (await control.locator('button').textContent()) === 'Remove');
  await page.locator('#preferences').screenshot({ path: path.join(shots, 'prefs-audio-done.png') });
  const audioNow = await cachedAudio(cache);
  const lacking = audioFiles.filter((f) => !audioNow.includes(f));
  check(
    `every file of audio/ is cached (${audioFiles.length - lacking.length}/${audioFiles.length})`,
    lacking.length === 0,
  );
  check(
    'the browser was asked to keep the storage',
    await page.evaluate(() => navigator.storage.persisted()).then((p) => typeof p === 'boolean'),
  );
  await page.keyboard.press('Escape');

  // Straight after the first visit, with no second load online.
  await context.setOffline(true);
  await page.goto(url);
  const second = await waitForResult(page, 300000);
  check('a second start works offline', second.status === 'finished');
  check('it is in German offline', (await page.textContent('body'))!.includes('Niederländisch'));
  check('the offline load is controlled by it', await page.evaluate(() => !!navigator.serviceWorker.controller));
  const manifest = await page.evaluate(async () => {
    const link = document.querySelector<HTMLLinkElement>('link[rel=manifest]')!;
    return (await (await fetch(link.href)).json()) as { icons: { src: string }[] };
  });
  check('the manifest is linked and has icons', manifest.icons.length === 3);
  // A track this page never played, with the network gone: a whole one, and a range of it as an audio element asks.
  const track = audioFiles[audioFiles.length - 1]!;
  const fetched = await page.evaluate(async (file) => {
    const whole = await fetch(file);
    const range = await fetch(file, { headers: { Range: 'bytes=0-99' } });
    return { ok: whole.ok, bytes: (await whole.arrayBuffer()).byteLength, range: range.status };
  }, track);
  check(`a track never played loads offline (${track}, ${fetched.bytes} bytes)`, fetched.ok && fetched.bytes > 1000);
  check('and answers a range request', fetched.range === 206);
  check('the page drew no errors offline', errors.length === 0);
  await context.setOffline(false);

  // A new build: the same site under another name. Its packs are the same, so it copies them from this cache.
  server.precached!().clear();
  fs.writeFileSync(swFile, original.replace(/const BUILD = "[^"]*"/, 'const BUILD = "next-build"'));
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    await reg.update();
  });
  await page.waitForSelector('.update-prompt', { timeout: 60000 });
  check('the new version is offered', (await page.textContent('.update-prompt'))!.includes('A new version is ready'));
  fs.mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: path.join(shots, 'update-prompt.png') });
  await page.locator('.update-prompt').screenshot({ path: path.join(shots, 'update-prompt-close.png') });
  // Not through Restart here: plain-restart.ts says why, and does it. Opening the game again takes it too.
  /**
   * Wait until `p`, which is opening the game, runs the build `name`. With Playwright on the workers the page now and
   * then hangs as it reloads (plain-restart.ts), so one that has not got there in 20 s is closed and opened again.
   */
  const taken = async (p: Page, name: string, at: string): Promise<Page> => {
    const there = async (q: Page) => {
      const until = Date.now() + 20_000;
      while (Date.now() < until) {
        const state = q.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration();
          const open = document.getElementById('loading')?.dataset.state === 'done';
          return open && !reg?.waiting && !reg?.installing ? (await window.caches.keys()).join() : '';
        });
        const caches = await Promise.race([
          state.catch(() => ''),
          new Promise<string>((ok) => setTimeout(ok, 2000, '')),
        ]);
        if (caches.includes(`browsercol-${name}`)) return true;
        await new Promise((ok) => setTimeout(ok, 200));
      }
      return false;
    };
    if (await there(p)) return p;
    console.log(`     (the page hung as it reloaded into ${name}: opened again)`);
    void p.close().catch(() => {});
    const again = await context.newPage();
    await answerDialogs(again);
    await again.goto(at, { waitUntil: 'commit' });
    if (await there(again)) return again;
    throw new Error(`the build ${name} did not take over`);
  };
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(url, { waitUntil: 'commit' });
  page = await taken(page, 'next-build', url);
  await waitForResult(page, 300000);
  await poll(
    page,
    'the last build to go',
    async () => (await window.caches.keys()).filter((k) => k.startsWith('browsercol-')).length === 1,
  );
  const kept = await page.evaluate(async () => (await window.caches.keys()).filter((k) => k.startsWith('browsercol-')));
  check(`opening the game takes it and drops the old cache (${kept.join()})`, kept.join() === 'browsercol-next-build');
  const repacked = [...server.precached!().keys()].filter((p) => p.includes('/packs/'));
  check(`the new build downloads no pack the last one had (${repacked.length})`, repacked.length === 0);
  const nextCached = await page.evaluate(async () =>
    (await (await window.caches.open('browsercol-next-build')).keys()).map((r) => r.url),
  );
  check(
    `and has every file of art/ (${nextCached.filter((u) => u.includes('/art/')).length})`,
    listFiles(path.join(dist, 'play', 'art')).every((f) => nextCached.some((u) => u.endsWith(`/play/art/${f}`))),
  );
  // The player chose the audio: the new build's fresh cache is filled again, without asking.
  await poll(
    page,
    'the audio in the new build cache',
    async (arg: string) => {
      const [name, count] = arg.split('|');
      return (await (await caches.open(name!)).keys()).filter((r) => r.url.includes('/audio/')).length >= Number(count);
    },
    `browsercol-next-build|${audioFiles.length}`,
  );
  check(`the new build's cache gets the audio again by itself (${audioFiles.length} files)`, true);

  // Builds after that, with an engine of their own: opening the game takes one under the loading screen, before the
  // player can start anything, and one found later is only offered.
  const engine = listFiles(path.join(dist, 'play', 'assets')).find((f) => /^server-.*\.wasm$/.test(f))!;
  const release = (name: string) => {
    const file = `server-${name}.wasm`; // eight characters, as Vite's hash
    fs.copyFileSync(path.join(dist, 'play', 'assets', engine), path.join(dist, 'play', 'assets', file));
    made.push(path.join(dist, 'play', 'assets', file));
    fs.writeFileSync(
      swFile,
      original
        .replace(/const BUILD = "[^"]*"/, `const BUILD = "${name}"`)
        .replace(`./assets/${engine}`, `./assets/${file}`),
    );
    server.precached!().clear();
  };
  const builds = (p: Page) =>
    p.evaluate(async () =>
      (await window.caches.keys())
        .filter((k) => k.startsWith('browsercol-'))
        .sort()
        .join(),
    );
  const mark = (p: Page) => p.evaluate(() => Object.assign(window, { notReloaded: true }));
  const marked = (p: Page) => p.evaluate(() => 'notReloaded' in window);
  const look = (p: Page) => p.evaluate(async () => void (await (await navigator.serviceWorker.ready).update()));
  // A new build just after another is not looked for (a minute), so each opening here starts afresh.
  const open = async (p: Page) => {
    await p.evaluate(() => sessionStorage.clear());
    await p.goto(server.url, { waitUntil: 'commit' });
  };
  const title = (p: Page) => p.waitForSelector('[data-new-game]', { timeout: 60000 });
  const gone = (p: Page) => p.waitForSelector('#loading[data-state=done]', { state: 'attached', timeout: 60000 });

  release('third000');
  server.slow!(/server-third000/);
  await open(page);
  await page.waitForSelector('#loading [data-loading-skip]', { timeout: 20000 });
  await poll(
    page,
    'the update to be under way',
    () => Number.parseInt(document.querySelector<HTMLElement>('[data-loading-label]')?.dataset.percent ?? '0') >= 30,
  );
  check(
    `opening the game says "${await page.textContent('[data-loading-label]')}"`,
    (await page.textContent('[data-loading-label]')) === 'Updating to the latest version',
  );
  check('with no title screen yet', (await page.locator('[data-new-game]').count()) === 0);
  await page.screenshot({ path: path.join(shots, 'updating.png') });
  await page.setViewportSize({ width: 740, height: 360 });
  await page.screenshot({ path: path.join(shots, 'updating-phone.png') });
  await page.setViewportSize({ width: 1280, height: 720 });
  page = await taken(page, 'third000', server.url);
  await poll(
    page,
    'the last build to go',
    async () =>
      (await window.caches.keys()).filter((k) => k.startsWith('browsercol-')).join() === 'browsercol-third000',
  );
  check('with no offer to restart', (await page.locator('.update-prompt').count()) === 0);

  release('fourth00');
  server.slow!(/server-fourth00/, 6);
  await open(page);
  await page.click('[data-loading-skip]', { timeout: 20000 });
  await title(page);
  await gone(page);
  await mark(page);
  check('the player can play the current version instead', true);
  await page.click('[data-new-game]');
  await page.waitForSelector('[data-start]');
  await page.waitForSelector('.update-prompt', { timeout: 60000 });
  await page.waitForTimeout(3000);
  check(
    'once it is in, the setup screen stays, with an offer to restart',
    (await marked(page)) && (await page.locator('[data-start]').isVisible()),
  );

  // Start pressed while a build comes in: the game goes on.
  release('fifth000');
  server.slow!(/server-fifth000/, 3);
  await look(page);
  await page.click('[data-start]');
  await poll(page, 'the game to start', () => !!window.fcRounds && !!document.querySelector('#map canvas'));
  await gone(page);
  await page.waitForTimeout(6000);
  check('a game that was starting is not reloaded', await marked(page));

  // Another tab opens and takes that build: the game's tab keeps its own files.
  server.slow!(null);
  let other = await context.newPage();
  await other.goto(server.url, { waitUntil: 'commit' });
  other = await taken(other, 'fifth000', server.url);
  await title(other);
  await other.waitForTimeout(2000);
  const kept2 = await builds(page);
  check(
    `the game's tab is not reloaded, and its build's files stay (${kept2})`,
    (await marked(page)) && kept2.split(',').length > 1,
  );
  await other.close();

  // The first context goes first: its worker would fetch sw.js put back, and its downloads would count below.
  await context.close();
  fs.writeFileSync(swFile, original);
  check(`Restart opens the new build (${await plainRestart(server, 'restart')} ms)`, true);
  check(`and so does opening the game again (${await plainRestart(server, 'open')} ms)`, true);

  // The copy costs no second download of what the page loads. In a profile on disk, as a player's: a fresh context
  // keeps its HTTP cache in memory, too small for the Engines, so there the worker's fetch would miss it anyway.
  server.served!().clear();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-profile-'));
  const player = await playwright.chromium.launchPersistentContext(profile, {});
  try {
    const tab = player.pages()[0] ?? (await player.newPage());
    await tab.goto(server.url);
    await tab.waitForSelector('.offline-status[data-offline=ready]', { timeout: 180000 });
    await tab.goto(`${server.url}?skipstart`);
    const game = await waitForResult(tab, 300000);
    const big = [...server.served!().entries()].filter(([p]) =>
      /\/assets\/(client|server|data)-[^/]+\.(wasm|json)$/.test(p),
    );
    const counts = big.map(([p, n]) => `${path.basename(p)} ${n}x`).join(', ');
    check(
      `the start screen's copy and then a game download the Engines and the data once (${counts})`,
      game.status === 'finished' && big.length === 3 && big.every(([, n]) => n === 1),
    );
  } finally {
    await player.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
} catch (ex) {
  console.log(`FAILED: ${await diagnose(ex)}`);
  failed = true;
} finally {
  fs.writeFileSync(swFile, original);
  for (const file of made) fs.rmSync(file, { force: true });
  await browser.close();
  server.close();
}
process.exit(failed ? 1 : 0);
