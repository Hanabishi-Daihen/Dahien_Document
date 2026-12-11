# DocFinder Pro — Enterprise Document Search Platform (HTML Edition)

เปิด `index.html` ใน **Microsoft Edge / Google Chrome** ได้ทันที — ไม่ใช้ .exe, ไม่ใช้ Windows PowerShell, ไม่ต้องติดตั้ง runtime หรือ database, ไม่ใช้ Cloud, ใช้งานได้บน LAN ภายในโดยไม่ต้องต่ออินเทอร์เน็ต

## เริ่มใช้งาน
1. คัดลอกโฟลเดอร์นี้ทั้งโฟลเดอร์ → ดับเบิลคลิก `index.html`
2. สร้างบัญชี Administrator
3. Source Management → Add source → เลือกโฟลเดอร์ Local Server / `\\server\share` → ระบบ index อัตโนมัติ
4. ค้นหาได้จากชื่อไฟล์ เนื้อหา (PDF/Word/Excel/PowerPoint/TXT/CSV/DXF) เลขโครงการ เลขเอกสาร Revision — รองรับภาษาไทย

## Phase 1 ที่ส่งมอบ (ทดสอบแล้ว 75/75 checks)
Dashboard · Global Search (Exact / Full-text BM25 / Metadata / Freshness) · Advanced Filter · Preview · Revision tracking (Latest Modified / Latest Revision / Latest Approved / Superseded) · Compare · Notifications + Watchlist · Favorites · Saved Search · Audit Log · RBAC + Source/Folder permission · Admin Panel · Source Management · Indexing Monitor · System Health · Backup & Restore · SharePoint/OneDrive connector (ต้องตั้งค่า M365) · AI-ready (ปิดไว้)

## เอกสาร
| # | เอกสาร |
|---|---|
| 1 | [System Architecture](docs/01-system-architecture.md) — รวมข้อจำกัดที่ต้องตัดสินใจ |
| 2 | [ER Diagram](docs/02-er-diagram.md) |
| 3 | [SQL Schema](docs/03-database-schema.sql) |
| 4 | [API Specification](docs/04-api-specification.md) |
| 5 | [UI/UX](docs/05-ui-ux.md) |
| 6 | [Deployment Guide](docs/06-deployment-guide.md) |
| 7 | [User Manual](docs/07-user-manual.md) |
| 8 | [AI-ready Architecture](docs/08-ai-readiness.md) |
| 9 | [Test Cases](docs/09-test-cases.md) |
| 10 | [Maintenance Guide](docs/10-maintenance-guide.md) |

## โครงสร้าง
```
index.html            จุดเริ่มต้น
assets/css, vendor/   Bootstrap 5, Icons, pdf.js, MSAL, Tesseract OCR (offline)
js/core               config, util, logger/events/settings, IndexedDB
js/security           authentication, authorization, audit
js/services           notifications
js/connectors         local/network folder, snapshot, SharePoint/OneDrive
js/indexing           extractors, .doc/.xls (97–2003), OCR, TIFF, zip, metadata rules, indexer
js/search             Thai/English tokenizer, search engine
js/ai                 runtime adapters, orchestrator, RAG (optional)
js/api                internal REST API /api/v1
js/ui                 shell, components, pages
tests/                e2e test + sample generator (dev only)
```
