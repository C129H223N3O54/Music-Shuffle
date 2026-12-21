// UI-Regressionstests im Headless-Chromium mit simuliertem Spotify (Web API + Web Playback SDK)
// und echtem Sync-Server (Temp-Ordner).
// Voraussetzung: npm i -D playwright && npx playwright install chromium
// Start: node tests/ui.test.js   (optional: CHROMIUM_PATH=/pfad/zu/chrome)
'use strict';
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const { check, report } = require('./harness');

let chromium;
try { ({ chromium } = require('playwright')); }
catch { ({ chromium } = require('/opt/npm-tools/node_modules/playwright')); }

const ROOT = path.join(__dirname, '..');
const WEB_PORT = 38100 + Math.floor(Math.random() * 400);
const SYNC_PORT = WEB_PORT + 500;
const ORIGIN = `http://127.0.0.1:${WEB_PORT}`;
const SYNC = `http://127.0.0.1:${SYNC_PORT}`;
const MIME = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const CONFIG = `window.SPOTIFY_CONFIG = { clientId: 'cid', redirectUri: '${ORIGIN}/music-shuffle/', syncUrl: '${SYNC}' };`;

// ── Statischer Server: /music-shuffle/* → Repo, config.js generiert ──
const hits = {};
const web = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  hits[p] = (hits[p] || 0) + 1;
  if (p === '/fake-spotify/v1/me') { // für die Anmeldung am Sync-Server
    const ok = req.headers.authorization === 'Bearer AT';
    res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(ok ? { id: 'kampfmade' } : { error: { status: 401 } }));
  }
  if (!p.startsWith('/music-shuffle/')) { res.writeHead(404); return res.end(); }
  p = p.slice('/music-shuffle/'.length) || 'index.html';
  if (p === 'config.js') { res.writeHead(200, { 'Content-Type': MIME['.js'] }); return res.end(CONFIG); }
  const file = path.join(ROOT, path.normalize(p));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

// ── Sync-Server ──
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-ui-'));
function startSync() {
  const F = n => path.join(DIR, n);
  const env = { ...process.env, PORT: String(SYNC_PORT),
    ALLOWED_USERS: 'kampfmade', ALLOWED_ORIGINS: ORIGIN, SPOTIFY_ME_URL: `${ORIGIN}/fake-spotify/v1/me`, DATA_FILE: F('lists.json'),
    FESTIVAL_FILE: F('festivals.json'), FESTIVAL_WACKEN_URL: 'http://127.0.0.1:9/nie', // nie ins Internet STATS_FILE: F('stats.json'), CACHE_FILE: F('cache.json'),
    BLACKLIST_FILE: F('blacklist.json'), TRACKS_FILE: F('tracks.json'), HISTORY_FILE: F('track-history.json') };
  const p = spawn(process.execPath, [path.join(ROOT, 'sync-server', 'sync-server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  return new Promise((res, rej) => {
    p.stdout.on('data', d => { if (String(d).includes('läuft auf Port')) res(p); });
    setTimeout(() => rej(new Error('Sync-Server Timeout')), 5000);
  });
}

// ── Spotify-Katalog ──
const mkTrack = (id, name, artistId) => ({ id, name, uri: 'spotify:track:' + id, duration_ms: 200000, artists: [{ id: artistId, name: artistId === 'A1' ? 'ROBSE' : 'Hiraes', uri: 'spotify:artist:' + artistId }] });
const CATALOG = {
  A1: { albums: [{ id: 'AL1', name: 'Harlekin', album_type: 'album', release_date: '2023-01-01', total_tracks: 6, images: [{ url: '' }] },
                 { id: 'SG1', name: 'ROBSE Song 0', album_type: 'single', release_date: '2022-06-01', total_tracks: 1, images: [{ url: '' }] }] },
  A2: { albums: [{ id: 'AL2', name: 'Solitary', album_type: 'album', release_date: '2021-01-01', total_tracks: 6, images: [{ url: '' }] }] },
};
const TRACKS = {
  AL1: Array.from({ length: 6 }, (_, i) => mkTrack('A1T' + i, 'ROBSE Song ' + i, 'A1')),
  SG1: [mkTrack('A1S0', 'ROBSE Song 0 - Single Version', 'A1')],
  AL2: Array.from({ length: 6 }, (_, i) => mkTrack('A2T' + i, 'Hiraes Song ' + i, 'A2')),
};
const ALL_TRACKS = Object.values(TRACKS).flat();
const albumOf = id => Object.keys(TRACKS).find(a => TRACKS[a].some(t => t.id === id));
let PL_GONE = false;
let PL_RENAMED = null; // U43: verknüpfte Playlist in Spotify umbenannt
let QUOTA = false; // U33: Spotify meldet „Kontingent aufgebraucht“ für Album-Anfragen
let SAVE_DELAY = 0; // U27: Speichern verzögern, damit der Durchlauf minimiert werden kann

const FAKE_SDK = `
window.__state = null;
window.__emit = (patch) => { window.__state = Object.assign({}, window.__state || {}, patch); (window.__player?.l.player_state_changed || []).forEach(cb => cb(window.__state)); };
window.Spotify = { Player: class {
  constructor(o) { this.o = o; this.l = {}; window.__player = this; }
  addListener(ev, cb) { (this.l[ev] = this.l[ev] || []).push(cb); }
  connect() {
    window.__connects = (window.__connects || 0) + 1;
    const id = 'DEV' + window.__connects;
    setTimeout(() => { window.__aliveDevice = id; (this.l.ready || []).forEach(cb => cb({ device_id: id })); }, 50);
    return Promise.resolve(true);
  }
  disconnect() { window.__disconnected = true; window.__aliveDevice = null; }
  pause() { window.__emit({ paused: true }); return Promise.resolve(); }
  resume() { window.__emit({ paused: false }); return Promise.resolve(); }
  setVolume() { return Promise.resolve(); }
  getCurrentState() { return Promise.resolve(window.__state); }
}};
if (window.onSpotifyWebPlaybackSDKReady) window.onSpotifyWebPlaybackSDKReady();`;

async function setupPage(context, { preloadAuth = true, testMode = true } = {}) {
  const page = await context.newPage();
  // ES-Module (v2.2.0): Testmodus → die App stellt ihre Exporte global bereit (js/test-hooks.js)
  if (testMode) await page.addInitScript(() => { window.__MS_TEST__ = true; });
  const errors = [], requests = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('request', r => requests.push({ url: r.url(), method: r.method(), body: r.postData() }));

  await page.route('https://sdk.scdn.co/**', r => r.fulfill({ contentType: 'application/javascript', body: FAKE_SDK }));
  await page.route('https://accounts.spotify.com/api/token', r => r.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"invalid_grant"}' }));
  await page.route('https://accounts.spotify.com/authorize**', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Spotify Login</h1>' }));
  await page.route('https://i.scdn.co/**', r => r.fulfill({ status: 404, body: '' }));
  await page.route('https://api.spotify.com/**', async (route) => {
    const req = route.request(); const u = new URL(req.url()); const p = u.pathname.replace('/v1', '');
    const json = (b, s = 200) => route.fulfill({ status: s, contentType: 'application/json', body: JSON.stringify(b) });
    let m;
    if (p === '/me') return json({ id: 'kampfmade', display_name: 'kampfmade', images: [] });
    if (p === '/me/player/devices') {
      const alive = await page.evaluate(() => window.__aliveDevice).catch(() => null);
      return json({ devices: alive ? [{ id: alive, name: 'Music Shuffle', type: 'Computer', is_active: true }] : [] });
    }
    if (QUOTA && /^\/(artists|albums)\//.test(p)) return json({ error: { status: 429, message: 'Too many requests', reason: 'QUOTA_EXCEEDED' } }, 429);
    if ((m = p.match(/^\/artists\/(\w+)\/albums$/))) return json({ items: +u.searchParams.get('offset') ? [] : (CATALOG[m[1]]?.albums || []) });
    if ((m = p.match(/^\/albums\/(\w+)\/tracks$/))) return json({ items: TRACKS[m[1]] || [] });
    if (p === '/search') return json({ artists: { items: [] }, tracks: { items: [] } });
    if (SAVE_DELAY && req.method() === 'PUT' && /^\/playlists\/\w+\/items$/.test(p)) await new Promise(r => setTimeout(r, SAVE_DELAY));
    // PL_GONE: verknüpfte Playlist gibt es nicht mehr (U24) → 404, neue bekommt PL2
    if (PL_GONE && p.startsWith('/playlists/PL1')) return json({ error: { status: 404, message: 'Not found' } }, 404);
    if (PL_RENAMED && req.method() === 'GET' && /^\/playlists\/\w+$/.test(p)) return json({ name: PL_RENAMED });
    if (p === '/me/playlists' && req.method() === 'POST') return json({ id: PL_GONE ? 'PL2' : PL_RENAMED ? 'PL9' : 'PL1' }, 201);
    if (p === '/playlists/PL1/items' && req.method() === 'POST') return json({ snapshot_id: 's' }, 201);
    if (p === '/me/player/play') {
      // Gerät, das Spotify nicht (mehr) kennt → 404 wie im echten Leben
      const alive = await page.evaluate(() => window.__aliveDevice).catch(() => null);
      if (u.searchParams.get('device_id') !== alive) return json({ error: { status: 404, message: 'Device not found' } }, 404);
      const uri = JSON.parse(req.postData() || '{}').uris?.[0];
      const t = ALL_TRACKS.find(x => x.uri === uri);
      await route.fulfill({ status: 204, body: '' });
      if (t) await page.evaluate(({ t, al }) => window.__emit({ paused: false, position: 0, duration: t.duration_ms,
        track_window: { current_track: { id: t.id, name: t.name, uri: t.uri, artists: t.artists, album: { name: 'Album', uri: 'spotify:album:' + al, images: [{ url: '' }] } }, previous_tracks: [], next_tracks: [] } }), { t, al: albumOf(t.id) }).catch(() => {});
      return;
    }
    if (req.method() === 'PUT' || req.method() === 'POST') return route.fulfill({ status: 204, body: '' });
    return json({});
  });

  if (preloadAuth) {
    await page.addInitScript(() => {
      if (sessionStorage.getItem('__init')) return; sessionStorage.setItem('__init', '1');
      localStorage.setItem('spotify_auth', JSON.stringify({ accessToken: 'AT', tokenExpiry: Date.now() + 3600e3, refreshToken: 'RT' }));
      localStorage.setItem('as_lists', JSON.stringify([{ id: 'l1', name: 'Metal', artists: [
        { id: 'A1', name: 'ROBSE', images: [{ url: 'https://i.scdn.co/image/broken' }], genres: [] },
        { id: 'A2', name: 'Hiraes', images: [], genres: [] }], albums: [], genres: [], filters: { noRepeat: true } }]));
      localStorage.setItem('as_active_list', 'l1');
    });
  }
  return { page, errors, requests };
}

(async () => {
  await new Promise(r => web.listen(WEB_PORT, '127.0.0.1', r));
  const sync = await startSync();
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required'],
  });

  // ═══ Durchlauf 1: normaler Start ═══
  let context = await browser.newContext({ serviceWorkers: 'block' });
  let { page, errors, requests } = await setupPage(context);
  await page.goto(`${ORIGIN}/music-shuffle/`);
  await page.waitForSelector('#app:not(.hidden)', { timeout: 10000 });
  await page.waitForTimeout(1500);
  const fallbackSrc = await page.evaluate(() => document.querySelector('.artist-card[data-artist-id="A1"] .artist-card-img')?.src || '');
  check('U0 Start ohne JS-Fehler, Platzhalterbild greift bei kaputtem Artist-Bild',
    errors.length === 0 && fallbackSrc.startsWith('data:image/svg+xml'), `${errors.join(' | ') || 'keine Fehler'}; img=${fallbackSrc.slice(0, 30)}`);

  const tabLabels = await page.evaluate(() => [document.getElementById('tab-albums-btn').textContent, document.getElementById('tab-trackstatus-btn').textContent]);
  check('U1 Tabs im Album-Fenster sind übersetzt', tabLabels[0] === '🎵 Alben' && tabLabels[1] === '📊 Track-Status', tabLabels.join(' / '));

  await page.waitForFunction(() => State.activeDeviceId, null, { timeout: 10000 }); // Gerät aus loadDevices()
  await page.click('#shuffle-btn-idle');
  await page.waitForFunction(() => State.currentTrack && State.isPlaying, null, { timeout: 15000 });
  check('U2 Shuffle startet einen Titel', true, await page.evaluate(() => State.currentTrack.name));

  const lockInfo = await page.evaluate(async () => {
    State.queue = []; await fillQueue();
    return State.queue.map(t => ({ name: t.name, ids: t.variantIds, locked: (t.variantIds || [t.id]).every(id => (State.artistTrackHistory[t.artistId] || []).includes(id)) }));
  });
  check('U3 Vorgeladene Queue-Titel sind sofort gesperrt (inkl. aller Versionen)', lockInfo.length === 2 && lockInfo.every(x => x.locked),
    lockInfo.map(x => `${x.name}: gesperrt=${x.locked} [${x.ids}]`).join('; '));

  const silentPlaying = await page.evaluate(() => !!(_silentAudio && !_silentAudio.paused));
  check('U4 Stummer Audio-Anker läuft während der Wiedergabe', silentPlaying);

  await page.mouse.click(700, 5);
  await page.keyboard.press('Control+f');
  const afterCtrl = await page.evaluate(() => document.getElementById('fullscreen-overlay').classList.contains('hidden'));
  await page.keyboard.press('f');
  const afterF = await page.evaluate(() => document.getElementById('fullscreen-overlay').classList.contains('hidden'));
  check('U5 Strg+F bleibt beim Browser, F allein öffnet das Vollbild', afterCtrl && !afterF, `nach Strg+F versteckt=${afterCtrl}, nach F versteckt=${afterF}`);
  await page.keyboard.press('Escape');

  const before = requests.length;
  await page.evaluate(() => { State.currentTrack = { ...State.currentTrack, albumId: 'AL1', album: 'Harlekin' }; });
  await page.click('#blacklist-album-btn');
  await page.waitForTimeout(11500); // > 10s Debounce
  const after = requests.slice(before);
  const blPost = after.filter(r => r.url.startsWith(SYNC + '/api/blacklist') && r.method === 'POST').length;
  const fromToken = after.filter(r => r.url.includes('market=from_token')).length;
  const blCount = await page.evaluate(() => State.blacklist.length);
  check('U6 Album-Blacklist wird zum Sync-Server übertragen (ohne market=from_token)', blCount >= 6 && blPost >= 1 && fromToken === 0,
    `Blacklist: ${blCount}, POST /api/blacklist: ${blPost}, from_token: ${fromToken}`);

  // Track-Status vor dem Entfernen prüfen (A1 = ROBSE)
  const before2 = requests.length;
  await page.click('.artist-card[data-artist-id="A1"]', { position: { x: 20, y: 20 } });
  await page.waitForSelector('#modal-album-browser:not(.hidden)');
  await page.click('#tab-trackstatus-btn');
  await page.waitForFunction(() => /gespielt/.test(document.getElementById('trackstatus-sub').textContent), null, { timeout: 8000 });
  const ts = await page.evaluate(() => ({ sub: document.getElementById('trackstatus-sub').textContent, items: [...document.querySelectorAll('.trackstatus-item .ts-name')].map(e => e.textContent) }));
  const tsReq = requests.slice(before2).filter(r => r.url.includes('/albums/') && r.url.includes('/tracks'));
  check('U7 Track-Status: Cache + Filter + Blacklist, Single/Album zusammengefasst, kein from_token',
    !tsReq.some(r => r.url.includes('from_token')) && !ts.items.some(n => /ROBSE Song [1-5]$/.test(n)) && ts.items.filter(n => n.startsWith('ROBSE Song 0')).length === 1,
    `${ts.sub}; Einträge: ${ts.items.join(', ')}; Track-Requests: ${tsReq.length}`);
  await page.click('#close-album-browser');

  errors.length = 0;
  const artistsBefore = await page.evaluate(() => getActiveList().artists.length);
  await page.click('.artist-card[data-artist-id="A2"] .artist-card-remove', { force: true });
  await page.waitForTimeout(300);
  const artistsAfter = await page.evaluate(() => getActiveList().artists.length);
  check('U8 ✕ an der Künstler-Kachel entfernt den Künstler', artistsAfter === artistsBefore - 1 && !errors.length,
    `vorher ${artistsBefore}, nachher ${artistsAfter}; Fehler: ${errors.join(' | ') || 'keine'}`);

  // U32 Developer Policy (ab 7.1.2027): Metadaten/Cover mit Link zurück zu Spotify + Kennzeichnung;
  //     Klick auf den Link öffnet nur Spotify (neuer Tab), nicht die Kachel darunter
  {
    await page.evaluate(() => { renderNowPlaying({ ...State.currentTrack, albumId: State.currentTrack.albumId || 'AL1' }); renderQueue(); renderHistory?.(); });
    await page.waitForTimeout(400);
    const links = await page.evaluate(() => ({
      title: document.getElementById('track-name').getAttribute('href'),
      artist: document.getElementById('track-artist').getAttribute('href'),
      album: document.getElementById('track-album').getAttribute('href'),
      cover: document.getElementById('album-art-link').getAttribute('href'),
      attrib: document.querySelector('.sp-attrib')?.textContent.trim(),
      card: document.querySelector('.artist-card[data-artist-id="A1"] a.card-sp')?.getAttribute('href'),
      cardTarget: document.querySelector('.artist-card[data-artist-id="A1"] a.card-sp')?.getAttribute('target'),
      items: document.querySelectorAll('.track-item a.track-item-sp[href^="https://open.spotify.com/track/"]').length,
    }));
    await page.screenshot({ path: path.join(os.tmpdir(), 'ms-u32.png') }).catch(() => {});
    await context.route('https://open.spotify.com/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: 'Spotify' }));
    const popup = context.waitForEvent('page', { timeout: 3000 }).catch(() => null);
    await page.click('.artist-card[data-artist-id="A1"] a.card-sp', { force: true });
    const opened = await popup;
    if (opened) await opened.waitForLoadState('domcontentloaded').catch(() => {});
    const popupUrl = opened ? opened.url() : '';
    if (opened) await opened.close().catch(() => {});
    await page.waitForTimeout(300);
    const modalOpen = await page.evaluate(() => !document.getElementById('modal-album-browser').classList.contains('hidden'));
    check('U32 Links zu Spotify: Titel/Künstler/Album/Cover verlinkt, „Musikdaten und Cover von Spotify“, Kachel- und Zeilen-Links; Klick öffnet nur Spotify',
      /open\.spotify\.com\/track\//.test(links.title || '') && /open\.spotify\.com\/artist\//.test(links.artist || '') && /\/album\/[A-Za-z0-9]+$/.test(links.album || '') && links.cover === links.album
        && links.attrib === 'Musikdaten und Cover von Spotify' && links.card === 'https://open.spotify.com/artist/A1' && links.cardTarget === '_blank' && links.items >= 1
        && /open\.spotify\.com\/artist\/A1/.test(popupUrl) && !modalOpen,
      `${JSON.stringify(links)}, Popup ${popupUrl || '-'}, Album-Browser offen: ${modalOpen}`);
  }

  // Round Robin hat Vorrang vor Smart Shuffle
  const rr = await page.evaluate(async () => {
    getActiveList().artists.push({ id: 'A2', name: 'Hiraes', images: [], genres: [] });
    State.roundRobin = true; State.smartShuffle = true;
    State._rrQueue = [{ type: 'artist', data: getActiveList().artists.find(a => a.id === 'A2') }, { type: 'artist', data: getActiveList().artists.find(a => a.id === 'A1') }];
    State._rrIndex = 0;
    const seen = [], orig = SpotifyAPI.getRandomTrack;
    SpotifyAPI.getRandomTrack = (id, ...rest) => { seen.push(id); return orig(id, ...rest); };
    await doShuffle(); await doShuffle();
    SpotifyAPI.getRandomTrack = orig; State.roundRobin = false;
    return seen;
  });
  check('U9 Round Robin + Smart Shuffle: Shuffle-Button folgt der Round-Robin-Reihenfolge', rr.join(',') === 'A2,A1', rr.join(','));

  // Commentary-Filter in der UI
  await page.evaluate(() => { document.getElementById('filter-no-commentary').click(); });
  const cf = await page.evaluate(() => ({ f: getActiveList().filters.noCommentary, label: document.querySelector('[data-i18n="filter_no_commentary"]').textContent }));
  check('U10 Commentary-Filter wird pro Liste gespeichert', cf.f === true && cf.label.includes('Kommentar'), JSON.stringify(cf));
  await page.evaluate(() => { document.getElementById('filter-no-intro').click(); });
  const inf = await page.evaluate(() => ({ f: getActiveList().filters.noIntro, label: document.querySelector('[data-i18n="filter_no_intro"]').textContent,
    norm: normalizeList({ id: 'x', name: 'x', filters: { noIntro: 1 } }).filters.noIntro, def: defaultFilters().noIntro }));
  check('U44 Intro-Filter wird pro Liste gespeichert (v2.1.0)', inf.f === true && inf.label.includes('Intros') && inf.norm === true && inf.def === false, JSON.stringify(inf));

  // Playlist aus Verlauf
  const before3 = requests.length;
  await page.evaluate(() => createPlaylistFromHistory());
  await page.waitForTimeout(500);
  const plReq = requests.slice(before3).filter(r => r.url.startsWith('https://api.spotify.com') && r.method === 'POST').map(r => new URL(r.url).pathname);
  check('U11 Playlist aus Verlauf nutzt /me/playlists + /playlists/{id}/items', plReq.join(' ') === '/v1/me/playlists /v1/playlists/PL1/items', plReq.join(' '));

  // Playlist für unterwegs (v1.8.0): über das Listen-Menü, eine Playlist pro Liste
  {
    // Hintergrund-Nachladen der Live-App (fillQueue-Timer) ruhigstellen — gemessen wird nur die Playlist.
    // fillQueue füllt nur bis 2 auf: zwei Platzhalter → keine Anfragen (ES-Module: Funktionen lassen sich nicht austauschen)
    await page.evaluate(() => { window.__lpQueue = State.queue.slice(); State.queue.splice(0, Infinity, { id: '__hold1' }, { id: '__hold2' }); });
    await page.waitForTimeout(2500);
    const prep = await page.evaluate(() => {
      window.__lpPrev = { active: State.activeListId, bl: State.blacklistEnabled };
      State.blacklistEnabled = false;
      State.lists.push(normalizeList({ id: 'lp1', name: 'Unterwegs', artists: [
        { id: 'A1', name: 'ROBSE', images: [], genres: [] }, { id: 'A2', name: 'Hiraes', images: [], genres: [] }], albums: [], genres: [], filters: { noRepeat: true } }));
      switchActiveList('lp1');
      return JSON.stringify({ lock: State.artistTrackHistory, q: State.queue.map(t => t.id), h: State.history.map(t => t.id) });
    });
    const spotifyCalls = from => requests.slice(from).filter(r => r.url.startsWith('https://api.spotify.com') && r.method !== 'GET')
      .map(r => `${r.method} ${decodeURIComponent(new URL(r.url).pathname + new URL(r.url).search).replace('/v1', '')}`);
    const runDialog = async (pick) => {
      await page.click('#list-options-btn');
      await page.click('#list-playlist-btn');
      const choice = await page.evaluate(() => ({ shown: !document.getElementById('lp-choice').classList.contains('hidden'),
        checked: document.querySelector('input[name="lp-target"]:checked')?.value, target: document.getElementById('lp-target').textContent }));
      if (pick) await page.click(`input[name="lp-target"][value="${pick}"]`);
      const target = await page.textContent('#lp-target');
      const btn = await page.textContent('#lp-start');
      await page.click('#lp-start');
      await page.waitForSelector('#lp-open:not(.hidden), .lp-status.lp-error', { timeout: 15000 });
      const res = await page.evaluate(() => ({ status: document.getElementById('lp-status').textContent, href: document.getElementById('lp-open').href, id: getActiveList().playlistId }));
      await page.click('#lp-cancel');
      return { btn, choice, target, ...res };
    };

    const r0 = requests.length;
    const first = await runDialog();
    const c1 = spotifyCalls(r0);
    const put1 = requests.slice(r0).find(r => r.method === 'PUT' && r.url.endsWith('/playlists/PL1/items'));
    const uris = put1 ? JSON.parse(put1.body).uris : [];
    const create = requests.slice(r0).find(r => r.method === 'POST' && r.url.endsWith('/me/playlists'));
    const after = await page.evaluate(() => JSON.stringify({ lock: State.artistTrackHistory, q: State.queue.map(t => t.id), h: State.history.map(t => t.id) }));
    check('U24 Playlist für unterwegs: neu anlegen, alle Songs der Liste je 1×, verknüpft, App-Zustand unverändert',
      first.btn === 'Erstellen' && !first.choice.shown && c1.join(' | ') === 'POST /me/playlists | PUT /playlists/PL1/items' && JSON.parse(create.body).name === 'Music Shuffle – Unterwegs'
        && uris.length === 12 && new Set(uris).size === 12 && first.id === 'PL1' && first.href.endsWith('/playlist/PL1')
        && first.status.includes('mehr gibt die Liste') && after === prep,
      `Button „${first.btn}", ${c1.join(' | ')}, ${uris.length} Songs (${new Set(uris).size} eindeutig), playlistId ${first.id}, Status „${first.status}", State unverändert ${after === prep}`);

    const r1 = requests.length;
    const second = await runDialog();
    const c2 = spotifyCalls(r1);
    check('U25 Zweites Mal: dieselbe Playlist wird überschrieben (Details + Bibliothek), keine neue angelegt',
      second.btn === 'Aktualisieren' && second.choice.shown && second.choice.checked === 'update' && c2.join(' | ') === 'PUT /playlists/PL1/items | PUT /playlists/PL1 | PUT /me/library?uris=spotify:playlist:PL1' && second.id === 'PL1',
      `Button „${second.btn}", ${c2.join(' | ')}`);

    PL_GONE = true;
    const r2 = requests.length;
    const third = await runDialog();
    PL_GONE = false;
    const c3 = spotifyCalls(r2);
    await page.evaluate(async () => { await Sync.save(); });
    const listPost = requests.filter(r => r.url === SYNC + '/api/lists' && r.method === 'POST').pop();
    const sent = listPost ? JSON.parse(listPost.body).lists.find(l => l.id === 'lp1') : null;
    const kept = await page.evaluate(() => normalizeList(JSON.parse(JSON.stringify(getActiveList()))).playlistId);
    check('U26 Verknüpfte Playlist weg (404) → neue anlegen und verknüpfen; playlistId geht mit zum Sync-Server',
      c3.join(' | ') === 'PUT /playlists/PL1/items | POST /me/playlists | PUT /playlists/PL2/items' && third.id === 'PL2' && sent?.playlistId === 'PL2' && kept === 'PL2',
      `${c3.join(' | ')}, playlistId ${third.id}, an den Sync-Server gesendet: ${sent?.playlistId}, nach Validierung: ${kept}`);

    // U34 Playlist verknüpft → Auswahl „Bestehende aktualisieren“ (Standard) / „Neue erstellen“; neu: eigene Playlist,
    //     die bisherige wird nicht angefasst, die Liste zeigt danach auf die neue; beim nächsten Öffnen wieder „aktualisieren“
    {
      const r3 = requests.length;
      const fresh = await runDialog('new');
      const c4 = spotifyCalls(r3);
      const name2 = JSON.parse(requests.slice(r3).find(r => r.method === 'POST' && r.url.endsWith('/me/playlists'))?.body || '{}').name;
      const no2 = await page.evaluate(() => { const l = normalizeList(JSON.parse(JSON.stringify(getActiveList()))); return [l.playlistNo, l.playlistSeq]; });
      const r4 = requests.length;
      await runDialog('new');                                   // noch eine → (3)
      const name3 = JSON.parse(requests.slice(r4).find(r => r.method === 'POST' && r.url.endsWith('/me/playlists'))?.body || '{}').name;
      const r5 = requests.length;
      await runDialog();                                        // aktualisieren → Name bleibt (3)
      const upd = requests.slice(r5).find(r => r.method === 'PUT' && /\/playlists\/PL1$/.test(r.url));
      const name3upd = upd ? JSON.parse(upd.body).name : '';
      const reopened = await page.evaluate(async () => {
        openListPlaylistDialog();
        const v = { checked: document.querySelector('input[name="lp-target"]:checked')?.value, btn: document.getElementById('lp-start').textContent };
        closeListPlaylistDialog();
        return v;
      });
      check('U34 Auswahl „Neue erstellen“: neue Playlist „… (2)“, bisherige (PL2) unangetastet, Liste zeigt auf die neue; nochmal → „(3)“, Aktualisieren behält „(3)“; Standard bleibt „aktualisieren“',
        fresh.choice.shown && fresh.choice.checked === 'update' && /überschrieben/.test(fresh.choice.target) && fresh.btn === 'Erstellen' && /„Music Shuffle – Unterwegs \(2\)" wird angelegt\. Die bisherige bleibt unverändert/.test(fresh.target)
          && c4.join(' | ') === 'POST /me/playlists | PUT /playlists/PL1/items' && fresh.id === 'PL1' && name2 === 'Music Shuffle – Unterwegs (2)' && no2.join() === '2,2'
          && name3 === 'Music Shuffle – Unterwegs (3)' && name3upd === 'Music Shuffle – Unterwegs (3)' && reopened.checked === 'update' && reopened.btn === 'Aktualisieren',
        `Auswahl ${JSON.stringify(fresh.choice)}, danach Button „${fresh.btn}", Ziel „${fresh.target}", ${c4.join(' | ')}, playlistId ${fresh.id}, Namen „${name2}" (${no2}) → „${name3}" → aktualisiert „${name3upd}", wieder geöffnet ${JSON.stringify(reopened)}`);
    }

    // U38 „Bestehende erweitern“ im Browser: Songs werden angehängt (POST), nicht überschrieben; nur der Name wird gesetzt
    {
      const r6 = requests.length;
      const res = await page.evaluate(() => saveListPlaylist(getActiveList(), ['spotify:track:x1', 'spotify:track:x2'], { append: true }));
      const c6 = spotifyCalls(r6);
      const det = requests.slice(r6).find(r => r.method === 'PUT' && /\/playlists\/\w+$/.test(r.url));
      check('U38 Erweitern im Browser: POST an die verknüpfte Playlist, kein PUT der Songs, Beschreibung bleibt',
        res.appended === true && res.created === false && /^POST \/playlists\/\w+\/items \| PUT \/playlists\/\w+ \| PUT \/me\/library/.test(c6.join(' | ')) && det && !('description' in JSON.parse(det.body)),
        `${c6.join(' | ')}, Ergebnis ${JSON.stringify(res)}, Details ${det?.body}`);
    }

    // U43 In Spotify umbenannt (v2.0.1): Dialog sagt es, löst die Verknüpfung, legt eine neue an; die alte bekommt keinen Schreibzugriff
    {
      const oldId = await page.evaluate(() => getActiveList().playlistId);
      PL_RENAMED = 'Meine Lieblinge';
      const r7 = requests.length;
      await page.click('#list-options-btn');
      await page.click('#list-playlist-btn');
      await page.waitForFunction(() => !document.getElementById('lp-renamed').classList.contains('hidden'), null, { timeout: 5000 }).catch(() => {});
      const intro = await page.evaluate(() => ({ hint: document.getElementById('lp-renamed').textContent, choice: !document.getElementById('lp-choice').classList.contains('hidden'),
        btn: document.getElementById('lp-start').textContent, id: getActiveList().playlistId || null }));
      await page.click('#lp-start');
      await page.waitForSelector('#lp-open:not(.hidden), .lp-status.lp-error', { timeout: 15000 });
      const newId = await page.evaluate(() => getActiveList().playlistId);
      await page.click('#lp-cancel');
      const c7 = spotifyCalls(r7);
      const touchedOld = c7.some(c => c.includes(`/playlists/${oldId}`));
      PL_RENAMED = null;
      check('U43 Umbenannt: Hinweis im Dialog, Verknüpfung gelöst, neue Playlist angelegt, alte nicht angefasst',
        /Meine Lieblinge.*umbenannt/.test(intro.hint) && !intro.choice && intro.btn === 'Erstellen' && intro.id === null && newId === 'PL9' && !touchedOld && c7[0] === 'POST /me/playlists',
        `Hinweis „${intro.hint}", Auswahl ${intro.choice}, Button „${intro.btn}", Verknüpfung ${intro.id} → ${newId}, Aufrufe ${c7.join(' | ')}`);
    }

    // U27 Im Hintergrund: Dialog weg, Chip zeigt Fortschritt, App bedienbar, Chip öffnet den Dialog wieder
    {
      SAVE_DELAY = 1500;
      await page.click('#list-options-btn');
      await page.click('#list-playlist-btn');
      await page.click('#lp-start');
      await page.waitForSelector('#lp-min:not(.hidden)', { timeout: 10000 });
      await page.click('#lp-min');
      const min = await page.evaluate(() => ({
        modal: !document.getElementById('modal-list-playlist').classList.contains('hidden'),
        chip: !document.getElementById('lp-chip').classList.contains('hidden'),
        text: document.getElementById('lp-chip-text').textContent,
      }));
      // App bleibt bedienbar: Tab wechseln, während die Playlist im Hintergrund läuft
      await page.click('.nav-tab[data-view="history"]', { timeout: 3000 });
      const usable = await page.evaluate(() => document.getElementById('view-history').classList.contains('active') && document.getElementById('lp-chip-text').textContent.includes('/ 250'));
      await page.waitForFunction(() => document.getElementById('lp-chip-text').textContent.includes('fertig'), null, { timeout: 15000 });
      await page.click('#lp-chip');
      const reopened = await page.evaluate(() => ({
        modal: !document.getElementById('modal-list-playlist').classList.contains('hidden'),
        chip: !document.getElementById('lp-chip').classList.contains('hidden'),
        open: !document.getElementById('lp-open').classList.contains('hidden'),
      }));
      await page.click('#lp-cancel');
      const closed = await page.evaluate(() => !document.getElementById('lp-chip').classList.contains('hidden') || !document.getElementById('modal-list-playlist').classList.contains('hidden'));
      SAVE_DELAY = 0;
      await page.click('.nav-tab[data-view="lists"]', { timeout: 3000 });
      check('U27 Im Hintergrund: Dialog zu, Chip zeigt Fortschritt, wird zu „fertig", Klick öffnet den Dialog mit Ergebnis wieder',
        !min.modal && min.chip && /Playlist: \d+ \/ 250/.test(min.text) && usable && reopened.modal && !reopened.chip && reopened.open && !closed,
        `minimiert: Dialog ${min.modal}, Chip „${min.text}", Verlauf-Tab bedienbar während des Laufs ${usable}; wieder geöffnet: Dialog ${reopened.modal}, Chip ${reopened.chip}, Link ${reopened.open}; nach Schließen sichtbar: ${closed}`);
    }

    await page.evaluate(() => {
      State.lists = State.lists.filter(l => l.id !== 'lp1');
      State.blacklistEnabled = window.__lpPrev.bl;
      State.queue.splice(0, Infinity, ...window.__lpQueue);
      switchActiveList(window.__lpPrev.active);
      LS.save();
    });
  }

  // Sync läuft angemeldet (Spotify-Token) gegen den Server mit ALLOWED_USERS
  const syncReqs = requests.filter(r => r.url.startsWith(SYNC + '/api/') && !r.url.endsWith('/api/health'));
  const syncAuthed = await page.evaluate(async (SYNC) => (await fetch(SYNC + '/api/lists')).status, SYNC);
  check('U16 Sync-Server: App kommt angemeldet rein, ohne Token → 401',
    syncReqs.length > 0 && blPost >= 1 && syncAuthed === 401, `Sync-Requests: ${syncReqs.length}, direkter Request ohne Token: ${syncAuthed}`);

  // Gerät verschwindet (Tab war eingefroren) → 404 → automatisch neu verbinden und weiterspielen
  errors.length = 0;
  const rc = await page.evaluate(async () => {
    State.queue = [];
    window.__aliveDevice = null;                 // Spotify hat das Gerät abgemeldet
    const before = State.activeDeviceId;
    await playNextFromQueue();
    await new Promise(r => setTimeout(r, 400));
    return { before, after: State.activeDeviceId, connects: window.__connects, playing: State.isPlaying, track: State.currentTrack?.name };
  });
  check('U17 Gerät weg (404) → Player verbindet neu und spielt weiter',
    rc.before !== rc.after && rc.after === 'DEV' + rc.connects && rc.playing && !errors.some(e => /Playback Error/.test(e)),
    `${rc.before} → ${rc.after}, connects=${rc.connects}, spielt: ${rc.track}; Fehler: ${errors.join(' | ') || 'keine'}`);

  const bf = await page.evaluate(async () => {
    const c = window.__connects;
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await new Promise(r => setTimeout(r, 400));
    return { reconnected: window.__connects === c + 1, device: State.activeDeviceId, alive: window.__aliveDevice };
  });
  check('U18 Rückkehr aus dem Back-Forward-Cache → sofort neu verbunden', bf.reconnected && bf.device === bf.alive, JSON.stringify(bf));

  // XSS: manipulierte Listen-Daten (z.B. vom Sync-Server oder Import) dürfen keinen Code ausführen
  const xss = await page.evaluate(async () => {
    window.__xss = 0;
    State.lists.push(normalizeList({ id: 'evil', name: '<img src=x onerror="window.__xss=1">', artists: [
      { id: 'A9', name: '<img src=x onerror="window.__xss=2">', images: [{ url: 'x" onerror="window.__xss=3' }] },
      { id: '"><img src=x onerror=window.__xss=4>', name: 'kaputte ID' }],
      albums: [{ id: 'B9', name: 'Alb', artistName: '<svg onload=window.__xss=5>', release_date: '<img src=x onerror=window.__xss=6>', images: [{ url: 'javascript:window.__xss=7' }] }] }));
    State.activeListId = 'evil';
    renderLists(); renderArtistGrid(); renderAlbumGrid();
    updateBackground('x) ; background:url(javascript:window.__xss=8');
    await new Promise(r => setTimeout(r, 500));
    const list = getActiveList();
    return { xss: window.__xss, artists: list.artists.length, img: document.querySelector('.artist-card-img')?.getAttribute('src')?.slice(0, 20) };
  });
  check('U19 Manipulierte Listen-Daten führen keinen Code aus (XSS)', xss.xss === 0 && xss.artists === 1, JSON.stringify(xss));
  await page.evaluate(() => { State.lists = State.lists.filter(l => l.id !== 'evil'); State.activeListId = 'l1'; renderLists(); renderArtistGrid(); renderAlbumGrid(); });

  const csp = await page.evaluate(async () => {
    window.__inline = 0;
    const sc = document.createElement('script'); sc.textContent = 'window.__inline = 1'; document.body.appendChild(sc);
    const d = document.createElement('div'); d.innerHTML = '<img src="data:," onerror="window.__inline = 2">'; document.body.appendChild(d);
    await new Promise(r => setTimeout(r, 300));
    return window.__inline;
  });
  check('U20 Content-Security-Policy blockt eingeschleuste Inline-Skripte', csp === 0, `window.__inline = ${csp}`);

  // Englisch: keine deutschen Reste, keine rohen Schlüssel
  const en = await page.evaluate(async () => {
    I18N.setLang('en'); renderArtistGrid(); renderAlbumGrid(); renderQueue();
    // Toast-Texte aus der Seite lesen (ES-Module: showToast lässt sich nicht austauschen)
    document.querySelectorAll('#toast-container .toast').forEach(t => t.remove());
    createList(''); toggleArtistFavorite(getActiveList().artists[0]?.id);
    const toasts = [...document.querySelectorAll('#toast-container .toast')].map(t => t.textContent);
    const text = document.getElementById('app').innerText;
    const titles = [...document.querySelectorAll('[title]')].map(e => e.title).join(' ');
    const res = { toasts, rawKeys: /\b(msg|toast|tab)_[a-z_]+\b/.test(text + titles), german: (text + ' ' + titles + ' ' + toasts.join(' ')).match(/.{0,40}(Entfernen|hinzugefügt|Künstler).{0,20}/)?.[0] || false };
    State.lists.pop(); State.activeListId = 'l1'; I18N.setLang('de'); renderLists(); renderArtistGrid();
    return res;
  });
  check('U21 Englische Oberfläche ohne deutsche Reste oder rohe Schlüssel', !en.rawKeys && !en.german && en.toasts[0] === 'List "New list" created',
    JSON.stringify(en));

  // Update-Hinweis: Server meldet neuere Version → „vX laden ↻"
  await page.route(SYNC + '/api/health', r => r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ status: 'ok', version: '99.0.0', auth: 'on' }) }));
  const upd = await page.evaluate(async () => { await checkForUpdate(); const b = document.getElementById('update-btn'); return { hidden: b.classList.contains('hidden'), text: b.textContent }; });
  await page.unroute(SYNC + '/api/health');
  await page.route(SYNC + '/api/health', r => r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ status: 'ok', version: '1.0.0', auth: 'on' }) }));
  const same = await page.evaluate(async () => { await checkForUpdate(); return document.getElementById('update-btn').classList.contains('hidden'); });
  await page.unroute(SYNC + '/api/health');
  check('U23 Neuere Server-Version → Button „v99.0.0 laden ↻“, ältere/gleiche → kein Button', !upd.hidden && upd.text === 'v99.0.0 laden ↻' && same,
    `${JSON.stringify(upd)}, bei älterer Version versteckt: ${same}`);

  // U48 Listenwechsel (v2.3.1): vorgeladene Titel der alten Liste werden verworfen — auch eine Queue, die
  //     gerade noch gefüllt wird; der nächste Titel kommt aus der neuen Liste
  {
    await page.evaluate(() => {
      State.lists.push({ id: 'l2', name: 'Nur Hiraes', artists: [{ id: 'A2', name: 'Hiraes', images: [], genres: [] }], albums: [], genres: [], filters: { noRepeat: false } });
      renderLists(); switchActiveList('l1');
      State.queue = []; State.queueListId = 'l1';
      State.artistTrackHistory = {};
    });
    await page.evaluate(() => { fillQueue(); }); // läuft im Hintergrund weiter
    await page.evaluate(() => { const s = document.getElementById('list-select'); s.value = 'l2'; s.dispatchEvent(new Event('change')); });
    await page.waitForTimeout(2500);
    const afterSwitch = await page.evaluate(() => ({ q: State.queue.map(t => t.artistId), qid: State.queueListId }));
    // alte Queue liegt noch vor (z.B. aus einem anderen Weg) → nächster Titel trotzdem aus der neuen Liste
    await page.evaluate(() => { switchActiveList('l1'); State.queue = [{ id: 'A1T0', name: 'ROBSE Song 0', uri: 'spotify:track:A1T0', artistId: 'A1', duration_ms: 200000 }]; State.queueListId = 'l1'; State.activeListId = 'l2'; });
    const playReq = page.waitForRequest(r => r.url().includes('/me/player/play'), { timeout: 8000 }).catch(() => null);
    await page.evaluate(() => playNextFromQueue());
    const pr = await playReq;
    const uri = pr ? JSON.parse(pr.postData() || '{}').uris?.[0] : null;
    await page.evaluate(() => { switchActiveList('l1'); State.lists = State.lists.filter(l => l.id !== 'l2'); renderLists(); State.queue = []; });
    check('U48 Listenwechsel: Queue der alten Liste verworfen (auch während sie sich füllt), nächster Titel aus der neuen Liste',
      afterSwitch.q.every(a => a === 'A2') && afterSwitch.qid === 'l2' && /^spotify:track:A2/.test(uri || ''),
      `Queue nach Wechsel ${JSON.stringify(afterSwitch)}, gespielt ${uri}`);
  }

  // Changelog-Dialog
  errors.length = 0;
  const cl = await page.evaluate(() => { showChangelog(); const c = document.getElementById('changelog-content').textContent; document.getElementById('modal-changelog').classList.add('hidden'); return { top: c.includes('v' + APP_VERSION), removed: c.includes('Entfernt') }; });
  check('U15 Changelog zeigt aktuelle Version und „Entfernt"-Abschnitte', cl.top && cl.removed && !errors.length, JSON.stringify(cl));

  // Logout stoppt den stummen Audio-Anker
  await page.evaluate(() => window.__emit({ paused: false }));
  await page.click('#logout-btn'); await page.click('#account-logout');
  await page.waitForTimeout(300);
  const silentAfterLogout = await page.evaluate(() => !!(_silentAudio && !_silentAudio.paused));
  check('U12 Nach Logout ist der stumme Audio-Loop gestoppt', !silentAfterLogout, `läuft noch: ${silentAfterLogout}`);
  await context.close();

  // ═══ Durchlauf 2: Login-Callback schlägt fehl → Login-Button muss funktionieren ═══
  context = await browser.newContext({ serviceWorkers: 'block' });
  ({ page, errors, requests } = await setupPage(context, { preloadAuth: false }));
  await page.goto(`${ORIGIN}/music-shuffle/?code=abc&state=falsch`);
  await page.waitForSelector('#login-screen:not(.hidden)', { timeout: 5000 });
  await page.click('#login-btn');
  const navigated = await page.waitForURL(/accounts\.spotify\.com\/authorize/, { timeout: 3000 }).then(() => true).catch(() => false);
  check('U13 Nach fehlgeschlagenem Login-Callback führt der Login-Button zu Spotify', navigated);
  await context.close();

  // ═══ Durchlauf 3: Service Worker network-first ═══
  context = await browser.newContext();
  ({ page } = await setupPage(context));
  await page.goto(`${ORIGIN}/music-shuffle/`);
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 10000 }).catch(() => {});
  const controlled = await page.evaluate(() => !!navigator.serviceWorker.controller);
  if (!controlled) { await page.reload(); await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 10000 }).catch(() => {}); }
  const hitsBefore = hits['/music-shuffle/app.js'] || 0;
  await page.reload();
  await page.waitForSelector('#app:not(.hidden)', { timeout: 10000 });
  const hitsAfter = hits['/music-shuffle/app.js'] || 0;
  check('U14 Service Worker holt app.js online immer frisch vom Server (kein Cache-Leeren nötig)',
    await page.evaluate(() => !!navigator.serviceWorker.controller) && hitsAfter > hitsBefore, `app.js-Abrufe beim Reload: ${hitsAfter - hitsBefore}`);
  await context.close();

  // ═══ Durchlauf 4: Playlist für unterwegs auf dem Server (v1.9.0) — Sync-API nachgebaut ═══
  {
    context = await browser.newContext({ serviceWorkers: 'block' });
    ({ page, errors, requests } = await setupPage(context));
    const srv = { grant: { connected: false }, job: null, posted: null, grantPost: null, deletes: 0, steps: [] };
    const fulfill = (route, status, data) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    await page.route(`${SYNC}/api/spotify/grant`, route => {
      if (route.request().method() === 'POST') { srv.grantPost = JSON.parse(route.request().postData()); srv.grant = { connected: true, user: 'kampfmade' }; }
      return fulfill(route, 200, srv.grant);
    });
    await page.route(`${SYNC}/api/playlist-job`, route => {
      const m = route.request().method();
      if (m === 'POST') {
        srv.posted = JSON.parse(route.request().postData());
        srv.job = { id: 'j1', status: 'running', listId: srv.posted.list.id, listName: srv.posted.list.name, size: 250, n: 0, playlistId: null };
        srv.steps = [{ n: 40 }, { status: 'waiting', n: 120, waitUntil: Date.now() + 15 * 60000 },
          { status: 'done', n: 250, playlistId: 'PLS1', url: 'https://open.spotify.com/playlist/PLS1', created: true, fewer: false }];
        return fulfill(route, 202, { job: srv.job });
      }
      if (m === 'DELETE') {
        srv.deletes++;
        srv.job = srv.job && ['running', 'waiting', 'saving'].includes(srv.job.status) ? { ...srv.job, status: 'cancelled' } : null;
        return fulfill(route, 200, { job: srv.job });
      }
      if (srv.job && ['running', 'waiting'].includes(srv.job.status) && srv.steps.length) srv.job = { ...srv.job, ...srv.steps.shift() };
      return fulfill(route, 200, { job: srv.job });
    });
    await page.route('https://accounts.spotify.com/authorize**', route => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Spotify</p>' }));
    await page.goto(`${ORIGIN}/music-shuffle/`);
    await page.waitForSelector('#app:not(.hidden)', { timeout: 10000 });
    const authBefore = await page.evaluate(() => localStorage.getItem('spotify_auth'));

    // U28 Server verbinden: eigene Spotify-Freigabe (nur Playlist-Rechte), Code geht an den Server, Browser-Login bleibt
    await page.click('#list-options-btn');
    await page.click('#list-playlist-btn');
    await page.waitForFunction(() => document.getElementById('lp-start').textContent === 'Server verbinden', null, { timeout: 5000 });
    const intro = await page.evaluate(() => ({ mode: document.getElementById('lp-mode').textContent, local: !document.getElementById('lp-local-row').classList.contains('hidden') }));
    await page.click('#lp-start');
    await page.waitForURL(/accounts\.spotify\.com\/authorize/, { timeout: 5000 });
    const authUrl = new URL(page.url());
    await page.goto(`${ORIGIN}/music-shuffle/?code=SRVCODE1234567&state=${authUrl.searchParams.get('state')}`);
    await page.waitForSelector('#app:not(.hidden)', { timeout: 10000 });
    await page.waitForFunction(() => !document.getElementById('modal-list-playlist').classList.contains('hidden'), null, { timeout: 8000 }).catch(() => {});
    const back = await page.evaluate(() => ({ search: location.search, auth: localStorage.getItem('spotify_auth'), start: document.getElementById('lp-start').textContent,
      mode: document.getElementById('lp-mode').textContent, toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ') }));
    check('U28 „Server verbinden": eigene Freigabe nur für Playlists, Code + Verifier an den Server, Browser-Login unverändert, Dialog wieder offen',
      intro.local && /Server verbinden/.test(intro.mode) && authUrl.searchParams.get('scope') === 'playlist-modify-private playlist-modify-public user-read-recently-played ugc-image-upload'
        && /^srv/.test(authUrl.searchParams.get('state')) && srv.grantPost?.code === 'SRVCODE1234567' && srv.grantPost.codeVerifier?.length >= 43
        && back.search === '' && back.auth === authBefore && /Server mit Spotify verbunden/.test(back.toast) && back.start === 'Erstellen' && /NAS/.test(back.mode),
      `Intro: „${intro.mode.slice(0, 40)}…", Browser-Button ${intro.local}; Scope ${authUrl.searchParams.get('scope')}; an Server: ${srv.grantPost ? 'Code ' + srv.grantPost.code + ', Verifier ' + srv.grantPost.codeVerifier?.length + ' Zeichen' : '—'}; zurück: URL „${back.search}", Login gleich ${back.auth === authBefore}, Button „${back.start}", Toast „${back.toast}"`);

    // U29 Job auf dem Server: starten, minimieren, Chip zeigt Warten mit Uhrzeit, fertig → Toast, playlistId in der Liste, Schließen hakt ab
    await page.click('#lp-start');
    await page.waitForSelector('#lp-min:not(.hidden)', { timeout: 5000 });
    await page.waitForFunction(() => /auf dem Server: \d+/.test(document.getElementById('lp-status').textContent), null, { timeout: 5000 }).catch(() => {});
    const running = await page.evaluate(() => document.getElementById('lp-status').textContent);
    await page.click('#lp-min');
    await page.waitForFunction(() => /um \d\d:\d\d/.test(document.getElementById('lp-chip').title), null, { timeout: 15000 }).catch(() => {});
    // Spotify sperrt gern 24 h — die Anzeige braucht dann den Tag, nicht nur die Uhrzeit
    const when = await page.evaluate(() => ({ soon: _lpWhen(Date.now() + 10000), tomorrow: _lpWhen(Date.now() + 86400e3), later: _lpWhen(Date.now() + 3 * 86400e3) }));
    const waitingTitle = await page.evaluate(() => document.getElementById('lp-chip').title);
    await page.waitForFunction(() => document.getElementById('lp-chip-text').textContent.includes('fertig'), null, { timeout: 15000 }).catch(() => {});
    const done = await page.evaluate(() => ({ chip: document.getElementById('lp-chip-text').textContent, pl: getActiveList().playlistId,
      toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ') }));
    await page.click('#lp-chip');
    const link = await page.evaluate(() => document.getElementById('lp-open').href);
    const delBefore = srv.deletes;
    await page.click('#lp-cancel');
    await page.waitForTimeout(500);
    check('U29 Server-Job: Start mit Liste + Einstellungen, Fortschritt im Chip, Spotify-Pause mit Tag + Uhrzeit + Restzeit, fertig → Toast + playlistId, Schließen hakt ab',
      srv.posted?.list?.id === 'l1' && srv.posted.size === 250 && typeof srv.posted.settings?.smartShuffle === 'boolean' && srv.posted.market === 'DE'
        && /Sammle Songs auf dem Server: 0 \/ 250/.test(running) && /Spotify sperrt gerade, der Server macht (heute|morgen) um \d\d:\d\d Uhr \(in 1[45] Min\.\) weiter/.test(waitingTitle)
        && when.soon === 'gleich' && /^morgen um \d\d:\d\d Uhr \(in 2[34] Std\. \d+ Min\.\)$/.test(when.tomorrow) && /^am \d\d\.\d\d\. um \d\d:\d\d Uhr \(in 3 Tagen\)$/.test(when.later)
        && /fertig/.test(done.chip) && done.pl === 'PLS1' && /erstellt \(250 Songs\)/.test(done.toast) && link.endsWith('/playlist/PLS1') && srv.deletes === delBefore + 1 && srv.job === null,
      `Job-Start: Liste ${srv.posted?.list?.id}, ${srv.posted?.size} Songs, Markt ${srv.posted?.market}; Status „${running}"; Chip beim Warten „${waitingTitle}", in 10 s „${when.soon}", in 24 h „${when.tomorrow}", in 3 Tagen „${when.later}"; fertig: Chip „${done.chip}", playlistId ${done.pl}, Toast „${done.toast}"; Abhaken ${srv.deletes - delBefore}× → ${JSON.stringify(srv.job)}`);

    // U35 Server-Job mit „Neue erstellen“: Liste geht ohne playlistId an den Server (der legt neu an und verknüpft)
    {
      await page.click('#list-options-btn');
      await page.click('#list-playlist-btn');
      // warten, bis der Server-Zugang abgefragt ist — vorher ist „Erstellen“ gesperrt
      await page.waitForFunction(() => { const b = document.getElementById('lp-start'); return b.textContent === 'Aktualisieren' && !b.disabled; }, null, { timeout: 5000 }).catch(() => {});
      const before35 = await page.evaluate(() => ({ shown: !document.getElementById('lp-choice').classList.contains('hidden'),
        checked: document.querySelector('input[name="lp-target"]:checked')?.value, btn: document.getElementById('lp-start').textContent }));
      await page.click('input[name="lp-target"][value="new"]');
      const btn35 = await page.textContent('#lp-start');
      const postReq = page.waitForRequest(r => r.url().endsWith('/api/playlist-job') && r.method() === 'POST', { timeout: 8000 }).catch(() => null);
      await page.click('#lp-start');
      const pr = await postReq;
      const posted = pr ? JSON.parse(pr.postData() || '{}') : null;
      await page.waitForFunction(() => !document.getElementById('lp-min').classList.contains('hidden'), null, { timeout: 5000 }).catch(() => {});
      await page.click('#lp-cancel').catch(() => {});
      await page.waitForTimeout(300);
      check('U35 Server: „Neue erstellen“ schickt die Liste ohne playlistId und mit Nummer 2, Standard war „aktualisieren“',
        before35.shown && before35.checked === 'update' && before35.btn === 'Aktualisieren' && btn35 === 'Erstellen' && posted?.list?.id && !('playlistId' in posted.list)
          && posted.list.playlistNo === 2 && posted.list.playlistSeq === 2,
        `vorher ${JSON.stringify(before35)}, danach Button „${btn35}", gesendet: Liste ${posted?.list?.id}, playlistId ${posted?.list && 'playlistId' in posted.list ? posted.list.playlistId : '(keine)'}, Nummer ${posted?.list?.playlistNo}/${posted?.list?.playlistSeq}`);
    }

    // U37 Song-Gedächtnis + Erweitern (v1.12.0): drei Optionen, „Gemerkt: 42 Songs …“, Zurücksetzen erst beim
    //     zweiten Klick (DELETE), „Bestehende erweitern“ schickt mode „append“ mit der verknüpften Playlist
    {
      srv.mem = { songs: 42, deletes: 0 };
      await page.route(`${SYNC}/api/playlist-memory**`, route => {
        if (route.request().method() === 'DELETE') { srv.mem.deletes++; srv.mem.songs = 0; return fulfill(route, 200, { success: true, songs: 0 }); }
        return fulfill(route, 200, { songs: srv.mem.songs, ids: [], playlistIds: [] });
      });
      await page.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
      await page.click('#list-options-btn');
      await page.click('#list-playlist-btn');
      await page.waitForFunction(() => { const b = document.getElementById('lp-start'); return !b.disabled && !document.getElementById('lp-memory').classList.contains('hidden'); }, null, { timeout: 5000 }).catch(() => {});
      const intro = await page.evaluate(() => ({
        options: [...document.querySelectorAll('input[name="lp-target"]')].map(r => r.value).join(),
        memory: document.getElementById('lp-memory').classList.contains('hidden') ? '' : document.getElementById('lp-memory-text').textContent,
      }));
      await page.click('input[name="lp-target"][value="extend"]');
      const ext = await page.evaluate(() => ({ btn: document.getElementById('lp-start').textContent, target: document.getElementById('lp-target').textContent }));
      await page.click('#lp-memory-reset');
      const armed = { text: await page.textContent('#lp-memory-reset'), deletes: srv.mem.deletes };
      await page.click('#lp-memory-reset');
      await page.waitForFunction(() => document.getElementById('lp-memory').classList.contains('hidden'), null, { timeout: 3000 }).catch(() => {});
      const afterReset = await page.evaluate(() => ({ hidden: document.getElementById('lp-memory').classList.contains('hidden'),
        toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ') }));
      const postReq = page.waitForRequest(r => r.url().endsWith('/api/playlist-job') && r.method() === 'POST', { timeout: 8000 }).catch(() => null);
      await page.click('#lp-start');
      const pr = await postReq;
      const posted = pr ? JSON.parse(pr.postData() || '{}') : null;
      await page.waitForFunction(() => !document.getElementById('lp-min').classList.contains('hidden'), null, { timeout: 5000 }).catch(() => {});
      await page.click('#lp-cancel').catch(() => {});
      await page.waitForTimeout(300);
      check('U37 Dialog: aktualisieren/erweitern/neu, „Gemerkt: 42 Songs“, Zurücksetzen erst beim 2. Klick, „Erweitern“ schickt mode append',
        intro.options === 'update,extend,roll,new' && /^Gemerkt: 42 Songs aus früheren Playlists/.test(intro.memory)
          && ext.btn === 'Erweitern' && /werden 250 neue Songs angehängt/.test(ext.target)
          && armed.text === 'Wirklich zurücksetzen?' && armed.deletes === 0 && srv.mem.deletes === 1 && afterReset.hidden && /Gedächtnis der Liste zurückgesetzt/.test(afterReset.toast)
          && posted?.mode === 'append' && !!posted.list?.playlistId,
        `Optionen ${intro.options}, Gedächtnis „${intro.memory}", Erweitern: Button „${ext.btn}", Ziel „${ext.target}"; Reset: 1. Klick „${armed.text}" (${armed.deletes} DELETE), danach ${srv.mem.deletes} DELETE, Zeile weg ${afterReset.hidden}, Toast „${afterReset.toast}"; gesendet mode ${posted?.mode}, playlistId ${posted?.list?.playlistId}`);
    }

    // U41 v2.0.0: „Rollierend“ (nur Server) schickt mode roll + Größe 50, Cover als JPEG; Wochenmix speichern/löschen
    //     per PUT/DELETE /api/playlist-schedule; fehlende Rechte → Hinweis „Server neu verbinden“
    {
      srv.grant = { connected: true, user: 'kampfmade', missingScopes: ['ugc-image-upload'] };
      srv.sched = { puts: [], deletes: 0 };
      await page.route(`${SYNC}/api/playlist-schedule**`, route => {
        const m = route.request().method();
        if (m === 'PUT') { const b = JSON.parse(route.request().postData()); srv.sched.puts.push(b); return fulfill(route, 200, { schedule: { ...b, nextRun: Date.now() + 86400000 } }); }
        if (m === 'DELETE') { srv.sched.deletes++; return fulfill(route, 200, { success: true }); }
        return fulfill(route, 200, { schedules: [] });
      });
      await page.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
      await page.click('#list-options-btn');
      await page.click('#list-playlist-btn');
      await page.waitForFunction(() => !document.getElementById('lp-schedule').classList.contains('hidden'), null, { timeout: 5000 }).catch(() => {});
      const vis = await page.evaluate(() => ({ roll: !document.getElementById('lp-choice-roll').classList.contains('hidden'),
        sched: !document.getElementById('lp-schedule').classList.contains('hidden'), scopes: !document.getElementById('lp-scopes').classList.contains('hidden') }));
      await page.click('input[name="lp-target"][value="roll"]');
      const roll = await page.evaluate(() => ({ btn: document.getElementById('lp-start').textContent, target: document.getElementById('lp-target').textContent,
        sizeHidden: document.getElementById('lp-size-row').classList.contains('hidden'), rollShown: !document.getElementById('lp-roll-row').classList.contains('hidden') }));
      await page.selectOption('#lp-sched-day', '5');
      await page.check('#lp-sched-on');
      await page.waitForFunction(() => /Nächster Lauf/.test(document.getElementById('lp-sched-info').textContent), null, { timeout: 3000 }).catch(() => {});
      const info = await page.textContent('#lp-sched-info');
      await page.uncheck('#lp-sched-on');
      await page.waitForTimeout(300);
      const postReq = page.waitForRequest(r => r.url().endsWith('/api/playlist-job') && r.method() === 'POST', { timeout: 8000 }).catch(() => null);
      await page.click('#lp-start');
      const pr = await postReq;
      const posted = pr ? JSON.parse(pr.postData() || '{}') : null;
      await page.waitForFunction(() => !document.getElementById('lp-min').classList.contains('hidden'), null, { timeout: 5000 }).catch(() => {});
      await page.click('#lp-cancel').catch(() => {});
      await page.waitForTimeout(300);
      const put = srv.sched.puts[0] || {};
      const jpeg = typeof posted?.cover === 'string' && Buffer.from(posted.cover.slice(0, 8), 'base64')[0] === 0xFF && posted.cover.length < 350000;
      check('U41 Rollierend schickt mode roll/50 + JPEG-Cover; Wochenmix PUT (Fr, roll, Zeitzone) + DELETE; Hinweis bei fehlenden Rechten',
        vis.roll && vis.sched && vis.scopes && roll.btn === 'Auffrischen' && /50 Songs ausgetauscht/.test(roll.target) && roll.sizeHidden && roll.rollShown
          && put.weekday === 5 && put.mode === 'roll' && put.size === 50 && !!put.tz && /Nächster Lauf/.test(info) && srv.sched.deletes === 1
          && posted?.mode === 'roll' && posted.size === 50 && jpeg,
        `sichtbar ${JSON.stringify(vis)}, rollierend ${JSON.stringify(roll)}, PUT ${JSON.stringify({ weekday: put.weekday, mode: put.mode, size: put.size, tz: put.tz })}, Info „${info}", DELETE ${srv.sched.deletes}; gesendet mode ${posted?.mode}, size ${posted?.size}, Cover JPEG ${jpeg} (${posted?.cover?.length} Zeichen)`);
      srv.grant = { connected: true, user: 'kampfmade' };
    }

    // U42 v2.0.0: Unterwegs Gehörtes übernehmen — Statistik (remote) + Song-Sperre, danach DELETE ?until=
    {
      const plays = [{ trackId: 'RT1', name: 'Unterwegs 1', artistId: 'a1', artistName: 'Band', ts: Date.now() - 7200000, duration: 200000 },
                     { trackId: 'RT2', name: 'Unterwegs 2', artistId: 'a1', artistName: 'Band', ts: Date.now() - 3600000, duration: 180000 }];
      let ackUntil = null;
      await page.route(`${SYNC}/api/remote-plays**`, route => {
        if (route.request().method() === 'DELETE') { ackUntil = +new URL(route.request().url()).searchParams.get('until'); return fulfill(route, 200, { success: true }); }
        return fulfill(route, 200, { plays: ackUntil ? [] : plays });
      });
      await page.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
      const n = await page.evaluate(() => importRemotePlays());
      const st = await page.evaluate(() => ({ remote: State.stats.plays.filter(p => p.remote).map(p => p.trackId).join(),
        hist: (State.artistTrackHistory.a1 || []).filter(id => id.startsWith('RT')).join(), toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ') }));
      const again = await page.evaluate(() => importRemotePlays());
      check('U42 Unterwegs gehört: 2 Plays in Statistik + Song-Sperre, Toast, abgehakt bis zum letzten Zeitpunkt, kein Doppelimport',
        n === 2 && st.remote === 'RT1,RT2' && st.hist === 'RT1,RT2' && /2 unterwegs gehörte Songs/.test(st.toast) && ackUntil === plays[1].ts && again === 0,
        `übernommen ${n}, Statistik ${st.remote}, Sperre ${st.hist}, Toast „${st.toast}", until ${ackUntil}, zweiter Lauf ${again}`);
    }

    // U30 App neu geladen, während der Server noch arbeitet: Chip zeigt den Stand; Abbrechen bricht auf dem Server ab
    srv.job = { id: 'j2', status: 'running', listId: 'l1', listName: 'Metal', size: 250, n: 77, playlistId: 'PLS1' }; srv.steps = [];
    await page.reload();
    await page.waitForSelector('#app:not(.hidden)', { timeout: 10000 });
    await page.waitForFunction(() => !document.getElementById('lp-chip').classList.contains('hidden'), null, { timeout: 8000 }).catch(() => {});
    const chipAfterReload = await page.evaluate(() => document.getElementById('lp-chip-text').textContent);
    await page.click('#lp-chip');
    const d0 = srv.deletes;
    await page.click('#lp-cancel');
    await page.waitForTimeout(800);
    const aborted = await page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '));
    check('U30 Nach Neuladen zeigt der Chip den laufenden Server-Job; Abbrechen bricht ihn auf dem Server ab und räumt auf',
      /Playlist: 77 \/ 250/.test(chipAfterReload) && srv.deletes === d0 + 2 && srv.job === null && /abgebrochen/.test(aborted),
      `Chip „${chipAfterReload}", DELETE ${srv.deletes - d0}×, Server-Job danach ${JSON.stringify(srv.job)}, Toast „${aborted}"`);

    // U31 Server-Zugang gesperrt (Job wartet 26 h, /api/health eines v1.9.1-Servers meldet die Sperre):
    //     Die App übernimmt das NICHT — Spotify sperrt pro Freigabe, der Browser spielt normal weiter (v1.9.2)
    const blockedUntil = Date.now() + 26 * 3600e3;
    await page.route(`${SYNC}/api/health`, route => fulfill(route, 200, { status: 'ok', version: '0.0.1', auth: 'on', spotifyBlockedUntil: blockedUntil }));
    await page.reload();
    await page.waitForSelector('#app:not(.hidden)', { timeout: 10000 });
    await page.evaluate(until => _lpApplyJob({ status: 'waiting', listId: 'x', listName: 'X', n: 49, size: 250, waitUntil: until }), blockedUntil).catch(() => {});
    await page.waitForTimeout(500);
    const adopted = await page.evaluate(() => SpotifyAPI.rateLimitedFor());
    const r0 = requests.length;
    await page.evaluate(() => doShuffle());
    await page.waitForTimeout(1500);
    const spotifyCalls = requests.slice(r0).filter(r => r.url.startsWith('https://api.spotify.com')).length;
    const toast = await page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '));
    check('U31 Sperre des Server-Zugangs wird nicht übernommen: App fragt Spotify normal, keine Sperr-Meldung',
      adopted === 0 && spotifyCalls > 0 && !/Spotify (sperrt|bremst)/.test(toast),
      `übernommene Sperre ${Math.round(adopted / 60000)} min, Spotify-Anfragen beim Shuffle ${spotifyCalls}, Toasts „${toast}"`);

    // U33 Kontingent aufgebraucht (429 + QUOTA_EXCEEDED) beim Laden eines Künstlers: Meldung mit nächstem
    //     Versuch (30 min), weitere Künstler-Anfragen gehen nicht raus, Geräte (andere Gruppe) schon
    await page.evaluate(async () => { await SpotifyAPI.getArtistAlbumsFull('A1'); await SpotifyAPI.getAlbumTracks('AL1', { id: 'AL1', name: 'Harlekin' }); }); // für U36
    QUOTA = true;
    await page.evaluate(() => {
      document.querySelectorAll('.toast').forEach(t => t.remove());
      State.lists.push({ id: 'q1', name: 'Q', artists: [{ id: 'Q1', name: 'Quota', images: [], genres: [] }], albums: [], genres: [], filters: {} });
      State.activeListId = 'q1';
    });
    const q0 = requests.length;
    await page.evaluate(() => doShuffle());
    await page.waitForTimeout(800);
    const quotaToast = await page.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '));
    const q1 = requests.length;
    await page.evaluate(() => { cancelRateLimitRetry(); return SpotifyAPI.getArtistAlbumsFull('Q2'); });
    const devices = await page.evaluate(() => SpotifyAPI.getDevices().then(d => d.length, e => e.message));
    const qReq = requests.slice(q0).filter(r => r.url.startsWith('https://api.spotify.com'));
    const artistReq = qReq.filter(r => /\/artists\//.test(r.url));
    const lateArtist = requests.slice(q1).filter(r => /api\.spotify\.com\/v1\/artists\//.test(r.url)).length;
    const blocked = await page.evaluate(() => ({ q: SpotifyAPI.quotaBlocked(), min: Math.round(SpotifyAPI.rateLimitedFor() / 60000) }));
    check('U33 Kontingent aufgebraucht: Meldung mit nächstem Versuch, Künstler-Anfragen pausieren (1× gefragt), Geräte gehen weiter',
      /Spotify-Kontingent aufgebraucht — neuer Versuch (heute|morgen) um \d\d:\d\d Uhr \(in (29|30) Min\.\)/.test(quotaToast) && artistReq.length === 1 && lateArtist === 0
        && typeof devices === 'number' && blocked.q && blocked.min === 30,
      `Toast „${quotaToast}", Künstler-Anfragen ${artistReq.length} (danach ${lateArtist}), Geräte ${devices}, gesperrt ${JSON.stringify(blocked)}`);

    // U36 Kontingent aufgebraucht, Liste mit gecachtem (A1) und nicht gecachtem Künstler (Q1): Shuffle nimmt nur
    //     A1 (aus dem Cache), spielt und füllt die Queue — sie läuft nicht leer (v1.11.0)
    await page.evaluate(() => {
      cancelRateLimitRetry();
      document.querySelectorAll('.toast').forEach(t => t.remove());
      State.queue = [];
      State.lists.find(x => x.id === 'q1').artists.push({ id: 'A1', name: 'ROBSE', images: [], genres: [] });
    });
    const q36 = requests.length;
    await page.evaluate(() => doShuffle());
    await page.evaluate(() => fillQueue());                    // läuft sonst erst 20 s nach dem Shuffle
    await page.waitForFunction(() => State.queue.length > 0, null, { timeout: 8000 }).catch(() => {});
    const r36 = await page.evaluate(() => ({ queue: State.queue.length, qArtists: [...new Set(State.queue.map(t => t.artistId))].join(),
      toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ') }));
    const req36 = requests.slice(q36);
    const plays36 = req36.filter(r => r.url.includes('/me/player/play')).length;
    const q1Req = req36.filter(r => /\/artists\/Q1\//.test(r.url)).length;
    check('U36 Kontingent: Shuffle nimmt nur Künstler aus dem Cache, spielt und füllt die Queue, fragt den gesperrten Künstler nicht an',
      plays36 >= 1 && r36.queue > 0 && r36.qArtists === 'A1' && q1Req === 0 && !/Kontingent/.test(r36.toast),
      `Abspielen ${plays36}×, Queue ${r36.queue} (${r36.qArtists}), Anfragen für Q1 ${q1Req}, Toasts „${r36.toast}"`);
    QUOTA = false;

    // U40 Spotify-Regeln (v2.0.0): Hintergrund ohne weichgezeichnetes Cover, Cover-Ecken 8 px, Aktionen der
    //     Album-Kachel unter dem Cover statt darauf, Spotify-Icon bei der Kennzeichnung, Explicit-Hinweis
    {
      const r40 = await page.evaluate(() => {
        const l = getActiveList();
        l.albums = [{ id: 'AL1', name: 'Harlekin', artistId: 'A1', artistName: 'ROBSE', images: [], release_date: '2020-01-01' }];
        renderAlbumGrid();
        renderNowPlaying({ ...State.currentTrack, explicit: true });
        const cs = id => getComputedStyle(document.getElementById(id));
        const img = document.querySelector('.album-card .album-card-img').getBoundingClientRect();
        const link = document.querySelector('.album-card .card-sp')?.getBoundingClientRect();
        const row = createTrackItem({ id: 'T9', name: 'Song', artist: 'X', explicit: true }, 1);
        const logo = document.querySelector('#now-playing .sp-logo');
        return {
          bgImage: cs('bg-blur').backgroundImage, bgFilter: cs('bg-blur').filter, fsImage: cs('fs-bg').backgroundImage, fsFilter: cs('fs-bg').filter,
          radius: cs('album-art').borderTopLeftRadius, artAnim: cs('album-art').animationName,
          linkBelowCover: !!link && link.top >= img.bottom - 1,
          logo: !!logo && getComputedStyle(logo).width === '21px' && /spotify-icon\.svg/.test(getComputedStyle(logo).maskImage || getComputedStyle(logo).webkitMaskImage),
          explicitNow: !document.getElementById('track-explicit').classList.contains('hidden'),
          explicitRow: !!row.querySelector('.explicit-badge'),
        };
      });
      check('U40 Spotify-Regeln: kein weichgezeichnetes Cover, Ecken 8 px, keine Animation, Kachel-Aktionen unter dem Cover, Spotify-Icon, Explicit-Hinweis',
        !/url\(/.test(r40.bgImage) && r40.bgFilter === 'none' && !/url\(/.test(r40.fsImage) && r40.fsFilter === 'none' && r40.radius === '8px' && r40.artAnim === 'none'
          && r40.linkBelowCover && r40.logo && r40.explicitNow && r40.explicitRow,
        JSON.stringify(r40));
    }

    // U39 Konto-Dialog (v2.0.0): Fokus springt hinein und bleibt drin; „Trennen und alles löschen“ löscht auf dem
    //     Server (DELETE /api/user-data) und im Browser, meldet ab
    {
      let deleted = 0;
      await page.route(`${SYNC}/api/user-data`, route => { if (route.request().method() === 'DELETE') deleted++; return fulfill(route, 200, { success: true }); });
      page.on('dialog', d => d.accept().catch(() => {}));
      await page.click('#logout-btn');
      await page.waitForTimeout(200);
      const focus = [];
      for (let i = 0; i < 8; i++) { focus.push(await page.evaluate(() => !!document.activeElement?.closest('#modal-account'))); await page.keyboard.press('Tab'); }
      await page.evaluate(() => localStorage.setItem('as_test_marker', '1'));
      const msgs = [];
      page.on('dialog', d => msgs.push(d.message()));
      const nav = page.waitForNavigation({ timeout: 8000 }).catch(() => null);
      await page.click('#account-disconnect');
      await nav;
      await page.waitForTimeout(500);
      // Das Testgerüst meldet beim Neuladen wieder an — die Markierung zeigt, ob vorher alles gelöscht wurde
      const after = await page.evaluate(() => ({ marker: localStorage.getItem('as_test_marker') }));
      check('U39 Konto: Fokus bleibt im Dialog, Trennen löscht Server- und Browserdaten, meldet ab und nennt spotify.com/account/apps',
        focus.every(Boolean) && deleted === 1 && after.marker === null && msgs.length === 2 && /spotify\.com\/account\/apps/.test(msgs[1]),
        `Fokus im Dialog ${focus.map(f => f ? '✓' : '✗').join('')}, DELETE ${deleted}×, Markierung danach ${after.marker}, Meldungen ${JSON.stringify(msgs)}`);
    }
    await context.close();
  }

  // U47 Festival-Listen (v2.3.0): Wacken-Line-up als Liste, Bilder nachladen, entfernte Band merken,
  //     neue Bands beim Öffnen melden (NEU), anderes Festival per eingefügtem Text mit unsicheren Treffern
  {
    const ctx4 = await browser.newContext({ serviceWorkers: 'block' });
    const { page: p4, errors: e4, requests: r4 } = await setupPage(ctx4);
    const fulfill = (route, status, data) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    const bands = [{ id: 'FB1', name: 'Band 1' }, { id: 'FB2', name: 'Band 2' }, { id: 'FB3', name: 'Band 3' }];
    const fest = { source: 'wacken', name: 'Wacken Open Air', uid: 11, current: true, checkedAt: Date.now() - 3600e3, error: null, count: 3, withoutSpotify: 1, changedAt: null, changes: [] };
    let serverLists = null, festivalsCalls = 0;
    await p4.route(`${SYNC}/api/festival?**`, route => fulfill(route, 200, { ...fest, bands }));
    await p4.route(`${SYNC}/api/festivals`, route => { festivalsCalls++; return fulfill(route, 200, { sources: [fest] }); });
    await p4.route(`${SYNC}/api/lists`, route => {
      if (route.request().method() === 'POST') { // wie der echte Server: Festival-Listen ans Line-up angleichen
        serverLists = JSON.parse(route.request().postData()).lists.map(l => !l.festival || !fest.changedAt ? l : { ...l, artists: [...l.artists.filter(a => a.id !== 'FB3'),
          ...(l.artists.some(a => a.id === 'FB4') ? [] : [{ id: 'FB4', name: 'Band 4', images: [], genres: [], uri: 'spotify:artist:FB4', addedAt: fest.changedAt }])] });
        return fulfill(route, 200, { success: true });
      }
      return serverLists ? fulfill(route, 200, { lists: serverLists }) : route.continue();
    });
    await p4.route('https://api.spotify.com/v1/artists/FB*', route => {
      const id = new URL(route.request().url()).pathname.split('/').pop();
      return fulfill(route, 200, { id, name: id, images: [{ url: `https://i.scdn.co/image/${id}`, width: 320, height: 320 }], genres: ['heavy metal'] });
    });
    const SEARCH = { kreator: [{ id: 'KR1', name: 'Kreator' }], sodom: [{ id: 'SO1', name: 'Sodom' }, { id: 'SO2', name: 'Sodom' }],
      'the unknown': [{ id: 'UN1', name: 'Unknown Mortal Orchestra' }] };
    await p4.route('https://api.spotify.com/v1/search?**', route => {
      const q = new URL(route.request().url()).searchParams.get('q').toLowerCase();
      return fulfill(route, 200, { artists: { items: (SEARCH[q] || []).map(a => ({ ...a, uri: 'spotify:artist:' + a.id, images: [], genres: [] })) } });
    });
    await p4.goto(`${ORIGIN}/music-shuffle/`);
    await p4.waitForSelector('#app:not(.hidden)', { timeout: 10000 });

    // Neue Liste aus dem Wacken-Line-up
    await p4.click('#new-list-btn');
    await p4.selectOption('#new-list-source', 'wacken');
    await p4.click('#confirm-new-list');
    await p4.waitForFunction(() => getActiveList()?.festival, null, { timeout: 8000 }).catch(() => {});
    const createdToast = await p4.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '));
    await p4.waitForFunction(() => getActiveList()?.artists.every(a => a.images.length), null, { timeout: 8000 }).catch(() => {});
    const created = await p4.evaluate(() => { const l = getActiveList(); return { name: l.name, ids: l.artists.map(a => a.id).join(), fest: l.festival,
      imgs: l.artists.filter(a => a.images.length).length, info: document.getElementById('festival-info').textContent,
      infoShown: !document.getElementById('festival-info').classList.contains('hidden'), modalHidden: document.getElementById('modal-new-list').classList.contains('hidden'),
      seen: localStorage.getItem('as_festival_seen') }; });
    created.toast = createdToast;
    const year = new Date().getMonth() >= 7 ? new Date().getFullYear() + 1 : new Date().getFullYear();
    check('U47a Neue Liste „Wacken Open Air": alle Bands mit Spotify-ID, Quelle + Ausgabe gemerkt, Bilder nachgeladen, Info-Zeile, Toast nennt Bands ohne Spotify',
      created.name === `Wacken Open Air ${year}` && created.ids === 'FB1,FB2,FB3' && created.fest?.uid === 11 && created.fest.source === 'wacken' && created.imgs === 3
        && created.infoShown && /täglich aktualisiert/.test(created.info) && created.modalHidden && /3 Bands angelegt \(1 ohne Spotify-Profil\)/.test(created.toast),
      JSON.stringify(created));

    // Band entfernen → gemerkt; neues Line-up beim Öffnen: Band 4 neu, Band 3 abgesagt
    await p4.click('.artist-card-remove[data-id="FB2"]');
    const removed = await p4.evaluate(() => getActiveList().festival.removed.join());
    await p4.evaluate(() => LS.save());
    await p4.evaluate(() => Sync.save());
    const now = Date.now();
    fest.changedAt = now; fest.checkedAt = now; fest.changes = [{ at: now, added: ['Band 4'], gone: ['Band 3'] }];
    await p4.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
    await p4.evaluate(() => checkFestivalUpdates());
    await p4.waitForSelector('.artist-card[data-artist-id="FB4"] .artist-card-new', { timeout: 5000 }).catch(() => {});
    const upd = await p4.evaluate(() => ({ ids: getActiveList().artists.map(a => a.id).sort().join(), badge: document.querySelector('.artist-card[data-artist-id="FB4"] .artist-card-new')?.textContent,
      oldBadge: !!document.querySelector('.artist-card[data-artist-id="FB1"] .artist-card-new'), toast: [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | ') }));
    await p4.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
    await p4.evaluate(() => checkFestivalUpdates());
    const again = await p4.evaluate(() => [...document.querySelectorAll('.toast')].map(t => t.textContent).join(' | '));
    check('U47b Entfernte Band gemerkt; beim Öffnen: Toast mit neuen + abgesagten Bands, Liste vom Server, „NEU" an der neuen Band, nur einmal gemeldet',
      removed === 'FB2' && upd.ids === 'FB1,FB4' && upd.badge === 'NEU' && !upd.oldBadge && /1 neue Bands — Band 4/.test(upd.toast) && /1 nicht mehr im Line-up — Band 3/.test(upd.toast) && again === '' && festivalsCalls >= 2,
      `entfernt ${removed}, ${JSON.stringify(upd)}, zweiter Lauf „${again}", /api/festivals ${festivalsCalls}×`);

    // Anderes Festival: Text einfügen
    const parsed = await p4.evaluate(() => parseLineupText('Kreator (DE) • Sodom | KREATOR\n1. The Unknown\n\n  Heaven Shall Burn (DE/US), Band A - Band B'));
    await p4.click('#new-list-btn');
    await p4.fill('#new-list-name', 'Rockharz');
    await p4.selectOption('#new-list-source', 'paste');
    await p4.click('#confirm-new-list');
    await p4.fill('#lineup-text', 'Kreator (DE)\nSodom\nThe Unknown\nGibtsNicht');
    await p4.click('#lineup-search');
    await p4.waitForSelector('#lineup-apply:not(.hidden)', { timeout: 8000 }).catch(() => {});
    const rows = await p4.evaluate(() => [...document.querySelectorAll('#lineup-results .lineup-row')].map(r => `${r.querySelector('.lineup-found').textContent}:${r.querySelector('input').checked ? 'x' : '-'}${r.classList.contains('lineup-unsure') ? '?' : ''}`).join(' '));
    const btn = await p4.textContent('#lineup-apply');
    await p4.click('#lineup-apply');
    const pasted = await p4.evaluate(() => { const l = getActiveList(); return { name: l.name, ids: l.artists.map(a => a.id).join(), fest: !!l.festival }; });
    const searches = r4.filter(r => r.url.startsWith('https://api.spotify.com/v1/search')).length;
    await ctx4.close();
    check('U47c Line-up einfügen: Text zerlegt (Kürzel, Nummern, doppelte), sichere Treffer angehakt, unsichere/fehlende nicht, neue Liste nur mit den angehakten',
      parsed.join('|') === 'Kreator|Sodom|The Unknown|Heaven Shall Burn|Band A|Band B'
        && rows === 'Kreator:x Sodom:x Unknown Mortal Orchestra:-? GibtsNicht:-' && btn === '2 übernehmen'
        && pasted.name === 'Rockharz' && pasted.ids === 'KR1,SO1' && !pasted.fest && searches === 4 && e4.length === 0,
      `zerlegt ${parsed.join('|')}; Zeilen ${rows}; Knopf „${btn}"; Liste ${JSON.stringify(pasted)}; Suchen ${searches}; Fehler ${e4.join(' | ') || '—'}`);
  }

  // U46 ES-Module (v2.2.0): Ohne Testmodus legt die App nichts global ab — Zustand und Funktionen sind
  //     nur über import erreichbar; die App startet und meldet sich trotzdem normal an
  {
    const ctx3 = await browser.newContext({ serviceWorkers: 'block' });
    const { page: p3, errors: e3 } = await setupPage(ctx3, { testMode: false });
    await p3.goto(`${ORIGIN}/music-shuffle/`);
    await p3.waitForSelector('#app:not(.hidden) .artist-card', { timeout: 15000 }).catch(() => {});
    const leaks = await p3.evaluate(() => ['State', 'SpotifyAPI', 'I18N', 'showToast', 'doShuffle', 'getActiveList', 'buildListPlaylistTracks', 'LS', 'Sync', 'CHANGELOG']
      .filter(n => n in window));
    const started = await p3.evaluate(() => !document.getElementById('app').classList.contains('hidden') && document.querySelectorAll('.artist-card').length);
    const modules = await p3.evaluate(() => [...document.scripts].filter(s => s.type === 'module').map(s => s.getAttribute('src')));
    await ctx3.close();
    check('U46 ES-Module: ohne Testmodus keine globalen App-Namen, App startet trotzdem fehlerfrei',
      leaks.length === 0 && started > 0 && modules.join() === 'app.js' && e3.length === 0,
      `global sichtbar: ${leaks.join(', ') || '—'}; gestartet ${started} Karten; Module ${modules.join(', ')}; Fehler ${e3.join(' | ') || '—'}`);
  }

  // U45 Strenge CSP (v2.1.3 durchgesetzt vom Server): App + gerenderte Vorlagen ohne einen einzigen Verstoß
  //     (keine Inline-Styles, nur erlaubte Verbindungen); eingeschleustes Inline-Style wird blockiert
  {
    const D2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-ui-csp-'));
    const P2 = SYNC_PORT + 7;
    fs.writeFileSync(path.join(D2, 'config.js'), `window.SPOTIFY_CONFIG = {\n  clientId: 'abcdef0123456789',\n  syncUrl: 'http://127.0.0.1:${P2}',\n};\n`);
    const s2 = spawn(process.execPath, [path.join(ROOT, 'sync-server', 'sync-server.js')], { stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PORT: String(P2), ALLOW_OPEN: '1', WEB_DIR: ROOT, DATA_DIR: D2, CONFIG_FILE: path.join(D2, 'config.js'),
        DATA_FILE: path.join(D2, 'lists.json'), STATS_FILE: path.join(D2, 'stats.json'), CACHE_FILE: path.join(D2, 'cache.json'),
        BLACKLIST_FILE: path.join(D2, 'blacklist.json'), TRACKS_FILE: path.join(D2, 'tracks.json'), HISTORY_FILE: path.join(D2, 'track-history.json'),
        GRANT_FILE: path.join(D2, 'grant.json'), JOB_FILE: path.join(D2, 'job.json'), TEST_HOOKS: '1' } });
    await new Promise((res, rej) => { s2.stdout.on('data', d => { if (String(d).includes('läuft auf Port')) res(); }); setTimeout(() => rej(new Error('CSP-Server Timeout')), 5000); });
    const ctx2 = await browser.newContext({ serviceWorkers: 'block' });
    const pg = await ctx2.newPage();
    await pg.addInitScript(() => { window.__MS_TEST__ = true; window.__csp = []; document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.disposition} ${e.effectiveDirective} ${e.blockedURI} ${e.sample || ''}`.trim())); });
    await pg.route('https://**', r => r.abort());
    const resp = await pg.goto(`http://127.0.0.1:${P2}/music-shuffle/`);
    const header = resp.headers()['content-security-policy'] || '';
    const reportOnly = resp.headers()['content-security-policy-report-only'] || '';
    await pg.waitForTimeout(800);
    await pg.evaluate(async () => {
      const tryIt = async f => { try { await f(); } catch (e) { window.__csp.push('Testfehler ' + e.message); } };
      await tryIt(() => showChangelog());
      await tryIt(() => { State.shuffleLog = [{ ts: Date.now(), trackName: 'T', artistName: 'A', reason: 'R', trackId: 'x1' }]; renderShuffleLog(); });
      await tryIt(() => { renderStatsBarsWithArtist('stats-top-songs', { S1: 4, S2: 2 }, { S1: 'Band' }, 5, { S1: 'x1' }); renderStatsBars('artist-stats-songs', { S1: 3 }, 5); renderSessionsChart([{ ts: Date.now() }]); });
      await tryIt(async () => { const r = document.createElement('div'); document.body.appendChild(r); await loadGenres(); State.lists = [{ id: 'l', name: 'L', artists: [], albums: [], genres: ['metal'], filters: defaultFilters() }]; State.activeListId = 'l'; showGenreResults('', r); });
      await tryIt(() => document.body.appendChild(createTrackItem({ id: 'x1', name: 'Song', artist: 'Band', explicit: true }, 1, [{ icon: '✕', title: 'x', action() {} }])));
      await fetch(`${Sync.url}/api/health`); // Sync-Server aus config.js ist erlaubt
    });
    await pg.waitForTimeout(300);
    const v = await pg.evaluate(() => window.__csp);
    const bar = await pg.evaluate(() => document.querySelector('#stats-top-songs .stat-bar-fill')?.style.width);
    // Gegenprobe: ein eingeschleustes style-Attribut muss als Verstoß auffallen
    await pg.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p id="__red" style="color:rgb(255, 0, 0)">x</p>'));
    await pg.waitForTimeout(300);
    const control = await pg.evaluate(() => window.__csp.filter(x => /^enforce style-src/.test(x)).length);
    const red = await pg.evaluate(() => getComputedStyle(document.getElementById('__red')).color);
    await ctx2.close();
    s2.kill('SIGTERM'); await new Promise(r => s2.on('exit', r));
    fs.rmSync(D2, { recursive: true, force: true });
    check('U45 Strenge CSP durchgesetzt: kein Verstoß bei App-Start und Vorlagen, Sync-Adresse aus config.js erlaubt, Balken per CSSOM, Inline-Style blockiert',
      /style-src 'self';/.test(header) && /frame-ancestors 'none'/.test(header) && !reportOnly && header.includes(`http://127.0.0.1:${P2}`) && v.length === 0 && bar === '100%' && control === 1 && red !== 'rgb(255, 0, 0)',
      `Verstöße ${v.length}: ${v.slice(0, 5).join(' | ')}; Gegenprobe blockiert ${control} (Farbe ${red}); Report-Only „${reportOnly}"; Balken ${bar}; Header „${header.slice(0, 120)}…"`);
  }

  await browser.close(); web.close();
  sync.kill('SIGTERM'); await new Promise(r => sync.on('exit', r));
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch {}
  process.exit(report('UI (Chromium)') ? 1 : 0);
})().catch(e => { console.error('TESTFEHLER', e); report('UI (Chromium) — abgebrochen'); web.close(); process.exit(1); });
