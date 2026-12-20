/**
 * Music Shuffle — API: Status, Listen, Statistik, Caches, Song-Sperre, Blacklist
 */
'use strict';

const { isPlainObject, isSpotifyId, validLists, validPlays, validBlacklist } = require('../lib/validate');

function registerDataRoutes(router, { config, files, albumCache, trackCache, festivals }) {
  const { loadData, saveData, loadStats, saveStats, loadBlacklist, saveBlacklist, loadHistory, saveHistory } = files;
  const authMode = () => (config.authEnabled ? 'on' : config.allowOpen ? 'off' : 'missing');

  // ── Health: ohne Anmeldung nur Status/Version, mit Anmeldung alle Zähler
  router.on('GET', '/api/health', ({ auth, send }) => {
    if (auth.status !== 200) return send(200, { status: 'ok', version: config.version, auth: authMode() });
    const data      = loadData();
    const stats     = loadStats();
    const blacklist = loadBlacklist();
    const history   = loadHistory();
    return send(200, {
      status: 'ok',
      version: config.version,
      auth:         authMode(),
      lists:        data.lists?.length || 0,
      plays:        stats.plays?.length || 0,
      blacklist:    blacklist.blacklist?.length || 0,
      trackHistory: Object.keys(history.history || {}).length,
      albumCache:   albumCache.size,
      trackCache:   trackCache.size,
      updatedAt:    data.updatedAt,
    });
  }, { public: true });

  // ── Listen
  router.on('GET', '/api/lists', ({ send }) => send(200, loadData()));
  router.on('POST', '/api/lists', async ({ send, body }) => {
    const b = await body();
    if (!validLists(b.lists)) return send(400, { error: 'Invalid data — lists array required (id, name)' });
    festivals?.applyToLists(b.lists); // Festival-Listen: neue Bands auch dann, wenn die App einen älteren Stand schickt (v2.3.0)
    const ok = saveData({ lists: b.lists });
    return send(ok ? 200 : 500, ok ? { success: true, count: b.lists.length } : { error: 'Speichern fehlgeschlagen' });
  });
  router.on('DELETE', '/api/lists', ({ send }) => send(200, { success: saveData({ lists: [] }) }));

  // ── Stats
  router.on('GET', '/api/stats', ({ send }) => send(200, loadStats()));
  router.on('POST', '/api/stats', async ({ send, body }) => {
    const b = await body();
    if (!validPlays(b.plays) || !Number.isFinite(b.shuffles) || b.shuffles < 0) {
      return send(400, { error: 'Invalid data — plays array and shuffles number required' });
    }
    const ok = saveStats({ plays: b.plays, shuffles: b.shuffles });
    return send(ok ? 200 : 500, ok ? { success: true, plays: b.plays.length } : { error: 'Speichern fehlgeschlagen' });
  });

  // ── Album-Cache
  router.on('GET', '/api/cache', ({ send }) => send(200, albumCache.data));
  router.on('POST', '/api/cache', async ({ send, body }) => {
    const b = await body();
    if (!isSpotifyId(b.artistId) || !Array.isArray(b.albums)) return send(400, { error: 'Invalid data — artistId and albums required' });
    // Leere Listen sind fast immer ein fehlgeschlagener Abruf → nicht speichern
    if (!b.albums.length) return send(200, { success: true, skipped: 'empty' });
    albumCache.set(b.artistId, b.albums, b.ts);
    return send(200, { success: true });
  });

  // ── Track-Cache
  router.on('GET', '/api/tracks', ({ send }) => send(200, trackCache.data));
  router.on('POST', '/api/tracks', async ({ send, body }) => {
    const b = await body();
    if (!isSpotifyId(b.albumId) || !Array.isArray(b.tracks)) return send(400, { error: 'Invalid data — albumId and tracks required' });
    if (!b.tracks.length) return send(200, { success: true, skipped: 'empty' });
    trackCache.set(b.albumId, b.tracks, b.ts);
    return send(200, { success: true });
  });

  // ── Track-History (Sperre pro Artist)
  router.on('GET', '/api/track-history', ({ send }) => send(200, loadHistory()));
  router.on('POST', '/api/track-history', async ({ send, body }) => {
    const b = await body();
    if (!isPlainObject(b.history)) return send(400, { error: 'Invalid data — history object required' });
    // Nur gültige Einträge { artistId: [trackIds] } übernehmen
    const history = {};
    for (const [k, v] of Object.entries(b.history)) {
      if (isSpotifyId(k) && Array.isArray(v)) history[k] = v.filter(isSpotifyId);
    }
    const ok = saveHistory({ history });
    return send(ok ? 200 : 500, { success: ok });
  });

  // ── Blacklist
  router.on('GET', '/api/blacklist', ({ send }) => send(200, loadBlacklist()));
  router.on('POST', '/api/blacklist', async ({ send, body }) => {
    const b = await body();
    if (!validBlacklist(b.blacklist)) return send(400, { error: 'Invalid data — blacklist array of track IDs required' });
    const ok = saveBlacklist({ blacklist: b.blacklist });
    return send(ok ? 200 : 500, ok ? { success: true, count: b.blacklist.length } : { error: 'Speichern fehlgeschlagen' });
  });
}

module.exports = { registerDataRoutes };
