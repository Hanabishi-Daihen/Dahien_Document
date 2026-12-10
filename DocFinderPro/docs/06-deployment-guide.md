# 06 — Deployment Guide (ไม่ใช้ .exe / ไม่ใช้ PowerShell)

## ความต้องการ
* Windows 10/11 Pro, **Microsoft Edge หรือ Google Chrome รุ่นล่าสุด** (ต้องรองรับ File System Access API — Firefox ใช้ได้เฉพาะ "Folder Snapshot")
* สิทธิ์อ่านโฟลเดอร์/Share ตามบัญชี Windows ของผู้ใช้
* ไม่ต้องติดตั้ง runtime, database, .exe หรือใช้ PowerShell

## วิธี A — เปิดจากไฟล์ (แนะนำสำหรับ Phase 1)
1. คัดลอกโฟลเดอร์ `DocFinderPro` ทั้งโฟลเดอร์ไปไว้ที่ เช่น `\\fileserver\Apps\DocFinderPro` (อ่านอย่างเดียวสำหรับผู้ใช้) หรือ `C:\DocFinderPro`
2. ดับเบิลคลิก `index.html` (หรือสร้าง Shortcut บน Desktop ชี้ไปที่ไฟล์นี้ แล้วตั้งให้เปิดด้วย Edge)
3. ครั้งแรก: สร้างบัญชี Administrator
4. Source Management → **Add source** → เลือก *Local Server* หรือ *Network Shared Folder* → **Save & connect** → เลือกโฟลเดอร์ (พิมพ์ `\\server\share\Projects` ในช่อง address ของหน้าต่างเลือกโฟลเดอร์ได้)
5. ระบบเริ่ม Index ทันที ดูความคืบหน้าที่ Indexing Monitor
6. แต่ละครั้งที่เปิด browser ใหม่ ให้กด **Connect** เพื่อยืนยันสิทธิ์อ่าน (Edge/Chrome จะถาม; เลือก "Allow on every visit" ถ้ามีให้เลือก)
7. แนะนำ: System Health → *Request* persistent storage เพื่อไม่ให้ browser ลบข้อมูล index

> ข้อมูล Index อยู่ใน profile ของ browser ของเครื่องนั้น (`IndexedDB`) — Backup ได้จาก Admin → Backup & Recovery

## วิธี B — Host บน web server ภายใน (จำเป็นสำหรับ SharePoint/OneDrive)
Microsoft sign-in (MSAL) ใช้ไม่ได้จาก `file://` ต้องเปิดผ่าน `http(s)://`
* ใช้ IIS ซึ่งเป็น Windows feature ที่มากับ Windows Pro (Control Panel → Programs → Turn Windows features on or off → Internet Information Services) — ต้องได้รับอนุมัติจาก IT
* วางโฟลเดอร์ `DocFinderPro` ใน site, ตั้ง HTTPS ด้วย certificate ภายในองค์กร
* ข้อดีเพิ่มเติม: ทุกเครื่องเปิด URL เดียวกัน, อัปเดตเวอร์ชันที่จุดเดียว

### ตั้งค่า SharePoint / OneDrive (ต้องตรวจสอบสิทธิ์ M365 ก่อน — ห้ามสมมติว่ามี)
1. Entra admin center → App registrations → New → Platform **Single-page application**, Redirect URI = URL ของ DocFinder (เช่น `https://docfinder.intranet/index.html`)
2. API permissions (Delegated): `Files.Read.All`, `Sites.Read.All`, `User.Read` → **Grant admin consent**
3. DocFinder → Admin Panel → Settings → Microsoft 365: `enabled = true`, `tenantId`, `clientId`, `redirectUri`
4. Source Management → Add source → SharePoint (ใส่ Site URL + Library) หรือ OneDrive → Connect (popup sign-in)
* Graph คืนเฉพาะไฟล์ที่ผู้ใช้มีสิทธิ์ → Permission ตรวจโดย M365, Sync ใช้ delta query

## วิธี C — Shared Workspace บน NAS (แนะนำเมื่อมีหลายเครื่อง / หลาย Share)
ใช้เมื่อมีผู้ใช้หลายคน (เช่น 5–10 คน) และไฟล์จำนวนมาก (หลายแสนไฟล์) — **Index ครั้งเดียว ทุกเครื่องใช้ร่วมกัน** ไม่ต้องมี server process ใด ๆ, NAS ทำหน้าที่เก็บไฟล์อย่างเดียว

**โครงสร้างที่แนะนำ** (ตัวอย่าง `\\192.168.0.16\daihen\daihen\Mos`)
```
Mos\
  DocFinderPro\      ← โปรแกรม (ผู้ใช้ทั่วไปอ่านอย่างเดียว)
  DocFinderData\     ← Shared index (เครื่อง Indexing ต้องเขียนได้, เครื่องอื่นอ่านได้ก็พอ*)
```
\* เครื่อง Reader เขียนไฟล์ `audit/<เครื่อง>.json` และ `config.json` (เมื่อ Admin แก้ค่าจากเครื่องนั้น) — ถ้าให้สิทธิ์อ่านอย่างเดียว ระบบยังค้นหาได้ แต่ Audit จากเครื่องนั้นจะไม่ถูกรวม

**ขั้นตอน**
1. สร้างโฟลเดอร์ว่าง `DocFinderData` บน NAS และกำหนดสิทธิ์ Windows ให้เท่ากับสิทธิ์ของ Share เอกสาร (ไฟล์ index มีข้อความที่ดึงจากเอกสาร)
2. **เครื่อง Indexing (เครื่องเดียว):** เปิด `index.html` → สร้าง Admin → Source Management เพิ่ม Share ต่าง ๆ → Admin Panel → **Shared Workspace → Connect shared folder** → เลือก `DocFinderData` → ระบบอัปโหลด users/roles/settings/sources และ index ทั้งหมด
3. **เครื่องอื่น ๆ:** เปิด `index.html` → หน้าแรกกด **Join the company's shared workspace (NAS)** → เลือก `DocFinderData` → รอดาวน์โหลดครั้งแรก → Login ด้วยบัญชีเดียวกับที่ Admin สร้าง
4. ทุกเครื่อง (ครั้งเดียว): Source Management → **Connect** แต่ละ Share เพื่อให้ Preview/Download ไฟล์ต้นฉบับได้ (ค้นหาได้ทันทีโดยไม่ต้อง Connect)

**การทำงาน**
* เครื่อง Indexing เขียน index ลง NAS หลัง Sync ทุกครั้ง (อัปโหลดเฉพาะส่วนที่เปลี่ยน) — **ไม่ต้องเปิดค้าง** เปิดเมื่อไรก็ Sync ต่อจากเดิม
* เครื่อง Reader ตรวจ `manifest.json` ทุก 120 วินาที (`Settings → shared.pollSeconds`) และดาวน์โหลดเฉพาะไฟล์ที่เปลี่ยน; การค้นหาทำในเครื่อง จึงเร็วเท่าเดิม
* ข้อความเต็มของเอกสาร (สำหรับ snippet/preview) ดาวน์โหลดเมื่อจำเป็นเท่านั้น
* Lock (`lock.json`) ป้องกันการมีเครื่อง Indexing สองเครื่อง — ถ้าเครื่องเดิมไม่ได้ส่ง heartbeat เกิน 10 นาที กด **Make this PC the indexing PC** บนเครื่องใหม่ได้
* Users / Roles / Settings / Sources / Access policies ใช้ร่วมกัน (แก้จากเครื่องไหนก็ได้; ถ้าแก้ส่วนเดียวกันพร้อมกัน ค่าที่บันทึกทีหลังชนะ) — Favorites, Saved searches และประวัติค้นหาอยู่ในแต่ละเครื่อง

**Server ที่ต้องใส่ User/Password (เช่น `\\192.168.0.26`)**
* Browser ใช้การลงชื่อเข้า Server ของ Windows — DocFinder ไม่เก็บและไม่กรอกรหัสผ่านให้
* ให้ผู้ใช้แต่ละเครื่องเปิด path ใน File Explorer หนึ่งครั้ง ใส่ User/Password แล้วติ๊ก *Remember my credentials* (หรือ IT เพิ่มให้ที่ Control Panel → Credential Manager → Windows Credentials → *Add a Windows credential*: Internet or network address = `192.168.0.26`)
* ถ้าไม่ติ๊ก Remember ต้องลงชื่อใหม่ทุกครั้งที่ Windows sign-out/restart — DocFinder จะแสดงขั้นตอนนี้ให้อัตโนมัติเมื่อเข้าไม่ได้

**ข้อควรทราบ**
* ทดสอบกับโฟลเดอร์โปรเจกต์เดียวก่อน แล้วค่อยเพิ่ม Share ทั้งหมด
* Share ขนาดใหญ่: ก่อน Sync ครั้งแรก ให้กด **Scope & analysis → Analyze** แล้วเลือก *Important documents only* และ Skip โฟลเดอร์ที่ไม่ต้องค้นหา (Backup, รูปถ่าย ฯลฯ)
* การดาวน์โหลดครั้งแรกบนเครื่อง Reader ขึ้นกับความเร็วเครือข่าย (index ~150k ไฟล์ประมาณหลายร้อย MB)
* ไฟล์ `.dwg` และไฟล์ที่ดึงข้อความไม่ได้ จะไม่ถูกอ่านทั้งไฟล์อีกต่อไป (ใช้ชื่อ/ขนาด/วันที่) — เปิด `indexing.hashNonExtractable` ถ้าต้องการตรวจไฟล์ซ้ำด้วย hash
* Auto rescan ค่าเริ่มต้นทุก 180 นาที (`indexing.autoRescanMinutes`)

## Content-Security-Policy
`index.html` กำหนด CSP: script เฉพาะไฟล์ในโฟลเดอร์, เชื่อมต่อได้เฉพาะ localhost, Graph/SharePoint และพอร์ต 11434 / 8080 (Ollama / llama.cpp) ถ้าเปลี่ยน host/พอร์ต AI ให้แก้ `connect-src` ใน `index.html`

## อัปเดตเวอร์ชัน
แทนที่โฟลเดอร์ `js/`, `assets/`, `index.html` ด้วยเวอร์ชันใหม่ — ข้อมูลใน IndexedDB ยังอยู่ (schema upgrade อัตโนมัติผ่าน `dbVersion`) — Backup ก่อนทุกครั้ง

## Checklist ก่อนใช้งานจริง
- [ ] IT อนุมัติการใช้งาน browser-based app และตำแหน่งที่เก็บโฟลเดอร์
- [ ] ตกลงรูปแบบการใช้งานหลายผู้ใช้ (ดู `01-system-architecture.md` §4)
- [ ] ยืนยันสิทธิ์ SMB ของผู้ใช้แต่ละกลุ่ม
- [ ] (ถ้าใช้ M365) App registration + admin consent
- [ ] ทดสอบด้วย `tests/` บนเครื่อง dev, Backup แรก
