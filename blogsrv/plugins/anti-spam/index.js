'use strict';

/**
 * 垃圾内容拦截插件（内容写入前把关）
 * ─────────────────────────────────────────────────────────────
 * 挂在 lib/plugins.js 的 content.beforeSave 钩子上，由 lib/admin-db.js 的
 * createContent / updateContent / saveTranslation 调用。
 * 判据在 lib/spam-rules.js —— 与 tools/spam-patrol.js 是同一份，不许另写。
 */

const R = require('../../lib/spam-rules');

const TABLE = 'plugin_anti_spam';
const DEFAULTS = { maxPerHour: 20, maxPerDay: 80 };

function db(d) {
  if (d) return d;
  return require('../../lib/admin-db').open();
}

function ensure(d) {
  const x = db(d);
  x.exec(`CREATE TABLE IF NOT EXISTS ${TABLE} (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    at      TEXT NOT NULL,
    blog_id INTEGER NOT NULL DEFAULT 0,
    user_id INTEGER NOT NULL DEFAULT 0,
    kind    TEXT NOT NULL DEFAULT 'content',
    title   TEXT NOT NULL DEFAULT '',
    reason  TEXT NOT NULL DEFAULT ''
  )`);
  return x;
}

function install(d) {
  try { ensure(d); } catch (e) { console.error('[anti-spam] 建表失败：' + (e && e.message)); }
}

const nowUtc = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const sinceUtc = (ms) => new Date(Date.now() - ms).toISOString().replace('T', ' ').slice(0, 19);

// 空字符串 / 没配 → 默认值（不许 Number('') === 0 把默认值吃掉）
function limitOf(v, dflt) {
  if (v === '' || v == null) return dflt;
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : dflt;
}

function recentPublish(x, blogId, since) {
  try {
    const r = x.prepare(
      "SELECT COUNT(*) AS c FROM contents WHERE COALESCE(blog_id,1)=? AND status='publish' AND deleted_at IS NULL AND created_at>=?"
    ).get(Number(blogId) || 1, since);
    return Number(r && r.c) || 0;
  } catch (e) { return 0; }
}

function logBlock(x, data, kind, reason) {
  try {
    ensure(x);
    x.prepare(`INSERT INTO ${TABLE} (at,blog_id,user_id,kind,title,reason) VALUES (?,?,?,?,?,?)`)
      .run(nowUtc(), Number(data.blog_id) || 0, Number(data.author_id) || 0,
        kind || 'content', String(data.title || '').slice(0, 120), String(reason || '').slice(0, 500));
    // 只留最近 1000 条，别让日志表长成大象
    try {
      x.prepare(`DELETE FROM ${TABLE} WHERE id NOT IN (SELECT id FROM ${TABLE} ORDER BY id DESC LIMIT 1000)`).run();
    } catch (e) { /* 清旧失败不影响拦截 */ }
  } catch (e) {
    console.error('[anti-spam] 记拦截日志失败：' + (e && e.message));
  }
}

function contentBeforeSave(p) {
  const data = (p && p.data) || {};
  const ctx = (p && p.ctx) || {};
  const s = (p && p.settings) || {};
  const x = db();

  // 1) 内容规则（与巡查共用）
  const a = R.analyze(data, { extraWords: s.extraWords || '' });
  if (a.hit) {
    const msg = '这篇内容被拦下了：像是赌博/引流广告（' + (a.brief || '命中规则') + '）。'
      + '请把广告词、站外域名和联系方式删掉再保存。';
    logBlock(x, data, 'content', a.brief || '');
    console.warn('[anti-spam] 拦截保存：blog=' + (data.blog_id || '?')
      + ' title=' + String(data.title || '').slice(0, 60) + ' | ' + (a.brief || ''));
    return { ok: false, code: 'SPAM_BLOCKED', err: msg };
  }

  // 2) 发布频率（只在「变成已发布」那一刻算：新建即发布，或草稿→发布）
  const status = String(data.status || '');
  const prev = String(ctx.prevStatus || '');
  const becomingPublish = status === 'publish' && prev !== 'publish';
  if (becomingPublish && ctx.kind !== 'translation') {
    const maxH = limitOf(s.maxPerHour, DEFAULTS.maxPerHour);
    const maxD = limitOf(s.maxPerDay, DEFAULTS.maxPerDay);
    const bid = Number(data.blog_id) || 1;
    if (maxH > 0) {
      const n = recentPublish(x, bid, sinceUtc(3600 * 1000));
      if (n + 1 > maxH) {
        const reason = '1 小时内已发布 ' + n + ' 篇（上限 ' + maxH + '）';
        logBlock(x, data, 'burst', reason);
        return {
          ok: false, code: 'SPAM_BLOCKED',
          err: '发布太频繁了：这个博客 ' + reason + '，先停一停，过会儿再发。',
        };
      }
    }
    if (maxD > 0) {
      const n = recentPublish(x, bid, sinceUtc(24 * 3600 * 1000));
      if (n + 1 > maxD) {
        const reason = '24 小时内已发布 ' + n + ' 篇（上限 ' + maxD + '）';
        logBlock(x, data, 'burst', reason);
        return {
          ok: false, code: 'SPAM_BLOCKED',
          err: '发布太频繁了：这个博客 ' + reason + '，明天再发。',
        };
      }
    }
  }

  return { ok: true };
}

// 插件后台卡片里的「数据」区：最近拦了谁、为什么
function admin() {
  let rows = [];
  let total = 0;
  try {
    const x = ensure();
    total = Number((x.prepare(`SELECT COUNT(*) AS c FROM ${TABLE}`).get() || {}).c) || 0;
    rows = x.prepare(`SELECT at, blog_id, kind, title, reason FROM ${TABLE} ORDER BY id DESC LIMIT 8`).all();
  } catch (e) { return ''; }
  if (!total) return '<p class="amuted asmall">还没有拦截记录。</p>';
  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const li = rows.map(r => `<li><span class="amuted">${esc(r.at)}</span> · 站 <b>${esc(r.blog_id)}</b> · ${esc(r.title || '(无标题)')} — <span class="amuted">${esc(r.reason || '')}</span></li>`).join('');
  return `<p class="amuted asmall">累计拦截 <b>${total}</b> 次（最近 8 条）：</p>
  <ul class="alist" style="margin:6px 0 0;padding-left:18px;line-height:1.8">${li}</ul>`;
}

module.exports = { install, admin, 'content.beforeSave': contentBeforeSave };
