// Regressionstests für spotify-api.js — läuft in einer Node-VM mit simuliertem Spotify (fetch-Mock).
// Start: node tests/logic.test.js
'use strict';
const fs = require('fs'), vm = require('vm'), path = require('path');
const { check, report } = require('./harness');

// ES-Modul → Skript wie in der Server-Sandbox (v2.2.0)
const { esmToScript } = require('../sync-server/lib/esm-script');
const SRC = esmToScript(fs.readFileSync(path.join(__dirname, '..', 'spotify-api.js'), 'utf8'))
  .replace('const MIN_INTERVAL = 1000;', 'const MIN_INTERVAL = 0;'); // Drosselung im Test aus
const SCRIPT = new vm.Script(SRC + ';this.SpotifyAPI = SpotifyAPI;');
// Für die Drossel-Tests (L21–L23): echte Drossel, aber Zeiten im Millisekundenbereich
const SCRIPT_THROTTLED = new vm.Script(esmToScript(fs.readFileSync(path.join(__dirname, '..', 'spotify-api.js'), 'utf8'))
  .replace('const MIN_INTERVAL = 1000;', 'const MIN_INTERVAL = 50;')
  .replace('const MAX_INTERVAL = 4000;', 'const MAX_INTERVAL = 200;')
  .replace('const LONG_BLOCK   = 60000;', 'const LONG_BLOCK   = 150;')
  .replace('const BACKOFF_BASE = 30;', 'const BACKOFF_BASE = 0.05;') + ';this.SpotifyAPI = SpotifyAPI;');

function resp(status, body, headers = {}) {
  return { status, ok: status >= 200 && status < 300, headers: { get: k => headers[k] ?? null }, json: async () => body };
}
function makeApi(routes, { loggedIn = true, script = SCRIPT } = {}) {
  const calls = [], store = {};
  const ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  const fetchMock = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body, headers: opts.headers || {}, t: Date.now() });
    for (const [re, fn] of routes) { const m = String(url).match(re); if (m) return fn(m, opts); }
    return resp(404, { error: 'no route' });
  };
  const win = { location: { href: '', search: '', pathname: '/' }, history: { replaceState() {} } };
  const ctx = { localStorage: ls, sessionStorage: ls, fetch: fetchMock, console: { log() {}, warn() {}, error() {} },
    window: win, document: { title: '' }, setTimeout, clearTimeout, AbortController, URLSearchParams, TextEncoder,
    crypto: globalThis.crypto, btoa, Date, Math, JSON, Promise };
  vm.createContext(ctx);
  script.runInContext(ctx);
  if (loggedIn) store.spotify_auth = JSON.stringify({ accessToken: 'AT', tokenExpiry: Date.now() + 3600e3, refreshToken: 'RT1' });
  ctx.SpotifyAPI.init('cid', 'https://x/');
  return { api: ctx.SpotifyAPI, calls, store, win };
}
const album = (id, name, n, type = 'album', year = '2020') => ({ id, name, album_type: type, release_date: `${year}-01-01`, images: [{ url: 'img' }], total_tracks: n, available_markets: ['DE', 'AT'] });
const track = (id, name, artistId = 'A1') => ({ id, name, uri: 'spotify:track:' + id, duration_ms: 200000, artists: [{ id: artistId, name: 'Artist', href: 'x' }], available_markets: ['DE', 'AT', 'CH'], external_urls: { spotify: 'x' } });
const pickN = async (api, n, args) => { const out = []; for (let i = 0; i < n; i++) out.push(await api.getRandomTrack(...args())); return out; };

(async () => {
  // L1 — Fehlgeschlagener Album-Abruf wird NICHT gecacht
  {
    let down = true;
    const { api, calls } = makeApi([
      [/\/artists\/A1\/albums/, () => down ? resp(403, { error: { message: 'Forbidden' } }) : resp(200, { items: [album('AL1', 'Album', 2)] })],
      [/\/albums\/AL1\/tracks/, () => resp(200, { items: [track('T1', 'Song 1'), track('T2', 'Song 2')] })],
      [/sync\.test\/api\//, () => resp(200, { success: true })],
    ]);
    api.setServerCacheUrl('https://sync.test');
    const first = await api.getRandomTrack('A1', {}, new Set(), new Set(), false, {});
    down = false;
    const second = await api.getRandomTrack('A1', {}, new Set(), new Set(), false, {});
    const pushedEmpty = calls.some(c => c.url.includes('/api/cache') && c.method === 'POST' && JSON.parse(c.body).albums.length === 0);
    check('L1 Album-Abruf mit 403 wird nicht gecacht, nächster Versuch klappt', first === null && second && !pushedEmpty,
      `1. Versuch: ${first?.name ?? null}, 2. Versuch: ${second?.name ?? null}, leere Liste gepusht: ${pushedEmpty}`);
  }

  // L2 — Ergebnis trägt artistId + variantIds (Single + Albumversion)
  {
    const { api } = makeApi([
      [/\/artists\/A1\/albums/, () => resp(200, { items: [album('AL1', 'Album', 2), album('S1', 'Hey Sturm', 1, 'single')] })],
      [/\/albums\/AL1\/tracks/, () => resp(200, { items: [track('ALB1', 'Hey Sturm'), track('ALB2', 'Anderer Song')] })],
      [/\/albums\/S1\/tracks/, () => resp(200, { items: [track('SGL1', 'Hey Sturm - Single Version')] })],
    ]);
    await api.getArtistTrackStatus('A1'); // Cache warm (beide Alben bekannt)
    let t;
    for (let i = 0; i < 40 && !(t && t.name.startsWith('Hey Sturm')); i++) t = await api.getRandomTrack('A1', {}, new Set(), new Set(), false, {});
    const v = (t?.variantIds || []).slice().sort().join(',');
    check('L2 Track hat artistId und alle Versions-IDs (für die Sofort-Sperre)', t?.artistId === 'A1' && v === 'ALB1,SGL1',
      `artistId=${t?.artistId}, gewählt=${t?.id}, variantIds=${v}`);
  }

  // L3 — Single + Album: Song kommt nicht doppelt so oft (mit Sperre: jeder Song genau 1× pro Durchlauf)
  {
    const albumTracks = Array.from({ length: 12 }, (_, i) => track('ALB' + i, `Song ${i}`));
    albumTracks[0].name = 'Harlekin und Krieger'; albumTracks[1].name = 'Hey Sturm';
    const { api } = makeApi([
      [/\/artists\/A1\/albums/, () => resp(200, { items: [album('AL1', 'Album', 12), album('S1', 'Harlekin und Krieger', 1, 'single'), album('S2', 'Hey Sturm (Radio Edit)', 1, 'single')] })],
      [/\/albums\/AL1\/tracks/, () => resp(200, { items: albumTracks })],
      [/\/albums\/S1\/tracks/, () => resp(200, { items: [track('SGL1', 'Harlekin und Krieger')] })],
      [/\/albums\/S2\/tracks/, () => resp(200, { items: [track('SGL2', 'Hey Sturm (Radio Edit)')] })],
    ]);
    const hist = { A1: [] }, counts = {};
    for (let i = 0; i < 120; i++) {
      const t = await api.getRandomTrack('A1', {}, new Set(), new Set(), false, hist);
      const key = t.name.replace(' (Radio Edit)', '');
      counts[key] = (counts[key] || 0) + 1;
      for (const id of t.variantIds) if (!hist.A1.includes(id)) hist.A1.push(id); // wie lockTrackForArtist
    }
    const vals = Object.values(counts);
    check('L3 Single + Albumversion zählen als EIN Song (120 Picks, 12 Songs → je 10×)',
      Object.keys(counts).length === 12 && Math.min(...vals) === 10 && Math.max(...vals) === 10,
      `"Harlekin und Krieger": ${counts['Harlekin und Krieger']}×, "Hey Sturm": ${counts['Hey Sturm']}×, Spanne ${Math.min(...vals)}–${Math.max(...vals)}`);
  }

  // L4 — Kalter Cache: ein Shuffle braucht nur wenige Spotify-Requests
  {
    const albums = Array.from({ length: 30 }, (_, i) => album('AL' + i, 'Album ' + i, 10));
    const { api, calls } = makeApi([
      [/\/artists\/A1\/albums\?.*offset=(\d+)/, (m) => resp(200, { items: albums.slice(+m[1], +m[1] + 10) })],
      [/\/albums\/(AL\d+)\/tracks/, (m) => resp(200, { items: Array.from({ length: 10 }, (_, j) => track(m[1] + 'T' + j, m[1] + ' S' + j)) })],
    ]);
    const t = await api.getRandomTrack('A1', {}, new Set(), new Set(), false, {});
    const n = calls.filter(c => c.url.includes('api.spotify.com')).length;
    check('L4 Kalter Cache (30 Alben): ein Shuffle braucht ≤ 8 Requests (vorher 29)', t && n <= 8, `${n} Requests`);
  }

  // L5 — Gleichverteilung bei kaltem Cache (Rejection Sampling): Single-Track-Alben nicht bevorzugt
  {
    const ALBUMS = [album('B1', 'Single A', 1, 'single'), album('B2', 'Single B', 1, 'single'), album('B3', 'EP', 4), album('B4', 'Big', 14)];
    const TR = { B1: [track('x1', 'Single A')], B2: [track('x2', 'Single B')],
      B3: Array.from({ length: 4 }, (_, i) => track('ep' + i, 'EP ' + i)), B4: Array.from({ length: 14 }, (_, i) => track('bg' + i, 'Big ' + i)) };
    const routes = [
      [/\/artists\/A1\/albums/, () => resp(200, { items: ALBUMS })],
      [/\/albums\/(B\d)\/tracks/, (m) => resp(200, { items: TR[m[1]] })],
    ];
    const RUNS = 2000, counts = {};
    for (let i = 0; i < RUNS; i++) {
      const { api } = makeApi(routes); // jedes Mal frischer (kalter) Cache
      const t = await api.getRandomTrack('A1', {}, new Set(), new Set(), false, {});
      counts[t.id] = (counts[t.id] || 0) + 1;
    }
    const exp = RUNS / 20, singles = ((counts.x1 || 0) + (counts.x2 || 0)) / 2;
    const big = Object.entries(counts).filter(([k]) => k.startsWith('bg')).reduce((s, [, c]) => s + c, 0) / 14;
    check('L5 Kalter Cache: jeder Song gleich wahrscheinlich (Single ≈ Albumtrack)',
      Math.abs(singles / exp - 1) < 0.35 && Math.abs(big / exp - 1) < 0.15,
      `erwartet ${exp}× je Song — Singles Ø ${singles.toFixed(0)}×, Album-Tracks Ø ${big.toFixed(0)}× (${RUNS} kalte Starts)`);
  }

  // L6 — Gleichzeitiger Token-Refresh → nur EIN Refresh, kein Logout
  {
    let current = 'RT1', refreshes = 0;
    const { api, store } = makeApi([
      [/accounts\.spotify\.com\/api\/token/, async (m, opts) => {
        refreshes++;
        const sent = new URLSearchParams(opts.body).get('refresh_token');
        await new Promise(r => setTimeout(r, 20));
        if (sent !== current) return resp(400, { error: 'invalid_grant' });
        current = 'RT' + (refreshes + 1);
        return resp(200, { access_token: 'AT' + refreshes, expires_in: 3600, refresh_token: current });
      }],
    ], { loggedIn: false });
    store.spotify_auth = JSON.stringify({ accessToken: 'OLD', tokenExpiry: Date.now() - 1000, refreshToken: 'RT1' });
    api.init('cid', 'https://x/');
    const r = await Promise.allSettled([api.getToken(), api.getToken(), api.getToken()]);
    check('L6 Drei gleichzeitige Token-Refreshes → 1 Request, eingeloggt bleiben',
      refreshes === 1 && api.isLoggedIn() && r.every(x => x.status === 'fulfilled' && x.value === 'AT1'),
      `Refresh-Requests: ${refreshes}, Ergebnisse: ${r.map(x => x.value || x.reason?.message).join(', ')}, eingeloggt: ${api.isLoggedIn()}`);
  }

  // L7 — Live-Filter: Wortgrenzen
  {
    const names = ['Deliverance', 'Alive', 'Olive Tree', 'Live at Wacken', 'Oblivion'];
    const trackNames = { AL0: 'Born to Live Free', AL1: 'Alive', AL2: 'Song (Live)', AL3: 'Intro', AL4: 'Song - Live in Berlin' };
    const { api } = makeApi([
      [/\/artists\/A1\/albums/, () => resp(200, { items: names.map((n, i) => album('AL' + i, n, 1)) })],
      [/\/albums\/(AL\d)\/tracks/, (m) => resp(200, { items: [track(m[1] + 'T', trackNames[m[1]])] })],
    ]);
    const seen = new Set();
    for (let i = 0; i < 80; i++) { const t = await api.getRandomTrack('A1', { noLive: true }, new Set(), new Set(), false, {}); if (t) seen.add(t.name); }
    const ok = seen.has('Born to Live Free') && seen.has('Alive') && !seen.has('Song (Live)') && !seen.has('Intro') && !seen.has('Song - Live in Berlin');
    check('L7 Live-Filter: „Deliverance/Alive/Olive" bleiben, „Live at …/(Live)" fliegen raus', ok, `gespielt: ${[...seen].join(', ')}`);
  }

  // L8 — Commentary-Filter (Track- UND Albumname)
  {
    const { api } = makeApi([
      [/\/artists\/A1\/albums/, () => resp(200, { items: [album('AL1', 'The Nexus', 2), album('AL2', 'The Nexus (Commentary)', 2)] })],
      [/\/albums\/AL1\/tracks/, () => resp(200, { items: [track('N1', 'The Nexus'), track('N2', 'The Nexus - Commentary')] })],
      [/\/albums\/AL2\/tracks/, () => resp(200, { items: [track('C1', 'Ekleipsis'), track('C2', 'Aenimus')] })],
    ]);
    const on = new Set((await pickN(api, 60, () => ['A1', { noCommentary: true }, new Set(), new Set(), false, {}])).map(t => t?.id));
    const off = new Set((await pickN(api, 120, () => ['A1', {}, new Set(), new Set(), false, {}])).map(t => t?.id));
    check('L8 Commentary-Filter entfernt „… - Commentary" und Alben „(Commentary)"',
      on.size === 1 && on.has('N1') && off.has('N2') && off.has('C1'),
      `mit Filter: ${[...on].join(',')} — ohne Filter: ${[...off].sort().join(',')}`);
  }

  // L9 — Track-Cache wird verschlankt zum Server geschickt
  {
    const { api, calls } = makeApi([
      [/\/artists\/A1\/albums/, () => resp(200, { items: [album('AL1', 'Album', 1)] })],
      [/\/albums\/AL1\/tracks/, () => resp(200, { items: [track('T1', 'Song')] })],
      [/sync\.test\/api\//, () => resp(200, { success: true })],
    ]);
    api.setServerCacheUrl('https://sync.test');
    await api.getRandomTrack('A1', {}, new Set(), new Set(), false, {});
    await new Promise(r => setTimeout(r, 10));
    const tPost = calls.find(c => c.url.includes('/api/tracks') && c.method === 'POST');
    const aPost = calls.find(c => c.url.includes('/api/cache') && c.method === 'POST');
    const t = tPost && JSON.parse(tPost.body).tracks[0], a = aPost && JSON.parse(aPost.body).albums[0];
    check('L9 Cache-Einträge ohne available_markets/href/external_urls',
      t && a && !('available_markets' in t) && !('external_urls' in t) && !t.artists[0].href && !('available_markets' in a) && t.album.release_date && a.total_tracks === 1,
      `Track-Felder: ${t && Object.keys(t).join(',')}`);
  }

  // L10 — Playlist über die seit Feb 2026 gültigen Endpunkte
  {
    const { api, calls } = makeApi([
      [/\/me\/playlists$/, () => resp(201, { id: 'PL1' })],
      [/\/playlists\/PL1\/items$/, () => resp(201, { snapshot_id: 's' })],
    ]);
    const uris = Array.from({ length: 150 }, (_, i) => 'spotify:track:' + i);
    await api.createPlaylist('Test', 'desc', uris);
    const posts = calls.filter(c => c.method === 'POST').map(c => c.url.replace('https://api.spotify.com/v1', ''));
    check('L10 Playlist: POST /me/playlists + /playlists/{id}/items (in 100er-Blöcken)',
      posts.join(' ') === '/me/playlists /playlists/PL1/items /playlists/PL1/items', posts.join(' '));
  }

  // L19 — Playlist für unterwegs: Inhalt ersetzen (PUT + POST in 100er-Blöcken), Details, Bibliothek;
  //        200 ohne Inhalt (PUT /playlists/{id}, PUT /me/library) darf nicht als Fehler enden
  {
    const empty200 = () => ({ status: 200, ok: true, headers: { get: () => null }, json: async () => { throw new SyntaxError('Unexpected end of JSON input'); } });
    const { api, calls } = makeApi([
      [/\/playlists\/PL1\/items$/, () => resp(200, { snapshot_id: 's' })],
      [/\/playlists\/PL1$/, empty200],
      [/\/me\/library\?/, empty200],
    ]);
    const uris = Array.from({ length: 250 }, (_, i) => 'spotify:track:' + i);
    let err = null;
    try {
      await api.replacePlaylistItems('PL1', uris);
      await api.updatePlaylistDetails('PL1', { name: 'Music Shuffle – Metal', description: 'd' });
      await api.savePlaylistToLibrary('PL1');
    } catch (e) { err = e; }
    const seq = calls.map(c => `${c.method} ${decodeURIComponent(c.url.replace('https://api.spotify.com/v1', ''))}`);
    const sizes = calls.filter(c => c.url.endsWith('/items')).map(c => JSON.parse(c.body).uris.length).join('/');
    const bad = await api.replacePlaylistItems('../me', uris).catch(e => e.status);
    check('L19 Playlist ersetzen: PUT items (100) + POST (100, 50), Details per PUT, Bibliothek per PUT /me/library',
      !err && seq.join(' | ') === 'PUT /playlists/PL1/items | POST /playlists/PL1/items | POST /playlists/PL1/items | PUT /playlists/PL1 | PUT /me/library?uris=spotify:playlist:PL1'
        && sizes === '100/100/50' && bad === 400,
      `${err ? 'Fehler: ' + err.message + ' — ' : ''}${seq.join(' | ')} — Blöcke ${sizes}, manipulierte ID → ${bad}`);
  }

  // L21 — Drossel hält auch bei gleichzeitigen Aufrufen (Shuffle + Queue + Playlist parallel)
  {
    const { api, calls } = makeApi([[/\/search/, () => resp(200, { artists: { items: [] } })]], { script: SCRIPT_THROTTLED });
    await Promise.all(Array.from({ length: 6 }, () => api.searchArtists('x')));
    const gaps = calls.slice(1).map((c, i) => c.t - calls[i].t);
    check('L21 Drossel: 6 parallele Anfragen gehen nacheinander raus (≥ MIN_INTERVAL Abstand), nicht gleichzeitig',
      // Gesamtdauer statt Einzelabstand (Timer können sich verspäten); gleichzeitig = Abstand ~0 ms
      calls.length === 6 && calls[5].t - calls[0].t >= 230 && Math.min(...gaps) >= 20, `Abstände ${gaps.join('/')} ms (MIN_INTERVAL im Test 50 ms)`);
  }

  // L22 — 429 ohne lesbares Retry-After (wie im Browser): ALLE Anfragen pausieren gemeinsam,
  //        danach größerer Abstand; nichts schlägt fehl
  {
    let first = true;
    const { api, calls } = makeApi([[/\/search/, () => { if (first) { first = false; return resp(429, {}); } return resp(200, { artists: { items: [] } }); }]], { script: SCRIPT_THROTTLED });
    const f0 = api.failureCount();
    const p = Promise.all(Array.from({ length: 4 }, () => api.searchArtists('x')));
    await new Promise(r => setTimeout(r, 10));
    const blocked = api.rateLimitedFor();
    const res = await p.then(() => 'ok', e => e.message);
    const t429 = calls[0].t, after = calls.slice(1).map(c => c.t - t429);
    const gaps = calls.slice(2).map((c, i) => c.t - calls[i + 1].t);
    check('L22 429 ohne Retry-After: alle pausieren gemeinsam (Backoff), danach doppelter Abstand, keine Anfrage schlägt fehl',
      res === 'ok' && blocked > 0 && Math.min(...after) >= 40 && calls[4].t - calls[1].t >= 280 && Math.min(...gaps) >= 60 && api.failureCount() === f0 && calls.length === 5,
      `Ergebnis ${res}, Sperre gemeldet ${blocked} ms, erste Anfrage nach dem 429 nach ${Math.min(...after)} ms, Abstände danach ${gaps.join('/')} ms, ${calls.length} Anfragen`);
  }

  // L23 — Dauerhaftes 429: exponentiell zurückweichen, lange Sperren sofort melden statt warten,
  //        pro Sperre nur EINE Testanfrage; lesbares Retry-After (z. B. 1 h) gilt direkt
  {
    const { api, calls } = makeApi([[/\/search/, () => resp(429, {})]], { script: SCRIPT_THROTTLED });
    const t0 = Date.now();
    const e1 = await api.searchArtists('x').catch(e => e);
    const ms = Date.now() - t0, n1 = calls.length;
    const e2 = await api.searchArtists('x').catch(e => e);
    const n2 = calls.length;
    await new Promise(r => setTimeout(r, Math.max(0, e1.retryAt - Date.now()) + 20));
    const e3 = await api.searchArtists('x').catch(e => e);
    const n3 = calls.length;
    const h = makeApi([[/\/search/, () => resp(429, {}, { 'Retry-After': '3600' })]], { script: SCRIPT_THROTTLED });
    const e4 = await h.api.searchArtists('x').catch(e => e);
    check('L23 Dauer-429: Backoff 50→100→200 ms, dann sofort melden; während der Sperre keine Anfrage, danach genau eine; Retry-After 1 h wird übernommen',
      e1.status === 429 && n1 === 3 && ms < 1000 && e2.status === 429 && n2 === n1 && e3.status === 429 && n3 === n1 + 1
        && api.failureCount() === 3 && e4.status === 429 && h.calls.length === 1 && e4.retryAt - Date.now() > 3500e3,
      `1. Aufruf: ${n1} Anfragen, ${ms} ms → ${e1.status}; während Sperre: ${n2 - n1} Anfragen; nach Sperre: ${n3 - n2}; Fehler gezählt ${api.failureCount()}; Retry-After 1 h → ${h.calls.length} Anfrage, frei in ${Math.round((e4.retryAt - Date.now()) / 60000)} min`);
  }

  // L24 — Cache (v2.0.0): Songlisten nach 21 Tagen, Album-Listen nach 7 Tagen neu fragen; scheitert das,
  //        gilt der alte Stand als Reserve — aber höchstens 30 Tage (Spotify Developer Terms IV.3)
  {
    const DAY = 24 * 3600e3, now = Date.now();
    const tr = id => ({ id, name: id, uri: 'spotify:track:' + id, duration_ms: 1, artists: [{ id: 'A1', name: 'A' }] });
    const { api, calls } = makeApi([
      [/\/api\/tracks$/, () => resp(200, { cache: { W10: { ts: now - 10 * DAY, tracks: [tr('t10')] }, W31: { ts: now - 31 * DAY, tracks: [tr('t31')] },
        W25: { ts: now - 25 * DAY, tracks: [tr('t25')] }, W40: { ts: now - 40 * DAY, tracks: [tr('t40')] } } })],
      [/\/api\/cache$/, () => resp(200, { cache: { ART2: { ts: now - 2 * DAY, albums: [{ id: 'X', name: 'X', total_tracks: 1 }] },
        ART8: { ts: now - 8 * DAY, albums: [{ id: 'Z', name: 'Z', total_tracks: 1 }] }, ART9: { ts: now - 9 * DAY, albums: [{ id: 'V', name: 'V', total_tracks: 1 }] } } })],
      [/\/albums\/W(25|40)\/tracks/, () => resp(500, { error: { status: 500 } })],
      [/\/albums\/\w+\/tracks/, () => resp(200, { items: [tr('neu')] })],
      [/\/artists\/ART8\/albums/, () => resp(200, { items: [{ id: 'Y', name: 'Y', album_type: 'album', total_tracks: 1, images: [] }] })],
      [/\/artists\/ART9\/albums/, () => resp(500, { error: { status: 500 } })],
    ]);
    api.setServerCacheUrl('https://sync.test');
    await api.loadServerTrackCache();
    const albumsLoaded = await api.loadServerCache();
    const sp = () => calls.filter(c => c.url.includes('api.spotify.com')).length;
    const n0 = sp();
    const t10 = await api.getAlbumTracks('W10');
    const n1 = sp();
    const t31 = await api.getAlbumTracks('W31');
    const n2 = sp();
    const t25 = await api.getAlbumTracks('W25');               // 25 Tage, Auffrischen scheitert → alter Stand
    const t40 = await api.getAlbumTracks('W40', { id: 'W40' }); // 40 Tage: gar nicht erst geladen → nichts
    const a2 = await api.getArtistAlbumsFull('ART2');          // 2 Tage: frisch
    const n3 = sp();
    const a8 = await api.getArtistAlbumsFull('ART8');          // 8 Tage: neu gefragt
    const a9 = await api.getArtistAlbumsFull('ART9');          // 9 Tage, Auffrischen scheitert → alter Stand
    const t25again = await api.getAlbumTracks('W25');
    check('L24 Cache: Songliste 10 Tage aus dem Cache, 31 Tage neu geladen; Album-Liste 2 Tage aus dem Cache, 8 Tage neu geladen; scheitert das Auffrischen, bleibt der alte Stand — höchstens 30 Tage',
      albumsLoaded === true && t10[0]?.id === 't10' && n1 === n0 && t31[0]?.id === 'neu' && n2 === n1 + 1 && t25[0]?.id === 't25' && t25again[0]?.id === 't25' && t40.length === 0
        && a2.map(a => a.id).join() === 'X' && a8.map(a => a.id).join() === 'Y' && a9.map(a => a.id).join() === 'V',
      `Songlisten: 10 Tage ${t10[0]?.id} (${n1 - n0} Anfr.), 31 Tage ${t31[0]?.id} (${n2 - n1} Anfr.), 25 Tage + Fehler ${t25[0]?.id}/${t25again[0]?.id}, 40 Tage ${t40.length} Songs; Album-Listen: 2 Tage ${a2.map(a => a.id)}, 8 Tage ${a8.map(a => a.id)}, 9 Tage + Fehler ${a9.map(a => a.id)}`);
  }

  // L25 — Sperrende vom Server übernehmen (v1.9.1): bis dahin keine einzige Anfrage, Vergangenes
  //        wird ignoriert, unplausibel lange Werte auf 48 h begrenzt
  {
    const { api, calls } = makeApi([[/\/search/, () => resp(200, { artists: { items: [] } })]]);
    const past = api.adoptRateLimit(Date.now() - 1000);
    const ok = api.adoptRateLimit(Date.now() + 3600e3);
    const e = await api.searchArtists('x').catch(err => err);
    const n = calls.length;
    const h2 = makeApi([]);
    h2.api.adoptRateLimit(Date.now() + 30 * 24 * 3600e3);
    const capped = h2.api.rateLimitedFor();
    check('L25 Sperre vom Server übernehmen: keine Anfrage bis zum Ende, Vergangenes ignoriert, max. 48 h',
      past === false && ok === true && e?.status === 429 && n === 0 && api.rateLimitedFor() > 3590e3 && capped <= 48 * 3600e3 && capped > 47 * 3600e3,
      `vergangen übernommen ${past}, 1 h übernommen ${ok}, Anfrage → ${e?.status} (${n} an Spotify), Rest ${Math.round(api.rateLimitedFor() / 60000)} min, 30 Tage → ${Math.round(capped / 3600e3)} h`);
  }

  // L26 — Kontingent (429 + reason QUOTA_EXCEEDED, v1.10.0): nur die betroffene Gruppe wird gesperrt
  //        (Browser ohne Retry-After: 30 min, dann ×2), keine Wiederholungen, andere Gruppen laufen weiter;
  //        ein normales 429 ohne reason bleibt beim alten Weg
  {
    let quotaHits = 0;
    const { api, calls } = makeApi([
      [/\/search/, () => { quotaHits++; return resp(429, { error: { status: 429, message: 'Too many requests', reason: 'QUOTA_EXCEEDED' } }); }],
      [/\/me\/player\/devices/, () => resp(200, { devices: [{ id: 'D1' }] })],
    ]);
    const t0 = Date.now();
    const e1 = await api.searchArtists('Robse').catch(err => err);
    const n1 = calls.length;
    const e2 = await api.searchArtists('Hiraes').catch(err => err);    // gleiche Gruppe → ohne Anfrage
    const n2 = calls.length;
    const devices = await api.getDevices().catch(err => err);            // andere Gruppe → geht raus
    const left = api.rateLimitedFor();
    check('L26 QUOTA_EXCEEDED: nur die Gruppe gesperrt (30 min), keine Wiederholung, andere Gruppe läuft, quotaBlocked',
      e1?.quota === true && e1.status === 429 && e1.group === 'search' && Math.abs(e1.retryAt - t0 - 30 * 60000) < 5000 && quotaHits === 1 && n1 === 1
        && e2?.quota === true && n2 === n1 && Array.isArray(devices) && devices.length === 1 && api.quotaBlocked() && left > 29 * 60000 && left <= 30 * 60000,
      `1. Fehler ${e1?.message} (quota ${e1?.quota}, +${Math.round((e1?.retryAt - t0) / 60000)} min), Spotify-Anfragen ${n1} → ${n2}, Geräte ${Array.isArray(devices) ? devices.length : devices?.message}, noch ${Math.round(left / 60000)} min`);
  }

  // L27 — Kontingent beim Shuffle (v1.11.0): abgelaufene Albumliste wird weiter genutzt, wenn Spotify
  //        Künstler-Abfragen sperrt; ohne Cache ist der Künstler „nicht nutzbar"; fehlt eine Songliste
  //        wegen Sperre, wird die Song-Sperre NICHT zurückgesetzt (Diskografie ist nicht erschöpft)
  {
    let artistsQuota = false, artistCalls = 0;
    const quota = () => resp(429, { error: { status: 429, message: 'Too many requests', reason: 'QUOTA_EXCEEDED' } });
    const { api } = makeApi([
      [/\/artists\/A1\/albums/, () => { artistCalls++; return artistsQuota ? quota() : resp(200, { items: [album('AL1', 'Album', 2), album('AL2', 'Zweites', 2)] }); }],
      [/\/albums\/AL1\/tracks/, () => resp(200, { items: [track('T1', 'Song 1'), track('T2', 'Song 2')] })],
      [/\/albums\/AL2\/tracks/, () => quota()],
      [/\/api\/token/, () => resp(200, { access_token: 'AT2', expires_in: 3600 * 48, refresh_token: 'RT2' })], // nach dem Zeitsprung
    ]);
    await api.getArtistAlbumsFull('A1');                                              // Albumliste cachen
    const first = await api.getAlbumTracks('AL1', { id: 'AL1', name: 'Album' });       // nur AL1-Songs cachen
    const realNow = Date.now;
    let second, third, c2, c3, usableA1, usableA9, lock;
    try {
      Date.now = () => realNow() + 8 * 24 * 3600e3;                                    // Albumliste älter als 7 Tage
      artistsQuota = true;
      second = await api.getRandomTrack('A1', {}, new Set(), new Set(), false, {});    // fragt → 429 → alte Liste
      c2 = artistCalls;
      third = await api.getRandomTrack('A1', {}, new Set(), new Set(), false, {});     // gesperrt → ohne Anfrage
      c3 = artistCalls;
      usableA1 = api.canUseArtist('A1'); usableA9 = api.canUseArtist('A9');
      const hist = { A1: ['T1', 'T2'] };                                                // AL1 komplett gespielt, AL2 gesperrt
      const fourth = await api.getRandomTrack('A1', {}, new Set(), new Set(), false, hist);
      lock = { track: fourth, hist: hist.A1.join() };
    } finally { Date.now = realNow; }
    check('L27 Kontingent: alte Albumliste weiter genutzt (1× gefragt), nicht gecachter Künstler nicht nutzbar, Song-Sperre bleibt',
      first.length === 2 && ['T1', 'T2'].includes(second?.id) && ['T1', 'T2'].includes(third?.id) && c2 === 2 && c3 === 2 && usableA1 === true && usableA9 === false
        && lock.track === null && lock.hist === 'T1,T2',
      `AL1 ${first.length} Songs, abgelaufen+gesperrt: ${second?.id} (Künstler-Anfragen ${c2}), danach ${third?.id} (${c3}), nutzbar A1 ${usableA1} / A9 ${usableA9}, alles gespielt → ${lock.track?.id ?? null}, Sperre ${lock.hist}`);
  }

  // L28 — Song-Gedächtnis der Playlist für unterwegs (v1.12.0): ausgeschlossen sind auch andere Versionen
  //        desselben Songs; ist alles ausgeschlossen, kommt nichts (auch nicht nach Zurücksetzen der Sperre)
  {
    const { api } = makeApi([
      [/\/artists\/A1\/albums/, () => resp(200, { items: [album('AL1', 'Erstes', 2), album('AL2', 'Best Of', 2)] })],
      [/\/albums\/AL1\/tracks/, () => resp(200, { items: [track('T1', 'Song 1'), track('T2', 'Song 2')] })],
      [/\/albums\/AL2\/tracks/, () => resp(200, { items: [track('T3', 'Song 1'), track('T4', 'Song 3')] })],
    ]);
    await api.getAlbumTracks('AL1', { id: 'AL1', name: 'Erstes' });
    await api.getAlbumTracks('AL2', { id: 'AL2', name: 'Best Of' });
    const picks = new Set();
    for (let i = 0; i < 30; i++) { const t = await api.getRandomTrack('A1', {}, new Set(), new Set(), false, {}, 3, [], new Set(['T1'])); picks.add(t?.id); }
    const hist = { A1: ['T2'] };
    const none = await api.getRandomTrack('A1', {}, new Set(), new Set(), false, hist, 3, [], new Set(['T1', 'T2', 'T4']));
    const fromAlbum = new Set();
    for (let i = 0; i < 10; i++) fromAlbum.add((await api.getRandomTrackFromAlbum('AL2', { id: 'AL2', artistId: 'A1' }, new Set(), new Set(), false, new Set(), {}, new Set(['T1'])))?.id);
    check('L28 Gedächtnis-Ausschluss: andere Version (T3 = „Song 1“) auch weg, alles ausgeschlossen → nichts; Album-Quelle ebenso',
      [...picks].sort().join() === 'T2,T4' && none === null && [...fromAlbum].join() === 'T4',
      `gezogen ${[...picks].sort()}, alles ausgeschlossen → ${none?.id ?? null}, aus Album AL2 ${[...fromAlbum]}`);
  }

  // L29 — „Noch ca. X neue Songs“ (v2.0.0): gemerkte Songs samt Versionen zählen nicht, nicht geladene Alben
  //        werden mit ihrer Songzahl geschätzt (approx), ausgeschöpfte Künstler gezählt, „nur Neues“ (releasedAfter)
  {
    const { api } = makeApi([
      [/\/artists\/A1\/albums/, () => resp(200, { items: [album('AL1', 'Erstes', 2), album('AL2', 'Best Of', 2), album('AL3', 'Neu', 5, 'album', '2026')] })],
      [/\/artists\/A3\/albums/, () => resp(200, { items: [album('AL9', 'Einzig', 1)] })],
      [/\/albums\/AL1\/tracks/, () => resp(200, { items: [track('T1', 'Song 1'), track('T2', 'Song 2')] })],
      [/\/albums\/AL2\/tracks/, () => resp(200, { items: [track('T3', 'Song 1'), track('T4', 'Song 3')] })],
      [/\/albums\/AL9\/tracks/, () => resp(200, { items: [track('T9', 'Song 9', 'A3')] })],
    ]);
    await api.getArtistAlbumsFull('A1'); await api.getArtistAlbumsFull('A3');
    await api.getAlbumTracks('AL1', { id: 'AL1', name: 'Erstes' });
    await api.getAlbumTracks('AL2', { id: 'AL2', name: 'Best Of' });
    await api.getAlbumTracks('AL9', { id: 'AL9', name: 'Einzig' });
    const ex = new Set(['T1', 'T2', 'T9']);
    const all = api.estimateNewSongs(['A1', 'A2', 'A3'], { exclude: ex });
    const recent = api.estimateNewSongs(['A1'], { exclude: ex, filters: { releasedAfter: '2025-06-01' } });
    check('L29 Schätzung: 1 neuer Song (Version zählt nicht) + 5 geschätzt, A2 unbekannt, A3 ausgeschöpft; nur Neues → 5',
      all.songs === 6 && all.approx && all.unknown === 1 && all.exhausted === 1 && recent.songs === 5,
      `alle ${JSON.stringify(all)}, nur Neues ${JSON.stringify(recent)}`);
  }

  // L30 — Intro-Filter (v2.1.0): „Intro", „Intro - …", „… (Intro)" raus; „Introduction", „Intros…"-freie Titel bleiben
  {
    const { api } = makeApi([
      [/\/artists\/A1\/albums/, () => resp(200, { items: [album('AL1', 'Platte', 5)] })],
      [/\/albums\/AL1\/tracks/, () => resp(200, { items: [track('I1', 'Intro'), track('I2', 'Intro - Der Anfang'), track('I3', 'Nachtflug (Intro)'),
        track('K1', 'Introduction'), track('K2', 'Nachtflug')] })],
    ]);
    const on = new Set((await pickN(api, 80, () => ['A1', { noIntro: true }, new Set(), new Set(), false, {}])).map(t => t?.id));
    const off = new Set((await pickN(api, 120, () => ['A1', {}, new Set(), new Set(), false, {}])).map(t => t?.id));
    check('L30 Intro-Filter entfernt „Intro", „Intro - …", „… (Intro)", lässt „Introduction" und normale Songs',
      [...on].sort().join() === 'K1,K2' && off.has('I1') && off.has('I3'),
      `mit Filter: ${[...on].sort().join(',')} — ohne Filter: ${[...off].sort().join(',')}`);
  }

  // L11 — Login fragt die Playlist-Berechtigungen an
  {
    const { api, win } = makeApi([], { loggedIn: false });
    await api.startLogin();
    const scope = new URL(win.location.href).searchParams.get('scope') || '';
    check('L11 Login-Scopes enthalten playlist-modify-private/-public',
      scope.includes('playlist-modify-private') && scope.includes('playlist-modify-public'), scope);
  }

  // L12 — Erschöpfte Diskografie → Sperre wird zurückgesetzt
  {
    const { api } = makeApi([
      [/\/artists\/A1\/albums/, () => resp(200, { items: [album('AL1', 'Album', 2)] })],
      [/\/albums\/AL1\/tracks/, () => resp(200, { items: [track('T1', 'Song 1'), track('T2', 'Song 2')] })],
    ]);
    const hist = { A1: ['T1', 'T2'] };
    const t = await api.getRandomTrack('A1', {}, new Set(), new Set(), false, hist);
    check('L12 Alle Songs gespielt → Reset, es wird weitergespielt', t && hist.A1.length === 0, `gewählt: ${t?.id}, Sperre danach: [${hist.A1}]`);
  }

  // L13 — Manipulierte IDs landen nicht in API-URLs
  {
    const { api, calls } = makeApi([[/./, () => resp(200, { items: [] })]]);
    const r1 = await api.getRandomTrack('../../me/player', {}, new Set(), new Set(), false, {});
    const r2 = await api.getAlbumTracks('x/../../me').catch(e => e.status);
    const leaked = calls.filter(c => c.url.includes('..') || c.url.includes('/me/player'));
    check('L13 Ungültige Spotify-IDs werden abgelehnt, bevor ein Request rausgeht', r1 === null && r2 === 400 && leaked.length === 0,
      `getRandomTrack=${r1}, getAlbumTracks=${r2}, Requests mit manipulierter ID: ${leaked.length}`);
  }

  // L14 — HTTP-Fehler tragen den Status (für den Geräte-Reconnect bei 404)
  {
    const { api } = makeApi([[/\/me\/player\/play/, () => resp(404, { error: { status: 404, message: 'Device not found' } })]]);
    const err = await api.playTrack('spotify:track:x', 'DEV1').catch(e => e);
    check('L14 Abspielen auf verschwundenem Gerät → Fehler mit status 404', err?.status === 404, `status=${err?.status}, msg=${err?.message}`);
  }

  // L15 — Sync-Requests schicken das Spotify-Token mit
  {
    const { api, calls } = makeApi([[/sync\.test\/api\/lists/, () => resp(200, { lists: [] })]]);
    const r = await api.syncFetch('/api/lists', { baseUrl: 'https://sync.test' });
    const c = calls.find(x => x.url.includes('sync.test'));
    check('L15 Sync-Requests mit Authorization: Bearer <Spotify-Token>', r && c?.headers?.Authorization === 'Bearer AT', `Header: ${c?.headers?.Authorization}`);
  }

  // L17 — Album-Einträge der Liste halten die Listen-Filter ein (z.B. Bonus-Live-Disc)
  {
    const { api } = makeApi([
      [/\/albums\/TS\/tracks/, () => resp(200, { items: [track('S1', 'Ministry Of Saints'), track('S2', 'Sex Fire Religion'), track('L1', 'Catch Of The Century - Live in Los Angeles'), track('L2', 'Babylon (Live)')] })],
      [/\/albums\/LV\/tracks/, () => resp(200, { items: [track('V1', 'Intro - Live'), track('V2', 'Opener - Live')] })],
    ]);
    const ts = album('TS', 'Tinnitus Sanctus (Special Edition)', 4), lv = album('LV', 'Fucking With Fire - Live', 2);
    const seen = new Set();
    for (let i = 0; i < 60; i++) seen.add((await api.getRandomTrackFromAlbum('TS', ts, new Set(), new Set(), false, new Set(), { noLive: true }))?.id);
    const live = await api.getRandomTrackFromAlbum('LV', lv, new Set(), new Set(), false, new Set(), { noLive: true });
    check('L17 Album-Einträge: Live-Filter greift, reines Live-Album bleibt spielbar',
      !seen.has('L1') && !seen.has('L2') && seen.has('S1') && seen.has('S2') && !!live,
      `gezogen: ${[...seen].join(',')}; bewusst hinzugefügtes Live-Album: ${live?.name}`);
  }

  // L18 — Service-Worker-Cache-Version passt zur App-Version (sonst bleibt der alte Cache liegen)
  {
    const root = path.join(__dirname, '..');
    const appV = /const APP_VERSION = '([\d.]+)'/.exec(fs.readFileSync(path.join(root, 'js', 'core.js'), 'utf8'))?.[1];
    const cache = /const CACHE_NAME = '([^']+)'/.exec(fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8'))?.[1];
    const badge = ['README.md', 'README_de.md'].every(f => fs.readFileSync(path.join(root, f), 'utf8').includes(`version-${appV}-blue`));
    const log = /version: '([\d.]+)'/.exec(fs.readFileSync(path.join(root, 'js', 'changelog.js'), 'utf8'))?.[1];
    const md = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').includes(`## [${appV}]`);
    check('L18 Release-Checkliste: CACHE_NAME, README-Badges, In-App- und CHANGELOG.md-Eintrag passen zu APP_VERSION',
      cache === `music-shuffle-v${appV}` && badge && log === appV && md, `APP_VERSION ${appV}, CACHE_NAME ${cache}, Badges ${badge}, In-App ${log}, CHANGELOG.md ${md}`);

    // L20 — Automatisches Release (.github/workflows/release.yml): liest APP_VERSION und den
    //        CHANGELOG.md-Abschnitt — für die aktuelle und jede frühere Version, ohne Nachbarabschnitte
    const rn = require(path.join(root, '.github', 'scripts', 'release-notes.js'));
    const versions = [...fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map(m => m[1]);
    const bad = versions.filter(v => { try { const n = rn.releaseNotes(v); return !n.trim() || /^## \[|^---\s*$/m.test(n); } catch { return true; } });
    const notes = rn.releaseNotes(appV);
    let unknown = false; try { rn.releaseNotes('0.0.0'); } catch { unknown = true; }
    const wf = fs.readFileSync(path.join(root, '.github', 'workflows', 'release.yml'), 'utf8');
    const wfOk = /branches: \[main\]/.test(wf) && /contents: write/.test(wf) && /fetch-depth: 0/.test(wf)
      && wf.includes('release-notes.js version') && wf.includes('release-notes.js notes') && wf.includes('gh release create');
    check('L20 Auto-Release: Version + CHANGELOG-Abschnitt werden gelesen, Workflow vollständig',
      rn.appVersion(root) === appV && notes.length > 50 && !bad.length && unknown && wfOk,
      `v${rn.appVersion(root)}, ${notes.length} Zeichen Release-Text, ${versions.length} Abschnitte geprüft${bad.length ? ' — fehlerhaft: ' + bad.join(', ') : ''}, unbekannte Version abgelehnt ${unknown}, Workflow ${wfOk}`);
  }

  // L16 — Jeder in der App benutzte Übersetzungsschlüssel existiert auf Deutsch UND Englisch
  {
    const root = path.join(__dirname, '..');
    const c = { document: { querySelectorAll: () => [], documentElement: {}, dispatchEvent() {} }, CustomEvent: class {},
      localStorage: { getItem: () => null, setItem() {} }, navigator: { language: 'de' }, console };
    vm.createContext(c);
    vm.runInContext(esmToScript(fs.readFileSync(path.join(root, 'i18n.js'), 'utf8')) + ';this.I18N = I18N;', c);
    const files = ['app.js', ...fs.readdirSync(path.join(root, 'js')).map(f => 'js/' + f)];
    const code = files.map(f => fs.readFileSync(path.join(root, f), 'utf8')).join('\n')
      + fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const keys = new Set([...code.matchAll(/I18N\.t\('([a-z_0-9]+)'/g), ...code.matchAll(/'((?:msg|toast)_[a-z_0-9]+)'/g), ...code.matchAll(/data-i18n(?:-title)?="([a-z_0-9]+)"/g)].map(m => m[1]));
    const missing = [];
    for (const lang of ['de', 'en']) { c.I18N.setLang(lang); for (const k of keys) if (c.I18N.t(k) === k) missing.push(`${lang}:${k}`); }
    check('L16 Alle benutzten Übersetzungsschlüssel gibt es auf DE und EN', missing.length === 0,
      missing.length ? missing.join(', ') : `${keys.size} Schlüssel geprüft`);
  }

  process.exit(report('spotify-api.js') ? 1 : 0);
})().catch(e => { console.error('TESTFEHLER', e); process.exit(1); });
