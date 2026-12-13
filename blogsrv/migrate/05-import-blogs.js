#!/usr/bin/env node
/**
 * 茶客 · 博客内容迁移（YeCha blogs → laolvcms 多租户）
 * ===========================================================================
 * 搬家清单（来源 `/tmp/chake-migrate/*.json`，由 01-export.js 从 YeCha 只读导出）：
 *   blogs.json          10 个博客     → blogs（id 由 createBlog 分配）
 *   blog_posts.json     266 篇        → contents（type='post'，blog_id 按作者）
 *   blog_categories.json 11 个        → metas（type='category'，**全站共享**）
 *   blog_tags.json       31 个        → metas（type='tag'，**全站共享**）
 *   blog_post_tags.json 357 条关联    → relationships
 *
 * ★★ 为什么分类/标签做成"全站共享"（blog_id=0）：
 *   YeCha 里 `blog_categories.user_id = 0`、`blog_tags` 根本没有 user_id —
 *   它们本来就不是某个人的，是平台的中文茶类目（绿茶/白茶/青茶…）。
 *   硬给每个博客复制一份 11 个分类，等于把平台目录变成"每人一套"，
 *   以后想改"青茶（乌龙）"要改 10 行，必然改漏。
 *   ⇒ db.js 的 `_metaCond` 认 `blog_id = 0` 为全局：**目录共享、文章不共享**。
 *
 * ★★★ 用户 id 必须换成本站的 accountd id（uid_map.json）：
 *   YeCha 的 user_id 7 是"老吕"，到了茶客新库是 1。直接照抄就成了别人的文章
 *   挂在别人名下 —— 而页面上看不出错，只有点作者才露馅。
 *
 * 用法（在 43.155.168.125 上跑）：
 *   BLOG_DB=/opt/chake-blog/data/content.db \
 *   SRC_DIR=/tmp/chake-migrate \
 *   node 05-import-blogs.js [--apply]
 *   不带 --apply 只体检不写库。
 * ===========================================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const APPLY = process.argv.includes('--apply');
const DB = process.env.BLOG_DB || '/opt/chake-blog/data/content.db';
const SRC = process.env.SRC_DIR || '/tmp/chake-migrate';

const J = (f) => JSON.parse(fs.readFileSync(path.join(SRC, f), 'utf8'));

for (const f of ['blogs.json', 'blog_posts.json', 'blog_categories.json', 'blog_tags.json', 'blog_post_tags.json', 'uid_map.json']) {
  if (!fs.existsSync(path.join(SRC, f))) { console.error(`缺 ${f}`); process.exit(2); }
}
if (!fs.existsSync(DB)) { console.error(`目标库不存在：${DB}`); process.exit(2); }

const blogs = J('blogs.json');
const posts = J('blog_posts.json');
const cats = J('blog_categories.json');
const tags = J('blog_tags.json');
const postTags = J('blog_post_tags.json');
const uidMap = J('uid_map.json');

/* ── 时间：YeCha 存 unix 秒，blogsrv 存 `YYYY-MM-DD HH:MM:SS` 文本 ──────────
   ★ 用 **UTC+8**：老吕的读者全在中文时区，YeCha 前台当年也是按北京时间显示的。
     用 UTC 的话，晚上 8 点发的文章会显示成中午 12 点 —— 表面上"能打开"，
     但作者一眼就知道不对，而且列表排序会整体错位。 */
function cnTime(epochSec) {
  const n = Number(epochSec) || 0;
  if (!n) return '';
  const d = new Date((n + 8 * 3600) * 1000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

/** 中文标题当 slug 时，先做一次保守清洗（去掉会破坏 URL 的字符）*/
function cleanSlug(s, fallback) {
  let v = String(s || '').trim()
    .replace(/[\s\u3000]+/g, '-')
    .replace(/[?#%&<>"'\\/|:*]+/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-|-$/g, '');
  if (!v) v = String(fallback || 'post');
  return v.slice(0, 120);
}

/** 标签 slug：与 blogsrv 的 tag-slug.js 同口径（有就用它，没有就退化） */
let tagSlug;
try { tagSlug = require('../../blogsrv/lib/tag-slug').slug; } catch (e) { tagSlug = null; }
function slugOfTag(name) {
  if (typeof tagSlug === 'function') { try { return tagSlug(name); } catch (e) {} }
  return String(name || '').trim().replace(/\s+/g, '-').slice(0, 60) || 'tag';
}

/* ── 体检：先把"会坏的地方"算出来，别写完再发现 ─────────────────────────── */
const report = { blogs: blogs.length, posts: posts.length, cats: cats.length, tags: tags.length, postTags: postTags.length };
const missOwner = blogs.filter(b => !uidMap[String(b.user_id)]);
const orphanPosts = posts.filter(p => !blogs.some(b => Number(b.user_id) === Number(p.user_id)));
const slugDup = new Map();
for (const p of posts) {
  const k = Number(p.user_id) + '|' + cleanSlug(p.slug || p.title, p.id);
  slugDup.set(k, (slugDup.get(k) || 0) + 1);
}
const dupInBlog = [...slugDup.entries()].filter(([, n]) => n > 1);

console.log('体检：');
console.log(`  博客 ${report.blogs} · 文章 ${report.posts} · 分类 ${report.cats} · 标签 ${report.tags} · 标签关联 ${report.postTags}`);
console.log(`  博主找不到 accountd id：${missOwner.length}${missOwner.length ? ' → ' + missOwner.map(b => b.subdomain).join(',') : ''}`);
console.log(`  文章作者没对应博客（会丢）：${orphanPosts.length}`);
console.log(`  同一博客内 slug 冲突：${dupInBlog.length}`);
if (missOwner.length || orphanPosts.length) {
  console.error('\n★ 有归属问题的数据，先解决再迁（否则文章会挂到别人名下）');
  if (!process.env.FORCE) process.exit(1);
}

if (!APPLY) {
  console.log('\n（只体检，未写库。加 --apply 才真迁）');
  process.exit(0);
}

/* ── 写库 ─────────────────────────────────────────────────────────────── */
const db = new DatabaseSync(DB);
db.exec('PRAGMA busy_timeout = 8000');
const NOW = Math.floor(Date.now() / 1000);
const NOWTXT = cnTime(NOW);

function ensureBlog(row) {
  const sub = String(row.subdomain || '').toLowerCase().trim();
  const hit = db.prepare('SELECT * FROM blogs WHERE subdomain = ?').get(sub);
  if (hit) return hit.id;
  const uid = Number(uidMap[String(row.user_id)]) || 0;
  db.prepare(`INSERT INTO blogs (user_id, subdomain, title, desc, status, created_at)
    VALUES (?,?,?,?, 'open', ?)`)
    .run(uid, sub, String(row.title || sub), String(row.bio || ''), Number(row.created_at) || NOW);
  return db.prepare('SELECT id FROM blogs WHERE subdomain = ?').get(sub).id;
}

db.exec('BEGIN');
try {
  /* 1. 博客 */
  const blogIdByUser = new Map();
  for (const b of blogs) {
    const id = ensureBlog(b);
    blogIdByUser.set(Number(b.user_id), id);
  }
  console.log(`\n博客：${blogIdByUser.size} 个`);

  /* 2. 分类（blog_id=0 = 全站共享） */
  const catIdMap = new Map();
  for (const c of cats) {
    const slug = cleanSlug(c.slug || c.name, 'cat' + c.id);
    const hit = db.prepare(`SELECT id FROM metas WHERE type='category' AND slug=?`).get(slug);
    if (hit) { catIdMap.set(Number(c.id), hit.id); continue; }
    db.prepare(`INSERT INTO metas
      (type,name,name_en,names_i18n,slug,slug_i18n,parent,description,"order",count,blog_id,created_at,updated_at)
      VALUES ('category',?,?,'',?, '',0,'',?,0,0,?,?)`)
      .run(String(c.name || slug), String(c.name || slug), slug, Number(c.sort) || 0, NOWTXT, NOWTXT);
    catIdMap.set(Number(c.id), db.prepare('SELECT last_insert_rowid() AS id').get().id);
  }
  console.log(`分类：${catIdMap.size} 个`);

  /* 3. 标签（blog_id=0 = 全站共享） */
  const tagIdMap = new Map();
  for (const t of tags) {
    const name = String(t.name || '').trim();
    if (!name) continue;
    const slug = slugOfTag(name);
    const hit = db.prepare(`SELECT id FROM metas WHERE type='tag' AND (slug=? OR name=?)`).get(slug, name);
    if (hit) { tagIdMap.set(Number(t.id), hit.id); continue; }
    db.prepare(`INSERT INTO metas
      (type,name,name_en,names_i18n,slug,slug_i18n,parent,description,"order",count,blog_id,created_at,updated_at)
      VALUES ('tag',?,?,'',?, '',0,'',0,0,0,?,?)`)
      .run(name, name, slug, NOWTXT, NOWTXT);
    tagIdMap.set(Number(t.id), db.prepare('SELECT last_insert_rowid() AS id').get().id);
  }
  console.log(`标签：${tagIdMap.size} 个`);

  /* 4. 文章 */
  const used = new Set();      // `blogId|slug` 去重
  const postToContent = new Map();
  let n = 0, skipped = 0;
  const ins = db.prepare(`INSERT INTO contents
    (type,status,title,slug,excerpt,description,keywords,content,words,content_format,
     author_id,template,"order",featured,allow_comment,views,password,
     published_at,pub_y,pub_m,created_at,updated_at,deleted_at,blog_id)
    VALUES ('post',?,?,?,?,?,?,?,?,'markdown',?,'',0,?,1,?,'',?,?,?,?,?,NULL,?)`);

  for (const p of posts) {
    const blogId = blogIdByUser.get(Number(p.user_id));
    if (!blogId) { skipped++; continue; }
    let slug = cleanSlug(p.slug || p.title, 'post' + p.id);
    let key = blogId + '|' + slug;
    let k = 2;
    while (used.has(key)) { slug = cleanSlug(p.slug || p.title, 'post' + p.id) + '-' + k++; key = blogId + '|' + slug; }
    used.add(key);

    const body = String(p.body || '');
    const at = Number(p.created_at) || NOW;
    const up = Number(p.updated_at) || at;
    const when = cnTime(at);
    const title = String(p.title || '').trim() || '(无题)';
    /* 摘要：有 summary 用 summary，没有就取正文前 120 字（去掉 markdown 记号） */
    const plain = body.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/[#>*`_\-]{1,}/g, ' ').replace(/\s+/g, ' ').trim();
    const excerpt = String(p.summary || '').trim() || plain.slice(0, 120);
    const desc = String(p.seo_desc || '').trim() || excerpt;

    ins.run(
      Number(p.published) ? 'publish' : 'draft',
      title, slug, excerpt.slice(0, 300), desc.slice(0, 500), String(p.seo_title || '').trim(),
      body, body.length, Number(uidMap[String(p.user_id)]) || 0,
      Number(p.featured) ? 1 : 0, Number(p.views) || 0,
      when, Number(when.slice(0, 4)) || 0, Number(when.slice(5, 7)) || 0,
      cnTime(at), cnTime(up), blogId,
    );
    postToContent.set(Number(p.id), db.prepare('SELECT last_insert_rowid() AS id').get().id);
    n++;
  }
  console.log(`文章：写入 ${n}，跳过 ${skipped}`);

  /* 5. 关联：分类 + 标签 */
  const insRel = db.prepare(`INSERT INTO relationships (content_id, meta_id, "order") VALUES (?,?,0)`);
  let rel = 0;
  for (const p of posts) {
    const cid = postToContent.get(Number(p.id));
    if (!cid) continue;
    const catId = catIdMap.get(Number(p.category_id));
    if (catId) { insRel.run(cid, catId); rel++; }
    for (const pt of postTags) {
      if (Number(pt.post_id) !== Number(p.id)) continue;
      const tid = tagIdMap.get(Number(pt.tag_id));
      if (tid) { insRel.run(cid, tid); rel++; }
    }
  }
  console.log(`关联：${rel} 条`);

  /* 6. 回填 metas.count（侧栏/标签页的篇数用它；不算就是全 0） */
  db.exec(`UPDATE metas SET count = (
    SELECT COUNT(1) FROM relationships r JOIN contents c ON c.id = r.content_id
    WHERE r.meta_id = metas.id AND c.status='publish' AND c.deleted_at IS NULL)`);

  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  console.error('迁移失败，已回滚：', e && e.message);
  process.exit(1);
}

db.exec('PRAGMA wal_checkpoint(TRUNCATE)');

/* ── 回读核对（判据只认库里的数，不认"我写了"）───────────────────────── */
console.log('\n回读核对：');
const q = (s, ...a) => db.prepare(s).get(...a).c;
console.log(`  blogs          ${q('SELECT COUNT(1) c FROM blogs')}   （应 11 = 10 + 占位主站）`);
console.log(`  contents       ${q('SELECT COUNT(1) c FROM contents')}   （应 266）`);
console.log(`  contents×有blog ${q('SELECT COUNT(1) c FROM contents WHERE COALESCE(blog_id,0)=0')}  （应 0：不许有归属不明的文章）`);
console.log(`  metas          ${q('SELECT COUNT(1) c FROM metas')}   （应 42 = 11 分类 + 31 标签）`);
console.log(`  relationships  ${q('SELECT COUNT(1) c FROM relationships')}`);
console.log(`  author_id=0    ${q('SELECT COUNT(1) c FROM contents WHERE author_id=0')}  （应 0）`);
console.log('\n每个博客的篇数：');
for (const r of db.prepare(`SELECT b.subdomain, b.title, COUNT(c.id) AS posts
  FROM blogs b LEFT JOIN contents c ON c.blog_id = b.id
  GROUP BY b.id ORDER BY posts DESC`).all()) {
  console.log(`  ${String(r.subdomain || '(主站)').padEnd(16)} ${String(r.title).padEnd(12)} ${r.posts}`);
}
db.close();
