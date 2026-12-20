/* ═══════════════════════════════════════════════════════
   MUSIC SHUFFLE — js/festival.js
   Festival-Listen (v2.3.0): Line-up als Liste — Wacken automatisch
   über den Server (täglich), andere Festivals per eingefügtem Text
   ═══════════════════════════════════════════════════════ */
'use strict';

import { I18N } from '../i18n.js';
import { SpotifyAPI } from '../spotify-api.js';
import { LS, State, defaultFilters, escHtml, isSpotifyId } from './core.js';
import { Sync } from './sync.js';
import { getActiveList, renderAlbumGrid, renderArtistGrid, renderGenreTags, renderLists, updateFiltersUI } from './lists.js';
import { safeUrl, showToast, spotifyLink } from './ui.js';

export const FESTIVAL_SOURCES = { wacken: 'Wacken Open Air' };
const SEEN_KEY = 'as_festival_seen';
const NEW_DAYS = 14;
const _status = {}; // letzter Stand vom Server pro Quelle (für die Info-Zeile)

const _api = (method, path, timeout = 8000) => SpotifyAPI.syncFetch(path, { method, baseUrl: Sync.url, timeout });
const _seen = () => { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '{}') || {}; } catch { return {}; } };
const _setSeen = (key, at) => { const s = _seen(); s[key] = at; try { localStorage.setItem(SEEN_KEY, JSON.stringify(s)); } catch {} };
const _fmtDate = ts => new Date(ts).toLocaleString(I18N.getLang() === 'en' ? 'en-GB' : 'de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const _names = (arr, max = 4) => arr.slice(0, max).join(', ') + (arr.length > max ? ` +${arr.length - max}` : '');

function _renderAll() { renderLists(); renderArtistGrid(); renderAlbumGrid(); renderGenreTags(); updateFiltersUI(); renderFestivalInfo(); }

// Liste neu anlegen und aktiv schalten
function _addList(list) {
  State.lists.push(list);
  State.activeListId = list.id;
  LS.save(); _renderAll();
}

// Lokalen Stand hochladen (der Server gleicht dabei die Festival-Listen an) und den Server-Stand übernehmen
async function _reloadLists() {
  await Sync.save();
  if (await Sync.load()) _renderAll();
}

// Ist eine Band neu (vom Server ergänzt, jünger als 14 Tage)?
export function isNewFestivalArtist(a) { return Number.isFinite(a?.addedAt) && Date.now() - a.addedAt < NEW_DAYS * 86400e3; }

// ── Info-Zeile über dem Künstler-Raster ─────────────────────────────────────
export function renderFestivalInfo() {
  const el = document.getElementById('festival-info');
  if (!el) return;
  const f = getActiveList()?.festival;
  document.getElementById('festival-refresh-btn')?.classList.toggle('hidden', !f);
  if (!f || !FESTIVAL_SOURCES[f.source]) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  const st = _status[f.source];
  const parts = [`🎪 ${escHtml(FESTIVAL_SOURCES[f.source])}`];
  if (st && st.uid !== f.uid) parts.push(escHtml(I18N.t('fest_info_done')));
  else {
    parts.push(escHtml(I18N.t('fest_info_auto')));
    if (st?.checkedAt) parts.push(escHtml(I18N.t('fest_info_checked', { date: _fmtDate(st.checkedAt) })));
    if (st?.error) parts.push(`<span class="fest-err">${escHtml(I18N.t('fest_info_error'))}</span>`);
  }
  el.innerHTML = parts.map(p => `<span>${p}</span>`).join('<span>·</span>');
  el.classList.remove('hidden');
}

// ── Neue Liste aus dem Wacken-Line-up ───────────────────────────────────────
function _defaultYear() { const d = new Date(); return d.getMonth() >= 7 ? d.getFullYear() + 1 : d.getFullYear(); } // ab August: nächstes Festival

export async function createFestivalList(source, name, statusEl) {
  if (!Sync.url) { showToast(I18N.t('fest_need_server'), 'error'); return false; }
  if (statusEl) { statusEl.textContent = I18N.t('fest_loading'); statusEl.classList.remove('hidden', 'lp-error'); }
  const st = await _api('GET', `/api/festival?${new URLSearchParams({ source })}`, 45000);
  if (!st?.bands?.length) {
    if (statusEl) { statusEl.textContent = I18N.t('fest_load_fail'); statusEl.classList.add('lp-error'); }
    return false;
  }
  _status[source] = st;
  const list = {
    id: 'list_' + Date.now(),
    name: name.trim() || `${FESTIVAL_SOURCES[source]} ${_defaultYear()}`,
    artists: st.bands.filter(b => isSpotifyId(b.id)).map(b => ({ id: b.id, name: b.name, images: [], genres: [], uri: `spotify:artist:${b.id}` })),
    albums: [], genres: [], filters: defaultFilters(),
    festival: { source, uid: st.uid, removed: [] },
  };
  _setSeen(`${source}:${st.uid}`, st.changedAt || st.checkedAt || Date.now());
  _addList(list);
  showToast(I18N.t(st.withoutSpotify ? 'fest_created_skipped' : 'fest_created', { name: list.name, n: list.artists.length, m: st.withoutSpotify }), 'success');
  fillMissingArtistImages(list);
  return true;
}

// ── Beim Öffnen: Gibt es Neues im Line-up? ──────────────────────────────────
let _checking = false;
export async function checkFestivalUpdates() {
  const lists = (State.lists || []).filter(l => l.festival && FESTIVAL_SOURCES[l.festival.source]);
  if (!Sync.url || !lists.length || _checking) return;
  _checking = true;
  try {
    const r = await _api('GET', '/api/festivals');
    if (!Array.isArray(r?.sources)) return;
    for (const s of r.sources) if (s?.source) _status[s.source] = s;
    const seen = _seen();
    const news = [];
    for (const l of lists) {
      const st = _status[l.festival.source];
      const key = `${l.festival.source}:${l.festival.uid}`;
      if (!st || st.uid !== l.festival.uid || !st.changedAt) continue;
      const since = seen[key] || 0;
      if (st.changedAt <= since) continue;
      const ch = (st.changes || []).filter(c => c.at > since && !c.initial);
      const added = ch.flatMap(c => c.added), gone = ch.flatMap(c => c.gone);
      if (!news.some(n => n.key === key)) news.push({ key, at: st.changedAt, name: FESTIVAL_SOURCES[l.festival.source], added, gone });
    }
    if (news.length) {
      await _reloadLists();
      for (const n of news) {
        _setSeen(n.key, n.at);
        const msg = [n.added.length ? I18N.t('fest_new', { name: n.name, n: n.added.length, bands: _names(n.added) }) : '',
          n.gone.length ? I18N.t('fest_gone', { n: n.gone.length, bands: _names(n.gone) }) : ''].filter(Boolean).join(' · ');
        if (msg) showToast(msg, 'success');
      }
      for (const l of State.lists) if (l.festival) fillMissingArtistImages(l);
    }
    renderFestivalInfo();
  } finally { _checking = false; }
}

// Optionen → „Line-up jetzt prüfen"
export async function refreshActiveFestival() {
  const l = getActiveList();
  if (!l?.festival || !Sync.url) return;
  showToast(I18N.t('fest_checking'), 'info');
  await Sync.save();
  const st = await _api('POST', `/api/festival/refresh?${new URLSearchParams({ source: l.festival.source })}`, 45000);
  if (!st) { showToast(I18N.t('fest_load_fail'), 'error'); return; }
  _status[l.festival.source] = st;
  const before = _seen()[`${l.festival.source}:${l.festival.uid}`] || 0;
  if (st.changedAt && st.changedAt > before) await checkFestivalUpdates();
  else { if (await Sync.load()) _renderAll(); showToast(I18N.t(st.error ? 'fest_load_fail' : 'fest_no_change', { n: st.count }), st.error ? 'error' : 'info'); }
  renderFestivalInfo();
}

// Vom Nutzer entfernte Band merken — die tägliche Aktualisierung fügt sie sonst wieder hinzu
export function rememberFestivalRemoval(list, artistId) {
  if (!list?.festival || !isSpotifyId(artistId)) return;
  if (!list.festival.removed.includes(artistId)) list.festival.removed.push(artistId);
}
export function forgetFestivalRemoval(list, artistId) {
  if (list?.festival) list.festival.removed = list.festival.removed.filter(id => id !== artistId);
}

// ── Bilder nachladen ────────────────────────────────────────────────────────
// Das Line-up liefert nur Namen + Spotify-IDs. Bilder holen wir einzeln, gemächlich und höchstens 200 pro Lauf;
// bei einer Spotify-Sperre hören wir auf und versuchen es beim nächsten Öffnen wieder.
let _filling = false;
export async function fillMissingArtistImages(list, { max = 200, pauseMs = 300 } = {}) {
  if (_filling || !list) return 0;
  _filling = true;
  let done = 0;
  try {
    const todo = list.artists.filter(a => !a.images?.length && !a.noImage).slice(0, max);
    for (const a of todo) {
      let r;
      try { r = await SpotifyAPI.getArtist(a.id); } catch { break; }
      if (!r) break;
      if (Array.isArray(r.images) && r.images.length) a.images = r.images.slice(0, 3).map(i => ({ url: i.url, width: i.width, height: i.height }));
      else a.noImage = true; // nicht jedes Mal neu fragen (nur im Speicher, normalizeList lässt es weg)
      if (Array.isArray(r.genres) && r.genres.length && !a.genres?.length) a.genres = r.genres.slice(0, 5);
      done++;
      if (done % 15 === 0 && getActiveList() === list) renderArtistGrid();
      await new Promise(res => setTimeout(res, pauseMs));
    }
  } finally {
    _filling = false;
    if (done) { LS.save(); if (getActiveList() === list) renderArtistGrid(); }
  }
  return done;
}

// ── Line-up als Text einfügen (jedes Festival) ──────────────────────────────
export function parseLineupText(text) {
  const seen = new Set();
  return String(text || '')
    .split(/[\n\r,;•·|]+|\s+[-–—/]\s+/)
    .map(s => s.replace(/\(\s*[A-Z]{2,3}(\s*\/\s*[A-Z]{2,3})*\s*\)/g, '') // Länderkürzel (DE), (US/UK)
      .replace(/^[\s*+#\d.)-]+/, '').replace(/[\s*+]+$/, '').replace(/\s+/g, ' ').trim())
    .filter(s => s.length >= 1 && s.length <= 100)
    .filter(s => { const k = s.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 300);
}
// Vergleich von Bandnamen: Groß/klein, Akzente, Sonderzeichen und „The" egal
export const normBandName = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/&/g, 'and').replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, '');

let _lineupTarget = null; // { listId } oder { newName }
let _lineupResults = [];
let _lineupAbort = false;

export function openLineupModal(target) {
  _lineupTarget = target; _lineupResults = []; _lineupAbort = false;
  document.getElementById('lineup-text').value = '';
  document.getElementById('lineup-text').classList.remove('hidden');
  document.getElementById('lineup-results').classList.add('hidden');
  document.getElementById('lineup-status').classList.add('hidden');
  document.getElementById('lineup-search').classList.remove('hidden');
  document.getElementById('lineup-search').disabled = false;
  document.getElementById('lineup-apply').classList.add('hidden');
  document.getElementById('modal-lineup').classList.remove('hidden');
  setTimeout(() => document.getElementById('lineup-text').focus(), 50);
}

function _closeLineup() { _lineupAbort = true; document.getElementById('modal-lineup').classList.add('hidden'); }

async function _searchLineup() {
  const names = parseLineupText(document.getElementById('lineup-text').value);
  const status = document.getElementById('lineup-status');
  if (!names.length) { status.textContent = I18N.t('lineup_empty'); status.classList.remove('hidden'); status.classList.add('lp-error'); return; }
  const btn = document.getElementById('lineup-search');
  btn.disabled = true; _lineupAbort = false;
  status.classList.remove('hidden', 'lp-error');
  const existing = new Set((_lineupTarget?.listId ? State.lists.find(l => l.id === _lineupTarget.listId)?.artists || [] : []).map(a => a.id));
  _lineupResults = [];
  let stopped = false;
  for (let i = 0; i < names.length; i++) {
    if (_lineupAbort) return;
    status.textContent = I18N.t('lineup_progress', { i: i + 1, n: names.length });
    let items;
    try { items = await SpotifyAPI.searchArtists(names[i], 5); } catch { stopped = true; break; }
    const want = normBandName(names[i]);
    const exact = items.filter(a => normBandName(a.name) === want);
    const hit = exact[0] || items[0] || null;
    _lineupResults.push({ input: names[i], artist: hit, sure: exact.length === 1 || (exact.length > 1 && exact[0] === items[0]),
      have: !!hit && existing.has(hit.id) });
    await new Promise(r => setTimeout(r, 150));
  }
  status.textContent = stopped ? I18N.t('lineup_stopped', { i: _lineupResults.length, n: names.length }) : I18N.t('lineup_done');
  _renderLineupResults();
}

function _renderLineupResults() {
  const box = document.getElementById('lineup-results');
  box.innerHTML = _lineupResults.map((r, i) => {
    const a = r.artist;
    if (!a) return `<div class="lineup-row lineup-none"><input type="checkbox" disabled /><div class="lineup-names"><div class="lineup-found">${escHtml(r.input)}</div><div class="lineup-input">${escHtml(I18N.t('lineup_not_found'))}</div></div></div>`;
    const img = safeUrl(a.images?.[a.images.length - 1]?.url || a.images?.[0]?.url || '');
    const note = r.have ? I18N.t('lineup_have') : r.sure ? '' : I18N.t('lineup_unsure', { input: r.input });
    return `<label class="lineup-row${r.sure ? '' : ' lineup-unsure'}">
      <input type="checkbox" data-i="${i}" ${r.sure && !r.have ? 'checked' : ''} ${r.have ? 'disabled' : ''} />
      ${img ? `<img src="${img}" alt="" />` : ''}
      <div class="lineup-names"><div class="lineup-found">${escHtml(a.name)}</div>${note ? `<div class="lineup-input">${escHtml(note)}</div>` : ''}</div>
      ${spotifyLink('artist', a.id, 'search-sp')}
    </label>`;
  }).join('');
  box.classList.remove('hidden');
  document.getElementById('lineup-text').classList.add('hidden');
  document.getElementById('lineup-search').classList.add('hidden');
  const apply = document.getElementById('lineup-apply');
  apply.classList.remove('hidden');
  const upd = () => { apply.textContent = I18N.t('lineup_apply', { n: box.querySelectorAll('input[type=checkbox]:checked').length }); };
  box.onchange = upd; upd();
}

function _applyLineup() {
  const picked = [...document.querySelectorAll('#lineup-results input[type=checkbox]:checked')]
    .map(cb => _lineupResults[Number(cb.dataset.i)]?.artist).filter(a => a && isSpotifyId(a.id));
  if (!picked.length) { _closeLineup(); return; }
  let list = _lineupTarget?.listId ? State.lists.find(l => l.id === _lineupTarget.listId) : null;
  const isNew = !list;
  if (isNew) list = { id: 'list_' + Date.now(), name: _lineupTarget?.newName?.trim() || I18N.t('lineup_default_name'), artists: [], albums: [], genres: [], filters: defaultFilters() };
  let added = 0;
  for (const a of picked) {
    if (list.artists.some(x => x.id === a.id)) continue;
    list.artists.push({ id: a.id, name: a.name, images: a.images || [], genres: a.genres || [], uri: a.uri || `spotify:artist:${a.id}` });
    forgetFestivalRemoval(list, a.id);
    added++;
  }
  if (isNew) _addList(list); else { LS.save(); _renderAll(); }
  _closeLineup();
  showToast(I18N.t('lineup_added', { n: added, name: list.name }), 'success');
}

export function setupFestivalUI() {
  document.getElementById('lineup-cancel').addEventListener('click', _closeLineup);
  document.getElementById('lineup-search').addEventListener('click', () => { _searchLineup().catch(() => {}); });
  document.getElementById('lineup-apply').addEventListener('click', _applyLineup);
  const src = document.getElementById('new-list-source');
  if (src) {
    const wk = src.querySelector('option[value="wacken"]');
    if (wk && !Sync.url) wk.disabled = true; // Wacken braucht den Server
  }
}
