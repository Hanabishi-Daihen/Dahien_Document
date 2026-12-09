/* Notification Service: create, list per user, read/unread, priority, watchlist. */
(function () {
  'use strict';
  const U = DF.util;

  DF.NOTIFICATION_TYPES = {
    new_document: { label: 'New Document', icon: 'bi-file-earmark-plus', color: 'primary', priority: 'normal' },
    document_updated: { label: 'Document Updated', icon: 'bi-pencil-square', color: 'info', priority: 'normal' },
    new_revision: { label: 'New Revision', icon: 'bi-arrow-up-circle', color: 'warning', priority: 'high' },
    document_deleted: { label: 'Document Deleted', icon: 'bi-trash', color: 'secondary', priority: 'normal' },
    document_superseded: { label: 'Document Superseded', icon: 'bi-layers', color: 'secondary', priority: 'normal' },
    document_expired: { label: 'Document Expired', icon: 'bi-exclamation-octagon', color: 'danger', priority: 'high' },
    indexing_failed: { label: 'Indexing Failed', icon: 'bi-x-octagon', color: 'danger', priority: 'high' },
    server_offline: { label: 'Server Offline', icon: 'bi-hdd-network', color: 'danger', priority: 'critical' },
    source_connection_failed: { label: 'Source Connection Failed', icon: 'bi-plug', color: 'danger', priority: 'high' },
    permission_changed: { label: 'Permission Changed', icon: 'bi-shield-lock', color: 'warning', priority: 'normal' },
    ai_service_offline: { label: 'AI Service Offline', icon: 'bi-cpu', color: 'warning', priority: 'low' }
  };

  const N = {
    /** Create a notification. user_id null = broadcast to everyone who can see the document/source. */
    async create({ type, title, message = '', document_id = null, source_id = null, user_id = null, priority }) {
      const def = DF.NOTIFICATION_TYPES[type]; if (!def) throw new Error('Unknown notification type ' + type);
      let pr = priority || def.priority;
      // watchlist: documents someone is watching get high priority
      if (document_id && pr === 'normal') {
        const favs = await DF.db.getByIndex('favorites', 'document_id', document_id);
        if (favs.some(f => f.watch)) pr = 'high';
      }
      const n = { id: U.uuid(), type, title: String(title).slice(0, 300), message: String(message).slice(0, 1000), document_id, source_id, user_id, priority: pr, created_at: U.nowUtc(), read_by: [] };
      await DF.db.put('notifications', n);
      DF.events.emit('notifications:changed');
      return n;
    },

    /** Batch create without per-item event (used by the indexer). */
    async createMany(list) {
      if (!list.length) return;
      const watched = new Set((await DF.db.getAll('favorites')).filter(f => f.watch).map(f => f.document_id));
      const rows = list.map(x => {
        const def = DF.NOTIFICATION_TYPES[x.type];
        let pr = x.priority || def.priority;
        if (x.document_id && watched.has(x.document_id) && pr === 'normal') pr = 'high';
        return { id: U.uuid(), document_id: null, source_id: null, user_id: null, message: '', ...x, priority: pr, created_at: U.nowUtc(), read_by: [] };
      });
      await DF.db.putMany('notifications', rows);
      DF.events.emit('notifications:changed');
    },

    async prune(maxRows = 5000) {
      const all = await DF.db.getAll('notifications');
      if (all.length <= maxRows) return 0;
      all.sort((a, b) => a.created_at < b.created_at ? -1 : 1);
      const drop = all.slice(0, all.length - maxRows);
      for (const n of drop) await DF.db.delete('notifications', n.id);
      return drop.length;
    }
  };
  DF.notify = N;
})();
