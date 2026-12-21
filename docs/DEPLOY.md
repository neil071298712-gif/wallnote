# 免費雲端部署教學

## 重要：先理解免費方案的限制（誠實說明）

| 服務 | 免費內容 | 限制 |
|---|---|---|
| Render Free Web Service | Docker 部署、HTTPS 網址 | 閒置約 15 分鐘會休眠（首次開啟需等約 30–60 秒喚醒）；**檔案系統為暫存**，重新部署/重啟後 SQLite 與上傳檔案會消失 |
| Railway Trial/Hobby | Docker 部署、較快 | Trial 有額度與期限；Hobby 為付費方案 |
| Supabase Free | PostgreSQL 500MB、Storage 1GB、Realtime、Auth | 專案閒置約 1 週會暫停（可手動恢復）；連線數與頻寬有免費上限 |
| Vercel/Cloudflare Pages | 靜態前端免費 | 不能跑本專案的 Node 伺服器（需改用 Supabase 前端直連版） |

**結論**：全班/全校長期使用，建議「Render（跑伺服器）+ Supabase（資料庫與檔案）」或「Railway + 持久 Volume」。只用 Render 免費 + SQLite 適合短期課堂活動，資料可能在重啟後遺失，務必定期用後台「匯出 JSON 備份」。

## 路線 A：Render 一鍵部署（最快）

1. 把本專案推到你的 GitHub repo（公開或私人皆可）。
2. 登入 [Render](https://render.com) → New → Blueprint → 選該 repo（會讀取 `render.yaml`）。
3. 按 Apply，等待建置完成，即得到 `https://wallnote-xxxx.onrender.com`。
4. 開啟網址建立第一面牆，分享網址或 QR Code 即可。

## 路線 B：Railway 部署

1. 登入 [Railway](https://railway.app) → New Project → Deploy from GitHub repo。
2. Railway 會自動偵測 `Dockerfile` 建置。
3. 在 Variables 設定 `DATA_DIR=/data`，並在 Volume 掛載 `/data`（持久化資料庫與附件）。
4. Settings → Networking → Generate Domain 取得公開網址。

## 路線 C：Supabase 雲端資料庫（長期推薦）

1. 到 [Supabase](https://supabase.com) 建立免費專案。
2. SQL Editor 貼上 `supabase/schema.sql` 全部執行（建表、RLS、Realtime、Storage bucket）。
3. Authentication → Providers → 啟用 Anonymous Sign-in。
4. 依 `docs/SUPABASE.md` 把後端改接 PostgreSQL，或使用 Supabase Realtime/Storage 存放附件。

## 管理員建立與登入

- 建立留言牆時填的「管理員密碼」就是該牆的後台密碼（伺服器以 scrypt 雜湊保存，不存明文）。
- 進入牆面後點右上角 ⚙️ → 輸入管理員密碼登入。
- 忘記管理員密碼時：本機部署可刪除 `data/wallnote.db` 中該牆的 `board_sessions` 並重設 `boards.admin_password_hash`（需自行操作資料庫）；雲端部署請先匯出備份再重建牆面。請務必妥善保存管理員密碼。

## 健康檢查

`GET /health` 回傳 `{ ok: true, connections: 目前即時連線數 }`，可用於 UptimeRobot 等免費監控喚醒 Render。
