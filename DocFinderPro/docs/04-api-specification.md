# 04 — API Specification (`/api/v1`)

ใน HTML edition API ทำงานภายใน browser (`DF.api.request(method, path, body)`) โดยใช้ path แบบ REST เดียวกับ Backend ในอนาคต เมื่อมี server กลาง เพียงเปลี่ยน `DF.api.request` ให้เรียก `fetch('/api/v1' + path)` UI ไม่ต้องแก้

## ข้อกำหนดทุก endpoint
| ขั้น | รายละเอียด |
|---|---|
| Rate limit | 600 request/นาที/ผู้ใช้ → `429` |
| Authentication | ทุก route ยกเว้น `public` ต้องมี session (idle timeout 60 นาที) → `401` |
| Authorization | ตรวจ permission ของ role → `403` (บันทึก audit `access.denied`) |
| Validation | schema ต่อ route (type, required, max length, enum, uuid) → `400` |
| Document access | ทุก route ที่คืนเอกสาร/เนื้อหา ผ่าน `canAccess()` = source permission + path policy |
| Error format | `{ ok:false, status, error }` · สำเร็จ `{ ok:true, status:200, data, ms }` |
| Logging | error 500 → log error, 503/504 → warn, request > 3s → warn |

Permission: `search`, `preview`, `download`, `ai.use`, `sources.view`, `indexing.run`, `audit.view`, `health.view`, `*` (admin)

## Endpoints

| Method | Path | Permission | Body / Query | ผลลัพธ์ |
|---|---|---|---|---|
| GET | `/setup/status` | public | – | `{needsSetup}` |
| POST | `/setup/admin` | public (ครั้งแรกเท่านั้น) | `username, password, display_name` | user |
| POST | `/auth/login` | public | `username, password` | user (lockout 5 ครั้ง/10 นาที → `423`) |
| POST | `/auth/logout` | auth | – | true |
| GET | `/auth/me` | auth | – | user + permissions |
| POST | `/auth/password` | auth | `old_password, new_password` | true |
| GET | `/dashboard` | search | – | totals, byType, sources, jobs, recent |
| GET | `/search` | search | `q, filters(JSON), sort, page, pageSize, record` | `{total, items[], facets, terms, took_ms, mode}` |
| GET | `/search/suggest` | search | `q` | ≤8 ชื่อไฟล์/project/doc no. |
| GET / DELETE | `/search/history` | search | – | ประวัติของผู้ใช้ |
| GET / POST | `/saved-searches` | search | `name, q, filters, sort` | |
| DELETE | `/saved-searches/{id}` | search (เจ้าของ) | | |
| GET | `/documents/{id}` | search | | metadata + content preview + favorite |
| GET | `/documents/{id}/versions` | search | | `{versions[], family[]}` |
| GET | `/documents/{id}/preview` | preview | | `{kind: pdf|image|table|text|none, url?, text?, tables?}` |
| GET | `/documents/{id}/download` | download | | `{name, blob}` |
| POST | `/documents/compare` | preview | `a, b` (uuid) | metadata diff + line diff |
| PUT | `/documents/{id}/tags` | indexing.run | `tags[]` | |
| GET / POST | `/favorites` | search | `document_id, watch` | Favorites/Watchlist |
| DELETE | `/favorites/{id}` | search (เจ้าของ) | | |
| GET | `/notifications` | search | `type, priority, from, to, unread, limit` | `{unread, items[]}` (กรองตามสิทธิ์) |
| POST | `/notifications/{id}/read` | search | `read` | |
| POST | `/notifications/read-all` | search | | |
| GET | `/activity` | search | | audit ของผู้ใช้เอง |
| GET | `/admin/sources` · `/admin/connectors` | sources.view | | |
| POST / PUT / DELETE | `/admin/sources[/{id}]` | admin | name, type, location, enabled, allowed_roles, allowed_users, graph | |
| POST | `/admin/sources/{id}/connect` | indexing.run | `pick` | ต้องเรียกจาก user click |
| POST | `/admin/sources/{id}/snapshot` | indexing.run | `files` | Folder Snapshot |
| POST | `/admin/sources/{id}/sync` | indexing.run | | queue indexing |
| GET | `/admin/indexing/status` | sources.view | | jobs + stats |
| POST | `/admin/indexing/cancel` | indexing.run | | |
| POST | `/admin/indexing/rebuild` | admin | | rebuild full-text index |
| GET / POST / PUT | `/admin/users[/{id}]` | admin | | ป้องกันการไม่มี admin เหลือ |
| POST | `/admin/users/{id}/reset-password` | admin | `password` | |
| GET / POST / DELETE | `/admin/policies[/{id}]` | admin | `source_id, path_prefix, effect(deny|allow_only), roles[], users[]` | |
| GET / PUT / DELETE | `/admin/settings[/{section}]` | admin | `value` | ตรวจ key/regex/URL ภายใน |
| GET | `/admin/audit` | audit.view | `action, user, from, to, limit` | |
| GET | `/admin/health` | health.view | | features, storage, services, errors |
| GET | `/admin/backup` · POST `/admin/restore` | admin | `backup` | |
| GET | `/ai/status` | auth | | status, provider, cloud, default_mode, allow_agent, cloud_blocked_categories (ไม่มี key) |
| POST | `/ai/health-check` | health.view | | |
| POST | `/admin/ocr/test` | settings.manage | | เริ่ม OCR engine ตามภาษาที่ตั้งไว้ → `{ok, ms, languages}`; 409 ถ้าปิด OCR, 503 ถ้า engine/ภาษาไม่พร้อม |
| POST | `/ai/chat` | ai.use | `message, conversation_id?, document_ids?, mode? (llm\|agent)` | answer + citations (verified flag), `mode`, `steps` (Agent), `blocked` (จำนวนเอกสารที่นโยบาย cloud กันไว้) · Agent ปิดโดย admin → 403 |
| POST | `/ai/summarize` | ai.use | `document_id` | 403 ถ้าเอกสารถูกนโยบาย cloud กัน (เช่น Design Sheet) |
| GET | `/ai/conversations[/{id}]` | ai.use (เจ้าของเท่านั้น) | | |

### ตัวอย่าง `filters`
```json
{ "types": ["pdf"], "projects": ["PP0984B"], "revision_status": "latest_approved",
  "date_modified": {"from": "2025-12-01", "to": ""}, "approval": ["Approved"],
  "departments": ["Engineering"], "sources": ["<uuid>"], "owner": "somchai",
  "size_min": 10, "size_max": 5000, "expired": false, "include_deleted": false }
```
`sort`: `relevance | modified_desc | modified_asc | created_desc | indexed_desc | revision_desc | name | size_desc`

### Query syntax
`"exact phrase"`, `-exclude`, `project:` `type:` `ext:` `rev:` `dept:` `owner:` `docno:` `source:`

## Roles & permissions

| Method | Path | Permission | Body / notes |
|---|---|---|---|
| GET | /api/v1/admin/roles | users.manage | → `{ roles:[{key,label,permissions,builtin,locked,modified,users}], permissions:[catalogue] }` |
| POST | /api/v1/admin/roles | * | `{ label, description?, permissions[] }` → new role (key derived from label) |
| PUT | /api/v1/admin/roles/{key} | * | `{ label, description?, permissions[] }`; `admin` is locked (400); `*` cannot be granted (400) |
| POST | /api/v1/admin/roles/{key}/reset | * | Built-in roles only |
| DELETE | /api/v1/admin/roles/{key} | * | Custom roles only; 409 if assigned to users |

Admin endpoints now use granular permissions: `sources.manage`, `indexing.rebuild`, `users.manage`, `policies.manage`, `settings.manage`, `backup.manage` (restore stays `*`).

## Shared workspace

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | /api/v1/shared/status | authenticated | mode (publisher/reader), generation, lock, busy, error |
| POST | /api/v1/shared/connect | settings.manage | Opens folder picker; empty folder → this PC becomes publisher |
| POST | /api/v1/shared/reconnect | authenticated | Re-grant browser permission to the stored folder |
| POST | /api/v1/shared/pull | authenticated | Download changed files → `{ changed, files }` |
| POST | /api/v1/shared/publish | indexing.run | `{ full? }` publisher only |
| POST | /api/v1/shared/takeover | indexing.run | 409 while the current lock is fresh |
| POST | /api/v1/shared/disconnect | settings.manage | Local index is kept |

On reader PCs `POST /admin/sources/{id}/sync` returns 409.

### NAS folder layout
`manifest.json` (written last) · `lock.json` (lease + heartbeat) · `config.json` (users, sources, policies, departments, settings, roles — each with a generation counter) · `data/docs/*.json` (2000 docs per file) · `data/content/*.json` (100 per file, lazy) · `data/postings/*.json` (1024 hash buckets) · `data/notifications.json` · `audit/<client>.json`

## Index scope & analysis

| Method | Path | Permission | Notes |
|---|---|---|---|
| PUT | /api/v1/admin/sources/{id}/scope | sources.manage | `{ scope:{ content:'all'\|'important'\|'none', contentTypes[], skipFolders[], skipExtensions[] } }` or `{ inherit:true }` |
| POST | /api/v1/admin/sources/{id}/analyze | sources.manage | Listing-only pass → `{ files, bytes, types[], exts[], folders[], categories[], plan:{content,meta,skip} }` (stored as `source.analysis`) |
| POST | /api/v1/admin/sources/{id}/scope/estimate | sources.manage | `{ scope }` → plan from the last analysis in this session (null if none) |
| POST | /api/v1/admin/scope/analyze/cancel | sources.manage | Stop a running analysis |
| GET | /api/v1/admin/scope/analyze/status | sources.view | Progress of a running analysis |

`GET /admin/sources` adds `scope_effective`, `scope_inherited`. Documents carry `index_level` (`content` / `meta`). Indexing job stats add `meta`, `skipped`, `removed_by_scope`.

## Notifications — clear
| Method | Path | Permission | Notes |
|---|---|---|---|
| POST | /api/v1/notifications/clear | search | Same filters as GET (`type, priority, from, to, unread`); removes matches from the current user's list (`cleared_by`) → `{ cleared }` |
| POST | /api/v1/notifications/{id}/clear | search | One notification |

`GET /notifications` now also returns `total` (count matching the filters).
