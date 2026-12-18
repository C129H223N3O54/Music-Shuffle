/**
 * Music Shuffle — kleine Routentabelle für die API: „METHODE /pfad" → Funktion.
 * Ein Handler bekommt { req, res, query, auth, send(status, data), body() }.
 * public: ohne Anmeldung erreichbar (nur /api/health).
 */
'use strict';

function createRouter() {
  const routes = new Map();
  return {
    on(method, path, handler, { public: isPublic = false } = {}) {
      const key = `${method} ${path}`;
      if (routes.has(key)) throw new Error(`Route doppelt: ${key}`);
      routes.set(key, { handler, public: isPublic });
      return this;
    },
    find(method, path) { return routes.get(`${method} ${path}`) || null; },
    list() { return [...routes.keys()]; },
  };
}

module.exports = { createRouter };
