// BrowserCol as an installed app (#267, #296): the service worker's registration, the "new version" offer, and the
// theme colour the window's title bar takes from the menu bar.

/** What registering needs of the browser, so a test can stand in for it. */
export interface Registrar {
  /** True in a built site, where there is a worker to register. */
  production: boolean;
  container:
    | Pick<ServiceWorkerContainer, 'register' | 'getRegistrations' | 'controller' | 'addEventListener'>
    | undefined;
  /** The files the page has loaded so far that the install leaves out (its translation, a sound it played). */
  loaded: () => string[];
  /** Reload the page for a new build, and count it. */
  reload: () => void;
  /** How many times this tab has done that in the last minute. */
  reloads: () => number;
  /** Whether the page is of another build than the worker that now runs it. */
  outdated: () => Promise<boolean>;
}

/** What the player sees of an update as the game opens. */
export interface UpdateScreen {
  /** How far the download is that the new build needs to start. */
  progress: (bytes: number, totalBytes: number) => void;
  /** It is in, and the page is about to reload into it. */
  ready: () => void;
}

/** How long opening the game waits to hear whether there is a new build. */
export const CHECK_MS = 3000;
/**
 * How long the page waits for the new build's worker to take over before it reloads anyway. It takes about a second,
 * but one time in five Chromium leaves the new worker waiting, whatever it is told, until the page goes: the reload
 * lets it in (28 restarts in a plain Chromium; with Playwright attached to the workers the reload can hang as well).
 */
export const TAKE_OVER_MS = 1500;

/** Have a waiting worker take over, and reload the page into its build. */
function takeOver(worker: ServiceWorker, container: NonNullable<Registrar['container']>, r: Registrar) {
  // Another tab may have let it in already: then a reload is all that is left to do.
  if (worker.state === 'activating' || worker.state === 'activated') return r.reload();
  let done = false;
  const reload = () => {
    if (done) return;
    done = true;
    r.reload();
  };
  container.addEventListener('controllerchange', reload, { once: true });
  setTimeout(() => {
    // Under way, with the music to carry over: controllerchange comes when it is done.
    if (worker.state !== 'activating') reload();
  }, TAKE_OVER_MS);
  worker.postMessage({ type: 'skip-waiting' });
}

/**
 * As the game opens, before the player can do anything that a reload would lose: look for a new build and, if there
 * is one, reload into it once the part it needs to start is in. Resolves when the page goes on with the build it has:
 * there is no newer one, the check got no answer in time (offline), the download failed, or the player did not want
 * to wait (`show` is given what to call then). It does not resolve when the page is to reload.
 */
export async function updateFirst(
  show: (skip: () => void) => UpdateScreen,
  r: Registrar = site(),
  checkMs = CHECK_MS,
): Promise<void> {
  const { container } = r;
  // With no worker running it, the page came from the network: it is the latest already.
  if (!r.production || !container?.controller) return;
  // While a build goes out, the site's servers may name the old and the new one by turns. A second reload is for a
  // worker that took over only as the page went (takeOver), whose page may still have come from the old one.
  if (r.reloads() >= 2) return;
  if (await r.outdated().catch(() => false)) {
    r.reload();
    return new Promise(() => {});
  }
  const look = async () => {
    const reg = await container.register('./sw.js');
    await reg.update();
    return reg.installing ?? reg.waiting;
  };
  const worker = await Promise.race([
    look().catch(() => null),
    new Promise<null>((ok) => setTimeout(() => ok(null), checkMs)),
  ]);
  if (!worker) return;
  await new Promise<void>((playOn) => {
    let decided = false;
    const stay = () => {
      if (decided) return;
      decided = true;
      playOn();
    };
    const screen = show(stay);
    const go = () => {
      if (decided) return;
      decided = true;
      screen.ready();
      takeOver(worker, container, r);
    };
    container.addEventListener('message', (e) => {
      const m = (e as MessageEvent).data as { type?: string; needed?: number; neededTotal?: number } | null;
      if (!decided && m?.type === 'offline-progress' && m.neededTotal) screen.progress(m.needed ?? 0, m.neededTotal);
    });
    const look = () => {
      if (worker.state === 'installed') go();
      else if (worker.state !== 'installing') stay();
    };
    worker.addEventListener('statechange', look);
    look();
  });
}

/**
 * Register the service worker (a built site only). A new build found while the page is open is offered, and never
 * taken by itself: the player may be setting up a game or playing one. `offer(restart)` is called, and `restart`
 * swaps the worker and reloads the page. In a dev server there is no worker: one left by a built site at the same
 * address is removed, so the dev server's files are never stale.
 *
 * On a first visit the worker takes the page over once the game can start from its cache; the page then loads again
 * what it loaded before that (its translation, a sound it played), so the worker keeps those too.
 */
export async function registerServiceWorker(offer: (restart: () => void) => void, r: Registrar = site()) {
  const { container } = r;
  // Not in a secure context (a dev server on a LAN address), where the browser has no workers.
  if (!container) return;
  if (!r.production) return removeServiceWorker(r);
  const firstVisit = !container.controller;
  const reg = await container.register('./sw.js');
  const waiting = (worker: ServiceWorker) => {
    if (!container.controller) {
      // A page loaded past the worker (a hard reload) is already the new build; an older worker still active would
      // keep serving its build on the next load, so the new one takes over now, with no offer and no reload. The
      // first worker has no older one to replace, and activates by itself.
      if (reg.active) worker.postMessage({ type: 'skip-waiting' });
      return;
    }
    offer(() => takeOver(worker, container, r));
  };
  /** The rest of the copy, which the game does not wait for. Only a page of the worker's own build asks. */
  const finish = () => container.controller?.postMessage({ type: 'finish-install' });
  container.addEventListener('controllerchange', () => {
    if (!firstVisit) return;
    finish();
    // The first worker took the page over: what the page loaded before, that the install left out, goes through it, so
    // it is kept.
    for (const url of r.loaded()) void fetch(url).catch(() => {});
  });
  const follow = (worker: ServiceWorker) =>
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed') waiting(worker);
    });
  if (reg.waiting) waiting(reg.waiting);
  // One the player did not wait for as the game opened (updateFirst).
  if (reg.installing) follow(reg.installing);
  reg.addEventListener('updatefound', () => {
    if (reg.installing) follow(reg.installing);
  });
  if (!firstVisit) finish();
  // A page left open for days looks for a new build now and then, not only when it is opened.
  setInterval(() => void reg.update().catch(() => {}), 60 * 60 * 1000);
}

/**
 * Remove the worker and the copy it saved: in a dev server, so its files are never stale, and when the player turns
 * offline play off. The page stays as it is; the next load has no worker.
 */
export async function removeServiceWorker(r: Registrar = site()) {
  const { container } = r;
  if (!container) return;
  for (const reg of await container.getRegistrations()) await reg.unregister();
  for (const name of typeof caches === 'undefined' ? [] : await caches.keys())
    if (name.startsWith('browsercol-')) await caches.delete(name);
}

/**
 * Of the URLs a page loaded, those under its folder that the worker's install leaves out: the translations and the
 * audio (pwa.ts's ON_DEMAND). The rest (the data, the Engines, the art) the install caches already, so loading them
 * again when the worker takes over would only be a second request for each (the data bundle's showed in the smoke).
 */
export function notInstalled(urls: string[], folder: string): string[] {
  return urls.filter((url) => url.startsWith(`${folder}strings/`) || url.startsWith(`${folder}audio/`));
}

const RELOADS = 'browsercol.reloads';

/** When this tab reloaded for a new build in the last minute. In its session storage, to outlive the reload. */
function recentReloads(): number[] {
  try {
    const times = JSON.parse(sessionStorage.getItem(RELOADS) ?? '[]') as number[];
    return times.filter((t) => Date.now() - t < 60_000);
  } catch {
    return []; // storage the browser keeps from the page
  }
}

/** The page's own script, which is named for its contents, is not in the page that the worker now answers with. */
async function outdated(): Promise<boolean> {
  const own = document.querySelector<HTMLScriptElement>('script[type=module][src]')?.getAttribute('src');
  if (!own) return false;
  const page = await fetch('./');
  return page.ok && !(await page.text()).includes(own);
}

function site(): Registrar {
  return {
    production: import.meta.env.PROD,
    container: 'serviceWorker' in navigator ? navigator.serviceWorker : undefined,
    loaded: () =>
      notInstalled(
        performance.getEntriesByType('resource').map((e) => e.name),
        new URL('./', location.href).href,
      ),
    reload: () => {
      try {
        sessionStorage.setItem(RELOADS, JSON.stringify([...recentReloads(), Date.now()]));
      } catch {
        // Not counted.
      }
      location.reload();
    },
    reloads: () => recentReloads().length,
    outdated,
  };
}

/** Make the browser's theme colour (the installed window's title bar) the palette's menu bar colour. */
export function syncThemeColor(doc: Document = document) {
  const colour = getComputedStyle(doc.documentElement).getPropertyValue('--menubar').trim();
  if (!colour) return;
  let meta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = doc.createElement('meta');
    meta.name = 'theme-color';
    doc.head.append(meta);
  }
  meta.content = colour;
}
