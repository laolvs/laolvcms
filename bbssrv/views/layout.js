'use strict';

const { t, tn } = require('../lib/i18n');
const { esc } = require('../lib/md');
const T = require('../lib/time');
const CH = require('../lib/chrome');
const S = require('../lib/shell');   
const SK = require('../lib/skins');  
const ICONS = require('../lib/icons');
const DB = require('../lib/db');

const FEED = require('../lib/blog-feed');
const STATS = require('../lib/stats-cache');

const MAIL = require('../lib/mail');


const SITE = String(process.env.BBS_SITE_NAME || '').trim() || '老吕论坛';


const NO_CHAN = String(process.env.BBS_NO_CHAN || '') === '1';


const MARK = String(process.env.BBS_MARK || '').trim() || '/mark-white.svg';
const ICONS_ENV = String(process.env.BBS_ICONS || '').trim();

const THEME_COLOR = String(process.env.BBS_THEME_COLOR || '').trim();
const HEAD_ICONS_RAW = ICONS_ENV
  ? ICONS_ENV.split(',').map(s => s.trim()).filter(Boolean)
    .map(h => '<link rel="' + (/touch/.test(h) ? 'apple-touch-icon' : 'icon') + '" href="' + h + '"'
      + (/\.svg(\?|$)/.test(h) ? ' type="image/svg+xml"' : '') + '>').join('\n')
  : ICONS.HEAD_LINKS;

const HEAD_ICONS = /^#[0-9a-f]{3,8}$/i.test(THEME_COLOR)
  ? HEAD_ICONS_RAW.replace(/\s*<meta name="theme-color" content="[^"]*">/, '')
    + '\n<meta name="theme-color" content="' + THEME_COLOR + '">'
  : HEAD_ICONS_RAW;

const LOCAL_PAGES = String(process.env.BBS_LOCAL_PAGES || '') === '1';
const BACK_TO = String(process.env.BBS_BACK_ORIGIN || '').trim();
const BACK_LABEL = String(process.env.BBS_BACK_LABEL || '').trim() || '回主站';

const LANG_SWITCH = String(process.env.BBS_LANG_SWITCH || '1') !== '0';

const WAP_GRID = String(process.env.WAP_GRID || '') === '1';
const ORIGIN = (process.env.PUBLIC_ORIGIN || 'http://127.0.0.1:3400').replace(/\/$/, '');
const BLOG = (process.env.BLOG_ORIGIN || 'https://laolv.org').replace(/\/$/, '');
const pre = lang => (lang === 'en' ? '/en' : '');


const STAT_ORIGIN = (process.env.STAT_ORIGIN || 'https://stat.laolv.org').replace(/\/+$/, '');
const STAT_SITE = String(process.env.STAT_SITE_ID || '').trim();
const STAT_OFF = String(process.env.STAT_ENABLED || '1') === '0';

function statScript() {
  
  if (STAT_OFF || !/^[a-z0-9]{4,32}$/i.test(STAT_SITE)) return '';
  return `<script async src="${STAT_ORIGIN}/s.js" data-site="${STAT_SITE}"></script>`;
}

const ICON = {
  search: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="11" cy="11" r="6.6"/><path d="M19.8 19.8 15.6 15.6"/></svg>',
  chat: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20.4 12.4a7.4 7.4 0 0 1-10.7 6.6L4.2 20.3l1.3-5.4A7.4 7.4 0 1 1 20.4 12.4z"/></svg>',
  eye: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.4 12S6 5.8 12 5.8 21.6 12 21.6 12 18 18.2 12 18.2 2.4 12 2.4 12z"/><circle cx="12" cy="12" r="2.7"/></svg>',
  menu: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  
  bell: '<svg viewBox="0 0 20 20" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 13.5V9.167a5 5 0 1 0-10 0V13.5L3.667 15h12.666L15 13.5z"/><path d="M8.167 17a2 2 0 0 0 3.666 0"/></svg>',
  mail: '<svg viewBox="0 0 20 20" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="4.5" width="15" height="11" rx="1.667"/><path d="m3 5.417 7 5.083 7-5.083"/></svg>',
  user: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="8.4" r="3.6"/><path d="M4.8 20.4a7.2 7.2 0 0 1 14.4 0"/></svg>',
};

function avatar(name, size, tone) {
  const n = String(name || '?');
  let h = 0;
  for (const c of n) h = (h * 31 + c.codePointAt(0)) % 360;
  const ch = n.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '').slice(0, 1).toUpperCase() || '?';
  const s = size || 40;
  const sat = tone === 'muted' ? 16 : 34;
  const satFg = tone === 'muted' ? 18 : 48;
  const lightFg = tone === 'muted' ? 40 : 28;
  return `<span class="av" style="width:${s}px;height:${s}px;`
    + `background:hsl(${h},${sat}%,93%);color:hsl(${h},${satFg}%,${lightFg}%);`
    + `font-size:${Math.round(s * 0.44)}px">${esc(ch)}</span>`;
}


function sidebarRight(me, lang, backAbs, mailOn) {
  const now = Math.floor(Date.now() / 1000);
  const bk = encodeURIComponent(backAbs || ORIGIN + '/');
  const sql = DB.db;
  const t8 = Math.floor(Date.now() / 1000) + 8 * 3600;
  const dayStart = t8 - (t8 % 86400) - 8 * 3600;

  const st = STATS.counts(sql, dayStart);
  const hot = sql.prepare(`SELECT id,title,replies FROM topics
    WHERE deleted_at=0 AND approved=1 ORDER BY replies DESC, views DESC, last_at DESC LIMIT 10`).all();

  const isAdmin = !!(me && me.role === 'admin');
  
  const mailOnEntry = !!mailOn;

  const who = me
    ? `<div class="uc-card-top">
      ${avatar(me.nickname || me.username, 52)}
      <div class="uc-card-id">
        <strong>${esc(me.nickname || me.username)}</strong>
        <span>${esc(t(lang, 'bbs.logged_in'))}${isAdmin ? ' · ' + esc(t(lang, 'bbs.admin')) : ''}</span>
      </div>
    </div>
    <a class="btn-new" href="${pre0(lang)}/new-topic">＋ ${esc(t(lang, 'bbs.post_topic'))}</a>
    <div class="user-acts">
      <a href="${pre0(lang)}/user/${encodeURIComponent(me.username)}">${esc(t(lang, 'bbs.my_page'))}</a>
      <a href="${pre0(lang)}/account/favorites">${esc(t(lang, 'bbs.my_favs'))}</a>
      ${mailOnEntry ? `<a href="${pre0(lang)}/account/notify">邮件通知</a>` : ''}
      <a href="${BLOG}/account">${esc(t(lang, 'bbs.account'))}</a>
      ${isAdmin ? `<a class="ua-strong" href="${BLOG}/admin/bbs">${esc(t(lang, 'bbs.backend'))}</a>` : ''}
    </div>
    <a class="follow-link" href="${pre0(lang)}/account/favorites"><span>${esc(t(lang, 'bbs.following'))}</span><b aria-hidden="true">→</b></a>`
    : `<div class="uc-card-top">
      <span class="av av-guest" aria-hidden="true">访</span>
      <div class="uc-card-id">
        <strong>${esc(t(lang, 'bbs.guest'))}</strong>
        <span>${esc(t(lang, 'bbs.guest_sub'))}</span>
      </div>
    </div>
    <a class="btn-new" href="/login?back=${encodeURIComponent(ORIGIN + pre0(lang) + '/new-topic')}">＋ ${esc(t(lang, 'bbs.new_after_login'))}</a>
    <div class="user-acts">
      <a class="ua-strong" href="/login?back=${bk}">${esc(t(lang, 'bbs.login'))}</a>
      <a href="/register?back=${bk}">${esc(t(lang, 'bbs.register'))}</a>
      <a href="${BLOG}/account">${esc(t(lang, 'bbs.account'))}</a>
    </div>
    <a class="follow-link" href="${BLOG}/account"><span>${esc(t(lang, 'bbs.following'))}</span><b aria-hidden="true">→</b></a>`;

  
  const recentBlogs = (function () {
    if (String(process.env.BBS_HOME_FEED || '') !== '1') return '';
    let rows = [];
    try { rows = FEED.blogs(5); } catch (e) { return ''; }
    if (!rows.length) return '';
    const tsOf = (x) => {
      const t = Date.parse(String(x || '').replace(' ', 'T') + '+08:00');
      return Number.isNaN(t) ? 0 : Math.floor(t / 1000);
    };
    return `<section class="side-card blogs-card">
    <h2 class="side-card-t">最近更新的博客</h2>
    ${rows.map(b => `<a class="blog-row" href="${esc(b.href)}" target="_blank" rel="noopener">
      <span class="blog-av">${esc(String(b.name || '博').slice(0, 1))}</span>
      <span class="blog-nm">${esc(b.name)}</span>
      <em>${b.n} 篇 · ${esc(T.rel(tsOf(b.last_at)) || '')}</em>
    </a>`).join('')}
  </section>`;
  })();

  return `<section class="side-card user-card">${who}</section>${recentBlogs}

  <section class="side-card stats-card">
    <h2 class="side-card-t">${esc(t(lang, 'bbs.community_stats'))}</h2>
    <div class="stats-grid">
      <div><strong>${st.topics}</strong><span>${esc(t(lang, 'bbs.topics'))}</span></div>
      <div><strong>${st.posts.toLocaleString('en-US')}</strong><span>${esc(t(lang, 'bbs.reply_word'))}</span></div>
      <div><strong>${st.people}</strong><span>${esc(t(lang, 'bbs.members'))}</span></div>
      <div><strong>${st.today}</strong><span>${esc(t(lang, 'bbs.today'))}</span></div>
    </div>
  </section>

  ${hot.length ? `<section class="side-card hot-card">
    <h2 class="side-card-t">${esc(t(lang, 'bbs.hot_topics'))}</h2>
    <ol class="hot-list">${hot.map((h, i) => `<li>
      <span>${i + 1}</span><a href="/topic/${h.id}">${esc(h.title)}</a><em>${h.replies}</em>
    </li>`).join('')}</ol>
  </section>` : ''}

  <section class="side-card links-card">
    <a href="/rules">${esc(t(lang, 'bbs.rules'))}</a>
    <a href="/tags">${esc(t(lang, 'bbs.tags'))}</a>
    <a href="/search">${esc(t(lang, 'bbs.search'))}</a>
    <a href="/rss">${esc(t(lang, 'bbs.rss'))}</a>
    <a href="${LOCAL_PAGES ? '/about' : 'https://laolv.org/about.html'}">${esc(t(lang, 'bbs.about'))}</a>
  </section>`;
}

function pre0(lang) { return lang === 'zh' ? '' : '/' + lang; }

function sidebarLeft(activeCat, activeNav, lang, homeHref) {
  const sql = DB.db;
  const cats = sql.prepare('SELECT * FROM categories ORDER BY sort').all();
  const tags = sql.prepare('SELECT * FROM tags WHERE count > 0 ORDER BY count DESC, id LIMIT 8').all();
  const star = sql.prepare(`SELECT user_name, COUNT(*) n FROM posts
    WHERE floor=1 AND deleted_at=0 AND user_name<>'' GROUP BY user_name ORDER BY n DESC LIMIT 1`).get();

  
  const homeUrl = homeHref || (pre0(lang) + '/');
  const homeOn = !activeCat;
  return `<aside class="sidebar-left">
  <section class="side-card cat-card">
    <a class="cat-home${homeOn ? ' on' : ''}" href="${esc(homeUrl)}"${homeOn ? ' aria-current="page"' : ''}>
      <i class="cat-dot c0" aria-hidden="true"></i><span>${esc(t(lang, 'bbs.home_community'))}</span>
    </a>
    <div class="cat-div"></div>
    ${cats.map((c, i) => `<a class="cat-row${activeCat === c.slug ? ' on' : ''}" href="/category/${esc(c.slug)}"${activeCat === c.slug ? ' aria-current="page"' : ''}>
      <i class="cat-dot c${(i + 1) % 6}" aria-hidden="true"></i><span>${esc(c.name)}</span><em>${c.topic_count}</em>
    </a>`).join('')}
  </section>

  ${/* 标签总览页上左栏再放一遍标签卡，就是同一份东西在屏幕上出现两次 */
    tags.length && activeNav !== 'tags' ? `<section class="side-card">
    <h2 class="side-card-t">${esc(t(lang, 'bbs.tags'))}</h2>
    <div class="tags-cloud">${tags.map(tg => `<a class="tag-chip" href="/tag/${esc(tg.slug)}">${esc(tg.name)}</a>`).join('')}</div>
  </section>` : ''}

  <section class="side-card">
    <h2 class="side-card-t">${esc(t(lang, 'bbs.notice'))}</h2>
    <a class="side-link" href="/rules"><span>${esc(t(lang, 'bbs.notice_rules'))}</span><b aria-hidden="true">→</b></a>
    <a class="side-link" href="${pre0(lang)}/?sort=featured"><span>${esc(t(lang, 'bbs.notice_featured'))}</span><b aria-hidden="true">→</b></a>
  </section>

  ${star ? `<section class="side-card">
    <h2 class="side-card-t"><span class="star-i" aria-hidden="true">★</span>${esc(t(lang, 'bbs.star_topic'))}</h2>
    <a class="star-row" href="/user/${encodeURIComponent(star.user_name)}">
      ${avatar(star.user_name, 30)}
      <span class="star-copy"><strong>${esc(star.user_name)}</strong><em>${esc(tn(lang, 'bbs.star', star.n))}</em></span>
    </a>
  </section>` : ''}
</aside>`;
}


function homeRail(activeCat, lang) {
  const cats = DB.db.prepare('SELECT * FROM categories ORDER BY sort').all();
  const tags = DB.db.prepare('SELECT * FROM tags WHERE count > 0 ORDER BY count DESC, id LIMIT 8').all();
  const homeOn = !activeCat;
  return `<section class="side-card cat-card home-cat">
    <h2 class="side-card-t">${esc(t(lang, 'bbs.boards'))}</h2>
    <a class="cat-home${homeOn ? ' on' : ''}" href="${pre0(lang)}/"${homeOn ? ' aria-current="page"' : ''}>
      <i class="cat-dot c0" aria-hidden="true"></i><span>${esc(t(lang, 'bbs.home_community'))}</span>
    </a>
    ${cats.map((c, i) => `<a class="cat-row${activeCat === c.slug ? ' on' : ''}" href="/category/${esc(c.slug)}">
      <i class="cat-dot c${(i + 1) % 6}" aria-hidden="true"></i><span>${esc(c.name)}</span><em>${c.topic_count}</em>
    </a>`).join('')}
  </section>
  ${tags.length ? `<section class="side-card">
    <h2 class="side-card-t">${esc(t(lang, 'bbs.tags'))}</h2>
    <div class="tags-cloud">${tags.map(tg => `<a class="tag-chip" href="/tag/${esc(tg.slug)}">${esc(tg.name)}</a>`).join('')}</div>
  </section>` : ''}`;
}

function page(o) {
  const lang = o.lang || 'zh';
  const me = o.me || null;
  const q = o.q || '';
  const path = o.path || '/';
  
  const CHAN = o.chan === undefined ? 'bbs' : o.chan;
  const backAbs = encodeURIComponent(ORIGIN + path);
  const title = o.title ? `${o.title} · ${SITE}` : `${SITE} · ${t(lang, 'bbs.tagline')}`;
  const canonical = ORIGIN + (o.canonical || '/');
  const year = new Date().getFullYear();
  const unread = Number(o.unread || 0);
  const pmUnread = Number(o.pmUnread || 0);

  return `<!doctype html>
<html lang="${lang === 'zh' ? 'zh-CN' : 'en'}">
<head>
${S.head({
  title,
  desc: o.desc || '',
  canonical,
  noindex: !!o.noindex,
  icons: HEAD_ICONS,
  rss: { href: '/rss', title: SITE },
  css: { full: '<style>%%INLINE_CSS%%</style>' },
})}
</head>
<body>
${S.header({
    skin: { ...SK.skinOf('bbs'), name: SITE, home: '/', mark: MARK },
    current: CHAN,
    noChan: NO_CHAN,
    lang,
    search: { action: pre(lang) + '/search', value: q, placeholder: t(lang, 'bbs.search_ph') },
    slots: {
      right: (NO_CHAN && BACK_TO
        ? `<a class="sh-admin" href="${esc(BACK_TO)}" title="${esc(BACK_LABEL)}">${esc(BACK_LABEL)}</a>`
        : '')
        + (LANG_SWITCH
          ? `<a class="sh-admin" href="${lang === 'zh' ? '/en' : '/'}" title="切换语言">${lang === 'zh' ? 'EN' : '中文'}</a>`
          : '')
        + (me ? `<a class="sh-lang" style="text-decoration:none" href="/account/notifications" title="${esc(t(lang, 'bbs.notif'))}" aria-label="${esc(t(lang, 'bbs.notif'))}">
             <span style="position:relative;display:flex;width:34px;height:34px;align-items:center;justify-content:center">${ICON.bell}${unread ? `<i class="bell-n">${unread > 99 ? '99+' : unread}</i>` : ''}</span></a>` : '')
        + (me ? `<a class="sh-lang" style="text-decoration:none" href="${pre(lang)}/messages" title="${esc(t(lang, 'bbs.pm'))}" aria-label="${esc(t(lang, 'bbs.pm'))}">
             <span style="position:relative;display:flex;width:34px;height:34px;align-items:center;justify-content:center">${ICON.mail}${pmUnread ? `<i class="bell-n">${pmUnread > 99 ? '99+' : pmUnread}</i>` : ''}</span></a>` : ''),
    },
    acts: me
      ? `<a class="sh-me" href="${BLOG}/user">${avatar(me.username, 26)}<span class="sh-me-nm">${esc(me.nickname || me.username)}</span></a>`
      : `<a class="sh-login" href="/login?back=${backAbs}">${esc(t(lang, 'bbs.login'))}</a>
         <a class="sh-login sh-login--ghost" href="/register?back=${backAbs}">${esc(t(lang, 'bbs.register'))}</a>`,
    wap: {
      current: CHAN,
      lang,
      channels: !NO_CHAN,
      grid: WAP_GRID,
      search: { action: pre(lang) + '/search', placeholder: t(lang, 'bbs.search_ph'), value: q },
      items: [
        { href: pre(lang) + '/', label: t(lang, 'bbs.home'), icon: 'home' },
        { href: pre(lang) + '/tags', label: t(lang, 'bbs.tags'), icon: 'tag' },
        { href: pre(lang) + '/new-topic', label: t(lang, 'bbs.new_topic'), icon: 'plus' },
        { href: pre(lang) + '/rules', label: t(lang, 'bbs.rules'), icon: 'board' },
        ...(WAP_GRID
          ? [
            { href: pre(lang) + '/?sort=featured', label: t(lang, 'bbs.featured'), icon: 'list' },
            { href: pre(lang) + '/search', label: t(lang, 'bbs.search'), icon: 'search' },
          ]
          : []),
      ],
      auth: WAP_GRID
        ? (me
          ? `<a class="primary" href="${pre(lang)}/user/${encodeURIComponent(me.username)}">${esc(t(lang, 'bbs.my_page'))}</a>`
            + `<a href="${BLOG}/account">${esc(t(lang, 'bbs.account'))}</a>`
          : `<a class="primary" href="/login?back=${backAbs}">${esc(t(lang, 'bbs.login'))}</a>`
            + `<a href="/register?back=${backAbs}">${esc(t(lang, 'bbs.register'))}</a>`)
        : '',
      tip: WAP_GRID
        ? esc(me
          ? (me.nickname || me.username) + ' · ' + t(lang, 'bbs.logged_in')
          : t(lang, 'bbs.guest_sub'))
        : '',
    },
  })}

${/* ★ 首页两栏（2026-12-04 P0-3）：文案 §3.1 那张图里首页没有左边栏 ——
     版块与标签搬进右栏。为什么不留左栏：首页主栏要放 hero（820+392 两栏）
     加博客三卡，左栏再吃掉 208px，hero 的右栏就只剩 300 不到了，
     「你的名字 .chake.org 开通」三段会折行，判据直接不过。
     ★ 只在 o.home 时这样排；其余页面（分类/标签/帖子/搜索）仍是三栏，
       一个字节都不变。 */''}
<div class="layout${o.home ? ' layout--home' : ''}">
  ${o.home ? '' : sidebarLeft(o.activeCat, o.activeNav, lang, o.homeHref)}
  <main class="col-main" id="main">
    ${o.main}
  </main>
  <aside class="sidebar-right">
    ${o.home ? homeRail(o.activeCat, lang) : ''}
    ${sidebarRight(me, lang, ORIGIN + path, MAIL.enabled())}
  </aside>
</div>

${S.footer({
    skin: { ...SK.skinOf('bbs'), name: SITE, footLinks: [{ href: '/rules', label: t(lang, 'bbs.rules') }] },
    current: CHAN,
    nav: LOCAL_PAGES
      ? [
        { href: '/about', label: t(lang, 'bbs.about') },
        { href: '/rss', label: t(lang, 'bbs.rss') },
        { href: '/privacy-policy', label: t(lang, 'bbs.privacy') },
      ]
      : [
        { href: 'https://laolv.org/about.html', label: t(lang, 'bbs.about') },
        { href: '/rss', label: t(lang, 'bbs.rss') },
        { href: 'https://laolv.org/privacy-policy.html', label: t(lang, 'bbs.privacy') },
      ],
    about: { href: LOCAL_PAGES ? '/' : 'https://laolv.org/' },
    rights: t(lang, 'bbs.rights'),
    ariaLabel: t(lang, 'bbs.about'),
    year,
  })}
<script>%%INLINE_JS%%</script>
${o.scripts || ''}
${statScript()}
</body>
</html>`;
}

module.exports = { page, avatar, ICON, SITE, ORIGIN, statScript, clearStats: STATS.clear };
