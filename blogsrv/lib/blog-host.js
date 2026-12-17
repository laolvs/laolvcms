'use strict';


const { DatabaseSync } = require('node:sqlite');
const { AsyncLocalStorage } = require('node:async_hooks');
const path = require('path');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');


function baseDomain() {
  return String(process.env.BLOG_DOMAIN || '')
    .trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '');
}


const AGG_SUB = 'blog';


const RESERVED = new Set([
  'www', 'wap', 'm', 'v', 'api', 'admin', 'blog', 'stat', 'static', 'assets',
  'img', 'img1', 'mail', 'smtp', 'pop', 'imap', 'ns', 'ns1', 'ns2', 'mx',
  'ftp', 'ssh', 'dev', 'test', 'staging', 'demo', 'cdn', 'download', 'docs',
]);


let wdb = null;
function w() {
  if (wdb) return wdb;
  wdb = new DatabaseSync(DB_FILE);
  wdb.exec('PRAGMA busy_timeout = 5000');
  require('./sqlite-pragma').tuneWrite(wdb);
  return wdb;
}

let _ensured = false;


function ensure() {
  if (_ensured) return true;
  try {
    const d = w();
    d.exec(`CREATE TABLE IF NOT EXISTS blogs (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL DEFAULT 0,
      subdomain  TEXT    NOT NULL UNIQUE,
      title      TEXT    NOT NULL DEFAULT '',
      desc       TEXT    NOT NULL DEFAULT '',
      status     TEXT    NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL DEFAULT 0
    )`);
    d.exec(`CREATE INDEX IF NOT EXISTS idx_blogs_sub ON blogs(subdomain)`);

    const cols = (t) => {
      try { return d.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name); }
      catch (e) { return []; }
    };
    for (const t of ['contents', 'metas']) {
      const cs = cols(t);
      if (!cs.length) continue;                       
      if (!cs.includes('blog_id')) {
        
        d.exec(`ALTER TABLE ${t} ADD COLUMN blog_id INTEGER DEFAULT 1`);
      }
      d.exec(`UPDATE ${t} SET blog_id = 1 WHERE blog_id IS NULL`);
      d.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_blog ON ${t}(blog_id)`);
    }

    
    d.prepare(`INSERT OR IGNORE INTO blogs (id, user_id, subdomain, title, desc, status, created_at)
      VALUES (1, 0, '', ?, ?, 'open', ?)`)
      .run('主站', '', Math.floor(Date.now() / 1000));

    _ensured = true;
    return true;
  } catch (e) {
    console.error('[blog-host] 建表失败:', e && e.message);
    return false;
  }
}
ensure();



function hostOf(req) {
  const raw = String((req && req.headers
    && (req.headers['x-forwarded-host'] || req.headers.host)) || '');
  return raw.split(',')[0].trim().toLowerCase()
    .replace(/:\d+$/, '');
}


function shape(host) {
  const base = baseDomain();
  if (!base || !host || host === base) return null;
  if (host === 'www.' + base || host === 'v.' + base) return null;
  if (!host.endsWith('.' + base)) return null;             
  const sub = host.slice(0, -(base.length + 1));
  if (!sub || sub.includes('.')) return null;              
  if (sub === AGG_SUB) return { kind: 'agg' };
  if (RESERVED.has(sub)) return null;
  return { kind: 'tenant', sub };
}


const _cache = new Map();
const CACHE_TTL = 60 * 1000;

function blogBySub(sub) {
  const k = String(sub || '').toLowerCase();
  if (!k) return null;
  const hit = _cache.get(k);
  if (hit && Date.now() - hit.at < CACHE_TTL) return hit.row;
  let row = null;
  try {
    row = w().prepare('SELECT * FROM blogs WHERE subdomain = ?').get(k) || null;
  } catch (e) { row = null; }
  _cache.set(k, { row, at: Date.now() });
  return row;
}

function blogById(id) {
  try { return w().prepare('SELECT * FROM blogs WHERE id = ?').get(Number(id) || 0) || null; }
  catch (e) { return null; }
}


const _ucache = new Map();
const UCACHE_TTL = 30 * 1000;

function blogOfUser(uid) {
  const id = Number(uid) || 0;
  if (!id) return null;                       
  const hit = _ucache.get(id);
  if (hit && Date.now() - hit.at < UCACHE_TTL) return hit.row;
  let row = null;
  try {
    row = w().prepare("SELECT * FROM blogs WHERE user_id = ? AND status = 'open' ORDER BY id LIMIT 1")
      .get(id) || null;
  } catch (e) { row = null; }
  _ucache.set(id, { row, at: Date.now() });
  return row;
}


function listBlogs(limit) {
  const n = Math.max(1, Math.min(1000, (limit | 0) || 200));
  try {
    return w().prepare(`SELECT b.*, COUNT(c.id) AS posts
      FROM blogs b LEFT JOIN contents c ON c.blog_id = b.id AND c.status='publish' AND c.deleted_at IS NULL
      GROUP BY b.id HAVING posts > 0 OR b.id = 1
      ORDER BY posts DESC, b.id LIMIT ?`).all(n);
  } catch (e) { return []; }
}


const SUB_RE = /^[a-z0-9][a-z0-9_-]{1,28}[a-z0-9]$/;


function recentAcrossBlogs(limit, offset) {
  const n = Math.max(1, Math.min(100, (limit | 0) || 20));
  const off = Math.max(0, (offset | 0) || 0);
  try {
    return w().prepare(`SELECT c.id, c.title, c.slug, c.excerpt, c.published_at,
        c.blog_id, COALESCE(b.subdomain,'') AS sub, COALESCE(b.title,'') AS btitle
      FROM contents c LEFT JOIN blogs b ON b.id = c.blog_id
      WHERE c.status='publish' AND c.deleted_at IS NULL AND c.type='post'
        AND COALESCE(b.status,'open')='open'
      ORDER BY c.published_at DESC, c.id DESC LIMIT ? OFFSET ?`).all(n, off);
  } catch (e) { return []; }
}


function countAcrossBlogs() {
  try {
    return w().prepare(`SELECT COUNT(*) AS n
      FROM contents c LEFT JOIN blogs b ON b.id = c.blog_id
      WHERE c.status='publish' AND c.deleted_at IS NULL AND c.type='post'
        AND COALESCE(b.status,'open')='open'`).get().n || 0;
  } catch (e) { return 0; }
}


function validSub(sub) {
  const s = String(sub || '').toLowerCase();
  if (!SUB_RE.test(s)) return false;
  if (RESERVED.has(s)) return false;
  return true;
}

function forget(sub) { _cache.delete(String(sub || '').toLowerCase()); }



function pickLayout(sub) {
  const list = require('./theme-css').BLOG_LAYOUTS;
  const s = String(sub || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return list[h % list.length];
}

const PALETTE_MATCH = {
  laolv: ['cyan', 'amber', 'violet'],
  teabook: ['tea', 'warmpaper', 'amber'],
  teadoc: ['cyan', 'slate', 'tea'],
  liumo: ['paper', 'warmpaper', 'violet'],
  jianbai: ['ink', 'paper', 'slate'],
  vitedoc: ['slate', 'violet', 'cyan'],
};

function pickPalette(sub, layout) {
  const group = PALETTE_MATCH[String(layout || '')] || ['cyan'];
  const s = String(sub || '') + '#pal';
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return group[h % group.length];
}


function createBlog(o) {
  const d = w();
  const sub = String((o && o.subdomain) || '').toLowerCase().trim();
  if (!validSub(sub)) return { ok: false, err: 'invalid-subdomain' };
  const cur = blogBySub(sub);
  if (cur) return { ok: true, row: cur, existed: true };
  const now = Math.floor(Date.now() / 1000);
  let ins;
  try {
    ins = d.prepare(`INSERT INTO blogs (user_id, subdomain, title, desc, status, created_at)
      VALUES (?,?,?,?, 'open', ?)`)
      .run(Number(o.user_id) || 0, sub, String(o.title || sub), String(o.desc || ''), now);
  } catch (e) { return { ok: false, err: e && e.message }; }
  forget(sub);

  
  try {
    const bid = Number(ins && ins.lastInsertRowid) || 0;
    if (bid > 1) {
      const D = require('./db');
      const ADB = require('./admin-db');
      const lay = pickLayout(sub);
      ADB.setOption(D.tenantKey('blog.layout', bid), lay);
      ADB.setOption(D.tenantKey('blog.palette', bid), pickPalette(sub, lay));
    }
  } catch (e) {
    
    console.error('[createBlog] 分配版式/色系失败 ' + sub + '：' + (e && e.message));
  }

  _ucache.clear();
  return { ok: true, row: blogBySub(sub), existed: false };
}



const als = new AsyncLocalStorage();
const DEFAULT_ID = 1;


function blogId() {
  const s = als.getStore();
  return s && s.id ? s.id : DEFAULT_ID;
}


function isAgg() {
  const s = als.getStore();
  return !!(s && s.agg);
}


function current() {
  const s = als.getStore();
  return s ? s.blog : null;
}


function currentOrigin() {
  const s = als.getStore();
  if (!s || !s.sub) return '';
  const base = baseDomain();
  if (!base) return '';
  return 'https://' + s.sub + '.' + base;
}


function runWith(resolved, fn) {
  const store = {
    id: resolved.id || DEFAULT_ID,
    sub: resolved.sub || '',
    blog: resolved.blog || null,
    agg: !!resolved.agg,
    miss: !!resolved.miss,
  };
  return als.run(store, fn);
}


function resolve(req) {
  if (!baseDomain()) return { id: DEFAULT_ID };       
  const sh = shape(hostOf(req));
  if (!sh) return { id: DEFAULT_ID };                  
  if (sh.kind === 'agg') return { id: 0, agg: true };
  const row = blogBySub(sh.sub);
  if (!row) return { id: DEFAULT_ID, sub: sh.sub, miss: true };
  if (String(row.status) === 'closed') return { id: DEFAULT_ID, sub: sh.sub, miss: true };
  return { id: row.id, sub: sh.sub, blog: row };
}


async function lookupUser(name) {
  const base = String(process.env.ACCOUNTD || '').replace(/\/$/, '');
  if (!base) return null;
  const url = base + '/api/users/by-name/' + encodeURIComponent(name);
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const j = await r.json();
    return (j && j.ok && j.user) ? j.user : null;
  } catch (e) { return null; }        
}


async function resolveAsync(req) {
  const r = resolve(req);
  if (!r.miss || !r.sub) return r;
  if (!validSub(r.sub)) return r;                       
  
  const SUBC = require('./subdomain');
  const fm = SUBC.format(r.sub, { RESERVED });
  if (!fm.ok) {
    if (fm.code === 'too-short' || fm.code === 'brand' || fm.code === 'reserved') {
      console.error('[blog-host] 不自动开通（' + fm.code + '）：' + r.sub + ' —— ' + fm.msg);
    }
    return r;
  }
  const u = await lookupUser(r.sub);
  if (!u) return r;                                     
  const c = createBlog({
    user_id: u.id, subdomain: r.sub,
    title: String(u.nickname || u.username || r.sub),
    desc: String(u.bio || ''),
  });
  if (!c.ok || !c.row) return r;
  return { id: c.row.id, sub: r.sub, blog: c.row };
}

module.exports = {
  baseDomain, AGG_SUB, RESERVED, validSub,
  ensure, hostOf, shape, resolve, resolveAsync, lookupUser,
  blogBySub, blogById, blogOfUser, listBlogs, createBlog, forget, recentAcrossBlogs,
  pickLayout, pickPalette,
  countAcrossBlogs,
  blogId, isAgg, current, currentOrigin, runWith,
  DB_FILE,
};
