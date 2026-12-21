/* ═══════════════════════════════════════════════════════
   MUSIC SHUFFLE — js/changelog.js
   In-App-Changelog (reine Daten)
   ═══════════════════════════════════════════════════════ */
'use strict';

// ── CHANGELOG ─────────────────────────────────────────────────────────────────
export const CHANGELOG = [
  {
    version: '2.3.1',
    date: '2026-12-21',
    label: { de: 'Listenwechsel', en: 'Switching lists' },
    fixed: {
      de: ['Nach dem Wechsel zu einer anderen Liste liefen noch die zwei vorgeladenen Songs der vorherigen Liste — jetzt wird die Warteschlange beim Wechsel verworfen, auch wenn sie gerade noch gefüllt wird'],
      en: ['After switching to another list, the two preloaded songs of the previous list still played — the queue is now discarded on a switch, even while it is still being filled'],
    },
  },
  {
    version: '2.3.0',
    date: '2026-12-20',
    label: { de: 'Festival-Listen', en: 'Festival lists' },
    added: {
      de: ['Neue Liste aus einem Festival-Line-up: „Wacken Open Air" holt alle bisher bekannten Bands direkt von wacken.com (mit Spotify-Profil) — der Server schaut einmal am Tag nach neuen Bands und Absagen',
           'Beim Öffnen meldet die App neue und abgesagte Bands; neue tragen zwei Wochen lang „NEU". Selbst entfernte Bands kommen nicht wieder, eigene Artists bleiben',
           'Andere Festivals: Line-up als Text einfügen (Komma, Zeilen, • oder |) — die App sucht jede Band bei Spotify, unsichere Treffer musst du selbst anhaken. Auch für bestehende Listen: Optionen → „Bands aus Text hinzufügen"',
           'Optionen → „Line-up jetzt prüfen" für Festival-Listen; Wochenmix und Playlist für unterwegs bekommen neue Bands automatisch mit'],
      en: ['New list from a festival line-up: "Wacken Open Air" fetches all bands announced so far straight from wacken.com (with Spotify profile) — the server checks once a day for new bands and cancellations',
           'When opening, the app reports new and cancelled bands; new ones show "NEW" for two weeks. Bands you removed stay removed, your own artists stay',
           'Other festivals: paste the line-up as text (commas, lines, • or |) — the app looks up each band on Spotify, uncertain matches are left for you to tick. Also for existing lists: Options → "Add bands from text"',
           'Options → "Check line-up now" for festival lists; weekly mix and on-the-go playlist pick up new bands automatically'],
    },
  },
  {
    version: '2.2.1',
    date: '2026-12-19',
    label: { de: 'Neue Adresse, Update-Skript', en: 'New address, update script' },
    changed: {
      de: ['Die App läuft jetzt unter https://shuffle.jem.rocks/music-shuffle/ (ohne Port). Anleitung zum Wechsel der Adresse in DEPLOY.md',
           'Update-Skript: Der kurzlebige Hilfs-Container für git heißt jetzt „music-shuffle-git“ statt eines Zufallsnamens — Meldungen des Container Managers sind so zuzuordnen'],
      en: ['The app now runs at https://shuffle.jem.rocks/music-shuffle/ (no port). Guide for changing the address in DEPLOY.md',
           'Update script: the short-lived git helper container is now called "music-shuffle-git" instead of a random name — Container Manager notifications can be told apart'],
    },
  },
  {
    version: '2.2.0',
    date: '2026-12-18',
    label: { de: 'Wartbarkeit 4/4: ES-Module', en: 'Maintainability 4/4: ES modules' },
    changed: {
      de: ['Interner Umbau ohne sichtbare Änderung: Alle App-Dateien sind jetzt ES-Module. Jede Datei sagt ausdrücklich, was sie von anderen braucht und was sie anbietet — 100 vorher globale Namen sind jetzt privat',
           'Eine nicht mehr benutzte Hilfsfunktion entfernt (die automatische Prüfung findet so etwas jetzt)'],
      en: ['Internal rework without visible change: all app files are now ES modules. Each file states explicitly what it needs from others and what it offers — 100 formerly global names are now private',
           'Removed an unused helper function (the automatic checks now find such things)'],
    },
  },
  {
    version: '2.1.6',
    date: '2026-12-18',
    label: { de: 'Wartbarkeit 3/4: Server aufgeteilt', en: 'Maintainability 3/4: Server split' },
    changed: {
      de: ['Interner Umbau ohne sichtbare Änderung: Der Sync-Server ist in kleine, klar abgegrenzte Module aufgeteilt (vorher eine Datei mit 730 Zeilen)',
           'Bei jeder Änderung wird jetzt auch das Docker-Image gebaut und wie auf der NAS gestartet und geprüft — ein kaputtes Update fällt auf, bevor es die NAS erreicht'],
      en: ['Internal rework without visible change: the sync server is split into small, clearly separated modules (before: one file with 730 lines)',
           'Every change now also builds the Docker image, starts it like on the NAS and checks it — a broken update shows up before it reaches the NAS'],
    },
  },
  {
    version: '2.1.5',
    date: '2026-12-18',
    label: { de: 'Wartbarkeit 2/4: Logik und Oberfläche getrennt', en: 'Maintainability 2/4: Logic and UI split' },
    changed: {
      de: ['Interner Umbau ohne sichtbare Änderung: Die Logik, die auch der Server für die Playlist für unterwegs nutzt, ist jetzt sauber von der Bedienoberfläche getrennt (neue Dateien queue.js und playlist-ui.js). Eine automatische Prüfung hält das künftig so'],
      en: ['Internal rework without visible change: the logic the server also uses for the playlist to go is now cleanly separated from the user interface (new files queue.js and playlist-ui.js). An automatic check keeps it that way'],
    },
  },
  {
    version: '2.1.4',
    date: '2026-12-18',
    label: { de: 'Wartbarkeit 1/4: Prüfungen', en: 'Maintainability 1/4: Checks' },
    changed: {
      de: ['Automatische Code-Prüfung (Linter) findet Tippfehler in Namen, toten Code und typische Fehler, bevor sie in der App auffallen — sieben Kleinigkeiten bereinigt',
           'Alle Tests laufen jetzt bei jeder Änderung automatisch auf GitHub; übernommen wird nur, was grün ist'],
      en: ['Automatic code checks (linter) catch misspelled names, dead code and common mistakes before they show up in the app — seven small issues cleaned up',
           'All tests now run automatically on GitHub for every change; only green changes get merged'],
    },
  },
  {
    version: '2.1.3',
    date: '2026-12-18',
    label: { de: 'Strenge CSP aktiv', en: 'Strict CSP enforced' },
    changed: {
      de: ['Die strengere Content-Security-Policy ist jetzt aktiv: keine Inline-Styles, Verbindungen nur zu Spotify und zum Sync-Server, Einbetten in fremde Seiten verboten. Im Probelauf gab es keinen einzigen Verstoß',
           'Notschalter für Selbsthoster: CSP_REPORT_ONLY=1 in data/.env meldet nur statt zu blockieren'],
      en: ['The stricter Content Security Policy is now enforced: no inline styles, connections only to Spotify and the sync server, no embedding in other sites. The trial showed zero violations',
           'Kill switch for self-hosters: CSP_REPORT_ONLY=1 in data/.env only reports instead of blocking'],
    },
  },
  {
    version: '2.1.2',
    date: '2026-12-17',
    label: { de: 'Strengere CSP (Probelauf)', en: 'Stricter CSP (trial)' },
    changed: {
      de: ['Alle Inline-Styles in CSS-Klassen umgezogen — sieht genauso aus wie vorher, ermöglicht aber eine strengere Content-Security-Policy',
           'Strengere CSP im Probelauf: keine Inline-Styles, Verbindungen nur zu Spotify und zum Sync-Server. Verstöße erscheinen nur in der Browser-Konsole, blockiert wird noch nichts',
           'Release-Workflow nutzt eine fest gepinnte GitHub Action'],
      en: ['All inline styles moved to CSS classes — looks exactly the same, but allows a stricter Content Security Policy',
           'Stricter CSP as a trial: no inline styles, connections only to Spotify and the sync server. Violations only show up in the browser console, nothing is blocked yet',
           'Release workflow uses a pinned GitHub Action'],
    },
  },
  {
    version: '2.1.1',
    date: '2026-12-17',
    label: { de: 'Sicherheits-Härtung', en: 'Security Hardening' },
    changed: {
      de: ['Sync-Server ohne ALLOWED_USERS ist jetzt gesperrt statt offen (fail closed)',
           'Gespeicherte Daten werden auf Form und Obergrenzen geprüft; Listen-IDs ohne Sonderzeichen',
           'Interne Fehlermeldungen bleiben im Server-Log',
           'Login-Prüfung pro Absender begrenzt — ein Fremder kann dich nicht mehr aussperren',
           'Zusätzliche Sicherheits-Header (CSP, HSTS, Permissions-Policy), Container schreibgeschützt ohne Linux-Rechte'],
      en: ['Sync server without ALLOWED_USERS is now locked instead of open (fail closed)',
           'Stored data is checked for shape and limits; list IDs without special characters',
           'Internal error messages stay in the server log',
           'Login checks limited per client — a stranger can no longer lock you out',
           'Additional security headers (CSP, HSTS, Permissions-Policy), container read-only without Linux capabilities'],
    },
  },
  {
    version: '2.1.0',
    date: '2026-12-17',
    label: { de: 'Intro-Filter', en: 'Intro Filter' },
    added: {
      de: ['Filter „Keine Intros“ (pro Liste) — blendet Tracks mit „Intro“ im Titel aus, z.B. „Intro“, „Intro - Der Anfang“ oder „Nachtflug (Intro)“. „Introduction“ bleibt. Gilt für Shuffle, Queue und die Playlist für unterwegs'],
      en: ['"No intros" filter (per list) — hides tracks with "Intro" in the title, e.g. "Intro", "Intro - The Beginning" or "Night Flight (Intro)". "Introduction" stays. Applies to shuffle, queue and the playlist to go'],
    },
  },
  {
    version: '2.0.1',
    date: '2026-12-15',
    label: { de: 'Umbenannte Playlist bleibt', en: 'Renamed Playlist Stays' },
    changed: {
      de: ['Playlist für unterwegs in Spotify umbenannt (Name beginnt nicht mehr mit „Music Shuffle – “)? Dann gehört sie dir: Music Shuffle fasst sie nicht mehr an — weder Songs noch Name — und legt beim nächsten Mal eine neue an. Gilt auch für Erweitern, Rollierend und den Wochenmix'],
      en: ['Renamed the playlist to go in Spotify (name no longer starts with "Music Shuffle – ")? Then it is yours: Music Shuffle no longer touches it — neither songs nor name — and creates a new one next time. Also applies to extend, rolling and the weekly mix'],
    },
  },
  {
    version: '2.0.0',
    date: '2026-12-15',
    label: { de: 'Playlist für unterwegs 2.0 & Spotify-Regeln', en: 'Playlist to Go 2.0 & Spotify Rules' },
    added: {
      de: ['Song-Gedächtnis: Die Playlist für unterwegs merkt sich pro Liste, welche Songs schon in einer ihrer Playlists waren — die nächste bringt nur neue (auch keine anderen Versionen). Künstler ohne neue Songs fallen raus, die Playlist wird mit den anderen gefüllt; „Gedächtnis zurücksetzen“ lässt sie wieder zu',
           'Neue Optionen bei verknüpfter Playlist: „Bestehende erweitern“ (neue Songs anhängen) und „Rollierend auffrischen“ (tauscht 25/50/100 Songs — zuerst die unterwegs gehörten, dann die ältesten; die Playlist behält ihre Größe)',
           'Wochenmix: Der Server frischt die Playlist jede Woche automatisch auf — Wochentag und Uhrzeit wählbar, auch wenn die App zu ist',
           'Unterwegs gehört: Was du in den Playlists für unterwegs hörst, landet in Statistik und Song-Sperre',
           'Größe wählbar (100/250/500 Songs) und „Nur Neues“: nur Alben der letzten 3/6/12 Monate',
           'Der Dialog schätzt, wie viele neue Songs die Liste noch hat',
           'Eigenes Cover für die Playlist im Music-Shuffle-Stil',
           'Konto-Dialog mit „Spotify trennen“: löscht alle Daten auf dem Server und im Browser'],
      en: ['Song memory: playlist to go remembers per list which songs were already in one of its playlists — the next one only brings new ones (no other versions either). Artists without new songs drop out, the playlist is filled with the others; "Reset memory" lets them back in',
           'New options for a linked playlist: "Extend existing" (append new songs) and "Refresh rolling" (swaps 25/50/100 songs — first those played on the go, then the oldest; the playlist keeps its size)',
           'Weekly mix: the server refreshes the playlist automatically every week — weekday and hour selectable, even with the app closed',
           'Played on the go: what you play from the playlists to go ends up in stats and the song lock',
           'Selectable size (100/250/500 songs) and "Only new": albums of the last 3/6/12 months only',
           'The dialog estimates how many new songs the list has left',
           'Custom cover for the playlist in Music Shuffle style',
           'Account dialog with "Disconnect Spotify": deletes all data on the server and in the browser'],
    },
    changed: {
      de: ['Spotify-Regeln (Developer Terms, Design Guidelines): Spotify-Daten werden höchstens 30 Tage zwischengespeichert, Cover nicht mehr weichgezeichnet oder überdeckt (Hintergrund jetzt aus der Coverfarbe, Kachel-Aktionen unter dem Cover), Spotify-Logo bei der Kennzeichnung, Hinweis bei Explicit-Songs',
           'Bedienung mit Tastatur und Screenreader: Dialoge halten den Fokus, Symbol-Buttons haben Beschriftungen, „Bewegung reduzieren“ wird beachtet',
           'Nach dem Update einmal „Server neu verbinden“ im Playlist-Dialog — für Cover und „Unterwegs gehört“ braucht der Server neue Rechte'],
      en: ['Spotify rules (Developer Terms, Design Guidelines): Spotify data is cached for at most 30 days, covers are no longer blurred or overlaid (background now from the cover colour, tile actions below the cover), Spotify logo on the attribution, explicit badge',
           'Keyboard and screen reader use: dialogs keep focus, icon buttons are labelled, "reduce motion" is respected',
           'After the update, "Reconnect server" once in the playlist dialog — the server needs new permissions for the cover and "played on the go"'],
    },
  },
  {
    version: '1.11.0',
    date: '2026-12-11',
    label: { de: 'Playlist aktualisieren oder neu', en: 'Update or New Playlist' },
    fixed: {
      de: ['Bei aufgebrauchtem Spotify-Kontingent spielte Shuffle oft nur einen Song und die Queue lief leer. Jetzt nimmt Shuffle während der Sperre nur Künstler aus dem Cache, und der Cache bleibt erhalten, bis er erfolgreich neu geladen ist',
           'Albumlisten werden nur noch alle 7 Tage statt täglich neu geladen — schont das Spotify-Kontingent (neue Alben erscheinen dafür bis zu eine Woche später)'],
      en: ['With the Spotify quota used up, shuffle often played just one song and the queue ran empty. Now shuffle only picks cached artists during the block, and the cache is kept until it is successfully reloaded',
           'Album lists are reloaded every 7 days instead of daily — saves Spotify quota (new albums show up up to a week later)'],
    },
    added: {
      de: ['Playlist für unterwegs: Ist schon eine Playlist verknüpft, fragt der Dialog „Bestehende aktualisieren“ oder „Neue erstellen“. Neu heißt: Die bisherige bleibt unverändert in Spotify, aktualisiert wird künftig die neue — sie wird hochgezählt, z. B. „Music Shuffle – Metal (2)“'],
      en: ['Playlist to go: if a playlist is already linked, the dialog asks "Update existing" or "Create new". New means: the previous one stays unchanged in Spotify, future updates go to the new one — it is numbered, e.g. "Music Shuffle – Metal (2)"'],
    },
  },
  {
    version: '1.10.0',
    date: '2026-12-10',
    label: { de: 'Spotify-Links & Kontingent', en: 'Spotify Links & Quota' },
    added: {
      de: ['Links zu Spotify: Titel, Künstler, Album und Cover öffnen Spotify; Kacheln, Suche, Queue, Verlauf, Log und Statistik haben einen kleinen „Auf Spotify öffnen“-Link — verlangt Spotifys Developer Policy ab Januar 2027',
           'Spotify-Kontingent aufgebraucht? Die App erkennt das jetzt, pausiert nur das Betroffene (z. B. Alben laden) statt alles, fragt erst nach 30 Min. wieder und sagt, wann — Abspielen geht weiter'],
      en: ['Links to Spotify: title, artist, album and cover open Spotify; tiles, search, queue, history, log and stats have a small "Open on Spotify" link — required by Spotify\'s Developer Policy from January 2027',
           'Spotify quota used up? The app now detects it, pauses only what is affected (e.g. loading albums) instead of everything, asks again after 30 min and says when — playback keeps working'],
    },
    changed: {
      de: ['Playlist für unterwegs auf dem Server schont das Kontingent: eine Anfrage alle 4 s statt 1,5 s, Anfragen werden gezählt und im Log genannt'],
      en: ['Playlist to go on the server saves quota: one request every 4 s instead of 1.5 s, requests are counted and logged'],
    },
  },
  {
    version: '1.9.2',
    date: '2026-12-08',
    label: { de: 'Server-Sperre bleibt auf dem Server', en: 'Server Block Stays on the Server' },
    fixed: {
      de: ['Während Spotify den Server-Zugang (Playlist für unterwegs) gesperrt hatte, ging in der App nichts mehr: „Kein Gerät aktiv“ und „Sync-Server nicht erreichbar“. Spotify sperrt aber nur den Server-Zugang, nicht die App — die App übernimmt die Sperre nicht mehr und die Login-Prüfung läuft normal weiter',
           'Bei längerer Spotify-Pause sagt die Meldung jetzt, wann der nächste Versuch kommt'],
      en: ['While Spotify had blocked the server access (playlist to go), the app stopped working: "No active device" and "Sync server unreachable". Spotify only blocks the server access, not the app — the app no longer adopts the block and login verification keeps working',
           'During a longer Spotify pause the message now says when the next attempt comes'],
    },
  },
  {
    version: '1.9.1',
    date: '2026-12-07',
    label: { de: 'Wartezeit mit Datum', en: 'Wait Time with Date' },
    changed: {
      de: ['Spotify-Sperre: Der Server kennt das genaue Ende und meldet es der App. Bis dahin fragt weder App noch Server bei Spotify nach — beim Abspielen steht da, bis wann gesperrt ist, z. B. „wieder frei morgen um 20:27 Uhr (in 21 Std. 43 Min.)", danach geht es von selbst weiter'],
      en: ['Spotify block: the server knows the exact end and tells the app. Until then neither app nor server asks Spotify — pressing play says until when, e.g. "free again tomorrow at 20:27 (in 21 h 43 min)", then it continues on its own'],
    },
    fixed: {
      de: ['Playlist für unterwegs: Die Spotify-Sperre zeigte nur die Uhrzeit — bei einer 24-h-Sperre sah „weiter um 20:27 Uhr" aus wie vergangen. Jetzt mit Tag und Restzeit, z. B. „morgen um 20:27 Uhr (in 21 Std. 43 Min.)"',
           'Während einer Spotify-Sperre kam beim Abspielen „Kein passender Track gefunden" — jetzt die Sperr-Meldung'],
      en: ['Playlist to go: the Spotify block only showed the time — with a 24 h block "continues at 20:27" looked like the past. Now with day and remaining time, e.g. "tomorrow at 20:27 (in 21 h 43 min)"',
           'During a Spotify block, play said "No matching track found" — now it shows the block message'],
    },
  },
  {
    version: '1.9.0',
    date: '2026-12-07',
    label: { de: 'Playlist auf dem Server', en: 'Playlist on the Server' },
    added: {
      de: [
        'Playlist für unterwegs läuft jetzt auf deiner NAS: einmal „Server verbinden", dann darf die App zu sein — der Server sammelt die Songs allein und legt die Playlist an',
        'Spotify-Sperren (429) wartet der Server exakt ab, auch wenn sie Stunden dauern; die App zeigt, wann es weitergeht („weiter um 15:43 Uhr")',
        'Neustart oder Update der NAS mitten in der Erstellung: Der Server macht an derselben Stelle weiter',
        'Beim Öffnen der App zeigt der Chip unten rechts, ob gerade eine Playlist auf dem Server entsteht oder fertig ist',
      ],
      en: [
        'Playlist to go now runs on your NAS: "Connect server" once and the app may be closed — the server collects the songs on its own and creates the playlist',
        'The server waits out Spotify blocks (429) exactly, even if they last hours; the app shows when it continues ("continues at 15:43")',
        'NAS restart or update in the middle of a run: the server continues where it left off',
        'When the app opens, the chip at the bottom right shows whether a playlist is being built on the server or is ready',
      ],
    },
    changed: {
      de: ['Ohne Server-Verbindung (oder ohne Sync-Server) läuft die Playlist wie bisher im Browser'],
      en: ['Without a server connection (or without a sync server) the playlist runs in the browser as before'],
    },
  },
  {
    version: '1.8.1',
    date: '2026-12-05',
    label: { de: 'Drosselung (429) + Playlist im Hintergrund', en: 'Rate Limits (429) + Background Playlist' },
    added: {
      de: ['Playlist für unterwegs läuft auf Wunsch im Hintergrund weiter („Im Hintergrund"): ein Chip unten rechts zeigt den Fortschritt, ein Klick darauf öffnet den Dialog wieder — die App bleibt währenddessen bedienbar'],
      en: ['Playlist to go can keep running in the background ("Run in background"): a chip at the bottom right shows the progress, clicking it reopens the dialog — the app stays usable meanwhile'],
    },
    fixed: {
      de: [
        'Playlist für unterwegs endete bei Spotify-Fehlern (429) nach wenigen Songs — Ladefehler zählen nicht mehr als „Artist erschöpft"',
        'Die Drossel (1 Anfrage/s) hielt bei gleichzeitigen Anfragen nicht — Shuffle, Queue und Playlist konnten zusammen mehrere Anfragen auf einmal schicken',
        'Nach einem 429 haben die anderen Anfragen einfach weitergemacht und jede einzeln alle 30 s nachgefragt — das hielt die Spotify-Sperre am Leben',
      ],
      en: [
        'Playlist to go ended after a few songs on Spotify errors (429) — loading errors no longer count as "artist exhausted"',
        'The throttle (1 request/s) did not hold for concurrent requests — shuffle, queue and playlist together could send several requests at once',
        'After a 429 the other requests simply kept going and each retried every 30 s on its own — which kept the Spotify block alive',
      ],
    },
    changed: {
      de: [
        'Nach einem 429 pausieren alle Anfragen gemeinsam, danach mit größerem Abstand. Spotify verrät dem Browser die Sperrdauer nicht, deshalb wartet die App 30 s, 60 s … und schickt pro Sperre nur eine Testanfrage',
        'Längere Sperren meldet die App sofort mit Uhrzeit, statt minutenlang festzuhängen; die Playlist zeigt Pausen live an („Spotify bremst gerade, weiter in … s")',
        'Songlisten der Alben bleiben 30 Tage im Cache statt 24 h (sie ändern sich praktisch nie) — Playlist und Shuffle müssen viel seltener bei Spotify nachfragen. Album-Listen pro Artist weiter 24 h, damit neue Releases schnell auftauchen',
      ],
      en: [
        'After a 429 all requests pause together, then continue with a larger gap. Spotify does not tell the browser how long the block lasts, so the app waits 30 s, 60 s … and sends only one probe per block',
        'Longer blocks are reported right away with a time instead of hanging for minutes; the playlist shows pauses live ("Spotify is throttling, continuing in … s")',
        'Album track lists stay cached for 30 days instead of 24 h (they practically never change) — playlist and shuffle ask Spotify far less often. Album lists per artist stay at 24 h so new releases show up quickly',
      ],
    },
  },
  {
    version: '1.8.0',
    date: '2026-12-04',
    label: { de: 'Playlist für unterwegs', en: 'Playlist to Go' },
    added: {
      de: [
        'Playlist für unterwegs (Listen-Menü ⋮): macht aus der Liste eine Spotify-Playlist mit 250 Songs — gemischt wie beim Shuffle, mit den aktiven Filtern, der Blacklist, dem Artist-Abstand und Smart Shuffle/Round Robin, jeder Song höchstens einmal',
        'Eine Playlist pro Liste: beim nächsten Mal wird sie mit einem neuen Mix überschrieben (auch wenn die Liste umbenannt oder die Playlist in Spotify gelöscht wurde)',
        'Die Song-Sperre der App bleibt unverändert; die Playlist bringt zuerst die Songs, die in der App noch offen sind',
      ],
      en: [
        'Playlist to go (list menu ⋮): turns the list into a Spotify playlist of 250 songs — mixed like the shuffle, with the active filters, the blacklist, the artist spacing and Smart Shuffle/Round Robin, every song at most once',
        'One playlist per list: next time it is overwritten with a new mix (even if the list was renamed or the playlist was deleted in Spotify)',
        "The app's song lock stays unchanged; the playlist starts with the songs that are still open in the app",
      ],
    },
  },
  {
    version: '1.7.0',
    date: '2026-11-08',
    label: { de: 'Updates per git pull', en: 'Updates via git pull' },
    added: {
      de: [
        'Ein Docker-Container für Web-App und Sync-Server — die Synology holt neue Versionen selbst von GitHub (deploy/update.sh, Aufgabenplaner)',
        'Update-Hinweis: Hat der Server eine neuere Version, erscheint neben der Versionsnummer „vX laden ↻“',
      ],
      en: [
        'One Docker container for web app and sync server — the Synology pulls new versions from GitHub itself (deploy/update.sh, task scheduler)',
        'Update notice: if the server has a newer version, "Load vX ↻" appears next to the version number',
      ],
    },
    changed: {
      de: ['Laufzeitdaten und Konfiguration (config.js, .env) liegen gemeinsam in data/ und werden bei Updates nie überschrieben'],
      en: ['Runtime data and configuration (config.js, .env) live together in data/ and are never overwritten by updates'],
    },
  },
  {
    version: '1.6.5',
    date: '2026-11-08',
    label: { de: 'Filter für Alben', en: 'Filters for Albums' },
    fixed: {
      de: [
        'Alben in der Liste haben die Filter ignoriert — z.B. kamen Live-Bonustracks einer Special Edition trotz „Keine Live-Alben"',
        'Nach dem Ändern eines Filters wird die Queue neu gefüllt (vorher liefen die schon vorgeladenen Titel noch mit den alten Filtern)',
      ],
      en: [
        'Albums in a list ignored the filters — e.g. live bonus tracks of a special edition played despite "No live albums"',
        'Changing a filter now refills the queue (previously pre-loaded tracks still followed the old filters)',
      ],
    },
  },
  {
    version: '1.6.4',
    date: '2026-10-23',
    label: { de: 'Artist-Wiederholung repariert', en: 'Artist Repeat Fixed' },
    fixed: {
      de: [
        'Alben in der Liste haben die Artist-Wiederholung umgangen — derselbe Artist konnte direkt hintereinander kommen',
        'Album-Einträge halten jetzt auch die Song-Sperre ein (vorher konnten Songs vor Ende der Diskografie doppelt kommen)',
        'Beim Neustart eines Diskografie-Durchlaufs konnte ein bereits eingereihter Song noch einmal gezogen werden',
      ],
      en: [
        'Albums in a list bypassed the artist repeat limit — the same artist could play back to back',
        'Album entries now also respect the song lock (songs could repeat before the discography was exhausted)',
        'When a discography cycle restarted, a song already in the queue could be drawn again',
      ],
    },
    added: {
      de: ['Fairness-Test: simuliert tausende Titel mit dem echten App-Code und prüft Abstände, Sperre und Verteilung'],
      en: ['Fairness test: simulates thousands of tracks with the real app code and checks spacing, lock and distribution'],
    },
  },
  {
    version: '1.6.3',
    date: '2026-10-19',
    label: { de: 'Neues Logo', en: 'New Logo' },
    changed: {
      de: [
        'Eigenes App-Logo „Zufalls-Equalizer": Balken in zufälligen Höhen, der gezogene leuchtet hell — Favicon, App-Icons, Android-/iPhone-Icons und Login-Seite',
        'Favicon für den Browser-Tab mit eigener, pixelgenauer Kleinversion (4 Balken), damit es auch bei 16 px scharf bleibt',
      ],
      en: [
        'New app logo "random equalizer": bars of random height, the picked one lights up — favicon, app icons, Android/iPhone icons and login page',
        'Browser-tab favicon gets its own pixel-aligned small version (4 bars) so it stays sharp at 16 px',
      ],
    },
  },
  {
    version: '1.6.2',
    date: '2026-10-19',
    label: { de: 'Neue Icons', en: 'New Icons' },
    changed: {
      de: [
        'Alle App-Icons und favicon.ico neu im Sideforge-Logo — passen jetzt zum Favicon im Tab',
        'Eigene Icons für Android (randlos, Logo in der sicheren Zone) und iPhone-Homescreen',
      ],
      en: [
        'All app icons and favicon.ico regenerated with the Sideforge logo — now matching the tab favicon',
        'Dedicated icons for Android (full-bleed, logo in the safe zone) and the iPhone home screen',
      ],
    },
  },
  {
    version: '1.6.1',
    date: '2026-10-19',
    label: { de: 'Aufgeräumt & übersetzt', en: 'Tidied Up & Translated' },
    changed: {
      de: [
        'app.js in Module aufgeteilt (js/core, sync, player, shuffle, lists, ui, changelog) — von 2900 auf knapp 500 Zeilen',
        'Alle Meldungen, Tooltips und Ladehinweise sind jetzt übersetzt (DE/EN) statt fest auf Deutsch',
      ],
      en: [
        'app.js split into modules (js/core, sync, player, shuffle, lists, ui, changelog) — from 2900 down to under 500 lines',
        'All messages, tooltips and loading hints are now translated (DE/EN) instead of hard-coded German',
      ],
    },
  },
  {
    version: '1.6.0',
    date: '2026-10-19',
    label: { de: 'Sicherheit & Auto-Reconnect', en: 'Security & Auto-Reconnect' },
    added: {
      de: [
        'Automatischer Player-Reconnect: Hat der Browser den Tab eingefroren und Spotify das Gerät abgemeldet (404 „Not found"), verbindet sich der Player neu und spielt den Titel weiter',
        'Sync-Server mit Anmeldung: nur freigeschaltete Spotify-Accounts (ALLOWED_USERS) dürfen Daten lesen, ändern oder löschen — ohne eigenes Passwort',
        'Content-Security-Policy und Clickjacking-Schutz für die App',
      ],
      en: [
        'Automatic player reconnect: if the browser froze the tab and Spotify dropped the device (404 "Not found"), the player reconnects and keeps playing',
        'Sync server with login: only allowed Spotify accounts (ALLOWED_USERS) can read, change or delete data — no extra password',
        'Content Security Policy and clickjacking protection for the app',
      ],
    },
    changed: {
      de: [
        'Filter „Artist-Wiederholung nach N Tracks" wirkt jetzt (war bisher ohne Funktion)',
        'Shuffle-Button und Queue nutzen dieselbe Auswahl-Logik',
        'Listen aus Sync, Import und Speicher werden geprüft und bereinigt',
        'Sync-Server: CORS nur für die eigene App, Sicherheits-Header, Health ohne Anmeldung nur mit Status',
      ],
      en: [
        '"Artist repeat after N tracks" filter now works (previously had no effect)',
        'Shuffle button and queue share the same selection logic',
        'Lists from sync, import and storage are validated and cleaned',
        'Sync server: CORS only for your own app, security headers, health shows status only without login',
      ],
    },
    fixed: {
      de: [
        'Eingeschleuster Code über manipulierte Listen-Daten (Bild-URLs, IDs) möglich — jetzt abgesichert',
        'Eine einzige kaputte Anfrage konnte den Sync-Server abstürzen lassen',
        'Importierte Listen mit gleicher ID überschrieben vorhandene Listen',
      ],
      en: [
        'Code injection via manipulated list data (image URLs, IDs) was possible — now prevented',
        'A single malformed request could crash the sync server',
        'Imported lists with the same ID overwrote existing lists',
      ],
    },
  },
  {
    version: '1.5.2',
    date: '2026-10-10',
    label: { de: 'Code-Review & Fairness', en: 'Code Review & Fairness' },
    added: {
      de: [
        'Filter „Keine Kommentar-Tracks" — blendet z.B. „The Nexus - Commentary" und Alben wie „The Nexus (Commentary)" aus (Track- und Albumname)',
        'Automatische Tests im Ordner tests/ (Logik, Sync-Server, komplette Oberfläche im Browser)',
      ],
      en: [
        '"No commentary tracks" filter — hides e.g. "The Nexus - Commentary" and albums like "The Nexus (Commentary)" (track and album name)',
        'Automated tests in the tests/ folder (logic, sync server, full UI in a browser)',
      ],
    },
    changed: {
      de: [
        'Song-Erkennung: Single- und Albumversion desselben Songs zählen als ein Song (kommen nicht mehr doppelt so oft) und werden gemeinsam gesperrt',
        'Schnellerer Shuffle bei leerem Cache: statt bis zu 25 Alben werden meist nur 1–2 geladen — bei weiterhin gleichmäßiger Verteilung',
        'Track-Status nutzt jetzt Cache, Listen-Filter und Song-Erkennung wie der Shuffle',
        'Service Worker lädt App-Dateien online immer frisch — Cache nach Updates nicht mehr manuell leeren',
        'Sync-Server: Track-Cache verschlankt und abgelaufene Einträge entfernt (tracks.json deutlich kleiner), atomares Speichern',
        'Playlist aus Verlauf: neue Spotify-Endpunkte (einmal ab- und wieder anmelden für die Berechtigung)',
      ],
      en: [
        'Song detection: single and album version of the same song count as one song (no longer come up twice as often) and are locked together',
        'Faster shuffle with an empty cache: usually 1–2 albums are loaded instead of up to 25 — still evenly distributed',
        'Track status now uses the cache, list filters and song detection like the shuffle',
        'Service worker always fetches app files fresh when online — no more manual cache clearing after updates',
        'Sync server: slimmer track cache, expired entries removed (much smaller tracks.json), atomic saving',
        'Playlist from history: new Spotify endpoints (log out and in once for the permission)',
      ],
    },
    fixed: {
      de: [
        'Sofort-Sperre für vorgeladene Queue-Titel griff nie — Titel konnten doppelt vorgeladen werden',
        '✕ an der Künstler-Kachel warf einen Fehler statt den Künstler zu entfernen',
        'Fehlgeschlagener Album-Abruf (z.B. 403) wurde 24h als „keine Alben" gecacht — auch auf dem Sync-Server',
        'Gleichzeitige Token-Erneuerung konnte zum ungewollten Logout führen',
        'Album-Blacklist wurde nicht zum Sync-Server übertragen',
        'Live-Filter warf Alben wie „Deliverance" oder „Alive" fälschlich raus',
        'Round Robin wurde beim Shuffle-Button von Smart Shuffle überschrieben',
        'Tastenkürzel fingen Browser-Shortcuts ab (Strg+F öffnete das Vollbild)',
        'Login-Button reagierte nach fehlgeschlagenem Login nicht mehr',
        'Nach Logout lief der stumme Medientasten-Anker weiter',
        'Tabs im Album-Fenster zeigten „tab_albums" statt Text; Platzhalterbild für Künstler ohne Bild',
      ],
      en: [
        'Immediate lock for pre-loaded queue tracks never applied — tracks could be queued twice',
        '✕ on the artist card threw an error instead of removing the artist',
        'Failed album fetch (e.g. 403) was cached as "no albums" for 24h — on the sync server too',
        'Concurrent token refresh could cause an unwanted logout',
        'Album blacklist was not sent to the sync server',
        'Live filter wrongly dropped albums like "Deliverance" or "Alive"',
        'Round Robin was overridden by Smart Shuffle on the shuffle button',
        'Keyboard shortcuts swallowed browser shortcuts (Ctrl+F opened fullscreen)',
        'Login button stopped working after a failed login',
        'Silent media-key anchor kept running after logout',
        'Album window tabs showed "tab_albums" instead of text; placeholder image for artists without a picture',
      ],
    },
  },
  {
    version: '1.5.1',
    date: '2026-08-19',
    label: { de: 'Shuffle-Fairness & Genre zurück', en: 'Shuffle Fairness & Genre Back' },
    added: {
      de: [
        'Genre-Shuffle wieder aktiviert — die Spotify-Suche funktioniert mit dem seit Feb 2026 gültigen Limit (max. 10) wieder; der "Invalid limit"-Fehler kam nur vom zu hohen alten Limit, nicht von einer Sperre',
      ],
      en: [
        'Genre shuffle re-enabled — Spotify search works again with the limit valid since Feb 2026 (max. 10); the "Invalid limit" error was only caused by the old too-high limit, not by a restriction',
      ],
    },
    fixed: {
      de: [
        'Shuffle-Fairness — einzelne Songs kamen deutlich öfter als andere. Ursache: vorgeladene Queue-Tracks landeten erst beim Abspielen in der Wiederholungssperre, wodurch dieselben Tracks mehrfach gezogen werden konnten. Jetzt wird jeder gewählte Track sofort gesperrt',
        'Track-Auswahl gleichverteilt — alle Tracks aller Alben werden zusammen betrachtet statt erst ein Album, dann ein Track (verhinderte Übergewichtung von Singles/kurzen Alben)',
        'Stats zurücksetzen — leere Statistik wird jetzt sofort zum Sync-Server geschrieben; vorher kamen die alten Stats beim nächsten Start zurück',
      ],
      en: [
        'Shuffle fairness — individual songs came up far more often than others. Cause: pre-loaded queue tracks only entered the repeat lock when played, so the same tracks could be drawn multiple times. Every chosen track is now locked immediately',
        'Even track selection — all tracks from all albums are pooled together instead of picking an album first, then a track (prevented over-weighting of singles/short albums)',
        'Reset stats — the empty statistic is now written to the sync server immediately; previously the old stats returned on next start',
      ],
    },
    changed: {
      de: [
        'market-Parameter — nutzt jetzt fest den Ländercode DE, da Spotify das country-Feld aus /me entfernt hat (Feb 2026)',
      ],
      en: [
        'market parameter — now uses fixed country code DE since Spotify removed the country field from /me (Feb 2026)',
      ],
    },
  },
  {
    version: '1.5.0',
    date: '2026-06-19',
    label: { de: 'Kompakte Menüs & API-Anpassungen', en: 'Compact Menus & API Fixes' },
    added: {
      de: [
        'Kompaktes Listen-Dropdown — Klick auf den Listennamen öffnet ein schlankes Dropdown direkt darunter statt eines Sheets über die volle Breite',
        'Kompaktes Optionen-Menü — die drei Punkte öffnen jetzt ebenfalls ein kompaktes Dropdown',
        'Listen-Zähler zeigt Artists + Alben zusammen (vorher nur Artists)',
      ],
      en: [
        'Compact list dropdown — clicking the list name opens a slim dropdown right below it instead of a full-width sheet',
        'Compact options menu — the three-dot button now also opens a compact dropdown',
        'List counter shows artists + albums combined (was artists only)',
      ],
    },
    changed: {
      de: [
        'market-Parameter — nutzt jetzt den echten Ländercode des Accounts statt des abgekündigten "from_token" (verursachte HTTP 400)',
      ],
      en: [
        'market parameter — now uses the account\'s actual country code instead of the deprecated "from_token" (was causing HTTP 400)',
      ],
    },
    removed: {
      de: [
        'Genre-Shuffle entfernt — Spotify hat die Track-Suche (type=track) für Development-Mode-Apps ohne Extended Quota gesperrt (HTTP 400 "Invalid limit" = fehlender Katalog-Zugriff). Wie schon bei "Ähnliche Artists" eine bewusste Spotify-Einschränkung, kein App-Fehler',
      ],
      en: [
        'Genre shuffle removed — Spotify has restricted track search (type=track) for Development Mode apps without Extended Quota (HTTP 400 "Invalid limit" = missing catalog access). Like "Similar Artists" before, this is a deliberate Spotify restriction, not an app bug',
      ],
    },
  },
  {
    version: '1.4.2',
    date: '2026-06-18',
    label: { de: 'Token-Handling & Fixes', en: 'Token Handling & Fixes' },
    changed: {
      de: [
        'Spotify Refresh-Token-Ablauf vorbereitet — ab 20. Juli 2026 laufen Refresh-Tokens nach 6 Monaten ab; bei abgelaufenem Token (invalid_grant) wird automatisch zum Login weitergeleitet, keine Datenverluste (Listen/Stats/Blacklist/History liegen auf dem Sync-Server)',
      ],
      en: [
        'Prepared for Spotify refresh token expiry — starting July 20, 2026 refresh tokens expire after 6 months; on expired token (invalid_grant) the app redirects to login automatically, no data loss (lists/stats/blacklist/history live on the sync server)',
      ],
    },
    fixed: {
      de: [
        'Künstler-Kachel öffnet wieder das Album-/Track-Status-Fenster (durch versehentlichen Code-Rest beim Discovery-Entfernen blockiert)',
        'Fortschrittsbalken — Punkt (Thumb) folgt jetzt korrekt der Wiedergabeposition statt am rechten Rand zu kleben',
      ],
      en: [
        'Artist card opens the album/track-status modal again (was blocked by leftover code from Discovery removal)',
        'Progress bar — the thumb now follows the playback position correctly instead of sticking to the right edge',
      ],
    },
  },
  {
    version: '1.4.1',
    date: '2026-05-18',
    label: { de: 'Light Mode & Restore', en: 'Light Mode & Restore' },
    added: {
      de: [
        'Light Mode — vollständiges helles Theme, folgt automatisch dem System (prefers-color-scheme), manuell überschreibbar per 🌙/☀️ Button im Header',
        'Letzter Track wiederherstellen — beim Öffnen der App wird der zuletzt gespielte Track angezeigt; Play startet ihn von vorne',
        '🗑️ Track-History leeren — Button im Stats-Tab löscht die gesamte Artist-Track-History sofort lokal und auf dem Server',
      ],
      en: [
        'Light mode — full light theme, follows system preference (prefers-color-scheme) automatically, manually overridable via 🌙/☀️ button in header',
        'Last track restore — on app open the last played track is shown; pressing Play starts it from the beginning',
        '🗑️ Clear track history — button in Stats tab clears the entire artist track history immediately, locally and on server',
      ],
    },
    changed: {
      de: [
        'Player-Buttons — Hover-Farbe auf Ember Orange geändert (war grau)',
        'Play/Pause-Button — Hover auf Ember Orange, im Ruhezustand neutral (war immer orange)',
        'Sidebar — rechte Ecken abgerundet',
        'Artist-Name und Albumname unter dem Cover — besserer Kontrast im Light Mode',
      ],
      en: [
        'Player buttons — hover color changed to Ember orange (was gray)',
        'Play/Pause button — hover shows Ember orange, idle state neutral (was always orange)',
        'Sidebar — right corners rounded',
        'Artist name and album name below cover — better contrast in light mode',
      ],
    },
  },
  {
    version: '1.4.0',
    date: '2026-05-09',
    label: { de: 'Cache & History Release', en: 'Cache & History Release' },
    added: {
      de: [
        'Track-Status Tab im Album-Browser — zeigt alle Tracks eines Artists mit Status ✅ gespielt / 🔒 noch offen',
        'Track-Cache auf dem Sync-Server — Album-Tracks werden serverseitig gecacht (/api/tracks), eliminiert 429er nach dem ersten Durchlauf',
        'Track-History Sync — gespielte Tracks pro Artist werden geräteübergreifend gespeichert (/api/track-history)',
        'Track-History Persistenz — artistTrackHistory wird in localStorage gespeichert, überlebt Browser-Neustart',
        '🔒 Keine Track-Wiederholungen — neuer Filter pro Liste, schaltet die Artist-Track-Sperre ein/aus (Standard: aktiv)',
        'PWA Icons auf SF-Logo aktualisiert (96, 128, 192, 512px)',
      ],
      en: [
        'Track status tab in album browser — shows all tracks for an artist with status ✅ played / 🔒 still locked',
        'Track cache on sync server — album tracks cached server-side (/api/tracks), eliminates 429s after first run',
        'Track history sync — played tracks per artist stored across devices (/api/track-history)',
        'Track history persistence — artistTrackHistory saved to localStorage, survives browser restart',
        '🔒 No track repeats — new per-list filter to toggle the artist track lock on/off (default: on)',
        'PWA icons updated to SF logo (96, 128, 192, 512px)',
      ],
    },
    changed: {
      de: [
        'Discovery (Ähnliche Artists) entfernt — Spotify hat diesen Endpunkt für Development Mode Apps dauerhaft gesperrt',
        'Live-Filter prüft jetzt auch Tracknamen auf eindeutige Muster (" live", "(live", "live at ", "live in ")',
        'manifest.json theme_color auf Ember Orange (#E8600A) aktualisiert',
        'DEPLOYMENT.md, CONTRIBUTING.md, SYNC-SERVER.md komplett neu geschrieben',
      ],
      en: [
        'Discovery (Similar Artists) removed — Spotify has permanently restricted this endpoint for Development Mode apps',
        'Live filter now also checks track names for unambiguous patterns (" live", "(live", "live at ", "live in ")',
        'manifest.json theme_color updated to Ember Orange (#E8600A)',
        'DEPLOYMENT.md, CONTRIBUTING.md, SYNC-SERVER.md completely rewritten',
      ],
    },
  },
  {
    version: '1.3.3',
    date: '2026-04-25',
    label: { de: 'Sideforge & Blacklist-Sync', en: 'Sideforge & Blacklist Sync' },
    added: {
      de: [
        'Sideforge Design System migriert — Ember-Orange Palette, Anvil-Grautöne (ersetzt Spotify-Grün)',
        'Sideforge Logo (SF-Monogramm) im Sidebar-Header neben der Version',
        'Sideforge Logo als Favicon (SVG)',
        'Blacklist-Sync — gesperrte Tracks werden geräteübergreifend über den Sync-Server synchronisiert',
        'Sync-Server: /api/blacklist Endpunkt (GET/POST), blacklist.json in /data/',
        'Verdana als UI-Schrift (Sideforge v1.0.1) — keine Google Fonts mehr, schnellerer Start',
      ],
      en: [
        'Sideforge Design System migrated — Ember orange palette, Anvil warm grays (replaces Spotify green)',
        'Sideforge logo (SF monogram) in sidebar header next to version button',
        'Sideforge logo as favicon (SVG)',
        'Blacklist sync — blacklisted tracks synced across devices via sync server',
        'Sync server: /api/blacklist endpoint (GET/POST), blacklist.json in /data/',
        'Verdana as UI font (Sideforge v1.0.1) — no Google Fonts, faster page load',
      ],
    },
    changed: {
      de: [
        'Google Fonts (Syne, DM Sans) entfernt — Verdana ist auf Windows/macOS/Linux vorinstalliert',
        'Sync-Server /api/health gibt jetzt auch Blacklist-Count zurück',
        'Blacklist-Sync mit Merge-Logik — lokale Einträge bleiben erhalten wenn sie nicht auf dem Server sind',
      ],
      en: [
        'Google Fonts (Syne, DM Sans) removed — Verdana is pre-installed on Windows/macOS/Linux',
        'Sync server /api/health now also returns blacklist count',
        'Blacklist sync uses merge logic — local entries are preserved if not on server',
      ],
    },
  },
  {
    version: '1.3.2',
    date: '2026-04-25',
    label: { de: 'Sideforge v1.0.1 — Verdana', en: 'Sideforge v1.0.1 — Verdana' },
    changed: {
      de: [
        'Schrift auf Verdana umgestellt (Sideforge Design System v1.0.1) — keine Webfont-Downloads mehr, einheitlicher Look auf Windows/macOS/Linux',
        'Google Fonts (Syne, DM Sans) entfernt — schnellerer Seitenstart, kein externer Request mehr',
        'Logo-Schrift (Georgia italic) und Mono-Bereiche unverändert',
      ],
      en: [
        'Font switched to Verdana (Sideforge Design System v1.0.1) — no webfont downloads, consistent look on Windows/macOS/Linux',
        'Google Fonts (Syne, DM Sans) removed — faster page load, no external font request',
        'Logo font (Georgia italic) and mono areas unchanged',
      ],
    },
  },
  {
    version: '1.3.1',
    date: '2026-04-22',
    label: { de: 'Album Blacklist', en: 'Album Blacklist' },
    added: {
      de: ['Album-Blacklist-Button in den Player-Controls — ganzes Album auf einmal sperren (💿-Button neben dem Track-Blacklist-Button)'],
      en: ['Album blacklist button in player controls — blacklist entire album at once (💿 button next to track blacklist button)'],
    },
    fixed: {
      de: ['Album-ID wird jetzt im currentTrack gespeichert — wird für Album-Blacklist benötigt'],
      en: ['Album ID now stored in currentTrack — required for album blacklist feature'],
    },
  },
  {
    version: '1.3.0',
    date: '2026-04-22',
    label: { de: 'Filter & Shuffle Release', en: 'Filter & Shuffle Release' },
    added: {
      de: [
        'Akustik-Filter — Tracks mit "acoustic", "unplugged", "stripped" usw. im Track- oder Albumnamen ausblenden (pro Liste)',
        'Orchestral-Filter — Tracks mit "orchestral" im Track- oder Albumnamen ausblenden (pro Liste)',
        'Artist-Wiederholung konfigurierbar — Anzahl der Tracks zwischen zwei Tracks desselben Artists einstellbar (pro Liste)',
        'Blacklist-Button direkt im Verlauf — 🚫 neben jedem Track ohne Shortcut-Workaround',
        'Round-Robin Modus — je ein Song pro Artist reihum, zufällig gemischt, Button im Player',
        'Track-Sperre pro Artist — jeder Track wird erst wieder gespielt wenn die gesamte Diskografie durch ist',
      ],
      en: [
        'Acoustic filter — hide tracks with "acoustic", "unplugged", "stripped" etc. in track or album name (per list)',
        'Orchestral filter — hide tracks with "orchestral" in track or album name (per list)',
        'Artist repeat limit configurable — set number of tracks between repeats of the same artist (per list)',
        'Blacklist button in history — 🚫 next to every track without needing the keyboard shortcut',
        'Round Robin mode — one song per artist in turn, randomly shuffled, button in player',
        'Per-artist track lock — each track is only repeated after the entire discography has been played',
      ],
    },
    changed: {
      de: [
        'Live-Filter prüft jetzt auch den Tracknamen — "Far from the Fame - Live, at Wacken" wird korrekt gefiltert',
        'Artist-Cooldown nach Round-Robin — die letzten 5 Artists werden nach Deaktivierung für 5 Songs gesperrt',
        'fillQueue im Round-Robin nutzt dieselbe Artist-Reihenfolge wie doShuffle — kein Durcheinander mehr',
      ],
      en: [
        'Live filter now also checks track name — "Far from the Fame - Live, at Wacken" correctly filtered',
        'Artist cooldown after Round Robin — last 5 artists locked for 5 songs after deactivation',
        'fillQueue in Round Robin uses same artist order as doShuffle — no more out-of-order picks',
      ],
    },
  },
  {
    version: '1.2.0',
    date: '2026-04-03',
    label: { de: 'Sync & Filter Release', en: 'Sync & Filter Release' },
    added: {
      de: [
        'Stats-Sync — Wiedergabe-Statistiken werden geräteübergreifend über den Sync-Server gespeichert',
        'Album-Cache auf dem Sync-Server — Spotify API Calls werden nach dem ersten Abruf serverübergreifend gecacht (24h TTL)',
        'Instrumental-Filter — Tracks mit "instrumental", "karaoke", "backing track" usw. im Namen ausblenden (pro Liste)',
        'config.js: syncStats Flag — Stats-Sync unabhängig von Listen-Sync deaktivierbar',
      ],
      en: [
        'Stats sync — play statistics stored across devices via sync server',
        'Server-side album cache — Spotify API calls cached on sync server after first fetch (24h TTL)',
        'Instrumental filter — hide tracks with "instrumental", "karaoke", "backing track" etc. in name (per list)',
        'config.js: syncStats flag — disable stats sync independently of list sync',
      ],
    },
    changed: {
      de: [
        'Spotify 429 Rate Limit: bis zu 3 Retries statt 1 — Musik läuft bei vorübergehenden Limits weiter',
        'Rate Limit Recovery: automatischer Shuffle-Retry nach 35s statt Musik-Stopp',
        'fillQueue startet 20s nach dem ersten Track — gibt Server-Cache Zeit zum Laden',
        'Stats-Debounce: 30s Verzögerung vor Server-Sync (statt pro Song)',
        'Sync-Server: /api/health gibt jetzt auch Anzahl der gecachten Plays zurück',
      ],
      en: [
        'Spotify 429 rate limit: up to 3 retries instead of 1 — music continues during temporary limits',
        'Rate limit recovery: automatic shuffle retry after 35s instead of stopping',
        'fillQueue starts 20s after first track — gives server cache time to load',
        'Stats debounce: 30s delay before server sync (instead of per song)',
        'Sync server: /api/health now also returns cached play count',
      ],
    },
  },
  {
    version: '1.1.2',
    date: '2026-03-29',
    label: { de: 'Aufräum & Balance Release', en: 'Cleanup & Balance Release' },
    added: {
      de: [
        'Künstler-Bereich mit Anzahl — "🎤 Künstler (31)" über dem Grid',
        'Alben-Bereich zeigt Anzahl — "🎵 Alben (2)"',
        'Beschriftungen wechseln mit DE/EN Toggle',
      ],
      en: [
        'Artist section header with count — "🎤 Artists (31)" above grid',
        'Album section now shows count — "🎵 Albums (2)"',
        'Section labels switch with DE/EN toggle',
      ],
    },
    changed: {
      de: [
        'Artists haben 3× Gewicht gegenüber Alben (1×) — verhindert Alben-Dominanz',
        'Komplettes Code-Rewrite — app.js von 3039 auf ~1900 Zeilen (−37%)',
        'spotify-api.js von 651 auf 300 Zeilen (−54%)',
        'Start-API-Calls verzögert — weniger 429 beim Laden',
        'Geräte-Refresh alle 2 Minuten statt 30 Sekunden',
        'Player-State Polling alle 15 Sekunden statt 5 Sekunden',
      ],
      en: [
        'Artist pool weight 3× vs albums (1×) — prevents album dominance',
        'Complete code rewrite — app.js from 3039 to ~1900 lines (−37%)',
        'spotify-api.js from 651 to 300 lines (−54%)',
        'Startup API calls delayed — fewer 429 on page load',
        'Device refresh every 2 minutes instead of 30 seconds',
        'Player state polling every 15 seconds instead of 5 seconds',
      ],
    },
    fixed: {
      de: [
        'fillQueue referenzierte undefinierte Variable — Nächster Song funktioniert immer',
        'duplicateActiveList kopiert jetzt korrekt Alben',
        'Toter Code entfernt (Like-Sektion, ungenutzte Funktionen)',
      ],
      en: [
        'fillQueue referenced undefined variable — next track always works now',
        'duplicateActiveList now correctly copies albums',
        'Dead code removed (Like section, unused functions)',
      ],
    },
  },
  {
    version: '1.1.2', date: '2026-03-29',
    label: { de: 'Bugfix Release', en: 'Bugfix Release' },
    fixed: {
      de: ['Shuffle vollkommen zufällig — Artists, Alben und Genres gleichberechtigt im Pool', 'Listen mit nur Alben funktionieren korrekt', 'Skip sofort wenn Queue gefüllt', 'Leere Queue fällt auf Shuffle zurück'],
      en: ['Shuffle truly random — artists, albums and genres in equal pool', 'Albums-only lists now work correctly', 'Skip instant when queue has tracks', 'Empty queue falls back to direct shuffle'],
    },
    changed: {
      de: ['Jeder Artist und jedes Album hat gleiche Chance', 'Smart Shuffle bleibt aktiv'],
      en: ['Each artist and album has equal chance', 'Smart Shuffle still active'],
    },
  },
  {
    version: '1.1.0', date: '2026-03-28',
    label: { de: 'Mobile & Alben Release', en: 'Mobile & Albums Release' },
    added: {
      de: ['Alben zur Liste hinzufügen via Diskografie-Browser', 'Album-Suche ohne Artist hinzuzufügen', 'Mobile Mini-Player', 'Mobile Geräte-Auswahl', 'Mobile Shuffle-Button', 'iOS Unterstützung (teilweise)', 'Top Songs erweiterbar'],
      en: ['Add albums via discography browser', 'Album search without adding artist', 'Mobile mini player', 'Mobile device selector', 'Mobile shuffle button', 'iOS support (partial)', 'Expandable top songs'],
    },
    changed: {
      de: ['Artist-Grid 2 Spalten, alphabetisch', 'Filter-Toggle-Buttons', 'Album-Cache 24h', 'API Throttle 1 req/s'],
      en: ['Artist grid 2 columns, alphabetical', 'Filter toggle buttons', 'Album cache 24h', 'API throttle 1 req/s'],
    },
    fixed: {
      de: ['iOS Scrolling', 'Bottom Sheet Menü', 'Mobile Layout ohne unsichtbaren Player'],
      en: ['iOS scrolling', 'Bottom sheet menu', 'Mobile layout without invisible player'],
    },
  },
  {
    version: '1.0.2', date: '2026-03-27',
    label: { de: 'Bugfix Release', en: 'Bugfix Release' },
    added: {
      de: ['Alphabetische Sortierung', 'Filter-Toggle-Buttons', 'Track-Tooltips'],
      en: ['Alphabetical sorting', 'Filter toggle buttons', 'Track tooltips'],
    },
    fixed: {
      de: ['Artist-Cards scrumpfen nicht mehr', 'Jahres-Filter immer aktiv'],
      en: ['Artist cards no longer shrink', 'Year filters always active'],
    },
  },
  {
    version: '1.0.0', date: '2026-03-26',
    label: { de: 'Erster Release', en: 'Initial Release' },
    added: {
      de: ['Shuffle durch gesamte Diskografie', 'Smart Shuffle', 'Favoriten-Artists', 'Genre-Listen', 'Queue & Verlauf', 'Blacklist', 'Crossfade', 'Auto-Skip', 'Shuffle-Log', 'Listen-Verwaltung', 'Import / Export', 'Sync-Server', 'PWA', 'Vollbild', 'Statistiken', 'Mehrsprachig', 'Tastatur-Shortcuts'],
      en: ['Full discography shuffle', 'Smart Shuffle', 'Favorite artists', 'Genre lists', 'Queue & history', 'Blacklist', 'Crossfade', 'Auto-Skip', 'Shuffle log', 'List management', 'Import / Export', 'Sync server', 'PWA', 'Fullscreen', 'Statistics', 'Multilingual', 'Keyboard shortcuts'],
    },
  },
];
