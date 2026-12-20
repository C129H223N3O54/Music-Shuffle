/**
 * Music Shuffle — Festival-Listen: Line-up eines Festivals als Liste, täglich aktualisiert (Sync-Server, v2.3.0)
 */
'use strict';

const fs = require('fs');
const { writeAtomic } = require('./lib/json-file');
const { isPlainObject, isSpotifyId } = require('./lib/validate');

// ── Quellen ───────────────────────────────────────────────────────────────────
// Eine Quelle liefert das Line-up als Datei mit Spotify-IDs. Pro Festival-Ausgabe (uid) gibt es ein
// eigenes Line-up: Eine Liste gehört zu genau einer Ausgabe und bleibt nach dem Festival so stehen.
const SPOTIFY_ID = /(?:^|artist[/:])([A-Za-z0-9]{22})(?![A-Za-z0-9])/;
function spotifyIdOf(v) {
  if (typeof v !== 'string') return null;
  const m = SPOTIFY_ID.exec(v.trim());
  return m ? m[1] : null;
}
const cleanName = v => (typeof v === 'string' ? v.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 200) : '');

// wacken.com/fileadmin/Json/bandlist-concert.json — Liste aller Bands der laufenden Ausgabe
// (Feld festival.uid), Spotify-ID in spotifyartist. Ohne ID (z.B. lokale Acts) zählen wir nur mit.
function parseWacken(json) {
  if (!Array.isArray(json)) throw new Error('Unerwartetes Format (keine Liste)');
  const uids = new Map();
  for (const e of json) { const u = e?.festival?.uid; if (Number.isInteger(u)) uids.set(u, (uids.get(u) || 0) + 1); }
  if (!uids.size) throw new Error('Unerwartetes Format (keine Festival-Kennung)');
  const uid = [...uids].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0][0]; // die meisten Einträge, bei Gleichstand die neueste
  const bands = new Map();
  let withoutSpotify = 0;
  for (const e of json) {
    if (e?.festival?.uid !== uid) continue;
    const name = cleanName(e.artist?.title || e.title);
    const id = spotifyIdOf(e.spotifyartist);
    if (!id) { if (name) withoutSpotify++; continue; }
    if (!bands.has(id)) bands.set(id, name || id);
  }
  return { uid, bands: [...bands].map(([id, name]) => ({ id, name })), withoutSpotify };
}

function defaultSources(env = process.env) {
  return {
    wacken: { name: 'Wacken Open Air', url: env.FESTIVAL_WACKEN_URL || 'https://www.wacken.com/fileadmin/Json/bandlist-concert.json', parse: parseWacken },
  };
}

const HOUR = 3600e3;

function createFestivals({ file, sources = defaultSources(), loadData, saveData, fetchImpl = (...a) => fetch(...a), log = console,
  maxAgeMs = 22 * HOUR, retryMs = HOUR, forceFloorMs = 10 * 60000, tickMs = HOUR, maxBytes = 10 * 1024 * 1024 }) {
  let data = { sources: {} };
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); if (isPlainObject(d?.sources)) data = d; } catch {}
  const save = () => { try { writeAtomic(file, data); } catch (err) { log.warn(`[Festival] nicht gespeichert: ${err.message}`); } };
  const src = key => (Object.hasOwn(sources, key) ? sources[key] : null);
  const state = key => {
    if (!Object.hasOwn(data.sources, key)) data.sources[key] = { uid: null, checkedAt: 0, attemptAt: 0, error: null, editions: {} };
    return data.sources[key];
  };

  async function fetchSource(key) {
    const s = src(key);
    const r = await fetchImpl(s.url, { headers: { Accept: 'application/json', 'User-Agent': 'MusicShuffle (self-hosted; Line-up einmal am Tag)' },
      signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const text = await r.text();
    if (text.length > maxBytes) throw new Error('Datei zu groß');
    let json;
    try { json = JSON.parse(text); } catch { throw new Error('Kein gültiges JSON'); }
    return s.parse(json);
  }

  // Line-up holen und mit dem bekannten Stand vergleichen. force: auch wenn noch frisch (frühestens alle 10 min).
  const running = new Map();
  function refresh(key, { force = false, now = Date.now() } = {}) {
    if (!src(key)) return Promise.resolve(null);
    const st = state(key);
    const due = force ? now - st.attemptAt >= forceFloorMs
      : now - st.checkedAt >= maxAgeMs && now - st.attemptAt >= retryMs;
    if (!due) return Promise.resolve(status(key));
    if (running.has(key)) return running.get(key);
    const p = (async () => {
      st.attemptAt = now;
      try {
        const { uid: srcUid, bands, withoutSpotify } = await fetchSource(key);
        // Ausgabe: Kennung der Quelle; tauscht die Quelle unter gleicher Kennung das halbe Line-up oder mehr aus
        // (neues Jahr, gleiche Kennung), beginnt eine neue Ausgabe — die alte Liste bleibt dann so stehen.
        if (!isPlainObject(st.uidMap)) st.uidMap = {};
        const nextFree = () => Math.max(srcUid, ...Object.keys(st.editions).map(Number).filter(Number.isInteger)) + 1;
        let uid = Object.hasOwn(st.uidMap, srcUid) ? st.uidMap[srcUid] : Object.hasOwn(st.editions, srcUid) ? nextFree() : srcUid;
        const prev = Object.hasOwn(st.editions, uid) ? st.editions[uid] : null;
        if (prev && prev.bands.length >= 20) {
          const ids = new Set(bands.map(b => b.id));
          if (prev.bands.filter(b => ids.has(b.id)).length < prev.bands.length / 2) {
            uid = nextFree();
            log.log(`[Festival] ${src(key).name}: Line-up größtenteils neu — neue Ausgabe ${uid}`);
          }
        }
        st.uidMap[srcUid] = uid;
        const ed = Object.hasOwn(st.editions, uid) ? st.editions[uid] : (st.editions[uid] = { bands: [], seen: [], changes: [], createdAt: now });
        const before = new Map(ed.bands.map(b => [b.id, b]));
        const current = new Map(bands.map(b => [b.id, { id: b.id, name: b.name, since: before.get(b.id)?.since || now }]));
        const added = bands.filter(b => !before.has(b.id)).map(b => b.name);
        const gone = ed.bands.filter(b => !current.has(b.id)).map(b => b.name);
        ed.bands = [...current.values()];
        ed.seen = [...new Set([...ed.seen, ...current.keys()])];
        ed.withoutSpotify = withoutSpotify;
        if (!ed.changes.length && !before.size) ed.changes = [{ at: now, added: [], gone: [], initial: true }]; // erster Abruf ist keine „Änderung"
        else if (added.length || gone.length) { ed.changes = [...ed.changes, { at: now, added, gone }].slice(-30); ed.changedAt = now; }
        if (st.uid !== uid) log.log(`[Festival] ${src(key).name}: Ausgabe ${uid}${st.uid ? ` (vorher ${st.uid})` : ''}`);
        st.uid = uid; st.checkedAt = now; st.error = null;
        log.log(`[Festival] ${src(key).name}: ${ed.bands.length} Bands${added.length ? `, ${added.length} neu` : ''}${gone.length ? `, ${gone.length} weg` : ''}`);
      } catch (err) {
        st.error = String(err.message || err).slice(0, 200);
        log.warn(`[Festival] ${src(key).name}: Abruf fehlgeschlagen: ${st.error}`);
      }
      save();
      return status(key);
    })().finally(() => running.delete(key));
    running.set(key, p);
    return p;
  }

  function status(key, { uid = null, bands = false } = {}) {
    const s = src(key);
    if (!s) return null;
    const st = state(key);
    const u = uid ?? st.uid;
    const ed = u != null && Object.hasOwn(st.editions, u) ? st.editions[u] : null;
    return {
      source: key, name: s.name, uid: u, current: u === st.uid, checkedAt: st.checkedAt || null, error: st.error,
      count: ed ? ed.bands.length : 0, withoutSpotify: ed?.withoutSpotify || 0, changedAt: ed?.changedAt || null,
      changes: ed ? ed.changes.slice(-5) : [],
      ...(bands ? { bands: ed ? ed.bands.map(({ id, name }) => ({ id, name })) : [] } : {}),
    };
  }

  // Listen an ihr Line-up angleichen: fehlende Bands dazu (außer vom Nutzer entfernte), abgesagte raus.
  // Eigene Artists, die nie im Line-up waren, bleiben. Gibt die Zahl geänderter Listen zurück.
  function applyToLists(lists, now = Date.now()) {
    let changed = 0;
    for (const l of Array.isArray(lists) ? lists : []) {
      const f = l?.festival;
      if (!isPlainObject(f) || !src(f.source) || !Number.isInteger(f.uid) || !Array.isArray(l.artists)) continue;
      const st = data.sources[f.source];
      const ed = st && Object.hasOwn(st.editions, f.uid) ? st.editions[f.uid] : null;
      if (!ed || !ed.bands.length) continue;
      const removed = new Set((Array.isArray(f.removed) ? f.removed : []).filter(isSpotifyId));
      const current = new Set(ed.bands.map(b => b.id));
      const seen = new Set(ed.seen);
      const have = new Set(l.artists.filter(a => isSpotifyId(a?.id)).map(a => a.id));
      const before = l.artists.length;
      l.artists = l.artists.filter(a => !(seen.has(a?.id) && !current.has(a.id)));
      let touched = l.artists.length !== before;
      for (const b of ed.bands) {
        if (have.has(b.id) || removed.has(b.id)) continue;
        l.artists.push({ id: b.id, name: b.name, images: [], genres: [], uri: `spotify:artist:${b.id}`, addedAt: now });
        touched = true;
      }
      if (touched) changed++;
    }
    return changed;
  }

  // Täglich: nur Quellen, die eine Liste benutzt; danach die Listen auf dem Server angleichen
  // (der Wochenmix baut aus ihnen, die App holt sie beim nächsten Öffnen).
  async function tick(now = Date.now()) {
    const lists = loadData().lists || [];
    const used = new Set(lists.map(l => l?.festival?.source).filter(k => typeof k === 'string' && src(k)));
    for (const key of used) await refresh(key, { now });
    if (used.size) applyAndSave(now);
  }
  function applyAndSave(now = Date.now()) {
    const d = loadData();
    if (!Array.isArray(d.lists) || !applyToLists(d.lists, now)) return 0;
    saveData({ lists: d.lists });
    return 1;
  }

  let timer = null, first = null;
  return {
    refresh, status, applyToLists, applyAndSave, tick,
    list() { return Object.keys(sources).map(k => status(k)); },
    has: key => !!src(key),
    start() {
      first = setTimeout(() => tick().catch(() => {}), 2 * 60000); first.unref?.();
      timer = setInterval(() => tick().catch(() => {}), tickMs); timer.unref?.();
    },
    stop() { clearTimeout(first); clearInterval(timer); },
  };
}

module.exports = { createFestivals, parseWacken, spotifyIdOf, defaultSources };
