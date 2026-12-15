/* ═══════════════════════════════════════════════════════
   MUSIC SHUFFLE — js/playlist.js
   Playlist für unterwegs (v1.8.0): macht aus der aktiven Liste eine Spotify-
   Playlist mit 250 Songs — gezogen wie beim Shuffle, aber ohne den Zustand der
   App (Queue, Verlauf, Song-Sperre, Statistik) zu verändern.
   ═══════════════════════════════════════════════════════ */
'use strict';

const PLAYLIST_SIZE = 250;

// Fehlversuche in Folge, nach denen eine Quelle als erschöpft gilt
// (alle passenden Songs sind schon in der Playlist).
const PLAYLIST_MAX_MISSES = { artist: 3, album: 3, genre: 6 };
// Ladefehler in Folge (429, Netz), nach denen die Erzeugung abbricht. Ladefehler
// zählen NICHT als Fehlversuch einer Quelle — sonst galten bei 429 ganze Artists als
// erschöpft und die Playlist endete nach wenigen Songs (v1.8.0: 50 statt 250).
const PLAYLIST_MAX_ERRORS = 8;

function _lpReleaseEnd(d) { d = String(d || ''); return d.length === 4 ? d + '-12-31' : d.length === 7 ? d + '-31' : d; }
// „Nur Neuerscheinungen der letzten n Monate" → Datum (JJJJ-MM-TT)
function releasedAfterFor(months) {
  if (!months) return null;
  const d = new Date(); d.setMonth(d.getMonth() - months);
  return d.toISOString().slice(0, 10);
}
const PLAYLIST_SIZES = [100, 250, 500];

function _cloneLock(lock) {
  const out = {};
  for (const [k, v] of Object.entries(lock || {})) if (Array.isArray(v)) out[k] = [...v];
  return out;
}

// Erzeugt die Titelfolge. Nutzt dieselbe Logik wie Shuffle-Button und Queue
// (chooseSource + fetchTrackFor): Smart Shuffle/Round Robin, Favoriten,
// Artist-Abstand, Filter der Liste, Blacklist, „Nur neue", Auto-Skip.
// Unterschiede: eigener Kontext statt State, jeder Song höchstens einmal.
// Startpunkt der Song-Sperre ist eine Kopie der echten — die Playlist bringt also
// zuerst Songs, die in der App noch offen sind. Die echte Sperre bleibt unverändert.
//
// Server-Betrieb (v1.9.0, sync-server/playlist-job.js führt genau diese Funktion aus):
//  - resume/onCheckpoint: Zwischenstand speichern und nach einem Neustart fortsetzen
//  - patient: bei Ladefehlern nie abbrechen, sondern zunehmend länger warten
// exclude (v1.12.0): Song-IDs aus früheren Playlists der Liste (Song-Gedächtnis) — kommen nicht
// wieder, auch keine andere Version. Hat ein Künstler nichts Neues mehr, fällt er raus.
// releasedAfter (v2.0.0, „Nur Neuerscheinungen"): nur Alben/Singles ab diesem Datum (JJJJ-MM-TT), ohne Genres.
async function buildListPlaylistTracks(list, { size = PLAYLIST_SIZE, onProgress = null, signal = null,
                                               resume = null, onCheckpoint = null, patient = false, exclude = null,
                                               releasedAfter = null } = {}) {
  if (releasedAfter) {
    const filters = { ...(list.filters || defaultFilters()), releasedAfter };
    list = { ...list, filters, genres: [], albums: (list.albums || []).filter(a => !a.release_date || _lpReleaseEnd(a.release_date) >= releasedAfter) };
  }
  const useLock = list.filters?.noRepeat !== false;
  const st = resume ? _restorePlaylistState(resume) : {
    ctx: {
      lock: useLock ? _cloneLock(State.artistTrackHistory) : {},
      inFlight: [],          // IDs (inkl. Versionen) aller Titel der Playlist
      recentArtistIds: [],   // neuester zuerst — für den Artist-Abstand
      plays: [],             // simulierte Wiedergaben für Smart Shuffle
      now: Date.now(),
      rr: { queue: [], index: 0 },
    },
    seen: new Set(), tracks: [], misses: new Map(), exhausted: new Set(),
  };
  const { ctx, seen, tracks, misses, exhausted } = st;
  // nicht im Zwischenstand speichern (kann groß sein) — kommt beim Fortsetzen neu aus dem Gedächtnis
  Object.defineProperty(ctx, 'exclude', { value: new Set(exclude || []), enumerable: false, configurable: true });
  let errStreak = 0, lastErr = null;
  const keyOf = s => `${s.type}:${s.type === 'genre' ? s.data : s.data.id}`;
  const view = () => ({
    ...list,
    artists: (list.artists || []).filter(a => !exhausted.has('artist:' + a.id)),
    albums:  (list.albums  || []).filter(a => !exhausted.has('album:' + a.id)),
    genres:  (list.genres  || []).filter(g => !exhausted.has('genre:' + g)),
  });
  if (tracks.length) onProgress?.(tracks.length, size);

  for (let attempt = tracks.length; tracks.length < size && attempt < size * 4 + 50; attempt++) {
    if (signal?.aborted) throw new Error('ABORTED');
    const v = view();
    if (!_buildPool(v).length) break; // alles erschöpft — die Liste gibt nicht mehr her
    const source = chooseSource(v, { ctx });
    if (!source) break;

    let track = null, failed = false;
    const f0 = SpotifyAPI.failureCount();
    try { ({ track } = await fetchTrackFor(source, v, ctx)); }
    catch (err) { if (err.message === 'NOT_AUTHENTICATED') throw err; track = null; failed = true; lastErr = err; }
    if (signal?.aborted) throw new Error('ABORTED');
    failed = failed || SpotifyAPI.failureCount() > f0;

    const ids = track ? [track.id, ...(track.variantIds || [])].filter(Boolean) : [];
    if (!track?.uri || !ids.length || ids.some(id => seen.has(id))) {
      if (failed) {
        // Spotify hat nicht (vollständig) geantwortet — sagt nichts über die Quelle aus
        errStreak++;
        if (patient) {
          // Server: weitermachen, aber mit wachsender Pause (30 s, 60 s … max. 10 min)
          await _sleepUnlessAborted(Math.min(30000 * errStreak, 600000), signal);
        } else if (errStreak >= PLAYLIST_MAX_ERRORS || SpotifyAPI.rateLimitedFor() > 60000) {
          const e = new Error(SpotifyAPI.rateLimitedFor() > 0 || lastErr?.status === 429 ? 'RATE_LIMITED' : (lastErr?.message || 'Spotify antwortet nicht'));
          e.retryAt = Date.now() + SpotifyAPI.rateLimitedFor();
          e.collected = tracks.length;
          throw e;
        }
        attempt--; // nicht aufs Versuchsbudget anrechnen — die Drossel wartet ohnehin
        continue;
      }
      const k = keyOf(source), n = (misses.get(k) || 0) + 1;
      misses.set(k, n);
      if (n >= PLAYLIST_MAX_MISSES[source.type]) exhausted.add(k);
      continue;
    }
    misses.delete(keyOf(source));
    errStreak = 0;

    // Kopie der Sperre pflegen (wie lockTrackForArtist, nur eben nicht im State)
    const artistId = track.artistId || track.artists?.[0]?.id || null;
    if (artistId) {
      const arr = ctx.lock[artistId] || (ctx.lock[artistId] = []);
      for (const id of ids) if (!arr.includes(id)) arr.push(id);
    }
    ids.forEach(id => seen.add(id));
    ctx.inFlight.push(...ids);

    // Auto-Skip wie beim Shuffle: zu kurze Titel (Intros, Skits) bleiben draußen
    if (State.autoSkip && track.duration_ms && track.duration_ms < State.autoSkipMin * 1000) continue;

    // variantIds: andere Versionen desselben Songs — fürs Song-Gedächtnis (v1.12.0)
    tracks.push({ id: track.id, uri: track.uri, name: track.name, duration_ms: track.duration_ms, artistId, variantIds: ids.filter(id => id !== track.id) });
    ctx.recentArtistIds.unshift(artistId);
    if (ctx.recentArtistIds.length > 50) ctx.recentArtistIds.length = 50;
    ctx.plays.push({ artistId, ts: ctx.now });
    if (ctx.plays.length > 60) ctx.plays.splice(0, ctx.plays.length - 60);
    ctx.now += track.duration_ms || 210000;
    onProgress?.(tracks.length, size);
    onCheckpoint?.(_snapshotPlaylistState(st));
  }
  return tracks;
}

function _sleepUnlessAborted(ms, signal) {
  return new Promise(resolve => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener?.('abort', () => { clearTimeout(t); resolve(); }, { once: true });
  });
}

// Zwischenstand als reines JSON (Sets/Maps → Arrays) — für data/playlist-job.json
function _snapshotPlaylistState(st) {
  return { ctx: st.ctx, tracks: st.tracks, seen: [...st.seen], misses: [...st.misses], exhausted: [...st.exhausted] };
}

function _restorePlaylistState(s) {
  const c = s.ctx || {};
  return {
    ctx: {
      lock: _cloneLock(c.lock), inFlight: Array.isArray(c.inFlight) ? [...c.inFlight] : [],
      recentArtistIds: Array.isArray(c.recentArtistIds) ? [...c.recentArtistIds] : [],
      plays: Array.isArray(c.plays) ? [...c.plays] : [], now: Number(c.now) || Date.now(),
      rr: { queue: Array.isArray(c.rr?.queue) ? c.rr.queue : [], index: Number(c.rr?.index) || 0 },
    },
    tracks: Array.isArray(s.tracks) ? [...s.tracks] : [],
    seen: new Set(Array.isArray(s.seen) ? s.seen : []),
    misses: new Map(Array.isArray(s.misses) ? s.misses : []),
    exhausted: new Set(Array.isArray(s.exhausted) ? s.exhausted : []),
  };
}

// Name der Playlist einer Liste. Weitere Playlists derselben Liste („Neue erstellen") werden
// hochgezählt: „Music Shuffle – Metal", „… (2)", „… (3)". Die Nummer bleibt beim Aktualisieren.
function listPlaylistName(list) { return `Music Shuffle – ${list.name}${list.playlistNo > 1 ? ` (${list.playlistNo})` : ''}`; }
// In Spotify umbenannt (v2.0.1)? Dann gehört die Playlist dem Nutzer: Music Shuffle fasst sie nicht
// mehr an und legt eine neue an. Erkennung: Der Name beginnt nicht mehr mit „Music Shuffle – ".
// Gibt den neuen Namen zurück, sonst null (auch wenn Spotify nicht antwortet — dann wie bisher).
const OWN_PLAYLIST_PREFIX = 'Music Shuffle – ';
async function linkedPlaylistRenamed(list) {
  if (!list?.playlistId) return null;
  try {
    const n = await SpotifyAPI.getPlaylistName(list.playlistId);
    return typeof n === 'string' && !n.startsWith(OWN_PLAYLIST_PREFIX) ? n : null;
  } catch (err) { console.warn('[Playlist] Name nicht lesbar:', err.message); return null; }
}

// Nächste freie Nummer für „Neue erstellen" (die erste Playlist zählt als 1)
function nextListPlaylistNo(list) { return Math.max(list.playlistSeq || 1, list.playlistNo || 1) + 1; }

// Schreibt die Titel in die Playlist der Liste (list.playlistId). Gibt es noch
// keine oder ist sie weg (404/403), wird eine neue angelegt und verknüpft.
// forceNew (v1.11.0): neue Playlist anlegen, obwohl eine verknüpft ist — die bisherige bleibt
// unverändert in Spotify, die Liste zeigt danach auf die neue (künftige Aktualisierungen gehen dorthin).
// append (v1.12.0, „Bestehende erweitern"): Songs an die verknüpfte Playlist anhängen.
async function saveListPlaylist(list, uris, { forceNew = false, append = false, renameChecked = false } = {}) {
  let renamed = null;
  if (list.playlistId && !forceNew && !renameChecked && (renamed = await linkedPlaylistRenamed(list))) {
    console.warn(`[Playlist] Verknüpfte Playlist in Spotify umbenannt („${renamed}") — bleibt unverändert, lege neue an`);
    delete list.playlistId;
    append = false;
  }
  // Nummer erst nach dem Anlegen in die Liste schreiben — schlägt es fehl, bleibt alles beim Alten
  const no = forceNew && list.playlistId ? nextListPlaylistNo(list) : null;
  const name = listPlaylistName(no ? { ...list, playlistNo: no } : list);
  const date = new Date().toLocaleDateString(I18N.getLang() === 'de' ? 'de-DE' : 'en-GB');
  const description = I18N.t('lp_pl_desc', { n: uris.length, list: list.name, date }).slice(0, 300);

  if (list.playlistId && !forceNew) {
    let ok = true;
    try { await (append ? SpotifyAPI.appendPlaylistItems(list.playlistId, uris) : SpotifyAPI.replacePlaylistItems(list.playlistId, uris)); }
    catch (err) {
      if (![400, 403, 404].includes(err.status) || err.message === 'PREMIUM_REQUIRED') throw err;
      console.warn('[Playlist] Verknüpfte Playlist nicht beschreibbar — lege neue an:', err.message);
      ok = false;
    }
    if (ok) {
      // Name (Liste umbenannt?) + Datum aktualisieren, in der Bibliothek halten — beides optional.
      // Beim Erweitern nur den Namen: die Beschreibung nennt die Songzahl eines Durchgangs.
      await SpotifyAPI.updatePlaylistDetails(list.playlistId, append ? { name } : { name, description }).catch(err => console.warn('[Playlist] Details:', err.message));
      await SpotifyAPI.savePlaylistToLibrary(list.playlistId).catch(err => console.warn('[Playlist] Bibliothek:', err.message));
      return { id: list.playlistId, name, created: false, appended: append };
    }
  }
  // Erst leer anlegen und verknüpfen, dann befüllen — bricht das Befüllen ab,
  // nutzt der nächste Versuch dieselbe Playlist statt eine weitere anzulegen.
  const pl = await SpotifyAPI.createPlaylist(name, description, []);
  list.playlistId = pl.id;
  if (no) list.playlistNo = list.playlistSeq = no;
  LS.save();
  await SpotifyAPI.replacePlaylistItems(pl.id, uris);
  return { id: pl.id, name, created: true, renamedFrom: renamed };
}

// ── DIALOG + HINTERGRUND-CHIP ────────────────────────────────────────────────
// „Im Hintergrund": Der Dialog verschwindet, die Erzeugung läuft weiter und ein Chip
// im Toast-Stapel (unten rechts) zeigt den Fortschritt. Klick auf den Chip öffnet den
// Dialog wieder. Die App bleibt währenddessen voll bedienbar.
//
// Zwei Wege (v1.9.0):
//  - server: Der Sync-Server erzeugt die Playlist (sync-server/playlist-job.js) — die App
//    darf zu sein, Spotify-Sperren wartet der Server exakt ab. Braucht einmal „Server
//    verbinden" (eigener Spotify-Zugang des Servers).
//  - local:  wie bisher im Browser (ohne Sync-Server oder als Ausweichweg) — Tab muss offen bleiben.
let _lpAbort = null;              // AbortController des laufenden Browser-Durchlaufs
let _lpState = { phase: 'idle' }; // idle | intro | running | saving | done | error
let _lpListId = null;             // Liste des Dialogs — bleibt, auch wenn nebenbei die aktive Liste wechselt
let _lpMode = 'local';            // server | connect (Server da, aber nicht verbunden) | local
let _lpJob = null;                // letzter bekannter Server-Job
let _lpPoll = null;               // Intervall fürs Nachfragen beim Server
let _lpTarget = 'update';         // verknüpfte Playlist: 'update' überschreiben, 'extend' erweitern (v1.12.0), 'roll' rollierend (v2.0.0), 'new' neue anlegen (v1.11.0)
let _lpRollSize = 50;             // rollierend: so viele Songs austauschen (v2.0.0)
let _lpGrant = null;              // Status des Server-Zugangs (für „neu verbinden" bei fehlenden Rechten)
let _lpSchedule = null;           // Wochenmix dieser Liste vom Server (v2.0.0)
let _lpMemory = null;             // Song-Gedächtnis der Liste vom Server: { songs, ids:Set } (v1.12.0)
let _lpSize = PLAYLIST_SIZE;      // gewählte Größe 100/250/500 (v2.0.0)
let _lpRecent = 0;                // nur Neuerscheinungen der letzten n Monate, 0 = alle Songs (v2.0.0)
const LP_TARGETS = ['update', 'extend', 'roll', 'new'];
const _lpJobActive = j => !!j && ['running', 'waiting', 'saving'].includes(j.status);
const _lpApi = (method, path, body, timeout = 8000) => SpotifyAPI.syncFetch(path, { method, body, baseUrl: Sync.url, raw: true, timeout });
// Wann es weitergeht — mit Tag und Restzeit. Spotify sperrt gern 24 h; „um 20:27 Uhr"
// allein sah dann aus wie vergangen, obwohl morgen 20:27 gemeint war.
function _lpWhen(ts) {
  const de = I18N.getLang() === 'de', locale = de ? 'de-DE' : 'en-GB';
  const ms = ts - Date.now();
  if (!ts || ms < 30000) return I18N.t('lp_when_soon');
  const d = new Date(ts), now = new Date();
  const time = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  const when = days <= 0 ? I18N.t('lp_when_today', { time }) : days === 1 ? I18N.t('lp_when_tomorrow', { time })
    : I18N.t('lp_when_date', { date: d.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' }), time });
  const min = Math.max(1, Math.round(ms / 60000));
  const left = min < 60 ? I18N.t('lp_in_min', { m: min }) : min < 2880 ? I18N.t('lp_in_h', { h: Math.floor(min / 60), m: min % 60 })
    : I18N.t('lp_in_d', { d: Math.round(min / 1440) });
  return `${when} (${left})`;
}

function _lpEl(id) { return document.getElementById(id); }
function _lpModalOpen() { return !_lpEl('modal-list-playlist').classList.contains('hidden'); }

function _lpShow(phase, { n = 0, total = _lpSize, text = '', url = '' } = {}) {
  _lpState = { phase, n, total, text, url };
  const running = phase === 'running' || phase === 'saving';
  _lpEl('lp-progress').classList.toggle('hidden', phase === 'intro');
  _lpEl('lp-bar-fill').style.width = `${Math.round((phase === 'done' ? 1 : n / total) * 100)}%`;
  _lpEl('lp-status').textContent = text;
  _lpEl('lp-status').classList.toggle('lp-error', phase === 'error');
  const open = _lpEl('lp-open');
  open.classList.toggle('hidden', phase !== 'done');
  if (url) open.href = url;
  _lpEl('lp-start').classList.toggle('hidden', running || phase === 'done');
  _lpEl('lp-local-row').classList.toggle('hidden', !(phase === 'intro' && _lpMode === 'connect'));
  const linked = !!State.lists.find(l => l.id === _lpListId)?.playlistId;
  _lpEl('lp-choice').classList.toggle('hidden', !(phase === 'intro' && linked));
  const songs = _lpMemory?.songs || 0;
  _lpEl('lp-memory').classList.toggle('hidden', !(phase === 'intro' && songs > 0));
  if (songs > 0) _lpEl('lp-memory-text').textContent = I18N.t('lp_memory', { n: songs });
  _lpEl('lp-options').classList.toggle('hidden', phase !== 'intro');
  const srv = phase === 'intro' && _lpMode === 'server';
  _lpEl('lp-choice-roll').classList.toggle('hidden', !srv);
  _lpEl('lp-schedule').classList.toggle('hidden', !(srv && _lpSchedule !== undefined));
  _lpEl('lp-scopes').classList.toggle('hidden', !(srv && _lpGrant?.missingScopes?.length));
  _lpRenderRemaining(phase === 'intro');
  _lpEl('lp-mode').classList.toggle('hidden', !(_lpMode !== 'local' && (phase === 'intro' || _lpMode === 'server')));
  _lpEl('lp-min').classList.toggle('hidden', !running);
  const cancel = _lpEl('lp-cancel');
  cancel.textContent = I18N.t(phase === 'done' || phase === 'error' ? 'btn_close' : 'btn_cancel');
  cancel.disabled = phase === 'saving'; // Speichern läuft in einem Rutsch durch
  _lpRenderChip();
}

function _lpRenderChip() {
  const chip = _lpEl('lp-chip');
  const { phase, n = 0, total = _lpSize, text = '' } = _lpState;
  const show = ['running', 'saving', 'done', 'error'].includes(phase) && !_lpModalOpen();
  chip.classList.toggle('hidden', !show);
  if (!show) return;
  chip.classList.toggle('lp-chip-done', phase === 'done');
  chip.classList.toggle('lp-chip-error', phase === 'error');
  _lpEl('lp-chip-text').textContent = phase === 'done' ? I18N.t('lp_chip_done')
    : phase === 'error' ? I18N.t('lp_chip_error') : I18N.t('lp_chip_running', { n, total });
  _lpEl('lp-chip-fill').style.width = `${Math.round((phase === 'done' ? 1 : n / total) * 100)}%`;
  chip.title = text; // aktueller Status, z.B. „Spotify bremst gerade …"
}

function _lpSetModal(open) {
  _lpEl('modal-list-playlist').classList.toggle('hidden', !open);
  _lpRenderChip();
}

// Listen-Menü: neuen Durchlauf für die aktive Liste vorbereiten — läuft schon einer
// (Browser oder Server) oder ist ein Ergebnis noch nicht abgehakt, wird der gezeigt.
// opts.target: nach „Server verbinden" mit der vorher gewählten Option zurück
function openListPlaylistDialog(opts) {
  if (_lpAbort || _lpJobActive(_lpJob) || (_lpJob && _lpState.phase !== 'idle')) { _lpSetModal(true); return; }
  const list = getActiveList();
  if (!list || !_buildPool(list).length) { showToast(I18N.t('toast_no_artists'), 'error'); return; }
  _lpListId = list.id;
  _lpTarget = list.playlistId && LP_TARGETS.includes(opts?.target) ? opts.target : 'update'; // Standard: aktualisieren
  _lpMemory = null;
  _lpSize = PLAYLIST_SIZES.includes(+opts?.size) ? +opts.size : PLAYLIST_SIZE;
  _lpRecent = [0, 3, 6, 12].includes(+opts?.recent) ? +opts.recent : 0;
  _lpEl('lp-size').value = String(_lpSize);
  _lpEl('lp-recent').value = String(_lpRecent);
  _lpEl('lp-text').textContent   = I18N.t('lp_intro', { n: _lpSize, list: list.name });
  _lpIntroMode(Sync.url ? undefined : null);
  _lpRenderTarget();
  _lpShow('intro');
  _lpSetModal(true);
  _lpEl('lp-renamed').classList.add('hidden');
  if (list.playlistId) _lpCheckRenamed(list);
  if (Sync.url) {
    // Song-Gedächtnis der Liste: wie viele Songs aus früheren Playlists nicht wiederkommen
    _lpApi('GET', `/api/playlist-memory?${new URLSearchParams({ listId: list.id })}`, undefined, 5000).then(r => {
      if (r.status !== 200 || _lpListId !== list.id) return;
      _lpMemory = { songs: Number(r.data?.songs) || 0, ids: new Set(Array.isArray(r.data?.ids) ? r.data.ids : []) };
      if (_lpState.phase === 'intro') _lpShow('intro');
    });
    // Server-Zugang abfragen; bis die Antwort da ist, bleibt „Erstellen" gesperrt
    _lpEl('lp-start').disabled = true;
    _lpSchedule = undefined;
    _lpApi('GET', '/api/spotify/grant', undefined, 5000).then(r => {
      _lpEl('lp-start').disabled = false;
      if (_lpState.phase !== 'intro') return;
      _lpGrant = r.status === 200 ? r.data : null;
      _lpIntroMode(_lpGrant); // Server nicht erreichbar → im Browser
      _lpRenderTarget();
      _lpShow('intro');
      if (_lpMode === 'server') _lpLoadSchedule(list.id);
    });
  }
}

// In Spotify umbenannt (v2.0.1): Verknüpfung lösen — die Playlist bleibt, wie sie ist, die nächste wird neu angelegt
async function _lpCheckRenamed(list) {
  const renamed = await linkedPlaylistRenamed(list);
  if (!renamed || _lpListId !== list.id || _lpState.phase !== 'intro' || !list.playlistId) return;
  delete list.playlistId;
  LS.save();
  _lpTarget = 'update';
  _lpEl('lp-renamed').textContent = I18N.t('lp_renamed', { name: renamed });
  _lpEl('lp-renamed').classList.remove('hidden');
  _lpRenderTarget();
  _lpShow('intro');
}

// Ziel im Dialog: verknüpfte Playlist überschreiben oder neue anlegen (Text, Auswahl, Button)
function _lpLinked() { return !!State.lists.find(l => l.id === _lpListId)?.playlistId; }
function _lpNew()     { return _lpLinked() && _lpTarget === 'new'; }
function _lpExtends() { return _lpLinked() && _lpTarget === 'extend'; }
function _lpRolls()   { return _lpLinked() && _lpTarget === 'roll' && _lpMode === 'server'; } // braucht den Server (Reihenfolge der Playlist)
function _lpUpdates() { return _lpLinked() && _lpTarget === 'update'; }
function _lpStartLabel() { return I18N.t(_lpRolls() ? 'lp_btn_roll' : _lpExtends() ? 'lp_btn_extend' : _lpUpdates() || (_lpTarget === 'roll' && _lpLinked()) ? 'lp_btn_update' : 'lp_btn_create'); }
function _lpRenderTarget() {
  const list = State.lists.find(l => l.id === _lpListId);
  const name = !list ? '' : _lpNew() ? listPlaylistName({ ...list, playlistNo: nextListPlaylistNo(list) }) : listPlaylistName(list);
  _lpEl('lp-target').textContent = I18N.t(_lpRolls() ? 'lp_target_roll' : _lpExtends() ? 'lp_target_extend' : _lpUpdates() || (_lpTarget === 'roll' && _lpLinked()) ? 'lp_target_update' : _lpNew() ? 'lp_target_new_keep' : 'lp_target_new',
    { name, n: _lpRolls() ? _lpRollSize : _lpSize });
  _lpEl('lp-size-row').classList.toggle('hidden', _lpRolls());
  _lpEl('lp-roll-row').classList.toggle('hidden', !_lpRolls());
  _lpEl('lp-size-hint').textContent = I18N.t('lp_size_hint', { h: Math.round(_lpSize * 4 / 60) }); // ≈ 4 Min. pro Song
  document.querySelectorAll('input[name="lp-target"]').forEach(r => { r.checked = r.value === _lpTarget; });
  if (_lpMode !== 'connect') _lpEl('lp-start').textContent = _lpStartLabel();
}
// Größe / Neuerscheinungen (v2.0.0)
function setListPlaylistOptions({ size, recent, roll } = {}) {
  if (_lpState.phase !== 'intro') return;
  if (PLAYLIST_SIZES.includes(+size)) _lpSize = +size;
  if ([25, 50, 100].includes(+roll)) _lpRollSize = +roll;
  if ([0, 3, 6, 12].includes(+recent)) _lpRecent = +recent;
  const list = State.lists.find(l => l.id === _lpListId);
  if (list) _lpEl('lp-text').textContent = I18N.t('lp_intro', { n: _lpSize, list: list.name });
  _lpRenderTarget();
  _lpShow('intro');
}
// „Noch ca. 1.240 neue Songs · 3 Künstler ausgeschöpft" — aus dem Cache geschätzt (v2.0.0)
function _lpRenderRemaining(show) {
  const el = _lpEl('lp-remaining');
  const list = State.lists.find(l => l.id === _lpListId);
  if (!show || !list?.artists?.length) { el.classList.add('hidden'); return; }
  const filters = { ...(list.filters || defaultFilters()), releasedAfter: releasedAfterFor(_lpRecent) || undefined };
  const est = SpotifyAPI.estimateNewSongs(list.artists.map(a => a.id), { exclude: _lpMemory?.ids || null, filters, blacklist: getBlacklistSet() });
  let text = I18N.t('lp_remaining', { n: est.songs.toLocaleString(I18N.getLang() === 'de' ? 'de-DE' : 'en-GB') });
  if (est.exhausted) text += ' · ' + I18N.t('lp_remaining_exhausted', { n: est.exhausted });
  if (est.unknown)   text += ' · ' + I18N.t('lp_remaining_unknown', { n: est.unknown });
  el.textContent = text;
  el.classList.remove('hidden');
}

function setListPlaylistTarget(target) {
  if (_lpState.phase !== 'intro' || !LP_TARGETS.includes(target)) return;
  _lpTarget = target;
  _lpRenderTarget();
}
// „Gedächtnis zurücksetzen": erst nachfragen (zweiter Klick), dann auf dem Server leeren
let _lpResetArmed = null;
async function resetListPlaylistMemory() {
  const btn = _lpEl('lp-memory-reset');
  if (!_lpResetArmed) {
    btn.textContent = I18N.t('lp_memory_reset_confirm');
    _lpResetArmed = setTimeout(() => { _lpResetArmed = null; btn.textContent = I18N.t('lp_memory_reset'); }, 4000);
    return;
  }
  clearTimeout(_lpResetArmed); _lpResetArmed = null;
  btn.textContent = I18N.t('lp_memory_reset');
  const r = await _lpApi('DELETE', `/api/playlist-memory?${new URLSearchParams({ listId: _lpListId })}`);
  if (r.status !== 200) { showToast(I18N.t('lp_srv_unreachable'), 'error'); return; }
  _lpMemory = { songs: 0 };
  if (_lpState.phase === 'intro') _lpShow('intro');
  showToast(I18N.t('lp_memory_cleared'), 'success');
}

// grant: undefined = wird noch abgefragt, null = kein Server, sonst Status vom Server
function _lpIntroMode(grant) {
  const create = _lpStartLabel();
  const mode = _lpEl('lp-mode'), start = _lpEl('lp-start');
  if (grant === null) { _lpMode = 'local'; start.textContent = create; return; }
  if (grant === undefined || grant.connected) {
    _lpMode = 'server';
    mode.textContent = I18N.t('lp_mode_server');
    start.textContent = create;
    return;
  }
  _lpMode = 'connect';
  mode.textContent = I18N.t(grant.invalid ? 'lp_mode_invalid' : 'lp_mode_connect');
  start.textContent = I18N.t('lp_btn_connect');
  _lpEl('lp-local').textContent = I18N.t('lp_btn_local');
}

// „Erstellen" / „Aktualisieren" / „Server verbinden" / „Nochmal versuchen"
function startListPlaylist() {
  if (_lpMode === 'connect') {
    sessionStorage.setItem('lp_reopen', JSON.stringify({ target: _lpLinked() ? _lpTarget : 'update', size: _lpSize, recent: _lpRecent })); // nach der Spotify-Freigabe Dialog wieder öffnen (mit derselben Wahl)
    SpotifyAPI.startServerGrant().catch(err => showToast(I18N.t('msg_srv_connect_failed', { error: err.message }), 'error'));
    return;
  }
  if (_lpMode === 'server') return _lpStartServerJob();
  return runListPlaylist();
}

// „Im Browser erstellen" (Server da, aber nicht verbunden)
function startListPlaylistLocal() { _lpMode = 'local'; runListPlaylist(); }

// ── Server-Job ────────────────────────────────────────────────────────────────
async function _lpStartServerJob() {
  const list = State.lists.find(l => l.id === _lpListId) || getActiveList();
  if (!list) return;
  _lpShow('running', { text: I18N.t('lp_srv_starting') });
  if (_lpJob && !_lpJobActive(_lpJob)) await _lpApi('DELETE', '/api/playlist-job'); // altes Ergebnis abhaken
  const copy = JSON.parse(JSON.stringify(list));
  if (_lpNew()) { // Server legt dann eine neue (hochgezählte) an und verknüpft sie mit der Liste
    delete copy.playlistId;
    copy.playlistNo = copy.playlistSeq = nextListPlaylistNo(list);
  }
  const r = await _lpApi('POST', '/api/playlist-job', {
    list: copy, mode: _lpRolls() ? 'roll' : _lpExtends() ? 'append' : 'replace', // Gedächtnis + Erweitern macht der Server selbst
    size: _lpRolls() ? _lpRollSize : _lpSize, releasedAfter: releasedAfterFor(_lpRecent),
    cover: makePlaylistCover(list), // eigenes Cover (v2.0.0) — lädt der Server einmal pro Playlist hoch
    settings: { smartShuffle: State.smartShuffle, roundRobin: State.roundRobin, autoSkip: State.autoSkip, autoSkipMin: State.autoSkipMin },
    lock: list.filters?.noRepeat !== false ? State.artistTrackHistory : {},
    blacklist: State.blacklistEnabled ? State.blacklist.map(b => b.id) : [],
    lang: I18N.getLang(),
    market: localStorage.getItem('as_market') || 'DE',
  }, 15000);
  if (r.status === 202 || r.status === 409) { _lpApplyJob(r.data?.job || null); _lpStartPolling(); return; }
  if (r.status === 412) { _lpIntroMode({ connected: false }); _lpShow('intro'); return; }
  _lpShow('error', { text: I18N.t('msg_error', { error: r.data?.error || (r.status ? `HTTP ${r.status}` : I18N.t('lp_srv_unreachable')) }) });
  _lpEl('lp-start').textContent = I18N.t('lp_btn_retry');
}

function _lpStartPolling() {
  if (!_lpPoll) _lpPoll = setInterval(_lpPollOnce, 3000);
}

async function _lpPollOnce() {
  const r = await _lpApi('GET', '/api/playlist-job');
  if (r.status !== 200) return; // Server kurz weg (z.B. Update auf der NAS) → weiter fragen
  const wasActive = _lpJobActive(_lpJob);
  const job = r.data?.job || null;
  if (!_lpJobActive(job)) { clearInterval(_lpPoll); _lpPoll = null; }
  _lpApplyJob(job, { live: wasActive });
}

// Stand des Server-Jobs in Dialog + Chip übernehmen. live: gerade beobachteter Wechsel → Toast
function _lpApplyJob(job, { live = false } = {}) {
  _lpJob = job;
  if (!job || job.status === 'cancelled') {
    if (_lpMode === 'server' && _lpState.phase !== 'intro') { _lpState = { phase: 'idle' }; _lpSetModal(false); }
    return;
  }
  _lpMode = 'server';
  _lpListId = job.listId;
  const total = job.size, n = job.n || 0, name = `Music Shuffle – ${job.listName}${job.playlistNo > 1 ? ` (${job.playlistNo})` : ''}`;
  _lpEl('lp-text').textContent = I18N.t('lp_intro', { n: total, list: job.listName });
  _lpEl('lp-target').textContent = I18N.t(job.playlistId ? 'lp_target_update' : 'lp_target_new', { name });
  _lpEl('lp-mode').textContent = I18N.t('lp_mode_server');
  if (job.status === 'running') _lpShow('running', { n, total, text: I18N.t('lp_srv_collecting', { n, total }) });
  else if (job.status === 'waiting') {
    // Nur der Server-Zugang ist gesperrt — die App selbst spielt normal weiter
    _lpShow('running', { n, total, text: I18N.t(job.waitReason === 'quota' ? 'lp_srv_quota' : 'lp_srv_waiting', { n, total, when: _lpWhen(job.waitUntil) }) });
  }
  else if (job.status === 'saving') _lpShow('saving', { n, total, text: I18N.t('lp_saving') });
  else if (job.status === 'done') {
    const ext = job.appended || (job.mode === 'append' && !job.created);
    let text = I18N.t(job.rolled ? 'lp_done_roll' : ext ? 'lp_done_extend' : 'lp_done', { n, name, out: job.rolled });
    if (job.renamedFrom) text += ' ' + I18N.t('lp_done_renamed', { name: job.renamedFrom });
    if (job.fewer) text += ' — ' + I18N.t(job.excluded ? 'lp_done_fewer_mem' : 'lp_done_fewer');
    _lpShow('done', { n, total, text, url: job.url });
    // Playlist in der Liste vermerken (der Server trägt sie auch in lists.json ein)
    const l = State.lists.find(x => x.id === job.listId);
    if (l && job.playlistId && l.playlistId !== job.playlistId) {
      l.playlistId = job.playlistId;
      if (job.playlistNo > 1) l.playlistNo = job.playlistNo; else delete l.playlistNo;
      if (job.playlistSeq > (l.playlistSeq || 1)) l.playlistSeq = job.playlistSeq;
      LS.save();
    }
    if (live) showToast(I18N.t(job.rolled ? 'msg_lp_rolled' : ext ? 'msg_lp_extended' : job.created ? 'msg_lp_created' : 'msg_lp_updated', { name, n }), 'success');
  } else if (job.status === 'error') {
    const invalid = job.error === 'GRANT_INVALID';
    const text = invalid ? I18N.t('lp_srv_grant_invalid') : job.error === 'NO_TRACKS' ? I18N.t('lp_none')
      : I18N.t('msg_error', { error: job.errorMessage || job.error });
    if (invalid) _lpMode = 'connect';
    _lpShow('error', { text });
    _lpEl('lp-start').textContent = I18N.t(invalid ? 'lp_btn_connect' : 'lp_btn_retry');
    if (live && !_lpModalOpen()) showToast(text, 'error');
  }
}

// Beim Start der App: läuft auf dem Server noch eine Playlist (oder ist eine fertig)?
async function initListPlaylist() {
  if (!Sync.url) return;
  const r = await _lpApi('GET', '/api/playlist-job');
  const job = r.status === 200 ? r.data?.job : null;
  if (job?.status === 'cancelled') { _lpApi('DELETE', '/api/playlist-job'); return; }
  // Wochenmix fertig (v2.0.0): kurz melden und abhaken statt dauerhaft den Chip zu zeigen
  if (job?.scheduled && job.status === 'done') {
    showToast(I18N.t('lp_sched_done', { name: `Music Shuffle – ${job.listName}`, n: job.n }), 'success');
    _lpApi('DELETE', '/api/playlist-job');
    return;
  }
  if (job) { _lpApplyJob(job); if (_lpJobActive(job)) _lpStartPolling(); }
}

// ── WOCHENMIX (v2.0.0) ───────────────────────────────────────────────────────
// Der Server baut die Playlist jede Woche selbst — mit der beim Speichern gewählten Option
// (aktualisieren / erweitern / rollierend), Größe und Auswahl.
async function _lpLoadSchedule(listId) {
  const r = await _lpApi('GET', '/api/playlist-schedule', undefined, 5000);
  if (_lpListId !== listId) return;
  _lpSchedule = r.status === 200 ? ((r.data?.schedules || []).find(s => s.listId === listId) || null) : undefined;
  _lpRenderSchedule();
  if (_lpState.phase === 'intro') _lpShow('intro');
}
function _lpRenderSchedule() {
  const s = _lpSchedule;
  _lpEl('lp-sched-on').checked = !!s;
  if (s) { _lpEl('lp-sched-day').value = String(s.weekday); _lpEl('lp-sched-hour').value = String(s.hour); }
  _lpEl('lp-sched-info').textContent = s ? I18N.t('lp_sched_next', { when: _lpWhen(s.nextRun), mode: I18N.t({ roll: 'lp_sched_mode_roll', extend: 'lp_sched_mode_extend', update: 'lp_sched_mode_update' }[s.mode] || 'lp_sched_mode_roll') }) : '';
}
async function saveListPlaylistSchedule() {
  const listId = _lpListId;
  if (!_lpEl('lp-sched-on').checked) {
    if (!_lpSchedule) return; // nur Tag/Uhrzeit geändert, kein Wochenmix aktiv
    await _lpApi('DELETE', `/api/playlist-schedule?${new URLSearchParams({ listId })}`);
    _lpSchedule = null; _lpRenderSchedule(); return;
  }
  const list = State.lists.find(l => l.id === listId);
  const mode = _lpTarget === 'extend' ? 'extend' : _lpTarget === 'update' ? 'update' : 'roll';
  const r = await _lpApi('PUT', '/api/playlist-schedule', {
    listId, weekday: +_lpEl('lp-sched-day').value, hour: +_lpEl('lp-sched-hour').value,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone, mode, size: mode === 'roll' ? _lpRollSize : _lpSize, recent: _lpRecent,
    settings: { smartShuffle: State.smartShuffle, roundRobin: State.roundRobin, autoSkip: State.autoSkip, autoSkipMin: State.autoSkipMin },
    blacklistEnabled: State.blacklistEnabled, lang: I18N.getLang(), market: localStorage.getItem('as_market') || 'DE',
    cover: list ? makePlaylistCover(list) : null,
  });
  if (r.status !== 200) { showToast(I18N.t('lp_srv_unreachable'), 'error'); _lpEl('lp-sched-on').checked = !!_lpSchedule; return; }
  _lpSchedule = r.data.schedule; _lpRenderSchedule();
  showToast(I18N.t('lp_sched_saved', { when: _lpWhen(_lpSchedule.nextRun) }), 'success');
}

// Server-Zugang ohne die neuen Rechte (Cover, „Unterwegs gehört") → neu verbinden
function reconnectServerGrant() {
  sessionStorage.setItem('lp_reopen', JSON.stringify({ target: _lpTarget, size: _lpSize, recent: _lpRecent }));
  SpotifyAPI.startServerGrant().catch(err => showToast(I18N.t('msg_srv_connect_failed', { error: err.message }), 'error'));
}

// ── EIGENES COVER (v2.0.0) ────────────────────────────────────────────────────
// Sideforge-Stil: Anthrazit, Zufalls-Equalizer (5 Balken Ember-Orange, der höchste weiß), Listenname.
// Bewusst ohne Spotify-Elemente (kein Grün, kein Kreis) — Spotify Design Guidelines.
function makePlaylistCover(list) {
  try {
    const c = document.createElement('canvas'); c.width = c.height = 600;
    const g = c.getContext('2d');
    g.fillStyle = '#1A1A1A'; g.fillRect(0, 0, 600, 600);
    const bars = [0.45, 0.7, 1, 0.6, 0.35], bw = 46, gap = 22, base = 330, maxH = 190;
    const x0 = (600 - (bars.length * bw + (bars.length - 1) * gap)) / 2;
    bars.forEach((h, i) => {
      g.fillStyle = h === 1 ? '#F5F5F5' : '#E8600A';
      const bh = maxH * h, x = x0 + i * (bw + gap), y = base - bh;
      g.beginPath(); g.roundRect ? g.roundRect(x, y, bw, bh, 10) : g.rect(x, y, bw, bh); g.fill();
    });
    g.fillStyle = '#F5F5F5'; g.textAlign = 'center';
    let size = 52, name = String(list.name || '');
    g.font = `bold ${size}px Verdana, sans-serif`;
    while (g.measureText(name).width > 520 && size > 26) { size -= 2; g.font = `bold ${size}px Verdana, sans-serif`; }
    while (g.measureText(name).width > 520 && name.length > 3) name = name.slice(0, -2) + '…';
    g.fillText(name, 300, 430);
    g.fillStyle = '#E8600A'; g.font = '28px Verdana, sans-serif';
    g.fillText('Music Shuffle', 300, 490);
    return c.toDataURL('image/jpeg', 0.85).split(',')[1] || null;
  } catch { return null; }
}

// ── UNTERWEGS GEHÖRT (v2.0.0) ─────────────────────────────────────────────────
// Der Server merkt sich, was in den Playlists für unterwegs lief. Hier übernehmen: Statistik und
// Song-Sperre (der Song kommt beim Shuffle erst wieder, wenn der Künstler durch ist). Dann abhaken.
async function importRemotePlays() {
  if (!Sync.url) return 0;
  const r = await _lpApi('GET', '/api/remote-plays', undefined, 8000);
  const plays = r.status === 200 && Array.isArray(r.data?.plays) ? r.data.plays : [];
  if (!plays.length) return 0;
  const have = new Set(State.stats.plays.map(p => `${p.ts}:${p.trackId}`));
  let n = 0, until = 0;
  for (const p of plays) {
    until = Math.max(until, p.ts);
    if (have.has(`${p.ts}:${p.trackId}`)) continue;
    State.stats.plays.push({ trackId: p.trackId, trackName: p.name, artistId: p.artistId, artistName: p.artistName, ts: p.ts, duration: p.duration || 0, remote: true });
    if (p.artistId) {
      const arr = State.artistTrackHistory[p.artistId] || (State.artistTrackHistory[p.artistId] = []);
      if (!arr.includes(p.trackId)) arr.push(p.trackId);
    }
    State.historyIds.add(p.trackId);
    n++;
  }
  State.stats.plays.sort((a, b) => a.ts - b.ts);
  LS.saveStatsDebounced?.(); LS.saveTrackHistoryDebounced?.();
  if (typeof renderStats === 'function') renderStats();
  await _lpApi('DELETE', `/api/remote-plays?${new URLSearchParams({ until: String(until) })}`);
  if (n) showToast(I18N.t('lp_remote_imported', { n }), 'success');
  return n;
}

// Rückkehr von „Server verbinden": Code an den Server, der tauscht ihn selbst ein
async function finishServerGrant(g) {
  const reopen = sessionStorage.getItem('lp_reopen');
  sessionStorage.removeItem('lp_reopen');
  if (g.error) { showToast(I18N.t('msg_srv_connect_failed', { error: g.error }), 'error'); return; }
  const r = await _lpApi('POST', '/api/spotify/grant', g, 20000);
  if (r.status === 200 && r.data?.connected) {
    showToast(I18N.t('msg_srv_connected'), 'success');
    if (reopen) { let o = {}; try { o = JSON.parse(reopen); } catch { o = { target: reopen }; } openListPlaylistDialog(o); }
  } else {
    showToast(I18N.t('msg_srv_connect_failed', { error: r.data?.error || (r.status ? `HTTP ${r.status}` : I18N.t('lp_srv_unreachable')) }), 'error');
  }
}

// Chip: Dialog mit dem aktuellen Stand wieder öffnen
function restoreListPlaylistDialog() { _lpSetModal(true); }

function minimizeListPlaylistDialog() { _lpSetModal(false); }

// Abbrechen wirkt sofort — auch wenn gerade eine Anfrage auf das Ende einer
// Spotify-Pause wartet; der Durchlauf beendet sich danach still.
// Server: läuft → abbrechen, fertig → abhaken (Ergebnis bleibt sonst bis zum Abhaken stehen).
function closeListPlaylistDialog() {
  if (_lpAbort) { _lpAbort.abort(); _lpAbort = null; showToast(I18N.t('toast_lp_aborted'), 'info'); }
  if (_lpMode === 'server' && _lpJob) {
    const wasActive = _lpJobActive(_lpJob);
    _lpJob = null;
    clearInterval(_lpPoll); _lpPoll = null;
    // abbrechen und gleich abhaken (zweites DELETE räumt den „cancelled"-Stand weg)
    _lpApi('DELETE', '/api/playlist-job').then(() => (wasActive ? _lpApi('DELETE', '/api/playlist-job') : null));
    if (wasActive) showToast(I18N.t('toast_lp_aborted'), 'info');
  }
  _lpState = { phase: 'idle' };
  _lpSetModal(false);
}

async function runListPlaylist() {
  const list = State.lists.find(l => l.id === _lpListId) || getActiveList();
  if (!list || _lpAbort) return;
  const abort = _lpAbort = new AbortController();
  let done = 0;
  const append = _lpExtends(), forceNew = _lpNew(), size = _lpSize, releasedAfter = releasedAfterFor(_lpRecent);
  const status = () => {
    const wait = SpotifyAPI.rateLimitedFor();
    const text = wait > 0 ? I18N.t('lp_waiting', { n: done, total: size, s: Math.ceil(wait / 1000) })
                          : I18N.t('lp_collecting', { n: done, total: size });
    if (_lpAbort === abort) _lpShow('running', { n: done, text });
  };
  status();
  const ticker = setInterval(status, 1000); // zeigt Spotify-Pausen (429) live an
  try {
    // Song-Gedächtnis (v1.12.0) liegt auf dem Server — ohne Server gibt es keins
    let exclude = [];
    if (Sync.url) {
      const q = { listId: list.id };
      if (append) q.playlistId = list.playlistId;
      const m = await _lpApi('GET', `/api/playlist-memory?${new URLSearchParams(q)}`, undefined, 5000);
      if (m.status === 200) exclude = [...(m.data?.ids || []), ...(m.data?.playlistIds || [])];
    }
    const tracks = await buildListPlaylistTracks(list, {
      signal: abort.signal, exclude, size, releasedAfter,
      onProgress: n => { done = n; status(); },
    });
    clearInterval(ticker);
    if (abort.signal.aborted) return;
    done = tracks.length;
    if (!tracks.length) throw new Error(I18N.t('lp_none'));
    _lpShow('saving', { n: tracks.length, text: I18N.t('lp_saving') });
    const pl = await saveListPlaylist(list, tracks.map(t => t.uri), { forceNew, append });
    if (Sync.url) { // ins Gedächtnis: diese Songs kommen in keiner Playlist der Liste wieder
      _lpApi('POST', '/api/playlist-memory', { listId: list.id, playlistId: pl.id, append: !!pl.appended,
        tracks: tracks.map(t => t.id), ids: tracks.flatMap(t => [t.id, ...(t.variantIds || [])]) })
        .then(r => { if (r.status !== 200) console.warn('[Playlist] Song-Gedächtnis nicht gespeichert:', r.status); });
    }
    let text = I18N.t(pl.appended ? 'lp_done_extend' : 'lp_done', { n: tracks.length, name: pl.name });
    if (tracks.length < size) text += ' — ' + I18N.t(exclude.length ? 'lp_done_fewer_mem' : 'lp_done_fewer');
    _lpShow('done', { text, url: `https://open.spotify.com/playlist/${pl.id}` });
    showToast(I18N.t(pl.appended ? 'msg_lp_extended' : pl.created ? 'msg_lp_created' : 'msg_lp_updated', { name: pl.name, n: tracks.length }), 'success');
  } catch (err) {
    clearInterval(ticker);
    if (err.message === 'ABORTED' || abort.signal.aborted) {
      // Dialog ist schon zu, Hinweis kam beim Klick
    } else if (err.message === 'NOT_AUTHENTICATED') {
      _lpState = { phase: 'idle' };
      _lpSetModal(false);
      showLoginScreen();
    } else {
      // Logins von vor v1.5.2 haben die Playlist-Berechtigung noch nicht
      const text = err.message === 'RATE_LIMITED' || err.status === 429 ? I18N.t('lp_rate_limited', { when: _lpWhen(err.retryAt), n: err.collected ?? done })
        : /scope|Forbidden/i.test(err.message) ? I18N.t('toast_playlist_relogin') : I18N.t('msg_error', { error: err.message });
      _lpShow('error', { text });
      _lpEl('lp-start').textContent = I18N.t('lp_btn_retry');
      if (!_lpModalOpen()) showToast(text, 'error'); // minimiert: Fehler trotzdem sichtbar machen
    }
  } finally {
    if (_lpAbort === abort) _lpAbort = null;
  }
}
