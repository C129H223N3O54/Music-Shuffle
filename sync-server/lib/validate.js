/**
 * Music Shuffle — Prüf-Funktionen für Eingaben (Sync-Server)
 * Gespeicherte Daten werden auf Form und Obergrenzen geprüft (v2.1.1), Listen-IDs dienen
 * als Objekt-Schlüssel und dürfen keine Prototyp-Namen sein.
 */
'use strict';

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isSpotifyId   = v => typeof v === 'string' && /^[A-Za-z0-9]{1,64}$/.test(v);
const isListId      = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) && !['__proto__', 'constructor', 'prototype'].includes(v);

/** Fehler mit maschinenlesbarem code (z.B. BAD_INPUT, JOB_RUNNING) */
function inputError(code, message) { return Object.assign(new Error(message || code), { code }); }

const LIMITS = { lists: 10000, plays: 200000, blacklist: 50000 };

function validLists(a) {
  return Array.isArray(a) && a.length <= LIMITS.lists
    && a.every(l => isPlainObject(l) && isListId(l.id) && typeof l.name === 'string' && l.name.length <= 500);
}
const validPlays = a => Array.isArray(a) && a.length <= LIMITS.plays && a.every(isPlainObject);
const validBlacklist = a => Array.isArray(a) && a.length <= LIMITS.blacklist && a.every(b => isSpotifyId(b) || (isPlainObject(b) && isSpotifyId(b.id)));

module.exports = { isPlainObject, isSpotifyId, isListId, inputError, LIMITS, validLists, validPlays, validBlacklist };
