# Little Notes

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

Little Notes is a place to write a letter to a friend and send it. You write on a single sheet of paper, add photos and song links, and send it as a link that anyone can open or that asks for a passcode first. Drafts stay in your browser until you send them, and there are no accounts.

## Running it

You need Node 20 or newer. Install the dependencies with `npm install`, then run `npm run dev` to start the app at http://localhost:5173. Use `npm test` to run the tests, `npm run typecheck` to check types, and `npm run build` to produce a production build in `dist/`, which `npm run preview` serves locally.

In development the API runs inside the Vite server and stores letters on disk under `.data/`, so no cloud account or configuration is needed. Copy `.env.example` to `.env.local` only if you want to set `DATA_DIR` or a fixed `TOKEN_SECRET`; without one, a random secret is made at startup and passcode-letter image links stop working when the server restarts.

In development, http://localhost:5173/styleguide shows every note theme with the same sample note and every chrome control in its states, over a light and a dark theme. Themes live in `src/theme/` (the CSS custom properties they provide are listed in `src/theme/vars.ts`) and the chrome controls in `src/ui/`. The styleguide is left out of production builds.

## Deploying

The app deploys to Vercel as a static Vite build with four Node.js functions: `api/letters.ts` serves every `/api/letters` route (a rewrite in `vercel.json` sends nested paths such as `/api/letters/:id/assets/:hash` to it), `api/sweep.ts` deletes letters that were created but never sent within a day, and `api/note.ts` and `api/og.ts` give each note's link its own preview when it is shared. A rewrite sends `/n/:id` to `api/note.ts`, which returns the built `index.html` (bundled into the function by `includeFiles`) with the note's Open Graph tags in its head, and `/api/og/:id` to `api/og.ts`, which draws the note's preview image; see `server/og/`. Letters are stored in Cloudflare R2 through its S3-compatible API.

1. In Cloudflare, create an R2 bucket and an R2 API token with Object Read & Write permission scoped to that bucket. Note the account id, the token's access key id and secret access key, and the bucket name. The bucket needs no public access, because every read goes through the API.
2. In the Vercel project, set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET` from step 1, `TOKEN_SECRET` to a random string of at least 32 characters (`openssl rand -base64 48`), and `CRON_SECRET` to a random string of letters and digits of at least 16 characters. `.env.example` describes each one. A deployment without R2 or `TOKEN_SECRET` answers API requests with an error instead of falling back to local storage.
3. Recommended for public deployments:
   - Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (or connect Upstash via Vercel Storage, which sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`) for atomic passcode lockout with exponential backoff, per-IP rate limiting on note creation and passcode opens, and sender-only envelope open counts. Without Upstash, passcode lockout still runs atomically using R2 conditional `If-Match` writes on `meta.json`, and open counts stay hidden.
   - Set `TURNSTILE_SECRET_KEY` and `VITE_TURNSTILE_SITE_KEY` (from a Cloudflare Turnstile widget in Managed/Interaction-only mode) to guard `POST /api/letters` against automated storage abuse.
4. Optionally set `SITE_URL` to the public origin, such as `https://sendlittlenotes.com`, for the absolute URLs in the site's own preview tags; without it a production build uses the project's production domain.
5. Deploy. The `crons` entry in `vercel.json` calls `GET /api/sweep` once a day at 04:17 UTC, and Vercel sends `Authorization: Bearer $CRON_SECRET` with it; any other caller gets 401. Cron jobs run only on the production deployment, and on the Hobby plan Vercel may run a daily job at any time within the scheduled hour. To run the sweep by hand, call it with the same header: `curl -H "Authorization: Bearer $CRON_SECRET" https://<your-domain>/api/sweep`.

Passcode-protected notes are end-to-end encrypted in the browser (PBKDF2-SHA256 → HKDF split into a server auth key and a browser-only AES-256-GCM key) before upload, so the server and R2 store only ciphertext for both text and photos. Image uploads are capped at 2 MB each by the API, well under Vercel's 4.5 MB request body limit. Every `/n/*` page and `/api/*` response carries `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex`, because the link is all that protects a letter sent to anyone with it.

## Fonts

The app's typeface is [Allo](https://allo.joshpuckett.me) by Josh Puckett, installed from npm as `allo-font` and served with the app, and cut into static faces for the link-preview images (see `src/fonts/allo/README.md`). It is licensed under the SIL Open Font License 1.1, whose text ships with the package in `node_modules/allo-font/OFL.txt`. The other note themes load their faces from Google Fonts, each under its own open licence.
