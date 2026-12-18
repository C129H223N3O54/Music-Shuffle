/* ═══════════════════════════════════════════════════════
   MUSIC SHUFFLE — js/ui.js
   Track-Listen, Shuffle-Log, Statistiken, Theme, Tastatur, PWA, Changelog-Dialog
   ═══════════════════════════════════════════════════════ */
'use strict';

import { I18N } from '../i18n.js';
import { APP_VERSION, ARTIST_FALLBACK_IMG, LS, State, escHtml } from './core.js';
import { Sync } from './sync.js';
import { setVolume, toggleFullscreen, toggleMute } from './player.js';
import { addToBlacklist, playNextFromQueue, playPrevFromHistory } from './queue.js';
import { switchActiveList } from './lists.js';
import { CHANGELOG } from './changelog.js';


// ── PWA ───────────────────────────────────────────────────────────────────────
export let _deferredPrompt = null;

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  _deferredPrompt = e;
  if (!document.getElementById('app')?.classList.contains('hidden')) showInstallBanner();
});

export function showInstallBanner() {
  if (document.getElementById('pwa-install-banner')) return;
  const banner = document.createElement('div');
  banner.id = 'pwa-install-banner';
  banner.className = 'pwa-install-banner';
  banner.innerHTML = `<p>${I18N.t('pwa_install')}</p>
    <button class="btn-primary" id="pwa-install-btn">${I18N.t('pwa_install_btn')}</button>
    <button class="pwa-install-close" id="pwa-close-btn">✕</button>`;
  document.body.appendChild(banner);
  document.getElementById('pwa-install-btn').addEventListener('click', async () => {
    if (!_deferredPrompt) return;
    _deferredPrompt.prompt();
    const r = await _deferredPrompt.userChoice;
    if (r.outcome === 'accepted') showToast(I18N.t('pwa_installed'), 'success');
    _deferredPrompt = null; banner.remove();
  });
  document.getElementById('pwa-close-btn').addEventListener('click', () => banner.remove());
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/music-shuffle/service-worker.js')
      .then(r => console.log('[SW] Registered:', r.scope))
      .catch(e => console.warn('[SW] Failed:', e));
  });
}

// ── LINKS ZU SPOTIFY (v1.10.0) ────────────────────────────────────────────────
// Developer Policy II.4 (gilt ab 7.1.2027): Inhalte als von Spotify bereitgestellt kennzeichnen,
// Metadaten und Cover brauchen einen Link zurück zu Spotify. Ein Klick auf den Link öffnet nur
// Spotify, nicht zusätzlich die Karte/Zeile darunter (siehe bindAllEvents in app.js).
const SPOTIFY_LINK_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>';
function spotifyUrl(type, id) {
  return typeof id === 'string' && /^[A-Za-z0-9]{1,64}$/.test(id) ? `https://open.spotify.com/${type}/${id}` : '';
}
export function spotifyLink(type, id, cls = '') {
  const url = spotifyUrl(type, id);
  if (!url) return '';
  const t = escHtml(I18N.t('msg_open_spotify'));
  return `<a class="sp-link ${cls}" href="${url}" target="_blank" rel="noopener noreferrer" title="${t}" aria-label="${t}">${SPOTIFY_LINK_ICON}</a>`;
}
// Bestehendes <a> (Now Playing) auf Spotify zeigen lassen — ohne ID kein Link
export function setSpotifyHref(el, type, id) {
  if (typeof el === 'string') el = document.getElementById(el);
  if (!el) return;
  const url = spotifyUrl(type, id);
  if (url) { el.href = url; el.classList.add('sp-has-link'); el.title = `${el.textContent} — ${I18N.t('msg_open_spotify')}`; }
  else { el.removeAttribute('href'); el.classList.remove('sp-has-link'); }
}

// Altersfreigabe (Developer Policy: muss angezeigt werden, darf nicht verdeckt werden) — v2.0.0
function explicitBadge() {
  const t = escHtml(I18N.t('tip_explicit'));
  return `<span class="explicit-badge" title="${t}" aria-label="${t}">E</span>`;
}

// ── TRACK ITEM ────────────────────────────────────────────────────────────────
export function createTrackItem(track, num, actions = []) {
  const item = document.createElement('div');
  item.className = 'track-item';
  const artist = track.artist || track.artists?.[0]?.name || '';
  const img    = track.albumArt || track.album?.images?.[0]?.url || '';
  item.innerHTML = `
    <span class="track-item-num">${num}</span>
    <img class="track-item-img" src="${safeUrl(img)}" alt="" />
    <div class="track-item-info">
      <div class="track-item-name" title="${escHtml(track.name)}">${track.explicit === true ? explicitBadge() : ''}${escHtml(track.name)}</div>
      <div class="track-item-artist" title="${escHtml(artist)}">${escHtml(artist)}</div>
    </div>
    <div class="track-item-actions">${spotifyLink('track', track.id, 'track-item-sp')}${actions.map(a => `<button class="btn-icon" title="${escHtml(a.title)}" aria-label="${escHtml(a.title)}">${a.icon}</button>`).join('')}</div>`;
  actions.forEach((a, i) => item.querySelectorAll('.track-item-actions .btn-icon')[i]?.addEventListener('click', e => { e.stopPropagation(); a.action(); }));
  return item;
}

// ── SHUFFLE LOG ───────────────────────────────────────────────────────────────
export function renderShuffleLog() {
  const list  = document.getElementById('shufflelog-list');
  const empty = document.getElementById('shufflelog-empty');
  if (!list) return;
  list.innerHTML = '';
  if (!State.shuffleLog.length) { empty?.classList.remove('hidden'); if (empty) empty.innerHTML = `<p>${I18N.t('log_empty')}</p>`; return; }
  empty?.classList.add('hidden');
  State.shuffleLog.forEach(entry => {
    const item = document.createElement('div');
    item.className = 'track-item';
    const time = new Date(entry.ts).toLocaleTimeString('de-DE', { hour:'2-digit', minute:'2-digit', second:'2-digit' });
    item.innerHTML = `
      <span class="track-item-num log-time">${escHtml(time)}</span>
      <div class="track-item-info">
        <div class="track-item-name">${escHtml(entry.trackName)}</div>
        <div class="log-sub">${escHtml(entry.artistName)} &nbsp;<span class="log-reason">${escHtml(entry.reason)}</span></div>
      </div>
      <div class="track-item-actions">${spotifyLink('track', entry.trackId, 'track-item-sp')}</div>`;
    list.appendChild(item);
  });
}

// ── STATS ──────────────────────────────────────────────────────────────────────
export function trackPlay(track) {
  State.stats.plays.push({ trackId: track.id, trackName: track.name, artistId: track.artistId, artistName: track.artist, ts: Date.now(), duration: track.duration || 0 });
  LS.saveStatsDebounced();
  renderStats();
}

export function renderStats() {
  const rangeEl = document.getElementById('stats-range');
  const range   = parseInt(rangeEl?.value || '30', 10);
  const since   = isNaN(range) ? 0 : Date.now() - range * 86400000;
  const plays   = State.stats.plays.filter(p => !since || p.ts >= since);

  document.getElementById('stat-total-plays').textContent = plays.length;
  document.getElementById('stat-shuffles').textContent    = State.stats.shuffles;
  const totalMs = plays.reduce((s, p) => s + (p.duration || 0), 0);
  document.getElementById('stat-total-time').textContent  = totalMs >= 3600000 ? (totalMs/3600000).toFixed(1)+'h' : Math.round(totalMs/60000)+'m';

  const artistCounts = {}, artistIds = {};
  plays.forEach(p => { if (p.artistName) { artistCounts[p.artistName] = (artistCounts[p.artistName]||0)+1; if (p.artistId) artistIds[p.artistName] = p.artistId; } });
  renderStatsBars('stats-top-artists', artistCounts, 5, artistIds);

  const songCounts = {}, songArtists = {}, songIds = {};
  plays.forEach(p => { if (!p.trackName) return; songCounts[p.trackName]=(songCounts[p.trackName]||0)+1; if(p.artistName) songArtists[p.trackName]=p.artistName; if (p.trackId) songIds[p.trackName]=p.trackId; });
  const expandBtn = document.getElementById('stats-songs-expand');
  const expanded  = expandBtn?.dataset.expanded === '1';
  renderStatsBarsWithArtist('stats-top-songs', songCounts, songArtists, expanded ? 999 : 5, songIds);
  if (expandBtn) expandBtn.textContent = expanded ? (I18N.getLang()==='de'?'Weniger':'Show less') : (I18N.getLang()==='de'?'Alle anzeigen':'Show all');

  renderSessionsChart(plays);
}

export function renderStatsBarsWithArtist(id, counts, artists, limit, ids = {}) {
  const el = document.getElementById(id);
  if (!el) return;
  const sorted = Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0, limit);
  const max    = sorted[0]?.[1] || 1;
  el.innerHTML = sorted.map(([name, count]) => `
    <div class="stat-bar-item">
      <div class="stat-bar-label">
        <span title="${escHtml(name)}">${escHtml(name)}${artists[name]?`<span class="stat-artist"> · ${escHtml(artists[name])}</span>`:''}</span>
        <span class="stat-count">${spotifyLink('track', ids[name], 'stat-sp')}${count}×</span>
      </div>
      <div class="stat-bar-track"><div class="stat-bar-fill" data-pct="${(count/max*100).toFixed(1)}"></div></div>
    </div>`).join('');
  _applyBarSizes(el);
}

// Balkengrößen per CSSOM statt style-Attribut (CSP ohne 'unsafe-inline', v2.1.2)
function _applyBarSizes(el) {
  el.querySelectorAll('[data-pct]').forEach(b => { b.style.width = `${Number(b.dataset.pct) || 0}%`; });
  el.querySelectorAll('[data-hpct]').forEach(b => { b.style.height = `${Number(b.dataset.hpct) || 0}%`; });
}

export function renderStatsBars(id, counts, limit, ids = {}) {
  const el = document.getElementById(id);
  if (!el) return;
  const sorted = Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0, limit);
  const max    = sorted[0]?.[1] || 1;
  el.innerHTML = sorted.map(([name, count]) => `
    <div class="stat-bar-item">
      <div class="stat-bar-label"><span>${escHtml(name)}</span><span>${spotifyLink('artist', ids[name], 'stat-sp')}${count}×</span></div>
      <div class="stat-bar-track"><div class="stat-bar-fill" data-pct="${(count/max*100).toFixed(1)}"></div></div>
    </div>`).join('');
  _applyBarSizes(el);
}

export function renderSessionsChart(plays) {
  const el = document.getElementById('stats-sessions');
  if (!el) return;
  const weeks = Array(8).fill(0);
  const now   = Date.now();
  plays.forEach(p => { const w = Math.floor((now - p.ts) / (7 * 86400000)); if (w < 8) weeks[7-w]++; });
  const max = Math.max(...weeks, 1);
  el.innerHTML = weeks.map((v, i) => `<div class="stats-chart-bar" data-hpct="${(v/max*100).toFixed(1)}" title="${escHtml(I18N.t('msg_week', { n: i + 1, songs: v }))}"></div>`).join('');
  _applyBarSizes(el);
}

// ── KEYBOARD ──────────────────────────────────────────────────────────────────
document.addEventListener('keydown', e => {
  if (e.target.matches('input, textarea, select, [contenteditable]')) return;
  // Browser-Shortcuts (Strg+F, Strg+P, Strg+N, Alt+…) nicht abfangen
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  // Nicht auf dem Login-Screen
  if (document.getElementById('app')?.classList.contains('hidden')) return;
  switch (e.code) {
    case 'Space':      e.preventDefault(); State.isPlaying ? State.player?.pause() : State.player?.resume(); break;
    case 'KeyN':       playNextFromQueue(); break;
    case 'KeyP':       playPrevFromHistory(); break;
    case 'KeyF':       toggleFullscreen(); break;
    case 'KeyB':       if (State.currentTrack) addToBlacklist(State.currentTrack); break;
    case 'KeyM':       toggleMute(); break;
    case 'ArrowUp':    e.preventDefault(); setVolume(State.volume + 5); break;
    case 'ArrowDown':  e.preventDefault(); setVolume(State.volume - 5); break;
    default: {
      const idx = parseInt(e.code.replace('Digit', ''), 10) - 1;
      if (/^Digit[1-9]$/.test(e.code) && State.lists[idx]) switchActiveList(State.lists[idx].id);
    }
  }
});


// ── SYNC STATUS ───────────────────────────────────────────────────────────────
export function updateSyncStatus() {
  const indicator = document.getElementById('sync-indicator');
  if (!indicator) return;
  if (!Sync.url) { indicator.style.display = 'none'; return; }
  Sync.check().then(ok => {
    indicator.title      = I18N.t(ok ? 'msg_sync_active' : 'toast_sync_fail');
    indicator.style.color = ok ? 'var(--accent)' : 'var(--text3)';
  });
}

export function updateLangBtn() {
  const label = document.getElementById('lang-label');
  if (label) label.textContent = I18N.getLang().toUpperCase();
}

// ── THEME ──────────────────────────────────────────────────────────────────
function getEffectiveTheme() {
  if (State.theme) return State.theme;
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const icon = document.getElementById('theme-icon');
  if (icon) icon.textContent = theme === 'light' ? '☀️' : '🌙';
}

// ── BARRIEREFREIHEIT (v2.0.0, Spotify Accessibility-Empfehlungen) ─────────────
// Dialoge: Fokus springt hinein, bleibt darin (Tab/Umschalt+Tab) und kehrt beim Schließen zurück.
// Icon-Buttons ohne Text bekommen ihren Tooltip als aria-label (auch nach Sprachwechsel).
const _FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea, [tabindex]:not([tabindex="-1"])';
const _visibleFocusables = el => [...el.querySelectorAll(_FOCUSABLE)].filter(x => x.offsetParent !== null);
const _modalReturn = new WeakMap();
export function openModal(el)  { el.classList.remove('hidden'); }
export function closeModal(el) { el.classList.add('hidden'); }
function _labelIconButtons(root = document) {
  root.querySelectorAll('button[title], a.btn-icon[title]').forEach(b => {
    if (b.dataset.autoLabel === undefined && b.hasAttribute('aria-label')) return; // eigenes Label
    if (/[\p{L}\p{N}]/u.test(b.textContent)) return;                                // hat sichtbaren Text
    b.setAttribute('aria-label', b.title); b.dataset.autoLabel = '1';
  });
}
export function initA11y() {
  document.querySelectorAll('.modal-overlay').forEach(m => {
    if (!m.hasAttribute('role')) m.setAttribute('role', 'dialog');
    m.setAttribute('aria-modal', 'true');
    new MutationObserver(() => {
      const open = !m.classList.contains('hidden');
      if (open && !_modalReturn.has(m)) {
        _modalReturn.set(m, document.activeElement);
        setTimeout(() => { if (!m.contains(document.activeElement)) _visibleFocusables(m)[0]?.focus(); }, 30);
      } else if (!open && _modalReturn.has(m)) {
        const back = _modalReturn.get(m); _modalReturn.delete(m);
        if (back && document.contains(back)) back.focus?.();
      }
    }).observe(m, { attributes: true, attributeFilter: ['class'] });
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Tab') return;
    const open = [...document.querySelectorAll('.modal-overlay:not(.hidden)')].pop();
    if (!open) return;
    const f = _visibleFocusables(open);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (!open.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });
  _labelIconButtons();
  let t = null;
  new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => _labelIconButtons(), 200); })
    .observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
}

export function initTheme() {
  const saved = localStorage.getItem('as_theme');
  State.theme = saved || null;
  applyTheme(getEffectiveTheme());
  // System-Theme Änderungen beobachten
  window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
    if (!State.theme) applyTheme(getEffectiveTheme());
  });
}

export function toggleTheme() {
  const current = getEffectiveTheme();
  State.theme = current === 'dark' ? 'light' : 'dark';
  localStorage.setItem('as_theme', State.theme);
  applyTheme(State.theme);
}

// ── UPDATE-HINWEIS ────────────────────────────────────────────────────────────
// Der Server meldet unter /api/health die Version der App, die er gerade ausliefert.
// Ist sie neuer als die geladene (APP_VERSION), erscheint neben der Versionsnummer
// „vX laden ↻". Klick: Service-Worker aktualisieren, Caches leeren, neu laden.
function compareVersions(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0), pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

export async function checkForUpdate() {
  const btn = document.getElementById('update-btn');
  if (!btn) return;
  const base = (Sync.url || location.origin).replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}/api/health`, { cache: 'no-store' });
    const health = res.ok ? await res.json() : null;
    const newer = health?.version && /^[\d.]+$/.test(health.version) && compareVersions(health.version, APP_VERSION) > 0;
    btn.classList.toggle('hidden', !newer);
    if (newer) btn.textContent = I18N.t('msg_update_available', { v: health.version });
  } catch { /* Server nicht erreichbar — kein Hinweis */ }
}

export async function applyUpdate() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
    if (window.caches) await Promise.all((await caches.keys()).map(k => caches.delete(k)));
  } catch { /* egal — Neuladen holt die neue Version ohnehin (network-first) */ }
  location.reload();
}

// ── CHANGELOG-DIALOG ──────────────────────────────────────────────────────────
export function showChangelog() {
  const modal   = document.getElementById('modal-changelog');
  const content = document.getElementById('changelog-content');
  if (!modal || !content) return;
  const lang = I18N.getLang();
  const L    = { added: I18N.t('changelog_added'), changed: I18N.t('changelog_changed'), fixed: I18N.t('changelog_fixed'), removed: I18N.t('changelog_removed') };

  content.innerHTML = CHANGELOG.map(entry => {
    const label   = entry.label?.[lang] || entry.label?.en || '';
    const added   = entry.added?.[lang]   || entry.added?.en   || [];
    const changed = entry.changed?.[lang] || entry.changed?.en || [];
    const fixed   = entry.fixed?.[lang]   || entry.fixed?.en   || [];
    const removed = entry.removed?.[lang] || entry.removed?.en || [];
    const MARK = { added: '+', changed: '~', fixed: '✓', removed: '−' };
    const section = (type, items) => items.length ? `
      <div class="cl-sec-title">${escHtml(L[type])}</div>
      <ul class="cl-list">
        ${items.map(i => `<li class="cl-item"><span class="cl-mark cl-${type}">${MARK[type]}</span><span>${escHtml(i)}</span></li>`).join('')}
      </ul>` : '';
    return `
      <div class="cl-entry">
        <div class="cl-head">
          <span class="cl-ver">v${escHtml(entry.version)}</span>
          <span class="cl-label">${escHtml(label)}</span>
          <span class="cl-date">${escHtml(entry.date)}</span>
        </div>
        ${section('added',   added)}
        ${section('changed', changed)}
        ${section('fixed',   fixed)}
        ${section('removed', removed)}
      </div>`;
  }).join('<hr class="cl-sep">');

  modal.classList.remove('hidden');
}



// ── TOAST ──────────────────────────────────────────────────────────────────────
export function showToast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  const toast     = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.textContent = msg;
  container.appendChild(toast);
  setTimeout(() => { toast.classList.add('removing'); setTimeout(() => toast.remove(), 400); }, 3000);
}

// ── BILD-URLS (aus core.js, v2.1.5) ───────────────────────────────────────────
// Nur echte Bild-URLs zulassen (Spotify-CDN ist https). Verhindert, dass manipulierte
// Listen-/Sync-Daten über src="…" oder url(…) Code einschleusen.
function _validImageUrl(url) {
  if (typeof url !== 'string' || !url) return '';
  if (url === ARTIST_FALLBACK_IMG) return url;
  try {
    const u = new URL(url, location.href);
    return (u.protocol === 'https:' || u.origin === location.origin) ? u.href : '';
  } catch { return ''; }
}
export function safeUrl(url) { return escHtml(_validImageUrl(url)); }        // für HTML-Attribute

// Kaputte Bilder (z.B. abgelaufene Cover-URLs): Platzhalter statt Broken-Icon.
// Ein globaler Listener ersetzt die früheren inline onerror-Attribute (CSP-tauglich).
document.addEventListener('error', e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || img.dataset.failed) return;
  img.dataset.failed = '1';
  if (img.classList.contains('artist-card-img')) img.src = ARTIST_FALLBACK_IMG;
  else img.style.background = '#282828';
}, true);
