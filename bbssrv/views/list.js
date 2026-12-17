'use strict';

const { esc } = require('../lib/md');
const { t, tn } = require('../lib/i18n');
const T = require('../lib/time');
const L = require('./layout');
const FEED = require('../lib/blog-feed');

const PER_PAGE = 20;

const SORTS = ['latest', 'new', 'featured', 'hot'];


const HOME_FEED = String(process.env.BBS_HOME_FEED || '') === '1';
const HERO_TITLE = String(process.env.BBS_HOME_TITLE || '').trim() || '喝茶的人，和写字的人';
const HERO_SUB = String(process.env.BBS_HOME_SUB || '').trim()
  || '一个论坛，一个博客平台。论坛里的帖子会沉下去，博客里写完就是你自己的。';
const HERO_CTA = String(process.env.BBS_HOME_CTA || '').trim() || '给自己开一个博客';

function sortHref(base, key) {
  if (key === 'latest') return base;
  return `${base}?sort=${key}`;
}

function toolbar(o) {
  const lang = o.lang;
  const base = o.base || '/';
  const cur = o.sort || 'latest';
  const tabs = SORTS.map(k =>
    `<a href="${esc(sortHref(base, k))}"${k === cur ? ' class="on" aria-current="page"' : ''}>${esc(t(lang, 'bbs.sort_' + k))}</a>`
  ).join('');

  return `<div class="toolbar">
    <nav class="tabs" aria-label="${esc(t(lang, 'bbs.sort_by'))}">${tabs}</nav>
    <span class="toolbar-n">${esc(tn(lang, 'bbs.n_topics', o.count || 0))}</span>
  </div>`;
}

function topicRow(o) {
  const { topic: x, lang, now } = o;
  
  const unread = !!o.unread;

  const badges = [
    x.pinned ? `<span class="bdg">${esc(t(lang, 'bbs.pinned'))}</span>` : '',
    x.digest ? `<span class="bdg">${esc(t(lang, 'bbs.digest'))}</span>` : '',
    x.solved ? `<span class="bdg bdg-ok">${esc(t(lang, 'bbs.solved'))}</span>` : '',
    x.locked ? `<span class="bdg">${esc(t(lang, 'bbs.locked'))}</span>` : '',
  ].join('');

  const meta = [
    `<a class="row-au" href="/user/${encodeURIComponent(x.user_name)}">${esc(x.user_name)}</a>`,
    `<span>${esc(tn(lang, 'bbs.replies', x.replies))}</span>`,
    x.replies && x.last_user
      ? `<span>${esc(t(lang, 'bbs.last_by'))} <a class="row-au" href="/user/${encodeURIComponent(x.last_user)}">${esc(x.last_user)}</a></span>`
      : '',
    `<span title="${esc(T.full(x.created_at))}">${esc(T.day(x.created_at))}</span>`,
  ].filter(Boolean).join('<i>·</i>');

  return `<li class="post-row${unread ? ' is-unread' : ''}">
  ${L.avatar(x.user_name, 38, 'muted')}
  <div class="row-body">
    <div class="row-title">
      ${unread ? `<span class="unread-dot" aria-label="${esc(t(lang, 'bbs.unread'))}" title="${esc(t(lang, 'bbs.unread'))}"></span>` : ''}
      ${badges}<a class="pill" href="/category/${esc(x.cat_slug)}">${esc(x.cat_name)}</a>
      <a class="row-t" href="/topic/${x.id}">${o.titleHtml || esc(x.title)}</a>
    </div>
    ${o.hit
      ? `<p class="row-ex row-hit">${o.hit}</p>`
      : (x.excerpt ? `<p class="row-ex">${esc(x.excerpt)}</p>` : '')}
    <div class="row-meta">${meta}</div>
  </div>
  <div class="row-right">
    <strong>${x.replies}</strong><span>${esc(t(lang, 'bbs.reply_word'))}</span>
  </div>
</li>`;
}

function pager(cur, total, base, lang, sort) {
  if (total <= 1) return '';
  const q = sort && sort !== 'latest' ? `?sort=${sort}` : '';
  // base 传 "/" 时不能再拼出 "//page/2"（首页那一页曾是 404 死链）
  const b = String(base || '/').replace(/\/+$/, '');
  const url = n => n === 1 ? ((b || '/') + q) : `${b}/page/${n}${q}`;
  const items = [];
  for (let n = 1; n <= total; n++) {
    if (n === 1 || n === total || Math.abs(n - cur) <= 2) items.push(n);
    else if (items[items.length - 1] !== '…') items.push('…');
  }
  return `<nav class="pager" aria-label="${esc(t(lang, 'bbs.pager'))}">
  ${cur > 1 ? `<a href="${esc(url(cur - 1))}" rel="prev">← ${esc(t(lang, 'bbs.prev'))}</a>` : `<span class="off">← ${esc(t(lang, 'bbs.prev'))}</span>`}
  <span class="pager-mid">${items.map(n => n === '…' ? '<i>…</i>'
    : n === cur ? `<b aria-current="page">${n}</b>`
    : `<a href="${esc(url(n))}">${n}</a>`).join('')}</span>
  ${cur < total ? `<a href="${esc(url(cur + 1))}" rel="next">${esc(t(lang, 'bbs.next'))} →</a>` : `<span class="off">${esc(t(lang, 'bbs.next'))} →</span>`}
</nav>`;
}


function secHead(o) {
  const x = o || {};
  if (!x.title) return '';
  
  const ext = x.moreExt ? ' target="_blank" rel="noopener"' : '';
  return `<div class="sec-head">
    <h2>${esc(x.title)}</h2>
    ${x.sub ? `<span class="sub">${esc(x.sub)}</span>` : ''}
    ${x.moreHref ? `<a class="more" href="${esc(x.moreHref)}"${ext}>${esc(x.moreText || '全部 →')}</a>` : ''}
  </div>`;
}

function listBody(o) {
  const lang = o.lang, now = Math.floor(Date.now() / 1000);
  const topics = o.topics || [];
  const unread = o.unread || new Set();
  const page = o.page || 1;
  const pages = o.total || 1;

  const head = o.heading ? `<div class="list-head">
    <h1>${esc(o.heading)}</h1>
    ${o.cat && o.cat.descr ? `<p class="list-sub">${esc(o.cat.descr)}</p>` : ''}
  </div>` : '';

  const rows = topics.length
    ? `<ol class="post-list" data-rows>${topics.map(x => topicRow({ topic: x, lang, now, unread: unread.has(Number(x.id)) })).join('')}</ol>`
    : `<div class="empty">
        <p class="empty-t">${esc(t(lang, 'bbs.empty'))}</p>
        <p class="muted">${esc(t(lang, 'bbs.empty_hint'))}</p>
        <a class="btn btn-primary btn-sm" href="/new-topic">${esc(t(lang, 'bbs.new_topic'))}</a>
      </div>`;

  
  const more = o.moreUrl && page < pages;
  const attr = o.moreUrl
    ? ` data-more="${esc(o.moreUrl)}" data-kind="list" data-page="${page}" data-pages="${pages}"`
    : '';

  return head + toolbar({ lang, base: o.base || '/', sort: o.sort, count: o.count })
    + `<div class="feed"${attr}>`
    + rows
    + (more ? `<div class="feed-more feed-more-list"><span class="feed-more-js">
        <button type="button" class="btn btn-ghost btn-sm" data-more-btn>加载更多</button>
        <span class="feed-more-t" aria-live="polite"></span>
        <button type="button" class="btn btn-ghost btn-sm" data-retry hidden>加载失败，点这里重试</button>
      </span></div>` : '')
    + pager(page, pages, o.base || '/', lang, o.sort)
    + `</div>`;
}



function tsOf(s) {
  const t = Date.parse(String(s || '').replace(' ', 'T') + '+08:00');
  return Number.isNaN(t) ? 0 : Math.floor(t / 1000);
}

function homeTop(o) {
  if (!HOME_FEED) return '';
  const lang = o.lang || 'zh';
  const n = o.counts || {};
  const st = FEED.stats();
  const fmt = v => Number(v || 0).toLocaleString('en-US');
  const tenant = FEED.TENANT || '';
  const blogHistory = FEED.blogs(1);   

  
  const nums = `<div class="hero-nums">
    <span><b>${fmt(n.topics)}</b>${esc(t(lang, 'bbs.topics'))}</span>
    <span><b>${fmt(n.replies)}</b>${esc(t(lang, 'bbs.reply_word'))}</span>
    <span><b>${fmt(st.posts)}</b>篇文章</span>
    <span><b>${fmt(st.authors)}</b>位博客作者</span>
  </div>`;

  
  
  const loggedIn = !!(o && o.me);
  const goPath = loggedIn ? '/domains' : '/register';
  // 「开博客 / 开企业站」双栏切换（2026-12-07 茶客定制，2026-12-18 合入仓库）：
  // 只在 BBS_HERO_TABS=1 的站点开启；不配 = 原来的单表单，其它站渲染逐字节不变
  const heroTabsOn = String(process.env.BBS_HERO_TABS || '') === '1';
  let cta;
  if (heroTabsOn) {
    const corpOrigin = String(process.env.BBS_CORP_ORIGIN || '').trim()
      || ('https://company.' + tenant);
    const paneBlog = `<div class="hero-pane" data-k="blog" id="heroPaneBlog" role="tabpanel">
        <div class="t">${esc(HERO_CTA)}<em>免费</em></div>
        <p class="s">写完就是你的，地址也是你的。主题、分类、标签、归档都有。</p>
        <form class="hero-form" action="${esc(FEED.ORIGIN)}${goPath}" method="get">
          <input name="sub" type="text" placeholder="你的名字" aria-label="你的名字"
            minlength="5" maxlength="20" pattern="[a-z0-9][a-z0-9_-]{3,18}[a-z0-9]"
            title="5–20 个字符，只能用小写字母、数字、- 和 _"
            autocomplete="off" autocapitalize="none" spellcheck="false" required>
          <span class="sfx">.${esc(tenant)}</span>
          <button type="submit">开通</button>
        </form>
        <div class="hero-note">
          <span>${loggedIn ? '你已登录，填个名字就能开' : '先注册账号，再认领地址'} · 至少 5 个字符</span>
          <span>${st.authors ? `已有 ${st.authors} 位作者` : '刚开张'}</span>
        </div>
      </div>`;
    const paneCorp = `<div class="hero-pane" data-k="corp" id="heroPaneCorp" role="tabpanel" hidden>
        <div class="t">给茶企开一个官网<em>免费</em></div>
        <p class="s">产品、案例、招聘、四张表单进同一个收件箱。五套版式随时换。</p>
        <form class="hero-form" action="${esc(FEED.ORIGIN)}${goPath}" method="get">
          <input name="sub" type="text" placeholder="你的店名" aria-label="你的店名"
            minlength="3" maxlength="20" pattern="[a-z0-9][a-z0-9_-]{1,18}[a-z0-9]"
            title="3–20 个字符，只能用小写字母、数字、- 和 _"
            autocomplete="off" autocapitalize="none" spellcheck="false" required>
          <span class="sfx">.${esc(tenant)}</span>
          <input type="hidden" name="preset" value="corp">
          <button type="submit">开通</button>
        </form>
        <div class="hero-note">
          <span>${loggedIn ? '你已登录，填个名字就能开' : '先注册账号，再认领地址'}</span>
          <span><a href="${esc(corpOrigin)}/">先看样板站 →</a></span>
        </div>
      </div>`;
    cta = `<div class="hero-cta" id="heroCta">
      <div class="hero-tabs" role="tablist" aria-label="开通类型">
        <button type="button" class="hero-tab on" data-k="blog" role="tab"
          aria-selected="true" aria-controls="heroPaneBlog">开博客</button>
        <button type="button" class="hero-tab" data-k="corp" role="tab"
          aria-selected="false" aria-controls="heroPaneCorp">开企业站</button>
      </div>
      ${paneBlog}
      ${paneCorp}
    </div>
    <noscript><style>.hero-pane[hidden]{display:block!important}
      .hero-tabs{display:none}.hero-pane+.hero-pane{margin-top:14px;
      padding-top:14px;border-top:1px solid var(--brand-line)}</style></noscript>
    <script>(function () {
      var box = document.getElementById('heroCta');
      if (!box) return;
      var tabs = [].slice.call(box.querySelectorAll('.hero-tab'));
      var panes = [].slice.call(box.querySelectorAll('.hero-pane'));
      function visible() {
        for (var i = 0; i < panes.length; i++) if (!panes[i].hidden) return panes[i];
        return null;
      }
      function show(k) {
        var from = visible(), to = null;
        panes.forEach(function (p) {
          var on = p.getAttribute('data-k') === k;
          p.hidden = !on;
          if (on) to = p;
        });
        tabs.forEach(function (b) {
          var on = b.getAttribute('data-k') === k;
          b.className = 'hero-tab' + (on ? ' on' : '');
          b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        // 切换时把已填的名字带过去，别让人重打一遍
        if (from && to && from !== to) {
          var a = from.querySelector('input[name=sub]');
          var b = to.querySelector('input[name=sub]');
          if (a && b && !b.value) b.value = a.value;
        }
      }
      tabs.forEach(function (b) {
        b.addEventListener('click', function () { show(b.getAttribute('data-k')); });
      });
    })();</script>`;
  } else {
    cta = `<div class="hero-cta">
      <div class="t">${esc(HERO_CTA)}<em>免费</em></div>
      <p class="s">写完就是你的，地址也是你的。主题、分类、标签、归档都有。</p>
      <form class="hero-form" action="${esc(FEED.ORIGIN)}${goPath}" method="get">
        <input name="sub" type="text" placeholder="你的名字" aria-label="你的名字"
          minlength="5" maxlength="20" pattern="[a-z0-9][a-z0-9_-]{3,18}[a-z0-9]"
          title="5–20 个字符，只能用小写字母、数字、- 和 _"
          autocomplete="off" autocapitalize="none" spellcheck="false" required>
        <span class="sfx">.${esc(tenant)}</span>
        <button type="submit">开通</button>
      </form>
      <div class="hero-note">
        <span>${loggedIn ? '你已登录，填个名字就能开' : '先注册账号，再认领地址'} · 至少 5 个字符</span>
        <span>${st.authors ? `已有 ${st.authors} 位作者` : '刚开张'}</span>
      </div>
    </div>`;
  }

  const hero = `<section class="hero">
    <div class="hero-l">
      <h1>${esc(HERO_TITLE)}</h1>
      <p>${esc(HERO_SUB)}</p>
      ${nums}
    </div>
    <div class="hero-r">${cta}</div>
  </section>`;

  const posts = FEED.posts(3);
  
  if (!posts.length) return hero;

  const cards = posts.map(p => `<article class="bcard">
    <div class="bcard-cover">${esc(p.blog || '博客')}</div>
    <div class="bcard-body">
      <div class="bcard-who">
        <span class="bcard-av">${esc((p.blog || '博').slice(0, 1))}</span>
        ${esc(p.blog || '')}<i>·</i>${esc(T.rel(tsOf(p.published_at)) || '')}
      </div>
      <h3><a href="${esc(p.href)}" target="_blank" rel="noopener">${esc(p.title)}</a></h3>
      ${p.excerpt ? `<p>${esc(p.excerpt)}</p>` : ''}
    </div>
  </article>`).join('');

  const strip = `<section class="blog-sec">
    ${secHead({
      title: '茶博客 · 最新',
      sub: st.authors ? `${st.authors} 位作者，各写各的` : '各写各的',
      moreHref: FEED.ORIGIN + '/',
      moreText: '全部博客 →',
      moreExt: true,
    })}
    <div class="blog-strip">${cards}</div>
  </section>`;

  
  void blogHistory;
  return hero + strip;
}

module.exports = {
  listBody, topicRow, toolbar, pager, secHead, PER_PAGE, SORTS, homeTop, HOME_FEED, tsOf,
};
