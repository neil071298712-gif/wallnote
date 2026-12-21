# 🧱 牆語 WallNote — 匿名互動留言牆

免註冊、免登入、多人即時同步的線上留言牆。以 Padlet 的使用體驗為參考，介面與品牌為原創設計。

## 快速開始

需求：Node.js **22.5 以上**（使用內建 `node:sqlite`，零外部相依套件）。

```bash
node server/index.js        # 或 npm start
# 開啟 http://localhost:3000
```

Windows：先執行 `install-windows.bat`，再執行 `start-windows.bat`。

## 功能總覽

- **匿名身分**：自訂/隨機暱稱、完全匿名、Emoji 頭像、代表顏色；伺服器以匿名憑證（雜湊儲存）辨認作者，同暱稱不能互改貼文；清除瀏覽器資料後身分無法恢復（介面已明示）。
- **貼文**：富文字編輯（粗斜底線、顏色、螢光、標題、清單、引用、連結、Emoji、復原/重做、Markdown、LaTeX）、圖片/GIF/影片/音訊/錄音/拍照/PDF/Word/PowerPoint/Excel/一般附件、YouTube 與 Google Drive 嵌入、手寫塗鴉、投票、程式碼區塊、多附件、拖曳與貼上上傳、草稿自動儲存（伺服器+本機）、發布前預覽、置頂/收藏/檢舉/複製/分享/全螢幕閱讀、修改歷史。
- **留言與互動**：巢狀留言、留言圖片、留言按讚、@提及、留言排序與收合；表情反應（❤️👍😂😮😢🔥👏+自訂）、星級評分、正反表決、投票，同一身分不重複計算。
- **8 種排版**：瀑布流（預設）、格狀、串流、自由畫布（拖曳/縮放/連接線）、分欄（跨欄拖曳）、時間軸、地圖（Leaflet，不公開實際位置）、清單；切換保留資料。
- **留言牆管理**：多牆獨立網址/QR Code、公開/不公開列出/密碼/邀請/私人、限時邀請連結與撤銷、iframe 嵌入、封存/鎖定/清空/複製/範本、開放與截止時間。
- **管理員後台**（密碼登入，scrypt 雜湊）：內容審核、批次刪除、置頂/隱藏/鎖定、檢舉處理、垃圾桶復原、公告、權限開關、禁止詞、發文上限、上傳限制、共同管理員、暫停發言、操作紀錄、數據統計。
- **搜尋篩選排序**：標題/內文/作者/留言/標籤/附件搜尋；日期/分類/附件/留言/收藏/我的篩選；8 種排序。
- **即時同步**：SSE（Server-Sent Events）推送新增/修改/刪除/留言/反應/投票/位置/公告/權限/在線人數；斷線提示、自動重連並補齊資料、離線草稿連線後發布。
- **外觀**：12 種主題、淺色/深色/跟隨系統、自訂背景/模糊/亮度、字體大小、圓角、間距、動畫開關，全部實際生效並保存。
- **通知**：回覆/按讚/提及/公告/審核結果即時通知、未讀徽章、可選瀏覽器推播。
- **匯出備份**：JSON 完整備份、CSV（Excel）、HTML 離線版、PDF（列印）、PNG 長圖，並可由 JSON 還原。
- **進階**：簡報模式、自動輪播、隨機抽取、投影模式、倒數計時、匿名問答、即時投票、分組討論、便利貼（畫布）、PWA 安裝、鍵盤快捷鍵（N 新增、/ 搜尋）、新手引導。
- **安全**：XSS 內容過濾、SQL 參數化查詢防注入、CSRF 自訂標頭驗證、後端權限驗證、密碼 scrypt 雜湊、檔案類型/大小限制、頻率限制、最小化個資（不蒐集 Email/電話/真實姓名）。

## 專案結構

```
wallnote/
├─ server/
│  ├─ index.js      # HTTP 伺服器與全部 API 路由
│  ├─ db.js         # SQLite schema（22+ 資料表）與設定
│  ├─ security.js   # 密碼雜湊、HTML 過濾、速率限制、檔案白名單
│  └─ realtime.js   # SSE 即時廣播與在線人數
├─ public/
│  ├─ index.html    # 頁面結構（全部視窗與後台）
│  ├─ css/app.css   # 12 主題與全部樣式
│  ├─ js/app.js     # 前端主程式（路由、牆面、編輯器、後台…）
│  ├─ js/api.js     # API 封裝與共用工具
│  ├─ sw.js         # PWA Service Worker
│  └─ manifest.webmanifest
├─ supabase/schema.sql   # PostgreSQL/Supabase 完整建表 + RLS + Realtime
├─ tests/test.js         # 自動化驗收測試（npm test）
├─ docs/                 # 部署、Supabase、使用說明、完成度檢查表
├─ Dockerfile / render.yaml
└─ install-windows.bat / start-windows.bat
```

## 資料庫

本機/單機部署使用 SQLite（`data/wallnote.db`），資料表與 Supabase 版一一對應：users、anonymous_profiles、boards、board_members、board_settings、board_invites、posts、post_attachments、post_history、comments、reactions、polls、poll_options、poll_votes、categories、tags、notifications、reports、bookmarks、drafts、moderation_logs、board_backups 等。

要改用雲端 PostgreSQL（Supabase 免費方案）時，執行 `supabase/schema.sql`，詳見 `docs/SUPABASE.md`。

## 部署

見 `docs/DEPLOY.md`。重點：Render/Railway 免費方案可直接用 Dockerfile 部署；免費方案的磁碟多為暫存，**正式長期使用請接 Supabase（資料庫+Storage）或使用持久磁碟**，文件中有完整步驟與免費限制說明。

## 測試

```bash
npm test   # 啟動伺服器並模擬多位使用者逐項驗證，含 100 條即時連線壓力測試
```

測試結果見 `tests/test-report.txt` 與 `docs/TEST-REPORT.md`。

## 授權

MIT
