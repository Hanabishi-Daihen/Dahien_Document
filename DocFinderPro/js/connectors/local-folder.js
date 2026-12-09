/* Local Server / Network Shared Folder connector.
 *
 * Uses the File System Access API (Edge/Chrome): the user picks a folder once
 * (a local folder, a mapped drive, or a UNC path typed into the picker's
 * address bar, e.g. \\fileserver\Projects). The directory handle is stored in
 * IndexedDB; the browser asks the user to re-grant read access per session
 * unless "Allow on every visit" is chosen.
 *
 * Because the browser reads files AS THE SIGNED-IN WINDOWS USER, SMB/NTFS
 * permissions are enforced by Windows itself (source-side permission check).
 *
 * Fallback type "upload": a one-time folder snapshot via <input webkitdirectory>
 * for browsers/policies without the File System Access API. Files stay
 * available only during the browser session (re-select to rescan/preview).
 */
(function () {
  'use strict';
  const U = DF.util;
  const snapshots = {}; // source_id -> Map(path -> File)  (session only)

  const fsSupported = typeof window.showDirectoryPicker === 'function';

  function excluded(name, isDir) {
    const cfg = DF.settings.get().indexing;
    if (isDir) return cfg.excludeFolders.some(f => f.toLowerCase() === name.toLowerCase());
    return cfg.excludePatterns.some(g => U.globToRegex(g).test(name));
  }

  async function getHandle(source) {
    const row = await DF.db.get('source_handles', source.id);
    return row ? row.handle : null;
  }

  async function* walk(dir, prefix, depth, ctx) {
    const max = DF.settings.get().indexing.maxDepth;
    if (depth > max) return;
    for await (const [name, h] of dir.entries()) {
      if (ctx.signal && ctx.signal.aborted) return;
      if (excluded(name, h.kind === 'directory')) continue;
      const path = prefix ? prefix + '/' + name : name;
      if (h.kind === 'directory') {
        if (ctx.scope && DF.scope.skipDir(path, ctx.scope)) continue;   // excluded by the source's index scope: not even listed
        try { yield* walk(h, path, depth + 1, ctx); }
        catch (e) { ctx.onWarning && ctx.onWarning(`Cannot read folder ${path}: ${e.message}`); }
      } else {
        let file;
        try { file = await h.getFile(); }
        catch (e) { ctx.onWarning && ctx.onWarning(`Cannot read ${path}: ${e.message}`); continue; }
        yield { path, name, size: file.size, modified_at: U.toUtc(file.lastModified), getFile: async () => file };
      }
    }
  }

  async function resolveFile(dir, relPath) {
    const parts = U.safeRelPath(relPath).split('/');
    let cur = dir;
    for (let i = 0; i < parts.length - 1; i++) cur = await cur.getDirectoryHandle(parts[i]);
    const fh = await cur.getFileHandle(parts[parts.length - 1]);
    return fh.getFile();
  }

  const base = {
    mode: () => 'full',
    async status(source) {
      if (!fsSupported) return { state: 'offline', message: 'This browser does not support folder access. Use Edge or Chrome.' };
      const h = await getHandle(source);
      if (!h) return { state: 'not_configured', message: 'No folder selected' };
      const p = await h.queryPermission({ mode: 'read' });
      if (p === 'granted') {
        try { await h.entries().next(); return { state: 'online', message: 'Connected' }; }
        catch (e) { return { state: 'offline', message: 'Folder unreachable: ' + e.message }; }
      }
      return { state: 'needs_permission', message: 'Click "Connect" to grant read access for this session' };
    },
    async requestAccess(source, { pick = false } = {}) {
      if (!fsSupported) throw new Error('Folder access is not supported by this browser');
      let h = pick ? null : await getHandle(source);
      if (!h) {
        h = await window.showDirectoryPicker({ id: 'df-' + source.id.slice(0, 8), mode: 'read' });
        await DF.db.put('source_handles', { source_id: source.id, handle: h, folder_name: h.name });
      }
      const p = await h.requestPermission({ mode: 'read' });
      if (p !== 'granted') throw new Error('Read permission was not granted');
      return h.name;
    },
    async *list(source, ctx = {}) {
      const h = await getHandle(source);
      if (!h) throw new Error('No folder selected for this source');
      if ((await h.queryPermission({ mode: 'read' })) !== 'granted') throw new Error('Read permission not granted. Click Connect first.');
      yield* walk(h, '', 0, ctx);
    },
    async getFile(source, doc) {
      const h = await getHandle(source);
      const needs = (m) => Object.assign(new Error(m), { code: 'needs_connect' });
      if (!h) throw needs(`This PC has not been given access to the folder of "${source.name}" yet`);
      if ((await h.queryPermission({ mode: 'read' })) !== 'granted') {
        const p = await h.requestPermission({ mode: 'read' }).catch(() => 'prompt');
        if (p !== 'granted') throw needs(`Read permission for "${source.name}" has not been granted on this PC`);
      }
      return resolveFile(h, doc.path);
    }
  };

  DF.connectors.register(Object.assign({}, base, {
    type: 'local', label: 'Local Server', icon: 'bi-hdd-rack-fill',
    description: 'Folder on this PC or on the local server (mapped drive / UNC path).',
    requires: ['Microsoft Edge or Google Chrome (File System Access API)', 'Windows read permission on the folder']
  }));
  DF.connectors.register(Object.assign({}, base, {
    type: 'network', label: 'Network Shared Folder', icon: 'bi-hdd-network-fill',
    description: 'SMB share (\\\\server\\share). Type the UNC path in the folder picker address bar or use a mapped drive.',
    requires: ['Microsoft Edge or Google Chrome', 'SMB access to the share with the user’s Windows account']
  }));

  // ---------- Snapshot (upload) fallback ----------
  DF.connectors.register({
    type: 'upload', label: 'Folder Snapshot', icon: 'bi-folder-symlink-fill',
    description: 'One-time snapshot of a folder selected with the classic file dialog (works without the File System Access API). Rescan/preview require re-selecting the folder in each browser session.',
    requires: ['Any modern browser'],
    mode: () => 'full',
    async status(source) {
      return snapshots[source.id] ? { state: 'online', message: `${snapshots[source.id].size} files loaded this session` }
        : { state: 'needs_permission', message: 'Re-select the folder to rescan or preview files' };
    },
    setFiles(sourceId, fileList) {
      const m = new Map();
      for (const f of fileList) {
        const rel = (f.webkitRelativePath || f.name).split('/').slice(1).join('/') || f.name;
        const parts = rel.split('/');
        if (parts.slice(0, -1).some(p => excluded(p, true)) || excluded(parts[parts.length - 1], false)) continue;
        m.set(U.safeRelPath(rel), f);
      }
      snapshots[sourceId] = m;
      return m.size;
    },
    async *list(source) {
      const m = snapshots[source.id];
      if (!m) throw new Error('Folder snapshot not loaded in this session. Select the folder again.');
      for (const [path, f] of m) yield { path, name: path.split('/').pop(), size: f.size, modified_at: U.toUtc(f.lastModified), getFile: async () => f };
    },
    async getFile(source, doc) {
      const m = snapshots[source.id]; const f = m && m.get(doc.path);
      if (!f) throw new Error('File not available in this session. Re-select the folder in Source Management.');
      return f;
    }
  });

  DF.localFolder = { fsSupported };
})();
