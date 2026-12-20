# Music Shuffle — Deployment auf der Synology

Updates laufen ohne Hochladen: Der Code liegt auf GitHub, die Synology holt ihn per `git pull` und baut den Docker-Container neu. Git muss auf der NAS **nicht** installiert sein — `deploy/update.sh` nutzt dafür bei Bedarf einen Wegwerf-Container (`alpine/git`).

> **Alle Befehle in diesem Dokument stehen in EINER Zeile.** Bitte genau so kopieren — keine Zeilenumbrüche mit `\`, sonst entstehen beim Einfügen Fehler wie „` clone`: command not found“.

---

## Überblick

| | |
|---|---|
| Repo | `https://github.com/C129H223N3O54/Music-Shuffle` (öffentlich — klonen ohne Token) |
| Pfad auf der NAS | `/volume1/docker/music-shuffle` |
| Container | `music-shuffle` (Compose-Projekt `music-shuffle`, `restart: unless-stopped`) |
| Port | `127.0.0.1:3001` — wie bisher, nur lokal; von außen über den Synology-Reverse-Proxy |
| App | `https://shuffle.jem.rocks/music-shuffle/` (Web-App wird vom Container ausgeliefert; bis 18.12.2026 mit Port `:8443`) |
| Sync-API | `https://shuffle.jem.rocks/api/…` — gleicher Container, gleiche Adresse wie die App |
| Update | `sh /volume1/docker/music-shuffle/deploy/update.sh` (Aufgabenplaner, siehe unten) |

**Ein Container für alles:** Web-App (`/music-shuffle/`) und Sync-Server (`/api/…`) laufen zusammen. Ein Neubau aktualisiert beide — du musst nichts mehr in die Web Station hochladen.

### Laufzeitdaten: Ordner `data/`

Alles, was die Installation ausmacht, liegt in `/volume1/docker/music-shuffle/data/`. Der Ordner wird als Volume eingebunden, steht in `.gitignore` und wird bei Updates **nie** angefasst.

| Datei | Inhalt |
|---|---|
| `lists.json` | Deine Listen (Künstler, Alben, Genres, Filter, verknüpfte Playlist) |
| `stats.json` | Statistik (gespielte Titel, Shuffles) |
| `blacklist.json` | Blacklist |
| `track-history.json` | Gesperrte Titel pro Künstler („Keine Track-Wiederholungen“) |
| `cache.json`, `tracks.json` | Album-Listen (nach 7 Tagen aufgefrischt) und Songlisten der Alben (nach 21 Tagen) — höchstens 30 Tage gespeichert (Spotify Developer Terms). Cache, darf gelöscht werden — dann muss die App aber alles neu bei Spotify holen (Kontingent!) |
| `playlist-schedule.json` | Wochenmix pro Liste (Wochentag, Uhrzeit, Option) — v2.0.0 |
| `remote-plays.json` | Unterwegs gehörte Songs aus den Playlists für unterwegs, bis die App sie übernimmt — v2.0.0 |
| `festivals.json` | Line-ups der Festival-Listen (Wacken: einmal am Tag von wacken.com, nur wenn eine Liste es nutzt) — v2.3.0 |
| `config.js` | Konfiguration der App: Spotify Client ID, Redirect-URI, Sync-Adresse |
| `.env` | `ALLOWED_USERS`, `ALLOWED_ORIGINS` (wer den Sync-Server nutzen darf). Notschalter `CSP_REPORT_ONLY=1`: strenge CSP nur melden statt blockieren (falls eine Spotify-Änderung etwas sperrt; danach Container neu starten). **Pflicht seit v2.1.1:** ohne `ALLOWED_USERS` ist die Sync-API gesperrt (Log: „ALLOWED_USERS nicht gesetzt“) |
| `spotify-grant.json` | Seit v1.9.0, nur nach „Server verbinden“: eigener Spotify-Zugang des Servers (Refresh-Token; Playlists, seit v2.0.0 auch Cover und „Zuletzt gehört“), Rechte `600`. **Vertraulich** — nicht weitergeben; Löschen = Server getrennt |
| `playlist-job.json` | Seit v1.9.0: Stand der laufenden/letzten „Playlist für unterwegs“ (inkl. Zwischenstand für die Fortsetzung nach einem Neustart), darf gelöscht werden |
| `playlist-memory.json` | Seit v1.12.0: Song-Gedächtnis der „Playlist für unterwegs“ — welche Songs pro Liste schon in einer Playlist waren (kommen nicht wieder) und was in jeder Playlist steckt (fürs Erweitern). Löschen = Gedächtnis aller Listen zurücksetzen (einzeln geht es im Dialog) |

Die Login-Tokens der App liegen nur im Browser. Für die **Playlist für unterwegs auf der NAS** hat der Server seit v1.9.0 einen eigenen Zugang: In der App einmal „Server verbinden“ (Spotify fragt nach der Freigabe für Playlists). Spotify verlangt alle 6 Monate eine neue Freigabe — die App sagt Bescheid. **Ab v2.0.0 einmal „Server neu verbinden“** (Hinweis im Playlist-Dialog): Für eigenes Cover und „Unterwegs gehört“ braucht der Server die Rechte `ugc-image-upload` und `user-read-recently-played`. „Spotify trennen“ im Konto-Dialog löscht alle Daten auf dem Server. Trennen: Datei `data/spotify-grant.json` löschen, oder in Spotify unter *Konto → Apps* den Zugriff entziehen.

---

## Voraussetzungen

- **Container Manager** ist installiert.
- **SSH** ist an: Systemsteuerung → Terminal & SNMP → „SSH-Dienst aktivieren“.
- Anmeldung per SSH, dann root werden (alle Befehle unten als root):

```
sudo -i
```

---

## Umstieg von der bisherigen Installation (einmalig)

Bisher lief die Web-App aus `/volume1/web/music-shuffle/` (Web Station) und der Sync-Server als Container `artist-shuffle-sync` aus `/volume1/docker/artist-shuffle-sync/`.

**1. Alten Container stoppen und entfernen** (die Daten bleiben im Ordner):

```
docker stop artist-shuffle-sync && docker rm artist-shuffle-sync
```

**2. Alten Ordner umbenennen** (bleibt als Sicherung):

```
mv /volume1/docker/artist-shuffle-sync /volume1/docker/artist-shuffle-sync.alt
```

**3. Repo klonen** (ohne Git auf der NAS — über einen Wegwerf-Container):

```
docker run --rm -v /volume1/docker:/git -w /git alpine/git clone https://github.com/C129H223N3O54/Music-Shuffle.git music-shuffle
```

> Repo **privat**? Dann einen *Fine-grained Token* anlegen (GitHub → Settings → Developer settings → Fine-grained tokens): nur **dieses Repo**, Berechtigung nur **„Contents: Read-only“**. Klonen mit `https://<TOKEN>@github.com/C129H223N3O54/Music-Shuffle.git`. Der Token steht danach in `.git/config` auf der NAS.

**4. Laufzeitdaten zurückkopieren:**

```
mkdir -p /volume1/docker/music-shuffle/data && cp -a /volume1/docker/artist-shuffle-sync.alt/data/. /volume1/docker/music-shuffle/data/
```

**5. Konfiguration der App übernehmen** (`config.js` aus dem bisherigen Web-Ordner) und die Sync-Adresse auf die App-Adresse umstellen — der Container beantwortet `/api/` selbst, eine eigene Sync-Subdomain ist nicht mehr nötig:

```
cp /volume1/web/music-shuffle/config.js /volume1/docker/music-shuffle/data/config.js
```

```
sed -i "s#https://sync.jem.rocks:9443#https://shuffle.jem.rocks#" /volume1/docker/music-shuffle/data/config.js && grep syncUrl /volume1/docker/music-shuffle/data/config.js
```

Erwartet: `syncUrl: 'https://shuffle.jem.rocks'`

**6. Zugriff auf den Sync-Server festlegen:**

```
printf 'ALLOWED_USERS=kampfmade\nALLOWED_ORIGINS=https://shuffle.jem.rocks\n' > /volume1/docker/music-shuffle/data/.env
```

**7. Erster Start** (baut den Container, auch ohne neuen Commit):

```
sh /volume1/docker/music-shuffle/deploy/update.sh --force
```

Am Ende muss `Health-Check OK: {"status":"ok","version":"…","auth":"on"}` stehen.

**8. Prüfen, ob die App ausgeliefert wird:**

```
curl -sI http://127.0.0.1:3001/music-shuffle/ | head -1
```

Erwartet: `HTTP/1.1 200 OK`.

**9. Reverse-Proxy für die App umstellen** (DSM-Oberfläche):

1. Läuft `shuffle.jem.rocks:8443` bisher über ein **Web-Station-Portal**: Web Station → Web-Portal → das Portal für Music Shuffle löschen (sonst ist Host + Port doppelt belegt).
2. Systemsteuerung → Anmeldeportal → Erweitert → **Reverse Proxy** → Erstellen:
   - Name: `Music Shuffle`
   - Quelle: Protokoll `HTTPS`, Hostname `shuffle.jem.rocks`, Port `443`
   - Ziel: Protokoll `HTTP`, Hostname `localhost`, Port `3001`
3. Systemsteuerung → Sicherheit → Zertifikat → **Einstellungen**: dem neuen Eintrag `shuffle.jem.rocks` das passende Zertifikat zuweisen.
4. Einen alten Eintrag für eine eigene Sync-Adresse (z.B. `sync.jem.rocks:9443`) löschen — erst **nachdem** `syncUrl` in `data/config.js` auf die App-Adresse zeigt (Schritt 5).

Redirect-URI im Spotify-Dashboard: `https://shuffle.jem.rocks/music-shuffle/` (siehe „Adresse der App ändern“).

**10. Im Browser testen** (Strg+F5, Sync-Symbol muss grün sein), dann den alten Web-Ordner wegräumen:

```
mv /volume1/web/music-shuffle /volume1/web/music-shuffle.alt
```

**11. Automatische Updates einrichten** (nächster Abschnitt).

Läuft alles eine Woche sauber, können `/volume1/docker/artist-shuffle-sync.alt` und `/volume1/web/music-shuffle.alt` gelöscht werden.

---

## Adresse der App ändern

Beispiel 19.12.2026: `https://shuffle.jem.rocks:8443` → `https://shuffle.jem.rocks`.

1. **Reverse Proxy** (DSM): neue Quelle → `localhost:3001`, Zertifikat zuweisen.
2. **Spotify Developer Dashboard** → App → Settings → **Redirect URIs**: neue Adresse `https://…/music-shuffle/` hinzufügen (die alte stehen lassen, solange beide genutzt werden). Ohne diesen Eintrag scheitert der Login mit „INVALID_CLIENT: Invalid redirect URI“.
3. **`data/config.js`**: `redirectUri` und `syncUrl` auf die neue Adresse. Wird ohne Neustart gelesen.
4. **`data/.env`**: `ALLOWED_ORIGINS` auf die neue Adresse (für eine Übergangszeit beide, kommagetrennt). Wird nur beim Erzeugen des Containers gelesen → `sh /volume1/docker/music-shuffle/deploy/update.sh --force`
5. **Geräte:** Die App unter der neuen Adresse einmal neu anmelden; installierte PWA (Handy/Tablet) neu hinzufügen — Speicher und Anmeldung hängen an der Adresse. Listen, Statistik usw. kommen vom Server, der Server-Zugang („Server verbinden“) bleibt gültig.

## Automatische Updates (Aufgabenplaner)

Systemsteuerung → **Aufgabenplaner** → Erstellen → Geplante Aufgabe → **Benutzerdefiniertes Script**

| Reiter | Einstellung |
|---|---|
| Allgemein | Aufgabe: `Music Shuffle Update`, Benutzer: **`root`** |
| Zeitplan | Täglich, Wiederholung z.B. alle 15 Minuten (oder 1× nachts) |
| Aufgabeneinstellungen | Benutzerdefiniertes Script (eine Zeile): |

```
sh /volume1/docker/music-shuffle/deploy/update.sh >> /volume1/docker/music-shuffle/update.log 2>&1
```

Optional: „Ausführungsdetails per E-Mail senden“ → „nur wenn das Script abnormal beendet wird“.

Ohne neuen Commit schreibt das Skript nur **eine** Zeile ins Log und fasst Docker nicht an. Mit neuem Commit:

```
[2026-11-08 16:30:01] === Music Shuffle Update — /volume1/docker/music-shuffle (git: alpine/git (Docker), Branch: main) ===
[2026-11-08 16:30:01] Update: eb48fdf → 1a2b3c4 v1.7.0 — Deployment per git pull
[2026-11-08 16:30:02] Baue und starte Container (docker compose -p music-shuffle up -d --build) …
[2026-11-08 16:30:41] Räume alte Images auf …
[2026-11-08 16:30:43] Health-Check OK: {"status":"ok","version":"1.7.0","auth":"on"}
[2026-11-08 16:30:43] === Fertig: 1a2b3c4 v1.7.0 — Deployment per git pull ===
```

Im Browser erscheint danach neben der Versionsnummer **„v1.7.0 laden ↻“** — ein Klick lädt die neue Version.

---

## Manuell

| Was | Befehl |
|---|---|
| Update jetzt holen | `sh /volume1/docker/music-shuffle/deploy/update.sh` |
| Neu bauen ohne neuen Commit | `sh /volume1/docker/music-shuffle/deploy/update.sh --force` |
| Läuft der Container? | `docker ps --filter name=music-shuffle` |
| Server-Log | `docker logs --tail 50 music-shuffle` |
| Update-Log | `tail -n 30 /volume1/docker/music-shuffle/update.log` |
| Health | `curl -s http://127.0.0.1:3001/api/health` |

### Ältere Version zurückholen

Aufgabe „Music Shuffle Update“ vorher **deaktivieren** (sonst zieht sie wieder die neueste Version), dann auf ein Release zurück und neu bauen — z.B. `v1.7.0` (frühere Stände haben noch kein Container-Setup):

```
docker run --rm -v /volume1/docker/music-shuffle:/git -w /git alpine/git -c safe.directory='*' checkout v1.7.0 && cd /volume1/docker/music-shuffle && docker compose -p music-shuffle up -d --build
```

Zurück auf den aktuellen Stand:

```
docker run --rm -v /volume1/docker/music-shuffle:/git -w /git alpine/git -c safe.directory='*' checkout main && sh /volume1/docker/music-shuffle/deploy/update.sh --force
```

---

## Fehlerbilder

| Meldung / Symptom | Ursache | Lösung |
|---|---|---|
| `Authentication failed` / `could not read Username` | Repo ist privat (oder Token abgelaufen) | Fine-grained Token (nur dieses Repo, „Contents: Read-only“) anlegen und eintragen: `docker run --rm -v /volume1/docker/music-shuffle:/git -w /git alpine/git -c safe.directory='*' remote set-url origin https://<TOKEN>@github.com/C129H223N3O54/Music-Shuffle.git` |
| `Not possible to fast-forward, aborting` | Auf der NAS wurde im Repo etwas geändert | Lokale Änderungen verwerfen (`data/` bleibt unberührt): `docker run --rm -v /volume1/docker/music-shuffle:/git -w /git alpine/git -c safe.directory='*' fetch origin && docker run --rm -v /volume1/docker/music-shuffle:/git -w /git alpine/git -c safe.directory='*' reset --hard origin/main` — danach `update.sh --force` |
| `detected dubious ownership` | git ohne `safe.directory` aufgerufen | Bei eigenen git-Befehlen immer `-c safe.directory='*'` mitgeben (das Skript macht das selbst) |
| `Bind mount failed: … /data does not exist` | `data/` fehlt (Synology legt Bind-Mount-Ordner nicht selbst an) | Immer über `update.sh` starten (legt `data/` an) oder `mkdir -p /volume1/docker/music-shuffle/data` |
| `env file …/data/.env not found` | `.env` fehlt | `update.sh` legt sie aus `deploy/env.example` an, oder Schritt 6 oben |
| `port is already allocated` / `Bind for 127.0.0.1:3001 failed` | Alter Container `artist-shuffle-sync` läuft noch | `docker ps` → `docker stop artist-shuffle-sync && docker rm artist-shuffle-sync` |
| `Permission denied` beim Speichern (Server-Log) | `data/` gehört nicht User 1000 | `chown -R 1000:1000 /volume1/docker/music-shuffle/data` (macht `update.sh` bei jedem Lauf) |
| Mail „Container music-shuffle-git … wurde unerwartet beendet“ | Wegwerf-Container von `update.sh` für git (die NAS hat kein git); beendet sich nach jedem Schritt | Normal, nichts tun. Vor dem Umbau hießen diese Container zufällig (z.B. `inspiring_meninsky`) |
| `$'\r': command not found` / `bad interpreter` | Skript mit Windows-Zeilenenden | Kommt durch `.gitattributes` nicht mehr vor; Notlösung: `sed -i 's/\r$//' /volume1/docker/music-shuffle/deploy/update.sh` |
| 502 Bad Gateway | Container läuft nicht oder Reverse-Proxy-Ziel falsch | `docker ps --filter name=music-shuffle`, `docker logs music-shuffle`; Ziel muss `http://localhost:3001` sein |
| Falsches Zertifikat / Browser-Warnung | Neuem Reverse-Proxy-Eintrag kein Zertifikat zugewiesen | Systemsteuerung → Sicherheit → Zertifikat → Einstellungen |
| Browser zeigt alte Version | Seite/Service Worker noch aus dem Speicher | Auf **„vX laden ↻“** neben der Versionsnummer klicken, sonst Strg+F5. Installierte App: einmal schließen und neu öffnen |
| App fragt nach Client ID | `data/config.js` fehlt | Schritt 5 oben (Vorlage: `config.example.js`) |
| Health-Check schlägt fehl | Container startet nicht | `docker logs --tail 50 music-shuffle` |
| „Update läuft bereits“ | Zwei Läufe gleichzeitig, oder ein abgebrochener Lauf | Wartet von selbst; eine verwaiste Sperre wird nach 60 min entfernt (`rmdir /volume1/docker/music-shuffle/.update.lock`) |
| Playlist für unterwegs: „Server-Zugang abgelaufen“ | Spotify-Freigabe des Servers älter als 6 Monate oder in Spotify entzogen | In der App im Playlist-Dialog „Server verbinden“ |
| Playlist für unterwegs wartet lange („Spotify-Kontingent aufgebraucht … weiter …“ / „Spotify sperrt gerade …“) | Spotify-Kontingent (seit Juli 2026, pro Developer-Account und Gruppe von Endpunkten, Sperre bis ~24 h) bzw. Rate-Limit. Andere Gruppen (z. B. Abspielen) laufen weiter | Nichts tun — der Server kennt das Ende, fragt Spotify bis dahin nicht und macht danach allein weiter, auch nach einem Update/Neustart. Das Log nennt, nach wie vielen Anfragen es passiert ist: `docker logs music-shuffle 2>&1 \| grep -vE "\] (GET\|POST\|PUT\|DELETE) /" \| tail -30`. Passiert es oft: Job langsamer stellen, z. B. `JOB_MIN_INTERVAL_MS=8000` in `data/.env` (Standard 4000), dann Container neu starten. Weitere Spotify-Apps im selben Developer-Account (z. B. Home Assistant) zehren am selben Kontingent |

---

## Für Entwicklung und Releases

- Release = Commit auf `main` (Checkliste in `CLAUDE.md`). Die NAS holt ihn beim nächsten Lauf des Aufgabenplaners.
- Die Version, die der Server meldet (`/api/health` → `version`), ist `APP_VERSION` aus `js/core.js`.
- Tests: `node tests/run-all.js` (u.a. `tests/deploy.test.js` für `update.sh` mit Test-Remote und Docker-Stub).
