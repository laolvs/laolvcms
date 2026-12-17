'use strict';


const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('./vendor/bcrypt.min.js');
const PW = require('./pw-async');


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
// S0-3：会话 30 天 → 7 天，使用中滑动续期（≤1 小时最多续一次）
const TTL_MS = Number(process.env.SESSION_TTL_DAYS || 7) * 24 * 3600 * 1000;
const SLIDE_MS = 3600 * 1000;
const PW_COST = Math.max(10, Math.min(14, Number(process.env.PW_COST) || 12));
const DUMMY_HASH = '$2a$12$VtWUU1wmnsprQXrdVAYquejYPhyMVhLBhK40AKEcxic98nY8JfFda';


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


// S0-3：密码策略（注册 / 改密 / 管理端建号共用）。最短 8 位，拦常见弱口令与「密码=账号」。
const WEAK_PW = new Set([
  '12345678', '123456789', '1234567890', '11111111', '00000000', '88888888', '66666666',
  'password', 'password1', 'password123', 'passw0rd', 'p@ssw0rd', 'qwertyui', 'qwerty123',
  '1qaz2wsx', '1q2w3e4r', 'abcd1234', 'abc12345', 'abc123456', 'a1234567', 'a12345678',
  'admin123', 'admin888', 'admin1234', 'root1234', 'letmein1', 'welcome1', 'iloveyou',
  'woaini1314', 'woaini520', '5201314', '1314520', 'asd123456', 'zxc123456', 'qwe123456',
  '1111aaaa', 'aaaa1111', '11223344', '12341234', '12344321', '147258369', '963852741',
  '123qwe123', 'qq123456', 'aa123456', 'test1234', 'guest123', 'changeme', 'monkey123',
]);
function passwordPolicy(pw, username) {
  const s = String(pw == null ? '' : pw);
  if (s.length < 8) return '密码至少 8 位。';
  if (s.length > 72) return '密码太长了（bcrypt 上限 72 字节）。';
  if (/^[0-9]+$/.test(s)) return '不要用纯数字做密码。';
  if (/^(.)\1+$/.test(s)) return '不要用重复字符做密码。';
  const low = s.toLowerCase();
  if (WEAK_PW.has(low)) return '这个密码太常见了，换一个。';
  const un = String(username || '').trim().toLowerCase();
  if (un && low === un) return '密码不能和账号一样。';
  if (un && un.length >= 4 && low.includes(un)) return '密码里不要包含账号名。';
  return '';
}

function verify(db, username, password) {
  ensure(db);
  const u = db.prepare('SELECT * FROM users WHERE username=? OR email=? LIMIT 1')
    .get(String(username || '').trim(), String(username || '').trim().toLowerCase());
  if (!u) {
    // 时序拉平：不存在的账号也做一次同成本比较
    try { bcrypt.compareSync(String(password || ''), DUMMY_HASH); } catch (e) {  }
    return null;
  }
  if (String(u.status || '') !== 'active' && String(u.status || '') !== '') return null;
  const hash = String(u.password || '');
  
  if (!/^\$2[aby]\$\d{2}\$/.test(hash) || hash.length < 55) return null;
  let ok = false;
  try { ok = bcrypt.compareSync(String(password || ''), hash); } catch (e) { ok = false; }
  if (!ok) return null;
  // cost 低于目标值：登录成功时就地重算升级（不打断登录）
  try {
    if (bcrypt.getRounds(hash) < PW_COST) {
      const nh = bcrypt.hashSync(String(password || ''), PW_COST);
      db.prepare('UPDATE users SET password=?, updated_at=? WHERE id=?').run(nh, nowIso(), Number(u.id));
    }
  } catch (e) {  }
  return u;
}


// P1-1：异步版（线程池里做 bcrypt，登录尖峰不再阻塞事件循环）
async function verifyAsync(db, username, password) {
  ensure(db);
  const un = String(username || '').trim();
  const u = db.prepare('SELECT * FROM users WHERE username=? OR email=? LIMIT 1').get(un, un.toLowerCase());
  if (!u) {
    try { await PW.compare(String(password || ''), DUMMY_HASH); } catch (e) {  }
    return null;
  }
  if (String(u.status || '') !== 'active' && String(u.status || '') !== '') return null;
  const hash = String(u.password || '');
  if (!/^\$2[aby]\$\d{2}\$/.test(hash) || hash.length < 55) return null;
  let ok = false;
  try { ok = await PW.compare(String(password || ''), hash); } catch (e) { ok = false; }
  if (!ok) return null;
  try {
    if (bcrypt.getRounds(hash) < PW_COST) {
      const nh = await PW.hash(String(password || ''), PW_COST);
      db.prepare('UPDATE users SET password=?, updated_at=? WHERE id=?').run(nh, nowIso(), Number(u.id));
    }
  } catch (e) {  }
  return u;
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
  const weak = passwordPolicy(pw, un);
  if (weak) return { err: weak };

  const dup = db.prepare('SELECT id FROM users WHERE username=? LIMIT 1').get(un);
  if (dup) return { err: '这个账号已经被用了。' };
  const em = String(email || '').trim().toLowerCase();
  if (em) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return { err: '邮箱格式不对。' };
    const d2 = db.prepare('SELECT id FROM users WHERE lower(email)=? LIMIT 1').get(em);
    if (d2) return { err: '这个邮箱已经注册过了。' };
  }

  const hash = bcrypt.hashSync(pw, PW_COST);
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
  const u = db.prepare('SELECT password, username FROM users WHERE id=? LIMIT 1').get(Number(userId));
  if (!u) return { err: '账号不存在。' };
  const hash = String(u.password || '');
  if (!/^\$2[aby]\$\d{2}\$/.test(hash)) return { err: '这个账号没有本地密码，无法在此修改。' };
  let ok = false;
  try { ok = bcrypt.compareSync(String(oldPw || ''), hash); } catch (e) { ok = false; }
  if (!ok) return { err: '原密码不对。' };
  const weak = passwordPolicy(newPw, u.username || '');
  if (weak) return { err: weak };
  
  db.prepare('UPDATE users SET password=?, must_change_pw=0, updated_at=? WHERE id=?')
    .run(bcrypt.hashSync(String(newPw), PW_COST), nowIso(), Number(userId));
  
  try { db.prepare('DELETE FROM sessions WHERE user_id=?').run(Number(userId)); } catch (e) {  }
  return {};
}


// ---- P1-1 异步版（server.js 调用） ----
async function registerAsync(db, username, password, email, nickname) {
  ensure(db);
  const un = String(username || '').trim();
  const pw = String(password || '');
  if (un.length < 2 || un.length > 20) return { err: '账号要 2–20 个字符。' };
  if (!/^[\w\u4e00-\u9fa5.-]+$/.test(un)) return { err: '账号只能用中英文、数字、下划线、点和短横线。' };
  const weak = passwordPolicy(pw, un);
  if (weak) return { err: weak };
  const dup = db.prepare('SELECT id FROM users WHERE username=? LIMIT 1').get(un);
  if (dup) return { err: '这个账号已经被用了。' };
  const em = String(email || '').trim().toLowerCase();
  if (em) {
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return { err: '邮箱格式不对。' };
    const d2 = db.prepare('SELECT id FROM users WHERE lower(email)=? LIMIT 1').get(em);
    if (d2) return { err: '这个邮箱已经注册过了。' };
  }
  const hash = await PW.hash(pw, PW_COST);
  const t = nowIso();
  const r = db.prepare(
    'INSERT INTO users(username,email,password,role,display_name,bio,avatar,website,last_login_ip,status,created_at,updated_at)'
    + ' VALUES(?,?,?,?,?,?,?,?,?,?,?,?)'
  ).run(un, em, hash, 'subscriber', String(nickname || un).slice(0, 20),
    '', '', '', '', 'active', t, t);
  return { id: Number(r.lastInsertRowid) };
}

async function changePasswordAsync(db, userId, oldPw, newPw) {
  ensure(db);
  const u = db.prepare('SELECT password, username FROM users WHERE id=? LIMIT 1').get(Number(userId));
  if (!u) return { err: '账号不存在。' };
  const hash = String(u.password || '');
  if (!/^\$2[aby]\$\d{2}\$/.test(hash)) return { err: '这个账号没有本地密码，无法在此修改。' };
  let ok = false;
  try { ok = await PW.compare(String(oldPw || ''), hash); } catch (e) { ok = false; }
  if (!ok) return { err: '原密码不对。' };
  const weak = passwordPolicy(newPw, u.username || '');
  if (weak) return { err: weak };
  const nh = await PW.hash(String(newPw), PW_COST);
  db.prepare('UPDATE users SET password=?, must_change_pw=0, updated_at=? WHERE id=?')
    .run(nh, nowIso(), Number(userId));
  try { db.prepare('DELETE FROM sessions WHERE user_id=?').run(Number(userId)); } catch (e) {  }
  return {};
}

// 退出所有设备（当前会话也清掉；调用方随后清 Cookie）
function logoutAll(db, userId) {
  ensure(db);
  try { db.prepare('DELETE FROM sessions WHERE user_id=?').run(Number(userId)); } catch (e) {  }
}

function logout(db, cookieHeader) {
  const token = tokenOf(cookieHeader);
  if (!token) return;
  ensure(db);
  try { db.prepare('DELETE FROM sessions WHERE token_hash=?').run(sha256(token)); } catch (e) {  }
}

// S0-3：滑动续期——剩余有效期不足（TTL-1h）时续满；返回 token 供调用方重发 Cookie。
function slideSession(db, cookieHeader) {
  const token = tokenOf(cookieHeader);
  if (!token) return '';
  ensure(db);
  try {
    const h = sha256(token);
    const row = db.prepare('SELECT expires_at FROM sessions WHERE token_hash=? LIMIT 1').get(h);
    if (!row) return '';
    const now = Date.now();
    if (Number(row.expires_at) <= now) return '';
    if (Number(row.expires_at) < now + TTL_MS - SLIDE_MS) {
      db.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=?').run(now + TTL_MS, h);
      return token;
    }
  } catch (e) {  }
  return '';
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

module.exports = { COOKIE, db, tokenOf, verify, verifyAsync, createSession, userOf, register, registerAsync, changePassword, changePasswordAsync, logout, logoutAll, cleanup, slideSession, passwordPolicy, cookieHeader, sha256, TTL_MS, PW_COST };
