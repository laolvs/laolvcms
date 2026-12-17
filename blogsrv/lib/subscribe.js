'use strict';



const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const MAIL = require('./mail');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');


const nowT = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const nowS = () => Math.floor(Date.now() / 1000);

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
    CREATE TABLE IF NOT EXISTS subscribers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id INTEGER NOT NULL DEFAULT 1,
      email TEXT NOT NULL,
      email_key TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      token TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      ip TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      confirmed_at TEXT,
      unsub_at TEXT,
      last_mail TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_sub_email ON subscribers(blog_id, email_key);
    CREATE INDEX IF NOT EXISTS ix_sub_token ON subscribers(token);
    CREATE INDEX IF NOT EXISTS ix_sub_status ON subscribers(blog_id, status);

    CREATE TABLE IF NOT EXISTS mail_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      blog_id INTEGER NOT NULL DEFAULT 1,
      content_id INTEGER NOT NULL DEFAULT 0,
      sub_id INTEGER NOT NULL DEFAULT 0,
      to_email TEXT NOT NULL,
      subject TEXT NOT NULL DEFAULT '',
      body_text TEXT NOT NULL DEFAULT '',
      body_html TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'post',
      state TEXT NOT NULL DEFAULT 'wait',
      tries INTEGER NOT NULL DEFAULT 0,
      next_at INTEGER NOT NULL DEFAULT 0,
      last_err TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      sent_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ux_mail_once ON mail_queue(blog_id, content_id, sub_id, kind)
      WHERE kind = 'post';
    CREATE INDEX IF NOT EXISTS ix_mail_due ON mail_queue(state, next_at);
    CREATE INDEX IF NOT EXISTS ix_mail_blog ON mail_queue(blog_id, state);
  `);
  ready = true;
  return d;
}

function enabled() {
  return MAIL.enabled();
}

function status() {
  return MAIL.status();
}



const EMAIL_RE = /^[^@\s,;<>]{1,64}@[^@\s,;<>.]+\.[^@\s,;<>]{2,}$/;

function normEmail(v) {
  return String(v || '').trim().toLowerCase();
}


async function subscribe(blogId, email, opt) {
  const o = opt || {};
  if (!enabled()) return { ok: false, state: 'off' };
  if (!EMAIL_RE.test(String(email || '').trim())) return { ok: false, state: 'bad' };

  const d = ensure();
  const bid = Number(blogId) || 1;
  const key = normEmail(email);
  const t = nowT();
  const cur = d.prepare('SELECT * FROM subscribers WHERE blog_id=? AND email_key=?').get(bid, key);

  if (cur && cur.status === 'confirmed') return { ok: true, state: 'already', token: cur.token };

  let token;
  if (cur) {
    
    token = crypto.randomBytes(16).toString('hex');
    d.prepare(`UPDATE subscribers SET token=?, status='pending', name=?, ip=?, unsub_at=NULL
               WHERE id=?`).run(token, String(o.name || '').slice(0, 60), String(o.ip || ''), cur.id);
  } else {
    token = crypto.randomBytes(16).toString('hex');
    d.prepare(`INSERT INTO subscribers (blog_id,email,email_key,name,token,status,ip,created_at)
               VALUES (?,?,?,?,?,'pending',?,?)`)
      .run(bid, String(email).trim().slice(0, 190), key, String(o.name || '').slice(0, 60), token, String(o.ip || ''), t);
  }

  
  const sub = d.prepare('SELECT * FROM subscribers WHERE blog_id=? AND email_key=?').get(bid, key);
  if (sub) queueConfirm(bid, sub, o.base);

  return { ok: true, state: cur ? (cur.status === 'unsub' ? 'back' : 'resent') : 'new', token };
}

function confirmText(sub, base) {
  const link = String(base || '') + '/subscribe/confirm?t=' + sub.token;
  const text = [
    '你好' + (sub.name ? ' ' + sub.name : '') + '：',
    '',
    '请打开下面的链接，确认订阅本站的新文章通知：',
    link,
    '',
    '这条链接只对你这一个邮箱有效。如果不是你本人提交的，忽略本信即可，',
    '不会有任何后续邮件（不确认我们就永远不发通知）。',
    '',
    '—— 本站',
  ].join('\n');
  const html = `<div style="max-width:560px;margin:0 auto;font:15px/1.75 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;color:#222;padding:24px">
<p>你好${sub.name ? ' ' + esc(sub.name) : ''}：</p>
<p>请点下面的按钮确认订阅本站的新文章通知：</p>
<p style="margin:26px 0"><a href="${esc(link)}" style="display:inline-block;background:#2f6f4f;color:#fff;text-decoration:none;padding:11px 22px;border-radius:6px">确认订阅</a></p>
<p style="color:#666;font-size:13px">按钮点不动就把这个地址复制到浏览器：<br>${esc(link)}</p>
<p style="color:#666;font-size:13px">这条链接只对你这一个邮箱有效。如果不是你本人提交的，忽略本信即可 —— <b>不确认我们就永远不发通知</b>。</p>
</div>`;
  return { text, html, subject: '确认订阅' };
}

function queueConfirm(bid, sub, base) {
  const d = ensure();
  const m = confirmText(sub, base);
  
  const since = nowS() - 600;
  const recent = d.prepare(`SELECT id FROM mail_queue
    WHERE blog_id=? AND kind='confirm' AND sub_id=? AND next_at>? LIMIT 1`).get(bid, sub.id, since);
  if (recent) return false;
  
  d.prepare(`INSERT INTO mail_queue
    (blog_id,content_id,sub_id,to_email,subject,body_text,body_html,kind,state,tries,next_at,created_at)
    VALUES (?,?,?,?,?,?,?,'confirm','wait',0,?,?)`)
    .run(bid, sub.id, sub.id, sub.email, m.subject, m.text, m.html, nowS(), nowT());
  return true;
}


function confirm(token) {
  const t = String(token || '').trim();
  if (!/^[a-f0-9]{16,64}$/i.test(t)) return { ok: false, reason: 'bad' };
  const d = ensure();
  const s = d.prepare('SELECT * FROM subscribers WHERE token=?').get(t);
  if (!s) return { ok: false, reason: 'none' };
  if (s.status === 'confirmed') return { ok: true, email: s.email, already: true };
  d.prepare(`UPDATE subscribers SET status='confirmed', confirmed_at=?, unsub_at=NULL WHERE id=?`)
    .run(nowT(), s.id);
  
  return { ok: true, email: s.email };
}


function unsubscribe(token) {
  const t = String(token || '').trim();
  if (!/^[a-f0-9]{16,64}$/i.test(t)) return { ok: false, reason: 'bad' };
  const d = ensure();
  const s = d.prepare('SELECT * FROM subscribers WHERE token=?').get(t);
  if (!s) return { ok: false, reason: 'none' };
  const was = s.status;
  d.prepare(`UPDATE subscribers SET status='unsub', unsub_at=? WHERE id=?`).run(nowT(), s.id);
  d.prepare(`DELETE FROM mail_queue WHERE sub_id=? AND state='wait'`).run(s.id);
  return { ok: true, email: s.email, already: was === 'unsub' };
}


function notifyPost(blogId, item, opt) {
  
  if (!item || !Number(item.id)) return 0;
  const o = opt || {};
  const d = ensure();
  const bid = Number(blogId) || 1;

  
  const subs = d.prepare(`SELECT id,email,name,token FROM subscribers
    WHERE blog_id=? AND status='confirmed'`).all(bid);
  if (!subs.length) return 0;

  const base = String(o.origin || '').replace(/\/+$/, '');
  const link = base + '/' + encodeURIComponent(item.slug || '') + '.html';
  const title = String(item.title || '(无标题)');
  
  const plain = String(item.excerpt || '').replace(/[#*`>\-\[\]\(\)!]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);

  const ins = d.prepare(`INSERT OR IGNORE INTO mail_queue
    (blog_id,content_id,sub_id,to_email,subject,body_text,body_html,kind,state,tries,next_at,created_at)
    VALUES (?,?,?,?,?,?,?,'post','wait',0,?,?)`);
  let n = 0;
  const t = nowT();
  const at = nowS();
  for (const s of subs) {
    const unsub = base + '/unsubscribe?t=' + s.token;
    const text = [
      '《' + title + '》',
      '',
      plain || '（新文章已发布）',
      '',
      '继续阅读：' + link,
      '',
      '—— 你订阅了本站的新文章通知。不想再收到，点这里退订：',
      unsub,
    ].join('\n');
    const html = `<div style="max-width:600px;margin:0 auto;font:15px/1.8 -apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;color:#222;padding:24px">
<h2 style="font-size:19px;line-height:1.5;margin:0 0 14px"><a href="${esc(link)}" style="color:#1f5c40;text-decoration:none">${esc(title)}</a></h2>
<p style="margin:0 0 20px;color:#444">${esc(plain || '（新文章已发布）')}</p>
<p style="margin:0 0 26px"><a href="${esc(link)}" style="display:inline-block;background:#2f6f4f;color:#fff;text-decoration:none;padding:10px 20px;border-radius:6px">继续阅读</a></p>
<p style="border-top:1px solid #e6e6e6;padding-top:14px;color:#999;font-size:12.5px;line-height:1.7">
你订阅了本站的新文章通知。<a href="${esc(unsub)}" style="color:#999">退订</a>
</p>
</div>`;
    const r = ins.run(bid, Number(item.id), s.id, s.email, '新文章：' + title, text, html, at, t);
    if (Number(r.changes) > 0) n++;
  }
  return n;
}



const MAX_TRIES = 4;
const BACKOFF = [60, 300, 900, 3600];
const DAILY_CAP = Math.max(20, Math.min(5000, Number(process.env.MAIL_DAILY_CAP || 300) || 300));

function sentToday(blogId) {
  const d = ensure();
  const day = nowT().slice(0, 10);
  return d.prepare(`SELECT COUNT(*) c FROM mail_queue
    WHERE blog_id=? AND state='sent' AND SUBSTR(COALESCE(sent_at,''),1,10)=?`).get(Number(blogId) || 1, day).c;
}


async function flush(opt) {
  const o = opt || {};
  if (!enabled()) return { sent: 0, failed: 0, dead: 0, left: 0, capped: false, off: true };
  const d = ensure();
  const bid = Number(o.blogId) || 0;
  const lim = Math.max(1, Math.min(100, Number(o.limit) || 20));

  
  const blogs = bid ? [bid] : d.prepare(`SELECT DISTINCT blog_id FROM mail_queue WHERE state='wait'`).all().map(r => r.blog_id);
  let sent = 0, failed = 0, dead = 0, capped = false;

  for (const b of blogs) {
    if (sentToday(b) >= DAILY_CAP) { capped = true; continue; }
    const rows = d.prepare(`SELECT * FROM mail_queue
      WHERE blog_id=? AND state='wait' AND next_at<=? ORDER BY next_at, id LIMIT ?`)
      .all(b, nowS(), lim);
    for (const m of rows) {
      if (sentToday(b) >= DAILY_CAP) { capped = true; break; }
      try {
        await MAIL.send({
          to: m.to_email,
          subject: m.subject,
          text: m.body_text,
          html: m.body_html,
          
          headers: [
            `List-Unsubscribe: <${String(o.origin || '').replace(/\/+$/, '')}/unsubscribe?t=${subTokenOf(m.sub_id)}>`,
            'List-Unsubscribe-Post: List-Unsubscribe=One-Click',
          ],
        });
        d.prepare(`UPDATE mail_queue SET state='sent', sent_at=?, tries=tries+1, last_err='' WHERE id=?`)
          .run(nowT(), m.id);
        sent++;
      } catch (e) {
        const tries = Number(m.tries) + 1;
        const err = String(e && e.message || e).slice(0, 300);
        if (tries >= MAX_TRIES) {
          d.prepare(`UPDATE mail_queue SET state='dead', tries=?, last_err=? WHERE id=?`).run(tries, err, m.id);
          dead++;
        } else {
          
          const wait = BACKOFF[Math.min(tries - 1, BACKOFF.length - 1)];
          d.prepare(`UPDATE mail_queue SET tries=?, last_err=?, next_at=? WHERE id=?`)
            .run(tries, err, nowS() + wait, m.id);
          failed++;
        }
      }
    }
  }

  const left = d.prepare(`SELECT COUNT(*) c FROM mail_queue WHERE state='wait'${bid ? ' AND blog_id=' + bid : ''}`).get().c;
  return { sent, failed, dead, left, capped };
}

function subTokenOf(subId) {
  const d = ensure();
  const s = d.prepare('SELECT token FROM subscribers WHERE id=?').get(Number(subId) || 0);
  return s ? s.token : '';
}



function stats(blogId) {
  const d = ensure();
  const bid = Number(blogId) || 1;
  const one = (sql, ...a) => d.prepare(sql).get(...a) || {};
  const g = one(`SELECT
      SUM(CASE WHEN status='confirmed' THEN 1 ELSE 0 END) conf,
      SUM(CASE WHEN status='pending'   THEN 1 ELSE 0 END) pend,
      SUM(CASE WHEN status='unsub'     THEN 1 ELSE 0 END) unsub,
      COUNT(*) total FROM subscribers WHERE blog_id=?`, bid);
  const q = one(`SELECT
      SUM(CASE WHEN state='wait' THEN 1 ELSE 0 END) wait,
      SUM(CASE WHEN state='sent' THEN 1 ELSE 0 END) sent,
      SUM(CASE WHEN state='dead' THEN 1 ELSE 0 END) dead,
      COUNT(*) total FROM mail_queue WHERE blog_id=?`, bid);
  return {
    confirmed: Number(g.conf || 0), pending: Number(g.pend || 0), unsub: Number(g.unsub || 0), total: Number(g.total || 0),
    queueWait: Number(q.wait || 0), queueSent: Number(q.sent || 0), queueDead: Number(q.dead || 0),
    today: sentToday(bid), cap: DAILY_CAP,
  };
}

function list(blogId, opt) {
  const d = ensure();
  const o = opt || {};
  const bid = Number(blogId) || 1;
  const per = Math.max(1, Math.min(200, Number(o.per) || 30));
  const page = Math.max(1, Number(o.page) || 1);
  const where = ['blog_id=?'];
  const args = [bid];
  const st = String(o.status || '');
  if (['pending', 'confirmed', 'unsub'].includes(st)) { where.push('status=?'); args.push(st); }
  const w = where.join(' AND ');
  const total = d.prepare(`SELECT COUNT(*) c FROM subscribers WHERE ${w}`).get(...args).c;
  const rows = d.prepare(`SELECT * FROM subscribers WHERE ${w} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, per, (page - 1) * per);
  return { rows, total: Number(total), page, per, pages: Math.max(1, Math.ceil(total / per)) };
}


function recentMail(blogId) {
  const d = ensure();
  return d.prepare(`SELECT id,content_id,to_email,subject,state,tries,last_err,created_at,sent_at
    FROM mail_queue WHERE blog_id=? ORDER BY id DESC LIMIT 50`).all(Number(blogId) || 1);
}


function csv(blogId) {
  const d = ensure();
  const rows = d.prepare(`SELECT email,name,status,created_at,confirmed_at FROM subscribers
    WHERE blog_id=? ORDER BY id`).all(Number(blogId) || 1);
  const q = (v) => {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  const head = ['邮箱', '称呼', '状态', '订阅时间', '确认时间'].map(q).join(',');
  const body = rows.map(r => [r.email, r.name, STATUS[r.status] || r.status, r.created_at, r.confirmed_at].map(q).join(','));
  
  return '\ufeff' + [head, ...body].join('\r\n') + '\r\n';
}

const STATUS = { pending: '待确认', confirmed: '已确认', unsub: '已退订' };



let timer = null;


function start(opts) {
  if (timer) return;
  if (!enabled()) {
    console.log('[subscribe] 没有配置 SMTP，邮件订阅功能不启用');
    return;
  }
  const o = opts || {};
  const every = Math.max(10, Number(process.env.MAIL_TICK || 30) || 30) * 1000;
  try { ensure(); } catch (e) { console.warn('[subscribe] 建表失败：', e.message); }
  timer = setInterval(() => {
    
    flush({ origin: o.origin }).then((r) => {
      if (r.sent || r.dead) console.log('[subscribe] 发出 %d 封，失败 %d，废弃 %d，待发 %d', r.sent, r.failed, r.dead, r.left);
    }).catch(e => console.warn('[subscribe] 发信循环出错：', e && e.message));
  }, every);
  timer.unref && timer.unref();
  console.log('[subscribe] 邮件订阅已启用，%ds 轮询一次', every / 1000);
}

function stop() {
  if (timer) { clearInterval(timer); timer = null; }
}


function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

module.exports = {
  enabled, status, ensure,
  subscribe, confirm, unsubscribe,
  notifyPost, flush, start, stop,
  stats, list, recentMail, csv, STATUS,
  normEmail, EMAIL_RE, DAILY_CAP,
  _internal: { nowT, nowS, sentToday, backoff: BACKOFF, maxTries: MAX_TRIES },
};
