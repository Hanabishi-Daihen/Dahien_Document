/* Application bootstrap. */
(function () {
  'use strict';
  let rescanTimer = null;

  function configurePdfJs() {
    if (!window.pdfjsLib) return;
    // pdf.worker.min.js is loaded as a classic <script> (exposes window.pdfjsWorker),
    // so pdf.js runs its worker code in-page. This works from file:// where real
    // Web Workers are blocked by the browser.
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'assets/vendor/pdfjs/pdf.worker.min.js';
  }

  /** Background rescan of online sources while the page is open (no OS scheduler/PowerShell needed). */
  function scheduleRescan() {
    clearInterval(rescanTimer);
    const min = DF.settings.get().indexing.autoRescanMinutes;
    if (!min) return;
    rescanTimer = setInterval(async () => {
      if (!DF.auth.current() || !DF.authz.can('indexing.run') || DF.shared.isReader()) return;
      for (const s of await DF.db.getAll('document_sources')) {
        if (!s.enabled) continue;
        const st = await DF.connectors.statusOf(s);
        if (st.state === 'online') DF.indexer.enqueue(s.id, 'scheduler');
        else if (st.state === 'offline' && s.last_status !== 'offline') {
          s.last_status = 'offline'; await DF.db.put('document_sources', s);
          await DF.notify.create({ type: ['local', 'network'].includes(s.type) ? 'server_offline' : 'source_connection_failed', title: `Source unreachable: ${s.name}`, message: st.message, source_id: s.id });
        }
      }
      DF.indexer.checkExpiry();
    }, Math.max(1, min) * 60000);
  }

  async function boot() {
    const app = document.getElementById('app');
    try {
      configurePdfJs();
      await DF.db.open();
      await DF.settings.load();
      await DF.roles.load();
      await DF.search.init();
      await DF.shared.init().catch(e => DF.log.warn('shared', 'Shared workspace not available: ' + e.message));
      DF.ai.schedule();
      scheduleRescan();
      DF.events.on('settings:changed', (s) => { if (s === 'indexing') scheduleRescan(); if (s === 'classification') DF.classifier.reclassifyAll(); });
      // Classify documents indexed before categories existed / after rules changed (background, no re-sync needed)
      setTimeout(() => DF.classifier.reclassifyAll().catch(e => DF.log.warn('classifier', e.message)), 1500);
      DF.audit.purgeOld().catch(() => {});
      DF.notify.prune().catch(() => {});
      await DF.shell.start();
      document.addEventListener('keydown', (e) => {
        if (e.key === '/' && !/input|textarea|select/i.test(document.activeElement.tagName)) { const i = document.querySelector('.df-global-search input'); if (i) { e.preventDefault(); i.focus(); } }
      });
      // Re-check session idle timeout periodically
      setInterval(async () => { if (DF.auth.isIdleExpired()) { await DF.auth.logout('idle'); DF.shell.start(); DF.ui.toast('Signed out after inactivity', 'warning'); } }, 60000);
    } catch (e) {
      DF.log.error('boot', 'Startup failed', e);
      app.innerHTML = `<div class="container py-5"><div class="alert alert-danger"><h5>DocFinder Pro could not start</h5><p>${DF.util.escapeHtml(e.message)}</p><p class="mb-0">Use the latest Microsoft Edge or Google Chrome. If the problem persists, contact your administrator.</p></div></div>`;
    }
  }

  window.addEventListener('unhandledrejection', (e) => DF.log.error('app', 'Unhandled promise rejection', e.reason));
  window.addEventListener('error', (e) => DF.log.error('app', e.message || 'Script error'));
  document.addEventListener('DOMContentLoaded', boot);
})();
