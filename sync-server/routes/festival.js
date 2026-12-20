/**
 * Music Shuffle — API: Festival-Listen (v2.3.0)
 */
'use strict';

function registerFestivalRoutes(router, { festivals }) {
  // Übersicht aller Quellen (ohne Bandliste) — die App prüft damit beim Öffnen, ob es Neues gibt
  router.on('GET', '/api/festivals', ({ send }) => send(200, { sources: festivals.list() }));

  // Line-up einer Quelle samt Bands; holt es, wenn es noch keins gibt oder es älter als ein Tag ist
  router.on('GET', '/api/festival', async ({ send, query }) => {
    const key = query.get('source') || '';
    if (!festivals.has(key)) return send(404, { error: 'Unbekannte Quelle' });
    await festivals.refresh(key);
    const uid = query.has('uid') ? Number(query.get('uid')) : null;
    return send(200, festivals.status(key, { uid: Number.isInteger(uid) ? uid : null, bands: true }));
  });

  // „Jetzt prüfen": sofort holen (frühestens alle 10 min) und die Listen auf dem Server angleichen
  router.on('POST', '/api/festival/refresh', async ({ send, query }) => {
    const key = query.get('source') || '';
    if (!festivals.has(key)) return send(404, { error: 'Unbekannte Quelle' });
    await festivals.refresh(key, { force: true });
    festivals.applyAndSave();
    return send(200, festivals.status(key));
  });
}

module.exports = { registerFestivalRoutes };
