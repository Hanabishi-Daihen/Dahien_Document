# 10 — Maintenance Guide

## งานประจำ
| ความถี่ | งาน | ที่ไหน |
|---|---|---|
| ทุกวัน | ตรวจ Notifications ประเภท Indexing Failed / Server Offline | Notifications |
| ทุกสัปดาห์ | Backup → เก็บไฟล์ JSON บน share ที่จำกัดสิทธิ์ | Admin → Backup & Recovery |
| ทุกสัปดาห์ | ตรวจ job ที่มี error | Indexing Monitor |
| ทุกเดือน | ตรวจพื้นที่ storage / persistent storage / เวลา search probe | System Health |
| ทุกเดือน | ทบทวนผู้ใช้, role, access policies; export Audit CSV | Admin Panel |
| เมื่อเปลี่ยนรูปแบบชื่อไฟล์ | ปรับ regex project/document number, กฎ approval/department/expiry | Admin → Settings → Metadata แล้ว **Rebuild** หรือ Sync ใหม่ |

## Troubleshooting
| อาการ | สาเหตุ / วิธีแก้ |
|---|---|
| Source = Needs access | browser ต้องยืนยันสิทธิ์ทุก session → กด Connect |
| Source = Offline | share/server ไม่ตอบสนอง หรือ path เปลี่ยน → Change folder |
| ค้นหาเนื้อหา PDF/รูปสแกนไม่เจอ | ดูช่อง Extraction ในหน้าเอกสาร: "OCR off" → เปิด OCR ที่ Admin → Settings → OCR แล้ว Sync; "OCR failed: …" → กด Test engine; "low confidence" → ภาพไม่ชัด (สแกนใหม่ที่ 300 dpi) หรือลด Min confidence |
| OCR engine could not start | ไฟล์ `assets/vendor/tesseract/` ไม่ครบ (copy โฟลเดอร์ทั้งหมด) หรือ browser เก่าไม่รองรับ WebAssembly SIMD (ใช้ Edge/Chrome รุ่นปัจจุบัน) |
| ไฟล์ที่อ่านไม่สำเร็จ (Extraction = error) | ระบบลองอ่านใหม่วันละครั้ง หรือทันทีเมื่อไฟล์ถูกแก้ไข (กันไม่ให้ไฟล์เสีย/OCR timeout ทำให้ทุก Sync ช้า) — ดูรายการใน Indexing Monitor |
| .doc/.xls ไม่มีเนื้อหา | Extraction บอกเหตุผล: ตั้งรหัสผ่าน หรือเป็นรูปแบบ Word 6/95, Excel 5/95 → Save as .docx/.xlsx |
| ไฟล์ใหญ่ไม่มีเนื้อหา | เกิน `indexing.maxExtractBytes` (60MB) → ปรับใน Settings |
| ผลค้นหาแปลกหลังอัปเดตเวอร์ชัน | Indexing Monitor → Rebuild search index |
| ข้อมูลหาย | browser ล้างข้อมูล/ลบ profile → Restore จาก backup แล้ว Connect source ใหม่ |
| ลืมรหัส admin | admin คนอื่น reset ได้; ถ้าไม่มี → Restore backup หรือเริ่มใหม่ (ล้าง site data) |

## โครงสร้างโค้ด & การต่อยอด
* เพิ่ม Connector: สร้างไฟล์ใน `js/connectors/` แล้ว `DF.connectors.register({...})` ตาม contract ใน `registry.js` และเพิ่ม `<script>` ใน `index.html`
* เพิ่ม file format: เพิ่ม case ใน `js/indexing/extractors.js` (Office 97–2003: `legacy-office.js`, OCR: `ocr.js`)
* เพิ่ม API: `DF.api.route(method, path, {perm, schema, access}, handler)`
* เพิ่มหน้า: `DF.pages.<name> = { title, perm, render(el, params, arg) }`
* เพิ่ม AI runtime/model: `DF.aiRuntime.register()` / Settings → Local AI
* เปลี่ยน schema IndexedDB: เพิ่ม store ใน `db.js` และเพิ่ม `DF.APP.dbVersion`
* ทุกครั้งที่แก้: รัน `node tests/e2e.test.js`

## License ของไลบรารีที่รวมไว้
Bootstrap 5.3.3 (MIT), Bootstrap Icons 1.11.3 (MIT), pdf.js 3.11.174 (Apache-2.0), MSAL Browser 2.39 (MIT), tesseract.js-core 6.1.2 + traineddata eng/tha 4.0.0_best_int (Apache-2.0; สร้างด้วย `tools/vendor-tesseract.js`) — ไฟล์ LICENSE อยู่ใน `assets/vendor/*/`
