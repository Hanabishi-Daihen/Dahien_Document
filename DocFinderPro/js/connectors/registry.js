/* Document Connector registry.
 * Every connector implements the same contract and emits items in the
 * Standard Document Metadata input format:
 *   { path, name, size, modified_at, created_at?, owner?, last_modified_by?,
 *     web_url?, external_id?, deleted?, getFile(): Promise<Blob> }
 *
 * Contract:
 *   type, label, icon, description, requires (array of human-readable dependencies)
 *   async status(source)          -> { state: online|needs_permission|offline|not_configured|disabled, message }
 *   async requestAccess(source)   -> must be called from a user gesture where the browser needs one
 *   mode(source)                  -> 'full' (unseen items = deleted) | 'delta' (connector reports deletions)
 *   async *list(source, ctx)      -> yields items; ctx = { signal, onProgress }
 *   async getFile(source, doc)    -> Blob of the current file content (for preview/download)
 *   async commit(source, state)   -> optional: persist cursor (delta link) after a successful sync
 */
(function () {
  'use strict';
  const connectors = {};
  DF.connectors = {
    register(c) {
      for (const k of ['type', 'label', 'status', 'list', 'getFile', 'mode']) if (!c[k]) throw new Error(`Connector missing "${k}"`);
      connectors[c.type] = c;
    },
    get(type) { return connectors[type] || null; },
    all() { return Object.values(connectors); },
    async statusOf(source) {
      if (!source.enabled) return { state: 'disabled', message: 'Source disabled' };
      const c = connectors[source.type]; if (!c) return { state: 'offline', message: 'Unknown connector type' };
      try { return await c.status(source); } catch (e) { return { state: 'offline', message: e.message }; }
    }
  };
})();
