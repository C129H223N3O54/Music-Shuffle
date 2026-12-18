/**
 * Music Shuffle — Song-Gedächtnis der Playlist für unterwegs (Sync-Server)
 */
'use strict';

const fs = require('fs');
const { writeAtomic } = require('./lib/json-file');
const { isPlainObject, isSpotifyId: isId, isListId } = require('./lib/validate');

// ── Song-Gedächtnis der Playlist für unterwegs (v1.12.0) ─────────────────────
// Pro Liste: alle Songs (IDs inkl. anderer Versionen), die schon in einer Playlist dieser Liste
// waren — die nächste bringt nur neue. Pro Playlist: was Music Shuffle hineingelegt hat (beim
// Erweitern nie doppelt, auch nach „Gedächtnis zurücksetzen"). data/playlist-memory.json;
// nur „Gedächtnis zurücksetzen" leert eine Liste.
const MEMORY_MAX = 50000;
function createPlaylistMemory(file, log = console) {
  let data = null;
  const load = () => {
    if (data) return data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { data = {}; }
    if (!isPlainObject(data)) data = {};
    if (!isPlainObject(data.lists)) data.lists = {};
    if (!isPlainObject(data.playlists)) data.playlists = {};
    if (!isPlainObject(data.meta)) data.meta = {};
    return data;
  };
  const save = () => {
    try { writeAtomic(file, data); } catch (err) { log.warn(`[Job] Song-Gedächtnis nicht gespeichert: ${err.message}`); }
  };
  const ids = v => (Array.isArray(v) ? v.filter(isId) : []);
  const validList = isListId;
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const pl = id => (data.meta[id] || (data.meta[id] = { order: [], played: [], covered: false }));
  return {
    get(listId, playlistId = null) {
      const d = load(), l = validList(listId) && own(d.lists, listId) ? d.lists[listId] : null, m = isId(playlistId) && own(d.meta, playlistId) ? d.meta[playlistId] : null;
      return { songs: l?.tracks?.length || 0, ids: l?.ids || [], playlistIds: (isId(playlistId) && d.playlists[playlistId]) || [],
               order: m?.order || [], played: m?.played || [] };
    },
    // v2.0.0: Reihenfolge der Playlist (URIs, für „rollierend"), unterwegs gehörte Songs, eigenes Cover
    setOrder(playlistId, uris) { if (!isId(playlistId)) return; load(); pl(playlistId).order = (uris || []).filter(u => typeof u === 'string').slice(-MEMORY_MAX); save(); },
    markPlayed(playlistId, trackIds) {
      if (!isId(playlistId)) return; load(); const m = pl(playlistId);
      m.played = [...new Set([...m.played, ...ids(trackIds)])].slice(-MEMORY_MAX); save();
    },
    hasCover(playlistId) { return !!load().meta[playlistId]?.covered; },
    markCovered(playlistId) { if (!isId(playlistId)) return; load(); pl(playlistId).covered = true; save(); },
    linkedPlaylists() { const d = load(); return new Set([...Object.keys(d.playlists), ...Object.keys(d.meta)]); },
    // tracks: Song-IDs (für die Anzahl), all: alle IDs inkl. Versionen (zum Ausschließen)
    record(listId, playlistId, { tracks = [], all = [] } = {}, { append = false } = {}) {
      if (!validList(listId)) return false;
      const d = load();
      const l = own(d.lists, listId) ? d.lists[listId] : (d.lists[listId] = { tracks: [], ids: [] });
      l.tracks = [...new Set([...l.tracks, ...ids(tracks)])].slice(-MEMORY_MAX);
      l.ids = [...new Set([...l.ids, ...ids(all), ...ids(tracks)])].slice(-MEMORY_MAX);
      l.updatedAt = Date.now();
      if (isId(playlistId)) {
        const put = [...ids(all), ...ids(tracks)];
        d.playlists[playlistId] = append ? [...new Set([...(d.playlists[playlistId] || []), ...put])].slice(-MEMORY_MAX) : [...new Set(put)];
      }
      save();
      return true;
    },
    reset(listId) {
      const d = load();
      if (validList(listId) && own(d.lists, listId)) { delete d.lists[listId]; save(); }
      return true;
    },
    resetAll() { data = { lists: {}, playlists: {}, meta: {} }; save(); return true; },
  };
}

module.exports = { createPlaylistMemory };
