// Doppelgänger app: embeds the largest face in the user's photo and ranks the
// prebuilt gallery (data/gallery.json) by descriptor distance. Everything runs
// locally; the photo is never sent anywhere.

import { loadModels, toCanvas, describeLargestFace, distance, resemblance, compliment, pairCompliment } from './face.js';

const $ = (id) => document.getElementById(id);
const RUNNERS_UP = 6;

let gallery = [];
let imageBase = '';
let lastQuery = null; // { descriptor, canvas, box, faces }

function setStatus(text, isError = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', isError);
}

// Draws a square crop centred on a face box (in source pixels), with margin.
function drawFace(target, source, box) {
  const sw = source.naturalWidth || source.width;
  const sh = source.naturalHeight || source.height;
  const side = Math.min(Math.max(box.width, box.height) * 1.7, sw, sh);
  const sx = Math.min(Math.max(box.x + box.width / 2 - side / 2, 0), sw - side);
  const sy = Math.min(Math.max(box.y + box.height / 2 - side / 2, 0), sh - side);
  const ctx = target.getContext('2d');
  ctx.clearRect(0, 0, target.width, target.height);
  ctx.drawImage(source, sx, sy, side, side, 0, 0, target.width, target.height);
}

function drawPerson(target, person, photo) {
  const img = new Image();
  img.referrerPolicy = 'no-referrer';
  img.onload = () => {
    const [x, y, w, h] = photo.box;
    drawFace(target, img, {
      x: x * img.naturalWidth, y: y * img.naturalHeight,
      width: w * img.naturalWidth, height: h * img.naturalHeight,
    });
  };
  img.src = imageBase + photo.image;
  target.setAttribute('role', 'img');
  target.setAttribute('aria-label', person.name);
}

function link(href, text) {
  const a = document.createElement('a');
  a.href = href;
  a.textContent = text;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function activeCategories() {
  return new Set([...document.querySelectorAll('#filters input:checked')].map((i) => i.value));
}

// A person's score is that of their best-matching photo.
function closestPhoto(person) {
  let best = { person, photo: person.photos[0], dist: Infinity };
  for (const photo of person.photos) {
    const dist = distance(lastQuery.descriptor, photo.descriptor);
    if (dist < best.dist) best = { person, photo, dist };
  }
  return best;
}

function render() {
  if (!lastQuery) return;
  const cats = activeCategories();
  const ranked = gallery
    .filter((p) => cats.has(p.category))
    .map(closestPhoto)
    .sort((a, b) => a.dist - b.dist);

  if (!ranked.length) {
    $('result').hidden = true;
    setStatus('Pick at least one category to match against.', true);
    return;
  }

  const [top, ...rest] = ranked;
  drawFace($('you'), lastQuery.canvas, lastQuery.box);
  drawPerson($('them'), top.person, top.photo);
  $('them-name').textContent = top.person.name;
  $('score').textContent = `${resemblance(top.dist)}%`;
  // Keep the same line while only the filters change, so it does not flicker.
  if (lastQuery.topName !== top.person.name) {
    lastQuery.topName = top.person.name;
    lastQuery.line = compliment(top.dist, top.person.name);
  }
  $('headline').textContent = lastQuery.line;
  $('top-meta').replaceChildren(
    `${top.person.category} · `, link(top.person.page, 'profile and photo on TMDB'),
  );

  $('others').replaceChildren(...rest.slice(0, RUNNERS_UP).map(({ person, photo, dist }) => {
    const li = document.createElement('li');
    const canvas = Object.assign(document.createElement('canvas'), { width: 200, height: 200 });
    drawPerson(canvas, person, photo);
    const name = document.createElement('b');
    name.append(link(person.page, person.name));
    const meta = document.createElement('span');
    meta.append(`${resemblance(dist)}%`);
    li.append(canvas, name, meta);
    return li;
  }));

  $('result').hidden = false;
  setStatus(lastQuery.faces > 1
    ? `We spotted ${lastQuery.faces} faces and went with the one front and centre.`
    : `Compared with ${ranked.length} famous faces. Try another photo any time.`);
}

async function handleFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    setStatus('That does not look like a photo. Try a JPEG or PNG.', true);
    return;
  }
  setStatus('Analysing your photo…');
  try {
    const canvas = await toCanvas(file);
    const face = await describeLargestFace(canvas);
    if (!face) {
      $('result').hidden = true;
      setStatus('We could not quite make out a face. A brighter, front-facing photo will do you justice.', true);
      return;
    }
    lastQuery = { ...face, canvas };
    render();
  } catch (err) {
    console.error(err);
    setStatus('We could not open that photo. Try a JPEG or PNG.', true);
  }
}

function buildFilters() {
  const cats = [...new Set(gallery.map((p) => p.category))];
  for (const cat of cats) {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'checkbox', value: cat, checked: true });
    input.addEventListener('change', render);
    label.append(input, cat);
    $('filters').append(label);
  }
  $('filters').hidden = false;
}

// Hooks a file input and its surrounding label up to choose / drop.
function wireDrop(zone, input, onFile) {
  input.addEventListener('change', () => { onFile(input.files[0]); input.value = ''; });
  for (const type of ['dragenter', 'dragover']) {
    zone.addEventListener(type, (e) => { e.preventDefault(); zone.classList.add('over'); });
  }
  for (const type of ['dragleave', 'drop']) {
    zone.addEventListener(type, (e) => { e.preventDefault(); zone.classList.remove('over'); });
  }
  zone.addEventListener('drop', (e) => onFile(e.dataTransfer.files[0]));
}

// ---- Compare two photos -------------------------------------------------

const pair = { a: null, b: null }; // descriptors

async function handlePairFile(side, file) {
  const status = (text, isError = false) => {
    $('cmp-status').textContent = text;
    $('cmp-status').classList.toggle('error', isError);
  };
  if (!file || !file.type.startsWith('image/')) {
    status('That does not look like a photo. Try a JPEG or PNG.', true);
    return;
  }
  status('Analysing…');
  try {
    const canvas = await toCanvas(file);
    const face = await describeLargestFace(canvas);
    if (!face) {
      status('We could not quite make out a face. A brighter, front-facing photo will do you justice.', true);
      return;
    }
    drawFace($(`face-${side}`), canvas, face.box);
    $(`slot-${side}`).classList.add('filled');
    pair[side] = face.descriptor;
    status(face.faces > 1 ? `We spotted ${face.faces} faces in that one and went with the one front and centre.` : '');
  } catch (err) {
    console.error(err);
    status('We could not open that photo. Try a JPEG or PNG.', true);
    return;
  }
  if (pair.a && pair.b) {
    const dist = distance(pair.a, pair.b);
    $('cmp-score').textContent = `${resemblance(dist)}%`;
    $('cmp-headline').textContent = pairCompliment(dist);
    $('cmp-headline').hidden = false;
  } else {
    status('Lovely. Now add the other photo.');
  }
}

// ---- Tabs ---------------------------------------------------------------

function selectTab(name) {
  for (const id of ['famous', 'compare']) {
    $(id).hidden = id !== name;
    $(`tab-${id}`).setAttribute('aria-selected', String(id === name));
  }
}

async function init() {
  $('tab-famous').addEventListener('click', () => selectTab('famous'));
  $('tab-compare').addEventListener('click', () => selectTab('compare'));
  // Dropping outside a drop zone should not navigate away to the image.
  for (const type of ['dragover', 'drop']) window.addEventListener(type, (e) => e.preventDefault());

  try {
    await loadModels('models');
  } catch (err) {
    console.error(err);
    setStatus('The face models could not be loaded. Check the models folder.', true);
    $('cmp-status').textContent = $('status').textContent;
    return;
  }

  // Compare mode needs only the models.
  wireDrop($('slot-a'), $('file-a'), (f) => handlePairFile('a', f));
  wireDrop($('slot-b'), $('file-b'), (f) => handlePairFile('b', f));
  $('cmp-status').textContent = 'Ready when you are.';

  // Look-alike mode also needs the gallery.
  try {
    const res = await fetch('data/gallery.json');
    if (!res.ok) throw new Error('The famous-faces gallery has not been built yet (see README). Comparing two photos works already.');
    const data = await res.json();
    gallery = data.people;
    imageBase = data.imageBase || '';
    if (!gallery.length) throw new Error('data/gallery.json has no people in it.');
    buildFilters();
    wireDrop($('drop'), $('file'), handleFile);
    window.addEventListener('paste', (e) => {
      const file = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'));
      if (file && !$('famous').hidden) handleFile(file);
    });
    setStatus(`Ready. ${gallery.length} famous faces loaded.`);
  } catch (err) {
    console.error(err);
    setStatus(err.message, true);
    selectTab('compare');
  }
}

init();
