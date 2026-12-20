/* ═══════════════════════════════════════════════════════
   MUSIC SHUFFLE — js/test-hooks.js
   Nur für die automatischen Tests (tests/ui.test.js, tests/fairness.test.js):
   Setzen sie vor dem Laden window.__MS_TEST__ = true, stellt die App ihre exportierten
   Namen global bereit — als Getter, also immer mit dem aktuellen Wert (auch für let).
   Seit v2.2.0 sind alle Dateien ES-Module ohne globale Namen; ohne das Flag passiert hier nichts.
   ═══════════════════════════════════════════════════════ */
'use strict';

import * as i18n from '../i18n.js';
import * as spotifyApi from '../spotify-api.js';
import * as core from './core.js';
import * as sync from './sync.js';
import * as player from './player.js';
import * as shuffle from './shuffle.js';
import * as queue from './queue.js';
import * as lists from './lists.js';
import * as playlist from './playlist.js';
import * as playlistUi from './playlist-ui.js';
import * as ui from './ui.js';
import * as changelog from './changelog.js';
import * as festival from './festival.js';

export function exposeForTests(extra = {}) {
  if (!window.__MS_TEST__) return;
  for (const ns of [i18n, spotifyApi, core, sync, player, shuffle, queue, lists, playlist, playlistUi, ui, changelog, festival, extra]) {
    for (const name of Object.keys(ns)) {
      Object.defineProperty(window, name, {
        configurable: true,
        get: () => ns[name],
        set: () => { throw new Error(`${name} ist ein Modul-Export und lässt sich nicht von außen setzen`); },
      });
    }
  }
}
