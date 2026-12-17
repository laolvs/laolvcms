'use strict';


const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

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
    CREATE TABLE IF NOT EXISTS site_orders (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no    TEXT NOT NULL UNIQUE,
      user_id     INTEGER NOT NULL DEFAULT 0,
      blog_id     INTEGER NOT NULL DEFAULT 0,
      subdomain   TEXT NOT NULL DEFAULT '',
      kind        TEXT NOT NULL DEFAULT 'blog',
      plan        TEXT NOT NULL DEFAULT 'sale',
      amount      INTEGER NOT NULL DEFAULT 0,
      months      INTEGER NOT NULL DEFAULT 12,
      status      TEXT NOT NULL DEFAULT 'created',
      payer_name  TEXT NOT NULL DEFAULT '',
      pay_note    TEXT NOT NULL DEFAULT '',
      proof_file  TEXT NOT NULL DEFAULT '',
      proof_at    TEXT NOT NULL DEFAULT '',
      audit_by    INTEGER NOT NULL DEFAULT 0,
      audit_at    TEXT NOT NULL DEFAULT '',
      audit_note  TEXT NOT NULL DEFAULT '',
      starts_at   TEXT NOT NULL DEFAULT '',
      ends_at     TEXT NOT NULL DEFAULT '',
      created_at  TEXT NOT NULL DEFAULT '',
      updated_at  TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS ix_so_status ON site_orders(status);
    CREATE INDEX IF NOT EXISTS ix_so_blog   ON site_orders(blog_id);
    CREATE INDEX IF NOT EXISTS ix_so_user   ON site_orders(user_id);
  `);
  
  const cols = d.prepare('PRAGMA table_info(blogs)').all().map(c => c.name);
  for (const [n, t] of [['plan', "TEXT NOT NULL DEFAULT 'free'"],
    ['paid_until', "TEXT NOT NULL DEFAULT ''"],
    ['domain', "TEXT NOT NULL DEFAULT ''"]]) {
    if (!cols.includes(n)) {
      try { d.exec('ALTER TABLE blogs ADD COLUMN ' + n + ' ' + t); } catch (e) {
        console.error('[billing] 加列失败 ' + n + '：' + e.message);
      }
    }
  }
  inited = d;
}


const PRICE = {
  corp: { list: 39900, sale: 19900, name: '企业站', months: 12 },
  blog: { list: 19900, sale: 9900, name: '茶博客', months: 12 },
};

function promoOn() {
  try {
    return String(require('./db').opt('site.promo', '1') || '1') !== '0';
  } catch (e) { return true; }
}


function priceOf(kind) {
  const k = String(kind) === 'corp' ? 'corp' : 'blog';
  const p = PRICE[k];
  const on = promoOn();
  return {
    kind: k, name: p.name, months: p.months,
    amount: on ? p.sale : p.list,
    list: p.list,
    sale: p.sale,
    promo: on && p.sale < p.list,
  };
}


function priceTable() {
  return ['corp', 'blog'].map(priceOf);
}


function yuan(fen) {
  const n = Number(fen) || 0;
  const y = n / 100;
  return '¥' + (Number.isInteger(y) ? String(y) : y.toFixed(2));
}


function payee() {
  const get = (k, def) => {
    try { return String(require('./db').opt(k, def) || def); } catch (e) { return def; }
  };
  return {
    alipay: get('site.pay_alipay', 'ynwuse@qq.com'),
    name: get('site.pay_name', '吕'),          
    note: get('site.pay_note', ''),
  };
}



function newOrderNo() {
  const d = new Date();
  const ymd = String(d.getFullYear())
    + String(d.getMonth() + 1).padStart(2, '0')
    + String(d.getDate()).padStart(2, '0');
  const rnd = require('node:crypto').randomBytes(3).toString('hex').toUpperCase();
  return 'CK' + ymd + '-' + rnd;
}


function create(o) {
  const d = db();
  const bid = Number((o && o.blog_id) || 0);
  const uid = Number((o && o.user_id) || 0);
  if (!bid || !uid) return { ok: false, err: '缺账号或站点' };

  
  const wantMember = String((o && o.kind) || '') === 'member';

  let row = null;
  try { row = d.prepare('SELECT * FROM blogs WHERE id=?').get(bid); } catch (e) { row = null; }
  if (!row) return { ok: false, err: '站点不存在' };
  if (!wantMember && Number(row.user_id) !== uid) return { ok: false, err: '这不是你的站点' };

  const kind = wantMember ? 'member' : (String(row.kind || '') === 'corp' ? 'corp' : 'blog');
  const p = wantMember
    ? (() => {
      const pi = require('./paywall').priceInfo(bid);
      return { name: pi.name, months: pi.months, amount: pi.amount, promo: false };
    })()
    : priceOf(kind);
  if (wantMember && !(p.amount > 0)) return { ok: false, err: '站主还没设会员价' };

  const open = d.prepare(
    "SELECT * FROM site_orders WHERE blog_id=? AND status IN ('created','review') ORDER BY id DESC LIMIT 1"
  ).get(bid);
  if (open) return { ok: true, order: open, existed: true };

  const no = newOrderNo();
  const t = nowIso();
  try {
    d.prepare(`INSERT INTO site_orders
      (order_no,user_id,blog_id,subdomain,kind,plan,amount,months,status,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,'created',?,?)`)
      .run(no, uid, bid, String(row.subdomain || ''), kind,
        wantMember ? 'member' : (p.promo ? 'sale' : 'pro'),
        p.amount, p.months, t, t);
  } catch (e) {
    console.error('[billing] 建单失败：' + e.message);
    return { ok: false, err: '下单没成功，再试一次' };
  }
  return { ok: true, order: byNo(no) };
}

function byNo(no) {
  try {
    return db().prepare('SELECT * FROM site_orders WHERE order_no=?').get(String(no || '')) || null;
  } catch (e) { return null; }
}
function byId(id) {
  try {
    return db().prepare('SELECT * FROM site_orders WHERE id=?').get(Number(id) || 0) || null;
  } catch (e) { return null; }
}


function markProof(id, fileUrl, payerName, payNote) {
  const d = db();
  const o = byId(id);
  if (!o) return { ok: false, err: '没有这张单' };
  if (o.status !== 'created' && o.status !== 'rejected') {
    return { ok: false, err: '这张单的状态是「' + statusName(o.status) + '」，不能再传截图' };
  }
  const t = nowIso();
  d.prepare(`UPDATE site_orders SET status='review', proof_file=?, proof_at=?,
    payer_name=?, pay_note=?, updated_at=? WHERE id=?`)
    .run(String(fileUrl || ''), t, String(payerName || '').slice(0, 40),
      String(payNote || '').slice(0, 120), t, Number(id));
  return { ok: true, order: byId(id) };
}


function approve(id, byUid, note) {
  const d = db();
  const o = byId(id);
  if (!o) return { ok: false, err: '没有这张单' };
  if (o.status !== 'review') return { ok: false, err: '只有「待审核」的单能通过' };

  const row = d.prepare('SELECT * FROM blogs WHERE id=?').get(Number(o.blog_id));
  if (!row) return { ok: false, err: '站点已不存在' };

  
  const isMember = String(o.kind || '') === 'member';
  let curEnd = String(row.paid_until || '');
  if (isMember) {
    try {
      const m = require('./paywall').memberOf(Number(o.blog_id), Number(o.user_id));
      curEnd = m ? String(m.ends_at || '') : '';
    } catch (e) { curEnd = ''; }
  }

  const now = new Date();
  const curEndMs = curEnd ? Date.parse(curEnd) : 0;
  
  const fromMs = Number.isFinite(curEndMs) && curEndMs > now.getTime() ? curEndMs : now.getTime();
  const endMs = fromMs + (Number(o.months) || 12) * 30 * 24 * 3600 * 1000;
  const starts = new Date(fromMs).toISOString();
  const ends = new Date(endMs).toISOString();

  const t = nowIso();
  d.exec('BEGIN');
  try {
    d.prepare(`UPDATE site_orders SET status='active', audit_by=?, audit_at=?, audit_note=?,
      starts_at=?, ends_at=?, updated_at=? WHERE id=?`)
      .run(Number(byUid) || 0, t, String(note || '').slice(0, 200), starts, ends, t, Number(id));
    
    if (!isMember) {
      d.prepare("UPDATE blogs SET plan='pro', paid_until=? WHERE id=?").run(ends, Number(o.blog_id));
    }
    d.exec('COMMIT');
  } catch (e) {
    d.exec('ROLLBACK');
    console.error('[billing] 通过失败：' + e.message);
    return { ok: false, err: '没改成，再试一次' };
  }

  
  if (isMember) {
    const r = require('./paywall').extend(Number(o.blog_id), Number(o.user_id),
      Number(o.months) || 12, 'order', String(o.order_no || ''));
    if (!r.ok) {
      
      try {
        d.prepare("UPDATE site_orders SET status='review', audit_note=? WHERE id=?")
          .run('开通时会员没写上，请再点一次「通过」', Number(id));
      } catch (e) {  }
      return { ok: false, err: '会员没加上，订单已退回待审核，请再点一次' };
    }
    try {
        d.prepare('UPDATE site_orders SET ends_at=?, updated_at=? WHERE id=?')
          .run(r.ends_at, nowIso(), Number(id));
    } catch (e) {  }
    return { ok: true, order: byId(id), ends: r.ends_at || ends };
  }

  return { ok: true, order: byId(id), ends };
}

function reject(id, byUid, note) {
  const d = db();
  const o = byId(id);
  if (!o) return { ok: false, err: '没有这张单' };
  if (o.status !== 'review') return { ok: false, err: '只有「待审核」的单能驳回' };
  const t = nowIso();
  d.prepare("UPDATE site_orders SET status='rejected', audit_by=?, audit_at=?, audit_note=?, updated_at=? WHERE id=?")
    .run(Number(byUid) || 0, t, String(note || '付款凭证看不清，麻烦重传一张').slice(0, 200), t, Number(id));
  return { ok: true, order: byId(id) };
}

function cancel(id, uid) {
  const d = db();
  const o = byId(id);
  if (!o) return { ok: false, err: '没有这张单' };
  if (Number(o.user_id) !== Number(uid)) return { ok: false, err: '这不是你的单' };
  if (o.status !== 'created') return { ok: false, err: '已经传了截图的单不能自己取消，等审核' };
  d.prepare("UPDATE site_orders SET status='cancelled', updated_at=? WHERE id=?").run(nowIso(), Number(id));
  return { ok: true };
}


const STATUS_NAME = {
  created: '待付款', review: '待审核', active: '已开通',
  rejected: '已驳回', cancelled: '已取消', expired: '已到期',
};

function statusName(s) {
  return STATUS_NAME[String(s || '')] || String(s || '');
}


function ofUser(uid, limit) {
  try {
    return db().prepare('SELECT * FROM site_orders WHERE user_id=? ORDER BY id DESC LIMIT ?')
      .all(Number(uid) || 0, Math.min(100, Number(limit) || 20));
  } catch (e) { return []; }
}


function pending(limit) {
  try {
    return db().prepare("SELECT * FROM site_orders WHERE status='review' ORDER BY id ASC LIMIT ?")
      .all(Math.min(200, Number(limit) || 50));
  } catch (e) { return []; }
}


function openMemberOrder(blogId, userId) {
  try {
    return db().prepare(
      "SELECT * FROM site_orders WHERE blog_id=? AND user_id=? AND kind='member' "
      + "AND status IN ('created','review') ORDER BY id DESC LIMIT 1"
    ).get(Number(blogId) || 0, Number(userId) || 0) || null;
  } catch (e) { return null; }
}

function pendingCount() {
  try {
    return Number(db().prepare("SELECT COUNT(*) n FROM site_orders WHERE status='review'").get().n) || 0;
  } catch (e) { return 0; }
}


function isPaid(row) {
  if (!row) return false;
  if (String(row.plan || '') !== 'pro') return false;
  const t = Date.parse(String(row.paid_until || ''));
  return Number.isFinite(t) && t > Date.now();
}


function daysLeft(row) {
  const t = Date.parse(String((row && row.paid_until) || ''));
  if (!Number.isFinite(t)) return null;
  return Math.ceil((t - Date.now()) / 86400000);
}


function expiring(days) {
  const n = Number(days) || 30;
  const until = new Date(Date.now() + n * 86400000).toISOString();
  try {
    return db().prepare(
      "SELECT * FROM blogs WHERE plan='pro' AND paid_until<>'' AND paid_until<=? ORDER BY paid_until ASC"
    ).all(until);
  } catch (e) { return []; }
}

module.exports = {
  db, PRICE, priceOf, priceTable, promoOn, yuan, payee,
  create, byNo, byId, markProof, approve, reject, cancel,
  ofUser, pending, pendingCount, statusName, STATUS_NAME,
  openMemberOrder,
  isPaid, daysLeft, expiring, nowIso,
};
