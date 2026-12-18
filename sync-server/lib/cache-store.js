/**
 * Music Shuffle — Album-/Songlisten-Cache des Sync-Servers
 * Im Speicher gehalten, nur die Felder, die die App braucht, Schreibvorgänge gebündelt und
 * kompakt. Einträge höchstens 30 Tage (Spotify Developer Terms IV.3, v2.0.0).
 */
'use strict';

const path = require('path');
const { readJSON, writeJSON } = require('./json-file');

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
function createCacheStore(file, field, slim, ttl, flushMs = 2000) {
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
    if (!timer) timer = setTimeout(flush, flushMs);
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

module.exports = { slimAlbum, slimTrack, createCacheStore };
