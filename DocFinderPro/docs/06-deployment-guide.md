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
