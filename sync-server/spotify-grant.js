/**
 * Music Shuffle — eigener Spotify-Zugang des Servers (v1.9.0)
 *
 * Wofür: Die Playlist für unterwegs läuft auf dem Server weiter, auch wenn die App
 * zu ist. Dafür braucht der Server ein eigenes Refresh-Token. Das des Browsers kann er
 * nicht mitbenutzen: Spotify gibt bei PKCE mit jeder Erneuerung ein neues Refresh-Token
 * aus und macht das alte ungültig — der Browser würde dabei abgemeldet.
 *
 * Ablauf: Die App startet eine zweite Spotify-Freigabe (nur Playlist-Rechte) und
 * schickt den Code + PKCE-Verifier hierher. Der Server tauscht ihn selbst ein, prüft,
 * dass der Zugang demselben (erlaubten) Spotify-User gehört, und speichert ihn in
 * data/spotify-grant.json (nur für den Container-User lesbar). Tokens verlassen den
 * Server nie wieder — /api/spotify/grant meldet nur „verbunden ja/nein".
 *
 * Spotify-Refresh-Tokens laufen nach 6 Monaten ab (invalid_grant) → „neu verbinden".
 */
'use strict';

const fs = require('fs');
const path = require('path');

const RENEW_AFTER_MS = 182 * 24 * 3600e3; // Spotify: Refresh-Tokens gelten 6 Monate
// v2.0.0: + zuletzt gehört („Unterwegs gehört") und Bild-Upload (eigenes Cover der Playlist für unterwegs)
const SCOPES = 'playlist-modify-private playlist-modify-public user-read-recently-played ugc-image-upload';

function createGrantStore({ file, tokenUrl, meUrl, allowedUsers = [], log = console }) {
  let grant = null;
  try { if (fs.existsSync(file)) grant = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (err) { log.error('[Grant] Datei unlesbar:', err.message); }

  function save() {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(grant), { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, file);
      fs.chmodSync(file, 0o600);
    } catch (err) { log.error('[Grant] Speichern fehlgeschlagen:', err.message); }
  }

  async function tokenRequest(params) {
    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(data.error_description || data.error || `HTTP ${res.status}`);
      e.code = data.error === 'invalid_grant' ? 'GRANT_INVALID' : 'TOKEN_FAILED';
      e.status = res.status;
      throw e;
    }
    return data;
  }

  // Code aus der zweiten Spotify-Freigabe der App eintauschen
  async function exchange({ code, codeVerifier, redirectUri, clientId, requester }) {
    const d = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, code_verifier: codeVerifier });
    if (!d.access_token || !d.refresh_token) throw Object.assign(new Error('Spotify hat kein Refresh-Token geliefert'), { code: 'TOKEN_FAILED' });
    // Gehört der neue Zugang demselben, erlaubten Spotify-User?
    const me = await fetch(meUrl, { headers: { Authorization: `Bearer ${d.access_token}` }, signal: AbortSignal.timeout(10000) })
      .then(r => (r.ok ? r.json() : null)).catch(() => null);
    const user = String(me?.id || '').toLowerCase();
    if (!user) throw Object.assign(new Error('Spotify-User nicht ermittelbar'), { code: 'TOKEN_FAILED' });
    if ((requester && user !== requester) || (allowedUsers.length && !allowedUsers.includes(user))) {
      throw Object.assign(new Error('Der Spotify-Zugang gehört nicht zum angemeldeten User'), { code: 'WRONG_USER' });
    }
    grant = {
      user, clientId,
      refreshToken: d.refresh_token,
      accessToken: d.access_token,
      expiresAt: Date.now() + (Number(d.expires_in) || 3600) * 1000,
      grantedAt: Date.now(),
      scope: d.scope || SCOPES,
      invalid: false,
    };
    save();
    log.log(`[Grant] Server mit Spotify verbunden (User ${user})`);
    return status();
  }

  // Neues Access-Token holen. Spotify liefert dabei (PKCE) ein neues Refresh-Token —
  // das alte ist danach ungültig, also sofort speichern. Nur ein Refresh gleichzeitig.
  let refreshing = null;
  function refresh() {
    if (!refreshing) refreshing = doRefresh().finally(() => { refreshing = null; });
    return refreshing;
  }
  async function doRefresh() {
    if (!grant || grant.invalid) throw Object.assign(new Error('Server nicht mit Spotify verbunden'), { code: 'NO_GRANT' });
    try {
      const d = await tokenRequest({ grant_type: 'refresh_token', refresh_token: grant.refreshToken, client_id: grant.clientId });
      grant.accessToken = d.access_token;
      grant.expiresAt = Date.now() + (Number(d.expires_in) || 3600) * 1000;
      if (d.refresh_token) grant.refreshToken = d.refresh_token;
      save();
      return { token: grant.accessToken, expiresAt: grant.expiresAt };
    } catch (err) {
      if (err.code === 'GRANT_INVALID') {
        // abgelaufen (6 Monate) oder in Spotify entzogen → kein erneuter Versuch
        grant.invalid = true;
        save();
        log.warn('[Grant] Spotify-Zugang ungültig (invalid_grant) — in der App neu verbinden');
      }
      throw err;
    }
  }

  // Gültiges Access-Token (mind. 2 min Restlaufzeit), sonst erneuern
  async function accessToken() {
    if (!grant || grant.invalid) throw Object.assign(new Error('Server nicht mit Spotify verbunden'), { code: 'NO_GRANT' });
    if (grant.accessToken && grant.expiresAt - Date.now() > 120000) return { token: grant.accessToken, expiresAt: grant.expiresAt };
    return refresh();
  }

  function status() {
    if (!grant) return { connected: false };
    return {
      connected: !grant.invalid,
      invalid: !!grant.invalid,
      user: grant.user,
      grantedAt: grant.grantedAt,
      renewBy: grant.grantedAt + RENEW_AFTER_MS,
      // Rechte, die der Zugang noch nicht hat (ältere Freigabe) → App bietet „neu verbinden" an
      missingScopes: SCOPES.split(' ').filter(s => !String(grant.scope || '').split(' ').includes(s)),
    };
  }

  const hasScope = s => !!grant && !grant.invalid && String(grant.scope || '').split(' ').includes(s);

  function remove() {
    grant = null;
    try { fs.unlinkSync(file); } catch {}
    log.log('[Grant] Server-Zugang zu Spotify entfernt');
  }

  return { exchange, accessToken, refresh, status, remove, hasScope };
}

module.exports = { createGrantStore, SCOPES };
