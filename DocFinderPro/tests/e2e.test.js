/* End-to-end test for DocFinder Pro (runs the real index.html from file:// in Chromium).
 * Usage:  node tests/e2e.test.js [screenshotDir]
 * Requires: Node 18+, Playwright with Chromium, Python 3 (to generate sample documents). */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.argv[2] || null;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'df-e2e-'));
const samples = path.join(work, 'samples');
execFileSync('python3', [path.join(__dirname, 'make_samples.py'), samples]);

let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  ✔', name); } else { failed++; console.log('  ✘', name, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); }
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  const api = (method, p, body) => page.evaluate(([m, p, b]) => DF.api.request(m, p, b), [method, p, body]);
  const search = async (q, filters = {}, extra = {}) => (await page.evaluate(([q, f, x]) => DF.api.get('/search', Object.assign({ q, filters: f, record: false }, x)), [q, filters, extra])).data;
  const waitIdle = () => page.waitForFunction(() => !DF.indexer.status().running && !DF.indexer.status().queued.length, null, { timeout: 60000 });

  console.log('1. First-run setup');
  await page.goto('file://' + path.join(ROOT, 'index.html'));
  await page.waitForSelector('form [name=username]');
  await page.fill('[name=display_name]', 'Premwit C.');
  await page.fill('[name=username]', 'admin');
  await page.fill('[name=password]', 'Admin12345');
  await page.click('button[type=submit]');
  await page.waitForSelector('.df-sidebar');
  check('admin created and signed in', await page.isVisible('.df-topbar'));

  console.log('2. Add Folder Snapshot source & index');
  const defTypes = await page.evaluate(() => DF.settings.get().indexing.scope.fileTypes);
  check('default sync scope is PDF, Word, Excel and images only', JSON.stringify(defTypes) === JSON.stringify(['pdf', 'word', 'excel', 'image']), defTypes);
  // sections 2–20 exercise every format (text, PowerPoint, CAD …): sync all types there; §21 tests the default
  const setFileTypes = (types) => page.evaluate(async (t) => { const v = JSON.parse(JSON.stringify(DF.settings.get().indexing)); v.scope.fileTypes = t; return DF.api.put('/admin/settings/indexing', { value: v }); }, types);
  await setFileTypes([]);
  await page.goto(page.url().split('#')[0] + '#/sources');
  await page.click('[data-add]');
  await page.selectOption('.modal [name=type]', 'upload');
  await page.fill('.modal [name=name]', 'Local Server');
  await page.click('.modal [data-ok]');
  await page.waitForSelector('[data-snap]', { state: 'attached' });
  await page.setInputFiles('[data-snap]', samples);
  await page.waitForTimeout(300);
  await waitIdle();
  const st = (await api('GET', '/admin/indexing/status')).data;
  const job = st.jobs[0];
  check('indexing job completed', job && job.status === 'completed', job);
  check('12 files indexed (Thumbs.db and ~$ lock file excluded)', job.stats.new === 12, job.stats);
  check('no extraction errors', job.stats.errors === 0, job.errors);

  console.log('3. Search');
  let r = await search('control wiring');
  const names = r.items.map(i => i.name);
  check('"control wiring" finds results', r.total >= 5, names);
  check('latest revision ranks above superseded one', names.indexOf('Control_Wiring_Diagram_v2.1.pdf') < names.indexOf('Control_Wiring_Diagram_v2.0.pdf'), names);
  check('search time < 3s', r.took_ms < 3000, r.took_ms);
  r = await search('"interlock circuit"');
  check('exact phrase only in v2.1 (PDF content)', r.total === 1 && r.items[0].name === 'Control_Wiring_Diagram_v2.1.pdf', r.items.map(i => i.name));
  r = await search('ติดตั้ง');
  check('Thai word search in content', r.items.some(i => i.name === 'Thai_Panel_Installation_Guide.txt'), r.items.map(i => i.name));
  const thTok = await page.evaluate(() => [DF.tokenizer.tokenize('ขั้นตอนการติดตั้งตู้ควบคุม_Rev_A.pdf'), DF.tokenizer.tokenize('ติดตั้ง ตู้ควบคุม')]);
  check('Thai filename tokenization matches query tokenization', thTok[1].every(t => thTok[0].includes(t)), thTok);
  r = await search('0984');
  check('partial project number', r.total >= 5, r.total);
  r = await search('', { projects: ['PP0984B'] });
  check('project filter', r.total >= 7 && r.items.every(i => i.project_numbers.includes('PP0984B')), r.total);
  r = await search('MCC-01');
  check('XLSX cell content searchable', r.items.some(i => i.name.endsWith('.xlsx')), r.items.map(i => i.name));
  r = await search('"grey insulation"');
  check('DOCX content searchable', r.items.some(i => i.name.endsWith('.docx')), r.items.map(i => i.name));
  r = await search('FAT schedule');
  check('PPTX content searchable', r.items.some(i => i.name.endsWith('.pptx')), r.items.map(i => i.name));
  r = await search('docno:QA-2001');
  check('document number from content', r.total === 1, r.items.map(i => i.name));
  r = await search('wiring', { types: ['pdf'] });
  check('type filter pdf', r.items.length && r.items.every(i => i.file_type === 'pdf'), r.items.map(i => i.name));
  r = await search('wiring -diagram');
  check('exclusion operator', !r.items.some(i => i.name.toLowerCase().includes('diagram')), r.items.map(i => i.name));

  console.log('4. Revision tracking');
  const all = (await search('', {}, { pageSize: 100 })).items;
  const by = (n) => all.find(i => i.name === n);
  check('v2.1 = latest revision', by('Control_Wiring_Diagram_v2.1.pdf').is_latest_revision === true);
  check('v2.0 = superseded', by('Control_Wiring_Diagram_v2.0.pdf').is_superseded === true);
  check('Rev C = latest revision (pending review)', by('EL-1001_Panel_Layout_Rev_C.pdf').is_latest_revision && by('EL-1001_Panel_Layout_Rev_C.pdf').approval_status === 'Pending Review');
  check('Rev B = latest APPROVED revision', by('EL-1001_Panel_Layout_Rev_B.pdf').is_latest_approved === true);
  check('PDF author metadata', by('IEC_Control_Wiring_Guide.pdf').owner === 'Somchai Engineer', by('IEC_Control_Wiring_Guide.pdf').owner);
  check('DOCX created date from metadata', (by('Control_Wiring_Specification.docx').created_at || '').startsWith('2025-11-01'));
  r = await search('', { revision_status: 'latest_approved' });
  check('latest-approved filter', r.items.map(i => i.name).includes('EL-1001_Panel_Layout_Rev_B.pdf'), r.items.map(i => i.name));

  console.log('5. Notifications & preview');
  let n = (await api('GET', '/notifications')).data;
  check('expired calibration record notified', n.items.some(i => i.type === 'document_expired' && i.title.includes('Calibration')), n.items.map(i => i.type));
  const v21 = by('Control_Wiring_Diagram_v2.1.pdf');
  const pv = (await api('GET', `/documents/${v21.id}/preview`)).data;
  check('PDF preview', pv && pv.kind === 'pdf', pv);
  const pvx = (await api('GET', `/documents/${by('Control_Wiring_List_2025.xlsx').id}/preview`)).data;
  check('XLSX table preview', pvx && pvx.kind === 'table' && pvx.tables[0].rows[1][0] === 'W-001', pvx);
  const cmp = (await api('POST', '/documents/compare', { a: by('Control_Wiring_Diagram_v2.0.pdf').id, b: v21.id })).data;
  check('compare revisions shows changes', cmp && cmp.stats.added > 0 && cmp.stats.removed > 0, cmp && cmp.stats);

  console.log('6. Rescan: change, new revision, delete');
  await api('POST', '/favorites', { document_id: v21.id, watch: true });
  fs.writeFileSync(path.join(samples, 'Standards', 'Control_Wiring_Specification.docx'), fs.readFileSync(path.join(samples, 'Standards', 'Control_Wiring_Specification.docx')));
  execFileSync('python3', ['-c', `
import sys; sys.path.insert(0, ${JSON.stringify(__dirname)}); import make_samples as m, os
root=${JSON.stringify(samples)}
m.pdf(os.path.join(root,'Projects/PP0984B/Engineering/Control_Wiring_Diagram_v2.2.pdf'), ['Control wiring diagram Revision 2.2 adds emergency stop chain'])
m.docx(os.path.join(root,'Standards/Control_Wiring_Specification.docx'), ['Control wiring specification version 1.1','Wire colour: control circuits shall use blue insulation.'], title='Control Wiring Specification')
os.remove(os.path.join(root,'HR/Salary/Salary_2025.csv'))`]);
  await page.setInputFiles('[data-snap]', samples);
  await page.waitForTimeout(300);
  await waitIdle();
  const job2 = (await api('GET', '/admin/indexing/status')).data.jobs[0];
  check('rescan: 1 new, 1 updated, 1 deleted, rest unchanged', job2.stats.new === 1 && job2.stats.updated === 1 && job2.stats.deleted === 1 && job2.stats.unchanged === 10, job2.stats);
  n = (await api('GET', '/notifications')).data.items;
  check('new revision notification', n.some(i => i.type === 'new_revision' && i.title.includes('v2.2')), n.map(i => i.title));
  check('superseded notification for watched v2.1 (high priority)', n.some(i => i.type === 'document_superseded' && i.document_id === v21.id && i.priority === 'high'), n.filter(i => i.type === 'document_superseded'));
  check('document updated notification', n.some(i => i.type === 'document_updated'), n.map(i => i.type));
  check('deleted notification', n.some(i => i.type === 'document_deleted'), n.map(i => i.type));
  r = await search('blue insulation');
  check('updated content re-indexed', r.total === 1, r.total);
  r = await search('"grey insulation"');
  check('old content removed from index', r.total === 0, r.items.map(i => i.name));
  const vers = (await api('GET', `/documents/${by('Control_Wiring_Specification.docx').id}/versions`)).data.versions;
  check('version history has 2 entries', vers.length === 2, vers.map(v => v.change_type));
  const rb = (await search('', { only_deleted: true, include_deleted: true })).items;
  check('deleted file in recycle bin', rb.length === 1 && rb[0].name === 'Salary_2025.csv', rb.map(i => i.name));

  console.log('7. Permissions');
  await api('POST', '/admin/users', { username: 'engineer1', password: 'Engineer123', display_name: 'Engineer One', role: 'user', department: 'Engineering' });
  await api('POST', '/admin/policies', { path_prefix: 'Projects/PP1020A', effect: 'deny', roles: ['user'] });
  await api('POST', '/admin/users', { username: 'viewer1', password: 'Viewer1234', role: 'viewer' });
  await api('POST', '/auth/logout');
  await api('POST', '/auth/login', { username: 'engineer1', password: 'Engineer123' });
  r = await search('single line diagram');
  check('policy hides denied folder from role', !r.items.some(i => i.path.startsWith('Projects/PP1020A')), r.items.map(i => i.path));
  const adm = await api('GET', '/admin/users');
  check('non-admin cannot list users (403)', adm.status === 403, adm.status);
  const sl = (await page.evaluate(() => DF.search.allDocs().find(d => d.path.startsWith('Projects/PP1020A')).id));
  const det = await api('GET', `/documents/${sl}`);
  check('direct access to denied document blocked (403)', det.status === 403, det.status);
  await api('POST', '/auth/logout');
  await api('POST', '/auth/login', { username: 'viewer1', password: 'Viewer1234' });
  const pvv = await api('GET', `/documents/${v21.id}/preview`);
  check('viewer role cannot preview (403)', pvv.status === 403, pvv.status);
  await api('POST', '/auth/logout');
  let bad;
  for (let i = 0; i < 5; i++) bad = await api('POST', '/auth/login', { username: 'engineer1', password: 'wrong' });
  const locked = await api('POST', '/auth/login', { username: 'engineer1', password: 'Engineer123' });
  check('account lockout after 5 failed attempts', locked.status !== 200 && /locked/i.test(locked.error), locked);
  const unauth = await api('GET', '/search', { q: 'x' });
  check('unauthenticated API call rejected (401)', unauth.status === 401, unauth.status);
  const audit = await page.evaluate(() => DF.db.getAll('audit_logs'));
  check('audit log records denied access & failed logins', audit.some(a => a.action === 'access.denied') && audit.filter(a => a.action === 'auth.login' && a.outcome === 'failure').length >= 5);

  console.log('8. AI offline does not affect search');
  await api('POST', '/auth/login', { username: 'admin', password: 'Admin12345' });
  await api('PUT', '/admin/settings/ai', { value: { enabled: true, baseUrl: 'http://localhost:9' } });
  await page.evaluate(() => DF.ai.healthCheck());
  const ai = await api('POST', '/ai/chat', { message: 'control wiring?' });
  check('AI chat fails gracefully when runtime offline', !ai.ok && /offline/i.test(ai.error), ai);
  r = await search('control wiring');
  check('search still works with AI offline', r.total > 0);
  await api('PUT', '/admin/settings/ai', { value: { enabled: false } });
  const inj = await page.evaluate(() => DF.rag.validateCitations('Answer [S1] and [S9]', [{ sid: 'S1' }]));
  check('citation validation rejects unknown source ids', !inj.verified && inj.invalid.includes('S9'));

  console.log('9. Backup & restore');
  const backup = (await api('GET', '/admin/backup')).data;
  check('backup exported', backup.data.documents.length === 13, backup.data.documents.length);
  const rs = await api('POST', '/admin/restore', { backup });
  check('restore rebuilds index', rs.ok && rs.data.documents === 13, rs);
  await api('POST', '/auth/login', { username: 'admin', password: 'Admin12345' });
  r = await search('blue insulation');
  check('search works after restore', r.total === 1, r.total);

  await page.evaluate(() => DF.shell.start());
  console.log('10. UI pages render');
  const base = page.url().split('#')[0];
  for (const p of ['home', 'search?q=control%20wiring', 'favorites', 'saved', 'notifications', 'activity', 'recycle', 'profile', 'admin', 'admin?tab=policies', 'admin?tab=settings', 'admin?tab=ai', 'admin?tab=audit', 'admin?tab=backup', 'sources', 'indexing', 'health', 'help', 'ai', `document/${v21.id}`, `document/${v21.id}?tab=revisions`]) {
    await page.goto(base + '#/' + p);
    await page.waitForTimeout(400);
    const txt = await page.textContent('#df-page');
    check(`page #/${p} renders`, txt && !txt.includes('Something went wrong') && txt.trim().length > 20, txt && txt.slice(0, 200));
    if (SHOTS && ['home', 'search?q=control%20wiring', 'health', 'sources'].includes(p)) await shot(p.split('?')[0]);
    if (SHOTS && p === `document/${v21.id}?tab=revisions`) await shot('document-revisions');
  }
  await page.goto(base + '#/search?q=control%20wiring');
  await page.waitForTimeout(800);
  await page.waitForSelector('[data-act=preview]');
  await page.click('.df-result:has(a:text("Control_Wiring_Diagram_v2.2.pdf")) [data-act=preview]');
  await page.waitForSelector('.modal iframe.df-preview-frame', { timeout: 10000 });
  check('preview modal opens with PDF viewer', true);
  await shot('preview');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + '#/home'); await page.waitForTimeout(500);
  await shot('mobile-home');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  check('mobile layout has no horizontal overflow', !overflow);

  console.log('11. Regression: listener leak, Back button, PDF timezone');
  await page.setViewportSize({ width: 1440, height: 1000 });
  for (let i = 0; i < 4; i++) { await page.goto(base + '#/sources'); await page.waitForTimeout(250); await page.goto(base + '#/indexing'); await page.waitForTimeout(250); }
  await page.goto(base + '#/search?q=wiring'); await page.waitForTimeout(400);
  await page.goto(base + '#/document/' + v21.id); await page.waitForSelector('[data-back]');
  const views0 = await page.evaluate(() => DF.db.getAll('audit_logs').then(a => a.filter(x => x.action === 'document.view').length));
  await page.evaluate(() => { for (let i = 0; i < 5; i++) DF.events.emit('indexing:done', {}); });
  await page.waitForTimeout(1500);
  const views1 = await page.evaluate(() => DF.db.getAll('audit_logs').then(a => a.filter(x => x.action === 'document.view').length));
  check('indexing events do not re-open the document page', views1 === views0, { views0, views1 });
  await page.click('[data-back]'); await page.waitForTimeout(400);
  check('Back button returns to previous page', (await page.evaluate(() => location.hash)) === '#/search?q=wiring', await page.evaluate(() => location.hash));
  const tz = await page.evaluate(() => [DF.extractors.pdfDate("D:20261031170600+07'00'"), DF.extractors.pdfDate('D:20261031100600Z')]);
  check('PDF date honours timezone offset', tz[0] === '2026-10-31T10:06:00.000Z' && tz[1] === '2026-10-31T10:06:00.000Z', tz);

  console.log('12. Company logo + document category classification');
  await page.goto(base + '#/home'); await page.waitForTimeout(300);
  check('company logo is shown in the header', await page.evaluate(() => { const i = document.querySelector('.df-brand img.df-company-logo'); return !!i && i.complete && i.naturalWidth > 0; }));
  const cls = await page.evaluate(() => {
    const c = (name, path = 'Projects/PP1009D/' + name, text = '', file_type = 'pdf') => DF.classifier.classify({ name, path, text, file_type }).category;
    return {
      schematic: c('PP1009D01 Schematic diagram2026-10-31.pdf'),
      control: c('Control drawing PP1009D (3-12-2026).pdf'),
      internal: c('LCC internal wiring.xlsm', undefined, '', 'excel'),
      external: c('External connection diagram PP1009D.pdf'),
      enclosure: c('Encloser outline LCC.pdf'),
      mdu: c('MDU setting sheet.pdf'),
      bom: c('BOM_PP1009D.xlsx', undefined, 'Item Part No Description Qty Maker', 'excel'),
      order: c('PO-PP1009D Purchase Order.pdf'),
      byFolder: c('Sheet 01.pdf', 'PP1009D/3 Internal Wiring/Sheet 01.pdf'),
      byContent: c('CD-PP1009D-05.pdf', 'PP1009D/2 Drawing/CD-PP1009D-05.pdf', 'INTERNAL WIRING DIAGRAM sheet 1 ... internal wiring sheet 2 ... internal wiring sheet 3'),
      power: c('Power supply notes.pdf', 'General/Power supply notes.pdf'),
      none: c('CD-PP1009D-01.dwg', 'PP01009D/2 Drawing/AUTOCAD_PP1009D/CD-PP1009D-01.dwg', '', 'cad')
    };
  });
  check('classifier recognises the 7 engineering categories', cls.schematic === 'schematic' && cls.control === 'schematic' && cls.internal === 'internal_wiring' && cls.external === 'external_wiring' && cls.enclosure === 'enclosure' && cls.mdu === 'mdu' && cls.bom === 'bom' && cls.order === 'order', cls);
  check('classifier uses folder and content signals', cls.byFolder === 'internal_wiring' && cls.byContent === 'internal_wiring', cls);
  check('classifier does not guess without evidence ("po" ≠ "power")', cls.power === null && cls.none === null, cls);
  await page.evaluate(() => DF.classifier.reclassifyAll(true));
  await page.goto(base + '#/search?q='); await page.waitForSelector('[data-g=cat]');
  const encN = await page.evaluate(() => { const i = document.querySelector('[data-g=cat][value=enclosure]'); return i ? i.closest('.form-check').textContent : ''; });
  check('Document Category filter lists categories with counts', /Enclosure\s*\(2\)/.test(encN), encN);
  await page.click('[data-g=cat][value=enclosure]'); await page.waitForTimeout(600);
  const encRes = await page.evaluate(() => Array.from(document.querySelectorAll('.df-result-title')).map(a => a.textContent)); const encHash = await page.evaluate(() => location.hash);
  check('filtering by Enclosure returns only panel layouts', encRes.length === 2 && encRes.every(n => /Panel_Layout/.test(n)) && encHash.includes('cat=enclosure'), { encRes, encHash });
  check('category badge shown on results', await page.evaluate(() => !!document.querySelector('.df-result .df-cat-badge')));
  const viaOp = (await search('cat:enclosure')).total;
  check('cat: search operator works', viaOp === 2, viaOp);

  console.log('13. Editable roles & permissions (RBAC)');
  await page.goto(base + '#/admin?tab=roles'); await page.waitForSelector('input[data-r=viewer][data-p=preview]');
  check('Roles & Permissions matrix renders with locked Administrator', await page.evaluate(() => document.querySelector('input[data-r=admin][data-p=search]').disabled));
  await page.check('input[data-r=viewer][data-p=preview]'); await page.click('[data-saveall]'); await page.waitForTimeout(500);
  await shot('admin-roles');
  check('admin can grant a permission to a role from the matrix', await page.evaluate(() => DF.ROLES.viewer.permissions.includes('preview')));
  const star = await api('PUT', '/admin/roles/viewer', { label: 'Viewer', permissions: ['*'] });
  const lockAdm = await api('PUT', '/admin/roles/admin', { label: 'Administrator', permissions: ['search'] });
  check('full access (*) cannot be granted and Administrator is locked', star.status === 400 && lockAdm.status === 400, [star.error, lockAdm.error]);
  const qa = await api('POST', '/admin/roles', { label: 'QA Auditor', permissions: ['search', 'audit.view'] });
  const lead = await api('POST', '/admin/roles', { label: 'Team Lead', permissions: ['search', 'preview', 'users.manage'] });
  check('custom roles can be created', qa.ok && qa.data.key === 'qa_auditor' && lead.ok, [qa.error, lead.error]);
  await api('POST', '/admin/users', { username: 'qa1', password: 'QaAudit123', role: 'qa_auditor' });
  await api('POST', '/admin/users', { username: 'lead1', password: 'TeamLead123', role: 'team_lead' });
  const inUse = await api('DELETE', '/admin/roles/qa_auditor');
  check('a role assigned to users cannot be deleted', inUse.status === 409, inUse.error);
  await page.reload(); await page.waitForSelector('.df-brand');
  check('role changes persist after reload', await page.evaluate(() => !!DF.ROLES.qa_auditor && DF.ROLES.viewer.permissions.includes('preview')));
  await api('POST', '/auth/logout'); await api('POST', '/auth/login', { username: 'qa1', password: 'QaAudit123' });
  const qaAudit = await api('GET', '/admin/audit'), qaSettings = await api('GET', '/admin/settings');
  check('custom role gets exactly its permissions', qaAudit.ok && qaSettings.status === 403, [qaAudit.status, qaSettings.status]);
  await page.goto(base + '#/admin'); await page.waitForTimeout(500);
  const qaTabs = await page.evaluate(() => Array.from(document.querySelectorAll('.nav-pills .nav-link')).map(a => a.textContent.trim()));
  check('Admin Panel shows only the tabs the role may use', qaTabs.length === 1 && /Audit Log/.test(qaTabs[0]), qaTabs);
  await api('POST', '/auth/logout'); await api('POST', '/auth/login', { username: 'lead1', password: 'TeamLead123' });
  const escal = await api('POST', '/admin/users', { username: 'evil', password: 'Evil123456', role: 'admin' });
  const okUser = await api('POST', '/admin/users', { username: 'newviewer', password: 'Viewer1234', role: 'viewer' });
  const users = (await api('GET', '/admin/users')).data || [];
  const adminId = (users.find(u => u.username === 'admin') || {}).id;
  const touchAdmin = await api('POST', `/admin/users/${adminId}/reset-password`, { password: 'Hacked12345' });
  check('user managers cannot escalate privileges', escal.status === 403 && okUser.ok && touchAdmin.status === 403, [escal.error, okUser.error, touchAdmin.error]);
  await api('POST', '/auth/logout'); await api('POST', '/auth/login', { username: 'admin', password: 'Admin12345' });
  const rsRole = await api('POST', '/admin/roles/viewer/reset');
  check('built-in role can be reset to defaults', rsRole.ok && (await page.evaluate(() => DF.ROLES.viewer.permissions.join(','))) === 'search');
  await page.goto(base + '#/home'); await page.waitForTimeout(300);

  console.log('14. Shared workspace on a NAS folder (indexing PC + reader PC)');
  const nas = path.join(work, 'nas');
  fs.mkdirSync(nas, { recursive: true });
  const nasFns = {
    nasRead: (p) => { const f = path.join(nas, p); return fs.existsSync(f) ? { text: fs.readFileSync(f, 'utf8'), modified: fs.statSync(f).mtimeMs } : null; },
    nasWrite: (p, t) => { const f = path.join(nas, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', t); fs.renameSync(f + '.tmp', f); return true; },
    nasList: (d) => { const f = path.join(nas, d); return fs.existsSync(f) ? fs.readdirSync(f).filter(n => fs.statSync(path.join(f, n)).isFile()) : []; }
  };
  const useNas = async (pg) => {
    for (const [k, fn] of Object.entries(nasFns)) await pg.exposeFunction(k, fn).catch(() => {});
    return pg.evaluate(() => DF.shared.attachAdapter({ name: 'DocFinderData', read: (p) => window.nasRead(p), write: (p, t) => window.nasWrite(p, t), list: (d) => window.nasList(d) }).then(s => s.mode));
  };
  const waitShared = (pg, minGen = 1) => pg.waitForFunction((g) => { const s = DF.shared.status(); return s.generation >= g && !s.busy; }, minGen, { timeout: 120000 });
  const roleA = await useNas(page);
  await waitShared(page);
  const nFiles = (d) => fs.readdirSync(path.join(nas, d)).length;
  check('first PC on an empty folder becomes the indexing PC and publishes', roleA === 'publisher' && fs.existsSync(path.join(nas, 'manifest.json')) && nFiles('data/postings') === 1024 && nFiles('data/docs') >= 1 && fs.existsSync(path.join(nas, 'config.json')), { roleA, files: fs.readdirSync(nas) });

  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageB = await ctxB.newPage();
  pageB.on('pageerror', e => errors.push('B: ' + e.message));
  await pageB.goto(base + '#/home'); await pageB.waitForSelector('[data-join]');
  check('a new PC offers "Join the shared workspace" on the first screen', true);
  const roleB = await useNas(pageB);
  await pageB.evaluate(() => DF.shared.pull());
  const apiB = (method, p, body) => pageB.evaluate(([m, p, b]) => DF.api.request(m, p, b), [method, p, body]);
  check('reader PC gets users from the NAS (no local setup needed)', roleB === 'reader' && await pageB.evaluate(() => DF.auth.hasAnyUser()), roleB);
  const lb = await apiB('POST', '/auth/login', { username: 'admin', password: 'Admin12345' });
  const sA = await search('control wiring'), sB = (await apiB('GET', '/search?q=' + encodeURIComponent('control wiring'))).data;
  check('reader finds exactly the same documents as the indexing PC', lb.ok && sB && sB.total === sA.total && sB.total > 0, { a: sA.total, b: sB && sB.total, err: lb.error });
  check('reader shows text snippets fetched on demand from the NAS', sB && sB.items.some(i => i.snippet && /wiring/i.test(i.snippet)), sB && sB.items.map(i => i.snippet));
  const pvB = await apiB('GET', `/documents/${sB.items[0].id}/preview`);
  check('reader preview falls back to the shared extracted text', pvB.ok && pvB.data.kind === "text" && /wiring/i.test(pvB.data.text), pvB.data);
  const syncB = await apiB('POST', `/admin/sources/${sB.items[0].source_id}/sync`);
  check('reader PC cannot start indexing (only the indexing PC does)', syncB.status === 409, syncB.error);
  const takeB = await apiB('POST', '/shared/takeover');
  check('reader cannot take over while the indexing PC is active', takeB.status === 409, takeB.error);

  await api('PUT', '/admin/roles/viewer', { label: 'Viewer (metadata only)', permissions: ['search', 'preview'] });
  await page.waitForTimeout(1500);
  await pageB.evaluate(() => DF.shared.pull());
  check('role changes made on one PC reach the other PCs', await pageB.evaluate(() => DF.ROLES.viewer.permissions.includes('preview')));
  await api('POST', '/admin/roles/viewer/reset');

  const gen0 = await page.evaluate(() => DF.shared.status().generation);
  await page.evaluate(async () => {
    const d = DF.search.allDocs().find(x => /Panel_Layout_Rev_C/.test(x.name));
    d.tags = ['zz-shared-tag']; await DF.db.put('documents', d); DF.search.upsertDoc(d);
    await DF.search.setContent(d.doc_num, 'zebracornshared appears only here');
    await DF.search.flush();
    await DF.shared.publish();
  });
  const genA = await page.evaluate(() => DF.shared.status().generation);
  const changedFiles = await pageB.evaluate(() => DF.shared.pull().then(r => r.files));
  const zB = (await apiB('GET', '/search?q=zebracornshared')).data;
  check('incremental publish: readers download only the changed files', genA === gen0 + 1 && changedFiles > 0 && changedFiles < 20 && zB.total === 1, { gen0, genA, changedFiles, total: zB && zB.total });

  await page.evaluate(() => DF.shared.pull());
  const remoteAudit = await page.evaluate(() => DF.db.getAll('audit_logs').then(a => a.filter(x => x.remote_client && x.action === 'document.preview').length));
  check('audit entries from other PCs are visible to auditors', remoteAudit >= 1, remoteAudit);
  check('reader PC never re-indexes', await pageB.evaluate(() => DF.indexer.enqueue('x').then(r => r === null)));
  await pageB.evaluate(() => { location.hash = '#/admin?tab=shared'; DF.shell.start(); }); await pageB.waitForSelector('[data-pull]');
  check('Shared Workspace tab shows this PC as a reader', await pageB.evaluate(() => /Reader/.test(document.querySelector('[data-pane]').textContent)));
  if (SHOTS) await pageB.screenshot({ path: path.join(SHOTS, 'shared-reader.png') });
  await ctxB.close();
  await page.evaluate(() => DF.shared.disconnect());

  console.log('15. Index scope & source analysis (read only important files)');
  await page.goto(base + '#/sources'); await page.waitForSelector('[data-snap]', { state: 'attached' });
  await page.setInputFiles('[data-snap]', samples); await page.waitForTimeout(300); await waitIdle();   // snapshot sources are per browser session
  await page.waitForSelector('[data-scope]');
  const srcId = await page.$eval('[data-scope]', b => b.dataset.scope);
  await page.evaluate(() => { window.__reads = 0; const o = Blob.prototype.arrayBuffer; Blob.prototype.arrayBuffer = function () { window.__reads++; return o.call(this); }; });
  await page.click(`[data-scope="${srcId}"]`); await page.waitForSelector('.modal [data-analyze]');
  await page.click('.modal [data-analyze]');
  await page.waitForSelector('.modal [data-analysis] [data-plan]', { timeout: 60000 });
  const an = (await api('GET', '/admin/sources')).data.find(x => x.id === srcId).analysis;
  const reads0 = await page.evaluate(() => window.__reads);
  const sum = (o) => o.skip.files + o.meta.files + o.content.files;
  check('analysis lists the source without opening any file', an && an.files > 0 && reads0 === 0 && an.types.some(t => t.type === 'pdf') && sum(an.plan) === an.files && an.folders.length > 0, { files: an && an.files, reads0 });
  await page.uncheck('.modal [name=inherit]'); await page.check('.modal [name=content][value=none]');
  await page.waitForFunction(() => /^0 files/.test(document.querySelector('.modal [data-plan] .fw-semibold').textContent), null, { timeout: 5000 });
  check('scope estimate updates live (never open files → 0 files read)', true);
  await page.click('.modal [data-skipdir="Projects/PP0984B"]');
  check('"Skip" on a folder adds it to the skipped folders', (await page.inputValue('.modal [name=skipFolders]')).includes('Projects/PP0984B'));
  await page.click('.modal .btn-light[data-bs-dismiss]'); await page.waitForTimeout(300);

  const imp = await page.evaluate(() => DF.search.allDocs().filter(d => d.status === 'active').map(d => ({ path: d.path, imp: DF.scope.important(d) })));
  const sc = await api('PUT', `/admin/sources/${srcId}/scope`, { scope: { content: 'important', contentTypes: ['pdf', 'excel', 'word', 'powerpoint', 'text'], skipFolders: ['References/IEC', '*Salary*'], skipExtensions: [] } });
  check('scope saved per source', sc.ok && sc.data.scope.content === 'important', sc.error);
  const badScope = await api('PUT', `/admin/sources/${srcId}/scope`, { scope: { content: 'everything' } });
  check('invalid scope rejected', badScope.status === 400, badScope.error);
  await page.evaluate(() => { window.__reads = 0; });
  await page.goto(base + '#/sources'); await page.waitForSelector('[data-snap]', { state: 'attached' });
  await page.setInputFiles('[data-snap]', samples); await page.waitForTimeout(300); await waitIdle();
  const job3 = (await api('GET', '/admin/indexing/status')).data.jobs[0];
  const after = await page.evaluate(() => DF.search.allDocs().map(d => ({ path: d.path, status: d.status, level: d.index_level, cat: d.doc_category })));
  check('folders outside the scope are removed from the index silently (not Recycle Bin)', !after.some(d => /References\/IEC/.test(d.path)) && job3.stats.removed_by_scope >= 1, { stats: job3.stats });
  const metaDoc = after.find(d => d.status === 'active' && d.level === 'meta' && /Calibration/.test(d.path));
  const contentDocs = after.filter(d => d.status === 'active' && d.level === 'content');
  check('only important documents keep their text; others are name-only', !!metaDoc && contentDocs.length > 0 && contentDocs.every(d => imp.find(i => i.path === d.path && i.imp)), { metaDoc, content: contentDocs.map(d => d.path) });
  const byName = await search('Calibration_Record'), byText = await search('pressure gauge');
  check('name-only files are still found by name, not by their text', byName.total >= 1 && byText.total === 0, { byName: byName.total, byText: byText.total });
  const reads1 = await page.evaluate(() => window.__reads);
  check('re-sync opened no file (level changes to name-only need no read)', reads1 === 0, reads1);
  await api('PUT', `/admin/sources/${srcId}/scope`, { inherit: true });
  await page.setInputFiles('[data-snap]', samples); await page.waitForTimeout(300); await waitIdle();
  const back = await search('pressure gauge'), iec = await search('earthing shielding');
  check('back to the default scope: text and skipped folders are indexed again', back.total === 1 && iec.total >= 1, { back: back.total, iec: iec.total });
  await page.goto(base + '#/sources'); await page.waitForSelector('[data-scope]');
  await page.click(`[data-scope="${srcId}"]`); await page.waitForSelector('.modal [data-analysis] [data-plan]');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'scope-analysis.png') });
  await page.click('.modal .btn-light[data-bs-dismiss]'); await page.waitForTimeout(300);

  console.log('16. Notification Center: reset filters / clear notifications');
  await page.goto(base + '#/notifications'); await page.waitForSelector('[data-clear-list]');
  check('no "Reset filters" button when no filter is set', !(await page.$('[data-reset]')));
  await page.selectOption('[data-f=type]', 'document_updated'); await page.waitForSelector('[data-reset]');
  const nBefore = (await api('GET', '/notifications', { limit: 1000 })).data;
  const shown = (await api('GET', '/notifications', { type: 'document_updated', limit: 1000 })).data.total;
  await page.click('[data-clear-list]'); await page.click('.modal [data-ok]');
  await page.waitForFunction(() => location.hash === '#/notifications');
  const nAfter = (await api('GET', '/notifications', { limit: 1000 })).data;
  check('"Clear shown" removes only the filtered notifications from my list', shown > 0 && nAfter.total === nBefore.total - shown && !nAfter.items.some(i => i.type === 'document_updated'), { before: nBefore.total, shown, after: nAfter.total });
  const raw = await page.evaluate(() => DF.db.getAll('notifications').then(a => a.filter(n => n.type === 'document_updated').length));
  check('cleared notifications are kept for other users', raw >= shown, raw);
  await page.waitForSelector('[data-clear1]');
  const one = await page.$eval('[data-clear1]', b => b.dataset.clear1);
  await page.click(`[data-clear1="${one}"]`); await page.waitForTimeout(400);
  check('× removes a single notification', !(await api('GET', '/notifications', { limit: 1000 })).data.items.some(i => i.id === one));
  await page.click('[data-clear-list]'); await page.click('.modal [data-ok]'); await page.waitForTimeout(500);
  check('"Clear all" empties my notification list', (await api('GET', '/notifications', { limit: 1000 })).data.total === 0 && await page.isDisabled('[data-clear-list]'));

  console.log('17. Opening files on other PCs: folder choice, server sign-in, role');
  // A share like \\192.168.0.26\control-ds\1 CONTROL WORKING\Projects Design, simulated with folder handles that
  // behave like Edge's (Playwright cannot drive the real folder picker or SMB). Indexed root = "Projects Design".
  const tree = (dir) => { const o = { d: {}, f: {} }; for (const n of fs.readdirSync(dir)) { const fp = path.join(dir, n); if (fs.statSync(fp).isDirectory()) o.d[n] = tree(fp); else o.f[n] = fs.readFileSync(fp).toString('base64'); } return o; };
  const share = { d: { '1 CONTROL WORKING': { d: { 'Projects Design': tree(samples), 'Other Team': { d: {}, f: { 'readme.txt': Buffer.from('x').toString('base64') } } }, f: {} } }, f: {} };
  await page.evaluate((share) => {
    const deny = () => { if (window.__serverLocked) throw new DOMException('The request is not allowed by the user agent or the platform in the current context.', 'NotAllowedError'); };
    const fileH = (name, b64) => ({ kind: 'file', name, async getFile() { deny(); return new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], name); } });
    class Dir {
      constructor(node, name) { this.node = node; this.name = name; this.kind = 'directory'; }
      async queryPermission() { return 'granted'; } async requestPermission() { return 'granted'; }
      async getDirectoryHandle(n) { deny(); if (!this.node.d[n]) throw new DOMException('A requested file or directory could not be found.', 'NotFoundError'); return new Dir(this.node.d[n], n); }
      async getFileHandle(n) { deny(); if (!this.node.f[n]) throw new DOMException('A requested file or directory could not be found.', 'NotFoundError'); return fileH(n, this.node.f[n]); }
      async *entries() { deny(); for (const [n, c] of Object.entries(this.node.d)) yield [n, new Dir(c, n)]; for (const [n, b] of Object.entries(this.node.f)) yield [n, fileH(n, b)]; }
    }
    window.__share = new Dir(share, 'control-ds');
    window.__at = (p) => p.split('/').filter(Boolean).reduce((h, n) => new Dir(h.node.d[n], n), window.__share);
    const handles = new Map(); const g = DF.db.get, put = DF.db.put;
    DF.db.get = (store, k) => store === 'source_handles' ? Promise.resolve(handles.get(k) || null) : g(store, k);
    DF.db.put = (store, v) => store === 'source_handles' ? (handles.set(v.source_id, v), Promise.resolve()) : put(store, v);
    window.__pick = null; window.showDirectoryPicker = async () => window.__pick;
  }, share);
  // the indexed snapshot source now behaves like a Network Shared Folder
  await page.evaluate(async (id) => { const s = await DF.db.get('document_sources', id); s.type = 'network'; s.location = '\\\\192.168.0.26\\control-ds\\1 CONTROL WORKING\\Projects Design'; await DF.db.put('document_sources', s); }, srcId);
  const docId = (await search('pressure gauge')).items[0].id;
  const pv17 = () => api('GET', `/documents/${docId}/preview`);
  let r17 = await pv17();
  check('PC without folder access: preview explains how to allow it', r17.data.access && r17.data.access.code === 'needs_connect', r17.data.access);

  await page.evaluate(() => { window.__pick = window.__at('1 CONTROL WORKING/Projects Design'); });
  const con = await api('POST', `/admin/sources/${srcId}/connect`, { pick: true });
  const root = (await api('GET', '/admin/sources')).data.find(x => x.id === srcId).root_name;
  r17 = await pv17();
  check('indexing PC connects: folder name is recorded for other PCs; preview works', con.ok && root === 'Projects Design' && r17.data.kind === 'text' && /pressure gauge/i.test(r17.data.text), { con: con.error, root, r: r17.data });

  const conn = (p) => page.evaluate(async ([id, p]) => { window.__pick = window.__at(p); const s = await DF.db.get('document_sources', id);
    try { return { ok: await DF.connectors.get('network').requestAccess(s, { pick: true, verify: true }) }; } catch (e) { return { code: e.code, msg: e.message }; } }, [srcId, p]);
  let c1 = await conn('');                       // the share root, two levels above
  r17 = await pv17();
  check('other PC picks the share root: the indexed folder is found below it automatically', c1.ok && /Projects Design/.test(c1.ok) && /pressure gauge/i.test(r17.data.text || ''), { c1, r: r17.data.kind });
  c1 = await conn('1 CONTROL WORKING/Projects Design/QA');   // a folder inside the indexed root
  r17 = await pv17();
  check('other PC picks a sub-folder: paths are aligned to it', c1.ok && /pressure gauge/i.test(r17.data.text || ''), { c1, r: r17.data });
  c1 = await conn('1 CONTROL WORKING/Other Team');
  check('a folder that does not hold the indexed files is refused with guidance', c1.code === 'wrong_folder' && /Projects Design/.test(c1.msg), c1);

  await conn('');
  await page.evaluate(() => { window.__serverLocked = true; });
  r17 = await pv17();
  check('server asks for user/password: preview says to sign in to the server in Windows', r17.data.access && r17.data.access.code === 'needs_login', r17.data.access);
  await page.goto(base + `#/document/${docId}?tab=preview`); await page.waitForSelector('.df-access-help');
  const helpTxt = await page.textContent('.df-access-help');
  check('sign-in help shows the steps and the server path to copy', /user name and password/i.test(helpTxt) && /Remember my credentials/.test(helpTxt) && (await page.inputValue('.df-access-help [data-loc]')).includes('192.168.0.26'), helpTxt.slice(0, 200));
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'access-signin-help.png') });
  const st17 = (await api('GET', '/admin/sources')).data.find(x => x.id === srcId).status;
  check('Source Management flags the source as needing server sign-in', st17.state === 'offline' && st17.code === 'needs_login', st17);
  const dl17 = await api('GET', `/documents/${docId}/download`);
  check('download gives the same guidance instead of a raw error', dl17.status === 409 && dl17.access && dl17.access.code === 'needs_login', dl17);
  await page.evaluate(() => { window.__serverLocked = false; });
  await page.click('.df-access-help [data-acc-retry]');
  await page.waitForFunction(() => /pressure gauge/i.test(document.querySelector('.df-preview-text') ? document.querySelector('.df-preview-text').textContent : ''), null, { timeout: 5000 });
  check('after signing in, Retry opens the file', true);

  await page.evaluate(async () => { delete window.__share.node.d['1 CONTROL WORKING'].d['Projects Design'].d.QA.d.Calibration.f['Calibration_Record_2024.txt']; });
  r17 = await pv17();
  check('file moved/deleted since the last sync is reported as such', r17.data.access && r17.data.access.code === 'not_found', r17.data.access);

  await api('POST', '/admin/users', { username: 'viewer17', display_name: 'View Only', password: 'Viewer12345', role: 'viewer' }).catch(() => {});
  await page.evaluate(() => DF.api.post('/auth/logout'));
  await page.evaluate(() => DF.api.post('/auth/login', { username: 'viewer17', password: 'Viewer12345' }));
  await page.evaluate(() => DF.shell.start());
  await page.evaluate((id) => DF.ui.previewModal(id), docId); await page.waitForSelector('.modal [data-pv] .df-empty');
  const vt = await page.textContent('.modal [data-pv]');
  check('Viewer role: preview explains the role limit and how to change it', /not allowed to preview/.test(vt) && /Roles & Permissions/.test(vt), vt);
  await page.click('.modal .btn-close'); await page.waitForTimeout(300);
  await page.evaluate(() => DF.api.post('/auth/logout'));
  await page.evaluate(() => DF.api.post('/auth/login', { username: 'admin', password: 'Admin12345' }));
  await page.evaluate(() => DF.shell.start());
  await page.evaluate(async (id) => { const s = await DF.db.get('document_sources', id); s.type = 'upload'; await DF.db.put('document_sources', s); }, srcId);

  console.log('18. Design Sheet category (folder B_FUNDAMENTAL DESIGN SHEET)');
  const dsDir = path.join(samples, 'B_FUNDAMENTAL DESIGN SHEET', 'PP0984B');
  fs.mkdirSync(dsDir, { recursive: true });
  fs.writeFileSync(path.join(dsDir, 'Cable_Schedule_PP0984B.txt'), 'External wiring cable schedule for PP0984B. Interconnection list.');
  fs.writeFileSync(path.join(samples, 'B_FUNDAMENTAL DESIGN SHEET', 'Rating_Calculation.txt'), 'Transformer rating calculation sheet');
  await page.goto(base + '#/sources'); await page.waitForSelector('[data-snap]', { state: 'attached' });
  await page.setInputFiles('[data-snap]', samples); await page.waitForTimeout(300); await waitIdle();
  const ds = await search('', { categories: ['design_sheet'] });
  check('every file under the Design Sheet folder is classified Design Sheet (folder rule beats name keywords)', ds.total === 2 && ds.items.every(i => i.doc_category === 'design_sheet'), ds.items.map(i => [i.path, i.doc_category]));
  check('Design Sheet appears in the category filter', (ds.facets.categories || {}).design_sheet === 2, ds.facets.categories);
  const outside = await search('control wiring diagram');
  check('files outside the folder keep their own category', outside.items.every(i => i.doc_category !== 'design_sheet'));
  const opq = await search('cat:design_sheet cable');
  check('cat:design_sheet query operator works', opq.total === 1, opq.total);
  await page.goto(base + '#/search?q=&cat=design_sheet'); await page.waitForSelector('.df-cat-badge');
  check('search page shows the Design Sheet badge', /Design Sheet/.test(await page.textContent('#df-main, main, body')));
  // installations that saved their own categories before Design Sheet existed get it added on upgrade
  const mig = await page.evaluate(async () => {
    const row = (await DF.db.get('settings', 'config')) || { key: 'config', value: {} };
    const legacy = JSON.parse(JSON.stringify(DF.DEFAULT_CONFIG.classification)); legacy.categories = legacy.categories.filter(c => c.id !== 'design_sheet'); delete legacy.knownDefaults;
    row.value.classification = legacy; await DF.db.put('settings', row); await DF.settings.load();
    const added = DF.settings.get().classification.categories.some(c => c.id === 'design_sheet');
    const v = JSON.parse(JSON.stringify(DF.settings.get().classification)); v.categories = v.categories.filter(c => c.id !== 'design_sheet');
    const r = await DF.api.put('/admin/settings/classification', { value: v }); await DF.settings.load();
    const stillGone = !DF.settings.get().classification.categories.some(c => c.id === 'design_sheet');
    await DF.api.del('/admin/settings/classification'); await DF.settings.load();
    return { added, saved: r.ok, stillGone, back: DF.settings.get().classification.categories.some(c => c.id === 'design_sheet') };
  });
  check('upgrade adds Design Sheet to saved categories; an admin can still remove it', mig.added && mig.saved && mig.stillGone && mig.back, mig);
  await page.evaluate(() => DF.classifier.reclassifyAll(true));

  // §19 Preview opens exactly one modal, even after the search page has re-rendered many times
  await page.goto(base + '#/search?q=wiring'); await page.waitForSelector('[data-act=preview]');
  for (const p of ['pdf', 'excel', '', 'pdf', '']) { await page.goto(base + `#/search?q=wiring&types=${p}`); await page.waitForTimeout(150); }
  await page.goto(base + '#/search?q=wiring'); await page.waitForSelector('[data-act=preview]');
  await page.waitForTimeout(200);
  const pvCount0 = await page.evaluate(async () => (await DF.db.getAll('audit_logs')).filter(a => a.action === 'document.preview').length).catch(() => null);
  await page.click('[data-act=preview] >> nth=0');
  await page.waitForSelector('.modal.show [data-pv]'); await page.waitForTimeout(700);
  check('one Preview click opens exactly one modal after re-renders', await page.locator('.modal [data-pv]').count() === 1, await page.locator('.modal [data-pv]').count());
  await page.evaluate(() => { const b = document.querySelector('[data-act=preview]'); b.click(); b.click(); }); await page.waitForTimeout(600);
  check('clicking Preview again while one is open does not stack another', await page.locator('.modal [data-pv]').count() === 1);
  const pvCount1 = await page.evaluate(async () => (await DF.db.getAll('audit_logs')).filter(a => a.action === 'document.preview').length).catch(() => null);
  if (pvCount0 !== null) check('a single preview is logged once', pvCount1 - pvCount0 === 1, [pvCount0, pvCount1]);
  await page.keyboard.press('Escape'); await page.waitForTimeout(500);
  check('preview closes cleanly', await page.locator('.modal').count() === 0);

  console.log('20. AI providers (any vendor), LLM / Agent modes, central API key, cloud data policy');
  const errBefore = errors.length;
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
  const sent = [];        // every request body that reached a (mock) provider
  const dsNames = ['Cable_Schedule_PP0984B', 'Rating_Calculation', 'Interconnection list', 'Transformer rating calculation'];
  const leaked = () => sent.filter(b => dsNames.some(n => b.includes(n)));
  const lastToolOut = (t) => { if (!t) return null; try { return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch (e) { return null; } };
  /** Scripted agent: search → read first result → answer citing S1. `turn(body)` reports which step we are on. */
  const agentStep = (lastText, toolCount) => {
    if (toolCount === 0) return { tool: 'search_documents', args: { query: 'control wiring' } };
    const out = lastToolOut(lastText);
    if (out && out.results) return out.results.length ? { tool: 'read_document', args: { document_id: out.results[0].id, focus: 'wiring' } } : { text: 'nothing' };
    return { text: 'Control wiring is described in the guide [S1].' };
  };
  // ---- OpenAI-compatible (covers OpenAI, Groq, OpenRouter, Mistral, custom) ----
  await page.route('https://api.openai.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const auth = req.headers()['authorization'];
    if (auth !== 'Bearer sk-test-openai-1234') return route.fulfill({ status: 401, headers: cors, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Incorrect API key' } }) });
    if (req.url().endsWith('/models')) return route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'gpt-test' }] }) });
    const b = req.postData(); sent.push(b); const body = JSON.parse(b);
    if (!body.tools) return route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: { content: 'LLM answer [S1]' }, finish_reason: 'stop' }] }) });
    const tm = body.messages.filter(m => m.role === 'tool');
    const st = agentStep(tm.length ? tm[tm.length - 1].content : '', tm.length);
    const msg = st.tool ? { content: null, tool_calls: [{ id: 'c' + body.messages.length, type: 'function', function: { name: st.tool, arguments: JSON.stringify(st.args) } }] } : { content: st.text };
    return route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ choices: [{ message: msg, finish_reason: st.tool ? 'tool_calls' : 'stop' }] }) });
  });
  // a settings save replaces the whole section, so keep the last saved values and change only what each step names
  let cur20 = {};
  const aiSet = async (v) => { const next = Object.assign({}, cur20, v); const r = await api('PUT', '/admin/settings/ai', { value: next }); if (r.ok) cur20 = Object.assign(next, { apiKey: '' }); return r; };
  let r20 = await aiSet({ enabled: true, runtime: 'openai', baseUrl: 'http://api.openai.com/v1', chatModel: 'gpt-test' });
  check('cloud provider must use https', !r20.ok && /https/.test(r20.error), r20);
  r20 = await aiSet({ enabled: true, runtime: 'openai', baseUrl: 'https://evil.example.com/v1', chatModel: 'gpt-test' });
  check('a named provider is pinned to its own host', !r20.ok && /api\.openai\.com/.test(r20.error), r20);
  r20 = await aiSet({ cloudBlockedCategories: [] });
  check('Design Sheet cannot be removed from the cloud block list', !r20.ok && /design_sheet.*locked/i.test(r20.error), r20);
  r20 = await aiSet({ enabled: true, runtime: 'openai', baseUrl: 'https://api.openai.com/v1', chatModel: 'gpt-test', apiKey: 'sk-wrong' });
  let h20 = await page.evaluate(() => DF.ai.healthCheck());
  check('a rejected key is reported clearly', h20.status === 'offline' && /401.*API key/i.test(h20.message), h20.message);
  r20 = await aiSet({ apiKey: 'sk-test-openai-1234' });
  check('saving returns the key masked, never the key', r20.ok && r20.data.apiKey === '' && r20.data.apiKeySet && r20.data.apiKeyHint === '…1234', r20.data);
  const g20 = await api('GET', '/admin/settings');
  check('GET settings never returns the API key', g20.data.ai.apiKey === '' && g20.data.ai.apiKeySet === true && !JSON.stringify(g20.data).includes('sk-test-openai-1234'));
  await aiSet({ chatModel: 'gpt-test', apiKey: '' });
  check('saving with a blank key field keeps the stored key', await page.evaluate(() => DF.settings.get().ai.apiKey) === 'sk-test-openai-1234');
  const bk = await api('GET', '/admin/backup');
  check('backups leave the API key out', bk.ok && !JSON.stringify(bk.data).includes('sk-test-openai-1234'));
  const audit20 = await page.evaluate(async () => (await DF.db.getAll('audit_logs')).filter(a => a.action === 'settings.update' && a.detail.api_key === 'set').length);
  check('setting the key is audited (without the key)', audit20 >= 1);
  h20 = await page.evaluate(() => DF.ai.healthCheck());
  check('OpenAI-compatible provider online with the key', h20.status === 'online', h20.message);
  let c20 = await api('POST', '/ai/chat', { message: 'control wiring?', mode: 'llm' });
  check('LLM mode answers through the cloud provider with citations', c20.ok && c20.data.message.mode === 'llm' && c20.data.message.citations.length === 1, c20);
  c20 = await api('POST', '/ai/chat', { message: 'How is control wiring done?', mode: 'agent' });
  check('Agent mode: search → read → cited answer', c20.ok && c20.data.message.mode === 'agent' && c20.data.message.steps.map(s => s.tool).join(',') === 'search_documents,read_document' && c20.data.message.verified && c20.data.message.citations.length === 1, c20.data && c20.data.message);
  // the agent searches for something that only Design Sheet files contain
  sent.length = 0;
  const dsDoc = (await search('', { categories: ['design_sheet'] })).items[0];
  c20 = await api('POST', '/ai/chat', { message: 'Interconnection cable schedule PP0984B', mode: 'llm' });
  check('LLM mode never sends Design Sheet text or names to a cloud provider', c20.ok && leaked().length === 0 && c20.data.message.blocked >= 1 && /cloud AI by company policy/.test(c20.data.message.content), [leaked().length, c20.data && c20.data.message]);
  c20 = await api('POST', '/ai/chat', { message: 'Interconnection cable schedule', mode: 'agent', document_ids: [dsDoc.id] });
  check('Agent mode cannot read a Design Sheet file on a cloud provider', c20.ok && leaked().length === 0, leaked());
  const sum20 = await api('POST', '/ai/summarize', { document_id: dsDoc.id });
  check('summarizing a Design Sheet on a cloud provider is refused', !sum20.ok && sum20.status === 403 && /Design Sheet/.test(sum20.error), sum20);
  // even if an admin deletes the Design Sheet category, files in its folder stay blocked
  const pathBlocked = await page.evaluate((id) => { const d = Object.assign({}, DF.search.getDoc(id), { doc_category: null, doc_categories: [] }); return !DF.aiPolicy.allowDoc(d); }, dsDoc.id);
  check('a file inside "B_FUNDAMENTAL DESIGN SHEET" stays blocked without its category', pathBlocked);
  check('mode switch rejects Agent when the admin turns it off', await (async () => { await aiSet({ allowAgent: false }); const x = await api('POST', '/ai/chat', { message: 'x', mode: 'agent' }); await aiSet({ allowAgent: true }); return !x.ok && x.status === 403; })());
  // ---- UI ----
  await page.goto(base + '#/admin?tab=ai'); await page.waitForSelector('#ai-prov');
  check('admin AI tab lists local and cloud providers', await page.locator('#ai-prov option').count() >= 8 && await page.locator('#ai-prov optgroup').count() === 2);
  check('the saved key shows only as a hint', /Saved \(…1234\)/.test(await page.getAttribute('#ai-key', 'placeholder')) && await page.inputValue('#ai-key') === '');
  check('Design Sheet is locked in the cloud policy', await page.isChecked('#ai-bc-design_sheet') && await page.isDisabled('#ai-bc-design_sheet'));
  await page.selectOption('#ai-prov', 'anthropic');
  check('choosing a provider fills its URL and model', await page.inputValue('#ai-url') === 'https://api.anthropic.com' && await page.inputValue('#ai-model') === 'claude-opus-5-5');
  await shot('ai-settings-cloud');
  await page.goto(base + '#/ai'); await page.waitForSelector('[data-modes]');
  check('chat shows the LLM / Agent switch and the cloud note', await page.locator('[data-modes] input').count() === 2 && /Design Sheet/.test(await page.textContent('[data-cloudnote]')));
  await page.click('[data-modes] label:has-text("Agent")');
  await page.fill('[data-ask] input', 'How is control wiring done?'); await page.click('[data-ask] button');
  await page.waitForSelector('.df-msg.assistant details');
  check('Agent answer shows its steps and citations', /Agent steps \(2\)/.test(await page.textContent('.df-msg.assistant:last-child')) && await page.locator('.df-msg.assistant:last-child .cite').count() === 1);
  await page.click('.df-msg.assistant:last-child details summary'); await shot('ai-agent-chat');
  await page.goto(base + `#/document/${dsDoc.id}?tab=ai`); await page.waitForSelector('.alert-warning');
  check('Design Sheet document page explains AI is blocked', /never sent to a cloud AI provider/.test(await page.textContent('.alert-warning')));

  // ---- Anthropic (Claude) wire format ----
  const antSeen = [];
  await page.route('https://api.anthropic.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const hd = req.headers(); antSeen.push(hd);
    if (req.url().endsWith('/v1/models')) return route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ data: [{ id: 'claude-opus-5-5' }] }) });
    const b = req.postData(); sent.push(b); const body = JSON.parse(b);
    const results = body.messages.filter(m => Array.isArray(m.content) && m.content.some(x => x.type === 'tool_result'));
    const lastRes = results.length ? results[results.length - 1].content.filter(x => x.type === 'tool_result').pop().content : '';
    const st = agentStep(lastRes, results.length);
    const content = st.tool ? [{ type: 'text', text: 'Looking.' }, { type: 'tool_use', id: 'tu' + results.length, name: st.tool, input: st.args }] : [{ type: 'text', text: st.text }];
    return route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ content, stop_reason: st.tool ? 'tool_use' : 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }) });
  });
  await aiSet({ runtime: 'anthropic', baseUrl: 'https://api.anthropic.com', chatModel: 'claude-opus-5-5', apiKey: 'sk-ant-test-9999' });
  h20 = await page.evaluate(() => DF.ai.healthCheck());
  c20 = await api('POST', '/ai/chat', { message: 'How is control wiring done?', mode: 'agent' });
  const antBody = JSON.parse(sent[sent.length - 1]);
  check('Anthropic: online, key + version + browser-access headers sent', h20.status === 'online' && antSeen.every(x => x['x-api-key'] === 'sk-ant-test-9999' && x['anthropic-version'] && x['anthropic-dangerous-direct-browser-access'] === 'true'), [h20.message, antSeen[0]]);
  check('Anthropic: system prompt top-level, tool_use / tool_result round-trip, no temperature', c20.ok && c20.data.message.citations.length === 1 && typeof antBody.system === 'string' && !('temperature' in antBody) && antBody.messages.some(m => Array.isArray(m.content) && m.content.some(x => x.type === 'tool_use')) && antBody.tools[0].input_schema, c20.data && c20.data.message);

  // ---- Google Gemini wire format ----
  await page.route('https://generativelanguage.googleapis.com/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.headers()['x-goog-api-key'] !== 'AIza-test') return route.fulfill({ status: 403, headers: cors, contentType: 'application/json', body: '{"error":{"message":"API key not valid"}}' });
    if (req.method() === 'GET') return route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ models: [{ name: 'models/gemini-test' }] }) });
    const b = req.postData(); sent.push(b); const body = JSON.parse(b);
    const fr = body.contents.filter(c => c.parts.some(p => p.functionResponse));
    const st = agentStep(fr.length ? fr[fr.length - 1].parts.filter(p => p.functionResponse).pop().functionResponse.response.result : '', fr.length);
    const parts = st.tool ? [{ functionCall: { name: st.tool, args: st.args } }] : [{ text: st.text }];
    return route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] }) });
  });
  await aiSet({ runtime: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', chatModel: 'gemini-test', apiKey: 'AIza-test' });
  h20 = await page.evaluate(() => DF.ai.healthCheck());
  c20 = await api('POST', '/ai/chat', { message: 'How is control wiring done?', mode: 'agent' });
  check('Gemini: functionCall / functionResponse round-trip with citations', h20.status === 'online' && c20.ok && c20.data.message.citations.length === 1 && c20.data.message.steps.length === 2, [h20.message, c20.data && c20.data.message]);

  // ---- local provider: data policy does not apply ----
  await page.route('http://localhost:11434/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.url().endsWith('/api/tags')) return route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ models: [{ name: 'qwen2.5:7b-instruct' }] }) });
    sent.push(req.postData());
    return route.fulfill({ headers: cors, contentType: 'application/json', body: JSON.stringify({ message: { content: 'Local answer: the Interconnection list is in the cable schedule [S1]' }, done: true }) });
  });
  await aiSet({ runtime: 'ollama', baseUrl: 'http://localhost:11434', chatModel: 'qwen2.5:7b-instruct' });
  await page.evaluate(() => DF.ai.healthCheck());
  sent.length = 0;
  c20 = await api('POST', '/ai/chat', { message: 'Interconnection cable schedule PP0984B', mode: 'llm' });
  check('a local provider may read Design Sheet (data stays in the company)', c20.ok && leaked().length >= 1 && !c20.data.message.blocked, c20.data && c20.data.message);
  // same conversation continued on a cloud provider: the local answer (quoting a Design Sheet) is not replayed
  await aiSet({ runtime: 'openai', baseUrl: 'https://api.openai.com/v1', chatModel: 'gpt-test', apiKey: 'sk-test-openai-1234' });
  await page.evaluate(() => DF.ai.healthCheck());
  sent.length = 0;
  const c20b = await api('POST', '/ai/chat', { message: 'control wiring?', mode: 'llm', conversation_id: c20.data.conversation_id });
  check('a local answer quoting a Design Sheet is not sent to the cloud as chat history', c20b.ok && sent.length >= 1 && leaked().length === 0, leaked().map(b => b.slice(0, 200)));
  await aiSet({ defaultMode: 'agent', allowAgent: false });
  const c20c = await api('POST', '/ai/chat', { message: 'control wiring?' });
  check('default mode Agent + Agent switched off → falls back to LLM instead of refusing', c20c.ok && c20c.data.message.mode === 'llm', c20c);
  const c20d = await api('POST', '/ai/chat', { message: 'x', document_ids: Array.from({ length: 60 }, (_, i) => 'id' + i) });
  check('document_ids is capped', !c20d.ok && c20d.status === 400, c20d);
  await aiSet({ defaultMode: 'llm', allowAgent: true });
  r20 = await aiSet({ runtime: 'ollama', baseUrl: 'https://api.openai.com' });
  check('a local provider must point at the internal network', !r20.ok, r20);
  await api('DELETE', '/admin/settings/ai'); await page.evaluate(() => DF.ai.healthCheck());
  await page.unroute('https://api.openai.com/**'); await page.unroute('https://api.anthropic.com/**'); await page.unroute('https://generativelanguage.googleapis.com/**'); await page.unroute('http://localhost:11434/**');
  // the deliberate 401/403 answers above log "Failed to load resource" in the console; they are expected
  for (let i = errors.length - 1; i >= errBefore; i--) if (/status of 40[13]/.test(errors[i])) errors.splice(i, 1);


  console.log('21. Sync only PDF / Word / Excel / images, and image preview (PNG, JPEG, TIFF scans)');
  const imgDir = path.join(samples, 'Drawings Scan');
  fs.mkdirSync(imgDir, { recursive: true });
  let havePil = true;
  try {
    execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
d = sys.argv[1]
im = Image.new('1', (2400, 1700), 1); g = ImageDraw.Draw(im)
g.rectangle([40, 40, 2360, 1660], outline=0, width=6)
for i in range(0, 2200, 60): g.line([80 + i, 80, 120 + i, 1620], fill=0, width=2)
im.save(d + '/PP0984B_Panel_Scan.tif', compression='group4')
Image.new('RGB', (320, 200), (20, 120, 200)).save(d + '/Panel_Photo.png')
Image.new('RGB', (300, 180), (200, 60, 20)).save(d + '/Site_Photo.jpg', quality=85)
`, imgDir]);
  } catch (e) { havePil = false; console.log('  (Pillow not installed: image fixtures skipped)'); }
  await setFileTypes(['pdf', 'word', 'excel', 'image']);
  const before21 = (await search('', {}, { pageSize: 500 })).facets.types || {};
  await page.goto(base + '#/sources'); await page.waitForSelector('[data-snap]', { state: 'attached' });
  await page.setInputFiles('[data-snap]', samples); await page.waitForTimeout(300); await waitIdle();
  const after21 = await search('', {}, { pageSize: 1000 });
  const types21 = after21.facets.types || {};
  check('other file types are no longer in the index (text, PowerPoint, CAD …)', !types21.text && !types21.powerpoint && !types21.cad && !types21.other && (before21.text || before21.powerpoint || before21.cad), { before: before21, after: types21 });
  check('PDF, Word and Excel stay in the index', types21.pdf > 0 && types21.word > 0 && types21.excel > 0, types21);
  if (havePil) {
    check('images are synced', types21.image === 3, types21);
    const imgs = (await search('', { types: ['image'] })).items;
    const png = imgs.find(i => i.name === 'Panel_Photo.png'), tif = imgs.find(i => i.name === 'PP0984B_Panel_Scan.tif');
    const pvPng = await api('GET', `/documents/${png.id}/preview`);
    check('PNG preview returns an image', pvPng.ok && pvPng.data.kind === 'image' && /^blob:/.test(pvPng.data.url), pvPng.data);
    const pvTif = await api('GET', `/documents/${tif.id}/preview`);
    check('TIFF (CCITT G4 scan) preview is converted to an image', pvTif.ok && pvTif.data.kind === 'image' && pvTif.data.width === 2400 && pvTif.data.height === 1700, pvTif.data);
    await page.goto(base + '#/search?types=image'); await page.waitForSelector('[data-act=preview]');
    await page.click(`[data-doc="${tif.id}"] [data-act=preview]`);
    await page.waitForSelector('.modal.show [data-img]');
    await page.waitForFunction(() => { const i = document.querySelector('.modal.show [data-img]'); return i && i.complete && i.naturalWidth > 0; });
    check('TIFF shows in the preview window with its size', /2,400 × 1,700 px/.test(await page.textContent('.modal.show [data-size]')));
    await page.click('.modal.show [data-zoom="1"]');
    check('100% zoom shows actual size', await page.evaluate(() => document.querySelector('.modal.show [data-view]').classList.contains('actual')));
    await shot('image-preview-tiff');
    await page.keyboard.press('Escape'); await page.waitForTimeout(500);
    await page.click(`[data-doc="${imgs.find(i => i.name === 'Site_Photo.jpg').id}"] [data-act=preview]`);
    await page.waitForFunction(() => { const i = document.querySelector('.modal.show [data-img]'); return i && i.complete && i.naturalWidth === 300; });
    check('JPEG shows in the preview window', true);
    await page.keyboard.press('Escape'); await page.waitForTimeout(500);
  }
  // per-source scope screen offers the file types to sync
  await page.goto(base + '#/sources'); await page.waitForSelector('button[data-scope]');
  const scopeBtn = await page.$('button[data-scope]');
  if (scopeBtn) {
    await scopeBtn.click(); await page.waitForSelector('.modal.show [name=fileTypes]');
    const ft = await page.evaluate(() => Object.fromEntries(Array.from(document.querySelectorAll('.modal.show [name=fileTypes]')).map(i => [i.value, i.checked])));
    check('scope window: PDF/Word/Excel/Images ticked, CAD and text not', ft.pdf && ft.word && ft.excel && ft.image && !ft.cad && !ft.text, ft);
    await page.keyboard.press('Escape'); await page.waitForTimeout(400);
  } else check('scope window opens from Source Management', false);
  const badFt = await page.evaluate(async () => { const v = JSON.parse(JSON.stringify(DF.settings.get().indexing)); v.scope.fileTypes = ['pdf', 'video']; return DF.api.put('/admin/settings/indexing', { value: v }); });
  check('unknown file types are rejected', !badFt.ok && /video/.test(badFt.error), badFt);
  await setFileTypes([]);

  console.log('22. Legacy Word/Excel 97–2003 readers and OCR of scanned files');
  await setFileTypes(['pdf', 'word', 'excel', 'image']);
  const setOcr = (o) => page.evaluate(async (o) => { const v = JSON.parse(JSON.stringify(DF.settings.get().indexing)); v.ocr = Object.assign(v.ocr, o); return DF.api.put('/admin/settings/indexing', { value: v }); }, o);
  const ocrDefault = await page.evaluate(() => DF.settings.get().indexing.ocr);
  check('OCR is on by default with Thai and English', ocrDefault.enabled === true && ocrDefault.languages.includes('tha') && ocrDefault.languages.includes('eng'), ocrDefault);
  // fixtures: .doc/.xls via LibreOffice from python-docx/openpyxl files; scans via Pillow with a Thai font
  const legDir = path.join(samples, 'Legacy'), scanDir = path.join(samples, 'Scans');
  fs.mkdirSync(legDir, { recursive: true }); fs.mkdirSync(scanDir, { recursive: true });
  let haveLegacy = true, haveScans = true;
  try {
    execFileSync('python3', ['-c', `
import sys, docx, openpyxl
d = sys.argv[1]
doc = docx.Document(); doc.core_properties.title = 'Legacy Panel Spec'; doc.core_properties.author = 'Napat Writer'
doc.add_paragraph('Legacy busbar torque specification ZQ-8812 แรงบิดบัสบาร์ทองแดง')
t = doc.add_table(rows=1, cols=2); t.cell(0, 0).text = 'Bolt M10'; t.cell(0, 1).text = '45 Nm'
doc.save(d + '/Legacy_Panel_Spec.docx')
wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Cables'
ws.append(['Cable', 'From', 'To', 'Length']); ws.append(['CABLE-XK77', 'MDB-1', 'สายป้อนตู้ย่อย', 12.5])
ws['E2'] = '=D2*2'
s2 = wb.create_sheet('ข้อมูล')
for i in range(2500): s2.append(['Long shared string row %d ข้อความยาวสำหรับทดสอบ %d' % (i, i * 3), i])
wb.properties.title = 'Legacy Cable Schedule'; wb.properties.creator = 'Somchai Test'
wb.save(d + '/Legacy_Cable_Schedule.xlsx')
`, legDir]);
    for (const f of ['Legacy_Panel_Spec.docx', 'Legacy_Cable_Schedule.xlsx']) {
      execFileSync('soffice', ['--headless', '--convert-to', f.endsWith('docx') ? 'doc' : 'xls', '--outdir', legDir, path.join(legDir, f)], { stdio: 'ignore', timeout: 120000 });
      fs.unlinkSync(path.join(legDir, f));
    }
    haveLegacy = fs.existsSync(path.join(legDir, 'Legacy_Panel_Spec.doc')) && fs.existsSync(path.join(legDir, 'Legacy_Cable_Schedule.xls'));
  } catch (e) { haveLegacy = false; }
  if (!haveLegacy) console.log('  (python-docx/openpyxl or LibreOffice not installed: .doc/.xls fixtures skipped)');
  try {
    execFileSync('python3', ['-c', `
import sys, glob
from PIL import Image, ImageDraw, ImageFont
d = sys.argv[1]
fp = (glob.glob('/usr/share/fonts/**/Loma.otf', recursive=True) + glob.glob('/usr/share/fonts/**/*Thai*.ttf', recursive=True))[0]
f = ImageFont.truetype(fp, 40)
def page(lines, size=(1600, 500), mode='L'):
    im = Image.new(mode, size, 255 if mode == 'L' else 1); g = ImageDraw.Draw(im)
    for i, l in enumerate(lines): g.text((60, 60 + i * 90), l, font=f, fill=0)
    return im
page(['NAMEPLATE SERIAL QX4471', 'ตู้ควบคุมมอเตอร์ อาคารผลิต']).save(d + '/Nameplate_Scan.png')
page(['INSPECTION REPORT ZK5521', 'PASSED HIGH VOLTAGE TEST'], (2000, 600), '1').save(d + '/Inspection_Scan.tif', compression='group4')
p1 = page(['SCANNED PDF PAGE ONE MV9031'], (1700, 2200)).convert('RGB'); p2 = page(['PAGE TWO WR6620'], (1700, 2200)).convert('RGB')
p1.save(d + '/Scanned_Report.pdf', save_all=True, append_images=[p2], resolution=200)
`, scanDir]);
  } catch (e) { haveScans = false; console.log('  (Pillow or a Thai font not installed: scan fixtures skipped)'); }

  // 1) OCR off: images are name-only, the scanned PDF has no text
  await setOcr({ enabled: false });
  await page.goto(base + '#/sources'); await page.waitForSelector('[data-snap]', { state: 'attached' });
  await page.setInputFiles('[data-snap]', samples); await page.waitForTimeout(300); await waitIdle();
  const docBy = async (name) => { const r = (await search(name.replace(/\.\w+$/, '').replace(/_/g, ' '), {}, { pageSize: 50 })).items.find(i => i.name === name); return r ? (await api('GET', `/documents/${r.id}`)).data : null; };
  if (haveLegacy) {
    const ld = await docBy('Legacy_Panel_Spec.doc');
    check('.doc (Word 97–2003) text is read', ld && /doc \(Word 97/.test(ld.extraction_method), ld && ld.extraction_method);
    check('.doc words are searchable', (await search('ZQ-8812')).items.some(i => i.name === 'Legacy_Panel_Spec.doc'));
    check('.doc Thai words are searchable', (await search('แรงบิดบัสบาร์')).items.some(i => i.name === 'Legacy_Panel_Spec.doc'));
    check('.doc title and author come from the file properties', ld.title === 'Legacy Panel Spec' && ld.owner === 'Napat Writer', { title: ld.title, owner: ld.owner });
    const pvd = (await api('GET', `/documents/${ld.id}/preview`)).data;
    check('.doc preview shows the extracted text with the table', pvd.kind === 'text' && /ZQ-8812/.test(pvd.text) && /Bolt M10\t45 Nm/.test(pvd.text), pvd);
    const lx = await docBy('Legacy_Cable_Schedule.xls');
    check('.xls (Excel 97–2003) cells are read', lx && /xls \(Excel 97/.test(lx.extraction_method), lx && lx.extraction_method);
    check('.xls cells are searchable (text, Thai, long shared strings)', (await search('CABLE-XK77')).items.some(i => i.name === 'Legacy_Cable_Schedule.xls') && (await search('สายป้อนตู้ย่อย')).items.some(i => i.name === 'Legacy_Cable_Schedule.xls') && (await search('7497')).items.some(i => i.name === 'Legacy_Cable_Schedule.xls'));
    const pvx22 = (await api('GET', `/documents/${lx.id}/preview`)).data;
    check('.xls preview is a table per sheet (formula values shown)', pvx22.kind === 'table' && pvx22.tables.map(t => t.name).join('|') === 'Cables|ข้อมูล' && JSON.stringify(pvx22.tables[0].rows[1]) === JSON.stringify(['CABLE-XK77', 'MDB-1', 'สายป้อนตู้ย่อย', '12.5', '25']), pvx22.tables && pvx22.tables[0]);
  }
  if (haveScans) {
    const sp = await docBy('Scanned_Report.pdf');
    check('OCR off: scanned PDF says it has no text layer', sp && /no text layer — OCR off/.test(sp.extraction_method), sp && sp.extraction_method);
    const ni = await docBy('Nameplate_Scan.png');
    check('OCR off: images are indexed by name only', ni && ni.index_level === 'meta', ni && [ni.index_level, ni.extraction_method]);
    check('OCR off: scan text is not searchable', !(await search('QX4471')).items.length);

    // 2) OCR on (from the Admin settings card): the next sync reads the scans again
    await page.goto(base + '#/admin?tab=settings'); await page.waitForSelector('[data-ocr] #ocr-enabled');
    check('OCR card lists the installed languages', await page.evaluate(() => Array.from(document.querySelectorAll('[data-ocr] [name=ocrLang]')).map(i => i.value).join(',')) === 'eng,tha');
    await page.check('[data-ocr] #ocr-enabled'); await page.click('[data-ocr] [data-ocrsave]');
    await page.waitForFunction(() => DF.settings.get().indexing.ocr.enabled === true);
    await page.click('[data-ocr] [data-ocrtest]');
    await page.waitForSelector('[data-ocr] [data-ocrstatus] .text-success', { timeout: 60000 });
    check('Test engine starts the offline OCR engine', /OCR engine ready \(eng, tha\)/.test(await page.textContent('[data-ocr] [data-ocrstatus]')));
    await page.locator('[data-ocr]').scrollIntoViewIfNeeded(); await shot('ocr-settings');
    const scopeAfter = await page.evaluate(() => DF.settings.get().indexing.scope.fileTypes);
    check('saving the OCR card keeps the other indexing settings', JSON.stringify(scopeAfter) === JSON.stringify(['pdf', 'word', 'excel', 'image']), scopeAfter);
    await page.goto(base + '#/sources'); await page.waitForSelector('[data-snap]', { state: 'attached' });
    const t22 = Date.now();
    await page.setInputFiles('[data-snap]', samples); await page.waitForTimeout(300);
    await page.waitForFunction(() => !DF.indexer.status().running && !DF.indexer.status().queued.length, null, { timeout: 300000 });
    console.log(`    (sync with OCR took ${((Date.now() - t22) / 1000).toFixed(1)} s)`);
    const ni2 = await docBy('Nameplate_Scan.png');
    check('OCR on: image text is read', ni2.index_level === 'content' && /^OCR \(confidence \d+%\)$/.test(ni2.extraction_method), [ni2.index_level, ni2.extraction_method]);
    check('OCR: English text in a PNG scan is searchable', (await search('QX4471')).items.some(i => i.name === 'Nameplate_Scan.png'));
    check('OCR: Thai text in a PNG scan is searchable', (await search('ตู้ควบคุมมอเตอร์')).items.some(i => i.name === 'Nameplate_Scan.png'));
    check('OCR: CCITT G4 TIFF scan is searchable', (await search('ZK5521')).items.some(i => i.name === 'Inspection_Scan.tif'));
    const sp2 = await docBy('Scanned_Report.pdf');
    check('OCR: scanned PDF pages are read again after OCR is turned on', /pdf \+ OCR \(2 pages\)/.test(sp2.extraction_method), sp2.extraction_method);
    check('OCR: both scanned PDF pages are searchable', (await search('MV9031')).items.some(i => i.name === 'Scanned_Report.pdf') && (await search('WR6620')).items.some(i => i.name === 'Scanned_Report.pdf'));
    const blank = await docBy('Panel_Photo.png');
    check('OCR: a picture without text adds no text', blank && /OCR \((no text found|low confidence)/.test(blank.extraction_method) && !blank.content_chars, blank && [blank.extraction_method, blank.content_chars]);
    await page.goto(base + `#/document/${sp2.id}`); await page.waitForSelector('.df-card');
    check('document page shows the OCR extraction method', /pdf \+ OCR \(2 pages\)/.test(await page.textContent('body')));
    // 3) unchanged scans are not OCR'd again
    await page.goto(base + '#/sources'); await page.waitForSelector('[data-snap]', { state: 'attached' });
    await page.setInputFiles('[data-snap]', samples); await page.waitForTimeout(300); await waitIdle();
    const j22 = (await api('GET', '/admin/indexing/status')).data.jobs[0];
    check('next sync: unchanged scans are skipped (no new OCR)', j22.stats.updated === 0 && j22.stats.new === 0, j22.stats);
    // 4) Cancel stops a long scanned PDF between pages (does not wait for all pages)
    execFileSync('python3', ['-c', `
import sys
from PIL import Image, ImageDraw
pages = []
for i in range(40):
    im = Image.new('L', (1700, 2200), 255); g = ImageDraw.Draw(im)
    for y in range(100, 2100, 70): g.rectangle([100, y, 1600, y + 30], fill=0)
    pages.append(im.convert('RGB'))
pages[0].save(sys.argv[1], save_all=True, append_images=pages[1:], resolution=200)
`, path.join(scanDir, 'Long_Scan.pdf')]);
    await page.setInputFiles('[data-snap]', samples);
    await page.waitForFunction(() => /Long_Scan/.test((DF.indexer.status().running || {}).current || ''), null, { timeout: 60000 });
    await page.waitForTimeout(1500);
    const tCancel = Date.now();
    await api('POST', '/admin/indexing/cancel');
    await page.waitForFunction(() => !DF.indexer.status().running, null, { timeout: 60000 });
    const cancelMs = Date.now() - tCancel;
    const jc = (await api('GET', '/admin/indexing/status')).data.jobs[0];
    check('Cancel stops OCR of a long scanned PDF within seconds', jc.status === 'cancelled' && cancelMs < 8000, { status: jc.status, cancelMs });
    fs.unlinkSync(path.join(scanDir, 'Long_Scan.pdf'));
    check('OCR works again after a cancel', (await page.evaluate(() => DF.api.request('POST', '/admin/ocr/test'))).ok);
  }
  const bad1 = await setOcr({ languages: ['eng; rm -rf'] });
  const bad2 = await setOcr({ maxPdfPages: 0 });
  const bad3 = await page.evaluate(async () => { const v = JSON.parse(JSON.stringify(DF.settings.get().indexing)); v.ocr.engine = 'cloud'; return DF.api.put('/admin/settings/indexing', { value: v }); });
  check('invalid OCR settings are rejected', !bad1.ok && !bad2.ok && !bad3.ok && /languages/.test(bad1.error) && /maxPdfPages/.test(bad2.error) && /ocr\.engine/.test(bad3.error), [bad1.error, bad2.error, bad3.error]);
  const missing = await page.evaluate(async () => { const v = JSON.parse(JSON.stringify(DF.settings.get().indexing)); v.ocr.languages = ['jpn']; await DF.api.put('/admin/settings/indexing', { value: v }); const r = await DF.api.request('POST', '/admin/ocr/test'); v.ocr.languages = ['eng', 'tha']; await DF.api.put('/admin/settings/indexing', { value: v }); return r; });
  check('a language pack that is not installed gives a clear error', !missing.ok && /OCR language "jpn" is not installed/.test(missing.error), missing);
  for (let i = errors.length - 1; i >= 0; i--) if (/tesseract\/lang\/jpn\.js/.test(errors[i])) errors.splice(i, 1);
  await setFileTypes([]);

  check('no uncaught page errors', errors.filter(e => !/favicon|ERR_FILE_NOT_FOUND|localhost:9|ERR_UNSAFE_PORT/.test(e)).length === 0, errors);
  await browser.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
