'use strict';

const D = require('./db');
const CSS = require('./theme-css');
const { t, langName, htmlLang, isRtl } = require('./i18n');
const R = require('./route');
const { esc } = require('./md');
const CH = require('./chrome');   
const S = require('./shell');     
const ICONS = require('./icons'); 


const WAP_GRID = String(process.env.WAP_GRID || '') === '1';

const ICON = {
  search: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="9" cy="9" r="5.6"/><path d="M13.2 13.2 17 17"/></svg>`,
  globe: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="10" cy="10" r="6.9"/><path d="M3.1 10h13.8"/><path d="M10 3.1c1.9 2 2.9 4.4 2.9 6.9s-1 4.9-2.9 6.9c-1.9-2-2.9-4.4-2.9-6.9S8.1 5.1 10 3.1Z"/></svg>`,
  user: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="10" cy="7" r="3.2"/><path d="M3.6 16.4c.9-3 3.4-4.6 6.4-4.6s5.5 1.6 6.4 4.6"/></svg>`,
  empty: `<svg viewBox="0 0 48 48" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><rect x="9" y="12" width="30" height="24" rx="3"/><path d="M9 19h30M16 26h10M16 31h6"/></svg>`,
  rss: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="5.5" cy="14.5" r="1.6" fill="currentColor" stroke="none"/><path d="M3.5 9.5a7 7 0 0 1 7 7M3.5 5a11.5 11.5 0 0 1 11.5 11.5"/></svg>`,
  home: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3.4 8.5 10 3.2l6.6 5.3V16a1 1 0 0 1-1 1h-3.4v-4.5H7.8V17H4.4a1 1 0 0 1-1-1V8.5Z"/></svg>`,
  folder: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.9 6.3a1.4 1.4 0 0 1 1.4-1.4h2.9l1.4 1.8h6.1a1.4 1.4 0 0 1 1.4 1.4v6.5a1.4 1.4 0 0 1-1.4 1.4H4.3a1.4 1.4 0 0 1-1.4-1.4V6.3Z"/></svg>`,
  tag: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9.6 3.3H16a.8.8 0 0 1 .8.8v6.4L9.7 17.6 2.9 10.8 9.6 3.3Z"/><circle cx="13" cy="7" r="1.1"/></svg>`,
  archive: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.2" width="14" height="3.3" rx="1"/><path d="M4.3 7.5V16a.8.8 0 0 0 .8.8h9.8a.8.8 0 0 0 .8-.8V7.5"/><path d="M8.1 10.7h3.8"/></svg>`,
  channel: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.8" y="2.8" width="6.2" height="6.2" rx="1.4"/><rect x="11" y="2.8" width="6.2" height="6.2" rx="1.4"/><rect x="2.8" y="11" width="6.2" height="6.2" rx="1.4"/><rect x="11" y="11" width="6.2" height="6.2" rx="1.4"/></svg>`,
  mail: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.6" y="4.4" width="14.8" height="11.2" rx="1.6"/><path d="m2.9 5.4 7.1 5.2 7.1-5.2"/></svg>`,
  wechat: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.2 3.6c-3.4 0-6.1 2.1-6.1 4.7 0 1.5.9 2.8 2.2 3.7l-.5 2 2.3-1.2c.6.2 1.3.3 2.1.3 3.4 0 6.1-2.1 6.1-4.7S13.6 3.6 10.2 3.6Z"/><circle cx="8.1" cy="7.9" r=".85" fill="currentColor" stroke="none"/><circle cx="12.1" cy="7.9" r=".85" fill="currentColor" stroke="none"/></svg>`,
  weibo: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="8.9" cy="12.4" rx="6" ry="4.4"/><circle cx="8.3" cy="12.4" r="2"/><path d="M13.6 4.3a4.2 4.2 0 0 1 3.5 4.3"/><path d="M13.2 7.2a1.8 1.8 0 0 1 1.4 1.7"/></svg>`,
  github: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7.6 17.2v-2.1c-2.6.5-3.2-1.2-3.2-1.2-.2-.6-.6-.9-.6-.9-.5-.4 0-.4 0-.4.6 0 .9.6.9.6.5.9 1.4.7 1.8.5.1-.5.3-.8.5-1-1.9-.2-3.6-1-3.6-4.2 0-.9.3-1.7.8-2.3-.1-.2-.4-1.1.1-2.3 0 0 .6-.2 2 .8a6.8 6.8 0 0 1 3.6 0c1.4-1 2-.8 2-.8.5 1.2.2 2.1.1 2.3.5.6.8 1.4.8 2.3 0 3.2-1.7 4-3.6 4.2.3.3.6.8.6 1.6v2.4"/></svg>`,
  link: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8.4 11.6a3.2 3.2 0 0 0 4.6 0l2.2-2.2a3.2 3.2 0 0 0-4.6-4.6l-1.1 1.1"/><path d="M11.6 8.4a3.2 3.2 0 0 0-4.6 0l-2.2 2.2a3.2 3.2 0 0 0 4.6 4.6l1.1-1.1"/></svg>`,
  bilibili: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.6" y="6" width="14.8" height="10.4" rx="2.4"/><path d="m6.6 2.6 2.2 3.1M13.4 2.6l-2.2 3.1"/><path d="M7.6 10v2.2M12.4 10v2.2"/></svg>`,
};


function siteName(lang) {
  try {
    const B = require('./blog-host');
    const b = B.current();
    if (b && b.subdomain) return String(b.title || b.subdomain);
  } catch (e) {  }
  return D.optL('site.name', lang) || '老吕';
}

function siteSub(lang) {
  try {
    const B = require('./blog-host');
    const b = B.current();
    if (b && b.subdomain && b.desc) return String(b.desc);
  } catch (e) {  }
  return D.optL('site.subtitle', lang) || D.optL('site.description', lang) || '';
}


function myAct(ctx, lang) {
  const login = { href: '/login', label: t(lang, 'ui.login') };
  if (!ctx.loggedIn) return login;

  
  const home = { href: '/my', label: (ctx.me && ctx.me.nickname) || t(lang, 'ui.my') };

  let BH = null;
  try { BH = require('./blog-host'); } catch (e) { return home; }
  const base = String(BH.baseDomain() || '');
  if (!base) return home;                       

  let blog = null;
  try { blog = BH.blogOfUser(ctx.me && ctx.me.id); } catch (e) { blog = null; }
  if (blog && blog.subdomain) {
    return {
      href: 'https://' + blog.subdomain + '.' + base + '/admin',
      label: t(lang, 'ui.myblog'),
    };
  }
  return { href: '/domains', label: t(lang, 'ui.openblog') };
}

function header(ctx) {
  const { lang, active, q } = ctx;
  const langs = D.languages();
  const name = siteName(lang);

  const customLogo = D.opt('blog.logo', '');

  const langItems = langs.map(code => {
    const href = ctx.langHref ? ctx.langHref(code) : R.prefix(code) + '/';
    const on = code === lang;
    return `<a href="${esc(href)}" class="${on ? 'on' : ''}"${on ? ' aria-current="true"' : ''}>`
      + `<span>${esc(langName(code))}</span>`
      + (on ? `<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4.5 10.5 8 14l7.5-7.5"/></svg>` : '')
      + `</a>`;
  }).join('');

  const langBlock = langs.length > 1
    ? `<details class="sh-lang"><summary title="${esc(t(lang, 'ui.lang_cap'))}" aria-label="${esc(t(lang, 'ui.lang_cap'))}">${ICON.globe}</summary>
      <div class="sh-lang-menu">${langItems}</div></details>`
    : '';

  
  let siteNav = '';
  let navList = [];
  try {
    const raw = D.optL('site.nav', lang) || D.opt('site.nav', '');
    const arr = raw ? JSON.parse(raw) : null;
    if (Array.isArray(arr)) {
      navList = arr.filter(x => x && x.href && x.label).map(x => {
        const href = /^https?:|^\//.test(x.href) ? x.href : R.prefix(lang) + '/' + x.href;
        
        const cur = String(ctx.path || '').replace(/^\/(zh|tw|en|ja|ko|fr|es|ru|ar)(?=\/|$)/, '');
        const urlish = href.replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, '') || '/';
        const curNorm = cur.replace(/\/$/, '') || '/';
        const on = urlish === curNorm && !/^https?:/i.test(x.href);
        
        const ext = /^https?:/i.test(x.href);
        return { href, label: String(x.label), on, ext };
      });
      const items = navList.map(x => `<a class="sh-site-nav-i${x.on ? ' on' : ''}" href="${esc(x.href)}"`
        + (x.ext ? ' target="_blank" rel="noopener"' : '')
        + `${x.on ? ' aria-current="page"' : ''}>${esc(x.label)}</a>`).join('');
      if (items) siteNav = `<nav class="sh-site-nav" aria-label="${esc(siteName(lang))}">${items}</nav>`;
    }
  } catch (e) { siteNav = ''; navList = []; }

  
  const showChan = showChannels(ctx && ctx.pageType);

  
  function appearanceMenu() {
    
    const I = {
      auto: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
      dark: '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>',
      light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    };
    const CHECK = '<path d="M20 6 9 17l-5-5"/>';

    
    const svg14 = (inner, attrs) => `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24"`
      + ` fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`
      + ` aria-hidden="true"${attrs || ''}>${inner}</svg>`;

    
    const btnIcons = ['auto', 'dark', 'light']
      .map(k => svg14(I[k], ` data-lm-icon="${k}"`)).join('');

    
    const item = (val, icon, label) => `<button type="button" class="lm-app-i" role="menuitemradio"`
      + ` aria-checked="false" data-lm-val="${val}">`
      + svg14(I[icon])
      + `<span>${label}</span>`
      + svg14(CHECK, ' class="lm-app-check" stroke-width="2"')
      + '</button>';

    const tt = (k, fb) => { const v = t(lang, k); return (v && v !== k) ? v : fb; };

    return `<div class="lm-app">
      <button type="button" class="lm-app-btn" aria-haspopup="menu" aria-expanded="false" aria-label="${esc(tt('ui.appearance', '外观'))}" title="${esc(tt('ui.appearance', '外观'))}">${btnIcons}</button>
      <div class="lm-app-menu" role="menu">
        ${item('auto', 'auto', esc(tt('ui.theme_auto', '跟随系统')))}
        ${item('dark', 'dark', esc(tt('ui.theme_dark', '深色模式')))}
        ${item('light', 'light', esc(tt('ui.theme_light', '浅色模式')))}
      </div>
    </div>`;
  }

  
  const _lay = layoutOf(ctx);
  const appearance = _lay === 'liumo' ? appearanceMenu() : '';

  
  let brandHome = R.prefix(lang) + '/';
  {
    const siteHome = String(process.env.SITE_HOME || '').trim();
    let isTenant = false;
    try {
      const BH = require('./blog-host');
      const cur = BH.current();
      isTenant = !!(cur && String(cur.subdomain || ''));
    } catch (e) { isTenant = false; }
    if (siteHome && !isTenant) brandHome = siteHome;
  }

  
  const MY = myAct(ctx, lang);

  return S.header({
    skin: {
      name, home: brandHome,
      
      mark: D.opt('site.mark', '/mark-white.svg') || '/mark-white.svg',
      logo: customLogo || '',
    },
    current: currentChan(),
    lang,
    noChan: !showChan,
    search: { action: R.prefix(lang) + '/search', value: q || '', placeholder: t(lang, 'nav.search') },
    
    slots: { left: siteNav, right: appearance + langBlock },
    
    acts: `<a class="sh-login" href="${esc(MY.href)}">${esc(MY.label)}</a>`,
    wap: {
      current: currentChan(), lang,
      channels: showChan,      
      
      grid: WAP_GRID,
      search: {
        action: R.prefix(lang) + '/search',
        placeholder: t(lang, 'nav.search'),
        value: q || '',
      },
      items: [
        { href: R.prefix(lang) + '/', label: t(lang, 'nav.home'), icon: 'home' },
        
        ...navList
          .filter(x => {
            const p = x.href.replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, '') || '/';
            return p !== '/';
          })
          .map(x => ({ href: x.href, label: x.label, icon: 'book', ext: x.ext })),
        
        ...(() => {
          const dir = layoutOf(ctx);
          if (dir !== 'teadoc' && dir !== 'teabook') {
            
            const hasCat = navList.some(x => /\/category\/?$/.test(x.href));
            return [
              ...(hasCat ? [] : [{ href: R.prefix(lang) + '/category/', label: t(lang, 'nav.category'), icon: 'folder' }]),
            ];
          }
          const cats = (() => { try { return D.categories(lang).filter(c => Number(c.cnt) > 0); } catch (e) { return []; } })();
          if (cats.length < 2) {
            return [{ href: R.prefix(lang) + '/category/', label: t(lang, 'nav.category'), icon: 'folder' }];
          }
          return cats.map(c => ({
            href: R.metaUrl(lang, 'category', D.metaSlug(c, lang)),
            label: D.metaName(c, lang) + ' · ' + c.cnt,
            icon: 'book',
          }));
        })(),
        
        ...(navList.some(x => /\/tag\/?$/.test(x.href))
          ? []
          : [{ href: R.prefix(lang) + '/tag/', label: t(lang, 'nav.tags'), icon: 'tag' }]),
        
        ...(WAP_GRID
          ? [
            ...(navList.some(x => /\/archives\/?$/.test(x.href))
              ? []
              : [{ href: R.prefix(lang) + '/archives/', label: t(lang, 'nav.archive'), icon: 'list' }]),
            { href: R.prefix(lang) + '/search', label: t(lang, 'nav.search'), icon: 'search' },
          ]
          : []),
        
        ...(layoutOf(ctx) === 'teadoc' || WAP_GRID ? [{
          
          href: MY.href,
          label: MY.label,
          icon: 'user',
        }] : []),
      ],
      
      auth: WAP_GRID
        ? (ctx.loggedIn
          ? `<a class="primary" href="${esc(MY.href)}">${esc(MY.label)}</a>`
            + `<a href="${R.prefix(lang)}/">${esc(t(lang, 'nav.home'))}</a>`
          : `<a class="primary" href="/login">${esc(t(lang, 'ui.login'))}</a>`
            + `<a href="/register">${esc(t(lang, 'ui.register') || '注册')}</a>`)
        : '',
      tip: WAP_GRID ? esc(siteName(lang)) : '',
    },
  });
}



function siteIcons() {
  const fav = String(D.opt('site.favicon', '') || '').trim();
  const touch = String(D.opt('site.touch_icon', '') || '').trim();
  const color = String(D.opt('site.theme_color', '') || '').trim();
  if (!fav && !touch && !color) return ICONS.HEAD_LINKS;

  const v = '?v=' + String(D.opt('site.favicon_v', '') || '1').trim();
  const lines = [];
  if (fav) {
    lines.push('<link rel="icon" href="' + fav + v + '" type="image/svg+xml">');
  } else {
    lines.push('<link rel="icon" href="/favicon.ico?v=' + (ICONS.V || '1') + '" sizes="48x48">');
    lines.push('<link rel="icon" href="/favicon.svg?v=' + (ICONS.V || '1') + '" type="image/svg+xml">');
  }
  lines.push('<link rel="apple-touch-icon" href="' + (touch || '/apple-touch-icon.png') + v + '">');
  if (color) lines.push('<meta name="theme-color" content="' + color + '">');
  return lines.join('\n');
}

function sidebarBlocks(pageType) {
  
  
  const isDocLayout = String(D.opt('blog.layout', '') || '') === 'teadoc';
  if (isDocLayout) {
    if (pageType === 'post') return ['docs'];
    
    if (pageType === 'tag' || pageType === 'category' || pageType === 'meta_list') return ['docs'];
    
    if (pageType === 'archives' || pageType === 'search') return ['docs', 'search', 'cats', 'latest', 'tags'];
  }

  const raw = D.opt('theme.sidebar', '');
  let cfg = null;
  try { cfg = raw ? JSON.parse(raw) : null; } catch (e) { cfg = null; }
  if (cfg && cfg[pageType]) {
    const c = cfg[pageType];
    if (String(c.show) === '0') return [];
    if (Array.isArray(c.blocks)) return c.blocks;
  }
  return ['search', 'cats', 'latest', 'tags'];
}


function bloggerOf(lang) {
  let cur = null;
  try { cur = require('./blog-host').current(); } catch (e) { cur = null; }
  const pick = (v) => String(v == null ? '' : v).trim();
  return {
    nick: pick(cur && cur.nick) || D.optL('blogger.nick', lang) || siteName(lang),
    bio: pick(cur && cur.desc) || D.optL('blogger.bio', lang) || siteSub(lang),
    role: pick(cur && cur.role) || D.optL('blogger.role', lang) || '',
    avatar: pick(cur && cur.avatar) || D.opt('blogger.avatar', '') || '/icon-blue.svg',
    
    initial: (pick(cur && cur.nick) || D.optL('blogger.nick', lang) || siteName(lang)).slice(0, 1).toUpperCase(),
  };
}

const BLOCK = {
  blogger(lang) {
    const B = bloggerOf(lang);
    const nick = B.nick;
    const bio = B.bio;
    const role = B.role;
    const av = B.avatar;
    const cover = D.opt('blogger.cover', '');
    const qr = D.opt('blogger.qr', '');


    const N = D.navCounts();
    const C = { posts: N.posts };
    const nCat = N.cats;
    const nTag = N.tags;
    const stat = [
      [C.posts, t(lang, 'ui.posts_unit')],
      [nCat, t(lang, 'nav.cats')],
      [nTag, t(lang, 'nav.tags')],
    ].map(([n, k]) => `<div class="au-stat"><b>${n}</b><span>${esc(k)}</span></div>`).join('');

    const SOCIAL = [
      ['mail', D.opt('blogger.email', ''), v => 'mailto:' + v, t(lang, 'soc.email')],
      ['wechat', D.opt('blogger.wechat', ''), v => v, t(lang, 'soc.wechat')],
      ['weibo', D.opt('blogger.weibo', ''), v => v, t(lang, 'soc.weibo')],
      ['github', D.opt('blogger.github', ''), v => v, 'GitHub'],
      ['bilibili', D.opt('blogger.bilibili', ''), v => v, t(lang, 'soc.bilibili')],
    ].filter(x => x[1]).map(([ico, v, href, label]) => {
      const u = href(v);
      const ext = /^https?:/i.test(u) ? ' target="_blank" rel="noopener"' : '';
      return `<a class="au-soc" href="${esc(u)}" title="${esc(label)}" aria-label="${esc(label)}"${ext}>${ICON[ico] || ICON.link}</a>`;
    });
    SOCIAL.push(`<a class="au-soc" href="${esc(R.prefix(lang) + '/feed')}" title="RSS" aria-label="RSS">${ICON.rss}</a>`);

    const about = D.open().prepare(
      `SELECT slug FROM contents WHERE type='page' AND ${D.PUB()} AND slug='about' LIMIT 1`
    ).get();
    const aboutLink = about
      ? `<a class="au-more" href="${esc(R.prefix(lang) + '/about.html')}">${esc(t(lang, 'ui.about') || '关于')} <span aria-hidden="true">→</span></a>`
      : '';

    const coverStyle = cover
      ? ` style="background-image:url('${esc(cover)}')"`
      : '';
    const coverCls = cover ? 'au-cover au-cover-img' : 'au-cover';

    return `<section class="side-sec au-card">
  <div class="${coverCls}"${coverStyle} aria-hidden="true"></div>
  <div class="au-body">
    <img class="au-av" src="${esc(av)}" alt="${esc(nick)}" width="64" height="64" decoding="async">
    <div class="au-name">${esc(nick)}</div>
    ${role ? `<div class="au-role">${esc(role)}</div>` : ''}
    ${bio ? `<p class="au-bio">${esc(bio)}</p>` : ''}
    <div class="au-stats">${stat}</div>
    <div class="au-socs">${SOCIAL.join('')}</div>
    ${qr ? `<div class="au-qr"><img src="${esc(qr)}" alt="${esc(nick)}" width="96" height="96" loading="lazy" decoding="async"><span>${esc(t(lang, 'ui.scan_follow') || '扫码关注')}</span></div>` : ''}
    ${aboutLink}
  </div>
</section>`;
  },

  search(lang) {
    return `<section class="side-sec"><h4 class="side-sec-t">${esc(t(lang, 'sb.search'))}</h4>
<form class="side-search" action="${esc(R.prefix(lang) + '/search')}" method="get">
  <input name="q" type="search" placeholder="${esc(t(lang, 'nav.search'))}" aria-label="${esc(t(lang, 'nav.search'))}">
</form></section>`;
  },

  cats(lang, ctx) {
    const cs = D.categories(lang).filter(c => c.cnt > 0);
    if (!cs.length) return '';
    const cur = new Set(ctx && ctx.curCatIds ? ctx.curCatIds : []);
    if (ctx && ctx.curMeta && ctx.curMeta.type === 'category') cur.add(ctx.curMeta.id);
    return `<section class="side-sec"><h4 class="side-sec-t">${esc(t(lang, 'sb.cats'))}</h4><ul class="side-list">`
      + cs.map(c => {
        const on = cur.has(c.id);
        return `<li><a class="side-cat${on ? ' on' : ''}" href="${esc(R.metaUrl(lang, 'category', c.urlSlug))}"`
          + (on ? ' aria-current="true"' : '') + `>`
          + `<span>${esc(c.name)}</span><span class="n">${c.cnt}</span></a></li>`;
      }).join('')
      + '</ul></section>';
  },

  latest(lang) {
    const n = D.num('theme.options.latest_n', 8) || 8;
    const rows = D.latest(lang, n);
    if (!rows.length) return '';
    return `<section class="side-sec"><h4 class="side-sec-t">${esc(t(lang, 'sb.latest'))}</h4><ul class="side-list">`
      + rows.map(r => `<li><a href="${esc(R.postUrl(lang, r.slug))}"><span>${esc(r.title)}</span></a></li>`).join('')
      + '</ul></section>';
  },

  tags(lang) {
    const ts = D.tags(lang, 40);
    if (!ts.length) return '';
    const max = Math.max(...ts.map(x => x.cnt));
    return `<section class="side-sec"><h4 class="side-sec-t">${esc(t(lang, 'sb.tags'))}</h4><div class="tags">`
      + ts.map(x => {
        const lv = max <= 1 ? 2 : Math.min(5, Math.max(2, Math.ceil(x.cnt / max * 5)));
        return `<a class="tag n${lv}" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">${esc(x.name)}</a>`;
      }).join('')
      + '</div></section>';
  },

  archives(lang) {
    const ms = D.archiveMonths();
    if (!ms.length) return '';
    const byYear = new Map();
    for (const r of ms) {
      if (!byYear.has(r.y)) byYear.set(r.y, 0);
      byYear.set(r.y, r.n + byYear.get(r.y));
    }
    const years = [...byYear.entries()].slice(0, 6);
    return `<section class="side-sec"><h4 class="side-sec-t">${esc(t(lang, 'tt.arch'))}</h4><ul class="side-list">`
      + years.map(([y, n]) => `<li><a href="${esc(R.prefix(lang) + '/archives/' + y + '/')}">`
        + `<span>${y}</span><span class="n">${n}</span></a></li>`).join('')
      + '</ul></section>';
  },

  
  docs(lang, ctx) {
    const cats = D.categories(lang).filter(c => c.cnt > 0);
    if (!cats.length) return '';
    const cur = ctx && ctx.item ? Number(ctx.item.id) || 0 : 0;
    const N = D.num('theme.options.docs_nav_n', 60) || 60;

    
    const ICO = {
      bookopen: '<svg class="ln-ico ln-bookopen" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path></svg>',
      book: '<svg class="ln-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path></svg>',
      doc: '<svg class="ln-ico ln-doc" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><path d="M14 2v4a2 2 0 0 0 2 2h4"></path><path d="M16 13H8"></path><path d="M16 17H8"></path></svg>',
    };

    const groups = cats.map(c => {
      
      const rows = D.topByMeta(c.id, lang, N, { asc: true });
      if (!rows.length) return '';
      const items = rows.map(r =>
        `<a class="ln-item${Number(r.id) === cur ? ' on' : ''}" href="${esc(R.postUrl(lang, r.slug))}"`
        + `${Number(r.id) === cur ? ' aria-current="page"' : ''}>${ICO.doc}<span>${esc(r.title)}</span></a>`).join('');
      
      const inGroup = rows.some(r => Number(r.id) === cur);
      return `<div class="ln-group"><span class="ln-cap${inGroup ? ' on' : ''}">`
        + `<span class="ln-cap-ic">${ICO.book}</span>`
        + `<span class="ln-cap-tx">${esc(c.name)}</span>`
        + `<span class="n">${c.cnt}</span></span>${items}</div>`;
    }).join('');
    if (!groups) return '';
    return `<section class="side-sec ln-panel">
  <div class="ln-title">${ICO.bookopen}<span>${esc(t(lang, 'ui.articles'))}</span>
    <a href="${esc(R.prefix(lang) + '/category/')}">${esc(t(lang, 'nav.category'))} →</a></div>
  ${groups}
</section>`;
  },
};

function sideNav(ctx) {
  const { lang } = ctx;
  const p = R.prefix(lang);
  const N = D.navCounts();
  const on = {
    home: ctx.active === 'home',
    category: ctx.sideType === 'category' || ctx.sideType === 'cats',
    tag: ctx.sideType === 'tag' || ctx.sideType === 'tags',
  };
  const items = [
    ['home', p + '/', t(lang, 'nav.home'), ICON.home, 0],
    ['category', p + '/category/', t(lang, 'nav.category'), ICON.folder, N.cats],
    ['tag', p + '/tag/', t(lang, 'nav.tags'), ICON.tag, N.tags],
  ];
  const main = `<nav class="side-nav">` + items.map(([k, href, label, ic, n]) =>
    `<a class="side-nav-i${on[k] ? ' on' : ''}" href="${esc(href)}"${on[k] ? ' aria-current="page"' : ''}>`
    + ic + `<span class="side-nav-t">${esc(label)}</span>`
    + (n ? `<span class="n">${n}</span>` : '')
    + `</a>`).join('') + `</nav>`;

  
  const chs = showChannels(ctx && ctx.pageType) ? (CH.channelsOf() || []).filter(c => c.key !== 'blog') : [];
  
  const seen = new Set();
  const uniq = chs.filter((c) => {
    const k = String(c.href || '');
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (uniq.length < 2) return main;
  const grp = `<div class="side-grp-t">${esc(t(lang, 'nav.channels'))}</div>`
    + `<nav class="side-nav side-nav-ch">`
    + uniq.map(c => {
      const nm = (c.name && (c.name[lang] || c.name.zh)) || c.key;
      return `<a class="side-nav-i" href="${esc(c.href)}">${ICON.channel}<span class="side-nav-t">${esc(nm)}</span></a>`;
    }).join('')
    + `</nav>`;
  return main + grp;
}


const LEFT_BLOCKS = new Set(['cats', 'docs']);

const DOC_LEFT_BLOCKS = new Set(['docs']);

function sideBlocks(ctx, pageType) {
  
  const isDocLayout = String(D.opt('blog.layout', '') || '') === 'teadoc';
  const blocks = sidebarBlocks(pageType || 'home');
  if (!blocks.length) return { left: [], right: [] };
  const showSide = String(D.opt('theme.options.show_sidebar', '1')) !== '0';
  if (!showSide) return { left: [], right: [] };
  const left = [], right = [];
  for (const k of blocks) {
    if (!BLOCK[k]) continue;
    const html = BLOCK[k](ctx.lang, ctx);
    if (!html) continue;
    ((isDocLayout ? DOC_LEFT_BLOCKS : LEFT_BLOCKS).has(k) ? left : right).push(html);
  }
  return { left, right };
}

function sideLeft(ctx, pageType) {
  
  if (ctx.sideLeftHtml !== undefined) {
    return ctx.sideLeftHtml ? `<aside class="side side-l">${ctx.sideLeftHtml}</aside>` : '';
  }
  const inner = sideLeftInner(ctx, pageType);
  return inner ? `<aside class="side side-l">${inner}</aside>` : '';
}

function sideLeftInner(ctx, pageType) {
  const { left } = sideBlocks(ctx, pageType);
  const nav = sideNav(ctx);
  return nav + left.join('\n');
}

function sideRight(ctx, pageType) {
  
  if (ctx.sideRightHtml !== undefined) {
    return ctx.sideRightHtml ? `<aside class="side side-r">${ctx.sideRightHtml}</aside>` : '';
  }
  const { right } = sideBlocks(ctx, pageType);
  return right.length ? `<aside class="side side-r">${right.join('\n')}</aside>` : '';
}

function sidebar(ctx, pageType) {
  return { left: sideLeft(ctx, pageType), right: sideRight(ctx, pageType) };
}

function sideRightInner(ctx, pageType) {
  return sideBlocks(ctx, pageType).right.join('\n');
}


const aboutCache = new Map();   
function aboutHref(lang) {
  const now = Date.now();
  
  const key = D.cacheKey(lang);
  const hit0 = aboutCache.get(key);
  if (hit0 && now - hit0.at < 30000) return hit0.href;
  const fallback = R.prefix(lang) + '/';
  let href = fallback;
  try {
    const row = D.open().prepare(`SELECT slug FROM contents
      WHERE type='page' AND ${D.PUB()}
        AND (slug='about' OR slug='about-me') LIMIT 1`).get();
    if (row) href = R.postUrl(lang, row.slug);
  } catch (e) { href = fallback; }     
  aboutCache.set(key, { at: now, href });
  return href;
}



const UX_TEXT = {
  zh: { group: '阅读辅助', dark: '切换深浅色', font: '字体大小', read: '阅读模式', pal: '页面配色' },
  tw: { group: '閱讀輔助', dark: '切換深淺色', font: '字體大小', read: '閱讀模式', pal: '頁面配色' },
  en: { group: 'Reading tools', dark: 'Toggle dark mode', font: 'Font size', read: 'Reading mode', pal: 'Page color' },
  ja: { group: '読書補助', dark: 'ダークモード切替', font: '文字サイズ', read: '読書モード', pal: 'ページ配色' },
  ko: { group: '읽기 도구', dark: '다크 모드 전환', font: '글자 크기', read: '읽기 모드', pal: '페이지 색상' },
  fr: { group: 'Outils de lecture', dark: 'Basculer le mode sombre', font: 'Taille du texte', read: 'Mode lecture', pal: 'Couleur de la page' },
  es: { group: 'Herramientas de lectura', dark: 'Cambiar modo oscuro', font: 'Tamaño del texto', read: 'Modo lectura', pal: 'Color de la página' },
  ru: { group: 'Инструменты чтения', dark: 'Тёмный режим', font: 'Размер текста', read: 'Режим чтения', pal: 'Цвет страницы' },
  ar: { group: 'أدوات القراءة', dark: 'تبديل الوضع الداكن', font: 'حجم الخط', read: 'وضع القراءة', pal: 'لون الصفحة' },
};


const CHAN_LABEL = {
  zh: '其他频道', tw: '其他頻道',
  en: 'Elsewhere', ja: 'ほかのチャンネル', ko: '다른 채널',
  fr: 'Autres sites', es: 'Otros sitios', ru: 'Другие сайты', ar: 'قنوات أخرى',
};

function readingTools(lang) {
  const W = UX_TEXT[lang] || UX_TEXT.zh;
  return `<div class="ux-toolbar" role="group" aria-label="${esc(W.group)}">
  <button type="button" class="ux-tool ux-dark" id="darkToggle" title="${esc(W.dark)}" aria-label="${esc(W.dark)}" aria-pressed="false">
    <svg class="sun" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M12,18A6,6 0 0,1 6,12A6,6 0 0,1 12,6A6,6 0 0,1 18,12A6,6 0 0,1 12,18M12,2A1,1 0 0,0 11,3V5A1,1 0 0,0 13,5V3A1,1 0 0,0 12,2M17,7A1,1 0 0,0 18,6A1,1 0 0,0 17,5A1,1 0 0,0 16,6A1,1 0 0,0 17,7M21,11A1,1 0 0,0 22,12A1,1 0 0,0 21,13A1,1 0 0,0 20,12A1,1 0 0,0 21,11M17,17A1,1 0 0,0 18,18A1,1 0 0,0 17,19A1,1 0 0,0 16,18A1,1 0 0,0 17,17M12,22A1,1 0 0,0 13,21V19A1,1 0 0,0 11,19V21A1,1 0 0,0 12,22M7,17A1,1 0 0,0 6,18A1,1 0 0,0 7,19A1,1 0 0,0 8,18A1,1 0 0,0 7,17M3,11A1,1 0 0,0 2,12A1,1 0 0,0 3,13A1,1 0 0,0 4,12A1,1 0 0,0 3,11M7,7A1,1 0 0,0 6,6A1,1 0 0,0 7,5A1,1 0 0,0 8,6A1,1 0 0,0 7,7Z"/></svg>
    <svg class="moon" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M17.75,4.09L15.22,6.03L16.13,9.09L13.5,7.28L10.87,9.09L11.78,6.03L9.25,4.09L12.44,4L13.5,1L14.56,4L17.75,4.09M18.97,15.95C19.8,15.87 20.69,17.05 20.16,17.8C19.84,18.25 19.5,18.67 19.08,19.07C15.17,23 8.84,23 4.94,19.07C1.03,15.17 1.03,8.83 4.94,4.93C5.34,4.53 5.76,4.17 6.21,3.85C6.96,3.32 8.14,4.21 8.06,5.04C7.79,7.9 8.75,10.87 10.95,13.06C13.14,15.26 16.1,16.22 18.97,15.95M17.33,17.97C14.5,17.81 11.7,16.64 9.53,14.5C7.36,12.31 6.2,9.5 6.04,6.68C3.23,9.82 3.34,14.4 6.35,17.41C9.37,20.43 14,20.54 17.33,17.97Z"/></svg>
  </button>
  <button type="button" class="ux-tool ux-font" id="fontToggle" title="${esc(W.font)}" aria-label="${esc(W.font)}">
    <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M9.93,13.5h4.14L12,7.98M12,4l7,16h-2.5l-1.6-4H9.1l-1.6,4H5L12,4Z"/><path d="M17,3h5v2h-5z"/></svg>
  </button>
  <button type="button" class="ux-tool ux-read" id="readToggle" title="${esc(W.read)}" aria-label="${esc(W.read)}" aria-pressed="false">
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>
  </button>
  <button type="button" class="ux-tool ux-pal" id="palToggle" title="${esc(W.pal)}" aria-label="${esc(W.pal)}" aria-expanded="false" aria-controls="uxPalPanel">
    <span class="ux-pal-swatch" aria-hidden="true"></span>
  </button>
  ${palPanel(lang)}
</div>`;
}


function palPanel(lang) {
  const W = UX_TEXT[lang] || UX_TEXT.zh;
  
  let items = [];
  try { items = require('./theme').list(); } catch (e) { items = []; }
  if (!items.length) return '';
  
  const zhName = !lang || lang === 'zh' || lang === 'tw';
  const dots = items.map(it => {
    const c = (it.swatch && it.swatch[0]) || '#999';
    const nm = (zhName ? (it.name || it.key) : (it.name_en || it.name || it.key)) || it.key;
    return `<button type="button" class="pl-dot" data-palette="${esc(it.key)}" style="--c:${esc(c)}"`
      + ` aria-pressed="false" aria-label="${esc(nm)}" title="${esc(nm)}"></button>`;
  }).join('');
  return `<div class="ux-pal-panel" id="uxPalPanel" hidden role="group" aria-label="${esc(W.pal)}">
  <span class="ux-pal-cap">${esc(W.pal)}</span>
  <div class="ux-pal-dots">${dots}</div>
</div>`;
}

function footer(ctx) {
  const { lang } = ctx;
  const p = R.prefix(lang);
  const name = siteName(lang);
  const sub = siteSub(lang);

  
  const minimal = String(D.opt('footer.style', '')) === 'minimal';

  const pages = minimal ? [] : footerPages(lang);

  
  const hasContactPage = () => {
    const g = k => String(D.opt(k, '') || '').trim();
    const MAP = require('./map');
    
    if (MAP.has({ ns: 'blog' })) return true;
    return !!(g('blogger.email') || g('blogger.wechat') || g('blogger.weibo') || g('blogger.github'));
  };

  const nav = minimal
    ? [
      { href: p + '/', label: t(lang, 'nav.home') },
      { href: p + '/tag/', label: t(lang, 'nav.tags') },
      
      { href: p + '/category/', label: t(lang, 'nav.cats') },
      { href: p + '/archives/', label: t(lang, 'nav.archive') },
      { href: p + '/privacy-policy.html', label: t(lang, 'nav.privacy') },
      
      ...(hasContactPage() ? [{ href: p + '/contact', label: lang === 'zh' ? '联系' : 'Contact' }] : []),
      { href: p + '/feed', label: 'RSS' },
      { href: p + '/sitemap.xml', label: 'Sitemap' },
    ]
    : [
      { href: p + '/', label: t(lang, 'nav.home') },
      { href: p + '/tag/', label: t(lang, 'nav.tags') },
      { href: p + '/archives/', label: t(lang, 'nav.archive') },
      { href: p + '/sitemap', label: t(lang, 'ft.sitemap') },
      { href: p + '/feed', label: 'RSS' },
    ];

  const icpText = D.opt('site.icp', '');
  const icp = icpText
    ? { text: icpText, href: D.opt('site.icp_link', 'https://beian.miit.gov.cn/') }
    : null;

  
  const footNote = (() => {
    const raw = String(D.opt('footer.copyright', '') || '').trim();
    if (!raw) return '';
    return raw.replace(/\{\{year\}\}/g, String(new Date().getFullYear()))
      .replace(/\{\{site\}\}/g, name);
  })();

  
  const chanLinks = [];
  let chanLabel = '';
  if (String(D.opt('footer.channels', '0')) === '1') {
    
    for (const c of (CH.channelsOf() || [])) {
      chanLinks.push({ href: c.href, label: CH.nameOf(c, lang) });
    }
    if (chanLinks.length) chanLabel = CHAN_LABEL[lang] || CHAN_LABEL.zh;
  }

  
  const support = (() => {
    const raw = String(D.opt('footer.support', '') || '').trim();
    if (raw === '0' || raw.toLowerCase() === 'off') return null;

    let name = '';
    let href = '';
    if (raw) {
      const i = raw.indexOf('|');
      name = (i < 0 ? raw : raw.slice(0, i)).trim();
      href = i < 0 ? '' : raw.slice(i + 1).trim();
    }
    if (!href) {
      
      const blog = (CH.channelsOf() || []).find(c => c.key === 'blog');
      if (!blog) return null;
      href = String(blog.href || CH.baseOf(blog) || '').trim();
    }
    if (!name) {
      
      if (!String(process.env.BLOG_DOMAIN || '').trim()) return null;
      name = '茶客';
    }
    if (!href) return null;
    return { name, href };
  })();

  return S.footer({
    
    lang,
    skin: {
      name,
      tagline: sub,
      intro: '',
      footNote: '',
    },
    current: currentChan(),
    minimal,
    minimalNote: footNote || undefined,
    
    
    
    noPalette: ['liumo', 'vitedoc', 'kangri'].includes(layoutOf(ctx))
      || String(D.opt('site.kind', '')) === 'kangri'
      || String(D.opt('footer.palette', '1')) === '0',
    chanLinks,
    chanLabel,
    support,
    nav,
    pages,
    about: { href: aboutHref(lang) },
    rights: t(lang, 'ft.rights'),
    ariaLabel: t(lang, 'ui.menu'),
    icp,
  });
}

const pagesCache = new Map();


function localTitle(id, fallback, lang) {
  if (!id || !lang || lang === 'zh') return fallback;
  try {
    const p = D.open().prepare(
      `SELECT title FROM poly_contents
        WHERE group_id=? AND lang=? AND status='publish'
          AND COALESCE(title,'')<>'' LIMIT 1`).get(id, lang);
    return (p && p.title) ? p.title : fallback;
  } catch (e) { return fallback; }
}

function footerPages(lang) {
  
  const key = D.cacheKey(lang + '|' + Math.floor(Date.now() / 60000));
  if (pagesCache.has(key)) return pagesCache.get(key);

  const pinned = String(D.opt('foot.pages', '') || '')
    .split(/[,，\s]+/).map(x => x.trim()).filter(Boolean).slice(0, 4);
  if (pinned.length) {
    const pick = [];
    for (const slug of pinned) {
      try {
        const r = D.open().prepare(`SELECT id, title, slug FROM contents
          WHERE ${D.PUB()} AND type='page' AND slug=?`).get(slug);
        if (r) pick.push({ href: R.pagePath(lang, r.slug), label: localTitle(r.id, r.title, lang) });
      } catch (e) {  }
    }
    if (pagesCache.size > 40) pagesCache.clear();
    pagesCache.set(key, pick);
    return pick;
  }

  let rows = [];
  try {
    rows = D.open().prepare(`SELECT id, title, slug, COALESCE(nofoot,0) AS nofoot FROM contents
      WHERE ${D.PUB()} AND type='page'
      ORDER BY "order", id LIMIT 12`).all();
  } catch (e) {
    try {
      rows = D.open().prepare(`SELECT id, title, slug FROM contents
        WHERE ${D.PUB()} AND type='page'
        ORDER BY "order", id LIMIT 12`).all();
      rows = rows.filter(r => !/demo/i.test(r.slug)).map(r => ({ ...r, nofoot: 0 }));
    } catch (e2) { rows = []; }
  }
  const out = rows
    .filter(r => !Number(r.nofoot))
    .slice(0, 4)
    .map(r => ({ href: R.pagePath(lang, r.slug), label: localTitle(r.id, r.title, lang) }));
  if (pagesCache.size > 40) pagesCache.clear();
  pagesCache.set(key, out);
  return out;
}




function layoutOf(ctx) {
  
  const want = ctx && ctx.layout ? String(ctx.layout) : '';
  if (want) return CSS.layoutDir(want);
  return CSS.layoutDir(D.opt('blog.layout', '') || 'laolv');
}



function currentChan() {
  try {
    const cur = require('./blog-host').current();
    if (cur && String(cur.kind || '') === 'corp') return 'corp';
  } catch (e) {  }
  return 'blog';
}


function showChannels(pageType) {
  if (String(D.opt('site.show_channels', '1')) === '0') return false;
  if (pageType === 'corp-channel') return true;
  try {
    const cur = require('./blog-host').current();
    if (cur && String(cur.subdomain || '')) return false;
  } catch (e) {
    
  }
  return true;
}


function siteExtraCss(ctx) {
  

  
  const own = ctx && ctx.extraCss ? String(ctx.extraCss) : '';
  return own ? '<style>' + own + '</style>' : '';
}

function inlineCss(ctx) {
  const layout = layoutOf(ctx);
  const hash = CSS.bundleHash(layout);
  const siteCss = siteExtraCss(ctx);
  if (hash) {
    
    const dflt = CSS.layoutDir(D.opt('blog.layout', '') || 'laolv');
    const extra = layout === dflt ? '' : `&l=${encodeURIComponent(layout)}`;
    return `<link rel="stylesheet" href="/theme.css?v=${esc(hash)}${extra}">` + siteCss;
  }
  const css = CSS.themeCss(ctx.palette, layout);
  if (css) return `<style>${css}</style>` + siteCss;
  return `<link rel="stylesheet" href="/theme/laolv/theme.css?v=${esc(ctx.build || '1')}">` + siteCss;
}

function page(ctx) {
  const lang = ctx.lang || 'zh';
  const dir = isRtl(lang) ? ' dir="rtl"' : '';
  const palette = ctx.palette || ctx.theme || CSS.DEFAULT_PALETTE;
  const LAY = layoutOf(ctx);
  
  const SN = siteName(lang);
  const rawTitle = String(ctx.title || '').trim();
  const title = rawTitle
    ? (rawTitle === SN || rawTitle.endsWith(' · ' + SN) ? rawTitle : `${rawTitle} · ${SN}`)
    
    : (String(siteSub(lang) || '').trim() ? `${SN} · ${siteSub(lang)}` : SN);
  
  const desc = String(ctx.desc || siteSub(lang) || '').trim() || SN || '';
  const canonPath = String(ctx.path || '/').split('?')[0] || '/';
  const canon = ctx.canonical || (ctx.origin ? ctx.origin + canonPath : '');
  const side = ctx.noSide ? { left: '', right: '' } : sidebar(ctx, ctx.sideType);
  const hasSide = !!(side.left || side.right);
  const cls = [hasSide ? '' : 'nowrap', side.left ? 'with-l' : '', side.right ? 'with-r' : '']
    .filter(Boolean).join(' ');

  
  const stat = statScript();

  
  
  const _layJs = LAY;
  const _pfx = _layJs === 'jianbai' ? 'jb' : 'lm';
  const appearJs = (['liumo', 'jianbai'].indexOf(_layJs) < 0) ? '' :
    `<script>(function(){try{
var K='theme',root=document.documentElement;
var btn=document.querySelector('.${_pfx}-app-btn'),menu=document.querySelector('.${_pfx}-app-menu');
if(!btn||!menu)return;
var items=[].slice.call(menu.querySelectorAll('.${_pfx}-app-i'));
function apply(v){root.classList.remove('light','dark');if(v==='dark'||v==='light')root.classList.add(v);}
function mark(v){items.forEach(function(b){b.setAttribute('aria-checked',String(b.getAttribute('data-${_pfx}-val')===v));});}
function close(){menu.removeAttribute('data-open');btn.setAttribute('aria-expanded','false');}
mark(localStorage.getItem(K)||'auto');
btn.addEventListener('click',function(e){e.stopPropagation();
if(menu.hasAttribute('data-open')){close();}else{menu.setAttribute('data-open','');btn.setAttribute('aria-expanded','true');}});
items.forEach(function(b){b.addEventListener('click',function(){
var v=b.getAttribute('data-${_pfx}-val');
try{localStorage.setItem(K,v);}catch(e){}
apply(v);mark(v);close();});});
document.addEventListener('click',close);
document.addEventListener('keydown',function(e){if(e.key==='Escape')close();});
}catch(e){}})();</script>`;
  const headHtml = S.head({
    title, desc,
    canonical: canon,
    noindex: !!ctx.noindex,
    palette: ctx.palette || ctx.theme,
    
    icons: siteIcons(),
    manifest: '/site.webmanifest',
    
    rss: String(ctx.pageType || '').startsWith('corp-') ? null
      : { href: R.prefix(lang) + '/feed', title: siteName(lang) },
    og: {
      type: ctx.isPost ? 'article' : 'website',
      title: ctx.title || siteName(lang),
      desc,
      image: ctx.ogImage || '',
      url: canon,
    },
    
    jsonld: ctx.jsonld || '',
    css: { full: inlineCss(ctx) },
    extra: [
      ctx.hreflang || '',
      
      (LAY !== 'teadoc') ? '' :
      `<script>(function(){try{var d=document.documentElement;
var dk=localStorage.getItem('xc-dark')==='1';if(dk)d.classList.add('dark');var F=['15.8px','17px','18.5px'];var f=parseInt(localStorage.getItem('xc-font')||'0',10);
if(!isNaN(f)&&F[f])d.style.setProperty('--reading-font-size',F[f]);
if(localStorage.getItem('xc-reading')==='1')document.addEventListener('DOMContentLoaded',function(){document.body.classList.add('reading-mode');});
}catch(e){}})();</script>`,
      
      
      (['liumo', 'jianbai'].indexOf(LAY) < 0) ? '' :
      `<script>(function(){try{var v=localStorage.getItem('theme')||localStorage.getItem('lm_theme');
var d=document.documentElement;
if(v==='dark'||v==='light'){d.classList.add(v);}
}catch(e){}})();</script>`,
      `<script src="/blog.js?v=${esc(ctx.build || '1')}" defer></script>`,
      ctx.head || '',
    ].filter(Boolean).join('\n'),
  });

  
  
  const inner = ctx.bare
    ? String(ctx.body || '')
    : `${header(ctx)}
${ctx.preMain || ''}
<div class="wrap ${cls}">
  ${side.left}
  <main class="main">${ctx.body}</main>
  ${side.right}
</div>
${footer(ctx)}`;

  return `<!DOCTYPE html>
<html lang="${esc(htmlLang(lang))}"${dir}>
<head>
${headHtml}
</head>
<body class="page-${esc(ctx.pageType || 'home')} layout-${esc(LAY)}">
${inner}
${stat}
${appearJs}
${ctx.foot || ''}
</body>
</html>`;
}


function statScript() {
  
  if (String(process.env.STAT_ENABLED || '') === '0') return '';
  if (String(D.opt('stats.enabled', '1')) === '0') return '';

  
  const origin = (D.opt('stats.origin', '') || process.env.STAT_ORIGIN || '')
    .replace(/\/+$/, '');
  if (!origin) return '';
  const siteId = String(D.opt('stats.site_id', '') || process.env.STAT_SITE_ID || '').trim();
  const rawFoot = String(D.opt('stats.foot', '') || '');

  const SJS_RE = /<script[^>]+src=["']?https?:\/\/[^"'\s>]+\/s\.js[^>]*>\s*<\/script>/gi;

  
  let foot = rawFoot
    .replace(/<!--\s*stat:(begin)\s*-->[\s\S]*?<!--\s*stat:end\s*-->/gi, '')
    .replace(/<!--\s*statx:(begin)\s*-->[\s\S]*?<!--\s*statx:end\s*-->/gi, '')
    
    .replace(/<!--\s*statx?:(begin|end)\s*-->/gi, '')
    
    .replace(/<script[^>]+src=["']?https?:\/\/tj\.51puer\.com\/[^>]*>\s*<\/script>/gi, '');

  
  const hasOwnSjs = SJS_RE.test(foot);
  SJS_RE.lastIndex = 0;   

  let main = '';
  if (!hasOwnSjs) {
    if (siteId) {
      
      main = `<script async src="${esc(origin)}/s.js" data-site="${esc(siteId)}"></script>`;
    } else if (rawFoot.trim()) {
      
      console.error('[stat] stats.foot 里的统计脚本已被当作残留清理，但 stats.site_id 为空 → 本站不会上报任何数据');
    }
  }

  
  const rest = (hasOwnSjs ? foot : foot.replace(SJS_RE, '')).trim();
  
  const extra = rest ? `\n${rest}` : '';
  return main + extra;
}

function empty(lang, title, hint) {
  return `<div class="empty">${ICON.empty}<h3>${esc(title)}</h3>${hint ? `<p>${esc(hint)}</p>` : ''}</div>`;
}

module.exports = {
  page, header, footer,
  sidebar, sideLeft, sideLeftInner, sideRight, sideRightInner, sideNav,
  siteName, siteSub, withSite: siteName, empty, ICON, statScript, readingTools,
  
  bloggerOf,
};
