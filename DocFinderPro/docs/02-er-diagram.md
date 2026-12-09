# 02 — Database ER Diagram

ตารางทั้งหมดใน `03-database-schema.sql` (PostgreSQL, สำหรับ Backend ในอนาคต) ตรงกับ object store ใน IndexedDB (`js/core/db.js`) ของ HTML edition

```mermaid
erDiagram
  departments ||--o{ users : has
  users ||--o{ user_roles : has
  roles ||--o{ user_roles : grants
  users ||--o{ user_source_permissions : granted
  document_sources ||--o{ user_source_permissions : on
  document_sources ||--o{ documents : contains
  documents ||--o{ document_versions : history
  documents ||--o| document_content : text
  documents ||--o{ document_chunks : split
  documents ||--o{ document_permissions : acl
  documents ||--o{ document_tags : tagged
  document_chunks ||--o| embeddings : vector
  document_sources ||--o{ access_policies : scope
  document_sources ||--o{ indexing_jobs : runs
  document_sources ||--o{ sync_jobs : syncs
  users ||--o{ search_history : searched
  users ||--o{ saved_searches : saves
  users ||--o{ favorites : watches
  documents ||--o{ favorites : watched
  users ||--o{ notifications : receives
  documents ||--o{ notifications : about
  users ||--o{ audit_logs : acts
  users ||--o{ conversations : owns
  conversations ||--o{ messages : contains
  messages ||--o{ citations : cites
  documents ||--o{ citations : cited
  users ||--o{ agent_runs : triggers
  conversations ||--o{ agent_runs : in

  documents {
    uuid id PK
    uuid source_id FK
    text path
    text name
    text file_type
    bigint size_bytes
    text content_hash
    text revision
    text family_key
    bool is_latest_revision
    bool is_latest_modified
    bool is_latest_approved
    bool is_superseded
    uuid superseded_by FK
    text approval_status
    text project_number
    text document_number
    timestamptz modified_at
    timestamptz indexed_at
    text status
  }
  document_versions {
    uuid id PK
    uuid document_id FK
    int version_no
    text revision
    text content_hash
    text change_type
  }
  document_sources {
    uuid id PK
    text name
    text type
    jsonb config
    bool enabled
  }
```

หลักการออกแบบ
* UUID สำหรับ entity สำคัญ, เวลาเก็บเป็น `timestamptz` (UTC)
* `content_hash` (SHA-256) ใช้ตรวจไฟล์ซ้ำ/เปลี่ยนแปลง
* Versioning (`document_versions`) และ Permission (`document_permissions`, `access_policies`, `user_source_permissions`) แยกจาก metadata หลัก
* Latest Modified / Latest Revision / Latest Approved เก็บเป็น flag แยกกัน
* ไม่ใช้ Microsoft Access เป็นฐานข้อมูลหลัก (ไม่รองรับ multi-user concurrency และ vector search) — ใช้ Access ได้เฉพาะเป็น source ข้อมูลอ้างอิงในอนาคต
