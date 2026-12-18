// Fairness-Test: die echte App im Headless-Chromium, Spotify gemockt, 10 Artists mit
// 12–200 Songs. Ablauf wie in echt (Weiter → Queue/Shuffle → SDK meldet Titel → Verlauf).
// Prüft: Artist-Wiederholung, Song-Sperre, Gleichverteilung über Artists und Songs —
// für den Live-Shuffle und für die „Playlist für unterwegs" (P1–P4).
// Start: node tests/fairness.test.js   (optional: CHROMIUM_PATH=…, STEPS=1200)
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { check, report } = require('./harness');
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('/opt/npm-tools/node_modules/playwright')); }

const ROOT = path.join(__dirname, '..');
const PORT = 38600 + Math.floor(Math.random() * 300);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const STEPS = +process.env.STEPS || 600;
const LIMIT = 3;

const web = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (!p.startsWith('/music-shuffle/')) { res.writeHead(404); return res.end(); }
  p = p.slice('/music-shuffle/'.length) || 'index.html';
  if (p === 'config.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(`window.SPOTIFY_CONFIG={clientId:'cid',redirectUri:'${ORIGIN}/music-shuffle/',syncUrl:null};`); }
  const file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  let data; try { data = fs.readFileSync(file); } catch { res.writeHead(404); return res.end(); }
  // Drosselung (1 Request/s) im Test aus
  if (p === 'spotify-api.js') data = Buffer.from(String(data).replace('const MIN_INTERVAL = 1000;', 'const MIN_INTERVAL = 0;'));
  res.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'application/javascript' : p.endsWith('.css') ? 'text/css' : 'text/html' });
  res.end(data);
});

// Katalog: Alben à 12 Songs + je eine Single (= Song 0 als „Radio Edit")
const SIZES = [12, 20, 30, 45, 60, 80, 100, 130, 160, 200];
const CAT = {}, TRACKS = {};
SIZES.forEach((n, i) => {
  const a = 'A' + i, albums = [], art = [{ id: a, name: 'Artist ' + i, uri: 'spotify:artist:' + a }];
  for (let k = 0; k * 12 < n; k++) {
    const id = `${a}AL${k}`, cnt = Math.min(12, n - k * 12);
    albums.push({ id, name: `${a} Album ${k}`, album_type: 'album', release_date: '2020-01-01', total_tracks: cnt, images: [] });
    TRACKS[id] = Array.from({ length: cnt }, (_, j) => ({ id: `${a}T${k * 12 + j}`, name: `${a} Song ${k * 12 + j}`, uri: `spotify:track:${a}T${k * 12 + j}`, duration_ms: 200000, artists: art }));
  }
  albums.push({ id: `${a}SG`, name: `${a} Song 0`, album_type: 'single', release_date: '2019-01-01', total_tracks: 1, images: [] });
  TRACKS[`${a}SG`] = [{ id: `${a}S0`, name: `${a} Song 0 - Radio Edit`, uri: `spotify:track:${a}S0`, duration_ms: 200000, artists: art }];
  CAT[a] = albums;
});
const ALL = Object.values(TRACKS).flat();
const FAKE_SDK = `window.Spotify={Player:class{constructor(o){this.l={};window.__p=this}addListener(e,c){(this.l[e]=this.l[e]||[]).push(c)}
connect(){setTimeout(()=>(this.l.ready||[]).forEach(c=>c({device_id:'DEV1'})),20);return Promise.resolve(true)}disconnect(){}
pause(){return Promise.resolve()}resume(){return Promise.resolve()}setVolume(){return Promise.resolve()}getCurrentState(){return Promise.resolve(null)}}};
window.__emit=s=>(window.__p.l.player_state_changed||[]).forEach(c=>c(s));`;

// faults (Playlist-Tests P5/P6): { failEvery: n } → jeder n-te Album-Abruf scheitert mit 500,
// { rateLimitAfter: k } → ab dem (k+1)-ten Album-Abruf 429 mit langer Sperre (Retry-After 3600, hier per
// Expose-Header lesbar — die echte Spotify-API gibt ihn nicht frei, den Fall prüft L22/L23)
async function openApp(browser, albums = [], faults = {}) {
  let albumReqs = 0;
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  const page = await ctx.newPage();
  await page.addInitScript(() => { window.__MS_TEST__ = true; }); // ES-Module: Exporte global (js/test-hooks.js)
  await page.route('https://sdk.scdn.co/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE_SDK }));
  await page.route('https://i.scdn.co/**', r => r.fulfill({ status: 404, body: '' }));
  await page.route('https://api.spotify.com/**', async route => {
    const req = route.request(), u = new URL(req.url()), p = u.pathname.replace('/v1', '');
    const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) });
    let m;
    if (p === '/me') return json({ id: 'kampfmade', images: [] });
    if (p === '/me/player/devices') return json({ devices: [{ id: 'DEV1', name: 'Music Shuffle', type: 'Computer', is_active: true }] });
    if ((m = p.match(/^\/artists\/(\w+)\/albums$/))) { const o = +u.searchParams.get('offset') || 0; return json({ items: (CAT[m[1]] || []).slice(o, o + 10) }); }
    if ((m = p.match(/^\/albums\/(\w+)\/tracks$/))) {
      albumReqs++;
      if (faults.failEvery && albumReqs % faults.failEvery === 0) return json({ error: { status: 500, message: 'Server error' } }, 500);
      if (faults.rateLimitAfter !== undefined && albumReqs > faults.rateLimitAfter)
        return route.fulfill({ status: 429, headers: { 'Retry-After': '3600', 'Access-Control-Expose-Headers': 'Retry-After' }, contentType: 'application/json', body: '{"error":{"status":429}}' });
      return json({ items: TRACKS[m[1]] || [] });
    }
    if (p === '/me/player/play') {
      const t = ALL.find(x => x.uri === JSON.parse(req.postData() || '{}').uris?.[0]);
      await route.fulfill({ status: 204, body: '' });
      if (t) await page.evaluate(t => window.__emit({ paused: false, position: 0, duration: 200000,
        track_window: { current_track: { id: t.id, name: t.name, uri: t.uri, artists: t.artists, album: { name: 'x', uri: 'spotify:album:x', images: [] } }, previous_tracks: [], next_tracks: [] } }), t).catch(() => {});
      return;
    }
    return route.fulfill({ status: 204, body: '' });
  });
  await page.addInitScript(([artists, albums, limit]) => {
    if (sessionStorage.getItem('i')) return; sessionStorage.setItem('i', 1);
    localStorage.setItem('spotify_auth', JSON.stringify({ accessToken: 'AT', tokenExpiry: Date.now() + 3600e3, refreshToken: 'RT' }));
    localStorage.setItem('as_lists', JSON.stringify([{ id: 'l1', name: 'Sim', artists, albums, genres: [], filters: { noRepeat: true, artistRepeatLimit: limit } }]));
    localStorage.setItem('as_active_list', 'l1');
  }, [SIZES.map((_, i) => ({ id: 'A' + i, name: 'Artist ' + i, images: [], genres: [] })), albums, LIMIT]);
  await page.goto(`${ORIGIN}/music-shuffle/`);
  await page.waitForFunction(() => typeof State !== 'undefined' && State.activeDeviceId, null, { timeout: 15000 });
  return { ctx, page };
}

async function simulate(browser, { smart, albums = [] }) {
  const { ctx, page } = await openApp(browser, albums);
  const seq = await page.evaluate(async ({ steps, smart }) => {
    State.smartShuffle = smart; State.roundRobin = false;
    // Wartezeiten der App verkürzen; die fillQueue-Timer übernimmt die Simulation
    const realST = window.setTimeout;
    window.setTimeout = (fn, ms, ...a) => (ms === 5000 || ms === 20000) ? 0 : realST(fn, ms === 1000 ? 0 : ms, ...a);
    const out = [];
    for (let i = 0; i < steps; i++) {
      const before = State.history.length + ':' + State.currentTrack?.id;
      await playNextFromQueue();
      for (let w = 0; w < 100 && (State.history.length + ':' + State.currentTrack?.id) === before; w++) await new Promise(r => realST(r, 5));
      out.push({ a: State.currentTrack.artistId, n: State.currentTrack.name.replace(' - Radio Edit', '') });
      State.stats.plays.forEach(p => { p.ts -= 4 * 60000; }); // 4 Minuten pro Titel
      await fillQueue();
    }
    return out;
  }, { steps: STEPS, smart });
  await ctx.close();
  return seq;
}

function analyze(seq) {
  let repeat = 0, early = 0, minGap = Infinity;
  const last = {}, cnt = {}, songs = {}, cycle = {};
  seq.forEach((s, i) => {
    if (last[s.a] !== undefined) { const gap = i - last[s.a]; minGap = Math.min(minGap, gap); if (gap <= LIMIT) repeat++; }
    last[s.a] = i;
    cnt[s.a] = (cnt[s.a] || 0) + 1;
    (songs[s.a] = songs[s.a] || {})[s.n] = (songs[s.a][s.n] || 0) + 1;
    const c = cycle[s.a] = cycle[s.a] || new Set(), size = SIZES[+s.a.slice(1)];
    if (c.has(s.n)) { if (c.size < size) early++; else c.clear(); }
    c.add(s.n);
  });
  const artists = Object.keys(cnt), exp = seq.length / SIZES.length;
  const chi2 = artists.reduce((x, a) => x + (cnt[a] - exp) ** 2 / exp, 0);
  const spread = Math.max(...artists.map(a => { const v = Object.values(songs[a]); return v.length < SIZES[+a.slice(1)] ? Math.max(...v) : Math.max(...v) - Math.min(...v); }));
  return { repeat, early, minGap, chi2: +chi2.toFixed(1), spread, shares: artists.sort().map(a => cnt[a]).join('/') };
}

(async () => {
  await new Promise(r => web.listen(PORT, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  const CHI2_95 = 16.92; // 9 Freiheitsgrade

  for (const [label, smart] of [['Smart Shuffle', true], ['Zufall', false]]) {
    const r = analyze(await simulate(browser, { smart }));
    check(`F ${label}: kein Artist innerhalb von ${LIMIT} Titeln doppelt, kein Song doppelt vor Ende der Diskografie, gleich verteilt`,
      r.repeat === 0 && r.early === 0 && r.chi2 < CHI2_95 && r.spread <= 1,
      `${STEPS} Titel — Wiederholungen: ${r.repeat}, kleinster Abstand: ${r.minGap}, Song zu früh doppelt: ${r.early}, χ²=${r.chi2} (<${CHI2_95}), Plays/Song-Spanne ≤ ${r.spread}, Anteile ${r.shares}`);
  }

  const albums = [0, 1].map(k => ({ id: `A3AL${k}`, name: `A3 Album ${k}`, artistId: 'A3', artistName: 'Artist 3', release_date: '2020-01-01', album_type: 'album', images: [] }));
  const r = analyze(await simulate(browser, { smart: true, albums }));
  check(`F Liste mit Alben: Album-Einträge halten Artist-Wiederholung und Song-Sperre ein`,
    r.repeat === 0 && r.early <= STEPS * 0.02,
    `${STEPS} Titel — Wiederholungen: ${r.repeat}, kleinster Abstand: ${r.minGap}, Song zu früh doppelt: ${r.early} (Album ausgeschöpft), Anteile ${r.shares}`);

  // ── Playlist für unterwegs (v1.8.0): 250 Songs mit derselben Logik, ohne den App-Zustand zu ändern ──
  {
    const { ctx, page } = await openApp(browser);
    const PRE = Array.from({ length: 40 }, (_, i) => 'A3T' + i); // A3: 40 von 45 Songs in der App schon gespielt
    const out = await page.evaluate(async (pre) => {
      const snap = () => JSON.stringify({ lock: State.artistTrackHistory, q: State.queue.map(t => t.id), h: State.history.map(t => t.id),
        plays: State.stats.plays.length, rr: [State._rrIndex, State._rrQueue.length], log: State.shuffleLog.length });
      const run = async list => (await buildListPlaylistTracks(list || getActiveList()))
        .map(t => ({ a: t.artistId, n: t.name.replace(' - Radio Edit', ''), uri: t.uri }));
      State.roundRobin = false; State.smartShuffle = true;
      State.artistTrackHistory = { A3: [...pre] };
      const before = snap();
      const smart = await run();
      const unchanged = snap() === before;
      State.roundRobin = true;
      const rr = await run();
      State.roundRobin = false;
      const l = getActiveList();
      const small = await run({ ...l, artists: l.artists.slice(0, 1) });
      return { smart, rr, small, unchanged, unchangedAll: snap() === before };
    }, PRE);
    await ctx.close();

    const stat = seq => {
      const cnt = {}, last = {}; let repeat = 0;
      seq.forEach((s, i) => { cnt[s.a] = (cnt[s.a] || 0) + 1; if (last[s.a] !== undefined && i - last[s.a] <= LIMIT) repeat++; last[s.a] = i; });
      return { cnt, repeat, unique: new Set(seq.map(s => s.a + '|' + s.n)).size, uris: seq.every(s => /^spotify:track:/.test(s.uri)) };
    };
    const big = ['A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9']; // ≥ 45 Songs — werden in 250 Titeln nie ausgeschöpft
    const CHI2_99_6 = 16.81;

    const s = stat(out.smart), mean = big.reduce((x, a) => x + s.cnt[a], 0) / big.length;
    const chi2 = big.reduce((x, a) => x + (s.cnt[a] - mean) ** 2 / mean, 0);
    // Erste 6 A3-Titel müssen alle 5 offenen Songs (40–44) enthalten. Platz 6, weil die Single-Version
    // von Song 0 bei kaltem Cache durchrutschen kann, solange das Album mit der gesperrten Albumversion
    // noch nicht geladen ist (bekannte Grenze der Song-Erkennung, gilt genauso für den Live-Shuffle).
    const firstA3 = out.smart.filter(t => t.a === 'A3').slice(0, 6).map(t => +t.n.split(' ').pop());
    check('P1 Playlist (Smart Shuffle): 250 Songs, keiner doppelt, Artist-Abstand eingehalten, gleich verteilt, App-Zustand unverändert',
      out.smart.length === 250 && s.unique === 250 && s.uris && s.repeat === 0 && s.cnt.A0 === 12 && chi2 < CHI2_99_6 && out.unchanged,
      `${out.smart.length} Titel, eindeutig ${s.unique}, Wiederholungen ${s.repeat}, A0 (12 Songs) ${s.cnt.A0}×, χ² große Artists ${chi2.toFixed(1)} (<${CHI2_99_6}), Anteile ${Object.keys(s.cnt).sort().map(a => s.cnt[a]).join('/')}, State unverändert ${out.unchanged}`);
    check('P2 Playlist startet bei der echten Song-Sperre: zuerst die in der App noch offenen Songs',
      [40, 41, 42, 43, 44].every(n => firstA3.includes(n)), `erste A3-Songs: ${firstA3.join(', ')} (offen: 40–44)`);

    const r = stat(out.rr), rest = ['A2', ...big].map(a => r.cnt[a]);
    check('P3 Playlist (Round Robin): erschöpfte Artists fallen raus, die übrigen kommen reihum gleich oft',
      out.rr.length === 250 && r.unique === 250 && r.cnt.A0 === 12 && r.cnt.A1 === 20 && Math.max(...rest) - Math.min(...rest) <= 1,
      `A0 ${r.cnt.A0}× (12 Songs), A1 ${r.cnt.A1}× (20 Songs), übrige ${rest.join('/')}`);

    const sm = stat(out.small);
    check('P4 Kleine Liste: Playlist endet, wenn jeder Song einmal drin ist (kein Endlos-Lauf), Zustand bleibt unverändert',
      out.small.length === 12 && sm.unique === 12 && out.unchangedAll, `${out.small.length} Titel aus 12 Songs, eindeutig ${sm.unique}, State unverändert ${out.unchangedAll}`);
  }

  // ── Playlist bei Spotify-Fehlern (v1.8.1): Ladefehler ≠ „Artist erschöpft" ──
  {
    const { ctx, page } = await openApp(browser, [], { failEvery: 3 });
    const out = await page.evaluate(async () => {
      State.roundRobin = false; State.smartShuffle = true; State.artistTrackHistory = {};
      const f0 = SpotifyAPI.failureCount();
      const t = await buildListPlaylistTracks(getActiveList());
      const cnt = {}; t.forEach(x => { cnt[x.artistId] = (cnt[x.artistId] || 0) + 1; });
      return { n: t.length, unique: new Set(t.map(x => x.id)).size, a0: cnt.A0 || 0, failures: SpotifyAPI.failureCount() - f0 };
    });
    await ctx.close();
    check('P5 Playlist, obwohl jeder 3. Album-Abruf scheitert: volle 250 Songs, kein Artist fälschlich „erschöpft"',
      out.n === 250 && out.unique === 250 && out.a0 === 12 && out.failures >= 10,
      `${out.n} Titel, eindeutig ${out.unique}, A0 ${out.a0}× (12 Songs), ${out.failures} fehlgeschlagene Abrufe`);
  }
  {
    const { ctx, page } = await openApp(browser, [], { rateLimitAfter: 25 });
    const out = await page.evaluate(async () => {
      State.roundRobin = false; State.smartShuffle = true; State.artistTrackHistory = {};
      const before = JSON.stringify(State.artistTrackHistory), t0 = Date.now();
      let err = null;
      try { await buildListPlaylistTracks(getActiveList()); } catch (e) { err = { message: e.message, collected: e.collected, retryIn: e.retryAt - Date.now() }; }
      return { err, ms: Date.now() - t0, wait: SpotifyAPI.rateLimitedFor(), unchanged: JSON.stringify(State.artistTrackHistory) === before };
    });
    await ctx.close();
    check('P6 Lange Spotify-Sperre (429, Retry-After 1 h): Erzeugung bricht schnell mit Uhrzeit ab statt zu hängen oder zu hämmern',
      out.err?.message === 'RATE_LIMITED' && out.err.collected > 0 && out.err.retryIn > 3500e3 && out.ms < 15000 && out.wait > 3500e3 && out.unchanged,
      `Fehler ${out.err?.message}, ${out.err?.collected} Songs gesammelt, wieder frei in ${Math.round((out.err?.retryIn || 0) / 60000)} min, nach ${out.ms} ms, State unverändert ${out.unchanged}`);
  }

  await browser.close(); web.close();
  process.exit(report('Fairness (Chromium)') ? 1 : 0);
})().catch(e => { console.error('TESTFEHLER', e); web.close(); process.exit(1); });
