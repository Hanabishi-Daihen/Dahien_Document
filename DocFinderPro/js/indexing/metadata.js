/* Standard Document Metadata Schema + rule-based metadata enrichment
 * (revision, family, project, document number, department, approval, expiry)
 * and text chunking for search snippets / RAG. */
(function () {
  'use strict';
  const U = DF.util;

  const REV_PATTERNS = [
    /(?:^|[\s_\-.(\[])rev(?:ision)?[\s_.\-]*([0-9]{1,3}(?:\.[0-9]{1,3})?|[a-z]{1,2}[0-9]?)(?=$|[\s_\-.)\]])/i,
    /(?:^|[\s_\-(\[])v(?:er)?[\s.]?([0-9]{1,3}(?:\.[0-9]{1,3}){0,2})(?=$|[\s_\-)\]])/i,
    /(?:^|[\s_\-(\[])r([0-9]{1,3})(?=$|[\s_\-)\]])/i
  ];
  const NOISE = /(?:^|[\s_\-(\[])(latest|final|copy|new|old|updated|\(\d+\))(?=$|[\s_\-)\]])/gi;

  function stripExt(name) { return String(name).replace(/\.[^.]+$/, ''); }

  function parseRevision(name) {
    const base = stripExt(name);
    for (const re of REV_PATTERNS) {
      const m = re.exec(base);
      if (m) return { label: m[1].toUpperCase(), token: m[0] };
    }
    return null;
  }

  /** Comparable key for revision labels: letters < numbers (A,B = pre-issue; 0,1,2 = issued). */
  function revisionKey(label) {
    if (!label) return [-1];
    if (/^\d/.test(label)) return [1, ...label.split('.').map(n => parseInt(n, 10) || 0)];
    const letters = label.replace(/\d+$/, ''); const num = parseInt(label.slice(letters.length) || '0', 10);
    let v = 0; for (const ch of letters) v = v * 26 + (ch.charCodeAt(0) - 64);
    return [0, v, num];
  }
  function compareRevisions(a, b) {
    const ka = revisionKey(a), kb = revisionKey(b);
    for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
      const x = ka[i] || 0, y = kb[i] || 0; if (x !== y) return x - y;
    }
    return 0;
  }

  function familyKey(name) {
    let base = stripExt(name);
    const rev = parseRevision(name);
    if (rev) base = base.replace(rev.token, ' ');
    base = base.replace(NOISE, ' ');
    const norm = base.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    return norm + '|' + U.typeOfExt(U.extOf(name));
  }

  function firstRuleMatch(rules, haystack, field) {
    const h = haystack.toLowerCase();
    for (const r of rules || []) if (r.keyword && h.includes(String(r.keyword).toLowerCase())) return r[field];
    return null;
  }

  function safeRegex(src, flags) { try { return new RegExp(src, flags); } catch (e) { return null; } }

  /** Build the Standard Document Metadata from connector item + extraction result.
   *  All connectors produce: { source_id, path, name, size, modified_at, created_at?, owner?, web_url?, external_id? } */
  function enrich(item, extracted) {
    const cfg = DF.settings.get().metadata;
    const ext = U.extOf(item.name);
    const hay = item.path + ' ' + (extracted && extracted.meta && extracted.meta.title || '');
    const projRe = safeRegex(cfg.projectPattern, 'gi'); const docRe = safeRegex(cfg.documentNumberPattern, 'g');
    const textHead = extracted ? (extracted.text || '').slice(0, 5000) : '';
    const projects = new Set(); const docNums = new Set();
    if (projRe) (item.path + ' ' + textHead).replace(projRe, m => { projects.add(m.toUpperCase()); return m; });
    if (docRe) (item.name + ' ' + textHead).replace(docRe, m => { docNums.add(m.toUpperCase()); return m; });
    const folders = item.path.split('/').slice(0, -1);
    const department = firstRuleMatch(cfg.departmentRules, item.path, 'department') || folders[0] || 'General';
    const approval = firstRuleMatch(cfg.approvalRules, item.path, 'status') || 'Unknown';
    const days = firstRuleMatch(cfg.expiryRules, item.path, 'days');
    const rev = parseRevision(item.name);
    const meta = (extracted && extracted.meta) || {};
    const modified = item.modified_at || meta.modified || null;
    const out = {
      name: item.name,
      ext,
      file_type: U.typeOfExt(ext),
      title: meta.title || stripExt(item.name),
      revision: rev ? rev.label : null,
      family_key: familyKey(item.name),
      project_numbers: Array.from(projects),
      project: Array.from(projects)[0] || null,
      document_numbers: Array.from(docNums),
      document_number: Array.from(docNums)[0] || null,
      department,
      approval_status: approval,
      owner: item.owner || meta.author || null,
      last_modified_by: item.last_modified_by || meta.lastModifiedBy || null,
      created_at: item.created_at || meta.created || null,
      modified_at: modified,
      expires_at: days && modified ? new Date(new Date(modified).getTime() + days * 86400000).toISOString() : null,
      page_count: meta.pageCount || (extracted && extracted.pages ? extracted.pages.length : null),
      extraction_method: extracted ? extracted.method : 'pending'
    };
    return Object.assign(out, DF.classifier.fieldsFor({ name: out.name, path: item.path, title: out.title, file_type: out.file_type, text: extracted ? extracted.text : '' }));
  }

  /** Split text into overlapping chunks, keeping page numbers for citations. */
  function chunk(extracted, documentId) {
    const { chunkSize, chunkOverlap } = DF.settings.get().indexing;
    const units = extracted.pages && extracted.pages.length ? extracted.pages : [{ page: null, label: null, text: extracted.text || '' }];
    const chunks = []; let idx = 0;
    for (const u of units) {
      const t = (u.text || '').replace(/\s+\n/g, '\n').trim();
      if (!t) continue;
      for (let start = 0; start < t.length; start += Math.max(1, chunkSize - chunkOverlap)) {
        let end = Math.min(t.length, start + chunkSize);
        if (end < t.length) { const sp = t.lastIndexOf(' ', end); if (sp > start + chunkSize * 0.6) end = sp; }
        chunks.push({ id: `${documentId}:${idx}`, document_id: documentId, chunk_index: idx, page: u.page, page_label: u.label, text: t.slice(start, end) });
        idx++;
        if (end >= t.length) break;
      }
    }
    return chunks;
  }

  DF.metadata = { enrich, parseRevision, compareRevisions, familyKey, chunk };
})();
