'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { db, DATA_DIR, now, getSettings, setSettings } = require('./db');
const sec = require('./security');
const rt = require('./realtime');
const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, '..', 'public');
const UPLOADS = path.join(DATA_DIR, 'uploads');

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 25 * 1024 * 1024) { reject(new Error('too_large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { resolve({}); }
    });
    req.on('error', reject);
  });
}
// ---------- auth helpers ----------
function getProfile(req) {
  const pid = req.headers['x-profile-id'], tok = req.headers['x-profile-token'];
  if (!pid || !tok) return null;
  const p = db.prepare('SELECT * FROM anonymous_profiles WHERE id=?').get(pid);
  if (!p || p.token_hash !== sec.sha256(tok)) return null;
  return p;
}
function profileView(p, post) {
  if (!p) return { id: null, nickname: '匿名', avatar: '🎭', color: '#888', anonymous: true };
  if (post && post.show_nickname === 0) return { id: p.id, nickname: '匿名', avatar: '🎭', color: '#888', anonymous: true };
  return { id: p.id, nickname: p.is_anonymous ? '匿名' : p.nickname, avatar: p.avatar_emoji, color: p.color, anonymous: !!p.is_anonymous };
}
function getBoard(slug) { return db.prepare('SELECT * FROM boards WHERE slug=? AND deleted_at IS NULL').get(slug); }
function isAdmin(req, board) {
  const tok = req.headers['x-admin-token']; if (!tok) return false;
  const s = db.prepare("SELECT * FROM board_sessions WHERE board_id=? AND kind='admin' AND token_hash=?").get(board.id, sec.sha256(tok));
  return !!s && (!s.expires_at || s.expires_at > now());
}
function hasBoardAccess(req, board) {
  if (isAdmin(req, board)) return true;
  if (board.privacy === 'public' || board.privacy === 'unlisted') return true;
  const tok = req.headers['x-board-token'];
  if (tok) {
    const s = db.prepare("SELECT * FROM board_sessions WHERE board_id=? AND kind='access' AND token_hash=?").get(board.id, sec.sha256(tok));
    if (s && (!s.expires_at || s.expires_at > now())) return true;
  }
  if (board.privacy === 'invite') {
    const inv = req.headers['x-invite-token'];
    if (inv) {
      const row = db.prepare('SELECT * FROM board_invites WHERE board_id=? AND token_hash=? AND revoked=0').get(board.id, sec.sha256(inv));
      if (row && (!row.expires_at || row.expires_at > now())) return true;
    }
  }
  return false;
}
function requireBoard(req, res, slug) {
  const board = getBoard(slug);
  if (!board) { json(res, 404, { error: '找不到留言牆' }); return null; }
  if (!hasBoardAccess(req, board)) { json(res, 403, { error: '需要密碼或邀請', needAccess: board.privacy }); return null; }
  return board;
}
function boardView(b, req) {
  const s = getSettings(b.id);
  return { id: b.id, slug: b.slug, title: b.title, description: b.description, icon: b.icon, cover: b.cover_url,
    theme: b.theme, layout: b.layout, privacy: b.privacy, announcement: b.announcement,
    isLocked: !!b.is_locked, isArchived: !!b.is_archived, openAt: b.open_at, closeAt: b.close_at,
    views: b.views, createdAt: b.created_at, updatedAt: b.updated_at, settings: s,
    isAdmin: req ? isAdmin(req, b) : false, online: rt.presence(b.id) };
}
function logMod(boardId, actor, action, detail) {
  db.prepare('INSERT INTO moderation_logs(id,board_id,actor,action,detail,created_at) VALUES(?,?,?,?,?,?)')
    .run(sec.id(), boardId, actor, action, detail || '', now());
}
function notify(profileId, boardId, type, text, postId) {
  if (!profileId) return;
  const n = { id: sec.id(), profile_id: profileId, board_id: boardId, type, text, post_id: postId || null, is_read: 0, created_at: now() };
  db.prepare('INSERT INTO notifications(id,profile_id,board_id,type,text,post_id,is_read,created_at) VALUES(?,?,?,?,?,?,0,?)')
    .run(n.id, profileId, boardId, type, text, postId || null, n.created_at);
  rt.broadcast(boardId, 'notification', { profileId, notification: n });
}
function postView(p, viewer) {
  const author = db.prepare('SELECT * FROM anonymous_profiles WHERE id=?').get(p.author_id);
  const atts = db.prepare('SELECT * FROM post_attachments WHERE post_id=? ORDER BY created_at').all(p.id)
    .map(a => ({ id: a.id, filename: a.filename, mime: a.mime, size: a.size, kind: a.kind, url: `/uploads/${a.stored_name}` }));
  const reactions = db.prepare('SELECT kind, value, COUNT(*) c FROM reactions WHERE post_id=? GROUP BY kind, value').all(p.id);
  const myReactions = viewer ? db.prepare('SELECT kind, value FROM reactions WHERE post_id=? AND profile_id=?').all(p.id, viewer.id) : [];
  const commentCount = db.prepare('SELECT COUNT(*) c FROM comments WHERE post_id=? AND deleted_at IS NULL').get(p.id).c;
  const pollRow = db.prepare('SELECT * FROM polls WHERE post_id=?').get(p.id);
  let poll = null;
  if (pollRow) {
    const opts = db.prepare('SELECT * FROM poll_options WHERE poll_id=? ORDER BY sort_order').all(pollRow.id).map(o => ({
      id: o.id, text: o.text, votes: db.prepare('SELECT COUNT(*) c FROM poll_votes WHERE option_id=?').get(o.id).c,
      mine: viewer ? !!db.prepare('SELECT 1 FROM poll_votes WHERE option_id=? AND profile_id=?').get(o.id, viewer.id) : false
    }));
    poll = { id: pollRow.id, question: pollRow.question, allowMulti: !!pollRow.allow_multi, endsAt: pollRow.ends_at, options: opts };
  }
  const cat = p.category_id ? db.prepare('SELECT * FROM categories WHERE id=?').get(p.category_id) : null;
  return { id: p.id, boardId: p.board_id, title: p.title, bodyHtml: p.body_html, bodyText: p.body_text,
    color: p.color, categoryId: p.category_id, categoryName: cat?.name || '', tags: JSON.parse(p.tags_json || '[]'),
    showNickname: !!p.show_nickname, isPinned: !!p.is_pinned, isHidden: !!p.is_hidden, isLocked: !!p.is_locked,
    commentsLocked: !!p.comments_locked, status: p.status, layout: JSON.parse(p.layout_json || '{}'),
    eventDate: p.event_date, lat: p.lat, lng: p.lng, placeName: p.place_name, linkUrl: p.link_url,
    sortOrder: p.sort_order, author: profileView(author, p), authorId: p.author_id,
    mine: viewer ? viewer.id === p.author_id : false,
    bookmarked: viewer ? !!db.prepare('SELECT 1 FROM bookmarks WHERE profile_id=? AND post_id=?').get(viewer.id, p.id) : false,
    attachments: atts, reactions, myReactions, commentCount, poll,
    rating: p.rating_count ? Math.round(p.rating_sum / p.rating_count * 10) / 10 : 0, ratingCount: p.rating_count,
    createdAt: p.created_at, updatedAt: p.updated_at };
}
function commentView(c, viewer) {
  const author = db.prepare('SELECT * FROM anonymous_profiles WHERE id=?').get(c.author_id);
  return { id: c.id, postId: c.post_id, parentId: c.parent_id, body: c.body, imageUrl: c.image_url,
    author: profileView(author), mine: viewer ? viewer.id === c.author_id : false,
    likes: db.prepare('SELECT COUNT(*) c FROM comment_likes WHERE comment_id=?').get(c.id).c,
    liked: viewer ? !!db.prepare('SELECT 1 FROM comment_likes WHERE comment_id=? AND profile_id=?').get(c.id, viewer.id) : false,
    createdAt: c.created_at, updatedAt: c.updated_at };
}
function canPost(req, board, profile, res) {
  const s = getSettings(board.id);
  if (board.is_locked || board.is_archived) { json(res, 403, { error: '留言牆已鎖定或封存' }); return false; }
  const t = now();
  if (board.open_at && t < board.open_at) { json(res, 403, { error: '留言牆尚未開放' }); return false; }
  if (board.close_at && t > board.close_at) { json(res, 403, { error: '留言牆已截止' }); return false; }
  if (!s.allowPosts) { json(res, 403, { error: '管理員已關閉發文' }); return false; }
  if (!s.allowAnonymous && profile.is_anonymous) { json(res, 403, { error: '本牆禁止匿名發言，請設定暱稱' }); return false; }
  if (profile.banned_until && profile.banned_until > t) { json(res, 403, { error: '你的發言權限已被暫停' }); return false; }
  const ip = req.socket.remoteAddress || '';
  if (!sec.rateLimit(`post:${profile.id}:${ip}`, s.maxPostsPerHour || 60, 3600e3)) { json(res, 429, { error: '發文太頻繁，請稍後再試' }); return false; }
  return true;
}

// ---------- routes ----------
async function handle(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean);
  const method = req.method;
  // health
  if (url.pathname === '/health') return json(res, 200, { ok: true, connections: rt.totalConnections(), time: now() });
  // identity
  if (url.pathname === '/api/identity' && method === 'POST') {
    const b = await readBody(req);
    const nickname = String(b.nickname || '').trim().slice(0, 30);
    const anonymous = !!b.anonymous;
    if (!anonymous && !nickname) return json(res, 400, { error: '請輸入暱稱或選擇匿名' });
    if (!sec.rateLimit('id:' + req.socket.remoteAddress, 30, 3600e3)) return json(res, 429, { error: '建立身分太頻繁' });
    const pid = sec.id(), tok = sec.token();
    db.prepare('INSERT INTO anonymous_profiles(id,token_hash,nickname,avatar_emoji,color,is_anonymous,created_at,last_seen_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(pid, sec.sha256(tok), nickname || '匿名', String(b.avatar || '🙂').slice(0, 8), String(b.color || '#6c5ce7').slice(0, 20), anonymous ? 1 : 0, now(), now());
    return json(res, 201, { profileId: pid, token: tok, nickname: anonymous ? '匿名' : nickname, avatar: b.avatar || '🙂', color: b.color || '#6c5ce7', anonymous });
  }
  if (url.pathname === '/api/identity' && method === 'PATCH') {
    const p = getProfile(req); if (!p) return json(res, 401, { error: '身分驗證失敗' });
    const b = await readBody(req);
    const nickname = b.nickname !== undefined ? String(b.nickname).trim().slice(0, 30) : p.nickname;
    db.prepare('UPDATE anonymous_profiles SET nickname=?, avatar_emoji=?, color=?, is_anonymous=?, last_seen_at=? WHERE id=?')
      .run(nickname || p.nickname, String(b.avatar || p.avatar_emoji).slice(0, 8), String(b.color || p.color).slice(0, 20), b.anonymous !== undefined ? (b.anonymous ? 1 : 0) : p.is_anonymous, now(), p.id);
    const u = db.prepare('SELECT * FROM anonymous_profiles WHERE id=?').get(p.id);
    return json(res, 200, { profileId: u.id, nickname: u.is_anonymous ? '匿名' : u.nickname, avatar: u.avatar_emoji, color: u.color, anonymous: !!u.is_anonymous });
  }
  if (url.pathname === '/api/identity/me' && method === 'GET') {
    const p = getProfile(req); if (!p) return json(res, 401, { error: '身分驗證失敗' });
    return json(res, 200, { profileId: p.id, nickname: p.is_anonymous ? '匿名' : p.nickname, avatar: p.avatar_emoji, color: p.color, anonymous: !!p.is_anonymous });
  }
  // boards list (public only)
  if (url.pathname === '/api/boards' && method === 'GET') {
    const rows = db.prepare("SELECT * FROM boards WHERE deleted_at IS NULL AND privacy='public' AND is_archived=0 ORDER BY created_at DESC LIMIT 100").all();
    return json(res, 200, { boards: rows.map(b => boardView(b, req)) });
  }
  if (url.pathname === '/api/boards' && method === 'POST') {
    const p = getProfile(req); if (!p) return json(res, 401, { error: '請先建立身分' });
    const b = await readBody(req);
    if (!String(b.title || '').trim()) return json(res, 400, { error: '請輸入留言牆名稱' });
    if (!b.adminPassword || String(b.adminPassword).length < 6) return json(res, 400, { error: '管理員密碼至少 6 個字元' });
    const admin = sec.hashPassword(b.adminPassword);
    const privacy = ['public','unlisted','password','invite','private'].includes(b.privacy) ? b.privacy : 'public';
    let pw = { hash: null, salt: null };
    if (privacy === 'password') { if (!b.password || String(b.password).length < 4) return json(res, 400, { error: '牆密碼至少 4 個字元' }); pw = sec.hashPassword(b.password); }
    const board = { id: sec.id(), slug: b.customSlug ? String(b.customSlug).toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 40) : sec.slugify(b.title) };
    if (db.prepare('SELECT 1 FROM boards WHERE slug=?').get(board.slug)) return json(res, 409, { error: '此網址已被使用' });
    const t = now();
    db.prepare(`INSERT INTO boards(id,slug,title,description,icon,cover_url,theme,layout,privacy,password_hash,password_salt,admin_password_hash,admin_password_salt,owner_profile_id,open_at,close_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(board.id, board.slug, String(b.title).slice(0, 80), String(b.description || '').slice(0, 500),
      String(b.icon || '🧱').slice(0, 8), String(b.cover || '').slice(0, 500), String(b.theme || 'minimal'), String(b.layout || 'masonry'), privacy,
      pw.hash, pw.salt, admin.hash, admin.salt, p.id, b.openAt || null, b.closeAt || null, t, t);
    setSettings(board.id, { ...getSettings(board.id), theme: b.theme || 'minimal', layout: b.layout || 'masonry' });
    db.prepare('INSERT INTO board_members(board_id,profile_id,role,created_at) VALUES(?,?,?,?)').run(board.id, p.id, 'owner', t);
    ['想法', '問題', '分享'].forEach((n, i) => db.prepare('INSERT INTO categories(id,board_id,name,sort_order,created_at) VALUES(?,?,?,?,?)').run(sec.id(), board.id, n, i, t));
    const created = getBoard(board.slug);
    // auto admin session for creator
    const atok = sec.token();
    db.prepare("INSERT INTO board_sessions(id,board_id,kind,token_hash,profile_id,expires_at,created_at) VALUES(?,?,'admin',?,?,?,?)")
      .run(sec.id(), board.id, sec.sha256(atok), p.id, new Date(Date.now() + 7 * 86400e3).toISOString(), t);
    return json(res, 201, { board: boardView(created, req), adminToken: atok });
  }
  // board-scoped
  if (parts[0] === 'api' && parts[1] === 'boards' && parts[2]) {
    const slug = decodeURIComponent(parts[2]);
    const sub = parts[3] || '';
    if (sub === 'unlock' && method === 'POST') {
      const board = getBoard(slug); if (!board) return json(res, 404, { error: '找不到留言牆' });
      const b = await readBody(req);
      if (!sec.rateLimit('unlock:' + req.socket.remoteAddress + ':' + slug, 10, 600e3)) return json(res, 429, { error: '嘗試太頻繁' });
      if (board.privacy === 'password' && sec.verifyPassword(b.password || '', board.password_hash, board.password_salt)) {
        const tok = sec.token();
        db.prepare("INSERT INTO board_sessions(id,board_id,kind,token_hash,expires_at,created_at) VALUES(?,?,'access',?,?,?)")
          .run(sec.id(), board.id, sec.sha256(tok), new Date(Date.now() + 86400e3).toISOString(), now());
        return json(res, 200, { boardToken: tok });
      }
      if (board.privacy === 'invite' && b.invite) {
        const row = db.prepare('SELECT * FROM board_invites WHERE board_id=? AND token_hash=? AND revoked=0').get(board.id, sec.sha256(b.invite));
        if (row && (!row.expires_at || row.expires_at > now())) {
          const tok = sec.token();
          db.prepare("INSERT INTO board_sessions(id,board_id,kind,token_hash,expires_at,created_at) VALUES(?,?,'access',?,?,?)")
            .run(sec.id(), board.id, sec.sha256(tok), new Date(Date.now() + 86400e3).toISOString(), now());
          return json(res, 200, { boardToken: tok });
        }
      }
      return json(res, 401, { error: '密碼或邀請連結不正確' });
    }
    if (sub === 'admin' && parts[4] === 'login' && method === 'POST') {
      const board = getBoard(slug); if (!board) return json(res, 404, { error: '找不到留言牆' });
      const b = await readBody(req);
      if (!sec.rateLimit('admin:' + req.socket.remoteAddress + ':' + slug, 10, 600e3)) return json(res, 429, { error: '嘗試太頻繁' });
      if (!sec.verifyPassword(b.password || '', board.admin_password_hash, board.admin_password_salt)) return json(res, 401, { error: '管理員密碼不正確' });
      const tok = sec.token();
      db.prepare("INSERT INTO board_sessions(id,board_id,kind,token_hash,expires_at,created_at) VALUES(?,?,'admin',?,?,?)")
        .run(sec.id(), board.id, sec.sha256(tok), new Date(Date.now() + 7 * 86400e3).toISOString(), now());
      logMod(board.id, 'admin', 'login', '');
      return json(res, 200, { adminToken: tok });
    }
    const board = requireBoard(req, res, slug); if (!board) return;
    const profile = getProfile(req);
    const admin = isAdmin(req, board);
    // GET board
    if (!sub && method === 'GET') {
      db.prepare('UPDATE boards SET views=views+1 WHERE id=?').run(board.id);
      const cats = db.prepare('SELECT * FROM categories WHERE board_id=? ORDER BY sort_order').all(board.id);
      return json(res, 200, { board: boardView(getBoard(slug), req), categories: cats });
    }
    if (!sub && method === 'PATCH') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      const b = await readBody(req);
      db.prepare(`UPDATE boards SET title=COALESCE(?,title), description=COALESCE(?,description), icon=COALESCE(?,icon),
        cover_url=COALESCE(?,cover_url), theme=COALESCE(?,theme), layout=COALESCE(?,layout), announcement=COALESCE(?,announcement),
        is_locked=COALESCE(?,is_locked), is_archived=COALESCE(?,is_archived), open_at=?, close_at=?, updated_at=? WHERE id=?`)
        .run(b.title ?? null, b.description ?? null, b.icon ?? null, b.cover ?? null, b.theme ?? null, b.layout ?? null, b.announcement ?? null,
          b.isLocked !== undefined ? (b.isLocked ? 1 : 0) : null, b.isArchived !== undefined ? (b.isArchived ? 1 : 0) : null,
          b.openAt !== undefined ? b.openAt : board.open_at, b.closeAt !== undefined ? b.closeAt : board.close_at, now(), board.id);
      if (b.settings) setSettings(board.id, { ...getSettings(board.id), ...b.settings });
      if (b.privacy && ['public','unlisted','password','invite','private'].includes(b.privacy)) {
        let pw = {};
        if (b.privacy === 'password' && b.password) pw = sec.hashPassword(b.password);
        db.prepare('UPDATE boards SET privacy=?, password_hash=COALESCE(?,password_hash), password_salt=COALESCE(?,password_salt) WHERE id=?')
          .run(b.privacy, pw.hash || null, pw.salt || null, board.id);
      }
      logMod(board.id, 'admin', 'board_update', '');
      const v = boardView(getBoard(slug), req);
      rt.broadcast(board.id, 'board_updated', { board: v });
      return json(res, 200, { board: v });
    }
    if (!sub && method === 'DELETE') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      db.prepare('UPDATE boards SET deleted_at=? WHERE id=?').run(now(), board.id);
      rt.broadcast(board.id, 'board_deleted', {});
      return json(res, 200, { ok: true });
    }
    // SSE events (fetch-streaming, headers allowed)
    if (sub === 'events' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(`event: hello\ndata: ${JSON.stringify({ online: rt.presence(board.id) + 1 })}\n\n`);
      const unsub = rt.subscribe(board.id, res, profile?.id);
      req.on('close', unsub);
      return;
    }
    // categories
    if (sub === 'categories' && method === 'POST') {
      if (!admin && !getSettings(board.id).allowDrag) return json(res, 403, { error: '需要管理員權限' });
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      const b = await readBody(req);
      const c = { id: sec.id(), board_id: board.id, name: String(b.name || '新欄位').slice(0, 40), color: b.color || '#6c5ce7', sort_order: 99, created_at: now() };
      db.prepare('INSERT INTO categories(id,board_id,name,color,sort_order,created_at) VALUES(?,?,?,?,?,?)').run(c.id, c.board_id, c.name, c.color, c.sort_order, c.created_at);
      rt.broadcast(board.id, 'categories_changed', {});
      return json(res, 201, { category: c });
    }
    if (sub === 'categories' && parts[4] && method === 'PATCH') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      const b = await readBody(req);
      db.prepare('UPDATE categories SET name=COALESCE(?,name), color=COALESCE(?,color), sort_order=COALESCE(?,sort_order) WHERE id=? AND board_id=?')
        .run(b.name ?? null, b.color ?? null, b.sortOrder ?? null, parts[4], board.id);
      rt.broadcast(board.id, 'categories_changed', {});
      return json(res, 200, { ok: true });
    }
    if (sub === 'categories' && parts[4] && method === 'DELETE') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      db.prepare('UPDATE posts SET category_id=NULL WHERE category_id=?').run(parts[4]);
      db.prepare('DELETE FROM categories WHERE id=? AND board_id=?').run(parts[4], board.id);
      rt.broadcast(board.id, 'categories_changed', {});
      return json(res, 200, { ok: true });
    }
    // posts list with search/filter/sort
    if (sub === 'posts' && method === 'GET') {
      const q = (url.searchParams.get('q') || '').toLowerCase();
      const sort = url.searchParams.get('sort') || 'new';
      const filter = url.searchParams.get('filter') || 'all';
      const tag = url.searchParams.get('tag') || '';
      const category = url.searchParams.get('category') || '';
      const dateFrom = url.searchParams.get('from') || '';
      let rows = db.prepare('SELECT * FROM posts WHERE board_id=? AND deleted_at IS NULL').all(board.id);
      if (!admin) rows = rows.filter(p => !p.is_hidden && (p.status === 'approved' || (profile && p.author_id === profile.id)));
      if (q) rows = rows.filter(p => (p.title + ' ' + p.body_text + ' ' + p.tags_json).toLowerCase().includes(q) ||
        db.prepare("SELECT 1 FROM comments WHERE post_id=? AND body LIKE ?").get(p.id, `%${q}%`) ||
        (() => { const a = db.prepare('SELECT nickname FROM anonymous_profiles WHERE id=?').get(p.author_id); return a && a.nickname.toLowerCase().includes(q); })());
      if (tag) rows = rows.filter(p => JSON.parse(p.tags_json || '[]').includes(tag));
      if (category) rows = rows.filter(p => p.category_id === category);
      if (dateFrom) rows = rows.filter(p => p.created_at >= dateFrom);
      if (filter === 'mine' && profile) rows = rows.filter(p => p.author_id === profile.id);
      if (filter === 'bookmarked' && profile) rows = rows.filter(p => db.prepare('SELECT 1 FROM bookmarks WHERE profile_id=? AND post_id=?').get(profile.id, p.id));
      if (filter === 'withAttachment') rows = rows.filter(p => db.prepare('SELECT 1 FROM post_attachments WHERE post_id=?').get(p.id));
      if (filter === 'withComments') rows = rows.filter(p => db.prepare('SELECT 1 FROM comments WHERE post_id=? AND deleted_at IS NULL').get(p.id));
      const views = rows.map(p => postView(p, profile));
      const by = { new: (a, b) => b.createdAt.localeCompare(a.createdAt), old: (a, b) => a.createdAt.localeCompare(b.createdAt),
        updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt), likes: (a, b) => (b.reactions.reduce((s, r) => s + r.c, 0)) - (a.reactions.reduce((s, r) => s + r.c, 0)),
        comments: (a, b) => b.commentCount - a.commentCount, rating: (a, b) => b.rating - a.rating,
        random: () => Math.random() - 0.5, manual: (a, b) => a.sortOrder - b.sortOrder };
      views.sort((a, b) => (b.isPinned - a.isPinned) || (by[sort] || by.new)(a, b));
      const limit = Math.min(parseInt(url.searchParams.get('limit') || '200'), 500);
      return json(res, 200, { posts: views.slice(0, limit), total: views.length });
    }
    // create post
    if (sub === 'posts' && method === 'POST' && !parts[4]) {
      if (!profile) return json(res, 401, { error: '請先建立身分' });
      if (!canPost(req, board, profile, res)) return;
      const b = await readBody(req);
      const s = getSettings(board.id);
      const cleanHtml = sec.sanitizeHtml(b.bodyHtml || '');
      const text = sec.stripTags(cleanHtml);
      if (!String(b.title || '').trim() && !text && !(b.attachments || []).length && !b.poll) return json(res, 400, { error: '貼文不能是空的' });
      const banned = sec.checkBanned((b.title || '') + ' ' + text, s.bannedWords);
      if (banned) return json(res, 400, { error: `內容包含禁止詞彙` });
      const t = now(); const pid = sec.id();
      const tags = Array.isArray(b.tags) ? b.tags.map(x => String(x).slice(0, 30)).slice(0, 10) : [];
      db.prepare(`INSERT INTO posts(id,board_id,author_id,title,body_html,body_text,color,category_id,tags_json,show_nickname,status,layout_json,event_date,lat,lng,place_name,link_url,sort_order,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(pid, board.id, profile.id, String(b.title || '').slice(0, 120), cleanHtml, text,
        String(b.color || '#ffffff').slice(0, 20), b.categoryId || null, JSON.stringify(tags), b.showNickname === false ? 0 : 1,
        s.requireApproval && !admin ? 'pending' : 'approved', JSON.stringify(b.layout || {}), b.eventDate || null,
        b.lat ?? null, b.lng ?? null, String(b.placeName || '').slice(0, 120), String(b.linkUrl || '').slice(0, 500),
        b.sortOrder ?? Date.now() / 1000, t, t);
      tags.forEach(tg => { try { db.prepare('INSERT INTO tags(id,board_id,name) VALUES(?,?,?)').run(sec.id(), board.id, tg); } catch {} });
      for (const aid of (b.attachmentIds || []).slice(0, 20)) {
        db.prepare('UPDATE post_attachments SET post_id=?, board_id=? WHERE id=? AND post_id=?').run(pid, board.id, aid, 'pending:' + profile.id);
      }
      if (b.poll && b.poll.question && Array.isArray(b.poll.options) && b.poll.options.length >= 2) {
        const pollId = sec.id();
        db.prepare('INSERT INTO polls(id,post_id,question,allow_multi,ends_at,created_at) VALUES(?,?,?,?,?,?)').run(pollId, pid, String(b.poll.question).slice(0, 200), b.poll.allowMulti ? 1 : 0, b.poll.endsAt || null, t);
        b.poll.options.slice(0, 10).forEach((o, i) => db.prepare('INSERT INTO poll_options(id,poll_id,text,sort_order) VALUES(?,?,?,?)').run(sec.id(), pollId, String(o).slice(0, 100), i));
      }
      const post = postView(db.prepare('SELECT * FROM posts WHERE id=?').get(pid), profile);
      rt.broadcast(board.id, 'post_created', { post });
      // mentions
      const mentions = text.match(/@([^\s@]{1,30})/g) || [];
      mentions.forEach(m => {
        const name = m.slice(1);
        const target = db.prepare('SELECT * FROM anonymous_profiles WHERE nickname=?').get(name);
        if (target && target.id !== profile.id) notify(target.id, board.id, 'mention', `有人在貼文中提及你`, pid);
      });
      return json(res, 201, { post });
    }
    // upload
    if (sub === 'upload' && method === 'POST') {
      if (!profile) return json(res, 401, { error: '請先建立身分' });
      const s = getSettings(board.id);
      if (!s.allowUploads) return json(res, 403, { error: '管理員已關閉上傳' });
      const b = await readBody(req);
      const mime = String(b.mime || '');
      const info = sec.MIME_ALLOW[mime];
      if (!info) return json(res, 400, { error: '不支援的檔案類型' });
      const buf = Buffer.from(String(b.dataBase64 || ''), 'base64');
      const max = (s.maxUploadMB || 10) * 1024 * 1024;
      if (!buf.length || buf.length > max) return json(res, 400, { error: `檔案大小需在 ${s.maxUploadMB}MB 以內` });
      const aid = sec.id(); const stored = aid + info[0];
      fs.writeFileSync(path.join(UPLOADS, stored), buf);
      db.prepare('INSERT INTO post_attachments(id,post_id,board_id,filename,mime,size,stored_name,kind,created_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(aid, b.postId || ('pending:' + profile.id), board.id, String(b.filename || '檔案').slice(0, 120), mime, buf.length, stored, info[1], now());
      return json(res, 201, { attachment: { id: aid, filename: b.filename, mime, size: buf.length, kind: info[1], url: `/uploads/${stored}` } });
    }
    // post by id
    if (sub === 'posts' && parts[4]) {
      const postId = parts[4]; const action = parts[5] || '';
      const post = db.prepare('SELECT * FROM posts WHERE id=? AND board_id=?').get(postId, board.id);
      if (!post || post.deleted_at) return json(res, 404, { error: '找不到貼文' });
      const own = profile && profile.id === post.author_id;
      if (!action && method === 'PATCH') {
        if (!own && !admin) return json(res, 403, { error: '只能編輯自己的貼文' });
        if (post.is_locked && !admin) return json(res, 403, { error: '貼文已鎖定' });
        const b = await readBody(req);
        db.prepare('INSERT INTO post_history(id,post_id,editor_id,snapshot_json,created_at) VALUES(?,?,?,?,?)')
          .run(sec.id(), postId, profile?.id || 'admin', JSON.stringify({ title: post.title, bodyHtml: post.body_html, color: post.color }), now());
        const cleanHtml = b.bodyHtml !== undefined ? sec.sanitizeHtml(b.bodyHtml) : post.body_html;
        db.prepare(`UPDATE posts SET title=COALESCE(?,title), body_html=?, body_text=?, color=COALESCE(?,color),
          category_id=?, tags_json=COALESCE(?,tags_json), show_nickname=COALESCE(?,show_nickname),
          layout_json=COALESCE(?,layout_json), event_date=?, lat=?, lng=?, place_name=COALESCE(?,place_name),
          link_url=COALESCE(?,link_url), sort_order=COALESCE(?,sort_order), updated_at=? WHERE id=?`)
          .run(b.title ?? null, cleanHtml, sec.stripTags(cleanHtml), b.color ?? null,
            b.categoryId !== undefined ? b.categoryId : post.category_id,
            b.tags ? JSON.stringify(b.tags) : null, b.showNickname !== undefined ? (b.showNickname ? 1 : 0) : null,
            b.layout ? JSON.stringify(b.layout) : null, b.eventDate !== undefined ? b.eventDate : post.event_date,
            b.lat !== undefined ? b.lat : post.lat, b.lng !== undefined ? b.lng : post.lng, b.placeName ?? null,
            b.linkUrl ?? null, b.sortOrder ?? null, now(), postId);
        for (const aid of (b.attachmentIds || [])) db.prepare('UPDATE post_attachments SET post_id=? WHERE id=?').run(postId, aid);
        const v = postView(db.prepare('SELECT * FROM posts WHERE id=?').get(postId), profile);
        rt.broadcast(board.id, 'post_updated', { post: v });
        return json(res, 200, { post: v });
      }
      if (!action && method === 'DELETE') {
        if (!own && !admin) return json(res, 403, { error: '只能刪除自己的貼文' });
        db.prepare('UPDATE posts SET deleted_at=? WHERE id=?').run(now(), postId);
        if (admin && !own) { logMod(board.id, 'admin', 'post_delete', postId); notify(post.author_id, board.id, 'removed', '你的貼文已被管理員移除', postId); }
        rt.broadcast(board.id, 'post_deleted', { postId });
        return json(res, 200, { ok: true });
      }
      if (action === 'admin' && method === 'POST') {
        if (!admin) return json(res, 403, { error: '需要管理員權限' });
        const b = await readBody(req);
        const map = { pin: ['is_pinned', 1], unpin: ['is_pinned', 0], hide: ['is_hidden', 1], unhide: ['is_hidden', 0], lock: ['is_locked', 1], unlock: ['is_locked', 0], lockComments: ['comments_locked', 1], unlockComments: ['comments_locked', 0], approve: ['status', 'approved'], reject: ['status', 'rejected'] };
        if (b.action === 'restore') { db.prepare('UPDATE posts SET deleted_at=NULL WHERE id=?').run(postId); }
        else if (map[b.action]) { db.prepare(`UPDATE posts SET ${map[b.action][0]}=? WHERE id=?`).run(map[b.action][1], postId); if (b.action === 'approve') notify(post.author_id, board.id, 'approved', '你的貼文已審核通過', postId); }
        else return json(res, 400, { error: '未知操作' });
        logMod(board.id, 'admin', 'post_' + b.action, postId);
        const v = postView(db.prepare('SELECT * FROM posts WHERE id=?').get(postId), profile);
        rt.broadcast(board.id, 'post_updated', { post: v });
        return json(res, 200, { post: v });
      }
      if (action === 'bookmark' && method === 'POST') {
        if (!profile) return json(res, 401, { error: '請先建立身分' });
        const exists = db.prepare('SELECT 1 FROM bookmarks WHERE profile_id=? AND post_id=?').get(profile.id, postId);
        if (exists) db.prepare('DELETE FROM bookmarks WHERE profile_id=? AND post_id=?').run(profile.id, postId);
        else db.prepare('INSERT INTO bookmarks(profile_id,post_id,created_at) VALUES(?,?,?)').run(profile.id, postId, now());
        return json(res, 200, { bookmarked: !exists });
      }
      if (action === 'report' && method === 'POST') {
        const b = await readBody(req);
        db.prepare('INSERT INTO reports(id,board_id,target_type,target_id,reporter_id,reason,created_at) VALUES(?,?,?,?,?,?,?)')
          .run(sec.id(), board.id, 'post', postId, profile?.id || null, String(b.reason || '').slice(0, 300), now());
        rt.broadcast(board.id, 'report_created', {});
        return json(res, 201, { ok: true });
      }
      if (action === 'reactions' && method === 'POST') {
        if (!profile) return json(res, 401, { error: '請先建立身分' });
        const b = await readBody(req);
        const kind = b.kind || 'emoji'; const value = String(b.value || '❤️').slice(0, 10);
        if (kind === 'rating') {
          const v = Math.max(1, Math.min(5, parseInt(value) || 0));
          const old = db.prepare("SELECT * FROM reactions WHERE post_id=? AND profile_id=? AND kind='rating'").get(postId, profile.id);
          if (old) db.prepare('UPDATE posts SET rating_sum=rating_sum-?+? WHERE id=?').run(parseInt(old.value), v, postId);
          else db.prepare('UPDATE posts SET rating_sum=rating_sum+?, rating_count=rating_count+1 WHERE id=?').run(v, postId);
          db.prepare("INSERT INTO reactions(id,post_id,profile_id,kind,value,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(post_id,profile_id,kind) DO UPDATE SET value=excluded.value")
            .run(sec.id(), postId, profile.id, 'rating', String(v), now());
        } else {
          const old = db.prepare('SELECT * FROM reactions WHERE post_id=? AND profile_id=? AND kind=?').get(postId, profile.id, kind);
          if (old && old.value === value) db.prepare('DELETE FROM reactions WHERE id=?').run(old.id);
          else db.prepare('INSERT INTO reactions(id,post_id,profile_id,kind,value,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(post_id,profile_id,kind) DO UPDATE SET value=excluded.value')
            .run(sec.id(), postId, profile.id, kind, value, now());
        }
        if (post.author_id !== profile.id) notify(post.author_id, board.id, 'reaction', '有人對你的貼文表達了反應', postId);
        const v = postView(db.prepare('SELECT * FROM posts WHERE id=?').get(postId), profile);
        rt.broadcast(board.id, 'post_updated', { post: v });
        return json(res, 200, { post: v });
      }
      if (action === 'poll' && parts[6] === 'vote' && method === 'POST') {
        if (!profile) return json(res, 401, { error: '請先建立身分' });
        const b = await readBody(req);
        const poll = db.prepare('SELECT * FROM polls WHERE post_id=?').get(postId);
        if (!poll) return json(res, 404, { error: '找不到投票' });
        if (poll.ends_at && poll.ends_at < now()) return json(res, 403, { error: '投票已結束' });
        const opt = db.prepare('SELECT * FROM poll_options WHERE id=? AND poll_id=?').get(b.optionId, poll.id);
        if (!opt) return json(res, 400, { error: '選項不存在' });
        const mine = db.prepare('SELECT * FROM poll_votes WHERE poll_id=? AND option_id=? AND profile_id=?').get(poll.id, opt.id, profile.id);
        if (mine) db.prepare('DELETE FROM poll_votes WHERE id=?').run(mine.id);
        else {
          if (!poll.allow_multi) db.prepare('DELETE FROM poll_votes WHERE poll_id=? AND profile_id=?').run(poll.id, profile.id);
          db.prepare('INSERT INTO poll_votes(id,poll_id,option_id,profile_id,created_at) VALUES(?,?,?,?,?)').run(sec.id(), poll.id, opt.id, profile.id, now());
        }
        const v = postView(db.prepare('SELECT * FROM posts WHERE id=?').get(postId), profile);
        rt.broadcast(board.id, 'post_updated', { post: v });
        return json(res, 200, { post: v });
      }
      // comments
      if (action === 'comments' && method === 'GET') {
        const rows = db.prepare('SELECT * FROM comments WHERE post_id=? AND deleted_at IS NULL ORDER BY created_at ASC').all(postId);
        return json(res, 200, { comments: rows.map(c => commentView(c, profile)) });
      }
      if (action === 'comments' && method === 'POST' && !parts[6]) {
        if (!profile) return json(res, 401, { error: '請先建立身分' });
        const s = getSettings(board.id);
        if (!s.allowComments) return json(res, 403, { error: '留言已關閉' });
        if (post.comments_locked) return json(res, 403, { error: '此貼文已關閉留言' });
        if (!sec.rateLimit('comment:' + profile.id, 120, 3600e3)) return json(res, 429, { error: '留言太頻繁' });
        const b = await readBody(req);
        const body = String(b.body || '').trim().slice(0, 3000);
        if (!body && !b.imageUrl) return json(res, 400, { error: '留言不能是空的' });
        if (sec.checkBanned(body, s.bannedWords)) return json(res, 400, { error: '內容包含禁止詞彙' });
        const cid = sec.id(); const t = now();
        db.prepare('INSERT INTO comments(id,post_id,board_id,author_id,parent_id,body,image_url,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
          .run(cid, postId, board.id, profile.id, b.parentId || null, body, String(b.imageUrl || '').slice(0, 500), t, t);
        const c = commentView(db.prepare('SELECT * FROM comments WHERE id=?').get(cid), profile);
        rt.broadcast(board.id, 'comment_created', { postId, comment: c });
        if (post.author_id !== profile.id) notify(post.author_id, board.id, 'comment', '有人回覆了你的貼文', postId);
        if (b.parentId) {
          const parent = db.prepare('SELECT * FROM comments WHERE id=?').get(b.parentId);
          if (parent && parent.author_id !== profile.id) notify(parent.author_id, board.id, 'reply', '有人回覆了你的留言', postId);
        }
        (body.match(/@([^\s@]{1,30})/g) || []).forEach(m => {
          const target = db.prepare('SELECT * FROM anonymous_profiles WHERE nickname=?').get(m.slice(1));
          if (target && target.id !== profile.id) notify(target.id, board.id, 'mention', '有人在留言中提及你', postId);
        });
        return json(res, 201, { comment: c });
      }
      if (action === 'comments' && parts[6]) {
        const cid = parts[6]; const cact = parts[7] || '';
        const comment = db.prepare('SELECT * FROM comments WHERE id=? AND post_id=? AND deleted_at IS NULL').get(cid, postId);
        if (!comment) return json(res, 404, { error: '找不到留言' });
        const cown = profile && profile.id === comment.author_id;
        if (!cact && method === 'PATCH') {
          if (!cown && !admin) return json(res, 403, { error: '只能編輯自己的留言' });
          const b = await readBody(req);
          db.prepare('UPDATE comments SET body=?, updated_at=? WHERE id=?').run(String(b.body || '').slice(0, 3000), now(), cid);
          const c = commentView(db.prepare('SELECT * FROM comments WHERE id=?').get(cid), profile);
          rt.broadcast(board.id, 'comment_updated', { postId, comment: c });
          return json(res, 200, { comment: c });
        }
        if (!cact && method === 'DELETE') {
          if (!cown && !admin) return json(res, 403, { error: '只能刪除自己的留言' });
          db.prepare('UPDATE comments SET deleted_at=? WHERE id=?').run(now(), cid);
          rt.broadcast(board.id, 'comment_deleted', { postId, commentId: cid });
          return json(res, 200, { ok: true });
        }
        if (cact === 'like' && method === 'POST') {
          if (!profile) return json(res, 401, { error: '請先建立身分' });
          const ex = db.prepare('SELECT 1 FROM comment_likes WHERE comment_id=? AND profile_id=?').get(cid, profile.id);
          if (ex) db.prepare('DELETE FROM comment_likes WHERE comment_id=? AND profile_id=?').run(cid, profile.id);
          else db.prepare('INSERT INTO comment_likes(comment_id,profile_id) VALUES(?,?)').run(cid, profile.id);
          const c = commentView(db.prepare('SELECT * FROM comments WHERE id=?').get(cid), profile);
          rt.broadcast(board.id, 'comment_updated', { postId, comment: c });
          return json(res, 200, { comment: c });
        }
        if (cact === 'report' && method === 'POST') {
          const b = await readBody(req);
          db.prepare('INSERT INTO reports(id,board_id,target_type,target_id,reporter_id,reason,created_at) VALUES(?,?,?,?,?,?,?)')
            .run(sec.id(), board.id, 'comment', cid, profile?.id || null, String(b.reason || '').slice(0, 300), now());
          return json(res, 201, { ok: true });
        }
      }
    }
    // drafts
    if (sub === 'draft' && method === 'GET') {
      if (!profile) return json(res, 401, { error: '請先建立身分' });
      const d = db.prepare('SELECT * FROM drafts WHERE profile_id=? AND board_id=?').get(profile.id, board.id);
      return json(res, 200, { draft: d ? JSON.parse(d.data_json) : null });
    }
    if (sub === 'draft' && method === 'PUT') {
      if (!profile) return json(res, 401, { error: '請先建立身分' });
      const b = await readBody(req);
      db.prepare('INSERT INTO drafts(id,profile_id,board_id,data_json,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(profile_id,board_id) DO UPDATE SET data_json=excluded.data_json, updated_at=excluded.updated_at')
        .run(sec.id(), profile.id, board.id, JSON.stringify(b.data || {}), now());
      return json(res, 200, { ok: true });
    }
    // notifications
    if (sub === 'notifications' && method === 'GET') {
      if (!profile) return json(res, 401, { error: '請先建立身分' });
      const rows = db.prepare('SELECT * FROM notifications WHERE profile_id=? ORDER BY created_at DESC LIMIT 100').all(profile.id);
      return json(res, 200, { notifications: rows, unread: rows.filter(r => !r.is_read).length });
    }
    if (sub === 'notifications' && parts[4] === 'read-all' && method === 'POST') {
      if (!profile) return json(res, 401, { error: '請先建立身分' });
      db.prepare('UPDATE notifications SET is_read=1 WHERE profile_id=?').run(profile.id);
      return json(res, 200, { ok: true });
    }
    if (sub === 'notifications' && parts[4] && method === 'DELETE') {
      if (!profile) return json(res, 401, { error: '請先建立身分' });
      db.prepare('DELETE FROM notifications WHERE id=? AND profile_id=?').run(parts[4], profile.id);
      return json(res, 200, { ok: true });
    }
    // invites (admin)
    if (sub === 'invites' && method === 'POST') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      const b = await readBody(req);
      const tok = sec.token();
      const exp = b.hours ? new Date(Date.now() + b.hours * 3600e3).toISOString() : null;
      db.prepare('INSERT INTO board_invites(id,board_id,token_hash,expires_at,created_at) VALUES(?,?,?,?,?)').run(sec.id(), board.id, sec.sha256(tok), exp, now());
      return json(res, 201, { inviteToken: tok, expiresAt: exp });
    }
    if (sub === 'invites' && method === 'GET') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      return json(res, 200, { invites: db.prepare('SELECT id, expires_at, revoked, created_at FROM board_invites WHERE board_id=? ORDER BY created_at DESC').all(board.id) });
    }
    if (sub === 'invites' && parts[4] && method === 'DELETE') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      db.prepare('UPDATE board_invites SET revoked=1 WHERE id=? AND board_id=?').run(parts[4], board.id);
      return json(res, 200, { ok: true });
    }
    // admin data
    if (sub === 'admin' && parts[4] === 'data' && method === 'GET') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      const posts = db.prepare('SELECT * FROM posts WHERE board_id=? ORDER BY created_at DESC').all(board.id);
      const stats = {
        online: rt.presence(board.id), views: board.views,
        posts: posts.filter(p => !p.deleted_at).length,
        pending: posts.filter(p => p.status === 'pending' && !p.deleted_at).length,
        trash: posts.filter(p => p.deleted_at).length,
        comments: db.prepare('SELECT COUNT(*) c FROM comments WHERE board_id=? AND deleted_at IS NULL').get(board.id).c,
        reactions: db.prepare('SELECT COUNT(*) c FROM reactions r JOIN posts p ON p.id=r.post_id WHERE p.board_id=?').get(board.id).c,
        reports: db.prepare("SELECT COUNT(*) c FROM reports WHERE board_id=? AND status='open'").get(board.id).c,
        storageBytes: db.prepare('SELECT COALESCE(SUM(size),0) s FROM post_attachments WHERE board_id=?').get(board.id).s
      };
      const daily = db.prepare("SELECT substr(created_at,1,10) d, COUNT(*) c FROM posts WHERE board_id=? GROUP BY d ORDER BY d DESC LIMIT 14").all(board.id);
      return json(res, 200, { stats, daily,
        posts: posts.map(p => ({ ...postView(p, profile), deleted: !!p.deleted_at })),
        reports: db.prepare('SELECT * FROM reports WHERE board_id=? ORDER BY created_at DESC').all(board.id),
        logs: db.prepare('SELECT * FROM moderation_logs WHERE board_id=? ORDER BY created_at DESC LIMIT 100').all(board.id),
        members: db.prepare('SELECT m.*, p.nickname, p.avatar_emoji FROM board_members m JOIN anonymous_profiles p ON p.id=m.profile_id WHERE m.board_id=?').all(board.id)
      });
    }
    if (sub === 'admin' && parts[4] === 'report' && parts[5] && method === 'POST') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      const b = await readBody(req);
      db.prepare('UPDATE reports SET status=? WHERE id=?').run(b.status === 'resolved' ? 'resolved' : 'dismissed', parts[5]);
      return json(res, 200, { ok: true });
    }
    if (sub === 'admin' && parts[4] === 'clear' && method === 'POST') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      db.prepare('UPDATE posts SET deleted_at=? WHERE board_id=? AND deleted_at IS NULL').run(now(), board.id);
      logMod(board.id, 'admin', 'board_clear', '');
      rt.broadcast(board.id, 'board_cleared', {});
      return json(res, 200, { ok: true });
    }
    if (sub === 'admin' && parts[4] === 'ban' && method === 'POST') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      const b = await readBody(req);
      const until = b.hours ? new Date(Date.now() + b.hours * 3600e3).toISOString() : null;
      db.prepare('UPDATE anonymous_profiles SET banned_until=? WHERE id=?').run(until, b.profileId);
      logMod(board.id, 'admin', until ? 'ban' : 'unban', b.profileId);
      return json(res, 200, { ok: true });
    }
    if (sub === 'admin' && parts[4] === 'member' && method === 'POST') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      const b = await readBody(req);
      const target = db.prepare('SELECT * FROM anonymous_profiles WHERE nickname=?').get(String(b.nickname || ''));
      if (!target) return json(res, 404, { error: '找不到此暱稱的使用者（需先造訪過本站）' });
      db.prepare('INSERT INTO board_members(board_id,profile_id,role,created_at) VALUES(?,?,?,?) ON CONFLICT(board_id,profile_id) DO UPDATE SET role=excluded.role')
        .run(board.id, target.id, b.role === 'admin' ? 'admin' : 'member', now());
      return json(res, 200, { ok: true });
    }
    // export
    if (sub === 'export' && method === 'GET') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      const fmt = url.searchParams.get('format') || 'json';
      const posts = db.prepare('SELECT * FROM posts WHERE board_id=? AND deleted_at IS NULL ORDER BY created_at').all(board.id).map(p => postView(p, profile));
      const comments = db.prepare('SELECT * FROM comments WHERE board_id=? AND deleted_at IS NULL ORDER BY created_at').all(board.id).map(c => commentView(c, profile));
      if (fmt === 'csv') {
        const esc = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
        const csv = '﻿標題,作者,內容,標籤,建立時間,留言數\n' + posts.map(p => [p.title, p.author.nickname, p.bodyText, p.tags.join(' '), p.createdAt, p.commentCount].map(esc).join(',')).join('\n');
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${board.slug}.csv"` });
        return res.end(csv);
      }
      if (fmt === 'html') {
        const html = `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>${sec.escapeHtml(board.title)}</title><style>body{font-family:sans-serif;max-width:800px;margin:24px auto;padding:0 16px}.p{border:1px solid #ddd;border-radius:12px;padding:16px;margin:12px 0}</style></head><body><h1>${sec.escapeHtml(board.title)}</h1>` +
          posts.map(p => `<div class="p"><h3>${sec.escapeHtml(p.title)}</h3><div>${p.bodyHtml}</div><small>${sec.escapeHtml(p.author.nickname)} · ${p.createdAt}</small></div>`).join('') + '</body></html>';
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Disposition': `attachment; filename="${board.slug}.html"` });
        return res.end(html);
      }
      const backup = { version: 1, exportedAt: now(), board: { title: board.title, description: board.description, icon: board.icon, theme: board.theme, layout: board.layout }, settings: getSettings(board.id), categories: db.prepare('SELECT * FROM categories WHERE board_id=?').all(board.id), posts, comments };
      db.prepare('INSERT INTO board_backups(id,board_id,filename,created_at) VALUES(?,?,?,?)').run(sec.id(), board.id, board.slug + '.json', now());
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${board.slug}-backup.json"` });
      return res.end(JSON.stringify(backup, null, 2));
    }
    if (sub === 'import' && method === 'POST') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      const b = await readBody(req);
      const data = b.backup; if (!data || !Array.isArray(data.posts)) return json(res, 400, { error: '備份檔格式不正確' });
      let count = 0;
      for (const p of data.posts.slice(0, 500)) {
        const pid = sec.id(); const t = p.createdAt || now();
        db.prepare(`INSERT INTO posts(id,board_id,author_id,title,body_html,body_text,color,tags_json,show_nickname,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(pid, board.id, profile?.id || 'import', String(p.title || '').slice(0, 120), sec.sanitizeHtml(p.bodyHtml || ''), sec.stripTags(p.bodyHtml || ''), String(p.color || '#fff'), JSON.stringify(p.tags || []), 1, 'approved', t, t);
        count++;
      }
      rt.broadcast(board.id, 'board_cleared', {});
      return json(res, 200, { imported: count });
    }
    if (sub === 'duplicate' && method === 'POST') {
      if (!admin) return json(res, 403, { error: '需要管理員權限' });
      if (!profile) return json(res, 401, { error: '請先建立身分' });
      const b = await readBody(req);
      const adminPw = sec.hashPassword(b.adminPassword || 'change-me-123');
      const nid = sec.id(), slug = sec.slugify(board.title + ' copy'); const t = now();
      db.prepare(`INSERT INTO boards(id,slug,title,description,icon,theme,layout,privacy,admin_password_hash,admin_password_salt,owner_profile_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(nid, slug, board.title + '（複本）', board.description, board.icon, board.theme, board.layout, 'public', adminPw.hash, adminPw.salt, profile.id, t, t);
      setSettings(nid, getSettings(board.id));
      const catMap = {};
      db.prepare('SELECT * FROM categories WHERE board_id=?').all(board.id).forEach(c => { const nc = sec.id(); catMap[c.id] = nc; db.prepare('INSERT INTO categories(id,board_id,name,color,sort_order,created_at) VALUES(?,?,?,?,?,?)').run(nc, nid, c.name, c.color, c.sort_order, t); });
      if (!b.templateOnly) db.prepare('SELECT * FROM posts WHERE board_id=? AND deleted_at IS NULL').all(board.id).forEach(p => {
        db.prepare(`INSERT INTO posts(id,board_id,author_id,title,body_html,body_text,color,category_id,tags_json,show_nickname,status,layout_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(sec.id(), nid, p.author_id, p.title, p.body_html, p.body_text, p.color, catMap[p.category_id] || null, p.tags_json, p.show_nickname, 'approved', p.layout_json, p.created_at, p.updated_at);
      });
      return json(res, 201, { slug });
    }
    return json(res, 404, { error: '找不到此操作' });
  }
  // uploads
  if (parts[0] === 'uploads' && parts[1] && method === 'GET') {
    const att = db.prepare('SELECT * FROM post_attachments WHERE stored_name=?').get(parts[1]);
    if (!att) return json(res, 404, { error: '找不到檔案' });
    const board = db.prepare('SELECT * FROM boards WHERE id=?').get(att.board_id);
    if (board && (board.privacy === 'password' || board.privacy === 'private' || board.privacy === 'invite')) {
      const tok = url.searchParams.get('t');
      const fakeReq = { headers: { 'x-board-token': tok || '', 'x-admin-token': tok || '' } };
      if (!hasBoardAccess(fakeReq, board) && !isAdmin(fakeReq, board)) return json(res, 403, { error: '需要權限' });
    }
    const file = path.join(UPLOADS, path.basename(parts[1]));
    if (!fs.existsSync(file)) return json(res, 404, { error: '檔案不存在' });
    res.writeHead(200, { 'Content-Type': att.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(att.filename)}`, 'Cache-Control': 'private, max-age=3600' });
    return fs.createReadStream(file).pipe(res);
  }
  // static
  const filePath = url.pathname === '/' ? '/index.html' : url.pathname;
  const full = path.join(PUBLIC, path.normalize(filePath).replace(/^(\.\.[/\\])+/, ''));
  if (full.startsWith(PUBLIC) && fs.existsSync(full) && fs.statSync(full).isFile()) {
    const ext = path.extname(full);
    const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin' });
    return fs.createReadStream(full).pipe(res);
  }
  // SPA fallback for /b/:slug
  if (method === 'GET' && !url.pathname.startsWith('/api/')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return fs.createReadStream(path.join(PUBLIC, 'index.html')).pipe(res);
  }
  return json(res, 404, { error: '找不到頁面' });
}
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    // CSRF guard: mutations must carry our custom header or be same-origin fetch
    if (['POST','PATCH','PUT','DELETE'].includes(req.method) && url.pathname.startsWith('/api/') && req.headers['x-requested-with'] !== 'wallnote') {
      return json(res, 403, { error: 'CSRF 驗證失敗' });
    }
    await handle(req, res, url);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) json(res, 500, { error: '伺服器發生錯誤，請稍後再試' });
  }
});
server.listen(PORT, () => console.log(`牆語 WallNote 已啟動：http://localhost:${PORT}`));
module.exports = { server };
