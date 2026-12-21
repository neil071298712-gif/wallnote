// API 封裝：所有請求自動帶匿名身分與 CSRF 標頭
export const store = {
  get identity() { try { return JSON.parse(localStorage.getItem('wn_identity') || 'null'); } catch { return null; } },
  set identity(v) { v ? localStorage.setItem('wn_identity', JSON.stringify(v)) : localStorage.removeItem('wn_identity'); },
  get boardTokens() { try { return JSON.parse(localStorage.getItem('wn_board_tokens') || '{}'); } catch { return {}; } },
  setBoardToken(slug, tok, kind = 'board') {
    const all = this.boardTokens; all[slug] = all[slug] || {}; all[slug][kind] = tok;
    localStorage.setItem('wn_board_tokens', JSON.stringify(all));
  },
  getBoardToken(slug, kind = 'board') { return (this.boardTokens[slug] || {})[kind] || ''; },
  get prefs() { try { return JSON.parse(localStorage.getItem('wn_prefs') || '{}'); } catch { return {}; } },
  set prefs(v) { localStorage.setItem('wn_prefs', JSON.stringify(v)); },
  get recent() { try { return JSON.parse(localStorage.getItem('wn_recent') || '[]'); } catch { return []; } },
  addRecent(slug, title) {
    const r = this.recent.filter(x => x.slug !== slug); r.unshift({ slug, title, at: Date.now() });
    localStorage.setItem('wn_recent', JSON.stringify(r.slice(0, 20)));
  },
  get myBoards() { try { return JSON.parse(localStorage.getItem('wn_my_boards') || '[]'); } catch { return []; } },
  addMyBoard(slug, title) {
    const r = this.myBoards.filter(x => x.slug !== slug); r.unshift({ slug, title });
    localStorage.setItem('wn_my_boards', JSON.stringify(r.slice(0, 50)));
  }
};
export function headers(slug) {
  const h = { 'Content-Type': 'application/json', 'X-Requested-With': 'wallnote' };
  const idn = store.identity;
  if (idn) { h['X-Profile-Id'] = idn.profileId; h['X-Profile-Token'] = idn.token; }
  if (slug) {
    const bt = store.getBoardToken(slug, 'board'); if (bt) h['X-Board-Token'] = bt;
    const at = store.getBoardToken(slug, 'admin'); if (at) h['X-Admin-Token'] = at;
    const inv = new URLSearchParams(location.search).get('invite'); if (inv) h['X-Invite-Token'] = inv;
  }
  return h;
}
export async function api(path, { method = 'GET', body, slug } = {}) {
  const res = await fetch(path, { method, headers: headers(slug), body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || '操作失敗'); e.data = data; e.status = res.status; throw e; }
  return data;
}
export function uploadUrl(url, slug) {
  if (!url || !url.startsWith('/uploads/')) return url;
  const bt = slug ? (store.getBoardToken(slug, 'board') || store.getBoardToken(slug, 'admin')) : '';
  return bt ? `${url}?t=${encodeURIComponent(bt)}` : url;
}
export function toast(msg, ms = 2600) {
  const t = document.getElementById('toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), ms);
}
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function timeAgo(iso) {
  const d = new Date(iso); const diff = (Date.now() - d) / 1000;
  if (diff < 60) return '剛剛'; if (diff < 3600) return Math.floor(diff / 60) + ' 分鐘前';
  if (diff < 86400) return Math.floor(diff / 3600) + ' 小時前';
  return d.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export function renderMath(el) {
  if (!window.katex) return;
  el.innerHTML = el.innerHTML.replace(/\$([^$\n]{1,120})\$/g, (m, tex) => {
    try { return window.katex.renderToString(tex.replace(/&amp;/g, '&'), { throwOnError: false }); } catch { return m; }
  });
}
export function embedHtml(link) {
  if (!link) return '';
  try {
    const u = new URL(link);
    if (u.hostname.includes('youtube.com') || u.hostname.includes('youtu.be')) {
      const vid = u.searchParams.get('v') || u.pathname.split('/').pop();
      if (/^[\w-]{6,20}$/.test(vid)) return `<iframe class="embed" src="https://www.youtube-nocookie.com/embed/${vid}" allowfullscreen loading="lazy" title="YouTube"></iframe>`;
    }
    if (u.hostname.includes('drive.google.com')) {
      const m = u.pathname.match(/\/d\/([\w-]+)/);
      if (m) return `<iframe class="embed" src="https://drive.google.com/file/d/${m[1]}/preview" loading="lazy" title="Google Drive"></iframe>`;
    }
    if (u.protocol === 'https:' || u.protocol === 'http:')
      return `<a class="attach-file" href="${esc(link)}" target="_blank" rel="noopener noreferrer">🔗 ${esc(u.hostname)}<span class="muted small">${esc(link.slice(0, 60))}</span></a>`;
  } catch {}
  return '';
}
