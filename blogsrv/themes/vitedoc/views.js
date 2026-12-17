'use strict';

const D = require('../../lib/db');
const L = require('../../lib/layout');
const R = require('../../lib/route');
const T = require('../../lib/time');
const { t, htmlLang } = require('../../lib/i18n');
const md = require('../../lib/md');
const COMMENTS = require('../../lib/comments');
const IMGDECO = require('../../lib/img-deco');
const { esc } = md;

const P = lang => R.prefix(lang || 'zh');


function T_(lang, key, fallback) {
  const v = t(lang, key);
  return (v && v !== key) ? v : (fallback || '');
}

const N = x => (Number.isFinite(Number(x)) ? Number(x) : 0);


const _dtf = new Map();
function fmtDate(lang, s) {
  if (!s) return '';
  const d = T.fromSec ? T.fromSec(s) : new Date(Number(s) * 1000);
  const key = htmlLang(lang || 'zh');
  if (!_dtf.has(key)) {
    try {
      _dtf.set(key, new Intl.DateTimeFormat(key, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'Asia/Shanghai' }));
    } catch (e) { _dtf.set(key, null); }
  }
  const f = _dtf.get(key);
  if (f) { try { return f.format(d); } catch (e) {  } }
  return T.bj ? T.bj(s).slice(0, 10) : '';
}


function slashDate(s) {
  if (!s) return '';
  const bj = T.bj ? T.bj(s) : '';
  return bj ? bj.slice(0, 10).replace(/-/g, '/') : '';
}
function shortDate(s) {
  if (!s) return '';
  const bj = T.bj ? T.bj(s) : '';
  return bj ? bj.slice(5, 10).replace('-', '/') : '';
}


function minutes(text, words) {
  const w = Number(words);
  if (Number.isFinite(w) && w > 0) return Math.max(1, Math.round(w / 400));
  const s = String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/<[^>]+>/g, ' ');
  const n = (s.match(/[\u4e00-\u9fa5]/g) || []).length + (s.match(/[a-zA-Z]+/g) || []).length;
  return Math.max(1, Math.round(n / 400));
}


function summaryOf(r, max) {
  const n = max || 150;
  const raw = String((r && (r.excerpt || r.description)) || '').trim();
  let t2 = String((r && r.content) || '');
  t2 = t2
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s{0,3}[-*+]\s+/gm, '')
    .replace(/^\s{0,3}\d+\.\s+/gm, '')
    .replace(/[*_~]{1,3}/g, '')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (raw && t2.startsWith(raw.slice(0, Math.min(12, raw.length)))) {
    t2 = t2.slice(Math.min(raw.length, t2.length)).trim();
  }
  return ((raw && t2) ? (raw + ' ' + t2) : (raw || t2)).slice(0, n);
}


let _coverIdx = null;
function coverIndex() {
  if (_coverIdx) return _coverIdx;
  _coverIdx = {};
  try {
    const fs = require('fs');
    const path = require('path');
    const dir = process.env.UPLOAD_DIR || path.join(__dirname, '..', '..', 'data', 'uploads');
    _coverIdx = JSON.parse(fs.readFileSync(path.join(dir, 'covers', '_index.json'), 'utf8')) || {};
  } catch (e) { _coverIdx = {}; }
  return _coverIdx;
}
function coverOf(r) {
  const slug = r && r.slug;
  if (!slug) return '';
  const e = coverIndex()[slug];
  if (!e) return '';
  return e.inline ? e.inline : '/uploads/covers/' + slug + '.svg';
}


let _wordCache = null;
function totalWords() {
  if (_wordCache !== null) return _wordCache;
  try {
    const r = D.open().prepare(`SELECT COALESCE(SUM(LENGTH(content)),0) w FROM contents
      WHERE status='publish' AND deleted_at IS NULL AND type='post'`).get();
    _wordCache = N(r && r.w);
  } catch (e) { _wordCache = 0; }
  return _wordCache;
}


function pager(lang, base, page, pages, urlFor) {
  const p = N(page) || 1, n = N(pages) || 1;
  if (n <= 1) return '';
  const u = urlFor || (k => R.pageUrl(lang, base, k));
  const out = [];
  const cp = Math.min(Math.max(p, 1), n);
  out.push(cp > 1
    ? `<a class="vd-pg vd-pg-nav vd-pg-prev" href="${esc(u(cp - 1))}" rel="prev" aria-label="${esc(T_(lang, 'ui.prev', '上一页'))}">←</a>`
    : `<span class="vd-pg vd-pg-nav is-off" aria-hidden="true">←</span>`);
  const win = [];
  for (let k = 1; k <= n; k++) if (k === 1 || k === n || Math.abs(k - cp) <= 2) win.push(k);
  let last = 0;
  for (const k of win) {
    if (last && k - last > 1) out.push('<span class="vd-pg vd-pg-gap">…</span>');
    out.push(k === cp
      ? `<span class="vd-pg" aria-current="page">${k}</span>`
      : `<a class="vd-pg" href="${esc(u(k))}" aria-label="${esc(T_(lang, 'pg.current', '第 %d 页').replace('%d', String(k)))}">${k}</a>`);
    last = k;
  }
  out.push(cp < n
    ? `<a class="vd-pg vd-pg-nav vd-pg-next" href="${esc(u(cp + 1))}" rel="next" aria-label="${esc(T_(lang, 'ui.next', '下一页'))}">→</a>`
    : `<span class="vd-pg vd-pg-nav is-off" aria-hidden="true">→</span>`);
  return `<nav class="vd-pager" aria-label="${esc(T_(lang, 'ui.pagination', '分页'))}">${out.join('')}</nav>`;
}

function empty(lang, title) {
  return `<div class="vd-empty">${esc(title || T_(lang, 'list.empty', '还没有内容'))}</div>`;
}


const ICON = {
  home: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
  archive: '<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/>',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><line x1="8" x2="16" y1="21" y2="21"/><line x1="12" x2="12" y1="17" y2="21"/>',
  moon: '<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  rss: '<path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  arrowR: '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
};

function ico(name, size, extra) {
  const s = size || 20;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 24 24"`
    + ` fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"`
    + ` aria-hidden="true"${extra || ''}>${ICON[name] || ''}</svg>`;
}


function railHtml(lang, current) {
  const items = [
    { k: 'home', href: P(lang) + '/', icon: 'home', label: T_(lang, 'nav.home', '首页') },
    { k: 'archives', href: P(lang) + '/archives', icon: 'archive', label: T_(lang, 'nav.archives', '归档') },
    { k: 'tags', href: P(lang) + '/tag', icon: 'tag', label: T_(lang, 'nav.tags', '标签') },
    { k: 'cats', href: P(lang) + '/category', icon: 'folder', label: T_(lang, 'nav.categories', '分类') },
    { k: 'search', href: P(lang) + '/search', icon: 'search', label: T_(lang, 'nav.search', '搜索') },
  ];
  const links = items.map(x => `<li>
    <a class="vd-rail-i${current === x.k ? ' on' : ''}" href="${esc(x.href)}"${current === x.k ? ' aria-current="page"' : ''} title="${esc(x.label)}">
      ${ico(x.icon, 20)}<span class="vd-rail-t">${esc(x.label)}</span>
    </a>
  </li>`).join('');

  
  const appearance = `<div class="vd-app">
    <button type="button" class="vd-app-btn" aria-haspopup="menu" aria-expanded="false"
      aria-label="${esc(T_(lang, 'ui.appearance', '外观'))}" title="${esc(T_(lang, 'ui.appearance', '外观'))}">
      ${ico('monitor', 18, ' data-vd-icon="auto"')}${ico('moon', 18, ' data-vd-icon="dark"')}${ico('sun', 18, ' data-vd-icon="light"')}
    </button>
    <div class="vd-app-menu" role="menu">
      <button type="button" class="vd-app-i" role="menuitemradio" aria-checked="false" data-vd-val="auto">
        ${ico('monitor', 14)}<span>${esc(T_(lang, 'ui.theme_auto', '跟随系统'))}</span>${ico('check', 14, ' class="vd-app-check" stroke-width="2"')}
      </button>
      <button type="button" class="vd-app-i" role="menuitemradio" aria-checked="false" data-vd-val="dark">
        ${ico('moon', 14)}<span>${esc(T_(lang, 'ui.theme_dark', '深色模式'))}</span>${ico('check', 14, ' class="vd-app-check" stroke-width="2"')}
      </button>
      <button type="button" class="vd-app-i" role="menuitemradio" aria-checked="false" data-vd-val="light">
        ${ico('sun', 14)}<span>${esc(T_(lang, 'ui.theme_light', '浅色模式'))}</span>${ico('check', 14, ' class="vd-app-check" stroke-width="2"')}
      </button>
    </div>
  </div>`;

  
  const sub = String(L.siteSub(lang) || '').trim();
  const brand = `<a class="vd-brand" href="${esc(P(lang) + '/')}">
    <span class="vd-brand-mark" aria-hidden="true">${ico('star', 18)}</span>
    <span class="vd-brand-txt"><b>${esc(L.siteName(lang))}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>
  </a>`;

  return `<div class="vd-rail">
  ${brand}
  <p class="vd-side-t">${esc(T_(lang, 'nav.docs', '文档导航'))}</p>
  <ul class="vd-rail-list">${links}</ul>
</div>`;
}


function sideHtml(lang) {
  const nick = String(D.optL('blogger.nick', lang) || L.siteName(lang) || '').trim();
  const bio = String(D.optL('blogger.bio', lang) || L.siteSub(lang) || '').trim();
  const initial = nick.slice(0, 1).toUpperCase();

  const c = (() => { try { return D.siteCounts(lang) || {}; } catch (e) { return {}; } })();
  const nPosts = N(c.posts || c.post || 0);
  const cats = (() => { try { return D.categories(lang).filter(x => N(x.cnt) > 0); } catch (e) { return []; } })();
  const nCats = cats.length;
  const nTags = (() => { try { return D.allTags(lang).length; } catch (e) { return 0; } })();
  const nWords = totalWords();

  const stats = [
    { n: nPosts, label: T_(lang, 'ui.posts_unit', '篇'), href: P(lang) + '/archives' },
    { n: nCats, label: T_(lang, 'ui.cats_unit', '分类'), href: nCats > 1 ? P(lang) + '/category' : '' },
    { n: nTags, label: T_(lang, 'ui.tags_unit', '标签'), href: nTags > 1 ? P(lang) + '/tag' : '' },
    { n: nWords ? (nWords / 10000).toFixed(1).replace(/\.0$/, '') : 0, label: T_(lang, 'ui.wan_unit', '万字'), href: '' },
  ].filter(x => Number(x.n) > 0);

  const statHtml = stats.length
    ? `<div class="vd-prof-stats">${stats.map(x => {
      const cell = `<b>${esc(String(x.n))}</b><i>${esc(x.label)}</i>`;
      return x.href ? `<a class="vd-prof-stat" href="${esc(x.href)}">${cell}</a>` : `<div class="vd-prof-stat">${cell}</div>`;
    }).join('')}</div>`
    : '';

  
  const prof = `<div class="vd-sc">
    <div class="vd-sc-prof">
      <div class="vd-prof-hd">
        <span class="vd-prof-av" aria-hidden="true">${esc(initial)}</span>
        <div>
          <div class="vd-prof-nm">${esc(nick)}</div>
          ${bio ? `<p class="vd-prof-bio" title="${esc(bio)}">${esc(bio)}</p>` : ''}
        </div>
      </div>
      ${statHtml}
      <a class="vd-prof-rss" href="${esc(P(lang))}/feed">${ico('rss', 14)}<span>${esc(T_(lang, 'ui.subscribe_rss', '订阅 RSS'))}</span></a>
    </div>
  </div>`;

  const recent = (() => { try { return D.latest(lang, 5) || []; } catch (e) { return []; } })();
  const recentHtml = recent.length ? `<div class="vd-sc">
    <h2 class="vd-sc-t">${esc(T_(lang, 'ui.recent', '最近文章'))}</h2>
    <div class="vd-sc-list">${recent.map(r => `<a class="vd-sc-i" href="${esc(R.postUrl(lang, r.slug))}">
      <span class="vd-sc-i-t">${esc(r.title)}</span>
      <span class="vd-sc-i-d">${esc(slashDate(r.published_at))}</span>
    </a>`).join('')}</div>
  </div>` : '';

  const catHtml = cats.length ? `<div class="vd-sc">
    <h2 class="vd-sc-t">${esc(T_(lang, 'ui.categories', '分类'))}</h2>
    ${cats.slice(0, 8).map(x => `<a class="vd-sc-cat" href="${esc(R.metaUrl(lang, 'category', D.metaSlug(x, lang)))}">
      <span>${esc(D.metaName(x, lang))}</span><b>${N(x.cnt)}</b>
    </a>`).join('')}
  </div>` : '';

  return prof + recentHtml + catHtml;
}




function latestAside(lang) {
  let rows = [];
  try { rows = D.latest(lang, 8) || []; } catch (e) { rows = []; }
  return rows.map(r => `<a class="vd-latest-i" href="${esc(R.postUrl(lang, r.slug))}">
    <span class="vd-latest-t">${esc(r.title)}</span>
    <time class="vd-latest-d" datetime="${esc(String(r.published_at || '').replace(' ', 'T') + 'Z')}">${esc(slashDate(r.published_at))}</time>
  </a>`).join('');
}

function shell(lang, current, mainHtml, sideExtra, asideKind) {
  
  const isPost = asideKind === 'post' || /<article class="vd-post"/.test(String(mainHtml));
  if (!isPost) {
    return `<div class="vd-shell">
  <aside class="vd-sidebar" aria-label="${esc(T_(lang, 'nav.docs', '文档导航'))}">
    ${railHtml(lang, current)}
  </aside>
  <main class="vd-doc">
    <div class="vd-doc-inner">
      <div class="vd-page">${mainHtml}</div>
      <aside class="vd-aside"><p class="vd-aside-t">${esc(T_(lang, 'ui.latest', '最新文章'))}</p>${latestAside(lang)}</aside>
    </div>
    <div class="vd-drawer">${sideHtml(lang)}</div>
  </main>
</div>`;
  }
  
  const tocSource = String(mainHtml).split('<div class="vd-cm">')[0];
  const heads = [...tocSource.matchAll(/<h([23])[^>]*>([\s\S]*?)<\/h\1>/g)]
    .slice(0, 18)
    .map(m => {
      const text = m[2].replace(/<[^>]+>/g, '').trim();
      const id = 'vd-toc-' + text.replace(/[^\w\u4e00-\u9fa5-]/g, '');
      return { level: +m[1], text, id };
    });
  if (!sideExtra && heads.length) {
    sideExtra = heads.map(h =>
      `<a href="#${esc(h.id)}" class="vd-toc-l${h.level === 3 ? ' sub' : ''}">${esc(h.text)}</a>`).join('');
    
    for (const h of heads) {
      const re = new RegExp('(<h' + h.level + '[^>]*>)([\s\S]*?)(</h' + h.level + '>)');
      let used = false;
      mainHtml = mainHtml.replace(re, (all, a, b, c) => {
        if (used) return all;
        used = true;
        return /\bid=/.test(a) ? all : a.replace('>', ' id="' + h.id + '">') + b + c;
      });
    }
  }
  return `<div class="vd-shell">
  <aside class="vd-sidebar" aria-label="${esc(T_(lang, 'nav.docs', '文档导航'))}">
    ${railHtml(lang, current)}
  </aside>
  <main class="vd-doc">
    <div class="vd-doc-inner">
      <div class="vd-page">${mainHtml}</div>
      <aside class="vd-aside"><p class="vd-aside-t">${esc(T_(lang, 'ui.on_this_page', '本页目录'))}</p>${sideExtra || ''}</aside>
    </div>
    <div class="vd-drawer">${sideHtml(lang)}</div>
  </main>
</div>`;
}



function postItem(lang, r, no, cats) {
  const href = R.postUrl(lang, r.slug);
  const sum = summaryOf(r, 150);
  const mins = minutes(r.content, r.words);
  const cat = cats && cats.length ? cats[0] : null;
  const bits = [];
  if (cat) bits.push(esc(cat.name));
  if (r.published_at) bits.push(esc(slashDate(r.published_at)));
  if (mins) bits.push(mins + ' ' + esc(T_(lang, 'ui.minutes', '分钟')));
  return `<article class="vd-item">
  <h3><a href="${esc(href)}">${esc(r.title)}</a></h3>
  ${sum ? `<p>${esc(sum)}</p>` : ''}
  ${bits.length ? `<div class="vd-meta">${bits.join(' · ')}</div>` : ''}
</article>`;
}

function home(ctx) {
  const { lang, page } = ctx;
  const d = D.listPosts(lang, page);
  const isFirst = page === 1;
  const base = P(lang) + '/';

  const items = d.rows.map((r, i) => {
    let m = { cats: [], tags: [] };
    try { m = D.metasOf(r.id, lang); } catch (e) {  }
    return postItem(lang, r, (page - 1) * d.perPage + i + 1, m.cats);
  }).join('\n');

  
  const head = `<div class="vd-ph">
    <h1>${esc(isFirst ? T_(lang, 'nav.home', '首页') : T_(lang, 'ui.articles', '文章') + ' · ' + page)}</h1>
    ${isFirst ? `<span class="vd-ph-sub">Home.</span>` : ''}
  </div>`;

  const main = `${head}
    ${d.rows.length
      ? `<div class="vd-list">${items}</div>` + pager(lang, base, d.page, d.pages)
      : empty(lang, t(lang, 'list.empty'))}`;

  return {
    body: shell(lang, 'home', main),
    title: isFirst ? '' : t(lang, 'ui.articles') + ' · ' + page,
    noSide: true,
    canonical: ctx.origin + (isFirst ? base : base + 'page/' + page),
  };
}


function single(ctx) {
  const { lang, item } = ctx;
  const raw = md.render(item.content || '');
  const bodyHtml = (() => { try { return IMGDECO.decorate(raw); } catch (e) { return raw; } })();

  let metas = { cats: [], tags: [] };
  try { metas = D.metasOf(item.id, lang); } catch (e) {  }

  const nick = String(D.optL('blogger.nick', lang) || L.siteName(lang) || '').trim();
  const cover = coverOf(item);
  const mins = minutes(item.content, item.words);

  
  const metaBits = [];
  if (metas.cats && metas.cats.length) {
    metaBits.push(`<a href="${esc(R.metaUrl(lang, 'category', metas.cats[0].urlSlug))}">${esc(metas.cats[0].name)}</a>`);
  }
  if (item.published_at) {
    metaBits.push(`<time datetime="${esc(String(item.published_at).replace(' ', 'T') + 'Z')}">${esc(slashDate(item.published_at))}</time>`);
  }
  if (mins) metaBits.push(`<span>${mins} ${esc(T_(lang, 'ui.minutes', '分钟'))}</span>`);
  if (N(item.views)) metaBits.push(`<span>${N(item.views)} ${esc(T_(lang, 'ui.views_unit', '次阅读'))}</span>`);
  const metaStr = metaBits.join('<span class="vd-dot" aria-hidden="true">·</span>');

  
  const head = cover
    ? `<div class="vd-cover">
      <img src="${esc(cover)}" alt="" decoding="async">
      <div class="vd-cover-info">
        <h1>${esc(item.title)}</h1>
        <div class="vd-cover-meta">${metaStr}</div>
      </div>
    </div>`
    : `<div class="vd-post-hd">
      <h1>${esc(item.title)}</h1>
      <div class="vd-post-meta">${metaStr}</div>
    </div>`;

  const tags = metas.tags && metas.tags.length
    ? `<div class="vd-tags">${metas.tags.map(x => `<a class="vd-tag" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">#${esc(x.name)}</a>`).join('')}</div>`
    : '';

  
  const updated = item.updated_at && String(item.updated_at).slice(0, 10) !== String(item.published_at || '').slice(0, 10)
    ? `<span class="vd-dot" aria-hidden="true">·</span><span>${esc(T_(lang, 'post.updated', '更新于'))} <time datetime="${esc(String(item.updated_at).replace(' ', 'T') + 'Z')}">${esc(fmtDate(lang, item.updated_at))}</time></span>`
    : '';
  const authorCard = `<div class="vd-author">
    <div class="vd-author-hd">
      <span class="vd-author-av" aria-hidden="true">${esc(nick.slice(0, 1).toUpperCase())}</span>
      <div>
        <p class="vd-author-line">${esc(T_(lang, 'post.author', '本文作者'))} <b>${esc(nick)}</b></p>
        <p class="vd-author-when">
          <span>${esc(T_(lang, 'post.published', '发布于'))} <time datetime="${esc(String(item.published_at || '').replace(' ', 'T') + 'Z')}">${esc(fmtDate(lang, item.published_at))}</time></span>
          ${updated}
        </p>
      </div>
    </div>
    ${String(D.optL('blogger.bio', lang) || '').trim() ? `<p class="vd-author-bio">${esc(String(D.optL('blogger.bio', lang)).trim())}</p>` : ''}
  </div>`;

  
  const adj = (() => { try { return D.adjacentOf(item.id, lang) || {}; } catch (e) { return {}; } })();
  const navItem = (x, dir) => x
    ? `<a class="vd-pn-i vd-pn-${dir}" href="${esc(R.postUrl(lang, x.slug))}" rel="${dir}">
        <span class="vd-pn-dir">${dir === 'prev' ? '← ' + esc(T_(lang, 'post.prev', '上一篇')) : esc(T_(lang, 'post.next', '下一篇')) + ' →'}</span>
        <span class="vd-pn-t">${esc(x.title)}</span>
      </a>`
    : '';
  const pn = (adj.prev || adj.next)
    ? `<nav class="vd-pn" aria-label="${esc(T_(lang, 'post.prevnext', '上一篇 / 下一篇'))}">${navItem(adj.prev, 'prev')}${navItem(adj.next, 'next')}</nav>`
    : '';

  
  let cm = '';
  try {
    const s = COMMENTS.section({
      lang, item, me: ctx.me || null,
      flash: ctx.flash || '', paraN: (bodyHtml.match(/<p[\s>]/g) || []).length,
      cpage: ctx.cpage || 1, ipHash: ctx.ipHash || '',
      back: ctx.back || R.postUrl(lang, item.slug),
    });
    cm = s ? `<div class="vd-cm">${s}</div>` : '';
  } catch (e) {
    console.error('[jianbai] comments', e && e.message);
    cm = '';
  }

  const main = `${head}
    <article class="vd-post">
      <div class="vd-body">${bodyHtml}</div>
      ${tags}
      ${authorCard}
    </article>
    ${pn}
    ${cm}`;

  return {
    body: shell(lang, 'home', main, null, 'post'),
    title: item.title,
    noSide: true,
    canonical: ctx.origin + R.postUrl(lang, item.slug),
  };
}


function metaList(ctx) {
  const { lang, meta, type, page } = ctx;
  const name = D.metaName(meta, lang);
  const d = D.listByMeta(meta.id, lang, page);
  const base = R.metaUrl(lang, type, D.metaSlug(meta, lang));

  const rows = d.rows.map(r => {
    let cats = [];
    try { cats = (D.metasOf(r.id, lang).cats) || []; } catch (e) {  }
    return postItem(lang, r, 0, cats);
  }).join('');

  const main = `<div class="vd-ph">
      <h1>${esc(name)}</h1>
      ${d.total ? `<span class="vd-ph-sub">${d.total} ${esc(T_(lang, 'ui.posts_unit', '篇'))}</span>` : ''}
    </div>
    ${d.rows.length ? `<div class="vd-list">${rows}</div>` + pager(lang, base, d.page, d.pages) : empty(lang, t(lang, 'list.empty'))}`;

  return { body: shell(lang, type === 'tag' ? 'tags' : 'cats', main), title: name, noSide: true, canonical: ctx.origin + base };
}


function metaIndex(ctx) {
  const { lang, type } = ctx;
  const isTag = type === 'tag';
  const raw = isTag
    ? (() => { try { return D.allTags(lang) || []; } catch (e) { return []; } })()
    : (() => { try { return D.categories(lang) || []; } catch (e) { return []; } })();
  const list = raw.filter(x => N(x.cnt) > 0);

  const title = isTag ? T_(lang, 'nav.tags', '标签') : T_(lang, 'nav.categories', '分类');
  const byName = String(ctx.sort || '') === 'name';
  const nameOf = (x) => String(isTag ? (x.name || x.tag || '') : (D.metaName(x, lang) || ''));
  const sorted = list.slice().sort((a, b) => {
    if (byName) return nameOf(a).localeCompare(nameOf(b), htmlLang(lang || 'zh'));
    return (N(b.cnt) - N(a.cnt)) || nameOf(a).localeCompare(nameOf(b), htmlLang(lang || 'zh'));
  });

  const base = P(lang) + (isTag ? '/tag' : '/category');
  const mk = (val, label) => `<a class="vd-sort-i" href="${esc(base + (val === 'count' ? '' : '?sort=' + val))}"`
    + ` role="button"${(val === 'count' ? !byName : byName) ? ' aria-current="true"' : ''}>${esc(label)}</a>`;
  const sortBar = list.length > 1
    ? `<div class="vd-sort" role="group" aria-label="${esc(T_(lang, 'ui.sort', '排序'))}">`
      + mk('count', T_(lang, 'ui.sort_count', '按数量')) + mk('name', T_(lang, 'ui.sort_name', '按名称'))
      + '</div>'
    : '';

  const html = sorted.length
    ? `<div class="vd-cloud">${sorted.map(x => {
      const href = isTag ? R.metaUrl(lang, 'tag', D.metaSlug(x, lang)) : R.metaUrl(lang, 'category', D.metaSlug(x, lang));
      return `<a href="${esc(href)}"><span>${esc(nameOf(x))}</span><b>${N(x.cnt)}</b></a>`;
    }).join('')}</div>`
    : empty(lang);

  const main = `<div class="vd-ph-row">
      <div class="vd-ph">
        <h1>${esc(title)}</h1>
        <span class="vd-ph-sub">${list.length} ${esc(isTag ? T_(lang, 'ui.tags_unit', '标签') : T_(lang, 'ui.cats_unit', '分类'))}</span>
      </div>
      ${sortBar}
    </div>
    ${html}`;

  return { body: shell(lang, isTag ? 'tags' : 'cats', main), title, noSide: true, canonical: ctx.origin + base };
}


function archivesOverview(ctx) {
  const { lang } = ctx;
  let rows = [];
  try {
    rows = D.open().prepare(`SELECT id, title, slug, content, published_at
      FROM contents WHERE status='publish' AND deleted_at IS NULL AND type='post'
      ORDER BY published_at DESC, id DESC`).all() || [];
  } catch (e) { rows = []; }

  const title = T_(lang, 'nav.archives', '归档');
  if (!rows.length) {
    return { body: shell(lang, 'archives', `<div class="vd-ph"><h1>${esc(title)}</h1></div>${empty(lang)}`), title, noSide: true };
  }

  const byYear = new Map();
  for (const r of rows) {
    const bj = T.bj ? T.bj(r.published_at) : '';
    const y = bj ? Number(bj.slice(0, 4)) : 0;
    if (!y) continue;
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(r);
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);

  const blocks = years.map(y => {
    const list = byYear.get(y);
    const items = list.map(r => `<a class="vd-arow" href="${esc(R.postUrl(lang, r.slug))}">
      <time datetime="${esc(String(r.published_at).replace(' ', 'T') + 'Z')}">${esc(shortDate(r.published_at))}</time>
      <span class="vd-arow-t">${esc(r.title)}</span>
    </a>`).join('');
    return `<section class="vd-year">
      <div class="vd-year-h"><h2>${y}</h2><span>${list.length} ${esc(T_(lang, 'ui.posts_unit', '篇'))}</span></div>
      ${items}
    </section>`;
  }).join('');

  const yrAsc = years.slice().sort((a, b) => a - b);
  const span = years.length > 1 ? (yrAsc[0] + ' – ' + yrAsc[yrAsc.length - 1]) : String(yrAsc[0] || '');
  const main = `<div class="vd-ph">
      <h1>${esc(title)}</h1>
      <span class="vd-ph-sub">${rows.length} ${esc(T_(lang, 'ui.posts_unit', '篇'))}${span ? ' · ' + esc(span) : ''}</span>
    </div>
    ${blocks}`;

  return { body: shell(lang, 'archives', main), title, noSide: true, canonical: ctx.origin + P(lang) + '/archives' };
}


function archivesList(ctx) {
  const { lang, year, month, page } = ctx;
  const d = D.listByArchive(year, month, lang, page);
  const base = P(lang) + '/archives/' + year + '/' + String(month).padStart(2, '0');
  const rows = d.rows.map(r => {
    let cats = [];
    try { cats = (D.metasOf(r.id, lang).cats) || []; } catch (e) {  }
    return postItem(lang, r, 0, cats);
  }).join('');
  const title = T_(lang, 'ui.ym_fmt', '{y} 年 {m} 月').replace('{y}', String(year)).replace('{m}', String(month));
  const main = `<div class="vd-ph">
      <h1>${esc(title)}</h1>
      ${d.total ? `<span class="vd-ph-sub">${d.total} ${esc(T_(lang, 'ui.posts_unit', '篇'))}</span>` : ''}
    </div>
    ${d.rows.length ? `<div class="vd-list">${rows}</div>` + pager(lang, base + '/', d.page, d.pages) : empty(lang)}`;
  return { body: shell(lang, 'archives', main), title, noSide: true, canonical: ctx.origin + base };
}


function search(ctx) {
  const { lang, q, page } = ctx;
  const d = D.search(q, lang, page);
  
  const base = P(lang) + '/search?q=' + encodeURIComponent(q || '');
  const hasQ = String(q || '').trim().length > 0;
  const searchPageUrl = k => base + (k > 1 ? '&page=' + k : '');

  const rows = d.rows.map(r => {
    let cats = [];
    try { cats = (D.metasOf(r.id, lang).cats) || []; } catch (e) {  }
    return postItem(lang, r, 0, cats);
  }).join('');

  const form = `<form class="vd-se" action="${esc(P(lang))}/search" method="get" role="search">
    <div class="vd-se-field">
      <input type="search" name="q" value="${esc(q || '')}" maxlength="80"${hasQ ? '' : ' autofocus'}
        placeholder="${esc(T_(lang, 'search.ph', '请输入关键字...'))}"
        aria-label="${esc(T_(lang, 'nav.search', '搜索'))}">
      <span class="vd-se-ic" aria-hidden="true">${ico('search', 16)}</span>
    </div>
    <button type="submit">${esc(T_(lang, 'nav.search', '搜索'))}</button>
  </form>`;

  const tips = `<div class="vd-se-tips">
    <p>${esc(T_(lang, 'search.tip1', '这是学茶网的站内搜索引擎，搜标题与正文。'))}</p>
    <p>${esc(T_(lang, 'search.tip2', '搜索多个关键词时用空格分隔，如「'))}<a href="${esc(P(lang))}/search?q=${encodeURIComponent(T_(lang, 'search.example', '古树 发酵'))}">${esc(T_(lang, 'search.example', '古树 发酵'))}</a>${esc(T_(lang, 'search.tip3', '」。'))}</p>
  </div>`;

  const tagList = (() => { try { return (D.allTags(lang) || []).filter(x => N(x.cnt) > 0).slice(0, 20); } catch (e) { return []; } })();
  const tagCloud = tagList.length ? `<div class="vd-se-tags">
    <p class="vd-se-sub">${esc(T_(lang, 'search.or_tags', '你也可以在下面的标签中试试运气'))}</p>
    <div class="vd-cloud">${tagList.map(x => `<a href="${esc(R.metaUrl(lang, 'tag', D.metaSlug(x, lang)))}"><span>${esc(x.name || x.tag)}</span><b>${N(x.cnt)}</b></a>`).join('')}</div>
  </div>` : '';

  const resultBlock = hasQ
    ? (d.rows.length
      ? `<div class="vd-list">${rows}</div>` + pager(lang, base, d.page, d.pages, searchPageUrl)
      : empty(lang, T_(lang, 'search.none', '没找到相关内容，换个词试试')))
    : '';

  const sub = hasQ
    ? T_(lang, 'search.result_for', '搜索结果') + '「' + q + '」· ' + (d.total || 0) + T_(lang, 'ui.posts_unit', '篇')
    : T_(lang, 'search.sub', '大浪淘沙始见金');

  const main = `<div class="vd-ph">
      <h1>${esc(T_(lang, 'nav.search', '搜索'))}</h1>
      <span class="vd-ph-sub">${esc(sub)}</span>
    </div>
    ${form}
    ${hasQ ? resultBlock : tips + tagCloud}`;

  return { body: shell(lang, 'search', main), title: T_(lang, 'nav.search', '搜索'), noSide: true, noindex: true };
}


function pagesList(ctx) {
  const { lang } = ctx;
  let rows = [];
  try {
    rows = D.open().prepare(`SELECT id,title,slug,excerpt FROM contents
      WHERE status='publish' AND deleted_at IS NULL AND type='page' ORDER BY "order", id`).all();
  } catch (e) { rows = []; }
  const title = T_(lang, 'nav.pages', '独立页面');
  const html = rows.length
    ? `<div class="vd-list">${rows.map(r => `<article class="vd-card">
        <div class="vd-card-bd" style="width:auto">
          <h2 class="vd-card-t"><a href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a></h2>
          ${r.excerpt ? `<p class="vd-card-x">${esc(r.excerpt)}</p>` : ''}
        </div>
      </article>`).join('')}</div>`
    : empty(lang);
  return { body: shell(lang, '', `<div class="vd-ph"><h1>${esc(title)}</h1></div>${html}`), title, noSide: true };
}

function linksPage(ctx) {
  const { lang } = ctx;
  let list = [];
  try {
    const raw = D.opt('links.json', '') || '';
    if (raw) list = JSON.parse(raw);
  } catch (e) { list = []; }
  const title = T_(lang, 'nav.links', '友链');
  const html = list.length
    ? `<div class="vd-cloud">${list.filter(x => x && x.url).map(x =>
      `<a href="${esc(x.url)}" target="_blank" rel="noopener"><span>${esc(x.name || x.url)}</span></a>`).join('')}</div>`
    : empty(lang, T_(lang, 'links.none', '还没有添加友链'));
  return { body: shell(lang, '', `<div class="vd-ph"><h1>${esc(title)}</h1></div>${html}`), title, noSide: true };
}

function notFound(ctx) {
  const { lang } = ctx;
  const main = `<div class="vd-ph"><h1>404</h1><span class="vd-ph-sub">${esc(T_(lang, 'err.notfound', '这个页面不存在'))}</span></div>
    <p class="vd-se-sub">${esc(T_(lang, 'err.notfound_alt', '看看'))}<a href="${esc(P(lang))}/" style="color:var(--vd-fg);text-decoration:underline">${esc(T_(lang, 'nav.home', '首页'))}</a>${esc(T_(lang, 'err.notfound_alt2', '吧'))}</p>`;
  return { body: shell(lang, '', main), title: '404', noSide: true, noindex: true };
}

function sitemapPage(ctx) {
  const { lang } = ctx;
  const months = (() => { try { return D.archiveMonths() || []; } catch (e) { return []; } })();
  const byYear = new Map();
  for (const m of months) {
    const y = N(m.y || m.year), mo = N(m.m || m.month);
    if (!y || !mo) continue;
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push({ m: mo, cnt: N(m.cnt) });
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  const blocks = years.map(y => `<section class="vd-year">
    <div class="vd-year-h"><h2>${y}</h2></div>
    ${byYear.get(y).sort((a, b) => a.m - b.m).map(x => `<a class="vd-arow" href="${esc(P(lang) + '/archives/' + y + '/' + String(x.m).padStart(2, '0'))}">
      <time>${String(x.m).padStart(2, '0')}</time><span class="vd-arow-t">${y}/${String(x.m).padStart(2, '0')} · ${x.cnt} ${esc(T_(lang, 'ui.posts_unit', '篇'))}</span>
    </a>`).join('')}
  </section>`).join('');
  const title = T_(lang, 'nav.sitemap', '站点地图');
  return { body: shell(lang, '', `<div class="vd-ph"><h1>${esc(title)}</h1></div>${blocks}`), title, noSide: true, canonical: ctx.origin + P(lang) + '/sitemap' };
}

module.exports = {
  home, single, postItem,
  metaList, metaIndex,
  archivesOverview, archivesList,
  search, pagesList, linksPage, notFound, sitemapPage,
};
