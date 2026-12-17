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


function resetWordCache() { _wordCache = null; }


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


function shortDate(s) {
  if (!s) return '';
  const bj = T.bj ? T.bj(s) : '';
  return bj ? bj.slice(5, 10) : '';
}


function kwords(lang, text, words) {
  const w = Number(words);
  const s = String(text || '').replace(/```[\s\S]*?```/g, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  const cn = (s.match(/[\u4e00-\u9fa5]/g) || []).length;
  const en = (s.match(/[a-zA-Z]+/g) || []).length;
  const n = (Number.isFinite(w) && w > 0) ? Math.round(w) : (cn + en);
  if (!n) return '';
  const k = n / 1000;
  const cu = T_(lang, 'ui.chars_unit', '字'), ku = T_(lang, 'ui.kchars_unit', '千字');
  return k < 1 ? Math.round(n) + ' ' + cu : (k.toFixed(1).replace(/\.0$/, '') + ' ' + ku);
}


function summaryOf(r, max) {
  const n = max || 190;
  const raw = String((r && (r.excerpt || r.description)) || '').trim();
  
  
  let t = String((r && r.content) || '');
  t = t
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
  
  if (raw && t.startsWith(raw.slice(0, Math.min(12, raw.length)))) {
    t = t.slice(Math.min(raw.length, t.length)).trim();
  }
  const merged = (raw && t) ? (raw + ' ' + t) : (raw || t);
  return merged.slice(0, n);
}


function firstImage(src) {
  const m = /!\[[^\]]*\]\(([^)\s]+)/.exec(String(src || ''));
  return m ? m[1] : '';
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
  } catch (e) {
    
    _coverIdx = {};
  }
  return _coverIdx;
}


function coverOf(r) {
  const slug = r && r.slug;
  if (!slug) return '';
  const e = coverIndex()[slug];
  if (!e) return '';
  if (e.inline) return e.inline;
  return '/uploads/covers/' + slug + '.svg';
}


function pager(lang, base, page, pages) {
  const p = N(page) || 1, n = N(pages) || 1;
  if (n <= 1) return '';
  const u = k => base + (k === 1 ? '' : 'page/' + k);
  const cur = t(lang, 'pg.current');
  const curLabel = (cur && cur !== 'pg.current') ? cur.replace('%d', p) : '第 ' + p + ' 页';
  const out = [];
  if (p > 1) out.push(`<a href="${esc(u(p - 1))}" rel="prev">←</a>`);
  const win = [];
  for (let k = 1; k <= n; k++) {
    if (k === 1 || k === n || Math.abs(k - p) <= 2) win.push(k);
  }
  let last = 0;
  for (const k of win) {
    if (last && k - last > 1) out.push('<span class="lm-pg-gap">…</span>');
    out.push(k === p
      ? `<span aria-current="page">${k}</span>`
      : `<a href="${esc(u(k))}">${k}</a>`);
    last = k;
  }
  if (p < n) out.push(`<a href="${esc(u(p + 1))}" rel="next">→</a>`);
  return `<nav class="lm-pager" aria-label="${esc(curLabel)}">${out.join('')}</nav>`;
}

function empty(lang, title) {
  return `<div class="lm-empty">${esc(title || T_(lang, 'list.empty', '还没有内容'))}</div>`;
}


function pageHead(title, sub) {
  return `<div class="lm-ph"><h1>${esc(title)}</h1>${sub ? `<p>${esc(sub)}</p>` : ''}</div>`;
}


function asideHtml(lang) {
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
    ? `<div class="lm-sb-stats">${stats.map(x => {
      const cell = `<b>${esc(String(x.n))}</b><i>${esc(x.label)}</i>`;
      return x.href
        ? `<a class="lm-sb-stat" href="${esc(x.href)}">${cell}</a>`
        : `<div class="lm-sb-stat">${cell}</div>`;
    }).join('')}</div>`
    : '';

  
  const rssIcon = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11a9 9 0 0 1 9 9"/><path d="M4 4a16 16 0 0 1 16 16"/><circle cx="5" cy="19" r="1"/></svg>';

  
  
  const host = (() => {
    const cfg = String(D.opt('site.host', '') || '').trim();
    if (cfg) return cfg;
    const env = String(process.env.PUBLIC_ORIGIN || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim();
    return env || 'xuecha.org';
  })();
  const siteLine = `<a class="lm-sb-site" href="${esc(P(lang))}/">
    <span>${esc(host)}</span>
    <span class="lm-sb-site-i" aria-hidden="true"><svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></span>
  </a>`;

  
  const who = `<div class="lm-sb-box lm-sb-card">
    <div class="lm-sb-who">
      <span class="lm-sb-av" aria-hidden="true">${esc(initial)}</span>
      <div>
        <span class="lm-sb-nm">${esc(nick)}</span>
        ${bio ? `<p class="lm-sb-bio" title="${esc(bio)}">${esc(bio)}</p>` : ''}
      </div>
    </div>
    ${statHtml}
    <a class="lm-sb-btn" href="${esc(P(lang))}/feed">${rssIcon}<span>${esc(T_(lang, 'ui.subscribe_rss', '订阅 RSS'))}</span></a>
    ${siteLine}
  </div>`;

  
  const recent = (() => { try { return D.latest(lang, 4) || []; } catch (e) { return []; } })();
  const recentHtml = recent.length ? `<div class="lm-sb-box">
    <h2 class="lm-sb-t">${esc(T_(lang, 'ui.recent', '最近文章'))}</h2>
    <div class="lm-sb-list">${recent.map(r => `<a class="lm-sb-i" href="${esc(R.postUrl(lang, r.slug))}">
      <span class="lm-sb-i-t">${esc(r.title)}</span>
      <span class="lm-sb-i-d">${esc(T.bj ? T.bj(r.published_at).slice(0, 10) : '')}</span>
    </a>`).join('')}</div>
  </div>` : '';

  
  const catHtml = cats.length ? `<div class="lm-sb-box">
    <h2 class="lm-sb-t">${esc(T_(lang, 'ui.categories', '分类'))}</h2>
    ${cats.slice(0, 8).map(x => `<a class="lm-sb-cat" href="${esc(R.metaUrl(lang, 'category', D.metaSlug(x, lang)))}">
      <span>${esc(D.metaName(x, lang))}</span><b>${N(x.cnt)}</b>
    </a>`).join('')}
  </div>` : '';

  
  const follow = (recentHtml || catHtml)
    ? `<div class="lm-sb-follow">${recentHtml}${catHtml}</div>`
    : '';

  return who + follow;
}


function postItem(lang, r, no, cats) {
  const href = R.postUrl(lang, r.slug);
  const img = coverOf(r);
  const sum = summaryOf(r, 190);
  const kw = kwords(lang, r.content, r.words);

  
  const bits = [];
  if (cats && cats.length) {
    bits.push(`<a href="${esc(R.metaUrl(lang, 'category', cats[0].urlSlug))}">${esc(cats[0].name)}</a>`);
  }
  if (r.published_at) bits.push(`<time datetime="${esc(String(r.published_at).replace(' ', 'T') + 'Z')}">${esc(shortDate(r.published_at))}</time>`);
  if (kw) bits.push(`<span>${esc(kw)}</span>`);
  const meta = bits.length ? `<div class="lm-meta">${bits.join('<span class="lm-dot">·</span>')}</div>` : '';

  return `<article class="lm-item${img ? '' : ' no-thumb'}">
  <div class="lm-item-txt">
    ${meta}
    <h2 class="lm-item-h"><a class="lm-item-t" href="${esc(href)}">${esc(r.title)}</a></h2>
    ${sum ? `<p class="lm-item-p">${esc(sum)}</p>` : ''}
  </div>
  ${img ? `<a class="lm-thumb" href="${esc(href)}" tabindex="-1" aria-hidden="true"><img src="${esc(img)}" alt="" loading="lazy" decoding="async"></a>` : ''}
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

  
  const srH1 = `<h1 class="lm-sr">${esc(isFirst ? L.siteName(lang) : t(lang, 'ui.articles') + ' · ' + page)}</h1>`;

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${srH1}
    ${d.rows.length
      ? `<div class="lm-list">${items}</div>` + pager(lang, base, d.page, d.pages)
      : empty(lang, t(lang, 'list.empty'))}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;

  return {
    body,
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

  const metaBits = [];
  if (nick) metaBits.push(`<span>${esc(nick)}</span>`);
  if (item.published_at) metaBits.push(`<time datetime="${esc(String(item.published_at).replace(' ', 'T') + 'Z')}">${esc(fmtDate(lang, item.published_at))}</time>`);
  const kw = kwords(lang, item.content, item.words);
  if (kw) metaBits.push(`<span>${esc(kw)}</span>`);
  if (N(item.views)) metaBits.push(`<span>${N(item.views)} ${esc(T_(lang, 'ui.views_unit', '次阅读'))}</span>`);
  const meta = metaBits.length ? `<div class="lm-post-meta">${metaBits.join('<span class="lm-dot">·</span>')}</div>` : '';

  const tags = metas.tags && metas.tags.length
    ? `<div class="lm-tags">${metas.tags.map(x => `<a class="lm-tag" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">#${esc(x.name)}</a>`).join('')}</div>`
    : '';

  
  const updated = item.updated_at && String(item.updated_at).slice(0, 10) !== String(item.published_at || '').slice(0, 10)
    ? `<span class="lm-dot">·</span><span>${esc(T_(lang, 'post.updated', '更新于'))} <time datetime="${esc(String(item.updated_at).replace(' ', 'T') + 'Z')}">${esc(fmtDate(lang, item.updated_at))}</time></span>`
    : '';
  const authorCard = `<div class="lm-author">
    <div class="lm-author-hd">
      <span class="lm-author-av" aria-hidden="true">${esc(nick.slice(0, 1).toUpperCase())}</span>
      <div class="lm-author-meta">
        <p class="lm-author-line">${esc(T_(lang, 'post.author', '本文作者'))} <b>${esc(nick)}</b></p>
        <p class="lm-author-when">
          <span>${esc(T_(lang, 'post.published', '发布于'))} <time datetime="${esc(String(item.published_at || '').replace(' ', 'T') + 'Z')}">${esc(fmtDate(lang, item.published_at))}</time></span>
          ${updated}
        </p>
      </div>
    </div>
    ${String(D.optL('blogger.bio', lang) || '').trim() ? `<p class="lm-author-bio">${esc(String(D.optL('blogger.bio', lang)).trim())}</p>` : ''}
  </div>`;

  
  const adj = (() => { try { return D.adjacentOf(item.id, lang) || {}; } catch (e) { return {}; } })();
  const navItem = (x, dir) => x
    ? `<a class="lm-pn-i lm-pn-${dir}" href="${esc(R.postUrl(lang, x.slug))}" rel="${dir === 'prev' ? 'prev' : 'next'}">
        <span class="lm-pn-dir">${dir === 'prev' ? '← ' + esc(T_(lang, 'post.prev', '上一篇')) : esc(T_(lang, 'post.next', '下一篇')) + ' →'}</span>
        <span class="lm-pn-t">${esc(x.title)}</span>
      </a>`
    : '';
  const pn = (adj.prev || adj.next)
    ? `<nav class="lm-pn" aria-label="${esc(T_(lang, 'post.prevnext', '上一篇 / 下一篇'))}">${navItem(adj.prev, 'prev')}${navItem(adj.next, 'next')}</nav>`
    : '';

  
  let cm = '';
  try {
    const s = COMMENTS.section({
      lang, item, me: ctx.me || null,
      flash: ctx.flash || '', paraN: (bodyHtml.match(/<p[\s>]/g) || []).length,
      cpage: ctx.cpage || 1, ipHash: ctx.ipHash || '',
      back: ctx.back || R.postUrl(lang, item.slug),
    });
    cm = s ? `<div class="lm-cm">${s}</div>` : '';
  } catch (e) {
    
    console.error('[liumo] comments', e && e.message);
    cm = '';
  }

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    <article class="lm-post">
      <header class="lm-post-hd">
        <h1 class="lm-post-h1">${esc(item.title)}</h1>
        ${meta}
      </header>
      <div class="lm-body">${bodyHtml}</div>
      ${tags}
      ${authorCard}
    </article>
    ${pn}
    ${cm}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;

  return {
    body,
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

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${pageHead(name, d.total ? d.total + ' ' + T_(lang, 'ui.posts_unit', '篇') : '')}
    ${d.rows.length ? `<div class="lm-list">${rows}</div>` + pager(lang, base, d.page, d.pages) : empty(lang, t(lang, 'list.empty'))}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;

  return { body, title: name, noSide: true, canonical: ctx.origin + base };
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
  const mk = (val, label) => `<a class="lm-sort-i" href="${esc(base + (val === 'count' ? '' : '?sort=' + val))}"`
    + ` role="button"${(val === 'count' ? !byName : byName) ? ' aria-current="true"' : ''}>${esc(label)}</a>`;
  const sortBar = list.length > 1
    ? `<div class="lm-sort" role="group" aria-label="${esc(T_(lang, 'ui.sort', '排序'))}">`
      + mk('count', T_(lang, 'ui.sort_count', '按数量'))
      + mk('name', T_(lang, 'ui.sort_name', '按名称'))
      + '</div>'
    : '';

  const html = sorted.length
    ? `<div class="lm-cloud">${sorted.map(x => {
      const nm = nameOf(x);
      const href = isTag ? R.metaUrl(lang, 'tag', D.metaSlug(x, lang)) : R.metaUrl(lang, 'category', D.metaSlug(x, lang));
      return `<a href="${esc(href)}"><span>${esc(nm)}</span><b>${N(x.cnt)}</b></a>`;
    }).join('')}</div>`
    : empty(lang);

  const sub = list.length + ' ' + (isTag ? T_(lang, 'ui.tags_unit', '标签') : T_(lang, 'ui.cats_unit', '分类'));

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    <div class="lm-ph-head">
      ${pageHead(title, sub)}
      ${sortBar}
    </div>
    ${html}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;

  
  return { body, title, noSide: true, canonical: ctx.origin + base };
}


function archivesOverview(ctx) {
  const { lang } = ctx;

  
  let rows = [];
  try {
    rows = D.open().prepare(`SELECT id, title, slug, content, published_at
      FROM contents WHERE status='publish' AND deleted_at IS NULL AND type='post'
      ORDER BY published_at DESC, id DESC`).all() || [];
  } catch (e) { rows = []; }

  if (!rows.length) {
    return {
      body: `<div class="lm-wrap"><main class="lm-main">${pageHead(T_(lang, 'nav.archives', '归档'), '')}${empty(lang)}<div class="lm-drawer">${asideHtml(lang)}</div></main><aside class="lm-aside">${asideHtml(lang)}</aside></div>`,
      title: T_(lang, 'nav.archives', '归档'), noSide: true,
    };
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
    const items = list.map(r => {
      const img = coverOf(r);
      
      return `<a class="lm-arow${img ? '' : ' no-thumb'}" href="${esc(R.postUrl(lang, r.slug))}">
        <time datetime="${esc(String(r.published_at).replace(' ', 'T') + 'Z')}">${esc(shortDate(r.published_at))}</time>
        <span class="lm-arow-t">${esc(r.title)}</span>
        ${img ? `<span class="lm-arow-thumb"><img src="${esc(img)}" alt="" loading="lazy" decoding="async"></span>` : ''}
      </a>`;
    }).join('');
    
    return `<section class="lm-year">
      <div class="lm-year-h"><h2>${y}</h2><span>${list.length} ${esc(T_(lang, 'ui.posts_unit', '篇'))}</span></div>
      <div class="lm-rows">${items}</div>
    </section>`;
  }).join('');

  
  const yrAsc = years.slice().sort((a, b) => a - b);
  const span = years.length > 1 ? (yrAsc[0] + ' – ' + yrAsc[yrAsc.length - 1]) : String(yrAsc[0] || '');
  const sub = rows.length + ' ' + T_(lang, 'ui.posts_unit', '篇') + (span ? ' · ' + span : '');

  
  const archHead = `<div class="lm-arch-ph">
    <h1 class="lm-sr">${esc(T_(lang, 'nav.archives', '归档'))}</h1>
    <h2>${esc(T_(lang, 'nav.archives', '归档'))}</h2>
    ${sub ? `<p>${esc(sub)}</p>` : ''}
  </div>`;

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${archHead}
    ${blocks}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;

  return { body, title: T_(lang, 'nav.archives', '归档'), noSide: true, canonical: ctx.origin + P(lang) + '/archives' };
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
  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${pageHead(title, d.total ? d.total + ' ' + T_(lang, 'ui.posts_unit', '篇') : '')}
    ${d.rows.length ? `<div class="lm-list">${rows}</div>` + pager(lang, base + '/', d.page, d.pages) : empty(lang)}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;
  return { body, title, noSide: true, canonical: ctx.origin + base };
}



function search(ctx) {
  const { lang, q, page } = ctx;
  const d = D.search(q, lang, page);
  const base = P(lang) + '/search?q=' + encodeURIComponent(q || '') + '&';

  const rows = d.rows.map(r => {
    let cats = [];
    try { cats = (D.metasOf(r.id, lang).cats) || []; } catch (e) {  }
    return postItem(lang, r, 0, cats);
  }).join('');

  
  const iconSearch = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';

  const form = `<form class="lm-se" action="${esc(P(lang))}/search" method="get" role="search">
    <div class="lm-se-field">
      <input type="search" name="q" value="${esc(q || '')}" maxlength="80" autofocus
        placeholder="${esc(T_(lang, 'search.ph', '请输入关键字...'))}"
        aria-label="${esc(T_(lang, 'nav.search', '搜索'))}">
      <span class="lm-se-ic" aria-hidden="true">${iconSearch}</span>
    </div>
    <button type="submit">${esc(T_(lang, 'nav.search', '搜索'))}</button>
  </form>`;

  
  const tips = `<div class="lm-se-tips">
    <p>${esc(T_(lang, 'search.tip1', '这是学茶网的站内搜索引擎，搜标题与正文。'))}</p>
    <p>${esc(T_(lang, 'search.tip2', '搜索多个关键词时用空格分隔，如「'))}<a href="${esc(P(lang))}/search?q=${encodeURIComponent(T_(lang, 'search.example', '古树 发酵'))}">${esc(T_(lang, 'search.example', '古树 发酵'))}</a>${esc(T_(lang, 'search.tip3', '」。'))}</p>
  </div>`;

  
  const tagList = (() => { try { return (D.allTags(lang) || []).filter(x => N(x.cnt) > 0).slice(0, 20); } catch (e) { return []; } })();
  const tagCloud = tagList.length ? `<div class="lm-se-tags">
    <p class="lm-se-sub">${esc(T_(lang, 'search.or_tags', '你也可以在下面的标签中试试运气'))}</p>
    <div class="lm-cloud">${tagList.map(x => `<a href="${esc(R.metaUrl(lang, 'tag', D.metaSlug(x, lang)))}"><span>${esc(x.name || x.tag)}</span><b>${N(x.cnt)}</b></a>`).join('')}</div>
  </div>` : '';

  
  const hasQ = String(q || '').trim().length > 0;
  const resultBlock = hasQ
    ? (d.rows.length
      ? `<div class="lm-list">${rows}</div>` + pager(lang, base, d.page, d.pages)
      : empty(lang, T_(lang, 'search.none', '没找到相关内容，换个词试试')))
    : '';

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    <h1 class="lm-sr">${esc(T_(lang, 'nav.search', '搜索'))}</h1>
    <div class="lm-arch-ph">
      <h2>${esc(T_(lang, 'nav.search', '搜索'))}</h2>
      <p>${esc(hasQ ? (T_(lang, 'search.result_for', '搜索结果') + '「' + q + '」· ' + (d.total || 0) + T_(lang, 'ui.posts_unit', '篇')) : T_(lang, 'search.sub', '大浪淘沙始见金'))}</p>
    </div>
    ${form}
    ${hasQ ? resultBlock : tips + tagCloud}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;

  return { body, title: T_(lang, 'nav.search', '搜索'), noSide: true, noindex: true };
}


function pagesList(ctx) {
  const { lang } = ctx;
  
  let rows = [];
  try {
    rows = D.open().prepare(`SELECT id,title,slug,excerpt FROM contents
      WHERE status='publish' AND deleted_at IS NULL AND type='page' ORDER BY "order", id`).all();
  } catch (e) { rows = []; }
  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${pageHead(T_(lang, 'nav.pages', '独立页面'), '')}
    ${rows.length ? `<div class="lm-list">${rows.map(r => `
      <article class="lm-item no-thumb"><div class="lm-item-txt">
        <h2 class="lm-item-h"><a class="lm-item-t" href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a></h2>
        ${r.description ? `<p class="lm-item-p">${esc(r.description)}</p>` : ''}
      </div></article>`).join('')}</div>` : empty(lang)}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;
  return { body, title: T_(lang, 'nav.pages', '独立页面'), noSide: true };
}

function linksPage(ctx) {
  const { lang } = ctx;
  
  let list = [];
  try {
    const raw = D.opt('links.json', '') || '';
    if (raw) list = JSON.parse(raw);
  } catch (e) { list = []; }

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${pageHead(T_(lang, 'nav.links', '友链'), '')}
    ${list.length ? `<div class="lm-cloud">${list.filter(x => x && x.url).map(x =>
      `<a href="${esc(x.url)}" target="_blank" rel="noopener"><span>${esc(x.name || x.url)}</span></a>`).join('')}</div>`
      : empty(lang, T_(lang, 'links.none', '还没有添加友链'))}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;
  return { body, title: T_(lang, 'nav.links', '友链'), noSide: true };
}

function notFound(ctx) {
  const { lang } = ctx;
  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${pageHead('404', T_(lang, 'err.notfound', '这个页面不存在'))}
    <p class="lm-item-p" style="font-size:14px">${esc(T_(lang, 'err.notfound_alt', '看看'))}<a href="${esc(P(lang))}/" style="color:var(--lm-accent)">${esc(T_(lang, 'nav.home', '首页'))}</a>${esc(T_(lang, 'err.notfound_alt2', '吧'))}</p>
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;
  return { body, title: '404', noSide: true, noindex: true };
}

function sitemapPage(ctx) {
  const { lang } = ctx;
  const months = D.archiveMonths() || [];
  const byYear = new Map();
  for (const m of months) {
    const y = N(m.y || m.year), mo = N(m.m || m.month);
    if (!y || !mo) continue;
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push({ m: mo, cnt: N(m.cnt) });
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  const blocks = years.map(y => `<section class="lm-year">
    <div class="lm-year-h"><h2>${y}</h2></div>
    ${byYear.get(y).sort((a, b) => a.m - b.m).map(x => `<a class="lm-arow" href="${esc(P(lang) + '/archives/' + y + '/' + String(x.m).padStart(2, '0'))}">
      <time>${String(x.m).padStart(2, '0')}</time><span class="lm-arow-t">${y}-${String(x.m).padStart(2, '0')}</span>
    </a>`).join('')}
  </section>`).join('');

  const body = `<div class="lm-wrap">
  <main class="lm-main">
    ${pageHead(T_(lang, 'nav.sitemap', '站点地图'), '')}
    ${blocks}
    <div class="lm-drawer">${asideHtml(lang)}</div>
  </main>
  <aside class="lm-aside">${asideHtml(lang)}</aside>
</div>`;
  return { body, title: T_(lang, 'nav.sitemap', '站点地图'), noSide: true, canonical: ctx.origin + P(lang) + '/sitemap' };
}

module.exports = {
  resetWordCache,
  home, single, postItem,
  metaList, metaIndex,
  archivesOverview, archivesList,
  search, pagesList, linksPage, notFound, sitemapPage,
};
