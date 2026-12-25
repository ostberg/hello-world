# Doppelgänger

Two bits of fun with faces:

- **Famous look-alike:** add a photo and see which famous person (actor,
  musician, politician, athlete, business leader, media figure) has the most
  similar face.
- **Compare two photos:** add two of your own photos, such as two siblings,
  and see how alike the faces are.

It is a static web app for personal use. The face analysis runs in your
browser, so **your photos are never uploaded anywhere**.

## Run it

Needs Node.js 18+ (only for the tiny local web server; there is nothing to install).

```sh
npm start            # then open http://localhost:8080/
```

Any static file server works too, and the folder can be published as-is on
GitHub Pages or similar. Opening `index.html` straight from disk does not
work, because browsers block module scripts and `fetch` on `file://`.

## Hosting

See `DEPLOY.md` for running it on Google Cloud Run, private behind Google
sign-in.

## How it works

1. `vendor/face-api` + `models/` detect the largest face in the photo and turn
   it into a 128-number "descriptor".
2. `data/gallery.json` holds precomputed descriptors (up to three photos) for each famous person.
3. The app ranks the gallery by Euclidean distance to your descriptor and
   shows the closest faces.

## Building or changing the famous-faces gallery

"Compare two photos" works out of the box. "Famous look-alike" needs
`data/gallery.json`, which is built from `data/people.json` (names grouped by
category, plus filters) using photos from [TMDB](https://www.themoviedb.org/)
and English Wikipedia.

For TMDB you need a free account and its **API Read Access Token**
(themoviedb.org → Settings → API). Keep it out of the repo. Without a token
the build uses Wikipedia only. Then either:

- **In a browser:** `npm start`, open
  <http://localhost:8080/tools/build-gallery.html>, paste the token, press
  Start, and save the downloaded file as `data/gallery.json`.
- **Headless:** `TMDB_TOKEN=<token> npm run build:gallery` (needs Playwright:
  `npm i -D playwright && npx playwright install chromium`). Add `WORKERS=4`
  on a machine without a GPU.

Both need internet access to `api.themoviedb.org`, `image.tmdb.org`,
`en.wikipedia.org`, `upload.wikimedia.org` and `thumb.wikimedia.org`. A full
build takes from a few minutes (with a GPU) to about 40 minutes. People with
no usable photo are skipped and listed at the end, with the reason.

The headless build identifies itself to Wikimedia with the `homepage` URL in
`package.json`, as Wikimedia's robot policy requires. Update it if the repo
moves.

## Credits and licences

- Face models and library: [@vladmandic/face-api](https://github.com/vladmandic/face-api)
  1.7.15, MIT (see `vendor/face-api/LICENSE`).
- Celebrity photos and data: TMDB, under its non-commercial API terms, and
  Wikipedia / Wikimedia Commons (freely licensed; each result links to the
  photo's credit page). Photos are not stored in this repo; they load from
  those sites when shown. This product uses the TMDB API but is not endorsed
  or certified by TMDB.

This is an entertainment app. See `CLAUDE.md` for design decisions and limits.
