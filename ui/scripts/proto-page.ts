// Shoot a standalone prototype page: `just browser proto-page --dir tools/proto-ground-bench/river-shaders --out x.png`.
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { browserNames, launchBrowser, opt } from './common.ts';

const root = path.resolve(import.meta.dirname, '../../', opt('dir', '.'));
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent((req.url ?? '/').split('?')[0]).replace(/\/$/, '/index.html'));
  if (!file.startsWith(root) || !fs.existsSync(file)) return void res.writeHead(404).end();
  res
    .writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
    .end(fs.readFileSync(file));
});
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
const browser = await launchBrowser(browserNames()[0]);
const [w, h] = opt('size', '1300x1700').split('x').map(Number);
const page = await browser.newPage({ viewport: { width: w, height: h } });
page.on('pageerror', (e) => console.log('page error:', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('console error:', m.text()));
await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
for (const click of opt('click', '').split(',').filter(Boolean)) await page.click(`button:has-text("${click}")`);
await new Promise((ok) => setTimeout(ok, Number(opt('wait', '2500'))));
console.log('err:', await page.textContent('#err').catch(() => ''));
const out = path.resolve(import.meta.dirname, '../../.cache', opt('out', 'proto-page.png'));
fs.writeFileSync(out, await page.screenshot({ fullPage: true }));
await browser.close();
server.close();
