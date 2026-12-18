/**
 * Music Shuffle — HTTP-Helfer der API: Sicherheits-Header, CORS, JSON-Antworten, Body lesen
 */
'use strict';

const zlib = require('zlib');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", // API liefert nur JSON
  'Strict-Transport-Security': 'max-age=15552000',
};

function createHttp({ allowedOrigins, gzipMin, maxBody }) {
  function corsHeaders(req) {
    const h = {
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '600',
    };
    const origin = (req.headers.origin || '').replace(/\/+$/, '');
    if (allowedOrigins.includes('*')) h['Access-Control-Allow-Origin'] = '*';
    else if (origin && allowedOrigins.includes(origin)) { h['Access-Control-Allow-Origin'] = origin; h.Vary = 'Origin'; }
    return h;
  }

  function sendJSON(req, res, status, data) {
    let body = Buffer.from(JSON.stringify(data));
    const headers = { ...SECURITY_HEADERS, ...corsHeaders(req), 'Content-Type': 'application/json' };
    // Der Track-Cache hält 30 Tage und wird beim App-Start komplett geladen — komprimiert
    // ist er nur einen Bruchteil so groß (viele wiederholte Album-Angaben pro Song).
    if (body.length >= gzipMin && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      body = zlib.gzipSync(body);
      headers['Content-Encoding'] = 'gzip';
      headers.Vary = 'Accept-Encoding';
    }
    headers['Content-Length'] = body.length;
    res.writeHead(status, headers);
    res.end(body);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      req.on('data', chunk => {
        size += chunk.length;
        if (size > maxBody) { reject(new Error('Body too large')); req.destroy(); return; }
        chunks.push(chunk);
      });
      req.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
        catch { reject(new Error('Invalid JSON')); }
      });
      req.on('error', reject);
    });
  }

  return { corsHeaders, sendJSON, readBody };
}

module.exports = { SECURITY_HEADERS, createHttp };
