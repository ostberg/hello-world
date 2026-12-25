// Shared face-embedding helpers, used by both the app (js/app.js) and the
// gallery builder (js/gallery-builder.js) so that query photos and gallery
// photos go through exactly the same pipeline.
//
// Relies on the global `faceapi` from vendor/face-api/face-api.js.

/* global faceapi */

const MAX_SIDE = 1024; // downscale large photos before detection

let modelsReady = null;

export function loadModels(baseUrl) {
  if (!modelsReady) {
    modelsReady = Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri(baseUrl),
      faceapi.nets.faceLandmark68Net.loadFromUri(baseUrl),
      faceapi.nets.faceRecognitionNet.loadFromUri(baseUrl),
    ]);
  }
  return modelsReady;
}

// Draws a Blob/File/ImageBitmap/HTMLImageElement onto a canvas, honouring
// EXIF orientation for blobs and capping the longest side at MAX_SIDE.
export async function toCanvas(source) {
  let img = source;
  if (source instanceof Blob) {
    img = await createImageBitmap(source, { imageOrientation: 'from-image' });
  }
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  if (img.close) img.close();
  return canvas;
}

// Returns { descriptor: Float32Array(128), box: {x,y,width,height}, faces }
// for the largest face in the canvas, or null if no face is found.
export async function describeLargestFace(canvas) {
  const results = await faceapi
    .detectAllFaces(canvas, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.4 }))
    .withFaceLandmarks()
    .withFaceDescriptors();
  if (!results.length) return null;
  results.sort((a, b) => b.detection.box.area - a.detection.box.area);
  const { x, y, width, height } = results[0].detection.box;
  return { descriptor: results[0].descriptor, box: { x, y, width, height }, faces: results.length };
}

export function distance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

// Maps descriptor distance to a 0-100 "resemblance" figure. Deliberately
// generous (owner's decision: the app should be kind and flattering): with
// this model the same person usually scores a distance under ~0.6 and
// unrelated people ~0.7-1.0, which this maps to roughly 80+ and 50-70.
// It is a presentation scale, not a probability.
export function resemblance(dist) {
  return Math.round(100 * Math.min(1, Math.max(0, 1.25 - 0.75 * dist)));
}

// A warm one-liner for the top match. Never comments on specific features
// (the model does not tell us which ones match) and never says anything
// negative, however distant the match.
export function compliment(dist, name) {
  const lines = dist < 0.5
    ? [`Wow. You and ${name} could be mistaken for each other.`,
       `Uncanny! Has anyone ever asked you for ${name}'s autograph?`]
    : dist < 0.65
      ? [`A striking likeness. You and ${name} share a seriously good look.`,
         `You have real ${name} energy, and it suits you.`]
      : [`There is a lovely touch of ${name} about you.`,
         `You are in great company: we see a hint of ${name} in you.`];
  return lines[Math.floor(Math.random() * lines.length)];
}

// The same idea for two of the user's own photos (e.g. siblings).
export function pairCompliment(dist) {
  const lines = dist < 0.4
    ? ['Practically twins! Is this the same gorgeous person twice?',
       'Two of a kind. The likeness is remarkable.']
    : dist < 0.6
      ? ['No doubt about it: you two clearly share the good genes.',
         'Peas in a pod. The resemblance is wonderful.']
      : dist < 0.8
        ? ['Alike in all the best ways, each with your own spark.',
           'There is a real likeness here, and two great faces.']
        : ['Two wonderfully distinct faces, each a great look of its own.',
           'Each one of a kind, and both lovely.'];
  return lines[Math.floor(Math.random() * lines.length)];
}
