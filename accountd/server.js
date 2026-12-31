'use strict';

const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const G = require('./lib/edge-guard');
const { openDb } = require('./lib/db');
const P = require('./lib/pass');
const ADMINAPI = require('./lib/channel-api');
const DEV = require('./lib/devices');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3200);
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN || 'https://laolv.org';
const COOKIE_NAME = process.env.COOKIE_NAME || 'lvsess';

const COOKIE_DOMAIN = process.env.COOKIE_DOMAIN == null ? '.laolv.org' : process.env.COOKIE_DOMAIN;

const COOKIE_DOMAINS = String(process.env.COOKIE_DOMAINS || '')
  .split(',').map(s => s.trim()).filter(Boolean)
  .map(s => (s.startsWith('.') ? s : '.' + s));
// S0-3：会话 7 天有效，且超过 1 天没续就滑动续期（重发 Cookie）
const SESSION_DAYS = Math.max(1, Math.min(90, Number(process.env.SESSION_DAYS || 7) || 7));
const SESSION_SECONDS = SESSION_DAYS * 86400;
const SLIDE_AFTER = 86400;
const MAX_BODY = 64 * 1024;

const db = openDb();

const SALT = (() => {
  if (process.env.SALT) return process.env.SALT;
  const f = path.join(path.dirname(require('./lib/db').DB_FILE), '.salt');
  try {
    const s = fs.readFileSync(f, 'utf8').trim();
    if (s.length >= 16) return s;
  } catch (e) {  }
  const s = crypto.randomBytes(24).toString('hex');
  try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s, { mode: 0o600 }); } catch (e) {}
  return s;
})();

const now = () => Math.floor(Date.now() / 1000);
const ipHash = ip => (ip ? crypto.createHash('sha256').update(SALT + '|' + ip).digest('hex').slice(0, 32) : '');


function json(res, code, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }, extraHeaders || {}));
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('body_too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const raw = await readBody(req);
  if (!raw) return {};
  try {
    const o = JSON.parse(raw);
    return o && typeof o === 'object' ? o : {};
  } catch (e) { return null; }
}

function parseCookies(req) {
  const out = {};
  const h = req.headers.cookie || '';
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

// 真实客户端 IP / HTTPS 判定收口到 edge-guard：只信任来自本机/内网反代的转发头，
// 外网直连忽略伪造的 CF-Connecting-IP / X-Real-IP / XFF / X-Forwarded-Proto。
const EDGE_OPTS = {
  trustForwarded: true,
  ownHost: (() => { try { return new URL(PUBLIC_ORIGIN).hostname.toLowerCase(); } catch (e) { return ''; } })(),
  backHosts: [HOST, 'accountd'],
  extraHosts: [HOST, 'accountd'],
};
function clientIp(req) { return G.clientIp(req, EDGE_OPTS); }
function isHttps(req) { return G.isHttps(req, EDGE_OPTS); }


function cookieDomainFor(req) {
  if (!COOKIE_DOMAINS.length) return COOKIE_DOMAIN;
  const raw = req.headers['x-forwarded-host'] || req.headers.host
    || req.headers.origin || req.headers.referer || '';
  let host = '';
  try {
    host = String(raw).split(',')[0].trim();
    if (/^https?:\/\//i.test(host)) host = new URL(host).host;
    host = host.split(':')[0].toLowerCase();
  } catch (e) { host = ''; }
  if (!host) return COOKIE_DOMAIN;
  for (const d of COOKIE_DOMAINS) {
    const bare = d.slice(1);
    if (host === bare || host.endsWith(d)) return d;
  }
  return COOKIE_DOMAIN;
}

function cookieHeader(value, opts) {
  const parts = [`${COOKIE_NAME}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  const dom = (opts && opts.domain != null) ? opts.domain : COOKIE_DOMAIN;
  if (dom) parts.push('Domain=' + dom);
  if (opts && opts.maxAge != null) parts.push('Max-Age=' + opts.maxAge);
  if (opts && opts.secure) parts.push('Secure');
  return parts.join('; ');
}



function createSessionRaw(userId, ua, iph) {
  const token = crypto.randomBytes(32).toString('hex');
  const t = now();
  db.prepare(`INSERT INTO sessions (token,user_id,created_at,last_seen,expires_at,ua,ip_hash)
    VALUES (?,?,?,?,?,?,?)`)
    .run(token, userId, t, t, t + SESSION_DAYS * 86400,
      String(ua || '').slice(0, 300), String(iph || ''));
  return token;
}
function createSession(userId, req) {
  return createSessionRaw(userId, req.headers['user-agent'] || '', ipHash(clientIp(req)));
}

function sessionUser(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token || token.length !== 64) return null;
  const t = now();
  const s = db.prepare('SELECT user_id, last_seen, expires_at FROM sessions WHERE token=? AND expires_at>?').get(token, t);
  if (!s) return null;
  const u = db.prepare(`SELECT id,username,email,nickname,bio,avatar,website,social,
      role,status,approved,approved_at,audit_note,tier,site_name,site_url,apply_reason,
      created_at,last_login_at FROM users WHERE id=?`).get(s.user_id);
  if (!u || u.status !== 'active') return null;
  if (t - s.last_seen > 300) {
    db.prepare('UPDATE sessions SET last_seen=? WHERE token=?').run(t, token);
  }
  // S0-3：滑动续期。剩余不足 (TTL - 1 天) 时把过期时间往后推并重发 Cookie；
  // 只在响应头还没发出时写，避免影响已开始写的响应。
  try {
    if (s.expires_at - t < SESSION_SECONDS - SLIDE_AFTER) {
      const ne = t + SESSION_SECONDS;
      db.prepare('UPDATE sessions SET expires_at=? WHERE token=?').run(ne, token);
      const rr = req && req._res;
      if (rr && !rr.headersSent) {
        rr.setHeader('Set-Cookie', cookieHeader(token, { maxAge: SESSION_SECONDS, secure: isHttps(req), domain: cookieDomainFor(req) }));
      }
    }
  } catch (e) {  }
  return { token, ...u };
}

function killSession(req) {
  const token = parseCookies(req)[COOKIE_NAME];
  if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(token);
}

function killUserSessions(userId, exceptToken) {
  if (exceptToken) db.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(userId, exceptToken);
  else db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
}


const FAILS = new Map();   
const LOCK_N = 8;
const LOCK_MS = 15 * 60 * 1000;

function isLocked(key) {
  const f = FAILS.get(key);
  if (!f) return 0;
  if (f.until && Date.now() < f.until) return Math.ceil((f.until - Date.now()) / 1000);
  if (f.until && Date.now() >= f.until) { FAILS.delete(key); return 0; }
  return 0;
}
function noteFail(key) {
  const f = FAILS.get(key) || { n: 0, until: 0 };
  f.n++;
  if (f.n >= LOCK_N) { f.until = Date.now() + LOCK_MS; f.n = 0; }
  FAILS.set(key, f);
}
function clearFail(key) { FAILS.delete(key); }


const NAME_RE = /^[^\s\u0000-\u001f\u007f]{2,50}$/;
const MAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normDomain(s) {
  let d = String(s || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/^www\./, '')
    .replace(/\/.*$/, '').replace(/:\d+$/, '');
  return d;
}
function validDomain(d) {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(d) && d.length <= 190;
}

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, username: u.username, nickname: u.nickname || u.username,
    avatar: u.avatar || '', bio: u.bio || '', website: u.website || '',
    social: safeJson(u.social),
    role: u.role, tier: u.tier, approved: !!u.approved,
    createdAt: u.created_at || 0,
  };
}

function selfUser(u) {
  if (!u) return null;
  return {
    ...publicUser(u),
    email: u.email, status: u.status,
    approvedAt: u.approved_at || 0, auditNote: u.audit_note || '',
    siteName: u.site_name || '', siteUrl: u.site_url || '', applyReason: u.apply_reason || '',
    lastLoginAt: u.last_login_at || 0,
    
    mustChangePw: !!u.must_change_pw,
  };
}

function safeJson(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch (e) { return null; }
}

function audit(actorId, actorName, action, targetId, note) {
  db.prepare('INSERT INTO audit (at,actor_id,actor,action,target_id,note) VALUES (?,?,?,?,?,?)')
    .run(now(), actorId | 0, String(actorName || ''), action, targetId | 0, String(note || ''));
}


const routes = [];

function route(method, pattern, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:[a-zA-Z]+/g, m => { keys.push(m.slice(1)); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler });
}

function match(method, pathname) {
  for (const r of routes) {
    if (r.method !== method) continue;
    const m = r.re.exec(pathname);
    if (!m) continue;
    const params = {};
    r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
    return { handler: r.handler, params };
  }
  return null;
}

function requireAdmin(req, res) {
  const me = sessionUser(req);
  if (!me) { json(res, 401, { ok: false, err: '请先登录' }); return null; }
  if (me.role !== 'admin') { json(res, 403, { ok: false, err: '需要管理员权限' }); return null; }
  return me;
}

function healthHandler(req, res) {
  const users = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  json(res, 200, {
    ok: true, service: 'accountd', version: 1,
    users, php: P.PHP_AVAILABLE(), db: path.basename(require('./lib/db').DB_FILE),
  });
}
route('GET', '/health', healthHandler);
route('GET', '/api/health', healthHandler);

route('POST', '/api/register', async (req, res) => {
  const b = await readJson(req);
  if (!b) return json(res, 400, { ok: false, err: '请求格式不对' });

  const username = String(b.username || '').trim();
  const email = String(b.email || '').trim().toLowerCase();
  const pw = String(b.pw || '');
  const nickname = String(b.nickname || '').trim().slice(0, 20);
  const siteName = String(b.siteName || '').trim().slice(0, 60);
  const siteUrl = normDomain(b.siteUrl);
  const reason = String(b.reason || '').trim().slice(0, 500);

  if (!NAME_RE.test(username)) {
    return json(res, 400, { ok: false, err: '账号 2~50 位，不能含空格' });
  }
  if (email && !MAIL_RE.test(email)) return json(res, 400, { ok: false, err: '邮箱格式不对' });
  const weak = P.checkStrength(pw);
  if (weak) return json(res, 400, { ok: false, err: weak });

  if (!siteName) return json(res, 400, { ok: false, err: '请填网站名称' });
  if (!siteUrl) return json(res, 400, { ok: false, err: '请填网站网址' });
  if (!validDomain(siteUrl)) return json(res, 400, { ok: false, err: '网址格式不对，例如 example.com' });

  const dup = db.prepare('SELECT id, username, email FROM users WHERE lower(username)=lower(?) OR (email<>? AND lower(email)=lower(?))')
    .get(username, '', email || '\u0000');
  if (dup) {
    const isName = dup.username.toLowerCase() === username.toLowerCase();
    return json(res, 409, { ok: false, err: isName ? '这个账号已经被用了' : '这个邮箱已经注册过了' });
  }

  const { hash, algo } = await P.hashPasswordAsync(pw);
  const t = now();
  const isFirst = db.prepare('SELECT COUNT(*) c FROM users').get().c === 0;
  const info = db.prepare(`INSERT INTO users
    (username,email,pw_hash,pw_algo,nickname,role,status,approved,approved_at,audit_note,tier,
     site_name,site_url,apply_reason,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(username, email, hash, algo, nickname || username,
      isFirst ? 'admin' : 'user', 'active',
      isFirst ? 1 : 0, isFirst ? t : 0,
      isFirst ? '第一个账号，自动成为平台管理员' : '',
      isFirst ? 'vip' : 'free',
      siteName, siteUrl, reason, t, t);

  const uid = Number(info.lastInsertRowid);
  audit(uid, username, 'register', uid, isFirst ? '首个账号，自动超管' : '待审核');

  const token = createSession(uid, req);
  res.setHeader('Set-Cookie', cookieHeader(token, { maxAge: SESSION_SECONDS, secure: isHttps(req), domain: cookieDomainFor(req) }));
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  json(res, 200, {
    ok: true, user: selfUser(u),
    message: isFirst ? '注册成功，你是第一个账号，已成为平台管理员' : '注册成功，已提交审核',
  });
});

route('POST', '/api/login', async (req, res) => {
  const b = await readJson(req);
  if (!b) return json(res, 400, { ok: false, err: '请求格式不对' });

  const login = String(b.login || b.username || b.email || '').trim();
  const pw = String(b.pw || b.password || '');
  if (!login || !pw) return json(res, 400, { ok: false, err: '请输入账号和密码' });

  const key = 'login:' + login.toLowerCase();
  const locked = isLocked(key);
  if (locked) {
    return json(res, 429, { ok: false, err: `操作过于频繁，请 ${Math.ceil(locked / 60)} 分钟后再试` });
  }

  const u = db.prepare('SELECT * FROM users WHERE lower(username)=lower(?) OR (email<>? AND lower(email)=lower(?))')
    .get(login, '', login);

  if (!u) {
    await P.hashPasswordAsync(pw + '|dummy'); // 防时序探测：不存在也照样算一次哈希
    noteFail(key);
    audit(0, login, 'login_fail', 0, 'no_user ip=' + ipHash(clientIp(req)));
    return json(res, 401, { ok: false, err: '账号或密码不对' });
  }
  if (u.status !== 'active') return json(res, 403, { ok: false, err: '账号已停用，请联系管理员' });

  const v = await P.verifyPasswordAsync(pw, u.pw_hash, u.pw_algo);
  if (!v.ok) {
    noteFail(key);
    audit(u.id, u.username, 'login_fail', u.id, 'bad_password ip=' + ipHash(clientIp(req)));
    if (v.reason === 'bcrypt_unavailable') {
      return json(res, 500, { ok: false, err: '这台服务器缺少密码校验组件，请联系管理员重置密码' });
    }
    return json(res, 401, { ok: false, err: '账号或密码不对' });
  }
  clearFail(key);
  // 轮换：只作废本次请求自带的旧 token（防会话固定）；不动该用户其它设备的会话
  const _oldTok = parseCookies(req)[COOKIE_NAME];
  if (_oldTok && _oldTok.length === 64) db.prepare('DELETE FROM sessions WHERE token=?').run(_oldTok);

  const t = now();
  if (v.needUpgrade) {
    const nh = await P.hashPasswordAsync(pw);
    db.prepare('UPDATE users SET pw_hash=?, pw_algo=?, updated_at=? WHERE id=?')
      .run(nh.hash, nh.algo, t, u.id);
    audit(u.id, u.username, 'hash_upgrade', u.id, 'bcrypt → scrypt');
  }
  db.prepare('UPDATE users SET last_login_at=?, last_login_ip=?, updated_at=? WHERE id=?')
    .run(t, clientIp(req), t, u.id);

  const token = createSession(u.id, req);
  audit(u.id, u.username, 'login_ok', u.id, 'ip=' + ipHash(clientIp(req)));
  res.setHeader('Set-Cookie', cookieHeader(token, { maxAge: SESSION_SECONDS, secure: isHttps(req), domain: cookieDomainFor(req) }));
  const fresh = db.prepare('SELECT * FROM users WHERE id=?').get(u.id);
  
  json(res, 200, { ok: true, mustChangePw: !!fresh.must_change_pw, user: selfUser(fresh) });
});

route('POST', '/api/logout', (req, res) => {
  killSession(req);
  res.setHeader('Set-Cookie', cookieHeader('', { maxAge: 0, secure: isHttps(req), domain: cookieDomainFor(req) }));
  json(res, 200, { ok: true });
});

route('GET', '/api/session', (req, res) => {
  const u = sessionUser(req);
  json(res, 200, { ok: true, loggedIn: !!u, user: u ? selfUser(u) : null });
});


const NEED_TEXT = {
  register: '这个操作要先登记这台设备：点下面的按钮，用指纹 / Windows Hello / 手机确认一下。只需登记这一次，以后不再问。',
  verify: '这个操作影响不可逆，需要你本人确认一下：按一下指纹或点一下手机。5 分钟内再做同类操作不会重复问。',
  upgrade: '当前这台设备的权限不够做这个操作。请用你登记过的主设备，或先在「安全」页把这台设备升级。',
};

const ENFORCE = String(process.env.DEVICE_AUTH || 'off') === 'on';

function requireDevice(res, me, level, action) {
  if (!ENFORCE) {
    audit(me.id, me.username, 'gate_would_require', me.id, 'L' + level + ' ' + (action || ''));
    return true;
  }
  const g = DEV.check(db, me, me.token, level);
  if (g.ok) return true;
  json(res, 403, {
    ok: false, need: g.need, level,
    err: NEED_TEXT[g.need] || NEED_TEXT.verify,
  });
  return false;
}

route('GET', '/api/device/state', (req, res) => {
  const me = sessionUser(req);
  if (!me) return json(res, 401, { ok: false, err: '请先登录' });
  const devs = DEV.listDevices(db, me.id);
  const active = devs.filter(d => !d.revoked_at);
  json(res, 200, {
    ok: true,
    
    
    enforce: ENFORCE,
    devices: devs.map(d => ({
      id: d.id, label: d.label, kind: d.kind, level: d.level,
      createdAt: d.created_at, lastUsedAt: d.last_used_at,
      revoked: !!d.revoked_at,
    })),
    hasDevice: active.length > 0,
    maxLevel: active.reduce((m, d) => Math.max(m, d.level), 0),
    verified: DEV.verifyState(me.token),
  });
});

route('POST', '/api/device/register/options', async (req, res) => {
  const me = sessionUser(req);
  if (!me) return json(res, 401, { ok: false, err: '请先登录' });
  const b = await readJson(req);
  if (!b) return json(res, 400, { ok: false, err: '请求格式不对' });

  const row = db.prepare('SELECT pw_hash, pw_algo FROM users WHERE id=?').get(me.id);
  if (!row || !(await P.verifyPasswordAsync(String(b.password || ''), row.pw_hash, row.pw_algo)).ok) {
    return json(res, 400, { ok: false, err: '密码不对，无法登记设备' });
  }

  const ch = DEV.newChallenge(db, me.id, 'register');
  const existing = DEV.activeDevices(db, me.id).filter(d => d.cred_id);
  json(res, 200, {
    ok: true,
    challengeId: ch.id,
    publicKey: {
      challenge: ch.data,
      rp: { id: DEV.RP_ID, name: DEV.RP_NAME },
      user: {
        id: Buffer.from('u' + me.id).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
        name: me.username,
        displayName: me.nickname || me.username,
      },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      timeout: 60000,
      attestation: 'none',
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      excludeCredentials: existing.map(d => ({ type: 'public-key', id: d.cred_id })),
    },
  });
});

route('POST', '/api/device/register', async (req, res) => {
  const me = sessionUser(req);
  if (!me) return json(res, 401, { ok: false, err: '请先登录' });
  const b = await readJson(req);
  if (!b) return json(res, 400, { ok: false, err: '请求格式不对' });
  try {
    const r = DEV.register(db, me, Object.assign({ ip: clientIp(req) }, b));
    audit(me.id, me.username, 'device_register', me.id, String(b.label || '').slice(0, 40));
    json(res, 200, { ok: true, id: r.id });
  } catch (e) {
    json(res, 400, { ok: false, err: '设备登记失败：' + e.message });
  }
});

route('POST', '/api/device/verify/options', async (req, res) => {
  const me = sessionUser(req);
  if (!me) return json(res, 401, { ok: false, err: '请先登录' });
  const b = await readJson(req);
  if (!b) return json(res, 400, { ok: false, err: '请求格式不对' });
  const action = String(b.action || '').slice(0, 60);
  if (!action) return json(res, 400, { ok: false, err: '缺少操作名' });

  const devs = DEV.activeDevices(db, me.id).filter(d => d.cred_id);
  if (!devs.length) return json(res, 409, { ok: false, need: 'register', err: '这台设备还没登记' });

  const ch = DEV.newChallenge(db, me.id, 'action:' + action);
  json(res, 200, {
    ok: true,
    challengeId: ch.id,
    publicKey: {
      challenge: ch.data,
      rpId: DEV.RP_ID,
      timeout: 60000,
      userVerification: 'preferred',
      allowCredentials: devs.map(d => ({ type: 'public-key', id: d.cred_id })),
    },
  });
});

route('POST', '/api/device/verify', async (req, res) => {
  const me = sessionUser(req);
  if (!me) return json(res, 401, { ok: false, err: '请先登录' });
  const b = await readJson(req);
  if (!b) return json(res, 400, { ok: false, err: '请求格式不对' });
  try {
    const r = DEV.verify(db, me, me.token, Object.assign({ ip: clientIp(req) }, b));
    audit(me.id, me.username, 'device_verify', me.id, String(b.action || '').slice(0, 40));
    json(res, 200, { ok: true, level: r.level, until: r.until, remain: DEV.VERIFIED_TTL });
  } catch (e) {
    json(res, 400, { ok: false, err: '验证没通过：' + e.message });
  }
});

route('GET', '/api/devices', (req, res) => {
  const me = sessionUser(req);
  if (!me) return json(res, 401, { ok: false, err: '请先登录' });
  json(res, 200, { ok: true, devices: DEV.listDevices(db, me.id) });
});

route('POST', '/api/devices/:id/revoke', async (req, res, params) => {
  const me = sessionUser(req);
  if (!me) return json(res, 401, { ok: false, err: '请先登录' });
  const gate = DEV.check(db, me, me.token, 3);
  if (!gate.ok) return json(res, 403, { ok: false, need: gate.need, level: 3, err: NEED_TEXT[gate.need] || NEED_TEXT.verify });
  if (!DEV.revoke(db, me.id, params.id)) return json(res, 404, { ok: false, err: '没有这台设备' });
  audit(me.id, me.username, 'device_revoke', me.id, params.id);
  json(res, 200, { ok: true });
});

route('POST', '/api/password', async (req, res) => {
  const me = sessionUser(req);
  if (!me) return json(res, 401, { ok: false, err: '请先登录' });
  if (!requireDevice(res, me, 2, 'password')) return;
  const b = await readJson(req);
  if (!b) return json(res, 400, { ok: false, err: '请求格式不对' });

  const oldPw = String(b.old || '');
  const newPw = String(b.pw || '');
  const row = db.prepare('SELECT pw_hash, pw_algo FROM users WHERE id=?').get(me.id);
  if (!row) return json(res, 404, { ok: false, err: '账号不存在' });

  if (!(await P.verifyPasswordAsync(oldPw, row.pw_hash, row.pw_algo)).ok) {
    return json(res, 400, { ok: false, err: '当前密码不对' });
  }
  const weak = P.checkStrength(newPw);
  if (weak) return json(res, 400, { ok: false, err: weak });

  const { hash, algo } = await P.hashPasswordAsync(newPw);
  const t = now();
  db.prepare('UPDATE users SET pw_hash=?, pw_algo=?, updated_at=?, must_change_pw=0 WHERE id=?').run(hash, algo, t, me.id);
  killUserSessions(me.id, me.token);
  audit(me.id, me.username, 'password_change', me.id, me.must_change_pw ? '一次性口令已更换' : '');
  json(res, 200, { ok: true, message: '密码已更新，其它设备已退出登录' });
});

route('POST', '/api/profile', async (req, res) => {
  const me = sessionUser(req);
  if (!me) return json(res, 401, { ok: false, err: '请先登录' });
  const b = await readJson(req);
  if (!b) return json(res, 400, { ok: false, err: '请求格式不对' });

  const sets = [];
  const args = [];
  if (b.nickname != null) {
    const n = String(b.nickname).trim().slice(0, 20);
    if (/[\u0000-\u001f]/.test(n)) return json(res, 400, { ok: false, err: '昵称包含非法字符' });
    sets.push('nickname=?'); args.push(n || me.username);
  }
  if (b.bio != null) { sets.push('bio=?'); args.push(String(b.bio).trim().slice(0, 500)); }
  if (b.avatar != null) { sets.push('avatar=?'); args.push(String(b.avatar).trim().slice(0, 300)); }
  if (b.website != null) { sets.push('website=?'); args.push(String(b.website).trim().slice(0, 300)); }
  if (b.social != null) {
    sets.push('social=?');
    args.push(typeof b.social === 'string' ? b.social.slice(0, 2000) : JSON.stringify(b.social).slice(0, 2000));
  }
  if (!sets.length) return json(res, 400, { ok: false, err: '没有要改的内容' });
  sets.push('updated_at=?'); args.push(now());
  args.push(me.id);
  db.prepare(`UPDATE users SET ${sets.join(',')} WHERE id=?`).run(...args);
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(me.id);
  json(res, 200, { ok: true, user: selfUser(u) });
});


route('POST', '/api/internal/emails', async (req, res) => {
  const KEY = String(process.env.CHANNEL_ADMIN_KEY || '');
  const given = String(req.headers['x-channel-key'] || '');
  if (!KEY) return json(res, 503, { ok: false, err: '账号中心没有配置 CHANNEL_ADMIN_KEY' });
  
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(KEY, 'utf8');
  let same = a.length === b.length;
  if (same) { try { same = require('crypto').timingSafeEqual(a, b); } catch (e) { same = false; } }
  if (!same) return json(res, 403, { ok: false, err: '没有配置或密钥不对' });

  const body = await readJson(req);
  const names = Array.isArray(body && body.names) ? body.names.slice(0, 200) : [];
  if (!names.length) return json(res, 200, { ok: true, users: [] });

  const out = [];
  const q = db.prepare(`SELECT username, email FROM users
    WHERE lower(username)=lower(?) AND status='active' AND email<>''`);
  for (const n of names) {
    const u = q.get(String(n || '').trim());
    if (u && u.email) out.push({ username: u.username, email: u.email });
  }
  json(res, 200, { ok: true, users: out });
});




const SSO_ORIGINS = String(
  process.env.SSO_ORIGINS || 'https://xuecha.org,https://test.xuecha.org'
).split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
const SSO_TTL = Number(process.env.SSO_TTL || 60);      


function keyOk(req, header, envName) {
  const KEY = String(process.env[envName] || '');
  const given = String(req.headers[header] || '');
  if (!KEY) return { ok: false, why: '账号中心没有配置 ' + envName };
  const a = Buffer.from(given, 'utf8');
  const b = Buffer.from(KEY, 'utf8');
  let same = a.length === b.length;
  if (same) { try { same = crypto.timingSafeEqual(a, b); } catch (e) { same = false; } }
  return same ? { ok: true } : { ok: false, why: '密钥不对' };
}


// 注意：publicUser 只有上面那一个定义（这里曾重复定义，把 approved/avatar/social/createdAt 覆盖丢了）

async function ssoIssue(req, res, byKey) {
  
  const b = await readJson(req).catch(() => ({}));

  let me = null;
  if (byKey) {
    const k = keyOk(req, 'x-channel-key', 'CHANNEL_ADMIN_KEY');
    if (!k.ok) return json(res, k.why.includes('没有配置') ? 503 : 403, { ok: false, err: k.why });
    const uname = String((b && b.username) || '').trim();
    if (uname) {
      me = db.prepare("SELECT * FROM users WHERE lower(username)=lower(?) AND status='active'").get(uname);
    }
    if (!me) return json(res, 404, { ok: false, err: '账号不存在或不可用' });
  } else {
    me = sessionUser(req);
    if (!me) return json(res, 401, { ok: false, err: '请先登录' });
  }

  const to = String((b && b.to) || '').replace(/\/+$/, '');
  if (!to) return json(res, 400, { ok: false, err: '缺少目标站' });
  if (!SSO_ORIGINS.includes(to)) {
    return json(res, 400, { ok: false, err: '目标站不在白名单', allowed: SSO_ORIGINS });
  }

  const t = now();
  const code = crypto.randomBytes(32).toString('hex');   
  db.prepare(`INSERT INTO sso_codes (code,user_id,to_origin,created_at,used_at,used_from)
    VALUES (?,?,?,?,0,'')`).run(code, me.id, to, t);
  
  try { db.prepare('DELETE FROM sso_codes WHERE created_at < ?').run(t - 600); } catch (e) {  }
  audit(me.id, me.username, 'sso_issue', 0, to);
  json(res, 200, { ok: true, code, exp: t + SSO_TTL, to, user: publicUser(me) });
}

route('POST', '/api/sso/issue', (req, res) => ssoIssue(req, res, false));
route('POST', '/api/sso/issue-by-key', (req, res) => ssoIssue(req, res, true));


route('POST', '/api/sso/redeem', async (req, res) => {
  const k = keyOk(req, 'x-channel-key', 'CHANNEL_ADMIN_KEY');
  if (!k.ok) return json(res, k.why.includes('没有配置') ? 503 : 403, { ok: false, err: k.why });

  const b = await readJson(req);
  const code = String((b && b.code) || '');
  const origin = String((b && b.origin) || '').replace(/\/+$/, '');
  if (code.length !== 64) return json(res, 400, { ok: false, err: '票格式不对' });
  if (!origin) return json(res, 400, { ok: false, err: '缺少来源站' });

  const t = now();
  
  const row = db.prepare('SELECT code,user_id,to_origin,created_at,used_at FROM sso_codes WHERE code=?').get(code);
  if (!row) return json(res, 400, { ok: false, err: '票不存在' });
  if (row.used_at) return json(res, 400, { ok: false, err: '票已被使用' });
  if (t - row.created_at > SSO_TTL) return json(res, 400, { ok: false, err: '票已过期，请重新跳转' });
  if (row.to_origin && row.to_origin !== origin) {
    return json(res, 400, { ok: false, err: '这张票不是签给这个站的' });
  }

  
  const used = db.prepare('UPDATE sso_codes SET used_at=?, used_from=? WHERE code=? AND used_at=0')
    .run(t, origin, code);
  if (used.changes !== 1) return json(res, 400, { ok: false, err: '票已被使用' });

  const u = db.prepare(`SELECT id,username,email,nickname,bio,avatar,website,social,role,status,
      approved,tier FROM users WHERE id=?`).get(row.user_id);
  if (!u || u.status !== 'active') return json(res, 400, { ok: false, err: '账号不可用' });

  const token = createSessionRaw(u.id, 'sso:' + origin, '');
  audit(u.id, u.username, 'sso_redeem', 0, origin);
  json(res, 200, { ok: true, token, user: publicUser(u) });
});

route('GET', '/api/users/:id', (req, res, params) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(Number(params.id));
  if (!u || u.status !== 'active') return json(res, 404, { ok: false, err: '用户不存在' });
  json(res, 200, { ok: true, user: publicUser(u) });
});


route('GET', '/api/users/by-name/:name', (req, res, params) => {
  
  const name = String(params.name || '').trim();
  if (!name) return json(res, 400, { ok: false, err: '缺少用户名' });
  const u = db.prepare("SELECT * FROM users WHERE lower(username)=lower(?) AND status='active'").get(name);
  if (!u) return json(res, 404, { ok: false, err: '用户不存在' });
  json(res, 200, { ok: true, user: publicUser(u) });
});

route('GET', '/api/admin/users', (req, res) => {
  const me = requireAdmin(req, res);
  if (!me) return;
  const u = new URL(req.url, 'http://x');
  const kw = String(u.searchParams.get('kw') || '').trim();
  const st = String(u.searchParams.get('status') || '');
  const where = [];
  const args = [];
  if (kw) {
    where.push('(username LIKE ? OR email LIKE ? OR nickname LIKE ? OR site_url LIKE ?)');
    args.push('%' + kw + '%', '%' + kw + '%', '%' + kw + '%', '%' + kw + '%');
  }
  if (st === 'pending') where.push('approved=0');
  else if (st === 'active') where.push("status='active' AND approved=1");
  else if (st === 'disabled') where.push("status='disabled'");
  const sql = `SELECT * FROM users ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY
    CASE WHEN approved=0 THEN 0 ELSE 1 END, id DESC LIMIT 500`;
  const rows = db.prepare(sql).all(...args);
  json(res, 200, {
    ok: true,
    users: rows.map(r => ({ ...selfUser(r), legacyId: r.legacy_id || 0, legacySrc: r.legacy_src || '' })),
    pending: db.prepare('SELECT COUNT(*) c FROM users WHERE approved=0').get().c,
  });
});

route('POST', '/api/admin/users', async (req, res) => {
  const me = requireAdmin(req, res);
  if (!me) return;
  if (!requireDevice(res, me, 3, 'admin_users_create')) return;
  const b = await readJson(req);
  if (!b) return json(res, 400, { ok: false, err: '请求格式不对' });

  const username = String(b.username || '').trim();
  const email = String(b.email || '').trim().toLowerCase();
  const nickname = String(b.nickname || '').trim().slice(0, 20);
  const role = b.role === 'admin' ? 'admin' : 'user';
  const tier = b.tier === 'vip' ? 'vip' : 'free';
  const siteName = String(b.siteName || '').trim().slice(0, 60);
  const siteUrl = normDomain(b.siteUrl);

  if (!NAME_RE.test(username)) return json(res, 400, { ok: false, err: '账号 2~50 位，不能含空格' });
  if (email && !MAIL_RE.test(email)) return json(res, 400, { ok: false, err: '邮箱格式不对' });
  if (siteUrl && !validDomain(siteUrl)) return json(res, 400, { ok: false, err: '网址格式不对' });

  const autoPw = !b.pw;
  let pw = String(b.pw || '');
  if (autoPw) pw = crypto.randomBytes(9).toString('base64').replace(/[+/=]/g, '').slice(0, 12) + 'aA1';
  const weak = P.checkStrength(pw);
  if (weak) return json(res, 400, { ok: false, err: weak });

  const dup = db.prepare('SELECT id FROM users WHERE lower(username)=lower(?) OR (email<>? AND lower(email)=lower(?))')
    .get(username, '', email || '\u0000');
  if (dup) return json(res, 409, { ok: false, err: '账号或邮箱已被占用' });

  const { hash, algo } = await P.hashPasswordAsync(pw);
  const t = now();
  
  const mustChange = autoPw ? 1 : 0;
  const info = db.prepare(`INSERT INTO users
    (username,email,pw_hash,pw_algo,nickname,role,status,approved,approved_at,audit_note,tier,
     site_name,site_url,apply_reason,must_change_pw,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(username, email, hash, algo, nickname || username, role, 'active', 1, t,
      '管理员直接开通', tier, siteName, siteUrl, '', mustChange, t, t);
  const uid = Number(info.lastInsertRowid);
  audit(me.id, me.username, 'admin_create_user', uid, username + (mustChange ? '（一次性口令）' : ''));

  json(res, 200, {
    ok: true, id: uid,
    password: autoPw ? pw : undefined,
    mustChangePw: !!mustChange,
    user: selfUser(db.prepare('SELECT * FROM users WHERE id=?').get(uid)),
  });
});

route('PATCH', '/api/admin/users/:id', async (req, res, params) => {
  const me = requireAdmin(req, res);
  if (!me) return;
  if (!requireDevice(res, me, 3, 'admin_users_patch')) return;
  const uid = Number(params.id);
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!target) return json(res, 404, { ok: false, err: '用户不存在' });

  const b = await readJson(req);
  if (!b) return json(res, 400, { ok: false, err: '请求格式不对' });
  const t = now();
  const sets = [];
  const args = [];
  const changes = [];

  if (b.approved != null) {
    const v = b.approved ? 1 : 0;
    sets.push('approved=?'); args.push(v);
    if (v) { sets.push('approved_at=?'); args.push(t); }
    changes.push('审核=' + (v ? '通过' : '驳回'));
  }
  if (b.status != null) {
    const v = b.status === 'disabled' ? 'disabled' : 'active';
    if (v === 'disabled' && uid === me.id) return json(res, 400, { ok: false, err: '不能停用自己的账号' });
    sets.push('status=?'); args.push(v);
    changes.push('状态=' + v);
  }
  if (b.role != null) {
    const v = b.role === 'admin' ? 'admin' : 'user';
    if (v !== 'admin' && uid === me.id) return json(res, 400, { ok: false, err: '不能撤销自己的超管权限' });
    if (v !== 'admin' && target.role === 'admin') {
      const left = db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND status='active' AND id<>?").get(uid).c;
      if (left === 0) return json(res, 400, { ok: false, err: '这是最后一个超管，不能降级' });
    }
    sets.push('role=?'); args.push(v);
    changes.push('角色=' + v);
  }
  if (b.tier != null) {
    sets.push('tier=?'); args.push(b.tier === 'vip' ? 'vip' : 'free');
    changes.push('等级=' + (b.tier === 'vip' ? 'VIP' : '普通'));
  }
  if (b.note != null) { sets.push('audit_note=?'); args.push(String(b.note).slice(0, 500)); }
  if (b.nickname != null) { sets.push('nickname=?'); args.push(String(b.nickname).trim().slice(0, 20)); }

  let newPw;
  if (b.pw != null && String(b.pw) !== '') {
    newPw = String(b.pw);
    const weak = P.checkStrength(newPw);
    if (weak) return json(res, 400, { ok: false, err: weak });
    const h = await P.hashPasswordAsync(newPw);
    sets.push('pw_hash=?', 'pw_algo=?'); args.push(h.hash, h.algo);
    changes.push('重置密码');
  }

  if (!sets.length) return json(res, 400, { ok: false, err: '没有要改的内容' });
  sets.push('updated_at=?'); args.push(t); args.push(uid);
  db.prepare(`UPDATE users SET ${sets.join(',')} WHERE id=?`).run(...args);

  if ((b.approved === 0 || b.status === 'disabled') || newPw) killUserSessions(uid);

  audit(me.id, me.username, 'admin_update_user', uid, changes.join(' '));
  json(res, 200, { ok: true, user: selfUser(db.prepare('SELECT * FROM users WHERE id=?').get(uid)) });
});

route('DELETE', '/api/admin/users/:id', (req, res, params) => {
  const me = requireAdmin(req, res);
  if (!me) return;
  if (!requireDevice(res, me, 3, 'admin_users_delete')) return;
  const uid = Number(params.id);
  if (uid === me.id) return json(res, 400, { ok: false, err: '不能删除自己的账号' });
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
  if (!target) return json(res, 404, { ok: false, err: '用户不存在' });
  if (target.role === 'admin') {
    const left = db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND id<>?").get(uid).c;
    if (left === 0) return json(res, 400, { ok: false, err: '这是最后一个超管，不能删除' });
  }
  db.prepare('DELETE FROM users WHERE id=?').run(uid);   
  audit(me.id, me.username, 'admin_delete_user', uid, target.username);
  json(res, 200, { ok: true });
});

route('GET', '/api/admin/stats', (req, res) => {
  const me = requireAdmin(req, res);
  if (!me) return;
  const t = now();
  json(res, 200, {
    ok: true,
    users: db.prepare('SELECT COUNT(*) c FROM users').get().c,
    pending: db.prepare('SELECT COUNT(*) c FROM users WHERE approved=0').get().c,
    disabled: db.prepare("SELECT COUNT(*) c FROM users WHERE status='disabled'").get().c,
    admins: db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").get().c,
    online: db.prepare('SELECT COUNT(DISTINCT user_id) c FROM sessions WHERE expires_at>?').get(t).c,
    sites: db.prepare('SELECT COUNT(*) c FROM sites').get().c,
    recent: db.prepare('SELECT id,username,nickname,created_at,approved FROM users ORDER BY id DESC LIMIT 10').all(),
  });
});


// C1 入口防务：CORS 预检与实际响应共用同一白名单；限流只挂外部 admin-api
// （/api 由博客/论坛/统计容器内部调用，来源 IP 会折叠成容器 IP，按 IP 限流会误杀）。
const CORS_OPTS = {
  allowedOrigins: [
    '.' + (EDGE_OPTS.ownHost || 'laolv.org'),
    ...SSO_ORIGINS.map(s => { try { return new URL(s).hostname.toLowerCase(); } catch (e) { return ''; } }).filter(Boolean),
    '127.0.0.1', 'localhost',
  ],
  allowCredentials: true,
};
const ACCOUNT_GATE = G.createRateGate({
  enabled: String(process.env.RATE_GATE || '1') !== '0',
  rules: [
    { id: 'admin-login', methods: ['POST'], re: /^\/admin-api\/(?:login|auth)/, limit: 20, win: 10 * 60e3 },
    { id: 'admin-api',   methods: ['GET','POST','PATCH','DELETE'], re: /^\/admin-api\//, limit: 300, win: 10 * 60e3 },
  ],
});

const server = http.createServer(async (req, res) => {
  req._res = res; // 会话滑动续期需要写 Set-Cookie
  let pathname = '/';
  try {
    const u = new URL(req.url, 'http://' + (req.headers.host || 'x'));
    pathname = u.pathname.replace(/\/+$/, '') || '/';
  } catch (e) {
    return json(res, 400, { ok: false, err: 'bad url' });
  }

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'");
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');

  // Host 白名单：伪造 Host 直接 421，不进入业务逻辑
  if (!G.hostAllowed(req.headers.host, EDGE_OPTS)) {
    return json(res, 421, { ok: false, err: 'misdirected request' });
  }
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');

  try {
    const rg = ACCOUNT_GATE.check(req, pathname, clientIp(req));
    if (rg) return json(res, 429, { ok: false, err: '操作太频繁，请稍后再试' }, {
      'Retry-After': String(rg.retryAfter), 'Cache-Control': 'no-store',
    });
  } catch (e) { console.error('[rate-gate]', e && e.message); }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, G.corsHeaders(req, CORS_OPTS, true));
    return res.end();
  }

  const cors = G.corsHeaders(req, CORS_OPTS, false);
  for (const k of Object.keys(cors)) res.setHeader(k, cors[k]);

  if (pathname.startsWith('/account-api/')) pathname = '/api' + pathname.slice('/account-api'.length);

  if (await ADMINAPI.mount(req, res, pathname, {
    channel: 'account',
    label: '账号',
    
    palette: false,
    dataDir: path.dirname(require('./lib/db').DB_FILE),
    db: () => db,
    summary: () => {
      const t = now();
      const one = (sql, ...a) => { try { return db.prepare(sql).get(...a).c || 0; } catch (e) { return 0; } };
      return {
        users: one('SELECT COUNT(*) c FROM users'),
        pending: one('SELECT COUNT(*) c FROM users WHERE approved=0'),
        disabled: one("SELECT COUNT(*) c FROM users WHERE status='disabled'"),
        admins: one("SELECT COUNT(*) c FROM users WHERE role='admin'"),
        online: one('SELECT COUNT(DISTINCT user_id) c FROM sessions WHERE expires_at>?', t),
        todayNew: one('SELECT COUNT(*) c FROM users WHERE created_at>?', t - 86400),
      };
    },
  })) return;

  const m = match(req.method, pathname);
  if (!m) return json(res, 404, { ok: false, err: '接口不存在' });

  Promise.resolve()
    .then(() => m.handler(req, res, m.params))
    .catch(err => {
      console.error('[accountd]', req.method, pathname, err && err.message);
      if (!res.headersSent) json(res, 500, { ok: false, err: '服务器开小差了，稍后再试' });
    });
});

server.listen(PORT, HOST, () => {
  console.log(`accountd listening on http://${HOST}:${PORT}`);
  console.log(`  db=${require('./lib/db').DB_FILE}`);
  console.log(`  cookie=${COOKIE_NAME} domain=${COOKIE_DOMAIN || '(host-only)'}`);
  console.log(`  php=${P.PHP_AVAILABLE() ? '可用（老站 bcrypt 密码可校验）' : '不可用（bcrypt 账号需重置密码）'}`);
});

process.on('SIGTERM', () => { server.close(() => process.exit(0)); });
process.on('SIGINT', () => { server.close(() => process.exit(0)); });

module.exports = { server, db };
