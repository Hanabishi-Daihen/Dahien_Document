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
    dbVersion: 1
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
      autoRescanMinutes: 30,               // 0 = disabled; runs only while the page is open
      excludePatterns: ['~$*', '*.tmp', '*.temp', 'Thumbs.db', 'desktop.ini', '.DS_Store', '*.lnk', '*.bak'],
      excludeFolders: ['$RECYCLE.BIN', 'System Volume Information', 'node_modules', '.git']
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
      runtime: 'ollama',                  // 'ollama' | 'openai-compatible' (llama.cpp server)
      baseUrl: 'http://localhost:11434',
      chatModel: 'qwen2.5:7b-instruct',   // must be benchmarked on the Master PC before production
      embedModel: '',                     // e.g. a multilingual embedding model (future)
      timeoutSeconds: 120,
      maxQueue: 5,
      maxConcurrent: 1,
      healthCheckSeconds: 60,
      maxContextChunks: 6,
      temperature: 0.2
    },

    // ---------- External sources allowlist (future connectors) ----------
    external: { allowlist: [] }
  };

  DF.ROLES = {
    admin: { label: 'Administrator', permissions: ['*'] },
    manager: { label: 'Document Controller', permissions: ['search', 'preview', 'download', 'ai.use', 'sources.view', 'indexing.run', 'audit.view', 'health.view'] },
    user: { label: 'User', permissions: ['search', 'preview', 'download', 'ai.use'] },
    viewer: { label: 'Viewer (metadata only)', permissions: ['search'] }
  };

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
