'use strict';

const CONTENT_TYPES = ['page', 'post', 'product', 'case', 'job', 'download', 'doc'];

const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const TAG = require('./tag-slug');
const TIME = require('./time');        

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');


function curBlog() {
  try {
    const B = require('./blog-host');
    const id = Number(B.blogId());
    
    return id || 1;
  } catch (e) { return 1; }
}


function notifyPublished(id, blogId) {
  try {
    const S = require('./subscribe');
    
    const d = open();
    const it = d.prepare('SELECT id,title,slug,excerpt FROM contents WHERE id=?').get(Number(id));
    if (!it || !it.slug) return;
    S.notifyPost(blogId || curBlog(), it, { origin: siteOrigin() });
  } catch (e) {
    console.error('[subscribe] 发文通知入队失败：', e && e.message);
  }
}


function siteOrigin() {
  try {
    const o = require('./blog-host').currentOrigin();
    if (o) return o;
  } catch (e) {  }
  return (process.env.PUBLIC_ORIGIN || '').replace(/\/+$/, '');
}


function cCond(alias) {
  const p = alias ? alias + '.' : '';
  return ` AND COALESCE(${p}blog_id,1) = ?`;
}


function mCond(alias) {
  const p = alias ? alias + '.' : '';
  return ` AND (COALESCE(${p}blog_id,1) = ? OR COALESCE(${p}blog_id,0) = 0)`;
}

let db = null;

function open() {
  if (db) return db;
  db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA busy_timeout = 5000');
  require('./sqlite-pragma').tuneWrite(db);
  return db;
}

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);


function slugify(s) {
  return String(s || '')
    .normalize('NFKC')          
    .trim()
    .toLowerCase()
    .replace(/['"’‘“”`´·]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120)
    .replace(/-+$/, '');        
}

function metaSlug(s) {
  return TAG.slug(s) || slugify(s) || '';
}


function listContent(q = {}) {
  const d = open();
  const type = q.type === 'page' ? 'page' : 'post';
  const per = Math.min(100, Math.max(5, Number(q.perPage) || 20));
  const page = Math.max(1, Number(q.page) || 1);
  const where = ["c.type = ?"];
  const args = [type];
  
  where.push('COALESCE(c.blog_id,1) = ?');
  const bid = curBlog();
  args.push(bid);

  if (q.status && q.status !== 'all') { where.push('c.status = ?'); args.push(q.status); }
  else where.push("c.status <> 'trash'");

  if (q.kw) {
    where.push('(c.title LIKE ? OR c.slug LIKE ? OR c.content LIKE ?)');
    const k = '%' + q.kw + '%';
    args.push(k, k, k);
  }
  if (q.cat) {
    where.push('EXISTS (SELECT 1 FROM relationships r WHERE r.content_id=c.id AND r.meta_id=?)');
    args.push(Number(q.cat));
  }
  const W = where.join(' AND ');

  const total = d.prepare(`SELECT COUNT(*) n FROM contents c WHERE ${W}`).get(...args).n;
  const rows = d.prepare(
    `SELECT c.id, c.title, c.slug, c.status, c.type, c.created_at, c.updated_at,
            c.published_at, c.views, c.excerpt, c.words,
            (SELECT GROUP_CONCAT(m.name, '、') FROM relationships r JOIN metas m ON m.id=r.meta_id
              WHERE r.content_id=c.id AND m.type='category') AS cats,
            (SELECT GROUP_CONCAT(m.name, '、') FROM relationships r JOIN metas m ON m.id=r.meta_id
              WHERE r.content_id=c.id AND m.type='tag') AS tags,
            (SELECT COUNT(*) FROM poly_contents p WHERE p.group_id=c.id AND p.status='publish') AS langs
       FROM contents c WHERE ${W}
      ORDER BY COALESCE(c.published_at, c.created_at) DESC, c.id DESC
      LIMIT ? OFFSET ?`
  ).all(...args, per, (page - 1) * per);

  return { rows, total, page, per, pages: Math.max(1, Math.ceil(total / per)) };
}

function counts(type = 'post') {
  const d = open();
  
  const r = d.prepare(
    `SELECT status, COUNT(*) n FROM contents WHERE type=? AND COALESCE(blog_id,1)=? GROUP BY status`
  ).all(type, curBlog());
  const o = { all: 0, publish: 0, draft: 0, private: 0, trash: 0 };
  for (const x of r) o[x.status] = x.n;
  o.all = r.filter(x => x.status !== 'trash').reduce((a, x) => a + x.n, 0);
  return o;
}


function getContent(id) {
  const d = open();
  
  const c = d.prepare('SELECT * FROM contents WHERE id=? AND COALESCE(blog_id,1)=?')
    .get(Number(id), curBlog());
  if (!c) return null;
  const metas = d.prepare(
    `SELECT m.id, m.name, m.type, m.slug FROM relationships r JOIN metas m ON m.id=r.meta_id
      WHERE r.content_id=? ORDER BY m.type, r."order"`
  ).all(c.id);
  const tr = d.prepare(
    `SELECT id, lang, title, slug, excerpt, content, status, manual_override
       FROM poly_contents WHERE group_id=? ORDER BY lang`
  ).all(c.id);
  return { ...c, cats: metas.filter(m => m.type === 'category'), tags: metas.filter(m => m.type === 'tag'), translations: tr };
}

// 写入前让插件把关（唯一出口：不管从后台 API、导入包还是别处写文章，都要过这一道）。
// 插件返回 ok:false 就抛 SPAM_BLOCKED，由调用方（admin-api 返回 422、导入页显示原因）接住。
function guardContent(fields, ctx) {
  let r;
  try { r = require('./plugins').check('content.beforeSave', fields, ctx || {}); }
  catch (e) {
    console.error('[content-guard] 钩子执行失败（已放行）：' + (e && e.message));
    return;
  }
  if (r && r.ok === false) {
    const err = new Error(r.err || '内容被拦截');
    err.code = r.code || 'SPAM_BLOCKED';
    err.status = 422;
    throw err;
  }
}

function createContent(f) {
  const d = open();
  const t = now();
  const bid = curBlog();
  
  const slug = f.slug || slugify(f.title) || '';
  const status = f.status || 'draft';
  const publishedAt = status === 'publish' ? t : null;
  const y = publishedAt ? Number(publishedAt.slice(0, 4)) : null;
  const m = publishedAt ? Number(publishedAt.slice(5, 7)) : null;
  const body = f.content || '';
  const type = CONTENT_TYPES.includes(f.type) ? f.type : 'post';
  const authorId = f.author_id || 1;

  guardContent({
    id: 0, type, status, title: f.title || '(无标题)', slug,
    excerpt: f.excerpt || '', description: f.description || '', keywords: f.keywords || '',
    content: body, author_id: authorId, blog_id: bid,
  }, { isNew: true, prevStatus: '', kind: 'content' });

  const r = d.prepare(
    `INSERT INTO contents
      (type, status, title, slug, excerpt, description, keywords, content, words,
       content_format, author_id, template, "order", featured, allow_comment,
       views, password, published_at, pub_y, pub_m, created_at, updated_at, blog_id)
     VALUES (?,?,?,?,?,?,?,?,?,'markdown',?,'',0,0,1,0,'',?,?,?,?,?,?)`
  ).run(
    
    type, status,
    f.title || '(无标题)', slug, f.excerpt || '', f.description || '', f.keywords || '',
    body, countWords(body),
    authorId,
    publishedAt, y, m, t, t,
    
    bid
  );
  const id = Number(r.lastInsertRowid);
  if (!slug) d.prepare('UPDATE contents SET slug=? WHERE id=?').run('p' + id, id);
  
  if (status === 'publish') notifyPublished(id, bid);
  return id;
}

function countWords(s) {
  const txt = String(s || '').replace(/```[\s\S]*?```/g, ' ');
  const han = (txt.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  const latin = (txt.match(/[A-Za-z0-9][A-Za-z0-9'’-]*/g) || []).length;
  return han + latin;
}

function updateContent(id, f) {
  const d = open();
  const bid = curBlog();
  
  const cur = d.prepare('SELECT * FROM contents WHERE id=? AND COALESCE(blog_id,1)=?')
    .get(Number(id), bid);
  if (!cur) return false;
  // 合并后的最终稿过一遍插件把关：改标题/正文要过、草稿→发布要过；
  // 往下架（改回 draft / 移回收站）不拦——不然垃圾文章反而删不掉。
  const changing = ['title', 'slug', 'excerpt', 'content', 'keywords', 'description']
    .some(k => f[k] !== undefined);
  const merged = {
    id: Number(id), type: cur.type,
    title: f.title !== undefined ? f.title : cur.title,
    slug: f.slug !== undefined ? f.slug : cur.slug,
    excerpt: f.excerpt !== undefined ? f.excerpt : cur.excerpt,
    description: f.description !== undefined ? f.description : cur.description,
    keywords: f.keywords !== undefined ? f.keywords : cur.keywords,
    content: f.content !== undefined ? f.content : cur.content,
    status: f.status !== undefined ? f.status : cur.status,
    author_id: cur.author_id, blog_id: bid,
  };
  const becomingPublish = merged.status === 'publish' && cur.status !== 'publish';
  if (changing || becomingPublish) {
    guardContent(merged, { isNew: false, prevStatus: cur.status, kind: 'content' });
  }
  const t = now();
  const sets = [];
  const args = [];
  for (const k of ['title', 'slug', 'excerpt', 'content', 'keywords', 'description', 'status', 'featured', 'order']) {
    if (f[k] === undefined) continue;
    sets.push(`${k}=?`); args.push(f[k]);
  }
  if (f.content !== undefined) { sets.push('words=?'); args.push(countWords(f.content)); }
  if (f.status === 'publish' && !cur.published_at) {
    sets.push('published_at=?', 'pub_y=?', 'pub_m=?');
    args.push(t, Number(t.slice(0, 4)), Number(t.slice(5, 7)));
  }
  sets.push('updated_at=?'); args.push(t);
  d.prepare(`UPDATE contents SET ${sets.join(', ')} WHERE id=? AND COALESCE(blog_id,1)=?`)
    .run(...args, Number(id), bid);
  
  if (f.status === 'publish' && cur.status !== 'publish') notifyPublished(Number(id), bid);
  return true;
}

function setStatus(id, status) {
  return updateContent(id, { status });
}


function deleteContent(id) {
  const d = open();
  const n = Number(id);
  const own = d.prepare('SELECT id FROM contents WHERE id=? AND COALESCE(blog_id,1)=?').get(n, curBlog());
  if (!own) return false;
  d.prepare('DELETE FROM relationships WHERE content_id=?').run(n);
  d.prepare('DELETE FROM poly_contents WHERE group_id=?').run(n);
  d.prepare('DELETE FROM contents WHERE id=? AND COALESCE(blog_id,1)=?').run(n, curBlog());
  return true;
}


function setMetas(contentId, catIds = [], tagIds = []) {
  const d = open();
  const cid = Number(contentId);
  
  const own = d.prepare('SELECT id FROM contents WHERE id=? AND COALESCE(blog_id,1)=?').get(cid, curBlog());
  if (!own) return false;
  
  const okMeta = d.prepare('SELECT id FROM metas WHERE id=? AND (COALESCE(blog_id,1)=? OR COALESCE(blog_id,0)=0)');
  d.prepare("DELETE FROM relationships WHERE content_id=?").run(cid);
  let o = 0;
  const ins = d.prepare('INSERT INTO relationships (content_id, meta_id, "order") VALUES (?,?,?)');
  for (const mid of [...catIds, ...tagIds]) {
    if (!mid) continue;
    if (!okMeta.get(Number(mid), curBlog())) continue;
    ins.run(cid, Number(mid), ++o);
  }
}


function setSpecs(contentId, sp) {
  const d = open();
  const cid = Number(contentId);
  d.prepare("DELETE FROM fields WHERE content_id=? AND name LIKE 'spec_%'").run(cid);
  const ins = d.prepare('INSERT INTO fields (content_id, name, value) VALUES (?,?,?)');
  for (const [k, v] of Object.entries(sp || {})) {
    const key = String(k || '').trim();
    const val = String(v == null ? '' : v).trim();
    if (!key || !val) continue;
    ins.run(cid, 'spec_' + key, val);
  }
  
  syncValues(cid);
}


function syncValues(contentId) {
  const cid = Number(contentId) || 0;
  if (!cid) return { ok: false, n: 0 };
  let CM;
  try { CM = require('./content-model'); } catch (e) { return { ok: false, n: 0 }; }
  try {
    CM.ensureSchema();
    const d = open();
    const type = (d.prepare('SELECT type FROM contents WHERE id=?').get(cid) || {}).type || '';
    const model = type ? CM.getModel(type) : null;
    const schema = model ? model.schema : [];
    const rows = d.prepare('SELECT name,value FROM fields WHERE content_id=?').all(cid);
    const vals = {};
    for (const r of rows) {
      const k = String(r.name || '').trim();
      const v = String(r.value == null ? '' : r.value);
      if (k && v) vals[k] = v;
    }
    const r2 = CM.saveValues(cid, schema, vals);
    return { ok: !!r2.ok, n: Object.keys(vals).length };
  } catch (e) {
    console.error('[admin-db] 双写 content_values 失败 cid=' + cid + '：' + (e && e.message));
    return { ok: false, n: 0 };
  }
}


function getSpecs(contentId) {
  const d = open();
  const out = {};
  for (const r of d.prepare("SELECT name,value FROM fields WHERE content_id=? AND name LIKE 'spec_%' ORDER BY id").all(Number(contentId))) {
    out[String(r.name).slice(5)] = String(r.value || '');
  }
  return out;
}

function allMetas(type) {
  const d = open();
  
  return d.prepare(
    `SELECT m.id, m.name, m.slug, m.names_i18n,
            (SELECT COUNT(*) FROM relationships r JOIN contents c ON c.id=r.content_id
              WHERE r.meta_id=m.id AND COALESCE(c.blog_id,1)=?) AS cnt
       FROM metas m WHERE m.type=? AND (COALESCE(m.blog_id,1)=? OR COALESCE(m.blog_id,0)=0)
      ORDER BY m.name`
  ).all(curBlog(), type === 'tag' ? 'tag' : 'category', curBlog());
}


function metaSlug(s) {
  return slugify(TAG.slug(s)) || slugify(s) || '';
}


const META_SPLIT = /[,，;；\n]/;

function createMeta(type, name, slug) {
  const d = open();
  const t = now();
  const bid = curBlog();
  const kind = type === 'category' ? 'category' : 'tag';

  const parts = String(name || '')
    .split(META_SPLIT)
    .map(x => TAG.norm(x))
    .filter(Boolean);
  if (!parts.length) return 0;

  const ids = [];
  for (const nm of parts) {
    
    const hit = d.prepare(
      `SELECT id FROM metas WHERE type=? AND name=?
         AND (COALESCE(blog_id,1)=? OR COALESCE(blog_id,0)=0)
       ORDER BY CASE WHEN COALESCE(blog_id,1)=? THEN 0 ELSE 1 END LIMIT 1`
    ).get(kind, nm, bid, bid);
    if (hit) { ids.push(Number(hit.id)); continue; }

    
    const given = parts.length > 1 ? '' : String(slug || '').trim();
    const s = given || metaSlug(nm) || '';

    const max = d.prepare('SELECT COALESCE(MAX("order"),0) o FROM metas WHERE type=? AND COALESCE(blog_id,1)=?')
      .get(kind, bid).o;
    
    const r = d.prepare(
      `INSERT INTO metas (type, name, name_en, names_i18n, slug_i18n, slug, parent, description,
                          "order", count, created_at, updated_at, blog_id)
       VALUES (?,?,?,NULL,NULL,?,0,'',?,0,?,?,?)`
    ).run(kind, nm, nm, s, max + 1, t, t, bid);
    const id = Number(r.lastInsertRowid);
    
    if (!s) d.prepare('UPDATE metas SET slug=? WHERE id=?').run((kind === 'category' ? 'c' : 't') + id, id);
    ids.push(id);
  }
  return ids[0] || 0;
}


function renameMeta(id, name, slug) {
  const d = open();
  const t = now();
  const own = d.prepare('SELECT id FROM metas WHERE id=? AND COALESCE(blog_id,1)=?').get(Number(id), curBlog());
  if (!own) return false;
  const sets = ['name=?', 'updated_at=?'];
  const args = [name, t];
  
  const s = slug ? metaSlug(slug) : '';
  if (s) { sets.push('slug=?'); args.push(s); }
  d.prepare(`UPDATE metas SET ${sets.join(', ')} WHERE id=? AND COALESCE(blog_id,1)=?`)
    .run(...args, Number(id), curBlog());
  return true;
}

function deleteMeta(id) {
  const d = open();
  const n = Number(id);
  const own = d.prepare('SELECT id FROM metas WHERE id=? AND COALESCE(blog_id,1)=?').get(n, curBlog());
  if (!own) return false;
  d.prepare('DELETE FROM relationships WHERE meta_id=?').run(n);
  d.prepare('DELETE FROM metas WHERE id=? AND COALESCE(blog_id,1)=?').run(n, curBlog());
  return true;
}


function saveTranslation(groupId, lang, f) {
  const d = open();
  const gid = Number(groupId);
  const t = now();
  const row = d.prepare('SELECT id, title, slug, excerpt, content, status FROM poly_contents WHERE group_id=? AND lang=?').get(gid, lang);
  // 译文也是对外内容：同样过插件把关（按主文章的 blog_id 归属）
  let tblog = 1;
  try {
    const own = d.prepare('SELECT COALESCE(blog_id,1) AS b FROM contents WHERE id=?').get(gid);
    if (own && own.b) tblog = Number(own.b) || 1;
  } catch (e) { /* 查不到归属按主站 */ }
  const tmerged = {
    id: gid, type: 'translation', blog_id: tblog, author_id: 0,
    title: f.title !== undefined ? f.title : (row ? row.title : ''),
    slug: f.slug !== undefined ? f.slug : (row ? row.slug : ''),
    excerpt: f.excerpt !== undefined ? f.excerpt : (row ? row.excerpt : ''),
    description: '', keywords: '',
    content: f.content !== undefined ? f.content : (row ? row.content : ''),
    status: f.status !== undefined ? f.status : (row ? row.status : 'draft'),
  };
  guardContent(tmerged, { isNew: !row, prevStatus: row ? row.status : '', kind: 'translation' });
  if (row) {
    const sets = ['updated_at=?', 'manual_override=1', 'stale=0'];
    const args = [t];
    for (const k of ['title', 'slug', 'excerpt', 'content', 'status']) {
      if (f[k] === undefined) continue;
      sets.push(`${k}=?`); args.push(f[k]);
    }
    d.prepare(`UPDATE poly_contents SET ${sets.join(', ')} WHERE id=?`).run(...args, row.id);
    return row.id;
  }
  const r = d.prepare(
    `INSERT INTO poly_contents (group_id, lang, title, slug, excerpt, keywords, description, content,
                                status, ai_generated, source_lang, created_at, updated_at,
                                manual_override, ai_revision, stale)
     VALUES (?,?,?,?,?,'','',?,?,0,'zh',?,?,1,0,0)`
  ).run(
    gid, lang, f.title || '', f.slug || '', f.excerpt || '', f.content || '',
    f.status || 'draft', t, t
  );
  return Number(r.lastInsertRowid);
}


function getOption(name) {
  const r = open().prepare('SELECT value FROM options WHERE name=?').get(name);
  return r ? r.value : null;
}


function setOption(name, value) {
  const d = open();
  const t = now();
  const cur = d.prepare('SELECT name FROM options WHERE name=?').get(name);
  if (cur) d.prepare('UPDATE options SET value=?, updated_at=? WHERE name=?').run(String(value), t, name);
  else d.prepare('INSERT INTO options (name, value, autoload, updated_at) VALUES (?,?,1,?)').run(name, String(value), t);
  try { require('./db').reload(); } catch (e) {  }
}

function optionsByPrefix(prefix) {
  return open().prepare('SELECT name, value FROM options WHERE name LIKE ? ORDER BY name')
    .all(prefix + '%');
}



const CMT_OWN = `EXISTS (SELECT 1 FROM contents cx WHERE cx.id = c.content_id
  AND COALESCE(cx.blog_id,1) = ?)`;

function listComments(q = {}) {
  const d = open();
  const status = ['pending', 'approved', 'spam'].includes(q.status) ? q.status : 'all';
  const kind = ['normal', 'segment'].includes(q.kind) ? q.kind : '';
  const kw = String(q.kw || '').trim().slice(0, 80);
  const perPage = Math.min(100, Math.max(5, Number(q.perPage) || 20));
  const page = Math.max(1, Number(q.page) || 1);

  const where = [CMT_OWN], args = [curBlog()];
  if (status !== 'all') { where.push('c.status = ?'); args.push(status); }
  if (kind) { where.push('c.kind = ?'); args.push(kind); }
  if (kw) {
    where.push('(c.body LIKE ? OR c.author_name LIKE ? OR t.title LIKE ?)');
    const like = '%' + kw + '%';
    args.push(like, like, like);
  }
  const w = 'WHERE ' + where.join(' AND ');

  const total = d.prepare(
    `SELECT COUNT(*) n FROM comments c LEFT JOIN contents t ON t.id=c.content_id ${w}`
  ).get(...args).n;

  const rows = d.prepare(
    `SELECT c.id, c.content_id, c.parent_id, c.author_id, c.author_name, c.author_email,
            c.author_url, c.ip, c.agent, c.body, c.quote, c.kind, c.anchor_ref, c.anchor_quote,
            c.status, c.created_at, t.title, t.slug, t.type AS ctype
       FROM comments c LEFT JOIN contents t ON t.id=c.content_id
       ${w}
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT ? OFFSET ?`
  ).all(...args, perPage, (page - 1) * perPage);

  return { rows, total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)) };
}

function commentCounts() {
  const out = { all: 0, pending: 0, approved: 0, spam: 0 };
  try {
    
    for (const r of open().prepare(
      `SELECT c.status, COUNT(*) n FROM comments c WHERE ${CMT_OWN} GROUP BY c.status`
    ).all(curBlog())) {
      out[r.status] = r.n;
      out.all += r.n;
    }
  } catch (e) {  }
  return out;
}

function getComment(id) {
  return open().prepare(
    `SELECT c.*, t.title, t.slug FROM comments c LEFT JOIN contents t ON t.id=c.content_id
      WHERE c.id=? AND ${CMT_OWN}`
  ).get(Number(id), curBlog()) || null;
}

function childComments(id) {
  return open().prepare(
    `SELECT c.id, c.author_name, c.created_at FROM comments c
      WHERE c.parent_id=? AND ${CMT_OWN}`
  ).all(Number(id), curBlog());
}

function setCommentStatus(id, status) {
  if (!['pending', 'approved', 'spam'].includes(status)) throw new Error('bad status');
  const n = open().prepare(
    `UPDATE comments SET status=?, updated_at=? WHERE id=? AND ${CMT_OWN}`
  ).run(status, now(), Number(id), curBlog());
  return Number(n && n.changes) > 0;
}

function deleteComment(id) {
  const d = open();
  const n = Number(id);
  const own = getComment(n);
  if (!own) return false;
  d.prepare('UPDATE comments SET parent_id=NULL WHERE parent_id=?').run(n);
  d.prepare(`DELETE FROM comments WHERE id=? AND ${CMT_OWN}`).run(n, curBlog());
  return true;
}

function bulkComments(ids, status) {
  const list = (Array.isArray(ids) ? ids : []).map(Number).filter(n => n > 0);
  if (!list.length) return 0;
  
  const d = open();
  const bid = curBlog();
  const mine = [];
  const probe = d.prepare(`SELECT 1 FROM comments c WHERE c.id=? AND ${CMT_OWN}`);
  for (const id of list) {
    let hit = null;
    try { hit = probe.get(id, bid); } catch (e) { hit = null; }
    if (hit) mine.push(id);
  }
  if (!mine.length) return 0;
  if (status === 'delete') {
    d.exec('BEGIN');
    try {
      for (const id of mine) {
        d.prepare('UPDATE comments SET parent_id=NULL WHERE parent_id=?').run(id);
        d.prepare(`DELETE FROM comments WHERE id=? AND ${CMT_OWN}`).run(id, bid);
      }
      d.exec('COMMIT');
    } catch (e) { d.exec('ROLLBACK'); throw e; }
    return mine.length;
  }
  if (!['pending', 'approved', 'spam'].includes(status)) throw new Error('bad status');
  const st = d.prepare(`UPDATE comments SET status=?, updated_at=? WHERE id=? AND ${CMT_OWN}`);
  d.exec('BEGIN');
  try {
    for (const id of mine) st.run(status, now(), id, bid);
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; }
  return mine.length;
}

function uploadsDir() {
  return process.env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'uploads');
}

const MEDIA_INDEX = '_index.json';

function mediaIndex() {
  const f = path.join(uploadsDir(), MEDIA_INDEX);
  try {
    const o = JSON.parse(fs.readFileSync(f, 'utf8'));
    return o && typeof o === 'object' ? o : {};
  } catch (e) {
    return {};   
  }
}

function writeMediaIndex(obj) {
  const dir = uploadsDir();
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, MEDIA_INDEX);
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1));
  fs.renameSync(tmp, f);
}

function setMediaMeta(url, meta) {
  const idx = mediaIndex();
  const prev = idx[url] || {};
  idx[url] = {
    ...prev,
    ...meta,
    at: new Date().toISOString(),
  };
  writeMediaIndex(idx);
  return idx[url];
}

function dropMediaMeta(url) {
  const idx = mediaIndex();
  if (!Object.prototype.hasOwnProperty.call(idx, url)) return false;
  delete idx[url];
  writeMediaIndex(idx);
  return true;
}

function findRefsTo(url) {
  if (!url) return [];
  const d = open();
  const like = '%' + String(url).replace(/[\\%_]/g, c => '\\' + c) + '%';
  const out = [];
  const push = (row, lang) => {
    if (!row) return;
    if (out.some(x => x.id === row.id && x.lang === lang)) return;
    out.push({ id: row.id, title: row.title || '(无标题)', status: row.status || '', lang: lang || 'zh' });
  };
  try {
    for (const r of d.prepare("SELECT id, title, status FROM contents WHERE content LIKE ? ESCAPE '\\' LIMIT 20").all(like)) push(r, 'zh');
  } catch (e) {  }
  try {
    for (const r of d.prepare("SELECT group_id AS id, title, status, lang FROM poly_contents WHERE content LIKE ? ESCAPE '\\' LIMIT 20").all(like)) push(r, r.lang);
  } catch (e) {  }
  return out;
}


function staticImgDir() {
  return path.join(path.dirname(uploadsDir()), 'static', 'img');
}


function staticPathOf(url) {
  const u = String(url || '');
  if (!u.startsWith('/static/')) return '';
  const base = path.dirname(uploadsDir());
  const rel = u.replace(/^\/static\//, '');
  const full = path.join(base, 'static', rel);
  return full.startsWith(path.join(base, 'static') + path.sep) ? full : '';
}


function listMedia(limit = 120) {
  try {
    return require('./media').list({ limit });
  } catch (e) {
    return legacyScan(limit);
  }
}


function legacyScan(limit = 120) {
  const root = uploadsDir();
  const idx = mediaIndex();
  const bid = curBlog();
  
  const mine = (url) => bid === 1 || Number((idx[url] || {}).by || 0) === bid;
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 4 || out.length >= limit) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      if (out.length >= limit) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full, depth + 1); continue; }
      if (!/\.(webp|jpe?g|png|gif|avif|svg)$/i.test(e.name)) continue;
      let st;
      try { st = fs.statSync(full); } catch (err) { continue; }
      const url = '/uploads/' + path.relative(root, full).split(path.sep).join('/');
      if (!mine(url)) continue;
      const meta = idx[url] || {};
      out.push({
        url,
        name: e.name,
        size: st.size,
        mtime: TIME.day(st.mtime.toISOString()) || st.mtime.toISOString().slice(0, 10),
        alt: Object.prototype.hasOwnProperty.call(meta, 'alt') ? String(meta.alt) : null,
        original: meta.name || '',
      });
    }
  };
  walk(root, 0);

  
  const sroot = staticImgDir();
  const walkStatic = (dir, depth) => {
    if (depth > 6 || out.length >= limit) return;
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of ents) {
      if (out.length >= limit) return;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walkStatic(full, depth + 1); continue; }
      if (!/\.(webp|jpe?g|png|gif|avif|svg)$/i.test(e.name)) continue;
      let st;
      try { st = fs.statSync(full); } catch (err) { continue; }
      const url = '/static/img/' + path.relative(sroot, full).split(path.sep).join('/');
      const meta = idx[url] || {};
      out.push({
        url,
        name: e.name,
        size: st.size,
        mtime: TIME.day(st.mtime.toISOString()) || st.mtime.toISOString().slice(0, 10),
        alt: Object.prototype.hasOwnProperty.call(meta, 'alt') ? String(meta.alt) : null,
        original: meta.name || '',
        fromSite: true,             
      });
    }
  };
  
  if (bid === 1) walkStatic(sroot, 0);

  out.sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
  return out;
}

module.exports = {
  open, now, slugify, metaSlug,
  
  blogId: curBlog,
  countWords, listContent, counts, getContent, createContent, updateContent, setStatus, deleteContent,
  setMetas, allMetas, createMeta, renameMeta, deleteMeta,
  setSpecs, getSpecs, syncValues,
  saveTranslation,
  getOption, setOption, optionsByPrefix,
  listComments, commentCounts, getComment, childComments, setCommentStatus, deleteComment, bulkComments,
  uploadsDir, listMedia, legacyScan, mediaIndex, setMediaMeta, dropMediaMeta, findRefsTo,
  staticImgDir, staticPathOf,
};
