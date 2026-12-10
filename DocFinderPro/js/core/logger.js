/* Logging, event bus and settings service. */
(function () {
  'use strict';

  // ---------- Logger (in-memory ring buffer + console) ----------
  const ring = [];
  const MAX = 500;
  function log(level, module, msg, extra) {
    const entry = { ts: DF.util.nowUtc(), level, module, msg: String(msg), extra: extra || null };
    ring.push(entry); if (ring.length > MAX) ring.shift();
    const fn = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
    fn(`[DF][${level}][${module}] ${msg}`, extra || '');
    if (level === 'error') DF.events && DF.events.emit('log:error', entry);
  }
  DF.log = {
    info: (m, msg, x) => log('info', m, msg, x),
    warn: (m, msg, x) => log('warn', m, msg, x),
    error: (m, msg, x) => log('error', m, msg, x),
    recent: () => ring.slice().reverse()
  };

  // ---------- Event bus ----------
  const handlers = {};
  DF.events = {
    on(evt, fn) { (handlers[evt] = handlers[evt] || []).push(fn); return () => DF.events.off(evt, fn); },
    off(evt, fn) { handlers[evt] = (handlers[evt] || []).filter(h => h !== fn); },
    emit(evt, data) {
      (handlers[evt] || []).slice().forEach(h => { try { h(data); } catch (e) { console.error('event handler error', evt, e); } });
    }
  };

  // ---------- Settings (defaults merged with persisted overrides) ----------
  function deepMerge(base, over) {
    if (Array.isArray(base) || typeof base !== 'object' || base === null) return over === undefined ? base : over;
    const out = { ...base };
    for (const k of Object.keys(over || {})) out[k] = (k in base) ? deepMerge(base[k], over[k]) : over[k];
    return out;
  }
  let current = JSON.parse(JSON.stringify(DF.DEFAULT_CONFIG));

  // Categories that existed before saved classification settings recorded knownDefaults.
  const LEGACY_DEFAULT_CATEGORIES = ['schematic', 'enclosure', 'internal_wiring', 'external_wiring', 'mdu', 'bom', 'order'];
  /** Saved category lists replace the defaults; add default categories introduced after they were saved
   *  (a default the admin deleted is in knownDefaults and stays deleted). */
  function addNewDefaultCategories(cfg, saved) {
    if (!saved || !Array.isArray(saved.categories)) return;
    const known = new Set(Array.isArray(saved.knownDefaults) && saved.knownDefaults.length ? saved.knownDefaults : LEGACY_DEFAULT_CATEGORIES);
    const have = new Set(cfg.classification.categories.map(c => c && c.id));
    const add = DF.DEFAULT_CONFIG.classification.categories.filter(c => !have.has(c.id) && !known.has(c.id));
    if (add.length) cfg.classification.categories = JSON.parse(JSON.stringify(add)).concat(cfg.classification.categories);
  }

  DF.settings = {
    async load() {
      const row = await DF.db.get('settings', 'config');
      current = deepMerge(JSON.parse(JSON.stringify(DF.DEFAULT_CONFIG)), row ? row.value : {});
      addNewDefaultCategories(current, row ? row.value.classification : null);
      return current;
    },
    get() { return current; },
    section(name) { return current[name]; },
    async save(section, value) {
      const row = (await DF.db.get('settings', 'config')) || { key: 'config', value: {} };
      row.value[section] = value;
      await DF.db.put('settings', row);
      await DF.settings.load();
      DF.events.emit('settings:changed', section);
    },
    async reset(section) {
      const row = (await DF.db.get('settings', 'config')) || { key: 'config', value: {} };
      delete row.value[section];
      await DF.db.put('settings', row);
      await DF.settings.load();
      DF.events.emit('settings:changed', section);
    },
    async getValue(key) { const r = await DF.db.get('settings', key); return r ? r.value : undefined; },
    async setValue(key, value) { await DF.db.put('settings', { key, value }); }
  };
})();
