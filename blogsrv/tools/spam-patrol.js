#!/usr/bin/env node
'use strict';

/**
 * 垃圾内容定时巡查：发现就删
 * ─────────────────────────────────────────────────────────────
 * 用法（默认只查不删）：
 *   node tools/spam-patrol.js            # 演练：列出命中，不动数据库
 *   node tools/spam-patrol.js --apply    # 真删（先落行级 JSON 备份）
 *   node tools/spam-patrol.js --apply --quiet   # 定时任务用：没事就不吭声
 *   node tools/spam-patrol.js --json     # 输出 JSON 摘要
 *   node tools/spam-patrol.js --db=/path/to/content.db
 *
 * 判据在 lib/spam-rules.js —— 与 plugins/anti-spam 是同一份，不许另写。
 *
 * 处理口径：
 *   · 单篇命中 → 只删这一篇（连同它的分类/标签/评论/浏览等挂靠行）。
 *   · 整站垃圾（命中 ≥3 篇且占该站 ≥60%，或全站 ≤2 篇但有一篇高分）→
 *     清空该站全部内容 + blogs.status='closed'（前台打不开，记录留着可回溯）。
 *   · 主站（blog_id=1）只做单篇删除，永不停用。
 *   · 每次真删前把要删的行完整写进 data/backups/spam-patrol-<时间>.json。
 */

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const R = require('../lib/spam-rules');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const has = (k) => args.includes(k);
const APPLY = has('--apply');
const QUIET = has('--quiet');
const JSON_OUT = has('--json');
const dbArg = args.find(a => a.startsWith('--db='));
const DB_FILE = dbArg ? dbArg.slice(5) : (process.env.CONTENT_DB || path.join(ROOT, 'data', 'content.db'));
const BACKUP_DIR = path.join(path.dirname(DB_FILE), 'backups');

const tsNow = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const utcNow = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

// 删内容时要一起清的挂靠表（表名, 列名）。★ 订单/支付类（order_items/paywall_buys）不碰。
const DEP = [
  ['relationships', 'content_id'],
  ['poly_contents', 'group_id'],
  ['content_values', 'content_id'],
  ['fields', 'content_id'],
  ['comments', 'content_id'],
  ['views', 'content_id'],
  ['user_views', 'content_id'],
  ['favorites', 'content_id'],
  ['marks', 'content_id'],
  ['annotations', 'content_id'],
  ['notifications', 'content_id'],
  ['autosaves', 'content_id'],
  ['paywall_items', 'content_id'],
  ['product_stock', 'content_id'],
  ['ai_review', 'content_id'],
];

function openDb() {
  const db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA busy_timeout = 8000');
  try { require('../lib/sqlite-pragma').tuneWrite(db); } catch (e) { /* 非生产环境可无此模块 */ }
  return db;
}

function extraWordsFromDb(db) {
  try {
    const row = db.prepare("SELECT settings FROM plugins WHERE key='anti-spam'").get();
    if (!row) return '';
    const s = JSON.parse(row.settings || '{}') || {};
    return s.extraWords || '';
  } catch (e) { return ''; }
}

function chunks(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

function main() {
  if (!fs.existsSync(DB_FILE)) {
    console.error('[spam-patrol] 数据库不存在：' + DB_FILE);
    process.exit(1);
  }
  const db = openDb();
  const extraWords = extraWordsFromDb(db);

  const blogs = db.prepare('SELECT * FROM blogs').all();
  const blogById = new Map(blogs.map(b => [Number(b.id), b]));
  const rows = db.prepare(
    `SELECT id, blog_id, author_id, type, status, title, slug, excerpt, description, keywords, content, created_at
       FROM contents`
  ).all();

  // 1) 逐篇过规则
  const hits = [];
  const stat = new Map(); // blog_id → {total, spam, maxScore, samples[]}
  for (const r of rows) {
    const bid = Number(r.blog_id) || 1;
    if (!stat.has(bid)) stat.set(bid, { total: 0, spam: 0, maxScore: 0, samples: [] });
    const st = stat.get(bid);
    st.total++;
    const a = R.analyze(r, { extraWords });
    if (a.hit) {
      st.spam++;
      if (a.score > st.maxScore) st.maxScore = a.score;
      if (st.samples.length < 3) st.samples.push({ id: r.id, title: String(r.title || '').slice(0, 60), score: a.score, brief: a.brief });
      hits.push({ id: Number(r.id), blog_id: bid, score: a.score, brief: a.brief });
    }
  }

  // 2) 定处置方案
  const plans = [];
  const delContentIds = new Set();
  const closeBlogIds = new Set();
  for (const [bid, st] of stat) {
    if (!st.spam) continue;
    const ratio = st.total ? st.spam / st.total : 0;
    const spamBlog = bid !== 1 && st.total > 0 && (
      (st.spam >= 3 && ratio >= 0.6) ||
      (st.total <= 2 && st.spam >= 1 && st.maxScore >= 15)
    );
    const b = blogById.get(bid) || {};
    if (spamBlog) {
      for (const r of rows) if ((Number(r.blog_id) || 1) === bid) delContentIds.add(Number(r.id));
      closeBlogIds.add(bid);
      plans.push({
        blog_id: bid, subdomain: b.subdomain || '', title: b.title || '',
        action: 'wipe-and-close', total: st.total, spam: st.spam, maxScore: st.maxScore,
        samples: st.samples,
      });
    } else {
      for (const h of hits) if (h.blog_id === bid) delContentIds.add(h.id);
      plans.push({
        blog_id: bid, subdomain: b.subdomain || '', title: b.title || '',
        action: 'delete-hits', total: st.total, spam: st.spam, maxScore: st.maxScore,
        samples: st.samples,
      });
    }
  }
  plans.sort((a, b) => b.spam - a.spam);

  const summary = {
    at: utcNow(), rules: R.VERSION, db: DB_FILE, apply: APPLY,
    scanned: { contents: rows.length, blogs: blogs.length },
    hitContents: hits.length,
    plannedDelete: delContentIds.size,
    closeBlogs: closeBlogIds.size,
    plans,
  };

  if (!plans.length) {
    if (!QUIET) {
      if (JSON_OUT) console.log(JSON.stringify(summary, null, 1));
      else console.log(`[spam-patrol] 规则 v${R.VERSION} · 扫 ${rows.length} 条内容 / ${blogs.length} 个博客 → 没发现垃圾内容`);
    }
    db.close();
    return;
  }

  if (!APPLY) {
    if (JSON_OUT) { console.log(JSON.stringify(summary, null, 1)); db.close(); return; }
    console.log(`[spam-patrol] 演练（未动库）· 规则 v${R.VERSION} · 扫 ${rows.length} 条内容 / ${blogs.length} 个博客`);
    console.log(`  → 命中垃圾内容 ${hits.length} 条；计划删除 ${delContentIds.size} 条，停用 ${closeBlogIds.size} 个垃圾博客`);
    for (const p of plans.slice(0, 30)) {
      console.log(`  [${p.action === 'wipe-and-close' ? '清站+停用' : '删命中篇'}] blog#${p.blog_id} ${p.subdomain || '-'} (${p.title || '-'})：总 ${p.total} / 命中 ${p.spam} / 最高分 ${p.maxScore}`);
      for (const s of p.samples) console.log(`      #${s.id} ${s.title} | ${s.brief}`);
    }
    if (plans.length > 30) console.log(`  … 还有 ${plans.length - 30} 个博客`);
    console.log('  加 --apply 才会真删。');
    db.close();
    return;
  }

  // 3) 真删：先备份
  const ids = [...delContentIds];
  const backup = { at: utcNow(), rules: R.VERSION, db: DB_FILE, blogs: blogs.filter(b => closeBlogIds.has(Number(b.id))), contents: [], relationships: [] };
  try {
    for (const part of chunks(ids, 400)) {
      const ph = part.map(() => '?').join(',');
      backup.contents.push(...db.prepare(`SELECT * FROM contents WHERE id IN (${ph})`).all(...part));
      try { backup.relationships.push(...db.prepare(`SELECT * FROM relationships WHERE content_id IN (${ph})`).all(...part)); } catch (e) { /* 表可能不存在 */ }
    }
  } catch (e) {
    console.error('[spam-patrol] 备份读取失败，放弃本次删除：' + (e && e.message));
    db.close();
    process.exit(1);
  }
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const bkFile = path.join(BACKUP_DIR, `spam-patrol-${tsNow()}.json`);
  fs.writeFileSync(bkFile, JSON.stringify(backup));
  // 备份只留最近 40 份
  try {
    const olds = fs.readdirSync(BACKUP_DIR).filter(f => /^spam-patrol-.*\.json$/.test(f)).sort();
    while (olds.length > 40) { try { fs.unlinkSync(path.join(BACKUP_DIR, olds.shift())); } catch (e) { break; } }
  } catch (e) { /* 清理旧备份失败不影响 */ }

  // 4) 删
  const d = db;
  d.exec('BEGIN IMMEDIATE');
  try {
    for (const part of chunks(ids, 400)) {
      const ph = part.map(() => '?').join(',');
      for (const [t, col] of DEP) {
        try { d.prepare(`DELETE FROM ${t} WHERE ${col} IN (${ph})`).run(...part); } catch (e) { /* 新库没有这张表 */ }
      }
      d.prepare(`DELETE FROM contents WHERE id IN (${ph})`).run(...part);
    }
    const closeStmt = d.prepare("UPDATE blogs SET status='closed' WHERE id=? AND id<>1");
    const optStmt = d.prepare('DELETE FROM options WHERE name LIKE ?');
    for (const bid of closeBlogIds) {
      closeStmt.run(bid);
      try { optStmt.run('%@' + bid); } catch (e) { /* options 表缺失忽略 */ }
    }
    d.exec('COMMIT');
  } catch (e) {
    try { d.exec('ROLLBACK'); } catch (e2) { /* ignore */ }
    console.error('[spam-patrol] 删除失败已回滚：' + (e && e.message) + ' · 备份在 ' + bkFile);
    db.close();
    process.exit(1);
  }

  summary.deleted = ids.length;
  summary.closed = closeBlogIds.size;
  summary.backup = bkFile;
  if (JSON_OUT) {
    console.log(JSON.stringify(summary, null, 1));
  } else {
    console.log(`[spam-patrol] ${utcNow()} 已删 ${ids.length} 条垃圾内容、停用 ${closeBlogIds.size} 个垃圾博客（规则 v${R.VERSION}）`);
    for (const p of plans.slice(0, 20)) {
      console.log(`  [${p.action === 'wipe-and-close' ? '清站+停用' : '删命中篇'}] blog#${p.blog_id} ${p.subdomain || '-'}：删 ${p.action === 'wipe-and-close' ? p.total : p.spam} 篇 / 命中 ${p.spam} / 最高分 ${p.maxScore}`);
    }
    console.log(`  备份：${bkFile}`);
  }
  db.close();
}

main();
