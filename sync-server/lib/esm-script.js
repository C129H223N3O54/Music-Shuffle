/**
 * Music Shuffle — ES-Modul → klassisches Skript für die vm-Sandbox der Playlist-Jobs (v2.2.0)
 *
 * Die Server-Dateien (i18n.js, spotify-api.js, js/core.js, js/shuffle.js, js/playlist.js) sind ES-Module.
 * Die Sandbox führt sie als gemeinsame Skripte in einem eigenen Kontext aus (eigener Zustand pro Job,
 * eigenes fetch) — dafür fallen import-Zeilen weg und „export " vor Deklarationen. Zeilen bleiben
 * erhalten (Fehlermeldungen zeigen die echten Zeilennummern).
 *
 * Erlaubt sind nur die einfachen Formen — tests/lint.test.js (LINT-ESM) hält das so:
 *   import { a, b } from './x.js';
 *   export function f() / export async function f() / export const x / export let x
 */
'use strict';

const IMPORT_RE = /^import\s*\{[^}]*\}\s*from\s*'[^']+';[ \t]*$/gm;
const EXPORT_RE = /^export\s+(?=(?:async\s+)?function\b|const\b|let\b|class\b)/gm;

function esmToScript(code, name = 'Modul') {
  const out = code
    .replace(IMPORT_RE, m => m.replace(/[^\n]/g, '')) // Zeilenumbrüche behalten
    .replace(EXPORT_RE, '');
  const left = /^[ \t]*(import|export)\b.*$/m.exec(out);
  if (left) throw new Error(`${name}: nicht unterstützte import/export-Form: ${left[0].trim().slice(0, 80)}`);
  return out;
}

module.exports = { esmToScript };
