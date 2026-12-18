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
const BROWSER = ['i18n.js', 'spotify-api.js', 'js/core.js', 'js/sync.js', 'js/player.js', 'js/shuffle.js', 'js/queue.js',
  'js/lists.js', 'js/playlist.js', 'js/playlist-ui.js', 'js/ui.js', 'js/changelog.js', 'app.js'];
// Laufen zusätzlich auf dem Server (vm-Sandbox in sync-server/playlist-job.js, Liste SCRIPTS dort)
const SHARED_SERVICES = ['i18n.js', 'spotify-api.js'];       // Dienste: Ersatz für fetch/Speicher kommt vom Server
const SHARED_LOGIC = ['js/core.js', 'js/shuffle.js', 'js/playlist.js']; // reine Logik: kein DOM, keine Oberfläche
// Was die Sandbox bereitstellt — mehr dürfen die Logik-Dateien nicht voraussetzen
const SANDBOX_ENV = ['localStorage', 'sessionStorage', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'AbortController', 'AbortSignal', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'console', 'crypto', 'btoa', 'atob',
  'Sync'];
// Alle Server-Module (v2.1.6: lib/, routes/) — neue Dateien sind automatisch dabei
const listJs = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? listJs(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []);
const SERVER = [...listJs('sync-server'), '.github/scripts/release-notes.js'];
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

  // Keine Code-Datei darf von .gitignore erfasst sein — sonst fehlt sie auf GitHub, in der CI und auf der
  // NAS (v2.1.6: sync-server/lib/config.js fiel unter die Regel „config.js“ für die persönliche Konfiguration)
  let ignored = [];
  try {
    ignored = require('child_process').execFileSync('git', ['check-ignore', '--no-index', ...BROWSER, ...WORKER, ...SERVER], { cwd: ROOT, encoding: 'utf8' })
      .split('\n').filter(Boolean);
  } catch (err) { if (err.status !== 1) ignored = [`git nicht verfügbar: ${err.message}`]; } // 1 = nichts ignoriert
  check('LINT-GIT Keine Code-Datei wird von .gitignore ausgeschlossen', ignored.length === 0, ignored.join(', '));

  // Trennung Logik/Oberfläche (v2.1.5): Die Logik-Dateien sehen nur die Namen der Server-Dateien und der
  // Sandbox — ein Griff nach document, window oder einer Oberflächen-Funktion ist dann „undefined“.
  const sharedNames = file => Object.fromEntries(Object.keys(owner)
    .filter(n => owner[n] !== file && [...SHARED_SERVICES, ...SHARED_LOGIC].includes(owner[n])).map(n => [n, 'writable']));
  const strict = new ESLint({
    cwd: ROOT, overrideConfigFile: true,
    overrideConfig: SHARED_LOGIC.map(f => ({ files: [f], languageOptions: { ecmaVersion: 'latest', sourceType: 'script',
      globals: { ...Object.fromEntries(SANDBOX_ENV.map(n => [n, 'readonly'])), ...sharedNames(f) } },
      rules: { 'no-undef': 'error' } })),
  });
  const jobSrc = fs.readFileSync(path.join(ROOT, 'sync-server', 'playlist-job.js'), 'utf8');
  const sandboxScripts = JSON.parse((/const SCRIPTS\s*=\s*(\[[^\]]*\])/.exec(jobSrc)?.[1] || '[]').replace(/'/g, '"'));
  check('LINT-SERVER Sandbox lädt genau die Server-Dateien (SCRIPTS in playlist-job.js)',
    sandboxScripts.join() === [...SHARED_SERVICES, ...SHARED_LOGIC].join(), `SCRIPTS = ${sandboxScripts.join(', ')}`);
  for (const r of await strict.lintFiles(SHARED_LOGIC)) {
    const rel = path.relative(ROOT, r.filePath);
    const msgs = r.messages.map(m => `${m.line}:${m.column} ${m.message}`);
    check(`LINT-SERVER ${rel} nutzt nur Logik + Sandbox (kein DOM, keine Oberfläche)`, msgs.length === 0, msgs.slice(0, 15).join('\n        '));
  }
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
