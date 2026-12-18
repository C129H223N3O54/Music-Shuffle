# Security Policy

## Supported versions

Only the latest release on `main` gets security fixes.

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's private
[Report a vulnerability](https://github.com/C129H223N3O54/Music-Shuffle/security/advisories/new) form instead. Include steps to reproduce
and the version (`/api/health` → `version`).

## Scope

- Web app (`index.html`, `js/`, `spotify-api.js`) and sync server (`sync-server/`)
- Deployment files (`Dockerfile`, `docker-compose.yml`, `deploy/`)

Out of scope: Spotify's own services and SDK, and instances where `ALLOW_OPEN=1` was set or
`ALLOWED_USERS` / `ALLOWED_ORIGINS` were configured wrongly.

## Security model (short)

- The app uses Spotify OAuth PKCE; tokens stay in the browser (`localStorage`). A strict CSP
  (no inline scripts, only own scripts + the Spotify SDK) and escaping of all rendered data
  protect them against XSS. The server additionally enforces a stricter policy for the page
  (no inline styles, connections only to Spotify and the sync server, frames only from the
  Spotify player, `frame-ancestors 'none'`).
- The sync server accepts only Spotify users listed in `ALLOWED_USERS` (token checked against
  Spotify `/v1/me`). Without `ALLOWED_USERS` the API is locked.
- The server's own Spotify grant (`data/spotify-grant.json`, mode 600) never leaves the server.
- No server dependencies (Node standard library only); the container runs as an unprivileged
  user, read-only, without Linux capabilities.
