/**
 * Music Shuffle — Web-App ausliefern (v1.7.0) unter /music-shuffle/, config.js aus DATA_DIR,
 * strenge Content-Security-Policy für index.html (v2.1.3).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json',
};
const STATIC_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // Die volle CSP steht im <meta> von index.html; frame-ancestors geht nur als Header (v2.1.1)
  'Content-Security-Policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
  'Strict-Transport-Security': 'max-age=15552000',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

function createStatic({ webDir, webBase, configFile, cspReportOnly }) {
  // ── STRENGE CSP — v2.1.2 Probelauf (Report-Only), seit v2.1.3 durchgesetzt (Header zu index.html).
  // Gegenüber der Grund-CSP im <meta> von index.html: keine Inline-Styles, Verbindungen nur zu
  // Spotify und zum Sync-Server, Frames nur vom Spotify-Player. Beide gelten — es zählt die strengere.
  // Netzwerk-Mitschnitt im Echtbetrieb (18.12.2026): die Seite selbst spricht nur mit sich, api.spotify.com,
  // i.scdn.co (Bilder) und sdk.scdn.co; Audio/Lizenz/Dealer laufen im Player-iframe mit eigener CSP.
  // Der Sync-Server aus config.js (syncUrl) wird automatisch erlaubt.
  let _syncOriginCache = { mtime: 0, origin: '' };
  function syncOriginFromConfig() {
    try {
      const st = fs.statSync(configFile);
      if (st.mtimeMs === _syncOriginCache.mtime) return _syncOriginCache.origin;
      let origin = '';
      for (const line of fs.readFileSync(configFile, 'utf8').split('\n')) {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue; // auskommentierte Zeilen zählen nicht
        const m = /\bsyncUrl\s*:\s*(['"])(.*?)\1/.exec(line);
        if (m) { try { const u = new URL(m[2]); if (/^https?:$/.test(u.protocol)) origin = u.origin; } catch {} break; }
      }
      _syncOriginCache = { mtime: st.mtimeMs, origin };
      return origin;
    } catch { return ''; }
  }
  function strictCsp() {
    const sync = syncOriginFromConfig();
    return [
      "default-src 'self'", "script-src 'self' https://sdk.scdn.co", "style-src 'self'",
      "img-src 'self' https: data: blob:", "media-src 'self' blob: https:",
      `connect-src 'self' https://api.spotify.com https://accounts.spotify.com${sync ? ' ' + sync : ''}`,
      'frame-src https://sdk.scdn.co', "worker-src 'self'", "manifest-src 'self'", "font-src 'self' data:",
      "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
    ].join('; ');
  }

  function sendStatic(req, res, file, { cache = 'no-cache' } = {}) {
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) { res.writeHead(404, STATIC_HEADERS); return res.end('Not found'); }
      const isHtml = path.extname(file).toLowerCase() === '.html';
      res.writeHead(200, {
        ...STATIC_HEADERS,
        ...(isHtml ? (cspReportOnly ? { 'Content-Security-Policy-Report-Only': strictCsp() } : { 'Content-Security-Policy': strictCsp() }) : {}),
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': cache,
      });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    });
  }

  function serveStatic(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, STATIC_HEADERS); return res.end(); }
    if (!webDir) { res.writeHead(404, STATIC_HEADERS); return res.end('Not found'); }
    if (pathname === '/' || pathname === '/music-shuffle') {
      res.writeHead(301, { ...STATIC_HEADERS, Location: webBase }); return res.end();
    }
    if (!pathname.startsWith(webBase)) { res.writeHead(404, STATIC_HEADERS); return res.end('Not found'); }

    let rel;
    try { rel = decodeURIComponent(pathname.slice(webBase.length)); }
    catch { res.writeHead(400, STATIC_HEADERS); return res.end(); }
    if (rel === '' ) rel = 'index.html';
    // Keine versteckten Dateien, kein Ausbruch aus webDir
    if (rel.includes('\0') || rel.split('/').some(seg => seg.startsWith('.'))) { res.writeHead(404, STATIC_HEADERS); return res.end('Not found'); }

    // Konfiguration der Installation liegt in DATA_DIR, nicht im Code
    if (rel === 'config.js') return sendStatic(req, res, configFile);

    const file = path.resolve(webDir, rel);
    if (!file.startsWith(webDir + path.sep)) { res.writeHead(404, STATIC_HEADERS); return res.end('Not found'); }
    // Icons ändern sich selten → 1 Tag cachen; Code immer neu prüfen (Service Worker ist network-first)
    const cache = /^icons\//.test(rel) || /\.(png|ico)$/.test(rel) ? 'public, max-age=86400' : 'no-cache';
    sendStatic(req, res, file, { cache });
  }

  return { serveStatic, strictCsp };
}

module.exports = { MIME, STATIC_HEADERS, createStatic };
