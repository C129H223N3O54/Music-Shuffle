// Festival-Listen (v2.3.0): Line-up lesen, Änderungen erkennen, Listen angleichen — Modul + laufender Server.
// Start: node tests/festival.test.js
'use strict';
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { check, report } = require('./harness');
const { createFestivals, parseWacken, spotifyIdOf } = require('../sync-server/festival-lineup');

const id = n => `A${String(n).padStart(21, '0')}`; // 22 Zeichen wie eine Spotify-ID
const entry = (n, { uid = 11, sp, name } = {}) => ({
  uid: 1000 + n, title: name || `Band ${n}`, artist: { title: name || `Band ${n}`, uid: n }, festival: { uid, runningOrderActive: false },
  spotifyartist: sp === undefined ? id(n) : sp, spotifyalbum: '',
});
const quiet = { log() {}, warn() {} };
const DAY = 24 * 3600e3;

(async () => {
  // F1 Wacken-Datei lesen
  {
    const p = parseWacken([
      entry(1), entry(2, { sp: `https://open.spotify.com/intl-de/artist/${id(2)}?si=abc` }), entry(3, { sp: `spotify:artist:${id(3)}` }),
      entry(4, { sp: '' }), entry(5, { name: '<b>Kreator</b>' }), entry(1), entry(9, { uid: 10 }),
    ]);
    check('F1 Wacken-Datei: Ausgabe mit den meisten Einträgen, ID aus ID/Link/URI, ohne ID gezählt, doppelte einmal, HTML entfernt',
      p.uid === 11 && p.bands.length === 4 && p.bands.map(b => b.id).join() === [id(1), id(2), id(3), id(5)].join() && p.withoutSpotify === 1
        && p.bands[3].name === 'Kreator' && spotifyIdOf('xyz') === null,
      `uid ${p.uid}, ${p.bands.length} Bands, ohne Spotify ${p.withoutSpotify}, Name „${p.bands[3]?.name}"`);
    let err = '';
    try { parseWacken({ foo: 1 }); } catch (e) { err = e.message; }
    check('F2 Fremdes Format → klare Fehlermeldung statt Absturz', /Format/.test(err), err);
  }

  // F3–F6 Modul mit Ersatz für fetch und lists.json im Speicher
  {
    const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-fest-'));
    let lineup = [entry(1), entry(2), entry(3)];
    let hits = 0, fail = false;
    const fetchImpl = async () => { hits++; if (fail) return { ok: false, status: 503, text: async () => '' }; return { ok: true, status: 200, text: async () => JSON.stringify(lineup) }; };
    let store = { lists: [
      { id: 'fest', name: 'Wacken 2027', artists: [], festival: { source: 'wacken', uid: 11, removed: [] } },
      { id: 'plain', name: 'Normal', artists: [{ id: id(1), name: 'Band 1' }] },
    ] };
    const fest = createFestivals({ file: path.join(DIR, 'festivals.json'), fetchImpl, log: quiet,
      loadData: () => JSON.parse(JSON.stringify(store)), saveData: d => { store = JSON.parse(JSON.stringify(d)); return true; } });
    let t = 1_000_000_000_000;
    await fest.tick(t);
    const fl = () => store.lists.find(l => l.id === 'fest');
    check('F3 Erster Abruf: Festival-Liste bekommt alle Bands, normale Liste bleibt unberührt, keine „Änderung" gemeldet',
      fl().artists.length === 3 && store.lists[1].artists.length === 1 && fest.status('wacken').changedAt === null && hits === 1,
      `Festival ${fl().artists.length}, normal ${store.lists[1].artists.length}, changedAt ${fest.status('wacken').changedAt}, Abrufe ${hits}`);

    // Nutzer entfernt Band 2 und fügt eine eigene hinzu; dann neues Line-up: Band 3 abgesagt, 4 + 5 neu
    store.lists[0].artists = store.lists[0].artists.filter(a => a.id !== id(2));
    store.lists[0].festival.removed = [id(2)];
    store.lists[0].artists.push({ id: 'OWN0000000000000000000', name: 'Eigene' });
    lineup = [entry(1), entry(2), entry(4), entry(5)];
    await fest.tick(t + 3600e3); // zu früh: kein Abruf
    const early = hits;
    t += DAY;
    await fest.tick(t);
    const ids = fl().artists.map(a => a.id);
    const st = fest.status('wacken');
    check('F4 Täglich: neue Bands dazu (mit addedAt), abgesagte raus, vom Nutzer entfernte bleiben weg, eigene bleiben; nur einmal am Tag abgerufen',
      early === 1 && hits === 2 && ids.includes(id(4)) && ids.includes(id(5)) && !ids.includes(id(3)) && !ids.includes(id(2)) && ids.includes('OWN0000000000000000000')
        && fl().artists.find(a => a.id === id(4)).addedAt === t && st.changedAt === t && st.changes.at(-1).added.join() === 'Band 4,Band 5' && st.changes.at(-1).gone.join() === 'Band 3',
      `Abrufe ${early}→${hits}, Liste ${fl().artists.map(a => a.name).join(', ')}, Änderung ${JSON.stringify(st.changes.at(-1))}`);

    // App schickt einen alten Stand (ohne Band 4/5) → wird beim Speichern ergänzt
    const stale = [{ id: 'fest', name: 'Wacken 2027', artists: [{ id: id(1), name: 'Band 1' }], festival: { source: 'wacken', uid: 11, removed: [id(2)] } }];
    fest.applyToLists(stale, t);
    check('F5 Alter Stand aus der App: fehlende Bands werden ergänzt, entfernte nicht', stale[0].artists.map(a => a.name).join() === 'Band 1,Band 4,Band 5',
      stale[0].artists.map(a => a.name).join());

    // Abruf scheitert → alter Stand bleibt, Fehler gemeldet; neue Ausgabe (uid 12) lässt die alte Liste in Ruhe
    fail = true; t += DAY;
    await fest.tick(t);
    const afterFail = fl().artists.length;
    const errSt = fest.status('wacken');
    fail = false; lineup = [entry(7, { uid: 12 })]; t += DAY;
    await fest.tick(t);
    const st12 = fest.status('wacken'), st11 = fest.status('wacken', { uid: 11 });
    check('F6 Abruf scheitert: Liste unverändert, Fehler sichtbar; neue Ausgabe: alte Liste bleibt, als abgeschlossen erkennbar',
      afterFail === 4 && /503/.test(errSt.error) && fl().artists.length === 4 && st12.uid === 12 && st11.current === false && st11.count === 4,
      `nach Fehler ${afterFail} (${errSt.error}), danach ${fl().artists.length}, Ausgabe ${st12.uid}, alte ${st11.count} Bands current=${st11.current}`);

    // Gleiche Kennung, aber das Line-up ist größtenteils neu (nächstes Jahr) → neue Ausgabe, alte Liste bleibt
    {
      const D2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-fest2-'));
      let lu = Array.from({ length: 30 }, (_, i) => entry(i + 1));
      let st2 = { lists: [{ id: 'f', name: 'W', artists: [], festival: { source: 'wacken', uid: 11, removed: [] } }] };
      const f2 = createFestivals({ file: path.join(D2, 'f.json'), log: quiet, fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(lu) }),
        loadData: () => JSON.parse(JSON.stringify(st2)), saveData: d => { st2 = JSON.parse(JSON.stringify(d)); return true; } });
      await f2.tick(t); const n1 = st2.lists[0].artists.length;
      lu = [...Array.from({ length: 10 }, (_, i) => entry(i + 1)), ...Array.from({ length: 25 }, (_, i) => entry(100 + i))];
      await f2.tick(t + DAY);
      const s = f2.status('wacken');
      check('F6c Gleiche Kennung, Line-up größtenteils ausgetauscht → neue Ausgabe; die alte Liste behält ihre 30 Bands',
        n1 === 30 && st2.lists[0].artists.length === 30 && s.uid === 12 && s.count === 35 && f2.status('wacken', { uid: 11 }).count === 30,
        `vorher ${n1}, danach ${st2.lists[0].artists.length}, aktuelle Ausgabe ${s.uid} (${s.count} Bands)`);
      fs.rmSync(D2, { recursive: true, force: true });
    }

    // „Jetzt prüfen" höchstens alle 10 min
    const h0 = hits;
    await fest.refresh('wacken', { force: true, now: t + 60000 });
    await fest.refresh('wacken', { force: true, now: t + 11 * 60000 });
    check('F6b „Jetzt prüfen": innerhalb von 10 min kein neuer Abruf, danach schon', hits === h0 + 1, `Abrufe +${hits - h0}`);

    // Neustart: Stand kommt aus der Datei
    const again = createFestivals({ file: path.join(DIR, 'festivals.json'), fetchImpl, log: quiet, loadData: () => store, saveData: () => true });
    check('F7 Neustart: Line-up-Stand bleibt erhalten (data/festivals.json)', again.status('wacken', { uid: 11 }).count === 4 && again.status('wacken').uid === 12,
      JSON.stringify(again.status('wacken', { uid: 11 })).slice(0, 120));
    fs.rmSync(DIR, { recursive: true, force: true });
  }

  // F8–F10 laufender Server mit Ersatz-Quelle
  {
    let lineup = [entry(1), entry(2)], hits = 0;
    const stub = http.createServer((q, r) => { hits++; r.writeHead(200, { 'Content-Type': 'application/json' }); r.end(JSON.stringify(lineup)); });
    await new Promise(r => stub.listen(0, '127.0.0.1', r));
    const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-fest-srv-'));
    const PORT = 39600 + Math.floor(Math.random() * 300), BASE = `http://127.0.0.1:${PORT}`;
    const p = spawn(process.execPath, [path.join(__dirname, '..', 'sync-server', 'sync-server.js')], { stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ALLOW_OPEN: '1', TEST_HOOKS: '1', PORT: String(PORT), DATA_DIR: DIR, FESTIVAL_WACKEN_URL: `http://127.0.0.1:${stub.address().port}/bandlist.json` } });
    await new Promise((res, rej) => { p.stdout.on('data', d => { if (String(d).includes('läuft auf Port')) res(); }); p.on('exit', c => rej(new Error('Server beendet ' + c))); });
    const req = async (method, u, body) => { const r = await fetch(BASE + u, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };

    const g = await req('GET', '/api/festival?source=wacken');
    const g2 = await req('GET', '/api/festival?source=wacken');
    const unk = await req('GET', '/api/festival?source=nope');
    check('F8 GET /api/festival: Line-up mit Bands, zweiter Aufruf aus dem Speicher, unbekannte Quelle 404',
      g.status === 200 && g.json.bands.length === 2 && g.json.uid === 11 && g2.json.bands.length === 2 && hits === 1 && unk.status === 404,
      `Status ${g.status}, ${g.json?.bands?.length} Bands, Abrufe ${hits}, unbekannt ${unk.status}`);

    await req('POST', '/api/lists', { lists: [{ id: 'fest', name: 'W', artists: [{ id: id(1), name: 'Band 1' }], festival: { source: 'wacken', uid: 11, removed: [] } }] });
    const l1 = await req('GET', '/api/lists');
    lineup = [entry(1), entry(2), entry(3)];
    const r1 = await req('POST', '/api/festival/refresh?source=wacken');
    const l2 = await req('GET', '/api/lists');
    const ov = await req('GET', '/api/festivals');
    check('F9 Speichern ergänzt fehlende Bands; „Jetzt prüfen" holt neu und gleicht die Listen auf dem Server an; Übersicht ohne Bandliste',
      l1.json.lists[0].artists.length === 2 && r1.json.count === 3 && hits === 2 && l2.json.lists[0].artists.length === 3
        && ov.json.sources[0].source === 'wacken' && ov.json.sources[0].changes.at(-1).added.join() === 'Band 3' && !('bands' in ov.json.sources[0]),
      `nach Speichern ${l1.json.lists[0].artists.length}, nach Prüfen ${l2.json.lists[0].artists.length}, Abrufe ${hits}, Übersicht ${JSON.stringify(ov.json.sources[0]).slice(0, 120)}`);

    const file = JSON.parse(fs.readFileSync(path.join(DIR, 'festivals.json'), 'utf8'));
    check('F10 Stand in data/festivals.json (Volume)', file.sources.wacken.editions['11'].bands.length === 3, Object.keys(file.sources).join());
    p.kill('SIGTERM'); await new Promise(x => p.on('exit', x));
    stub.close();
    fs.rmSync(DIR, { recursive: true, force: true });
  }
  process.exit(report('Festival-Listen') ? 1 : 0);
})().catch(e => { console.error('TESTFEHLER', e); process.exit(1); });
