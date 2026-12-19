// Serves dist/ (the landing page, with the game under play/) statically under a sub-path, as GitHub Pages does, for the
// browser scripts. Counts fetches of the data bundle.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Page, Request } from 'playwright-core';

export const dist = path.resolve(import.meta.dirname, '../../', process.env.DIST_DIR ?? 'dist');
const base = '/browsercol/';

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.ogg': 'audio/ogg',
};

/** The site under test: the game's URL (the site's play/ page), the site's root, and the data bundle fetches so far. */
export interface Site {
  /** The game, at <root>play/ (the site's root is the landing page, #374). */
  url: string;
  root: string;
  /** Counts a deployed site's data bundle fetches from the page's own requests; absent when the site is served here. */
  watch?: (page: Page) => unknown;
  dataFetches: () => number;
  /** Each file's full downloads by path; only for a site served here. */
  served?: () => Map<string, number>;
  /** The service worker install's requests (X-Precache), a 304 too, by path; only for a site served here. */
  precached?: () => Map<string, number>;
  /** Send the files whose path matches in so many seconds each, as a slow line would; only for a site served here. */
  slow?: (match: RegExp | null, seconds?: number) => void;
  resetDataFetches: () => number;
  close: () => void;
}

/**
 * A site already deployed (--url https://host/path/), tested as is: nothing is served, and the
 * data bundle fetches are counted from the page's own requests, so call watch(page) on each page.
 */
function remoteSite(raw: string): Site {
  let dataFetches = 0;
  const root = raw.endsWith('/') ? raw : raw + '/';
  return {
    url: root + 'play/',
    root,
    watch: (page: Page) =>
      page.on('request', (r: Request) => {
        // The service worker's install fetches the data bundle too (X-Precache), as for a site served here.
        if (/\/assets\/data-[^/]*\.json$/.test(new URL(r.url()).pathname) && !r.headers()['x-precache']) {
          dataFetches++;
        }
      }),
    dataFetches: () => dataFetches,
    resetDataFetches: () => (dataFetches = 0),
    close: () => {},
  };
}

/** Start serving; resolves to { url, dataFetches(), close() }. With --url, the deployed site instead. */
export async function serveDist(): Promise<Site> {
  const i = process.argv.indexOf('--url');
  if (i >= 0) return remoteSite(process.argv[i + 1]!);
  let dataFetches = 0;
  /** Each file's full downloads (a 304 is not one), by its path under the site. */
  const served = new Map<string, number>();
  const precached = new Map<string, number>();
  let slow: { match: RegExp | null; seconds: number } = { match: null, seconds: 0 };
  const server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url!, 'http://x').pathname);
    // The service worker's install fetches the data bundle too (X-Precache); only the page's own fetches count.
    if (/\/assets\/data-[^/]*\.json$/.test(name) && !req.headers['x-precache']) dataFetches++;
    if (req.headers['x-precache']) precached.set(name, (precached.get(name) ?? 0) + 1);
    if (!name.startsWith(base)) return res.writeHead(404).end();
    const file = path.join(dist, path.normalize(name.slice(base.length) + (name.endsWith('/') ? 'index.html' : '')));
    if (!file.startsWith(dist) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
    // Caching headers as GitHub Pages sends them, so the browser's cache and the worker's use of it are as live.
    const stat = fs.statSync(file);
    const etag = `"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
    const headers = { 'Cache-Control': 'max-age=600', ETag: etag };
    if (req.headers['if-none-match'] === etag) return res.writeHead(304, headers).end();
    served.set(name, (served.get(name) ?? 0) + 1);
    res.writeHead(200, { ...headers, 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    if (!slow.match?.test(name)) return void fs.createReadStream(file).pipe(res);
    const bytes = fs.readFileSync(file);
    const steps = 40;
    let sent = 0;
    const timer = setInterval(
      () => {
        res.write(bytes.subarray((bytes.length * sent) / steps, (bytes.length * (sent + 1)) / steps));
        if (++sent < steps) return;
        clearInterval(timer);
        res.end();
      },
      (slow.seconds * 1000) / steps,
    );
    res.on('close', () => clearInterval(timer));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}${base}`;
  return {
    url: `${root}play/`,
    root,
    dataFetches: () => dataFetches,
    resetDataFetches: () => (dataFetches = 0),
    served: () => served,
    precached: () => precached,
    slow: (match, seconds = 4) => void (slow = { match, seconds }),
    close: () => server.close(),
  };
}
