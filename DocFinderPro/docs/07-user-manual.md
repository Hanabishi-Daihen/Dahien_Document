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
* **Admin Panel** — Users & Roles, Access Policies (ซ่อนโฟลเดอร์ตาม role), Settings (กฎ metadata ฯลฯ), Local AI, Audit Log (export CSV), Backup & Recovery

## AI Assistant (Phase 3)
ถามเป็นภาษาไทย/อังกฤษ คำตอบอ้างอิง [S1], [S2] พร้อมชื่อไฟล์ revision และหน้า — ถ้าไม่มีหลักฐานจะตอบว่า "ไม่พบข้อมูลสนับสนุน" AI อ่านอย่างเดียว ไม่แก้ไข/ลบไฟล์
