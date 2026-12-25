# Deploying to Google Cloud Run, private behind Google sign-in

Written for a person or an AI agent (for example Gemini in Cloud Shell) that
is already signed in to the owner's Google Cloud account. Everything needed is
in this repo; no secrets are required to deploy.

## Goal and hard requirements

- Host the static app on **Cloud Run**.
- **Only Google accounts the owner names may open it.** The app is for
  personal use and must not be publicly reachable (this is also a condition
  of the TMDB non-commercial terms the photo data is used under).
- **Never** deploy with `--allow-unauthenticated`, and never grant
  `allUsers` or `allAuthenticatedUsers` any role on the service.
- Do not add a database, storage bucket or any other service. Photos are
  analysed in the visitor's browser; the server only sends static files.
- Do not put the TMDB token anywhere in Google Cloud. It is used only to
  build `data/gallery.json`, which is already committed.

## What gets deployed

`Dockerfile` builds a `node:22-slim` image that runs `scripts/serve.mjs`, a
dependency-free static file server. It listens on `0.0.0.0:$PORT` (Cloud Run
sets `PORT`, default 8080) and serves only `index.html`, `style.css`, `js/`,
`data/`, `models/` and `vendor/`. There is no build step and no `npm install`.

Before deploying, check that `data/gallery.json` exists. Without it the
"Famous look-alike" tab shows a notice and only "Compare two photos" works.

## Steps

The commands below reflect Cloud Run's built-in Identity-Aware Proxy (IAP)
support as of 2025. **Check them against the current Google documentation
("Configure IAP for Cloud Run") before running**; flags may have changed.

Fill in: `PROJECT_ID`, `REGION` (for example `us-central1`), and the Google
account emails that should have access.

```sh
gcloud config set project PROJECT_ID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com iap.googleapis.com

# 1. Build from source and deploy, private, with IAP in front.
gcloud beta run deploy doppelganger \
  --source . --region REGION \
  --no-allow-unauthenticated --iap \
  --memory 256Mi --cpu 1 --min-instances 0 --max-instances 1

# 2. Let the IAP service itself call the service.
PROJECT_NUMBER=$(gcloud projects describe PROJECT_ID --format='value(projectNumber)')
gcloud run services add-iam-policy-binding doppelganger --region REGION \
  --member "serviceAccount:service-${PROJECT_NUMBER}@gcp-sa-iap.iam.gserviceaccount.com" \
  --role roles/run.invoker

# 3. Allow each person (repeat per email).
gcloud beta iap web add-iam-policy-binding \
  --resource-type cloud-run --service doppelganger --region REGION \
  --member user:SOMEONE@example.com \
  --role roles/iap.httpsResourceAccessor
```

## Verify

1. `gcloud run services describe doppelganger --region REGION --format='value(status.url)'`
2. Open the URL in a private browser window: it must ask for Google sign-in.
3. Sign in with an allowed account: the app loads, and "Compare two photos"
   gives a score for two face photos.
4. Sign in with an account that is **not** allowed: access must be refused.
5. `curl -s -o /dev/null -w '%{http_code}\n' URL` must not print `200`.

## Known caveat

Cloud Run's built-in IAP has required the project to belong to a Google Cloud
**organization**, and by default admits only users of that organization. If
the project is under a personal Gmail account with no organization, or people
outside the organization need access, step 1 or 3 may fail. Options then, in
order of preference; **ask the owner before choosing**:

1. Put the project under the owner's organization, if they have one.
2. An external HTTPS load balancer with IAP and a custom OAuth consent
   screen in front of the service (costs roughly $18/month and needs a
   domain name).
3. Do not fall back to a public service.

## Updating and removing

- Update: re-run step 1 after pulling new commits.
- Remove: `gcloud run services delete doppelganger --region REGION`.

## Cost

Scales to zero when idle. At personal usage this stays within Cloud Run's
free tier; Cloud Build and Artifact Registry storage for one small image cost
at most a few cents a month.
