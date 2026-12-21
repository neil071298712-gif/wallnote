'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'wallnote.db');
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY, email TEXT UNIQUE, password_hash TEXT, password_salt TEXT,
  display_name TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS anonymous_profiles(
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL, nickname TEXT NOT NULL,
  avatar_emoji TEXT NOT NULL DEFAULT '🙂', color TEXT NOT NULL DEFAULT '#6c5ce7',
  is_anonymous INTEGER NOT NULL DEFAULT 0, banned_until TEXT,
  created_at TEXT NOT NULL, last_seen_at TEXT);
CREATE TABLE IF NOT EXISTS boards(
  id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL,
  description TEXT DEFAULT '', icon TEXT DEFAULT '🧱', cover_url TEXT DEFAULT '',
  theme TEXT DEFAULT 'minimal', layout TEXT DEFAULT 'masonry',
  privacy TEXT NOT NULL DEFAULT 'public',
  password_hash TEXT, password_salt TEXT,
  admin_password_hash TEXT NOT NULL, admin_password_salt TEXT NOT NULL,
  owner_profile_id TEXT, announcement TEXT DEFAULT '',
  is_locked INTEGER NOT NULL DEFAULT 0, is_archived INTEGER NOT NULL DEFAULT 0,
  open_at TEXT, close_at TEXT, views INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS board_members(
  board_id TEXT NOT NULL, profile_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
  created_at TEXT NOT NULL, PRIMARY KEY(board_id, profile_id));
CREATE TABLE IF NOT EXISTS board_settings(
  board_id TEXT PRIMARY KEY, settings_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS board_invites(
  id TEXT PRIMARY KEY, board_id TEXT NOT NULL, token_hash TEXT NOT NULL,
  expires_at TEXT, revoked INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS board_sessions(
  id TEXT PRIMARY KEY, board_id TEXT NOT NULL, kind TEXT NOT NULL,
  token_hash TEXT NOT NULL, profile_id TEXT, expires_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS categories(
  id TEXT PRIMARY KEY, board_id TEXT NOT NULL, name TEXT NOT NULL,
  color TEXT DEFAULT '#6c5ce7', sort_order INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS posts(
  id TEXT PRIMARY KEY, board_id TEXT NOT NULL, author_id TEXT NOT NULL,
  title TEXT DEFAULT '', body_html TEXT DEFAULT '', body_text TEXT DEFAULT '',
  color TEXT DEFAULT '#ffffff', category_id TEXT, tags_json TEXT DEFAULT '[]',
  show_nickname INTEGER NOT NULL DEFAULT 1,
  is_pinned INTEGER NOT NULL DEFAULT 0, is_hidden INTEGER NOT NULL DEFAULT 0,
  is_locked INTEGER NOT NULL DEFAULT 0, comments_locked INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'approved',
  layout_json TEXT DEFAULT '{}', event_date TEXT, lat REAL, lng REAL, place_name TEXT DEFAULT '',
  link_url TEXT DEFAULT '', sort_order REAL NOT NULL DEFAULT 0,
  rating_sum INTEGER NOT NULL DEFAULT 0, rating_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS post_attachments(
  id TEXT PRIMARY KEY, post_id TEXT NOT NULL, board_id TEXT NOT NULL,
  filename TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0,
  stored_name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'file', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS post_history(
  id TEXT PRIMARY KEY, post_id TEXT NOT NULL, editor_id TEXT, snapshot_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS comments(
  id TEXT PRIMARY KEY, post_id TEXT NOT NULL, board_id TEXT NOT NULL, author_id TEXT NOT NULL,
  parent_id TEXT, body TEXT NOT NULL, image_url TEXT DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE IF NOT EXISTS comment_likes(
  comment_id TEXT NOT NULL, profile_id TEXT NOT NULL, PRIMARY KEY(comment_id, profile_id));
CREATE TABLE IF NOT EXISTS reactions(
  id TEXT PRIMARY KEY, post_id TEXT NOT NULL, profile_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'emoji', value TEXT NOT NULL, created_at TEXT NOT NULL,
  UNIQUE(post_id, profile_id, kind));
CREATE TABLE IF NOT EXISTS polls(
  id TEXT PRIMARY KEY, post_id TEXT NOT NULL, question TEXT NOT NULL,
  allow_multi INTEGER NOT NULL DEFAULT 0, ends_at TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS poll_options(
  id TEXT PRIMARY KEY, poll_id TEXT NOT NULL, text TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS poll_votes(
  id TEXT PRIMARY KEY, poll_id TEXT NOT NULL, option_id TEXT NOT NULL, profile_id TEXT NOT NULL,
  created_at TEXT NOT NULL, UNIQUE(poll_id, profile_id, option_id));
CREATE TABLE IF NOT EXISTS tags(
  id TEXT PRIMARY KEY, board_id TEXT NOT NULL, name TEXT NOT NULL, UNIQUE(board_id, name));
CREATE TABLE IF NOT EXISTS notifications(
  id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, board_id TEXT, type TEXT NOT NULL,
  text TEXT NOT NULL, post_id TEXT, is_read INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reports(
  id TEXT PRIMARY KEY, board_id TEXT NOT NULL, target_type TEXT NOT NULL, target_id TEXT NOT NULL,
  reporter_id TEXT, reason TEXT DEFAULT '', status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS bookmarks(
  profile_id TEXT NOT NULL, post_id TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY(profile_id, post_id));
CREATE TABLE IF NOT EXISTS drafts(
  id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, board_id TEXT NOT NULL,
  data_json TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(profile_id, board_id));
CREATE TABLE IF NOT EXISTS moderation_logs(
  id TEXT PRIMARY KEY, board_id TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL,
  detail TEXT DEFAULT '', created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS board_backups(
  id TEXT PRIMARY KEY, board_id TEXT NOT NULL, filename TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_posts_board ON posts(board_id, deleted_at, status, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, deleted_at);
CREATE INDEX IF NOT EXISTS idx_reactions_post ON reactions(post_id);
CREATE INDEX IF NOT EXISTS idx_notif_profile ON notifications(profile_id, is_read);
CREATE INDEX IF NOT EXISTS idx_boards_slug ON boards(slug);
`);

const now = () => new Date().toISOString();
const DEFAULT_SETTINGS = {
  allowPosts: true, allowComments: true, allowUploads: true, allowAnonymous: true,
  requireNickname: false, requireApproval: false, allowDrag: true,
  reactions: ['❤️','👍','😂','😮','😢','🔥','👏'],
  enableRating: true, enablePolls: true, enableProCon: true,
  bannedWords: [], cooldownSeconds: 3, maxPostsPerHour: 60,
  maxUploadMB: 10, allowedTypes: 'image,video,audio,pdf,doc,sheet,slide,text,zip',
  layout: 'masonry', theme: 'minimal', bgType: 'theme', bgValue: '', bgBlur: 0, bgBrightness: 100
};
function getSettings(boardId) {
  const row = db.prepare('SELECT settings_json FROM board_settings WHERE board_id=?').get(boardId);
  if (!row) return { ...DEFAULT_SETTINGS };
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(row.settings_json) }; } catch { return { ...DEFAULT_SETTINGS }; }
}
function setSettings(boardId, settings) {
  db.prepare('INSERT INTO board_settings(board_id, settings_json) VALUES(?,?) ON CONFLICT(board_id) DO UPDATE SET settings_json=excluded.settings_json')
    .run(boardId, JSON.stringify(settings));
}
module.exports = { db, DATA_DIR, DB_PATH, now, DEFAULT_SETTINGS, getSettings, setSettings };
