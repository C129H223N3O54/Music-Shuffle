// Führt alle Testsuiten nacheinander aus. Start: node tests/run-all.js
// UI-Tests werden übersprungen, wenn Playwright nicht installiert ist.
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');

let hasEslint = true;
try { require.resolve('eslint'); } catch { hasEslint = false; }
let hasPlaywright = true;
try { require.resolve('playwright'); } catch { try { require.resolve('/opt/npm-tools/node_modules/playwright'); } catch { hasPlaywright = false; } }

const suites = [...(hasEslint ? ['lint.test.js'] : []), 'logic.test.js', 'sync-server.test.js', 'server-playlist.test.js', 'festival.test.js', 'deploy.test.js', ...(hasPlaywright ? ['ui.test.js', 'fairness.test.js'] : [])];
let failed = 0;
for (const s of suites) {
  const r = spawnSync(process.execPath, [path.join(__dirname, s)], { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}
if (!hasEslint) console.log('\n(Lint übersprungen — ESLint nicht installiert: cd tests && npm install)');
if (!hasPlaywright) console.log('\n(UI-Tests übersprungen — Playwright nicht installiert: cd tests && npm install && npx playwright install chromium)');
console.log(failed ? `\n✘ ${failed} Testsuite(n) fehlgeschlagen` : '\n✔ Alle Testsuiten bestanden');
process.exit(failed ? 1 : 0);
