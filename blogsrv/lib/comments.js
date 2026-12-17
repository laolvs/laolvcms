'use strict';

const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const D = require('./db');
const { t } = require('./i18n');
const { esc } = require('./md');
const UA = require('./ua');
const UD = require('./user-db');
const TIME = require('./time');        

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');
const MAX_BODY = 5000;
const MAX_NAME = 40;

let wdb = null;
function wopen() {
  if (wdb) return wdb;
  wdb = new DatabaseSync(DB_FILE);
  wdb.exec('PRAGMA busy_timeout = 4000');
  require('./sqlite-pragma').tuneWrite(wdb);
  return wdb;
}

const nowStr = () => new Date().toISOString().replace('T', ' ').slice(0, 19);

function opt(name, def) {
  const v = D.opt(name, '');
  return v === '' || v === undefined || v === null ? def : String(v);
}

function modsSet() {
  const raw = opt('comments.mods', '');
  const out = new Set();
  for (const part of raw.split(',')) {
    const n = Number(part.trim());
    if (n) out.add(n);
  }
  return out;
}

function markMod(me) {
  if (!me || !me.id || me.role !== 'admin') return;
  const uid = Number(me.id);
  const cur = modsSet();
  if (cur.has(uid)) return;
  cur.add(uid);
  try {
    const d = require('./user-db').ensure();
    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const val = [...cur].join(',');
    const has = d.prepare("SELECT name FROM options WHERE name='comments.mods'").get();
    if (has) d.prepare("UPDATE options SET value=?, updated_at=? WHERE name='comments.mods'").run(val, now);
    else d.prepare("INSERT INTO options (name,value,autoload,updated_at) VALUES ('comments.mods',?,1,?)").run(val, now);
    D.reload();
  } catch (e) {  }
}

const hits = new Map();          
const RL_MIN = 3, RL_HOUR = 10;

function rateOk(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(x => now - x < 3600 * 1000);
  const lastMin = arr.filter(x => now - x < 60 * 1000).length;
  if (lastMin >= RL_MIN || arr.length >= RL_HOUR) { hits.set(ip, arr); return false; }
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) {            
    for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > 3600 * 1000) hits.delete(k);
  }
  return true;
}

function linkCount(s) {
  const m = String(s).match(/https?:\/\/|www\.|(\w+\.)+(com|net|org|cn|cc|top|xyz|info|vip|site)\b/gi);
  return m ? m.length : 0;
}

function isClean(body, name, email) {
  const black = opt('comment.blacklist', '').split(/\r?\n/);
  for (const kw0 of black) {
    const kw = kw0.trim();
    if (!kw) continue;
    if (body.toLowerCase().includes(kw.toLowerCase()) || name.toLowerCase().includes(kw.toLowerCase())) return false;
  }
  const max = Number(opt('comment.max_links', '3')) || 0;
  if (max > 0 && linkCount(body) > max) return false;
  const banned = opt('comment.banned', '').split(/\r?\n/);
  for (const b0 of banned) {
    const b = b0.trim();
    if (!b) continue;
    if (name.toLowerCase().includes(b.toLowerCase()) || email.toLowerCase().includes(b.toLowerCase())) return false;
  }
  return true;
}


function listFor(contentId) {
  let rows = [];
  try {
    rows = D.open().prepare(
      `SELECT id, parent_id, author_id, author_name, author_url, agent, body, quote,
              kind, anchor_ref, anchor_quote, created_at
         FROM comments
        WHERE content_id = ? AND status = 'approved'
        ORDER BY created_at ASC, id ASC
        LIMIT 500`
    ).all(Number(contentId));
  } catch (e) {
    console.error('[comments] list', e.message);
    return { roots: [], segments: [], total: 0 };
  }

  const normal = rows.filter(r => r.kind !== 'segment');
  const segments = rows.filter(r => r.kind === 'segment');

  const byId = new Map();
  for (const r of normal) byId.set(r.id, { ...r, children: [] });
  const roots = [];
  for (const r of byId.values()) {
    const p = r.parent_id && byId.get(r.parent_id);
    if (p) p.children.push(r); else roots.push(r);
  }
  return { roots, segments, total: rows.length };
}

function get(id) {
  try {
    return D.open().prepare('SELECT * FROM comments WHERE id=?').get(Number(id)) || null;
  } catch (e) { return null; }
}


function submit(f, env) {
  const ip = String((env && env.ip) || '').slice(0, 64);
  const ua = String((env && env.ua) || '').slice(0, 300);
  const me = env && env.me;

  if (String(f.company || '').trim() !== '') {
    try {
      wopen().prepare(
        `INSERT INTO comments (content_id, parent_id, author_id, author_name, author_email, author_url,
           ip, agent, body, quote, kind, anchor_kind, anchor_ref, anchor_quote, status, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(Number(f.content_id) || 0, null, null, 'bot', '', '', ip, ua,
        'spam honeypot', null, 'normal', null, null, null, 'spam', nowStr(), nowStr());
    } catch (e) {  }
    return { ok: true, flash: 'mod' };
  }

  const cid = Number(f.content_id) || 0;
  const body = String(f.body || '').replace(/\u0000/g, '').trim().slice(0, MAX_BODY);
  if (!cid || !body) return { ok: false, flash: 'bad' };

  if (ip && !rateOk(ip)) return { ok: false, flash: 'fast' };

  const kind = f.kind === 'segment' ? 'segment' : 'normal';

  let parentId = null;
  const pid = Number(f.parent_id) || 0;
  if (pid > 0 && kind === 'normal') {
    const p = D.open().prepare('SELECT id FROM comments WHERE id=? AND content_id=?').get(pid, cid);
    if (p) parentId = pid;
  }

  let quote = null;
  const qid = Number(f.quote_id) || 0;
  if (qid > 0 && kind === 'normal') {
    const q = D.open().prepare(
      "SELECT author_name, body FROM comments WHERE id=? AND content_id=? AND status='approved'"
    ).get(qid, cid);
    if (q) quote = ('@' + q.author_name + '：' + String(q.body).replace(/\s+/g, ' ')).slice(0, 160);
  }

  const loggedIn = !!(me && (me.username || me.nickname));
  let name = '', email = '';
  if (loggedIn) {
    name = String(me.nickname || me.username).slice(0, MAX_NAME);
    email = String(me.email || '').slice(0, 190);
  } else {
    name = String(f.author_name || '').trim().slice(0, MAX_NAME);
    const em = String(f.author_email || '').trim().slice(0, 190);
    email = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em) ? em : '';
    if (!name) return { ok: false, flash: 'name' };
  }

  const moderation = String(opt('comment.moderation', '1')) === '1';
  const clean = isClean(body, name, email);
  const status = !clean ? 'spam' : (moderation ? 'pending' : 'approved');

  const anchorRef = kind === 'segment' ? String(f.anchor_ref || '').slice(0, 8) : null;
  const anchorQuote = kind === 'segment' ? String(f.anchor_quote || '').trim().slice(0, 200) : null;

  let newId = 0;
  try {
    const info = wopen().prepare(
      `INSERT INTO comments (content_id, parent_id, author_id, author_name, author_email, author_url,
         ip, agent, body, quote, kind, anchor_kind, anchor_ref, anchor_quote, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      cid, parentId, (me && me.id) || null, name, email,
      loggedIn ? String(me.website || '').slice(0, 190) : String(f.author_url || '').slice(0, 190),
      ip, ua, body, quote, kind,
      kind === 'segment' ? 'paragraph' : null, anchorRef, anchorQuote,
      status, nowStr(), nowStr()
    );
    newId = Number(info.lastInsertRowid) || 0;
  } catch (e) {
    console.error('[comments] insert', e.message);
    return { ok: false, flash: 'bad' };
  }

  if (status !== 'spam') {
    try { notifyAbout({ id: newId, cid, parentId, body, authorId: (me && me.id) || 0, name }); }
    catch (e) { console.error('[comments] notify', e && e.message); }
    if (status === 'approved') { try { markMod(me); } catch (e) {  } }
  }

  return { ok: true, flash: status === 'approved' ? 'ok' : 'mod' };
}

function notifyAbout(o) {
  const me = Number(o.authorId) || 0;
  const cid = Number(o.cid) || 0;
  const body = String(o.body || '');

  if (o.parentId) {
    try {
      const p = D.open().prepare('SELECT author_id, author_name FROM comments WHERE id=?').get(Number(o.parentId));
      const target = p && Number(p.author_id);
      if (target && target !== me) {       
        UD.notify(target, 'reply', { commentId: o.id, contentId: cid, body });
      }
    } catch (e) {  }
  }

  const seen = new Set();
  const re = /(?:^|[\s,，。！？!?（）()])@([A-Za-z0-9_\u4e00-\u9fa5]{1,20})/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    const nm = m[1];
    if (seen.has(nm)) continue;
    seen.add(nm);
    for (const uid of UD.findUidsByName(nm)) {
      if (Number(uid) === me) continue;
      UD.notify(Number(uid), 'mention', { commentId: o.id, contentId: cid, body });
    }
  }
}


const FLASH_KEY = {
  ok: 'uc.cm_ok', mod: 'uc.cm_mod', fast: 'uc.cm_fast', name: 'uc.name_req',
  bad: 'uc.cm_fast',   
};

function cmDate(s) {
  if (!s) return '';
  const v = TIME.minute(s);
  return v || String(s).slice(0, 16);
}

function avatar(name) {
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.codePointAt(0)) % 360;
  return `<span class="cm-av" style="background:hsl(${h},34%,92%);color:hsl(${h},48%,28%)">${esc(String(name || '?').slice(0, 1))}</span>`;
}

function withMention(text) {
  return esc(String(text || '')).replace(
    /(^|[\s,，。！？!?（）()])@([A-Za-z0-9_\u4e00-\u9fa5]{1,40})/g,
    '$1<span class="cm-mention">@$2</span>'
  );
}

function itemHtml(c, ctx, depth, toName) {
  const { lang, mods } = ctx;
  const kids = c.children || [];
  const isMod = c.author_id && mods.has(Number(c.author_id));
  const ua = UA.label(c.agent);
  const isTop = depth === 0;

  let descendants = 0;
  (function walk(list) { for (const k of list) { descendants++; walk(k.children || []); } })(kids);
  const floors = isTop ? descendants : 0;

  const cnt = ctx.counts.get(Number(c.id)) || { up: 0, down: 0 };
  const my = ctx.mine.get(Number(c.id)) || 0;
  const voted = v => (my === v ? ' on' : '');

  const kidsHtml = kids
    .map(k => itemHtml(k, ctx, depth + 1, c.author_name))
    .join('');

  return `<article class="cm-item${isTop ? ' cm-top' : ''}" id="cm-${c.id}" data-depth="${depth}" style="--d:${depth}">
  ${avatar(c.author_name)}
  <div class="cm-main">
    <div class="cm-who">
      <b>${esc(c.author_name)}</b>
      ${isMod ? '<span class="cm-mod">MOD</span>' : ''}
      ${toName ? `<span class="cm-to" aria-label="${esc(t(lang, 'cm.reply_to'))}">› <em>${esc(toName)}</em></span>` : ''}
      <time datetime="${esc(TIME.bj(c.created_at).replace(' ', 'T') + '+08:00')}">${esc(cmDate(c.created_at))}</time>
      ${ua.browser ? `<span class="cm-br">${esc(ua.browser)}</span>` : ''}
      ${ua.os ? `<span class="cm-os">${esc(ua.os)}</span>` : ''}
      ${floors ? `<span class="cm-floors">${esc(String(t(lang, 'cm.floors')).replace('%d', String(floors)))}</span>` : ''}
    </div>
    ${c.quote ? `<blockquote class="cm-quote">${esc(c.quote)}</blockquote>` : ''}
    <div class="cm-text">${withMention(c.body)}</div>
    <div class="cm-acts">
      <form class="cm-vote" method="post" action="/comment-vote">
        <input type="hidden" name="cid" value="${c.id}">
        <input type="hidden" name="back" value="${esc(ctx.back)}">
        <button type="submit" name="v" value="1" class="cm-act cm-up${voted(1)}" aria-pressed="${my === 1}">
          ${esc(t(lang, 'cm.agree'))} <i>${cnt.up}</i></button>
        <button type="submit" name="v" value="-1" class="cm-act cm-down${voted(-1)}" aria-pressed="${my === -1}">
          ${esc(t(lang, 'cm.disagree'))} <i>${cnt.down}</i></button>
      </form>
      <button type="button" class="cm-act cm-reply" data-reply="${c.id}" data-name="${esc(c.author_name)}">${esc(t(lang, 'cm.reply'))}</button>
    </div>
  </div>
</article>${kidsHtml}`;
}

function section(o) {
  const { lang, item, me, flash } = o;
  const data = listFor(item.id);
  const loggedIn = !!(me && (me.username || me.nickname));

  if (item.type === 'page' && !data.total && opt('comments.pages', '') !== '1') return '';

  const back = o.back || '/';

  const allIds = [];
  (function walk(list) {
    for (const c of list) { allIds.push(c.id); walk(c.children || []); }
  })(data.roots);
  const voter = UD.voterOf(me, o.ipHash);
  const ctx = {
    lang, back,
    mods: modsSet(),
    counts: UD.counts(allIds),
    mine: UD.myVotes(allIds, voter),
  };

  const flashHtml = flash && FLASH_KEY[flash]
    ? `<div class="cm-flash ${flash === 'ok' || flash === 'mod' ? 'ok' : 'err'}">${esc(t(lang, FLASH_KEY[flash]))}</div>`
    : '';

  const segsByP = new Map();
  for (const s of data.segments) {
    const k = String(s.anchor_ref || '0');
    if (!segsByP.has(k)) segsByP.set(k, []);
    segsByP.get(k).push(s);
  }
  const segHtml = data.segments.length
    ? [...segsByP.entries()].map(([p, list]) => `<div class="cm-seg">
    <div class="cm-seg-h">${esc(String(t(lang, 'cm.para_head')).replace('%d', p))}</div>
    ${list.map(s => `<div class="cm-item" id="cm-${s.id}">
      ${avatar(s.author_name)}
      <div class="cm-main">
        <div class="cm-who"><b>${esc(s.author_name)}</b><time>${esc(cmDate(s.created_at))}</time></div>
        ${s.anchor_quote ? `<div class="cm-anchor">“${esc(s.anchor_quote)}”</div>` : ''}
        <div class="cm-text">${withMention(s.body)}</div>
      </div>
    </div>`).join('')}
  </div>`).join('')
    : '';

  const PER = 20;
  const pages = Math.max(1, Math.ceil(data.roots.length / PER));
  const cpage = Math.min(Math.max(1, Number(o.cpage) || 1), pages);
  const pageRoots = data.roots.slice((cpage - 1) * PER, cpage * PER);

  const listHtml = pageRoots.length
    ? pageRoots.map(c => itemHtml(c, ctx, 0, '')).join('')
    : `<div class="cm-empty">${esc(t(lang, 'cm.cmt_empty'))}</div>`;

  const cpageHtml = pages > 1 ? (() => {
    const u = n => esc((o.back || '/') + '?cpage=' + n + '#comments');
    const out = [];
    out.push(cpage > 1 ? `<a href="${u(cpage - 1)}" rel="prev">${esc(t(lang, 'ui.prev'))}</a>`
      : `<span>${esc(t(lang, 'ui.prev'))}</span>`);
    for (let i = 1; i <= pages; i++) {
      if (i === cpage) out.push(`<span class="cur">${i}</span>`);
      else if (i === 1 || i === pages || Math.abs(i - cpage) <= 2) out.push(`<a href="${u(i)}">${i}</a>`);
      else if (Math.abs(i - cpage) === 3) out.push('<span class="gap">…</span>');
    }
    out.push(cpage < pages ? `<a href="${u(cpage + 1)}" rel="next">${esc(t(lang, 'ui.next'))}</a>`
      : `<span>${esc(t(lang, 'ui.next'))}</span>`);
    return `<nav class="pager cm-pager">${out.join('')}</nav>`;
  })() : '';

  
  const nameField = loggedIn ? '' : `<input type="text" name="author_name" class="cm-input cm-nick" required
      maxlength="40" placeholder="${esc(t(lang, 'cm.guest_nick'))}" autocomplete="nickname">`;
  const emailField = loggedIn ? '' : `<input type="email" name="author_email" class="cm-input cm-mail"
      maxlength="190" placeholder="${esc(t(lang, 'cm.email_ph'))}" autocomplete="email">`;
  const guestFields = (nameField || emailField)
    ? `<div class="cm-row cm-row-guest">${nameField}${emailField}</div>`
    : '';

  const paraN = Math.max(1, Number(o.paraN) || 1);
  const segOptions = Array.from({ length: Math.min(paraN, 60) }, (_, i) =>
    `<option value="${i + 1}">${esc(String(t(lang, 'cm.para_opt')).replace('%d', String(i + 1)))}</option>`).join('');

  return `<div class="comments-area" id="comments">
  ${flashHtml}

  ${data.segments.length ? `<section class="comments cm-segs">
    <h3 class="cm-title">${esc(t(lang, 'cm.para_title'))}<span class="cm-count">${data.segments.length} ${esc(t(lang, 'cm.count_unit'))}</span></h3>
    ${segHtml}
  </section>` : ''}

  <section class="comments">
    <h3 class="cm-title">${esc(t(lang, 'cm.cmt_title'))}<span class="cm-count">${data.total} ${esc(t(lang, 'cm.count_unit'))}</span></h3>
    ${listHtml}
    ${cpageHtml}

    <form class="cm-form" method="post" action="/comment">
      <input type="hidden" name="content_id" value="${item.id}">
      <input type="hidden" name="kind" value="normal">
      <input type="hidden" name="back" value="${esc(o.back || '/')}">
      <input type="hidden" name="parent_id" value="" id="cmParent">
      <input type="hidden" name="quote_id" value="" id="cmQuote">
      <div class="cm-replying" id="cmReplying" hidden>
        <span id="cmReplyingT"></span>
        <button type="button" class="cm-cancel" id="cmCancel">×</button>
      </div>
      <input type="text" name="company" class="cm-hp" tabindex="-1" autocomplete="off" aria-hidden="true">
      ${guestFields}
      <textarea name="body" class="cm-input" rows="4" required maxlength="5000"
        placeholder="${esc(t(lang, 'cm.ph_body'))}"></textarea>
      <div class="cm-actions">
        <span class="cm-hint">${esc(t(lang, 'cm.kind_hint'))}</span>
        <button class="cm-btn" type="submit">${esc(t(lang, 'cm.post_btn'))}</button>
      </div>
    </form>

    ${loggedIn ? `<details class="cm-seg-write">
      <summary>${esc(String(t(lang, 'cm.seg_summary')).replace('%d', String(Math.min(paraN, 60))))}</summary>
      <form class="cm-form" method="post" action="/comment">
        <input type="hidden" name="content_id" value="${item.id}">
        <input type="hidden" name="kind" value="segment">
        <input type="hidden" name="back" value="${esc(o.back || '/')}">
        <div class="cm-row">
          <select name="anchor_ref" aria-label="${esc(t(lang, 'cm.para_opt'))}" required>${segOptions}</select>
          <input name="anchor_quote" class="cm-input" maxlength="200" placeholder="${esc(t(lang, 'cm.seg_ph_quote'))}">
        </div>
        <textarea name="body" class="cm-input" rows="3" required maxlength="5000"
          placeholder="${esc(t(lang, 'cm.seg_ph_body'))}"></textarea>
        <div class="cm-actions">
          <span class="cm-hint">${esc(t(lang, 'cm.seg_hint2'))}</span>
          <button class="cm-btn" type="submit">${esc(t(lang, 'cm.seg_post_btn'))}</button>
        </div>
      </form>
    </details>` : `<p class="cm-login">${esc(t(lang, 'cm.login_pre'))}<a href="/login?back=${encodeURIComponent('/')}">${esc(t(lang, 'cm.login_btn'))}</a>${esc(t(lang, 'cm.login_post'))}</p>`}
  </section>
</div>

<script>
(function () {
  
  
  var parent = document.getElementById('cmParent');
  var quote = document.getElementById('cmQuote');
  var box = document.getElementById('cmReplying');
  var boxT = document.getElementById('cmReplyingT');
  var form = box ? box.closest('form') : null;
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-reply]');
    if (b) {
      if (parent) parent.value = b.getAttribute('data-reply');
      if (quote) quote.value = '';
      if (box && boxT) {
        boxT.textContent = '${esc(t(lang, 'cm.reply_ph'))}' + (b.getAttribute('data-name') || '') + ' …';
        box.hidden = false;
      }
      if (form) {
        form.scrollIntoView({ block: 'center', behavior: 'smooth' });
        var ta = form.querySelector('textarea[name=body]');
        if (ta) setTimeout(function () { ta.focus({ preventScroll: true }); }, 240);
      }
      return;
    }
    if (e.target.closest && e.target.closest('#cmCancel')) {
      if (parent) parent.value = '';
      if (quote) quote.value = '';
      if (box) box.hidden = true;
    }
  });

  
  
  
  
  
  
  
  
  var lastVoteBtn = null;
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('.cm-vote button');
    if (btn) lastVoteBtn = btn;
  }, true);

  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (!f.classList || !f.classList.contains('cm-vote')) return;
    if (!window.fetch) return;
    e.preventDefault();
    var btn = e.submitter || lastVoteBtn || f.querySelector('button[name="v"]');
    
    
    
    
    var data = new URLSearchParams(new FormData(f));
    if (btn && btn.name) data.set(btn.name, btn.value);
    fetch(f.action, {
      method: 'POST', body: data.toString(), credentials: 'same-origin',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded;charset=UTF-8' }
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) return;
      var up = f.querySelector('.cm-up'), dn = f.querySelector('.cm-down');
      if (up) { up.querySelector('i').textContent = j.up; up.classList.toggle('on', j.mine === 1); }
      if (dn) { dn.querySelector('i').textContent = j.down; dn.classList.toggle('on', j.mine === -1); }
    }).catch(function () {  });
  });
})();
</script>`;
}

module.exports = { listFor, get, submit, section, rateOk, isClean, modsSet, markMod };
