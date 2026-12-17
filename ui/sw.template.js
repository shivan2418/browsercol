// The service worker (#296): BrowserCol plays offline once it has been opened. ui/scripts/pwa.ts fills in the
// build's name and the shell's file list, and vite.config.ts writes the result beside the site as sw.js.
//
// The shell (the page, the Engines, the data, the scripts, styles and fonts, the maps, the art, the presets, the
// icons and the sound effects) is cached whole at install. The page and assets/ come as they are; the rest comes in a
// few packs (#519), each the files laid end to end, which the worker splits by the sizes it lists: near a thousand
// files in a few requests. The music and the translations are large and only some of them are ever used, so they are
// cached as the game loads them, or the music all at once on the player's say.
//
// The cache is named for the build, so a new build's worker fills a new one. The install copies over what the last
// build's cache has unchanged and downloads the rest of the page and assets/: the game can be played then. A pack that
// changed (art, sound effects) does not hold up an update: the page asks for it with 'finish-install' once this
// worker runs it, and until it is in, its files come from the network one by one.
//
// A new worker waits until a page sends 'skip-waiting': as it opens, under the loading screen, or when the player
// presses Restart (src/install.ts). The last build's cache goes once no other tab is open, which may still run it.

const BUILD = __BUILD__;
const CACHE = `browsercol-${BUILD}`;
/** The shell's files fetched one by one, as [URL relative to the page, bytes]. */
const LOOSE = __LOOSE__;
/** The packs, as [pack URL, its files as [URL, bytes] in the order they are laid in it]. */
const PACKS = __PACKS__;
const SHELL_TOTAL = [...LOOSE, ...PACKS.flatMap(([, files]) => files)].reduce((sum, [, bytes]) => sum + bytes, 0);
/** How many fetches the install runs at once. */
const INSTALL_PARALLEL = 4;

const scope = self.registration.scope;
/** The page: any navigation within the scope, whatever its query. */
const PAGE = new URL('./', scope).href;

self.addEventListener('install', (event) => event.waitUntil(install()));

/** Whether a file's name has Vite's content hash in it (assets/main-D98mpgMP.js), so it never changes. */
const hashed = (file) => /\/assets\/.+-[\w-]{8}\.\w+$/.test(file);

/** The caches of other builds. */
const otherBuilds = async () =>
  (await caches.keys()).filter((name) => name.startsWith('browsercol-') && name !== CACHE);

const sizeOf = (files) => files.reduce((sum, [, size]) => sum + size, 0);

/**
 * Run the jobs a few at a time. On a failure the queue is emptied, and it is thrown once every job under way has
 * stopped, so no later 'saving' undoes the 'failed'.
 */
async function runAll(jobs) {
  let failure;
  await Promise.all(
    Array.from({ length: INSTALL_PARALLEL }, async () => {
      for (let job = jobs.shift(); job; job = jobs.shift()) {
        try {
          await job();
        } catch (error) {
          failure ??= error;
          jobs.length = 0;
        }
      }
    }),
  );
  if (failure) throw failure;
}

/** Copy the files of the last builds that this one has unchanged; the rest of the page and assets/ is downloaded. */
async function install() {
  const cache = await caches.open(CACHE);
  const older = await otherBuilds();
  const first = older.length === 0;
  let bytes = 0;
  // What the player waits for: the files downloaded now, not those copied.
  let needed = 0;
  let neededTotal = 0;
  let told = '';
  // A message each percent, not each file or each chunk.
  const tell = async () => {
    const now = [bytes / Math.max(SHELL_TOTAL, 1), needed / Math.max(neededTotal, 1)].map((f) => Math.floor(100 * f));
    if (now.join() === told) return;
    told = now.join();
    await tellOffline('saving', bytes, { needed, neededTotal });
  };
  await tell();
  const download = [];
  for (const [file, size] of LOOSE) {
    const old = hashed(file) && (await inCaches(older, new URL(file, scope).href));
    if (old) {
      await cache.put(new URL(file, scope).href, old);
      bytes += size;
    } else download.push([file, size]);
  }
  const changed = [];
  for (const [pack, files] of PACKS) {
    if (await copyPack(cache, older, pack, files)) bytes += sizeOf(files);
    else changed.push([pack, files]);
  }
  neededTotal = sizeOf(download);
  await tell();
  const jobs = download.map(([file, size]) => async () => {
    let got = 0;
    const count = async (more) => {
      const add = Math.min(more, size - got);
      got += add;
      needed += add;
      bytes += add;
      await tell();
    };
    // Followed as it comes only for an update, which the player watches.
    if (first || !(await saveFollowed(cache, file, count).catch(() => false))) {
      const response = await fetchShell(file);
      await cache.put(new URL(file, scope).href, response);
    }
    await count(size - got);
  });
  // On a first visit nobody waits for this, and the packs go first: the page is loading the Engines itself just then,
  // and a fetch of the same file beside the page's now and again fails in Chromium ("network error").
  if (first) {
    const more = async (n) => {
      bytes += n;
      await tell();
    };
    jobs.unshift(
      ...changed.map(
        ([pack, files]) =>
          () =>
            savePack(cache, pack, files, more),
      ),
    );
  }
  try {
    await runAll(jobs);
  } catch (error) {
    await tellOffline('failed', bytes);
    throw error;
  }
  if (first || changed.length === 0) await tellOffline('saved', bytes);
}

async function fetchShell(file) {
  const url = new URL(file, scope).href;
  // The header lets the browser scripts' server tell this fetch from the page's own.
  const response = await fetch(new Request(url, { headers: { 'X-Precache': '1' }, cache: cacheMode(file) }));
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response;
}

/** Download a file into the cache, telling `count` the bytes as they come; resolves to true. */
async function saveFollowed(cache, file, count) {
  const response = await fetchShell(file);
  const type = response.headers.get('Content-Type') ?? contentType(file);
  const blob = await readAll(response, count);
  const headers = { 'Content-Type': type, 'Content-Length': String(blob.size) };
  await cache.put(new URL(file, scope).href, new Response(blob, { headers }));
  return true;
}

/** The packs' download that is running. */
let finishing = null;

/** What a page of this build asks for as it opens: the packs the install left, then the last build's cache goes. */
function finishInstall() {
  finishing ??= finish().finally(() => {
    finishing = null;
  });
  return finishing;
}

async function finish() {
  const cache = await caches.open(CACHE);
  const left = [];
  for (const [pack, files] of PACKS) if (!(await cache.match(packMark(pack)))) left.push([pack, files]);
  let bytes = SHELL_TOTAL - left.reduce((sum, [, files]) => sum + sizeOf(files), 0);
  let told = -1;
  const progress = async (more) => {
    bytes += more;
    const percent = Math.floor((100 * bytes) / Math.max(SHELL_TOTAL, 1));
    if (percent === told) return;
    told = percent;
    await tellOffline('saving', bytes, { own: true });
  };
  if (left.length > 0) await progress(0);
  try {
    await runAll(
      left.map(
        ([pack, files]) =>
          () =>
            savePack(cache, pack, files, progress),
      ),
    );
  } catch {
    // Asked for again the next time the game is opened.
    await tellOffline('failed', bytes, { own: true });
    return;
  }
  await tellOffline('saved', SHELL_TOTAL, { own: true });
  await dropOlder();
}

/**
 * Delete the last builds' caches, unless another tab is open, which may run one of them and still load its files, or a
 * newer build is coming in, whose cache is not an older one.
 */
async function dropOlder() {
  if (self.registration.installing || self.registration.waiting) return;
  const windows = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
  if (windows.length > 1) return;
  for (const name of await otherBuilds()) await caches.delete(name);
}

/** The first of these caches' copy of a URL, or undefined. */
async function inCaches(names, url) {
  for (const name of names) {
    const hit = await (await caches.open(name)).match(url);
    if (hit) return hit;
  }
  return undefined;
}

/** The cache entry that says a pack's files are all in: the pack's URL with a query no page asks for. */
const packMark = (pack) => `${new URL(pack, scope).href}?saved`;

/** Copy a pack's files from the last build's cache, if it has the same pack (its name is its contents' hash) whole. */
async function copyPack(cache, older, pack, files) {
  for (const name of older) {
    const old = await caches.open(name);
    if (!(await old.match(packMark(pack)))) continue;
    const hits = await Promise.all(files.map(([file]) => old.match(new URL(file, scope).href)));
    if (hits.some((hit) => !hit)) continue;
    for (let i = 0; i < files.length; i++) await cache.put(new URL(files[i][0], scope).href, hits[i]);
    await cache.put(packMark(pack), new Response(''));
    return true;
  }
  return false;
}

/** Download a pack whole and put its files in the cache. */
async function savePack(cache, pack, files, progress) {
  const url = new URL(pack, scope).href;
  // Named for its contents, so a copy the browser has is the same.
  const response = await fetch(new Request(url, { headers: { 'X-Precache': '1' }, cache: 'force-cache' }));
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const blob = await readAll(response, progress);
  const total = sizeOf(files);
  if (blob.size !== total) throw new Error(`${url}: ${blob.size} bytes, not ${total}`);
  let at = 0;
  for (const [file, size] of files) {
    const headers = { 'Content-Type': contentType(file), 'Content-Length': String(size) };
    await cache.put(new URL(file, scope).href, new Response(blob.slice(at, at + size), { headers }));
    at += size;
  }
  await cache.put(packMark(pack), new Response(''));
}

/** A response's body as a Blob, telling the progress as it comes, so a slow line shows it moving. */
async function readAll(response, progress) {
  if (!response.body) {
    const blob = await response.blob();
    await progress(blob.size);
    return blob;
  }
  const reader = response.body.getReader();
  const chunks = [];
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    chunks.push(next.value);
    await progress(next.value.byteLength);
  }
  return new Blob(chunks);
}

/** A packed file's type, by its name, as the server would have sent it. */
function contentType(file) {
  const ext = /\.(\w+)$/.exec(file)?.[1]?.toLowerCase();
  return (
    {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      svg: 'image/svg+xml',
      json: 'application/json',
      webmanifest: 'application/manifest+json',
      ogg: 'audio/ogg',
      wav: 'audio/wav',
      mp3: 'audio/mpeg',
      css: 'text/css',
      js: 'text/javascript',
      txt: 'text/plain',
      xml: 'application/xml',
      woff2: 'font/woff2',
      wasm: 'application/wasm',
      webp: 'image/webp',
      html: 'text/html',
    }[ext] ?? 'application/octet-stream'
  );
}

/**
 * How the install fetches a file without downloading again what the page has just loaded: a file named for its
 * contents never changes, so the browser's own cache serves it if it has it; any other file is asked for only if it changed since (a 304, no download, when it did not).
 */
function cacheMode(file) {
  return hashed(file) ? 'force-cache' : 'no-cache';
}

/**
 * Tell every page of the site how far the offline copy is: 'saving' while it comes in, 'saved' once it is whole,
 * 'failed' if a file could not be had. `more` has how far the part is that the game needs to start (the install's),
 * or `own`: the copy is of the build that runs the page. A first visit's page is not this worker's yet, so
 * uncontrolled pages are told too.
 */
async function tellOffline(state, bytes, more = {}) {
  const message = { type: 'offline-progress', state, bytes, totalBytes: SHELL_TOTAL, ...more };
  for (const client of await self.clients.matchAll({ includeUncontrolled: true, type: 'window' })) {
    client.postMessage(message);
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await carryAudio(await otherBuilds());
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'skip-waiting') self.skipWaiting();
  else if (type === 'finish-install') event.waitUntil(finishInstall());
  // The music, cached whole on the player's say (#505): the page asks, and the worker reports.
  else if (type === 'cache-audio') event.waitUntil(cacheAudio());
  else if (type === 'drop-audio') event.waitUntil(dropAudio());
  else if (type === 'audio-status') event.waitUntil(report(false));
});

/** Every audio file as [URL, bytes]: the build's list, put in by ui/scripts/pwa.ts. */
const AUDIO = __AUDIO__.map(([file, bytes]) => [new URL(file, scope).href, bytes]);
const AUDIO_TOTAL = AUDIO.reduce((sum, [, bytes]) => sum + bytes, 0);
/** How many files are fetched at once. */
const AUDIO_PARALLEL = 3;
/** The fill that is running, and whether it was told to stop. */
let filling = null;
let stop = false;
/** Files the running fill could not fetch. */
let failed = 0;

/** Tell every open page how far the audio is: 'working' while a fill runs, else 'done' once every file is in. */
async function report(working) {
  const cache = await caches.open(CACHE);
  const have = new Set((await cache.keys()).map((r) => r.url));
  const got = AUDIO.filter(([url]) => have.has(url));
  const bytes = got.reduce((sum, [, size]) => sum + size, 0);
  const state = working ? 'working' : got.length === AUDIO.length && AUDIO.length > 0 ? 'done' : 'idle';
  const message = {
    type: 'audio-progress',
    state,
    done: got.length,
    total: AUDIO.length,
    bytes,
    totalBytes: AUDIO_TOTAL,
    failed,
  };
  for (const client of await self.clients.matchAll()) client.postMessage(message);
}

/** Fetch the audio files the cache lacks, a few at a time. One failing file is counted, not the end of the rest. */
function cacheAudio() {
  if (!filling) {
    stop = false;
    failed = 0;
    filling = fill().finally(() => {
      filling = null;
    });
  }
  return filling;
}

async function fill() {
  const cache = await caches.open(CACHE);
  const have = new Set((await cache.keys()).map((r) => r.url));
  const queue = AUDIO.filter(([url]) => !have.has(url));
  await report(true);
  const worker = async () => {
    for (let next = queue.shift(); next && !stop; next = queue.shift()) {
      try {
        const response = await fetch(new Request(next[0], { cache: 'reload' }));
        if (response.status !== 200) throw new Error(String(response.status));
        if (!stop) await cache.put(next[0], response);
      } catch {
        failed++;
      }
      await report(true);
    }
  };
  await Promise.all(Array.from({ length: AUDIO_PARALLEL }, worker));
  await report(false);
}

/**
 * Put the music the last build's cache has into this one's before it goes, rather than download it again: a file
 * of the same name and size is the same file. A copy within the browser, quick next to the network.
 */
async function carryAudio(older) {
  const cache = await caches.open(CACHE);
  for (const [url, bytes] of AUDIO) {
    if (await cache.match(url)) continue;
    for (const name of older) {
      const hit = await (await caches.open(name)).match(url);
      if (hit && (await hit.clone().blob()).size === bytes) {
        await cache.put(url, hit);
        break;
      }
    }
  }
}

/** Drop every audio file from the cache; the ones that play again are cached as they play. */
async function dropAudio() {
  stop = true;
  await filling;
  const cache = await caches.open(CACHE);
  for (const [url] of AUDIO) await cache.delete(url);
  failed = 0;
  await report(false);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || !url.href.startsWith(scope)) return;
  event.respondWith(answer(event, request, url));
});

/** The cached file, or the network's (cached as it loads); a Range request is answered from a whole cached file. */
async function answer(event, request, url) {
  const cache = await caches.open(CACHE);
  const key = request.mode === 'navigate' ? PAGE : url.origin + url.pathname;
  const hit = await cache.match(key);
  if (hit) return slice(request, hit);
  // A tab still running the last build loads a file only that build has, which the site may not serve any more.
  const old = hashed(url.pathname) && (await inCaches(await otherBuilds(), key));
  if (old) return slice(request, old);
  let response;
  try {
    response = await fetch(request);
  } catch {
    // Offline and not cached: the page sees a failed load, as without a worker, and the worker logs nothing.
    return Response.error();
  }
  if (response.status === 200) {
    event.waitUntil(cache.put(key, response.clone()));
  } else if (response.status === 206) {
    // The audio element asks for a range; keep the whole file for next time.
    event.waitUntil(cache.add(key).catch(() => {}));
  }
  return response;
}

/** A cached whole file as the range the request asked for, as the network would have answered. */
async function slice(request, response) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (!range || (range[1] === '' && range[2] === '')) return response;
  const blob = await response.blob();
  const size = blob.size;
  const start = range[1] === '' ? Math.max(size - Number(range[2]), 0) : Number(range[1]);
  const end = range[1] === '' || range[2] === '' ? size - 1 : Math.min(Number(range[2]), size - 1);
  if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': response.headers.get('Content-Type') ?? blob.type,
      'Content-Range': `bytes ${start}-${end}/${size}`,
    },
  });
}
