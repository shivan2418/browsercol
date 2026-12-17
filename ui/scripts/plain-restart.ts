// A new build taken through Restart, or as the game opens (#296), in a Chromium with no debugger on it. Playwright attaches one to the service workers,
// and a page that reloads while a new worker waits for the old one then hangs now and then, which it does not for a
// player. So this browser is only started, on a page of its own (below) that has the game in a frame, works it, and
// tells a server here how it went.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import playwright from 'playwright-core';
import { dist, type Site } from './serve-dist.ts';

/** The player presses Restart, or opens the game again. */
export type Way = 'restart' | 'open';

/** Runs in the browser. The server there puts the new build up at /next and takes the outcome at /done. */
const driver = (control: string, how: Way) => `<!doctype html><iframe style="width: 1200px; height: 700px"></iframe>
<script type="module">
  const frame = document.querySelector('iframe');
  const game = () => frame.contentWindow;
  const find = (s) => frame.contentDocument.querySelector(s);
  const until = async (what, fn) => {
    const start = Date.now();
    while (Date.now() - start < 60000) {
      try {
        if (await fn()) return Date.now() - start;
      } catch {} // the frame is between two pages
      await new Promise((ok) => setTimeout(ok, 50));
    }
    throw new Error('timed out waiting: ' + what);
  };
  let outcome;
  try {
    frame.src = 'play/?skipstart';
    await until('the game', () => game().fcResult);
    await until('the copy', () => find('.offline-status[data-offline=ready]') && game().navigator.serviceWorker.controller);
    game().oldPage = true;
    game().location.reload();
    await until('the game from the copy', () => !game().oldPage && game().fcResult);
    await fetch('${control}/next');
    if ('${how}' === 'restart') {
      await (await game().navigator.serviceWorker.ready).update();
      await until('the offer', () => find('.update-prompt button'));
      find('.update-prompt button').click();
    } else game().location.reload();
    const ms = await until('the new build', () => find('script[src*="index-newbuild"]'));
    outcome = 'ok ' + ms;
  } catch (ex) {
    outcome = String(ex);
  }
  await fetch('${control}/done?' + encodeURIComponent(outcome));
</script>`;

/** Resolves to how long it took to show the new build's page, in ms; rejects if it did not. */
export async function plainRestart(site: Site, how: Way): Promise<number> {
  const play = path.join(dist, 'play');
  const sw = path.join(play, 'sw.js');
  const index = path.join(play, 'index.html');
  const before = { sw: fs.readFileSync(sw, 'utf8'), index: fs.readFileSync(index, 'utf8') };
  const entry = /assets\/(index-[^"]*\.js)/.exec(before.index)![1]!;
  const newEntry = 'index-newbuild.js'; // eight characters, as Vite's hash
  const page = path.join(dist, 'plain-restart.html');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'plain-restart-'));
  let told: (outcome: string) => void;
  const outcome = new Promise<string>((ok) => (told = ok));
  const control = http.createServer((req, res) => {
    const url = new URL(req.url!, 'http://x');
    if (url.pathname === '/next') {
      fs.copyFileSync(path.join(play, 'assets', entry), path.join(play, 'assets', newEntry));
      fs.writeFileSync(index, before.index.replaceAll(entry, newEntry));
      const named = before.sw.replace(/const BUILD = "[^"]*"/, 'const BUILD = "plain-restart"');
      fs.writeFileSync(sw, named.replaceAll(entry, newEntry));
    } else if (url.pathname === '/done') told(decodeURIComponent(url.search.slice(1)));
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end();
  });
  await new Promise<void>((ok) => control.listen(0, '127.0.0.1', ok));
  fs.writeFileSync(page, driver(`http://127.0.0.1:${(control.address() as AddressInfo).port}`, how));
  const flags = ['--headless=new', '--no-sandbox', '--no-first-run', '--enable-unsafe-swiftshader'];
  const browser = spawn(
    playwright.chromium.executablePath(),
    [...flags, `--user-data-dir=${profile}`, `${site.root}plain-restart.html`],
    { stdio: 'ignore' },
  );
  const gone = new Promise((ok) => browser.once('exit', ok));
  const late = setTimeout(() => told('no word from the browser in five minutes'), 300_000);
  try {
    const said = await outcome;
    if (!said.startsWith('ok ')) throw new Error(said);
    return Number(said.slice(3));
  } finally {
    clearTimeout(late);
    browser.kill('SIGKILL');
    await gone;
    control.close();
    fs.writeFileSync(sw, before.sw);
    fs.writeFileSync(index, before.index);
    for (const file of [page, path.join(play, 'assets', newEntry)]) fs.rmSync(file, { force: true });
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
