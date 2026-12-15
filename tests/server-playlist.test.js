// Playlist für unterwegs auf dem Server (v1.9.0): Server-Zugang (Grant), Job, 429-Warten,
// Token-Rotation, Fortsetzen nach Neustart, Abbrechen, ungültiger Zugang.
// Läuft gegen ein nachgebautes Spotify (Token-Endpunkt mit Rotation, Artists, Alben, Playlists).
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { check, report } = require('./harness');

const PORT = 41000 + Math.floor(Math.random() * 500), FAKE_PORT = PORT + 600;
const BASE = `http://127.0.0.1:${PORT}`, FAKE = `http://127.0.0.1:${FAKE_PORT}`;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-srv-playlist-'));
const F = n => path.join(DIR, n);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const USER_TOKEN = 'USER_TOKEN_kampfmade_xxxxxxxx';
const auth = { Authorization: `Bearer ${USER_TOKEN}` };

// ── Nachgebautes Spotify ──────────────────────────────────────
const CATALOG = {}; // artistId → [{ album, tracks }]
for (const prefix of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']) {
  // G (J11, Song-Gedächtnis): nur 1 Album à 3 Songs pro Artist → 18 Songs, schnell ausgeschöpft
  const albumsPer = prefix === 'G' ? 1 : 3, tracksPer = prefix === 'G' ? 3 : 10;
  for (let a = 0; a < 6; a++) {
    const artist = `${prefix}${a}`;
    CATALOG[artist] = Array.from({ length: albumsPer }, (_, k) => {
      const id = `${artist}AL${k}`;
      return {
        album: { id, name: `Album ${k}`, album_type: 'album', release_date: prefix === 'H' && k === 0 ? '2026-11-01' : '2020-01-01', total_tracks: tracksPer, images: [] },
        tracks: Array.from({ length: tracksPer }, (_, j) => ({ id: `${id}T${j}`, name: `${artist} Song ${k}-${j}`, uri: `spotify:track:${id}T${j}`,
          duration_ms: 200000, track_number: j + 1, disc_number: 1, artists: [{ id: artist, name: `Artist ${artist}` }] })),
      };
    });
  }
}
const fake = {
  refresh: 'R1', valid: new Set(), n: 1, revoked: false,
  log: [],              // { t, method, path, auth }
  playlists: {},        // id → uris
  created: [],          // Namen neu angelegter Playlists
  covers: [], recent: [], recentQueries: [], names: {},
  delay: 0, rateLimitAt: -1, quotaAt: -1, rateLimitSecs: 2, albumReqs: 0, unauthorizeOnce: false, refreshes: [],
};
const FAKE_TOKEN_BODY = () => { const a = `SRV_ACCESS_${fake.n}`; fake.valid.add(a); return a; };

function readBody(q) { return new Promise(r => { let b = ''; q.on('data', c => b += c); q.on('end', () => r(b)); }); }
const fakeServer = http.createServer(async (q, r) => {
  const u = new URL(q.url, FAKE), p = u.pathname, body = await readBody(q);
  const bearer = (q.headers.authorization || '').replace('Bearer ', '');
  fake.log.push({ t: Date.now(), method: q.method, path: p + u.search, auth: bearer });
  const json = (d, s = 200, h = {}) => { r.writeHead(s, { 'Content-Type': 'application/json', ...h }); r.end(d === undefined ? '' : JSON.stringify(d)); };

  if (p === '/api/token') {
    const f = new URLSearchParams(body);
    if (f.get('grant_type') === 'authorization_code') {
      if (f.get('code') !== 'CODE_OK_1234567890' || !f.get('code_verifier')) return json({ error: 'invalid_grant' }, 400);
      return json({ access_token: FAKE_TOKEN_BODY(), refresh_token: fake.refresh, expires_in: 3600, scope: 'playlist-modify-private playlist-modify-public user-read-recently-played ugc-image-upload' });
    }
    if (f.get('grant_type') === 'refresh_token') {
      fake.refreshes.push(f.get('refresh_token'));
      if (fake.revoked || f.get('refresh_token') !== fake.refresh) return json({ error: 'invalid_grant', error_description: 'Refresh token revoked' }, 400);
      fake.n++; fake.refresh = `R${fake.n}`; // Rotation: altes Refresh-Token ist ab jetzt ungültig
      return json({ access_token: FAKE_TOKEN_BODY(), refresh_token: fake.refresh, expires_in: 3600 });
    }
    return json({ error: 'unsupported_grant_type' }, 400);
  }
  if (p === '/v1/me') {
    if (fake.meBlocked) return json({ error: { status: 429 } }, 429, { 'Retry-After': '3600' });
    if (bearer === USER_TOKEN || fake.valid.has(bearer)) return json({ id: 'kampfmade' });
    return json({ error: { status: 401 } }, 401);
  }
  // Alles Weitere nur mit gültigem Server-Token
  if (!fake.valid.has(bearer)) return json({ error: { status: 401, message: 'The access token expired' } }, 401);
  if (fake.unauthorizeOnce && p.startsWith('/v1/albums/')) { fake.unauthorizeOnce = false; fake.valid.delete(bearer); return json({ error: { status: 401 } }, 401); }

  let m;
  if ((m = p.match(/^\/v1\/artists\/(\w+)\/albums$/))) {
    const o = +u.searchParams.get('offset') || 0;
    return json({ items: (CATALOG[m[1]] || []).slice(o, o + 10).map(x => x.album) });
  }
  if ((m = p.match(/^\/v1\/albums\/(\w+)\/tracks$/))) {
    fake.albumReqs++;
    if (fake.albumReqs === fake.quotaAt) return json({ error: { status: 429, message: 'Too many requests', reason: 'QUOTA_EXCEEDED' } }, 429, { 'Retry-After': '2' });
    if (fake.albumReqs === fake.rateLimitAt) return json({ error: { status: 429 } }, 429, { 'Retry-After': String(fake.rateLimitSecs) });
    if (fake.delay) await sleep(fake.delay);
    const al = Object.values(CATALOG).flat().find(x => x.album.id === m[1]);
    return json({ items: al ? al.tracks : [] });
  }
  if (p === '/v1/me/playlists' && q.method === 'POST') {
    const id = `PLX${Object.keys(fake.playlists).length + 1}`;
    fake.playlists[id] = []; fake.created.push(JSON.parse(body).name); fake.names[id] = JSON.parse(body).name;
    return json({ id }, 201);
  }
  if ((m = p.match(/^\/v1\/playlists\/(\w+)\/items$/))) {
    if (!fake.playlists[m[1]]) return json({ error: { status: 404 } }, 404);
    const uris = JSON.parse(body).uris;
    fake.playlists[m[1]] = q.method === 'PUT' ? [...uris] : [...fake.playlists[m[1]], ...uris];
    return json({ snapshot_id: 's' });
  }
  if ((m = p.match(/^\/v1\/playlists\/(\w+)\/images$/)) && q.method === 'PUT') { fake.covers.push({ id: m[1], type: q.headers['content-type'], body }); return json(undefined, 202); }
  if (p === '/v1/me/player/recently-played') {
    fake.recentQueries.push(u.search);
    const after = +u.searchParams.get('after') || 0;
    return json({ items: fake.recent.filter(x => Date.parse(x.played_at) > after) });
  }
  if ((m = p.match(/^\/v1\/playlists\/(\w+)$/)) && q.method === 'PUT') { const b = JSON.parse(body || '{}'); if (b.name) fake.names[m[1]] = b.name; return json(undefined, 200); }
  if ((m = p.match(/^\/v1\/playlists\/(\w+)$/)) && q.method === 'GET') return fake.playlists[m[1]] ? json({ name: fake.names[m[1]] || 'Music Shuffle – ?' }) : json({ error: { status: 404 } }, 404);
  if (p === '/v1/me/library' && q.method === 'PUT') return json(undefined, 200);
  json({ error: { status: 404 } }, 404);
});

// ── Sync-Server ──────────────────────────────────────────────
let srv = null, srvLog = '';
function start(extraEnv = {}) {
  const env = { ...process.env, ...extraEnv, PORT: String(PORT), DATA_DIR: DIR, WEB_DIR: path.join(__dirname, '..'),
    DATA_FILE: F('lists.json'), STATS_FILE: F('stats.json'), CACHE_FILE: F('cache.json'), BLACKLIST_FILE: F('blacklist.json'),
    TRACKS_FILE: F('tracks.json'), HISTORY_FILE: F('track-history.json'),
    ALLOWED_USERS: 'kampfmade', ALLOWED_ORIGINS: 'https://shuffle.example', TEST_HOOKS: '1',
    SPOTIFY_ME_URL: `${FAKE}/v1/me`, SPOTIFY_API_URL: `${FAKE}/v1`, SPOTIFY_TOKEN_URL: `${FAKE}/api/token`, JOB_MIN_INTERVAL_MS: '0' };
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'sync-server', 'sync-server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  p.stdout.on('data', d => { srvLog += d; }); p.stderr.on('data', d => { srvLog += d; });
  return new Promise((res, rej) => {
    p.stdout.on('data', d => { if (String(d).includes('läuft auf Port')) res(p); });
    p.on('exit', c => rej(new Error('Server beendet: ' + c + '\n' + srvLog)));
    setTimeout(() => rej(new Error('Server-Start Timeout\n' + srvLog)), 8000);
  });
}
const stop = async () => { srv.kill('SIGTERM'); await new Promise(r => srv.on('exit', r)); };
const req = async (method, p, body, headers = auth) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text };
};
async function waitJob(pred, timeout = 30000) {
  const t0 = Date.now();
  for (;;) {
    const j = (await req('GET', '/api/playlist-job')).json?.job;
    if (pred(j)) return j;
    if (Date.now() - t0 > timeout) return j;
    await sleep(100);
  }
}
const list = (id, prefix, extra = {}) => ({ id, name: `Liste ${prefix}`, artists: Array.from({ length: 6 }, (_, i) => ({ id: `${prefix}${i}`, name: `Artist ${prefix}${i}`, images: [], genres: [] })),
  albums: [], genres: [], filters: { noRepeat: true, artistRepeatLimit: 3 }, ...extra });
const jobBody = (l, size) => ({ list: l, size, settings: { smartShuffle: true }, lock: {}, blacklist: [], lang: 'de', market: 'DE' });
const artistOf = uri => uri.replace('spotify:track:', '').slice(0, 2);
const repeats = uris => { let n = 0; uris.forEach((u, i) => { for (let k = 1; k <= 3 && i - k >= 0; k++) if (artistOf(uris[i - k]) === artistOf(u)) n++; }); return n; };

(async () => {
  await new Promise(r => fakeServer.listen(FAKE_PORT, '127.0.0.1', r));
  srv = await start();

  // J1 Server-Zugang: verbinden, Tokens bleiben auf dem Server, Datei nur für den Container-User lesbar
  {
    const before = await req('GET', '/api/spotify/grant');
    const noGrantJob = await req('POST', '/api/playlist-job', jobBody(list('x', 'A'), 10));
    const anon = await req('GET', '/api/spotify/grant', undefined, {});
    const bad = await req('POST', '/api/spotify/grant', { code: 'x' });
    const ok = await req('POST', '/api/spotify/grant', { code: 'CODE_OK_1234567890', codeVerifier: 'v'.repeat(64), clientId: 'abcdef0123456789abcd', redirectUri: 'https://shuffle.example/music-shuffle/' });
    const file = F('spotify-grant.json');
    const mode = fs.existsSync(file) ? (fs.statSync(file).mode & 0o777).toString(8) : '-';
    const stored = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    check('J1 Server verbinden: Code wird serverseitig eingetauscht, Antwort ohne Tokens, Datei 600, ohne Zugang kein Job',
      before.json?.connected === false && noGrantJob.status === 412 && anon.status === 401 && bad.status === 400
        && ok.status === 200 && ok.json?.connected && ok.json?.user === 'kampfmade' && !/R1|SRV_ACCESS/.test(ok.text) && mode === '600' && stored.refreshToken === 'R1',
      `vorher ${JSON.stringify(before.json)}, Job ohne Zugang ${noGrantJob.status}, anonym ${anon.status}, ungültig ${bad.status}, verbinden ${ok.status} ${ok.text}, Datei ${mode}`);
  }

  // J2 Job läuft komplett auf dem Server: 40 Songs, kein Song doppelt, Artist-Abstand, neue Playlist, playlistId in lists.json
  {
    await req('POST', '/api/lists', { lists: [list('lj1', 'A')] });
    const s = await req('POST', '/api/playlist-job', jobBody(list('lj1', 'A'), 40));
    const j = await waitJob(x => x && !['running', 'waiting', 'saving'].includes(x.status));
    const uris = fake.playlists[j?.playlistId] || [];
    const lists = (await req('GET', '/api/lists')).json.lists;
    const status = await req('GET', '/api/playlist-job');
    const usedServerToken = fake.log.filter(e => e.path.startsWith('/v1/albums/')).every(e => e.auth.startsWith('SRV_ACCESS_'));
    check('J2 Job auf dem Server: 40 Songs, keiner doppelt, Artist-Abstand, Playlist angelegt, playlistId in lists.json, Status ohne Interna',
      s.status === 202 && j?.status === 'done' && j.n === 40 && uris.length === 40 && new Set(uris).size === 40 && repeats(uris) === 0
        && fake.created[0] === 'Music Shuffle – Liste A' && lists.find(l => l.id === 'lj1')?.playlistId === j.playlistId
        && j.url === `https://open.spotify.com/playlist/${j.playlistId}` && !/"input"|"checkpoint"|"user"|SRV_ACCESS/.test(status.text) && usedServerToken,
      `Start ${s.status}, Status ${j?.status} ${j?.n}/${j?.size}, ${uris.length} Songs (${new Set(uris).size} eindeutig), Artist-Wiederholungen ${repeats(uris)}, angelegt: ${fake.created.join(', ')}, lists.json playlistId ${lists.find(l => l.id === 'lj1')?.playlistId}${j?.errorMessage ? ', Fehler ' + j.errorMessage : ''}`);
    await req('DELETE', '/api/playlist-job'); // als gesehen abhaken
  }

  // J3 429 mit Retry-After 2 s: Status „waiting" mit Uhrzeit, in der Zeit keine Anfrage, danach weiter bis fertig;
  //    zweiter Lauf derselben Liste überschreibt die Playlist (Details + Bibliothek), keine neue
  {
    fake.albumReqs = 0; fake.rateLimitAt = 3;
    const logStart = fake.log.length;
    const l = { ...list('lj1', 'B'), name: 'Liste A', playlistId: 'PLX1' };
    await req('POST', '/api/playlist-job', jobBody(l, 30));
    const waiting = await waitJob(x => x?.status === 'waiting' || x?.status === 'done', 15000);
    // Nur der Server-Zugang ist gesperrt: ein neuer Browser-Login wird normal bei Spotify geprüft
    fake.valid.add('USER_TOKEN_during_job_block_x');
    const loginWaiting = await req('GET', '/api/lists', undefined, { Authorization: 'Bearer USER_TOKEN_during_job_block_x' });
    const healthWaiting = (await req('GET', '/api/health', undefined, {})).json;
    const j = await waitJob(x => x && x.status === 'done', 30000);
    const jobLog = fake.log.slice(logStart);
    const albumIdx = jobLog.map((e, i) => (e.path.startsWith('/v1/albums/') ? i : -1)).filter(i => i >= 0);
    const t429 = jobLog[albumIdx[2]]?.t, next = jobLog.slice(albumIdx[2] + 1).find(e => e.path.startsWith('/v1/') && e.path !== '/v1/me');
    const gap = next ? next.t - t429 : -1;
    const after = jobLog.filter(e => e.method === 'PUT').map(e => e.method + ' ' + e.path.split('?')[0]);
    check('J3 Spotify-Sperre (429, Retry-After 2 s): Job wartet exakt („waiting" + Uhrzeit), Browser-Login geht dabei normal, danach fertig; zweiter Lauf überschreibt dieselbe Playlist',
      waiting?.status === 'waiting' && waiting.waitUntil > Date.now() - 5000 && loginWaiting.status === 200 && healthWaiting && !('spotifyBlockedUntil' in healthWaiting) && gap >= 1900 && j?.status === 'done' && j.playlistId === 'PLX1'
        && fake.created.length === 1 && fake.playlists.PLX1.length === 30 && after.includes('PUT /v1/playlists/PLX1') && after.some(x => x.startsWith('PUT /v1/me/library')),
      `Status beim 429: ${waiting?.status}, neuer Login währenddessen ${loginWaiting.status}, /api/health ${JSON.stringify(healthWaiting)}, wartet bis ${waiting?.waitUntil ? new Date(waiting.waitUntil).toISOString().slice(11, 19) : '-'}, nächste Anfrage nach ${gap} ms, Ende ${j?.status} → ${j?.playlistId}, angelegt ${fake.created.length}, danach: ${after.join(' | ')}`);
    fake.rateLimitAt = -1;
    await req('DELETE', '/api/playlist-job');
  }

  // J9 Kontingent aufgebraucht (429 + reason QUOTA_EXCEEDED, Retry-After 2 s): Job wartet mit Grund „quota",
  //    das Log nennt Songs und bisherige Anfragen, danach fertig; die Anfragen an Spotify werden gezählt
  {
    fake.albumReqs = 0; fake.quotaAt = 3;
    const logStart = srvLog.length;
    const l = { ...list('lj9', 'F'), name: 'Liste Q' }; // F: noch nicht im Cache
    await req('POST', '/api/playlist-job', jobBody(l, 20));
    const waiting = await waitJob(x => x?.status === 'waiting' || x?.status === 'done', 15000);
    const j = await waitJob(x => x && x.status === 'done', 30000);
    const log = srvLog.slice(logStart);
    const waitLine = (log.match(/\[Job\] Spotify-Kontingent aufgebraucht bei [^\n]*/) || [''])[0];
    const doneLine = (log.match(/\[Job\] Playlist „Liste Q" fertig[^\n]*/) || [''])[0];
    check('J9 Kontingent aufgebraucht (QUOTA_EXCEEDED): Job wartet mit Grund „quota", Log mit Songs + Anfragen, danach fertig, Anfragen gezählt',
      waiting?.status === 'waiting' && waiting.waitReason === 'quota' && /bei \d+\/20 Songs nach \d+ Anfragen/.test(waitLine)
        && j?.status === 'done' && j.requests > 0 && new RegExp(`\\(${j.requests} Anfragen an Spotify\\)`).test(doneLine),
      `Status ${waiting?.status}/${waiting?.waitReason}, „${waitLine}", „${doneLine}", requests ${j?.requests}`);
    fake.quotaAt = -1;
    await req('DELETE', '/api/playlist-job');
  }

  // J10 „Neue erstellen“ mit Nummer (v1.11.0): Liste ohne playlistId, playlistNo/Seq 2 → Playlist „… (2)“,
  //     Job-Status und lists.json tragen Playlist + Nummer
  {
    const l = { ...list('lj10', 'A'), name: 'Liste N', playlistNo: 2, playlistSeq: 2 };
    await req('POST', '/api/lists', { lists: [{ ...l, playlistNo: undefined, playlistSeq: undefined, playlistId: 'PLOLD' }] });
    const c0 = fake.created.length;
    await req('POST', '/api/playlist-job', jobBody(l, 10));
    const j = await waitJob(x => x && !['running', 'waiting', 'saving'].includes(x.status), 30000);
    const stored = JSON.parse(fs.readFileSync(F('lists.json'), 'utf8'));
    const sl = (Array.isArray(stored) ? stored : stored.lists || []).find(x => x.id === 'lj10');
    check('J10 Neue Playlist mit Nummer: „Music Shuffle – Liste N (2)“ angelegt, Status und lists.json mit Playlist + Nummer',
      j?.status === 'done' && j.created && fake.created.slice(c0).join() === 'Music Shuffle – Liste N (2)' && j.playlistNo === 2
        && sl?.playlistId === j.playlistId && sl.playlistId !== 'PLOLD' && sl.playlistNo === 2 && sl.playlistSeq === 2,
      `Status ${j?.status}, angelegt „${fake.created.slice(c0).join(', ')}", Job-Nummer ${j?.playlistNo}, lists.json ${JSON.stringify(sl && { playlistId: sl.playlistId, playlistNo: sl.playlistNo, playlistSeq: sl.playlistSeq })}`);
    await req('DELETE', '/api/playlist-job');
  }

  // J11 Song-Gedächtnis (v1.12.0): zweiter Durchgang bringt nur neue Songs; „erweitern“ hängt an (POST, kein PUT),
  //     ausgeschöpfte Künstler fallen raus (weniger Songs, Grund „Gedächtnis“); GET/DELETE /api/playlist-memory
  {
    const run = async (body) => {
      await req('POST', '/api/playlist-job', body);
      return waitJob(x => x && !['running', 'waiting', 'saving'].includes(x.status), 30000);
    };
    const l = { ...list('lm1', 'G'), name: 'Liste M' };
    const j1 = await run(jobBody(l, 8));
    const pid = j1?.playlistId;
    const p1 = [...(fake.playlists[pid] || [])];
    await req('DELETE', '/api/playlist-job');
    const j2 = await run(jobBody({ ...l, playlistId: pid }, 8));
    const p2 = [...(fake.playlists[pid] || [])];
    await req('DELETE', '/api/playlist-job');
    const memMid = (await req('GET', '/api/playlist-memory?listId=lm1')).json;
    const logStart = fake.log.length, srvStart = srvLog.length;
    const j3 = await run({ ...jobBody({ ...l, playlistId: pid }, 8), mode: 'append' });
    const p3 = [...(fake.playlists[pid] || [])];
    const itemCalls = fake.log.slice(logStart).filter(e => e.path.startsWith(`/v1/playlists/${pid}/items`)).map(e => e.method);
    const added = p3.slice(p2.length);
    await req('DELETE', '/api/playlist-job');
    const memEnd = (await req('GET', `/api/playlist-memory?listId=lm1&playlistId=${pid}`)).json;
    const reset = await req('DELETE', '/api/playlist-memory?listId=lm1');
    const memReset = (await req('GET', '/api/playlist-memory?listId=lm1')).json;
    const overlap12 = p2.filter(u => p1.includes(u)).length;
    const repeat3 = added.filter(u => p1.includes(u) || p2.includes(u)).length;
    const extLine = (srvLog.slice(srvStart).match(/\[Job\] Playlist „Liste M" erweitert[^\n]*/) || [''])[0];
    check('J11 Song-Gedächtnis: 2. Durchgang ohne Wiederholung, Erweitern hängt nur Neues an (POST), Ausgeschöpftes fällt raus, Gedächtnis zurücksetzbar',
      j1?.status === 'done' && p1.length === 8 && j2?.status === 'done' && p2.length === 8 && overlap12 === 0 && memMid?.songs === 16
        && j3?.status === 'done' && j3.mode === 'append' && j3.fewer && j3.excluded === 16 && added.length === 2 && repeat3 === 0 && p3.length === 10
        && itemCalls.length && !itemCalls.includes('PUT') && /erweitert: 2 Songs .*16 gemerkte Songs ausgelassen/.test(extLine)
        && memEnd?.songs === 18 && memEnd.playlistIds.length >= 10 && reset.status === 200 && memReset?.songs === 0,
      `1.: ${p1.length}, 2.: ${p2.length} (gleich wie 1.: ${overlap12}), Gedächtnis ${memMid?.songs}; Erweitern: ${j3?.status}/${j3?.mode}, +${added.length} (Wiederholungen ${repeat3}), Playlist ${p3.length}, weniger ${j3?.fewer}, ausgelassen ${j3?.excluded}, Aufrufe ${itemCalls.join('/')}, Log „${extLine}"; danach ${memEnd?.songs} Songs, Reset ${reset.status} → ${memReset?.songs}`);
  }

  // J13 „Neu von deinen Bands“ (v2.0.0): releasedAfter nimmt nur Alben ab dem Datum
  {
    await req('POST', '/api/playlist-job', { ...jobBody({ ...list('lh1', 'H'), name: 'Liste H' }, 20), releasedAfter: '2026-06-01' });
    const j = await waitJob(x => x && !['running', 'waiting', 'saving'].includes(x.status), 30000);
    const uris = fake.playlists[j?.playlistId] || [];
    const old = uris.filter(u => !/AL0T/.test(u));
    check('J13 Neu von deinen Bands: nur Songs aus Alben ab dem Stichtag',
      j?.status === 'done' && uris.length === 20 && old.length === 0,
      `Status ${j?.status}, ${uris.length} Songs, davon aus alten Alben ${old.length}${j?.errorMessage ? ', Fehler ' + j.errorMessage : ''}`);
    await req('DELETE', '/api/playlist-job');
  }

  // J14 Eigenes Cover + Unterwegs gehört + Rollierend (v2.0.0): Cover einmal pro Playlist (JPEG), gehörte Songs
  //     aus der Playlist kommen bei /api/remote-plays an; Rollierend tauscht zuerst die gehörten, dann die ältesten
  let rollList = null, rollPid = null;
  {
    const run = async (body) => { await req('POST', '/api/playlist-job', body); return waitJob(x => x && !['running', 'waiting', 'saving'].includes(x.status), 30000); };
    const COVER = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4]).toString('base64');
    rollList = { ...list('lr1', 'I'), name: 'Liste R' };
    await req('POST', '/api/lists', { lists: [rollList] });
    const j1 = await run({ ...jobBody(rollList, 20), cover: COVER });
    rollPid = j1?.playlistId;
    const p1 = [...(fake.playlists[rollPid] || [])];
    await req('DELETE', '/api/playlist-job');
    const grantSt = (await req('GET', '/api/spotify/grant')).json;
    // unterwegs gehört: 3 Songs aus der Playlist + 1 von woanders
    const now = Date.now();
    const item = (uri, k, ctx) => ({ played_at: new Date(now - (10 - k) * 60000).toISOString(), context: ctx,
      track: { id: uri.split(':').pop(), uri, name: 'x', duration_ms: 1000, artists: [{ id: 'I1', name: 'Artist I1' }] } });
    const plCtx = { type: 'playlist', uri: `spotify:playlist:${rollPid}` };
    fake.recent = [item(p1[5], 1, plCtx), item(p1[6], 2, plCtx), item(p1[7], 3, plCtx), item('spotify:track:ZZZZ', 4, { type: 'album', uri: 'spotify:album:X' })];
    const polled = (await req('POST', '/api/_test/poll')).json?.added;
    const polledAgain = (await req('POST', '/api/_test/poll')).json?.added;
    const plays = (await req('GET', '/api/remote-plays')).json?.plays || [];
    const maxTs = Math.max(...plays.map(x => x.ts));
    await req('DELETE', `/api/remote-plays?until=${maxTs}`);
    const playsAfter = (await req('GET', '/api/remote-plays')).json?.plays || [];
    // rollierend 5 austauschen
    const j2 = await run({ ...jobBody({ ...rollList, playlistId: rollPid }, 5), mode: 'roll', cover: COVER });
    const p2 = [...(fake.playlists[rollPid] || [])];
    await req('DELETE', '/api/playlist-job');
    const gone = p1.filter(u => !p2.includes(u));
    const expectGone = [p1[5], p1[6], p1[7], p1[0], p1[1]];
    const kept = p2.slice(0, 15), added = p2.slice(15);
    check('J14 Cover einmal (JPEG), Unterwegs gehört (nur aus der Playlist, kein Doppel, abhakbar), Rollierend: gehörte + älteste raus, Größe bleibt',
      j1?.status === 'done' && p1.length === 20 && !grantSt?.missingScopes?.length
        && fake.covers.length === 1 && fake.covers[0].id === rollPid && fake.covers[0].type === 'image/jpeg' && fake.covers[0].body === COVER
        && polled === 3 && polledAgain === 0 && plays.length === 3 && plays.every(x => x.playlistId === rollPid && x.artistId === 'I1') && playsAfter.length === 0
        && j2?.status === 'done' && j2.mode === 'roll' && j2.rolled === 5 && p2.length === 20
        && gone.length === 5 && expectGone.every(u => gone.includes(u)) && kept.join() === p1.filter(u => !expectGone.includes(u)).join() && added.every(u => !p1.includes(u)),
      `1.: ${j1?.status} ${p1.length} Songs, fehlende Rechte ${JSON.stringify(grantSt?.missingScopes)}, Cover ${fake.covers.length}× (${fake.covers[0]?.type}); unterwegs ${polled}/${polledAgain}, gemeldet ${plays.length}, nach Abhaken ${playsAfter.length}; `
        + `rollierend ${j2?.status}/${j2?.mode} raus ${j2?.rolled}, Größe ${p2.length}, weg ${gone.length} (erwartet dabei ${expectGone.filter(u => gone.includes(u)).length}/5), neue neu ${added.every(u => !p1.includes(u))}${j2?.errorMessage ? ', Fehler ' + j2.errorMessage : ''}`);
  }

  // J15 Wochenmix (v2.0.0): PUT speichert (ohne Cover/Einstellungen in der Antwort), vor dem Termin passiert
  //     nichts, danach startet der Job „scheduled" mit der gespeicherten Option; nächster Lauf + 7 Tage; DELETE
  {
    const put = await req('PUT', '/api/playlist-schedule', { listId: 'lr1', weekday: 1, hour: 3, tz: 'Europe/Berlin', mode: 'roll', size: 25, recent: 0,
      settings: { smartShuffle: true }, cover: 'AAAA', lang: 'de', market: 'DE' });
    const bad = await req('PUT', '/api/playlist-schedule', { weekday: 1 });
    const sch = put.json?.schedule;
    const listed = (await req('GET', '/api/playlist-schedule')).json?.schedules || [];
    const berlin = sch ? new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).format(new Date(sch.nextRun)) : '';
    const early = (await req('POST', `/api/_test/tick?now=${sch.nextRun - 1000}`)).json?.job;
    const before = [...(fake.playlists[rollPid] || [])];
    await req('POST', `/api/_test/tick?now=${sch.nextRun + 1000}`);
    const j = await waitJob(x => x && !['running', 'waiting', 'saving'].includes(x.status), 30000);
    const after = [...(fake.playlists[rollPid] || [])];
    const sch2 = ((await req('GET', '/api/playlist-schedule')).json?.schedules || [])[0];
    await req('DELETE', '/api/playlist-job');
    const del = await req('DELETE', '/api/playlist-schedule?listId=lr1');
    const left = (await req('GET', '/api/playlist-schedule')).json?.schedules || [];
    const days = sch2 && sch ? Math.round((sch2.nextRun - sch.nextRun) / 86400000) : -1;
    check('J15 Wochenmix: gespeichert (Mo 03 Uhr Berlin), vorher kein Job, danach „scheduled" rollierend, nächster Lauf +7 Tage, löschbar',
      put.status === 200 && bad.status === 400 && listed.length === 1 && !('cover' in listed[0]) && !('settings' in listed[0]) && /^Mo/.test(berlin) && /03/.test(berlin)
        && early === null && j?.status === 'done' && j.scheduled === true && j.mode === 'roll' && j.rolled === 20 && after.length === 25 && after.every(u => !before.includes(u))
        && days === 7 && del.status === 200 && left.length === 0,
      `PUT ${put.status}, ungültig ${bad.status}, gelistet ${listed.length} (${Object.keys(listed[0] || {}).join(',')}), Termin ${berlin}; vorher Job ${JSON.stringify(early)}; danach ${j?.status}, scheduled ${j?.scheduled}, ${j?.mode}, raus ${j?.rolled}, Größe ${after.length}; nächster Lauf +${days} Tage; DELETE ${del.status} → ${left.length}${j?.errorMessage ? ', Fehler ' + j.errorMessage : ''}`);
  }

  // J16 In Spotify umbenannt (v2.0.1): Playlist bleibt unverändert, neue wird angelegt und verknüpft —
  //     auch beim Rollieren und im Wochenmix; nicht umbenannt → wie bisher dieselbe Playlist
  {
    const run = async (body) => { await req('POST', '/api/playlist-job', body); return waitJob(x => x && !['running', 'waiting', 'saving'].includes(x.status), 30000); };
    const l = { ...rollList, playlistId: rollPid };
    const same = await run(jobBody(l, 20));
    await req('DELETE', '/api/playlist-job');
    fake.names[rollPid] = 'Meine Lieblinge';
    const old = [...fake.playlists[rollPid]];
    const createdBefore = fake.created.length;
    const j = await run({ ...jobBody(l, 25), mode: 'roll' });
    await req('DELETE', '/api/playlist-job');
    const lists = (await req('GET', '/api/lists')).json.lists;
    const untouched = fake.playlists[rollPid].join() === old.join() && fake.names[rollPid] === 'Meine Lieblinge';
    check('J16 Umbenannt: alte Playlist unverändert, neue angelegt (250 statt 25 bei Rollierend) und in lists.json verknüpft, Hinweis im Status',
      same?.status === 'done' && same.playlistId === rollPid && !same.renamedFrom
        && j?.status === 'done' && j.playlistId !== rollPid && j.created && j.renamedFrom === 'Meine Lieblinge' && j.mode === 'replace' && j.size === 250
        && fake.created.length === createdBefore + 1 && untouched && lists.find(x => x.id === 'lr1')?.playlistId === j.playlistId,
      `nicht umbenannt → ${same?.playlistId === rollPid ? 'dieselbe' : same?.playlistId}; umbenannt → ${j?.status} ${j?.playlistId} (neu ${j?.created}), Hinweis „${j?.renamedFrom}", ${j?.mode}/${j?.size}, alte unverändert ${untouched}, lists.json ${lists.find(x => x.id === 'lr1')?.playlistId}${j?.errorMessage ? ', Fehler ' + j.errorMessage : ''}`);
  }

  // J4 Token-Rotation: Spotify lehnt das Access-Token ab (401) → Server erneuert, speichert das NEUE
  //    Refresh-Token (das alte ist danach ungültig), Job läuft weiter
  {
    const before = JSON.parse(fs.readFileSync(F('spotify-grant.json'), 'utf8')).refreshToken;
    fake.unauthorizeOnce = true; fake.refreshes = [];
    await req('POST', '/api/playlist-job', jobBody(list('lj4', 'C'), 20));
    const j = await waitJob(x => x && !['running', 'waiting', 'saving'].includes(x.status));
    const after = JSON.parse(fs.readFileSync(F('spotify-grant.json'), 'utf8')).refreshToken;
    check('J4 Token-Rotation: nach 401 genau eine Erneuerung, neues Refresh-Token gespeichert, Job fertig',
      j?.status === 'done' && fake.refreshes.length === 1 && fake.refreshes[0] === before && after === fake.refresh && after !== before,
      `Status ${j?.status}, Erneuerungen mit ${fake.refreshes.join(',')}, gespeichert vorher ${before} → nachher ${after} (Spotify aktuell ${fake.refresh})`);
    await req('DELETE', '/api/playlist-job');
  }

  // J5 Neustart mitten im Job (z.B. NAS-Update): Zwischenstand liegt in data/, Job macht an derselben Stelle weiter
  {
    fake.delay = 400;
    const createdBefore = fake.created.length;
    await req('POST', '/api/playlist-job', jobBody(list('lj5', 'D'), 50));
    await waitJob(x => x && x.n >= 6, 30000);
    await stop(); // SIGTERM: Server sichert den letzten Zwischenstand
    const saved = JSON.parse(fs.readFileSync(F('playlist-job.json'), 'utf8'));
    const firstUris = (saved.checkpoint?.tracks || []).map(t => t.uri);
    srvLog = '';
    srv = await start();
    fake.delay = 0;
    const j = await waitJob(x => x && !['running', 'waiting', 'saving'].includes(x.status), 40000);
    const uris = fake.playlists[j?.playlistId] || [];
    const continued = firstUris.length >= 6 && firstUris.every((u, i) => uris[i] === u);
    check('J5 Neustart während des Jobs: Zwischenstand gesichert, Fortsetzung an derselben Stelle, keine zweite Playlist',
      saved.status !== 'done' && firstUris.length >= 6 && j?.status === 'done' && uris.length === 50 && new Set(uris).size === 50 && continued
        && fake.created.length === createdBefore + 1 && /Setze Playlist/.test(srvLog),
      `gesichert: ${saved.status} mit ${firstUris.length} Songs; nach Neustart: ${j?.status} ${uris.length} Songs (${new Set(uris).size} eindeutig), Anfang übernommen ${continued}, neue Playlists ${fake.created.length - createdBefore}`);
    await req('DELETE', '/api/playlist-job');
  }

  // J6 Abbrechen: Job steht sofort auf „cancelled", es wird keine Playlist geschrieben; zweites DELETE räumt auf
  {
    fake.delay = 300;
    const createdBefore = fake.created.length, writesBefore = fake.log.filter(e => e.path.startsWith('/v1/playlists') || e.path === '/v1/me/playlists').length;
    await req('POST', '/api/playlist-job', jobBody(list('lj6', 'E'), 40));
    await waitJob(x => x && x.n >= 2, 15000);
    const c = await req('DELETE', '/api/playlist-job');
    await sleep(1500);
    const writes = fake.log.filter(e => e.path.startsWith('/v1/playlists') || e.path === '/v1/me/playlists').length - writesBefore;
    const still = (await req('GET', '/api/playlist-job')).json.job;
    const cleared = await req('DELETE', '/api/playlist-job');
    check('J6 Abbrechen: sofort „cancelled", keine Playlist geschrieben, danach aufgeräumt',
      c.json?.job?.status === 'cancelled' && still?.status === 'cancelled' && writes === 0 && fake.created.length === createdBefore && cleared.json?.job === null,
      `nach DELETE ${c.json?.job?.status}, 1,5 s später ${still?.status}, Playlist-Schreibzugriffe ${writes}, danach ${JSON.stringify(cleared.json)}`);
    fake.delay = 0;
  }

  // J7 Zugang ungültig (in Spotify entzogen / nach 6 Monaten abgelaufen): Job endet mit GRANT_INVALID,
  //    Status meldet „neu verbinden"; Trennen löscht die Datei
  {
    fake.revoked = true; fake.valid.clear(); // Zugang in Spotify entzogen: Tokens ungültig, Refresh → invalid_grant
    await req('POST', '/api/playlist-job', jobBody(list('lj7', 'A', { name: 'Liste Z' }), 10));
    const j = await waitJob(x => x && !['running', 'waiting', 'saving'].includes(x.status), 20000);
    const g = await req('GET', '/api/spotify/grant');
    const del = await req('DELETE', '/api/spotify/grant');
    check('J7 Zugang entzogen: Job endet mit GRANT_INVALID, Status „invalid", Trennen löscht die Datei',
      j?.status === 'error' && j.error === 'GRANT_INVALID' && g.json?.connected === false && g.json?.invalid === true
        && del.json?.connected === false && !fs.existsSync(F('spotify-grant.json')),
      `Job ${j?.status}/${j?.error} (${j?.errorMessage}), Zugang ${JSON.stringify(g.json)}, nach Trennen ${JSON.stringify(del.json)}, Datei ${fs.existsSync(F('spotify-grant.json'))}`);
  }

  // J8 Login-Prüfung, während Spotify /v1/me sperrt (429): in den letzten 2 h bestätigte Logins gelten weiter
  //    (höchstens 1 Nachfrage/min), neue Tokens 503 — aber keine Sperre für alle: antwortet /v1/me wieder, geht's sofort
  {
    await stop();
    srv = await start({ AUTH_TTL_MS: '800' });
    const meCalls = () => fake.log.filter(e => e.path === '/v1/me').length;
    const before = await req('GET', '/api/lists');              // USER_TOKEN wird bestätigt
    await new Promise(r => setTimeout(r, 1000));               // Merkzeit abgelaufen
    fake.meBlocked = true;
    const m0 = meCalls();
    const known1 = await req('GET', '/api/lists');              // fragt Spotify → 429 → gilt weiter
    const known2 = await req('GET', '/api/lists');              // ohne erneute Nachfrage
    const asked = meCalls() - m0;
    fake.valid.add('USER_TOKEN_fresh_xxxxxxxxxxxxx');
    const fresh = { Authorization: 'Bearer USER_TOKEN_fresh_xxxxxxxxxxxxx' };
    const freshBlocked = await req('GET', '/api/lists', undefined, fresh);
    const health = (await req('GET', '/api/health', undefined, {})).json;
    fake.meBlocked = false;
    const freshAfter = await req('GET', '/api/lists', undefined, fresh);
    check('J8 /v1/me gesperrt (429): bestätigter Login gilt weiter (1 Nachfrage), neuer Login 503, danach sofort wieder OK, keine Sperre in /api/health',
      before.status === 200 && known1.status === 200 && known2.status === 200 && asked === 1 && freshBlocked.status === 503
        && health && !('spotifyBlockedUntil' in health) && freshAfter.status === 200,
      `vorher ${before.status}, bekannter Login ${known1.status}/${known2.status} (${asked}× gefragt), neuer Login ${freshBlocked.status} → nach der Sperre ${freshAfter.status}, /api/health ${JSON.stringify(health)}`);
  }

  // J12 „Spotify trennen“ (v2.0.0): DELETE /api/user-data löscht Listen, Statistik, Blacklist, Verlauf,
  //     Song-Gedächtnis, Job und den Server-Zugang
  {
    await req('POST', '/api/lists', { lists: [list('lx1', 'A')] });
    await req('POST', '/api/playlist-memory', { listId: 'lx1', playlistId: 'PLX1', tracks: ['T1'], ids: ['T1'] });
    const del = await req('DELETE', '/api/user-data');
    const lists = (await req('GET', '/api/lists')).json;
    const stats = (await req('GET', '/api/stats')).json;
    const mem = (await req('GET', '/api/playlist-memory?listId=lx1')).json;
    const grantSt = (await req('GET', '/api/spotify/grant')).json;
    const job = (await req('GET', '/api/playlist-job')).json;
    check('J12 Spotify trennen: alle Nutzerdaten und der Server-Zugang gelöscht',
      del.status === 200 && Array.isArray(lists?.lists) && lists.lists.length === 0 && (stats?.plays || []).length === 0 && mem?.songs === 0
        && grantSt?.connected === false && !fs.existsSync(F('spotify-grant.json')) && job?.job === null,
      `DELETE ${del.status}, Listen ${lists?.lists?.length}, Plays ${(stats?.plays || []).length}, Gedächtnis ${mem?.songs}, Zugang ${JSON.stringify(grantSt)}, Job ${JSON.stringify(job?.job)}`);
  }

  await stop();
  fakeServer.close();
  fs.rmSync(DIR, { recursive: true, force: true });
  process.exit(report('Playlist auf dem Server') ? 1 : 0);
})().catch(async err => {
  console.error('TESTFEHLER:', err, '\n--- Server-Log ---\n' + srvLog);
  try { srv?.kill('SIGTERM'); } catch {}
  fakeServer.close();
  process.exit(1);
});
