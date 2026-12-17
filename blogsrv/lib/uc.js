'use strict';

const D = require('./db');
const R = require('./route');
const UD = require('./user-db');
const TIME = require('./time');        
const { t, langName } = require('./i18n');
const { esc } = require('./md');

function avatarOf(me, size) {
  const nick = String((me && (me.nickname || me.username)) || '?');
  const url = String((me && me.avatar) || '').trim();
  if (/^https?:\/\//i.test(url) || /^\/uploads\//.test(url)) {
    return `<img class="uc-av" src="${esc(url)}" alt="" width="${size}" height="${size}" loading="lazy" decoding="async">`;
  }
  let h = 0;
  for (const ch of nick) h = (h * 31 + ch.codePointAt(0)) % 360;
  return `<span class="uc-av uc-av-t" style="--h:${h}" aria-hidden="true">${esc(nick.slice(0, 1))}</span>`;
}

function fmtDay(s) { return s ? (TIME.day(s) || String(s).slice(0, 10)) : ''; }
function fmtMin(s) { return s ? (TIME.minute(s) || String(s).slice(0, 16)) : ''; }

const ucUrl = (lang, p) => R.prefix(lang) + p;


const NAV = [
  { k: 'overview', href: '/user', key: 'uc.overview', needs: [] },
  { k: 'favorites', href: '/user/favorites', key: 'uc.fav_title', needs: ['blog', 'corp'] },
  { k: 'notes', href: '/user/notes', key: 'uc.notes_title', needs: ['blog'] },
  { k: 'notifications', href: '/user/notifications', key: 'uc.notif_title', needs: [] },
  { k: 'comments', href: '/user/comments', key: 'uc.my_comments', needs: ['blog'] },
  { k: 'messages', href: '/user/messages', key: 'uc.pm_title', needs: ['bbs'] },
  { k: 'forum', href: '/user/forum', key: 'uc.forum_title', needs: ['bbs'] },
  { k: 'history', href: '/user/history', key: 'uc.history_title', needs: ['blog', 'corp'] },
  { k: 'sites', href: '/user/sites', key: 'uc.sites_title', needs: ['stat'] },
];


function navAllowed(n, installed) {
  const needs = (n && n.needs) || [];
  if (!needs.length) return true;
  if (!Array.isArray(installed) || !installed.length) return true;
  return needs.some(k => installed.includes(k));
}


function navAllowedByKey(sub, installed) {
  const k = sub === 'profile' ? 'overview' : String(sub || '');
  const row = NAV.find(n => n.k === k);
  if (!row) return true;
  return navAllowed(row, installed);
}


function rebase(html, base) {
  const b = String(base || '/user');
  if (b === '/user') return html;
  const seg = b.replace(/^\//, '');           
  return String(html).replace(/(href|action)="([^"]*?)\/user(?=[/"'])/g,
    (m, attr, pre) => `${attr}="${pre}/${seg}`);
}


function shell(o) {
  const { lang, me, active } = o;
  const unread = o.unread || 0;
  const pmUnread = o.pmUnread || 0;
  const nick = String((me && (me.nickname || me.username)) || '');
  const role = (me && me.role === 'admin') ? t(lang, 'uc.role_admin') : t(lang, 'uc.role_reader');
  const base = String(o.base || '/user');

  const nav = NAV.filter(n => navAllowed(n, o.installed)).map(n => {
    const label = t(lang, n.key).replace('%d', String(unread));
    const badge = n.k === 'notifications' && unread ? `<i class="uc-nb">${unread}</i>`
      : n.k === 'messages' && pmUnread ? `<i class="uc-nb">${pmUnread}</i>` : '';
    return `<a class="uc-nav-i${active === n.k ? ' on' : ''}" href="${esc(ucUrl(lang, n.href))}">${esc(label)}${badge}</a>`;
  }).join('');

  const flash = o.flash ? `<div class="uc-flash ${o.flashKind || 'ok'}">${esc(o.flash)}</div>` : '';

  const html = `<div class="uc-wrap">
  <aside class="uc-side">
    <div class="uc-card-who">
      ${avatarOf(me, 56)}
      <div class="uc-who-t">
        <b>${esc(nick)}</b>
        <span class="uc-role">${esc(role)}</span>
      </div>
    </div>
    <nav class="uc-nav" aria-label="${esc(t(lang, 'uc.profile'))}">${nav}</nav>
    <div class="uc-side-foot">
      <a class="uc-back" href="${esc(R.prefix(lang) + '/')}">← ${esc(t(lang, 'uc.back_site'))}</a>
      <a class="uc-back" href="${esc(R.prefix(lang) + '/logout')}">${esc(t(lang, 'ui.logout'))}</a>
    </div>
  </aside>
  <div class="uc-main">
    ${flash}
    <h1 class="uc-h1">${esc(o.title)}</h1>
    ${o.body}
  </div>
</div>`;
  
  return rebase(html, base);
}


function overview(ctx) {
  const { lang, me } = ctx;
  const uid = Number(me.id);
  const favs = UD.countFavs(uid);
  const notes = UD.countNotes(uid);
  const cms = UD.countMyComments(uid);
  const views = UD.countViews(uid);
  const nick = String(me.nickname || me.username || '');

  const fr = (ctx.ch && ctx.ch.forum) || null;
  const st = (ctx.ch && ctx.ch.stat) || null;

  const stat = (n, label, href) => `<a class="uc-stat" href="${esc(href)}">
  <b>${n}</b><span>${esc(label)}</span></a>`;

  const cross = `
<h2 class="uc-h2">${esc(t(lang, 'uc.cross'))}</h2>
<div class="uc-stats">
  ${stat(fr && fr.pm ? fr.pm.unread : '—', t(lang, 'uc.pm_title'), '/user/messages')}
  ${stat(fr ? fr.counts.favs : '—', t(lang, 'uc.forum_favs'), '/user/forum')}
  ${stat(fr ? fr.counts.topics : '—', t(lang, 'uc.forum_topics'), '/user/forum')}
  ${stat(fr ? fr.counts.views : '—', t(lang, 'uc.forum_read'), '/user/history')}
  ${stat(st ? st.sites.length : '—', t(lang, 'uc.sites_title'), '/user/sites')}
</div>
${(!fr || !st) ? `<p class="uc-hint">${esc(t(lang, 'uc.channel_off'))}</p>` : ''}`;

  const body = `
<div class="uc-hero">
  <div>
    <p class="uc-mail">${esc(me.email || '')}</p>
    <p class="uc-meta">
      ${esc(t(lang, 'uc.since'))}${esc(fmtDay(me.createdAt ? new Date(Number(me.createdAt) * 1000).toISOString() : ''))}
      ${me.lastLoginAt ? ` · ${esc(t(lang, 'uc.last_login'))}${esc(fmtMin(new Date(Number(me.lastLoginAt) * 1000).toISOString()))}` : ''}
    </p>
  </div>
</div>

<div class="uc-stats">
  ${stat(favs, t(lang, 'uc.saved'), '/user/favorites')}
  ${stat(notes.marks, t(lang, 'uc.highlights'), '/user/notes')}
  ${stat(notes.anns, t(lang, 'uc.notes'), '/user/notes')}
  ${stat(cms, t(lang, 'uc.comments'), '/user/comments')}
</div>
${cross}

<section class="uc-blk">
  <h2 class="uc-h2">${esc(t(lang, 'uc.edit_profile'))}</h2>
  <form class="uc-form" method="post" action="${esc(ucUrl(lang, '/user/profile'))}">
    <label for="ucNick">${esc(t(lang, 'uc.nick'))}</label>
    <input id="ucNick" name="nickname" maxlength="20" value="${esc(nick)}" autocomplete="nickname" required>
    <label for="ucBio">${esc(t(lang, 'uc.bio'))}</label>
    <textarea id="ucBio" name="bio" rows="3" maxlength="500">${esc(me.bio || '')}</textarea>
    <label for="ucSite">${esc(t(lang, 'uc.website'))}</label>
    <input id="ucSite" name="website" maxlength="300" value="${esc(me.website || '')}" placeholder="https://" inputmode="url">
    <label for="ucAvatar">${esc(t(lang, 'uc.avatar_url'))}</label>
    <input id="ucAvatar" name="avatar" maxlength="300" value="${esc(me.avatar || '')}" placeholder="/uploads/…" inputmode="url">
    <div class="uc-act"><button class="uc-btn" type="submit">${esc(t(lang, 'uc.save'))}</button></div>
  </form>
</section>

<section class="uc-blk">
  <h2 class="uc-h2">${esc(t(lang, 'uc.change_pw'))}</h2>
  <p class="uc-hint">${esc(t(lang, 'uc.pw_tip'))}</p>
  <form class="uc-form" method="post" action="${esc(ucUrl(lang, '/user/password'))}">
    <label for="ucOld">${esc(t(lang, 'uc.old_pw'))}</label>
    <input id="ucOld" name="old" type="password" required autocomplete="current-password">
    <label for="ucNew">${esc(t(lang, 'uc.new_pw'))}</label>
    <input id="ucNew" name="pw" type="password" required minlength="8" autocomplete="new-password">
    <label for="ucNew2">${esc(t(lang, 'uc.confirm_pw'))}</label>
    <input id="ucNew2" name="pw2" type="password" required minlength="8" autocomplete="new-password">
    <div class="uc-act"><button class="uc-btn" type="submit">${esc(t(lang, 'uc.update_pw'))}</button></div>
  </form>
</section>`;

  return { title: t(lang, 'uc.overview'), active: 'overview', body };
}


function favorites(ctx) {
  const { lang, me } = ctx;
  const rows = UD.listFavs(Number(me.id));
  const sub = t(lang, 'uc.fav_sub').replace('%d', String(rows.length));

  const list = rows.length ? `<ul class="uc-list">${rows.map(r => `<li class="uc-item">
  <a class="uc-item-t" href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a>
  <p class="uc-item-x">${esc(String(r.excerpt || '').replace(/<[^>]*>/g, '').slice(0, 110))}</p>
  <div class="uc-item-m">
    <time>${esc(fmtDay(r.published_at || r.created_at))}</time>
    ${r.views ? `<span>· ${Number(r.views).toLocaleString('zh-CN')}</span>` : ''}
    <form method="post" action="${esc(ucUrl(lang, '/user/favorite'))}" class="uc-inline">
      <input type="hidden" name="content_id" value="${r.content_id || r.id}">
      <input type="hidden" name="back" value="/user/favorites">
      <button class="uc-link danger" type="submit">${esc(t(lang, 'uc.fav_remove'))}</button>
    </form>
  </div>
</li>`).join('')}</ul>`
    : `<div class="uc-empty">${esc(t(lang, 'uc.fav_empty'))}</div>`;

  return {
    title: t(lang, 'uc.fav_title'),
    active: 'favorites',
    body: `<p class="uc-hint">${esc(sub)}</p>${list}`,
  };
}


function notes(ctx) {
  const { lang, me } = ctx;
  const groups = UD.notesByPost(Number(me.id));

  if (!groups.length) {
    return { title: t(lang, 'uc.notes_title'), active: 'notes',
      body: `<div class="uc-empty">${esc(t(lang, 'uc.notes_empty'))}</div>` };
  }

  const body = groups.map(g => {
    const head = g.alive && g.slug
      ? `<a href="${esc(R.postUrl(lang, g.slug))}">${esc(g.title)}</a>`
      : `<span class="uc-dead">${esc(g.title || '(已删除)')}</span>`;

    const markHtml = g.marks.map(m => `<div class="uc-mark">
  <blockquote class="uc-quote" style="--mc:#${esc(/^[0-9a-f]{3,8}$/i.test(m.color) ? m.color : 'ffd66b')}">
    ${esc(m.quote)}
  </blockquote>
  ${m.anchor_ref ? `<span class="uc-para">${esc(t(lang, 'uc.para').replace('%d', String(m.anchor_ref)))}</span>` : ''}
  ${(m.anns || []).map(a => `<div class="uc-ann">
    <p>${esc(a.body)}</p>
    <form method="post" action="${esc(ucUrl(lang, '/user/annotation-del'))}" class="uc-inline">
      <input type="hidden" name="id" value="${a.id}">
      <button class="uc-link danger" type="submit">${esc(t(lang, 'uc.del'))}</button>
    </form>
  </div>`).join('')}
  <form method="post" action="${esc(ucUrl(lang, '/user/annotation-del'))}" class="uc-inline">
    <input type="hidden" name="id" value="${m.id}">
    <input type="hidden" name="mark" value="1">
    <button class="uc-link danger" type="submit">${esc(t(lang, 'uc.del_mark'))}</button>
  </form>
</div>`).join('');

    const freeHtml = g.free.map(a => `<div class="uc-ann">
  <p>${esc(a.body)}</p>
  <form method="post" action="${esc(ucUrl(lang, '/user/annotation-del'))}" class="uc-inline">
    <input type="hidden" name="id" value="${a.id}">
    <button class="uc-link danger" type="submit">${esc(t(lang, 'uc.del'))}</button>
  </form>
</div>`).join('');

    return `<section class="uc-group">
  <h2 class="uc-group-h">${head}</h2>
  ${markHtml}${freeHtml}
</section>`;
  }).join('');

  return {
    title: t(lang, 'uc.notes_title'),
    active: 'notes',
    body: `<p class="uc-hint">${esc(t(lang, 'uc.notes_sub'))}</p>${body}`,
  };
}



function notifications(ctx) {
  const { lang, me } = ctx;
  const rows = UD.listNotifs(Number(me.id));
  const fr = (ctx.ch && ctx.ch.forum) || null;

  
  const items = [];

  rows.forEach(n => {
    items.push({
      src: 'blog',
      at: Number(n.created_at) || 0,
      read: !!n.is_read,
      kind: n.type === 'mention' ? t(lang, 'uc.notif_mention') : t(lang, 'uc.notif_reply'),
      label: t(lang, 'uc.notif_src_blog'),
      text: String(n.body || '').slice(0, 160),
      href: (n.slug && n.title)
        ? R.postUrl(lang, n.slug) + '#cm-' + (Number(n.comment_id) || '')
        : '',
      linkText: t(lang, 'uc.notif_view'),
    });
  });

  if (fr && Array.isArray(fr.notifications)) {
    fr.notifications.forEach(n => {
      items.push({
        src: 'bbs',
        at: Number(n.at) || 0,
        read: !!n.readAt,
        kind: n.kind === 'mention' ? t(lang, 'uc.notif_mention') : t(lang, 'uc.notif_reply'),
        label: t(lang, 'uc.notif_src_bbs'),
        text: (n.title ? '「' + n.title + '」' : '') + String(n.excerpt || '').slice(0, 140),
        href: n.href || '',
        
        linkText: t(lang, 'uc.notif_view_bbs'),
      });
    });
  }

  
  items.sort((a, b) => (b.at - a.at)
    || (a.src === b.src ? 0 : (a.src === 'blog' ? -1 : 1)));

  const unreadAll = items.filter(x => !x.read).length;
  const unreadMine = rows.filter(r => !r.is_read).length;

  
  let sub = t(lang, 'uc.notif_sub').replace('%d', String(unreadAll));
  if (!fr) sub += ' · ' + t(lang, 'uc.notif_bbs_off');

  const head = `<div class="uc-notif-bar">
  <span class="uc-hint">${esc(sub)}</span>
  ${unreadMine ? `<form method="post" action="${esc(ucUrl(lang, '/user/notify-read'))}" class="uc-inline">
    <button class="uc-btn ghost" type="submit">${esc(t(lang, 'uc.notif_read'))}</button></form>` : ''}
</div>`;

  const list = items.length ? `<ul class="uc-list">${items.map(n => `<li class="uc-item${n.read ? '' : ' unread'}">
  <div class="uc-item-m top">
    ${n.read ? '' : '<i class="uc-dot" aria-hidden="true"></i>'}
    <b>${esc(n.kind)}</b>
    <span class="uc-src uc-src-${n.src}">${esc(n.label)}</span>
    <time>${esc(fmtMin(n.at))}</time>
  </div>
  <p class="uc-item-x quote">${esc(n.text)}</p>
  ${n.href ? `<div class="uc-item-m"><a class="uc-link" href="${esc(n.href)}">${esc(n.linkText)}</a></div>` : ''}
</li>`).join('')}</ul>`
    : `<div class="uc-empty">${esc(t(lang, 'uc.notif_empty'))}</div>`;

  return {
    title: t(lang, 'uc.notif_title'),
    active: 'notifications',
    body: head + list,
  };
}


const ST = s => (s === 'approved' ? 'uc.st_approved' : s === 'spam' ? 'uc.st_spam' : 'uc.st_pending');

function myComments(ctx) {
  const { lang, me } = ctx;
  const rows = UD.myComments(Number(me.id));

  const list = rows.length ? `<ul class="uc-list">${rows.map(c => `<li class="uc-item">
  <div class="uc-item-m top">
    <span class="uc-st ${c.status}">${esc(t(lang, ST(c.status)))}</span>
    ${c.kind === 'segment' ? `<span class="uc-st seg">¶</span>` : ''}
    <time>${esc(fmtMin(c.created_at))}</time>
  </div>
  <p class="uc-item-x quote">${esc(String(c.body || '').slice(0, 200))}</p>
  ${c.title && c.slug
    ? `<div class="uc-item-m"><a class="uc-link" href="${esc(R.postUrl(lang, c.slug))}#cm-${c.id}">${esc(c.title)}</a></div>`
    : '<div class="uc-item-m uc-dead">(原文已删除)</div>'}
</li>`).join('')}</ul>`
    : `<div class="uc-empty">${esc(t(lang, 'uc.cm_empty'))}</div>`;

  return { title: t(lang, 'uc.my_comments'), active: 'comments', body: list };
}


const fmtSec = s => (s
  ? new Date((Number(s) + 8 * 3600) * 1000).toISOString().slice(0, 16).replace('T', ' ')
  : '');

function messages(ctx) {
  const { lang } = ctx;
  const f = (ctx.ch && ctx.ch.forum) || null;
  const pm = f && f.pm;
  if (!pm) {
    return {
      title: t(lang, 'uc.pm_title'), active: 'messages',
      body: `<div class="uc-empty">${esc(t(lang, 'uc.channel_off'))}</div>`,
    };
  }

  const rows = pm.threads || [];
  const list = rows.length ? `<ul class="uc-list">${rows.map(x => `<li class="uc-item${x.unread ? ' unread' : ''}">
  <a class="uc-item-t" href="${esc(x.href)}">${esc(x.peer)}</a>
  <div class="uc-item-m">
    ${x.unread ? `<i class="uc-dot" aria-hidden="true"></i><span>${esc(t(lang, 'uc.pm_unread').replace('%d', String(x.unread)))}</span>` : ''}
    <time>${esc(fmtSec(x.at))}</time>
    <a class="uc-link" href="${esc(x.href)}">${esc(t(lang, 'uc.pm_open'))} →</a>
  </div>
</li>`).join('')}</ul>`
    : `<div class="uc-empty">${esc(t(lang, 'uc.pm_empty'))}</div>`;

  return {
    title: t(lang, 'uc.pm_title'), active: 'messages',
    body: `<p class="uc-hint">${esc(t(lang, 'uc.pm_sub'))}</p>${list}`,
  };
}

function forum(ctx) {
  const { lang } = ctx;
  const f = (ctx.ch && ctx.ch.forum) || null;

  if (!f) {
    return {
      title: t(lang, 'uc.forum_title'), active: 'forum',
      body: `<div class="uc-empty">${esc(t(lang, 'uc.channel_off'))}</div>`,
    };
  }

  const block = (title, list) => `<h2 class="uc-h2">${esc(title)}</h2>
${list.length ? `<ul class="uc-list">${list.join('')}</ul>`
    : `<p class="uc-hint">${esc(t(lang, 'uc.forum_empty'))}</p>`}`;

  const favs = (f.favs || []).map(x => `<li class="uc-item">
  <a class="uc-item-t" href="${esc(x.href)}">${esc(x.title)}</a>
  <div class="uc-item-m">
    <span>${esc(x.cat || '')}</span>
    <span>· ${esc(t(lang, 'uc.forum_replies'))}${Number(x.replies) || 0}</span>
    <time>· ${esc(fmtSec(x.at))}</time>
  </div>
</li>`);

  const topics = (f.topics || []).map(x => `<li class="uc-item">
  <a class="uc-item-t" href="${esc(x.href)}">${esc(x.title)}</a>
  <div class="uc-item-m">
    <span>${esc(t(lang, 'uc.forum_replies'))}${Number(x.replies) || 0}</span>
    <span>· ${esc(t(lang, 'uc.forum_views'))}${Number(x.views) || 0}</span>
    <time>· ${esc(fmtSec(x.at))}</time>
  </div>
</li>`);

  const posts = (f.posts || []).map(x => `<li class="uc-item">
  <a class="uc-item-t" href="${esc(x.href)}">${esc(x.title)}</a>
  <p class="uc-item-x quote">${esc(x.excerpt || '')}</p>
  <div class="uc-item-m"><time>${esc(fmtSec(x.at))}</time></div>
</li>`);

  return {
    title: t(lang, 'uc.forum_title'), active: 'forum',
    body: `<p class="uc-hint">${esc(t(lang, 'uc.forum_sub').replace('%d', String(f.counts.favs || 0)))}</p>
<a class="uc-link" href="${esc(f.meHref)}">${esc(t(lang, 'uc.forum_mypage'))} →</a>
${block(t(lang, 'uc.forum_favs'), favs)}
${block(t(lang, 'uc.forum_topics'), topics)}
${block(t(lang, 'uc.forum_posts'), posts)}`,
  };
}


function history(ctx) {
  const { lang, me } = ctx;
  const f = (ctx.ch && ctx.ch.forum) || null;

  const items = [];
  for (const r of UD.listViews(Number(me.id), 30)) {
    items.push({
      at: String(r.viewed_at || ''),
      href: R.postUrl(lang, r.slug),
      title: r.title,
      meta: esc(t(lang, 'uc.history_blog')),
    });
  }
  for (const r of ((f && f.views) || []).slice(0, 20)) {
    items.push({
      at: fmtSec(r.at),
      href: r.href,
      title: r.title,
      meta: `${esc(t(lang, 'uc.history_forum'))}${r.cat ? ' · ' + esc(r.cat) : ''}`,
    });
  }
  items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const list = items.length ? `<ul class="uc-list">${items.map(x => `<li class="uc-item">
  <a class="uc-item-t" href="${esc(x.href)}">${esc(x.title)}</a>
  <div class="uc-item-m"><span>${x.meta}</span><time>· ${esc(x.at)}</time></div>
</li>`).join('')}</ul>`
    : `<div class="uc-empty">${esc(t(lang, 'uc.history_empty'))}</div>`;

  return {
    title: t(lang, 'uc.history_title'), active: 'history',
    body: `<p class="uc-hint">${esc(t(lang, 'uc.history_sub'))}</p>${list}`,
  };
}


function sites(ctx) {
  const { lang } = ctx;
  const st = (ctx.ch && ctx.ch.stat) || null;

  const rows = st ? st.sites : [];
  const list = rows.length ? `<ul class="uc-list">${rows.map(s => `<li class="uc-item">
  <a class="uc-item-t" href="${esc(s.adminHref)}">${esc(s.name)}</a>
  <p class="uc-item-x">${esc(s.domain)}${s.enabled ? '' : ' · ' + esc(t(lang, 'uc.sites_off'))}</p>
  <div class="uc-item-m">
    <span>${esc(t(lang, 'uc.today_uv'))}<b>${Number(s.uv).toLocaleString('zh-CN')}</b></span>
    <span>· ${esc(t(lang, 'uc.total_pv'))}${Number(s.pvTotal).toLocaleString('zh-CN')}</span>
    <a class="uc-link" href="${esc(s.adminHref)}">${esc(t(lang, 'uc.open_stat'))}</a>
  </div>
</li>`).join('')}</ul>`
    : `<div class="uc-empty">${esc(st ? t(lang, 'uc.sites_empty') : t(lang, 'uc.channel_off'))}</div>`;

  const form = `<section class="uc-blk">
  <h2 class="uc-h2">${esc(t(lang, 'uc.sites_add'))}</h2>
  <p class="uc-hint">${esc(t(lang, 'uc.sites_add_hint'))}</p>
  <form class="uc-form" method="post" action="${esc(ucUrl(lang, '/user/site-add'))}">
    <label for="ucSd">${esc(t(lang, 'uc.sites_domain'))}</label>
    <input id="ucSd" name="domain" required maxlength="200" placeholder="example.com" inputmode="url" autocomplete="off">
    <label for="ucSn">${esc(t(lang, 'uc.sites_name'))}</label>
    <input id="ucSn" name="name" maxlength="100" placeholder="${esc(t(lang, 'uc.sites_name_ph'))}" autocomplete="off">
    <div class="uc-act"><button class="uc-btn" type="submit">${esc(t(lang, 'uc.sites_add_btn'))}</button></div>
  </form>
</section>`;

  return {
    title: t(lang, 'uc.sites_title'), active: 'sites',
    body: `<p class="uc-hint">${esc(t(lang, 'uc.sites_sub'))}</p>${list}${form}`,
  };
}

module.exports = {
  shell, overview, favorites, notes, notifications, myComments,
  messages, forum, history, sites, avatarOf,
  NAV, navAllowed, navAllowedByKey,
};
