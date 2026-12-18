/**
 * Music Shuffle — Anmeldung am Sync-Server über Spotify (v1.6.0)
 * Die App schickt ihr Spotify-Access-Token mit; der Server fragt bei Spotify (/v1/me), wem es gehört,
 * und lässt nur die Spotify-User aus ALLOWED_USERS rein. Ohne ALLOWED_USERS ist die API gesperrt
 * (v2.1.1, außer ALLOW_OPEN=1 für Tests).
 */
'use strict';

const crypto = require('crypto');

function createAuth({ allowedUsers, authEnabled, allowOpen, meUrl, ttl }) {
  // ── ANMELDUNG ÜBER SPOTIFY ────────────────────────────────
  // Token → Spotify-User wird 10 min gemerkt (ungültige Tokens 1 min), damit nicht
  // jeder Request bei Spotify nachfragt. Höchstens 30 Prüfungen pro Minute —
  // sonst könnte man den Server als Verstärker gegen Spotify missbrauchen.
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
      const r = await fetch(meUrl, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
      if (r.ok) {
        const me = await r.json();
        const user = String(me.id || '').toLowerCase();
        result = { user, status: allowedUsers.includes(user) ? 200 : 403, exp: now + ttl, verifiedAt: now };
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
    if (!authEnabled) return allowOpen ? { status: 200, user: null } : { status: 503, code: 'NO_ALLOWED_USERS' };
    const m = /^Bearer\s+([A-Za-z0-9._~+/=-]{20,2048})$/.exec(req.headers.authorization || '');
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

  return { authenticate, clientKey, AUTH_ERRORS, NO_USERS_ERROR };
}

module.exports = { createAuth };
