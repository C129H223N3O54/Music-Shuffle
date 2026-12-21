# Changelog

All notable changes to Music Shuffle will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.2/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [2.3.1] — 2026-12-21 — Switching lists

### Fixed
- **Songs from the previous list after switching lists.** The two preloaded queue tracks belonged to the old list and were still played next. The queue now remembers its list (`State.queueListId`); switching lists, shuffling or skipping discards a queue from another list, and a queue fill still running for the old list drops its results. Test `U48`.

---

## [2.3.0] — 2026-12-20 — Festival lists

### Added
- **Festival lists.** "New list" has a *Content* choice:
  - **Wacken Open Air** — the sync server reads `wacken.com/fileadmin/Json/bandlist-concert.json` (the file behind the official band filter). It contains the Spotify artist ID of each band, so no name matching and no Spotify quota is needed; bands without a Spotify profile are counted and reported. The list remembers source and festival edition (`festival: { source, uid, removed }`).
  - **Paste line-up** for any other festival — split by lines, commas, `•`, `|` (country codes like `(DE)` and numbering removed), each name searched on Spotify; exact single matches are ticked, uncertain or missing ones are not.
- **Daily update** (`sync-server/festival-lineup.js`, `data/festivals.json`): at most once a day, only for sources a list uses. New bands are added to the list on the server (so the weekly mix uses them), cancelled ones removed; bands the user removed stay removed, own artists stay. `POST /api/lists` applies the same rules, so an older state from the app cannot drop new bands. A new festival edition (new ID in the file, or more than half of the line-up replaced under the same ID) gets its own line-up; the old list stays as it is.
- On opening, the app shows new and cancelled bands as a toast; new bands carry a "NEW" badge for 14 days. Artist images are loaded one by one in the background (`GET /artists/{id}`, at most 200 per run, stops on a Spotify block).
- API: `GET /api/festivals`, `GET /api/festival?source=wacken[&uid=]`, `POST /api/festival/refresh?source=wacken` (at most every 10 min).
- Tests: `tests/festival.test.js` (F1–F10), UI `U47a–c`.

---

## [2.2.1] — 2026-12-19 — New address, update script

### Changed
- **New address:** the app and sync API run at `https://shuffle.jem.rocks/music-shuffle/` (port 443, no longer `:8443`). `DEPLOY.md` has a new section "Adresse der App ändern" (Spotify redirect URI, `data/config.js`, `data/.env` + recreate the container, devices).
- **`deploy/update.sh`:** the throw-away `alpine/git` container is named `music-shuffle-git` instead of a random Docker name, so Container Manager "stopped unexpectedly" notifications are recognisable. A leftover from an aborted run is removed first.

---

## [2.2.0] — 2026-12-18 — Maintainability 4/4: ES modules

Last of four maintainability steps (checks → logic/UI split → server split → ES modules).

### Changed
- **All 13 app files are ES modules** (no build step). `index.html` loads the Spotify SDK and `config.js` as classic scripts and then only `<script type="module" src="app.js">`; everything else comes via `import`. Before: 221 global names shared by all files. Now: 121 exported, 100 private to their file. Imports/exports were generated from a scope analysis (eslint-scope), not by hand.
- **Server sandbox:** the shared files (`i18n.js`, `spotify-api.js`, `js/core.js`, `js/shuffle.js`, `js/playlist.js`) are still run in the vm sandbox per playlist job (own state, own `fetch`). New `sync-server/lib/esm-script.js` turns them into scripts first (import lines out, `export` dropped, line numbers kept).
- **Tests:** with `window.__MS_TEST__` the new `js/test-hooks.js` exposes all exports as read-only getters; three tests that swapped app functions now use the page (toasts from the DOM, a full queue instead of a disabled refill) or the new `cancelRateLimitRetry()`.
- Removed `cssUrl()` (unused since v2.0.0 — found by `no-unused-vars`, which now works across files).

### Tests
- `LINT-ESM`: shared files only use `import { a } from './x.js'` and `export function/const/let`, import only from each other, and convert cleanly for the sandbox. `LINT-LIST`: every web app `.js` is linted. `U46`: without test mode no app name is global and the app still starts without errors.

---

## [2.1.6] — 2026-12-18 — Maintainability 3/4: Server split

### Changed
- **`sync-server.js` (730 lines) split into modules**; the entry point (191 lines) only wires them together:
  - `lib/settings.js` (environment → frozen config), `lib/json-file.js` (read / atomic write — before copied five times), `lib/data-files.js`, `lib/cache-store.js`, `lib/validate.js`, `lib/http.js` (headers, CORS, JSON, body), `lib/auth.js` (Spotify login check, per-client budget), `lib/static.js` (web app, strict CSP), `lib/router.js` (route table).
  - `routes/data.js` and `routes/playlist.js`: endpoints as `router.on('METHOD', '/api/…', handler)` instead of one long `if` chain.
  - From `playlist-job.js` (612 → 412 lines): `playlist-memory.js`, `playlist-schedule.js`, `remote-plays.js`.
  - Dependencies are passed in (factories), no module reads another's globals. Behaviour unchanged — all server tests pass unchanged.
- `Dockerfile` copies the whole `sync-server/` folder, so new modules are always in the image.
- New lint check `LINT-GIT`: no code file may match `.gitignore` (the first CI run caught `lib/config.js` being ignored by the rule for the personal `config.js` — the module is now `lib/settings.js`).

### Added
- **CI builds and runs the Docker image** like on the NAS (`--read-only`, `--cap-drop ALL`, `no-new-privileges`, volume for `/data`) and runs `tests/docker-smoke.js`: version from `js/core.js`, every file `index.html` and the service worker need is served, strict CSP, API locked without login.

---

## [2.1.5] — 2026-12-18 — Maintainability 2/4: Logic and UI split

### Changed
- **Logic and UI separated.** The files the server runs in its sandbox now contain logic only:
  - `js/shuffle.js` (446 → 183 lines): source selection, Smart Shuffle, Round Robin, song lock. Playing, queue, history, blacklist UI, playlist from history, error display → new **`js/queue.js`**.
  - `js/playlist.js` (778 → 234 lines): build and save the playlist to go. Dialog, background chip, server job control, weekly mix, cover, "played on the go" import, browser run → new **`js/playlist-ui.js`**.
  - `js/core.js`: `showToast`, `safeUrl`/`cssUrl`/`_validImageUrl` and the global image error listener → `js/ui.js`. `core.js` no longer touches the DOM when loaded.
- The server sandbox no longer needs a fake `document` or `HTMLImageElement`.
- Dependencies of the shared logic now only point downwards: `shuffle.js` uses `core.js` + `SpotifyAPI` (before: 14 names from 8 files incl. UI), `playlist.js` uses `core`, `shuffle`, `SpotifyAPI`, `I18N`.

### Tests
- `LINT-SERVER`: `core.js`, `shuffle.js`, `playlist.js` are linted against exactly what the sandbox provides — any use of `document`, `window` or a UI function fails (control check verified). Also checks that `SCRIPTS` in `playlist-job.js` matches.

---

## [2.1.4] — 2026-12-18 — Maintainability 1/4: Checks

First of four maintainability steps (checks → split logic/UI → split server → ES modules).

### Added
- **Lint suite** `tests/lint.test.js` (ESLint 9, `eslint:recommended` + security and error-prone rules: `no-eval`, `no-implied-eval`, `no-new-func`, `eqeqeq` smart, `no-var`, `prefer-const`, …). For the classic browser scripts it collects all top-level names and hands each file the names of the others, so `no-undef` catches misspelled cross-file names; `LINT0` fails if a top-level name is declared in two files.
- **CI** `.github/workflows/test.yml`: all suites (`node tests/run-all.js`, Chromium via Playwright) on every pull request and push to `main`; actions pinned to commit SHAs, `contents: read` only.
- `tests/package-lock.json` is now committed (reproducible `npm ci`); `actions/checkout` v5.1.0 / `actions/setup-node` v5.0.0 (Node 24) in both workflows.

### Fixed
- Seven lint findings: `prefer-const` (3), unnecessary regex escapes (2), lexical declaration in a `case` without block, unused `openSheet` in `app.js`. No behaviour change.

---

## [2.1.3] — 2026-12-18 — Strict CSP enforced

### Changed
- **Strict CSP enforced** — the server now sends `strictCsp()` as `Content-Security-Policy` with `index.html` (v2.1.2: report-only). Trial in real use: no violations while playing; a network capture showed the page itself only talks to its own server, `api.spotify.com`, `i.scdn.co` (images) and `sdk.scdn.co` — audio, licence and dealer traffic runs inside the Spotify player iframe under its own CSP. The base CSP in `index.html` stays; both apply.
- **Kill switch** `CSP_REPORT_ONLY=1` (`data/.env`): back to report-only without a code change.

### Tests
- `U45` now checks the enforced header and that an injected inline style is blocked; `S15` checks the strict page CSP; `S18` kill switch.

---

## [2.1.2] — 2026-12-17 — Stricter CSP (trial)

### Changed
- **No inline styles any more** — all 61 `style="…"` attributes in `index.html` and the JS templates moved to classes / ID rules in `style.css`; bar sizes in the stats are set via CSSOM (`_applyBarSizes`). Computed styles of all 1,528 elements compared before/after: identical.
- **Stricter CSP as `Content-Security-Policy-Report-Only`** (sent by the server with `index.html`, `strictCsp()`): `style-src 'self'` (no `'unsafe-inline'`), `connect-src` only `'self'`, `api.spotify.com`, `accounts.spotify.com` and the `syncUrl` from `data/config.js`, `frame-src` only `sdk.scdn.co`, `frame-ancestors 'none'`. Violations are reported in the browser console; the enforced CSP in `index.html` is unchanged. Next step: enforce it once real use (Spotify player) shows no violations.
- Release workflow: `actions/checkout` pinned to a commit SHA (v4.4.0).

### Tests
- `U45` strict CSP: zero violations on app start and all templates, sync address from `config.js` allowed, control check detects an injected inline style.

---

## [2.1.1] — 2026-12-17 — Security Hardening

Review against the CWE Top 25 (XSS, injection, path traversal, missing authorization, CSRF, information exposure, …).

### Changed
- **Fail closed** (CWE-862/284): without `ALLOWED_USERS` the sync API answers `503 NO_ALLOWED_USERS` instead of being open to anyone. `ALLOW_OPEN=1` opens it explicitly (local tests only). `/api/health` reports `auth: "missing"`.
- **Login check budget per client** (CWE-400/307): random tokens from one sender can no longer use up the shared budget and lock out the real user. 10 checks/min per client, 60/min overall; behind a reverse proxy the last `X-Forwarded-For` entry counts (the one the proxy adds).
- **Input validation** (CWE-20/1321): `/api/lists` (id + name, max. 10,000), `/api/stats` (objects, max. 200,000, finite shuffles), `/api/blacklist` (track IDs, max. 50,000), schedule settings (known keys only). List IDs used as object keys must match `[A-Za-z0-9_-]` and can't be `__proto__`/`constructor`/`prototype` (playlist memory, weekly mix, job); the app renames such IDs on load.
- **No internal error details** in API responses (CWE-209/200): unexpected errors → `500 Interner Fehler`, details in the log.
- **Headers**: API `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`; app `frame-ancestors 'none'`, `Permissions-Policy`; both `Strict-Transport-Security`.
- **Container**: `read_only`, `tmpfs /tmp`, `no-new-privileges`, `cap_drop: ALL`, `mem_limit 512m`.
- `SECURITY.md` (private vulnerability reports), README security section.

### Upgrade
- `data/.env` must contain `ALLOWED_USERS` (it already does on the NAS: `kampfmade`).

### Tests
- `S14` input validation, `S15` headers, `S16` per-client login budget incl. spoofed `X-Forwarded-For`, `S17` fail closed.

---

## [2.1.0] — 2026-12-17 — Intro Filter

### Added
- **"No intros" filter** (per list, `filters.noIntro`) — hides tracks whose title contains the word "intro" (`/\bintro\b/i`): "Intro", "Intro - …", "… (Intro)". "Introduction" is kept. Applies to shuffle, queue and the playlist to go (browser and server).

### Tests
- `L30` filter matches/keeps, `U44` filter saved per list.

---

## [2.0.1] — 2026-12-15 — Renamed Playlist Stays

### Changed
- **A playlist to go renamed in Spotify is left alone** — before writing, the app and the server job read the linked playlist's name (`GET /playlists/{id}?fields=name`). If it no longer starts with "Music Shuffle – ", the playlist belongs to the user: songs and name stay untouched, the link is dropped and a new playlist is created (same name/number as before; rolling refreshes fill the new one with 250 songs). Applies to update, extend, rolling and the weekly mix. The dialog says so right away; the server job reports `renamedFrom`. If Spotify doesn't answer, nothing changes (as before).
- The songs of the renamed playlist stay in the list's song memory, so the new playlist brings other songs.

### Tests
- `J16` renamed → old playlist untouched, new one created (250 instead of 25 for rolling), linked in `lists.json`; not renamed → same playlist. `U43` dialog hint, link dropped, new playlist, no write to the old one.

---

## [2.0.0] — 2026-12-15 — Playlist to Go 2.0 & Spotify Rules

Includes the never-released 1.12.0 (song memory, extend).

### Added
- **Song memory for "Playlist to go"** — per list, the server remembers every song that was in one of the list's playlists (`data/playlist-memory.json`). The next playlist only brings songs that weren't in any of them, other versions of the same song included. An artist without new songs drops out and the playlist is filled with the others. The dialog shows the count; "Reset memory" (asks once more) clears it. API `GET/POST/DELETE /api/playlist-memory`.
- **"Extend existing"** — appends new songs to the linked playlist (`POST …/items`, never a song already in it).
- **"Refresh rolling"** (server only) — swaps 25/50/100 songs: first those played on the go, then the oldest; the rest keeps its order, the playlist keeps its size. The server stores the playlist order in the memory; playlists from before 2.0.0 are extended once instead.
- **Weekly mix** — `PUT/GET/DELETE /api/playlist-schedule` (`data/playlist-schedule.json`): weekday, hour and time zone per list; the server starts the job itself with the option chosen (update/extend/rolling), size, filters and settings stored with it. A finished weekly mix is reported once as a toast.
- **Played on the go** — with the new scope `user-read-recently-played` the server polls `/me/player/recently-played` every 30 min and keeps plays whose context is a playlist to go (`data/remote-plays.json`). The app imports them into stats and song lock on open and acknowledges them (`GET/DELETE /api/remote-plays`). Those songs are the first to go when refreshing rolling.
- **Size 100/250/500** and **"Only new"** (albums of the last 3/6/12 months, `releasedAfter`; genres are skipped then).
- **Estimate of new songs left** in the dialog (`SpotifyAPI.estimateNewSongs`, from the cache; uncached albums by track count, marked "approx.").
- **Custom cover** — Canvas JPEG in Sideforge style (no Spotify elements), uploaded once per playlist with the new scope `ugc-image-upload`.
- **Account dialog** — "Log out" and "Disconnect Spotify": `DELETE /api/user-data` deletes lists, stats, blacklist, history, memory, schedule, plays, job and the server grant; browser storage is cleared; link to spotify.com/account/apps.
- Missing server scopes are reported (`missingScopes` in `/api/spotify/grant`); the dialog offers "Reconnect server".

### Changed
- **Spotify Developer Terms / Design Guidelines**:
  - Spotify content is cached for at most 30 days (`CACHE_KEEP`, client and server): album lists refreshed after 7 days, song lists after 21; a failed refresh keeps the old entry as reserve until 30 days.
  - Covers are no longer blurred, cropped or overlaid: background is a gradient from the cover colour, album tile actions sit below the cover, corners 4/8 px.
  - Attribution with the official Spotify icon (monochrome, `icons/brand/spotify-icon.svg`), "Listen on Spotify".
  - Explicit badge on tracks.
  - README section for people who host their own instance (own Developer app, 5-user limit, privacy policy if others use it).
- **Accessibility**: dialogs get `role=dialog`/`aria-modal`, focus moves in, is trapped and returns; icon buttons get labels; `prefers-reduced-motion`; visible focus ring.
- CORS allows `PUT`.

### Upgrade
- Open the playlist dialog once and click **"Reconnect server"** — the server needs the new scopes for the cover and "played on the go". Everything else works without it.
- New files in `data/`: `playlist-memory.json`, `playlist-schedule.json`, `remote-plays.json`. Cache entries older than 30 days are dropped on the first start.

### Tests
- `L24` 30-day cache, `L28` exclusion incl. versions, `L29` estimate. `J11` memory/extend, `J12` user data delete, `J13` only new, `J14` cover + played on the go + rolling, `J15` weekly mix. `U37`/`U38` memory/extend, `U39` account dialog, `U40` compliance styling, `U41` rolling/weekly mix/scopes/cover, `U42` import plays on the go.

---

## [1.11.0] — 2026-12-11 — Update or New Playlist

### Fixed
- **Shuffle played only one song while the Spotify quota for artists was used up** — album lists expired after 24 h and were dropped (the server only had 39 artists left); whenever shuffle picked another artist, no track came and the queue ran empty. Now:
  - Cache entries now stay until they are successfully reloaded (client and server, `cache.json`/`tracks.json`) — if Spotify doesn't answer (quota, block, offline), the old album or song list keeps working. Only entries not renewed for a year (e.g. artists no longer in any list) are dropped.
  - Album lists are refreshed after 7 days instead of 24 h (saves up to ~400 requests a day; new releases show up with up to a week's delay). Song lists still after 30 days.
  - While a group is blocked, shuffle and queue only pick sources with cached data (`SpotifyAPI.canUseArtist/canUseAlbum/canUseGenre`), also in round robin. The playlist to go stays fair: the server waits out the block, the browser stops with the time — a blocked source counts as "Spotify not answering", not as exhausted.
  - If a song list can't be loaded because of a block, the artist's discography no longer counts as exhausted — the song lock is not reset.

### Added
- **Playlist to go: update or create new** — if the list already has a linked playlist, the dialog asks: "Update existing" (default, as before) or "Create new". "Create new" creates a separate private playlist; the previous one stays unchanged in Spotify and the list links to the new one from then on (future updates go there). Additional playlists of a list are numbered: "Music Shuffle – Metal", "… (2)", "… (3)"; the number stays when updating (`playlistNo`/`playlistSeq` in the list, also in `lists.json` and the job status). Works in the browser and on the server (the job gets the list without `playlistId`). The choice survives "Connect server". Next time the dialog opens, "Update existing" is selected again.

### Tests
- `L24` rewritten: song list 10 days from cache, 31 days reloaded; album list 2 days from cache, 8 days reloaded; failed refresh keeps the old entry. `S1`/`S4` adjusted (entries kept up to a year). `L27` quota while shuffling: expired album list used (asked once), uncached artist not usable, song lock kept. `S1`/`S6` adjusted (album lists kept 30 days). `U36` quota with a cached and an uncached artist: shuffle plays and fills the queue from the cached one, no requests for the blocked one. `U35` made robust (waits for the enabled button, reads the request body).
- `U24`/`U25` extended: choice hidden without a linked playlist, shown with "update" preselected otherwise. `U34` "Create new" in the browser: new playlist, previous one untouched, list links to the new one, default back to "update". `U34` also checks numbering "(2)" → "(3)" and that updating keeps "(3)". `U35` "Create new" with the server job: list sent without `playlistId`, with number 2. `J10` server creates "… (2)" and stores playlist + number in `lists.json`.

---

## [1.10.0] — 2026-12-10 — Spotify Links & Quota

### Added
- **Links back to Spotify** (Spotify Developer Policy II.4, binding for existing apps from 7 January 2027): title, artist, album and cover in Now Playing and fullscreen link to Spotify; artist and album tiles, album browser, search results, queue, history, blacklist, log and stats get a small "Open on Spotify" link. A click opens Spotify only (new tab), not the tile underneath. Under the track info: "Music data and cover art from Spotify".
- **Spotify quota detection** — since July 2026 Spotify answers an exhausted quota with `429` and `error.reason = "QUOTA_EXCEEDED"`. Quotas count per developer account and per group of endpoints (unpublished "buckets"), blocks last up to ~24 h. The app now blocks only the affected group (e.g. loading albums) instead of everything, asks again only after 30 min (then 60, 120 … max. 4 h; on the server exactly per `Retry-After`) and says so: "Spotify quota used up — retrying today at 17:46 (in 30 min)". Playback and devices keep working.

### Changed
- **Playlist job on the server is more economical**: one Spotify request every 4 s instead of 1.5 s (`JOB_MIN_INTERVAL_MS` in `data/.env` to tune), requests are counted. The log says why and after how many requests it waits ("Spotify quota used up at 49/250 songs after 812 requests — waiting until …") and how many a finished playlist needed. The dialog distinguishes "quota used up" from "Spotify is blocking".
- v1.9.2 said Spotify blocks per authorization — more likely it blocks per quota group; the fix (don't adopt the server's block in the app) stays.

### Tests
- `L26` quota: only the group is blocked (30 min), no retries, other groups keep working. `J9` job with `QUOTA_EXCEEDED`: waits with reason "quota", log with songs + requests, finishes, requests counted. `U32` Spotify links + attribution, click opens only Spotify. `U33` quota while shuffling: message with next attempt, no further artist requests, devices keep working.

---

## [1.9.2] — 2026-12-08 — Server Block Stays on the Server

### Fixed
- **App unusable while the server's Spotify access was blocked** — v1.9.1 assumed a Spotify 429 block applies to the whole app (one client ID). It doesn't: on 08.12.2026 the server's own access (playlist job) got a new 24 h block while the browser kept getting `200`. Because the app adopted the server's block, it sent no Spotify requests at all ("No active device", no playback), and the server refused to verify browser logins during the block (all sync requests `503`, "Sync server unreachable" — especially right after an update, when the login cache is empty).
  - The app no longer adopts the server's block (`/api/health` and the job status don't report one anymore). The playlist dialog still shows the job's wait time.
  - Login verification is independent of the job's block again: it always asks Spotify (`/v1/me`). Only if `/v1/me` itself fails (429/5xx/timeout) do logins verified within the last 2 h stay valid (then at most one check per minute and token); new logins get `503` until `/v1/me` answers again.
  - The job keeps its own block across restarts (`adoptRateLimit` is now used only there).
- Shuffle toast during a longer backoff says when the next attempt comes ("Spotify rate limit — retrying today at 21:58 (in 15 min)") instead of claiming a block end the browser can't know.

### Tests
- `J3` extended: during the job's block a new browser login is verified normally, `/api/health` reports no block. `J8` rewritten: `/v1/me` 429 → verified login stays valid (1 check), new login `503`, works again right after. `U31` inverted: the app ignores a reported server block and keeps querying Spotify.

---

## [1.9.1] — 2026-12-07 — Wait Time with Date

### Changed
- **No more probing during a known Spotify block** — the server can read Spotify's `Retry-After` (the browser can't, Spotify doesn't expose the header via CORS). It now remembers the block end (from the playlist job and from 429s on the login check), stops asking Spotify until then — including the login check; logins verified within the last 2 h stay valid — and reports it as `spotifyBlockedUntil` in `/api/health` and the job status. The app adopts that end time (`SpotifyAPI.adoptRateLimit`, capped at 48 h): no requests to Spotify until then. On a 429 it asks the server right away (at most every 30 s). Pressing play during a long block says until when: "Spotify is blocking the app — free again tomorrow at 20:27 (in 21 h 43 min)", and retries after the block ends.

### Fixed
- **"No matching track found" during a Spotify block** — some lookups swallow the 429; shuffle now shows the block message instead and retries after the block.
- **Playlist to go: wait time without a date** — the server waits out Spotify blocks exactly, but the app only showed the clock time. Spotify likes to block for 24 h, so "continues at 20:27" looked like it was in the past (it meant tomorrow 20:27). The dialog and chip now show day and remaining time: "today / tomorrow / on 09.12. at 20:27 (in 21 h 43 min)", "in 3 days" from 48 h on, "shortly" when it is about to continue. Same for the browser mode's long-block message.

### Tests
- `U29` extended: wait text with day + remaining time, `_lpWhen()` for 10 s / 24 h / 3 days.
- `L25` adopting the block end: no request until then, past values ignored, capped at 48 h.
- `J3` extended: `/api/health` reports the job's block end. `J8` 429 on the login check: block remembered, no further `/v1/me` calls, `/api/health` reports the end, verified logins keep working.
- `U31` app adopts a 26 h block from `/api/health`: shuffle sends no Spotify request and shows day + remaining time.

---

## [1.9.0] — 2026-12-07 — Playlist on the Server

### Added
- **Playlist to go runs on the sync server** (`sync-server/playlist-job.js`). The server loads `i18n.js`, `spotify-api.js`, `js/core.js`, `js/shuffle.js` and `js/playlist.js` unchanged into a `vm` sandbox — exactly the same selection as in the browser, no duplicated logic. Only `fetch` is replaced: Spotify requests go out for real (Node can read `Retry-After`, the browser cannot), album/track caches go straight into the server cache, tokens come from the server's own Spotify access. Base pace 1 request / 1.5 s, blocks of any length are waited out (`LONG_BLOCK = ∞`), loading errors back off (30 s … 10 min) instead of aborting.
- **Own Spotify access for the server** (`sync-server/spotify-grant.js`, `data/spotify-grant.json`, mode `600`). "Connect server" in the dialog runs a second PKCE authorization with playlist scopes only (`state=srv…`); the app sends code + verifier, the server exchanges them itself and checks the token belongs to the same allowed user. Refresh tokens rotate with every refresh and are stored immediately; `invalid_grant` (6-month expiry or revoked) marks the access as invalid and the app asks to reconnect. Tokens never leave the server. The browser login is untouched — sharing its refresh token would log the browser out on the next rotation.
- **Survives restarts** — progress and a checkpoint (collected tracks, lock copy, artist spacing, Round Robin order, exhausted sources) are stored in `data/playlist-job.json`; on start the server resumes where it stopped (e.g. NAS update via `deploy/update.sh`). A playlist created right before a restart is remembered, so no duplicate is created.
- API: `GET/POST/DELETE /api/spotify/grant`, `GET/POST/DELETE /api/playlist-job` (one job at a time; DELETE cancels a running job or acknowledges a finished one). The new playlist ID is also written to `lists.json`.
- App: dialog starts the server job when the server is connected, otherwise offers "Connect server" (or "build in the browser" as before). Polls every 3 s; the chip also shows a running or finished server job after reopening the app; Spotify pauses show the time the server continues.
- `buildListPlaylistTracks()` got `resume` / `onCheckpoint` / `patient` options; `SpotifyAPI.startServerGrant()`, `takeServerGrantCallback()`, `syncFetch(…, { raw: true })`.

### Tests
- New suite `server-playlist.test.js` against a fake Spotify: `J1` connect (code exchanged server-side, no tokens in responses, file `600`), `J2` job end-to-end (40 songs, no duplicates, artist spacing, `playlistId` in `lists.json`), `J3` 429 with `Retry-After` waited out exactly + second run overwrites the same playlist, `J4` token rotation after 401, `J5` restart in the middle → continues at the same position, no second playlist, `J6` cancel, `J7` revoked access → `GRANT_INVALID`.
- `U28`–`U30`: "Connect server" flow (playlist scopes only, browser login unchanged), server job with chip/pause time/done/acknowledge, reload shows a running job and cancel stops it on the server.

---

## [1.8.1] — 2026-12-05 — Rate Limits (429) + Background Playlist

### Added
- **Playlist to go in the background** — "Run in background" hides the dialog while the playlist keeps being built; a chip in the toast stack (bottom right, above the mini player on phones) shows the progress, turns into "ready — open" or "problem — open", and reopens the dialog on click. Errors while minimized also show as a toast. The dialog remembers its list, so switching lists meanwhile does not affect "Try again".

### Fixed
- **Playlist to go stopped after ~50 songs when Spotify answered 429** — a failed album request returned an empty track list, three such misses marked the artist as "exhausted", and the playlist ended with "that is all the list has". Loading errors now never count as a miss (`SpotifyAPI.failureCount()`); after 8 failed picks in a row or a long block the generation stops with a clear message.
- **Throttle did not hold under concurrency** — `_throttle()` computed the same wait for every caller, so shuffle, queue and playlist running in parallel fired together. Every request now reserves its own time slot synchronously: at most one request per interval, app-wide.
- **429 handling kept the block alive** — only the request that got the 429 waited; all others continued, and each retried on its own every 30 s.

### Changed
- **Shared back-off after 429** — all requests pause together, queued requests are re-queued behind the block, and the interval doubles (up to 4 s, back to 1 s after 2 min without 429).
- **Exponential back-off without `Retry-After`** — Spotify does not send `Access-Control-Expose-Headers: Retry-After`, so browsers cannot read it (it was always the 30 s default). The app now backs off 30 s → 60 s → 120 s … (max. 15 min), sends only one probe per block, and reports blocks longer than 60 s immediately (`retryAt`) instead of waiting. A readable `Retry-After` is still used as is.
- Playlist dialog shows pauses live ("Spotify is throttling, continuing in … s"), a long block ends with "free again around HH:MM", and Cancel reacts immediately.
- The live shuffle retries after the block instead of every 35 s.
- **Album track lists are cached for 30 days** instead of 24 h (client `TRACK_CACHE_TTL`, server `tracks.json`) — they practically never change, and with 24 h the cache was mostly empty, so the playlist had to load almost every album again. Album lists per artist (`cache.json`) stay at 24 h for new releases.
- Sync server sends JSON responses ≥ 16 KB gzip-compressed when the client accepts it — the 30-day track cache is loaded completely on app start.

### Tests
- `L21` (throttle with 6 parallel requests), `L22` (429 without `Retry-After`: everyone pauses, doubled interval, nothing fails), `L23` (permanent 429: back-off, fail fast, one probe per block, `Retry-After` 1 h), `P5` (playlist reaches 250 songs although every 3rd album request fails), `P6` (long block: generation stops within milliseconds with the time instead of hanging), `L24` (30-day track cache, 24 h album lists), `S13` (gzip), `U27` (background run: chip, app usable, reopen); `S1`/`S4` adjusted to the new lifetimes.

---

## [1.8.0] — 2026-12-04 — Playlist to Go

### Added
- **Playlist to go** — new entry in the list menu (⋮). Builds a Spotify playlist of **250 songs** from the active list with the same logic as the shuffle button and the queue (`chooseSource()` + `fetchTrackFor()`): Smart Shuffle or Round Robin, favorites, artist repeat limit, list filters, blacklist, "only new songs", auto-skip. Every song (including single/album versions) appears at most once; when the list has fewer songs, the playlist ends there. Progress bar, cancel, "Open in Spotify" link. Meant to be played in order (Spotify shuffle off).
- **One playlist per list** — the playlist ID is stored in the list (`playlistId`, synced). Next time the content is replaced (`PUT /playlists/{id}/items` + `POST` in blocks of 100), name and description are updated (`PUT /playlists/{id}`) and the playlist is put back into the library (`PUT /me/library` — a playlist "deleted" in Spotify is only unfollowed). If it is gone (404/403), a new one is created and linked. No new login or scope needed.
- `js/playlist.js` (new module), `SpotifyAPI.replacePlaylistItems()`, `updatePlaylistDetails()`, `savePlaylistToLibrary()`.

### Changed
- `chooseSource()`, `fetchTrackFor()` and `pickSmartArtist()` accept an optional context (own song lock copy, own history, own Round Robin order, simulated play times). Without it they behave exactly as before. The playlist works on a copy — queue, history, song lock, Round Robin state and stats of the app stay untouched.
- `_fetch()`: `200` without body (`PUT /playlists/{id}`, `PUT /me/library`) no longer throws.
- Duplicated or imported lists with a colliding ID do not share the playlist.

### Tests
- `L19` (replace items in blocks of 100, details, library, empty 200), `P1`–`P4` (fairness of the playlist with Smart Shuffle and Round Robin, starts at the real song lock, small lists end, app state unchanged), `U24`–`U26` (dialog: create, update, linked playlist gone → new one, `playlistId` is sent to the sync server).

---

## [1.7.0] — 2026-11-08 — Updates via git pull

New deployment: the Synology pulls the repo and rebuilds the Docker container — no more uploading files. Step-by-step guide (German): [DEPLOY.md](DEPLOY.md).

### Added
- **One container for everything** — `sync-server.js` now also serves the web app under `/music-shuffle/` (`WEB_DIR`), with security headers, no path traversal, no dotfiles. `config.js` is served from `DATA_DIR`, so the installation's configuration lives next to its data. Same port as before (`127.0.0.1:3001`), same URLs, no change to the Spotify redirect URI.
- **`Dockerfile` + `docker-compose.yml`** at the repo root — project `music-shuffle`, `restart: unless-stopped`, `./data` as volume, `TZ=Europe/Berlin`, `env_file: ./data/.env`, runs as user `node`, health check.
- **`deploy/update.sh`** — `git pull --ff-only` (system git or a throw-away `alpine/git` container), rebuilds only when the commit changed (or `--force`), creates `data/` and `data/.env` before starting (Synology does not create bind-mount folders), `docker compose -p music-shuffle up -d --build` (fallback `docker-compose`), `docker image prune -f`, timestamped log with old/new commit, health check, lock against parallel runs. One log line when nothing changed.
- **Update notice in the app** — `/api/health` reports the served app version (`APP_VERSION` from `js/core.js`); the app checks on start, every 30 min and when the tab becomes visible, and offers "vX laden ↻" next to the version number (updates the service worker, clears caches, reloads).
- `.gitattributes` (`* text=auto eol=lf`) so shell scripts never get Windows line endings; `.dockerignore`; `deploy/env.example`.
- **Tests:** `tests/deploy.test.js` runs `update.sh` against a test remote with a Docker stub (no change → nothing; change → pull + build; `--force`; git via `alpine/git`; data/ preserved; non-fast-forward aborts; lock; Dockerfile contains everything the app loads). `S12` (web app delivery, traversal), `U23` (update notice), `L18` (release checklist: `CACHE_NAME`, badges, changelogs match `APP_VERSION`).

### Changed
- `.gitignore`: `data/`, `.env`, `update.log`, `.update.lock`.
- `sync-server/Dockerfile` removed (replaced by the root `Dockerfile`); `DEPLOYMENT.md` (Web Station upload) replaced by `DEPLOY.md`; `SYNC-SERVER.md` is now a reference.

---

## [1.6.5] — 2026-11-08 — Filters for Albums

### Fixed
- **Album entries ignored the list filters** — `getRandomTrackFromAlbum()` filtered with `{}`, so e.g. the live bonus disc of a special edition ("Catch Of The Century - Live in Los Angeles" on *Tinnitus Sanctus*) played despite "No live albums". Album picks now use the list's filters; if nothing is left (an album that is live as a whole and was added on purpose), the album stays playable unfiltered.
- **Queue after filter changes** — pre-loaded tracks were drawn with the old filters. Changing a filter now empties the queue and refills it.

### Tests
- `L17`: album entries respect the live filter; a pure live album added on purpose stays playable.

---

## [1.6.4] — 2026-10-23 — Artist Repeat Fixed

### Fixed
- **Albums bypassed the artist repeat limit** — `chooseSource()` only kept *artist* entries of recently played artists out of the pool; album entries of the same artist stayed in, so the artist could play back to back. Album entries are now filtered by their `artistId` too.
- **Albums bypassed the song lock** — `getRandomTrackFromAlbum()` ignored the per-artist lock and returned tracks without `artistId`, so they were never locked either. It now skips songs already played for that artist (incl. single/album variants) while the album has others, and returns `artistId` so the pick is locked.
- **Cycle restart** — when an artist's discography was exhausted the lock was cleared completely, so a song already waiting in the queue could be drawn again. Queued songs now stay locked into the new cycle.

### Added
- `tests/fairness.test.js` — runs the real app in headless Chromium with a mocked catalogue (10 artists, 12–200 songs) and plays 600 tracks per scenario the way the app does (next → queue/shuffle → SDK reports track → history). Checks: no artist within the repeat limit, no song repeated before the discography is exhausted, χ² over artist shares, plays-per-song spread. Part of `node tests/run-all.js`.

---

## [1.6.3] — 2026-10-19 — New Logo

### Changed
- **New app logo "random equalizer"** — five bars of random height in Ember orange; the tallest one, the "picked" track, is off-white. Replaces the Sideforge "SF" monogram as app icon (the Sideforge logo next to the version stays).
- `favicon.svg` is a pixel-aligned 4-bar small version (32 px grid) so the browser tab stays sharp; `favicon.ico` contains a hand-tuned 16 px variant plus 32/48/256 px.
- App icons (`icons/icon-96/128/192/512.png`), maskable Android icons and `apple-touch-icon.png` regenerated with the 5-bar logo.
- Login page shows the new logo instead of the old teal vinyl/dice artwork from the Artist Shuffle days.

### Repository
- Sync server lives only in `sync-server/` now (`sync-server.js`, `Dockerfile` on `node:22-alpine`, `SYNC-SERVER.md`); the duplicate root `sync-server.js` and the outdated `node:18` Dockerfile are gone.
- `tests/` folder, `js/` modules, `favicon.ico` and the new icons added to the repo; `CLAUDE.md` with structure, test and release checklist.

---

## [1.6.2] — 2026-10-19 — New Icons

### Changed
- **All icons regenerated from the Sideforge "SF" logo** (`favicon.svg`): `favicon.ico` (16/32/48/256 px) and `icons/icon-96/128/192/512.png`. Previously `favicon.ico` and the PNG icons still showed the old Music Shuffle artwork.
- **Maskable icons** — new `icon-192-maskable.png` / `icon-512-maskable.png` (full-bleed, logo inside the 70 % safe zone) so Android's circle/squircle mask doesn't cut off the logo. The regular icons are now `purpose: "any"`.
- **iPhone home screen** — new full-bleed `icons/apple-touch-icon.png` (180 px); iOS rounds the corners itself.
- `manifest.json` background colour matches the icon (`#1A1A1A`).

---

## [1.6.1] — 2026-10-19 — Tidied Up & Translated

### Changed
- **app.js split into modules** — the former 2,900-line `app.js` is now `app.js` (boot, login, event wiring, ~500 lines) plus `js/core.js`, `js/sync.js`, `js/player.js`, `js/shuffle.js`, `js/lists.js`, `js/ui.js` and `js/changelog.js`. Still plain scripts without a build step; load order is defined in `index.html`. Service worker and `Dockerfile` include the new `js/` folder.
- **Everything translated** — ~45 hard-coded German messages, tooltips and loading hints moved to `i18n.js` (DE/EN). `I18N.t()` now supports placeholders: `I18N.t('msg_list_created', { name })`.
- **Tooltips translated** — new `data-i18n-title` attribute for button tooltips in `index.html` (24 tooltips).
- **Language switch** re-renders all dynamic areas via the `langchange` event (previously only via the language button).
- Changelog section labels come from `i18n.js`.

### Fixed
- Album grid kept stale (hidden) cards after switching to a list without albums.

### Tests
- `L16` checks that every translation key used in the app exists in German **and** English; `U21` checks the English UI for leftover German text or raw keys.

---

## [1.6.0] — 2026-10-19 — Security & Auto-Reconnect

Security review from an attacker's point of view, maintainability clean-up, all findings covered by tests (15 logic, 11 sync server, 21 UI).

### Added
- **Automatic player reconnect** — when the browser freezes the tab (back/forward cache, energy saving), the Web Playback SDK loses its connection and Spotify drops the device. The app still held the old device ID, so the next track failed with `HTTP 404 Not found`. Now a 404 on our own device, a `pageshow` from the back/forward cache or a lasting `not_ready` reconnects the player, switches to the new device ID and retries the track.
- **Sync server login** — new env var `ALLOWED_USERS` (Spotify user IDs). The app sends its Spotify access token (`Authorization: Bearer …`); the server verifies it via `GET /v1/me` (cached 10 min, invalid tokens 1 min, max. 30 checks/min) and only lets allowed users in. Without `ALLOWED_USERS` the server stays open as before and logs a warning.
- **`ALLOWED_ORIGINS`** — CORS only for your own app URL (default `*` with warning).
- **Content Security Policy** (meta tag): scripts only from the app and `sdk.scdn.co`, no inline scripts, no plugins, `base-uri`/`form-action` locked. Plus referrer policy and a frame-buster against clickjacking.

### Changed
- **"Artist repeat after N tracks"** — the per-list setting existed in the UI but had no effect. It now keeps artists of the last N tracks (queue + history) out of the selection as long as other artists are available.
- **Shared selection logic** — shuffle button and queue used two copies of the pick logic (which is how Round Robin vs. Smart Shuffle drifted apart in 1.5.1). Now `chooseSource()` + `fetchTrackFor()` serve both.
- **Data validation** — lists from localStorage, the sync server and imported files go through `normalizeList()` (known fields only, Spotify IDs checked, lengths limited). Stats, blacklist and track history from the server are type-checked.
- **All sync requests** go through `SpotifyAPI.syncFetch()` (auth header, timeout, error handling in one place).
- **API errors** carry the HTTP status (`err.status`) instead of only a message string.
- **Sync server** — security headers (`nosniff`, `no-store`, `no-referrer`), Spotify IDs validated for cache/history keys (no `__proto__` or path tricks), invalid history entries are filtered. Public health only returns `status`, `version`, `auth`; counts need a login.
- **Docker** (`docker/sync-server.Dockerfile`, `docker-compose.yml`) — runs as user `node`, port bound to `127.0.0.1`, auth variables prepared.

### Fixed
- **Stored XSS** — image URLs and IDs from list data were inserted into HTML unescaped (`src="${img}"`, `data-id="${id}"`). Anyone able to write to the (previously unauthenticated) sync server could have run code in the app and read the Spotify refresh token. Now: URL allowlist (`https:`/same origin), escaping, inline `onerror` handlers replaced by one global listener, plus CSP.
- **Sync server crash (DoS)** — a single request with a malformed URL (e.g. `GET http://[`) threw outside the error handler and terminated the Node process.
- **Spotify IDs in API URLs** — IDs from list data are validated before being put into request paths.
- **List import** — imported lists with an existing ID silently replaced the existing list on the next sync; they now get a new ID.
- **Export** — object URL was revoked before the download could start in some browsers.
- `mobile-web-app-capable` meta tag added (console deprecation warning).

---

## [1.5.2] — 2026-10-10 — Code Review & Fairness

Full code review with automated tests (all findings fixed and re-tested).

### Added
- **"No commentary tracks" filter** — per-list filter that hides commentary tracks such as "The Nexus - Commentary" and whole commentary albums such as "The Nexus (Commentary)". Checks both track and album name.
- **Automated tests** (`tests/`) — `logic.test.js` (spotify-api.js in a Node VM with a mocked Spotify), `sync-server.test.js` (real server in a temp folder) and `ui.test.js` (whole app in headless Chromium with a fake Web Playback SDK). Run with `cd tests && npm install && npm test`. Not needed on the web server.
- **Health check** now also reports `trackHistory`, `albumCache`, `trackCache` and `version`.

### Changed
- **Song detection** — the same song released as a single *and* on an album (different Spotify IDs) now counts as one song: it no longer comes up twice as often, the album version is preferred, and the lock covers all versions.
- **Track selection with a cold cache** — instead of loading up to 25 albums (~29 requests ≈ 29 s) for one shuffle, albums are sampled weighted by track count and usually only 1–2 are loaded. Rejection sampling keeps every unplayed song equally likely.
- **Track status** — uses the cached/throttled API, the active list's filters and the same song detection as the shuffle (was: up to 20 uncached requests with `market=from_token`, filters ignored).
- **Service worker** — app shell (HTML/JS/CSS/JSON) is now network-first with offline fallback. After an update the new version loads automatically; clearing the service worker cache by hand is no longer necessary.
- **Sync server** — album/track cache kept in memory, expired entries (>24 h) pruned, tracks slimmed to the fields the app uses, cache files written compact; all files written atomically (temp file + rename). Empty album lists are rejected.
- **Client cache** — album and track objects are slimmed before caching (no `available_markets`, `href`, `external_urls` …).
- **Playlist from history** — uses `POST /me/playlists` and `POST /playlists/{id}/items` (the old endpoints were removed in Feb 2026). New OAuth scopes `playlist-modify-private`/`playlist-modify-public` → **log out and in once**.
- **Changelog dialog** renders "Removed" sections.

### Fixed
- **Immediate repeat lock** — the lock for shuffled/pre-queued tracks read `track.artistId`, which never existed, so it never applied. Tracks now carry `artistId` and `variantIds`.
- **Remove artist (✕)** — called a non-existent function (`removeArtistFromActiveList`) and threw a `ReferenceError`.
- **Failed album fetch cached** — a 403/429 while loading an artist's albums was cached as an empty list for 24 h and pushed to the sync server, making the artist "empty" on all devices.
- **Concurrent token refresh** — two parallel refreshes sent the same (rotated) refresh token; the second got `invalid_grant` and logged the user out. Refreshes are now shared.
- **Album blacklist** — was saved with `LS.save()` and never sent to `/api/blacklist`; also fetched with `market=from_token` past the cache.
- **Live filter** — matched "live" inside words (Deliverance, Alive, Olive …) and " live" in titles like "Born to Live Free". Now uses word boundaries.
- **Round Robin + Smart Shuffle** — the shuffle button ignored the Round Robin pick when Smart Shuffle was on.
- **Keyboard shortcuts** — ignored modifier keys, so Ctrl+F/Ctrl+P/Ctrl+N triggered app actions; also inactive on the login screen now.
- **Login after failed callback** — the login button was not wired up when the OAuth callback failed.
- **Logout** — the silent media-key audio anchor kept playing after logout.
- **Album window tabs** — showed the raw i18n keys `tab_albums`/`tab_track_status`.
- **Artist placeholder image** — the inline `onerror` handler contained unescaped quotes (SyntaxError on every card without image).
- **Sync server** — `POST /api/track-history` accepted `history: null`; the request body is now size-limited.

---

## [1.5.1] — 2026-08-19 — Shuffle Fairness & Genre Back

### Added
- **Genre shuffle re-enabled** — the Spotify search endpoint works again once the `limit` parameter respects the maximum of 10 that has applied since the February 2026 API changes. The earlier HTTP 400 `"Invalid limit"` error was caused solely by the old limit values (50/20), not by a catalog-access restriction. The genre search field, genre-based shuffling, the pool entry and the list counter are all back.

### Fixed
- **Shuffle fairness (main fix)** — individual songs were coming up far more often than others (e.g. one track 24×, others 1–2×). Root cause: `fillQueue` pre-loads tracks, but those tracks only entered the per-artist repeat lock (`artistTrackHistory`) when actually *played* — so the lock lagged behind and the same tracks could be drawn repeatedly across thousands of plays. Now every chosen track is added to the lock **immediately**, both on direct shuffle and when pre-filling the queue.
- **Even track selection** — `getRandomTrack` now pools all tracks from all candidate albums and picks uniformly, instead of picking an album first and then a track. The old approach over-weighted singles and short albums (a track on a single had a 100% chance once that single was picked, vs. 1/15 on a 15-track album).
- **Reset stats** — the "Reset stats" button now writes the emptied statistics to the sync server immediately. Previously the reset only cleared local state, so the old stats were reloaded from the server on the next app start.

### Changed
- **`market` parameter** — now uses a fixed `DE` country code, because Spotify removed the `country` field from the `/me` response in February 2026 (the previous code read `me.country`, which no longer exists).

---

## [1.5.0] — 2026-06-19 — Compact Menus & API Fixes

### Added
- **Compact list dropdown** — clicking the list name now opens a slim dropdown positioned right below it, instead of a full-width bottom sheet. Each entry shows its item count (artists + albums). Click outside to close.
- **Compact options menu** — the three-dot options button (rename, duplicate, merge, export, import, delete) now opens a compact right-aligned dropdown instead of a full-width sheet
- **Combined list counter** — the count next to the list name now includes both artists and albums (was artists only)

### Changed
- **`market` parameter** — API requests now use the account's actual country code (fetched from `/me` and cached) instead of the deprecated `market=from_token`, which Spotify has begun rejecting with HTTP 400

### Removed
- **Genre shuffle** — Spotify has restricted track search (`type=track`) for Development Mode apps without Extended Quota. Requests return HTTP 400 with a misleading `"Invalid limit"` message; the real cause is missing catalog access for personal apps. As with the "Similar Artists" feature removed in v1.4.0, this is a deliberate Spotify platform restriction and cannot be fixed on our end. The genre search field and genre-based shuffling have been removed. Existing genre entries in lists are preserved as data but ignored.

---

## [1.4.2] — 2026-06-18 — Token Handling & Fixes

### Changed
- **Spotify refresh token expiry handling** — starting July 20, 2026, Spotify refresh tokens expire after 6 months. The app now detects the `invalid_grant` error on token refresh, discards the stored token without retrying, and redirects the user to sign in again. No data is lost — lists, stats, blacklist and track history all live on the sync server.

### Fixed
- **Artist card modal** — clicking an artist card opens the album/track-status modal again; it was blocked by leftover `discoverBtn` references from the Discovery removal in v1.4.0, which threw a JavaScript error on click
- **Progress bar thumb** — the draggable thumb now follows the playback position correctly instead of sticking to the right edge (CSS `right: 0` conflicted with the JS-set `left` value)

---

## [1.4.1] — 2026-05-18 — Light Mode & Restore

### Added
- **Light mode** — full light theme using Sideforge Anvil palette; follows `prefers-color-scheme` automatically; manually overridable via 🌙/☀️ toggle button in the sidebar header; preference saved to `localStorage`
- **Last track restore** — the last played track (cover, title, artist, album, progress) is shown on app open after browser restart; pressing Play starts the track from the beginning
- **Clear track history button** — red 🗑️ History button in the Stats tab clears the entire `artistTrackHistory` immediately, both locally and on the sync server

### Changed
- **Player buttons** — hover state now shows Ember orange color + glow instead of gray background; applies to all control buttons (repeat, volume, blacklist, notifications, round robin, etc.)
- **Play/Pause button** — hover shows Ember orange; idle state is neutral (was always orange)
- **Sidebar** — right edge now has rounded corners (`border-radius: 0 var(--radius-lg) var(--radius-lg) 0`)
- **Track artist and album name** below cover — switched from `var(--text2)`/`var(--text3)` to `var(--text)`/`var(--text2)` for better contrast in light mode

---

## [1.4.0] — 2026-05-09 — Cache & History Release

### Added
- **Track status tab** in album browser — click an artist card and switch to the "📊 Track Status" tab to see all tracks with ✅ played or 🔒 locked status, plus a progress counter (e.g. "12 / 34 played")
- **Server-side track cache** — album track lists are now cached on the sync server (`/api/tracks`, `tracks.json`); after the first playthrough all track requests are served from cache — no more cold-start 429 errors
- **Track history sync** — the per-artist played-track history is synced across devices via the sync server (`/api/track-history`, `track-history.json`); merged on load so no plays are lost
- **Track history persistence** — `artistTrackHistory` is now saved to `localStorage` and survives browser restarts and page reloads
- **"No track repeats" filter** (per list) — toggle to enable/disable the artist track lock; when active, each track is only repeated after the full discography has been played; default: on
- **PWA icons updated** — all icon sizes (96, 128, 192, 512px) regenerated with the Sideforge SF monogram logo

### Changed
- **Discovery (Similar Artists) removed** — Spotify has permanently restricted the `/artists/{id}/related-artists` endpoint for Development Mode apps; the button, modal and all related code have been removed
- **Live filter** now also checks track names for unambiguous patterns (` live`, `(live`, `- live`, `live at `, `live in `) to catch tracks like "Song Title - Live, at Wacken 2015" without false positives on song titles containing the word "live"
- **`manifest.json` theme color** updated to Ember Orange `#E8600A` (was Spotify teal)
- **DEPLOYMENT.md** — completely rewritten for current file structure including `sideforge-tokens.css`
- **CONTRIBUTING.md** — completely rewritten; documents Sideforge Design System, all sync server endpoints, and known Spotify API limitations
- **SYNC-SERVER.md** — completely rewritten; documents all 6 data files and endpoints including new `/api/tracks` and `/api/track-history`

### Sync Server
- New endpoint `GET/POST /api/tracks` — album track cache, stored in `tracks.json`
- New endpoint `GET/POST /api/track-history` — per-artist played track history, stored in `track-history.json`

---

## [1.3.3] — 2026-04-25 — Sideforge & Blacklist Sync

### Added
- **Sideforge Design System** — migrated from Spotify-green to the Sideforge Ember/Anvil palette; warm orange accents, warm grayscale backgrounds
- **Sideforge logo** (SF monogram) in sidebar header, left of the version button
- **Sideforge favicon** — SVG favicon with SF monogram replaces the vinyl+dice icon
- **Blacklist sync** — blacklisted tracks are now synced across all devices via the sync server (merged on load, 10s debounce on save)
- **Sync server `/api/blacklist`** — `GET` and `POST` endpoints, stored in `/data/blacklist.json`
- **Verdana UI font** (Sideforge Design System v1.0.1) — replaces Syne + DM Sans; no webfont download, consistent look on Windows/macOS/Linux

### Changed
- **Google Fonts removed** — no more external font requests on page load; app works fully offline
- **Sync server `/api/health`** — now also returns `blacklist` count
- **Blacklist sync merge logic** — local entries not present on the server are preserved on load

---

## [1.3.2] — 2026-04-25 — Sideforge v1.0.1 — Verdana

### Changed
- **Font migrated to Verdana** (Sideforge Design System v1.0.1) — `Verdana, Geneva, "DejaVu Sans", Tahoma, sans-serif` replaces Syne + DM Sans across all UI elements
- **Google Fonts removed** — no more external font requests on page load; faster startup, works fully offline
- Logo font (Georgia italic bold) unchanged — intentional contrast, per Sideforge spec
- Mono areas (`font-family: monospace`) unchanged

---

## [1.3.1] — 2026-04-22 — Album Blacklist

### Added
- **Album blacklist button** — new button in player secondary controls (💿, next to the track blacklist button) that adds all tracks of the currently playing album to the blacklist at once; shows a toast with the count of added tracks and skips to the next song automatically

### Fixed
- Album ID is now stored in `currentTrack` state — this was required for the album blacklist feature to work correctly

---

## [1.3.0] — 2026-04-22 — Filter & Shuffle Release

### Added
- **Acoustic filter** — per-list toggle to hide tracks with "acoustic", "unplugged", "stripped", "acoustique", "akustik" in track or album name
- **Orchestral filter** — per-list toggle to hide tracks with "orchestral" in track or album name
- **Artist repeat limit** — configurable per list: set how many tracks must play between repeats of the same artist (default: 3, range: 1–50)
- **Blacklist button in history** — 🚫 button directly on every history entry, no keyboard shortcut needed
- **Round Robin mode** — player button that cycles through all artists one by one in a randomly shuffled order; reshuffles when all artists have played once
- **Per-artist track lock** — tracks are never repeated for an artist until the entire discography has been played; auto-resets when exhausted

### Changed
- **Live filter** now checks track name in addition to album name — tracks like "Song - Live, at Wacken, 2015" are now correctly filtered (uses precise patterns like " live", "- live", "live at ", "live in " to avoid false positives on song titles containing "live")
- **Artist cooldown after Round Robin** — when Round Robin is deactivated, the last 5 played artists are locked for 5 songs to prevent immediate repeats
- **fillQueue in Round Robin** now uses the same shared artist queue and index as doShuffle — no more out-of-order artist picks in the pre-loaded queue

---

## [1.2.0] — 2026-04-03 — Sync & Filter Release

### Added
- **Stats sync** — play statistics (plays, shuffle count) are now stored on the sync server and shared across all devices
- **Server-side album cache** — Spotify album data is cached on the sync server after the first fetch; subsequent app starts load from cache instead of hitting the Spotify API (24h TTL, eliminates cold-start 429 errors)
- **Instrumental filter** — per-list toggle to hide tracks containing "instrumental", "karaoke", "backing track", "playback", "(inst" or "inst." in the track name
- **`syncStats` config flag** — set `syncStats: false` in `config.js` to keep play statistics local even when a sync server is configured

### Changed
- **Spotify 429 handling** — up to 3 retries (was 1) with full `Retry-After` wait between each attempt
- **Rate limit recovery** — after exhausting retries, app automatically retries shuffle after 35 seconds instead of stopping playback silently
- **`fillQueue` delay** — increased from 5s to 20s after first track to give server cache time to load on startup
- **Stats sync debounce** — stats are synced to server 30 seconds after the last play (not per song, not tied to list sync)
- **Sync server `/api/health`** — response now includes `plays` count in addition to `lists`

### Sync Server
- New endpoint `GET /api/stats` — load play statistics
- New endpoint `POST /api/stats` — save play statistics
- New endpoint `GET /api/cache` — load full album cache
- New endpoint `POST /api/cache` — store single artist album cache entry
- New data files: `stats.json`, `cache.json` (separate from `lists.json`)

---

## [1.1.2] — 2026-03-29 — Cleanup & Balance Release

### Added
- Artist section header with count — "🎤 Künstler (31)" above artist grid
- Album section now shows count — "🎵 Alben (2)"
- Section headers switch language with DE/EN toggle

### Changed
- Artist pool weight increased to 3× vs albums (1×) — prevents single albums from dominating shuffle
- Complete code rewrite — app.js reduced from 3039 to ~1900 lines (−37%)
- spotify-api.js reduced from 651 to 300 lines (−54%)
- Startup API calls delayed to reduce 429 rate limiting on page load
- Device auto-refresh every 2 minutes (was 30 seconds)
- Player state polling every 15 seconds (was 5 seconds)

### Fixed
- fillQueue referenced undefined variable — next track now always works
- duplicateActiveList now correctly copies albums
- Dead code removed (Like section, unused functions)
- Sync helper consolidated into single request method

---

## [1.5.1] — 2026-08-19 — Shuffle Fairness & Genre Back

### Added
- **Genre shuffle re-enabled** — the Spotify search endpoint works again once the `limit` parameter respects the maximum of 10 that has applied since the February 2026 API changes. The earlier HTTP 400 `"Invalid limit"` error was caused solely by the old limit values (50/20), not by a catalog-access restriction. The genre search field, genre-based shuffling, the pool entry and the list counter are all back.

### Fixed
- **Shuffle fairness (main fix)** — individual songs were coming up far more often than others (e.g. one track 24×, others 1–2×). Root cause: `fillQueue` pre-loads tracks, but those tracks only entered the per-artist repeat lock (`artistTrackHistory`) when actually *played* — so the lock lagged behind and the same tracks could be drawn repeatedly across thousands of plays. Now every chosen track is added to the lock **immediately**, both on direct shuffle and when pre-filling the queue.
- **Even track selection** — `getRandomTrack` now pools all tracks from all candidate albums and picks uniformly, instead of picking an album first and then a track. The old approach over-weighted singles and short albums (a track on a single had a 100% chance once that single was picked, vs. 1/15 on a 15-track album).
- **Reset stats** — the "Reset stats" button now writes the emptied statistics to the sync server immediately. Previously the reset only cleared local state, so the old stats were reloaded from the server on the next app start.

### Changed
- **`market` parameter** — now uses a fixed `DE` country code, because Spotify removed the `country` field from the `/me` response in February 2026 (the previous code read `me.country`, which no longer exists).

---

## [1.5.0] — 2026-06-19 — Compact Menus & API Fixes

### Added
- **Compact list dropdown** — clicking the list name now opens a slim dropdown positioned right below it, instead of a full-width bottom sheet. Each entry shows its item count (artists + albums). Click outside to close.
- **Compact options menu** — the three-dot options button (rename, duplicate, merge, export, import, delete) now opens a compact right-aligned dropdown instead of a full-width sheet
- **Combined list counter** — the count next to the list name now includes both artists and albums (was artists only)

### Changed
- **`market` parameter** — API requests now use the account's actual country code (fetched from `/me` and cached) instead of the deprecated `market=from_token`, which Spotify has begun rejecting with HTTP 400

### Removed
- **Genre shuffle** — Spotify has restricted track search (`type=track`) for Development Mode apps without Extended Quota. Requests return HTTP 400 with a misleading `"Invalid limit"` message; the real cause is missing catalog access for personal apps. As with the "Similar Artists" feature removed in v1.4.0, this is a deliberate Spotify platform restriction and cannot be fixed on our end. The genre search field and genre-based shuffling have been removed. Existing genre entries in lists are preserved as data but ignored.

---

## [1.4.2] — 2026-06-18 — Token Handling & Fixes

### Changed
- **Spotify refresh token expiry handling** — starting July 20, 2026, Spotify refresh tokens expire after 6 months. The app now detects the `invalid_grant` error on token refresh, discards the stored token without retrying, and redirects the user to sign in again. No data is lost — lists, stats, blacklist and track history all live on the sync server.

### Fixed
- **Artist card modal** — clicking an artist card opens the album/track-status modal again; it was blocked by leftover `discoverBtn` references from the Discovery removal in v1.4.0, which threw a JavaScript error on click
- **Progress bar thumb** — the draggable thumb now follows the playback position correctly instead of sticking to the right edge (CSS `right: 0` conflicted with the JS-set `left` value)

---

## [1.4.1] — 2026-05-18 — Light Mode & Restore

### Added
- **Light mode** — full light theme using Sideforge Anvil palette; follows `prefers-color-scheme` automatically; manually overridable via 🌙/☀️ toggle button in the sidebar header; preference saved to `localStorage`
- **Last track restore** — the last played track (cover, title, artist, album, progress) is shown on app open after browser restart; pressing Play starts the track from the beginning
- **Clear track history button** — red 🗑️ History button in the Stats tab clears the entire `artistTrackHistory` immediately, both locally and on the sync server

### Changed
- **Player buttons** — hover state now shows Ember orange color + glow instead of gray background; applies to all control buttons (repeat, volume, blacklist, notifications, round robin, etc.)
- **Play/Pause button** — hover shows Ember orange; idle state is neutral (was always orange)
- **Sidebar** — right edge now has rounded corners (`border-radius: 0 var(--radius-lg) var(--radius-lg) 0`)
- **Track artist and album name** below cover — switched from `var(--text2)`/`var(--text3)` to `var(--text)`/`var(--text2)` for better contrast in light mode

---

## [1.4.0] — 2026-05-09 — Cache & History Release

### Added
- **Track status tab** in album browser — click an artist card and switch to the "📊 Track Status" tab to see all tracks with ✅ played or 🔒 locked status, plus a progress counter (e.g. "12 / 34 played")
- **Server-side track cache** — album track lists are now cached on the sync server (`/api/tracks`, `tracks.json`); after the first playthrough all track requests are served from cache — no more cold-start 429 errors
- **Track history sync** — the per-artist played-track history is synced across devices via the sync server (`/api/track-history`, `track-history.json`); merged on load so no plays are lost
- **Track history persistence** — `artistTrackHistory` is now saved to `localStorage` and survives browser restarts and page reloads
- **"No track repeats" filter** (per list) — toggle to enable/disable the artist track lock; when active, each track is only repeated after the full discography has been played; default: on
- **PWA icons updated** — all icon sizes (96, 128, 192, 512px) regenerated with the Sideforge SF monogram logo

### Changed
- **Discovery (Similar Artists) removed** — Spotify has permanently restricted the `/artists/{id}/related-artists` endpoint for Development Mode apps; the button, modal and all related code have been removed
- **Live filter** now also checks track names for unambiguous patterns (` live`, `(live`, `- live`, `live at `, `live in `) to catch tracks like "Song Title - Live, at Wacken 2015" without false positives on song titles containing the word "live"
- **`manifest.json` theme color** updated to Ember Orange `#E8600A` (was Spotify teal)
- **DEPLOYMENT.md** — completely rewritten for current file structure including `sideforge-tokens.css`
- **CONTRIBUTING.md** — completely rewritten; documents Sideforge Design System, all sync server endpoints, and known Spotify API limitations
- **SYNC-SERVER.md** — completely rewritten; documents all 6 data files and endpoints including new `/api/tracks` and `/api/track-history`

### Sync Server
- New endpoint `GET/POST /api/tracks` — album track cache, stored in `tracks.json`
- New endpoint `GET/POST /api/track-history` — per-artist played track history, stored in `track-history.json`

---

## [1.3.3] — 2026-04-25 — Sideforge & Blacklist Sync

### Added
- **Sideforge Design System** — migrated from Spotify-green to the Sideforge Ember/Anvil palette; warm orange accents, warm grayscale backgrounds
- **Sideforge logo** (SF monogram) in sidebar header, left of the version button
- **Sideforge favicon** — SVG favicon with SF monogram replaces the vinyl+dice icon
- **Blacklist sync** — blacklisted tracks are now synced across all devices via the sync server (merged on load, 10s debounce on save)
- **Sync server `/api/blacklist`** — `GET` and `POST` endpoints, stored in `/data/blacklist.json`
- **Verdana UI font** (Sideforge Design System v1.0.1) — replaces Syne + DM Sans; no webfont download, consistent look on Windows/macOS/Linux

### Changed
- **Google Fonts removed** — no more external font requests on page load; app works fully offline
- **Sync server `/api/health`** — now also returns `blacklist` count
- **Blacklist sync merge logic** — local entries not present on the server are preserved on load

---

## [1.3.2] — 2026-04-25 — Sideforge v1.0.1 — Verdana

### Changed
- **Font migrated to Verdana** (Sideforge Design System v1.0.1) — `Verdana, Geneva, "DejaVu Sans", Tahoma, sans-serif` replaces Syne + DM Sans across all UI elements
- **Google Fonts removed** — no more external font requests on page load; faster startup, works fully offline
- Logo font (Georgia italic bold) unchanged — intentional contrast, per Sideforge spec
- Mono areas (`font-family: monospace`) unchanged

---

## [1.3.1] — 2026-04-22 — Album Blacklist

### Added
- **Album blacklist button** — new button in player secondary controls (💿, next to the track blacklist button) that adds all tracks of the currently playing album to the blacklist at once; shows a toast with the count of added tracks and skips to the next song automatically

### Fixed
- Album ID is now stored in `currentTrack` state — this was required for the album blacklist feature to work correctly

---

## [1.3.0] — 2026-04-22 — Filter & Shuffle Release

### Added
- **Acoustic filter** — per-list toggle to hide tracks with "acoustic", "unplugged", "stripped", "acoustique", "akustik" in track or album name
- **Orchestral filter** — per-list toggle to hide tracks with "orchestral" in track or album name
- **Artist repeat limit** — configurable per list: set how many tracks must play between repeats of the same artist (default: 3, range: 1–50)
- **Blacklist button in history** — 🚫 button directly on every history entry, no keyboard shortcut needed
- **Round Robin mode** — player button that cycles through all artists one by one in a randomly shuffled order; reshuffles when all artists have played once
- **Per-artist track lock** — tracks are never repeated for an artist until the entire discography has been played; auto-resets when exhausted

### Changed
- **Live filter** now checks track name in addition to album name — tracks like "Song - Live, at Wacken, 2015" are now correctly filtered (uses precise patterns like " live", "- live", "live at ", "live in " to avoid false positives on song titles containing "live")
- **Artist cooldown after Round Robin** — when Round Robin is deactivated, the last 5 played artists are locked for 5 songs to prevent immediate repeats
- **fillQueue in Round Robin** now uses the same shared artist queue and index as doShuffle — no more out-of-order artist picks in the pre-loaded queue

---

## [1.2.0] — 2026-04-03 — Sync & Filter Release

### Added
- **Stats sync** — play statistics (plays, shuffle count) are now stored on the sync server and shared across all devices
- **Server-side album cache** — Spotify album data is cached on the sync server after the first fetch; subsequent app starts load from cache instead of hitting the Spotify API (24h TTL, eliminates cold-start 429 errors)
- **Instrumental filter** — per-list toggle to hide tracks containing "instrumental", "karaoke", "backing track", "playback", "(inst" or "inst." in the track name
- **`syncStats` config flag** — set `syncStats: false` in `config.js` to keep play statistics local even when a sync server is configured

### Changed
- **Spotify 429 handling** — up to 3 retries (was 1) with full `Retry-After` wait between each attempt
- **Rate limit recovery** — after exhausting retries, app automatically retries shuffle after 35 seconds instead of stopping playback silently
- **`fillQueue` delay** — increased from 5s to 20s after first track to give server cache time to load on startup
- **Stats sync debounce** — stats are synced to server 30 seconds after the last play (not per song, not tied to list sync)
- **Sync server `/api/health`** — response now includes `plays` count in addition to `lists`

### Sync Server
- New endpoint `GET /api/stats` — load play statistics
- New endpoint `POST /api/stats` — save play statistics
- New endpoint `GET /api/cache` — load full album cache
- New endpoint `POST /api/cache` — store single artist album cache entry
- New data files: `stats.json`, `cache.json` (separate from `lists.json`)

---

## [1.1.2] — 2026-03-29 — Bugfix Release

### Fixed
- Shuffle now truly random across all sources — artists, albums and genres in one equal pool
- Albums-only lists now work correctly (no "no artists" error)
- Skip now instant when queue has tracks — no delay
- Empty queue falls back to direct shuffle instead of waiting

### Changed
- Each artist and album has equal chance of being picked (1 entry each in pool)
- Artists with more albums naturally provide more variety when selected
- Smart Shuffle still applies — artists not played recently get higher weight

---

## [1.5.1] — 2026-08-19 — Shuffle Fairness & Genre Back

### Added
- **Genre shuffle re-enabled** — the Spotify search endpoint works again once the `limit` parameter respects the maximum of 10 that has applied since the February 2026 API changes. The earlier HTTP 400 `"Invalid limit"` error was caused solely by the old limit values (50/20), not by a catalog-access restriction. The genre search field, genre-based shuffling, the pool entry and the list counter are all back.

### Fixed
- **Shuffle fairness (main fix)** — individual songs were coming up far more often than others (e.g. one track 24×, others 1–2×). Root cause: `fillQueue` pre-loads tracks, but those tracks only entered the per-artist repeat lock (`artistTrackHistory`) when actually *played* — so the lock lagged behind and the same tracks could be drawn repeatedly across thousands of plays. Now every chosen track is added to the lock **immediately**, both on direct shuffle and when pre-filling the queue.
- **Even track selection** — `getRandomTrack` now pools all tracks from all candidate albums and picks uniformly, instead of picking an album first and then a track. The old approach over-weighted singles and short albums (a track on a single had a 100% chance once that single was picked, vs. 1/15 on a 15-track album).
- **Reset stats** — the "Reset stats" button now writes the emptied statistics to the sync server immediately. Previously the reset only cleared local state, so the old stats were reloaded from the server on the next app start.

### Changed
- **`market` parameter** — now uses a fixed `DE` country code, because Spotify removed the `country` field from the `/me` response in February 2026 (the previous code read `me.country`, which no longer exists).

---

## [1.5.0] — 2026-06-19 — Compact Menus & API Fixes

### Added
- **Compact list dropdown** — clicking the list name now opens a slim dropdown positioned right below it, instead of a full-width bottom sheet. Each entry shows its item count (artists + albums). Click outside to close.
- **Compact options menu** — the three-dot options button (rename, duplicate, merge, export, import, delete) now opens a compact right-aligned dropdown instead of a full-width sheet
- **Combined list counter** — the count next to the list name now includes both artists and albums (was artists only)

### Changed
- **`market` parameter** — API requests now use the account's actual country code (fetched from `/me` and cached) instead of the deprecated `market=from_token`, which Spotify has begun rejecting with HTTP 400

### Removed
- **Genre shuffle** — Spotify has restricted track search (`type=track`) for Development Mode apps without Extended Quota. Requests return HTTP 400 with a misleading `"Invalid limit"` message; the real cause is missing catalog access for personal apps. As with the "Similar Artists" feature removed in v1.4.0, this is a deliberate Spotify platform restriction and cannot be fixed on our end. The genre search field and genre-based shuffling have been removed. Existing genre entries in lists are preserved as data but ignored.

---

## [1.4.2] — 2026-06-18 — Token Handling & Fixes

### Changed
- **Spotify refresh token expiry handling** — starting July 20, 2026, Spotify refresh tokens expire after 6 months. The app now detects the `invalid_grant` error on token refresh, discards the stored token without retrying, and redirects the user to sign in again. No data is lost — lists, stats, blacklist and track history all live on the sync server.

### Fixed
- **Artist card modal** — clicking an artist card opens the album/track-status modal again; it was blocked by leftover `discoverBtn` references from the Discovery removal in v1.4.0, which threw a JavaScript error on click
- **Progress bar thumb** — the draggable thumb now follows the playback position correctly instead of sticking to the right edge (CSS `right: 0` conflicted with the JS-set `left` value)

---

## [1.4.1] — 2026-05-18 — Light Mode & Restore

### Added
- **Light mode** — full light theme using Sideforge Anvil palette; follows `prefers-color-scheme` automatically; manually overridable via 🌙/☀️ toggle button in the sidebar header; preference saved to `localStorage`
- **Last track restore** — the last played track (cover, title, artist, album, progress) is shown on app open after browser restart; pressing Play starts the track from the beginning
- **Clear track history button** — red 🗑️ History button in the Stats tab clears the entire `artistTrackHistory` immediately, both locally and on the sync server

### Changed
- **Player buttons** — hover state now shows Ember orange color + glow instead of gray background; applies to all control buttons (repeat, volume, blacklist, notifications, round robin, etc.)
- **Play/Pause button** — hover shows Ember orange; idle state is neutral (was always orange)
- **Sidebar** — right edge now has rounded corners (`border-radius: 0 var(--radius-lg) var(--radius-lg) 0`)
- **Track artist and album name** below cover — switched from `var(--text2)`/`var(--text3)` to `var(--text)`/`var(--text2)` for better contrast in light mode

---

## [1.4.0] — 2026-05-09 — Cache & History Release

### Added
- **Track status tab** in album browser — click an artist card and switch to the "📊 Track Status" tab to see all tracks with ✅ played or 🔒 locked status, plus a progress counter (e.g. "12 / 34 played")
- **Server-side track cache** — album track lists are now cached on the sync server (`/api/tracks`, `tracks.json`); after the first playthrough all track requests are served from cache — no more cold-start 429 errors
- **Track history sync** — the per-artist played-track history is synced across devices via the sync server (`/api/track-history`, `track-history.json`); merged on load so no plays are lost
- **Track history persistence** — `artistTrackHistory` is now saved to `localStorage` and survives browser restarts and page reloads
- **"No track repeats" filter** (per list) — toggle to enable/disable the artist track lock; when active, each track is only repeated after the full discography has been played; default: on
- **PWA icons updated** — all icon sizes (96, 128, 192, 512px) regenerated with the Sideforge SF monogram logo

### Changed
- **Discovery (Similar Artists) removed** — Spotify has permanently restricted the `/artists/{id}/related-artists` endpoint for Development Mode apps; the button, modal and all related code have been removed
- **Live filter** now also checks track names for unambiguous patterns (` live`, `(live`, `- live`, `live at `, `live in `) to catch tracks like "Song Title - Live, at Wacken 2015" without false positives on song titles containing the word "live"
- **`manifest.json` theme color** updated to Ember Orange `#E8600A` (was Spotify teal)
- **DEPLOYMENT.md** — completely rewritten for current file structure including `sideforge-tokens.css`
- **CONTRIBUTING.md** — completely rewritten; documents Sideforge Design System, all sync server endpoints, and known Spotify API limitations
- **SYNC-SERVER.md** — completely rewritten; documents all 6 data files and endpoints including new `/api/tracks` and `/api/track-history`

### Sync Server
- New endpoint `GET/POST /api/tracks` — album track cache, stored in `tracks.json`
- New endpoint `GET/POST /api/track-history` — per-artist played track history, stored in `track-history.json`

---

## [1.3.3] — 2026-04-25 — Sideforge & Blacklist Sync

### Added
- **Sideforge Design System** — migrated from Spotify-green to the Sideforge Ember/Anvil palette; warm orange accents, warm grayscale backgrounds
- **Sideforge logo** (SF monogram) in sidebar header, left of the version button
- **Sideforge favicon** — SVG favicon with SF monogram replaces the vinyl+dice icon
- **Blacklist sync** — blacklisted tracks are now synced across all devices via the sync server (merged on load, 10s debounce on save)
- **Sync server `/api/blacklist`** — `GET` and `POST` endpoints, stored in `/data/blacklist.json`
- **Verdana UI font** (Sideforge Design System v1.0.1) — replaces Syne + DM Sans; no webfont download, consistent look on Windows/macOS/Linux

### Changed
- **Google Fonts removed** — no more external font requests on page load; app works fully offline
- **Sync server `/api/health`** — now also returns `blacklist` count
- **Blacklist sync merge logic** — local entries not present on the server are preserved on load

---

## [1.3.2] — 2026-04-25 — Sideforge v1.0.1 — Verdana

### Changed
- **Font migrated to Verdana** (Sideforge Design System v1.0.1) — `Verdana, Geneva, "DejaVu Sans", Tahoma, sans-serif` replaces Syne + DM Sans across all UI elements
- **Google Fonts removed** — no more external font requests on page load; faster startup, works fully offline
- Logo font (Georgia italic bold) unchanged — intentional contrast, per Sideforge spec
- Mono areas (`font-family: monospace`) unchanged

---

## [1.3.1] — 2026-04-22 — Album Blacklist

### Added
- **Album blacklist button** — new button in player secondary controls (💿, next to the track blacklist button) that adds all tracks of the currently playing album to the blacklist at once; shows a toast with the count of added tracks and skips to the next song automatically

### Fixed
- Album ID is now stored in `currentTrack` state — this was required for the album blacklist feature to work correctly

---

## [1.3.0] — 2026-04-22 — Filter & Shuffle Release

### Added
- **Acoustic filter** — per-list toggle to hide tracks with "acoustic", "unplugged", "stripped", "acoustique", "akustik" in track or album name
- **Orchestral filter** — per-list toggle to hide tracks with "orchestral" in track or album name
- **Artist repeat limit** — configurable per list: set how many tracks must play between repeats of the same artist (default: 3, range: 1–50)
- **Blacklist button in history** — 🚫 button directly on every history entry, no keyboard shortcut needed
- **Round Robin mode** — player button that cycles through all artists one by one in a randomly shuffled order; reshuffles when all artists have played once
- **Per-artist track lock** — tracks are never repeated for an artist until the entire discography has been played; auto-resets when exhausted

### Changed
- **Live filter** now checks track name in addition to album name — tracks like "Song - Live, at Wacken, 2015" are now correctly filtered (uses precise patterns like " live", "- live", "live at ", "live in " to avoid false positives on song titles containing "live")
- **Artist cooldown after Round Robin** — when Round Robin is deactivated, the last 5 played artists are locked for 5 songs to prevent immediate repeats
- **fillQueue in Round Robin** now uses the same shared artist queue and index as doShuffle — no more out-of-order artist picks in the pre-loaded queue

---

## [1.2.0] — 2026-04-03 — Sync & Filter Release

### Added
- **Stats sync** — play statistics (plays, shuffle count) are now stored on the sync server and shared across all devices
- **Server-side album cache** — Spotify album data is cached on the sync server after the first fetch; subsequent app starts load from cache instead of hitting the Spotify API (24h TTL, eliminates cold-start 429 errors)
- **Instrumental filter** — per-list toggle to hide tracks containing "instrumental", "karaoke", "backing track", "playback", "(inst" or "inst." in the track name
- **`syncStats` config flag** — set `syncStats: false` in `config.js` to keep play statistics local even when a sync server is configured

### Changed
- **Spotify 429 handling** — up to 3 retries (was 1) with full `Retry-After` wait between each attempt
- **Rate limit recovery** — after exhausting retries, app automatically retries shuffle after 35 seconds instead of stopping playback silently
- **`fillQueue` delay** — increased from 5s to 20s after first track to give server cache time to load on startup
- **Stats sync debounce** — stats are synced to server 30 seconds after the last play (not per song, not tied to list sync)
- **Sync server `/api/health`** — response now includes `plays` count in addition to `lists`

### Sync Server
- New endpoint `GET /api/stats` — load play statistics
- New endpoint `POST /api/stats` — save play statistics
- New endpoint `GET /api/cache` — load full album cache
- New endpoint `POST /api/cache` — store single artist album cache entry
- New data files: `stats.json`, `cache.json` (separate from `lists.json`)

---

## [1.1.2] — 2026-03-28 — Mobile & Albums Release

### Added
- **Album support** — add individual albums to lists via artist discography browser
- **Album search** — search for an artist and browse their discography without adding the artist
- **Album section** — albums shown in a separate section below artists, sorted alphabetically
- **Mobile mini player** — play/pause, next track and shuffle button at bottom of sidebar on mobile
- **Mobile device selector** — choose Spotify Connect device directly on mobile
- **Mobile shuffle button** — large shuffle button visible on mobile without needing the player view
- **iOS support (partial)** — app fully usable on iPhone for list management and remote control of other devices (Sonos, PC, etc.)
- **Sync timeout** — sync server requests timeout after 3 seconds, app works without VPN/NAS access
- **Track tooltips** — hover over truncated song/artist/album names to see full text
- **Top songs expandable** — "Show all" button in stats to see complete song history

### Changed
- Artist grid switched from 3 to 2 columns — larger images, more breathing room
- Artist grid sorted alphabetically
- Filter toggle buttons for year range — filters off by default, click to activate
- App path changed from `/spotify-shuffle/` to `/music-shuffle/`
- Album cache TTL increased to 24 hours
- API throttle increased to 1 request per second
- Sync debounce increased to 3 seconds

### Fixed
- Artist cards no longer shrink with many artists — fixed size with scrollbar
- iOS scrolling improved with momentum scrolling
- Bottom sheet menu for list options (iOS compatible)
- Mobile layout no longer has invisible player blocking taps

---

## [1.5.1] — 2026-08-19 — Shuffle Fairness & Genre Back

### Added
- **Genre shuffle re-enabled** — the Spotify search endpoint works again once the `limit` parameter respects the maximum of 10 that has applied since the February 2026 API changes. The earlier HTTP 400 `"Invalid limit"` error was caused solely by the old limit values (50/20), not by a catalog-access restriction. The genre search field, genre-based shuffling, the pool entry and the list counter are all back.

### Fixed
- **Shuffle fairness (main fix)** — individual songs were coming up far more often than others (e.g. one track 24×, others 1–2×). Root cause: `fillQueue` pre-loads tracks, but those tracks only entered the per-artist repeat lock (`artistTrackHistory`) when actually *played* — so the lock lagged behind and the same tracks could be drawn repeatedly across thousands of plays. Now every chosen track is added to the lock **immediately**, both on direct shuffle and when pre-filling the queue.
- **Even track selection** — `getRandomTrack` now pools all tracks from all candidate albums and picks uniformly, instead of picking an album first and then a track. The old approach over-weighted singles and short albums (a track on a single had a 100% chance once that single was picked, vs. 1/15 on a 15-track album).
- **Reset stats** — the "Reset stats" button now writes the emptied statistics to the sync server immediately. Previously the reset only cleared local state, so the old stats were reloaded from the server on the next app start.

### Changed
- **`market` parameter** — now uses a fixed `DE` country code, because Spotify removed the `country` field from the `/me` response in February 2026 (the previous code read `me.country`, which no longer exists).

---

## [1.5.0] — 2026-06-19 — Compact Menus & API Fixes

### Added
- **Compact list dropdown** — clicking the list name now opens a slim dropdown positioned right below it, instead of a full-width bottom sheet. Each entry shows its item count (artists + albums). Click outside to close.
- **Compact options menu** — the three-dot options button (rename, duplicate, merge, export, import, delete) now opens a compact right-aligned dropdown instead of a full-width sheet
- **Combined list counter** — the count next to the list name now includes both artists and albums (was artists only)

### Changed
- **`market` parameter** — API requests now use the account's actual country code (fetched from `/me` and cached) instead of the deprecated `market=from_token`, which Spotify has begun rejecting with HTTP 400

### Removed
- **Genre shuffle** — Spotify has restricted track search (`type=track`) for Development Mode apps without Extended Quota. Requests return HTTP 400 with a misleading `"Invalid limit"` message; the real cause is missing catalog access for personal apps. As with the "Similar Artists" feature removed in v1.4.0, this is a deliberate Spotify platform restriction and cannot be fixed on our end. The genre search field and genre-based shuffling have been removed. Existing genre entries in lists are preserved as data but ignored.

---

## [1.4.2] — 2026-06-18 — Token Handling & Fixes

### Changed
- **Spotify refresh token expiry handling** — starting July 20, 2026, Spotify refresh tokens expire after 6 months. The app now detects the `invalid_grant` error on token refresh, discards the stored token without retrying, and redirects the user to sign in again. No data is lost — lists, stats, blacklist and track history all live on the sync server.

### Fixed
- **Artist card modal** — clicking an artist card opens the album/track-status modal again; it was blocked by leftover `discoverBtn` references from the Discovery removal in v1.4.0, which threw a JavaScript error on click
- **Progress bar thumb** — the draggable thumb now follows the playback position correctly instead of sticking to the right edge (CSS `right: 0` conflicted with the JS-set `left` value)

---

## [1.4.1] — 2026-05-18 — Light Mode & Restore

### Added
- **Light mode** — full light theme using Sideforge Anvil palette; follows `prefers-color-scheme` automatically; manually overridable via 🌙/☀️ toggle button in the sidebar header; preference saved to `localStorage`
- **Last track restore** — the last played track (cover, title, artist, album, progress) is shown on app open after browser restart; pressing Play starts the track from the beginning
- **Clear track history button** — red 🗑️ History button in the Stats tab clears the entire `artistTrackHistory` immediately, both locally and on the sync server

### Changed
- **Player buttons** — hover state now shows Ember orange color + glow instead of gray background; applies to all control buttons (repeat, volume, blacklist, notifications, round robin, etc.)
- **Play/Pause button** — hover shows Ember orange; idle state is neutral (was always orange)
- **Sidebar** — right edge now has rounded corners (`border-radius: 0 var(--radius-lg) var(--radius-lg) 0`)
- **Track artist and album name** below cover — switched from `var(--text2)`/`var(--text3)` to `var(--text)`/`var(--text2)` for better contrast in light mode

---

## [1.4.0] — 2026-05-09 — Cache & History Release

### Added
- **Track status tab** in album browser — click an artist card and switch to the "📊 Track Status" tab to see all tracks with ✅ played or 🔒 locked status, plus a progress counter (e.g. "12 / 34 played")
- **Server-side track cache** — album track lists are now cached on the sync server (`/api/tracks`, `tracks.json`); after the first playthrough all track requests are served from cache — no more cold-start 429 errors
- **Track history sync** — the per-artist played-track history is synced across devices via the sync server (`/api/track-history`, `track-history.json`); merged on load so no plays are lost
- **Track history persistence** — `artistTrackHistory` is now saved to `localStorage` and survives browser restarts and page reloads
- **"No track repeats" filter** (per list) — toggle to enable/disable the artist track lock; when active, each track is only repeated after the full discography has been played; default: on
- **PWA icons updated** — all icon sizes (96, 128, 192, 512px) regenerated with the Sideforge SF monogram logo

### Changed
- **Discovery (Similar Artists) removed** — Spotify has permanently restricted the `/artists/{id}/related-artists` endpoint for Development Mode apps; the button, modal and all related code have been removed
- **Live filter** now also checks track names for unambiguous patterns (` live`, `(live`, `- live`, `live at `, `live in `) to catch tracks like "Song Title - Live, at Wacken 2015" without false positives on song titles containing the word "live"
- **`manifest.json` theme color** updated to Ember Orange `#E8600A` (was Spotify teal)
- **DEPLOYMENT.md** — completely rewritten for current file structure including `sideforge-tokens.css`
- **CONTRIBUTING.md** — completely rewritten; documents Sideforge Design System, all sync server endpoints, and known Spotify API limitations
- **SYNC-SERVER.md** — completely rewritten; documents all 6 data files and endpoints including new `/api/tracks` and `/api/track-history`

### Sync Server
- New endpoint `GET/POST /api/tracks` — album track cache, stored in `tracks.json`
- New endpoint `GET/POST /api/track-history` — per-artist played track history, stored in `track-history.json`

---

## [1.3.3] — 2026-04-25 — Sideforge & Blacklist Sync

### Added
- **Sideforge Design System** — migrated from Spotify-green to the Sideforge Ember/Anvil palette; warm orange accents, warm grayscale backgrounds
- **Sideforge logo** (SF monogram) in sidebar header, left of the version button
- **Sideforge favicon** — SVG favicon with SF monogram replaces the vinyl+dice icon
- **Blacklist sync** — blacklisted tracks are now synced across all devices via the sync server (merged on load, 10s debounce on save)
- **Sync server `/api/blacklist`** — `GET` and `POST` endpoints, stored in `/data/blacklist.json`
- **Verdana UI font** (Sideforge Design System v1.0.1) — replaces Syne + DM Sans; no webfont download, consistent look on Windows/macOS/Linux

### Changed
- **Google Fonts removed** — no more external font requests on page load; app works fully offline
- **Sync server `/api/health`** — now also returns `blacklist` count
- **Blacklist sync merge logic** — local entries not present on the server are preserved on load

---

## [1.3.2] — 2026-04-25 — Sideforge v1.0.1 — Verdana

### Changed
- **Font migrated to Verdana** (Sideforge Design System v1.0.1) — `Verdana, Geneva, "DejaVu Sans", Tahoma, sans-serif` replaces Syne + DM Sans across all UI elements
- **Google Fonts removed** — no more external font requests on page load; faster startup, works fully offline
- Logo font (Georgia italic bold) unchanged — intentional contrast, per Sideforge spec
- Mono areas (`font-family: monospace`) unchanged

---

## [1.3.1] — 2026-04-22 — Album Blacklist

### Added
- **Album blacklist button** — new button in player secondary controls (💿, next to the track blacklist button) that adds all tracks of the currently playing album to the blacklist at once; shows a toast with the count of added tracks and skips to the next song automatically

### Fixed
- Album ID is now stored in `currentTrack` state — this was required for the album blacklist feature to work correctly

---

## [1.3.0] — 2026-04-22 — Filter & Shuffle Release

### Added
- **Acoustic filter** — per-list toggle to hide tracks with "acoustic", "unplugged", "stripped", "acoustique", "akustik" in track or album name
- **Orchestral filter** — per-list toggle to hide tracks with "orchestral" in track or album name
- **Artist repeat limit** — configurable per list: set how many tracks must play between repeats of the same artist (default: 3, range: 1–50)
- **Blacklist button in history** — 🚫 button directly on every history entry, no keyboard shortcut needed
- **Round Robin mode** — player button that cycles through all artists one by one in a randomly shuffled order; reshuffles when all artists have played once
- **Per-artist track lock** — tracks are never repeated for an artist until the entire discography has been played; auto-resets when exhausted

### Changed
- **Live filter** now checks track name in addition to album name — tracks like "Song - Live, at Wacken, 2015" are now correctly filtered (uses precise patterns like " live", "- live", "live at ", "live in " to avoid false positives on song titles containing "live")
- **Artist cooldown after Round Robin** — when Round Robin is deactivated, the last 5 played artists are locked for 5 songs to prevent immediate repeats
- **fillQueue in Round Robin** now uses the same shared artist queue and index as doShuffle — no more out-of-order artist picks in the pre-loaded queue

---

## [1.2.0] — 2026-04-03 — Sync & Filter Release

### Added
- **Stats sync** — play statistics (plays, shuffle count) are now stored on the sync server and shared across all devices
- **Server-side album cache** — Spotify album data is cached on the sync server after the first fetch; subsequent app starts load from cache instead of hitting the Spotify API (24h TTL, eliminates cold-start 429 errors)
- **Instrumental filter** — per-list toggle to hide tracks containing "instrumental", "karaoke", "backing track", "playback", "(inst" or "inst." in the track name
- **`syncStats` config flag** — set `syncStats: false` in `config.js` to keep play statistics local even when a sync server is configured

### Changed
- **Spotify 429 handling** — up to 3 retries (was 1) with full `Retry-After` wait between each attempt
- **Rate limit recovery** — after exhausting retries, app automatically retries shuffle after 35 seconds instead of stopping playback silently
- **`fillQueue` delay** — increased from 5s to 20s after first track to give server cache time to load on startup
- **Stats sync debounce** — stats are synced to server 30 seconds after the last play (not per song, not tied to list sync)
- **Sync server `/api/health`** — response now includes `plays` count in addition to `lists`

### Sync Server
- New endpoint `GET /api/stats` — load play statistics
- New endpoint `POST /api/stats` — save play statistics
- New endpoint `GET /api/cache` — load full album cache
- New endpoint `POST /api/cache` — store single artist album cache entry
- New data files: `stats.json`, `cache.json` (separate from `lists.json`)

---

## [1.1.2] — 2026-03-27 — Bugfix Release

### Added
- Artist grid now sorted alphabetically

### Changed
- Artist grid switched from 3 to 2 columns — larger images, more breathing room

---

## [1.5.1] — 2026-08-19 — Shuffle Fairness & Genre Back

### Added
- **Genre shuffle re-enabled** — the Spotify search endpoint works again once the `limit` parameter respects the maximum of 10 that has applied since the February 2026 API changes. The earlier HTTP 400 `"Invalid limit"` error was caused solely by the old limit values (50/20), not by a catalog-access restriction. The genre search field, genre-based shuffling, the pool entry and the list counter are all back.

### Fixed
- **Shuffle fairness (main fix)** — individual songs were coming up far more often than others (e.g. one track 24×, others 1–2×). Root cause: `fillQueue` pre-loads tracks, but those tracks only entered the per-artist repeat lock (`artistTrackHistory`) when actually *played* — so the lock lagged behind and the same tracks could be drawn repeatedly across thousands of plays. Now every chosen track is added to the lock **immediately**, both on direct shuffle and when pre-filling the queue.
- **Even track selection** — `getRandomTrack` now pools all tracks from all candidate albums and picks uniformly, instead of picking an album first and then a track. The old approach over-weighted singles and short albums (a track on a single had a 100% chance once that single was picked, vs. 1/15 on a 15-track album).
- **Reset stats** — the "Reset stats" button now writes the emptied statistics to the sync server immediately. Previously the reset only cleared local state, so the old stats were reloaded from the server on the next app start.

### Changed
- **`market` parameter** — now uses a fixed `DE` country code, because Spotify removed the `country` field from the `/me` response in February 2026 (the previous code read `me.country`, which no longer exists).

---

## [1.5.0] — 2026-06-19 — Compact Menus & API Fixes

### Added
- **Compact list dropdown** — clicking the list name now opens a slim dropdown positioned right below it, instead of a full-width bottom sheet. Each entry shows its item count (artists + albums). Click outside to close.
- **Compact options menu** — the three-dot options button (rename, duplicate, merge, export, import, delete) now opens a compact right-aligned dropdown instead of a full-width sheet
- **Combined list counter** — the count next to the list name now includes both artists and albums (was artists only)

### Changed
- **`market` parameter** — API requests now use the account's actual country code (fetched from `/me` and cached) instead of the deprecated `market=from_token`, which Spotify has begun rejecting with HTTP 400

### Removed
- **Genre shuffle** — Spotify has restricted track search (`type=track`) for Development Mode apps without Extended Quota. Requests return HTTP 400 with a misleading `"Invalid limit"` message; the real cause is missing catalog access for personal apps. As with the "Similar Artists" feature removed in v1.4.0, this is a deliberate Spotify platform restriction and cannot be fixed on our end. The genre search field and genre-based shuffling have been removed. Existing genre entries in lists are preserved as data but ignored.

---

## [1.4.2] — 2026-06-18 — Token Handling & Fixes

### Changed
- **Spotify refresh token expiry handling** — starting July 20, 2026, Spotify refresh tokens expire after 6 months. The app now detects the `invalid_grant` error on token refresh, discards the stored token without retrying, and redirects the user to sign in again. No data is lost — lists, stats, blacklist and track history all live on the sync server.

### Fixed
- **Artist card modal** — clicking an artist card opens the album/track-status modal again; it was blocked by leftover `discoverBtn` references from the Discovery removal in v1.4.0, which threw a JavaScript error on click
- **Progress bar thumb** — the draggable thumb now follows the playback position correctly instead of sticking to the right edge (CSS `right: 0` conflicted with the JS-set `left` value)

---

## [1.4.1] — 2026-05-18 — Light Mode & Restore

### Added
- **Light mode** — full light theme using Sideforge Anvil palette; follows `prefers-color-scheme` automatically; manually overridable via 🌙/☀️ toggle button in the sidebar header; preference saved to `localStorage`
- **Last track restore** — the last played track (cover, title, artist, album, progress) is shown on app open after browser restart; pressing Play starts the track from the beginning
- **Clear track history button** — red 🗑️ History button in the Stats tab clears the entire `artistTrackHistory` immediately, both locally and on the sync server

### Changed
- **Player buttons** — hover state now shows Ember orange color + glow instead of gray background; applies to all control buttons (repeat, volume, blacklist, notifications, round robin, etc.)
- **Play/Pause button** — hover shows Ember orange; idle state is neutral (was always orange)
- **Sidebar** — right edge now has rounded corners (`border-radius: 0 var(--radius-lg) var(--radius-lg) 0`)
- **Track artist and album name** below cover — switched from `var(--text2)`/`var(--text3)` to `var(--text)`/`var(--text2)` for better contrast in light mode

---

## [1.4.0] — 2026-05-09 — Cache & History Release

### Added
- **Track status tab** in album browser — click an artist card and switch to the "📊 Track Status" tab to see all tracks with ✅ played or 🔒 locked status, plus a progress counter (e.g. "12 / 34 played")
- **Server-side track cache** — album track lists are now cached on the sync server (`/api/tracks`, `tracks.json`); after the first playthrough all track requests are served from cache — no more cold-start 429 errors
- **Track history sync** — the per-artist played-track history is synced across devices via the sync server (`/api/track-history`, `track-history.json`); merged on load so no plays are lost
- **Track history persistence** — `artistTrackHistory` is now saved to `localStorage` and survives browser restarts and page reloads
- **"No track repeats" filter** (per list) — toggle to enable/disable the artist track lock; when active, each track is only repeated after the full discography has been played; default: on
- **PWA icons updated** — all icon sizes (96, 128, 192, 512px) regenerated with the Sideforge SF monogram logo

### Changed
- **Discovery (Similar Artists) removed** — Spotify has permanently restricted the `/artists/{id}/related-artists` endpoint for Development Mode apps; the button, modal and all related code have been removed
- **Live filter** now also checks track names for unambiguous patterns (` live`, `(live`, `- live`, `live at `, `live in `) to catch tracks like "Song Title - Live, at Wacken 2015" without false positives on song titles containing the word "live"
- **`manifest.json` theme color** updated to Ember Orange `#E8600A` (was Spotify teal)
- **DEPLOYMENT.md** — completely rewritten for current file structure including `sideforge-tokens.css`
- **CONTRIBUTING.md** — completely rewritten; documents Sideforge Design System, all sync server endpoints, and known Spotify API limitations
- **SYNC-SERVER.md** — completely rewritten; documents all 6 data files and endpoints including new `/api/tracks` and `/api/track-history`

### Sync Server
- New endpoint `GET/POST /api/tracks` — album track cache, stored in `tracks.json`
- New endpoint `GET/POST /api/track-history` — per-artist played track history, stored in `track-history.json`

---

## [1.3.3] — 2026-04-25 — Sideforge & Blacklist Sync

### Added
- **Sideforge Design System** — migrated from Spotify-green to the Sideforge Ember/Anvil palette; warm orange accents, warm grayscale backgrounds
- **Sideforge logo** (SF monogram) in sidebar header, left of the version button
- **Sideforge favicon** — SVG favicon with SF monogram replaces the vinyl+dice icon
- **Blacklist sync** — blacklisted tracks are now synced across all devices via the sync server (merged on load, 10s debounce on save)
- **Sync server `/api/blacklist`** — `GET` and `POST` endpoints, stored in `/data/blacklist.json`
- **Verdana UI font** (Sideforge Design System v1.0.1) — replaces Syne + DM Sans; no webfont download, consistent look on Windows/macOS/Linux

### Changed
- **Google Fonts removed** — no more external font requests on page load; app works fully offline
- **Sync server `/api/health`** — now also returns `blacklist` count
- **Blacklist sync merge logic** — local entries not present on the server are preserved on load

---

## [1.3.2] — 2026-04-25 — Sideforge v1.0.1 — Verdana

### Changed
- **Font migrated to Verdana** (Sideforge Design System v1.0.1) — `Verdana, Geneva, "DejaVu Sans", Tahoma, sans-serif` replaces Syne + DM Sans across all UI elements
- **Google Fonts removed** — no more external font requests on page load; faster startup, works fully offline
- Logo font (Georgia italic bold) unchanged — intentional contrast, per Sideforge spec
- Mono areas (`font-family: monospace`) unchanged

---

## [1.3.1] — 2026-04-22 — Album Blacklist

### Added
- **Album blacklist button** — new button in player secondary controls (💿, next to the track blacklist button) that adds all tracks of the currently playing album to the blacklist at once; shows a toast with the count of added tracks and skips to the next song automatically

### Fixed
- Album ID is now stored in `currentTrack` state — this was required for the album blacklist feature to work correctly

---

## [1.3.0] — 2026-04-22 — Filter & Shuffle Release

### Added
- **Acoustic filter** — per-list toggle to hide tracks with "acoustic", "unplugged", "stripped", "acoustique", "akustik" in track or album name
- **Orchestral filter** — per-list toggle to hide tracks with "orchestral" in track or album name
- **Artist repeat limit** — configurable per list: set how many tracks must play between repeats of the same artist (default: 3, range: 1–50)
- **Blacklist button in history** — 🚫 button directly on every history entry, no keyboard shortcut needed
- **Round Robin mode** — player button that cycles through all artists one by one in a randomly shuffled order; reshuffles when all artists have played once
- **Per-artist track lock** — tracks are never repeated for an artist until the entire discography has been played; auto-resets when exhausted

### Changed
- **Live filter** now checks track name in addition to album name — tracks like "Song - Live, at Wacken, 2015" are now correctly filtered (uses precise patterns like " live", "- live", "live at ", "live in " to avoid false positives on song titles containing "live")
- **Artist cooldown after Round Robin** — when Round Robin is deactivated, the last 5 played artists are locked for 5 songs to prevent immediate repeats
- **fillQueue in Round Robin** now uses the same shared artist queue and index as doShuffle — no more out-of-order artist picks in the pre-loaded queue

---

## [1.2.0] — 2026-04-03 — Sync & Filter Release

### Added
- **Stats sync** — play statistics (plays, shuffle count) are now stored on the sync server and shared across all devices
- **Server-side album cache** — Spotify album data is cached on the sync server after the first fetch; subsequent app starts load from cache instead of hitting the Spotify API (24h TTL, eliminates cold-start 429 errors)
- **Instrumental filter** — per-list toggle to hide tracks containing "instrumental", "karaoke", "backing track", "playback", "(inst" or "inst." in the track name
- **`syncStats` config flag** — set `syncStats: false` in `config.js` to keep play statistics local even when a sync server is configured

### Changed
- **Spotify 429 handling** — up to 3 retries (was 1) with full `Retry-After` wait between each attempt
- **Rate limit recovery** — after exhausting retries, app automatically retries shuffle after 35 seconds instead of stopping playback silently
- **`fillQueue` delay** — increased from 5s to 20s after first track to give server cache time to load on startup
- **Stats sync debounce** — stats are synced to server 30 seconds after the last play (not per song, not tied to list sync)
- **Sync server `/api/health`** — response now includes `plays` count in addition to `lists`

### Sync Server
- New endpoint `GET /api/stats` — load play statistics
- New endpoint `POST /api/stats` — save play statistics
- New endpoint `GET /api/cache` — load full album cache
- New endpoint `POST /api/cache` — store single artist album cache entry
- New data files: `stats.json`, `cache.json` (separate from `lists.json`)

---

## [1.1.2] — 2026-03-27 — Bugfix Release

### Added
- Filter toggle buttons for year range — filters are now off by default, click to activate
- Track tooltips — hover over truncated song/artist/album names to see full text

### Fixed
- Artist cards no longer shrink with many artists — fixed size with scrollbar
- Year filters were always active even when empty

---

## [1.5.1] — 2026-08-19 — Shuffle Fairness & Genre Back

### Added
- **Genre shuffle re-enabled** — the Spotify search endpoint works again once the `limit` parameter respects the maximum of 10 that has applied since the February 2026 API changes. The earlier HTTP 400 `"Invalid limit"` error was caused solely by the old limit values (50/20), not by a catalog-access restriction. The genre search field, genre-based shuffling, the pool entry and the list counter are all back.

### Fixed
- **Shuffle fairness (main fix)** — individual songs were coming up far more often than others (e.g. one track 24×, others 1–2×). Root cause: `fillQueue` pre-loads tracks, but those tracks only entered the per-artist repeat lock (`artistTrackHistory`) when actually *played* — so the lock lagged behind and the same tracks could be drawn repeatedly across thousands of plays. Now every chosen track is added to the lock **immediately**, both on direct shuffle and when pre-filling the queue.
- **Even track selection** — `getRandomTrack` now pools all tracks from all candidate albums and picks uniformly, instead of picking an album first and then a track. The old approach over-weighted singles and short albums (a track on a single had a 100% chance once that single was picked, vs. 1/15 on a 15-track album).
- **Reset stats** — the "Reset stats" button now writes the emptied statistics to the sync server immediately. Previously the reset only cleared local state, so the old stats were reloaded from the server on the next app start.

### Changed
- **`market` parameter** — now uses a fixed `DE` country code, because Spotify removed the `country` field from the `/me` response in February 2026 (the previous code read `me.country`, which no longer exists).

---

## [1.5.0] — 2026-06-19 — Compact Menus & API Fixes

### Added
- **Compact list dropdown** — clicking the list name now opens a slim dropdown positioned right below it, instead of a full-width bottom sheet. Each entry shows its item count (artists + albums). Click outside to close.
- **Compact options menu** — the three-dot options button (rename, duplicate, merge, export, import, delete) now opens a compact right-aligned dropdown instead of a full-width sheet
- **Combined list counter** — the count next to the list name now includes both artists and albums (was artists only)

### Changed
- **`market` parameter** — API requests now use the account's actual country code (fetched from `/me` and cached) instead of the deprecated `market=from_token`, which Spotify has begun rejecting with HTTP 400

### Removed
- **Genre shuffle** — Spotify has restricted track search (`type=track`) for Development Mode apps without Extended Quota. Requests return HTTP 400 with a misleading `"Invalid limit"` message; the real cause is missing catalog access for personal apps. As with the "Similar Artists" feature removed in v1.4.0, this is a deliberate Spotify platform restriction and cannot be fixed on our end. The genre search field and genre-based shuffling have been removed. Existing genre entries in lists are preserved as data but ignored.

---

## [1.4.2] — 2026-06-18 — Token Handling & Fixes

### Changed
- **Spotify refresh token expiry handling** — starting July 20, 2026, Spotify refresh tokens expire after 6 months. The app now detects the `invalid_grant` error on token refresh, discards the stored token without retrying, and redirects the user to sign in again. No data is lost — lists, stats, blacklist and track history all live on the sync server.

### Fixed
- **Artist card modal** — clicking an artist card opens the album/track-status modal again; it was blocked by leftover `discoverBtn` references from the Discovery removal in v1.4.0, which threw a JavaScript error on click
- **Progress bar thumb** — the draggable thumb now follows the playback position correctly instead of sticking to the right edge (CSS `right: 0` conflicted with the JS-set `left` value)

---

## [1.4.1] — 2026-05-18 — Light Mode & Restore

### Added
- **Light mode** — full light theme using Sideforge Anvil palette; follows `prefers-color-scheme` automatically; manually overridable via 🌙/☀️ toggle button in the sidebar header; preference saved to `localStorage`
- **Last track restore** — the last played track (cover, title, artist, album, progress) is shown on app open after browser restart; pressing Play starts the track from the beginning
- **Clear track history button** — red 🗑️ History button in the Stats tab clears the entire `artistTrackHistory` immediately, both locally and on the sync server

### Changed
- **Player buttons** — hover state now shows Ember orange color + glow instead of gray background; applies to all control buttons (repeat, volume, blacklist, notifications, round robin, etc.)
- **Play/Pause button** — hover shows Ember orange; idle state is neutral (was always orange)
- **Sidebar** — right edge now has rounded corners (`border-radius: 0 var(--radius-lg) var(--radius-lg) 0`)
- **Track artist and album name** below cover — switched from `var(--text2)`/`var(--text3)` to `var(--text)`/`var(--text2)` for better contrast in light mode

---

## [1.4.0] — 2026-05-09 — Cache & History Release

### Added
- **Track status tab** in album browser — click an artist card and switch to the "📊 Track Status" tab to see all tracks with ✅ played or 🔒 locked status, plus a progress counter (e.g. "12 / 34 played")
- **Server-side track cache** — album track lists are now cached on the sync server (`/api/tracks`, `tracks.json`); after the first playthrough all track requests are served from cache — no more cold-start 429 errors
- **Track history sync** — the per-artist played-track history is synced across devices via the sync server (`/api/track-history`, `track-history.json`); merged on load so no plays are lost
- **Track history persistence** — `artistTrackHistory` is now saved to `localStorage` and survives browser restarts and page reloads
- **"No track repeats" filter** (per list) — toggle to enable/disable the artist track lock; when active, each track is only repeated after the full discography has been played; default: on
- **PWA icons updated** — all icon sizes (96, 128, 192, 512px) regenerated with the Sideforge SF monogram logo

### Changed
- **Discovery (Similar Artists) removed** — Spotify has permanently restricted the `/artists/{id}/related-artists` endpoint for Development Mode apps; the button, modal and all related code have been removed
- **Live filter** now also checks track names for unambiguous patterns (` live`, `(live`, `- live`, `live at `, `live in `) to catch tracks like "Song Title - Live, at Wacken 2015" without false positives on song titles containing the word "live"
- **`manifest.json` theme color** updated to Ember Orange `#E8600A` (was Spotify teal)
- **DEPLOYMENT.md** — completely rewritten for current file structure including `sideforge-tokens.css`
- **CONTRIBUTING.md** — completely rewritten; documents Sideforge Design System, all sync server endpoints, and known Spotify API limitations
- **SYNC-SERVER.md** — completely rewritten; documents all 6 data files and endpoints including new `/api/tracks` and `/api/track-history`

### Sync Server
- New endpoint `GET/POST /api/tracks` — album track cache, stored in `tracks.json`
- New endpoint `GET/POST /api/track-history` — per-artist played track history, stored in `track-history.json`

---

## [1.3.3] — 2026-04-25 — Sideforge & Blacklist Sync

### Added
- **Sideforge Design System** — migrated from Spotify-green to the Sideforge Ember/Anvil palette; warm orange accents, warm grayscale backgrounds
- **Sideforge logo** (SF monogram) in sidebar header, left of the version button
- **Sideforge favicon** — SVG favicon with SF monogram replaces the vinyl+dice icon
- **Blacklist sync** — blacklisted tracks are now synced across all devices via the sync server (merged on load, 10s debounce on save)
- **Sync server `/api/blacklist`** — `GET` and `POST` endpoints, stored in `/data/blacklist.json`
- **Verdana UI font** (Sideforge Design System v1.0.1) — replaces Syne + DM Sans; no webfont download, consistent look on Windows/macOS/Linux

### Changed
- **Google Fonts removed** — no more external font requests on page load; app works fully offline
- **Sync server `/api/health`** — now also returns `blacklist` count
- **Blacklist sync merge logic** — local entries not present on the server are preserved on load

---

## [1.3.2] — 2026-04-25 — Sideforge v1.0.1 — Verdana

### Changed
- **Font migrated to Verdana** (Sideforge Design System v1.0.1) — `Verdana, Geneva, "DejaVu Sans", Tahoma, sans-serif` replaces Syne + DM Sans across all UI elements
- **Google Fonts removed** — no more external font requests on page load; faster startup, works fully offline
- Logo font (Georgia italic bold) unchanged — intentional contrast, per Sideforge spec
- Mono areas (`font-family: monospace`) unchanged

---

## [1.3.1] — 2026-04-22 — Album Blacklist

### Added
- **Album blacklist button** — new button in player secondary controls (💿, next to the track blacklist button) that adds all tracks of the currently playing album to the blacklist at once; shows a toast with the count of added tracks and skips to the next song automatically

### Fixed
- Album ID is now stored in `currentTrack` state — this was required for the album blacklist feature to work correctly

---

## [1.3.0] — 2026-04-22 — Filter & Shuffle Release

### Added
- **Acoustic filter** — per-list toggle to hide tracks with "acoustic", "unplugged", "stripped", "acoustique", "akustik" in track or album name
- **Orchestral filter** — per-list toggle to hide tracks with "orchestral" in track or album name
- **Artist repeat limit** — configurable per list: set how many tracks must play between repeats of the same artist (default: 3, range: 1–50)
- **Blacklist button in history** — 🚫 button directly on every history entry, no keyboard shortcut needed
- **Round Robin mode** — player button that cycles through all artists one by one in a randomly shuffled order; reshuffles when all artists have played once
- **Per-artist track lock** — tracks are never repeated for an artist until the entire discography has been played; auto-resets when exhausted

### Changed
- **Live filter** now checks track name in addition to album name — tracks like "Song - Live, at Wacken, 2015" are now correctly filtered (uses precise patterns like " live", "- live", "live at ", "live in " to avoid false positives on song titles containing "live")
- **Artist cooldown after Round Robin** — when Round Robin is deactivated, the last 5 played artists are locked for 5 songs to prevent immediate repeats
- **fillQueue in Round Robin** now uses the same shared artist queue and index as doShuffle — no more out-of-order artist picks in the pre-loaded queue

---

## [1.2.0] — 2026-04-03 — Sync & Filter Release

### Added
- **Stats sync** — play statistics (plays, shuffle count) are now stored on the sync server and shared across all devices
- **Server-side album cache** — Spotify album data is cached on the sync server after the first fetch; subsequent app starts load from cache instead of hitting the Spotify API (24h TTL, eliminates cold-start 429 errors)
- **Instrumental filter** — per-list toggle to hide tracks containing "instrumental", "karaoke", "backing track", "playback", "(inst" or "inst." in the track name
- **`syncStats` config flag** — set `syncStats: false` in `config.js` to keep play statistics local even when a sync server is configured

### Changed
- **Spotify 429 handling** — up to 3 retries (was 1) with full `Retry-After` wait between each attempt
- **Rate limit recovery** — after exhausting retries, app automatically retries shuffle after 35 seconds instead of stopping playback silently
- **`fillQueue` delay** — increased from 5s to 20s after first track to give server cache time to load on startup
- **Stats sync debounce** — stats are synced to server 30 seconds after the last play (not per song, not tied to list sync)
- **Sync server `/api/health`** — response now includes `plays` count in addition to `lists`

### Sync Server
- New endpoint `GET /api/stats` — load play statistics
- New endpoint `POST /api/stats` — save play statistics
- New endpoint `GET /api/cache` — load full album cache
- New endpoint `POST /api/cache` — store single artist album cache entry
- New data files: `stats.json`, `cache.json` (separate from `lists.json`)

---

## [1.1.2] — 2026-03-26 — Initial Release

### Added
- **Full discography shuffle** — random tracks from entire album catalog, not just top 10
- **Smart Shuffle** — artists not played recently get higher probability
- **Favorite artists** — pin artists for 3× higher play chance
- **Genre lists** — shuffle by genre (150+ genres available)
- **Combo lists** — mix artists and genres in one list
- **Queue** with 2 pre-loaded next songs
- **Play history** — last 20 tracks, clickable to replay
- **Blacklist** — block tracks from being played
- **Crossfade** — smooth volume fade before track end
- **Auto-Skip** — automatically skip tracks shorter than 60 seconds
- **Repeat mode** — loop current track
- **Artist stats** — per-artist play count and top songs (click any artist card)
- **Shuffle log** — track why each song was chosen (Smart Shuffle / Favorite / Random)
- **Similar artists discovery** — find and add related artists
- **"Only new songs"** toggle — skip tracks already in history
- **List management** — create, rename, duplicate, merge, delete lists
- **Import / Export** — backup and restore lists as JSON
- **Cross-device sync** — optional self-hosted Node.js sync server with 3s timeout (works without VPN)
- **Desktop notifications** — song change alert when tab is in background
- **Media Session API** — OS-level media key support (play/pause/next/prev)
- **Spotify Connect** — play on any device (Sonos, speakers, phone, etc.)
- **PWA** — installable on mobile and desktop
- **Fullscreen mode** — press F for immersive view
- **Dynamic album art background** — blurred cover with color-matched shadow glow
- **Statistics dashboard** — plays, listening time, shuffles, top artists, top songs, weekly chart
- **Multilingual** — German and English, switchable via button
- **In-app changelog** — version button opens changelog modal
- **Keyboard shortcuts** — full keyboard control
- **Dark theme** — Spotify-inspired UI
- **Responsive design** — works on mobile and desktop
- **Track tooltips** — hover over truncated song/artist/album names to see full text
- **24h album cache** — reduces Spotify API calls significantly

---

*Future versions will be listed here as the project evolves.*
