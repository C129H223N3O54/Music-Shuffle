#!/usr/bin/env node
/* Music Shuffle — Hilfsskript für .github/workflows/release.yml (ohne Abhängigkeiten)
 *
 *   node .github/scripts/release-notes.js version        → APP_VERSION aus js/core.js
 *   node .github/scripts/release-notes.js notes [X.Y.Z]  → Abschnitt aus CHANGELOG.md
 *                                                          (Standard: APP_VERSION)
 *
 * Exit-Code 1, wenn Version oder Abschnitt fehlt — dann legt der Workflow nichts an.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

function appVersion(root = ROOT) {
  const m = fs.readFileSync(path.join(root, 'js', 'core.js'), 'utf8').match(/const APP_VERSION = '(\d+\.\d+\.\d+)'/);
  if (!m) throw new Error('APP_VERSION in js/core.js nicht gefunden');
  return m[1];
}

// Text unter „## [X.Y.Z] — Datum — Titel" bis zum nächsten „---" bzw. „## ["
function releaseNotes(version, root = ROOT) {
  const lines = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex(l => l.startsWith(`## [${version}]`));
  if (start < 0) throw new Error(`CHANGELOG.md: kein Abschnitt für ${version}`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^---\s*$/.test(lines[i]) || lines[i].startsWith('## [')) { end = i; break; }
  }
  const notes = lines.slice(start + 1, end).join('\n').trim();
  if (!notes) throw new Error(`CHANGELOG.md: Abschnitt für ${version} ist leer`);
  return notes + '\n';
}

if (require.main === module) {
  try {
    const [cmd, arg] = process.argv.slice(2);
    if (cmd === 'version') process.stdout.write(appVersion() + '\n');
    else if (cmd === 'notes') process.stdout.write(releaseNotes(arg || appVersion()));
    else { console.error('Aufruf: release-notes.js version | notes [X.Y.Z]'); process.exit(2); }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = { appVersion, releaseNotes };
