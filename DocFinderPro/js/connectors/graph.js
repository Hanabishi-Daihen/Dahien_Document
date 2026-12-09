/* SharePoint & OneDrive connector via Microsoft Graph (delegated permissions).
 *
 * NOT ASSUMED AVAILABLE. Requires (see docs/05-deployment-guide.md §M365):
 *  1. An Entra ID app registration (SPA platform) with redirect URI = the http(s)
 *     URL where DocFinder is hosted (MSAL cannot sign in from file://).
 *  2. Delegated permissions Files.Read.All, Sites.Read.All, User.Read + admin consent.
 *  3. Admin Panel → Settings → Microsoft 365: enabled, tenantId, clientId, redirectUri.
 * Graph only returns items the signed-in user may access, so permission
 * filtering is enforced by Microsoft 365 itself.
 * Delta sync: the first run enumerates via /delta; later runs use the stored
 * deltaLink and only process changes (including deletions). */
(function () {
  'use strict';
  const U = DF.util;
  const GRAPH = 'https://graph.microsoft.com/v1.0';
  let msalApp = null; let msalKey = '';

  function cfg() { return DF.settings.get().graph; }

  function configError() {
    const c = cfg();
    if (!c.enabled) return 'Microsoft 365 integration is disabled (Admin → Settings)';
    if (!c.tenantId || !c.clientId) return 'Tenant ID / Client ID not configured';
    if (location.protocol === 'file:') return 'Sign-in requires the app to be hosted on http(s) (not file://)';
    if (!window.msal) return 'MSAL library not loaded';
    return null;
  }

  async function app() {
    const c = cfg(); const key = c.tenantId + '|' + c.clientId + '|' + c.redirectUri;
    if (msalApp && msalKey === key) return msalApp;
    msalApp = new msal.PublicClientApplication({
      auth: { clientId: c.clientId, authority: 'https://login.microsoftonline.com/' + c.tenantId, redirectUri: c.redirectUri || location.href.split('#')[0] },
      cache: { cacheLocation: 'sessionStorage' }
    });
    msalKey = key;
    return msalApp;
  }

  async function token(interactive) {
    const a = await app(); const scopes = cfg().scopes;
    const acct = a.getAllAccounts()[0];
    if (acct) {
      try { return (await a.acquireTokenSilent({ scopes, account: acct })).accessToken; }
      catch (e) { if (!interactive) throw new Error('Microsoft 365 sign-in required'); }
    }
    if (!interactive) throw new Error('Microsoft 365 sign-in required');
    const r = await a.loginPopup({ scopes });
    return (await a.acquireTokenSilent({ scopes, account: r.account })).accessToken;
  }

  async function gfetch(url, { interactive = false, raw = false } = {}) {
    const t = await token(interactive);
    const res = await fetch(url.startsWith('http') ? url : GRAPH + url, { headers: { Authorization: 'Bearer ' + t } });
    if (res.status === 429) { const wait = parseInt(res.headers.get('Retry-After') || '5', 10); await U.sleep(wait * 1000); return gfetch(url, { interactive, raw }); }
    if (!res.ok) throw new Error(`Graph ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return raw ? res : res.json();
  }

  /** source.graph = { kind: 'onedrive'|'sharepoint', site_url?, library? , drive_id? } */
  async function resolveDrive(source, interactive) {
    const g = source.graph || {};
    if (g.drive_id) return g.drive_id;
    if (g.kind === 'onedrive') return (await gfetch('/me/drive', { interactive })).id;
    const u = new URL(g.site_url);
    const site = await gfetch(`/sites/${u.hostname}:${u.pathname.replace(/\/$/, '')}`, { interactive });
    const drives = (await gfetch(`/sites/${site.id}/drives`, { interactive })).value;
    const d = drives.find(x => x.name.toLowerCase() === String(g.library || 'Documents').toLowerCase()) || drives[0];
    if (!d) throw new Error('Document library not found');
    return d.id;
  }

  function pathOf(item) {
    const parent = (item.parentReference && item.parentReference.path) || '';
    const rel = decodeURIComponent(parent.replace(/^\/drives?\/[^/]*\/root:?/, '').replace(/^\/drive\/root:?/, '')).replace(/^\//, '');
    return rel ? rel + '/' + item.name : item.name;
  }

  function makeConnector(type, label, icon, description) {
    return {
      type, label, icon, description,
      requires: ['Entra ID app registration (SPA) + admin consent: Files.Read.All, Sites.Read.All, User.Read', 'App hosted on http(s) (internal web server) for sign-in', 'Microsoft 365 account for each user'],
      mode: (source) => (source.graph && source.graph.delta_link ? 'delta' : 'full'),
      async status(source) {
        const err = configError(); if (err) return { state: 'not_configured', message: err };
        try { await token(false); return { state: 'online', message: 'Signed in to Microsoft 365' }; }
        catch (e) { return { state: 'needs_permission', message: e.message }; }
      },
      async requestAccess(source) {
        const err = configError(); if (err) throw new Error(err);
        await token(true);
        const driveId = await resolveDrive(source, true);
        source.graph = Object.assign({}, source.graph, { drive_id: driveId });
        await DF.db.put('document_sources', source);
        return 'Microsoft 365';
      },
      async *list(source, ctx = {}) {
        const err = configError(); if (err) throw new Error(err);
        const driveId = await resolveDrive(source, false);
        let url = (source.graph && source.graph.delta_link) || `/drives/${driveId}/root/delta?$select=id,name,size,file,folder,deleted,parentReference,createdDateTime,lastModifiedDateTime,createdBy,lastModifiedBy,webUrl`;
        while (url) {
          if (ctx.signal && ctx.signal.aborted) return;
          const page = await gfetch(url);
          for (const it of page.value || []) {
            if (it.folder || it.root) continue;
            if (it.deleted) { yield { deleted: true, external_id: it.id, path: null }; continue; }
            if (!it.file) continue;
            yield {
              external_id: it.id, path: U.safeRelPath(pathOf(it)), name: it.name, size: it.size,
              modified_at: it.lastModifiedDateTime, created_at: it.createdDateTime,
              owner: it.createdBy && it.createdBy.user ? it.createdBy.user.displayName : null,
              last_modified_by: it.lastModifiedBy && it.lastModifiedBy.user ? it.lastModifiedBy.user.displayName : null,
              web_url: it.webUrl,
              getFile: async () => (await gfetch(`/drives/${driveId}/items/${it.id}/content`, { raw: true })).blob()
            };
          }
          if (page['@odata.deltaLink']) { ctx.state = { delta_link: page['@odata.deltaLink'] }; url = null; }
          else url = page['@odata.nextLink'] || null;
        }
      },
      async commit(source, state) {
        if (state && state.delta_link) { source.graph = Object.assign({}, source.graph, { delta_link: state.delta_link }); await DF.db.put('document_sources', source); }
      },
      async getFile(source, doc) {
        const driveId = await resolveDrive(source, false);
        return (await gfetch(`/drives/${driveId}/items/${doc.external_id}/content`, { raw: true, interactive: true })).blob();
      }
    };
  }

  DF.connectors.register(makeConnector('sharepoint', 'SharePoint', 'bi-microsoft', 'SharePoint Online document library via Microsoft Graph (delta sync).'));
  DF.connectors.register(makeConnector('onedrive', 'OneDrive', 'bi-cloud-fill', 'OneDrive for Business of the signed-in user via Microsoft Graph (delta sync).'));
  DF.graph = { configError };
})();
