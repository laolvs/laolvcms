'use strict';


const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const MIN_TOPICS = 2;      
const TITLE_WEIGHT = 3;    

let wdb = null;
function db() {
  if (wdb) return wdb;
  wdb = new DatabaseSync(DB_FILE);
  wdb.exec('PRAGMA busy_timeout = 4000');
  require('./sqlite-pragma').tuneWrite(wdb);
  return wdb;
}

let ready = false;
function ensure() {
  const d = db();
  if (ready) return d;
  d.exec(`
    CREATE TABLE IF NOT EXISTS kangri_forum_tags (
      slug  TEXT PRIMARY KEY,
      name  TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS kangri_forum_topic_tags (
      topic_id INTEGER NOT NULL,
      slug     TEXT NOT NULL,
      PRIMARY KEY (topic_id, slug)
    );
    CREATE INDEX IF NOT EXISTS ix_kftt_slug ON kangri_forum_topic_tags(slug);
  `);
  ready = true;
  return d;
}


function boardNames(d) {
  const out = new Set();
  try {
    for (const b of d.prepare('SELECT name, slug FROM kangri_forum_boards').all()) {
      if (b.name) out.add(String(b.name));
      if (b.slug) out.add(String(b.slug));
    }
  } catch (e) {  }
  
  for (const w of ['论坛', '板块', '帖子', '主题', '回复', '楼主', '本站', '社区']) out.add(w);
  return out;
}


function rebuild() {
  const d = ensure();
  const skip = boardNames(d);

  const dict = d.prepare("SELECT name FROM metas WHERE type='tag' AND length(name)>=2").all()
    .map(x => String(x.name)).filter(n => !skip.has(n));

  const topics = d.prepare("SELECT id, title, content FROM kangri_forum_threads WHERE status='normal'").all();

  const count = new Map();     
  let pairs = 0;
  const rel = [];

  for (const t of topics) {
    const title = String(t.title || '');
    const body = String(t.content || '');
    const txt = title + ' ' + body;
    const seen = new Set();
    for (const name of dict) {
      if (!txt.includes(name)) continue;
      if (seen.has(name)) continue;
      seen.add(name);
      const cur = count.get(name) || { n: 0, score: 0 };
      cur.n += 1;
      cur.score += title.includes(name) ? TITLE_WEIGHT : 1;
      count.set(name, cur);
    }
    for (const name of seen) rel.push([Number(t.id), name]);
  }

  
  const keep = new Map();
  for (const [name, v] of count) {
    if (v.n >= MIN_TOPICS) keep.set(name, v);
  }

  d.exec('BEGIN');
  try {
    d.exec('DELETE FROM kangri_forum_topic_tags');
    d.exec('DELETE FROM kangri_forum_tags');
    const insT = d.prepare('INSERT INTO kangri_forum_tags(slug,name,count) VALUES(?,?,?)');
    const seenSlug = new Set();
    for (const [name, v] of keep) {
      let slug = name.toLowerCase().replace(/\s+/g, '-');
      if (seenSlug.has(slug)) slug = slug + '-' + seenSlug.size;
      seenSlug.add(slug);
      insT.run(slug, name, v.n);
      v.slug = slug;
    }
    const insR = d.prepare('INSERT OR IGNORE INTO kangri_forum_topic_tags(topic_id,slug) VALUES(?,?)');
    for (const [tid, name] of rel) {
      const v = keep.get(name);
      if (!v) continue;
      insR.run(tid, v.slug);
      pairs++;
    }
    d.exec('COMMIT');
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) {  }
    throw e;
  }

  return { topics: topics.length, tags: keep.size, pairs };
}


function topTags(n) {
  try {
    const d = ensure();
    return d.prepare('SELECT slug,name,count FROM kangri_forum_tags WHERE count>0 ORDER BY count DESC, name ASC LIMIT ?')
      .all(Number(n) || 16);
  } catch (e) { return []; }
}


function topicIdsOf(slug) {
  try {
    const d = ensure();
    return d.prepare('SELECT topic_id FROM kangri_forum_topic_tags WHERE slug=?').all(String(slug || ''))
      .map(x => Number(x.topic_id));
  } catch (e) { return []; }
}


function tagsOfTopic(tid) {
  try {
    const d = ensure();
    return d.prepare('SELECT t.slug,t.name,t.count FROM kangri_forum_topic_tags x'
      + ' JOIN kangri_forum_tags t ON t.slug=x.slug WHERE x.topic_id=? ORDER BY t.count DESC LIMIT 12')
      .all(Number(tid));
  } catch (e) { return []; }
}


function allTags() {
  try {
    const d = ensure();
    return d.prepare('SELECT slug,name,count FROM kangri_forum_tags WHERE count>0 ORDER BY count DESC, name ASC').all();
  } catch (e) { return []; }
}

module.exports = { ensure, rebuild, topTags, topicIdsOf, tagsOfTopic, allTags, MIN_TOPICS };
