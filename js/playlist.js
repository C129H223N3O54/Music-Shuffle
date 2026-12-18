/* ═══════════════════════════════════════════════════════
   MUSIC SHUFFLE — js/playlist.js
   Playlist für unterwegs (v1.8.0): macht aus der aktiven Liste eine Spotify-
   Playlist mit 250 Songs — gezogen wie beim Shuffle, aber ohne den Zustand der
   App (Queue, Verlauf, Song-Sperre, Statistik) zu verändern.
   Diese Datei: Bau und Speichern der Playlist. Läuft auch auf dem Server
   (sync-server/playlist-job.js) — kein DOM, keine Oberflächen-Funktionen
   (tests/lint.test.js prüft das). Dialog & Co.: js/playlist-ui.js.
   ═══════════════════════════════════════════════════════ */
'use strict';

import { I18N } from '../i18n.js';
import { SpotifyAPI } from '../spotify-api.js';
import { LS, State, defaultFilters } from './core.js';
import { _buildPool, chooseSource, fetchTrackFor } from './shuffle.js';


export const PLAYLIST_SIZE = 250;

// Fehlversuche in Folge, nach denen eine Quelle als erschöpft gilt
// (alle passenden Songs sind schon in der Playlist).
const PLAYLIST_MAX_MISSES = { artist: 3, album: 3, genre: 6 };
// Ladefehler in Folge (429, Netz), nach denen die Erzeugung abbricht. Ladefehler
// zählen NICHT als Fehlversuch einer Quelle — sonst galten bei 429 ganze Artists als
// erschöpft und die Playlist endete nach wenigen Songs (v1.8.0: 50 statt 250).
const PLAYLIST_MAX_ERRORS = 8;

function _lpReleaseEnd(d) { d = String(d || ''); return d.length === 4 ? d + '-12-31' : d.length === 7 ? d + '-31' : d; }
// „Nur Neuerscheinungen der letzten n Monate" → Datum (JJJJ-MM-TT)
export function releasedAfterFor(months) {
  if (!months) return null;
  const d = new Date(); d.setMonth(d.getMonth() - months);
  return d.toISOString().slice(0, 10);
}
export const PLAYLIST_SIZES = [100, 250, 500];

function _cloneLock(lock) {
  const out = {};
  for (const [k, v] of Object.entries(lock || {})) if (Array.isArray(v)) out[k] = [...v];
  return out;
}

// Erzeugt die Titelfolge. Nutzt dieselbe Logik wie Shuffle-Button und Queue
// (chooseSource + fetchTrackFor): Smart Shuffle/Round Robin, Favoriten,
// Artist-Abstand, Filter der Liste, Blacklist, „Nur neue", Auto-Skip.
// Unterschiede: eigener Kontext statt State, jeder Song höchstens einmal.
// Startpunkt der Song-Sperre ist eine Kopie der echten — die Playlist bringt also
// zuerst Songs, die in der App noch offen sind. Die echte Sperre bleibt unverändert.
//
// Server-Betrieb (v1.9.0, sync-server/playlist-job.js führt genau diese Funktion aus):
//  - resume/onCheckpoint: Zwischenstand speichern und nach einem Neustart fortsetzen
//  - patient: bei Ladefehlern nie abbrechen, sondern zunehmend länger warten
// exclude (v1.12.0): Song-IDs aus früheren Playlists der Liste (Song-Gedächtnis) — kommen nicht
// wieder, auch keine andere Version. Hat ein Künstler nichts Neues mehr, fällt er raus.
// releasedAfter (v2.0.0, „Nur Neuerscheinungen"): nur Alben/Singles ab diesem Datum (JJJJ-MM-TT), ohne Genres.
export async function buildListPlaylistTracks(list, { size = PLAYLIST_SIZE, onProgress = null, signal = null,
                                               resume = null, onCheckpoint = null, patient = false, exclude = null,
                                               releasedAfter = null } = {}) {
  if (releasedAfter) {
    const filters = { ...(list.filters || defaultFilters()), releasedAfter };
    list = { ...list, filters, genres: [], albums: (list.albums || []).filter(a => !a.release_date || _lpReleaseEnd(a.release_date) >= releasedAfter) };
  }
  const useLock = list.filters?.noRepeat !== false;
  const st = resume ? _restorePlaylistState(resume) : {
    ctx: {
      lock: useLock ? _cloneLock(State.artistTrackHistory) : {},
      inFlight: [],          // IDs (inkl. Versionen) aller Titel der Playlist
      recentArtistIds: [],   // neuester zuerst — für den Artist-Abstand
      plays: [],             // simulierte Wiedergaben für Smart Shuffle
      now: Date.now(),
      rr: { queue: [], index: 0 },
    },
    seen: new Set(), tracks: [], misses: new Map(), exhausted: new Set(),
  };
  const { ctx, seen, tracks, misses, exhausted } = st;
  // nicht im Zwischenstand speichern (kann groß sein) — kommt beim Fortsetzen neu aus dem Gedächtnis
  Object.defineProperty(ctx, 'exclude', { value: new Set(exclude || []), enumerable: false, configurable: true });
  let errStreak = 0, lastErr = null;
  const keyOf = s => `${s.type}:${s.type === 'genre' ? s.data : s.data.id}`;
  const view = () => ({
    ...list,
    artists: (list.artists || []).filter(a => !exhausted.has('artist:' + a.id)),
    albums:  (list.albums  || []).filter(a => !exhausted.has('album:' + a.id)),
    genres:  (list.genres  || []).filter(g => !exhausted.has('genre:' + g)),
  });
  if (tracks.length) onProgress?.(tracks.length, size);

  for (let attempt = tracks.length; tracks.length < size && attempt < size * 4 + 50; attempt++) {
    if (signal?.aborted) throw new Error('ABORTED');
    const v = view();
    if (!_buildPool(v).length) break; // alles erschöpft — die Liste gibt nicht mehr her
    const source = chooseSource(v, { ctx });
    if (!source) break;

    let track = null, failed = false;
    const f0 = SpotifyAPI.failureCount();
    try { ({ track } = await fetchTrackFor(source, v, ctx)); }
    catch (err) { if (err.message === 'NOT_AUTHENTICATED') throw err; track = null; failed = true; lastErr = err; }
    if (signal?.aborted) throw new Error('ABORTED');
    failed = failed || SpotifyAPI.failureCount() > f0;

    const ids = track ? [track.id, ...(track.variantIds || [])].filter(Boolean) : [];
    if (!track?.uri || !ids.length || ids.some(id => seen.has(id))) {
      if (failed) {
        // Spotify hat nicht (vollständig) geantwortet — sagt nichts über die Quelle aus
        errStreak++;
        if (patient) {
          // Server: weitermachen, aber mit wachsender Pause (30 s, 60 s … max. 10 min)
          await _sleepUnlessAborted(Math.min(30000 * errStreak, 600000), signal);
        } else if (errStreak >= PLAYLIST_MAX_ERRORS || SpotifyAPI.rateLimitedFor() > 60000) {
          const e = new Error(SpotifyAPI.rateLimitedFor() > 0 || lastErr?.status === 429 ? 'RATE_LIMITED' : (lastErr?.message || 'Spotify antwortet nicht'));
          e.retryAt = Date.now() + SpotifyAPI.rateLimitedFor();
          e.collected = tracks.length;
          throw e;
        }
        attempt--; // nicht aufs Versuchsbudget anrechnen — die Drossel wartet ohnehin
        continue;
      }
      const k = keyOf(source), n = (misses.get(k) || 0) + 1;
      misses.set(k, n);
      if (n >= PLAYLIST_MAX_MISSES[source.type]) exhausted.add(k);
      continue;
    }
    misses.delete(keyOf(source));
    errStreak = 0;

    // Kopie der Sperre pflegen (wie lockTrackForArtist, nur eben nicht im State)
    const artistId = track.artistId || track.artists?.[0]?.id || null;
    if (artistId) {
      const arr = ctx.lock[artistId] || (ctx.lock[artistId] = []);
      for (const id of ids) if (!arr.includes(id)) arr.push(id);
    }
    ids.forEach(id => seen.add(id));
    ctx.inFlight.push(...ids);

    // Auto-Skip wie beim Shuffle: zu kurze Titel (Intros, Skits) bleiben draußen
    if (State.autoSkip && track.duration_ms && track.duration_ms < State.autoSkipMin * 1000) continue;

    // variantIds: andere Versionen desselben Songs — fürs Song-Gedächtnis (v1.12.0)
    tracks.push({ id: track.id, uri: track.uri, name: track.name, duration_ms: track.duration_ms, artistId, variantIds: ids.filter(id => id !== track.id) });
    ctx.recentArtistIds.unshift(artistId);
    if (ctx.recentArtistIds.length > 50) ctx.recentArtistIds.length = 50;
    ctx.plays.push({ artistId, ts: ctx.now });
    if (ctx.plays.length > 60) ctx.plays.splice(0, ctx.plays.length - 60);
    ctx.now += track.duration_ms || 210000;
    onProgress?.(tracks.length, size);
    onCheckpoint?.(_snapshotPlaylistState(st));
  }
  return tracks;
}

function _sleepUnlessAborted(ms, signal) {
  return new Promise(resolve => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener?.('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

// Zwischenstand als reines JSON (Sets/Maps → Arrays) — für data/playlist-job.json
function _snapshotPlaylistState(st) {
  return { ctx: st.ctx, tracks: st.tracks, seen: [...st.seen], misses: [...st.misses], exhausted: [...st.exhausted] };
}

function _restorePlaylistState(s) {
  const c = s.ctx || {};
  return {
    ctx: {
      lock: _cloneLock(c.lock), inFlight: Array.isArray(c.inFlight) ? [...c.inFlight] : [],
      recentArtistIds: Array.isArray(c.recentArtistIds) ? [...c.recentArtistIds] : [],
      plays: Array.isArray(c.plays) ? [...c.plays] : [], now: Number(c.now) || Date.now(),
      rr: { queue: Array.isArray(c.rr?.queue) ? c.rr.queue : [], index: Number(c.rr?.index) || 0 },
    },
    tracks: Array.isArray(s.tracks) ? [...s.tracks] : [],
    seen: new Set(Array.isArray(s.seen) ? s.seen : []),
    misses: new Map(Array.isArray(s.misses) ? s.misses : []),
    exhausted: new Set(Array.isArray(s.exhausted) ? s.exhausted : []),
  };
}

// Name der Playlist einer Liste. Weitere Playlists derselben Liste („Neue erstellen") werden
// hochgezählt: „Music Shuffle – Metal", „… (2)", „… (3)". Die Nummer bleibt beim Aktualisieren.
export function listPlaylistName(list) { return `Music Shuffle – ${list.name}${list.playlistNo > 1 ? ` (${list.playlistNo})` : ''}`; }
// In Spotify umbenannt (v2.0.1)? Dann gehört die Playlist dem Nutzer: Music Shuffle fasst sie nicht
// mehr an und legt eine neue an. Erkennung: Der Name beginnt nicht mehr mit „Music Shuffle – ".
// Gibt den neuen Namen zurück, sonst null (auch wenn Spotify nicht antwortet — dann wie bisher).
const OWN_PLAYLIST_PREFIX = 'Music Shuffle – ';
export async function linkedPlaylistRenamed(list) {
  if (!list?.playlistId) return null;
  try {
    const n = await SpotifyAPI.getPlaylistName(list.playlistId);
    return typeof n === 'string' && !n.startsWith(OWN_PLAYLIST_PREFIX) ? n : null;
  } catch (err) { console.warn('[Playlist] Name nicht lesbar:', err.message); return null; }
}

// Nächste freie Nummer für „Neue erstellen" (die erste Playlist zählt als 1)
export function nextListPlaylistNo(list) { return Math.max(list.playlistSeq || 1, list.playlistNo || 1) + 1; }

// Schreibt die Titel in die Playlist der Liste (list.playlistId). Gibt es noch
// keine oder ist sie weg (404/403), wird eine neue angelegt und verknüpft.
// forceNew (v1.11.0): neue Playlist anlegen, obwohl eine verknüpft ist — die bisherige bleibt
// unverändert in Spotify, die Liste zeigt danach auf die neue (künftige Aktualisierungen gehen dorthin).
// append (v1.12.0, „Bestehende erweitern"): Songs an die verknüpfte Playlist anhängen.
export async function saveListPlaylist(list, uris, { forceNew = false, append = false, renameChecked = false } = {}) {
  let renamed = null;
  if (list.playlistId && !forceNew && !renameChecked && (renamed = await linkedPlaylistRenamed(list))) {
    console.warn(`[Playlist] Verknüpfte Playlist in Spotify umbenannt („${renamed}") — bleibt unverändert, lege neue an`);
    delete list.playlistId;
    append = false;
  }
  // Nummer erst nach dem Anlegen in die Liste schreiben — schlägt es fehl, bleibt alles beim Alten
  const no = forceNew && list.playlistId ? nextListPlaylistNo(list) : null;
  const name = listPlaylistName(no ? { ...list, playlistNo: no } : list);
  const date = new Date().toLocaleDateString(I18N.getLang() === 'de' ? 'de-DE' : 'en-GB');
  const description = I18N.t('lp_pl_desc', { n: uris.length, list: list.name, date }).slice(0, 300);

  if (list.playlistId && !forceNew) {
    let ok = true;
    try { await (append ? SpotifyAPI.appendPlaylistItems(list.playlistId, uris) : SpotifyAPI.replacePlaylistItems(list.playlistId, uris)); }
    catch (err) {
      if (![400, 403, 404].includes(err.status) || err.message === 'PREMIUM_REQUIRED') throw err;
      console.warn('[Playlist] Verknüpfte Playlist nicht beschreibbar — lege neue an:', err.message);
      ok = false;
    }
    if (ok) {
      // Name (Liste umbenannt?) + Datum aktualisieren, in der Bibliothek halten — beides optional.
      // Beim Erweitern nur den Namen: die Beschreibung nennt die Songzahl eines Durchgangs.
      await SpotifyAPI.updatePlaylistDetails(list.playlistId, append ? { name } : { name, description }).catch(err => console.warn('[Playlist] Details:', err.message));
      await SpotifyAPI.savePlaylistToLibrary(list.playlistId).catch(err => console.warn('[Playlist] Bibliothek:', err.message));
      return { id: list.playlistId, name, created: false, appended: append };
    }
  }
  // Erst leer anlegen und verknüpfen, dann befüllen — bricht das Befüllen ab,
  // nutzt der nächste Versuch dieselbe Playlist statt eine weitere anzulegen.
  const pl = await SpotifyAPI.createPlaylist(name, description, []);
  list.playlistId = pl.id;
  if (no) list.playlistNo = list.playlistSeq = no;
  LS.save();
  await SpotifyAPI.replacePlaylistItems(pl.id, uris);
  return { id: pl.id, name, created: true, renamedFrom: renamed };
}
