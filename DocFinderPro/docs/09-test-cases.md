# 09 — Test Cases

## Automated (tests/e2e.test.js — 75 checks, ผ่านทั้งหมด)
รันบนเครื่อง dev (ไม่ใช่เครื่องผู้ใช้): Node 18+, Playwright + Chromium, Python 3
```bash
node tests/e2e.test.js
```
สร้างเอกสารตัวอย่างด้วย `tests/make_samples.py` แล้วเปิด `index.html` จริงผ่าน `file://`

| ID | กลุ่ม | กรณีทดสอบ | ผลที่คาดหวัง |
|---|---|---|---|
| TC-01 | Setup | สร้าง admin ครั้งแรก | เข้าสู่ระบบได้ |
| TC-02 | Indexing | index 14 ไฟล์ (มี Thumbs.db, `~$` lock file) | 12 เอกสาร, exclusion ทำงาน, 0 error |
| TC-03 | Search | "control wiring" | ≥5 ผล, v2.1 อยู่เหนือ v2.0, < 3 วินาที |
| TC-04 | Search | วลี `"interlock circuit"` (อยู่ในเนื้อ PDF) | 1 ผล |
| TC-05 | Search | ภาษาไทย "ติดตั้ง" | พบเอกสารไทย |
| TC-06 | Search | เลขโครงการบางส่วน `0984`, filter project | ผลถูกต้อง |
| TC-07 | Extraction | ค้นเนื้อหา XLSX / DOCX / PPTX | พบ |
| TC-08 | Search | `docno:QA-2001`, `type:pdf`, `-diagram` | operator ถูกต้อง |
| TC-09 | Revision | v2.0/v2.1, Rev B (Approved)/Rev C (For Review) | Latest, Superseded, Latest Approved แยกถูก |
| TC-10 | Metadata | Author PDF, created date DOCX | ดึงจาก metadata |
| TC-11 | Notification | Calibration อายุ > 365 วัน | แจ้ง Document Expired |
| TC-12 | Preview | PDF, XLSX, Compare v2.0↔v2.1 | แสดงผล/มี diff |
| TC-13 | Rescan | เพิ่ม v2.2, แก้ docx, ลบ csv | new 1 / updated 1 / deleted 1 / unchanged 10 |
| TC-14 | Notification | New Revision, Superseded (Watch → high), Updated, Deleted | ครบ |
| TC-15 | Index | เนื้อหาใหม่ค้นได้ วลีเก่าค้นไม่เจอ, version history 2 รายการ, Recycle Bin | ถูกต้อง |
| TC-16 | Security | Policy deny role user บน `Projects/PP1020A` | ไม่เห็นใน search, เปิดตรง → 403 |
| TC-17 | Security | user เรียก `/admin/users`, viewer preview | 403 |
| TC-18 | Security | ผิดรหัส 5 ครั้ง | บัญชีล็อก |
| TC-19 | Security | เรียก API โดยไม่ login | 401, audit บันทึก |
| TC-20 | AI | AI เปิดแต่ runtime offline | `/ai/chat` 503, search ยังทำงาน |
| TC-21 | AI | citation `[S9]` ที่ไม่มีจริง | unverified |
| TC-22 | Backup | export / restore | ข้อมูลกลับมา + rebuild index + search ได้ |
| TC-23 | UI | ทุกหน้า 21 route render, preview modal, มือถือ 390px ไม่มี horizontal scroll | ผ่าน |
| TC-24 | Stability | ไม่มี uncaught error ใน console | ผ่าน |

## Manual test (บนเครื่องจริง Windows + Edge)
| ID | กรณี | ขั้นตอน |
|---|---|---|
| M-01 | UNC path | Add source → Network Shared Folder → พิมพ์ `\\server\share` ในหน้าต่างเลือกโฟลเดอร์ |
| M-02 | สิทธิ์ SMB | login Windows ด้วยผู้ใช้ที่ไม่มีสิทธิ์บางโฟลเดอร์ → โฟลเดอร์นั้นต้องถูกข้าม (แสดงใน job errors) |
| M-03 | Session ใหม่ | ปิด/เปิด Edge → source แสดง Needs access → Connect → Online |
| M-04 | Auto rescan | ตั้ง autoRescanMinutes = 5, แก้ไฟล์ → แจ้งเตือนภายใน 5 นาที (ขณะหน้าเปิดอยู่) |
| M-05 | Server offline | ถอดสาย/ปิด share → แจ้งเตือน Server Offline |
| M-06 | ปริมาณ | index ≥ 10,000 ไฟล์ → ตรวจเวลา search ใน System Health (target P95 ≤ 3s) |
| M-07 | SharePoint | หลังตั้ง App registration → sign-in, delta sync ครั้งที่ 2 เร็วขึ้น |
| M-08 | Thai filename | ไฟล์ชื่อภาษาไทยบน share จริง → ค้นด้วยชื่อไทยได้ |
| M-09 | Performance | 5–10 ผู้ใช้เปิดพร้อมกัน (แต่ละ browser) → share ไม่ช้าผิดปกติขณะ index |

> หมายเหตุ: Playwright อ่านไฟล์ชื่อภาษาไทยผ่าน directory upload ไม่ได้ (ข้อจำกัดของเครื่องมือทดสอบ ไม่ใช่ของแอป) จึงทดสอบชื่อไทยด้วย tokenizer โดยตรง + M-08

## 12. Company logo + document category classification (automated, `tests/e2e.test.js` §12)

| # | Case | Expected |
|---|------|----------|
| 12.1 | Header after login | Company logo image loads |
| 12.2 | Classify sample names (Schematic diagram, Control drawing, LCC internal wiring, External connection, Encloser outline, MDU sheet, BOM xlsx, PO Purchase Order) | Each maps to its category |
| 12.3 | File with no name hint in folder `3 Internal Wiring`, or with "internal wiring" repeated in its text | Internal Wiring |
| 12.4 | "Power supply notes.pdf", "CD-PP1009D-01.dwg" | Unclassified (no guessing; "po" ≠ "power") |
| 12.5 | Filters → Document Category → Enclosure | Only enclosure documents; counts shown; URL has `cat=enclosure` |
| 12.6 | Query `cat:enclosure` | Same results as the filter |

## 13. Editable roles & permissions (automated, §13)

| # | Case | Expected |
|---|------|----------|
| 13.1 | Open Roles & Permissions | Matrix shown, Administrator column locked |
| 13.2 | Tick Viewer → Preview, Save | Viewer gains `preview` immediately |
| 13.3 | Grant `*` to a role / edit Administrator | 400 |
| 13.4 | Create "QA Auditor" (search, audit.view), sign in as its user | Audit Log works, Settings 403, Admin Panel shows only Audit Log tab |
| 13.5 | Delete a role still assigned | 409 |
| 13.6 | Reload page | Role changes persist |
| 13.7 | "Team Lead" with users.manage creates an admin / resets admin password | 403 (no privilege escalation); creating a Viewer works |
| 13.8 | Reset Viewer | Back to `search` only |

## 14. Shared workspace on a NAS folder (automated, §14 — two browser profiles + a real folder)

| # | Case | Expected |
|---|------|----------|
| 14.1 | First PC connects an empty folder | Becomes indexing PC; writes manifest, config, docs, 1024 postings files |
| 14.2 | New PC opens app | Setup screen offers "Join the shared workspace" |
| 14.3 | Join + pull | Users available, login works without local setup |
| 14.4 | Same query on both PCs | Same total; snippets and preview text fetched on demand |
| 14.5 | Reader starts Sync / takeover while lock is fresh | 409 |
| 14.6 | Role edited on PC A | PC B sees it after pull |
| 14.7 | Change one document, publish | Generation +1; reader downloads only a few files and finds the new text |
| 14.8 | Reader previews a document | PC A sees the audit entry (`remote_client`) |
| 14.9 | Shared Workspace tab on reader | Shows "Reader" |

## 15. Index scope & source analysis (automated, §15)

| # | Case | Expected |
|---|------|----------|
| 15.1 | Analyze source | Counts by type/folder; no file opened (`arrayBuffer` not called) |
| 15.2 | Switch to "Never open files" | Estimate shows 0 files to read, live |
| 15.3 | Skip on a folder row | Folder added to skipped folders |
| 15.4 | Save "important only" + skip `References/IEC`, `*Salary*`; sync | Skipped docs removed silently; only category documents keep text; others found by name only; no file read |
| 15.5 | Invalid mode | 400 |
| 15.6 | Back to default scope; sync | Text and skipped folders indexed again |

## 16. Notification Center (automated, §16)
| # | Case | Expected |
|---|------|----------|
| 16.1 | No filter set | "Reset filters" hidden (previously a "Clear" button that did nothing) |
| 16.2 | Filter Type → Clear shown | Only matching notifications leave my list; others stay |
| 16.3 | × on one item | That item leaves my list |
| 16.4 | Clear all | My list empty; button disabled; other users unaffected |

## 17. Opening files on other PCs (automated, §17 — simulated share handles)
| # | Case | Expected |
|---|------|----------|
| 17.1 | No folder chosen on this PC | Preview shows "Allow this PC" help |
| 17.2 | Indexing PC connects | Folder name stored (`root_name`) for other PCs |
| 17.3 | Other PC picks share root / sub-folder | Indexed folder found automatically; preview works |
| 17.4 | Other PC picks an unrelated folder | Refused: wrong_folder with folder name to choose |
| 17.5 | Server requires sign-in | Preview, download and Source Management show sign-in steps + path to copy; Retry works after sign-in |
| 17.6 | File moved since sync | not_found message |
| 17.7 | Viewer role preview | Role limit explained |

## 18. Design Sheet category (automated, §18)
| # | Case | Expected |
|---|------|----------|
| 18.1 | Files under `B_FUNDAMENTAL DESIGN SHEET` (any depth), incl. "Cable_Schedule…" | Category = Design Sheet (folder rule beats name keywords) |
| 18.2 | Filter / facet / `cat:design_sheet` | Only those files; facet count correct |
| 18.3 | Saved categories from before this version | Design Sheet added on upgrade; deleting it in Settings sticks |

## 20. AI providers, LLM / Agent, central key, cloud policy (automated, §20)
Mock ของ OpenAI-compatible, Anthropic, Gemini และ Ollama (Playwright route) ตรวจรูปแบบ request/response จริงของแต่ละเจ้า
* Validation: cloud ต้อง https, host ตรงกับผู้ให้บริการ, ลบ Design Sheet ออกจาก block list ไม่ได้, local ต้องเป็น host ภายใน
* Key: ตอบกลับแบบ mask, GET ไม่มี key, ช่องว่าง = ใช้ key เดิม, backup ไม่มี key, audit, key ผิด → ข้อความ 401 ชัดเจน
* LLM และ Agent (search → read → ตอบพร้อม citation) ผ่านทั้ง 3 เจ้า cloud; Agent ปิดโดย admin → 403
* Design Sheet: ไม่มีชื่อ/เนื้อหาใน request ใด ๆ ที่ส่งไป cloud (LLM, Agent, Summarize 403), หน้าเอกสารแจ้งเหตุผล, กันด้วยชื่อโฟลเดอร์แม้ไม่มี category · local provider อ่านได้ตามปกติ
* UI: แท็บ AI Assistant (provider แบ่ง local/cloud, key hint, Design Sheet ล็อก), สวิตช์ LLM/Agent และขั้นตอน Agent ในแชท

## 21. Sync only PDF / Word / Excel / images + image preview (automated, §21)
* Default `indexing.scope.fileTypes` = pdf, word, excel, image (other types are not synced at all and are removed from the index at the next sync; files on the server are untouched)
* Text / PowerPoint / CAD disappear from the index after a sync; PDF, Word, Excel, images stay
* Preview: PNG, JPEG, and TIFF (CCITT Group 4 scan) converted in the page; Fit / 100% / rotate; size shown
* Scope window shows "File types to sync"; unknown types rejected (400)
* TIFF decoder also checked against Pillow output: uncompressed, PackBits, LZW (+predictor), Deflate, G3, G4; bilevel / grey / palette / RGB / RGBA; A0 scan 14000×9900 G4 decoded in ~1.7 s at 1/3 size

## 22. Legacy .doc / .xls readers and OCR of scanned files (automated, §22)
* Fixtures: .doc/.xls converted by LibreOffice from python-docx/openpyxl files (Thai text, table, header, formula, 2,500 long shared strings spanning CONTINUE records); scans drawn with a Thai font by Pillow (PNG, CCITT G4 TIFF, 2-page image-only PDF)
* .doc: text, Thai, table cells, title/author from SummaryInformation; preview shows extracted text
* .xls: every sheet, Thai, formula cached values, SST across CONTINUE; preview is a table per sheet
* OCR off: images indexed by name only; scanned PDF reports "no text layer — OCR off"; scan text not found
* OCR card: installed languages listed, Test engine starts the engine, saving keeps the other indexing settings
* OCR on: next sync re-reads images and scanned PDFs; English + Thai text in PNG, G4 TIFF and both PDF pages searchable; a picture without text adds no text; unchanged scans are not OCR'd again
* Cancel during a 40-page scanned PDF stops within seconds (before the fix it waited for every page, ~28 s); OCR works again afterwards
* Invalid OCR settings rejected (bad language code, out-of-range number, unknown key); missing language pack gives a clear error
* Reader robustness (scratch test): 800 truncated/corrupted .doc/.xls files end in a clear error, none hangs

