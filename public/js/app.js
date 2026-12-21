import { api, store, headers, uploadUrl, toast, esc, timeAgo, renderMath, embedHtml } from './api.js';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const THEMES = [['minimal','極簡純白','#f4f5f7'],['midnight','深夜黑色','#171b26'],['starry','星空宇宙','#1a2145'],['ocean','海洋藍','#bae6fd'],['forest','森林綠','#dcfce7'],['milktea','奶茶色系','#f3e5d3'],['sakura','粉嫩櫻花','#ffe4ee'],['japanese','日系文青','#f0eadb'],['blackboard','黑板教室','#2d4237'],['gridpaper','方格筆記紙','#e8eef7'],['neon','霓虹科技','#12122a'],['morandi','莫蘭迪色系','#e3ded3']];
const AVATARS = ['🙂','😀','😎','🤓','🦊','🐱','🐶','🐼','🦉','🌟','🍀','🚀','🎧','📚','⚽','🍰'];
const COLORS = ['#6c5ce7','#e84393','#00b894','#0984e3','#fdcb6e','#e17055','#00cec9','#636e72'];
const EMOJIS = '😀 😂 😍 🤔 👍 👎 ❤️ 🔥 🎉 👏 🙏 💡 📌 ✅ ❌ ⭐ 🌈 🍀 🚀 📚 ✏️ 🎵 ⚽ 🍰 ☕ 🌙 ☀️ 💬 ❓ ❗ 💯 🫶 🤝 👀 🧠 🎨 📷'.split(' ');
const RANDOM_NAMES = ['星空旅人','晨光','小魚','月亮郵差','雲朵','青鳥','慢慢來','夜貓子','山茶花','拾光者','小宇宙','風的孩子'];

let state = { slug: null, board: null, categories: [], posts: [], layout: 'masonry', editingPost: null,
  attachments: [], pollOn: false, mdMode: false, commentsCache: {}, openComments: new Set(),
  presentIdx: 0, carouselTimer: null, canvas: { scale: 1, x: 0, y: 0 }, connectFrom: null, map: null, markers: [] };
let esAbort = null, reconnectTimer = null;

// ---------- 通用 ----------
function openModal(id) { $('#' + id).classList.remove('hidden'); }
function closeModal(id) { $('#' + id).classList.add('hidden'); }
$$('[data-close]').forEach(b => b.addEventListener('click', () => closeModal(b.dataset.close)));
$$('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) m.classList.add('hidden'); }));
function slugFromPath() { const m = location.pathname.match(/^\/b\/([^/]+)/); return m ? decodeURIComponent(m[1]) : null; }

// ---------- 外觀 ----------
function applyPrefs() {
  const p = store.prefs;
  document.body.dataset.theme = p.theme || 'minimal';
  let mode = p.mode || 'light';
  if (mode === 'system') mode = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.body.dataset.mode = mode;
  document.documentElement.style.setProperty('--radius', (p.radius ?? 16) + 'px');
  document.documentElement.style.setProperty('--gap', (p.gap ?? 16) + 'px');
  document.documentElement.style.setProperty('--font', p.fontScale ?? 100);
  document.body.classList.toggle('no-anim', p.anim === false);
  const bg = $('#bgLayer');
  if (p.bgImage) bg.style.backgroundImage = `url("${p.bgImage}")`;
  else if (p.bgColor) bg.style.background = p.bgColor;
  else bg.style.background = '';
  bg.style.filter = `blur(${p.bgBlur || 0}px) brightness(${p.bgBrightness || 100}%)`;
  $$('#themeGrid .theme-cell').forEach(c => c.classList.toggle('sel', c.dataset.theme === (p.theme || 'minimal')));
  $$('[data-mode]').forEach(c => c.classList.toggle('sel', c.dataset.mode === (p.mode || 'light')));
}
function buildThemeUI() {
  $('#themeGrid').innerHTML = THEMES.map(([k, n, c]) => `<div class="theme-cell" data-theme="${k}"><div class="sw" style="background:${c}"></div>${n}</div>`).join('');
  $$('#themeGrid .theme-cell').forEach(c => c.addEventListener('click', () => { const p = store.prefs; p.theme = c.dataset.theme; store.prefs = p; applyPrefs(); }));
  $$('[data-mode]').forEach(c => c.addEventListener('click', () => { const p = store.prefs; p.mode = c.dataset.mode; store.prefs = p; applyPrefs(); }));
  const opts = THEMES.map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
  $('#cbTheme').innerHTML = opts; $('#abTheme').innerHTML = opts;
  const bind = (id, key, num) => $(id).addEventListener('input', e => { const p = store.prefs; p[key] = num ? +e.target.value : e.target.value; store.prefs = p; applyPrefs(); });
  bind('#bgBlur', 'bgBlur', 1); bind('#bgBrightness', 'bgBrightness', 1); bind('#fontScale', 'fontScale', 1);
  bind('#radiusScale', 'radius', 1); bind('#gapScale', 'gap', 1);
  $('#bgApply').addEventListener('click', () => { const p = store.prefs; p.bgImage = $('#bgImage').value.trim(); p.bgColor = $('#bgColor').value; store.prefs = p; applyPrefs(); toast('背景已套用'); });
  $('#bgClear').addEventListener('click', () => { const p = store.prefs; delete p.bgImage; delete p.bgColor; store.prefs = p; applyPrefs(); });
  $('#animToggle').addEventListener('change', e => { const p = store.prefs; p.anim = e.target.checked; store.prefs = p; applyPrefs(); });
  $('#pushBtn').addEventListener('click', async () => {
    if (!('Notification' in window)) return toast('此瀏覽器不支援推播通知');
    const r = await Notification.requestPermission(); toast(r === 'granted' ? '推播通知已啟用' : '未取得通知權限');
  });
  $('#themeBtn').addEventListener('click', () => openModal('themeModal'));
}

// ---------- 身分 ----------
function buildIdentityUI() {
  $('#avatarPick').innerHTML = AVATARS.map(a => `<button type="button" class="pick" data-av="${a}">${a}</button>`).join('');
  $('#colorPick').innerHTML = COLORS.map(c => `<button type="button" class="pick" data-col="${c}" style="background:${c}"></button>`).join('');
  let selAv = '🙂', selCol = COLORS[0];
  const mark = () => { $$('#avatarPick .pick').forEach(b => b.classList.toggle('sel', b.dataset.av === selAv)); $$('#colorPick .pick').forEach(b => b.classList.toggle('sel', b.dataset.col === selCol)); };
  $$('#avatarPick .pick').forEach(b => b.addEventListener('click', () => { selAv = b.dataset.av; mark(); }));
  $$('#colorPick .pick').forEach(b => b.addEventListener('click', () => { selCol = b.dataset.col; mark(); }));
  mark();
  $('#randomName').addEventListener('click', () => { $('#nickInput').value = RANDOM_NAMES[Math.floor(Math.random() * RANDOM_NAMES.length)] + Math.floor(Math.random() * 90 + 10); $('#anonCheck').checked = false; });
  $('#identitySave').addEventListener('click', async () => {
    const nickname = $('#nickInput').value.trim(); const anonymous = $('#anonCheck').checked;
    if (!anonymous && !nickname) return toast('請輸入暱稱，或勾選完全匿名');
    try {
      let idn;
      if (store.identity) {
        const r = await api('/api/identity', { method: 'PATCH', body: { nickname, avatar: selAv, color: selCol, anonymous } });
        idn = { ...store.identity, ...r };
      } else {
        idn = await api('/api/identity', { method: 'POST', body: { nickname, avatar: selAv, color: selCol, anonymous } });
      }
      if ($('#rememberCheck').checked) store.identity = idn; else sessionStorage.setItem('wn_identity_tmp', JSON.stringify(idn)), store.identity = idn;
      updateAvatar(); closeModal('identityModal'); toast('身分設定完成');
      if (state.slug && !state.board) loadBoard(); else if (state.board) refreshPosts();
    } catch (e) { toast(e.message); }
  });
  $('#avatarBtn').addEventListener('click', () => {
    const idn = store.identity;
    if (idn) { $('#nickInput').value = idn.anonymous ? '' : idn.nickname; $('#anonCheck').checked = !!idn.anonymous; selAv = idn.avatar || '🙂'; selCol = idn.color || COLORS[0]; mark(); }
    openModal('identityModal');
  });
}
function updateAvatar() { const idn = store.identity; $('#myAvatar').textContent = idn ? (idn.avatar || '🙂') : '🙂'; }
async function ensureIdentity() {
  if (store.identity) { try { await api('/api/identity/me'); return true; } catch { store.identity = null; } }
  openModal('identityModal'); return false;
}

// ---------- 首頁 ----------
async function loadHome() {
  state.slug = null; state.board = null; stopRealtime();
  $('#homeView').classList.remove('hidden'); $('#boardView').classList.add('hidden');
  $('#boardHead').classList.add('hidden'); $('#fab').classList.add('hidden');
  ['#onlineBadge','#searchBtn','#sortSel','#layoutSel','#notifBtn','#shareBtn','#qrBtn','#toolsBtn','#adminBtn'].forEach(s => $(s).classList.add('hidden'));
  try {
    const { boards } = await api('/api/boards');
    $('#boardList').innerHTML = boards.map(b => `<div class="board-card" data-slug="${esc(b.slug)}"><div class="bi">${esc(b.icon)}</div><h3>${esc(b.title)}</h3><p class="muted">${esc(b.description || '')}</p><span class="muted small">👁 ${b.views} · 🟢 ${b.online}</span></div>`).join('');
    $('#boardListEmpty').classList.toggle('hidden', boards.length > 0);
    $$('#boardList .board-card').forEach(c => c.addEventListener('click', () => goBoard(c.dataset.slug)));
  } catch (e) { toast(e.message); }
}
function goBoard(slug) { history.pushState({}, '', '/b/' + encodeURIComponent(slug)); route(); }
$('#createBoardBtn').addEventListener('click', async () => { if (await ensureIdentity()) openModal('createModal'); });
$('#joinBtn').addEventListener('click', () => {
  const v = prompt('貼上留言牆網址或輸入代碼：'); if (!v) return;
  const m = v.match(/\/b\/([^/?#]+)/); goBoard(m ? decodeURIComponent(m[1]) : v.trim());
});
$('#cbPrivacy').addEventListener('change', e => $('#cbPasswordWrap').classList.toggle('hidden', e.target.value !== 'password'));
$('#cbCreate').addEventListener('click', async () => {
  try {
    const body = { title: $('#cbTitle').value.trim(), description: $('#cbDesc').value, icon: $('#cbIcon').value || '🧱',
      layout: $('#cbLayout').value, theme: $('#cbTheme').value, privacy: $('#cbPrivacy').value,
      password: $('#cbPassword').value, customSlug: $('#cbSlug').value.trim() || undefined,
      adminPassword: $('#cbAdminPassword').value,
      openAt: $('#cbOpenAt').value ? new Date($('#cbOpenAt').value).toISOString() : undefined,
      closeAt: $('#cbCloseAt').value ? new Date($('#cbCloseAt').value).toISOString() : undefined };
    const r = await api('/api/boards', { method: 'POST', body });
    store.setBoardToken(r.board.slug, r.adminToken, 'admin');
    store.addMyBoard(r.board.slug, r.board.title);
    closeModal('createModal'); toast('留言牆建立成功！'); goBoard(r.board.slug);
  } catch (e) { toast(e.message); }
});

// ---------- 留言牆載入 ----------
async function loadBoard() {
  const slug = state.slug;
  $('#homeView').classList.add('hidden'); $('#boardView').classList.remove('hidden');
  try {
    const r = await api(`/api/boards/${encodeURIComponent(slug)}`, { slug });
    state.board = r.board; state.categories = r.categories || [];
    state.layout = store.prefs['layout_' + slug] || r.board.layout || 'masonry';
    store.addRecent(slug, r.board.title);
    renderBoardHead(); renderCategories(); await refreshPosts(); startRealtime(); loadNotifBadge();
  } catch (e) {
    if (e.status === 403) {
      $('#unlockHint').textContent = e.data.needAccess === 'private' ? '這是私人留言牆，僅管理員可進入。請用管理員登入。' : '請輸入牆密碼，或使用邀請連結。';
      openModal('unlockModal');
      if (e.data.needAccess === 'private') { closeModal('unlockModal'); openModal('adminLoginModal'); }
    } else if (e.status === 404) { toast('找不到這面留言牆'); loadHome(); }
    else toast(e.message);
  }
}
$('#unlockGo').addEventListener('click', async () => {
  try {
    const r = await api(`/api/boards/${encodeURIComponent(state.slug)}/unlock`, { method: 'POST', body: { password: $('#unlockPassword').value, invite: new URLSearchParams(location.search).get('invite') } });
    store.setBoardToken(state.slug, r.boardToken, 'board'); closeModal('unlockModal'); loadBoard();
  } catch (e) { toast(e.message); }
});
function renderBoardHead() {
  const b = state.board;
  $('#boardHead').classList.remove('hidden');
  $('#boardTitle').textContent = `${b.icon} ${b.title}`;
  $('#boardDesc').textContent = b.description || '';
  document.title = `${b.title}｜牆語 WallNote`;
  ['#onlineBadge','#searchBtn','#sortSel','#layoutSel','#notifBtn','#shareBtn','#qrBtn','#toolsBtn','#adminBtn'].forEach(s => $(s).classList.remove('hidden'));
  $('#fab').classList.remove('hidden');
  $('#layoutSel').value = state.layout;
  const ann = $('#announceBar');
  if (b.announcement) { ann.textContent = '📢 ' + b.announcement; ann.classList.remove('hidden'); } else ann.classList.add('hidden');
  if (b.settings?.theme) { const p = store.prefs; if (!p.themeLocked) { document.body.dataset.theme = b.settings.theme; } }
}
function renderCategories() {
  const opts = state.categories.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  $('#postCategory').innerHTML = '<option value="">不分類</option>' + opts;
  $('#categoryFilter').innerHTML = '<option value="">全部分類</option>' + opts;
}
async function refreshPosts() {
  if (!state.board) return;
  const params = new URLSearchParams({ sort: $('#sortSel').value || 'new', filter: $('#filterSel')?.value || 'all' });
  const q = $('#searchInput')?.value.trim(); if (q) params.set('q', q);
  const cat = $('#categoryFilter')?.value; if (cat) params.set('category', cat);
  const from = $('#dateFrom')?.value; if (from) params.set('from', from);
  if (state.activeTag) params.set('tag', state.activeTag);
  const r = await api(`/api/boards/${encodeURIComponent(state.slug)}/posts?${params}`, { slug: state.slug });
  state.posts = r.posts; renderPosts(); renderTagBar();
}
function renderTagBar() {
  const tags = [...new Set(state.posts.flatMap(p => p.tags || []))];
  $('#tagBar').innerHTML = tags.map(t => `<button class="tag-chip ${state.activeTag === t ? 'active' : ''}" data-tag="${esc(t)}">#${esc(t)}</button>`).join('');
  $$('#tagBar .tag-chip').forEach(c => c.addEventListener('click', () => { state.activeTag = state.activeTag === c.dataset.tag ? '' : c.dataset.tag; refreshPosts(); }));
}

// ---------- 即時同步（fetch 串流 SSE，自動重連補齊） ----------
async function startRealtime() {
  stopRealtime();
  const slug = state.slug;
  const ctrl = new AbortController(); esAbort = ctrl;
  try {
    const res = await fetch(`/api/boards/${encodeURIComponent(slug)}/events`, { headers: headers(slug), signal: ctrl.signal });
    if (!res.ok || !res.body) throw new Error('realtime failed');
    $('#connBar').classList.add('hidden');
    const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const ev = (chunk.match(/^event: (.+)$/m) || [])[1];
        const dataLine = (chunk.match(/^data: (.+)$/m) || [])[1];
        if (ev && dataLine) { try { onRealtime(ev, JSON.parse(dataLine)); } catch {} }
      }
    }
    throw new Error('closed');
  } catch (e) {
    if (ctrl.signal.aborted) return;
    $('#connBar').classList.remove('hidden');
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(async () => { await refreshPosts().catch(() => {}); startRealtime(); }, 2500);
  }
}
function stopRealtime() { if (esAbort) esAbort.abort(); esAbort = null; clearTimeout(reconnectTimer); }
function onRealtime(ev, data) {
  if (ev === 'presence' || ev === 'hello') { $('#onlineCount').textContent = data.online ?? 0; return; }
  if (ev === 'ping') return;
  if (ev === 'post_created') {
    if (!state.posts.find(p => p.id === data.post.id)) { state.posts.unshift(data.post); renderPosts(); }
  } else if (ev === 'post_updated') {
    const i = state.posts.findIndex(p => p.id === data.post.id);
    if (i >= 0) state.posts[i] = data.post; else state.posts.unshift(data.post);
    renderPosts();
  } else if (ev === 'post_deleted') {
    state.posts = state.posts.filter(p => p.id !== data.postId); renderPosts();
  } else if (ev === 'comment_created' || ev === 'comment_updated' || ev === 'comment_deleted') {
    const p = state.posts.find(x => x.id === data.postId);
    if (p && ev === 'comment_created') p.commentCount++;
    if (p && ev === 'comment_deleted') p.commentCount = Math.max(0, p.commentCount - 1);
    if (state.openComments.has(data.postId)) loadComments(data.postId);
    renderPosts();
  } else if (ev === 'board_updated') { state.board = data.board; renderBoardHead(); toast('留言牆設定已更新'); }
  else if (ev === 'board_deleted') { toast('留言牆已被刪除'); loadHome(); }
  else if (ev === 'board_cleared' || ev === 'categories_changed') { loadBoard(); }
  else if (ev === 'notification') {
    const me = store.identity;
    if (me && data.profileId === me.profileId) {
      loadNotifBadge();
      if (store.prefs.notifPref !== false) {
        toast('🔔 ' + data.notification.text);
        if (Notification?.permission === 'granted') new Notification('牆語 WallNote', { body: data.notification.text });
      }
    }
  } else if (ev === 'report_created') { if (state.board?.isAdmin) toast('🚨 有新的檢舉'); }
}

// ---------- 貼文渲染 ----------
function attachmentsHtml(p) {
  if (!p.attachments?.length) return '';
  return `<div class="attach-media">${p.attachments.map(a => {
    const url = uploadUrl(a.url, state.slug);
    if (a.kind === 'image') return `<img src="${url}" alt="${esc(a.filename)}" loading="lazy">`;
    if (a.kind === 'video') return `<video src="${url}" controls preload="metadata"></video>`;
    if (a.kind === 'audio') return `<audio src="${url}" controls></audio>`;
    const icon = { pdf: '📄', doc: '📝', sheet: '📊', slide: '📽️', zip: '🗜️', text: '📃' }[a.kind] || '📎';
    return `<a class="attach-file" href="${url}" target="_blank" rel="noopener">${icon} ${esc(a.filename)} <span class="muted small">${(a.size / 1024).toFixed(1)} KB · 下載</span></a>`;
  }).join('')}</div>`;
}
function pollHtml(p) {
  if (!p.poll) return '';
  const total = p.poll.options.reduce((s, o) => s + o.votes, 0) || 0;
  return `<div class="poll"><b>📊 ${esc(p.poll.question)}</b> <span class="muted small">共 ${total} 票${p.poll.allowMulti ? ' · 可複選' : ''}</span>
    ${p.poll.options.map(o => { const pct = total ? Math.round(o.votes / total * 100) : 0;
      return `<div class="poll-opt ${o.mine ? 'mine' : ''}" data-poll="${p.id}" data-opt="${o.id}"><div class="bar" style="width:${pct}%"></div><span>${o.mine ? '✓ ' : ''}${esc(o.text)} — ${o.votes} 票 (${pct}%)</span></div>`; }).join('')}</div>`;
}
function postCard(p, opts = {}) {
  const s = state.board?.settings || {};
  const emojiCounts = {};
  (p.reactions || []).filter(r => r.kind === 'emoji').forEach(r => emojiCounts[r.value] = r.c);
  const myEmoji = (p.myReactions || []).find(r => r.kind === 'emoji')?.value;
  const pro = (p.reactions || []).find(r => r.kind === 'procon' && r.value === 'pro')?.c || 0;
  const con = (p.reactions || []).find(r => r.kind === 'procon' && r.value === 'con')?.c || 0;
  const myProCon = (p.myReactions || []).find(r => r.kind === 'procon')?.value;
  const myRating = +(p.myReactions || []).find(r => r.kind === 'rating')?.value || 0;
  const long = (p.bodyText || '').length > 600;
  const pos = state.layout === 'canvas' && p.layout?.x !== undefined ? `style="--card:${esc(p.color)};left:${p.layout.x}px;top:${p.layout.y}px;z-index:${p.layout.z || 1}"` : `style="--card:${esc(p.color)}"`;
  return `<article class="post" data-id="${p.id}" ${pos} draggable="${state.layout === 'shelf' ? 'true' : 'false'}">
    <div class="post-head">
      <div class="post-avatar" style="--c:${esc(p.author.color)}">${esc(p.author.avatar)}</div>
      <div><div class="post-author">${esc(p.author.nickname)} ${p.isPinned ? '<span class="pin-badge">📌 置頂</span>' : ''} ${p.status === 'pending' ? '<span class="pending-badge">待審核</span>' : ''} ${p.isHidden ? '<span class="pending-badge">已隱藏</span>' : ''}</div>
      <div class="post-time">${timeAgo(p.createdAt)}${p.updatedAt !== p.createdAt ? ' · 已編輯 ' + timeAgo(p.updatedAt) : ''}${p.categoryName ? ' · ' + esc(p.categoryName) : ''}${p.eventDate ? ' · 📅 ' + esc(p.eventDate) : ''}${p.placeName ? ' · 📍 ' + esc(p.placeName) : ''}</div></div>
      <div class="post-menu"><button class="icon-btn menu-btn" data-menu="${p.id}">⋯</button><div class="menu-pop hidden" id="menu-${p.id}">
        ${p.mine ? `<button data-act="edit">✏️ 編輯</button><button data-act="delete">🗑️ 刪除</button>` : ''}
        <button data-act="copy">📄 複製貼文</button><button data-act="share">🔗 分享／複製網址</button>
        <button data-act="bookmark">${p.bookmarked ? '⭐ 取消收藏' : '☆ 收藏'}</button>
        <button data-act="fullscreen">⛶ 全螢幕閱讀</button>
        <button data-act="color">🎨 變更顏色</button>
        <button data-act="report">🚨 檢舉</button>
        ${state.board?.isAdmin ? `<button data-act="pin">${p.isPinned ? '取消置頂' : '📌 置頂'}</button><button data-act="hide">${p.isHidden ? '取消隱藏' : '隱藏'}</button><button data-act="lock">${p.isLocked ? '解鎖貼文' : '鎖定貼文'}</button><button data-act="lockComments">${p.commentsLocked ? '開放留言' : '關閉留言'}</button><button data-act="adminDelete">🗑️ 管理員刪除</button>` : ''}
      </div></div>
    </div>
    ${p.title ? `<h3 class="post-title">${esc(p.title)}</h3>` : ''}
    <div class="post-body ${long ? 'clamped' : ''}">${p.bodyHtml || ''}</div>
    ${long ? `<button class="link-btn expand-btn" data-expand="${p.id}">展開全文</button>` : ''}
    ${embedHtml(p.linkUrl)}${attachmentsHtml(p)}${pollHtml(p)}
    ${p.tags?.length ? `<div class="post-tags">${p.tags.map(t => `<span class="ptag" data-tag="${esc(t)}">#${esc(t)}</span>`).join('')}</div>` : ''}
    <div class="post-actions">
      ${(s.reactions || ['❤️','👍','😂','😮','😢','🔥','👏']).map(e => `<button class="react-btn ${myEmoji === e ? 'mine' : ''}" data-react="${p.id}" data-val="${e}">${e}${emojiCounts[e] ? ' ' + emojiCounts[e] : ''}</button>`).join('')}
      <button class="react-btn" data-custom-emoji="${p.id}" title="自訂 Emoji">＋😀</button>
      ${s.enableProCon ? `<button class="react-btn ${myProCon === 'pro' ? 'mine' : ''}" data-procon="${p.id}" data-val="pro">👍 贊成 ${pro}</button><button class="react-btn ${myProCon === 'con' ? 'mine' : ''}" data-procon="${p.id}" data-val="con">👎 反對 ${con}</button>` : ''}
      ${s.enableRating ? `<span title="星級評分">${[1,2,3,4,5].map(n => `<button class="star-btn ${(myRating || Math.round(p.rating)) >= n ? 'on' : ''}" data-rate="${p.id}" data-val="${n}">★</button>`).join('')}<span class="muted small">${p.rating ? p.rating + ' (' + p.ratingCount + ')' : ''}</span></span>` : ''}
      <button class="react-btn" data-comments="${p.id}">💬 ${p.commentCount}</button>
    </div>
    <div class="comments ${state.openComments.has(p.id) ? '' : 'hidden'}" id="comments-${p.id}"></div>
  </article>`;
}
function renderPosts() {
  const wrap = $('#postsWrap');
  const layout = state.layout;
  wrap.className = layout;
  $('#mapArea').classList.toggle('hidden', layout !== 'map');
  wrap.classList.toggle('hidden', layout === 'map');
  $('#canvasTools').classList.toggle('hidden', layout !== 'canvas');
  $('#emptyWall').classList.toggle('hidden', state.posts.length > 0);
  let posts = [...state.posts];
  if (layout === 'timeline') posts.sort((a, b) => (a.eventDate || a.createdAt).localeCompare(b.eventDate || b.createdAt));
  if (layout === 'shelf') {
    const cols = [{ id: '', name: '未分類' }, ...state.categories];
    wrap.innerHTML = cols.map(c => `<div class="shelf-col" data-col="${c.id}"><h3>${esc(c.name)} <span class="muted small">${posts.filter(p => (p.categoryId || '') === c.id).length}</span></h3>${posts.filter(p => (p.categoryId || '') === c.id).map(p => postCard(p)).join('')}</div>`).join('');
    bindShelfDrag();
  } else if (layout === 'canvas') {
    posts.forEach((p, i) => { if (p.layout?.x === undefined) p.layout = { x: 20 + (i % 4) * 280, y: 20 + Math.floor(i / 4) * 240, z: i }; });
    const lines = posts.flatMap(p => (p.layout?.connections || []).map(tid => {
      const t = posts.find(x => x.id === tid); if (!t) return '';
      return `<line x1="${p.layout.x + 130}" y1="${p.layout.y + 60}" x2="${(t.layout?.x || 0) + 130}" y2="${(t.layout?.y || 0) + 60}" stroke="#6c5ce7" stroke-width="2" marker-end="url(#arr)"/>`;
    })).join('');
    wrap.innerHTML = `<svg id="canvasSvg" width="100%" height="100%"><defs><marker id="arr" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="#6c5ce7"/></marker></defs>${lines}</svg>` + posts.map(p => postCard(p)).join('');
    bindCanvas();
  } else if (layout === 'map') {
    renderMap(posts);
  } else {
    wrap.innerHTML = posts.map(p => postCard(p)).join('');
  }
  bindPostEvents();
  $$('#postsWrap .post-body').forEach(renderMath);
  state.openComments.forEach(id => loadComments(id));
}
function bindPostEvents() {
  $$('.menu-btn').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); const m = $('#menu-' + b.dataset.menu); const was = m.classList.contains('hidden'); $$('.menu-pop').forEach(x => x.classList.add('hidden')); if (was) m.classList.remove('hidden'); }));
  document.addEventListener('click', () => $$('.menu-pop').forEach(x => x.classList.add('hidden')), { once: true });
  $$('.menu-pop button').forEach(b => b.addEventListener('click', () => postAction(b.closest('.post').dataset.id, b.dataset.act)));
  $$('[data-react]').forEach(b => b.addEventListener('click', () => react(b.dataset.react, 'emoji', b.dataset.val)));
  $$('[data-procon]').forEach(b => b.addEventListener('click', () => react(b.dataset.procon, 'procon', b.dataset.val)));
  $$('[data-rate]').forEach(b => b.addEventListener('click', () => react(b.dataset.rate, 'rating', b.dataset.val)));
  $$('[data-custom-emoji]').forEach(b => b.addEventListener('click', () => { const e = prompt('輸入自訂 Emoji：'); if (e) react(b.dataset.customEmoji, 'emoji', e.trim().slice(0, 4)); }));
  $$('[data-poll]').forEach(o => o.addEventListener('click', async () => {
    if (!await ensureIdentity()) return;
    try { const r = await api(`/api/boards/${state.slug}/posts/${o.dataset.poll}/poll/vote`, { method: 'POST', slug: state.slug, body: { optionId: o.dataset.opt } }); replacePost(r.post); } catch (e) { toast(e.message); }
  }));
  $$('[data-comments]').forEach(b => b.addEventListener('click', () => toggleComments(b.dataset.comments)));
  $$('[data-expand]').forEach(b => b.addEventListener('click', () => { const el = b.previousElementSibling; el.classList.toggle('clamped'); el.style.maxHeight = el.classList.contains('clamped') ? '220px' : 'none'; el.style.overflow = el.classList.contains('clamped') ? 'hidden' : 'visible'; b.textContent = el.classList.contains('clamped') ? '展開全文' : '收合'; }));
  $$('.ptag').forEach(t => t.addEventListener('click', () => { state.activeTag = t.dataset.tag; refreshPosts(); }));
  $$('.post-body.clamped').forEach(el => { el.style.maxHeight = '220px'; el.style.overflow = 'hidden'; });
}
function replacePost(p) { const i = state.posts.findIndex(x => x.id === p.id); if (i >= 0) state.posts[i] = p; renderPosts(); }
async function react(postId, kind, value) {
  if (!await ensureIdentity()) return;
  try { const r = await api(`/api/boards/${state.slug}/posts/${postId}/reactions`, { method: 'POST', slug: state.slug, body: { kind, value } }); replacePost(r.post); }
  catch (e) { toast(e.message); }
}
async function postAction(id, act) {
  const p = state.posts.find(x => x.id === id); if (!p) return;
  try {
    if (act === 'edit') openEditor(p);
    else if (act === 'delete' || act === 'adminDelete') { if (confirm('確定刪除這篇貼文？（管理員可在垃圾桶復原）')) { await api(`/api/boards/${state.slug}/posts/${id}`, { method: 'DELETE', slug: state.slug }); toast('已刪除'); } }
    else if (act === 'copy') { if (!await ensureIdentity()) return; const r = await api(`/api/boards/${state.slug}/posts`, { method: 'POST', slug: state.slug, body: { title: p.title, bodyHtml: p.bodyHtml, color: p.color, tags: p.tags, linkUrl: p.linkUrl } }); toast('已複製貼文'); }
    else if (act === 'share') { const url = `${location.origin}/b/${state.slug}#post-${id}`; await navigator.clipboard.writeText(url).catch(() => {}); if (navigator.share) navigator.share({ title: p.title || state.board.title, url }).catch(() => {}); toast('貼文網址已複製'); }
    else if (act === 'bookmark') { if (!await ensureIdentity()) return; const r = await api(`/api/boards/${state.slug}/posts/${id}/bookmark`, { method: 'POST', slug: state.slug }); p.bookmarked = r.bookmarked; renderPosts(); }
    else if (act === 'fullscreen') { $('#postDetail').innerHTML = postCard(p); bindPostEvents(); renderMath($('#postDetail')); openModal('postModal'); }
    else if (act === 'color') { const c = prompt('輸入顏色（例如 #ffe4ee）：', p.color); if (c) { const r = await api(`/api/boards/${state.slug}/posts/${id}`, { method: 'PATCH', slug: state.slug, body: { color: c } }); replacePost(r.post); } }
    else if (act === 'report') { const reason = prompt('檢舉原因：'); if (reason !== null) { await api(`/api/boards/${state.slug}/posts/${id}/report`, { method: 'POST', slug: state.slug, body: { reason } }); toast('已送出檢舉，管理員會處理'); } }
    else if (['pin','hide','lock','lockComments'].includes(act)) {
      const map = { pin: p.isPinned ? 'unpin' : 'pin', hide: p.isHidden ? 'unhide' : 'hide', lock: p.isLocked ? 'unlock' : 'lock', lockComments: p.commentsLocked ? 'unlockComments' : 'lockComments' };
      const r = await api(`/api/boards/${state.slug}/posts/${id}/admin`, { method: 'POST', slug: state.slug, body: { action: map[act] } }); replacePost(r.post);
    }
  } catch (e) { toast(e.message); }
}
// ---------- 留言 ----------
async function toggleComments(postId) {
  if (state.openComments.has(postId)) { state.openComments.delete(postId); renderPosts(); return; }
  state.openComments.add(postId); renderPosts(); await loadComments(postId);
}
async function loadComments(postId) {
  const box = $('#comments-' + postId); if (!box) return;
  try {
    const r = await api(`/api/boards/${state.slug}/posts/${postId}/comments`, { slug: state.slug });
    state.commentsCache[postId] = r.comments;
    box.innerHTML = renderCommentTree(postId, r.comments, null) + commentForm(postId, null);
    bindCommentEvents(postId);
  } catch (e) { box.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
}
function commentForm(postId, parentId) {
  return `<div class="c-form" data-form="${postId}" data-parent="${parentId || ''}">
    <input placeholder="${parentId ? '回覆留言…' : '寫下留言…（可用 @暱稱 提及）'}">
    <button class="btn small" data-cimg title="附加圖片">🖼️</button>
    <button class="btn small primary" data-csend>送出</button></div>`;
}
function renderCommentTree(postId, comments, parentId) {
  const list = comments.filter(c => (c.parentId || null) === parentId);
  if (!list.length && !parentId) return '<p class="muted small">還沒有留言，搶頭香吧。</p>';
  return list.map(c => `<div>
    <div class="comment"><div class="c-av" style="--c:${esc(c.author.color)}">${esc(c.author.avatar)}</div>
      <div class="c-body"><div class="c-meta"><b>${esc(c.author.nickname)}</b> · ${timeAgo(c.createdAt)}</div>
      <div>${esc(c.body)}</div>${c.imageUrl ? `<img class="c-img" src="${uploadUrl(c.imageUrl, state.slug)}" alt="留言圖片">` : ''}
      <div class="c-acts"><button data-clike="${c.id}">❤️ ${c.likes}</button><button data-creply="${c.id}">回覆</button>
      ${c.mine ? `<button data-cedit="${c.id}">編輯</button><button data-cdel="${c.id}">刪除</button>` : ''}
      <button data-creport="${c.id}">檢舉</button></div>
      <div id="reply-${c.id}"></div></div></div>
    <div class="c-children">${renderCommentTree(postId, comments, c.id)}</div></div>`).join('');
}
function bindCommentEvents(postId) {
  const box = $('#comments-' + postId); if (!box) return;
  const bindForm = form => {
    form.querySelector('[data-csend]').addEventListener('click', async () => {
      if (!await ensureIdentity()) return;
      const input = form.querySelector('input'); const body = input.value.trim();
      if (!body && !form.dataset.image) return toast('留言不能是空的');
      try {
        await api(`/api/boards/${state.slug}/posts/${postId}/comments`, { method: 'POST', slug: state.slug, body: { body, parentId: form.dataset.parent || undefined, imageUrl: form.dataset.image || '' } });
        input.value = ''; form.dataset.image = ''; loadComments(postId);
      } catch (e) { toast(e.message); }
    });
    form.querySelector('input').addEventListener('keydown', e => { if (e.key === 'Enter') form.querySelector('[data-csend]').click(); });
    form.querySelector('[data-cimg]').addEventListener('click', async () => {
      if (!await ensureIdentity()) return;
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = async () => { const f = inp.files[0]; if (!f) return; const att = await uploadFile(f, postId); form.dataset.image = att.url; toast('圖片已附加'); };
      inp.click();
    });
  };
  box.querySelectorAll('.c-form').forEach(bindForm);
  box.querySelectorAll('[data-clike]').forEach(b => b.addEventListener('click', async () => { if (!await ensureIdentity()) return; await api(`/api/boards/${state.slug}/posts/${postId}/comments/${b.dataset.clike}/like`, { method: 'POST', slug: state.slug }).catch(e => toast(e.message)); loadComments(postId); }));
  box.querySelectorAll('[data-creply]').forEach(b => b.addEventListener('click', () => { const slot = $('#reply-' + b.dataset.creply); slot.innerHTML = commentForm(postId, b.dataset.creply); bindForm(slot.querySelector('.c-form')); slot.querySelector('input').focus(); }));
  box.querySelectorAll('[data-cedit]').forEach(b => b.addEventListener('click', async () => { const c = state.commentsCache[postId].find(x => x.id === b.dataset.cedit); const body = prompt('編輯留言：', c.body); if (body !== null) { await api(`/api/boards/${state.slug}/posts/${postId}/comments/${b.dataset.cedit}`, { method: 'PATCH', slug: state.slug, body: { body } }).catch(e => toast(e.message)); loadComments(postId); } }));
  box.querySelectorAll('[data-cdel]').forEach(b => b.addEventListener('click', async () => { if (confirm('刪除這則留言？')) { await api(`/api/boards/${state.slug}/posts/${postId}/comments/${b.dataset.cdel}`, { method: 'DELETE', slug: state.slug }).catch(e => toast(e.message)); loadComments(postId); } }));
  box.querySelectorAll('[data-creport]').forEach(b => b.addEventListener('click', async () => { const reason = prompt('檢舉原因：'); if (reason !== null) { await api(`/api/boards/${state.slug}/posts/${postId}/comments/${b.dataset.creport}/report`, { method: 'POST', slug: state.slug, body: { reason } }); toast('已送出檢舉'); } }));
}
// ---------- 分欄拖曳 / 畫布 / 地圖 ----------
function bindShelfDrag() {
  $$('#postsWrap .post').forEach(card => {
    card.addEventListener('dragstart', e => e.dataTransfer.setData('text/plain', card.dataset.id));
  });
  $$('.shelf-col').forEach(col => {
    col.addEventListener('dragover', e => e.preventDefault());
    col.addEventListener('drop', async e => {
      e.preventDefault(); const id = e.dataTransfer.getData('text/plain');
      try { const r = await api(`/api/boards/${state.slug}/posts/${id}`, { method: 'PATCH', slug: state.slug, body: { categoryId: col.dataset.col || null } }); replacePost(r.post); toast('已移動到新欄位'); }
      catch (err) { toast(err.message + '（移動自己的貼文或需管理員）'); }
    });
  });
}
function bindCanvas() {
  const wrap = $('#postsWrap');
  let pan = null;
  wrap.addEventListener('pointerdown', e => { if (e.target === wrap || e.target.id === 'canvasSvg') pan = { x: e.clientX, y: e.clientY, sx: state.canvas.x, sy: state.canvas.y }; });
  wrap.addEventListener('pointermove', e => { if (pan) { state.canvas.x = pan.sx + (e.clientX - pan.x); state.canvas.y = pan.sy + (e.clientY - pan.y); applyCanvasTransform(); } });
  wrap.addEventListener('pointerup', () => pan = null);
  $$('#postsWrap .post').forEach(card => {
    let drag = null;
    card.addEventListener('pointerdown', e => {
      if (e.target.closest('button') || e.target.closest('a') || e.target.closest('.comments')) return;
      if (state.connectFrom !== null) { handleConnect(card.dataset.id); return; }
      drag = { x: e.clientX, y: e.clientY, ox: card.offsetLeft, oy: card.offsetTop };
      card.setPointerCapture(e.pointerId);
    });
    card.addEventListener('pointermove', e => { if (drag) { card.style.left = (drag.ox + (e.clientX - drag.x) / state.canvas.scale) + 'px'; card.style.top = (drag.oy + (e.clientY - drag.y) / state.canvas.scale) + 'px'; } });
    card.addEventListener('pointerup', async () => {
      if (!drag) return; drag = null;
      const p = state.posts.find(x => x.id === card.dataset.id);
      const layout = { ...(p.layout || {}), x: card.offsetLeft, y: card.offsetTop, z: Date.now() % 100000 };
      try { const r = await api(`/api/boards/${state.slug}/posts/${card.dataset.id}`, { method: 'PATCH', slug: state.slug, body: { layout } }); p.layout = r.post.layout; renderPosts(); }
      catch (err) { toast(err.message); }
    });
  });
  applyCanvasTransform();
}
function applyCanvasTransform() {
  $$('#postsWrap .post').forEach(c => { /* 位置已用 left/top，縮放以字體與寬度呈現 */ c.style.width = (260 * state.canvas.scale) + 'px'; });
}
async function handleConnect(targetId) {
  if (state.connectFrom === 'pick') { state.connectFrom = targetId; toast('已選起點，請點另一篇貼文建立連接線'); return; }
  const from = state.posts.find(p => p.id === state.connectFrom); state.connectFrom = null;
  $('#connectBtn').textContent = '🔗 連接線';
  if (!from || from.id === targetId) return;
  const layout = { ...(from.layout || {}), connections: [...new Set([...(from.layout?.connections || []), targetId])] };
  try { const r = await api(`/api/boards/${state.slug}/posts/${from.id}`, { method: 'PATCH', slug: state.slug, body: { layout } }); from.layout = r.post.layout; renderPosts(); toast('連接線已建立'); }
  catch (e) { toast(e.message); }
}
$('#zoomIn').addEventListener('click', () => { state.canvas.scale = Math.min(2, state.canvas.scale + 0.15); applyCanvasTransform(); });
$('#zoomOut').addEventListener('click', () => { state.canvas.scale = Math.max(0.5, state.canvas.scale - 0.15); applyCanvasTransform(); });
$('#zoomReset').addEventListener('click', () => { state.canvas = { scale: 1, x: 0, y: 0 }; applyCanvasTransform(); });
$('#connectBtn').addEventListener('click', () => { state.connectFrom = 'pick'; $('#connectBtn').textContent = '請點第一篇貼文…'; toast('連接線模式：依序點兩篇貼文'); });
function renderMap(posts) {
  const area = $('#mapArea');
  if (!window.L) { area.innerHTML = '<p class="muted" style="padding:16px">地圖元件載入失敗，請檢查網路後重新整理。地點貼文：' + posts.filter(p => p.placeName).map(p => esc(p.placeName)).join('、') + '</p>'; return; }
  if (!state.map) {
    state.map = L.map(area).setView([23.7, 121], 7);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(state.map);
    state.map.on('click', async e => {
      if (!await ensureIdentity()) return;
      openEditor(null);
      state.pendingLatLng = e.latlng;
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${e.latlng.lat}&lon=${e.latlng.lng}`).then(x => x.json()).catch(() => null);
      if (r?.display_name) $('#postPlace').value = r.display_name.slice(0, 80);
      toast('已在點選位置新增貼文（不會公開你的實際位置）');
    });
  }
  state.markers.forEach(m => m.remove()); state.markers = [];
  posts.filter(p => p.lat && p.lng).forEach(p => {
    const m = L.marker([p.lat, p.lng]).addTo(state.map).bindPopup(`<b>${esc(p.title || p.bodyText.slice(0, 40))}</b><br>${esc(p.author.nickname)}`);
    m.on('click', () => { $('#postDetail').innerHTML = postCard(p); bindPostEvents(); openModal('postModal'); });
    state.markers.push(m);
  });
  setTimeout(() => state.map.invalidateSize(), 100);
}

// ---------- 編輯器 ----------
function mdToHtml(md) {
  let h = esc(md);
  h = h.replace(/^### (.+)$/gm, '<h3>$1</h3>').replace(/^## (.+)$/gm, '<h2>$1</h2>').replace(/^# (.+)$/gm, '<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*(.+?)\*/g, '<i>$1</i>').replace(/~~(.+?)~~/g, '<s>$1</s>')
    .replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\[(.+?)\]\((https?:[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/^- (.+)$/gm, '<li>$1</li>').replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');
  return h.split(/\n{2,}/).map(b => b.startsWith('<h') || b.startsWith('<li') || b.startsWith('<blockquote') ? b : `<p>${b.replace(/\n/g, '<br>')}</p>`).join('');
}
async function openEditor(post) {
  if (!await ensureIdentity()) return;
  state.editingPost = post || null; state.attachments = []; state.pollOn = false; state.mdMode = false;
  $('#editorTitle').textContent = post ? '✏️ 編輯貼文' : '✏️ 新增貼文';
  $('#postSubmit').textContent = post ? '儲存修改' : '發布';
  $('#postTitle').value = post?.title || '';
  $('#postBody').innerHTML = post?.bodyHtml || '';
  $('#postMd').classList.add('hidden'); $('#postBody').classList.remove('hidden');
  $('#postColor').value = post?.color || '#ffffff';
  $('#postCategory').value = post?.categoryId || '';
  $('#postTags').value = (post?.tags || []).join(', ');
  $('#postShowNick').checked = post ? post.showNickname : true;
  $('#postLink').value = post?.linkUrl || '';
  $('#postDate').value = post?.eventDate || '';
  $('#postPlace').value = post?.placeName || '';
  $('#pollEditor').classList.add('hidden'); $('#drawWrap').classList.add('hidden'); $('#previewWrap').classList.add('hidden');
  renderAttachList();
  if (!post) {
    try {
      const r = await api(`/api/boards/${state.slug}/draft`, { slug: state.slug });
      if (r.draft && (r.draft.title || r.draft.bodyHtml)) {
        $('#postTitle').value = r.draft.title || ''; $('#postBody').innerHTML = r.draft.bodyHtml || '';
        $('#postTags').value = r.draft.tags || ''; $('#draftHint').textContent = '已還原自動儲存的草稿';
      } else $('#draftHint').textContent = '';
    } catch {}
  }
  openModal('editorModal');
  setTimeout(() => $('#postBody').focus(), 80);
}
$('#fab').addEventListener('click', () => openEditor(null));
let draftTimer = null;
function scheduleDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(async () => {
    if (state.editingPost || !state.slug) return;
    const data = { title: $('#postTitle').value, bodyHtml: $('#postBody').innerHTML, tags: $('#postTags').value };
    localStorage.setItem('wn_draft_' + state.slug, JSON.stringify(data));
    try { await api(`/api/boards/${state.slug}/draft`, { method: 'PUT', slug: state.slug, body: { data } }); $('#draftHint').textContent = '草稿已自動儲存 ' + new Date().toLocaleTimeString('zh-TW'); } catch { $('#draftHint').textContent = '離線中，草稿存在本機'; }
  }, 900);
}
['#postTitle', '#postBody', '#postTags'].forEach(s => $(s).addEventListener('input', scheduleDraft));
$$('#toolbar [data-cmd]').forEach(b => b.addEventListener('click', () => { document.execCommand(b.dataset.cmd); $('#postBody').focus(); }));
$('#quoteBtn').addEventListener('click', () => document.execCommand('formatBlock', false, 'BLOCKQUOTE'));
$('#headingSel').addEventListener('change', e => { if (e.target.value) document.execCommand('formatBlock', false, e.target.value); e.target.value = ''; });
$('#fontSizeSel').addEventListener('change', e => { if (e.target.value) document.execCommand('insertHTML', false, `<span style="font-size:${e.target.value}">${document.getSelection().toString() || '文字'}</span>`); e.target.value = ''; });
$('#textColor').addEventListener('input', e => document.execCommand('foreColor', false, e.target.value));
$('#highlightColor').addEventListener('input', e => document.execCommand('hiliteColor', false, e.target.value));
$('#linkBtn').addEventListener('click', () => { const u = prompt('輸入連結網址（https://…）：'); if (u) document.execCommand('createLink', false, u); });
$('#codeBtn').addEventListener('click', () => { const code = prompt('貼上程式碼：'); if (code) document.execCommand('insertHTML', false, `<pre>${esc(code)}</pre><p></p>`); });
$('#mathBtn').addEventListener('click', () => { const tex = prompt('輸入 LaTeX 公式（例如 x^2+y^2=z^2）：'); if (tex) document.execCommand('insertText', false, `$${tex}$`); });
$('#mdBtn').addEventListener('click', () => {
  state.mdMode = !state.mdMode;
  if (state.mdMode) { $('#postMd').value = $('#postBody').innerText; $('#postMd').classList.remove('hidden'); $('#postBody').classList.add('hidden'); }
  else { $('#postBody').innerHTML = mdToHtml($('#postMd').value); $('#postMd').classList.add('hidden'); $('#postBody').classList.remove('hidden'); }
});
$('#emojiPanel').innerHTML = EMOJIS.map(e => `<button type="button">${e}</button>`).join('');
$$('#emojiPanel button').forEach(b => b.addEventListener('click', () => document.execCommand('insertText', false, b.textContent)));
$('#emojiBtn').addEventListener('click', () => $('#emojiPanel').classList.toggle('hidden'));
$('#previewBtn').addEventListener('click', () => {
  const html = state.mdMode ? mdToHtml($('#postMd').value) : $('#postBody').innerHTML;
  $('#previewBody').innerHTML = `<h3>${esc($('#postTitle').value)}</h3>${html}${embedHtml($('#postLink').value)}`;
  renderMath($('#previewBody')); $('#previewWrap').classList.toggle('hidden');
});
// 上傳
async function uploadFile(file, postId) {
  const maxMB = state.board?.settings?.maxUploadMB || 10;
  if (file.size > maxMB * 1024 * 1024) throw new Error(`檔案超過 ${maxMB}MB 上限`);
  const dataBase64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(file); });
  const r = await api(`/api/boards/${state.slug}/upload`, { method: 'POST', slug: state.slug, body: { filename: file.name, mime: file.type || 'application/octet-stream', dataBase64, postId } });
  return r.attachment;
}
function renderAttachList() {
  $('#attachList').innerHTML = state.attachments.map((a, i) => `<div class="attach-item">${a.kind === 'image' ? `<img src="${uploadUrl(a.url, state.slug)}" style="width:44px;height:44px;object-fit:cover;border-radius:8px">` : '📎'} <span>${esc(a.filename)}</span><span class="muted small">${(a.size / 1024).toFixed(1)} KB</span><button class="btn small" data-rm-att="${i}">移除</button></div>`).join('');
  $$('[data-rm-att]').forEach(b => b.addEventListener('click', () => { state.attachments.splice(+b.dataset.rmAtt, 1); renderAttachList(); }));
}
async function handleFiles(files) {
  for (const f of files) {
    const item = document.createElement('div'); item.className = 'attach-item'; item.innerHTML = `上傳中：${esc(f.name)} <progress></progress>`;
    $('#attachList').appendChild(item);
    try { const att = await uploadFile(f); state.attachments.push(att); }
    catch (e) { toast(e.message); }
  }
  renderAttachList();
}
$('#attachBtn').addEventListener('click', () => $('#fileInput').click());
$('#fileInput').addEventListener('change', e => handleFiles([...e.target.files]));
$('#cameraBtn').addEventListener('click', () => $('#cameraInput').click());
$('#cameraInput').addEventListener('change', e => handleFiles([...e.target.files]));
$('#postBody').addEventListener('dragover', e => { e.preventDefault(); e.currentTarget.classList.add('dragover'); });
$('#postBody').addEventListener('dragleave', e => e.currentTarget.classList.remove('dragover'));
$('#postBody').addEventListener('drop', e => { e.preventDefault(); e.currentTarget.classList.remove('dragover'); handleFiles([...e.dataTransfer.files]); });
$('#postBody').addEventListener('paste', e => { const files = [...(e.clipboardData?.files || [])]; if (files.length) { e.preventDefault(); handleFiles(files); } });
// 錄音
let recorder = null, recChunks = [];
$('#recordBtn').addEventListener('click', async () => {
  if (recorder) { recorder.stop(); recorder = null; $('#recordBtn').textContent = '🎙️ 錄音'; return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    recorder = new MediaRecorder(stream); recChunks = [];
    recorder.ondataavailable = e => recChunks.push(e.data);
    recorder.onstop = async () => {
      stream.getTracks().forEach(t => t.stop());
      const blob = new Blob(recChunks, { type: recorder.mimeType || 'audio/webm' });
      const file = new File([blob], '錄音.webm', { type: blob.type.split(';')[0] });
      await handleFiles([file]); toast('錄音已加入附件');
    };
    recorder.start(); $('#recordBtn').textContent = '⏹️ 停止錄音';
  } catch { toast('無法使用麥克風，請檢查權限'); }
});
// 手寫塗鴉
$('#drawBtn').addEventListener('click', () => $('#drawWrap').classList.toggle('hidden'));
(function initDraw() {
  const cv = $('#drawCanvas'); const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
  let drawing = false, last = null;
  const pos = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
  cv.addEventListener('pointerdown', e => { drawing = true; last = pos(e); });
  cv.addEventListener('pointermove', e => { if (!drawing) return; const p = pos(e); ctx.strokeStyle = $('#drawColor').value; ctx.lineWidth = +$('#drawSize').value; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p; });
  cv.addEventListener('pointerup', () => drawing = false);
  $('#drawClear').addEventListener('click', () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); });
  $('#drawSave').addEventListener('click', async () => {
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    await handleFiles([new File([blob], '手寫塗鴉.png', { type: 'image/png' })]); $('#drawWrap').classList.add('hidden');
  });
})();
// 投票編輯
function addPollOption(v = '') {
  const div = document.createElement('div'); div.className = 'copy-row'; div.style.margin = '6px 0';
  div.innerHTML = `<input class="poll-opt-input" placeholder="選項" value="${esc(v)}"><button class="btn small" type="button">✕</button>`;
  div.querySelector('button').addEventListener('click', () => div.remove());
  $('#pollOptions').appendChild(div);
}
$('#pollToggle').addEventListener('click', () => { state.pollOn = !state.pollOn; $('#pollEditor').classList.toggle('hidden', !state.pollOn); if (state.pollOn && !$('#pollOptions').children.length) { addPollOption(); addPollOption(); } });
$('#pollAddOpt').addEventListener('click', () => addPollOption());
// 送出
$('#postSubmit').addEventListener('click', async () => {
  const bodyHtml = state.mdMode ? mdToHtml($('#postMd').value) : $('#postBody').innerHTML;
  const payload = { title: $('#postTitle').value.trim(), bodyHtml, color: $('#postColor').value,
    categoryId: $('#postCategory').value || null, tags: $('#postTags').value.split(/[,，]/).map(s => s.trim()).filter(Boolean),
    showNickname: $('#postShowNick').checked, linkUrl: $('#postLink').value.trim(), eventDate: $('#postDate').value || null,
    placeName: $('#postPlace').value.trim(), attachmentIds: state.attachments.map(a => a.id) };
  if (state.pendingLatLng) { payload.lat = state.pendingLatLng.lat; payload.lng = state.pendingLatLng.lng; }
  else if (state.layout === 'map' && payload.placeName) {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(payload.placeName)}`).then(x => x.json()).catch(() => []);
    if (r?.[0]) { payload.lat = +r[0].lat; payload.lng = +r[0].lon; }
  }
  if (state.pollOn) {
    const options = $$('.poll-opt-input').map(i => i.value.trim()).filter(Boolean);
    if (!$('#pollQuestion').value.trim() || options.length < 2) return toast('投票需要問題與至少 2 個選項');
    payload.poll = { question: $('#pollQuestion').value.trim(), options, allowMulti: $('#pollMulti').checked, endsAt: $('#pollEnds').value ? new Date($('#pollEnds').value).toISOString() : undefined };
  }
  try {
    if (state.editingPost) {
      const r = await api(`/api/boards/${state.slug}/posts/${state.editingPost.id}`, { method: 'PATCH', slug: state.slug, body: payload });
      replacePost(r.post); toast('貼文已更新');
    } else {
      const r = await api(`/api/boards/${state.slug}/posts`, { method: 'POST', slug: state.slug, body: payload });
      if (!state.posts.find(p => p.id === r.post.id)) state.posts.unshift(r.post);
      renderPosts();
      toast(r.post.status === 'pending' ? '已送出，等待管理員審核' : '發布成功！');
      await api(`/api/boards/${state.slug}/draft`, { method: 'PUT', slug: state.slug, body: { data: {} } }).catch(() => {});
      localStorage.removeItem('wn_draft_' + state.slug);
    }
    state.pendingLatLng = null; closeModal('editorModal');
  } catch (e) {
    if (!navigator.onLine) { localStorage.setItem('wn_offline_queue', JSON.stringify(payload)); toast('目前離線，已存為離線草稿，連線後自動發布'); }
    else toast(e.message);
  }
});
window.addEventListener('online', async () => {
  const q = localStorage.getItem('wn_offline_queue');
  if (q && state.slug) { try { await api(`/api/boards/${state.slug}/posts`, { method: 'POST', slug: state.slug, body: JSON.parse(q) }); localStorage.removeItem('wn_offline_queue'); toast('離線草稿已發布'); refreshPosts(); } catch {} }
});
// ---------- 搜尋/排序/排版 ----------
$('#searchBtn').addEventListener('click', () => $('#searchBar').classList.toggle('hidden'));
$('#searchGo').addEventListener('click', refreshPosts);
$('#searchInput').addEventListener('input', () => { clearTimeout(state._st); state._st = setTimeout(refreshPosts, 350); });
$('#filterSel').addEventListener('change', refreshPosts);
$('#categoryFilter').addEventListener('change', refreshPosts);
$('#dateFrom').addEventListener('change', refreshPosts);
$('#sortSel').addEventListener('change', refreshPosts);
$('#layoutSel').addEventListener('change', e => {
  state.layout = e.target.value;
  const p = store.prefs; p['layout_' + state.slug] = state.layout; store.prefs = p;
  renderPosts();
  toast('已切換為「' + e.target.selectedOptions[0].text + '」排版，資料完整保留');
});
$('#topBtn').addEventListener('click', () => scrollTo({ top: 0, behavior: 'smooth' }));
addEventListener('scroll', () => $('#topBtn').classList.toggle('hidden', scrollY < 500));
// ---------- 分享 ----------
async function openShare() {
  const url = `${location.origin}/b/${state.slug}`;
  $('#shareUrl').value = url;
  openModal('shareModal');
  const box = $('#qrBox'); box.innerHTML = ''; box.classList.remove('full');
  if (window.QRCode) { const c = document.createElement('canvas'); box.appendChild(c); QRCode.toCanvas(c, url, { width: 260, margin: 2 }).catch(() => {}); }
  else box.innerHTML = `<p class="muted">QR 元件載入失敗，請直接複製網址</p>`;
  $('#inviteAdmin').classList.toggle('hidden', !state.board?.isAdmin);
  if (state.board?.isAdmin) loadInvites();
}
$('#shareBtn').addEventListener('click', openShare);
$('#qrBtn').addEventListener('click', openShare);
$('#copyUrl').addEventListener('click', async () => { await navigator.clipboard.writeText($('#shareUrl').value).catch(() => {}); toast('網址已複製'); });
$('#qrDownload').addEventListener('click', () => { const c = $('#qrBox canvas'); if (!c) return; const a = document.createElement('a'); a.href = c.toDataURL('image/png'); a.download = 'wallnote-qr.png'; a.click(); });
$('#qrFull').addEventListener('click', () => { $('#qrBox').classList.add('full'); $('#qrBox').addEventListener('click', () => $('#qrBox').classList.remove('full'), { once: true }); });
$('#nativeShare').addEventListener('click', () => { if (navigator.share) navigator.share({ title: state.board.title, url: $('#shareUrl').value }).catch(() => {}); else toast('此裝置不支援系統分享，已可複製網址'); });
$('#embedBtn').addEventListener('click', () => { const t = $('#embedCode'); t.classList.toggle('hidden'); t.value = `<iframe src="${location.origin}/b/${state.slug}" width="100%" height="600" style="border:0" title="牆語留言牆"></iframe>`; t.select(); });
async function loadInvites() {
  const r = await api(`/api/boards/${state.slug}/invites`, { slug: state.slug }).catch(() => ({ invites: [] }));
  $('#inviteList').innerHTML = r.invites.map(i => `<div class="admin-row"><span>${i.revoked ? '已撤銷' : '有效'} · ${i.expires_at ? '到期 ' + new Date(i.expires_at).toLocaleString('zh-TW') : '永久'}</span>${i.revoked ? '' : `<button class="btn small danger" data-revoke="${i.id}">撤銷</button>`}</div>`).join('') || '<p class="muted small">尚無邀請連結</p>';
  $$('[data-revoke]').forEach(b => b.addEventListener('click', async () => { await api(`/api/boards/${state.slug}/invites/${b.dataset.revoke}`, { method: 'DELETE', slug: state.slug }); loadInvites(); }));
}
$('#inviteCreate').addEventListener('click', async () => {
  const hours = $('#inviteHours').value ? +$('#inviteHours').value : undefined;
  const r = await api(`/api/boards/${state.slug}/invites`, { method: 'POST', slug: state.slug, body: { hours } });
  const url = `${location.origin}/b/${state.slug}?invite=${r.inviteToken}`;
  await navigator.clipboard.writeText(url).catch(() => {});
  toast('邀請連結已產生並複製'); loadInvites();
});
// ---------- 通知 ----------
async function loadNotifBadge() {
  if (!store.identity || !state.slug) return;
  try { const r = await api(`/api/boards/${state.slug}/notifications`, { slug: state.slug }); const b = $('#notifBadge'); b.textContent = r.unread; b.classList.toggle('hidden', !r.unread); } catch {}
}
async function openNotifs() {
  if (!await ensureIdentity()) return;
  const r = await api(`/api/boards/${state.slug}/notifications`, { slug: state.slug }).catch(e => { toast(e.message); return { notifications: [] }; });
  $('#notifList').innerHTML = r.notifications.map(n => `<div class="notif-item ${n.is_read ? '' : 'unread'}"><span>${esc(n.text)}<br><span class="muted small">${timeAgo(n.created_at)}</span></span><button class="btn small" data-ndel="${n.id}">刪除</button></div>`).join('') || '<p class="muted">目前沒有通知</p>';
  $$('[data-ndel]').forEach(b => b.addEventListener('click', async () => { await api(`/api/boards/${state.slug}/notifications/${b.dataset.ndel}`, { method: 'DELETE', slug: state.slug }); openNotifs(); loadNotifBadge(); }));
  openModal('notifModal');
}
$('#notifBtn').addEventListener('click', openNotifs);
$('#notifReadAll').addEventListener('click', async () => { await api(`/api/boards/${state.slug}/notifications/read-all`, { method: 'POST', slug: state.slug }); openNotifs(); loadNotifBadge(); });
// ---------- 課堂工具 ----------
$('#toolsBtn').addEventListener('click', () => openModal('toolsModal'));
function showPresent(idx) {
  if (!state.posts.length) return toast('目前沒有貼文');
  state.presentIdx = (idx + state.posts.length) % state.posts.length;
  const p = state.posts[state.presentIdx];
  $('#presentCard').innerHTML = postCard(p); bindPostEvents();
  $('#presentCount').textContent = `${state.presentIdx + 1} / ${state.posts.length}`;
  $('#presentView').classList.remove('hidden');
}
$('#presentBtn').addEventListener('click', () => { closeModal('toolsModal'); showPresent(0); document.documentElement.requestFullscreen?.().catch(() => {}); });
$('#presentClose').addEventListener('click', () => { $('#presentView').classList.add('hidden'); clearInterval(state.carouselTimer); document.exitFullscreen?.().catch(() => {}); });
$('#presentNext').addEventListener('click', () => showPresent(state.presentIdx + 1));
$('#presentPrev').addEventListener('click', () => showPresent(state.presentIdx - 1));
$('#carouselBtn').addEventListener('click', () => { closeModal('toolsModal'); showPresent(0); clearInterval(state.carouselTimer); state.carouselTimer = setInterval(() => showPresent(state.presentIdx + 1), 5000); toast('自動輪播中（每 5 秒）'); });
$('#randomBtn').addEventListener('click', () => { closeModal('toolsModal'); showPresent(Math.floor(Math.random() * state.posts.length)); });
$('#projectBtn').addEventListener('click', () => { closeModal('toolsModal'); document.documentElement.requestFullscreen?.().catch(() => {}); const p = store.prefs; p.fontScale = 125; store.prefs = p; applyPrefs(); toast('投影模式：全螢幕 + 大字體'); });
$('#qaBtn').addEventListener('click', async () => { closeModal('toolsModal'); await openEditor(null); $('#postTitle').value = '❓ '; $('#postTags').value = '問答'; toast('匿名問答：寫下問題，勾選不顯示暱稱即可完全匿名'); });
$('#voteModeBtn').addEventListener('click', async () => { closeModal('toolsModal'); await openEditor(null); $('#pollToggle').click(); toast('即時投票：填好問題與選項後發布'); });
$('#groupBtn').addEventListener('click', () => { closeModal('toolsModal'); state.layout = 'shelf'; $('#layoutSel').value = 'shelf'; renderPosts(); toast('分組討論：拖曳貼文到不同欄位'); });
$('#stickyBtn').addEventListener('click', () => { closeModal('toolsModal'); state.layout = 'canvas'; $('#layoutSel').value = 'canvas'; renderPosts(); toast('便利貼模式：自由拖曳貼文位置'); });
let timerInt = null;
$('#timerStart').addEventListener('click', () => {
  clearInterval(timerInt); let sec = Math.max(1, +$('#timerMin').value || 5) * 60;
  const tick = () => { $('#timerText').textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`; if (sec-- <= 0) { clearInterval(timerInt); toast('⏰ 時間到！'); if (Notification?.permission === 'granted') new Notification('牆語計時器', { body: '時間到！' }); } };
  tick(); timerInt = setInterval(tick, 1000);
});
$('#timerStop').addEventListener('click', () => { clearInterval(timerInt); $('#timerText').textContent = ''; });

// ---------- 管理員後台 ----------
$('#adminBtn').addEventListener('click', async () => {
  if (state.board?.isAdmin) openAdmin(); else openModal('adminLoginModal');
});
$('#adminLoginGo').addEventListener('click', async () => {
  try {
    const r = await api(`/api/boards/${state.slug}/admin/login`, { method: 'POST', body: { password: $('#adminPassword').value } });
    store.setBoardToken(state.slug, r.adminToken, 'admin'); closeModal('adminLoginModal');
    await loadBoard(); openAdmin(); toast('管理員登入成功');
  } catch (e) { toast(e.message); }
});
let adminData = null;
async function openAdmin() {
  openModal('adminModal');
  await loadAdmin();
}
async function loadAdmin() {
  try { adminData = await api(`/api/boards/${state.slug}/admin/data`, { slug: state.slug }); }
  catch (e) { toast(e.message); return; }
  const st = adminData.stats;
  $('#adminStats').innerHTML = [['🟢 在線', st.online], ['👁 瀏覽', st.views], ['📝 貼文', st.posts], ['💬 留言', st.comments], ['❤️ 反應', st.reactions], ['⏳ 待審核', st.pending], ['🚨 檢舉', st.reports], ['💾 儲存', (st.storageBytes / 1024 / 1024).toFixed(2) + ' MB']]
    .map(([k, v]) => `<div class="stat"><b>${v}</b>${k}</div>`).join('') +
    `<div class="stat" style="grid-column:1/-1;text-align:left"><b style="font-size:1rem">每日活動</b>${adminData.daily.map(d => `${d.d}：${d.c} 篇`).join('　') || '尚無資料'}</div>`;
  renderAdminPosts();
  $('#adminReports').innerHTML = adminData.reports.map(r => `<div class="admin-row"><span>${r.target_type === 'post' ? '貼文' : '留言'}檢舉：${esc(r.reason || '（無原因）')} · ${r.status === 'open' ? '待處理' : '已處理'}</span>${r.status === 'open' ? `<button class="btn small" data-report="${r.id}">標記已處理</button>` : ''}</div>`).join('') || '<p class="muted small">沒有檢舉</p>';
  $$('[data-report]').forEach(b => b.addEventListener('click', async () => { await api(`/api/boards/${state.slug}/admin/report/${b.dataset.report}`, { method: 'POST', slug: state.slug, body: { status: 'resolved' } }); loadAdmin(); }));
  $('#adminTrash').innerHTML = adminData.posts.filter(p => p.deleted).map(p => `<div class="admin-row"><span>${esc(p.title || p.bodyText.slice(0, 30))}</span><button class="btn small" data-restore="${p.id}">復原</button></div>`).join('') || '<p class="muted small">垃圾桶是空的</p>';
  $$('[data-restore]').forEach(b => b.addEventListener('click', async () => { await api(`/api/boards/${state.slug}/posts/${b.dataset.restore}/admin`, { method: 'POST', slug: state.slug, body: { action: 'restore' } }); loadAdmin(); refreshPosts(); }));
  $('#adminLogs').innerHTML = adminData.logs.map(l => `<div class="admin-row"><span>${esc(l.action)} ${esc(l.detail || '')}</span><span class="muted small">${timeAgo(l.created_at)}</span></div>`).join('') || '<p class="muted">尚無紀錄</p>';
  $('#memberList').innerHTML = adminData.members.map(m => `<div class="admin-row"><span>${esc(m.avatar_emoji)} ${esc(m.nickname)}</span><span class="muted">${esc(m.role)}</span><button class="btn small" data-ban="${m.profile_id}">暫停發言 24h</button><button class="btn small" data-unban="${m.profile_id}">解除暫停</button></div>`).join('');
  $$('[data-ban]').forEach(b => b.addEventListener('click', async () => { await api(`/api/boards/${state.slug}/admin/ban`, { method: 'POST', slug: state.slug, body: { profileId: b.dataset.ban, hours: 24 } }); toast('已暫停該身分發言'); }));
  $$('[data-unban]').forEach(b => b.addEventListener('click', async () => { await api(`/api/boards/${state.slug}/admin/ban`, { method: 'POST', slug: state.slug, body: { profileId: b.dataset.unban } }); toast('已解除暫停'); }));
  // 權限表單
  const s = state.board.settings;
  $('#permToggles').innerHTML = [['allowPosts', '允許發布貼文'], ['allowComments', '允許留言'], ['allowUploads', '允許上傳附件'], ['allowAnonymous', '允許匿名發言'], ['requireNickname', '強制設定暱稱'], ['requireApproval', '發布前人工審核'], ['allowDrag', '允許自由拖曳']]
    .map(([k, label]) => `<label class="check"><input type="checkbox" data-perm="${k}" ${s[k] ? 'checked' : ''}> ${label}</label>`).join('');
  $('#bannedWords').value = (s.bannedWords || []).join('\n');
  $('#maxPerHour').value = s.maxPostsPerHour; $('#maxUpload').value = s.maxUploadMB;
  $('#reactionsSet').value = (s.reactions || []).join(' ');
  $('#enableRating').checked = !!s.enableRating; $('#enablePolls').checked = !!s.enablePolls; $('#enableProCon').checked = !!s.enableProCon;
  // 留言牆表單
  $('#abTitle').value = state.board.title; $('#abDesc').value = state.board.description || '';
  $('#abAnnounce').value = state.board.announcement || ''; $('#abTheme').value = state.board.theme;
  $('#abLayout').value = state.board.layout; $('#abPrivacy').value = state.board.privacy;
  renderCategoryAdmin();
}
function renderAdminPosts() {
  const q = ($('#adminSearch').value || '').toLowerCase();
  const posts = adminData.posts.filter(p => !p.deleted && (!q || (p.title + p.bodyText).toLowerCase().includes(q)));
  $('#adminPosts').innerHTML = posts.map(p => `<div class="admin-row"><input type="checkbox" data-batch="${p.id}" style="width:auto">
    <span style="flex:1"><b>${esc(p.title || '(無標題)')}</b> ${esc(p.bodyText.slice(0, 40))} <span class="muted small">${esc(p.author.nickname)} · ${timeAgo(p.createdAt)}${p.status === 'pending' ? ' · 待審核' : ''}${p.isHidden ? ' · 已隱藏' : ''}</span></span>
    ${p.status === 'pending' ? `<button class="btn small primary" data-aact="approve" data-id="${p.id}">通過</button><button class="btn small danger" data-aact="reject" data-id="${p.id}">退回</button>` : ''}
    <button class="btn small" data-aact="${p.isPinned ? 'unpin' : 'pin'}" data-id="${p.id}">${p.isPinned ? '取消置頂' : '置頂'}</button>
    <button class="btn small" data-aact="${p.isHidden ? 'unhide' : 'hide'}" data-id="${p.id}">${p.isHidden ? '顯示' : '隱藏'}</button>
    <button class="btn small" data-aact="${p.commentsLocked ? 'unlockComments' : 'lockComments'}" data-id="${p.id}">${p.commentsLocked ? '開放留言' : '關閉留言'}</button>
    <button class="btn small danger" data-adel="${p.id}">刪除</button></div>`).join('') || '<p class="muted">沒有符合的貼文</p>';
  $$('[data-aact]').forEach(b => b.addEventListener('click', async () => { await api(`/api/boards/${state.slug}/posts/${b.dataset.id}/admin`, { method: 'POST', slug: state.slug, body: { action: b.dataset.aact } }); loadAdmin(); refreshPosts(); }));
  $$('[data-adel]').forEach(b => b.addEventListener('click', async () => { if (confirm('刪除這篇貼文？')) { await api(`/api/boards/${state.slug}/posts/${b.dataset.adel}`, { method: 'DELETE', slug: state.slug }); loadAdmin(); refreshPosts(); } }));
}
$('#adminSearch').addEventListener('input', renderAdminPosts);
$('#adminRefresh').addEventListener('click', loadAdmin);
$('#batchDelete').addEventListener('click', async () => {
  const ids = $$('[data-batch]:checked').map(c => c.dataset.batch);
  if (!ids.length) return toast('請先勾選貼文');
  if (!confirm(`確定刪除 ${ids.length} 篇貼文？`)) return;
  for (const id of ids) await api(`/api/boards/${state.slug}/posts/${id}`, { method: 'DELETE', slug: state.slug }).catch(() => {});
  toast('批次刪除完成'); loadAdmin(); refreshPosts();
});
$$('.tab').forEach(t => t.addEventListener('click', () => {
  $$('.tab').forEach(x => x.classList.remove('active')); t.classList.add('active');
  $$('.tab-page').forEach(p => p.classList.add('hidden')); $('#tab-' + t.dataset.tab).classList.remove('hidden');
}));
$('#savePerms').addEventListener('click', async () => {
  const settings = { bannedWords: $('#bannedWords').value.split('\n').map(s => s.trim()).filter(Boolean),
    maxPostsPerHour: +$('#maxPerHour').value || 60, maxUploadMB: +$('#maxUpload').value || 10,
    reactions: $('#reactionsSet').value.split(/\s+/).filter(Boolean),
    enableRating: $('#enableRating').checked, enablePolls: $('#enablePolls').checked, enableProCon: $('#enableProCon').checked };
  $$('[data-perm]').forEach(c => settings[c.dataset.perm] = c.checked);
  try { const r = await api(`/api/boards/${state.slug}`, { method: 'PATCH', slug: state.slug, body: { settings } }); state.board = r.board; toast('權限設定已儲存'); refreshPosts(); }
  catch (e) { toast(e.message); }
});
$('#coAdminAdd').addEventListener('click', async () => {
  try { await api(`/api/boards/${state.slug}/admin/member`, { method: 'POST', slug: state.slug, body: { nickname: $('#coAdminNick').value.trim(), role: 'admin' } }); toast('已設為共同管理員'); loadAdmin(); }
  catch (e) { toast(e.message); }
});
$('#saveBoard').addEventListener('click', async () => {
  try {
    const r = await api(`/api/boards/${state.slug}`, { method: 'PATCH', slug: state.slug, body: { title: $('#abTitle').value, description: $('#abDesc').value, announcement: $('#abAnnounce').value, theme: $('#abTheme').value, layout: $('#abLayout').value, privacy: $('#abPrivacy').value, password: $('#abPassword').value || undefined } });
    state.board = r.board; renderBoardHead(); toast('留言牆設定已儲存');
  } catch (e) { toast(e.message); }
});
$('#lockBoard').addEventListener('click', async () => { const r = await api(`/api/boards/${state.slug}`, { method: 'PATCH', slug: state.slug, body: { isLocked: !state.board.isLocked } }); state.board = r.board; toast(state.board.isLocked ? '留言牆已鎖定' : '留言牆已解鎖'); });
$('#archiveBoard').addEventListener('click', async () => { const r = await api(`/api/boards/${state.slug}`, { method: 'PATCH', slug: state.slug, body: { isArchived: !state.board.isArchived } }); state.board = r.board; toast(state.board.isArchived ? '已封存' : '已取消封存'); });
$('#duplicateBoard').addEventListener('click', async () => { const pw = prompt('為複本設定管理員密碼（至少 6 字元）：'); if (!pw) return; const r = await api(`/api/boards/${state.slug}/duplicate`, { method: 'POST', slug: state.slug, body: { adminPassword: pw } }); toast('複本已建立'); goBoard(r.slug); });
$('#templateBoard').addEventListener('click', async () => { const pw = prompt('為範本新牆設定管理員密碼：'); if (!pw) return; const r = await api(`/api/boards/${state.slug}/duplicate`, { method: 'POST', slug: state.slug, body: { adminPassword: pw, templateOnly: true } }); toast('已從範本建立新牆'); goBoard(r.slug); });
$('#clearBoard').addEventListener('click', async () => { if (confirm('確定清空所有貼文？（可在垃圾桶復原）')) { await api(`/api/boards/${state.slug}/admin/clear`, { method: 'POST', slug: state.slug }); loadAdmin(); refreshPosts(); } });
$('#deleteBoard').addEventListener('click', async () => { if (confirm('確定刪除整個留言牆？此操作無法復原。')) { await api(`/api/boards/${state.slug}`, { method: 'DELETE', slug: state.slug }); closeModal('adminModal'); loadHome(); } });
function renderCategoryAdmin() {
  $('#categoryAdmin').innerHTML = state.categories.map(c => `<div class="admin-row"><input value="${esc(c.name)}" data-cat-name="${c.id}" style="flex:1"><button class="btn small" data-cat-save="${c.id}">儲存</button><button class="btn small" data-cat-up="${c.id}">↑</button><button class="btn small danger" data-cat-del="${c.id}">刪除</button></div>`).join('');
  $$('[data-cat-save]').forEach(b => b.addEventListener('click', async () => { await api(`/api/boards/${state.slug}/categories/${b.dataset.catSave}`, { method: 'PATCH', slug: state.slug, body: { name: document.querySelector(`[data-cat-name="${b.dataset.catSave}"]`).value } }); loadBoard(); }));
  $$('[data-cat-up]').forEach(b => b.addEventListener('click', async () => { const c = state.categories.find(x => x.id === b.dataset.catUp); await api(`/api/boards/${state.slug}/categories/${c.id}`, { method: 'PATCH', slug: state.slug, body: { sortOrder: (c.sort_order || 0) - 1 } }); loadBoard(); }));
  $$('[data-cat-del]').forEach(b => b.addEventListener('click', async () => { if (confirm('刪除此欄位？欄位內貼文將移到未分類。')) { await api(`/api/boards/${state.slug}/categories/${b.dataset.catDel}`, { method: 'DELETE', slug: state.slug }); loadBoard(); } }));
}
$('#addCategory').addEventListener('click', async () => { const name = $('#newCategory').value.trim(); if (!name) return; await api(`/api/boards/${state.slug}/categories`, { method: 'POST', slug: state.slug, body: { name } }); $('#newCategory').value = ''; loadBoard(); });
// 匯出
$$('[data-export]').forEach(b => b.addEventListener('click', async () => {
  const res = await fetch(`/api/boards/${state.slug}/export?format=${b.dataset.export}`, { headers: headers(state.slug) });
  if (!res.ok) return toast('匯出失敗');
  const blob = await res.blob(); const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `${state.slug}.${b.dataset.export === 'json' ? 'json' : b.dataset.export}`; a.click(); toast('匯出完成');
}));
$('#exportPdf').addEventListener('click', () => { closeModal('adminModal'); setTimeout(() => window.print(), 200); toast('在列印視窗選擇「另存為 PDF」'); });
$('#exportPng').addEventListener('click', async () => {
  if (!window.html2canvas) return toast('PNG 元件載入失敗');
  closeModal('adminModal');
  const canvas = await html2canvas($('#postsWrap'), { useCORS: true });
  const a = document.createElement('a'); a.href = canvas.toDataURL('image/png'); a.download = state.slug + '.png'; a.click(); toast('PNG 長圖已下載');
});
$('#importGo').addEventListener('click', async () => {
  const f = $('#importFile').files[0]; if (!f) return toast('請先選擇備份 JSON 檔');
  try { const backup = JSON.parse(await f.text()); const r = await api(`/api/boards/${state.slug}/import`, { method: 'POST', slug: state.slug, body: { backup } }); toast(`已還原 ${r.imported} 篇貼文`); refreshPosts(); }
  catch (e) { toast('還原失敗：' + e.message); }
});
// ---------- 側邊欄 ----------
$('#sidebarBtn').addEventListener('click', () => $('#sidebar').classList.toggle('hidden'));
$$('.side-item').forEach(b => b.addEventListener('click', () => {
  $('#sidebar').classList.add('hidden');
  const act = b.dataset.side;
  if (act === 'home') { history.pushState({}, '', '/'); loadHome(); }
  else if (act === 'mine') { const mine = store.myBoards; if (!mine.length) return toast('你還沒有建立留言牆'); const pick = prompt('我建立的留言牆：\n' + mine.map((m, i) => `${i + 1}. ${m.title}`).join('\n') + '\n輸入編號進入：'); const m = mine[+pick - 1]; if (m) goBoard(m.slug); }
  else if (act === 'recent') { const r = store.recent; if (!r.length) return toast('尚無瀏覽紀錄'); const pick = prompt('最近瀏覽：\n' + r.map((m, i) => `${i + 1}. ${m.title}`).join('\n') + '\n輸入編號進入：'); const m = r[+pick - 1]; if (m) goBoard(m.slug); }
  else if (act === 'myPosts') { if (!state.slug) return toast('請先進入一面留言牆'); $('#filterSel').value = 'mine'; $('#searchBar').classList.remove('hidden'); refreshPosts(); }
  else if (act === 'bookmarks') { if (!state.slug) return toast('請先進入一面留言牆'); $('#filterSel').value = 'bookmarked'; $('#searchBar').classList.remove('hidden'); refreshPosts(); }
  else if (act === 'notifs') { if (!state.slug) return toast('請先進入一面留言牆'); openNotifs(); }
  else if (act === 'trash') { if (!state.slug) return toast('請先進入一面留言牆'); $('#adminBtn').click(); }
  else if (act === 'settings') openModal('themeModal');
  else if (act === 'guide') openModal('guideModal');
}));
// ---------- 快捷鍵 ----------
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { $$('.modal').forEach(m => m.classList.add('hidden')); $('#presentView').classList.add('hidden'); }
  if (e.target.matches('input,textarea,[contenteditable]')) return;
  if (e.key.toLowerCase() === 'n' && state.slug) openEditor(null);
  if (e.key === '/' && state.slug) { e.preventDefault(); $('#searchBar').classList.remove('hidden'); $('#searchInput').focus(); }
  if (!$('#presentView').classList.contains('hidden')) {
    if (e.key === 'ArrowRight') showPresent(state.presentIdx + 1);
    if (e.key === 'ArrowLeft') showPresent(state.presentIdx - 1);
  }
});
// ---------- 路由與啟動 ----------
function route() {
  const slug = slugFromPath();
  if (slug) { state.slug = slug; loadBoard(); }
  else loadHome();
}
addEventListener('popstate', route);
$('#logoBtn').addEventListener('click', e => { e.preventDefault(); history.pushState({}, '', '/'); loadHome(); });
buildThemeUI(); buildIdentityUI(); applyPrefs(); updateAvatar();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
route();
if (location.hash.startsWith('#post-') && state.slug) {
  setTimeout(() => { const el = document.querySelector(`[data-id="${location.hash.slice(6)}"]`); el?.scrollIntoView({ behavior: 'smooth' }); el && (el.style.outline = '3px solid var(--accent)'); }, 1200);
}
