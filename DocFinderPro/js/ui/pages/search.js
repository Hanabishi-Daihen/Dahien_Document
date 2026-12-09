/* Global Search with Advanced Filter */
(function () {
  'use strict';
  const UI = DF.ui, esc = UI.esc;

  const list = (v) => (v ? String(v).split(',').filter(Boolean) : []);
  function filtersFromParams(p) {
    const f = {};
    if (p.types) f.types = list(p.types);
    if (p.src) f.sources = list(p.src);
    if (p.dept) f.departments = list(p.dept);
    if (p.proj) f.projects = list(p.proj);
    if (p.approval) f.approval = list(p.approval);
    if (p.cat) f.categories = list(p.cat);
    if (p.rs) f.revision_status = p.rs;
    if (p.rev) f.revision = p.rev;
    if (p.owner) f.owner = p.owner;
    if (p.expired) f.expired = true;
    if (p.mf || p.mt) f.date_modified = { from: p.mf || '', to: p.mt || '' };
    if (p.cf || p.ct) f.date_created = { from: p.cf || '', to: p.ct || '' };
    if (p.if || p.it) f.date_indexed = { from: p.if || '', to: p.it || '' };
    if (p.smin) f.size_min = p.smin;
    if (p.smax) f.size_max = p.smax;
    return f;
  }
  function paramsFromFilters(q, f, sort) {
    const p = { q };
    if (f.types && f.types.length) p.types = f.types.join(',');
    if (f.sources && f.sources.length) p.src = f.sources.join(',');
    if (f.departments && f.departments.length) p.dept = f.departments.join(',');
    if (f.projects && f.projects.length) p.proj = f.projects.join(',');
    if (f.approval && f.approval.length) p.approval = f.approval.join(',');
    if (f.categories && f.categories.length) p.cat = f.categories.join(',');
    if (f.revision_status) p.rs = f.revision_status;
    if (f.revision) p.rev = f.revision;
    if (f.owner) p.owner = f.owner;
    if (f.expired) p.expired = 1;
    if (f.date_modified) { p.mf = f.date_modified.from; p.mt = f.date_modified.to; }
    if (f.date_created) { p.cf = f.date_created.from; p.ct = f.date_created.to; }
    if (f.date_indexed) { p.if = f.date_indexed.from; p.it = f.date_indexed.to; }
    if (f.size_min) p.smin = f.size_min;
    if (f.size_max) p.smax = f.size_max;
    if (sort) p.sort = sort;
    return p;
  }
  DF.searchParams = { filtersFromParams, paramsFromFilters };

  const isoDaysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

  DF.pages.search = {
    title: 'Search',
    async render(el, params) {
      const q = params.q || '';
      const f = filtersFromParams(params);
      const sort = params.sort || '';
      const page = parseInt(params.page || '1', 10);
      const res = await UI.call('GET', '/search', { q, filters: f, sort, page });
      if (!res) { el.innerHTML = ''; return; }
      const fc = res.facets;
      const chk = (group, val, label, checked, count) => `<div class="form-check"><input class="form-check-input" type="checkbox" data-g="${group}" value="${esc(val)}" id="f-${group}-${esc(val)}" ${checked ? 'checked' : ''}><label class="form-check-label d-flex justify-content-between" for="f-${group}-${esc(val)}"><span>${label}</span>${count != null ? `<span class="text-muted-2 fs-7">(${count})</span>` : ''}</label></div>`;
      const dm = f.date_modified || {};
      const dateMode = !dm.from && !dm.to ? 'any' : (!dm.to && dm.from === isoDaysAgo(7)) ? '7' : (!dm.to && dm.from === isoDaysAgo(30)) ? '30' : 'custom';
      const group = (id, title, body, open = true) => `<div class="df-filter-group"><div class="ttl" data-bs-toggle="collapse" data-bs-target="#fg-${id}">${title}<i class="bi bi-chevron-${open ? 'up' : 'down'} fs-8"></i></div><div class="collapse ${open ? 'show' : ''}" id="fg-${id}">${body}</div></div>`;
      const facetList = (obj, sel, g, labeler) => Object.entries(obj).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, c]) => chk(g, k, esc(labeler ? labeler(k) : k), (sel || []).includes(k), c)).join('') || '<div class="fs-7 text-muted-2">—</div>';
      const categoryList = (counts, sel) => {
        const cats = DF.classifier.categories();
        const rows = cats.map(c => [c.id, `<i class="bi ${esc(c.icon)}" style="color:${esc(c.color)}"></i> ${esc(c.label)}`, counts[c.id] || 0])
          .concat([['_none', '<i class="bi bi-question-circle text-muted-2"></i> Unclassified', counts._none || 0]]);
        return rows.map(([id, lbl, n]) => chk('cat', id, lbl, (sel || []).includes(id), n)).join('') +
          '<div class="fs-8 text-muted-2 mt-1">Auto-classified from file name, folder and content. Search <code>cat:bom</code> also works.</div>';
      };
      const srcName = (id) => res.source_names[id] || 'Unknown';
      const advOpen = !!params.adv;

      el.innerHTML = `
        <div class="df-card mb-3"><div class="df-card-body">
          <form class="input-group input-group-lg" data-sf><span class="input-group-text bg-white"><i class="bi bi-search text-primary"></i></span>
            <input class="form-control" name="q" value="${esc(q)}" placeholder='Search… e.g. control wiring  "exact phrase"  project:PP0984B  type:pdf  rev:2.1  -draft'>
            <button class="btn btn-primary">Search</button></form>
          <div class="d-flex flex-wrap gap-2 mt-3 align-items-center">
            <button class="df-chip ${!f.types ? 'active' : ''}" data-type=""><i class="bi bi-grid-fill"></i>All</button>
            ${Object.entries(DF.FILE_TYPES).map(([k, t]) => `<button class="df-chip ${(f.types || []).includes(k) ? 'active' : ''}" data-type="${k}"><i class="bi ${t.icon}" style="color:${t.color}"></i>${t.label}<span class="count">${fc.types[k] || 0}</span></button>`).join('')}
            <button class="df-chip ms-auto" data-bs-toggle="collapse" data-bs-target="#df-filters-col"><i class="bi bi-funnel"></i> Advanced Search</button>
          </div>
        </div></div>
        <div class="row g-3">
          <div class="col-lg-3 collapse d-lg-block ${advOpen ? 'show' : ''}" id="df-filters-col">
            <div class="df-card"><div class="df-card-header"><h5>Filters</h5><a href="#/search?q=${encodeURIComponent(q)}" class="ms-auto fs-7">Clear All</a></div>
            <div class="df-card-body py-0" data-filters>
              ${group('cat', 'Document Category', categoryList(fc.categories || {}, f.categories))}
              ${group('date', 'Date Modified', `
                ${[['any', 'Any Time'], ['7', 'Last 7 Days'], ['30', 'Last 30 Days'], ['custom', 'Custom Range']].map(([v, l]) => `<div class="form-check"><input class="form-check-input" type="radio" name="dmode" value="${v}" id="dm-${v}" ${dateMode === v ? 'checked' : ''}><label class="form-check-label" for="dm-${v}">${l}</label></div>`).join('')}
                <div class="d-flex gap-1 mt-1"><input type="date" class="form-control form-control-sm" data-k="mf" value="${esc(dm.from || '')}" aria-label="Modified from"><input type="date" class="form-control form-control-sm" data-k="mt" value="${esc(dm.to || '')}" aria-label="Modified to"></div>`)}
              ${group('rev', 'Revision', `
                ${[['', 'All revisions'], ['latest', 'Latest Revision only'], ['latest_approved', 'Latest Approved Revision'], ['superseded', 'Superseded only']].map(([v, l]) => `<div class="form-check"><input class="form-check-input" type="radio" name="rs" value="${v}" id="rs-${v || 'all'}" ${(f.revision_status || '') === v ? 'checked' : ''}><label class="form-check-label" for="rs-${v || 'all'}">${l}</label></div>`).join('')}
                <input class="form-control form-control-sm mt-1" placeholder="Exact revision (e.g. 2.1, B)" data-k="rev" value="${esc(f.revision || '')}">`)}
              ${group('appr', 'Document Status', facetList(fc.approval, f.approval, 'approval'))}
              ${group('proj', 'Project', facetList(fc.projects, f.projects, 'proj'), !!(f.projects && f.projects.length))}
              ${group('dept', 'Department', facetList(fc.departments, f.departments, 'dept'), !!(f.departments && f.departments.length))}
              ${group('src', 'Source', facetList(fc.sources, f.sources, 'src', srcName), !!(f.sources && f.sources.length))}
              ${group('more', 'More filters', `
                <label class="form-label fs-7 mb-0 mt-1">Owner / Author</label><input class="form-control form-control-sm" data-k="owner" value="${esc(f.owner || '')}">
                <label class="form-label fs-7 mb-0 mt-2">Date Created</label><div class="d-flex gap-1"><input type="date" class="form-control form-control-sm" data-k="cf" value="${esc((f.date_created || {}).from || '')}"><input type="date" class="form-control form-control-sm" data-k="ct" value="${esc((f.date_created || {}).to || '')}"></div>
                <div class="fs-8 text-muted-2">Local folders: creation date comes from Office/PDF metadata when available.</div>
                <label class="form-label fs-7 mb-0 mt-2">Date Indexed</label><div class="d-flex gap-1"><input type="date" class="form-control form-control-sm" data-k="if" value="${esc((f.date_indexed || {}).from || '')}"><input type="date" class="form-control form-control-sm" data-k="it" value="${esc((f.date_indexed || {}).to || '')}"></div>
                <label class="form-label fs-7 mb-0 mt-2">File Size (KB)</label><div class="d-flex gap-1"><input type="number" min="0" class="form-control form-control-sm" placeholder="min" data-k="smin" value="${esc(f.size_min || '')}"><input type="number" min="0" class="form-control form-control-sm" placeholder="max" data-k="smax" value="${esc(f.size_max || '')}"></div>
                <div class="form-check mt-2"><input class="form-check-input" type="checkbox" id="f-exp" data-k="expired" ${f.expired ? 'checked' : ''}><label class="form-check-label" for="f-exp">Expired only</label></div>`, advOpen)}
              <div class="py-3"><button class="btn btn-primary btn-sm w-100" data-apply>Apply filters</button></div>
            </div></div>
          </div>
          <div class="col-lg-9">
            <div class="df-card">
              <div class="df-card-header flex-wrap">
                <span>Found <b>${res.total.toLocaleString()}</b> documents in ${(res.took_ms / 1000).toFixed(2)} seconds${res.mode === 'or' ? ' <span class="badge text-bg-light border" title="No document matched all words; showing documents matching any word">any word</span>' : ''}</span>
                <div class="ms-auto d-flex gap-2 align-items-center">
                  <label class="fs-7 text-muted-2" for="df-sort">Sort by:</label>
                  <select id="df-sort" class="form-select form-select-sm" style="width:auto" data-sort>
                    ${[['relevance', 'Relevance'], ['modified_desc', 'Latest Modified'], ['revision_desc', 'Latest Revision'], ['indexed_desc', 'Recently Indexed'], ['created_desc', 'Date Created'], ['modified_asc', 'Oldest'], ['name', 'Name'], ['size_desc', 'Size']].map(([v, l]) => `<option value="${v}" ${(sort || (q ? 'relevance' : 'modified_desc')) === v ? 'selected' : ''}>${l}</option>`).join('')}
                  </select>
                  <button class="btn btn-sm btn-outline-primary" data-save title="Save this search"><i class="bi bi-bookmark-plus"></i> Save</button>
                </div>
              </div>
              <div data-results>${res.items.length ? res.items.map((d, i) => UI.docRow(d, { terms: res.terms.concat(res.phrases), selected: i === 0 && !!q })).join('') : UI.empty('bi-search', q ? 'No documents match your search.' : 'No documents to show.', '<div class="fs-7 mt-2">Tips: check spelling, remove filters, or use fewer words.</div>')}</div>
              ${UI.pagination(res.total, res.page, res.pageSize)}
            </div>
          </div>
        </div>`;

      const go = (patch) => DF.shell.go('search', Object.assign(paramsFromFilters(q, f, sort), patch));
      el.querySelector('[data-sf]').onsubmit = (e) => { e.preventDefault(); DF.shell.go('search', Object.assign(paramsFromFilters(e.target.q.value.trim(), f, sort), { page: 1 })); };
      el.querySelectorAll('[data-type]').forEach(b => b.onclick = () => { const t = b.dataset.type; const cur = f.types || []; const nt = !t ? [] : cur.includes(t) ? cur.filter(x => x !== t) : cur.concat(t); go({ types: nt.join(','), page: 1 }); });
      el.querySelector('[data-sort]').onchange = (e) => go({ sort: e.target.value, page: 1 });
      el.querySelectorAll('[data-page]').forEach(b => b.onclick = () => go({ page: b.dataset.page }));
      const gt = el.querySelector('[data-goto]'); if (gt) gt.onchange = () => go({ page: gt.value });
      el.querySelectorAll('input[name=dmode]').forEach(r => r.onchange = () => {
        const mf = el.querySelector('[data-k=mf]'), mt = el.querySelector('[data-k=mt]');
        if (r.value === 'any') { mf.value = ''; mt.value = ''; } else if (r.value === '7') { mf.value = isoDaysAgo(7); mt.value = ''; } else if (r.value === '30') { mf.value = isoDaysAgo(30); mt.value = ''; }
        if (r.value !== 'custom') el.querySelector('[data-apply]').click();
      });
      el.querySelectorAll('input[name=rs], [data-filters] input[type=checkbox]').forEach(i => i.onchange = () => el.querySelector('[data-apply]').click());
      el.querySelector('[data-apply]').onclick = () => {
        const nf = { types: f.types };
        const v = (k) => { const i = el.querySelector(`[data-k=${k}]`); return i ? (i.type === 'checkbox' ? i.checked : i.value.trim()) : ''; };
        const groups = (g) => Array.from(el.querySelectorAll(`[data-g=${g}]:checked`)).map(i => i.value);
        nf.approval = groups('approval'); nf.categories = groups('cat'); nf.projects = groups('proj'); nf.departments = groups('dept'); nf.sources = groups('src');
        nf.revision_status = (el.querySelector('input[name=rs]:checked') || {}).value || '';
        nf.revision = v('rev'); nf.owner = v('owner'); nf.expired = v('expired');
        if (v('mf') || v('mt')) nf.date_modified = { from: v('mf'), to: v('mt') };
        if (v('cf') || v('ct')) nf.date_created = { from: v('cf'), to: v('ct') };
        if (v('if') || v('it')) nf.date_indexed = { from: v('if'), to: v('it') };
        nf.size_min = v('smin'); nf.size_max = v('smax');
        DF.shell.go('search', Object.assign(paramsFromFilters(q, nf, sort), { page: 1, adv: params.adv }));
      };
      el.querySelector('[data-save]').onclick = async () => {
        const name = await UI.prompt('Name for this saved search', { title: 'Save search', value: q || 'My search' });
        if (name && name.trim()) { const r = await UI.call('POST', '/saved-searches', { name: name.trim(), q, filters: f, sort }); if (r) UI.toast('Search saved', 'success'); }
      };
      UI.bindDocActions(el);
    }
  };
})();
