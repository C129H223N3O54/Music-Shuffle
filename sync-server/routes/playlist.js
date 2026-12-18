/**
 * Music Shuffle — API: Playlist für unterwegs (Server-Zugang, Job, Wochenmix, Unterwegs gehört,
 * Song-Gedächtnis) und „Spotify trennen"
 */
'use strict';

const { isListId } = require('../lib/validate');

function registerPlaylistRoutes(router, { config, files, grant, jobs, memory, schedule, remotePlays, clearUserExtras }) {
  // ── Server-Zugang zu Spotify (v1.9.0) — Tokens verlassen den Server nie
  router.on('GET', '/api/spotify/grant', ({ send }) => send(200, grant.status()));
  router.on('POST', '/api/spotify/grant', async ({ send, body, auth }) => {
    const b = await body();
    const ok = (v, re) => typeof v === 'string' && re.test(v);
    if (!ok(b.code, /^[A-Za-z0-9._~-]{10,2048}$/) || !ok(b.codeVerifier, /^[A-Za-z0-9._~-]{43,128}$/)
        || !ok(b.clientId, /^[A-Za-z0-9]{10,64}$/) || !ok(b.redirectUri, /^https?:\/\/[^\s]{1,300}$/)) {
      return send(400, { error: 'Invalid data — code, codeVerifier, clientId, redirectUri required' });
    }
    try { return send(200, await grant.exchange({ ...b, requester: auth.user })); }
    catch (err) { return send(err.code === 'WRONG_USER' ? 403 : 502, { error: err.message, code: err.code || 'TOKEN_FAILED' }); }
  });
  router.on('DELETE', '/api/spotify/grant', ({ send }) => {
    if (jobs.active()) jobs.cancel();
    grant.remove();
    return send(200, grant.status());
  });

  // ── Playlist für unterwegs als Server-Job (v1.9.0)
  router.on('GET', '/api/playlist-job', ({ send }) => send(200, jobs.status()));
  router.on('POST', '/api/playlist-job', async ({ send, body, auth }) => {
    if (!grant.status().connected) return send(412, { error: 'Server ist nicht mit Spotify verbunden', code: 'NO_GRANT' });
    const b = await body();
    try { return send(202, jobs.start(b, { user: auth.user })); }
    catch (err) { return send(err.code === 'JOB_RUNNING' ? 409 : 400, { error: err.message, code: err.code || 'BAD_INPUT', ...jobs.status() }); }
  });
  // läuft → abbrechen, fertig → als gesehen abhaken
  router.on('DELETE', '/api/playlist-job', ({ send }) => send(200, jobs.cancel()));

  // ── Spotify trennen: alle Nutzerdaten löschen (Spotify Developer Terms V.8 / Policy, v2.0.0).
  //    Listen, Statistik, Blacklist, Verlauf, Song-Gedächtnis, Zeitpläne, Job, Server-Zugang.
  //    Album-/Songlisten-Cache sind keine Nutzerdaten (verfallen ohnehin nach 30 Tagen).
  router.on('DELETE', '/api/user-data', ({ send, auth }) => {
    jobs.clear();
    grant.remove();
    memory.resetAll();
    schedule.clear();
    remotePlays.clear();
    clearUserExtras();
    const ok = files.saveData({ lists: [] }) && files.saveStats({ plays: [], shuffles: 0 })
      && files.saveBlacklist({ blacklist: [] }) && files.saveHistory({ history: {} });
    console.warn(`[Sync] Spotify getrennt — alle Nutzerdaten gelöscht (${auth.user || 'ohne Anmeldung'})`);
    return send(ok ? 200 : 500, ok ? { success: true } : { error: 'Löschen fehlgeschlagen' });
  });

  // ── Wochenmix (v2.0.0): GET → { schedules }, PUT { listId, weekday, hour, tz, mode, size, recent, … }, DELETE ?listId=
  router.on('GET', '/api/playlist-schedule', ({ send }) => send(200, { schedules: schedule.list() }));
  router.on('PUT', '/api/playlist-schedule', async ({ send, body, auth }) => {
    const b = await body();
    try { return send(200, { schedule: schedule.put(b, auth.user || null) }); }
    catch (err) { return send(400, { error: err.message }); }
  });
  router.on('DELETE', '/api/playlist-schedule', ({ send, query }) => { schedule.remove(query.get('listId') || ''); return send(200, { success: true }); });

  // ── Unterwegs gehört (v2.0.0): GET → { plays }, DELETE ?until=<ts> → bis dahin übernommen
  router.on('GET', '/api/remote-plays', ({ send }) => send(200, { plays: remotePlays.list() }));
  router.on('DELETE', '/api/remote-plays', ({ send, query }) => { remotePlays.ack(Number(query.get('until')) || 0); return send(200, { success: true }); });

  // ── Song-Gedächtnis der Playlist für unterwegs (v1.12.0)
  //    GET ?listId=…[&playlistId=…] → { songs, ids, playlistIds }; POST { listId, playlistId, tracks, ids, append }
  //    (Playlist im Browser erzeugt); DELETE ?listId=… → „Gedächtnis zurücksetzen"
  router.on('GET', '/api/playlist-memory', ({ send, query }) => {
    const listId = query.get('listId') || '';
    if (!isListId(listId)) return send(400, { error: 'listId fehlt' });
    return send(200, { listId, ...memory.get(listId, query.get('playlistId')) });
  });
  router.on('POST', '/api/playlist-memory', async ({ send, body }) => {
    const b = await body();
    const ok = memory.record(b.listId, b.playlistId, { tracks: b.tracks, all: b.ids }, { append: b.append === true });
    return send(ok ? 200 : 400, ok ? { success: true, songs: memory.get(b.listId).songs } : { error: 'listId fehlt' });
  });
  router.on('DELETE', '/api/playlist-memory', ({ send, query }) => {
    const listId = query.get('listId') || '';
    if (!isListId(listId)) return send(400, { error: 'listId fehlt' });
    memory.reset(listId);
    return send(200, { success: true, songs: 0 });
  });

  // nur Tests: Zeitplan-Takt / Abfrage sofort auslösen
  if (config.testHooks) {
    router.on('POST', '/api/_test/tick', ({ send, query }) => { schedule.tick(Number(query.get('now')) || Date.now()); return send(200, jobs.status()); });
    router.on('POST', '/api/_test/poll', async ({ send }) => send(200, { added: await remotePlays.poll() }));
  }
}

module.exports = { registerPlaylistRoutes };
