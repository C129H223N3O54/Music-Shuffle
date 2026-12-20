# Music Shuffle — Hinweise für Claude

Self-hosted Spotify-PWA (Vanilla JS, kein Build-Schritt) von JEM. Antworten auf Deutsch, knapp.

## Aufbau
- **ES-Module (v2.2.0), kein Build-Schritt:** `index.html` lädt Spotify-SDK und `config.js` klassisch, dann nur `<script type="module" src="app.js">` — alles Weitere per `import`. Module: `i18n.js`, `spotify-api.js`, `js/core.js`, `js/sync.js`, `js/player.js`, `js/shuffle.js`, `js/queue.js`, `js/lists.js`, `js/playlist.js`, `js/playlist-ui.js`, `js/ui.js`, `js/changelog.js`, `js/festival.js`, `js/test-hooks.js`, `app.js`. Nur Exportiertes ist für andere Dateien sichtbar; Namen anderer Dateien importieren. Eine Variable eines anderen Moduls kann man nicht neu zuweisen → Funktion dafür exportieren (z.B. `cancelRateLimitRetry`).
- **Logik vs. Oberfläche (v2.1.5):** `js/core.js` (State, Speicher, Validierung), `js/shuffle.js` (Auswahl-Logik) und `js/playlist.js` (Playlist bauen/speichern) laufen auch auf dem Server — kein DOM, keine Oberflächen-Funktionen (`LINT-SERVER` in `tests/lint.test.js` prüft gegen die Sandbox-Umgebung). Oberfläche: `js/queue.js` (Abspielen, Queue, Verlauf, Blacklist), `js/playlist-ui.js` (Dialog, Wochenmix, Cover, Unterwegs gehört), `js/ui.js` (u.a. `showToast`, `safeUrl`, Bild-Fehler-Listener).
- Server-Dateien (`i18n.js`, `spotify-api.js`, `js/core.js`, `js/shuffle.js`, `js/playlist.js`) nur in den einfachen Formen `import { a } from './x.js'` (ohne `as`, ohne `* as`, ohne default) und `export function/const/let` — die Sandbox macht daraus per `sync-server/lib/esm-script.js` Skripte; `LINT-ESM` prüft das, `LINT0` verbietet doppelte Top-Level-Namen zwischen ihnen. Sie importieren nur voneinander (Ausnahme `Sync`, stellt die Sandbox).
- Tests: Mit `window.__MS_TEST__ = true` (vor dem Laden) stellt `js/test-hooks.js` alle Exporte global bereit (Getter, nur lesen — Funktionen lassen sich nicht austauschen); `U46` prüft, dass ohne das Flag nichts global ist.
- `sync-server/sync-server.js` = Einstieg des Node-Servers: Sync-API (`/api/*`) **und** Auslieferung der Web-App (`/music-shuffle/`, `config.js` aus `data/`). Ein Container `music-shuffle` (`Dockerfile` kopiert den ganzen Ordner `sync-server/`), Port `127.0.0.1:3001`.
- **Server-Aufbau (v2.1.6):** `lib/` = Infrastruktur (`settings` Umgebungsvariablen — nicht `config.js` nennen, das ignoriert `.gitignore`, `json-file` atomar schreiben, `data-files`, `cache-store`, `validate`, `http`, `auth`, `static` inkl. `strictCsp()`, `router`), `routes/data.js` + `routes/playlist.js` = Endpunkte als Routentabelle (`router.on('GET', '/api/…', handler)`), Fachmodule `spotify-grant.js`, `playlist-job.js`, `playlist-memory.js`, `playlist-schedule.js`, `remote-plays.js`. Neuer Endpunkt → passende `routes/*.js`; Abhängigkeiten werden übergeben, keine globalen Variablen.
- `sync-server/spotify-grant.js` = eigener Spotify-Zugang des Servers (`data/spotify-grant.json`, Refresh mit Rotation). `sync-server/playlist-job.js` = Playlist für unterwegs auf dem Server: lädt `i18n.js`, `spotify-api.js`, `js/core.js`, `js/shuffle.js`, `js/playlist.js` (nur `import`/`export` entfernt, `lib/esm-script.js`) in eine vm-Sandbox (fetch ersetzt, Retry-After lesbar, LONG_BLOCK = ∞, kein `document`). Änderungen an diesen Dateien wirken also auch auf dem Server.
- Laufzeitdaten + Konfiguration (`*.json`, `config.js`, `.env`) liegen in `data/` (Volume, `.gitignore`) — nie ins Repo.
- `/api/health` meldet `APP_VERSION` aus `js/core.js`; die App zeigt bei neuerer Server-Version „vX laden ↻“.
- Alle sichtbaren Texte über `I18N.t('key', { vars })` bzw. `data-i18n` / `data-i18n-title`; jeder Schlüssel DE **und** EN in `i18n.js`.
- Spotify-Metadaten und Cover nur mit Link zurück zu Spotify anzeigen: `spotifyLink(type, id)` bzw. `setSpotifyHref()` in `js/ui.js` (Developer Policy II.4, gilt ab 7.1.2027).
- Spotify-429 mit `error.reason = "QUOTA_EXCEEDED"` = Kontingent (pro Developer-Account und Endpunktgruppe, bis ~24 h): sperrt nur die Gruppe (`_quota` in `spotify-api.js`), nicht die ganze App. Während einer Sperre wählt Shuffle nur Quellen mit Cache (`canUseArtist/canUseAlbum/canUseGenre`).
- Playlist für unterwegs: Song-Gedächtnis pro Liste in `data/playlist-memory.json` (`createPlaylistMemory` in `sync-server/playlist-memory.js`, API `/api/playlist-memory`) → `buildListPlaylistTracks({ exclude })` schließt diese Songs samt Versionen aus; Ziel im Dialog `_lpTarget` (in `js/playlist-ui.js`) = update/extend/roll/new.
- Cache (`spotify-api.js` + `cache.json`/`tracks.json`): Albumlisten nach 7 Tagen, Songlisten nach 21 Tagen neu fragen; schlägt das fehl, bleibt der alte Eintrag als Reserve — aber höchstens 30 Tage (`CACHE_KEEP`, Spotify Developer Terms: keine unbegrenzte Speicherung).
- v2.0.0: Rollierend (`mode: roll`, Reihenfolge in `playlist-memory.json` `meta`), Wochenmix (`playlist-schedule.js`, `data/playlist-schedule.json`, `/api/playlist-schedule`), Unterwegs gehört (`remote-plays.js`, `data/remote-plays.json`, `/api/remote-plays`), Cover (`makePlaylistCover` in `js/playlist.js`, Upload einmal pro Playlist). Neue Server-Scopes `user-read-recently-played ugc-image-upload` → alte Zugänge melden `missingScopes`. Tests: `TEST_HOOKS=1` öffnet `/api/_test/tick` und `/api/_test/poll`.
- Festival-Listen (v2.3.0): Liste mit `festival: { source, uid, removed }`. Server `sync-server/festival-lineup.js` (+ `routes/festival.js`, `data/festivals.json`) holt Quellen (Wacken: `wacken.com/fileadmin/Json/bandlist-concert.json`, enthält `spotifyartist`) höchstens einmal am Tag und nur, wenn eine Liste sie nutzt; `applyToLists` ergänzt neue Bands (`addedAt`), entfernt abgesagte, lässt vom Nutzer entfernte (`removed`) und eigene Artists in Ruhe — läuft täglich auf `lists.json` **und** bei jedem `POST /api/lists`. Pro Festival-Ausgabe (`uid`) eigenes Line-up. App: `js/festival.js` (Anlegen, Meldung beim Öffnen, Bilder per `getArtist`, Text einfügen mit Spotify-Suche). Tests setzen `FESTIVAL_WACKEN_URL` — nie ins Internet.
- **Keine `style="…"`-Attribute** in `index.html` oder JS-Vorlagen (v2.1.2): Klassen in `style.css`, dynamische Werte per CSSOM (`el.style.x = …`, z.B. `_applyBarSizes`). Grund: strenge CSP ohne `style-src 'unsafe-inline'` — seit v2.1.3 **durchgesetzt** (Header zu index.html, `strictCsp()` in `sync-server/lib/static.js`, Sync-Adresse aus `data/config.js`; Notschalter `CSP_REPORT_ONLY=1` in `data/.env`); `U45` prüft auf null Verstöße. Neue externe Adressen, die die Seite selbst anspricht, müssen in `strictCsp()` (und ggf. das `<meta>`).
- Sicherheit (v2.1.1): ohne `ALLOWED_USERS` ist die API gesperrt (`ALLOW_OPEN=1` nur für Tests); gespeicherte Daten und Listen-IDs werden geprüft (`isListId`, keine Prototyp-Namen); interne Fehler nur ins Log.
- Spotify-Design: Cover nie weichzeichnen/überdecken/beschneiden, Spotify-Logo nur das offizielle (`icons/brand/spotify-icon.svg`, als Maske einfarbig), selbst nicht nachzeichnen. „Spotify trennen“ = `DELETE /api/user-data`.

## Tests (vor jedem Release, alle müssen grün sein)
```
cd tests && npm install && npx playwright install chromium   # einmalig
node tests/run-all.js
```
In der Claude-Sitzung ist der Chromium-Download gesperrt → `CHROMIUM_PATH=/usr/bin/google-chrome node tests/run-all.js`.
- `tests/lint.test.js` (ESLint): Module mit `no-undef` und `no-unused-vars` (findet auch ungenutzte Funktionen), `LINT-ESM`/`LINT0`/`LINT-SERVER` für die Server-Dateien, `LINT-GIT`, `LINT-LIST` (jede `.js` der Web-App muss in `BROWSER` stehen). Neue Datei → `BROWSER` und `STATIC_ASSETS` im Service Worker.
- GitHub Actions `.github/workflows/test.yml` führt alle Suiten bei jedem PR und Push auf `main` aus, baut danach das Docker-Image, startet es wie auf der NAS (read-only, ohne Capabilities) und prüft es mit `tests/docker-smoke.js` (Version, alle App-Dateien im Image, CSP, Anmeldung); das Ruleset verlangt den Check `tests` → Merge nur bei grün. Actions immer auf Commit-SHA pinnen.

## Release-Checkliste
1. `APP_VERSION` in `js/core.js`
2. Eintrag oben in `js/changelog.js` (DE + EN) und in `CHANGELOG.md` (EN)
3. `CACHE_NAME` in `service-worker.js`; neue Dateien in `STATIC_ASSETS`
4. Version-Badge in `README.md` und `README_de.md`
5. Tests grün (`L18` prüft 1–4, `L20` das Auto-Release) → Commit auf `main` (per PR, Merge erst nach JEMs OK)
6. Das GitHub-Release legt `.github/workflows/release.yml` selbst an: neue `APP_VERSION` auf `main` → Tag `vX.Y.Z` auf dem Commit, der die Version gesetzt hat, Text = Abschnitt aus `CHANGELOG.md`. Claude kann über den Sitzungs-Proxy keine Releases anlegen und Actions nicht einsehen.
7. Die NAS holt den Commit selbst (`deploy/update.sh` im Aufgabenplaner) — nichts hochladen. Nur bei Änderungen an `data/`-Formaten oder `.env` JEM Hinweise geben.

## Deployment (NAS) — siehe `DEPLOY.md`
- Pfad `/volume1/docker/music-shuffle` (git-Klon), Update: `sh deploy/update.sh` (Aufgabenplaner „Music Shuffle Update“, root). Kein git auf der NAS → `alpine/git`-Container.
- App: `https://shuffle.jem.rocks/music-shuffle/` (seit 19.12.2026 ohne Port; vorher `:8443`), Sync-API unter derselben Adresse (`/api/…`, `syncUrl` = App-Adresse) → Reverse Proxy auf `localhost:3001`. Die frühere Subdomain `sync.jem.rocks` gibt es nicht mehr.
- `data/.env`: `ALLOWED_USERS=kampfmade`, `ALLOWED_ORIGINS=https://shuffle.jem.rocks`. `data/config.js`: `redirectUri: 'https://shuffle.jem.rocks/music-shuffle/'`, `syncUrl: 'https://shuffle.jem.rocks'`.
- SSH-Befehle für JEM immer in EINER Zeile (keine `\`-Umbrüche).
