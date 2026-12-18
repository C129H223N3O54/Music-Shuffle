/**
 * Music Shuffle — Nutzerdaten des Sync-Servers (Listen, Statistik, Blacklist, Song-Sperre)
 */
'use strict';

const { readJSON, writeJSON } = require('./json-file');

function createDataFiles({ lists, stats, blacklist, history }) {
  return {
    loadData:      () => readJSON(lists,     () => ({ lists: [], updatedAt: null })),
    saveData:      d  => writeJSON(lists, d),
    loadStats:     () => readJSON(stats,     () => ({ plays: [], shuffles: 0, updatedAt: null })),
    saveStats:     d  => writeJSON(stats, d, false),
    loadBlacklist: () => readJSON(blacklist, () => ({ blacklist: [], updatedAt: null })),
    saveBlacklist: d  => writeJSON(blacklist, d),
    loadHistory:   () => readJSON(history,   () => ({ history: {}, updatedAt: null })),
    saveHistory:   d  => writeJSON(history, d, false),
  };
}

module.exports = { createDataFiles };
