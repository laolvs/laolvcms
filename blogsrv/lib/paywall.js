'use strict';


const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');

let wdb = null;
function db() {
  if (wdb) return wdb;
  wdb = new DatabaseSync(DB_FILE);
  wdb.exec('PRAGMA busy_timeout = 4000');
  require('./sqlite-pragma').tuneWrite(wdb);
  ensure(wdb);
  return wdb;
}

const nowIso = () => new Date().toISOString();


let inited = null;
function ensure(d) {
  if (inited === d) return;
  d.exec(`
    CREATE TABLE IF NOT EXISTS paywall_items (
      content_id INTEGER PRIMARY KEY,
      blog_id    INTEGER NOT NULL DEFAULT 0,
      price      INTEGER NOT NULL DEFAULT 0,      -- 单篇价（分）。0 = 只对会员开放
      free_pct   INTEGER NOT NULL DEFAULT 35,     -- 免费试读比例（%）
      free_chars INTEGER NOT NULL DEFAULT 0,      -- >0 时按字数，优先于 free_pct
      on_        INTEGER NOT NULL DEFAULT 1,
      note       TEXT    NOT NULL DEFAULT '',     -- 给读者的一句说明（可留空）
      updated_at TEXT    NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS ix_pwi_blog ON paywall_items(blog_id);

    CREATE TABLE IF NOT EXISTS paywall_members (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id    INTEGER NOT NULL DEFAULT 0,
      user_id    INTEGER NOT NULL DEFAULT 0,
      starts_at  TEXT    NOT NULL DEFAULT '',
      ends_at    TEXT    NOT NULL DEFAULT '',
      source     TEXT    NOT NULL DEFAULT 'order', -- order / grant
      order_no   TEXT    NOT NULL DEFAULT '',
      created_at TEXT    NOT NULL DEFAULT '',
      UNIQUE(blog_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS ix_pwm_blog ON paywall_members(blog_id, ends_at);
    CREATE TABLE IF NOT EXISTS paywall_buys (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      content_id INTEGER NOT NULL DEFAULT 0,
      blog_id    INTEGER NOT NULL DEFAULT 0,
      user_id    INTEGER NOT NULL DEFAULT 0,
      amount     INTEGER NOT NULL DEFAULT 0,
      order_no   TEXT    NOT NULL DEFAULT '',
      created_at TEXT    NOT NULL DEFAULT '',
      UNIQUE(content_id, user_id)
    );
  `);

  
  let cols = [];
  try { cols = d.prepare('PRAGMA table_info(blogs)').all().map(c => c.name); } catch (e) { cols = []; }
  if (cols.length) {
    for (const [n, t] of [['member_price', 'INTEGER NOT NULL DEFAULT 9900'],
      ['member_months', 'INTEGER NOT NULL DEFAULT 12']]) {
      if (!cols.includes(n)) {
        try { d.exec('ALTER TABLE blogs ADD COLUMN ' + n + ' ' + t); } catch (e) {
          console.error('[paywall] 加列失败 ' + n + '：' + e.message);
        }
      }
    }
  }
  inited = d;
}


function num(raw, dflt) {
  if (raw === '' || raw == null) return dflt;
  const n = Number(raw);
  return Number.isFinite(n) ? n : dflt;
}

function optRaw(name) {
  try {
    const d = db();
    const r = d.prepare("SELECT value FROM options WHERE name=?").get(String(name));
    if (!r) return null;
    return r.value;
  } catch (e) { return null; }
}


function priceInfo(blogId) {
  const bid = Number(blogId) || 0;
  let amount;
  let months;
  if (bid) {
    try {
      const r = db().prepare('SELECT member_price, member_months FROM blogs WHERE id=?').get(bid);
      if (r) {
        if (r.member_price !== null && r.member_price !== undefined) amount = r.member_price;
        if (r.member_months !== null && r.member_months !== undefined) months = r.member_months;
      }
    } catch (e) {  }
  }
  if (amount === undefined || amount === null) amount = optRaw('paywall.price');
  if (months === undefined || months === null) months = optRaw('paywall.months');
  const a = Math.max(0, num(amount, 9900));
  const m = Math.max(1, num(months, 12));
  const name = String(optRaw('paywall.name') || '会员').trim() || '会员';
  return { amount: a, months: m, name, on: a > 0 };
}


function setPrice(blogId, amount, months) {
  const bid = Number(blogId) || 0;
  if (!bid) return { ok: false, err: '没有站点' };
  const a = Math.max(0, Number(amount) || 0);
  const m = Math.min(120, Math.max(1, Number(months) || 12));
  try {
    db().prepare('UPDATE blogs SET member_price=?, member_months=? WHERE id=?').run(a, m, bid);
    return { ok: true, amount: a, months: m };
  } catch (e) {
    console.error('[paywall] 改价失败：' + e.message);
    return { ok: false, err: '没存上，再试一次' };
  }
}


function yuan(fen) {
  const n = Number(fen) || 0;
  const y = n / 100;
  return '¥' + (Number.isInteger(y) ? String(y) : y.toFixed(2));
}


function cfg(contentId) {
  try {
    const r = db().prepare('SELECT * FROM paywall_items WHERE content_id=? AND on_=1')
      .get(Number(contentId) || 0);
    return r || null;
  } catch (e) { return null; }
}

function cfgAny(contentId) {
  try {
    return db().prepare('SELECT * FROM paywall_items WHERE content_id=?')
      .get(Number(contentId) || 0) || null;
  } catch (e) { return null; }
}


function paidCount(blogId) {
  try {
    return Number(db().prepare(
      "SELECT COUNT(*) n FROM paywall_items i JOIN contents c ON c.id=i.content_id "
      + "WHERE i.on_=1 AND COALESCE(c.blog_id,1)=? AND c.status='publish'"
    ).get(Number(blogId) || 1).n) || 0;
  } catch (e) { return 0; }
}


function memberOf(blogId, userId) {
  if (!userId) return null;
  try {
    return db().prepare('SELECT * FROM paywall_members WHERE blog_id=? AND user_id=?')
      .get(Number(blogId) || 0, Number(userId) || 0) || null;
  } catch (e) { return null; }
}


function memberActive(row) {
  if (!row) return false;
  const t = Date.parse(String(row.ends_at || ''));
  return Number.isFinite(t) && t > Date.now();
}


function extend(blogId, userId, months, src, orderNo) {
  const bid = Number(blogId) || 0;
  const uid = Number(userId) || 0;
  if (!uid) return { ok: false, err: '没有账号，加不了会员' };
  const m = Math.max(1, Number(months) || 12);
  const cur = memberOf(bid, uid);
  const base = memberActive(cur) ? Date.parse(String(cur.ends_at)) : Date.now();
  const ends = new Date(base + m * 30 * 24 * 3600 * 1000).toISOString();
  const starts = (cur && cur.starts_at) ? cur.starts_at : nowIso();
  try {
    db().prepare(`INSERT INTO paywall_members (blog_id,user_id,starts_at,ends_at,source,order_no,created_at)
      VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(blog_id,user_id) DO UPDATE SET
        ends_at=excluded.ends_at, source=excluded.source, order_no=excluded.order_no`)
      .run(bid, uid, starts, ends, String(src || 'order'), String(orderNo || ''), nowIso());
  } catch (e) {
    console.error('[paywall] 续期失败：' + e.message);
    return { ok: false, err: '会员没加上，再试一次' };
  }
  return { ok: true, ends_at: ends };
}


function revoke(blogId, userId, why) {
  const bid = Number(blogId) || 0;
  const uid = Number(userId) || 0;
  try {
    db().prepare('UPDATE paywall_members SET ends_at=?, source=? WHERE blog_id=? AND user_id=?')
      .run(nowIso(), 'grant:' + String(why || 'revoked').slice(0, 40), bid, uid);
    return { ok: true };
  } catch (e) { return { ok: false, err: e.message }; }
}


function listMembers(blogId, limit) {
  try {
    return db().prepare(
      'SELECT * FROM paywall_members WHERE blog_id=? ORDER BY ends_at DESC LIMIT ?'
    ).all(Number(blogId) || 0, Math.min(500, Number(limit) || 200));
  } catch (e) { return []; }
}

function activeMemberCount(blogId) {
  try {
    return Number(db().prepare(
      'SELECT COUNT(*) n FROM paywall_members WHERE blog_id=? AND ends_at>?'
    ).get(Number(blogId) || 0, new Date().toISOString()).n) || 0;
  } catch (e) { return 0; }
}


function bought(contentId, userId) {
  if (!userId) return false;
  try {
    return !!db().prepare('SELECT 1 x FROM paywall_buys WHERE content_id=? AND user_id=?')
      .get(Number(contentId) || 0, Number(userId) || 0);
  } catch (e) { return false; }
}

function addBuy(contentId, blogId, userId, amount, orderNo) {
  try {
    db().prepare(`INSERT INTO paywall_buys (content_id,blog_id,user_id,amount,order_no,created_at)
      VALUES (?,?,?,?,?,?) ON CONFLICT(content_id,user_id) DO NOTHING`)
      .run(Number(contentId) || 0, Number(blogId) || 0, Number(userId) || 0,
        Number(amount) || 0, String(orderNo || ''), nowIso());
    return { ok: true };
  } catch (e) { return { ok: false, err: e.message }; }
}



function setItem(contentId, blogId, conf) {
  const cid = Number(contentId) || 0;
  const bid = Number(blogId) || 0;
  if (!cid) return { ok: false, err: '没指定文章' };
  if (!conf || conf.on === false) {
    try {
      db().prepare('DELETE FROM paywall_items WHERE content_id=?').run(cid);
      return { ok: true, off: true };
    } catch (e) { return { ok: false, err: '取消失败：' + e.message }; }
  }
  const price = Math.max(0, Number(conf.price) || 0);
  const pct = Math.min(100, Math.max(1, Number(conf.free_pct) || 35));
  const chars = Math.max(0, Number(conf.free_chars) || 0);
  const on = conf.on === false ? 0 : 1;
  try {
    db().prepare(`INSERT INTO paywall_items (content_id,blog_id,price,free_pct,free_chars,on_,note,updated_at)
      VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(content_id) DO UPDATE SET blog_id=excluded.blog_id, price=excluded.price,
        free_pct=excluded.free_pct, free_chars=excluded.free_chars, on_=excluded.on_,
        note=excluded.note, updated_at=excluded.updated_at`)
      .run(cid, bid, price, pct, chars, on, String(conf.note || '').slice(0, 200), nowIso());
  } catch (e) {
    console.error('[paywall] 保存失败：' + e.message);
    return { ok: false, err: '保存失败，再试一次' };
  }
  return { ok: true };
}

function listItems(blogId) {
  try {
    return db().prepare(
      `SELECT i.*, c.title, c.slug, c.status FROM paywall_items i
       LEFT JOIN contents c ON c.id=i.content_id
       WHERE COALESCE(c.blog_id,1)=? ORDER BY i.content_id DESC`
    ).all(Number(blogId) || 1);
  } catch (e) { return []; }
}




function mdBlocks(src) {
  const lines = String(src == null ? '' : src).split(/\r\n|\r|\n/);
  const out = [];
  let buf = [];
  let fence = false;
  const flush = () => { if (buf.length) { out.push(buf.join('\n')); buf = []; } };
  for (const ln of lines) {
    const t = ln.trim();
    if (/^(```|~~~)/.test(t)) fence = !fence;
    if (!fence && t === '') { flush(); continue; }
    buf.push(ln);
  }
  flush();
  return out;
}


function plainLen(mdText) {
  return String(mdText == null ? '' : mdText)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')          
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')       
    .replace(/```[\s\S]*?```/g, m => m.replace(/```\w*/g, ''))
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/[*_~`>|-]/g, '')
    .replace(/\s+/g, '')
    .length;
}


function cutSentence(s, budget) {
  const str = String(s);
  if (plainLen(str) <= budget) return str;
  
  let n = 0;
  let cut = -1;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (!/\s/.test(ch)) n++;                      
    if (/[。！？；.!?;]/.test(ch)) {
      if (n >= budget) { cut = i + 1; break; }
      if (n > budget * 0.6) { cut = i + 1; break; }   
    }
    if (n >= budget) { cut = i + 1; break; }
  }
  if (cut < 0) cut = str.length;
  let head = str.slice(0, cut);
  
  const cntStars = (head.match(/\*\*/g) || []).length;
  if (cntStars % 2 === 1) {
    const st = head.lastIndexOf('**');
    if (st > 0) head = head.slice(0, st);
  }
  const nL = (head.match(/\[/g) || []).length;
  const nR = (head.match(/\]/g) || []).length;
  if (nL > nR) {
    const st = head.lastIndexOf('[');
    if (st > 0) head = head.slice(0, st);
  }
  return head.trimEnd();
}


function teaser(src, budget) {
  const all = String(src == null ? '' : src);
  const blocks = mdBlocks(all);
  const lens = blocks.map(plainLen);
  const total = lens.reduce((a, b) => a + b, 0);
  const cap = Math.max(1, Number(budget) || 1);
  if (total <= cap) return { text: all, chars: total, total };

  const keep = [];
  let n = 0;
  for (let i = 0; i < blocks.length; i++) {
    
    if (!keep.length && lens[i] > cap) {
      if (/^(```|~~~)/.test(String(blocks[i]).trim())) {
        keep.push(blocks[i]);
        n += lens[i];
        break;
      }
      const head = cutSentence(blocks[i], cap);
      keep.push(head);
      n += plainLen(head);
      break;
    }
    if (keep.length && n + lens[i] > cap) break;
    keep.push(blocks[i]);
    n += lens[i];
    if (n >= cap) break;
  }
  
  if (!keep.length) keep.push(cutSentence(all, cap));
  return { text: keep.join('\n\n'), chars: n || plainLen(keep[0]), total };
}


function budgetOf(c, total) {
  if (Number(c.free_chars) > 0) return Number(c.free_chars);
  const pct = Math.min(95, Math.max(1, Number(c.free_pct) || 35));
  return Math.max(50, Math.round((total || 0) * pct / 100));
}



function blogRow(blogId) {
  try {
    return db().prepare('SELECT * FROM blogs WHERE id=?').get(Number(blogId) || 0) || null;
  } catch (e) { return null; }
}


function bypass(item, me) {
  if (!me || !me.id) return false;
  const uid = Number(me.id);
  if (String(me.role || '') === 'admin') return true;         
  if (Number(item.author_id) && Number(item.author_id) === uid) return true;  
  const b = blogRow(item.blog_id);
  if (b && Number(b.user_id) && Number(b.user_id) === uid) return true;       
  if (memberActive(memberOf(item.blog_id, uid))) return true;                 
  if (bought(item.id, uid)) return true;                                     
  return false;
}


function cardMd(c, t, money, lang) {
  const p = String(lang || 'zh');
  const pre = p === 'zh' ? '' : '/' + p;      
  const pct = t.total > 0 ? Math.min(99, Math.round(t.chars * 100 / t.total)) : 0;
  const title = c.note ? String(c.note) : '';
  const price = c.price > 0 ? `单篇 ${yuan(c.price)}，或` : '';
  const fmt = '¥' + (Number.isInteger(money.amount / 100) ? money.amount / 100 : (money.amount / 100).toFixed(2));
  if (p !== 'zh') {
    
    return `\n\n---\n\n> This article is **paid content**. `
      + `You have read about ${t.chars} of ${t.total} characters. `
      + `[Subscribe (${fmt}/${money.months}mo)](${pre}/member) · `
      + `[Already subscribed? Sign in](${pre}/login?next=/member)\n`;
  }
  return `\n\n---\n\n`
    + `> **本文为付费内容**${title ? '（' + title + '）' : ''}，已免费试读约 ${t.chars} 字（全文 ${t.total} 字，约 ${pct}%）。`
    + `${price}订阅本博客的${money.name}（${fmt}/${money.months} 个月）即可读全文与全部会员文章：`
    + `[订阅与查看](${pre}/member) · [已经订阅了？登录后自动解锁](${pre}/login?next=/member)\n`;
}


function mask(item, me, opts) {
  if (!item || !item.id) return item;
  const c = cfg(item.id);
  if (!c) return item;                       
  if (bypass(item, me)) {
    
    return Object.assign({}, item, { _pw: { cfg: c, paid: true } });
  }
  const o = opts || {};
  const money = priceInfo(item.blog_id);
  const whole = String(item.content || '');
  const totalLen = plainLen(whole);
  const budget = budgetOf(c, totalLen);
  const t = teaser(whole, budget);
  const withCard = t.text + cardMd(c, t, money, o.lang);
  return Object.assign({}, item, {
    content: withCard,
    _pw: {
      cfg: c, paid: false,
      chars: t.chars, total: t.total,
      pct: t.total > 0 ? Math.min(99, Math.round(t.chars * 100 / t.total)) : 0,
      price: money,
    },
  });
}


function hiddenIds(me, blogId) {
  try {
    const rows = db().prepare(
      `SELECT i.content_id, c.author_id, COALESCE(c.blog_id,1) bl FROM paywall_items i
       JOIN contents c ON c.id=i.content_id WHERE i.on_=1`
    ).all();
    const out = [];
    for (const r of rows) {
      if (bypass({ id: r.content_id, author_id: r.author_id, blog_id: r.bl }, me)) continue;
      out.push(Number(r.content_id));
    }
    return out;
  } catch (e) { return []; }
}

module.exports = {
  db, ensure, cfg, cfgAny, paidCount, setItem, listItems,
  memberOf, memberActive, extend, revoke, listMembers, activeMemberCount,
  bought, addBuy, priceInfo, setPrice, yuan, bypass, mask,
  mdBlocks, plainLen, teaser, budgetOf, cutSentence, cardMd, hiddenIds,
};
