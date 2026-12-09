/* Help & Support + AI Assistant page */
(function () {
  'use strict';
  const UI = DF.ui, esc = UI.esc, U = DF.util;

  DF.pages.help = {
    title: 'Help & Support',
    async render(el) {
      el.innerHTML = `<h1 class="df-page-title mb-3">Help & Support</h1>
        <div class="row g-3"><div class="col-lg-7"><div class="df-card"><div class="df-card-header"><h6>Search tips</h6></div><div class="df-card-body">
          <table class="table table-sm mb-0"><tbody>
            <tr><td><code>control wiring</code></td><td>Documents containing all words (file name, path, metadata or content). Falls back to any word if nothing matches all.</td></tr>
            <tr><td><code>"wiring diagram"</code></td><td>Exact phrase.</td></tr>
            <tr><td><code>PP0984B</code> / <code>0984</code></td><td>Project or document number — exact and partial matches are ranked first.</td></tr>
            <tr><td><code>project:PP0984B</code></td><td>Only documents of that project.</td></tr>
            <tr><td><code>type:pdf</code> <code>ext:dwg</code></td><td>File type / extension.</td></tr>
            <tr><td><code>rev:2.1</code> <code>docno:EL-1001</code></td><td>Exact revision / document number.</td></tr>
            <tr><td><code>dept:engineering</code> <code>owner:somchai</code></td><td>Department / owner contains.</td></tr>
            <tr><td><code>-draft</code></td><td>Exclude a word.</td></tr>
            <tr><td>ภาษาไทย</td><td>Thai words are segmented automatically (e.g. <code>แบบไฟฟ้า</code>).</td></tr>
          </tbody></table></div></div>
          <div class="df-card mt-3"><div class="df-card-header"><h6>Revision terms</h6></div><div class="df-card-body fs-7">
            <p><b>Latest Modified</b> — the file in a document family with the newest modified date.<br><b>Latest Revision</b> — the highest revision label (e.g. v2.1 &gt; v2.0, Rev C &gt; Rev B, Rev 0 &gt; Rev C).<br><b>Latest Approved Revision</b> — highest revision whose status is Approved (folder/file name contains “Approved”, “IFC”…).<br><b>Superseded</b> — an older revision of a family that has a newer revision.</p>
            <p class="mb-0">A <i>family</i> is all files with the same base name once revision tokens (v2.1, Rev B, R03…) are removed.</p></div></div></div>
          <div class="col-lg-5"><div class="df-card"><div class="df-card-header"><h6>About</h6></div><div class="df-card-body fs-7">
            <p><b>${esc(DF.APP.name)}</b> v${esc(DF.APP.version)} — ${esc(DF.APP.tagline)}.</p>
            <p>Runs entirely inside Microsoft Edge / Google Chrome on the internal network. No data is sent to the cloud. Documents are read with your own Windows / Microsoft 365 permissions.</p>
            <p>Manuals: <code>docs/07-user-manual.md</code>, deployment: <code>docs/06-deployment-guide.md</code>.</p>
            <p class="mb-0">Problems? Open <a href="#/health">System Health</a> (administrators) or contact your DocFinder administrator.</p></div></div>
          <div class="df-card mt-3"><div class="df-card-header"><h6>Keyboard</h6></div><div class="df-card-body fs-7"><kbd>/</kbd> focus search · <kbd>↑</kbd><kbd>↓</kbd> suggestions · <kbd>Enter</kbd> open · <kbd>Esc</kbd> close</div></div></div></div>`;
    }
  };

  DF.pages.ai = {
    title: 'AI Assistant',
    async render(el) {
      const conv = (await DF.api.get('/ai/conversations')).data || [];
      el.innerHTML = `<h1 class="df-page-title mb-3">AI Assistant</h1><div class="row g-3"><div class="col-lg-8" data-panel></div>
        <div class="col-lg-4"><div class="df-card"><div class="df-card-header"><h6>My conversations</h6></div>${conv.length ? conv.slice(0, 30).map(c => `<a href="#" class="df-notif text-decoration-none text-reset" data-c="${esc(c.id)}"><i class="bi bi-chat-left-text"></i><div class="min-w-0"><div class="text-truncate">${esc(c.title)}</div><div class="fs-8 text-muted-2">${U.timeAgo(c.updated_at)}</div></div></a>`).join('') : UI.empty('bi-chat', 'No conversations yet')}</div>
          <div class="df-card mt-3"><div class="df-card-body fs-7 text-muted-2"><i class="bi bi-shield-check"></i> Read-only assistant. Answers use only documents you are allowed to open and always show citations (file, revision, page). Conversations are private to your account.</div></div></div></div>`;
      DF.aiPanel(el.querySelector('[data-panel]'), { compact: false });
      el.querySelectorAll('[data-c]').forEach(a => a.onclick = async (e) => {
        e.preventDefault();
        const r = await UI.call('GET', `/ai/conversations/${a.dataset.c}`); if (!r) return;
        const chat = el.querySelector('[data-chat]');
        chat.innerHTML = r.messages.map(m => `<div class="df-msg ${m.role}">${m.role === 'assistant' ? DF.aiPanel.renderAnswer(m) : esc(m.content)}</div>`).join('');
      });
    }
  };
})();
