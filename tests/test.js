'use strict';
/* 牆語自動化驗收測試：啟動伺服器 → 模擬多位使用者 → 逐項驗證需求二十的情境 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const PORT = 3456;
const BASE = `http://localhost:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wallnote-test-'));
let server, passed = 0, failed = 0;
const results = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; results.push(`✅ 通過｜${name}${detail ? '｜' + detail : ''}`); }
  else { failed++; results.push(`❌ 未通過｜${name}${detail ? '｜' + detail : ''}`); }
}
async function req(pathname, { method = 'GET', body, identity, admin, boardToken } = {}) {
  const headers = { 'Content-Type': 'application/json', 'X-Requested-With': 'wallnote' };
  if (identity) { headers['X-Profile-Id'] = identity.profileId; headers['X-Profile-Token'] = identity.token; }
  if (admin) headers['X-Admin-Token'] = admin;
  if (boardToken) headers['X-Board-Token'] = boardToken;
  const res = await fetch(BASE + pathname, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}
function startServer() {
  return new Promise((resolve, reject) => {
    server = spawn('node', ['server/index.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), DATA_DIR: tmp }, stdio: ['ignore', 'pipe', 'pipe'] });
    server.stdout.on('data', d => { if (String(d).includes('已啟動')) resolve(); });
    server.stderr.on('data', d => process.stderr.write('[server] ' + d));
    server.on('error', reject);
    setTimeout(() => reject(new Error('server start timeout')), 15000);
  });
}
async function stopServer() { if (server) { server.kill('SIGTERM'); await new Promise(r => setTimeout(r, 600)); server = null; } }
// SSE 監聽：回傳收集到的事件
function listenSSE(slug, identity, timeoutMs = 6000) {
  const events = [];
  const ctrl = new AbortController();
  const headers = { 'X-Requested-With': 'wallnote' };
  if (identity) { headers['X-Profile-Id'] = identity.profileId; headers['X-Profile-Token'] = identity.token; }
  fetch(`${BASE}/api/boards/${slug}/events`, { headers, signal: ctrl.signal }).then(async res => {
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
    try {
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i; while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
          const ev = (chunk.match(/^event: (.+)$/m) || [])[1];
          const dl = (chunk.match(/^data: (.+)$/m) || [])[1];
          if (ev && dl) { try { events.push({ ev, data: JSON.parse(dl) }); } catch {} }
        }
      }
    } catch {}
  }).catch(() => {});
  return { events, stop: () => ctrl.abort(), waitFor: async (ev, ms = timeoutMs) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { const f = events.find(e => e.ev === ev); if (f) return f; await new Promise(r => setTimeout(r, 80)); }
    return null;
  } };
}
(async () => {
  await startServer();
  try {
    // 1 建立身分（免註冊）與同暱稱身分
    const A = (await req('/api/identity', { method: 'POST', body: { nickname: '小明', avatar: '🦊', color: '#e84393' } })).data;
    const B = (await req('/api/identity', { method: 'POST', body: { nickname: '小明', avatar: '🐱', color: '#0984e3' } })).data; // 同暱稱
    const C = (await req('/api/identity', { method: 'POST', body: { anonymous: true } })).data;
    check('免註冊建立匿名身分', !!(A.profileId && A.token && B.profileId && C.profileId));
    check('同暱稱產生不同身分憑證', A.profileId !== B.profileId);

    // 2 建立留言牆
    const created = await req('/api/boards', { method: 'POST', identity: A, body: { title: '測試牆', description: '驗收用', adminPassword: 'admin123', privacy: 'public' } });
    check('建立留言牆', created.status === 201, `slug=${created.data.board?.slug}`);
    const slug = created.data.board.slug, adminToken = created.data.adminToken;

    // 3 B 監聽即時事件，A 發文（含圖片附件）
    const sseB = listenSSE(slug, B);
    await new Promise(r => setTimeout(r, 400));
    const pngB64 = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
    const up = await req(`/api/boards/${slug}/upload`, { method: 'POST', identity: A, body: { filename: 'test.png', mime: 'image/png', dataBase64: pngB64 } });
    check('圖片附件上傳', up.status === 201 && !!up.data.attachment?.url);
    const postRes = await req(`/api/boards/${slug}/posts`, { method: 'POST', identity: A, body: { title: '第一篇', bodyHtml: '<p>哈囉 <b>世界</b></p><script>alert(1)</script>', tags: ['測試'], attachmentIds: [up.data.attachment.id], poll: { question: '贊成嗎？', options: ['贊成', '反對'] } } });
    check('發布含圖片與投票的貼文', postRes.status === 201);
    check('XSS 過濾：script 被移除', !String(postRes.data.post.bodyHtml).includes('<script'));
    const postId = postRes.data.post.id;
    const ev = await sseB.waitFor('post_created');
    check('即時同步：B 不重新整理即收到新貼文事件', !!ev && ev.data.post.id === postId);

    // 4 B 不能編輯 A 的貼文（同暱稱也不行）
    const hijack = await req(`/api/boards/${slug}/posts/${postId}`, { method: 'PATCH', identity: B, body: { title: '被竄改' } });
    check('同暱稱者不能編輯他人貼文（403）', hijack.status === 403);
    const hijackDel = await req(`/api/boards/${slug}/posts/${postId}`, { method: 'DELETE', identity: B });
    check('他人不能刪除貼文（403）', hijackDel.status === 403);

    // 5 C 留言、巢狀回覆、按讚、反應不重複計算
    const c1 = await req(`/api/boards/${slug}/posts/${postId}/comments`, { method: 'POST', identity: C, body: { body: '匿名留言 @小明' } });
    check('匿名留言', c1.status === 201);
    const c2 = await req(`/api/boards/${slug}/posts/${postId}/comments`, { method: 'POST', identity: B, body: { body: '回覆你', parentId: c1.data.comment.id } });
    check('巢狀回覆留言', c2.status === 201);
    await req(`/api/boards/${slug}/posts/${postId}/comments/${c1.data.comment.id}/like`, { method: 'POST', identity: B });
    await req(`/api/boards/${slug}/posts/${postId}/reactions`, { method: 'POST', identity: B, body: { kind: 'emoji', value: '❤️' } });
    const react2 = await req(`/api/boards/${slug}/posts/${postId}/reactions`, { method: 'POST', identity: B, body: { kind: 'emoji', value: '🔥' } });
    const totalEmoji = react2.data.post.reactions.filter(r => r.kind === 'emoji').reduce((s, r) => s + r.c, 0);
    check('表情反應不重複計算（換反應仍為 1）', totalEmoji === 1);
    // 投票
    const poll = react2.data.post.poll;
    const vote = await req(`/api/boards/${slug}/posts/${postId}/poll/vote`, { method: 'POST', identity: C, body: { optionId: poll.options[0].id } });
    check('投票計票正確', vote.data.post.poll.options[0].votes === 1);
    // 通知
    const notif = await req(`/api/boards/${slug}/notifications`, { identity: A });
    check('作者收到留言/反應通知', notif.data.notifications.length >= 1, `共 ${notif.data.notifications.length} 則`);

    // 6 搜尋與排序
    const search = await req(`/api/boards/${slug}/posts?q=${encodeURIComponent('哈囉')}`, { identity: B });
    check('關鍵字搜尋找到貼文', search.data.posts.some(p => p.id === postId));

    // 7 管理員刪除違規貼文 + 垃圾桶復原
    const bad = await req(`/api/boards/${slug}/posts`, { method: 'POST', identity: B, body: { bodyHtml: '<p>違規內容</p>' } });
    const del = await req(`/api/boards/${slug}/posts/${bad.data.post.id}`, { method: 'DELETE', identity: A, admin: adminToken });
    check('管理員刪除貼文', del.status === 200);
    const adminData = await req(`/api/boards/${slug}/admin/data`, { identity: A, admin: adminToken });
    check('管理員後台統計與垃圾桶', adminData.data.stats.posts >= 1 && adminData.data.posts.some(p => p.deleted));

    // 8 密碼牆未授權不可讀
    const pwBoard = await req('/api/boards', { method: 'POST', identity: A, body: { title: '秘密牆', adminPassword: 'admin123', privacy: 'password', password: 'secret99' } });
    const pwSlug = pwBoard.data.board.slug;
    const denied = await req(`/api/boards/${pwSlug}/posts`, { identity: B });
    check('密碼牆未授權讀取被拒（403）', denied.status === 403);
    const unlocked = await req(`/api/boards/${pwSlug}/unlock`, { method: 'POST', identity: B, body: { password: 'secret99' } });
    const allowed = await req(`/api/boards/${pwSlug}/posts`, { identity: B, boardToken: unlocked.data.boardToken });
    check('輸入正確密碼後可讀取', allowed.status === 200);

    // 9 附件可下載
    const attRes = await fetch(BASE + up.data.attachment.url);
    check('附件可正常開啟/下載', attRes.status === 200 && (attRes.headers.get('content-type') || '').includes('image/png'));

    // 10 100 人同時連線壓力測試
    const listeners = [];
    const t0 = Date.now();
    for (let i = 0; i < 100; i++) listeners.push(listenSSE(slug, i % 3 === 0 ? A : i % 3 === 1 ? B : C, 8000));
    await new Promise(r => setTimeout(r, 1200));
    const health = await req('/health');
    check('100 條即時連線同時在線', health.data.connections >= 100, `實際連線數=${health.data.connections}`);
    await req(`/api/boards/${slug}/posts`, { method: 'POST', identity: A, body: { bodyHtml: '<p>壓力測試貼文</p>' } });
    let received = 0;
    await new Promise(r => setTimeout(r, 1500));
    listeners.forEach(l => { if (l.events.some(e => e.ev === 'post_created')) received++; });
    check('100 人同時收到即時廣播', received >= 95, `${received}/100 收到，耗時約 ${Date.now() - t0}ms`);
    listeners.forEach(l => l.stop()); sseB.stop();

    // 11 持久性：重啟伺服器後資料仍在
    await stopServer(); await startServer();
    const after = await req(`/api/boards/${slug}/posts`, { identity: B });
    check('伺服器重啟後資料仍存在（持久化）', after.data.posts.some(p => p.id === postId));

    // 12 匯出備份
    const exp = await fetch(`${BASE}/api/boards/${slug}/export?format=json`, { headers: { 'X-Admin-Token': adminToken, 'X-Requested-With': 'wallnote' } });
    const expData = await exp.json().catch(() => ({}));
    check('管理員匯出 JSON 備份', exp.status === 200 && Array.isArray(expData.posts));

    // 13 前端頁面與手機版標記
    const home = await (await fetch(BASE + '/')).text();
    check('首頁可載入且含 viewport（手機適配）', home.includes('viewport') && home.includes('牆語'));
    const boardPage = await (await fetch(BASE + '/b/' + slug)).text();
    check('留言牆網址可直接開啟（SPA 路由）', boardPage.includes('牆語'));
  } catch (e) {
    failed++; results.push('❌ 測試例外｜' + e.message);
  } finally {
    await stopServer();
    console.log('\n===== 牆語 WallNote 驗收測試報告 =====');
    results.forEach(r => console.log(r));
    console.log(`\n總計：通過 ${passed} 項，未通過 ${failed} 項`);
    fs.writeFileSync(path.join(__dirname, 'test-report.txt'), results.join('\n') + `\n總計：通過 ${passed} 項，未通過 ${failed} 項\n測試時間：${new Date().toISOString()}\n`);
    process.exit(failed ? 1 : 0);
  }
})();
