/* ═══════════════════════════════════════════════════════
   MUSIC SHUFFLE — js/shuffle.js
   Auswahl-Logik: Smart Shuffle, Round Robin, Quellenwahl, Song-Sperre.
   Läuft auch auf dem Server (sync-server/playlist-job.js) — kein DOM, keine
   Oberflächen-Funktionen (tests/lint.test.js prüft das). Abspielen, Queue,
   Verlauf und Blacklist-Anzeige: js/queue.js.
   ═══════════════════════════════════════════════════════ */
'use strict';

import { SpotifyAPI } from '../spotify-api.js';
import { LS, State, defaultFilters } from './core.js';


// ── SMART SHUFFLE ─────────────────────────────────────────────────────────────
// plays/now: Standard = echte Wiedergaben. Die Playlist-Erzeugung übergibt ihre
// simulierten Wiedergaben (Titel hintereinander, Zeit = Summe der Songlängen).
function pickSmartArtist(artists, plays = State.stats.plays, now = Date.now()) {
  if (!artists?.length) return null;
  if (!State.smartShuffle) return artists[Math.floor(Math.random() * artists.length)];

  const recent = plays.slice(-50);

  const weights = artists.map(a => {
    const base      = a.favorite ? 3 : 1;
    const last      = recent.filter(p => p.artistId === a.id);
    if (!last.length) return 3 * base;
    const ago = (now - Math.max(...last.map(p => p.ts))) / 60000;
    if (ago < 10) return 0.3 * base;
    if (ago < 30) return 0.7 * base;
    if (ago < 60) return 1.5 * base;
    return 3 * base;
  });

  const total = weights.reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (let i = 0; i < artists.length; i++) { r -= weights[i]; if (r <= 0) return artists[i]; }
  return artists[artists.length - 1];
}

// ── SHUFFLE ───────────────────────────────────────────────────────────────────
export function _buildPool(list) {
  const pool = [];
  // Artists 5× gewichtet — jeder hat eine ganze Diskografie, ein Album nur sich selbst
  (list.artists || []).forEach(a => {
    for (let i = 0; i < 5; i++) pool.push({ type: 'artist', data: a });
  });
  (list.albums  || []).forEach(a => pool.push({ type: 'album',  data: a }));
  (list.genres  || []).forEach(g => pool.push({ type: 'genre',  data: g }));
  return pool;
}

export function getBlacklistSet() {
  return State.blacklistEnabled ? new Set(State.blacklist.map(b => b.id)) : new Set();
}

const _randomItem = arr => arr[Math.floor(Math.random() * arr.length)];

// Nächster Artist im Round-Robin-Durchlauf (neu gemischt, wenn alle dran waren)
function _nextRoundRobinArtist(list) {
  if (!State._rrQueue.length || State._rrIndex >= State._rrQueue.length) {
    State._rrQueue = [...list.artists].sort(() => Math.random() - 0.5).map(a => ({ type: 'artist', data: a }));
    State._rrIndex = 0;
  }
  return State._rrQueue[State._rrIndex++];
}

// Round Robin für die Playlist-Erzeugung: eigene Reihenfolge (ctx.rr), Artists,
// die nicht mehr in der Liste sind (erschöpft), werden übersprungen.
function _nextRoundRobinCtx(list, rr) {
  const ids = new Set(list.artists.map(a => a.id));
  while (rr.index < rr.queue.length && !ids.has(rr.queue[rr.index].data.id)) rr.index++;
  if (rr.index >= rr.queue.length) {
    rr.queue = [...list.artists].sort(() => Math.random() - 0.5).map(a => ({ type: 'artist', data: a }));
    rr.index = 0;
  }
  return rr.queue[rr.index++];
}

// Filter „Artist-Wiederholung nach N Tracks": Artists der letzten N Titel
// (Queue + Verlauf, neuester zuerst) meiden — solange es noch andere Artists gibt.
function _recentArtistIds(list, recent = [...State.queue].reverse().concat(State.history).map(t => t.artistId)) {
  const limit = Math.min(list.filters?.artistRepeatLimit ?? 3, (list.artists?.length || 1) - 1);
  if (limit <= 0) return new Set();
  return new Set(recent.filter(Boolean).slice(0, limit));
}

// Wählt die Quelle für den nächsten Titel: Artist, Album oder Genre.
// Gemeinsam für Shuffle-Button und Queue — vorher war die Logik doppelt
// vorhanden und lief auseinander (Round Robin vs. Smart Shuffle).
// ctx (nur Playlist-Erzeugung): eigener Verlauf/Round-Robin-Stand statt State —
// der Live-Zustand (Queue, Verlauf, Cooldown) bleibt dann unberührt.
// Spotify sperrt gerade (Kontingent)? Dann nur Quellen, für die Daten im Cache sind — sonst
// kommt für den gewählten Künstler kein Song und die Queue läuft leer (v1.11.0). Nur beim
// Abspielen (ohne ctx): Die Playlist für unterwegs bleibt fair und wartet bzw. bricht mit Uhrzeit ab.
function _sourceUsable(p) {
  return p.type === 'artist' ? SpotifyAPI.canUseArtist(p.data.id)
       : p.type === 'album'  ? SpotifyAPI.canUseAlbum(p.data.id)
       : SpotifyAPI.canUseGenre();
}

export function chooseSource(list, { forQueue = false, ctx = null } = {}) {
  if (State.roundRobin && list.artists?.length) {
    if (ctx) return _nextRoundRobinCtx(list, ctx.rr);
    let s = _nextRoundRobinArtist(list);
    for (let i = 0; s && !_sourceUsable(s) && i < list.artists.length; i++) s = _nextRoundRobinArtist(list); // gesperrte überspringen
    return s;
  }

  let pool = _buildPool(list);
  if (forQueue) pool = pool.filter(p => p.type !== 'genre');
  if (!pool.length) return null;
  const usable = ctx ? pool : pool.filter(_sourceUsable);
  if (usable.length) pool = usable;

  const avoid = ctx ? _recentArtistIds(list, ctx.recentArtistIds) : _recentArtistIds(list);
  // Artist-Cooldown nach Round-Robin-Deaktivierung
  if (!ctx && State._artistCooldown.length) {
    State._artistCooldown.forEach(x => avoid.add(x.artistId));
    State._artistCooldown = State._artistCooldown
      .map(x => ({ ...x, remaining: x.remaining - 1 }))
      .filter(x => x.remaining > 0);
  }
  // Auch Alben eines eben gespielten Artists meiden — sonst umgehen Album-Einträge die Sperre
  const artistOf = p => p.type === 'artist' ? p.data.id : p.type === 'album' ? p.data.artistId : null;
  const reduced = pool.filter(p => !avoid.has(artistOf(p)));
  if (reduced.length) pool = reduced;

  const picked = _randomItem(pool);
  if (picked.type === 'artist' && State.smartShuffle) {
    const ok = ctx ? list.artists : list.artists.filter(a => SpotifyAPI.canUseArtist(a.id));
    const base = ok.length ? ok : list.artists;
    const candidates = base.filter(a => !avoid.has(a.id));
    return { type: 'artist', data: pickSmartArtist(candidates.length ? candidates : base, ctx?.plays, ctx?.now) };
  }
  return picked;
}

// Holt einen Titel für die gewählte Quelle. Liefert { track, artistName, reason }.
// Titel, die schon in der Queue stehen (inkl. Versionen). Sie zählen beim Neustart
// eines Durchlaufs als „schon gezogen" — sonst könnte derselbe Song direkt noch
// einmal in die Queue kommen. Bereits gespielte Titel gehören zum alten Durchlauf
// und bleiben außen vor (sonst kämen sie im neuen Durchlauf zu kurz).
function _inFlightIds() {
  const ids = [];
  for (const t of State.queue) ids.push(t.id, ...(t.variantIds || []));
  return ids.filter(Boolean);
}

// ctx (nur Playlist-Erzeugung): eigene Kopie der Song-Sperre (ctx.lock) und der
// schon gezogenen Titel (ctx.inFlight). Die Sperre ist dort immer aktiv, damit
// kein Song doppelt in der Playlist landet; State.artistTrackHistory bleibt unberührt.
export async function fetchTrackFor(source, list, ctx = null) {
  const filters   = list.filters || defaultFilters();
  // Playlist für unterwegs (v1.12.0): Songs aus früheren Playlists der Liste ausschließen
  const exclude   = ctx?.exclude?.size ? ctx.exclude : null;
  let blacklist   = getBlacklistSet();
  if (source.type === 'genre') {
    if (exclude) { blacklist = new Set(blacklist); exclude.forEach(id => blacklist.add(id)); }
    const track = await SpotifyAPI.getRandomTrackByGenre(source.data, filters, blacklist);
    return { track, artistName: track?.artists?.[0]?.name || '—', reason: '🎸 Genre' };
  }
  const lock    = ctx ? true : filters.noRepeat !== false;
  const lockMap = ctx ? ctx.lock : State.artistTrackHistory;
  if (source.type === 'album') {
    const played = lock ? new Set(lockMap[source.data.artistId] || []) : new Set();
    const track = await SpotifyAPI.getRandomTrackFromAlbum(source.data.id, source.data, blacklist, State.historyIds, State.onlyNew, played, filters, exclude);
    return { track, artistName: source.data.artistName, reason: '💿 Album' };
  }
  const artist = source.data;
  const track = await SpotifyAPI.getRandomTrack(artist.id, filters, blacklist, State.historyIds, State.onlyNew,
    lock ? lockMap : {}, filters.artistRepeatLimit, ctx ? ctx.inFlight : _inFlightIds(), exclude);
  const reason = State.roundRobin ? '🔁 Round Robin' : artist.favorite ? '⭐ Favorit' : State.smartShuffle ? '🧠 Smart' : '🎲 Zufall';
  return { track, artistName: artist.name, reason };
}

// Sperrt einen gezogenen Song für seinen Artist — inklusive aller Versionen
// (Single + Albumversion haben unterschiedliche IDs). track.artistId setzt
// SpotifyAPI.getRandomTrack auf den Artist, für den gezogen wurde.
export function lockTrackForArtist(track, filters) {
  if (!track?.artistId || filters?.noRepeat === false) return;
  const arr = State.artistTrackHistory[track.artistId] || (State.artistTrackHistory[track.artistId] = []);
  let changed = false;
  for (const id of [track.id, ...(track.variantIds || [])]) {
    if (id && !arr.includes(id)) { arr.push(id); changed = true; }
  }
  if (changed) LS.saveTrackHistoryDebounced();
}
