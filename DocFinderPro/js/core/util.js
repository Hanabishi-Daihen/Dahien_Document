/* Shared utilities (no DOM-specific logic except escaping). */
(function () {
  'use strict';
  const U = {};

  U.uuid = () => (crypto.randomUUID ? crypto.randomUUID() :
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = crypto.getRandomValues(new Uint8Array(1))[0] & 15;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    }));

  /** Current time as ISO-8601 UTC string. All stored timestamps use this. */
  U.nowUtc = () => new Date().toISOString();
  U.toUtc = (ms) => (ms == null || isNaN(ms) ? null : new Date(ms).toISOString());

  U.escapeHtml = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  U.escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  U.formatBytes = (n) => {
    if (n == null) return '-';
    const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (i === 0 ? v : v.toFixed(v < 10 ? 1 : 0)) + ' ' + u[i];
  };

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** Display a UTC ISO date in the user's local time zone. */
  U.formatDate = (iso, withTime = true) => {
    if (!iso) return '-';
    const d = new Date(iso); if (isNaN(d)) return '-';
    const p = (x) => String(x).padStart(2, '0');
    const s = `${p(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
    return withTime ? `${s} ${p(d.getHours())}:${p(d.getMinutes())}` : s;
  };
  U.formatTime = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  U.timeAgo = (iso) => {
    if (!iso) return '-';
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    if (s < 86400 * 30) return Math.floor(s / 86400) + ' d ago';
    return U.formatDate(iso, false);
  };

  U.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  U.sleep = (ms) => new Promise(r => setTimeout(r, ms));
  /** Yield to the event loop so long jobs keep the UI responsive. */
  U.yieldUI = () => new Promise(r => setTimeout(r, 0));
  /** Small non-cryptographic string hash (FNV-1a) for change detection. */
  /** Bucket (0..n-1) of a full-text term — stable across PCs (used for shared index files). */
  U.bucketOf = (term, n = DF.APP.sharedBuckets) => parseInt(U.hashString(String(term)), 16) % n;
  U.hashString = (str) => { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16); };

  U.toHex = (buf) => Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  U.sha256 = async (data) => {
    const buf = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    return U.toHex(await crypto.subtle.digest('SHA-256', buf));
  };

  U.extOf = (name) => { const m = /\.([^.\\/]+)$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; };
  U.typeOfExt = (ext) => {
    for (const [k, v] of Object.entries(DF.FILE_TYPES)) if (v.exts.includes(ext)) return k;
    return 'other';
  };

  /** Normalise a relative path: forward slashes, no '..', no leading slash.
   *  Used for path-traversal prevention in connectors. */
  U.safeRelPath = (p) => {
    const parts = String(p || '').replace(/\\/g, '/').split('/').filter(x => x && x !== '.');
    if (parts.some(x => x === '..')) throw new Error('Path traversal rejected');
    return parts.join('/');
  };

  /** Simple glob (* and ?) to RegExp, case-insensitive. */
  U.globToRegex = (g) => new RegExp('^' + g.split('').map(c => c === '*' ? '.*' : c === '?' ? '.' : U.escapeRegex(c)).join('') + '$', 'i');

  U.download = (filename, content, mime = 'application/json') => {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };

  U.clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  DF.util = U;
})();
