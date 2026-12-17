'use strict';

const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const PER_PAGE = 10;          
const DEFAULT_LANG = 'zh';

let db = null;

// P0-1 语句缓存：原先 531 处 .prepare() 每次请求都重新编译 SQL。
// 这里按 SQL 文本缓存 StatementSync，所有走 db.js 的查询直接复用。
const _stmts = new Map();
const STMT_MAX = Math.max(100, Number(process.env.DB_STMT_MAX) || 600);

function stmt(sql) {
  let s = _stmts.get(sql);
  if (s) return s;
  s = open().prepare(sql);
  if (_stmts.size >= STMT_MAX) _stmts.delete(_stmts.keys().next().value);
  _stmts.set(sql, s);
  return s;
}

function open(file) {
  if (db) return db;
  db = new DatabaseSync(file || DB_FILE, { readOnly: true });
  try { db.exec('PRAGMA busy_timeout = 4000'); } catch (e) {  }
  try { db.exec('PRAGMA query_only = ON'); } catch (e) {  }
  try { db.exec('PRAGMA cache_size = -16000'); } catch (e) {  }
  try { db.exec('PRAGMA temp_store = MEMORY'); } catch (e) {  }
  try {
    const mb = Math.max(0, Number(process.env.DB_MMAP_MB) || 64);
    db.exec('PRAGMA mmap_size = ' + (mb * 1024 * 1024));
  } catch (e) {  }
  return db;
}

let _polyWords = null;
function polyHasWords() {
  if (_polyWords !== null) return _polyWords;
  try {
    _polyWords = stmt("SELECT COUNT(*) c FROM pragma_table_info('poly_contents') WHERE name='words'").get().c > 0;
  } catch (e) { _polyWords = false; }
  return _polyWords;
}

function _wordCount(s) {
  const txt = String(s || '').replace(/```[\s\S]*?```/g, ' ');
  const han = (txt.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latin = (txt.match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g) || []).length;
  return han + latin;
}

// P0-3 / P0-4：启动时一次性库级升级（WAL + 排序索引 + poly_contents.words 字段/回填）。
// 只做幂等操作；数据目录只读时整体降级（不抛错，站点照常服务）。
let _upgraded = false;
function upgrade() {
  if (_upgraded) return { ok: true, skipped: true };
  _upgraded = true;
  const out = { ok: false, wal: false, indexes: 0, words: 0 };
  let w = null;
  try {
    w = new DatabaseSync(DB_FILE);
    w.exec('PRAGMA busy_timeout = 5000');
    try {
      const m = w.prepare('PRAGMA journal_mode = WAL').get();
      out.wal = String((m && (m.journal_mode || Object.values(m)[0])) || '').toLowerCase() === 'wal';
    } catch (e) { out.walErr = e.message; }
    for (const p of ['PRAGMA synchronous = NORMAL', 'PRAGMA temp_store = MEMORY', 'PRAGMA cache_size = -16000']) {
      try { w.exec(p); } catch (e) {  }
    }
    for (const sql of [
      'CREATE INDEX IF NOT EXISTS idx_contents_pub ON contents(type, status, published_at DESC, id DESC) WHERE deleted_at IS NULL',
      'CREATE INDEX IF NOT EXISTS idx_poly_lang_status ON poly_contents(lang, status)',
    ]) {
      try { w.exec(sql); out.indexes++; } catch (e) { out.idxErr = e.message; }
    }
    // 新索引是旧 idx_contents_live 的超集（多了 id DESC），去掉旧索引避免双份维护
    try { w.exec('DROP INDEX IF EXISTS idx_contents_live'); } catch (e) {  }
    try {
      const has = w.prepare("SELECT COUNT(*) c FROM pragma_table_info('poly_contents') WHERE name='words'").get().c > 0;
      if (!has) w.exec('ALTER TABLE poly_contents ADD COLUMN words INTEGER NOT NULL DEFAULT 0');
      const todo = [];
      for (const t of ['contents', 'poly_contents']) {
        try {
          for (const r of w.prepare(`SELECT id, content FROM ${t} WHERE COALESCE(words,0)=0 AND content IS NOT NULL AND content<>''`).all()) {
            todo.push([t, r.id, _wordCount(r.content)]);
          }
        } catch (e) {  }
      }
      if (todo.length) {
        w.exec('BEGIN');
        try {
          for (const [t, id, n] of todo) w.prepare(`UPDATE ${t} SET words=? WHERE id=?`).run(n, id);
          w.exec('COMMIT');
        } catch (e) { try { w.exec('ROLLBACK'); } catch (e2) {  } throw e; }
        out.words = todo.length;
      }
    } catch (e) { out.wordsErr = e.message; }
    _polyWords = null;
    out.ok = true;
  } catch (e) { out.err = e.message; }
  finally { try { if (w) w.close(); } catch (e) {  } }
  return out;
}

let _optCache = null;
let _optAt = 0;
let _metaCache = null;
let _metaAt = 0;
const TTL = 30 * 1000;

function reload() {
  _optCache = null; _metaCache = null;
  _optAt = 0; _metaAt = 0;
  if (typeof _navCache !== 'undefined') { _navCache = null; _navAt = 0; }
  // 配置/内容一变，匿名页面缓存立刻失效（P2-1）
  try { require('./page-cache').clear(); } catch (e) {  }
}


function options() {
  const now = Date.now();
  if (_optCache && now - _optAt < TTL) return _optCache;
  const d = open();
  const o = {};
  for (const r of stmt('SELECT name, value FROM options').all()) {
    o[r.name] = r.value;
  }
  _optCache = o;
  _optAt = now;
  return o;
}


const TENANT_PFX = 'corp.';

const TENANT_GLOBAL = new Set(['corp.forms_version']);


const TENANT_NAMES = new Set(['blog.layout', 'blog.palette']);

let _tidMod = null;

function tenantId() {
  try {
    if (_tidMod === null) _tidMod = require('./blog-host');
    return Number(_tidMod.blogId()) || 1;
  } catch (e) { return 1; }
}

function tenantKey(name, bid) {
  const b = Number(bid) || 1;
  return b === 1 ? name : name + '@' + b;
}

function opt(name, dflt) {
  const o = options();
  
  const c0 = name.charCodeAt(0);
  if (c0 === 99 || c0 === 98) {
    const scoped = c0 === 99
      ? (name.startsWith(TENANT_PFX) && !TENANT_GLOBAL.has(name))
      : TENANT_NAMES.has(name);
    if (scoped) {
      const bid = tenantId();
      if (bid > 1) {
        
        const tv = o[name + '@' + bid];
        if (tv !== undefined && tv !== null && tv !== '') return tv;
        
        const legacy = o[name.slice(0, name.indexOf('.')) + '.' + bid
          + name.slice(name.indexOf('.'))];
        if (legacy !== undefined && legacy !== null && legacy !== '') return legacy;
      }
    }
  }
  const v = o[name];
  return v === undefined || v === null ? (dflt === undefined ? '' : dflt) : v;
}

function optL(name, lang) {
  if (lang && lang !== DEFAULT_LANG) {
    const v = options()[name + '_' + lang];
    if (v !== undefined && v !== '') return v;
  }
  return opt(name, '');
}

function num(name, dflt) {
  const n = Number(opt(name, dflt));
  return Number.isFinite(n) ? n : dflt;
}


const I18N_ON = true;

function languages() {
  if (!I18N_ON) return [DEFAULT_LANG];
  try {
    const arr = JSON.parse(opt('site.languages', '["zh"]'));
    return Array.isArray(arr) && arr.length ? arr : [DEFAULT_LANG];
  } catch (e) { return [DEFAULT_LANG]; }
}


function i18nOn() { return I18N_ON; }



function _blogCond(alias) {
  let B = null;
  try { B = require('./blog-host'); } catch (e) { return ''; }
  let id = 1;
  try { id = B.blogId(); } catch (e) { id = 1; }
  if (!id) return '';                       
  const p = alias ? alias + '.' : '';
  return ` AND ${p}blog_id=${Number(id) || 1}`;
}


function PUB(alias) {
  const p = alias ? alias + '.' : '';
  return `${p}status='publish' AND ${p}deleted_at IS NULL` + _blogCond(alias);
}


function _metaCond(alias) {
  let B = null;
  try { B = require('./blog-host'); } catch (e) { return ''; }
  let id = 1;
  try { id = B.blogId(); } catch (e) { id = 1; }
  if (!id) return '';
  const p = alias ? alias + '.' : '';
  const n = Number(id) || 1;
  return ` AND (COALESCE(${p}blog_id, 1) = ${n} OR COALESCE(${p}blog_id, 0) = 0)`;
}


function cacheKey(suffix) {
  let B = null, id = 1, agg = false;
  try { B = require('./blog-host'); } catch (e) { B = null; }
  if (B) {
    try { id = B.blogId(); } catch (e) { id = 1; }
    try { agg = !!B.isAgg(); } catch (e) { agg = false; }
  }
  return (agg ? 'agg' : String(Number(id) || 1)) + '|' + String(suffix == null ? '' : suffix);
}

function listPosts(lang, page, opts) {
  opts = opts || {};
  const d = open();

  const per = opts.perPage || PER_PAGE;
  const p = Math.max(1, page | 0);
  const off = (p - 1) * per;

  if (!lang || lang === DEFAULT_LANG) {
    const total = stmt(`SELECT COUNT(*) c FROM contents WHERE ${PUB()} AND type='post'`).get().c;
    // P0-2：列表只需要摘要（视图最多取前 ~200 字）和字数，不把整篇正文搬进内存
    const rows = stmt(`SELECT id, title, slug, excerpt,
        COALESCE(substr(content, 1, 400), '') AS content,
        COALESCE(words, 0) AS words, length(content) AS content_len,
        published_at, views, pub_y, pub_m
      FROM contents WHERE ${PUB()} AND type='post'
      ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`).all(per, off);
    return { rows: rows.map(r => ({ ...r, lang: DEFAULT_LANG })), total, page: p, perPage: per, pages: Math.max(1, Math.ceil(total / per)) };
  }

  const total = stmt(`SELECT COUNT(*) c FROM poly_contents p
    JOIN contents c ON c.id=p.group_id
    WHERE p.lang=? AND p.status='publish' AND ${PUB('c')} AND c.type='post'`).get(lang).c;
  const pw = polyHasWords() ? ', COALESCE(p.words, 0) AS words' : ', 0 AS words';
  const rows = stmt(`SELECT p.group_id AS id, p.title, p.slug, p.excerpt,
      COALESCE(substr(p.content, 1, 400), '') AS content,
      length(p.content) AS content_len${pw},
      c.published_at, c.views, c.pub_y, c.pub_m
    FROM poly_contents p JOIN contents c ON c.id=p.group_id
    WHERE p.lang=? AND p.status='publish' AND ${PUB('c')} AND c.type='post'
    ORDER BY c.published_at DESC, c.id DESC LIMIT ? OFFSET ?`).all(lang, per, off);
  return { rows: rows.map(r => ({ ...r, lang })), total, page: p, perPage: per, pages: Math.max(1, Math.ceil(total / per)) };
}

function findBySlug(slug, lang) {
  const d = open();
  if (!lang || lang === DEFAULT_LANG) {
    const c = stmt(`SELECT * FROM contents WHERE slug=? AND ${PUB()}`).get(slug);
    if (!c) return null;
    return { ...c, lang: DEFAULT_LANG };
  }
  const row = stmt(`SELECT p.*, c.published_at, c.views, c.type AS ctype, c.author_id,
      c.pub_y, c.pub_m, c.allow_comment, c.updated_at AS cupdated
    FROM poly_contents p JOIN contents c ON c.id=p.group_id
    WHERE p.lang=? AND p.slug=? AND p.status='publish' AND ${PUB('c')}`).get(lang, slug);
  if (!row) return null;
  return {
    id: row.group_id, type: row.ctype, title: row.title, slug: row.slug,
    excerpt: row.excerpt, description: row.description, keywords: row.keywords,
    content: row.content, published_at: row.published_at, views: row.views,
    author_id: row.author_id, pub_y: row.pub_y, pub_m: row.pub_m,
    allow_comment: row.allow_comment, updated_at: row.cupdated, lang,
    words: Number(row.words) || 0,
  };
}

function translations(groupId) {
  const d = open();
  const base = stmt('SELECT id, slug, title, type FROM contents WHERE id=?').get(groupId);
  if (!base) return [];
  const out = [{ lang: DEFAULT_LANG, slug: base.slug, title: base.title, type: base.type }];
  for (const r of stmt(`SELECT lang, slug, title FROM poly_contents
    WHERE group_id=? AND status='publish'`).all(groupId)) {
    out.push({ lang: r.lang, slug: r.slug, title: r.title, type: base.type });
  }
  return out;
}


function metaBySlug(type, slug, lang) {
  const now = Date.now();
  const d = open();
  const exact = stmt('SELECT * FROM metas WHERE type=? AND slug=?').get(type, slug);
  if (exact) return exact;

  
  const m = /^([tc])(\d+)$/.exec(String(slug || ''));
  if (m) {
    const row = stmt('SELECT * FROM metas WHERE id=?').get(Number(m[2]));
    if (row && row.type === type) return row;
  }

  if (!lang || lang === DEFAULT_LANG) return null;
  for (const x of stmt('SELECT id,type,slug,slug_i18n FROM metas WHERE type=?').all(type)) {
    try {
      const o = JSON.parse(x.slug_i18n || '{}');
      if (o && o[lang] === slug) {
        return stmt('SELECT * FROM metas WHERE id=?').get(x.id);
      }
    } catch (e) {  }
  }
  return null;
}

function metaName(meta, lang) {
  if (!meta) return '';
  if (!lang || lang === DEFAULT_LANG) return meta.name || '';
  try {
    const o = JSON.parse(meta.names_i18n || '{}');
    if (o && o[lang]) return o[lang];
  } catch (e) {  }
  return meta.name_en || meta.name || '';
}


function metaSlug(meta, lang) {
  if (!meta) return '';
  let raw = meta.slug || '';
  if (lang && lang !== DEFAULT_LANG) {
    try {
      const o = JSON.parse(meta.slug_i18n || '{}');
      if (o && o[lang]) raw = o[lang];
    } catch (e) {  }
  }
  const ascii = String(raw)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  if (ascii) return ascii;
  
  if (!meta.id) return '';
  return (meta.type === 'category' ? 'c' : 't') + meta.id;
}

function listByMeta(metaId, lang, page) {
  const d = open();
  const p = Math.max(1, page | 0);
  const off = (p - 1) * PER_PAGE;

  if (!lang || lang === DEFAULT_LANG) {
    const cond = `${PUB()} AND type='post' AND id IN (SELECT content_id FROM relationships WHERE meta_id=?)`;
    const total = stmt(`SELECT COUNT(*) c FROM contents WHERE ${cond}`).get(metaId).c;
    const rows = stmt(`SELECT id,title,slug,excerpt,published_at,views FROM contents
      WHERE ${cond} ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`).all(metaId, PER_PAGE, off);
    return { rows: rows.map(r => ({ ...r, lang: DEFAULT_LANG })), total, page: p, perPage: PER_PAGE, pages: Math.max(1, Math.ceil(total / PER_PAGE)) };
  }

  const cond = `p.lang=? AND p.status='publish' AND ${PUB('c')} AND c.type='post'
    AND c.id IN (SELECT content_id FROM relationships WHERE meta_id=?)`;
  const total = stmt(`SELECT COUNT(*) c FROM poly_contents p JOIN contents c ON c.id=p.group_id WHERE ${cond}`).get(lang, metaId).c;
  const rows = stmt(`SELECT p.group_id AS id, p.title, p.slug, p.excerpt, c.published_at, c.views
    FROM poly_contents p JOIN contents c ON c.id=p.group_id WHERE ${cond}
    ORDER BY c.published_at DESC, c.id DESC LIMIT ? OFFSET ?`).all(lang, metaId, PER_PAGE, off);
  return { rows: rows.map(r => ({ ...r, lang })), total, page: p, perPage: PER_PAGE, pages: Math.max(1, Math.ceil(total / PER_PAGE)) };
}


function topByMeta(metaId, lang, limit, opts) {
  const d = open();
  
  const n = Math.max(1, Math.min(1000, limit | 0 || 10));
  const dir = (opts && opts.asc) ? 'ASC' : 'DESC';

  if (!lang || lang === DEFAULT_LANG) {
    return stmt(`SELECT id,title,slug,published_at FROM contents
      WHERE ${PUB()} AND type='post' AND id IN (SELECT content_id FROM relationships WHERE meta_id=?)
      ORDER BY published_at ${dir}, id ${dir} LIMIT ?`).all(metaId, n)
      .map(r => ({ ...r, lang: DEFAULT_LANG }));
  }

  return stmt(`SELECT p.group_id AS id, p.title, p.slug, c.published_at
    FROM poly_contents p JOIN contents c ON c.id=p.group_id
    WHERE p.lang=? AND p.status='publish' AND ${PUB('c')} AND c.type='post'
      AND c.id IN (SELECT content_id FROM relationships WHERE meta_id=?)
    ORDER BY c.published_at ${dir}, c.id ${dir} LIMIT ?`).all(lang, metaId, n)
    .map(r => ({ ...r, lang }));
}

function categories(lang) {  const d = open();
  return stmt(`SELECT m.*, COUNT(c.id) AS cnt
    FROM metas m
    LEFT JOIN relationships r ON r.meta_id = m.id
    LEFT JOIN contents c ON c.id = r.content_id AND ${PUB('c')} AND c.type='post'
    WHERE m.type='category'${_metaCond('m')}
    GROUP BY m.id
    ORDER BY m."order", m.id`).all()
    .map(m => ({ ...m, name: metaName(m, lang), urlSlug: metaSlug(m, lang) }));
}

function tags(lang, limit) {
  const d = open();
  return stmt(`SELECT m.*, COUNT(c.id) AS cnt
    FROM metas m
    LEFT JOIN relationships r ON r.meta_id = m.id
    LEFT JOIN contents c ON c.id = r.content_id AND ${PUB('c')} AND c.type='post'
    WHERE m.type='tag'${_metaCond('m')}
    GROUP BY m.id
    HAVING cnt > 0
    ORDER BY cnt DESC, m.id
    LIMIT ?`).all(limit || 60)
    .map(m => ({ ...m, name: metaName(m, lang), urlSlug: metaSlug(m, lang) }));
}

let _navCache = null;
let _navAt = 0;
let _navKey = '';
function navCounts() {
  const now = Date.now();
  
  let key = '1';
  try {
    const B = require('./blog-host');
    key = String(B.isAgg() ? 'agg' : B.blogId());
  } catch (e) { key = '1'; }
  if (_navCache && _navKey === key && now - _navAt < TTL) return _navCache;
  const d = open();
  const one = (sql) => {
    try { return stmt(sql).get().n || 0; } catch (e) { return 0; }
  };
  const byType = (type) => one(`SELECT COUNT(DISTINCT r.meta_id) n
    FROM relationships r
    JOIN contents c ON c.id = r.content_id
    JOIN metas m ON m.id = r.meta_id
    WHERE m.type='${type}' AND ${PUB('c')} AND c.type='post'${_metaCond('m')}`);
  _navCache = {
    posts: one(`SELECT COUNT(*) n FROM contents WHERE ${PUB()} AND type='post'`),
    cats: byType('category'),
    tags: byType('tag'),
    years: one(`SELECT COUNT(DISTINCT pub_y) n FROM contents
      WHERE ${PUB()} AND type='post' AND pub_y > 0`),
    months: one(`SELECT COUNT(*) n FROM (SELECT 1 FROM contents
      WHERE ${PUB()} AND type='post' AND pub_y > 0 GROUP BY pub_y, pub_m)`),
  };
  _navAt = now;
  _navKey = key;
  return _navCache;
}



function allTags(lang) {
  const d = open();
  return stmt(`SELECT m.*, COUNT(c.id) AS cnt
    FROM metas m
    LEFT JOIN relationships r ON r.meta_id = m.id
    LEFT JOIN contents c ON c.id = r.content_id AND ${PUB('c')}
    WHERE m.type='tag'${_metaCond('m')}
    GROUP BY m.id
    ORDER BY cnt DESC, m.name
    LIMIT 100000`).all()
    .map(m => ({ ...m, name: metaName(m, lang), urlSlug: metaSlug(m, lang) }));
}


function factsOf(contentId) {
  const out = {};
  try {
    const rows = stmt('SELECT name, value FROM fields WHERE content_id=?').all(Number(contentId) || 0);
    for (const r of rows) {
      const n = String(r.name || '');
      const v = String(r.value == null ? '' : r.value).trim();
      if (!n.startsWith('fact_') || !v) continue;
      out[n.slice(5)] = v;
    }
  } catch (e) {  }
  return out;
}

function metasOf(contentId, lang) {
  const d = open();
  const rows = stmt(`SELECT m.* FROM relationships r JOIN metas m ON m.id=r.meta_id
    WHERE r.content_id=? ORDER BY m.type, m."order", m.id`).all(contentId);
  return {
    cats: rows.filter(m => m.type === 'category').map(m => ({ ...m, name: metaName(m, lang), urlSlug: metaSlug(m, lang) })),
    tags: rows.filter(m => m.type === 'tag').map(m => ({ ...m, name: metaName(m, lang), urlSlug: metaSlug(m, lang) })),
  };
}



function adjacentOf(contentId, lang) {
  const d = open();
  const id = Number(contentId) || 0;
  if (!id) return { prev: null, next: null };

  
  const cat = stmt(`SELECT m.id, m.slug FROM relationships r JOIN metas m ON m.id=r.meta_id
    WHERE r.content_id=? AND m.type='category' ORDER BY m."order", m.id LIMIT 1`).get(id);
  if (!cat) return { prev: null, next: null };

  const L = (!lang || lang === DEFAULT_LANG) ? DEFAULT_LANG : lang;

  if (L === DEFAULT_LANG) {
    const rows = stmt(`SELECT c.id, c.title, c.slug, c.published_at FROM contents c
      JOIN relationships r ON r.content_id=c.id
      WHERE ${PUB()} AND c.type='post' AND r.meta_id=?
      ORDER BY c.published_at ASC, c.id ASC`).all(cat.id);
    const i = rows.findIndex(r => Number(r.id) === id);
    if (i < 0) return { prev: null, next: null };
    const map = r => ({ id: r.id, title: r.title, slug: r.slug });
    return { prev: rows[i - 1] ? map(rows[i - 1]) : null, next: rows[i + 1] ? map(rows[i + 1]) : null };
  }

  
  
  const rows = stmt(`SELECT c.id, c.published_at, p.title, p.slug
    FROM contents c
    JOIN relationships r ON r.content_id=c.id
    LEFT JOIN poly_contents p ON p.group_id=c.id AND p.lang=?
    WHERE ${PUB('c')} AND c.type='post' AND r.meta_id=?
    ORDER BY c.published_at ASC, c.id ASC`).all(L, cat.id);
  const i = rows.findIndex(r => Number(r.id) === id);
  if (i < 0) return { prev: null, next: null };
  const map = r => (r.title ? { id: r.id, title: r.title, slug: r.slug } : null);
  return { prev: rows[i - 1] ? map(rows[i - 1]) : null, next: rows[i + 1] ? map(rows[i + 1]) : null };
}

function archiveMonths() {
  const d = open();
  return stmt(`SELECT pub_y y, pub_m m, COUNT(*) n FROM contents
    WHERE ${PUB()} AND type='post' AND pub_y>0 GROUP BY pub_y, pub_m ORDER BY pub_y DESC, pub_m DESC`).all();
}

function listByArchive(y, m, lang, page) {
  const d = open();
  const p = Math.max(1, page | 0);
  const off = (p - 1) * PER_PAGE;
  const w = m ? 'c.pub_y=? AND c.pub_m=?' : 'c.pub_y=?';
  const args = m ? [y, m] : [y];

  if (!lang || lang === DEFAULT_LANG) {
    const total = stmt(`SELECT COUNT(*) c FROM contents c WHERE ${PUB('c')} AND c.type='post' AND ${w}`).get(...args).c;
    const rows = stmt(`SELECT id,title,slug,excerpt,published_at,views FROM contents c
      WHERE ${PUB('c')} AND c.type='post' AND ${w}
      ORDER BY published_at DESC, id DESC LIMIT ? OFFSET ?`).all(...args, PER_PAGE, off);
    return { rows: rows.map(r => ({ ...r, lang: DEFAULT_LANG })), total, page: p, perPage: PER_PAGE, pages: Math.max(1, Math.ceil(total / PER_PAGE)) };
  }

  const cond = `p.lang=? AND p.status='publish' AND ${PUB('c')} AND c.type='post' AND ${w}`;
  const total = stmt(`SELECT COUNT(*) c FROM poly_contents p JOIN contents c ON c.id=p.group_id WHERE ${cond}`).get(lang, ...args).c;
  const rows = stmt(`SELECT p.group_id AS id, p.title, p.slug, p.excerpt, c.published_at, c.views
    FROM poly_contents p JOIN contents c ON c.id=p.group_id WHERE ${cond}
    ORDER BY c.published_at DESC, c.id DESC LIMIT ? OFFSET ?`).all(lang, ...args, PER_PAGE, off);
  return { rows: rows.map(r => ({ ...r, lang })), total, page: p, perPage: PER_PAGE, pages: Math.max(1, Math.ceil(total / PER_PAGE)) };
}


function search(q, lang, page, opts) {
  const d = open();
  // P0-3 配套：查询词长度封顶 40 字符（防止超长 LIKE 拖慢全表扫描）；
  // 单个汉字允许（中文一词一字是正常搜索），其它语言至少 2 个字符。
  let kw = String(q || '').trim().slice(0, 40);
  const A0 = require('./search');
  if (kw.length === 1 && !A0.isCJK(kw)) kw = '';
  if (!kw) return { rows: [], total: 0, page: 1, perPage: PER_PAGE, pages: 1, q: '', plan: null };
  const p = Math.max(1, page | 0);
  const off = (p - 1) * PER_PAGE;

  const A = require('./search');
  const { phrases, grams } = A.analyze(kw);
  const termsL1 = phrases.length ? phrases : [kw];
  const termsL2 = grams.length ? grams : [];

  const isDefault = !lang || lang === DEFAULT_LANG;
  const T = isDefault ? 'contents' : 'poly_contents p JOIN contents c ON c.id=p.group_id';
  const fTitle = isDefault ? 'title' : 'p.title';
  const fExcerpt = isDefault ? 'excerpt' : 'p.excerpt';
  const fContent = isDefault ? 'content' : 'p.content';
  const where0 = isDefault
    ? `${PUB()} AND type='post'`
    : `p.lang=? AND p.status='publish' AND ${PUB('c')} AND c.type='post'`;
  const baseArgs = isDefault ? [] : [lang];

  const esc = v => v.replace(/[\\%_]/g, ch => '\\' + ch);
  const like = v => '%' + esc(v) + '%';

  function layer(terms) {
    const conds = [];
    const args = [];
    const score = [];
    for (const t of terms) {
      const L = like(t);
      conds.push(`(${fTitle} LIKE ? ESCAPE '\\' OR ${fExcerpt} LIKE ? ESCAPE '\\' OR ${fContent} LIKE ? ESCAPE '\\')`);
      args.push(L, L, L);
      score.push(`(CASE WHEN ${fTitle} LIKE ? ESCAPE '\\' THEN 10 ELSE 0 END`
        + ` + CASE WHEN ${fExcerpt} LIKE ? ESCAPE '\\' THEN 4 ELSE 0 END`
        + ` + CASE WHEN ${fContent} LIKE ? ESCAPE '\\' THEN 1 ELSE 0 END)`);
    }
    return { conds, score };
  }

  function build(terms, mode) {
    const scoreExpr = [];
    const scoreArgs = [];
    const conds = [];
    const whereArgs = [];
    const hitExpr = [];
    const hitArgs = [];
    for (const t of terms) {
      const L = like(t);
      scoreExpr.push(`(CASE WHEN ${fTitle} LIKE ? ESCAPE '\\' THEN 10 ELSE 0 END`
        + ` + CASE WHEN ${fExcerpt} LIKE ? ESCAPE '\\' THEN 4 ELSE 0 END`
        + ` + CASE WHEN ${fContent} LIKE ? ESCAPE '\\' THEN 1 ELSE 0 END)`);
      scoreArgs.push(L, L, L);
      const one = `(${fTitle} LIKE ? ESCAPE '\\' OR ${fExcerpt} LIKE ? ESCAPE '\\' OR ${fContent} LIKE ? ESCAPE '\\')`;
      conds.push(one);
      whereArgs.push(L, L, L);
      hitExpr.push(`(CASE WHEN ${one} THEN 1 ELSE 0 END)`);
      hitArgs.push(L, L, L);
    }
    return {
      score: scoreExpr.join(' + '), scoreArgs,
      cond: conds.join(mode === 'and' ? ' AND ' : ' OR '), whereArgs,
      hit: hitExpr.join(' + '), hitArgs,
    };
  }

  const wholeL = like(kw);
  const wholeScore = `(CASE WHEN ${fTitle} LIKE ? ESCAPE '\\' THEN 30 ELSE 0 END)`;
  const wholeArgs = [wholeL];

  const l1 = build(termsL1, 'and');
  const l2 = termsL2.length ? build(termsL2, 'any') : null;
  const needHits = termsL2.length ? Math.max(1, Math.ceil(termsL2.length * 0.6)) : 0;

  const cols = isDefault
    ? 'id, title, slug, excerpt, published_at, views'
    : 'p.group_id AS id, p.title, p.slug, p.excerpt, c.published_at, c.views';

  function runLayer(L, extraScore, extraArgs) {
    const hitSel = L.hit ? `, (${L.hit}) AS hits` : ', 0 AS hits';
    const sql = `SELECT ${cols}, (${L.score}${extraScore ? ' + ' + extraScore : ''}) AS score${hitSel}
      FROM ${T} WHERE ${where0} AND (${L.cond})
      ORDER BY score DESC, published_at DESC, id DESC`;
    const args = [...L.scoreArgs, ...extraArgs, ...(L.hitArgs || []), ...baseArgs, ...L.whereArgs];
    const rows = stmt(sql).all(...args);
    return new Map(rows.map(r => [r.id, r]));
  }

  let merged = runLayer(l1, wholeScore, wholeArgs);
  const n1 = merged.size;
  let n2 = 0;

  if (merged.size < 3 && l2) {
    const raw = runLayer(l2, wholeScore, wholeArgs);
    const m2 = new Map([...raw].filter(([, row]) => (row.hits || 0) >= needHits));
    n2 = m2.size;
    for (const [id, row] of m2) {
      const old = merged.get(id);
      if (old) old.score = old.score + row.score;
      else { row.score = row.score - 5; merged.set(id, row); }
    }
  }
  const plan = n1 && n2 ? 'phrase+gram' : n1 ? 'phrase' : n2 ? 'gram' : 'none';

  
  const ban = new Set(((opts && opts.exclude) || []).map(Number));
  const all = [...merged.values()]
    .filter(r => !ban.has(Number(r.id)))
    .sort((a, b) => (b.score - a.score) || String(b.published_at).localeCompare(String(a.published_at)));
  const total = all.length;
  const rows = all.slice(off, off + PER_PAGE).map(r => ({ ...r, lang: isDefault ? DEFAULT_LANG : lang }));

  return {
    rows, total, page: p, perPage: PER_PAGE,
    pages: Math.max(1, Math.ceil(total / PER_PAGE)),
    q: kw,
    terms: { phrases: termsL1, grams: termsL2 },
    plan,
  };
}

function siteCounts() {
  const d = open();
  return {
    posts: stmt(`SELECT COUNT(*) c FROM contents WHERE ${PUB()} AND type='post'`).get().c,
    pages: stmt(`SELECT COUNT(*) c FROM contents WHERE ${PUB()} AND type='page'`).get().c,
    views: stmt(`SELECT COALESCE(SUM(views),0) v FROM contents WHERE ${PUB()}`).get().v,
  };
}

function latest(lang, n) {
  return listPosts(lang, 1, { perPage: n || 8 }).rows;
}

module.exports = {
  open, stmt, upgrade, reload, options, opt, optL, num, languages, i18nOn,
  
  PUB,
  
  blogCond: _blogCond,
  metaCond: _metaCond,
  
  cacheKey,
  tenantId, tenantKey, TENANT_PFX, TENANT_GLOBAL, TENANT_NAMES,
  listPosts, findBySlug, translations,
  metaBySlug, metaName, metaSlug, listByMeta, topByMeta, categories, tags, allTags, metasOf, factsOf,
  archiveMonths, listByArchive, adjacentOf,
  search, latest, siteCounts, navCounts,
  PER_PAGE, DEFAULT_LANG,
};
