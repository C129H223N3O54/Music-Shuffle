// Statische Prüfung (ESLint) — findet Tippfehler in Namen, toten Code, doppelte Schlüssel usw.,
// bevor sie zur Laufzeit auffallen. Start: node tests/lint.test.js
//
// Seit v2.2.0 sind die Browser-Dateien ES-Module: `no-undef` sieht über die Importe selbst, was
// woher kommt. Zusätzlich gelten Regeln für die Server-Dateien (laufen auch in der vm-Sandbox der
// Playlist-Jobs): nur einfache import/export-Formen (LINT-ESM), nur Importe untereinander, kein DOM,
// keine Oberflächen-Funktionen (LINT-SERVER), keine doppelten Top-Level-Namen (LINT0).
'use strict';
const fs = require('fs');
const path = require('path');
const { ESLint, Linter } = require('eslint');
const js = require('@eslint/js');
const globals = require('globals');
const espree = require('espree');
const { check, report } = require('./harness');
const { esmToScript } = require('../sync-server/lib/esm-script');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

// Alle Browser-Module (index.html lädt app.js, der Rest kommt per import)
const BROWSER = ['i18n.js', 'spotify-api.js', 'js/core.js', 'js/sync.js', 'js/player.js', 'js/shuffle.js', 'js/queue.js',
  'js/lists.js', 'js/playlist.js', 'js/playlist-ui.js', 'js/ui.js', 'js/changelog.js', 'js/festival.js', 'js/test-hooks.js', 'app.js'];
// Laufen zusätzlich auf dem Server (vm-Sandbox in sync-server/playlist-job.js, Liste SCRIPTS dort)
const SHARED_SERVICES = ['i18n.js', 'spotify-api.js'];       // Dienste: Ersatz für fetch/Speicher kommt vom Server
const SHARED_LOGIC = ['js/core.js', 'js/shuffle.js', 'js/playlist.js']; // reine Logik: kein DOM, keine Oberfläche
const SHARED = [...SHARED_SERVICES, ...SHARED_LOGIC];
// Was die Sandbox bereitstellt — mehr dürfen die Logik-Dateien nicht voraussetzen (Sync = Attrappe, LS.save plant sonst Sync)
const SANDBOX_ENV = ['localStorage', 'sessionStorage', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval',
  'AbortController', 'AbortSignal', 'URL', 'URLSearchParams', 'TextEncoder', 'TextDecoder', 'console', 'crypto', 'btoa', 'atob',
  'Sync'];
// Alle Server-Module (v2.1.6: lib/, routes/) — neue Dateien sind automatisch dabei
const listJs = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })
  .flatMap(e => e.isDirectory() ? listJs(path.join(dir, e.name)) : e.name.endsWith('.js') ? [path.join(dir, e.name)] : []);
const SERVER = [...listJs('sync-server'), '.github/scripts/release-notes.js'];
const WORKER = ['service-worker.js'];

// Jede .js-Datei der Web-App muss als Modul bekannt sein (sonst fehlt sie in diesen Prüfungen)
const appFiles = ['i18n.js', 'spotify-api.js', 'app.js', ...fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).map(f => 'js/' + f)];
const unknown = appFiles.filter(f => !BROWSER.includes(f));
check('LINT-LIST Jede Datei der Web-App ist in BROWSER eingetragen', unknown.length === 0, unknown.join(', '));

// ── Server-Dateien: einfache import/export-Formen, nur Importe untereinander (LINT-ESM) ──────────
const resolveImport = (from, spec) => path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
const topNames = {};
for (const f of SHARED) {
  const ast = espree.parse(read(f), { ecmaVersion: 'latest', sourceType: 'module' });
  const bad = [];
  topNames[f] = [];
  for (const n of ast.body) {
    if (n.type === 'ImportDeclaration') {
      const target = resolveImport(f, n.source.value);
      if (!/^\.\.?\//.test(n.source.value) || !n.source.value.endsWith('.js')) bad.push(`import aus „${n.source.value}"`);
      else if (!SHARED.includes(target)) {
        // erlaubt nur, wenn die Sandbox den Namen selbst bereitstellt (z.B. Sync)
        const notProvided = n.specifiers.map(s => s.local.name).filter(x => !SANDBOX_ENV.includes(x));
        if (notProvided.length) bad.push(`importiert ${notProvided.join(', ')} aus ${target} (keine Server-Datei)`);
      }
      for (const s of n.specifiers) {
        if (s.type !== 'ImportSpecifier') bad.push(`${s.type} (nur import { a } erlaubt)`);
        else if (s.imported.name !== s.local.name) bad.push(`umbenannter Import ${s.imported.name} as ${s.local.name}`);
      }
    } else if (n.type === 'ExportNamedDeclaration') {
      if (!n.declaration || n.specifiers.length) bad.push('export { … } (nur export vor Deklarationen erlaubt)');
    } else if (n.type === 'ExportDefaultDeclaration' || n.type === 'ExportAllDeclaration') bad.push(n.type);
    const d = n.type === 'ExportNamedDeclaration' ? n.declaration : n;
    if (d?.type === 'FunctionDeclaration' || d?.type === 'ClassDeclaration') topNames[f].push(d.id.name);
    if (d?.type === 'VariableDeclaration') for (const x of d.declarations) if (x.id.type === 'Identifier') topNames[f].push(x.id.name);
  }
  let script = null;
  try { script = esmToScript(read(f), f); espree.parse(script, { ecmaVersion: 'latest', sourceType: 'script' }); }
  catch (err) { bad.push(`Umwandlung für die Sandbox: ${err.message}`); }
  check(`LINT-ESM ${f}: nur einfache import/export-Formen, Importe nur aus Server-Dateien`, bad.length === 0, bad.join('; '));
}

// In der Sandbox teilen sich die Server-Dateien einen Kontext → kein Name doppelt
const owner = {};
const dupes = [];
for (const f of SHARED) for (const n of topNames[f]) { if (owner[n]) dupes.push(`${n} (${owner[n]} und ${f})`); else owner[n] = f; }
check('LINT0 Kein Top-Level-Name ist in zwei Server-Dateien deklariert (gemeinsamer Sandbox-Kontext)', dupes.length === 0, dupes.join(', '));

const RULES = {
  ...js.configs.recommended.rules,
  'no-unused-vars': ['error', { vars: 'all', args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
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
      { files: BROWSER, languageOptions: { ecmaVersion: 'latest', sourceType: 'module',
        globals: { ...globals.browser, Spotify: 'readonly' } }, rules: RULES },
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

  // Trennung Logik/Oberfläche (v2.1.5): Die Logik-Dateien werden so geprüft, wie die Sandbox sie ausführt
  // (umgewandelt in Skripte) — sie sehen nur die Namen der Server-Dateien und der Sandbox. Ein Griff nach
  // document, window oder einer Oberflächen-Funktion ist dann „undefined“.
  const jobSrc = read('sync-server/playlist-job.js');
  const sandboxScripts = JSON.parse((/const SCRIPTS\s*=\s*(\[[^\]]*\])/.exec(jobSrc)?.[1] || '[]').replace(/'/g, '"'));
  check('LINT-SERVER Sandbox lädt genau die Server-Dateien (SCRIPTS in playlist-job.js)',
    sandboxScripts.join() === SHARED.join(), `SCRIPTS = ${sandboxScripts.join(', ')}`);
  const linter = new Linter({ configType: 'flat' });
  for (const f of SHARED_LOGIC) {
    const visible = Object.fromEntries([...SANDBOX_ENV.map(n => [n, 'readonly']),
      ...Object.keys(owner).filter(n => owner[n] !== f).map(n => [n, 'writable'])]);
    const msgs = linter.verify(esmToScript(read(f), f), [{ languageOptions: { ecmaVersion: 'latest', sourceType: 'script', globals: visible },
      rules: { 'no-undef': 'error' } }]).map(m => `${m.line}:${m.column} ${m.message}`);
    check(`LINT-SERVER ${f} nutzt nur Logik + Sandbox (kein DOM, keine Oberfläche)`, msgs.length === 0, msgs.slice(0, 15).join('\n        '));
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
