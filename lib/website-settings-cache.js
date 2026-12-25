'use strict';

/**
 * WeakMap-scoped in-memory cache for website_settings metadata and media blobs.
 * Keyed per `db` instance so isolated unit-test mock DBs never interfere,
 * while live server requests avoid repeated remote PostgreSQL round-trips.
 */

const dbCaches = new WeakMap();
const dbInFlight = new WeakMap();

function getMapForDb(weakMap, db) {
  let map = weakMap.get(db);
  if (!map) {
    map = new Map();
    weakMap.set(db, map);
  }
  return map;
}

async function getCachedSetting(db, key, loader, ttlMs = 30_000) {
  if (!db || typeof db !== 'object') {
    return loader();
  }

  const store = getMapForDb(dbCaches, db);
  const now = Date.now();
  const cached = store.get(key);
  if (cached && now < cached.expiresAt) {
    return cached.value;
  }

  const inflightMap = getMapForDb(dbInFlight, db);
  if (inflightMap.has(key)) {
    return inflightMap.get(key);
  }

  const promise = Promise.resolve()
    .then(() => loader())
    .then((value) => {
      if (value !== undefined) {
        store.set(key, { value, expiresAt: Date.now() + ttlMs });
      }
      return value;
    })
    .finally(() => {
      inflightMap.delete(key);
    });

  inflightMap.set(key, promise);
  return promise;
}

function invalidateWebsiteSettingsCache(db) {
  if (!db || typeof db !== 'object') return;
  const store = dbCaches.get(db);
  if (store) store.clear();
}

module.exports = {
  getCachedSetting,
  invalidateWebsiteSettingsCache,
};
