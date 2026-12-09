-- DocFinder Pro — Complete SQL Schema (PostgreSQL 15+, optional pgvector for AI phase)
-- Used by the future central Backend (Phase 2+). The HTML edition stores the same
-- entities in IndexedDB (js/core/db.js). All timestamps are UTC (timestamptz).

CREATE EXTENSION IF NOT EXISTS pgcrypto;          -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS pg_trgm;           -- fuzzy filename search
-- CREATE EXTENSION IF NOT EXISTS vector;         -- enable in Phase 3 for embeddings

-- ======================= Core =======================
CREATE TABLE departments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL UNIQUE,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username         text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9._-]{3,40}$'),
  display_name     text NOT NULL,
  email            text,
  department_id    uuid REFERENCES departments(id) ON DELETE SET NULL,
  auth_provider    text NOT NULL DEFAULT 'internal' CHECK (auth_provider IN ('internal','windows','entra')),
  external_id      text,                                   -- AD SID / Entra object id
  password_hash    text,                                   -- PBKDF2/Argon2, NULL for SSO users
  password_salt    text,
  password_iter    int,
  active           boolean NOT NULL DEFAULT true,
  failed_attempts  int NOT NULL DEFAULT 0,
  locked_until     timestamptz,
  last_login_at    timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE roles (
  id           text PRIMARY KEY,                           -- admin, manager, user, viewer
  label        text NOT NULL,
  permissions  text[] NOT NULL                             -- e.g. {search,preview,download,ai.use} or {*}
);

CREATE TABLE user_roles (
  user_id  uuid REFERENCES users(id) ON DELETE CASCADE,
  role_id  text REFERENCES roles(id) ON DELETE RESTRICT,
  PRIMARY KEY (user_id, role_id)
);

-- ======================= Document =======================
CREATE TABLE document_sources (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  type            text NOT NULL CHECK (type IN ('local','network','upload','sharepoint','onedrive','external')),
  location        text,                                    -- UNC path / site URL (display & connector config)
  config          jsonb NOT NULL DEFAULT '{}',             -- drive_id, library, delta_link, roots[]...
  enabled         boolean NOT NULL DEFAULT true,
  last_sync_at    timestamptz,
  last_status     text,
  last_error      text,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE documents (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id           uuid NOT NULL REFERENCES document_sources(id) ON DELETE CASCADE,
  external_id         text,                                -- Graph item id
  path                text NOT NULL,                       -- relative to source root, '/' separated
  name                text NOT NULL,
  ext                 text NOT NULL,
  file_type           text NOT NULL,                       -- pdf, word, excel, powerpoint, cad, image, text, other
  title               text,
  size_bytes          bigint NOT NULL,
  content_hash        text,                                -- sha256:<hex> or fp:<size>:<mtime>
  revision            text,
  family_key          text NOT NULL,
  is_latest_revision  boolean NOT NULL DEFAULT false,
  is_latest_modified  boolean NOT NULL DEFAULT false,
  is_latest_approved  boolean NOT NULL DEFAULT false,
  is_superseded       boolean NOT NULL DEFAULT false,
  superseded_by       uuid REFERENCES documents(id) ON DELETE SET NULL,
  approval_status     text NOT NULL DEFAULT 'Unknown' CHECK (approval_status IN ('Approved','Pending Review','Draft','Obsolete','Unknown')),
  project_number      text,
  document_number     text,
  department_id       uuid REFERENCES departments(id) ON DELETE SET NULL,
  owner               text,
  last_modified_by    text,
  created_at          timestamptz,                         -- from source metadata (may be NULL)
  modified_at         timestamptz,
  first_seen_at       timestamptz NOT NULL DEFAULT now(),
  indexed_at          timestamptz NOT NULL DEFAULT now(),
  expires_at          timestamptz,
  page_count          int,
  extraction_method   text,
  web_url             text,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active','deleted','error')),
  deleted_at          timestamptz,
  UNIQUE (source_id, path)
);
CREATE INDEX ix_documents_family   ON documents (family_key);
CREATE INDEX ix_documents_project  ON documents (project_number);
CREATE INDEX ix_documents_docno    ON documents (document_number);
CREATE INDEX ix_documents_modified ON documents (modified_at DESC);
CREATE INDEX ix_documents_hash     ON documents (content_hash);
CREATE INDEX ix_documents_name_trgm ON documents USING gin (name gin_trgm_ops); -- requires pg_trgm

CREATE TABLE document_versions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id   uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version_no    int NOT NULL,
  revision      text,
  content_hash  text,
  size_bytes    bigint,
  modified_at   timestamptz,
  modified_by   text,
  change_type   text NOT NULL CHECK (change_type IN ('created','modified','deleted','restored')),
  indexed_at    timestamptz NOT NULL DEFAULT now(),
  job_id        uuid,
  UNIQUE (document_id, version_no)
);

CREATE TABLE document_permissions (                         -- document-level ACL (e.g. from Graph / NTFS sync)
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id   uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  principal     text NOT NULL,                             -- user id, role id or external group SID
  principal_type text NOT NULL CHECK (principal_type IN ('user','role','group')),
  permission    text NOT NULL CHECK (permission IN ('read','deny')),
  inherited     boolean NOT NULL DEFAULT true,
  synced_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_docperm_doc ON document_permissions (document_id);

CREATE TABLE document_tags (
  document_id  uuid REFERENCES documents(id) ON DELETE CASCADE,
  tag          text NOT NULL,
  PRIMARY KEY (document_id, tag)
);

-- ======================= Search =======================
CREATE TABLE document_content (
  document_id   uuid PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  text          text NOT NULL,
  method        text,
  tsv           tsvector,                                  -- full-text (Thai pre-segmented before insert)
  extracted_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_content_tsv ON document_content USING gin (tsv);

CREATE TABLE document_chunks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id   uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_index   int NOT NULL,
  page          int,
  page_label    text,
  text          text NOT NULL,
  UNIQUE (document_id, chunk_index)
);

CREATE TABLE search_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  query       text,
  filters     jsonb NOT NULL DEFAULT '{}',
  results     int,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_search_history_user ON search_history (user_id, created_at DESC);

CREATE TABLE saved_searches (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        text NOT NULL,
  query       text,
  filters     jsonb NOT NULL DEFAULT '{}',
  sort        text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE favorites (                                      -- favorites + watchlist
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  document_id  uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  watch        boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, document_id)
);

-- ======================= AI (future) =======================
CREATE TABLE embeddings (
  chunk_id     uuid PRIMARY KEY REFERENCES document_chunks(id) ON DELETE CASCADE,
  model        text NOT NULL,
  dim          int NOT NULL,
  vector       bytea NOT NULL,                             -- replace with vector(dim) when pgvector is enabled
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE conversations (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- session isolation
  title       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE messages (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id  uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role             text NOT NULL CHECK (role IN ('user','assistant','system','tool')),
  content          text NOT NULL,
  verified         boolean,
  model            text,
  tokens_in        int,
  tokens_out       int,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE citations (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id   uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  document_id  uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunk_id     uuid REFERENCES document_chunks(id) ON DELETE SET NULL,
  label        text NOT NULL,                             -- S1, S2...
  revision     text,
  page         int
);

CREATE TABLE agent_runs (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  conversation_id  uuid REFERENCES conversations(id) ON DELETE CASCADE,
  tool             text NOT NULL,                          -- read-only tools only (v1)
  input            jsonb,
  output_summary   text,
  status           text NOT NULL CHECK (status IN ('queued','running','succeeded','failed','denied','timeout')),
  started_at       timestamptz NOT NULL DEFAULT now(),
  finished_at      timestamptz
);

-- ======================= Operations =======================
CREATE TABLE notifications (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type         text NOT NULL CHECK (type IN ('new_document','document_updated','new_revision','document_deleted','document_superseded','document_expired','indexing_failed','server_offline','source_connection_failed','permission_changed','ai_service_offline')),
  priority     text NOT NULL DEFAULT 'normal' CHECK (priority IN ('critical','high','normal','low')),
  title        text NOT NULL,
  message      text,
  document_id  uuid REFERENCES documents(id) ON DELETE CASCADE,
  source_id    uuid REFERENCES document_sources(id) ON DELETE CASCADE,
  user_id      uuid REFERENCES users(id) ON DELETE CASCADE,   -- NULL = broadcast (filtered by permission)
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE notification_reads (
  notification_id uuid REFERENCES notifications(id) ON DELETE CASCADE,
  user_id         uuid REFERENCES users(id) ON DELETE CASCADE,
  read_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (notification_id, user_id)
);

CREATE TABLE indexing_jobs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id     uuid NOT NULL REFERENCES document_sources(id) ON DELETE CASCADE,
  status        text NOT NULL CHECK (status IN ('queued','running','completed','failed','cancelled')),
  mode          text NOT NULL CHECK (mode IN ('full','delta')),
  triggered_by  text,
  stats         jsonb NOT NULL DEFAULT '{}',
  errors        jsonb NOT NULL DEFAULT '[]',
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);

CREATE TABLE sync_jobs (                                   -- connector-level sync cursors (Graph delta)
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id     uuid NOT NULL REFERENCES document_sources(id) ON DELETE CASCADE,
  cursor        text,
  status        text NOT NULL,
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);

CREATE TABLE system_health (
  id           bigserial PRIMARY KEY,
  component    text NOT NULL,                              -- search, indexing, ai, source:<id>
  status       text NOT NULL CHECK (status IN ('online','degraded','offline')),
  detail       jsonb,
  checked_at   timestamptz NOT NULL DEFAULT now()
);

-- ======================= Security =======================
CREATE TABLE audit_logs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  username    text,
  action      text NOT NULL,                               -- auth.login, search, document.preview, ...
  outcome     text NOT NULL CHECK (outcome IN ('success','failure')),
  detail      jsonb,
  ip_address  inet,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_audit_created ON audit_logs (created_at DESC);

CREATE TABLE access_policies (                              -- path-prefix policies (inherited by sub-folders)
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id    uuid REFERENCES document_sources(id) ON DELETE CASCADE,  -- NULL = all sources
  path_prefix  text NOT NULL,
  effect       text NOT NULL CHECK (effect IN ('deny','allow_only')),
  roles        text[] NOT NULL DEFAULT '{}',
  users        uuid[] NOT NULL DEFAULT '{}',
  note         text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE user_source_permissions (                      -- source-level access (empty table for a source = everyone)
  source_id   uuid REFERENCES document_sources(id) ON DELETE CASCADE,
  principal   text NOT NULL,                               -- user uuid or role id
  principal_type text NOT NULL CHECK (principal_type IN ('user','role')),
  PRIMARY KEY (source_id, principal, principal_type)
);

-- Seed roles
INSERT INTO roles (id, label, permissions) VALUES
 ('admin',   'Administrator',          '{*}'),
 ('manager', 'Document Controller',    '{search,preview,download,ai.use,sources.view,indexing.run,audit.view,health.view}'),
 ('user',    'User',                   '{search,preview,download,ai.use}'),
 ('viewer',  'Viewer (metadata only)', '{search}');
