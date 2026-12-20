# 🎲 Music Shuffle

> Shuffle durch deine liebsten Spotify-Artists und Genres — kein Algorithmus, nur deine Auswahl.

[![Version](https://img.shields.io/badge/version-2.3.0-blue.svg)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
![Vanilla JS](https://img.shields.io/badge/Gebaut%20mit-Vanilla%20JS-yellow)
![Spotify API](https://img.shields.io/badge/Spotify-Web%20API%20%2B%20SDK-1DB954)
![PWA](https://img.shields.io/badge/PWA-Ready-blue)

---

> 📋 Versionshistorie: [CHANGELOG.md](CHANGELOG.md)

## 📸 Screenshot

![Music Shuffle](screenshot.png)

---

## ✨ Features

### 🎵 Wiedergabe
- **Shuffle durch die gesamte Diskografie** — zufällige Tracks aus allen Alben, nicht nur Top 10
- **Smart Shuffle** — Artists die lange nicht gespielt wurden kommen öfter dran
- **Favoriten-Artists** — ⭐ Artists anpinnen für 3× höhere Wahrscheinlichkeit
- **Queue** mit 2 vorgeladenen nächsten Songs
- **Verlauf** — letzte 20 Tracks, anklickbar zum Erneut-Abspielen oder direkt zur Blacklist hinzufügen
- **Album-Blacklist** — ganzes Album des aktuellen Songs auf einmal sperren via Player-Button
- **Crossfade** — sanftes Ausblenden vor Track-Ende
- **Auto-Skip** — Tracks unter 60 Sekunden automatisch überspringen
- **Wiederholen-Modus**
- **Mediatasten-Unterstützung** — Tastatur Play/Pause/Weiter/Zurück funktionieren nativ
- **Round-Robin Modus** — reihum je ein Song pro Artist, zufällig gemischt
- **Letzter Track Restore** — letzter gespielter Track beim Start angezeigt, Play startet von vorne

### 📋 Listen-Verwaltung
- Mehrere benannte Listen ("Metal Abend", "Gym Rotation", etc.)
- Artist-Suche mit **Multi-Select** — mehrere Artists auf einmal hinzufügen
- **Genre-Listen** — nach Genre shufflen
- **Kombi-Listen** — Artists, Alben und Genres in einer Liste mischen
- Listen **duplizieren** und **zusammenführen**
- **Playlist für unterwegs** — macht aus einer Liste eine Spotify-Playlist mit 250 Songs, fair gemischt wie beim Shuffle (Filter, Blacklist, Artist-Abstand, Song-Sperre); eine Playlist pro Liste, wird beim nächsten Mal überschrieben. Läuft auf Wunsch komplett auf dem Server (App darf zu sein, Spotify-Sperren werden abgewartet, übersteht Neustarts)
- **Festival-Listen** — eine Liste aus einem Festival-Line-up: Wacken Open Air holt der Sync-Server automatisch und prüft täglich auf neue Bands und Absagen (Meldung in der App); jedes andere Festival per eingefügtem Line-up-Text
- **Import / Export** Listen als JSON
- **Geräteübergreifende Synchronisation** über optionalen selbst gehosteten Sync-Server

### 🔍 Filter (pro Liste)
- 🚫 Keine Live-Alben — prüft Album- und Tracknamen
- 🎼 Keine Instrumentals — filtert Tracks mit "instrumental", "karaoke", "backing track" usw. im Namen
- 🎸 Keine Akustik-Versionen — filtert Tracks mit "acoustic", "unplugged", "stripped" usw. im Track- oder Albumnamen
- 🎻 Keine Orchestral-Versionen — filtert Tracks mit "orchestral" im Track- oder Albumnamen
- 🎙️ Keine Kommentar-Tracks — filtert Tracks/Alben mit "commentary" im Namen (z.B. "The Nexus - Commentary")
- 🔁 Artist-Wiederholung — konfigurierbare Mindestanzahl Tracks zwischen Wiederholungen desselben Artists (Standard: 3)
- 📅 Jahres-Range (von / bis)

### 🔎 Discovery
- **"Nur neue Songs"** — bereits gehörte Tracks überspringen

### 📊 Stats & Tracking
- Plays, Hörzeit, Shuffle-Counter
- Top Artists und Top Songs
- Wöchentlicher Sessions-Chart
- **Shuffle-Log** — warum wurde welcher Track gewählt?
- **Artist-Stats** — pro Artist: Plays und Top Songs (Artist-Card anklicken)
- **Geräteübergreifende Stats** — Wiedergabe-Statistiken werden über den Sync-Server geteilt
- **Track-Sperre pro Artist** — jeder Track wird erst wiederholt wenn die gesamte Diskografie gespielt wurde (pro Liste ein-/ausschaltbar)

### 🖥️ UI / UX
- Dark Theme — Sideforge Design System (Ember-Orange / Anvil Warmgrau)
- **Light Mode** — helles Theme, folgt System-Einstellung, manuell überschreibbar
- Dynamischer Album-Cover-Hintergrund mit farblich passendem Schatten
- Vollbild-Modus (`F`-Taste)
- **Desktop-Benachrichtigungen** — Song-Wechsel-Alert wenn Tab im Hintergrund
- **PWA** — installierbar auf Handy und Desktop
- Vollständig responsiv (Mobile + Desktop)
- Tastatur-Shortcuts
- Spotify Connect Geräte-Auswahl (Sonos, Lautsprecher, Handy, etc.)
- Automatische Geräte-Aktualisierung alle 2 Minuten

---

## 🚀 Installation

### Voraussetzungen

- **Spotify Premium** Account (für Web Playback erforderlich)
- Ein moderner Browser (Chrome, Edge, Firefox, Safari)
- Eine kostenlose [Spotify Developer App](https://developer.spotify.com/dashboard)
- Ein Webserver der statische Dateien über **HTTPS** ausliefert

> ⚠️ Spotify OAuth benötigt HTTPS — `http://localhost` ist die einzige Ausnahme für lokale Entwicklung.

---

### Schritt 1 — Spotify Developer App erstellen

1. Gehe zu [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard)
2. Klicke **"Create app"**
3. Name und Beschreibung eingeben
4. **Redirect URI** hinzufügen (z.B. `https://deine-domain.de/` oder `http://localhost:8080/`)
5. **Web API** und **Web Playback SDK** aktivieren
6. **Speichern** und **Client ID** kopieren

---

### Schritt 2 — Dich als Test-User eintragen

Spotify Dashboard → deine App → **Settings** → **User Management** → deine Spotify E-Mail-Adresse eintragen.

> Im Development Mode erforderlich. Spotify erlaubt aktuell bis zu 5 Test-User pro App.

---

### Schritt 3 — Dateien deployen

Repository klonen oder herunterladen:

```bash
git clone https://github.com/yourusername/music-shuffle.git
cd music-shuffle
```

Config-Datei anlegen:

```bash
cp config.example.js config.js
```

`config.js` bearbeiten:

```javascript
window.SPOTIFY_CONFIG = {
    clientId: 'DEINE_CLIENT_ID_HIER',
    redirectUri: 'https://deine-domain.de/',
    syncUrl: null,   // optional — siehe sync-server/SYNC-SERVER.md
    syncStats: true, // optional — false = Stats nur lokal speichern
};
```

Alle Dateien auf deinen Webserver hochladen. Die App ist komplett statisch — kein Build-Schritt nötig.

---

### Schritt 4 — Lokale Entwicklung

```bash
# Python
python3 -m http.server 8080

# Node.js
npx serve . -p 8080

# PHP
php -S localhost:8080
```

`redirectUri: 'http://localhost:8080/'` in `config.js` setzen und `http://localhost:8080/` im Spotify Dashboard eintragen.

[http://localhost:8080](http://localhost:8080) im Browser öffnen.

---

### Schritt 5 — App öffnen und einloggen

1. App-URL im Browser öffnen
2. Client ID eingeben (falls nicht in `config.js` gesetzt)
3. **"Mit Spotify einloggen"** klicken
4. App autorisieren
5. Shufflen 🎲

---

## ⌨️ Tastatur-Shortcuts

| Taste | Aktion |
|-------|--------|
| `Space` | Play / Pause |
| `N` | Nächster Track (Shuffle) |
| `P` | Vorheriger Track |
| `F` | Vollbild umschalten |
| `B` | Aktuellen Track zur Blacklist hinzufügen |
| `M` | Stummschalten |
| `↑ / ↓` | Lautstärke ±5% |
| `1–9` | Zu Liste 1–9 wechseln |
| Mediatasten | Play / Pause / Weiter / Zurück |

---

## 🏗️ Tech Stack

| Technologie | Zweck |
|------------|-------|
| HTML + CSS + Vanilla JS | UI & Logik — kein Framework, kein Build-Schritt |
| Spotify Web API | Artist-Suche, Alben, Geräte, Wiedergabe-Steuerung |
| Spotify Web Playback SDK | In-Browser Audio-Wiedergabe |
| OAuth 2.0 PKCE | Sichere Authentifizierung — kein Backend nötig |
| Media Session API | OS-seitige Mediatasten-Unterstützung |
| Web Notifications API | Desktop Song-Benachrichtigungen |
| Service Worker + Manifest | PWA / installierbare App |
| Node.js (optional) | Geräteübergreifender Sync-Server |

---

## 📁 Dateistruktur

```
music-shuffle/
├── index.html              # Haupt-HTML
├── style.css               # Alle Styles
├── app.js                  # Einstieg: Start, Login, Buttons verdrahten
├── js/                     # App-Module (core, sync, player, shuffle, lists, ui, changelog)
├── spotify-api.js          # Spotify API Wrapper + OAuth PKCE Flow
├── i18n.js                 # Mehrsprachigkeit (DE/EN)
├── config.js               # Deine Konfiguration — nicht ins Git!
├── config.example.js       # Konfigurations-Template
├── manifest.json           # PWA Manifest
├── service-worker.js       # PWA Service Worker + Offline-Cache
├── favicon.svg             # SVG Favicon
├── favicon.ico             # ICO Favicon
├── icons/                  # PWA Icons (96–512px, maskable, Apple Touch)
├── sync-server/
│   ├── sync-server.js      # Sync-Server + Auslieferung der Web-App (ein Container)
│   └── SYNC-SERVER.md      # Sync-Server-Referenz
├── Dockerfile              # Image: Web-App + Sync-Server
├── docker-compose.yml      # Compose-Projekt „music-shuffle“, ./data als Volume
├── deploy/
│   ├── update.sh           # git pull + Neubau (Synology-Aufgabenplaner)
│   └── env.example         # Vorlage für data/.env
├── tests/                  # Automatische Tests
├── DEPLOY.md               # Deployment auf der Synology per git pull + Docker
├── CONTRIBUTING.md         # Beitrags-Richtlinien
├── README.md               # Englische Dokumentation
├── README.de.md            # Diese Datei
├── LICENSE                 # MIT
└── .gitignore
```

---

## 🌐 Deployment-Optionen

| Plattform | Hinweise |
|-----------|---------|
| Beliebiger VPS/Server | Dateien ins Web-Root kopieren (Apache, Nginx, Caddy) |
| GitHub Pages | In `gh-pages` Branch pushen — HTTPS inklusive |
| Netlify | Ordner drag & drop — HTTPS inklusive |
| Vercel | `vercel deploy` — HTTPS inklusive |
| Synology NAS (Docker) | Ein Container für Web-App + Sync-Server, Updates per `git pull` — siehe [DEPLOY.md](DEPLOY.md) |

---

## 🔄 Geräteübergreifende Synchronisation (Optional)

Der optionale Sync-Server hält deine Artist-Listen, Wiedergabe-Statistiken und den Album-Cache auf allen Geräten synchron. Ein minimaler Node.js HTTP-Server — keine Datenbank nötig.

Läuft im selben Docker-Container wie die Web-App — siehe [DEPLOY.md](DEPLOY.md) und [sync-server/SYNC-SERVER.md](sync-server/SYNC-SERVER.md).

```
Desktop (PWA)  ←→  Sync-Server  ←→  Mobil (PWA)
```

### Was wird synchronisiert

| Daten | Endpunkt | Hinweis |
|-------|----------|---------|
| Artist-Listen | `/api/lists` | Immer synchronisiert wenn `syncUrl` gesetzt |
| Wiedergabe-Statistiken | `/api/stats` | Synchronisiert wenn `syncUrl` gesetzt; deaktivierbar mit `syncStats: false` |
| Blacklist | `/api/blacklist` | Gesperrte Tracks geräteübergreifend synchronisiert, beim Laden gemergt |
| Track-History | `/api/track-history` | Gespielte Tracks pro Artist geräteübergreifend, beim Laden gemergt |
| Track-Cache | `/api/tracks` | Album-Tracks serverseitig gecacht, nach 30 Tagen aufgefrischt, bleiben bis zum erfolgreichen Neuladen |
| Album-Cache | `/api/cache` | Geteilte Albumlisten pro Künstler, nach 7 Tagen aufgefrischt, bleiben bis zum erfolgreichen Neuladen — verhindert Spotify API Calls beim Start |

### Health Check

```
GET /api/health
```
```json
{ "status": "ok", "lists": 3, "plays": 142, "blacklist": 12, "updatedAt": "2026-04-25T..." }
```

---

## ⚠️ Spotify API Einschränkungen

Music Shuffle zielt auf den **Development Mode** ab — kostenlos, keine Genehmigung nötig, nur für persönliche Nutzung.

| Feature | Status |
|---------|--------|
| Shuffle durch gesamte Diskografie | ✅ Funktioniert |
| Artist-Suche | ✅ Funktioniert |
| Ähnliche Artists | ✅ Funktioniert |
| Web Playback (Premium erforderlich) | ✅ Funktioniert |
| Spotify Connect Geräte | ✅ Funktioniert |
| Audio Features (Energy, BPM) | ❌ Im Dev Mode eingeschränkt |
| User Top Tracks/Artists | ❌ Im Dev Mode eingeschränkt |
| Max. Test-User | ⚠️ 5 User (Dev Mode Limit) |

Extended Quota (zum Entsperren der eingeschränkten APIs) erfordert seit 2025 250.000 monatlich aktive Nutzer und ein eingetragenes Unternehmen — für persönliche Projekte faktisch nicht erhältlich.

---

## 🔒 Datenschutz & Sicherheit

- **Kein externes Backend nötig** — alle Daten im Browser `localStorage` oder deinem eigenen Sync-Server
- **Keine Analytics, kein Tracking, keine Werbung**
- **Kein externer Font-Request** — Verdana System-Schrift, kein Google Fonts
- **OAuth 2.0 PKCE** — sicherster Flow für öffentliche Clients, kein Client Secret nötig
- `config.js` ist in `.gitignore` — deine Client ID wird nie committed
- **Sync-Server mit Anmeldung (v1.6.0)** — `ALLOWED_USERS` auf deine Spotify-User-ID setzen; die App schickt ihr Spotify-Token, der Server prüft es bei Spotify. Kein Extra-Passwort, nichts Geheimes in `config.js`. **Seit v2.1.1 ist die API ohne `ALLOWED_USERS` gesperrt** (fail closed); `ALLOW_OPEN=1` öffnet sie nur für lokale Tests
- **Gehärteter Server (v2.1.1)** — gespeicherte Daten werden auf Form und Obergrenzen geprüft, Listen-IDs können keine Objekt-Prototypen treffen, interne Fehler bleiben im Log, Login-Prüfungen pro Absender begrenzt (hinter dem Reverse Proxy: letzter `X-Forwarded-For`-Eintrag), CSP-/HSTS-/Permissions-Policy-Header, Container schreibgeschützt ohne Capabilities. Keine Server-Abhängigkeiten (nur Node-Standardbibliothek)
- **Sicherheitslücke melden** — siehe [SECURITY.md](SECURITY.md)
- **Content-Security-Policy** — nur eigene Skripte und das Spotify-SDK laufen; eingeschleuste Inline-Skripte werden blockiert
- Alle Listen-Daten (Sync, Import, Speicher) werden geprüft; Bild-URLs und IDs werden vor der Anzeige abgesichert

---

## 📜 Spotify-Entwicklerbedingungen — vor dem Betreiben lesen

Music Shuffle steht **in keiner Verbindung zu Spotify und wird von Spotify weder unterstützt noch gesponsert**. Spotify ist eine Marke der Spotify AB.

Music Shuffle ist zum **Selbstbetreiben** gedacht: Wer eine Instanz betreibt, ist im Sinne von Spotify der Entwickler — mit eigener Client-ID aus dem eigenen Spotify-Developer-Konto — und selbst dafür verantwortlich, die [Spotify Developer Terms](https://developer.spotify.com/personal/documentation/terms), die [Developer Policy](https://developer.spotify.com/personal/documentation/policy) und die [Design Guidelines](https://developer.spotify.com/personal/documentation/design) einzuhalten.

- **Nur private, nicht-kommerzielle Nutzung.** Kein Verkauf, keine Bezahlschranke, keine Nutzung im Unternehmen. Eine „Personal“-App darf höchstens 5 Nutzer haben.
- **Spotify Premium** ist zum Abspielen nötig (Web Playback SDK).
- **Instanz mit anderen teilen?** Dann brauchst du eine eigene Datenschutzerklärung (vor der Anmeldung angezeigt) und Nutzungsbedingungen, wie es die Developer Terms (Abschnitt V) verlangen. Die App bringt nur mit, was eine private Einzelnutzer-Instanz braucht.
- **Was der Code schon erledigt (v2.0.0):** Spotify-Inhalte sind mit dem Spotify-Icon gekennzeichnet und zurück zu Spotify verlinkt (Titel, Künstler, Album, Cover, Kacheln, Listen); Cover werden unverändert gezeigt (kein Weichzeichnen, keine Overlays, kein Zuschnitt, keine Animation; Ecken 4/8 px); Explicit-Titel sind markiert; gecachte Album- und Songlisten werden nach 7 bzw. 21 Tagen aufgefrischt und spätestens nach 30 Tagen gelöscht; **Konto → Spotify trennen und Daten löschen** löscht alles auf dem Server und im Browser — den Zugriff zusätzlich unter [spotify.com/account/apps](https://www.spotify.com/account/apps/) entfernen.
- Spotifys Rate-Limits und Kontingente gelten pro Developer-Konto (alle eigenen Client-IDs teilen sie sich).

---

## 🤝 Beitragen

Pull Requests willkommen! Bitte Vanilla JS beibehalten — kein Framework, kein Build-Schritt.

Siehe [CONTRIBUTING.md](CONTRIBUTING.md) für Details.

---

## 📄 Lizenz

MIT — siehe [LICENSE](LICENSE)

---

## Credits

Die Idee, Anforderungen und Richtung für dieses Projekt kamen von **Jan Erik Mueller**.  
Der gesamte Code — jede Zeile HTML, CSS und JavaScript, der Spotify API Wrapper, der OAuth PKCE Flow, das PWA-Setup, der Sync-Server — wurde von **[Claude](https://claude.ai)** geschrieben, einem KI-Assistenten von [Anthropic](https://www.anthropic.com).

Dieses Projekt ist ein Beispiel für Mensch–KI-Zusammenarbeit: ein Mensch mit einer Vision, und eine KI die sie umsetzt.

---

*Gebaut mit ❤️ und der [Spotify Web API](https://developer.spotify.com/documentation/web-api)*
