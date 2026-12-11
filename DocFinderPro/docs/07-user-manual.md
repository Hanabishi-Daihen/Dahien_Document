# 07 — User Manual (คู่มือผู้ใช้)

## เข้าสู่ระบบ
เปิด `index.html` ใน Edge/Chrome → ใส่ Username/Password ที่ผู้ดูแลให้ (ผิด 5 ครั้งบัญชีถูกล็อก 10 นาที, ไม่ใช้งาน 60 นาทีระบบออกจากระบบอัตโนมัติ)

## หน้า Home (Dashboard)
* สถานะแหล่งข้อมูล (Online / Needs access / Offline)
* ตัวเลข: เอกสารทั้งหมด, ใหม่ 7 วัน, แก้ไข 7 วัน, Latest Revision, รอ Review, หมดอายุ — คลิกเพื่อดูรายการ
* เอกสารแก้ไขล่าสุด, การแจ้งเตือนล่าสุด, AI Assistant (เมื่อเปิดใช้)

## การค้นหา
พิมพ์ในช่องค้นหาด้านบน (กด `/` เพื่อไปที่ช่องค้นหา) ระบบค้นจาก **ชื่อไฟล์, โฟลเดอร์, เลขโครงการ, เลขเอกสาร และเนื้อหาในไฟล์** (PDF, Word, Excel, PowerPoint, TXT/CSV, DXF) รองรับภาษาไทย

| พิมพ์ | ความหมาย |
|---|---|
| `control wiring` | ต้องมีทุกคำ (ถ้าไม่พบจะแสดงผลที่มีคำใดคำหนึ่ง) |
| `"interlock circuit"` | ตรงทั้งวลี |
| `PP0984B` หรือ `0984` | เลขโครงการเต็ม/บางส่วน |
| `project:PP0984B type:pdf rev:2.1 docno:EL-1001 dept:engineering owner:somchai` | กรองด้วยฟิลด์ |
| `-draft` | ไม่เอาคำนี้ |

**Filters (ซ้าย)**: วันที่แก้ไข/สร้าง/Index, Revision (*Latest Revision only*, *Latest Approved Revision*, *Superseded only*, revision ที่ระบุ), สถานะเอกสาร, โครงการ, แผนก, แหล่งข้อมูล, เจ้าของ, ขนาดไฟล์, หมดอายุ
**Sort**: Relevance, Latest Modified, Latest Revision, Recently Indexed, Date Created, Name, Size
**Save**: บันทึกการค้นหา (ดูที่ Saved Searches)

### ความหมายป้าย
* **Latest** = revision สูงสุดในกลุ่มเอกสารเดียวกัน · **Latest Approved** = revision สูงสุดที่ Approved · **Superseded** = มี revision ใหม่กว่า · **Expired** = เกินอายุตามกฎ · **Deleted** = ถูกลบ/ย้ายจากต้นทาง

## เอกสาร
คลิกชื่อไฟล์ → แท็บ
* **Overview** — metadata ทั้งหมด, สถานะ revision
* **Preview** — PDF/รูปแสดงตรง, Excel/CSV เป็นตาราง, Word/PowerPoint เป็นข้อความ
* **Revision History** — ไฟล์ทุก revision ในกลุ่มเดียวกัน → เลือก 2 รายการแล้ว **Compare selected** เพื่อดูความแตกต่าง; ประวัติการเปลี่ยนแปลงของไฟล์ (hash)
* **Extracted Text**, **AI Summary** (เมื่อเปิด AI)
* ปุ่ม Download, Favorite ☆, **Watch** (ติดตามการเปลี่ยนแปลง), Copy path

## Notifications
ไอคอนกระดิ่ง/เมนู Notifications — กรองตามประเภท, ความสำคัญ, วันที่, ยังไม่อ่าน; Mark read/unread, Mark all as read เอกสารที่ Watch จะได้รับการแจ้งเตือนระดับ high

## เมนูอื่น
Favorites & Watchlist · Saved Searches (และประวัติการค้นหา) · Recent Activity · Recycle Bin (ไฟล์ที่หายจากต้นทาง — DocFinder ไม่ลบไฟล์ต้นฉบับ) · User Profile (เปลี่ยนรหัสผ่าน)

## ผู้ดูแลระบบ
* **Source Management** — เพิ่มแหล่งข้อมูล, Connect (ต้องกดทุกครั้งที่เปิด browser ใหม่ ถ้าสถานะ Needs access), Sync now, Access (role/user), Enable/Disable, ลบ source (ไม่กระทบไฟล์)
* **Indexing Monitor** — งานที่กำลังทำ, ประวัติ, error, Cancel, Rebuild index
* **System Health** — ความสามารถของ browser, พื้นที่จัดเก็บ, เวลา search, สถานะ AI/source, error ล่าสุด
* **Admin Panel** — Users & Roles, Access Policies (ซ่อนโฟลเดอร์ตาม role), Settings (กฎ metadata ฯลฯ), AI Assistant (เลือกผู้ให้บริการ AI ในเครื่องหรือ cloud + API key, โหมด LLM/Agent, นโยบายไม่ส่ง Design Sheet ขึ้น cloud), Audit Log (export CSV), Backup & Recovery

## AI Assistant (Phase 3)
ถามเป็นภาษาไทย/อังกฤษ คำตอบอ้างอิง [S1], [S2] พร้อมชื่อไฟล์ revision และหน้า — ถ้าไม่มีหลักฐานจะตอบว่า "ไม่พบข้อมูลสนับสนุน" AI อ่านอย่างเดียว ไม่แก้ไข/ลบไฟล์

## Document Category (การจำแนกประเภทเอกสารอัตโนมัติ)

ระบบจัดเอกสารแต่ละไฟล์เข้าหมวดโดยอัตโนมัติ: **Schematic Control, Enclosure, Internal Wiring, External Wiring, MDU, Bill of Material (BOM), Order** (ไฟล์ที่ไม่มีหลักฐานพอจะอยู่ใน *Unclassified* — ระบบจะไม่เดา)

- **การให้คะแนน:** ระบบให้คะแนนจากคำสำคัญใน **ชื่อไฟล์ (x3)**, **ชื่อโฟลเดอร์ (x2)**, **Title ของเอกสาร (x2)** และ **ข้อความในไฟล์ (x1; คำที่ซ้ำหลายครั้ง เช่นใน title block ของแบบ นับได้ถึง x2)**
- **วิธีใช้ในหน้า Search:**
  - ใช้กลุ่ม **Document Category** ในแผง Filters
  - หรือพิมพ์ `cat:bom`, `cat:internal_wiring`, `cat:enclosure` ในช่องค้นหา
  - ค้นหาด้วยชื่อหมวด เช่น "internal wiring" ก็ได้เช่นกัน
- **ดูเหตุผลการจำแนก:** หน้า Document → Overview แสดงหมวด ระดับความมั่นใจ และคำที่ทำให้ระบบจัดหมวดนั้น หรือนำเมาส์ไปชี้ที่ป้ายหมวดในผลค้นหา
- **ปรับกฎ (Admin):**
  - ไปที่ Admin Panel → Settings → **Classification** แล้วเพิ่มหรือแก้คำสำคัญได้ เช่น ชื่อเต็มของ MDU ที่ใช้ในบริษัท หรือรหัสนำหน้าไฟล์
  - `"term^0.5"` = ลดน้ำหนักคำนั้น
  - เมื่อกด Save ระบบจะจัดหมวดเอกสารทั้งหมดใหม่ทันที โดยไม่ต้อง Sync

## Company logo

ตั้งค่าที่ Admin Panel → Settings → **Branding** (`logoUrl` = path ของรูปภายในโฟลเดอร์แอป เช่น `assets/img/daihen-logo.webp`)

## Roles & Permissions (Admin Panel → Roles & Permissions)

Administrator กำหนดสิทธิ์ของแต่ละ Role ได้เองผ่านตาราง (ติ๊ก/เอาออก แล้วกด **Save changes**) มีผลทันทีกับผู้ใช้ทุกคนใน Role นั้น

- **New role / Duplicate (⧉):** สร้าง Role ใหม่ หรือคัดลอกจาก Role เดิม
- **Rename (✎):** เปลี่ยนชื่อ Role
- **Reset (↺):** คืนค่า Role มาตรฐานเป็นค่าเริ่มต้น
- **Delete (🗑):** ลบ Role ที่สร้างเอง (ลบได้เมื่อไม่มีผู้ใช้อยู่ใน Role นั้น)

| สิทธิ์ | ความหมาย |
|---|---|
| search / preview / download / ai.use | ค้นหา, ดูตัวอย่าง, ดาวน์โหลด, ใช้ AI |
| sources.view / sources.manage | ดู / จัดการแหล่งข้อมูล |
| indexing.run / indexing.rebuild | สั่ง Sync / Rebuild ดัชนี |
| health.view / audit.view | ดู System Health / Audit Log |
| users.manage | จัดการผู้ใช้ (กำหนดได้เฉพาะ Role ที่สิทธิ์ไม่เกินตัวเอง) |
| policies.manage / settings.manage / backup.manage | จัดการ Access Policies / Settings / ส่งออก Backup |

**ข้อจำกัดเพื่อความปลอดภัย:**
- Role **Administrator** ถูกล็อกไว้ให้มีสิทธิ์ทั้งหมดเสมอ และไม่มี Role อื่นได้สิทธิ์ทั้งหมด (`*`)
- เฉพาะ Administrator เท่านั้นที่แก้ไข Role และ Restore backup ได้
- ผู้ที่มีสิทธิ์ `users.manage` ไม่สามารถเพิ่มสิทธิ์ให้ตัวเอง หรือแก้ไขบัญชีที่มีสิทธิ์สูงกว่าตัวเองได้
- ทุกการเปลี่ยนแปลงถูกบันทึกใน Audit Log (`role.create`, `role.update`, `role.reset`, `role.delete`)

## Shared Workspace (Admin Panel → Shared Workspace)

ใช้ index ชุดเดียวกันทุกเครื่องผ่านโฟลเดอร์บน NAS (ดูขั้นตอนติดตั้งใน `06-deployment-guide.md` วิธี C)

| ปุ่ม | ใช้เมื่อ |
|---|---|
| Connect shared folder | ครั้งแรกบนเครื่อง Indexing (โฟลเดอร์ว่าง) หรือเชื่อมเครื่องอื่นเข้ากับโฟลเดอร์ที่มีข้อมูลแล้ว |
| Check for updates now | Reader: ดึงการเปลี่ยนแปลงล่าสุดทันที (ปกติทำอัตโนมัติทุก 120 วินาที) |
| Publish now / Republish everything | Indexing PC: ส่งการเปลี่ยนแปลงขึ้น NAS ทันที / เขียนใหม่ทั้งหมด |
| Make this PC the indexing PC | ย้ายหน้าที่ Index มาเครื่องนี้ (ทำได้เมื่อเครื่องเดิมไม่ได้ทำงานเกิน 10 นาที) |
| Reconnect shared index (แถบล่าง) | Browser ขอยืนยันสิทธิ์เข้าโฟลเดอร์ NAS อีกครั้งหลังเปิดใหม่ |

* บนเครื่อง Reader ปุ่ม Sync / Rebuild จะไม่แสดง — การ Index ทำบนเครื่อง Indexing เท่านั้น
* ถ้า Preview แสดง "Allow this PC to open files from …" ให้กดปุ่มนั้นหนึ่งครั้งเพื่อให้เครื่องนี้เปิดไฟล์ต้นฉบับได้
* Audit Log ของทุกเครื่องถูกรวมไว้ (รายการจากเครื่องอื่นแสดงชื่อเครื่องต้นทาง)

## Index scope & Source analysis (Source Management → Scope & analysis)

ใช้ลดเวลาการ Index สำหรับ Share ขนาดใหญ่ โดยให้ระบบ "เปิดอ่าน" เฉพาะไฟล์สำคัญ

**1. Analyze this source** — ไล่รายชื่อไฟล์ทั้งหมดโดย **ไม่เปิดไฟล์ใดเลย** แล้วสรุป:
* จำนวนไฟล์/ขนาด แยกตามประเภท (PDF, Excel, รูปภาพ, CAD …) และนามสกุล
* โฟลเดอร์ที่ใหญ่ที่สุด (กด **Skip** เพื่อไม่ Index โฟลเดอร์นั้น)
* จำนวนเอกสารสำคัญที่จำแนกได้จากชื่อไฟล์/โฟลเดอร์ (Schematic, BOM, Order …)
* ผลของ Scope: กี่ไฟล์จะถูกอ่านเนื้อหา / เก็บแค่ชื่อ / ไม่ Index — อัปเดตทันทีเมื่อเปลี่ยนตัวเลือก

**2. Scope** (ต่อ Source หรือใช้ค่าเริ่มต้นจาก Settings → indexing.scope)

| ตัวเลือก | ผล |
|---|---|
| Important documents only (แนะนำ) | เปิดอ่านเฉพาะไฟล์ที่ชื่อ/โฟลเดอร์ตรงกับหมวดเอกสาร (ตั้งคีย์เวิร์ดได้ที่ Settings → classification); ไฟล์อื่นค้นหาได้จากชื่อ/โฟลเดอร์/โปรเจกต์ |
| All readable files | เปิดอ่านทุก PDF/Excel/Word (ช้าที่สุด) |
| Never open files | ไม่เปิดไฟล์เลย ค้นจากชื่อเท่านั้น (เร็วที่สุด) |
| File types whose text may be read | เลือกประเภทไฟล์ที่อนุญาตให้อ่านเนื้อหา |
| Folders not indexed at all | ชื่อโฟลเดอร์ (เช่น `Backup`, `*Old*`) หรือ path จากรากของ Source (เช่น `2015/Archive`) |
| File types not indexed at all | นามสกุล เช่น `bak, zip` |

* DWG ไม่ถูกเปิดอ่าน (ค้นจากชื่อ/วันที่/ขนาด) · .doc/.xls รุ่นเก่า (97–2003) อ่านเนื้อหาได้ · รูปภาพและ PDF สแกนอ่านด้วย OCR (ดูหัวข้อ OCR ด้านล่าง)
* มีผลตั้งแต่ Sync ครั้งถัดไป: ไฟล์ที่เปลี่ยนระดับจะถูกประมวลผลใหม่ (ลดเป็น "ชื่อเท่านั้น" ไม่ต้องอ่านไฟล์), ไฟล์ในโฟลเดอร์ที่ Skip จะถูกเอาออกจาก Index (ไม่แตะไฟล์บน Server และไม่เข้า Recycle Bin)

## Notification Center
* **Reset filters** — แสดงเมื่อมีการเลือกตัวกรอง (Type / Priority / วันที่ / Unread only) กดเพื่อล้างตัวกรอง
* **Clear all / Clear shown** — ลบการแจ้งเตือนที่แสดงอยู่ออกจากรายการ **ของตัวเอง** (ผู้ใช้อื่นยังเห็นของตนตามปกติ; เอกสารไม่ถูกแตะ) — ถ้ามีตัวกรอง จะลบเฉพาะรายการที่ตรงตัวกรอง
* **×** ท้ายแต่ละรายการ — ลบรายการนั้นออกจากรายการของตัวเอง

## เปิด / Preview / Download ไฟล์ไม่ได้บนเครื่องอื่น
ระบบจะแสดงสาเหตุและวิธีแก้ในหน้า Preview / Download (และใน Source Management):

| ข้อความ | สาเหตุ | วิธีแก้ |
|---|---|---|
| This PC is not allowed to open files … | เครื่องนี้ยังไม่ได้เลือกโฟลเดอร์ | กด **Allow this PC to open files** แล้วเลือกโฟลเดอร์ (เลือกที่ Share ระดับบนก็ได้ ระบบหาโฟลเดอร์ที่ถูกต้องให้เอง) |
| The file server needs your Windows sign-in | Server (เช่น `\\192.168.0.26`) ต้องใส่ User/Password และ Windows ยังไม่ได้ลงชื่อเข้า | กด Win+R → วาง path (ปุ่ม Copy) → ใส่ User/Password → ติ๊ก **Remember my credentials** → กลับมากด **Retry** |
| Wrong folder selected on this PC | เลือกโฟลเดอร์ที่ไม่มีไฟล์ของ Source นี้ | **Choose the folder again** — เลือกโฟลเดอร์ชื่อเดียวกับเครื่อง Indexing (แสดงไว้ที่ Source Management → Folder indexed) หรือ Share ที่อยู่เหนือขึ้นไป |
| File not found at the source | ไฟล์ถูกย้าย/เปลี่ยนชื่อ/ลบหลัง Sync ล่าสุด | Sync ครั้งถัดไปจะอัปเดต index |
| Your role … is not allowed to preview | Role (เช่น Viewer) ไม่มีสิทธิ์ preview | Admin เปลี่ยน Role เป็น User หรือติ๊ก preview ใน Roles & Permissions |

## หมวด Design Sheet
* ไฟล์ทุกไฟล์ที่อยู่ในโฟลเดอร์ **B_FUNDAMENTAL DESIGN SHEET** (ทุกระดับย่อยลงไป) ถูกจัดเป็น **Design Sheet** เสมอ — แม้ชื่อไฟล์จะมีคำของหมวดอื่น เช่น "Cable Schedule"
* กรองได้ที่ Search → Document Category → Design Sheet หรือพิมพ์ `cat:design_sheet`
* เปลี่ยน/เพิ่มชื่อโฟลเดอร์ได้ที่ Admin → Settings → classification → หมวด `design_sheet` → `folders` (ไม่สนตัวพิมพ์เล็ก/ใหญ่, `_` เท่ากับช่องว่าง, ใช้ `*` ได้) — หมวดอื่นก็ใช้ `folders` แบบเดียวกันได้
* เมื่อใช้ Index scope แบบ *Important documents only* ไฟล์ในโฟลเดอร์นี้นับเป็นเอกสารสำคัญและถูกอ่านเนื้อหา

### ชนิดไฟล์ที่ sync และการดูรูปภาพ
* ค่าเริ่มต้น sync เฉพาะ **PDF, Word, Excel, รูปภาพ** — ชนิดอื่น (DWG, PowerPoint, text ฯลฯ) ไม่ถูกดึงเข้า index เลย (ไฟล์บน server ไม่ถูกแตะ) เปลี่ยนได้ที่ Source Management → Scope & analysis → "File types to sync" หรือ Admin → Settings → indexing.scope.fileTypes
* Preview รูปภาพ: PNG, JPG, GIF, BMP, WebP และ **TIFF** (รวมไฟล์สแกนขาวดำ CCITT G4) — ปุ่ม Fit / 100% / หมุน 90° · TIFF ขนาดใหญ่มากแสดงแบบย่อ (ดาวน์โหลดเพื่อดูความละเอียดเต็ม) · TIFF ที่บีบอัดแบบ JPEG ยังพรีวิวไม่ได้ ให้ดาวน์โหลด

### Word / Excel รุ่นเก่า (.doc / .xls, Office 97–2003)
* อ่านเนื้อหาได้เหมือน .docx / .xlsx: ข้อความ ตาราง หัว/ท้ายกระดาษ, ทุก sheet (ค่า formula ที่บันทึกไว้), ภาษาไทย, ชื่อเรื่อง/ผู้สร้าง/วันที่จาก File properties
* Preview .xls เป็นตารางแยก sheet · Preview .doc แสดงข้อความที่อ่านได้ (ไม่แสดงรูปแบบ — ดาวน์โหลดเพื่อเปิดต้นฉบับ)
* ไม่รองรับ: ไฟล์ที่ตั้งรหัสผ่าน และรูปแบบก่อนปี 97 (Word 6/95, Excel 5/95) — ระบบแจ้งเหตุผลในช่อง Extraction และค้นจากชื่อไฟล์ได้ตามปกติ
* ไฟล์ .doc/.xls ที่เคย index ไว้ (ชื่ออย่างเดียว) ถูกอ่านเนื้อหาอัตโนมัติใน Sync ครั้งถัดไป

### OCR — ไฟล์สแกน (Admin → Settings → OCR — scanned files)
* อ่านข้อความจาก **รูปภาพ** (PNG, JPG, TIFF รวม CCITT G4, BMP, GIF, WebP) และ **หน้า PDF ที่ไม่มี text layer** (PDF สแกน) — ภาษาไทย + อังกฤษ
* ทำงานบนเครื่อง Indexing แบบ **offline** (Tesseract ในโฟลเดอร์ `assets/vendor/tesseract/`, ไม่ส่งไฟล์ออกนอกเครื่อง) ระหว่าง Sync — เครื่องอื่นที่ใช้ Shared Workspace ได้ผลลัพธ์ไปด้วย
* เปิดอยู่เป็นค่าเริ่มต้น · ปิดได้ที่สวิตช์ **OCR enabled** (รูปภาพจะกลับเป็น "ชื่ออย่างเดียว")
* **Test engine** — ตรวจว่า engine และภาษาที่เลือกพร้อมใช้งาน
* ค่าที่ปรับได้: ภาษา, จำนวนหน้า PDF สูงสุดที่ OCR ต่อไฟล์ (30), DPI ที่ใช้ render PDF (300), ขนาดภาพสูงสุด (16 MP — ใหญ่กว่านี้ย่อก่อน), ความมั่นใจขั้นต่ำ (30 — รูปถ่ายที่ไม่มีตัวอักษรมักให้ผลขยะ จึงตัดทิ้ง), timeout ต่อหน้า (120 วินาที)
* ช่อง **Extraction** ในหน้าเอกสารบอกผล เช่น `OCR (confidence 94%)`, `pdf + OCR (2 pages)`, `OCR (no text found)`
* เวลา: ประมาณ 0.3–3 วินาทีต่อภาพ/หน้า (ขึ้นกับขนาดและ CPU) — Sync ครั้งแรกหลังเปิด OCR จะนานขึ้นเพราะอ่านรูปและ PDF สแกนที่เคย index ไว้ใหม่; ครั้งต่อไปอ่านเฉพาะไฟล์ใหม่/ที่เปลี่ยน
* ข้อจำกัด: TIFF หลายหน้าอ่านเฉพาะหน้าแรก, TIFF ที่บีบอัดแบบ JPEG ยังอ่านไม่ได้, ลายมือเขียนอ่านได้ไม่ดี, ตัวอักษรเล็กมากใน drawing ขนาดใหญ่ (A0) อาจอ่านไม่ครบเพราะถูกย่อ
* เพิ่มภาษา: `node tools/vendor-tesseract.js <tesseract.js-core> <@tesseract.js-data/<lang>>…` แล้วติ๊กภาษาในหน้า Settings

