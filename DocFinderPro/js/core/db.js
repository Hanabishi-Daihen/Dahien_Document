/* IndexedDB data layer. Object stores mirror the relational schema in
 * docs/03-database-schema.sql so the same entities can move to a server
 * database later without changing the API layer. */
(function () {
  'use strict';

  // store name -> { keyPath, indexes: [[name, keyPath, options]] }
  const STORES = {
    users: { keyPath: 'id', indexes: [['username', 'username', { unique: true }]] },
    departments: { keyPath: 'id', indexes: [] },
    document_sources: { keyPath: 'id', indexes: [] },
    source_handles: { keyPath: 'source_id', indexes: [] },          // FileSystemDirectoryHandle (local only)
    documents: { keyPath: 'id', indexes: [['source_id', 'source_id'], ['source_path', 'source_path', { unique: true }], ['family_key', 'family_key'], ['status', 'status']] },
    document_versions: { keyPath: 'id', indexes: [['document_id', 'document_id']] },
    document_content: { keyPath: 'document_id', indexes: [] },
    document_chunks: { keyPath: 'id', indexes: [['document_id', 'document_id']] },
    postings: { keyPath: 'term', indexes: [['b', 'b']] },          // full-text inverted index (content); b = shared-file bucket
    doc_terms: { keyPath: 'doc_num', indexes: [] },                 // terms per document (for updates/deletes)
    search_history: { keyPath: 'id', indexes: [['user_id', 'user_id']] },
    saved_searches: { keyPath: 'id', indexes: [['user_id', 'user_id']] },
    favorites: { keyPath: 'id', indexes: [['user_id', 'user_id'], ['document_id', 'document_id']] },
    notifications: { keyPath: 'id', indexes: [['created_at', 'created_at']] },
    indexing_jobs: { keyPath: 'id', indexes: [['source_id', 'source_id']] },
    audit_logs: { keyPath: 'id', indexes: [['created_at', 'created_at'], ['user_id', 'user_id']] },
    access_policies: { keyPath: 'id', indexes: [] },
    conversations: { keyPath: 'id', indexes: [['user_id', 'user_id']] },
    messages: { keyPath: 'id', indexes: [['conversation_id', 'conversation_id']] },
    settings: { keyPath: 'key', indexes: [] }
  };

  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) return reject(new Error('IndexedDB is not supported by this browser'));
      const req = indexedDB.open(DF.APP.dbName, DF.APP.dbVersion);
      req.onupgradeneeded = (ev) => {
        const db = req.result, t = req.transaction;
        for (const [name, def] of Object.entries(STORES)) {
          const exists = db.objectStoreNames.contains(name);
          const os = exists ? t.objectStore(name) : db.createObjectStore(name, { keyPath: def.keyPath });
          for (const [iname, kp, opt] of def.indexes) if (!os.indexNames.contains(iname)) os.createIndex(iname, kp, opt || {});
        }
        // v1 -> v2: tag existing full-text rows with their bucket
        if (ev.oldVersion >= 1 && ev.oldVersion < 2) {
          const cur = t.objectStore('postings').openCursor();
          cur.onsuccess = () => { const c = cur.result; if (!c) return; const row = c.value; if (row.b === undefined) { row.b = DF.util.bucketOf(row.term); c.update(row); } c.continue(); };
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); location.reload(); };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('Database upgrade blocked: close other DocFinder tabs'));
    });
    return dbp;
  }

  const wrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

  async function tx(stores, mode, fn) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(stores, mode);
      let result;
      Promise.resolve(fn(t)).then(r => { result = r; }, err => { try { t.abort(); } catch (e) { /* ignore */ } reject(err); });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error || new Error('Transaction aborted'));
    });
  }

  const DB = {
    STORES: Object.keys(STORES),
    open,
    async get(store, key) { return tx([store], 'readonly', t => wrap(t.objectStore(store).get(key))); },
    async getAll(store) { return tx([store], 'readonly', t => wrap(t.objectStore(store).getAll())); },
    async getByIndex(store, index, value) { return tx([store], 'readonly', t => wrap(t.objectStore(store).index(index).getAll(value))); },
    async getOneByIndex(store, index, value) { return tx([store], 'readonly', t => wrap(t.objectStore(store).index(index).get(value))); },
    async count(store) { return tx([store], 'readonly', t => wrap(t.objectStore(store).count())); },
    async put(store, value) { return tx([store], 'readwrite', t => wrap(t.objectStore(store).put(value))); },
    async putMany(store, values) {
      return tx([store], 'readwrite', t => { const os = t.objectStore(store); values.forEach(v => os.put(v)); });
    },
    async delete(store, key) { return tx([store], 'readwrite', t => wrap(t.objectStore(store).delete(key))); },
    async deleteByIndex(store, index, value) {
      return tx([store], 'readwrite', async t => {
        const keys = await wrap(t.objectStore(store).index(index).getAllKeys(value));
        keys.forEach(k => t.objectStore(store).delete(k));
        return keys.length;
      });
    },
    async clear(store) { return tx([store], 'readwrite', t => wrap(t.objectStore(store).clear())); },
    /** Run several operations atomically across stores. fn receives (t) */
    tx
  };

  DF.db = DB;
})();
