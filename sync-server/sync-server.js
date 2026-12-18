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

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { createGrantStore } = require('./spotify-grant');
const { createPlaylistJobs, createPlaylistMemory, createPlaylistSchedule, createRemotePlays } = require('./playlist-job');

const PORT = process.env.PORT || 3001;
const DATA_DIR        = process.env.DATA_DIR        || '/data';
const DATA_FILE       = process.env.DATA_FILE       || path.join(DATA_DIR, 'lists.json');
const STATS_FILE      = process.env.STATS_FILE      || path.join(DATA_DIR, 'stats.json');
const CACHE_FILE      = process.env.CACHE_FILE      || path.join(DATA_DIR, 'cache.json');
const BLACKLIST_FILE  = process.env.BLACKLIST_FILE  || path.join(DATA_DIR, 'blacklist.json');
const TRACKS_FILE     = process.env.TRACKS_FILE     || path.join(DATA_DIR, 'tracks.json');
const HISTORY_FILE    = process.env.HISTORY_FILE    || path.join(DATA_DIR, 'track-history.json');
const CONFIG_FILE     = process.env.CONFIG_FILE     || path.join(DATA_DIR, 'config.js');
const GRANT_FILE      = process.env.GRANT_FILE      || path.join(DATA_DIR, 'spotify-grant.json');
const JOB_FILE        = process.env.JOB_FILE        || path.join(DATA_DIR, 'playlist-job.json');
const MEMORY_FILE     = process.env.MEMORY_FILE     || path.join(DATA_DIR, 'playlist-memory.json');
const SCHEDULE_FILE   = process.env.SCHEDULE_FILE   || path.join(DATA_DIR, 'playlist-schedule.json');
const REMOTE_FILE     = process.env.REMOTE_FILE     || path.join(DATA_DIR, 'remote-plays.json');
const TEST_HOOKS      = process.env.TEST_HOOKS === '1'; // nur Tests: Zeitplan/Abfrage sofort auslösen

// Web-App (optional): Ordner mit index.html, js/, icons/ … — im Container /app/web
const WEB_DIR  = process.env.WEB_DIR ? path.resolve(process.env.WEB_DIR) : null;
const WEB_BASE = '/music-shuffle/';

// Version = Version der ausgelieferten App (eine Quelle: APP_VERSION in js/core.js)
const SERVER_VERSION = '1.7.0';
const VERSION = (() => {
  try {
    const core = fs.readFileSync(path.join(WEB_DIR || path.join(__dirname, '..'), 'js', 'core.js'), 'utf8');
    return /const APP_VERSION = '([\d.]+)'/.exec(core)?.[1] || SERVER_VERSION;
  } catch { return SERVER_VERSION; }
})();

// ── SICHERHEIT ───────────────────────────────────────────
// ALLOWED_USERS:   Spotify-User-IDs, kommagetrennt (z.B. "kampfmade")
// ALLOWED_ORIGINS: erlaubte App-Adressen für CORS, kommagetrennt
//                  (z.B. "https://shuffle.jem.rocks:8443") — Standard "*"
const ALLOWED_USERS   = (process.env.ALLOWED_USERS || '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '*').split(',').map(x => x.trim().replace(/\/+$/, '')).filter(Boolean);
const SPOTIFY_ME_URL  = process.env.SPOTIFY_ME_URL || 'https://api.spotify.com/v1/me'; // für Tests überschreibbar
const SPOTIFY_API_URL   = process.env.SPOTIFY_API_URL   || 'https://api.spotify.com/v1';           // Playlist-Job
const SPOTIFY_TOKEN_URL = process.env.SPOTIFY_TOKEN_URL || 'https://accounts.spotify.com/api/token'; // Server-Zugang
const JOB_MIN_INTERVAL  = Number(process.env.JOB_MIN_INTERVAL_MS) >= 0 && process.env.JOB_MIN_INTERVAL_MS !== undefined
  ? Number(process.env.JOB_MIN_INTERVAL_MS) : 4000; // Abstand der Job-Anfragen (v1.10.0: 4 s, schont das Kontingent; Tests: 0)
// Wie lange ein bestätigter Login gemerkt wird (Standard 10 min; kürzer nur für Tests)
const AUTH_TTL = Number(process.env.AUTH_TTL_MS) > 0 ? Number(process.env.AUTH_TTL_MS) : 10 * 60000;
const AUTH_ENABLED    = ALLOWED_USERS.length > 0;
// v2.1.1: ohne ALLOWED_USERS ist die API gesperrt (fail closed) — offen nur mit ausdrücklichem ALLOW_OPEN=1
// (lokale Tests/Entwicklung). Vorher lief sie dann offen für jeden, der die Adresse kennt.
const ALLOW_OPEN      = process.env.ALLOW_OPEN === '1';
// Notschalter (v2.1.3): CSP_REPORT_ONLY=1 in data/.env schickt die strenge CSP wieder nur als
// „Report-Only" (meldet statt zu blockieren), falls sie nach einer Spotify-Änderung etwas sperrt.
const CSP_REPORT_ONLY = process.env.CSP_REPORT_ONLY === '1';

// Album- und Songlisten höchstens 30 Tage (Spotify Developer Terms IV.3, v2.0.0: Inhalte nicht dauerhaft
// speichern). Die App fragt nach 7 bzw. 21 Tagen neu; scheitert das, gilt der alte Stand bis Tag 30.
const CACHE_KEEP    = 30 * 24 * 60 * 60 * 1000;
const GZIP_MIN      = 16 * 1024;             // größere JSON-Antworten (v.a. /api/tracks) komprimiert senden
const MAX_BODY      = 20 * 1024 * 1024;      // 20 MB
const CACHE_FLUSH_MS = 2000;                 // Cache-Schreibvorgänge bündeln

// ── DATEI-HELFER ─────────────────────────────────────────
function readJSON(file, fallback) {
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    console.error(`[Sync] Fehler beim Laden von ${path.basename(file)}:`, err.message);
  }
  return fallback();
}

// Atomar: erst in tmp-Datei schreiben, dann umbenennen (rename ist atomar).
function writeJSON(file, data, pretty = true) {
  try {
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    data.updatedAt = new Date().toISOString();
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, file);
    return true;
  } catch (err) {
    console.error(`[Sync] Fehler beim Speichern von ${path.basename(file)}:`, err.message);
    return false;
  }
}

const loadData      = () => readJSON(DATA_FILE,      () => ({ lists: [], updatedAt: null }));
const saveData      = d  => writeJSON(DATA_FILE, d);
const loadStats     = () => readJSON(STATS_FILE,     () => ({ plays: [], shuffles: 0, updatedAt: null }));
const saveStats     = d  => writeJSON(STATS_FILE, d, false);
const loadBlacklist = () => readJSON(BLACKLIST_FILE, () => ({ blacklist: [], updatedAt: null }));
const saveBlacklist = d  => writeJSON(BLACKLIST_FILE, d);
const loadHistory   = () => readJSON(HISTORY_FILE,   () => ({ history: {}, updatedAt: null }));
const saveHistory   = d  => writeJSON(HISTORY_FILE, d, false);

// ── SLIM (nur Felder, die die App nutzt) ─────────────────
const slimImages = imgs => (Array.isArray(imgs) ? imgs : []).map(i => ({ url: i?.url, width: i?.width, height: i?.height }));

function slimAlbum(a) {
  if (!a || typeof a !== 'object') return a;
  return { id: a.id, name: a.name, album_type: a.album_type, release_date: a.release_date,
    total_tracks: a.total_tracks, images: slimImages(a.images) };
}

function slimTrack(t) {
  if (!t || typeof t !== 'object') return t;
  return {
    id: t.id, name: t.name, uri: t.uri, duration_ms: t.duration_ms,
    track_number: t.track_number, disc_number: t.disc_number, explicit: t.explicit === true,
    artists: (t.artists || []).map(a => ({ id: a?.id, name: a?.name })),
    albumArt: t.albumArt || '',
    album: t.album ? { id: t.album.id, name: t.album.name, release_date: t.album.release_date,
      album_type: t.album.album_type, images: slimImages(t.album.images) } : undefined,
  };
}

// ── CACHE-STORES (im Speicher, gebündelt + kompakt geschrieben) ──
function createCacheStore(file, field, slim, ttl) {
  const loaded = readJSON(file, () => ({ cache: {}, updatedAt: null }));
  const store = { cache: {}, updatedAt: loaded.updatedAt };
  let timer = null;

  function prune() {
    const now = Date.now();
    let removed = 0;
    for (const [k, v] of Object.entries(store.cache)) {
      if (!v || !v.ts || now - v.ts > ttl || !Array.isArray(v[field])) { delete store.cache[k]; removed++; }
    }
    return removed;
  }
  function flush() {
    clearTimeout(timer); timer = null;
    prune();
    return writeJSON(file, store, false);
  }
  function scheduleFlush() {
    if (!timer) timer = setTimeout(flush, CACHE_FLUSH_MS);
  }

  // Beim Start: bestehende Einträge verschlanken + Abgelaufenes entfernen
  for (const [k, v] of Object.entries(loaded.cache || {})) {
    if (v && Array.isArray(v[field])) store.cache[k] = { [field]: v[field].map(slim), ts: v.ts };
  }
  const removed = prune();
  if (Object.keys(loaded.cache || {}).length) flush();
  console.log(`[Sync] ${path.basename(file)}: ${Object.keys(store.cache).length} Einträge geladen, ${removed} abgelaufene entfernt`);

  return {
    get data() { prune(); return store; },
    get size() { return Object.keys(store.cache).length; },
    set(key, items, ts) {
      store.cache[key] = { [field]: items.map(slim), ts: Number(ts) || Date.now() };
      scheduleFlush();
    },
    flush,
  };
}

// Antwortet Spotify beim Auffrischen nicht (Kontingent), nutzt die App den alten Stand — sonst fehlen
// Künstler und die Queue läuft leer
const albumCache = createCacheStore(CACHE_FILE,  'albums', slimAlbum, CACHE_KEEP);
const trackCache = createCacheStore(TRACKS_FILE, 'tracks', slimTrack, CACHE_KEEP);

// ── PLAYLIST FÜR UNTERWEGS AUF DEM SERVER (v1.9.0) ───────
const grant = createGrantStore({ file: GRANT_FILE, tokenUrl: SPOTIFY_TOKEN_URL, meUrl: SPOTIFY_ME_URL, allowedUsers: ALLOWED_USERS });
// Song-Gedächtnis der Playlist für unterwegs (v1.12.0): Songs früherer Playlists pro Liste
const memory = createPlaylistMemory(MEMORY_FILE);
// Weitere Nutzerdaten, die „Spotify trennen" mitlöschen muss (v2.0.0, ergänzt von späteren Funktionen)
const userExtraFiles = [];
function clearUserExtras() { for (const f of userExtraFiles) { try { fs.rmSync(f, { force: true }); } catch {} } }
const jobs = createPlaylistJobs({
  file: JOB_FILE, webDir: WEB_DIR || path.join(__dirname, '..'), grant, albumCache, trackCache, memory,
  apiBase: SPOTIFY_API_URL, minIntervalMs: JOB_MIN_INTERVAL,
  // Neue Playlist gleich in lists.json vermerken (mit Nummer im Namen, v1.11.0) — alle Geräte bekommen sie beim nächsten Sync
  setListPlaylistId(listId, playlistId, { playlistNo = null, playlistSeq = null } = {}) {
    const d = loadData();
    const l = Array.isArray(d.lists) ? d.lists.find(x => x && x.id === listId) : null;
    if (!l || l.playlistId === playlistId) return;
    l.playlistId = playlistId;
    if (playlistNo > 1) l.playlistNo = playlistNo; else delete l.playlistNo;
    if (playlistSeq > (l.playlistSeq || 1)) l.playlistSeq = playlistSeq;
    saveData({ lists: d.lists });
  },
});

// Wochenmix (v2.0.0): Job-Eingabe aus den Daten des Servers — aktuelle Liste, Blacklist, Song-Sperre
const schedule = createPlaylistSchedule({
  file: SCHEDULE_FILE, jobs,
  buildInput(s) {
    const l = (loadData().lists || []).find(x => x && x.id === s.listId);
    if (!l) throw new Error('Liste gibt es nicht mehr');
    const bl = s.blacklistEnabled ? (loadBlacklist().blacklist || []).map(b => (typeof b === 'string' ? b : b?.id)).filter(Boolean) : [];
    const lock = l.filters?.noRepeat !== false ? (loadHistory().history || {}) : {};
    let releasedAfter = null;
    if (s.recent) { const d = new Date(); d.setMonth(d.getMonth() - s.recent); releasedAfter = d.toISOString().slice(0, 10); }
    const mode = l.playlistId ? { update: 'replace', extend: 'append', roll: 'roll' }[s.mode] : 'replace'; // noch keine Playlist → erst anlegen
    return { list: l, mode, size: mode === 'roll' ? s.size : Math.max(s.size, 100), releasedAfter,
             settings: s.settings, lock, blacklist: bl, lang: s.lang, market: s.market, cover: s.cover };
  },
});
// Unterwegs gehört (v2.0.0): zuletzt gehörte Songs aus den Playlists für unterwegs
const remotePlays = createRemotePlays({ file: REMOTE_FILE, grant, memory, apiBase: SPOTIFY_API_URL });

// ── HTTP HELPERS ──────────────────────────────────────────
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", // API liefert nur JSON
  'Strict-Transport-Security': 'max-age=15552000',
};

function corsHeaders(req) {
  const h = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '600',
  };
  const origin = (req.headers.origin || '').replace(/\/+$/, '');
  if (ALLOWED_ORIGINS.includes('*')) h['Access-Control-Allow-Origin'] = '*';
  else if (origin && ALLOWED_ORIGINS.includes(origin)) { h['Access-Control-Allow-Origin'] = origin; h.Vary = 'Origin'; }
  return h;
}

function sendJSON(req, res, status, data) {
  let body = Buffer.from(JSON.stringify(data));
  const headers = { ...SECURITY_HEADERS, ...corsHeaders(req), 'Content-Type': 'application/json' };
  // Der Track-Cache hält 30 Tage und wird beim App-Start komplett geladen — komprimiert
  // ist er nur einen Bruchteil so groß (viele wiederholte Album-Angaben pro Song).
  if (body.length >= GZIP_MIN && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    body = zlib.gzipSync(body);
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = 'Accept-Encoding';
  }
  headers['Content-Length'] = body.length;
  res.writeHead(status, headers);
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isSpotifyId   = v => typeof v === 'string' && /^[A-Za-z0-9]{1,64}$/.test(v);
// v2.1.1: gespeicherte Daten grob prüfen (Form + Obergrenzen) statt beliebiges JSON abzulegen
const LIMITS = { lists: 10000, plays: 200000, blacklist: 50000 };
const isListId = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) && !['__proto__', 'constructor', 'prototype'].includes(v);
function validLists(a) {
  return Array.isArray(a) && a.length <= LIMITS.lists
    && a.every(l => isPlainObject(l) && isListId(l.id) && typeof l.name === 'string' && l.name.length <= 500);
}
const validPlays = a => Array.isArray(a) && a.length <= LIMITS.plays && a.every(isPlainObject);
const validBlacklist = a => Array.isArray(a) && a.length <= LIMITS.blacklist && a.every(b => isSpotifyId(b) || (isPlainObject(b) && isSpotifyId(b.id)));

// ── ANMELDUNG ÜBER SPOTIFY ────────────────────────────────
// Token → Spotify-User wird 10 min gemerkt (ungültige Tokens 1 min), damit nicht
// jeder Request bei Spotify nachfragt. Höchstens 30 Prüfungen pro Minute —
// sonst könnte man den Server als Verstärker gegen Spotify missbrauchen.
const crypto = require('crypto');
const _authCache = new Map();
let _verifyWindow = { start: 0, count: 0 };
// v2.1.1: zusätzlich pro Absender (10/min) — sonst kann ein Fremder mit Zufalls-Tokens das gemeinsame
// Budget leerräumen, und das neue Token des echten Nutzers wird nicht mehr geprüft (Aussperren)
const VERIFY_PER_CLIENT = 10, VERIFY_GLOBAL = 60;
const _verifyByClient = new Map();

// ── SPOTIFY-STÖRUNG BEI DER LOGIN-PRÜFUNG — v1.9.2 ─────────
// Spotify sperrt pro Freigabe, nicht die ganze App: Am 08.12.2026 war der Server-Zugang
// (Playlist-Job) 24 h gesperrt, während der Browser normal weiterlief. Eine Sperre des Jobs
// bremst die Login-Prüfung deshalb nicht. Antwortet /v1/me selbst mit 429/5xx oder gar
// nicht, gelten Logins, die in den letzten 2 h bestätigt wurden, weiter (dann höchstens
// eine Nachfrage pro Minute und Token).
async function verifySpotifyToken(token, client = '') {
  const key = crypto.createHash('sha256').update(token).digest('hex');
  const hit = _authCache.get(key);
  const now = Date.now();
  if (hit && hit.exp > now) return hit;
  const grace = () => {
    if (hit && hit.status === 200 && now - hit.verifiedAt < 2 * 3600e3) { hit.exp = now + 60000; return hit; }
    return { status: 503 }; // nicht cachen
  };

  if (now - _verifyWindow.start > 60000) { _verifyWindow = { start: now, count: 0 }; _verifyByClient.clear(); }
  const mine = (_verifyByClient.get(client) || 0) + 1;
  if (_verifyByClient.size < 10000) _verifyByClient.set(client, mine);
  if (mine > VERIFY_PER_CLIENT || ++_verifyWindow.count > VERIFY_GLOBAL) return { status: 429 };

  let result;
  try {
    const r = await fetch(SPOTIFY_ME_URL, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
    if (r.ok) {
      const me = await r.json();
      const user = String(me.id || '').toLowerCase();
      result = { user, status: ALLOWED_USERS.includes(user) ? 200 : 403, exp: now + AUTH_TTL, verifiedAt: now };
    } else if (r.status === 401) {
      result = { status: 401, exp: now + 60000 };
    } else {
      if (r.status === 429) console.warn(`[Sync] Login-Prüfung: Spotify antwortet 429 (Retry-After ${r.headers.get('retry-after') || '-'} s)`);
      return grace(); // Spotify gestört/gesperrt
    }
  } catch { return grace(); }

  if (_authCache.size > 500) _authCache.delete(_authCache.keys().next().value);
  _authCache.set(key, result);
  return result;
}

async function authenticate(req) {
  if (!AUTH_ENABLED) return ALLOW_OPEN ? { status: 200, user: null } : { status: 503, code: 'NO_ALLOWED_USERS' };
  const m = /^Bearer\s+([A-Za-z0-9._~+\/=-]{20,2048})$/.exec(req.headers.authorization || '');
  if (!m) return { status: 401 };
  return verifySpotifyToken(m[1], clientKey(req));
}

// Absender für das Prüf-Budget: hinter dem Reverse Proxy (Verbindung von localhost/privatem Netz)
// der letzte Eintrag in X-Forwarded-For — den setzt der Proxy selbst, davor kann der Client fälschen.
const PRIVATE_IP = /^(::1|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::ffff:(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)|f[cd])/i;
function clientKey(req) {
  const addr = req.socket?.remoteAddress || '';
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  return (PRIVATE_IP.test(addr) && xff.length ? xff[xff.length - 1] : addr).slice(0, 64);
}

const AUTH_ERRORS = {
  401: 'Nicht angemeldet — Spotify-Token fehlt oder ist abgelaufen',
  403: 'Dieser Spotify-Account ist nicht freigeschaltet (ALLOWED_USERS)',
  429: 'Zu viele Anmeldeversuche — bitte kurz warten',
  503: 'Spotify zur Prüfung der Anmeldung nicht erreichbar',
};
const NO_USERS_ERROR = 'Sync-Server gesperrt: ALLOWED_USERS ist nicht gesetzt (data/.env, siehe DEPLOY.md)';

// ── WEB-APP AUSLIEFERN ────────────────────────────────────
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};
const STATIC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Die volle CSP steht im <meta> von index.html; frame-ancestors geht nur als Header (v2.1.1)
  'Content-Security-Policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  'Strict-Transport-Security': 'max-age=15552000',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

// ── STRENGE CSP — v2.1.2 Probelauf (Report-Only), seit v2.1.3 durchgesetzt (Header zu index.html).
// Gegenüber der Grund-CSP im <meta> von index.html: keine Inline-Styles, Verbindungen nur zu
// Spotify und zum Sync-Server, Frames nur vom Spotify-Player. Beide gelten — es zählt die strengere.
// Netzwerk-Mitschnitt im Echtbetrieb (18.12.2026): die Seite selbst spricht nur mit sich, api.spotify.com,
// i.scdn.co (Bilder) und sdk.scdn.co; Audio/Lizenz/Dealer laufen im Player-iframe mit eigener CSP.
// Der Sync-Server aus config.js (syncUrl) wird automatisch erlaubt.
let _syncOriginCache = { mtime: 0, origin: '' };
function syncOriginFromConfig() {
  try {
    const st = fs.statSync(CONFIG_FILE);
    if (st.mtimeMs === _syncOriginCache.mtime) return _syncOriginCache.origin;
    let origin = '';
    for (const line of fs.readFileSync(CONFIG_FILE, 'utf8').split('\n')) {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue; // auskommentierte Zeilen zählen nicht
      const m = /\bsyncUrl\s*:\s*(['"])(.*?)\1/.exec(line);
      if (m) { try { const u = new URL(m[2]); if (/^https?:$/.test(u.protocol)) origin = u.origin; } catch {} break; }
    }
    _syncOriginCache = { mtime: st.mtimeMs, origin };
    return origin;
  } catch { return ''; }
}
function strictCsp() {
  const sync = syncOriginFromConfig();
  return [
    "default-src 'self'", "script-src 'self' https://sdk.scdn.co", "style-src 'self'",
    "img-src 'self' https: data: blob:", "media-src 'self' blob: https:",
    `connect-src 'self' https://api.spotify.com https://accounts.spotify.com${sync ? ' ' + sync : ''}`,
    'frame-src https://sdk.scdn.co', "worker-src 'self'", "manifest-src 'self'", "font-src 'self' data:",
    "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ');
}

function sendStatic(req, res, file, { cache = 'no-cache' } = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, STATIC_HEADERS); return res.end('Not found'); }
    const isHtml = path.extname(file).toLowerCase() === '.html';
    res.writeHead(200, {
      ...STATIC_HEADERS,
      ...(isHtml ? (CSP_REPORT_ONLY ? { 'Content-Security-Policy-Report-Only': strictCsp() } : { 'Content-Security-Policy': strictCsp() }) : {}),
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cache,
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, STATIC_HEADERS); return res.end(); }
  if (!WEB_DIR) { res.writeHead(404, STATIC_HEADERS); return res.end('Not found'); }
  if (pathname === '/' || pathname === '/music-shuffle') {
    res.writeHead(301, { ...STATIC_HEADERS, Location: WEB_BASE }); return res.end();
  }
  if (!pathname.startsWith(WEB_BASE)) { res.writeHead(404, STATIC_HEADERS); return res.end('Not found'); }

  let rel;
  try { rel = decodeURIComponent(pathname.slice(WEB_BASE.length)); }
  catch { res.writeHead(400, STATIC_HEADERS); return res.end(); }
  if (rel === '' ) rel = 'index.html';
  // Keine versteckten Dateien, kein Ausbruch aus WEB_DIR
  if (rel.includes('\0') || rel.split('/').some(seg => seg.startsWith('.'))) { res.writeHead(404, STATIC_HEADERS); return res.end('Not found'); }

  // Konfiguration der Installation liegt in DATA_DIR, nicht im Code
  if (rel === 'config.js') return sendStatic(req, res, CONFIG_FILE);

  const file = path.resolve(WEB_DIR, rel);
  if (!file.startsWith(WEB_DIR + path.sep)) { res.writeHead(404, STATIC_HEADERS); return res.end('Not found'); }
  // Icons ändern sich selten → 1 Tag cachen; Code immer neu prüfen (Service Worker ist network-first)
  const cache = /^icons\//.test(rel) || /\.(png|ico)$/.test(rel) ? 'public, max-age=86400' : 'no-cache';
  sendStatic(req, res, file, { cache });
}

// ── SERVER ────────────────────────────────────────────────
const server = http.createServer(async (req, res) => {
  let pathname, query;
  try { ({ pathname, searchParams: query } = new URL(req.url, 'http://localhost')); }
  catch { res.writeHead(400, SECURITY_HEADERS); res.end(); return; } // kaputte URL darf den Server nicht abschießen

  // ── Web-App (alles außer /api/) ─────────────────────────
  if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);

  if (pathname !== '/api/health') console.log(`[Sync] ${req.method} ${pathname}`);

  // CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...SECURITY_HEADERS, ...corsHeaders(req) });
    res.end();
    return;
  }

  try {
    const auth = await authenticate(req);

    // ── Health: ohne Anmeldung nur Status/Version, mit Anmeldung alle Zähler
    if (req.method === 'GET' && pathname === '/api/health') {
      if (auth.status !== 200) return sendJSON(req, res, 200, { status: 'ok', version: VERSION, auth: AUTH_ENABLED ? 'on' : ALLOW_OPEN ? 'off' : 'missing' });
      const data      = loadData();
      const stats     = loadStats();
      const blacklist = loadBlacklist();
      const history   = loadHistory();
      return sendJSON(req, res, 200, {
        status: 'ok',
        version: VERSION,
        auth:         AUTH_ENABLED ? 'on' : ALLOW_OPEN ? 'off' : 'missing',
        lists:        data.lists?.length || 0,
        plays:        stats.plays?.length || 0,
        blacklist:    blacklist.blacklist?.length || 0,
        trackHistory: Object.keys(history.history || {}).length,
        albumCache:   albumCache.size,
        trackCache:   trackCache.size,
        updatedAt:    data.updatedAt,
      });
    }

    // ── Alles andere nur mit gültiger Anmeldung
    if (pathname.startsWith('/api/') && auth.status !== 200) {
      return sendJSON(req, res, auth.status, auth.code === 'NO_ALLOWED_USERS' ? { error: NO_USERS_ERROR, code: auth.code } : { error: AUTH_ERRORS[auth.status] || 'Nicht erlaubt' });
    }

    // ── Listen
    if (pathname === '/api/lists') {
      if (req.method === 'GET') return sendJSON(req, res, 200, loadData());
      if (req.method === 'POST') {
        const body = await readBody(req);
        if (!validLists(body.lists)) return sendJSON(req, res, 400, { error: 'Invalid data — lists array required (id, name)' });
        const ok = saveData({ lists: body.lists });
        return sendJSON(req, res, ok ? 200 : 500, ok ? { success: true, count: body.lists.length } : { error: 'Speichern fehlgeschlagen' });
      }
      if (req.method === 'DELETE') return sendJSON(req, res, 200, { success: saveData({ lists: [] }) });
    }

    // ── Stats
    if (pathname === '/api/stats') {
      if (req.method === 'GET') return sendJSON(req, res, 200, loadStats());
      if (req.method === 'POST') {
        const body = await readBody(req);
        if (!validPlays(body.plays) || !Number.isFinite(body.shuffles) || body.shuffles < 0) {
          return sendJSON(req, res, 400, { error: 'Invalid data — plays array and shuffles number required' });
        }
        const ok = saveStats({ plays: body.plays, shuffles: body.shuffles });
        return sendJSON(req, res, ok ? 200 : 500, ok ? { success: true, plays: body.plays.length } : { error: 'Speichern fehlgeschlagen' });
      }
    }

    // ── Album-Cache
    if (pathname === '/api/cache') {
      if (req.method === 'GET') return sendJSON(req, res, 200, albumCache.data);
      if (req.method === 'POST') {
        const body = await readBody(req);
        if (!isSpotifyId(body.artistId) || !Array.isArray(body.albums)) return sendJSON(req, res, 400, { error: 'Invalid data — artistId and albums required' });
        // Leere Listen sind fast immer ein fehlgeschlagener Abruf → nicht speichern
        if (!body.albums.length) return sendJSON(req, res, 200, { success: true, skipped: 'empty' });
        albumCache.set(body.artistId, body.albums, body.ts);
        return sendJSON(req, res, 200, { success: true });
      }
    }

    // ── Track-Cache
    if (pathname === '/api/tracks') {
      if (req.method === 'GET') return sendJSON(req, res, 200, trackCache.data);
      if (req.method === 'POST') {
        const body = await readBody(req);
        if (!isSpotifyId(body.albumId) || !Array.isArray(body.tracks)) return sendJSON(req, res, 400, { error: 'Invalid data — albumId and tracks required' });
        if (!body.tracks.length) return sendJSON(req, res, 200, { success: true, skipped: 'empty' });
        trackCache.set(body.albumId, body.tracks, body.ts);
        return sendJSON(req, res, 200, { success: true });
      }
    }

    // ── Track-History (Sperre pro Artist)
    if (pathname === '/api/track-history') {
      if (req.method === 'GET') return sendJSON(req, res, 200, loadHistory());
      if (req.method === 'POST') {
        const body = await readBody(req);
        if (!isPlainObject(body.history)) return sendJSON(req, res, 400, { error: 'Invalid data — history object required' });
        // Nur gültige Einträge { artistId: [trackIds] } übernehmen
        const history = {};
        for (const [k, v] of Object.entries(body.history)) {
          if (isSpotifyId(k) && Array.isArray(v)) history[k] = v.filter(isSpotifyId);
        }
        const ok = saveHistory({ history });
        return sendJSON(req, res, ok ? 200 : 500, { success: ok });
      }
    }

    // ── Server-Zugang zu Spotify (v1.9.0) — Tokens verlassen den Server nie
    if (pathname === '/api/spotify/grant') {
      if (req.method === 'GET') return sendJSON(req, res, 200, grant.status());
      if (req.method === 'POST') {
        const b = await readBody(req);
        const ok = (v, re) => typeof v === 'string' && re.test(v);
        if (!ok(b.code, /^[A-Za-z0-9._~-]{10,2048}$/) || !ok(b.codeVerifier, /^[A-Za-z0-9._~-]{43,128}$/)
            || !ok(b.clientId, /^[A-Za-z0-9]{10,64}$/) || !ok(b.redirectUri, /^https?:\/\/[^\s]{1,300}$/)) {
          return sendJSON(req, res, 400, { error: 'Invalid data — code, codeVerifier, clientId, redirectUri required' });
        }
        try { return sendJSON(req, res, 200, await grant.exchange({ ...b, requester: auth.user })); }
        catch (err) { return sendJSON(req, res, err.code === 'WRONG_USER' ? 403 : 502, { error: err.message, code: err.code || 'TOKEN_FAILED' }); }
      }
      if (req.method === 'DELETE') {
        if (jobs.active()) jobs.cancel();
        grant.remove();
        return sendJSON(req, res, 200, grant.status());
      }
    }

    // ── Playlist für unterwegs als Server-Job (v1.9.0)
    if (pathname === '/api/playlist-job') {
      if (req.method === 'GET') return sendJSON(req, res, 200, jobs.status());
      if (req.method === 'POST') {
        if (!grant.status().connected) return sendJSON(req, res, 412, { error: 'Server ist nicht mit Spotify verbunden', code: 'NO_GRANT' });
        const b = await readBody(req);
        try { return sendJSON(req, res, 202, jobs.start(b, { user: auth.user })); }
        catch (err) { return sendJSON(req, res, err.code === 'JOB_RUNNING' ? 409 : 400, { error: err.message, code: err.code || 'BAD_INPUT', ...jobs.status() }); }
      }
      // läuft → abbrechen, fertig → als gesehen abhaken
      if (req.method === 'DELETE') return sendJSON(req, res, 200, jobs.cancel());
    }

    // ── Spotify trennen: alle Nutzerdaten löschen (Spotify Developer Terms V.8 / Policy, v2.0.0).
    //    Listen, Statistik, Blacklist, Verlauf, Song-Gedächtnis, Zeitpläne, Job, Server-Zugang.
    //    Album-/Songlisten-Cache sind keine Nutzerdaten (verfallen ohnehin nach 30 Tagen).
    if (pathname === '/api/user-data' && req.method === 'DELETE') {
      jobs.clear();
      grant.remove();
      memory.resetAll();
      schedule.clear();
      remotePlays.clear();
      clearUserExtras();
      const ok = saveData({ lists: [] }) && saveStats({ plays: [], shuffles: 0 }) && saveBlacklist({ blacklist: [] }) && saveHistory({ history: {} });
      console.warn(`[Sync] Spotify getrennt — alle Nutzerdaten gelöscht (${auth.user || 'ohne Anmeldung'})`);
      return sendJSON(req, res, ok ? 200 : 500, ok ? { success: true } : { error: 'Löschen fehlgeschlagen' });
    }

    // ── Wochenmix (v2.0.0): GET → { schedules }, PUT { listId, weekday, hour, tz, mode, size, recent, … }, DELETE ?listId=
    if (pathname === '/api/playlist-schedule') {
      if (req.method === 'GET') return sendJSON(req, res, 200, { schedules: schedule.list() });
      if (req.method === 'PUT') {
        const b = await readBody(req);
        try { return sendJSON(req, res, 200, { schedule: schedule.put(b, auth.user || null) }); }
        catch (err) { return sendJSON(req, res, 400, { error: err.message }); }
      }
      if (req.method === 'DELETE') { schedule.remove(query.get('listId') || ''); return sendJSON(req, res, 200, { success: true }); }
    }

    // ── Unterwegs gehört (v2.0.0): GET → { plays }, DELETE ?until=<ts> → bis dahin übernommen
    if (pathname === '/api/remote-plays') {
      if (req.method === 'GET') return sendJSON(req, res, 200, { plays: remotePlays.list() });
      if (req.method === 'DELETE') { remotePlays.ack(Number(query.get('until')) || 0); return sendJSON(req, res, 200, { success: true }); }
    }

    // nur Tests: Zeitplan-Takt / Abfrage sofort auslösen
    if (TEST_HOOKS && pathname === '/api/_test/tick' && req.method === 'POST') { schedule.tick(Number(query.get('now')) || Date.now()); return sendJSON(req, res, 200, jobs.status()); }
    if (TEST_HOOKS && pathname === '/api/_test/poll' && req.method === 'POST') return sendJSON(req, res, 200, { added: await remotePlays.poll() });

    // ── Song-Gedächtnis der Playlist für unterwegs (v1.12.0)
    //    GET ?listId=…[&playlistId=…] → { songs, ids, playlistIds }; POST { listId, playlistId, tracks, ids, append }
    //    (Playlist im Browser erzeugt); DELETE ?listId=… → „Gedächtnis zurücksetzen"
    if (pathname === '/api/playlist-memory') {
      const listId = query.get('listId') || '';
      if (req.method === 'GET') {
        if (!isListId(listId)) return sendJSON(req, res, 400, { error: 'listId fehlt' });
        return sendJSON(req, res, 200, { listId, ...memory.get(listId, query.get('playlistId')) });
      }
      if (req.method === 'POST') {
        const b = await readBody(req);
        const ok = memory.record(b.listId, b.playlistId, { tracks: b.tracks, all: b.ids }, { append: b.append === true });
        return sendJSON(req, res, ok ? 200 : 400, ok ? { success: true, songs: memory.get(b.listId).songs } : { error: 'listId fehlt' });
      }
      if (req.method === 'DELETE') {
        if (!isListId(listId)) return sendJSON(req, res, 400, { error: 'listId fehlt' });
        memory.reset(listId);
        return sendJSON(req, res, 200, { success: true, songs: 0 });
      }
    }

    // ── Blacklist
    if (pathname === '/api/blacklist') {
      if (req.method === 'GET') return sendJSON(req, res, 200, loadBlacklist());
      if (req.method === 'POST') {
        const body = await readBody(req);
        if (!validBlacklist(body.blacklist)) return sendJSON(req, res, 400, { error: 'Invalid data — blacklist array of track IDs required' });
        const ok = saveBlacklist({ blacklist: body.blacklist });
        return sendJSON(req, res, ok ? 200 : 500, ok ? { success: true, count: body.blacklist.length } : { error: 'Speichern fehlgeschlagen' });
      }
    }

    sendJSON(req, res, 404, { error: 'Not found' });
  } catch (err) {
    // Nur bekannte Fehler beim Namen nennen, interne Details (Stacktraces, Feldnamen) bleiben im Log (v2.1.1)
    if (err.message === 'Body too large') return sendJSON(req, res, 413, { error: 'Body too large' });
    if (err.message === 'Invalid JSON') return sendJSON(req, res, 400, { error: 'Invalid JSON' });
    console.error(`[Sync] Fehler bei ${req.method} ${pathname}:`, err?.stack || err);
    sendJSON(req, res, 500, { error: 'Interner Fehler' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[Sync] Music Shuffle Sync-Server läuft auf Port ${PORT}`);
  console.log(`[Sync] Datei: ${DATA_FILE}`);
  console.log(`[Sync] Health: http://localhost:${PORT}/api/health`);
  console.log(WEB_DIR ? `[Sync] Web-App v${VERSION}: http://localhost:${PORT}${WEB_BASE} (aus ${WEB_DIR})` : '[Sync] Ohne Web-App (WEB_DIR nicht gesetzt)');
  if (AUTH_ENABLED) console.log(`[Sync] Anmeldung aktiv — erlaubte Spotify-User: ${ALLOWED_USERS.join(', ')}`);
  else if (ALLOW_OPEN) console.warn('[Sync] ⚠ WARNUNG: ALLOW_OPEN=1 ohne ALLOWED_USERS — jeder, der die URL kennt, kann Daten lesen, ändern und löschen!');
  else console.error('[Sync] ⚠ ALLOWED_USERS nicht gesetzt — Sync-API gesperrt. In data/.env eintragen (siehe DEPLOY.md).');
  if (ALLOWED_ORIGINS.includes('*')) console.warn('[Sync] ⚠ ALLOWED_ORIGINS nicht gesetzt — CORS für alle Webseiten offen');
  const g = grant.status();
  console.log(g.connected ? `[Sync] Server-Zugang zu Spotify: verbunden (${g.user})` : '[Sync] Server-Zugang zu Spotify: nicht verbunden (Playlist für unterwegs läuft dann im Browser)');
  jobs.resume(); // angefangene Playlist nach Neustart/Update fortsetzen
  if (!TEST_HOOKS) { schedule.start(); remotePlays.start(); } // Wochenmix + Unterwegs gehört (v2.0.0)
});

// Letzte Sicherung: ein unerwarteter Fehler in einem Request beendet nicht den ganzen Server
process.on('unhandledRejection', err => console.error('[Sync] Unerwarteter Fehler:', err?.message || err));

function shutdown() {
  console.log('[Sync] Stopping...');
  jobs.stop(); schedule.stop(); remotePlays.stop();
  albumCache.flush();
  trackCache.flush();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
