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
async function buildListPlaylistTracks(list, { size = PLAYLIST_SIZE, onProgress = null, signal = null } = {}) {
  const useLock = list.filters?.noRepeat !== false;
  const ctx = {
    lock: useLock ? _cloneLock(State.artistTrackHistory) : {},
    inFlight: [],          // IDs (inkl. Versionen) aller Titel der Playlist
    recentArtistIds: [],   // neuester zuerst — für den Artist-Abstand
    plays: [],             // simulierte Wiedergaben für Smart Shuffle
    now: Date.now(),
    rr: { queue: [], index: 0 },
  };
  const seen = new Set(), tracks = [], misses = new Map(), exhausted = new Set();
  let errStreak = 0, lastErr = null;
  const keyOf = s => `${s.type}:${s.type === 'genre' ? s.data : s.data.id}`;
  const view = () => ({
    ...list,
    artists: (list.artists || []).filter(a => !exhausted.has('artist:' + a.id)),
    albums:  (list.albums  || []).filter(a => !exhausted.has('album:' + a.id)),
    genres:  (list.genres  || []).filter(g => !exhausted.has('genre:' + g)),
  });

  for (let attempt = 0; tracks.length < size && attempt < size * 4 + 50; attempt++) {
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
        if (++errStreak >= PLAYLIST_MAX_ERRORS || SpotifyAPI.rateLimitedFor() > 60000) {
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

    tracks.push({ ...track, artistId });
    ctx.recentArtistIds.unshift(artistId);
    ctx.plays.push({ artistId, ts: ctx.now });
    ctx.now += track.duration_ms || 210000;
    onProgress?.(tracks.length, size);
  }
  return tracks;
}

function listPlaylistName(list) { return `Music Shuffle – ${list.name}`; }

// Schreibt die Titel in die Playlist der Liste (list.playlistId). Gibt es noch
// keine oder ist sie weg (404/403), wird eine neue angelegt und verknüpft.
async function saveListPlaylist(list, uris) {
  const name = listPlaylistName(list);
  const date = new Date().toLocaleDateString(I18N.getLang() === 'de' ? 'de-DE' : 'en-GB');
  const description = I18N.t('lp_pl_desc', { n: uris.length, list: list.name, date }).slice(0, 300);

  if (list.playlistId) {
    let ok = true;
    try { await SpotifyAPI.replacePlaylistItems(list.playlistId, uris); }
    catch (err) {
      if (![400, 403, 404].includes(err.status) || err.message === 'PREMIUM_REQUIRED') throw err;
      console.warn('[Playlist] Verknüpfte Playlist nicht beschreibbar — lege neue an:', err.message);
      ok = false;
    }
    if (ok) {
      // Name (Liste umbenannt?) + Datum aktualisieren, in der Bibliothek halten — beides optional
      await SpotifyAPI.updatePlaylistDetails(list.playlistId, { name, description }).catch(err => console.warn('[Playlist] Details:', err.message));
      await SpotifyAPI.savePlaylistToLibrary(list.playlistId).catch(err => console.warn('[Playlist] Bibliothek:', err.message));
      return { id: list.playlistId, name, created: false };
    }
  }
  // Erst leer anlegen und verknüpfen, dann befüllen — bricht das Befüllen ab,
  // nutzt der nächste Versuch dieselbe Playlist statt eine weitere anzulegen.
  const pl = await SpotifyAPI.createPlaylist(name, description, []);
  list.playlistId = pl.id;
  LS.save();
  await SpotifyAPI.replacePlaylistItems(pl.id, uris);
  return { id: pl.id, name, created: true };
}

// ── DIALOG + HINTERGRUND-CHIP ────────────────────────────────────────────────
// „Im Hintergrund": Der Dialog verschwindet, die Erzeugung läuft weiter und ein Chip
// im Toast-Stapel (unten rechts) zeigt den Fortschritt. Klick auf den Chip öffnet den
// Dialog wieder. Die App bleibt währenddessen voll bedienbar (Tab/App muss offen bleiben).
let _lpAbort = null;              // AbortController des laufenden Durchlaufs
let _lpState = { phase: 'idle' }; // idle | intro | running | saving | done | error
let _lpListId = null;             // Liste des Dialogs — bleibt, auch wenn nebenbei die aktive Liste wechselt

function _lpEl(id) { return document.getElementById(id); }
function _lpModalOpen() { return !_lpEl('modal-list-playlist').classList.contains('hidden'); }

function _lpShow(phase, { n = 0, total = PLAYLIST_SIZE, text = '', url = '' } = {}) {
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
  _lpEl('lp-min').classList.toggle('hidden', !running);
  const cancel = _lpEl('lp-cancel');
  cancel.textContent = I18N.t(phase === 'done' || phase === 'error' ? 'btn_close' : 'btn_cancel');
  cancel.disabled = phase === 'saving'; // Speichern läuft in einem Rutsch durch
  _lpRenderChip();
}

function _lpRenderChip() {
  const chip = _lpEl('lp-chip');
  const { phase, n = 0, total = PLAYLIST_SIZE, text = '' } = _lpState;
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

// Listen-Menü: neuen Durchlauf für die aktive Liste vorbereiten —
// läuft schon einer, wird der gezeigt (immer nur einer gleichzeitig).
function openListPlaylistDialog() {
  if (_lpAbort) { _lpSetModal(true); return; }
  const list = getActiveList();
  if (!list || !_buildPool(list).length) { showToast(I18N.t('toast_no_artists'), 'error'); return; }
  _lpListId = list.id;
  const name = listPlaylistName(list);
  _lpEl('lp-text').textContent   = I18N.t('lp_intro', { n: PLAYLIST_SIZE, list: list.name });
  _lpEl('lp-target').textContent = I18N.t(list.playlistId ? 'lp_target_update' : 'lp_target_new', { name });
  _lpEl('lp-start').textContent  = I18N.t(list.playlistId ? 'lp_btn_update' : 'lp_btn_create');
  _lpShow('intro');
  _lpSetModal(true);
}

// Chip: Dialog mit dem aktuellen Stand wieder öffnen
function restoreListPlaylistDialog() { _lpSetModal(true); }

function minimizeListPlaylistDialog() { _lpSetModal(false); }

// Abbrechen wirkt sofort — auch wenn gerade eine Anfrage auf das Ende einer
// Spotify-Pause wartet; der Durchlauf beendet sich danach still.
function closeListPlaylistDialog() {
  if (_lpAbort) { _lpAbort.abort(); _lpAbort = null; showToast(I18N.t('toast_lp_aborted'), 'info'); }
  _lpState = { phase: 'idle' };
  _lpSetModal(false);
}

async function runListPlaylist() {
  const list = State.lists.find(l => l.id === _lpListId) || getActiveList();
  if (!list || _lpAbort) return;
  const abort = _lpAbort = new AbortController();
  let done = 0;
  const status = () => {
    const wait = SpotifyAPI.rateLimitedFor();
    const text = wait > 0 ? I18N.t('lp_waiting', { n: done, total: PLAYLIST_SIZE, s: Math.ceil(wait / 1000) })
                          : I18N.t('lp_collecting', { n: done, total: PLAYLIST_SIZE });
    if (_lpAbort === abort) _lpShow('running', { n: done, text });
  };
  status();
  const ticker = setInterval(status, 1000); // zeigt Spotify-Pausen (429) live an
  try {
    const tracks = await buildListPlaylistTracks(list, {
      signal: abort.signal,
      onProgress: n => { done = n; status(); },
    });
    clearInterval(ticker);
    if (abort.signal.aborted) return;
    done = tracks.length;
    if (!tracks.length) throw new Error(I18N.t('lp_none'));
    _lpShow('saving', { n: tracks.length, text: I18N.t('lp_saving') });
    const pl = await saveListPlaylist(list, tracks.map(t => t.uri));
    let text = I18N.t('lp_done', { n: tracks.length, name: pl.name });
    if (tracks.length < PLAYLIST_SIZE) text += ' — ' + I18N.t('lp_done_fewer');
    _lpShow('done', { text, url: `https://open.spotify.com/playlist/${pl.id}` });
    showToast(I18N.t(pl.created ? 'msg_lp_created' : 'msg_lp_updated', { name: pl.name, n: tracks.length }), 'success');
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
      const time = new Date(err.retryAt || Date.now()).toLocaleTimeString(I18N.getLang() === 'de' ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
      const text = err.message === 'RATE_LIMITED' || err.status === 429 ? I18N.t('lp_rate_limited', { time, n: err.collected ?? done })
        : /scope|Forbidden/i.test(err.message) ? I18N.t('toast_playlist_relogin') : I18N.t('msg_error', { error: err.message });
      _lpShow('error', { text });
      _lpEl('lp-start').textContent = I18N.t('lp_btn_retry');
      if (!_lpModalOpen()) showToast(text, 'error'); // minimiert: Fehler trotzdem sichtbar machen
    }
  } finally {
    if (_lpAbort === abort) _lpAbort = null;
  }
}
