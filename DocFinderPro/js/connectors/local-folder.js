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

  /** Path of an indexed file relative to the folder THIS PC picked. Other PCs may pick the share one or more
   *  levels above/below the indexing PC's folder; `row.prefix` / `row.strip` (set by align) bridge the difference. */
  function mapPath(row, relPath) {
    let parts = U.safeRelPath(relPath).split('/');
    if (row && row.strip) parts = parts.slice(row.strip);
    if (row && row.prefix) parts = row.prefix.split('/').concat(parts);
    return parts;
  }
  async function resolveParts(dir, parts) {
    let cur = dir;
    for (let i = 0; i < parts.length - 1; i++) cur = await cur.getDirectoryHandle(parts[i]);
    return cur.getFileHandle(parts[parts.length - 1]);
  }
  async function resolveFile(dir, relPath, row) { return (await resolveParts(dir, mapPath(row, relPath))).getFile(); }
  const exists = (dir, parts) => resolveParts(dir, parts).then(() => true, () => false);
  const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), ms))]);
  async function rootReachable(h) { try { await withTimeout(h.entries().next(), 8000); return true; } catch (e) { return false; } }

  /** Indexed paths of this source used to check that a picked folder is the right one. */
  function samplePaths(source, n = 12) {
    const out = [];
    for (const d of DF.search.allDocs()) { if (d.source_id === source.id && d.status === 'active') { out.push(d.path); if (out.length >= n) break; } }
    return out;
  }
  async function hits(dir, paths, row) { let n = 0; for (const p of paths) if (await exists(dir, mapPath(row, p))) n++; return n; }

  /** Work out how the folder picked on this PC relates to the indexed paths. Returns {prefix, strip} or null. */
  async function align(h, source) {
    const paths = samplePaths(source);
    if (!paths.length) return { prefix: '', strip: 0 };           // nothing indexed yet: any folder is fine
    const need = Math.max(1, Math.ceil(paths.length / 3));
    if (await hits(h, paths, null) >= need) return { prefix: '', strip: 0 };
    // picked a folder INSIDE the indexed root: its name appears in the indexed paths
    for (const p of paths) {
      const segs = p.split('/'); const i = segs.slice(0, -1).findIndex(s => s.toLowerCase() === h.name.toLowerCase());
      if (i >= 0 && await hits(h, paths, { strip: i + 1 }) >= 1) return { prefix: '', strip: i + 1 };
    }
    // picked a folder ABOVE the indexed root: look for it a few levels down (by name first, then by content)
    const firsts = new Set(paths.map(p => p.split('/')[0].toLowerCase()));
    const want = (source.root_name || '').toLowerCase();
    let level = [{ dir: h, path: '' }];
    for (let depth = 1; depth <= 4 && level.length; depth++) {
      const next = [];
      for (const { dir, path } of level) {
        let n = 0;
        try {
          for await (const [name, child] of dir.entries()) {
            if (child.kind !== 'directory' || excluded(name, true)) continue;
            if (++n > 400) break;
            const sub = path ? path + '/' + name : name;
            if ((want && name.toLowerCase() === want) || firsts.size) {
              if ((want && name.toLowerCase() === want) || await childHasAny(child, firsts)) {
                if (await hits(h, paths, { prefix: sub }) >= need) return { prefix: sub, strip: 0 };
              }
            }
            if (next.length < 3000) next.push({ dir: child, path: sub });
          }
        } catch (e) { /* unreadable folder: skip */ }
      }
      level = next;
    }
    return null;
  }
  async function childHasAny(dir, names) {
    try { for await (const [name] of dir.entries()) if (names.has(name.toLowerCase())) return true; } catch (e) { /* ignore */ }
    return false;
  }

  const accessError = (code, message, source) => Object.assign(new Error(message), { code, access: { code, message, source: { id: source.id, name: source.name, location: source.location || '', root_name: source.root_name || '' } } });
  const where = (s) => s.location || (s.root_name ? `the folder "${s.root_name}"` : `the folder of "${s.name}"`);

  const base = {
    mode: () => 'full',
    async status(source) {
      if (!fsSupported) return { state: 'offline', message: 'This browser does not support folder access. Use Edge or Chrome.' };
      const h = await getHandle(source);
      if (!h) return { state: 'not_configured', message: 'No folder selected' };
      const p = await h.queryPermission({ mode: 'read' });
      if (p === 'granted') {
        if (await rootReachable(h)) return { state: 'online', message: 'Connected' };
        return { state: 'offline', code: 'needs_login', message: `Cannot reach ${where(source)}. If the server asks for a user name and password, sign in to it in Windows File Explorer first (tick "Remember my credentials"), then click Retry.` };
      }
      return { state: 'needs_permission', message: 'Click "Connect" to grant read access for this session' };
    },
    /** verify=true (PCs that only open files): the picked folder must contain this source's indexed files;
     *  it may be the share root or a folder above/below the indexing PC's folder (aligned automatically). */
    async requestAccess(source, { pick = false, verify = false } = {}) {
      if (!fsSupported) throw new Error('Folder access is not supported by this browser');
      let row = pick ? null : await DF.db.get('source_handles', source.id);
      let h = row ? row.handle : null; const picked = !h;
      if (!h) h = await window.showDirectoryPicker({ id: 'df-' + source.id.slice(0, 8), mode: 'read' });
      const p = await h.requestPermission({ mode: 'read' });
      if (p !== 'granted') throw new Error('Read permission was not granted');
      if (picked || (verify && row && row.verified !== true)) {
        let al = { prefix: '', strip: 0 };
        if (verify) {
          if (!(await rootReachable(h))) throw accessError('needs_login', `Windows cannot open "${h.name}". If the server asks for a user name and password, sign in to it in File Explorer first.`, source);
          al = await align(h, source);
          if (!al) throw accessError('wrong_folder', `The folder "${h.name}" does not contain the files of "${source.name}". Choose ${source.root_name ? `the folder "${source.root_name}"` : 'the same folder as the indexing PC'}${source.location ? ` (${source.location})` : ''} or the share above it.`, source);
        }
        row = { source_id: source.id, handle: h, folder_name: h.name, prefix: al.prefix, strip: al.strip, verified: verify };
        await DF.db.put('source_handles', row);
      }
      return h.name + (row.prefix ? ' → ' + row.prefix : '');
    },
    async *list(source, ctx = {}) {
      const h = await getHandle(source);
      if (!h) throw new Error('No folder selected for this source');
      if ((await h.queryPermission({ mode: 'read' })) !== 'granted') throw new Error('Read permission not granted. Click Connect first.');
      yield* walk(h, '', 0, ctx);
    },
    async getFile(source, doc) {
      const row = await DF.db.get('source_handles', source.id); const h = row && row.handle;
      if (!h) throw accessError('needs_connect', `This PC has not been given access to ${where(source)} yet.`, source);
      if ((await h.queryPermission({ mode: 'read' })) !== 'granted') {
        const p = await h.requestPermission({ mode: 'read' }).catch(() => 'prompt');
        if (p !== 'granted') throw accessError('needs_connect', `Read permission for "${source.name}" has not been granted on this PC yet.`, source);
      }
      try { return await resolveFile(h, doc.path, row); }
      catch (e) {
        if (!(await rootReachable(h))) throw accessError('needs_login', `Cannot reach ${where(source)}. The server may need your Windows user name and password, or the network is down.`, source);
        const parts = mapPath(row, doc.path);
        if (parts.length > 1 && !(await h.getDirectoryHandle(parts[0]).then(() => true, () => false))) {
          throw accessError('wrong_folder', `The folder chosen on this PC ("${h.name}") does not match the indexed folder of "${source.name}". Choose the folder again.`, source);
        }
        throw accessError('not_found', `"${doc.name}" was not found at its indexed location — it may have been moved, renamed or deleted since the last sync.`, source);
      }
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
