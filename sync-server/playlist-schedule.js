/**
 * Music Shuffle — Wochenmix: Playlist für unterwegs nach Zeitplan (Sync-Server)
 */
'use strict';

const fs = require('fs');
const { writeAtomic } = require('./lib/json-file');
const { isPlainObject, isListId, inputError: jobError } = require('./lib/validate');

// ── Wochenmix (v2.0.0) ────────────────────────────────────────────────────────
// Pro Liste ein Zeitplan: Wochentag + Stunde in der Zeitzone des Nutzers. Zur Zeit baut der Server
// die Playlist selbst — mit der aktuellen Liste, Blacklist und Song-Sperre vom Server und den beim
// Speichern gewählten Einstellungen. Läuft gerade ein anderer Job, wird es beim nächsten Takt versucht.
// data/playlist-schedule.json
function nextRunAt(weekday, hour, tz, from = Date.now()) {
  let fmt;
  try { fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }); }
  catch { fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }); }
  const days = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const start = Math.floor(from / 3600e3) * 3600e3 + 3600e3; // nächste volle Stunde (UTC-Stunden = überall volle Stunden, bis auf halbe Zonen)
  for (let t = start; t < start + 8 * 24 * 3600e3; t += 3600e3) {
    const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map(x => [x.type, x.value]));
    if (days[p.weekday] === weekday && Number(p.hour) === hour) return t;
  }
  return start + 7 * 24 * 3600e3;
}

function createPlaylistSchedule({ file, jobs, buildInput, log = console, tickMs = 5 * 60000 }) {
  let data = { schedules: {} };
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); if (isPlainObject(d?.schedules)) data = d; } catch {}
  const save = () => {
    try { writeAtomic(file, data); } catch (err) { log.warn(`[Plan] Zeitplan nicht gespeichert: ${err.message}`); }
  };
  const pub = s => { const { cover, settings, ...rest } = s; return rest; };
  function list() { return Object.values(data.schedules).map(pub); }
  function put(b, user) {
    if (!isPlainObject(b) || !isListId(b.listId)) throw jobError('BAD_INPUT', 'listId fehlt');
    const weekday = Number.isInteger(b.weekday) && b.weekday >= 0 && b.weekday <= 6 ? b.weekday : 1;
    const hour = Number.isInteger(b.hour) && b.hour >= 0 && b.hour <= 23 ? b.hour : 3;
    let tz = typeof b.tz === 'string' && b.tz.length <= 64 ? b.tz : 'UTC';
    try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch { tz = 'UTC'; }
    const s = {
      listId: b.listId, user, weekday, hour, tz,
      mode: ['update', 'extend', 'roll'].includes(b.mode) ? b.mode : 'roll',
      size: [25, 50, 100, 250, 500].includes(b.size) ? b.size : 50,
      recent: [0, 3, 6, 12].includes(b.recent) ? b.recent : 0,
      settings: isPlainObject(b.settings) ? { smartShuffle: b.settings.smartShuffle !== false, roundRobin: b.settings.roundRobin === true,
        autoSkip: b.settings.autoSkip === true, autoSkipMin: Math.min(Math.max(Number(b.settings.autoSkipMin) || 60, 0), 600) } : {},
      blacklistEnabled: b.blacklistEnabled !== false,
      lang: b.lang === 'en' ? 'en' : 'de',
      market: typeof b.market === 'string' && /^[A-Z]{2}$/.test(b.market) ? b.market : 'DE',
      cover: typeof b.cover === 'string' && b.cover.length <= 350000 && /^[A-Za-z0-9+/=]+$/.test(b.cover) ? b.cover : null,
      createdAt: (Object.hasOwn(data.schedules, b.listId) && data.schedules[b.listId].createdAt) || Date.now(),
      lastRun: (Object.hasOwn(data.schedules, b.listId) && data.schedules[b.listId].lastRun) || null,
    };
    s.nextRun = nextRunAt(weekday, hour, tz);
    data.schedules[b.listId] = s;
    save();
    log.log(`[Plan] Wochenmix für Liste ${b.listId}: ${s.mode}, nächster Lauf ${new Date(s.nextRun).toISOString()}`);
    return pub(s);
  }
  function remove(listId) { if (isListId(listId) && Object.hasOwn(data.schedules, listId)) { delete data.schedules[listId]; save(); } }
  function clear() { data = { schedules: {} }; save(); }
  function tick(now = Date.now()) {
    for (const s of Object.values(data.schedules)) {
      if (now < s.nextRun || jobs.active()) continue;
      let input;
      try { input = buildInput(s); } catch (err) { input = null; log.warn(`[Plan] Liste ${s.listId}: ${err.message}`); }
      s.lastRun = now; s.nextRun = nextRunAt(s.weekday, s.hour, s.tz, now);
      if (input) {
        try { jobs.start(input, { user: s.user, scheduled: true }); log.log(`[Plan] Wochenmix für „${input.list.name}" gestartet`); }
        catch (err) { log.warn(`[Plan] Start fehlgeschlagen: ${err.message}`); }
      } else s.lastError = 'LIST_MISSING';
      save();
      break; // ein Job gleichzeitig
    }
  }
  let timer = null;
  return { list, put, remove, clear, tick, start() { timer = setInterval(() => tick(), tickMs); timer.unref?.(); }, stop() { clearInterval(timer); } };
}

module.exports = { createPlaylistSchedule, nextRunAt };
