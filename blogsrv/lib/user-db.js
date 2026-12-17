'use strict';

const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const D = require('./db');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

let wdb = null;
let ready = false;

function open() {
  if (wdb) return wdb;
  wdb = new DatabaseSync(DB_FILE);
  wdb.exec('PRAGMA busy_timeout = 4000');
  require('./sqlite-pragma').tuneWrite(wdb);
  return wdb;
}

function ensure() {
  if (ready) return open();
  const d = open();
  d.exec(`
    CREATE TABLE IF NOT EXISTS favorites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      content_id INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_favorites ON favorites(user_id, content_id);

    CREATE TABLE IF NOT EXISTS marks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      content_id INTEGER NOT NULL,
      quote TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT 'ffd66b',
      anchor_ref TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_marks_user ON marks(user_id, id DESC);

    CREATE TABLE IF NOT EXISTS annotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      content_id INTEGER NOT NULL,
      mark_id INTEGER,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_annotations_user ON annotations(user_id, id DESC);

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      comment_id INTEGER,
      content_id INTEGER,
      body TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ix_notif_user ON notifications(user_id, is_read, id DESC);

    -- 本地用户镜像：只用于 @提及匹配和"我的评论"显示谁是谁。
    -- 真源在账号服务，这里每次登录/发言时顺手 upsert，不用它做鉴权。
    CREATE TABLE IF NOT EXISTS user_mirror (
      uid INTEGER PRIMARY KEY,
      username TEXT NOT NULL,
      nickname TEXT NOT NULL,
      avatar TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );

    -- 评论的赞同/反对。
    -- voter 是"投票人标识"：登录用 u<uid>，游客用 i<ip_hash> —— 加前缀是为了让两种身份
    -- 绝不撞车（否则 1 号用户和某个 ip_hash=1 的游客会互相覆盖）。
    -- 同一个人对同一条只能有一票，改票走 UPSERT；value=0 表示撤票（直接删行）。
    CREATE TABLE IF NOT EXISTS comment_votes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      comment_id INTEGER NOT NULL,
      voter TEXT NOT NULL,
      value INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_cvote ON comment_votes(comment_id, voter);
    CREATE INDEX IF NOT EXISTS ix_cvote_comment ON comment_votes(comment_id);

    -- 浏览记录（2026-11-24）：老吕要求「用户中心要同步所有频道的…浏览记录」。
    -- 主键 (user_id, content_id)：一个人对一篇文章只留一条，再看只更新时间。
    -- ★ 只记登录用户。游客没有稳定身份，记下来是一串无主的行。
    -- ★ 不记 IP、不记来源：浏览记录只需要"谁看了哪篇、什么时候"。
    CREATE TABLE IF NOT EXISTS user_views (
      user_id    INTEGER NOT NULL,
      content_id INTEGER NOT NULL,
      viewed_at  TEXT NOT NULL,
      PRIMARY KEY (user_id, content_id)
    );
    CREATE INDEX IF NOT EXISTS ix_views_user ON user_views(user_id, viewed_at DESC);
  `);
  ready = true;
  return d;
}


function remember(me) {
  if (!me || !me.id) return;
  const uid = Number(me.id);
  if (!uid) return;
  try {
    const d = ensure();
    d.prepare(
      `INSERT INTO user_mirror (uid, username, nickname, avatar, updated_at) VALUES (?,?,?,?,?)
       ON CONFLICT(uid) DO UPDATE SET username=excluded.username, nickname=excluded.nickname,
         avatar=excluded.avatar, updated_at=excluded.updated_at`
    ).run(uid, String(me.username || '').slice(0, 120), String(me.nickname || me.username || '').slice(0, 120),
      String(me.avatar || '').slice(0, 300), now());
  } catch (e) {  }
}

function findUidsByName(name) {
  const n = String(name || '').trim();
  if (!n) return [];
  try {
    return ensure().prepare(
      'SELECT uid FROM user_mirror WHERE nickname=? OR username=? LIMIT 1'
    ).all(n, n).map(r => r.uid);
  } catch (e) { return []; }
}


function isFav(uid, contentId) {
  try {
    return !!D.open().prepare(
      'SELECT id FROM favorites WHERE user_id=? AND content_id=? LIMIT 1'
    ).get(Number(uid), Number(contentId));
  } catch (e) { return false; }
}

function toggleFav(uid, contentId) {
  const d = ensure();
  const u = Number(uid), c = Number(contentId);
  if (!u || !c) return false;
  const row = d.prepare('SELECT id FROM favorites WHERE user_id=? AND content_id=? LIMIT 1').get(u, c);
  if (row) {
    d.prepare('DELETE FROM favorites WHERE id=?').run(row.id);
    return false;
  }
  d.prepare('INSERT INTO favorites (user_id, content_id, created_at) VALUES (?,?,?)').run(u, c, now());
  return true;
}

function listFavs(uid, limit = 200) {
  try {
    return D.open().prepare(
      `SELECT f.id AS fid, f.created_at AS faved_at,
              c.id, c.title, c.slug, c.views, c.excerpt, c.published_at, c.created_at
         FROM favorites f
         JOIN contents c ON c.id = f.content_id
        WHERE f.user_id = ? AND c.status = 'publish'
        ORDER BY f.id DESC LIMIT ?`
    ).all(Number(uid), limit);
  } catch (e) { return []; }
}


function countFavs(uid) {
  try {
    return D.open().prepare(
      `SELECT COUNT(*) n FROM favorites f
         JOIN contents c ON c.id = f.content_id
        WHERE f.user_id = ? AND c.status = 'publish'`
    ).get(Number(uid)).n;
  } catch (e) { return 0; }
}


const _seen = new Map();
const VIEW_GAP_MS = 10 * 60 * 1000;

function rememberView(uid, contentId) {
  const u = Number(uid), c = Number(contentId);
  if (!u || !c) return;
  const key = u + ':' + c;
  const nowMs = Date.now();
  const last = _seen.get(key) || 0;
  if (nowMs - last < VIEW_GAP_MS) return;
  _seen.set(key, nowMs);
  if (_seen.size > 5000) _seen.clear();
  try {
    ensure().prepare(
      `INSERT INTO user_views (user_id, content_id, viewed_at) VALUES (?,?,?)
       ON CONFLICT(user_id, content_id) DO UPDATE SET viewed_at=excluded.viewed_at`
    ).run(u, c, now());
  } catch (e) {  }
}

function listViews(uid, limit = 30) {
  try {
    return D.open().prepare(
      `SELECT v.viewed_at, c.id, c.title, c.slug, c.views, c.excerpt, c.published_at
         FROM user_views v
         JOIN contents c ON c.id = v.content_id
        WHERE v.user_id = ? AND c.status = 'publish'
        ORDER BY v.viewed_at DESC LIMIT ?`
    ).all(Number(uid), limit);
  } catch (e) { return []; }
}

function countViews(uid) {
  try {
    return D.open().prepare(
      `SELECT COUNT(*) n FROM user_views v JOIN contents c ON c.id=v.content_id
        WHERE v.user_id=? AND c.status='publish'`
    ).get(Number(uid)).n;
  } catch (e) { return 0; }
}


function addMark(uid, contentId, quote, color, anchorRef) {
  const d = ensure();
  const q = String(quote || '').trim().slice(0, 500);
  if (!q) return 0;
  const r = d.prepare(
    'INSERT INTO marks (user_id, content_id, quote, color, anchor_ref, created_at) VALUES (?,?,?,?,?,?)'
  ).run(Number(uid), Number(contentId), q,
    /^[0-9a-f]{3,8}$/i.test(String(color || '')) ? String(color) : 'ffd66b',
    String(anchorRef || '').slice(0, 16) || null, now());
  return Number(r.lastInsertRowid);
}

function listMarks(uid, contentId) {
  try {
    const sql = contentId
      ? 'SELECT * FROM marks WHERE user_id=? AND content_id=? ORDER BY id DESC'
      : 'SELECT * FROM marks WHERE user_id=? ORDER BY id DESC LIMIT 300';
    return contentId
      ? D.open().prepare(sql).all(Number(uid), Number(contentId))
      : D.open().prepare(sql).all(Number(uid));
  } catch (e) { return []; }
}

function delMark(uid, id) {
  const d = ensure();
  d.prepare('UPDATE annotations SET mark_id=NULL WHERE mark_id=? AND user_id=?').run(Number(id), Number(uid));
  d.prepare('DELETE FROM marks WHERE id=? AND user_id=?').run(Number(id), Number(uid));
}

function addAnnotation(uid, contentId, markId, body) {
  const d = ensure();
  const b = String(body || '').trim().slice(0, 2000);
  if (!b) return 0;
  const r = d.prepare(
    'INSERT INTO annotations (user_id, content_id, mark_id, body, created_at) VALUES (?,?,?,?,?)'
  ).run(Number(uid), Number(contentId), Number(markId) || null, b, now());
  return Number(r.lastInsertRowid);
}

function delAnnotation(uid, id) {
  ensure().prepare('DELETE FROM annotations WHERE id=? AND user_id=?').run(Number(id), Number(uid));
}

function notesByPost(uid) {
  let marks = [], anns = [];
  try {
    marks = D.open().prepare(
      `SELECT m.*, c.title, c.slug, c.status FROM marks m
         LEFT JOIN contents c ON c.id = m.content_id
        WHERE m.user_id = ? ORDER BY m.id DESC LIMIT 300`
    ).all(Number(uid));
    anns = D.open().prepare(
      `SELECT a.*, c.title, c.slug, c.status FROM annotations a
         LEFT JOIN contents c ON c.id = a.content_id
        WHERE a.user_id = ? ORDER BY a.id ASC LIMIT 300`
    ).all(Number(uid));
  } catch (e) { return []; }

  const byAnn = new Map();
  for (const a of anns) {
    const k = a.mark_id || 0;
    if (!byAnn.has(k)) byAnn.set(k, []);
    byAnn.get(k).push(a);
  }

  const groups = new Map();
  const touch = r => {
    const k = Number(r.content_id) || 0;
    if (!groups.has(k)) {
      groups.set(k, { contentId: k, title: r.title || '', slug: r.slug || '', alive: r.status === 'publish', marks: [], free: [] });
    }
    return groups.get(k);
  };
  for (const m of marks) touch(m).marks.push({ ...m, anns: byAnn.get(m.id) || [] });
  for (const a of byAnn.get(0) || []) touch(a).free.push(a);
  return [...groups.values()];
}

function countNotes(uid) {
  try {
    const d = D.open();
    const m = d.prepare('SELECT COUNT(*) n FROM marks WHERE user_id=?').get(Number(uid)).n;
    const a = d.prepare('SELECT COUNT(*) n FROM annotations WHERE user_id=?').get(Number(uid)).n;
    return { marks: m, anns: a };
  } catch (e) { return { marks: 0, anns: 0 }; }
}


function notify(uid, type, o = {}) {
  const u = Number(uid);
  if (!u) return 0;
  try {
    const d = ensure();
    if (o.commentId) {
      const dup = d.prepare('SELECT id FROM notifications WHERE user_id=? AND comment_id=? LIMIT 1')
        .get(u, Number(o.commentId));
      if (dup) return dup.id;
    }
    const r = d.prepare(
      'INSERT INTO notifications (user_id, type, comment_id, content_id, body, is_read, created_at) VALUES (?,?,?,?,?,0,?)'
    ).run(u, String(type).slice(0, 20), Number(o.commentId) || null, Number(o.contentId) || null,
      String(o.body || '').slice(0, 300), now());
    return Number(r.lastInsertRowid);
  } catch (e) { return 0; }
}

function listNotifs(uid, limit = 60) {
  try {
    return D.open().prepare(
      `SELECT n.*, c.title, c.slug FROM notifications n
         LEFT JOIN contents c ON c.id = n.content_id
        WHERE n.user_id = ? ORDER BY n.id DESC LIMIT ?`
    ).all(Number(uid), limit);
  } catch (e) { return []; }
}

function countUnread(uid) {
  try {
    return D.open().prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND is_read=0')
      .get(Number(uid)).n;
  } catch (e) { return 0; }
}

function markAllRead(uid) {
  try {
    ensure().prepare('UPDATE notifications SET is_read=1 WHERE user_id=? AND is_read=0').run(Number(uid));
  } catch (e) {  }
}


function myComments(uid, limit = 100) {
  try {
    return D.open().prepare(
      `SELECT cm.id, cm.content_id, cm.body, cm.status, cm.created_at, cm.parent_id, cm.kind,
              c.title, c.slug
         FROM comments cm
         LEFT JOIN contents c ON c.id = cm.content_id
        WHERE cm.author_id = ? ORDER BY cm.id DESC LIMIT ?`
    ).all(Number(uid), limit);
  } catch (e) { return []; }
}

function countMyComments(uid) {
  try {
    return D.open().prepare('SELECT COUNT(*) n FROM comments WHERE author_id=?').get(Number(uid)).n;
  } catch (e) { return 0; }
}


function voterOf(me, ipHash) {
  if (me && me.id) return 'u' + Number(me.id);
  const h = String(ipHash || '').slice(0, 32);
  return h ? 'i' + h : '';
}

function vote(cid, voter, want) {
  const id = Number(cid) || 0;
  const v = Number(want) === 1 ? 1 : Number(want) === -1 ? -1 : 0;
  if (!id || !voter) return { ok: false };
  try {
    const d = ensure();
    const cur = d.prepare('SELECT value FROM comment_votes WHERE comment_id=? AND voter=?').get(id, voter);
    if (!v || (cur && cur.value === v)) {
      d.prepare('DELETE FROM comment_votes WHERE comment_id=? AND voter=?').run(id, voter);
    } else {
      d.prepare(
        `INSERT INTO comment_votes (comment_id, voter, value, created_at) VALUES (?,?,?,?)
         ON CONFLICT(comment_id, voter) DO UPDATE SET value=excluded.value, created_at=excluded.created_at`
      ).run(id, voter, v, now());
    }
    const agg = counts([id]).get(id) || { up: 0, down: 0 };
    const mine = d.prepare('SELECT value FROM comment_votes WHERE comment_id=? AND voter=?').get(id, voter);
    return { ok: true, up: agg.up, down: agg.down, mine: mine ? mine.value : 0 };
  } catch (e) {
    console.error('[votes]', e.message);
    return { ok: false };
  }
}

function counts(ids) {
  const out = new Map();
  const list = (Array.isArray(ids) ? ids : []).map(Number).filter(Boolean);
  if (!list.length) return out;
  try {
    const rows = D.open().prepare(
      `SELECT comment_id,
              SUM(CASE WHEN value=1 THEN 1 ELSE 0 END) up,
              SUM(CASE WHEN value=-1 THEN 1 ELSE 0 END) down
         FROM comment_votes
        WHERE comment_id IN (${list.join(',')})
        GROUP BY comment_id`
    ).all();
    for (const r of rows) out.set(Number(r.comment_id), { up: r.up || 0, down: r.down || 0 });
  } catch (e) {  }
  return out;
}

function myVotes(ids, voter) {
  const out = new Map();
  const list = (Array.isArray(ids) ? ids : []).map(Number).filter(Boolean);
  if (!list.length || !voter) return out;
  try {
    const rows = D.open().prepare(
      `SELECT comment_id, value FROM comment_votes
        WHERE voter=? AND comment_id IN (${list.join(',')})`
    ).all(voter);
    for (const r of rows) out.set(Number(r.comment_id), Number(r.value));
  } catch (e) {  }
  return out;
}

module.exports = {
  ensure, remember, findUidsByName,
  isFav, toggleFav, listFavs, countFavs,
  rememberView, listViews, countViews,
  addMark, listMarks, delMark, addAnnotation, delAnnotation, notesByPost, countNotes,
  notify, listNotifs, countUnread, markAllRead,
  myComments, countMyComments,
  voterOf, vote, counts, myVotes,
};
