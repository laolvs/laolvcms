'use strict';


const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('./vendor/bcrypt.min.js');


const DB_FILE = process.env.CONTENT_DB
  || path.join(__dirname, '..', 'data', 'content.db');

let wdb = null;
function db() {
  if (wdb) return wdb;
  wdb = new DatabaseSync(DB_FILE);
  wdb.exec('PRAGMA busy_timeout = 4000');
  require('./sqlite-pragma').tuneWrite(wdb);
  
  try {
    const cols = wdb.prepare('SELECT name FROM pragma_table_info(?)').all('users').map(c => c.name);
    if (cols.length && !cols.includes('must_change_pw')) {
      wdb.exec('ALTER TABLE users ADD COLUMN must_change_pw INTEGER NOT NULL DEFAULT 0');
    }
  } catch (e) {  }
  return wdb;
}

const COOKIE = 'lvlsess';
const TTL_MS = 30 * 24 * 3600 * 1000;   


let inited = null;
function ensure(db) {
  if (inited === db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      user_id    INTEGER NOT NULL,
      ua         TEXT,
      ip         TEXT,
      created_at TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS ix_sessions_exp  ON sessions(expires_at);
  `);
  
  try {
    const cols = db.prepare('SELECT name FROM pragma_table_info(?)').all('users').map(c => c.name);
    if (!cols.includes('must_change_pw')) {
      db.exec('ALTER TABLE users ADD COLUMN must_change_pw INTEGER NOT NULL DEFAULT 0');
    }
  } catch (e) {  }
  inited = db;
}

const nowIso = () => new Date().toISOString();
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');


function tokenOf(cookieHeader) {
  const m = String(cookieHeader || '').match(/(?:^|;\s*)lvlsess=([0-9a-f]{64})/);
  return m ? m[1] : '';
}


function verify(db, username, password) {
  ensure(db);
  const u = db.prepare('SELECT * FROM users WHERE username=? OR email=? LIMIT 1')
    .get(String(username || '').trim(), String(username || '').trim().toLowerCase());
  if (!u) {
    
    try { bcrypt.compareSync(String(password || ''), bcrypt.hashSync('x', 10)); } catch (e) {  }
    return null;
  }
  if (String(u.status || '') !== 'active' && String(u.status || '') !== '') return null;
  const hash = String(u.password || '');
  
  if (!/^\$2[aby]\$\d{2}\$/.test(hash) || hash.length < 55) return null;
  let ok = false;
  try { ok = bcrypt.compareSync(String(password || ''), hash); } catch (e) { ok = false; }
  return ok ? u : null;
}


function createSession(db, user, ua, ip) {
  ensure(db);
  const token = crypto.randomBytes(32).toString('hex');
  const exp = Date.now() + TTL_MS;
  db.prepare('INSERT INTO sessions(token_hash,user_id,ua,ip,created_at,expires_at) VALUES(?,?,?,?,?,?)')
    .run(sha256(token), Number(user.id), String(ua || '').slice(0, 200), String(ip || '').slice(0, 60), nowIso(), exp);
  
  try { db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now()); } catch (e) {  }
  return token;
}


function userOf(db, cookieHeader) {
  const token = tokenOf(cookieHeader);
  if (!token) return null;
  ensure(db);
  const row = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash=? LIMIT 1').get(sha256(token));
  if (!row) return null;
  if (Number(row.expires_at) < Date.now()) {
    try { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(token)); } catch (e) {  }
    return null;
  }
  const u = db.prepare('SELECT * FROM users WHERE id=? LIMIT 1').get(Number(row.user_id));
  if (!u) return null;
  return {
    id: Number(u.id),
    username: String(u.username || ''),
    nickname: String(u.display_name || u.username || ''),
    email: String(u.email || ''),
    role: String(u.role || 'subscriber'),
    avatar: String(u.avatar || ''),
    
    mustChangePw: !!u.must_change_pw,
  };
}


function register(db, username, password, email, nickname) {
  ensure(db);
  const un = String(username || '').trim();
  const pw = String(password || '');
  if (un.length < 2 || un.length > 20) return { err: '账号要 2–20 个字符。' };
  if (!/^[\w\u4e00-\u9fa5.-]+$/.test(un)) return { err: '账号只能用中英文、数字、下划线、点和短横线。' };
  if (pw.length < 6) return { err: '密码至少 6 位。' };
  if (pw.length > 72) return { err: '密码太长了（bcrypt 上限 72 字节）。' };

  const dup = db.prepare('SELECT id FROM users WHERE username=? LIMIT 1').get(un);
  if (dup) return { err: '这个账号已经被用了。' };
  const em = String(email || '').trim().toLowerCase();
  if (em) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return { err: '邮箱格式不对。' };
    const d2 = db.prepare('SELECT id FROM users WHERE lower(email)=? LIMIT 1').get(em);
    if (d2) return { err: '这个邮箱已经注册过了。' };
  }

  const hash = bcrypt.hashSync(pw, 10);
  const t = nowIso();
  
  const r = db.prepare(
    'INSERT INTO users(username,email,password,role,display_name,bio,avatar,website,last_login_ip,status,created_at,updated_at)'
    + ' VALUES(?,?,?,?,?,?,?,?,?,?,?,?)'
  ).run(un, em, hash, 'subscriber', String(nickname || un).slice(0, 20),
    '', '', '', '', 'active', t, t);
  return { id: Number(r.lastInsertRowid) };
}


function changePassword(db, userId, oldPw, newPw) {
  ensure(db);
  const u = db.prepare('SELECT password FROM users WHERE id=? LIMIT 1').get(Number(userId));
  if (!u) return { err: '账号不存在。' };
  const hash = String(u.password || '');
  if (!/^\$2[aby]\$\d{2}\$/.test(hash)) return { err: '这个账号没有本地密码，无法在此修改。' };
  let ok = false;
  try { ok = bcrypt.compareSync(String(oldPw || ''), hash); } catch (e) { ok = false; }
  if (!ok) return { err: '原密码不对。' };
  if (String(newPw || '').length < 6) return { err: '新密码至少 6 位。' };
  
  db.prepare('UPDATE users SET password=?, must_change_pw=0, updated_at=? WHERE id=?')
    .run(bcrypt.hashSync(String(newPw), 10), nowIso(), Number(userId));
  
  try { db.prepare('DELETE FROM sessions WHERE user_id=?').run(Number(userId)); } catch (e) {  }
  return {};
}


function logout(db, cookieHeader) {
  const token = tokenOf(cookieHeader);
  if (!token) return;
  ensure(db);
  try { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(token)); } catch (e) {  }
}

// S0-3：过期会话清理（启动 + 每 6 小时由 server.js 调用）
function cleanup(db) {
  ensure(db);
  try { db.prepare('DELETE FROM sessions WHERE expires_at<?').run(Date.now()); } catch (e) {  }
}


function cookieHeader(token, domain) {
  if (!token) {
    
    return `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure` + (domain ? `; Domain=${domain}` : '');
  }
  return `${COOKIE}=${token}; Path=/; Max-Age=${Math.floor(TTL_MS / 1000)}; HttpOnly; SameSite=Lax; Secure`
    + (domain ? `; Domain=${domain}` : '');
}

module.exports = { COOKIE, db, tokenOf, verify, createSession, userOf, register, changePassword, logout, cleanup, cookieHeader, sha256 };
