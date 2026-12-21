/* ═══════════════════════════════════════════════════════
   MUSIC SHUFFLE — js/queue.js
   Abspielen, Queue, Verlauf, Blacklist, Playlist aus dem Verlauf, Fehleranzeige.
   Nur im Browser. Die Auswahl-Logik (welcher Song als Nächstes) steht in
   js/shuffle.js und wird auch vom Server genutzt.
   ═══════════════════════════════════════════════════════ */
'use strict';

import { I18N } from '../i18n.js';
import { SpotifyAPI } from '../spotify-api.js';
import { LS, State } from './core.js';
import { isOwnDevice, loadDevices, reconnectPlayer } from './player.js';
import { _buildPool, chooseSource, fetchTrackFor, lockTrackForArtist } from './shuffle.js';
import { getActiveList } from './lists.js';
import { _lpWhen } from './playlist-ui.js';
import { createTrackItem, showToast, trackPlay } from './ui.js';
import { showLoginScreen } from '../app.js';


export async function doShuffle() {
  const list = getActiveList();
  if (!list || !_buildPool(list).length) { showToast(I18N.t('toast_no_artists'), 'error'); return; }
  resetQueueForActiveList();

  animateDice();
  State.stats.shuffles++;
  LS.save();

  try {
    const source = chooseSource(list);
    const { track, artistName, reason } = await fetchTrackFor(source, list);
    if (track) {
      State.shuffleLog.unshift({ trackId: track.id, trackName: track.name, artistName, reason, ts: Date.now() });
      if (State.shuffleLog.length > 20) State.shuffleLog.pop();
    }

    if (!track) {
      // Kein Track, weil Spotify gerade sperrt (manche Suchen fangen den 429 ab)? Dann die
      // Sperr-Meldung mit Ende zeigen und danach neu versuchen — nicht „kein Track gefunden“
      if (SpotifyAPI.rateLimitedFor() > 0) { handlePlaybackError(Object.assign(new Error('Rate limit'), { quota: SpotifyAPI.quotaBlocked() })); return; }
      showToast(I18N.t('toast_no_track'), 'info'); return;
    }
    if (State.autoSkip && track.duration_ms && track.duration_ms < State.autoSkipMin * 1000) {
      showToast(I18N.t('msg_autoskip', { s: Math.round(track.duration_ms / 1000) }), 'info');
      setTimeout(() => doShuffle(), 500); return;
    }

    // Track sofort in die Sperre eintragen (nicht erst beim Abspielen via checkAndAddToHistory).
    // Verhindert dass fillQueue oder ein schneller nächster Shuffle denselben Track nochmal zieht.
    lockTrackForArtist(track, list.filters);

    await playTrack(track);
    setTimeout(() => fillQueue(), 20000);
  } catch (err) { handlePlaybackError(err); }
}

export async function playTrack(track) {
  if (!State.activeDeviceId) { showToast(I18N.t('toast_device_none'), 'error'); return; }
  try {
    await SpotifyAPI.playTrack(track.uri, State.activeDeviceId);
  } catch (err) {
    // 404 = Spotify kennt das Gerät nicht mehr. Passiert, wenn der Browser den Tab
    // eingefroren hat (Back-Forward-Cache, Energiesparen) und die SDK-Verbindung weg ist.
    if (err.status === 404 && isOwnDevice(State.activeDeviceId)) {
      showToast(I18N.t('toast_reconnecting'), 'info');
      const newId = await reconnectPlayer('404 beim Abspielen');
      if (newId) {
        try { await SpotifyAPI.playTrack(track.uri, newId); return; }
        catch (err2) { handlePlaybackError(err2); return; }
      }
      showToast(I18N.t('toast_reconnect_failed'), 'error');
      return;
    }
    if (err.status === 404) { loadDevices(); showToast(I18N.t('toast_device_gone'), 'error'); return; }
    handlePlaybackError(err);
  }
}

// Vorgeladene Titel gehören zu einer Liste. Nach einem Listenwechsel sind sie ungültig (v2.3.1).
export function resetQueueForActiveList() {
  if (State.queueListId === State.activeListId) return;
  State.queue = [];
  State.queueListId = State.activeListId;
  renderQueue();
}

export async function fillQueue() {
  const list = getActiveList();
  if (!list || !_buildPool(list).some(p => p.type !== 'genre')) return;
  resetQueueForActiveList();

  const needed = 2 - State.queue.length;
  for (let i = 0; i < needed; i++) {
    let track = null;
    try {
      const source = chooseSource(list, { forQueue: true });
      if (source) ({ track } = await fetchTrackFor(source, list));
    } catch {}
    if (State.activeListId !== list.id) return; // Liste inzwischen gewechselt → Titel verwerfen
    if (track && !State.queue.find(q => q.id === track.id)) {
      State.queue.push(track);
      // WICHTIG: Track sofort provisorisch in die Sperre eintragen, damit der nächste
      // getRandomTrack-Aufruf (für die Queue ODER den nächsten Shuffle) ihn nicht erneut zieht.
      lockTrackForArtist(track, list.filters);
      renderQueue();
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  renderQueue();
}

export async function playNextFromQueue() {
  resetQueueForActiveList();
  if (State.queue.length) {
    const track = State.queue.shift();
    renderQueue();
    await playTrack(track);
    setTimeout(() => fillQueue(), 5000);
    return;
  }
  await doShuffle();
}

export async function playPrevFromHistory() {
  if (State.history.length < 2) return;
  const prev = State.history[1];
  if (prev) await playTrack(prev);
}

// ── HISTORY ───────────────────────────────────────────────────────────────────
export function checkAndAddToHistory(track) {
  if (State.history[0]?.id === track.id) return;
  State.history.unshift({ ...track });
  if (State.history.length > 20) State.history.pop();
  State.historyIds.add(track.id);
  // Artist-Track-History pflegen
  if (track.artistId) {
    if (!State.artistTrackHistory[track.artistId]) State.artistTrackHistory[track.artistId] = [];
    if (!State.artistTrackHistory[track.artistId].includes(track.id)) {
      State.artistTrackHistory[track.artistId].push(track.id);
      LS.saveTrackHistoryDebounced();
    }
  }
  renderHistory();
  trackPlay(track);
}

export function renderHistory() {
  const list  = document.getElementById('history-list');
  const empty = document.getElementById('history-empty');
  list.innerHTML = '';
  if (!State.history.length) {
    empty?.classList.remove('hidden');
    if (empty) empty.innerHTML = `<p>${I18N.t('history_empty')}</p>`;
    return;
  }
  empty?.classList.add('hidden');
  State.history.forEach((track, idx) => {
    const item = createTrackItem(track, idx, [{ icon: '▶', title: I18N.t('msg_play'), action: () => playTrack(track) }, { icon: '🚫', title: I18N.t('msg_add_blacklist'), action: () => addToBlacklist(track) }]);
    if (track.id === State.currentTrack?.id) item.classList.add('playing');
    list.appendChild(item);
  });
}

// ── QUEUE ──────────────────────────────────────────────────────────────────────
export function renderQueue() {
  const list  = document.getElementById('queue-list');
  const empty = document.getElementById('queue-empty');
  list.innerHTML = '';
  if (!State.queue.length) {
    empty?.classList.remove('hidden');
    if (empty) empty.innerHTML = `<p>${I18N.t('queue_empty')}</p><small>${I18N.t('queue_empty_sub')}</small>`;
    return;
  }
  empty?.classList.add('hidden');
  State.queue.forEach((track, idx) => {
    const item = createTrackItem(track, idx + 1, [{ icon: '✕', title: I18N.t('msg_remove'), action: () => { State.queue.splice(idx, 1); renderQueue(); } }]);
    item.addEventListener('click', e => {
      if (e.target.closest('.track-item-actions')) return;
      State.queue.splice(idx, 1); renderQueue(); playTrack(track);
    });
    list.appendChild(item);
  });
}

// ── BLACKLIST ──────────────────────────────────────────────────────────────────
export function addToBlacklist(track) {
  if (!track || State.blacklist.find(b => b.id === track.id)) return;
  State.blacklist.push({ id: track.id, name: track.name, artist: track.artist, albumArt: track.albumArt });
  LS.saveBlacklistDebounced(); renderBlacklist();
  showToast(I18N.t('msg_blacklisted', { name: track.name }), 'info');
  playNextFromQueue();
}

export async function addAlbumToBlacklist() {
  const track = State.currentTrack;
  if (!track) return;
  // Album-ID aus dem aktuellen Track holen
  const albumId = track.albumId || null;
  if (!albumId) {
    // Fallback: nur aktuellen Track blacklisten
    addToBlacklist(track);
    return;
  }
  try {
    const tracks = await SpotifyAPI.getAlbumTracks(albumId);
    if (!tracks.length) throw new Error('Album nicht ladbar');
    let added = 0;
    tracks.forEach(t => {
      if (!State.blacklist.find(b => b.id === t.id)) {
        State.blacklist.push({ id: t.id, name: t.name, artist: track.artist, albumArt: track.albumArt });
        added++;
      }
    });
    LS.saveBlacklistDebounced(); renderBlacklist();
    showToast(I18N.t('msg_album_blacklisted', { name: track.album, n: added }), 'info');
    if (added > 0) playNextFromQueue();
  } catch (err) {
    showToast(I18N.t('msg_album_load_failed', { error: err.message }), 'error');
  }
}

function removeFromBlacklist(trackId) {
  State.blacklist = State.blacklist.filter(b => b.id !== trackId);
  LS.saveBlacklistDebounced(); renderBlacklist();
}

export function renderBlacklist() {
  const list  = document.getElementById('blacklist-list');
  const empty = document.getElementById('blacklist-empty');
  list.innerHTML = '';
  if (!State.blacklist.length) {
    empty?.classList.remove('hidden');
    if (empty) empty.innerHTML = `<p>${I18N.t('blacklist_empty')}</p><small>${I18N.t('blacklist_empty_sub')}</small>`;
    return;
  }
  empty?.classList.add('hidden');
  State.blacklist.forEach((track, idx) => {
    list.appendChild(createTrackItem(track, idx + 1, [{ icon: '✕', title: I18N.t('msg_remove'), action: () => removeFromBlacklist(track.id) }]));
  });
  document.getElementById('blacklist-toggle').checked = State.blacklistEnabled;
}

// ── PLAYLIST FROM HISTORY ─────────────────────────────────────────────────────
export async function createPlaylistFromHistory() {
  if (!State.history.length) { showToast(I18N.t('msg_history_empty'), 'info'); return; }
  const name = `Music Shuffle — ${new Date().toLocaleDateString('de-DE')}`;
  const uris = [...new Set(State.history.map(t => t.uri).filter(Boolean))];
  try {
    showToast(I18N.t('toast_playlist_creating'), 'info');
    await SpotifyAPI.createPlaylist(name, 'Erstellt von Music Shuffle', uris);
    showToast(I18N.t('msg_playlist_created', { name, n: uris.length }), 'success');
  } catch (err) {
    if (err.message === 'NOT_AUTHENTICATED') { showLoginScreen(); return; }
    // Logins von vor v1.5.2 haben die Playlist-Berechtigung noch nicht
    if (/scope|Forbidden/i.test(err.message)) showToast(I18N.t('toast_playlist_relogin'), 'error');
    else showToast(I18N.t('msg_error', { error: err.message }), 'error');
  }
}

// ── ERROR ──────────────────────────────────────────────────────────────────────
let _rateLimitRetryTimer = null;

// Geplanten Neuversuch nach einer Spotify-Pause verwerfen (z.B. wenn die Sperre vorbei ist)
export function cancelRateLimitRetry() {
  clearTimeout(_rateLimitRetryTimer);
  _rateLimitRetryTimer = null;
}

function handlePlaybackError(err) {
  if (err.message === 'PREMIUM_REQUIRED') {
    showToast(I18N.t('toast_premium'), 'error');
  } else if (err.message === 'NOT_AUTHENTICATED') {
    showLoginScreen();
  } else if (err.message?.includes('No active device')) {
    showToast(I18N.t('toast_device_none'), 'error');
  } else if (err.quota || err.message?.includes('Rate limit') || err.message?.includes('Quota exceeded')) {
    if (_rateLimitRetryTimer) return;
    // Nicht vor Ende der Spotify-Pause erneut versuchen (sonst nur Fehlermeldungen im 35-s-Takt)
    const delay = Math.max(35000, SpotifyAPI.rateLimitedFor() + 1000);
    // Kontingent aufgebraucht bzw. längere Pause: sagen, wann der nächste Versuch kommt
    const when = _lpWhen(Date.now() + delay);
    showToast(err.quota ? I18N.t('msg_quota', { when }) : delay > 60000 ? I18N.t('msg_rate_limit_until', { when }) : I18N.t('msg_rate_limit'), 'info');
    console.warn(`[Playback] Rate limit — retry in ${Math.round(delay / 1000)}s`);
    _rateLimitRetryTimer = setTimeout(() => {
      _rateLimitRetryTimer = null;
      console.log('[Playback] Rate limit retry…');
      doShuffle();
    }, delay);
  } else {
    showToast(I18N.t('msg_error', { error: err.message }), 'error');
    console.error('[Playback Error]', err);
  }
}

// ── DICE ANIMATION ────────────────────────────────────────────────────────────
function animateDice() {
  document.querySelectorAll('.btn-shuffle-big').forEach(btn => {
    btn.classList.add('rolling');
    setTimeout(() => btn.classList.remove('rolling'), 600);
  });
}
