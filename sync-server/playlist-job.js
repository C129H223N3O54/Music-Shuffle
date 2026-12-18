/**
 * Music Shuffle — Playlist für unterwegs auf dem Server (v1.9.0)
 *
 * Führt die Playlist-Erzeugung der App unverändert aus: i18n.js, spotify-api.js,
 * js/core.js, js/shuffle.js und js/playlist.js laufen in einer vm-Sandbox — dieselbe
 * Auswahl (Smart Shuffle/Round Robin, Song-Sperre, Artist-Abstand, Filter, Blacklist)
 * wie im Browser, kein doppelter Code. Seit v2.1.5 enthalten core/shuffle/playlist nur Logik
 * (Oberfläche in js/queue.js, js/playlist-ui.js, js/ui.js) — die Sandbox braucht kein document mehr;
 * tests/lint.test.js (LINT-SERVER) hält das so. Seit v2.2.0 sind es ES-Module; lib/esm-script.js macht
 * daraus vor dem Laden gemeinsame Skripte (import-Zeilen raus, „export" weg). Unterschiede zum Browser:
 *
 *  - fetch ist ersetzt: Spotify-Anfragen gehen echt raus, Node kann dabei Retry-After
 *    lesen (der Browser nicht, Spotify gibt den Header per CORS nicht frei). Sperren
 *    werden deshalb exakt abgewartet, egal wie lang (LONG_BLOCK = ∞), Grundtempo
 *    1 Anfrage / 1,5 s. Album-/Track-Cache gehen direkt in den Cache des Servers.
 *  - Token kommt aus dem eigenen Server-Zugang (spotify-grant.js), nie aus dem Browser.
 *  - Fortschritt + Zwischenstand liegen in data/playlist-job.json. Nach einem Neustart
 *    (z.B. NAS-Update) geht es an derselben Stelle weiter.
 *  - Es läuft immer nur ein Job.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

const APP_API   = 'https://api.spotify.com/v1';
const APP_TOKEN = 'https://accounts.spotify.com/api/token';
const INTERNAL  = 'http://music-shuffle.internal';
const ACTIVE    = new Set(['running', 'waiting', 'saving']);
const SCRIPTS   = ['i18n.js', 'spotify-api.js', 'js/core.js', 'js/shuffle.js', 'js/playlist.js'];
const MAX_SIZE  = 500;
const { isPlainObject, isSpotifyId: isId, isListId, inputError: jobError } = require('./lib/validate');
const { writeAtomic } = require('./lib/json-file');
const { esmToScript } = require('./lib/esm-script');

// Eingaben der App prüfen — die Liste selbst prüft später normalizeList() in der Sandbox
const posInt = n => (Number.isInteger(n) && n > 1 && n <= 9999 ? n : null);

function validateInput(b) {
  if (!isPlainObject(b) || !isPlainObject(b.list) || !isListId(b.list.id) || typeof b.list.name !== 'string' || b.list.name.length > 500) {
    throw jobError('BAD_INPUT', 'Liste fehlt oder ist ungültig');
  }
  const size = Number.isInteger(b.size) ? Math.min(Math.max(b.size, 1), MAX_SIZE) : 250;
  const s = isPlainObject(b.settings) ? b.settings : {};
  const settings = {
    smartShuffle: s.smartShuffle !== false, roundRobin: s.roundRobin === true,
    autoSkip: s.autoSkip === true, autoSkipMin: Math.min(Math.max(Number(s.autoSkipMin) || 60, 0), 600),
  };
  const lock = {};
  if (isPlainObject(b.lock)) {
    for (const [k, v] of Object.entries(b.lock).slice(0, 5000)) if (isId(k) && Array.isArray(v)) lock[k] = v.filter(isId).slice(0, 5000);
  }
  const blacklist = Array.isArray(b.blacklist) ? b.blacklist.filter(isId).slice(0, 20000) : [];
  const lang = b.lang === 'en' ? 'en' : 'de';
  const market = typeof b.market === 'string' && /^[A-Z]{2}$/.test(b.market) ? b.market : 'DE';
  // append (v1.12.0): an die verknüpfte Playlist anhängen statt sie zu überschreiben
  // append (v1.12.0): anhängen; roll (v2.0.0): älteste/gehörte raus, size neue rein — beides braucht die verknüpfte Playlist
  const mode = ['append', 'roll'].includes(b.mode) && isId(b.list.playlistId) ? b.mode : 'replace';
  // eigenes Cover (v2.0.0): JPEG als Base64 (Spotify: max. 256 KB)
  const cover = typeof b.cover === 'string' && b.cover.length <= 350000 && /^[A-Za-z0-9+/=]+$/.test(b.cover) ? b.cover : null;
  // Nur Neuerscheinungen ab Datum (v2.0.0)
  const releasedAfter = typeof b.releasedAfter === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.releasedAfter) ? b.releasedAfter : null;
  return { list: b.list, size, settings, lock, blacklist, lang, market, mode, releasedAfter, cover };
}



function createPlaylistJobs({ file, webDir, grant, albumCache, trackCache, apiBase = APP_API,
                              minIntervalMs = 4000, setListPlaylistId = null, memory = null, log = console }) {
  // Quelltexte einmal laden; spotify-api.js mit Server-Tempo
  const patches = [
    ['const MIN_INTERVAL = 1000;', `const MIN_INTERVAL = ${Math.max(0, minIntervalMs)};`],
    ['const MAX_INTERVAL = 4000;', `const MAX_INTERVAL = ${Math.max(8000, minIntervalMs * 4)};`],
    ['const LONG_BLOCK   = 60000;', 'const LONG_BLOCK   = Infinity;'],
  ];
  let scripts = null;
  function loadScripts() {
    if (scripts) return scripts;
    scripts = SCRIPTS.map(f => {
      // ES-Module (v2.2.0) → gemeinsame Skripte im Sandbox-Kontext
      let src = esmToScript(fs.readFileSync(path.join(webDir, f), 'utf8'), f);
      if (f === 'spotify-api.js') {
        for (const [a, b] of patches) {
          if (!src.includes(a)) throw new Error(`spotify-api.js: „${a}" nicht gefunden — Server-Tempo nicht gesetzt`);
          src = src.replace(a, b);
        }
      }
      return new vm.Script(src, { filename: f });
    });
    return scripts;
  }

  let job = null;
  try { if (fs.existsSync(file)) job = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (err) { log.error('[Job] playlist-job.json unlesbar:', err.message); }
  let runtime = null, persistTimer = null;

  function persistNow() {
    clearTimeout(persistTimer); persistTimer = null;
    try {
      if (!job) { try { fs.unlinkSync(file); } catch {} return; }
      writeAtomic(file, job);
    } catch (err) { log.error('[Job] Speichern fehlgeschlagen:', err.message); }
  }
  function persistSoon() { if (!persistTimer) persistTimer = setTimeout(persistNow, 5000); }

  function status() {
    if (!job) return { job: null };
    const { input, checkpoint, user, ...pub } = job;
    return { job: pub };
  }
  const active = () => !!job && ACTIVE.has(job.status);

  // ── Sandbox mit der App-Logik ────────────────────────────
  function createSandbox(j, token, signal) {
    const mem = new Map();
    const ls = {
      getItem: k => (mem.has(k) ? mem.get(k) : null),
      setItem: (k, v) => mem.set(k, String(v)),
      removeItem: k => mem.delete(k),
      clear: () => mem.clear(),
    };
    ls.setItem('as_lang', j.input.lang);
    ls.setItem('as_market', j.input.market);
    // VM-seitig gilt das Token bis kurz vor Ablauf; danach fragt die Sandbox über
    // fetch(TOKEN_URL) nach — das beantwortet der Server-Zugang (siehe vmFetch).
    ls.setItem('spotify_auth', JSON.stringify({ accessToken: token.token, tokenExpiry: token.expiresAt - 60000, refreshToken: 'server' }));

    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

    function internal(url, opts = {}) {
      const p = new URL(url).pathname, method = String(opts.method || 'GET').toUpperCase();
      let body = {};
      try { body = opts.body ? JSON.parse(opts.body) : {}; } catch {}
      if (p === '/api/cache') {
        if (method === 'GET') return json(albumCache.data);
        if (isId(body.artistId) && Array.isArray(body.albums) && body.albums.length) albumCache.set(body.artistId, body.albums, body.ts);
        return json({ success: true });
      }
      if (p === '/api/tracks') {
        if (method === 'GET') return json(trackCache.data);
        if (isId(body.albumId) && Array.isArray(body.tracks) && body.tracks.length) trackCache.set(body.albumId, body.tracks, body.ts);
        return json({ success: true });
      }
      return json({ error: 'Not found' }, 404);
    }

    async function vmFetch(input, opts = {}) {
      let url = String(input);
      // Abgebrochen: auch eine Anfrage, die noch auf das Ende einer Spotify-Sperre gewartet hat, geht nicht mehr raus
      if (signal.aborted) throw new TypeError('Job abgebrochen');
      if (url.startsWith(INTERNAL)) return internal(url, opts);
      if (url === APP_TOKEN) {
        // Die Sandbox will ein neues Token → Server-Zugang erneuert (inkl. neuem Refresh-Token)
        try {
          const t = await grant.refresh();
          return json({ access_token: t.token, token_type: 'Bearer', expires_in: Math.max(60, Math.round((t.expiresAt - Date.now()) / 1000)) });
        } catch (err) {
          if (err.code === 'GRANT_INVALID' || err.code === 'NO_GRANT') return json({ error: 'invalid_grant' }, 400);
          throw new TypeError(`Token-Erneuerung fehlgeschlagen: ${err.message}`); // vorübergehend → später erneut
        }
      }
      if (url.startsWith(APP_API)) url = apiBase + url.slice(APP_API.length);
      else throw new TypeError(`Unerwartete Adresse aus der Sandbox: ${url}`);
      const reqSignal = opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000);
      j.requests = (j.requests || 0) + 1; // Verbrauch fürs Kontingent (Log + Status)
      return fetch(url, { ...opts, signal: reqSignal });
    }

    const quiet = () => {};
    const ctx = {
      console: { log: quiet, info: quiet, debug: quiet, warn: (...a) => log.warn('[Job]', ...a), error: (...a) => log.error('[Job]', ...a) },
      localStorage: ls, sessionStorage: ls,
      navigator: { language: j.input.lang },
      location: { href: INTERNAL + '/', search: '', pathname: '/' },
      history: { replaceState: quiet },
      setTimeout, clearTimeout, setInterval, clearInterval,
      AbortController, AbortSignal, URL, URLSearchParams, TextEncoder, TextDecoder, Response, Headers,
      crypto: globalThis.crypto, btoa, atob,
      fetch: vmFetch,
      // sync.js wird nicht geladen — LS.save() plant sonst Sync.save()
      Sync: { save: quiet, saveStats: quiet, saveBlacklist: quiet, saveTrackHistory: quiet },
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    for (const s of loadScripts()) s.runInContext(ctx);
    vm.runInContext(`
      SpotifyAPI.init('server', '${INTERNAL}/');
      SpotifyAPI.setServerCacheUrl('${INTERNAL}');
      this.__setup = function (json) {
        const inp = JSON.parse(json);
        const list = normalizeList(inp.list);
        if (!list) return null;
        State.lists = [list];
        State.activeListId = list.id;
        State.smartShuffle = inp.settings.smartShuffle;
        State.roundRobin = inp.settings.roundRobin;
        State.autoSkip = inp.settings.autoSkip;
        State.autoSkipMin = inp.settings.autoSkipMin;
        State.onlyNew = false;
        State.blacklist = inp.blacklist.map(id => ({ id }));
        State.blacklistEnabled = true;
        State.artistTrackHistory = inp.lock;
        return list;
      };
      this.__build = function (list, size, resumeJson, signal, onProgress, onCheckpoint, optsJson) {
        const o = optsJson ? JSON.parse(optsJson) : {};
        return buildListPlaylistTracks(list, { size, signal, onProgress, onCheckpoint, patient: true,
          resume: resumeJson ? JSON.parse(resumeJson) : null, exclude: o.exclude || null, releasedAfter: o.releasedAfter || null });
      };
      this.__save = (list, uris, append) => saveListPlaylist(list, uris, { append, renameChecked: true });
      this.__renamed = list => linkedPlaylistRenamed(list);
      this.__api = SpotifyAPI;
      // Neue Playlist sofort im Job vermerken (saveListPlaylist ruft LS.save() direkt nach
      // dem Anlegen) — sonst würde ein Neustart während des Befüllens eine zweite anlegen
      LS.save = () => __onListSaved();
    `, ctx);
    return ctx;
  }

  // ── Ablauf ───────────────────────────────────────────────
  // Token holen; bei vorübergehenden Fehlern (z.B. NAS startet gerade, Netz noch weg)
  // bis zu 30 min geduldig bleiben — nur ein ungültiger Zugang bricht sofort ab
  async function tokenWithPatience(signal) {
    for (let i = 0; ; i++) {
      try { return await grant.accessToken(); }
      catch (err) {
        if (err.code === 'GRANT_INVALID' || err.code === 'NO_GRANT' || i >= 30 || signal.aborted) throw err;
        log.warn(`[Job] Spotify-Token nicht erreichbar (${err.message}) — neuer Versuch in 60 s`);
        await new Promise(r => { const t = setTimeout(r, 60000); signal.addEventListener('abort', () => { clearTimeout(t); r(); }, { once: true }); });
      }
    }
  }

  async function run() {
    const j = job;
    const abort = new AbortController();
    runtime = { abort, job: j };
    let ticker = null;
    try {
      const token = await tokenWithPatience(abort.signal);
      const sb = createSandbox(j, token, abort.signal);
      const list = sb.__setup(JSON.stringify(j.input));
      if (!list) throw jobError('BAD_INPUT', 'Liste ist ungültig');
      // Eigene Sperre (Neustart mitten im Warten, z.B. NAS-Update) übernehmen — nicht erst nachfragen.
      // Gilt nur für den Server-Zugang: Spotify sperrt pro Freigabe, der Browser läuft weiter.
      if (j.waitUntil > Date.now()) sb.__api.adoptRateLimit(j.waitUntil);
      sb.__onListSaved = () => {
        if (list.playlistId && j.input && j.input.list.playlistId !== list.playlistId) {
          j.input.list.playlistId = list.playlistId;
          j.playlistId = list.playlistId;
          persistNow();
        }
      };

      // Status für die App: läuft / wartet auf Spotify (mit Uhrzeit) / speichert
      ticker = setInterval(() => {
        if (job !== j || !ACTIVE.has(j.status)) return;
        const wait = sb.__api.rateLimitedFor();
        const waitUntil = wait > 0 ? Date.now() + wait : null;
        const waitReason = waitUntil ? (sb.__api.quotaBlocked() ? 'quota' : 'rate') : null;
        const st = j.status === 'saving' ? 'saving' : waitUntil ? 'waiting' : 'running';
        if (st !== j.status || waitReason !== (j.waitReason || null) || Math.abs((waitUntil || 0) - (j.waitUntil || 0)) > 5000) {
          if (st === 'waiting' && (j.status !== 'waiting' || waitReason !== j.waitReason)) {
            log.warn(`[Job] ${waitReason === 'quota' ? 'Spotify-Kontingent aufgebraucht' : 'Spotify bremst (Rate-Limit)'} bei ${j.n}/${j.size} Songs nach ${j.requests || 0} Anfragen — wartet bis ${new Date(waitUntil).toLocaleString('de-DE')}`);
          }
          j.status = st; j.waitUntil = waitUntil; j.waitReason = waitReason; j.updatedAt = Date.now();
          persistSoon();
        }
      }, 1000);

      await sb.__api.loadServerCache();
      await sb.__api.loadServerTrackCache();

      // In Spotify umbenannt (v2.0.1, auch beim Wochenmix): Playlist bleibt unverändert, neue anlegen
      if (list.playlistId && !j.checkpoint) {
        const renamed = await sb.__renamed(list);
        if (renamed) {
          log.log(`[Job] Playlist ${list.playlistId} in Spotify umbenannt („${renamed}") — bleibt unverändert, lege neue an`);
          delete list.playlistId; delete j.input.list.playlistId;
          j.playlistId = null; j.renamedFrom = renamed.slice(0, 200);
          if (j.mode === 'roll') j.size = Math.max(j.size, 250); // neue Playlist: voll befüllen statt 25–100 tauschen
          j.mode = 'replace';
          persistNow();
        }
      }

      // Song-Gedächtnis: Songs aus früheren Playlists der Liste (+ beim Erweitern alles, was schon
      // in dieser Playlist steht) kommen nicht wieder (v1.12.0)
      const append = j.mode === 'append', roll = j.mode === 'roll';
      const mem = memory ? memory.get(j.listId, append || roll ? j.playlistId : null) : { ids: [], playlistIds: [], order: [], played: [] };
      const exclude = [...new Set([...mem.ids, ...mem.playlistIds])];
      j.excluded = mem.songs || 0;
      // Rollierend (v2.0.0): Die Playlist behält ihre Größe — zuerst fliegen unterwegs gehörte Songs
      // raus, dann die ältesten; dafür kommen gleich viele neue dazu. Ohne bekannte Reihenfolge
      // (Playlist älter als v2.0.0) wird einfach angehängt.
      let keep = null;
      if (roll && mem.order.length) {
        const played = new Set(mem.played), out = new Set(), idOf = u => u.split(':').pop();
        for (const u of mem.order) if (out.size < j.size && played.has(idOf(u))) out.add(u);
        for (const u of mem.order) if (out.size < j.size) out.add(u);
        keep = mem.order.filter(u => !out.has(u));
      }

      const tracks = await sb.__build(list, j.size, j.checkpoint ? JSON.stringify(j.checkpoint) : null, abort.signal,
        n => { j.n = n; j.updatedAt = Date.now(); persistSoon(); },
        cp => { j.checkpoint = cp; persistSoon(); }, JSON.stringify({ exclude, releasedAfter: j.input?.releasedAfter || null }));
      if (abort.signal.aborted) throw jobError('ABORTED');
      if (!tracks.length) throw jobError('NO_TRACKS', 'Keine passenden Songs gefunden');

      j.status = 'saving'; j.n = tracks.length; j.waitUntil = null; j.updatedAt = Date.now();
      j.checkpoint = JSON.parse(JSON.stringify(j.checkpoint || null));
      persistNow();
      const newUris = tracks.map(t => t.uri);
      const finalUris = keep ? [...keep, ...newUris] : newUris;
      const pl = await sb.__save(list, finalUris, (append || roll) && !keep);
      if (abort.signal.aborted) throw jobError('ABORTED');
      try {
        const keptIds = keep ? keep.map(u => u.split(':').pop()).filter(isId) : [];
        memory?.record(j.listId, pl.id, { tracks: tracks.map(t => t.id), all: [...keptIds, ...tracks.flatMap(t => [t.id, ...(t.variantIds || [])])] },
          { append: !!pl.appended });
        const before = pl.appended ? (memory?.get(j.listId, pl.id).order || []) : [];
        memory?.setOrder(pl.id, pl.appended ? [...before, ...newUris] : finalUris);
      } catch (err) { log.warn('[Job] Song-Gedächtnis:', err.message); }
      // Eigenes Cover (v2.0.0): einmal pro Playlist, braucht die Freigabe ugc-image-upload
      if (j.input?.cover && memory && !memory.hasCover(pl.id) && grant.hasScope?.('ugc-image-upload')) {
        try { await sb.__api.uploadPlaylistCover(pl.id, j.input.cover); memory.markCovered(pl.id); }
        catch (err) { log.warn('[Job] Cover nicht hochgeladen:', err.message); }
      }

      Object.assign(j, {
        status: 'done', n: tracks.length, playlistId: pl.id, created: !!pl.created,
        url: `https://open.spotify.com/playlist/${pl.id}`, fewer: tracks.length < j.size, appended: !!pl.appended,
        rolled: keep ? mem.order.length - keep.length : 0,
        waitUntil: null, finishedAt: Date.now(), updatedAt: Date.now(), input: null, checkpoint: null,
      });
      try { setListPlaylistId?.(j.listId, pl.id, { playlistNo: j.playlistNo, playlistSeq: j.playlistSeq }); } catch (err) { log.warn('[Job] playlistId nicht in lists.json:', err.message); }
      log.log(`[Job] Playlist „${j.listName}" ${keep ? `rollierend aufgefrischt (${mem.order.length - keep.length} raus)` : pl.appended ? 'erweitert' : 'fertig'}: ${tracks.length} Songs → ${pl.id} (${j.requests || 0} Anfragen an Spotify${j.excluded ? `, ${j.excluded} gemerkte Songs ausgelassen` : ''})${j.scheduled ? ' [Zeitplan]' : ''}`);
    } catch (err) {
      if (abort.signal.aborted || j.status === 'cancelled' || err.code === 'ABORTED') {
        Object.assign(j, { status: 'cancelled', finishedAt: j.finishedAt || Date.now(), waitUntil: null, input: null, checkpoint: null });
      } else {
        const invalid = err.message === 'NOT_AUTHENTICATED' || err.code === 'GRANT_INVALID' || err.code === 'NO_GRANT' || grant.status().invalid;
        Object.assign(j, {
          status: 'error', error: invalid ? 'GRANT_INVALID' : (err.code || 'FAILED'), errorMessage: String(err.message || err).slice(0, 300),
          waitUntil: null, finishedAt: Date.now(), input: null, checkpoint: null,
        });
        log.warn(`[Job] Playlist „${j.listName}" fehlgeschlagen: ${j.error} — ${j.errorMessage}`);
      }
    } finally {
      clearInterval(ticker);
      if (runtime?.abort === abort) runtime = null;
      if (job === j) persistNow();
    }
  }

  // ── API ──────────────────────────────────────────────────
  function start(body, { user = null, scheduled = false } = {}) {
    if (active()) throw jobError('JOB_RUNNING', 'Es läuft bereits eine Playlist');
    const input = validateInput(body);
    job = {
      id: crypto.randomUUID(), status: 'running', user,
      listId: String(input.list.id), listName: String(input.list.name).slice(0, 100), size: input.size,
      n: 0, startedAt: Date.now(), updatedAt: Date.now(), waitUntil: null,
      playlistId: isId(input.list.playlistId) ? input.list.playlistId : null, url: null, created: null, fewer: false,
      playlistNo: posInt(input.list.playlistNo), playlistSeq: posInt(input.list.playlistSeq), // „… (2)" (v1.11.0)
      mode: input.mode, excluded: 0, // erweitern + Song-Gedächtnis (v1.12.0)
      scheduled, // vom Wochenmix gestartet (v2.0.0)
      error: null, errorMessage: null, finishedAt: null, input, checkpoint: null,
    };
    persistNow();
    run();
    return status();
  }

  // Läuft einer → abbrechen. Ist er fertig → als gesehen abhaken (Datei weg).
  function cancel() {
    if (!job) return status();
    if (active()) {
      runtime?.abort.abort();
      Object.assign(job, { status: 'cancelled', finishedAt: Date.now(), waitUntil: null });
      persistNow();
      log.log(`[Job] Playlist „${job.listName}" abgebrochen`);
      return status();
    }
    job = null;
    persistNow();
    return status();
  }

  // Nach einem Neustart: angefangenen Job an derselben Stelle fortsetzen
  function resume() {
    if (!active() || runtime) return false;
    log.log(`[Job] Setze Playlist „${job.listName}" fort (${job.n}/${job.size})`);
    job.status = job.status === 'saving' ? 'saving' : 'running';
    run();
    return true;
  }

  // Beim Herunterfahren: letzten Stand sichern (der Job läuft nach dem Start weiter)
  function stop() { persistNow(); }

  // „Spotify trennen" (v2.0.0): laufenden Job abbrechen und alles darüber vergessen
  function clear() {
    if (active()) runtime?.abort.abort();
    job = null;
    persistNow();
  }

  return { status, start, cancel, resume, stop, active, clear };
}

module.exports = { createPlaylistJobs, validateInput };
