'use strict';
const crypto = require('crypto');
const id = () => crypto.randomUUID();
const token = () => crypto.randomBytes(32).toString('hex');
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 64).toString('hex');
  return { hash, salt };
}
function verifyPassword(pw, hash, salt) {
  if (!hash || !salt) return false;
  const h = crypto.scryptSync(String(pw), salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(hash));
}
function slugify(s) {
  const base = String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return (base || 'wall') + '-' + crypto.randomBytes(3).toString('hex');
}
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const ALLOWED_TAGS = new Set(['b','strong','i','em','u','s','strike','p','br','ul','ol','li','blockquote','a','code','pre','h1','h2','h3','span','mark']);
function sanitizeHtml(html) {
  let s = String(html || '').slice(0, 60000);
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
       .replace(/<iframe[\s\S]*?<\/iframe>/gi, '').replace(/<object[\s\S]*?<\/object>/gi, '');
  s = s.replace(/<\/?([a-zA-Z0-9]+)([^>]*)>/g, (m, tag, attrs) => {
    const t = tag.toLowerCase();
    if (!ALLOWED_TAGS.has(t)) return '';
    if (m.startsWith('</')) return `</${t}>`;
    let safe = '';
    if (t === 'a') {
      const href = (attrs.match(/href\s*=\s*"([^"]*)"/i) || attrs.match(/href\s*=\s*'([^']*)'/i) || [])[1] || '';
      if (/^https?:\/\//i.test(href)) safe = ` href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"`;
    }
    if (t === 'span' || t === 'mark') {
      const style = (attrs.match(/style\s*=\s*"([^"]*)"/i) || [])[1] || '';
      const color = (style.match(/color\s*:\s*(#[0-9a-fA-F]{3,8})/) || [])[1];
      const bg = (style.match(/background-color\s*:\s*(#[0-9a-fA-F]{3,8})/) || [])[1];
      const fs = (style.match(/font-size\s*:\s*(\d{1,2}px)/) || [])[1];
      const parts = [];
      if (color) parts.push(`color:${color}`);
      if (bg) parts.push(`background-color:${bg}`);
      if (fs) parts.push(`font-size:${fs}`);
      if (parts.length) safe = ` style="${parts.join(';')}"`;
    }
    return `<${t}${safe}>`;
  });
  return s;
}
function stripTags(html) { return String(html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(); }
// simple in-memory rate limiter
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const t = Date.now();
  const arr = (buckets.get(key) || []).filter(x => t - x < windowMs);
  if (arr.length >= max) { buckets.set(key, arr); return false; }
  arr.push(t); buckets.set(key, arr); return true;
}
const MIME_ALLOW = {
  'image/png': ['.png','image'], 'image/jpeg': ['.jpg','image'], 'image/gif': ['.gif','image'],
  'image/webp': ['.webp','image'], 'image/svg+xml': ['.svg','image'],
  'video/mp4': ['.mp4','video'], 'video/webm': ['.webm','video'], 'video/quicktime': ['.mov','video'],
  'audio/mpeg': ['.mp3','audio'], 'audio/wav': ['.wav','audio'], 'audio/webm': ['.webm','audio'],
  'audio/ogg': ['.ogg','audio'], 'audio/mp4': ['.m4a','audio'],
  'application/pdf': ['.pdf','pdf'],
  'application/msword': ['.doc','doc'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx','doc'],
  'application/vnd.ms-excel': ['.xls','sheet'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx','sheet'],
  'application/vnd.ms-powerpoint': ['.ppt','slide'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx','slide'],
  'text/plain': ['.txt','text'], 'text/markdown': ['.md','text'],
  'application/zip': ['.zip','zip']
};
function checkBanned(text, words) {
  const t = String(text || '').toLowerCase();
  return (words || []).find(w => w && t.includes(String(w).toLowerCase())) || null;
}
module.exports = { id, token, sha256, hashPassword, verifyPassword, slugify, escapeHtml, sanitizeHtml, stripTags, rateLimit, MIME_ALLOW, checkBanned };
