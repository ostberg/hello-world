// Rebuilds data/gallery.json by driving tools/build-gallery.html in headless
// Chromium. Needs network access to api.themoviedb.org and image.tmdb.org.
//   TMDB_TOKEN=<API Read Access Token> npm run build:gallery
//   (add WORKERS=4 to run several browsers in parallel on a machine without a GPU)
// Never commit the token. (Alternative without Playwright: `npm start`, open
// tools/build-gallery.html in any browser, paste the token, and save the
// downloaded file as data/gallery.json.)
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { startServer } from './serve.mjs';

// createRequire so a globally installed Playwright (NODE_PATH) is found too.
const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8123;

const token = process.env.TMDB_TOKEN;
if (!token) {
  console.error('Set TMDB_TOKEN to your TMDB API Read Access Token.');
  process.exit(1);
}

// Parallel browser workers. 1 is fine on a machine with a GPU; use about one
// per CPU core where the browser falls back to software rendering.
const WORKERS = Math.max(1, Number(process.env.WORKERS) || 1);

const server = await startServer(PORT);
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const launch = () => chromium.launch(proxy ? { proxy: { server: proxy, bypass: '127.0.0.1,localhost' } } : {});

async function runShard(index, progress) {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    page.on('pageerror', (err) => console.error('page error:', err.message));
    await page.addInitScript((shard) => { window.__shard = shard; }, { index, count: WORKERS });
    await page.goto(`http://127.0.0.1:${PORT}/tools/build-gallery.html`);
    await page.fill('#token', token);
    await page.click('#start');
    for (;;) {
      const state = await page.evaluate(() => ({
        error: window.__error, done: Boolean(window.__gallery), progress: window.__progress,
      }));
      if (state.error) throw new Error(state.error);
      if (state.done) break;
      if (state.progress && state.progress.total) progress[index] = state.progress;
      await new Promise((r) => setTimeout(r, 1000));
    }
    return await page.evaluate(() => window.__gallery);
  } finally {
    await browser.close();
  }
}

try {
  const progress = [];
  const timer = setInterval(() => {
    const done = progress.reduce((n, p) => n + (p ? p.done : 0), 0);
    const total = progress.reduce((n, p) => n + (p ? p.total : 0), 0);
    console.log(`${done}/${total} people`);
  }, 30000);
  const parts = await Promise.all(Array.from({ length: WORKERS }, (_, i) => runShard(i, progress)));
  clearInterval(timer);

  // Merge the shards back into list order; the same person can turn up in two shards.
  const seen = new Set();
  const skipped = parts.flatMap((p) => p.skipped);
  const people = parts.flatMap((p) => p.people).sort((a, b) => a.order - b.order).filter((p) => {
    if (seen.has(p.id)) { skipped.push({ title: p.name, reason: 'duplicate of an earlier entry' }); return false; }
    seen.add(p.id);
    return true;
  }).map(({ order, id, ...rest }) => rest);
  const gallery = { ...parts[0], people, skipped };

  await writeFile(path.join(ROOT, 'data', 'gallery.json'), JSON.stringify(gallery) + '\n');
  console.log(`Wrote data/gallery.json: ${people.length} people, ${skipped.length} skipped.`);
  for (const s of skipped) console.log(`  skipped ${s.title}: ${s.reason}`);
} finally {
  server.close();
}
