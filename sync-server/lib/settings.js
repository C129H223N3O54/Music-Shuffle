/**
 * Music Shuffle — Konfiguration des Sync-Servers aus Umgebungsvariablen (data/.env, docker-compose.yml)
 */
'use strict';

const fs = require('fs');
const path = require('path');

const SERVER_VERSION = '1.7.0';

function loadConfig(env = process.env) {
  const DATA_DIR = env.DATA_DIR || '/data';
  const file = (name, def) => env[name] || path.join(DATA_DIR, def);
  // Web-App (optional): Ordner mit index.html, js/, icons/ … — im Container /app/web
  const webDir = env.WEB_DIR ? path.resolve(env.WEB_DIR) : null;
  // ALLOWED_USERS:   Spotify-User-IDs, kommagetrennt (z.B. "kampfmade")
  // ALLOWED_ORIGINS: erlaubte App-Adressen für CORS, kommagetrennt (z.B. "https://shuffle.jem.rocks") — Standard "*"
  const allowedUsers = (env.ALLOWED_USERS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);

  return Object.freeze({
    port: env.PORT || 3001,
    dataDir: DATA_DIR,
    files: Object.freeze({
      lists:     file('DATA_FILE',      'lists.json'),
      stats:     file('STATS_FILE',     'stats.json'),
      cache:     file('CACHE_FILE',     'cache.json'),
      blacklist: file('BLACKLIST_FILE', 'blacklist.json'),
      tracks:    file('TRACKS_FILE',    'tracks.json'),
      history:   file('HISTORY_FILE',   'track-history.json'),
      config:    file('CONFIG_FILE',    'config.js'),
      grant:     file('GRANT_FILE',     'spotify-grant.json'),
      job:       file('JOB_FILE',       'playlist-job.json'),
      memory:    file('MEMORY_FILE',    'playlist-memory.json'),
      schedule:  file('SCHEDULE_FILE',  'playlist-schedule.json'),
      remote:    file('REMOTE_FILE',    'remote-plays.json'),
      festivals: file('FESTIVAL_FILE',  'festivals.json'),
    }),
    testHooks: env.TEST_HOOKS === '1', // nur Tests: Zeitplan/Abfrage sofort auslösen
    webDir,
    webBase: '/music-shuffle/',
    // Version = Version der ausgelieferten App (eine Quelle: APP_VERSION in js/core.js)
    version: (() => {
      try {
        const core = fs.readFileSync(path.join(webDir || path.join(__dirname, '..', '..'), 'js', 'core.js'), 'utf8');
        return /const APP_VERSION = '([\d.]+)'/.exec(core)?.[1] || SERVER_VERSION;
      } catch { return SERVER_VERSION; }
    })(),
    allowedUsers,
    allowedOrigins: (env.ALLOWED_ORIGINS || '*').split(',').map(x => x.trim().replace(/\/+$/, '')).filter(Boolean),
    authEnabled: allowedUsers.length > 0,
    // v2.1.1: ohne ALLOWED_USERS ist die API gesperrt (fail closed) — offen nur mit ausdrücklichem ALLOW_OPEN=1
    allowOpen: env.ALLOW_OPEN === '1',
    // Notschalter (v2.1.3): CSP_REPORT_ONLY=1 schickt die strenge CSP nur als „Report-Only"
    cspReportOnly: env.CSP_REPORT_ONLY === '1',
    // Wie lange ein bestätigter Login gemerkt wird (Standard 10 min; kürzer nur für Tests)
    authTtl: Number(env.AUTH_TTL_MS) > 0 ? Number(env.AUTH_TTL_MS) : 10 * 60000,
    spotify: Object.freeze({
      me:    env.SPOTIFY_ME_URL    || 'https://api.spotify.com/v1/me',             // für Tests überschreibbar
      api:   env.SPOTIFY_API_URL   || 'https://api.spotify.com/v1',                // Playlist-Job
      token: env.SPOTIFY_TOKEN_URL || 'https://accounts.spotify.com/api/token',    // Server-Zugang
    }),
    // Abstand der Job-Anfragen (v1.10.0: 4 s, schont das Kontingent; Tests: 0)
    jobMinInterval: Number(env.JOB_MIN_INTERVAL_MS) >= 0 && env.JOB_MIN_INTERVAL_MS !== undefined ? Number(env.JOB_MIN_INTERVAL_MS) : 4000,
    // Album- und Songlisten höchstens 30 Tage (Spotify Developer Terms IV.3, v2.0.0). Die App fragt nach
    // 7 bzw. 21 Tagen neu; scheitert das, gilt der alte Stand bis Tag 30.
    cacheKeep: 30 * 24 * 60 * 60 * 1000,
    gzipMin: 16 * 1024,            // größere JSON-Antworten (v.a. /api/tracks) komprimiert senden
    maxBody: 20 * 1024 * 1024,     // 20 MB
    cacheFlushMs: 2000,            // Cache-Schreibvorgänge bündeln
  });
}

module.exports = { loadConfig };
