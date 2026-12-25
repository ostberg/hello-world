// Rebuilds data/gallery.json by driving tools/build-gallery.html in headless
// Chromium. Needs network access to api.themoviedb.org and image.tmdb.org.
//   TMDB_TOKEN=<API Read Access Token> npm run build:gallery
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

const server = await startServer(PORT);
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
const browser = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: '127.0.0.1,localhost' } } : {});
try {
  const page = await browser.newPage();
  page.on('pageerror', (err) => console.error('page error:', err.message));
  await page.goto(`http://127.0.0.1:${PORT}/tools/build-gallery.html`);
  await page.fill('#token', token);
  await page.click('#start');

  let last = '';
  for (;;) {
    const state = await page.evaluate(() => ({
      error: window.__error, done: Boolean(window.__gallery), progress: window.__progress,
    }));
    if (state.error) throw new Error(state.error);
    if (state.done) break;
    const p = state.progress;
    const line = p ? `${p.stage} ${p.done ?? ''}${p.total ? '/' + p.total : ''}` : 'starting';
    if (line !== last && (!p || p.stage !== 'faces' || p.done % 25 === 0)) console.log(line);
    last = line;
    await new Promise((r) => setTimeout(r, 1000));
  }

  const gallery = await page.evaluate(() => window.__gallery);
  await writeFile(path.join(ROOT, 'data', 'gallery.json'), JSON.stringify(gallery) + '\n');
  console.log(`Wrote data/gallery.json: ${gallery.people.length} people, ${gallery.skipped.length} skipped.`);
  for (const s of gallery.skipped) console.log(`  skipped ${s.title}: ${s.reason}`);
} finally {
  await browser.close();
  server.close();
}
