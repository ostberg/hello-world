// Builds data/gallery.json: for every name in data/people.json, collect a few
// photos from TMDB (The Movie Database) and English Wikipedia and compute a
// face descriptor for each.
//
// Runs entirely in a browser (tools/build-gallery.html). scripts/build-gallery.mjs
// drives the same page headlessly and writes the file.
//
// TMDB needs an "API Read Access Token" (free account, themoviedb.org ->
// Settings -> API). It is only sent to api.themoviedb.org and never stored.
// Without a token only Wikipedia is used.

import { loadModels, toCanvas, describeLargestFace, distance } from './face.js';

const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/w500';
const WIKI = 'https://en.wikipedia.org/api/rest_v1/page/summary/';
const DELAY_MS = 60; // stay far below TMDB's rate limit (~40 requests/second)
const WIKI_DELAY_MS = 800; // Wikimedia asks scripts to go gently
const SAME_PERSON = 0.6; // descriptor distance under which two photos agree

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Retries rate-limit (429) and server errors with a growing, jittered pause.
async function getWithRetry(url, init, { allow404 = false } = {}) {
  for (let attempt = 0; ; attempt++) {
    // A refused request can arrive without CORS headers, which the browser
    // reports as a thrown network error instead of a status; retry those too.
    const res = await fetch(url, init).catch(() => ({ ok: false, status: 599 }));
    if (res.ok || (allow404 && res.status === 404)) return res;
    if (res.status === 401) throw new Error('TMDB rejected the token (401). Use the "API Read Access Token".');
    if ((res.status !== 429 && res.status < 500) || attempt === 5) {
      throw new Error(res.status === 599 ? 'network error' : `HTTP ${res.status}`);
    }
    await sleep(2000 * (attempt + 1) * (1 + Math.random()));
  }
}

async function tmdb(path, params, token) {
  const res = await getWithRetry(`${API}${path}?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  await sleep(DELAY_MS);
  return res.json();
}

// The most popular person whose name matches exactly; else TMDB's top hit.
async function findPerson(name, token) {
  const { results = [] } = await tmdb('/search/person', { query: name, include_adult: 'false' }, token);
  const withPhoto = results.filter((r) => r.profile_path);
  const exact = withPhoto.filter((r) => norm(r.name) === norm(name));
  const pool = exact.length ? exact : withPhoto.slice(0, 1);
  return pool.sort((a, b) => b.popularity - a.popularity)[0] || null;
}

// Each source returns { name, born, page, credit, source, photos: [urls] }
// or { skip: reason }.

async function fromTmdb(name, token) {
  if (!token) return { skip: 'TMDB: no token given' };
  // "Jane Fraser (executive)" is a Wikipedia-style title; TMDB wants the bare name.
  const hit = await findPerson(name.replace(/\s*\([^)]*\)$/, ''), token);
  if (!hit) return { skip: 'TMDB: not found, or no photo' };
  const detail = await tmdb(`/person/${hit.id}`, { append_to_response: 'images' }, token);
  // Main profile photo first, then the best-rated alternatives.
  const paths = [detail.profile_path, ...((detail.images && detail.images.profiles) || [])
    .sort((a, b) => b.vote_average - a.vote_average).map((p) => p.file_path)];
  return {
    source: 'TMDB',
    name: detail.name,
    born: detail.birthday ? Number(detail.birthday.slice(0, 4)) : null,
    page: `https://www.themoviedb.org/person/${hit.id}`,
    photos: [...new Set(paths.filter(Boolean))].slice(0, 5).map((p) => IMG + p),
  };
}

async function fromWikipedia(name) {
  const res = await getWithRetry(WIKI + encodeURIComponent(name.replace(/ /g, '_')), undefined, { allow404: true });
  await sleep(WIKI_DELAY_MS);
  if (res.status === 404) return { skip: 'Wikipedia: no article' };
  const page = await res.json();
  if (page.type !== 'standard') return { skip: `Wikipedia: "${name}" is ambiguous` };
  if (!page.thumbnail || !page.originalimage) return { skip: 'Wikipedia: no free photo' };
  const text = `${page.description || ''} ${page.extract || ''}`;
  const born = text.match(/born[^)]{0,40}?(\d{4})/) || text.match(/\([^)]{0,40}?(\d{4})\s*[–-]/);
  // Ask for the standard 500px rendering when the original is big enough.
  const thumb = page.originalimage.width >= 500
    ? page.thumbnail.source.replace(/\/\d+px-/, '/500px-') : page.thumbnail.source;
  const file = decodeURIComponent(page.originalimage.source.split('?')[0].split('/').pop());
  return {
    source: 'Wikipedia',
    name: page.title,
    born: born ? Number(born[1]) : null,
    page: page.content_urls.desktop.page,
    // The file page carries the author and licence, as required for attribution.
    credit: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file)}`,
    photos: [thumb.split('?')[0]],
  };
}

async function describePhoto(url, credit) {
  const res = await getWithRetry(url);
  const canvas = await toCanvas(await res.blob());
  await sleep(url.includes('wikimedia.org') ? WIKI_DELAY_MS : DELAY_MS);
  const face = await describeLargestFace(canvas);
  if (!face) return null;
  return {
    image: url,
    ...(credit ? { credit } : {}),
    // Face box as fractions of the image, so the UI can crop to the face.
    box: [face.box.x / canvas.width, face.box.y / canvas.height,
      face.box.width / canvas.width, face.box.height / canvas.height].map((v) => +v.toFixed(4)),
    descriptor: Array.from(face.descriptor, (v) => +v.toFixed(4)),
  };
}

// `shard` ({ index, count }) lets several pages split the list between them.
export async function buildGallery({ peopleUrl, modelsUrl, token, shard = { index: 0, count: 1 }, onProgress = () => {} }) {
  const lists = await (await fetch(peopleUrl)).json();
  const { bornAfter = 0, photosPerPerson = 3, sources = {} } = lists._filters || {};
  let entries = [];
  for (const [category, names] of Object.entries(lists)) {
    if (!Array.isArray(names)) continue; // skips "_comment" and "_filters"
    for (const name of names) entries.push({ name, category, order: entries.length });
  }
  entries = entries.filter((e) => e.order % shard.count === shard.index);

  onProgress({ stage: 'models' });
  await loadModels(modelsUrl);

  const people = [];
  const skipped = [];
  for (let i = 0; i < entries.length; i++) {
    const { name, category, order } = entries[i];
    onProgress({ stage: 'faces', done: i, total: entries.length, title: name });
    // The first source that yields a face decides who this is; photos from the
    // other source are kept only if their face agrees with it, which filters
    // out namesakes and group shots.
    const order2 = sources[category] || sources.default || ['tmdb', 'wikipedia'];
    const reasons = [];
    let person = null;
    for (const src of order2) {
      let found;
      try {
        found = src === 'tmdb' ? await fromTmdb(name, token) : await fromWikipedia(name);
      } catch (err) {
        if (/token/i.test(err.message)) throw err;
        found = { skip: `${src}: ${err.message}` };
      }
      if (found.skip) { reasons.push(found.skip); continue; }
      if (found.born && found.born <= bornAfter) {
        if (!person) { reasons.push(`born ${found.born}, outside the bornAfter filter`); break; }
        continue;
      }
      let kept = 0;
      for (const url of found.photos) {
        if (person && person.photos.length >= photosPerPerson) break;
        const photo = await describePhoto(url, found.credit).catch(() => null);
        if (!photo) continue;
        if (!person) {
          person = { order, name: found.name, category, born: found.born, page: found.page, photos: [photo] };
          kept++;
        } else if (distance(photo.descriptor, person.photos[0].descriptor) < SAME_PERSON) {
          person.photos.push(photo);
          if (!person.born) person.born = found.born;
          kept++;
        }
      }
      if (!kept) reasons.push(`${found.source}: no matching face in photos`);
    }
    if (person) people.push(person);
    else skipped.push({ title: name, reason: reasons.join('; ') });
  }

  onProgress({ stage: 'done', done: entries.length, total: entries.length });
  return {
    model: 'face-api (vladmandic) 1.7.15: ssd_mobilenetv1 + face_landmark_68 + face_recognition',
    source: 'TMDB (themoviedb.org) profile images and English Wikipedia lead images',
    built: new Date().toISOString(),
    people,
    skipped,
  };
}
