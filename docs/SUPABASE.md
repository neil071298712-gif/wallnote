# Supabase 設定教學

1. **建立專案**：到 https://supabase.com 註冊（免費）→ New Project，選離台灣近的區域（Singapore/Tokyo）。
2. **執行建表 SQL**：左側 SQL Editor → New query → 貼上專案 `supabase/schema.sql` 全部內容 → Run。內容包含 22+ 資料表、外鍵、索引、RLS 政策、Realtime 發布與 Storage bucket。
3. **啟用匿名登入**：Authentication → Sign In / Providers → Anonymous Sign-in → Enable。這讓訪客不註冊也能取得 `auth.uid()`，RLS 以此辨認貼文作者（同暱稱不能互改）。
4. **Storage**：Storage → 確認 `attachments` bucket 存在（SQL 已建立，Private）。附件上傳路徑建議 `board_id/post_id/filename`，並用 signed URL 提供私人牆附件。
5. **取得金鑰**：Settings → API：`Project URL` 與 `anon public` key 可放前端；**`service_role` key 絕不可放前端或公開 repo**，只能放在伺服器環境變數。
6. **Realtime**：Database → Replication 已由 SQL 把 posts/comments/reactions/poll_votes/boards/categories/notifications 加入 `supabase_realtime`。前端訂閱範例：

```js
supabase.channel('board-' + boardId)
  .on('postgres_changes', { event: '*', schema: 'public', table: 'posts', filter: `board_id=eq.${boardId}` }, payload => { /* 更新畫面 */ })
  .subscribe();
```

7. **免費限制**：資料庫 500MB、Storage 1GB、每月頻寬與 Realtime 連線有上限；專案閒置約 1 週會暫停，到 Dashboard 按 Restore 即可恢復。課堂規模（數十至百人）通常足夠；全校長期使用建議評估 Pro 方案或自架 PostgreSQL。

## 與本專案的對應

本專案伺服器預設使用 SQLite（零設定、適合本機與單機部署），資料表與 Supabase 版同名同構。要切換到 Supabase，有兩條路：

- **伺服器改接 PostgreSQL**：把 `server/db.js` 換成 `pg` 連線（連線字串放環境變數 `DATABASE_URL`），SQL 語法僅需調整 `?` 佔位符為 `$1..$n` 與 `ON CONFLICT` 語法（兩者相容度高）。
- **前端直連 Supabase**：前端改用 Supabase JS 客戶端 + RLS + Realtime，伺服器只保留管理員/匯出等特權操作（使用 service_role 於伺服器端）。
