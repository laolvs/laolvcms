'use strict';
const crypto = require('crypto');

const TTL_MS = 30 * 86400 * 1000;
const COOKIE = 'msid';
const FAIL_WINDOW_MS = 15 * 60 * 1000;
const FAIL_MAX = 8;
const fails = new Map();
let db = null;

function init(database) { db = database; }

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(String(pw), salt, 32).toString('hex')}`;
}

function verifyPassword(pw, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const h = crypto.scryptSync(String(pw), salt, 32);
  const b = Buffer.from(hash, 'hex');
  return b.length === h.length && crypto.timingSafeEqual(h, b);
}

function noteFail(email) {
  const k = String(email || '').toLowerCase();
  const now = Date.now();
  const e = fails.get(k) || { n: 0, first: now, until: 0 };
  if (now - e.first > FAIL_WINDOW_MS) { e.n = 0; e.first = now; }
  e.n++;
  if (e.n >= FAIL_MAX) e.until = now + FAIL_WINDOW_MS;
  fails.set(k, e);
  return e.until > now ? Math.ceil((e.until - now) / 1000) : 0;
}

function clearFail(email) { fails.delete(String(email || '').toLowerCase()); }

function lockedFor(email) {
  const e = fails.get(String(email || '').toLowerCase());
  if (!e || !e.until) return 0;
  const left = Math.ceil((e.until - Date.now()) / 1000);
  if (left <= 0) { fails.delete(String(email || '').toLowerCase()); return 0; }
  return left;
}

function tokenOf(req) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{16,64})`).exec(req.headers.cookie || '');
  return m ? m[1] : null;
}

function createSession(userId, email, meta) {
  const token = crypto.randomBytes(24).toString('hex');
  const m = meta || {};
  db.prepare(`INSERT INTO auth_sessions (token,user_id,email,exp,created_at,ip,ua)
    VALUES (?,?,?,?,?,?,?)`)
    .run(token, userId, email, Date.now() + TTL_MS, Math.floor(Date.now() / 1000),
      String(m.ip || '').slice(0, 60), String(m.ua || '').slice(0, 160));
  return token;
}

function clientIp(req) {
  return String(require('./edge-guard').clientIp(req, { trustForwarded: true, cfFirst: true }))
    .replace(/^::ffff:/, '').slice(0, 60);
}

async function getSession(req) {
  if (!db) return null;
  return require('./identity').resolve(req, db);
}

function destroySession(req) {
  const t = tokenOf(req);
  if (t && db) db.prepare('DELETE FROM auth_sessions WHERE token=?').run(t);
}

function killUserSessions(userId, exceptToken) {
  if (!db) return 0;
  const r = exceptToken
    ? db.prepare('DELETE FROM auth_sessions WHERE user_id=? AND token<>?').run(userId, exceptToken)
    : db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(userId);
  return r.changes;
}

function cookie(token, opt) {
  const secure = opt && opt.secure ? '; Secure' : '';
  return `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${Math.floor(TTL_MS / 1000)}${secure}`;
}
function clearCookie(opt) {
  const secure = opt && opt.secure ? '; Secure' : '';
  return `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure}`;
}

function roleOf(siteId, userId) {
  const r = db.prepare('SELECT role FROM members WHERE site_id=? AND user_id=?').get(siteId, userId);
  return r ? r.role : null;
}
function canWrite(role) { return role === 'owner' || role === 'admin'; }

function roleOfWithAdmin(siteId, user) {
  if (!user) return null;
  if (user.role === 'admin') return 'owner';   
  return roleOf(siteId, user.userId);
}

function siteCanRecord(site) {
  return !!(site && site.vip);
}

function canActivate(user) {
  return !!(user && (user.approved || user.role === 'admin'));
}

setInterval(() => { if (db) db.prepare('DELETE FROM auth_sessions WHERE exp < ?').run(Date.now()); }, 600000).unref();

module.exports = {
  init, hashPassword, verifyPassword, createSession, getSession, destroySession,
  cookie, clearCookie, roleOf, roleOfWithAdmin, canWrite, tokenOf, clientIp,
  noteFail, clearFail, lockedFor, killUserSessions,
  siteCanRecord, canActivate,
};
