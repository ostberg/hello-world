// Builds data/gallery.json from TMDB (The Movie Database): for every name in
// data/people.json, find the person, take a few of their profile photos and
// compute a face descriptor for each.
//
// Runs entirely in a browser (tools/build-gallery.html). scripts/build-gallery.mjs
// drives the same page headlessly and writes the file.
//
// Needs a TMDB "API Read Access Token" (free account, themoviedb.org ->
// Settings -> API). The token is only used for requests to api.themoviedb.org
// and is never stored.

import { loadModels, toCanvas, describeLargestFace, distance } from './face.js';

const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/w500';
const DELAY_MS = 60; // stay far below TMDB's rate limit (~40 requests/second)
const SAME_PERSON = 0.6; // descriptor distance under which two photos agree

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

async function getWithRetry(url, init) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, init);
    if (res.ok) return res;
    if (res.status === 401) throw new Error('TMDB rejected the token (401). Use the "API Read Access Token".');
    if ((res.status !== 429 && res.status < 500) || attempt === 3) throw new Error(`HTTP ${res.status}`);
    await sleep(1500 * (attempt + 1));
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

async function describePhoto(filePath) {
  const res = await getWithRetry(IMG + filePath);
  const canvas = await toCanvas(await res.blob());
  await sleep(DELAY_MS);
  const face = await describeLargestFace(canvas);
  if (!face) return null;
  return {
    image: filePath,
    // Face box as fractions of the image, so the UI can crop to the face.
    box: [face.box.x / canvas.width, face.box.y / canvas.height,
      face.box.width / canvas.width, face.box.height / canvas.height].map((v) => +v.toFixed(4)),
    descriptor: Array.from(face.descriptor, (v) => +v.toFixed(4)),
  };
}

// `shard` ({ index, count }) lets several pages split the list between them.
export async function buildGallery({ peopleUrl, modelsUrl, token, shard = { index: 0, count: 1 }, onProgress = () => {} }) {
  if (!token) throw new Error('A TMDB API Read Access Token is required.');
  const lists = await (await fetch(peopleUrl)).json();
  const { bornAfter = 0, photosPerPerson = 3 } = lists._filters || {};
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
  const seen = new Set();
  for (let i = 0; i < entries.length; i++) {
    const { name, category, order } = entries[i];
    onProgress({ stage: 'faces', done: i, total: entries.length, title: name });
    try {
      const hit = await findPerson(name, token);
      if (!hit) { skipped.push({ title: name, reason: 'not found on TMDB, or no photo' }); continue; }
      if (seen.has(hit.id)) { skipped.push({ title: name, reason: 'duplicate of an earlier entry' }); continue; }
      seen.add(hit.id);

      const detail = await tmdb(`/person/${hit.id}`, { append_to_response: 'images' }, token);
      const born = detail.birthday ? Number(detail.birthday.slice(0, 4)) : null;
      if (born && born <= bornAfter) {
        skipped.push({ title: name, reason: `born ${born}, outside the bornAfter filter` });
        continue;
      }

      // Main profile photo first, then the best-rated alternatives.
      const paths = [detail.profile_path, ...((detail.images && detail.images.profiles) || [])
        .sort((a, b) => b.vote_average - a.vote_average).map((p) => p.file_path)];
      const photos = [];
      for (const filePath of [...new Set(paths.filter(Boolean))].slice(0, photosPerPerson + 2)) {
        if (photos.length >= photosPerPerson) break;
        const photo = await describePhoto(filePath).catch(() => null);
        // Drop photos whose face disagrees with the main one (e.g. a group shot).
        if (photo && (!photos.length || distance(photo.descriptor, photos[0].descriptor) < SAME_PERSON)) {
          photos.push(photo);
        }
      }
      if (!photos.length) { skipped.push({ title: name, reason: 'no face detected in photos' }); continue; }

      people.push({ order, id: hit.id, name: detail.name, category, born, page: `https://www.themoviedb.org/person/${hit.id}`, photos });
    } catch (err) {
      if (/token/i.test(err.message)) throw err;
      skipped.push({ title: name, reason: `failed: ${err.message}` });
    }
  }

  onProgress({ stage: 'done', done: entries.length, total: entries.length });
  return {
    model: 'face-api (vladmandic) 1.7.15: ssd_mobilenetv1 + face_landmark_68 + face_recognition',
    source: 'TMDB (themoviedb.org) person profile images',
    imageBase: IMG,
    built: new Date().toISOString(),
    people,
    skipped,
  };
}
