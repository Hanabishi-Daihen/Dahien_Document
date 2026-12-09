# 05 — UI/UX (Prototype = แอปจริง)

UI สร้างด้วย Bootstrap 5 + Bootstrap Icons ตามแบบ mockup: Topbar (Global Search + suggestions, Notifications, User menu), Left Sidebar สีน้ำเงินเข้ม, Hero + สถานะ Source, Filter panel, ผลค้นหาพร้อม Preview/★, Notification panel, AI Assistant panel และ Status bar ด้านล่าง
Responsive: Desktop / Tablet / Mobile (sidebar พับเป็นเมนู)

| หน้า | Route |
|---|---|
| Dashboard | `#/home` |
| Global Search + Advanced Filter | `#/search` |
| Document Detail / Preview / Revision History / Compare | `#/document/{id}` (`?tab=preview|revisions|content|ai`) + Preview modal |
| Notifications | `#/notifications` |
| Favorites / Watchlist | `#/favorites` |
| Recent Activity | `#/activity` |
| Saved Search (+ history) | `#/saved` |
| User Profile | `#/profile` |
| Admin Panel (Users, Policies, Settings, Local AI, Audit, Backup) | `#/admin` |
| Source Management | `#/sources` |
| Indexing Monitor | `#/indexing` |
| System Health Monitor | `#/health` |
| Recycle Bin, Help, AI Assistant | `#/recycle`, `#/help`, `#/ai` |

![Home](screenshots/home.png)
![Search](screenshots/search.png)
![Revision history](screenshots/document-revisions.png)
