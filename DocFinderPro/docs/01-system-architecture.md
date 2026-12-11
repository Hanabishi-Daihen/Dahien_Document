# 01 — Final System Architecture (Phase 1: HTML Edition)

## 1. การเปลี่ยนจาก .exe เป็น .html

| เดิม | ใหม่ (Phase 1) |
|---|---|
| โปรแกรม .exe ติดตั้งบนเครื่อง | ไฟล์ `index.html` + โฟลเดอร์ `assets/` และ `js/` เปิดใน Microsoft Edge / Google Chrome |
| ต้องติดตั้ง Runtime | **ไม่ต้องติดตั้งอะไรเพิ่ม**: ไม่มี .exe, ไม่ใช้ Windows PowerShell, ไม่มี Database Server, ไม่ใช้ Cloud |
| — | ไลบรารีทั้งหมดอยู่ในโฟลเดอร์ (Bootstrap 5, Bootstrap Icons, pdf.js, MSAL, Tesseract OCR) จึงใช้งานได้โดยไม่ต้องต่ออินเทอร์เน็ต |

## 2. ภาพรวม (Centralized Modular Monolith ภายใน Browser)

```mermaid
flowchart LR
  subgraph Browser["Edge / Chrome (เครื่องผู้ใช้)"]
    UI["Frontend (Bootstrap 5)\njs/ui/*"] -->|DF.api เท่านั้น| API["Internal REST API /api/v1\njs/api/*"]
    API --> AUTH["Authentication\nAuthorization (RBAC, Source, Path policy)\nAudit"]
    API --> SE["Search Engine\nBM25 + Exact + Metadata + Freshness"]
    API --> NS["Notification Service"]
    API --> IDX["Indexing Service"]
    API --> AIO["AI Orchestrator (Optional)\nQueue · Timeout · Health"]
    IDX --> EXT["Extractors\nPDF · DOCX · XLSX · PPTX · TXT/CSV · DXF"]
    IDX --> CON["Connector Registry"]
    SE --> DB[("IndexedDB\nMetadata · Content · Postings")]
    IDX --> DB
    NS --> DB
    AUTH --> DB
    AIO --> RAG["RAG Engine\nPermission filter → Re-rank → Citation validation"]
  end
  CON -->|File System Access API\nสิทธิ์ Windows ของผู้ใช้| FS["Local Server / Network Share (SMB/UNC)"]
  CON -->|Microsoft Graph (delegated)| M365["SharePoint / OneDrive"]
  AIO -.->|HTTP (LAN) เมื่อเปิดใช้| LLM["Local LLM Runtime\nOllama / llama.cpp บน Master PC"]
```

### Module ↔ ไฟล์

| # | Module | ไฟล์ |
|---|---|---|
| 1 | Frontend | `js/ui/ui.js`, `js/ui/shell.js`, `js/ui/pages/*.js`, `assets/css/app.css` |
| 2 | Backend API | `js/api/core.js` (router, validation, auth, error handling, logging), `routes-documents.js`, `routes-admin.js` |
| 3 | Authentication | `js/security/auth.js` (PBKDF2-SHA256 210k รอบ, lockout, session idle timeout) |
| 4 | Authorization | `js/security/auth.js` → `DF.authz` (RBAC, source-level, path-level inheritance) |
| 5 | Document Connector | `js/connectors/registry.js`, `local-folder.js`, `graph.js` |
| 6 | Document Indexing | `js/indexing/indexer.js`, `extractors.js`, `zip.js`, `metadata.js` |
| 7 | Search Engine | `js/search/tokenizer.js` (ไทย+อังกฤษ), `engine.js` |
| 8 | Metadata Database | `js/core/db.js` (IndexedDB) ↔ `docs/03-database-schema.sql` |
| 9 | Notification Service | `js/services/notifications.js` |
| 10 | Audit Service | `DF.audit` ใน `js/security/auth.js` |
| 11 | AI Orchestrator (Future) | `js/ai/orchestrator.js` |
| 12 | Local LLM Runtime (Future) | `js/ai/runtime.js` (adapter Ollama / llama.cpp-OpenAI-compatible) |
| 13 | Embedding Service (Future) | hook `DF.search.semanticHook` + ตาราง `embeddings` |
| 14 | RAG Engine (Future) | `js/ai/rag.js` |
| 15 | AI Agent Tools (Future) | spec ใน `docs/08-ai-readiness.md` (read-only) |

กฎสำคัญที่บังคับในโค้ด
* UI เรียกได้เฉพาะ `DF.api.*` — ไม่เข้าถึง IndexedDB, Connector หรือ LLM โดยตรง
* ทุก route ผ่าน: rate limit → authentication → permission → validation → handler → error handling → log/audit
* AI เป็น optional: ถ้า AI ปิด/offline จะตอบ 503 ทันที ส่วน Search ทำงานต่อได้ (มี test ยืนยัน)

## 3. Data flow ของการ Index (Index Update Strategy)

1. Connector ส่งรายการไฟล์ในรูปแบบ **Standard Document Metadata** เดียวกันทุก source
2. ถ้า `size` + `modified time` ไม่เปลี่ยน → ข้าม (ไม่อ่านไฟล์)
3. อ่านไฟล์ → SHA-256 → ถ้า hash เท่าเดิม → อัปเดตเวลาอย่างเดียว
4. ถ้าเปลี่ยน → Extract → Enrich (revision, family, project, document no., department, approval, expiry) → Chunk → Full-text postings → บันทึก `document_versions`
5. ไฟล์ที่หายไป → `status = deleted` (Recycle Bin) — **ไม่ลบไฟล์ต้นฉบับใด ๆ ทั้งสิ้น**
6. คำนวณ Revision family ใหม่: Latest Modified / Latest Revision / Latest Approved / Superseded แยกกัน
7. สร้าง Notification (new, updated, new revision, superseded, deleted, expired, indexing failed)

## 4. ข้อจำกัดที่ต้องทราบ (ต้องตัดสินใจก่อน Production)

| ประเด็น | ผลกระทบ | ทางเลือก |
|---|---|---|
| ไม่มี Server กลาง — Index อยู่ใน IndexedDB ของ browser แต่ละเครื่อง | ผู้ใช้ 5–10 คนแต่ละคน index เอง หรือใช้เครื่องกลางร่วมกัน (login คนละ account) | **A.** แต่ละคน index เฉพาะ source ที่ตัวเองใช้ (ง่ายสุด, ปลอดภัยเพราะใช้สิทธิ์ Windows ของตัวเอง) **B.** Phase 2: เพิ่ม Backend กลางบน Master PC (Node.js/Python + PostgreSQL ตาม `03-database-schema.sql`) — API path เดิม `/api/v1` เปลี่ยนแค่ `DF.api.request` เป็น `fetch()` |
| Authentication อยู่ฝั่ง client | Login/RBAC เป็นการควบคุมภายในแอป ไม่ใช่ขอบเขตความปลอดภัยแบบ server | ขอบเขตจริงของ "เนื้อหาไฟล์" = สิทธิ์ Windows/SMB/M365 ของผู้ใช้ (browser อ่านได้เฉพาะไฟล์ที่ผู้ใช้มีสิทธิ์) ถ้าต้องการ AD/SSO ต้องใช้ Backend (Phase 2) |
| Browser เรียก LLM ได้โดยตรงเมื่อเปิด AI | ขัดกับข้อกำหนด "Browser ห้ามเชื่อม LLM Runtime โดยตรง" | ใน HTML edition ผ่าน `AI Orchestrator` เท่านั้น และปิดไว้เป็นค่าเริ่มต้น — **แนะนำ**: เปิด AI ใน Phase 3 พร้อม Backend gateway บน Master PC |
| เปิดจาก `file://` | SharePoint/OneDrive sign-in (MSAL) ใช้ไม่ได้ | Host โฟลเดอร์บน web server ภายใน (เช่น IIS ที่เป็น Windows feature) — ดู `06-deployment-guide.md` |
| Web Worker จากไฟล์ใช้ไม่ได้จาก `file://` | Indexing ทำงานบน main thread (yield เป็นช่วง ๆ); OCR ใช้ Worker ที่สร้างจาก Blob (CSP `worker-src blob:`, `'wasm-unsafe-eval'`) | เมื่อ host บน http ย้าย extractor อื่นไป Worker ได้ |
| OCR / CAD metadata | ✅ OCR (Tesseract ไทย+อังกฤษ, offline) อ่านรูปภาพ/TIFF/PDF สแกนบนเครื่อง Indexing; DWG ยัง index เฉพาะ metadata (DXF อ่านข้อความได้) | ปรับที่ Admin → Settings → OCR |
| วันที่สร้างไฟล์ local | Browser อ่าน created date ของไฟล์ไม่ได้ | ใช้ค่าจาก metadata Office/PDF, หรือ Graph (SharePoint) |

## 4.1 Shared Workspace (หลายเครื่องใช้ index เดียวกัน)
```
[Indexing PC] --อ่าน--> \\file servers
      |  publish (เฉพาะส่วนที่เปลี่ยน, manifest เขียนท้ายสุด)
      v
 \\NAS\DocFinderData  (ไฟล์ JSON: manifest, lock, config, docs, content, postings, audit)
      ^  pull ทุก 120 วินาที (เฉพาะไฟล์ที่ generation เปลี่ยน)
[Reader PCs] -> IndexedDB ในเครื่อง -> ค้นหาในเครื่อง
```
* ไม่มี server process — NAS เก็บไฟล์อย่างเดียว; เครื่อง Indexing ไม่ต้องเปิดตลอด
* Lease lock + heartbeat กันเครื่อง Indexing ซ้อนกัน; config แยกเป็นส่วน (last writer wins ต่อส่วน)
* โค้ด: `js/shared/workspace.js` (`DF.shared`)

## 5. Hardware
ไม่สมมติ hardware เพิ่ม Phase 1 ใช้ CPU/RAM ของ browser เท่านั้น ส่วน AI (Phase 3) ออกแบบให้รันบน Master PC (i7, RAM 16GB, RTX 5060 Ti 16GB) ผ่าน queue ทีละ 1 request และ timeout — รายละเอียดใน `08-ai-readiness.md`
