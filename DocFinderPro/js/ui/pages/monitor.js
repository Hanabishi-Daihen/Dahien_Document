/* Indexing Monitor + System Health Monitor */
(function () {
  'use strict';
  const UI = DF.ui, esc = UI.esc, U = DF.util;

  DF.pages.indexing = {
    title: 'Indexing Monitor', perm: 'sources.view',
    async render(el) {
      const draw = async () => {
        const r = await UI.call('GET', '/admin/indexing/status', null, { quiet: true }); if (!r) return;
        const cur = r.current.running;
        el.innerHTML = `
          <div class="d-flex align-items-center mb-3 gap-2 flex-wrap"><h1 class="df-page-title">Indexing Monitor</h1>
            <div class="ms-auto d-flex gap-2">${DF.authz.can('indexing.run') && cur ? '<button class="btn btn-outline-danger btn-sm" data-cancel><i class="bi bi-stop-circle"></i> Cancel</button>' : ''}
            ${DF.authz.can('*') ? '<button class="btn btn-outline-secondary btn-sm" data-rebuild><i class="bi bi-tools"></i> Rebuild search index</button>' : ''}</div></div>
          <div class="row g-3 mb-3">
            <div class="col-md-4"><div class="df-card df-kpi"><div class="ic bg-primary-subtle text-primary"><i class="bi bi-files"></i></div><div><div class="v">${r.stats.documents.toLocaleString()}</div><div class="l">Documents in index</div></div></div></div>
            <div class="col-md-4"><div class="df-card df-kpi"><div class="ic bg-info-subtle text-info"><i class="bi bi-tags"></i></div><div><div class="v">${r.stats.metaTerms.toLocaleString()}</div><div class="l">Metadata terms</div></div></div></div>
            <div class="col-md-4"><div class="df-card df-kpi"><div class="ic bg-warning-subtle text-warning"><i class="bi bi-hourglass"></i></div><div><div class="v">${r.current.queued.length}</div><div class="l">Queued sources</div></div></div></div>
          </div>
          ${cur ? `<div class="df-card mb-3"><div class="df-card-body"><div class="d-flex align-items-center gap-2"><span class="spinner-border spinner-border-sm text-primary"></span><b>Indexing ${esc(cur.source_name)}</b><span class="fs-7 text-muted-2 ms-auto">started ${U.timeAgo(cur.started_at)} · ${esc(cur.mode)} scan</span></div>
            <div class="fs-7 mt-2">${cur.stats.scanned} scanned · ${cur.stats.new} new · ${cur.stats.updated} updated · ${cur.stats.unchanged} unchanged · ${cur.stats.errors} errors · ${U.formatBytes(cur.stats.bytes)} read</div>
            <div class="fs-8 text-muted-2 text-truncate mt-1">${esc(cur.current || '')}</div>
            <div class="progress mt-2" style="height:6px"><div class="progress-bar progress-bar-striped progress-bar-animated" style="width:100%"></div></div></div></div>` : ''}
          <div class="df-card"><div class="df-card-header"><h6>Job history</h6></div><div class="table-responsive"><table class="table table-sm table-hover mb-0"><thead><tr><th>Started</th><th>Source</th><th>Status</th><th>Scanned</th><th>New</th><th>Updated</th><th>Unchanged</th><th>Deleted</th><th>Errors</th><th>Duration</th><th>By</th></tr></thead><tbody>
            ${r.jobs.map(j => `<tr><td class="fs-7 text-nowrap">${U.formatDate(j.started_at)}</td><td>${esc(j.source_name)}</td><td><span class="badge text-bg-${{ completed: 'success', running: 'primary', failed: 'danger', cancelled: 'secondary' }[j.status] || 'secondary'}">${esc(j.status)}</span></td>
              <td>${j.stats.scanned}</td><td>${j.stats.new}</td><td>${j.stats.updated}</td><td>${j.stats.unchanged}</td><td>${j.stats.deleted}</td>
              <td>${j.stats.errors ? `<a href="#" data-err="${esc(j.id)}">${j.stats.errors}</a>` : 0}</td><td class="fs-7">${j.finished_at ? ((new Date(j.finished_at) - new Date(j.started_at)) / 1000).toFixed(1) + ' s' : '-'}</td><td class="fs-7">${esc(j.triggered_by || '')}</td></tr>`).join('') || `<tr><td colspan="11">${UI.empty('bi-arrow-repeat', 'No indexing jobs yet')}</td></tr>`}
          </tbody></table></div></div>`;
        const c = el.querySelector('[data-cancel]'); if (c) c.onclick = async () => { await UI.call('POST', '/admin/indexing/cancel'); UI.toast('Cancelling…'); };
        const rb = el.querySelector('[data-rebuild]'); if (rb) rb.onclick = async () => {
          if (!(await UI.confirm('Rebuild the full-text index from stored document text? This may take a while for large collections.', { title: 'Rebuild index' }))) return;
          rb.disabled = true; rb.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Rebuilding…';
          const x = await UI.call('POST', '/admin/indexing/rebuild'); if (x) UI.toast(`Index rebuilt: ${x.documents} documents`, 'success'); draw();
        };
        el.querySelectorAll('[data-err]').forEach(a => a.onclick = (e) => { e.preventDefault(); const j = r.jobs.find(x => x.id === a.dataset.err); UI.modal({ title: 'Indexing errors', body: `<pre class="fs-7 mb-0">${esc((j.errors || []).join('\n') + (j.error ? '\n' + j.error : ''))}</pre>` }); });
      };
      await draw();
      const t = U.debounce(draw, 800);
      const offs = [DF.events.on('indexing:progress', t), DF.events.on('indexing:done', draw)];
      DF.pages.indexing.destroy = () => offs.forEach(o => o());
    }
  };

  DF.pages.health = {
    title: 'System Health', perm: 'health.view',
    async render(el) {
      const h = await UI.call('GET', '/admin/health'); if (!h) return;
      const feat = (ok, label, note) => `<li class="list-group-item d-flex justify-content-between"><span>${label}${note ? `<div class="fs-8 text-muted-2">${note}</div>` : ''}</span><span>${ok ? '<i class="bi bi-check-circle-fill text-success"></i>' : '<i class="bi bi-x-circle-fill text-danger"></i>'}</span></li>`;
      const st = h.storage;
      el.innerHTML = `
        <div class="d-flex align-items-center mb-3 gap-2"><h1 class="df-page-title">System Health Monitor</h1><button class="btn btn-sm btn-outline-primary ms-auto" data-refresh><i class="bi bi-arrow-clockwise"></i> Refresh</button></div>
        <div class="row g-3">
          <div class="col-lg-4"><div class="df-card h-100"><div class="df-card-header"><h6>Browser capabilities</h6></div><ul class="list-group list-group-flush fs-7">
            ${feat(h.features.fileSystemAccess, 'Folder access (File System Access API)', 'Needed for Local Server / Network Share sources')}
            ${feat(h.features.decompressionStream, 'Office file extraction (DOCX/XLSX/PPTX)')}
            ${feat(h.features.pdfjs, 'PDF text extraction (pdf.js)')}
            ${feat(h.features.thaiSegmenter, 'Thai word segmentation (Intl.Segmenter)')}
            ${feat(h.features.webCrypto, 'Web Crypto (SHA-256, PBKDF2)')}
            ${feat(h.features.indexedDB, 'IndexedDB storage')}
            ${feat(h.features.msal, 'Microsoft sign-in library (MSAL)', h.protocol === 'file:' ? 'Opened from file:// — M365 sign-in needs http(s) hosting' : '')}
          </ul></div></div>
          <div class="col-lg-4"><div class="df-card h-100"><div class="df-card-header"><h6>Storage & performance</h6></div><div class="df-card-body fs-7">
            ${st ? `<div>Used: <b>${U.formatBytes(st.usage)}</b> of ${U.formatBytes(st.quota)} quota</div><div class="progress my-2" style="height:6px"><div class="progress-bar" style="width:${Math.min(100, (st.usage / st.quota) * 100).toFixed(1)}%"></div></div>
              <div>Persistent storage: ${st.persisted ? '<span class="text-success">granted</span>' : '<span class="text-warning">not granted</span>'} ${!st.persisted && DF.authz.can('*') ? '<button class="btn btn-link btn-sm p-0" data-persist>Request</button>' : ''}</div>` : 'Storage estimate unavailable'}
            <div class="mt-2">Search probe: <b>${h.search.probe_ms} ms</b> (target P95 ≤ 3000 ms)</div>
            ${h.memory ? `<div>JS memory: ${h.memory.usedMB} MB / ${h.memory.limitMB} MB</div>` : ''}
            <hr><table class="table table-sm mb-0">${Object.entries(h.counts).map(([k, v]) => `<tr><td>${esc(k)}</td><td class="text-end">${v.toLocaleString()}</td></tr>`).join('')}</table>
          </div></div></div>
          <div class="col-lg-4"><div class="df-card h-100"><div class="df-card-header"><h6>Services</h6></div><ul class="list-group list-group-flush fs-7">
            <li class="list-group-item d-flex justify-content-between"><span>Core Search</span><span>${UI.statusDot('online')} Online</span></li>
            <li class="list-group-item d-flex justify-content-between"><span>Indexing</span><span>${h.indexing.running ? UI.statusDot('degraded') + ' Running' : UI.statusDot('online') + ' Idle'}</span></li>
            <li class="list-group-item"><div class="d-flex justify-content-between"><span>AI Runtime</span><span>${UI.statusDot(h.ai.status)} ${esc(UI.statusLabel(h.ai.status))}</span></div><div class="fs-8 text-muted-2">${esc(h.ai.message)}${h.ai.served ? ` · served ${h.ai.served}, failed ${h.ai.failed}, avg ${Math.round(h.ai.avgMs)} ms` : ''}</div></li>
            ${h.sources.map(s => `<li class="list-group-item"><div class="d-flex justify-content-between"><span><i class="bi ${UI.sourceIcon(s.type)}"></i> ${esc(s.name)}</span><span>${UI.statusDot(s.status.state)} ${esc(UI.statusLabel(s.status.state))}</span></div><div class="fs-8 text-muted-2">${esc(s.status.message)}${s.last_sync_at ? ' · synced ' + U.timeAgo(s.last_sync_at) : ''}</div></li>`).join('')}
          </ul></div></div>
          <div class="col-12"><div class="df-card"><div class="df-card-header"><h6>Recent warnings & errors (this session)</h6></div><div class="table-responsive"><table class="table table-sm mb-0"><tbody>
            ${h.errors.map(e => `<tr><td class="fs-8 text-nowrap">${U.formatDate(e.ts)}</td><td><span class="badge text-bg-${e.level === 'error' ? 'danger' : 'warning'}">${esc(e.level)}</span></td><td class="fs-7">${esc(e.module)}</td><td class="fs-7">${esc(e.msg)}</td></tr>`).join('') || `<tr><td>${UI.empty('bi-emoji-smile', 'No warnings or errors')}</td></tr>`}
          </tbody></table></div></div></div>
          <div class="col-12 fs-8 text-muted-2">${esc(h.app.name)} v${esc(h.app.version)} · ${esc(h.browser)}</div>
        </div>`;
      el.querySelector('[data-refresh]').onclick = () => DF.shell.reload();
      const p = el.querySelector('[data-persist]'); if (p) p.onclick = async () => { const r = await UI.call('POST', '/admin/storage/persist'); UI.toast(r ? 'Persistent storage granted' : 'Browser declined persistent storage', r ? 'success' : 'warning'); DF.shell.reload(); };
    }
  };
})();
