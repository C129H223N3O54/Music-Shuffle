// Statische Prüfung (ESLint) — findet Tippfehler in Namen, toten Code, doppelte Schlüssel usw.,
// bevor sie zur Laufzeit auffallen. Start: node tests/lint.test.js
//
// Die Browser-Dateien sind klassische Skripte, die sich Top-Level-Namen teilen. Damit `no-undef`
// trotzdem greift, sammelt der Test alle Top-Level-Namen und meldet sie ESLint als bekannte Globals.
// Zusätzlich prüft er, dass kein Name in zwei Dateien deklariert wird (das würde im Browser crashen).
'use strict';
const fs = require('fs');
const path = require('path');
const { ESLint } = require('eslint');
const js = require('@eslint/js');
const globals = require('globals');
const espree = require('espree');
const { check, report } = require('./harness');

const ROOT = path.join(__dirname, '..');

// Reihenfolge wie in index.html
const BROWSER = ['i18n.js', 'spotify-api.js', 'js/core.js', 'js/sync.js', 'js/player.js', 'js/shuffle.js',
  'js/lists.js', 'js/playlist.js', 'js/ui.js', 'js/changelog.js', 'app.js'];
const SERVER = ['sync-server/sync-server.js', 'sync-server/spotify-grant.js', 'sync-server/playlist-job.js',
  '.github/scripts/release-notes.js'];
const WORKER = ['service-worker.js'];

// ── Top-Level-Namen der Browser-Skripte sammeln ─────────────────────────────
function topLevelNames(file) {
  const ast = espree.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'), { ecmaVersion: 'latest', sourceType: 'script' });
  const names = [];
  for (const n of ast.body) {
    if ((n.type === 'FunctionDeclaration' || n.type === 'ClassDeclaration') && n.id) names.push(n.id.name);
    if (n.type === 'VariableDeclaration') for (const d of n.declarations) if (d.id.type === 'Identifier') names.push(d.id.name);
  }
  return names;
}

const owner = {};
const dupes = [];
for (const f of BROWSER) {
  for (const n of topLevelNames(f)) {
    if (owner[n]) dupes.push(`${n} (${owner[n]} und ${f})`);
    else owner[n] = f;
  }
}
check('LINT0 Kein Top-Level-Name ist in zwei Browser-Dateien deklariert', dupes.length === 0, dupes.join(', '));

// Pro Datei: die Top-Level-Namen der anderen Browser-Dateien (die eigenen deklariert sie selbst)
const sharedFor = file => Object.fromEntries(Object.keys(owner).filter(n => owner[n] !== file).map(n => [n, 'writable']));

const RULES = {
  ...js.configs.recommended.rules,
  // Top-Level-Namen werden von anderen Dateien benutzt → nur lokale Variablen prüfen
  'no-unused-vars': ['error', { vars: 'local', args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
  'no-empty': ['error', { allowEmptyCatch: true }],
  // Sicherheit
  'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error', 'no-script-url': 'error',
  // Typische Fehlerquellen
  'no-self-compare': 'error', 'no-template-curly-in-string': 'error', 'no-unmodified-loop-condition': 'error',
  'no-use-before-define': ['error', { functions: false, classes: false, variables: false }],
  'eqeqeq': ['error', 'smart'],
  'no-var': 'error', 'prefer-const': ['error', { destructuring: 'all' }],
};

(async () => {
  const eslint = new ESLint({
    cwd: ROOT,
    overrideConfigFile: true,
    overrideConfig: [
      ...BROWSER.map(f => ({ files: [f], languageOptions: { ecmaVersion: 'latest', sourceType: 'script',
        globals: { ...globals.browser, Spotify: 'readonly', ...sharedFor(f) } }, rules: RULES })),
      { files: WORKER, languageOptions: { ecmaVersion: 'latest', sourceType: 'script',
        globals: { ...globals.serviceworker } }, rules: RULES },
      { files: SERVER, languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs',
        globals: { ...globals.node } }, rules: RULES },
    ],
  });
  const results = await eslint.lintFiles([...BROWSER, ...WORKER, ...SERVER]);
  let total = 0;
  for (const r of results) {
    const rel = path.relative(ROOT, r.filePath);
    const msgs = r.messages.map(m => `${m.line}:${m.column} ${m.ruleId || 'parse'} — ${m.message}`);
    total += msgs.length;
    check(`LINT ${rel}`, msgs.length === 0, msgs.slice(0, 15).join('\n        ') + (msgs.length > 15 ? `\n        … ${msgs.length - 15} weitere` : ''));
  }
  if (process.argv.includes('--summary')) console.log('Funde gesamt:', total);
  process.exit(report('Lint (ESLint)') ? 1 : 0);
})().catch(err => { console.error('TESTFEHLER', err); process.exit(1); });
