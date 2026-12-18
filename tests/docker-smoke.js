// Rauchtest gegen eine laufende Instanz — in der CI gegen das frisch gebaute Docker-Image, gestartet
// wie auf der NAS (schreibgeschützt, ohne Capabilities). Fängt ab, was die anderen Tests nicht sehen:
// fehlende Dateien im Image (COPY im Dockerfile), Start-Fehler im Container, falsche Version.
// Start: node tests/docker-smoke.js http://127.0.0.1:3001
'use strict';
const fs = require('fs');
const path = require('path');
const { check, report } = require('./harness');

const BASE = (process.argv[2] || 'http://127.0.0.1:3001').replace(/\/+$/, '');
const ROOT = path.join(__dirname, '..');

(async () => {
  // Server bereit? (bis zu 30 s)
  let health = null;
  for (let i = 0; i < 30 && !health; i++) {
    try { const r = await fetch(`${BASE}/api/health`); if (r.ok) health = await r.json(); } catch {}
    if (!health) await new Promise(r => setTimeout(r, 1000));
  }
  const appVersion = /const APP_VERSION = '([\d.]+)'/.exec(fs.readFileSync(path.join(ROOT, 'js', 'core.js'), 'utf8'))?.[1];
  check('C1 Server startet und meldet die Version aus js/core.js, Anmeldung aktiv',
    health?.status === 'ok' && health.version === appVersion && health.auth === 'on',
    `Health ${JSON.stringify(health)}, erwartet v${appVersion}`);

  // Jede Datei, die die App lädt (index.html) oder der Service Worker vorhält, muss im Image sein
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
  const fromHtml = [...html.matchAll(/(?:src|href)="(?!https?:|data:|#|mailto:)([^"]+)"/g)].map(m => m[1]);
  const fromSw = [...sw.matchAll(/'\/music-shuffle\/([^']*)'/g)].map(m => m[1]).filter(Boolean);
  const wanted = [...new Set([...fromHtml, ...fromSw, 'service-worker.js'])].filter(f => f !== 'config.js'); // config.js liegt in data/
  const missing = [];
  for (const f of wanted) {
    const r = await fetch(`${BASE}/music-shuffle/${f.replace(/^\.?\//, '')}`).catch(() => null);
    if (!r || r.status !== 200) missing.push(`${f} (${r ? r.status : 'keine Antwort'})`);
  }
  check(`C2 Alle ${wanted.length} Dateien der App werden ausgeliefert`, missing.length === 0, missing.join(', '));

  const page = await fetch(`${BASE}/music-shuffle/`);
  const csp = page.headers.get('content-security-policy') || '';
  check('C3 Startseite mit strenger CSP', page.status === 200 && /style-src 'self';/.test(csp) && /frame-ancestors 'none'/.test(csp),
    `Status ${page.status}, CSP „${csp.slice(0, 80)}…"`);

  const lists = await fetch(`${BASE}/api/lists`);
  check('C4 API ohne Anmeldung gesperrt', lists.status === 401, `Status ${lists.status}`);

  process.exit(report('Docker-Image (Rauchtest)') ? 1 : 0);
})().catch(err => { console.error('TESTFEHLER', err); process.exit(1); });
