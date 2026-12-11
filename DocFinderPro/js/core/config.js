/* DocFinder Pro — default configuration.
 * Values here are DEFAULTS only. Admins override them at runtime from
 * Admin Panel → Settings (persisted in IndexedDB "settings" store).
 * Never hard-code environment-specific values elsewhere in the code. */
(function () {
  'use strict';
  window.DF = window.DF || {};

  DF.APP = {
    name: 'DocFinder Pro',
    tagline: 'Enterprise Document Intelligence',
    version: '1.0.0',
    apiVersion: 'v1',
    dbName: 'docfinder-pro',
    dbVersion: 2,
    sharedBuckets: 1024                  // full-text index is split into this many files in a shared workspace
  };

  DF.DEFAULT_CONFIG = {
    // ---------- Indexing ----------
    indexing: {
      maxExtractBytes: 60 * 1024 * 1024,   // files larger than this are indexed by metadata only
      maxHashBytes: 200 * 1024 * 1024,     // files larger than this use size+mtime fingerprint instead of SHA-256
      maxContentChars: 400000,             // stored extracted text per document
      maxPdfPages: 300,
      chunkSize: 1000,
      chunkOverlap: 150,
      maxDepth: 25,
      autoRescanMinutes: 180,              // 0 = disabled; runs only while the page is open (large SMB shares: keep >= 120)
      hashNonExtractable: false,           // true = also read DWG/images/… fully to SHA-256 them (slow on big shares)
      excludePatterns: ['~$*', '*.tmp', '*.temp', 'Thumbs.db', 'desktop.ini', '.DS_Store', '*.lnk', '*.bak'],
      excludeFolders: ['$RECYCLE.BIN', 'System Volume Information', 'node_modules', '.git'],
      // Default index scope for sources without their own (Source Management → Scope):
      //   content: 'all' = read every readable file · 'important' = read only files whose name/folder matches a
      //   document category (others: name/metadata only) · 'none' = never open files (names/metadata only)
      //   fileTypes: the ONLY file types synced at all (DF.FILE_TYPES keys; others are not listed in the index);
      //   contentTypes: file types whose text may be read; skipFolders: folder names or relative paths
      //   (wildcards *) not indexed at all; skipExtensions: extensions not indexed at all
      scope: { fileTypes: ['pdf', 'word', 'excel', 'image'], content: 'all', contentTypes: ['pdf', 'excel', 'word', 'powerpoint', 'cad', 'text', 'image'], skipFolders: [], skipExtensions: [] },
      // OCR of scanned files (images incl. TIFF, PDF pages without a text layer). Offline engine in assets/vendor/tesseract/.
      //   languages: language packs in assets/vendor/tesseract/lang/<code>.js (add more with tools/vendor-tesseract.js)
      //   maxPdfPages: pages OCR'd per PDF · renderDpi: PDF page render resolution · maxMegapixels: larger images are scaled down
      //   minConfidence: results with a lower mean confidence (0–100) are discarded (photos without text give noise)
      ocr: { enabled: true, languages: ['eng', 'tha'], maxPdfPages: 30, renderDpi: 300, maxMegapixels: 16, minConfidence: 30, timeoutSeconds: 120 }
    },

    // ---------- Metadata extraction rules (regex as strings, case-insensitive) ----------
    metadata: {
      projectPattern: '\\bPP\\d{4}[A-Z]?\\b',
      documentNumberPattern: '\\b[A-Z]{2,5}-\\d{3,6}(?:-\\d{1,4})?\\b',
      // folder keyword -> department (first match wins). Otherwise first folder under root.
      departmentRules: [
        { keyword: 'engineering', department: 'Engineering' },
        { keyword: 'design', department: 'Design' },
        { keyword: 'standard', department: 'Quality / Standards' },
        { keyword: 'qa', department: 'Quality / Standards' },
        { keyword: 'calibration', department: 'Quality / Standards' },
        { keyword: 'purchas', department: 'Procurement' },
        { keyword: 'hr', department: 'HR' }
      ],
      approvalRules: [
        { keyword: 'approved', status: 'Approved' },
        { keyword: 'ifc', status: 'Approved' },
        { keyword: 'issued for construction', status: 'Approved' },
        { keyword: 'for review', status: 'Pending Review' },
        { keyword: 'ifr', status: 'Pending Review' },
        { keyword: 'review', status: 'Pending Review' },
        { keyword: 'draft', status: 'Draft' },
        { keyword: 'wip', status: 'Draft' },
        { keyword: 'obsolete', status: 'Obsolete' },
        { keyword: 'superseded', status: 'Obsolete' },
        { keyword: 'archive', status: 'Obsolete' }
      ],
      // documents whose path/name contains keyword expire N days after last modification
      expiryRules: [
        { keyword: 'calibration', days: 365 },
        { keyword: 'certificate', days: 365 }
      ],
      expiryWarningDays: 30
    },

    // ---------- Engineering document categories (smart classification) ----------
    // Each document is scored against every category using its file name (x3),
    // folder path (x2), document title (x2) and the first part of its extracted
    // text (x1). Keywords match whole words; "term^0.5" gives a keyword a weight.
    // The highest score >= minScore becomes the document's category.
    classification: {
      enabled: true,
      knownDefaults: [],                   // set on save: default categories that existed then (newer defaults are added on upgrade)
      minScore: 2,
      contentChars: 8000,
      // Per category: name[] keywords (file name / title / folder), content[] keywords (extracted text),
      // folders[] = folder names (any level; * wildcard) whose files ALWAYS belong to the category,
      // fileTypes{} = bonus per file type. Order matters only for ties.
      categories: [
        { id: 'design_sheet', label: 'Design Sheet', icon: 'bi-journal-richtext', color: '#0f766e',
          folders: ['B_FUNDAMENTAL DESIGN SHEET'],
          name: ['design sheet', 'fundamental design sheet'],
          content: ['design sheet^0.5'] },
        { id: 'schematic', label: 'Schematic Control', icon: 'bi-diagram-3-fill', color: '#1d6ff2',
          name: ['schematic', 'schematic diagram', 'control schematic', 'control diagram', 'control drawing', 'control circuit', 'circuit diagram', 'elementary diagram', 'ผังวงจร', 'วงจรควบคุม'],
          content: ['schematic diagram', 'control schematic', 'control circuit', 'circuit diagram', 'elementary diagram', 'schematic^0.5'] },
        { id: 'enclosure', label: 'Enclosure', icon: 'bi-box-fill', color: '#64748b',
          name: ['enclosure', 'encloser', 'outline', 'outline drawing', 'general arrangement', 'ga drawing', 'dimension', 'dimensional drawing', 'cabinet layout', 'panel layout', 'cubicle', 'sheet metal', 'mechanical drawing', 'โครงตู้'],
          content: ['enclosure', 'outline drawing', 'general arrangement', 'front view^0.5', 'side view^0.5', 'top view^0.5', 'sheet metal', 'cut out^0.5'] },
        { id: 'internal_wiring', label: 'Internal Wiring', icon: 'bi-bezier2', color: '#16a34a',
          name: ['internal wiring', 'int wiring', 'internal connection', 'internal connection diagram', 'point to point', 'wiring diagram^0.5', 'wiring^0.5', 'เดินสายภายใน'],
          content: ['internal wiring', 'internal connection', 'wire no^0.5', 'wire number^0.5', 'ferrule^0.5', 'point to point'] },
        { id: 'external_wiring', label: 'External Wiring', icon: 'bi-plug-fill', color: '#ea580c',
          name: ['external wiring', 'ext wiring', 'external connection', 'interconnection', 'inter connection', 'interconnection diagram', 'cable schedule', 'cable list', 'field wiring', 'เดินสายภายนอก'],
          content: ['external wiring', 'external connection', 'interconnection', 'cable schedule', 'cable list', 'field wiring', 'customer terminal^0.5'] },
        { id: 'mdu', label: 'MDU', icon: 'bi-cpu-fill', color: '#7c3aed',
          name: ['mdu'],
          content: ['mdu'] },
        { id: 'bom', label: 'Bill of Material (BOM)', icon: 'bi-list-check', color: '#0891b2',
          name: ['bom', 'bill of material', 'bill of materials', 'material list', 'parts list', 'part list', 'component list', 'equipment list', 'รายการวัสดุ', 'รายการอุปกรณ์'],
          content: ['bill of material', 'bill of materials', 'parts list', 'part no^0.5', 'part number^0.5', 'qty^0.5', 'maker^0.5', 'manufacturer^0.5'],
          fileTypes: { excel: 1 } },
        { id: 'order', label: 'Order', icon: 'bi-receipt', color: '#b45309',
          name: ['order', 'purchase order', 'po', 'sales order', 'work order', 'production order', 'job order', 'order sheet', 'order confirmation', 'ใบสั่ง', 'ใบสั่งซื้อ', 'ใบสั่งผลิต', 'ใบสั่งงาน'],
          content: ['purchase order', 'sales order', 'order no', 'order number', 'po no', 'order date^0.5', 'delivery date^0.5', 'ใบสั่งซื้อ'] }
      ]
    },

    // ---------- Shared workspace (index stored as files in a NAS folder, see js/shared/workspace.js) ----------
    shared: {
      pollSeconds: 120,                    // how often every PC checks the shared folder for a newer index
      lockTimeoutMinutes: 10,              // the indexing PC counts as gone after this long without a heartbeat
      autoPublish: true                    // publish automatically after each indexing job
    },

    // ---------- Branding (company logo shown in the header and sign-in screen) ----------
    branding: {
      companyName: 'DAIHEN',
      logoUrl: 'assets/img/daihen-logo.webp'
    },

    // ---------- Search ----------
    search: {
      pageSize: 10,
      fieldWeights: { name: 3.0, ids: 4.0, path: 1.0, content: 1.0, tags: 2.0 },
      freshnessBoost: 0.15,
      freshnessHalfLifeDays: 90,
      latestRevisionBoost: 1.1,
      supersededPenalty: 0.8,
      historyLimit: 200
    },

    // ---------- Security ----------
    security: {
      sessionIdleMinutes: 60,
      minPasswordLength: 8,
      maxLoginAttempts: 5,
      lockoutMinutes: 10,
      rateLimitPerMinute: 600,            // API calls per user per minute (client-side guard)
      auditRetentionDays: 365
    },

    // ---------- Microsoft 365 (SharePoint / OneDrive via Graph) ----------
    // Requires an Entra ID app registration + admin consent. NOT assumed to exist.
    graph: {
      enabled: false,
      tenantId: '',
      clientId: '',
      redirectUri: '',                    // must be an http(s) URL where this app is hosted
      scopes: ['Files.Read.All', 'Sites.Read.All', 'User.Read']
    },

    // ---------- Local AI (FUTURE / optional) ----------
    ai: {
      enabled: false,
      runtime: 'ollama',                  // provider id from DF.AI_PROVIDERS (js/ai/runtime.js): local or cloud
      baseUrl: 'http://localhost:11434',
      chatModel: 'qwen2.5:7b-instruct',   // must be benchmarked before production
      apiKey: '',                         // cloud providers only; stored centrally (shared config), never shown again in the UI
      embedModel: '',                     // e.g. a multilingual embedding model (future)
      defaultMode: 'llm',                 // 'llm' = answer from retrieved passages, 'agent' = AI searches & reads with tools
      allowAgent: true,                   // let users switch to AI Agent mode
      agentMaxSteps: 6,                   // tool rounds per Agent question
      maxTokens: 4096,
      timeoutSeconds: 120,
      maxQueue: 5,
      maxConcurrent: 1,
      healthCheckSeconds: 60,
      maxContextChunks: 6,
      temperature: 0.2,
      // Cloud data policy: documents in these categories / sources are NEVER sent to a cloud provider
      // (neither text nor file names). Categories in DF.AI_CLOUD_LOCKED cannot be removed.
      cloudBlockedCategories: ['design_sheet'],
      cloudBlockedSources: []
    },

    // ---------- External sources allowlist (future connectors) ----------
    external: { allowlist: [] }
  };

  /** Categories that may never leave the company network, whatever the AI settings say. */
  DF.AI_CLOUD_LOCKED = ['design_sheet'];

  /** Permission catalogue shown in Admin Panel → Roles & Permissions.
   *  '*' (everything) belongs to the built-in Administrator role only. */
  DF.PERMISSIONS = [
    { key: 'search', group: 'Documents', label: 'Search', desc: 'Search and browse document metadata, favorites, saved searches' },
    { key: 'preview', group: 'Documents', label: 'Preview', desc: 'Open document preview / extracted text' },
    { key: 'download', group: 'Documents', label: 'Download', desc: 'Download / open the original file' },
    { key: 'ai.use', group: 'Documents', label: 'Use AI Assistant', desc: 'Ask the local AI about documents the user may access' },
    { key: 'sources.view', group: 'Sources & Indexing', label: 'View sources', desc: 'Source Management and Indexing Monitor pages' },
    { key: 'sources.manage', group: 'Sources & Indexing', label: 'Manage sources', desc: 'Add, edit, connect and delete document sources' },
    { key: 'indexing.run', group: 'Sources & Indexing', label: 'Run indexing', desc: 'Sync / rescan sources, cancel jobs' },
    { key: 'indexing.rebuild', group: 'Sources & Indexing', label: 'Rebuild search index', desc: 'Rebuild the whole full-text index' },
    { key: 'health.view', group: 'Monitoring', label: 'View system health', desc: 'System Health page' },
    { key: 'audit.view', group: 'Monitoring', label: 'View audit log', desc: 'Audit Log of all users' },
    { key: 'users.manage', group: 'Administration', label: 'Manage users', desc: 'Create users, change roles, reset passwords (only to roles with no more rights than their own)' },
    { key: 'policies.manage', group: 'Administration', label: 'Manage access policies', desc: 'Folder / document access policies' },
    { key: 'settings.manage', group: 'Administration', label: 'Manage settings', desc: 'System settings, Local AI, classification rules, branding, storage' },
    { key: 'backup.manage', group: 'Administration', label: 'Export backup', desc: 'Download a full backup (contains document content and password hashes)' }
  ];
  DF.ADMIN_PERMISSIONS = ['users.manage', 'policies.manage', 'settings.manage', 'backup.manage', 'audit.view'];

  /** Built-in roles (defaults). Admins can edit permissions and add roles at runtime;
   *  changes are stored in IndexedDB (settings key "roles"), see js/security/roles.js. */
  DF.DEFAULT_ROLES = {
    admin: { label: 'Administrator', permissions: ['*'], builtin: true, locked: true },
    manager: { label: 'Document Controller', permissions: ['search', 'preview', 'download', 'ai.use', 'sources.view', 'indexing.run', 'audit.view', 'health.view'], builtin: true },
    user: { label: 'User', permissions: ['search', 'preview', 'download', 'ai.use'], builtin: true },
    viewer: { label: 'Viewer (metadata only)', permissions: ['search'], builtin: true }
  };
  DF.ROLES = JSON.parse(JSON.stringify(DF.DEFAULT_ROLES));

  DF.FILE_TYPES = {
    pdf: { label: 'PDF', icon: 'bi-file-earmark-pdf-fill', color: '#e03131', exts: ['pdf'] },
    word: { label: 'Word', icon: 'bi-file-earmark-word-fill', color: '#1c64f2', exts: ['doc', 'docx', 'rtf', 'odt'] },
    excel: { label: 'Excel', icon: 'bi-file-earmark-excel-fill', color: '#16a34a', exts: ['xls', 'xlsx', 'xlsm', 'csv', 'ods'] },
    powerpoint: { label: 'PowerPoint', icon: 'bi-file-earmark-ppt-fill', color: '#ea580c', exts: ['ppt', 'pptx', 'odp'] },
    cad: { label: 'CAD', icon: 'bi-bounding-box', color: '#7c3aed', exts: ['dwg', 'dxf', 'dwf', 'step', 'stp', 'igs', 'iges'] },
    image: { label: 'Images', icon: 'bi-file-earmark-image-fill', color: '#0891b2', exts: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'webp'] },
    text: { label: 'Text', icon: 'bi-file-earmark-text-fill', color: '#475569', exts: ['txt', 'md', 'log', 'json', 'xml', 'html', 'htm', 'ini', 'cfg'] },
    other: { label: 'Others', icon: 'bi-file-earmark-fill', color: '#64748b', exts: [] }
  };
})();
