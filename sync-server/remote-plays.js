/**
 * Music Shuffle — Unterwegs gehört: gespielte Songs aus den Playlists für unterwegs (Sync-Server)
 */
'use strict';

const fs = require('fs');
const { writeAtomic } = require('./lib/json-file');
const { isSpotifyId: isId } = require('./lib/validate');

// ── Unterwegs gehört (v2.0.0) ─────────────────────────────────────────────────
// Holt mit dem Server-Zugang alle 30 min die zuletzt gehörten Songs (Spotify hält nur 50 vor) und
// merkt sich die, die in einer Playlist für unterwegs liefen. Die App übernimmt sie beim nächsten
// Öffnen in Statistik und Song-Sperre und hakt sie ab. data/remote-plays.json
function createRemotePlays({ file, grant, memory, apiBase = 'https://api.spotify.com/v1', log = console, pollMs = 30 * 60000 }) {
  let data = { cursor: 0, plays: [], blockedUntil: 0 };
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); if (Array.isArray(d?.plays)) data = { blockedUntil: 0, ...d }; } catch {}
  const save = () => {
    try { writeAtomic(file, data); } catch (err) { log.warn(`[Unterwegs] nicht gespeichert: ${err.message}`); }
  };
  async function poll() {
    if (!grant.hasScope?.('user-read-recently-played') || Date.now() < data.blockedUntil) return 0;
    let token;
    try { ({ token } = await grant.accessToken()); } catch { return 0; }
    const q = new URLSearchParams({ limit: '50' });
    if (data.cursor) q.set('after', String(data.cursor));
    let r;
    try { r = await fetch(`${apiBase}/me/player/recently-played?${q}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) }); }
    catch (err) { log.warn(`[Unterwegs] Spotify nicht erreichbar: ${err.message}`); return 0; }
    if (r.status === 429) { data.blockedUntil = Date.now() + (parseInt(r.headers.get('retry-after') || '', 10) || 3600) * 1000; save(); return 0; }
    if (!r.ok) { log.warn(`[Unterwegs] HTTP ${r.status}`); return 0; }
    const d = await r.json().catch(() => null);
    const linked = memory.linkedPlaylists();
    const seen = new Set(data.plays.map(p => `${p.ts}:${p.trackId}`));
    let added = 0, max = data.cursor;
    for (const it of d?.items || []) {
      const ts = Date.parse(it.played_at); const t = it.track;
      if (!Number.isFinite(ts) || !t || !isId(t.id)) continue;
      max = Math.max(max, ts);
      const pid = it.context?.type === 'playlist' ? String(it.context.uri || '').split(':').pop() : null;
      if (!pid || !linked.has(pid) || seen.has(`${ts}:${t.id}`)) continue;
      data.plays.push({ ts, trackId: t.id, uri: t.uri, name: String(t.name || '').slice(0, 200), duration: t.duration_ms || 0,
        artistId: t.artists?.[0]?.id || null, artistName: String(t.artists?.[0]?.name || '').slice(0, 200), playlistId: pid });
      memory.markPlayed(pid, [t.id]);
      added++;
    }
    data.cursor = max;
    data.plays = data.plays.slice(-2000);
    save();
    if (added) log.log(`[Unterwegs] ${added} gehörte Songs aus Playlists für unterwegs übernommen`);
    return added;
  }
  let timer = null;
  return {
    poll,
    list() { return data.plays; },
    ack(until) { const n = data.plays.length; data.plays = data.plays.filter(p => p.ts > until); if (data.plays.length !== n) save(); },
    clear() { data = { cursor: 0, plays: [], blockedUntil: 0 }; save(); },
    start() { setTimeout(() => poll().catch(() => {}), 60000).unref?.(); timer = setInterval(() => poll().catch(() => {}), pollMs); timer.unref?.(); },
    stop() { clearInterval(timer); },
  };
}

module.exports = { createRemotePlays };
