'use strict';
// Server-Sent Events hub, keyed by board id. Presence = live connections.
const boards = new Map(); // boardId -> Set<{res, profileId}>
function subscribe(boardId, res, profileId) {
  if (!boards.has(boardId)) boards.set(boardId, new Set());
  const entry = { res, profileId };
  boards.get(boardId).add(entry);
  broadcastPresence(boardId);
  return () => { boards.get(boardId)?.delete(entry); broadcastPresence(boardId); };
}
function send(entry, event, data) {
  try { entry.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch {}
}
function broadcast(boardId, event, data) {
  const set = boards.get(boardId); if (!set) return;
  for (const e of set) send(e, event, data);
}
function presence(boardId) {
  const set = boards.get(boardId); if (!set) return 0;
  return new Set([...set].map(e => e.profileId).filter(Boolean)).size || set.size;
}
function broadcastPresence(boardId) { broadcast(boardId, 'presence', { online: presence(boardId) }); }
function totalConnections() { let n = 0; for (const s of boards.values()) n += s.size; return n; }
setInterval(() => { for (const [bid, set] of boards) for (const e of set) send(e, 'ping', { t: Date.now() }); }, 25000).unref?.();
module.exports = { subscribe, broadcast, presence, totalConnections };
