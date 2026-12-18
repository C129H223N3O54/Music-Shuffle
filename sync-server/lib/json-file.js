/**
 * Music Shuffle — JSON-Dateien lesen und atomar schreiben (Sync-Server)
 * Atomar: erst in eine tmp-Datei schreiben, dann umbenennen (rename ist atomar) — ein Absturz
 * mitten im Schreiben hinterlässt keine halbe, unlesbare Datei (v1.5.2).
 */
'use strict';

const fs = require('fs');
const path = require('path');

/** Liest JSON; fehlt die Datei oder ist sie kaputt, gilt fallback(). */
function readJSON(file, fallback, log = console) {
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    log.error(`[Sync] Fehler beim Laden von ${path.basename(file)}:`, err.message);
  }
  return fallback();
}

/** Schreibt atomar; wirft bei Fehlern. */
function writeAtomic(file, data, { pretty = false } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data), 'utf8');
  fs.renameSync(tmp, file);
}

/** Wie writeAtomic, setzt updatedAt und meldet Fehler im Log statt zu werfen → true/false. */
function writeJSON(file, data, pretty = true, log = console) {
  try {
    data.updatedAt = new Date().toISOString();
    writeAtomic(file, data, { pretty });
    return true;
  } catch (err) {
    log.error(`[Sync] Fehler beim Speichern von ${path.basename(file)}:`, err.message);
    return false;
  }
}

module.exports = { readJSON, writeAtomic, writeJSON };
