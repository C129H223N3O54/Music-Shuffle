/**
 * Music Shuffle — Sync Server  (v1.6.0)
 * Einfacher REST-Server zum geräteübergreifenden Speichern von Listen,
 * Stats, Blacklist, Track-History sowie Album-/Track-Cache.
 * Läuft als Docker Container auf der Synology NAS.
 *
 * v1.5.2:
 *  - Atomare Schreibvorgänge (tmp-Datei + rename) — ein Absturz/Neustart mitten
 *    im Schreiben kann keine halbe, unlesbare JSON-Datei mehr hinterlassen.
 *  - Album-/Track-Cache werden im Speicher gehalten, abgelaufene Einträge (>24h)
 *    entfernt, Track-Daten auf die nötigen Felder reduziert und kompakt gespeichert.
 *  - POST /api/track-history lehnt history:null ab.
 *  - Health-Check zeigt zusätzlich Cache- und History-Zähler.
 *
 * v1.6.0 — Sicherheit:
 *  - Anmeldung: Die App schickt ihr Spotify-Access-Token mit. Der Server fragt
 *    bei Spotify nach (/v1/me), wem es gehört, und lässt nur die Spotify-User aus
 *    ALLOWED_USERS rein. Kein eigenes Passwort, nichts Geheimes in config.js.
 *    Ohne ALLOWED_USERS läuft der Server wie bisher offen (mit Warnung im Log).
 *  - CORS nur noch für ALLOWED_ORIGINS (Standard: alle — bitte setzen).
 *  - IDs werden geprüft, Sicherheits-Header gesetzt, Health ohne Anmeldung
 *    nur noch mit Status/Version.
 *
 * v1.7.0 — ein Container für alles:
 *  - Liefert zusätzlich die Web-App unter /music-shuffle/ aus (WEB_DIR). Ein
 *    Neubau des Containers aktualisiert damit App und Server gemeinsam.
 *  - config.js (Client-ID, Adressen) kommt aus DATA_DIR — Laufzeit-Konfiguration
 *    liegt neben den Daten und wird bei Updates nie überschrieben.
 *  - /api/health meldet die Version der ausgelieferten App (APP_VERSION aus
 *    js/core.js); die App bietet bei neuerer Server-Version „vX laden ↻" an.
 *
 * v1.9.0 — Playlist für unterwegs auf dem Server:
 *  - Eigener Spotify-Zugang des Servers (spotify-grant.js, data/spotify-grant.json).
 *  - Playlist-Job (playlist-job.js): führt die Playlist-Logik der App in einer
 *    Sandbox aus, wartet Spotify-Sperren exakt ab, überlebt Neustarts.
 */

'use strict';

// Aufbau (v2.1.6, vorher eine 730-Zeilen-Datei):
//   lib/settings.js        Umgebungsvariablen → Konfiguration
//   lib/json-file.js     JSON lesen / atomar schreiben     lib/data-files.js  Listen, Stats, Blacklist, Sperre
//   lib/cache-store.js   Album-/Songlisten-Cache          lib/validate.js    Prüf-Funktionen
//   lib/http.js          Header, CORS, JSON, Body          lib/auth.js        Anmeldung über Spotify
//   lib/static.js        Web-App + strenge CSP             lib/router.js      Routentabelle
//   routes/data.js       /api/health, lists, stats, cache, tracks, track-history, blacklist
//   routes/playlist.js   /api/spotify/grant, playlist-job, playlist-schedule, remote-plays,
//                        playlist-memory, user-data („Spotify trennen")
//   spotify-grant.js, playlist-job.js, playlist-memory.js, playlist-schedule.js, remote-plays.js

const http = require('http');
const path = require('path');
const fs = require('fs');
const { loadConfig } = require('./lib/settings');
const { createDataFiles } = require('./lib/data-files');
const { slimAlbum, slimTrack, createCacheStore } = require('./lib/cache-store');
const { SECURITY_HEADERS, createHttp } = require('./lib/http');
const { createAuth } = require('./lib/auth');
const { createStatic } = require('./lib/static');
const { createRouter } = require('./lib/router');
const { registerDataRoutes } = require('./routes/data');
const { registerPlaylistRoutes } = require('./routes/playlist');
const { createGrantStore } = require('./spotify-grant');
const { createPlaylistJobs } = require('./playlist-job');
const { createPlaylistMemory } = require('./playlist-memory');
const { createPlaylistSchedule } = require('./playlist-schedule');
const { createRemotePlays } = require('./remote-plays');
const { createFestivals } = require('./festival-lineup');
const { registerFestivalRoutes } = require('./routes/festival');

const config = loadConfig();
const files = createDataFiles(config.files);

// Antwortet Spotify beim Auffrischen nicht (Kontingent), nutzt die App den alten Stand — sonst fehlen
// Künstler und die Queue läuft leer
const albumCache = createCacheStore(config.files.cache,  'albums', slimAlbum, config.cacheKeep, config.cacheFlushMs);
const trackCache = createCacheStore(config.files.tracks, 'tracks', slimTrack, config.cacheKeep, config.cacheFlushMs);

// ── PLAYLIST FÜR UNTERWEGS AUF DEM SERVER (v1.9.0) ───────
const grant = createGrantStore({ file: config.files.grant, tokenUrl: config.spotify.token, meUrl: config.spotify.me, allowedUsers: config.allowedUsers });
// Song-Gedächtnis der Playlist für unterwegs (v1.12.0): Songs früherer Playlists pro Liste
const memory = createPlaylistMemory(config.files.memory);
// Weitere Nutzerdaten, die „Spotify trennen" mitlöschen muss (v2.0.0, ergänzt von späteren Funktionen)
const userExtraFiles = [];
function clearUserExtras() { for (const f of userExtraFiles) { try { fs.rmSync(f, { force: true }); } catch {} } }
const jobs = createPlaylistJobs({
  file: config.files.job, webDir: config.webDir || path.join(__dirname, '..'), grant, albumCache, trackCache, memory,
  apiBase: config.spotify.api, minIntervalMs: config.jobMinInterval,
  // Neue Playlist gleich in lists.json vermerken (mit Nummer im Namen, v1.11.0) — alle Geräte bekommen sie beim nächsten Sync
  setListPlaylistId(listId, playlistId, { playlistNo = null, playlistSeq = null } = {}) {
    const d = files.loadData();
    const l = Array.isArray(d.lists) ? d.lists.find(x => x && x.id === listId) : null;
    if (!l || l.playlistId === playlistId) return;
    l.playlistId = playlistId;
    if (playlistNo > 1) l.playlistNo = playlistNo; else delete l.playlistNo;
    if (playlistSeq > (l.playlistSeq || 1)) l.playlistSeq = playlistSeq;
    files.saveData({ lists: d.lists });
  },
});

// Wochenmix (v2.0.0): Job-Eingabe aus den Daten des Servers — aktuelle Liste, Blacklist, Song-Sperre
const schedule = createPlaylistSchedule({
  file: config.files.schedule, jobs,
  buildInput(s) {
    const l = (files.loadData().lists || []).find(x => x && x.id === s.listId);
    if (!l) throw new Error('Liste gibt es nicht mehr');
    const bl = s.blacklistEnabled ? (files.loadBlacklist().blacklist || []).map(b => (typeof b === 'string' ? b : b?.id)).filter(Boolean) : [];
    const lock = l.filters?.noRepeat !== false ? (files.loadHistory().history || {}) : {};
    let releasedAfter = null;
    if (s.recent) { const d = new Date(); d.setMonth(d.getMonth() - s.recent); releasedAfter = d.toISOString().slice(0, 10); }
    const mode = l.playlistId ? { update: 'replace', extend: 'append', roll: 'roll' }[s.mode] : 'replace'; // noch keine Playlist → erst anlegen
    return { list: l, mode, size: mode === 'roll' ? s.size : Math.max(s.size, 100), releasedAfter,
             settings: s.settings, lock, blacklist: bl, lang: s.lang, market: s.market, cover: s.cover };
  },
});
// Unterwegs gehört (v2.0.0): zuletzt gehörte Songs aus den Playlists für unterwegs
const festivals = createFestivals({ file: config.files.festivals, loadData: files.loadData, saveData: files.saveData,
  ...(config.testHooks ? { forceFloorMs: 0 } : {}) }); // Tests: „Jetzt prüfen" ohne 10-min-Sperre
const remotePlays = createRemotePlays({ file: config.files.remote, grant, memory, apiBase: config.spotify.api });

// ── HTTP ─────────────────────────────────────────────────
const web = createHttp(config);
const auth = createAuth({ allowedUsers: config.allowedUsers, authEnabled: config.authEnabled, allowOpen: config.allowOpen,
  meUrl: config.spotify.me, ttl: config.authTtl });
const statics = createStatic({ webDir: config.webDir, webBase: config.webBase, configFile: config.files.config, cspReportOnly: config.cspReportOnly });
const router = createRouter();
registerDataRoutes(router, { config, files, albumCache, trackCache, festivals });
registerFestivalRoutes(router, { festivals });
registerPlaylistRoutes(router, { config, files, grant, jobs, memory, schedule, remotePlays, clearUserExtras });

const server = http.createServer(async (req, res) => {
  let pathname, query;
  try { ({ pathname, searchParams: query } = new URL(req.url, 'http://localhost')); }
  catch { res.writeHead(400, SECURITY_HEADERS); res.end(); return; } // kaputte URL darf den Server nicht abschießen

  // ── Web-App (alles außer /api/) ─────────────────────────
  if (!pathname.startsWith('/api/')) return statics.serveStatic(req, res, pathname);

  if (pathname !== '/api/health') console.log(`[Sync] ${req.method} ${pathname}`);

  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...SECURITY_HEADERS, ...web.corsHeaders(req) });
    res.end();
    return;
  }

  try {
    const who = await auth.authenticate(req);
    const ctx = { req, res, query, auth: who, send: (status, data) => web.sendJSON(req, res, status, data), body: () => web.readBody(req) };
    const route = router.find(req.method, pathname);
    if (route?.public) return await route.handler(ctx);

    // ── Alles andere nur mit gültiger Anmeldung
    if (who.status !== 200) {
      return ctx.send(who.status, who.code === 'NO_ALLOWED_USERS' ? { error: auth.NO_USERS_ERROR, code: who.code } : { error: auth.AUTH_ERRORS[who.status] || 'Nicht erlaubt' });
    }
    if (route) return await route.handler(ctx);
    ctx.send(404, { error: 'Not found' });
  } catch (err) {
    // Nur bekannte Fehler beim Namen nennen, interne Details (Stacktraces, Feldnamen) bleiben im Log (v2.1.1)
    if (err.message === 'Body too large') return web.sendJSON(req, res, 413, { error: 'Body too large' });
    if (err.message === 'Invalid JSON') return web.sendJSON(req, res, 400, { error: 'Invalid JSON' });
    console.error(`[Sync] Fehler bei ${req.method} ${pathname}:`, err?.stack || err);
    web.sendJSON(req, res, 500, { error: 'Interner Fehler' });
  }
});

server.listen(config.port, '0.0.0.0', () => {
  console.log(`[Sync] Music Shuffle Sync-Server läuft auf Port ${config.port}`);
  console.log(`[Sync] Datei: ${config.files.lists}`);
  console.log(`[Sync] Health: http://localhost:${config.port}/api/health`);
  console.log(config.webDir ? `[Sync] Web-App v${config.version}: http://localhost:${config.port}${config.webBase} (aus ${config.webDir})` : '[Sync] Ohne Web-App (WEB_DIR nicht gesetzt)');
  if (config.authEnabled) console.log(`[Sync] Anmeldung aktiv — erlaubte Spotify-User: ${config.allowedUsers.join(', ')}`);
  else if (config.allowOpen) console.warn('[Sync] ⚠ WARNUNG: ALLOW_OPEN=1 ohne ALLOWED_USERS — jeder, der die URL kennt, kann Daten lesen, ändern und löschen!');
  else console.error('[Sync] ⚠ ALLOWED_USERS nicht gesetzt — Sync-API gesperrt. In data/.env eintragen (siehe DEPLOY.md).');
  if (config.allowedOrigins.includes('*')) console.warn('[Sync] ⚠ ALLOWED_ORIGINS nicht gesetzt — CORS für alle Webseiten offen');
  const g = grant.status();
  console.log(g.connected ? `[Sync] Server-Zugang zu Spotify: verbunden (${g.user})` : '[Sync] Server-Zugang zu Spotify: nicht verbunden (Playlist für unterwegs läuft dann im Browser)');
  jobs.resume(); // angefangene Playlist nach Neustart/Update fortsetzen
  if (!config.testHooks) { schedule.start(); remotePlays.start(); festivals.start(); } // Wochenmix + Unterwegs gehört (v2.0.0), Festival-Listen (v2.3.0)
});

// Letzte Sicherung: ein unerwarteter Fehler in einem Request beendet nicht den ganzen Server
process.on('unhandledRejection', err => console.error('[Sync] Unerwarteter Fehler:', err?.message || err));

function shutdown() {
  console.log('[Sync] Stopping...');
  jobs.stop(); schedule.stop(); remotePlays.stop(); festivals.stop();
  albumCache.flush();
  trackCache.flush();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
