'use strict';

const path = require('path');
const D = require('./db');
const L = require('./layout');
const R = require('./route');
const COMMENTS = require('./comments');
const IMGDECO = require('./img-deco');
const T = require('./time');            
const { t, tn, langName, htmlLang } = require('./i18n');
const md = require('./md');
const { esc } = md;
const CH = require('./chrome');

const { ICON } = L;


const _themeViewCache = new Map();
function themeView(name) {
  const dir = require('./theme-css').layoutDir(D.opt('blog.layout', '') || 'laolv');
  if (!_themeViewCache.has(dir)) {
    let mod = null;
    try {
      mod = require(path.join(__dirname, '..', 'themes', dir, 'views.js'));
    } catch (e) {
      
      mod = null;
    }
    _themeViewCache.set(dir, mod);
  }
  const mod = _themeViewCache.get(dir);
  return mod && typeof mod[name] === 'function' ? mod[name] : null;
}

function resetThemeViewCache() { _themeViewCache.clear(); }

function fmtDate(lang, s) {
  if (!s) return '';
  const p = T.ymd(s);
  if (!p) return T.day(s) || '';
  const [y, m, d] = p;
  if (lang === 'zh' || lang === 'tw') return `${y}年${m}月${d}日`;
  const months = {
    en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
    ja: null, ko: null, fr: null, es: null, ru: null, ar: null,
  };
  if (lang === 'en') return `${months.en[m - 1]} ${d}, ${y}`;
  return `${T.day(s)}`;
}


function fmtDatePad(lang, s) {
  if (!s) return '';
  const p = T.ymd(s);
  if (!p) return T.day(s) || '';
  const [y, m, d] = p;
  const p2 = n => String(n).padStart(2, '0');
  if (lang === 'zh' || lang === 'tw') return `${y}年${p2(m)}月${p2(d)}日`;
  return fmtDate(lang, s);
}



function blogSlot(item, slot) {
  try {
    const P = require('./plugins');
    return P.render({
      pathname: '/' + String(item.slug || '') + '.html',
      content: String((item && item.content) || ''),
      title: String((item && item.title) || ''),
      lang: (item && item.lang) || 'zh',
      post: item,
    }, slot);
  } catch (e) {
    console.error('[views] 博客插件插槽失败 slot=' + slot + '：' + (e && e.message));
    return '';
  }
}

function readMinutes(text) {
  const n = String(text || '').replace(/\s+/g, '').length;
  return Math.max(1, Math.round(n / 400));
}

function fmtN(s, vals) {
  let i = 0;
  return String(s == null ? '' : s).replace(/%[ds]/g, () => {
    const v = vals[i++];
    return v === undefined || v === null ? '' : String(v);
  });
}

function pager(lang, baseUrl, page, pages) {
  if (!pages || pages <= 1) return '';
  const url = n => R.pageUrl(lang, baseUrl, n);
  const out = [];
  out.push(page > 1
    ? `<a href="${esc(url(page - 1))}" rel="prev">${esc(t(lang, 'ui.prev'))}</a>`
    : `<span>${esc(t(lang, 'ui.prev'))}</span>`);

  const set = new Set([1, pages]);
  for (let i = page - 2; i <= page + 2; i++) if (i >= 1 && i <= pages) set.add(i);
  const nums = [...set].sort((a, b) => a - b);
  let prev = 0;
  for (const n of nums) {
    if (prev && n - prev > 1) out.push('<span class="gap">…</span>');
    out.push(n === page ? `<span class="cur">${n}</span>` : `<a href="${esc(url(n))}">${n}</a>`);
    prev = n;
  }

  out.push(page < pages
    ? `<a href="${esc(url(page + 1))}" rel="next">${esc(t(lang, 'ui.next'))}</a>`
    : `<span>${esc(t(lang, 'ui.next'))}</span>`);
  return `<nav class="pager">${out.join('')}</nav>`;
}

function postItem(lang, r, no, cats) {
  
  const tv = themeView('postItem');
  if (tv) return tv(lang, r, no, cats);

  
  const chip = cats && cats.length
    ? cats.map(c => `<a class="chip" href="${esc(R.metaUrl(lang, 'category', c.urlSlug))}">${esc(c.name)}</a>`).join(' ')
    : '';
  const BLOGGER = L.bloggerOf(lang);
  const nick = BLOGGER.nick;
  const initial = BLOGGER.initial;

  return `<article class="post">
  <div class="post-top"><span class="post-no">${String(no).padStart(2, '0')}</span>${chip}</div>
  <h2><a href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a></h2>
  ${r.excerpt ? `<p class="post-excerpt">${esc(r.excerpt)}</p>` : ''}
  <div class="post-meta">
    <span class="avatar-sm">${esc(initial)}</span>
    <span>${esc(nick)}</span><span class="dot">·</span>
    <span>${esc(fmtDate(lang, r.published_at))}</span>
    <a class="read-more" href="${esc(R.postUrl(lang, r.slug))}">${esc(t(lang, 'ui.read'))}</a>
  </div>
</article>`;
}


const HOME_ALIAS = {
  'home.hero_badge': 'xuecha.hero_badge',
  'home.hero_title': 'xuecha.hero_title',
  'home.hero_desc': 'xuecha.hero_subtitle',
  'home.btn1_text': 'xuecha.hero_btn1_text',
  'home.btn2_text': 'xuecha.hero_btn2_text',
  'home.docs_section_title': 'xuecha.docs_section_title',
  'home.docs_sidebar_title': 'xuecha.docs_sidebar_title',
  'home.more_articles': 'xuecha.more_articles',
};

function optHome(name, lang) {
  
  const alias = HOME_ALIAS[name];
  if (lang && lang !== 'zh') {
    const own = D.opt(name + '_' + lang, '');
    if (own) return String(own);
    if (alias) {
      const a = D.opt(alias + '_' + lang, '');
      if (a) return String(a);
    }
  }
  if (alias) {
    const zhAlias = D.opt(alias, '');
    if (zhAlias) return String(zhAlias);
  }
  return String(D.opt(name, '') || '');
}


function optFeatures(lang) {
  
  if (lang && lang !== 'zh') {
    const out = [];
    for (let i = 1; i <= 8; i++) {
      const tt = String(D.opt('xuecha.feature_' + i + '_title_' + lang, '') || '').trim();
      if (!tt) continue;
      out.push({ t: tt, d: String(D.opt('xuecha.feature_' + i + '_desc_' + lang, '') || '') });
    }
    if (out.length) return out;
  }
  const raw = String(D.opt('home.features', '') || '');
  if (raw) {
    try {
      const j = JSON.parse(raw);
      if (Array.isArray(j)) {
        const ok = j.filter(x => x && x.t);
        if (ok.length) return ok;
      }
    } catch (e) {  }
  }
  return [];
}

function docsHome(ctx) {
  const { lang } = ctx;
  const P = R.prefix(lang);

  const logo = String(D.opt('site.logo', '') || '').trim();
  const badge = optHome('home.hero_badge', lang).trim();
  const title = (optHome('home.hero_title', lang) || L.siteName(lang)).trim();
  const desc = (optHome('home.hero_desc', lang) || L.siteSub(lang)).trim();

  
  const btn = (n) => {
    const txt = optHome('home.btn' + n + '_text', lang).trim();
    const url = String(D.opt('home.btn' + n + '_url', '') || '').trim();
    if (!txt || !url) return '';
    const ext = /^https?:/i.test(url) ? ' target="_blank" rel="noopener"' : '';
    return `<a class="btn${n === 1 ? ' btn-primary' : ' btn-secondary'}" href="${esc(url)}"${ext}>${esc(txt)}</a>`;
  };

  const hero = `<section class="hero-section">
  <div class="hero-container">
    <div class="hero-content">
      <div class="hero-text">
        ${badge ? `<span class="hero-badge">${esc(badge)}</span>` : ''}
        <h1 class="hero-title">${esc(title)}</h1>
        ${desc ? `<p class="hero-description">${esc(desc)}</p>` : ''}
        ${(btn(1) || btn(2)) ? `<div class="hero-actions">${btn(1)}${btn(2)}</div>` : ''}
      </div>
    </div>
    ${logo ? `<div class="hero-logo"><img src="${esc(logo)}" alt="${esc(L.siteName(lang))}" class="logo-image" width="300" height="300" loading="eager"></div>` : ''}
  </div>
</section>`;

  
  const feats = optFeatures(lang);
  const features = feats.length
    ? `<section class="features-section">
  <div class="features-container">
    <div class="features-grid">${feats.map(f =>
      `<div class="feature-item"><h3 class="feature-title">${esc(f.t)}</h3>`
      + (f.d ? `<p class="feature-description">${esc(f.d)}</p>` : '') + '</div>').join('')}</div>
  </div>
</section>`
    : '';

  const N = D.num('theme.options.docs_nav_n', 60) || 60;
  const cats = D.categories(lang).filter(c => c.cnt > 0);

  
  const tree = cats.map((c, i) => {
    
    const rows = D.topByMeta(c.id, lang, N, { asc: true });
    if (!rows.length) return '';
    return `<div class="tree-node">
  <details class="node-details"${i === 0 ? ' open' : ''}>
    <summary class="node-content">
      <span class="node-toggle" aria-hidden="true">▾</span>
      <span class="node-label"><span class="node-name">${esc(c.name)}</span><span class="node-count">${c.cnt}</span></span>
    </summary>
    <ul class="tree-children">${rows.map(r =>
      `<li class="tree-leaf"><div class="leaf-content"><span class="leaf-spacer"></span><div class="leaf-label">`
      + `<a class="leaf-link" href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a></div></div></li>`).join('')}</ul>
  </details>
</div>`;
  }).join('');

  
  const per = Math.max(1, D.num('theme.options.cat_index_n', 10) || 10);
  const pool = [];
  cats.forEach(c => {
    const rows = D.topByMeta(c.id, lang, 99, { asc: true });
    rows.forEach(r => {
      if (!pool.find(x => Number(x.id) === Number(r.id))) pool.push({ ...r, cat: c });
    });
  });
  pool.sort((a, b) => String(a.published_at).localeCompare(String(b.published_at)));
  const items = pool.slice(0, per);
  const list = items.map((r, i) => {
    const mm = D.metasOf(r.id, lang);
    const tags = mm.tags.map(x => `<i class="doc-list-tag">#${esc(x.name)}</i>`).join('');
    return `<a class="doc-list-item" href="${esc(R.postUrl(lang, r.slug))}">
  <span class="doc-list-index">${String(i + 1).padStart(2, '0')}</span>
  <span class="doc-list-main">
    <span class="doc-list-title">${esc(r.title)}</span>
    <span class="doc-list-meta"><i class="doc-list-cat">${esc(r.cat.name)}</i>${tags}</span>
  </span>
  <span class="doc-list-arrow" aria-hidden="true">→</span>
</a>`;
  }).join('');

  const docs = (tree || list)
    ? `<section class="docs-section">
  <div class="docs-section-inner">
    <h2 class="docs-section-title">${esc(t(lang, 'ui.articles'))}</h2>
    <div class="docs-home-grid">
      <aside class="docs-sidebar" id="docs-sidebar">
        <div class="sidebar-content">
          <div class="sidebar-section">
            <h3 class="sidebar-title">${esc(t(lang, 'ui.articles'))}</h3>
            <div class="docs-tree">${tree}</div>
          </div>
        </div>
      </aside>
      <div class="docs-content">
        <div class="doc-list">${list}</div>
        <a class="doc-list-more" href="${esc(P + '/category/')}">${esc(t(lang, 'nav.category'))} →</a>
      </div>
    </div>
  </div>
</section>`
    : '';

  return `<div class="home">${hero}${features}${docs}</div>`;
}

function home(ctx) {
  
  const tv = themeView('home');
  if (tv) return tv(ctx);

  const { lang, page } = ctx;
  const d = D.listPosts(lang, page);
  const isFirst = page === 1;
  const base = R.prefix(lang) + '/';

  const pgOf = t(lang, 'pg.page_of', { p: page });
  const pageLabel = pgOf.indexOf('pg.page_of') === -1 ? pgOf : '第 ' + page + ' 页';

  
  const curLayout = require('./theme-css').layoutDir(D.opt('blog.layout', '') || 'laolv');
  const homeStyle = String(D.opt('blog.home_style', '') || (curLayout === 'teadoc' ? 'docs' : 'list'));
  const docsStyle = homeStyle === 'docs';

  if (docsStyle && isFirst) {
    return {
      body: docsHome(ctx),
      title: '',
      pageType: 'home-docs',
      
      noSide: true,
      canonical: ctx.origin + base,
    };
  }

  
  const customStyle = String(D.opt('blog.home_style', '') || '');
  if (isFirst && /^[a-z][a-z0-9_-]{2,19}$/.test(customStyle) && customStyle !== 'kangri') {
    try {
      const CV = require('./' + customStyle + '-pages');
      if (CV && typeof CV.homeView === 'function') {
        const v = CV.homeView(ctx);
        if (v && v.body) return v;
      }
    } catch (e) {
      
      console.error('[views] home_style=' + customStyle + ' 的首页视图加载失败，回落列表首页：'
        + (e && e.message));
    }
  }
  if (isFirst && customStyle === 'kangri') {
    try {
      const KV = require('./kangri-pages');
      if (KV && typeof KV.homeView === 'function') {
        const v = KV.homeView(ctx);
        if (v && v.body) return v;
      }
    } catch (e) {  }
  }

  const head = isFirst
    ? `<div class="page-head"><h1>${esc(L.siteName(lang))}</h1><p>${esc(L.siteSub(lang))}</p></div>`
    : `<div class="page-head"><h1>${esc(t(lang, 'ui.articles'))}</h1><p>${esc(pageLabel)}</p></div>`;

  if (!d.rows.length) {
    return { body: head + L.empty(lang, t(lang, 'list.empty'), t(lang, 'list.empty_alt')), title: '' };
  }

  const items = d.rows.map((r, i) => {
    const m = D.metasOf(r.id, lang);
    return postItem(lang, r, (page - 1) * d.perPage + i + 1, m.cats);
  }).join('\n');

  return {
    body: head + `<div class="posts">${items}</div>` + pager(lang, base, d.page, d.pages),
    title: isFirst ? '' : t(lang, 'ui.articles') + ' · ' + page,
    canonical: ctx.origin + (isFirst ? base : base + 'page/' + page),
  };
}


function subBar(ctx, lang, item) {
  try {
    return require('./subscribe-views').bar({
      subDone: ctx.subDone || '',
      back: R.postUrl(lang, item.slug),
    });
  } catch (e) {
    console.error('[views] subscribe bar', e && e.message);
    return '';
  }
}

function readerBar(ctx, item) {
  const { lang } = ctx;
  const back = R.postUrl(lang, item.slug);
  const flash = ctx.favFlash === 'ok' ? `<span class="fav-tip ok">${esc(t(lang, 'uc.fav_added'))}</span>`
    : ctx.favFlash === 'off' ? `<span class="fav-tip">${esc(t(lang, 'uc.fav_remove'))}</span>` : '';

  if (!ctx.me) {
    return `<div class="reader-bar" id="fav-bar">
  <a class="fav-btn" href="/login?back=${esc(encodeURIComponent(back))}">${esc(t(lang, 'post.login_cta'))}</a>
  <span class="reader-hint">${esc(t(lang, 'uc.guest_tip'))}</span>
</div>`;
  }

  return `<div class="reader-bar" id="fav-bar">
  <form class="fav-form" method="post" action="${esc(R.prefix(lang))}/my/favorite">
    <input type="hidden" name="content_id" value="${item.id}">
    <input type="hidden" name="back" value="${esc(back)}">
    <button class="fav-btn${ctx.fav ? ' on' : ''}" type="submit"
            aria-pressed="${ctx.fav ? 'true' : 'false'}">
      <svg viewBox="0 0 20 20" width="15" height="15" fill="${ctx.fav ? 'currentColor' : 'none'}"
           stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
        <path d="M5 3h10a1 1 0 0 1 1 1v13l-6-3.6L4 17V4a1 1 0 0 1 1-1z"/>
      </svg>
      ${esc(ctx.fav ? t(lang, 'post.fav_on') : t(lang, 'post.fav_off'))}
    </button>
  </form>
  ${flash}
  <a class="reader-link" href="${esc(R.prefix(lang) + '/my/notes')}">${esc(t(lang, 'uc.my_notes'))}</a>
  <a class="reader-link" href="${esc(R.prefix(lang) + '/my/favorites')}">${esc(t(lang, 'uc.my_fav'))}</a>
</div>`;
}



const FACT_ORDER_PERSON = ['life', 'birth', 'death', 'home', 'role', 'rank', 'unit', 'org',
  'battle', 'time', 'place', 'force', 'result', 'died', 'founded', 'alias', 'note'];
const FACT_ORDER_EVENT = ['time', 'place', 'org', 'unit', 'force', 'result', 'died',
  'founded', 'life', 'birth', 'death', 'home', 'role', 'rank', 'battle', 'alias', 'note'];
const FACT_LABEL = {
  life: '生卒', birth: '生年', death: '卒年', home: '籍贯', role: '主要职务',
  rank: '军衔', unit: '所属部队', org: '所属', battle: '参与战役', time: '时间',
  place: '地点', force: '兵力', result: '结果', died: '殉国', founded: '成立',
  alias: '别称', note: '备注',
};

function factCard(item) {
  const it = item || {};
  if (String(it.type || '') === 'page') return '';
  let f = {};
  try { f = D.factsOf(it.id) || {}; } catch (e) { return ''; }
  const isPerson = !!(f.life || f.birth || f.died || f.home);
  const ORDER = isPerson ? FACT_ORDER_PERSON : FACT_ORDER_EVENT;
  const keys = ORDER.filter(k => f[k]);
  for (const k of Object.keys(f)) if (!ORDER.includes(k) && f[k]) keys.push(k);
  if (!keys.length) return '';
  const rows = keys.map(k =>
    `<div class="kg-fact-r"><dt>${esc(FACT_LABEL[k] || k)}</dt><dd>${esc(f[k])}</dd></div>`).join('');
  return `<dl class="kg-fact">${rows}</dl>`;
}

function single(ctx) {
  
  const tv = themeView('single');
  if (tv) return tv(ctx);

  const { lang, item } = ctx;
  const html = md.render(item.content || '');
  const m = D.metasOf(item.id, lang);
  const nick = L.bloggerOf(lang).nick;

  const heads = [];
  const htmlDecorated = IMGDECO.decorate(html);
  const htmlWithIds = htmlDecorated.replace(/<(h2|h3)([^>]*)>([\s\S]*?)<\/\1>/g, (m0, tag, attrs, inner) => {
    const text = nmdText(inner);
    if (!text) return m0;                       
    const id = anchorId(text, heads.length);
    heads.push({ id, text, lv: tag === 'h3' ? 3 : 2 });
    const clean = attrs.replace(/\s+id="[^"]*"/g, '');
    return `<${tag}${clean} id="${id}">${inner}</${tag}>`;
  });

  
  const htmlFinal = (heads.length === 0)
    ? htmlWithIds.replace(/<p>\s*<strong>([^<]{1,40})<\/strong>\s*<\/p>/g, (m0, raw) => {
      const text = nmdText(raw);
      if (!text) return m0;
      const id = anchorId(text, heads.length);
      heads.push({ id, text, lv: 2 });
      return `<p class="doc-h" id="${id}"><strong>${raw}</strong></p>`;
    })
    : htmlWithIds;

  const tocItems = heads.map(h =>
    `<li class="toc-l${h.lv}"><a href="#${h.id}" data-toc="${h.id}">${esc(h.text)}</a></li>`).join('');

  
  
  const isDoc = require('./theme-css').layoutDir(D.opt('blog.layout', '') || 'laolv') === 'teadoc';
  const toc = heads.length
    ? (isDoc
      ? `<nav class="article-toc" aria-label="${esc(t(lang, 'post.toc'))}">
  <span class="toc-cap">${esc(t(lang, 'post.toc'))}</span>
  <ul>${tocItems}</ul>
</nav>`
      : `<nav class="toc" aria-label="${esc(t(lang, 'post.toc'))}">
  <div class="toc-title">${esc(t(lang, 'post.toc'))}</div>
  <ol class="toc-list">${tocItems}</ol>
</nav>`)
    : '';

  const tocMobile = heads.length >= 2
    ? `<details class="toc-m">
  <summary>${esc(t(lang, 'post.toc'))}<span class="toc-m-n">${heads.length}</span></summary>
  <ol class="toc-list">${tocItems}</ol>
</details>`
    : '';

  
  const isDocLayout = isDoc;
  const dtAttr = item.published_at ? T.bj(item.published_at).replace(' ', 'T') + '+08:00' : '';
  const mins = readMinutes(md.plain(html));

  
  const meta = isDocLayout
    ? `<div class="art-meta">
  <span class="art-meta-item"><time datetime="${esc(dtAttr)}">${esc(fmtDatePad(lang, item.published_at))}</time></span>
  ${m.cats.length ? `<span class="dot">·</span><span class="art-meta-item">${m.cats.map(c =>
      `<a class="art-meta-c" href="${esc(R.metaUrl(lang, 'category', c.urlSlug))}">${esc(c.name)}</a>`).join(' ')}</span>` : ''}
  <span class="dot">·</span><span class="art-meta-item"><span class="art-meta-r">${esc(t(lang, 'post.read_min', { n: mins }) || ('约 ' + mins + ' 分钟阅读'))}</span></span>
  ${m.tags.length ? `<span class="dot">·</span><span class="art-meta-item meta-tags">${m.tags.map(x =>
      `<a class="art-meta-t" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">#${esc(x.name)}</a>`).join('')}</span>` : ''}
</div>`
    : `<div class="art-meta">
  <span class="art-meta-a">${esc(nick)}</span>
  <span class="dot">·</span>
  <time datetime="${esc(dtAttr)}">${esc(fmtDate(lang, item.published_at))}</time>
  ${item.views ? `<span class="dot">·</span><span class="art-meta-v">${item.views}</span>` : ''}
</div>`;

  
  const tags = (!isDocLayout && m.tags.length)
    ? `<div class="art-tags"><span class="art-tags-k">${esc(t(lang, 'ui.tags_label'))}</span>${m.tags.map(x =>
      `<a class="tag" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">${esc(x.name)}</a>`).join('')}</div>`
    : '';

  const leftInner = L.sideLeftInner({
    ...ctx, sideType: 'post',
    curCatIds: m.cats.map(c => c.id),
  }, 'post');
  const rightInner = L.sideRightInner({ ...ctx, sideType: 'post' }, 'post');

  
  
  const tocDefault = require('./theme-css').layoutDir(D.opt('blog.layout', '') || 'laolv') === 'teadoc' ? 'right' : 'left';
  const tocSide = String(D.opt('theme.toc_side', '') || tocDefault) === 'right' ? 'right' : 'left';

  
  const adj = (isDoc && item.type === 'post') ? D.adjacentOf(item.id, lang) : { prev: null, next: null };
  const adjHtml = (adj.prev || adj.next)
    ? `<nav class="adjacent" aria-label="${esc(t(lang, 'post.toc'))}">
  ${adj.prev ? `<a class="adj-prev" href="${esc(R.postUrl(lang, adj.prev.slug))}"><b>${esc(t(lang, 'post.prev'))}</b><span>${esc(adj.prev.title)}</span></a>` : '<span class="adj-gap"></span>'}
  ${adj.next ? `<a class="adj-next" href="${esc(R.postUrl(lang, adj.next.slug))}"><b>${esc(t(lang, 'post.next'))}</b><span>${esc(adj.next.title)}</span></a>` : '<span class="adj-gap"></span>'}
</nav>`
    : '';
  const reader = item.type === 'page' ? '' : readerBar(ctx, item);

  
  const rightHtml = [tocSide === 'right' ? toc : '', rightInner]
    .filter(Boolean).join('\n');
  const leftHtml = (tocSide === 'left' ? toc : '') + leftInner;

  const commentsHtml = (() => {
    const paraN = (htmlWithIds.match(/<p[\s>]/g) || []).length;
    try {
      return COMMENTS.section({
        lang, item, me: ctx.me || null,
        flash: ctx.flash || '', paraN,
        cpage: ctx.cpage || 1,
        ipHash: ctx.ipHash || '',
        back: ctx.back || R.postUrl(lang, item.slug),
      });
    } catch (e) {
      console.error('[views] comments', e && e.message);
      return '';     
    }
  })();

  
  const intro = item.type === 'page'
    ? (() => {
      const raw = String(D.optL('page.intro_' + item.slug, lang) || D.opt('page.intro_' + item.slug, '') || '').trim();
      if (!raw) return '';
      
      const paras = raw.split(/\n{2,}/).map(s => s.trim()).filter(Boolean)
        .map(s => `<p>${esc(s).replace(/\n/g, '<br>')}</p>`).join('');
      return `<div class="art-intro">${paras}</div>`;
    })()
    : '';

  const body = `<div class="article-wrap${rightHtml ? ' with-r' : ''}">
  <aside class="side side-l">
    ${leftHtml}
  </aside>
  <article class="article">
    <div class="article-inner">
      <header class="art-head">
        ${(!isDocLayout && m.cats.length) ? `<div class="art-cats">${m.cats.map(c =>
          `<a class="chip" href="${esc(R.metaUrl(lang, 'category', c.urlSlug))}">${esc(c.name)}</a>`).join('')}</div>` : ''}
        <h1>${esc(item.title)}</h1>
        ${meta}
      </header>
      ${factCard(item)}
      ${intro}
      ${tocMobile}
      <div class="article-content">${htmlFinal}</div>
      ${blogSlot({ ...item, content: htmlFinal, lang }, 'blog:after')}
      ${adjHtml}
      ${tags}
      ${reader}
      ${subBar(ctx, lang, item)}
      ${commentsHtml}
    </div>
  </article>
  ${rightHtml ? `<aside class="article-side side">${rightHtml}${blogSlot({ ...item, content: htmlFinal, lang }, 'blog:single')}</aside>` : blogSlot({ ...item, content: htmlFinal, lang }, 'blog:single')}
</div>`;

  
  const bodyWithTools = isDocLayout ? body + L.readingTools(lang) : body;

  return {
    body: bodyWithTools,
    title: item.title,
    desc: item.excerpt || item.description || md.plain(html).slice(0, 150),
    isPost: true,
    pageType: item.type === 'page' ? 'page' : 'post',
    noSide: true,   
    ogImage: firstImage(item.content),
    canonical: ctx.origin + R.postUrl(lang, item.slug),
  };
}

function anchorId(text, i) {
  const s = String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '-')
    .replace(/[!-/:-@[-`{-~。，、【】（）《》？！：；""'']/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  
  return s || 'h2-' + (i + 1);
}


function nmdText(s) {
  return String(s).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").trim();
}


function firstImage(src) {
  const m = /!\[[^\]]*\]\(([^)\s]+)/.exec(String(src || ''));
  return m ? m[1] : '';
}


function metaList(ctx) {
  
  const tv = themeView('metaList');
  if (tv) return tv(ctx);

  const { lang, meta, type, page } = ctx;
  const name = D.metaName(meta, lang);
  const d = D.listByMeta(meta.id, lang, page);
  const key = type === 'tag' ? 'tt.tag' : 'tt.category';
  const title = t(lang, key).replace('%s', name);
  const base = R.metaUrl(lang, type, D.metaSlug(meta, lang));

  
  const head = `<h1 class="sr-only">${esc(title)}</h1>`;
  if (!d.rows.length) return { body: `<div class="page-head"><h1>${esc(title)}</h1></div>` + L.empty(lang, t(lang, 'list.empty'), t(lang, 'list.empty_alt')), title };

  
  const items = d.rows.map((r, i) => {
    let cats = [];
    try { cats = D.metasOf(r.id, lang).cats || []; } catch (e) { cats = []; }
    return postItem(lang, r, (page - 1) * d.perPage + i + 1, cats);
  }).join('\n');
  const out2 = {
    body: head + `<div class="posts">${items}</div>` + pager(lang, base, d.page, d.pages),
    title, sideType: type, canonical: ctx.origin + base,
    
    curMeta: { type, id: meta.id },
  };
  
  try {
    const KM = require('./kg-side-meta');
    const side = KM.forMeta(D, (k) => t(lang, k), { type, meta });
    if (side) { out2.sideLeftHtml = side.left; out2.sideRightHtml = side.right; }
  } catch (e) {  }
  return out2;
}



function metaIndex(ctx) {
  
  const tv = themeView('metaIndex');
  if (tv) return tv(ctx);

  const { lang, type } = ctx;
  const isTag = type === 'tag';
  const rows = isTag ? D.allTags(lang) : D.categories(lang).filter(c => c.cnt > 0);
  const title = t(lang, isTag ? 'nav.tags' : 'nav.category');
  const head = `<div class="page-head"><h1>${esc(title)}</h1><p>${rows.length} ${esc(t(lang, isTag ? 'ui.tag_unit' : 'ui.cat_unit'))}</p></div>`;
  if (!rows.length) return { body: head + L.empty(lang, t(lang, 'list.empty')), title };

  
  const N = D.num('theme.options.cat_index_n', 10) || 10;

  const body = isTag
    ? tagCloud(lang, rows)
    : rows.map(c => {
      const top = D.topByMeta(c.id, lang, N);
      const more = c.cnt > top.length;
      const list = top.map(r => `<li><a href="${esc(R.postUrl(lang, r.slug))}">
      <span class="ci-t">${esc(r.title)}</span>
      <time class="ci-d" datetime="${esc(r.published_at ? T.bj(r.published_at).replace(' ', 'T') + '+08:00' : '')}">${esc(fmtDate(lang, r.published_at))}</time>
    </a></li>`).join('');
      const base = R.metaUrl(lang, 'category', c.urlSlug);
      return `<section class="cat-sec">
  <div class="cat-sec-head">
    <h2 class="cat-sec-n"><a href="${esc(base)}">${esc(c.name)}</a></h2>
    <span class="cat-sec-c">${c.cnt} ${esc(t(lang, 'ui.posts_unit'))}</span>
    ${more ? `<a class="cat-sec-more" href="${esc(base)}">${esc(t(lang, 'ui.more'))} <span aria-hidden="true">→</span></a>` : ''}
  </div>
  <ol class="cat-sec-list">${list}</ol>
</section>`;
    }).join('');

  
  const out = { body: head + `<div class="cat-index">${body}</div>`, title, sideType: isTag ? 'tag' : 'category', canonical: ctx.origin + R.prefix(lang) + '/' + (isTag ? 'tag' : 'category') + '/' };
  try {
    const KM = require('./kg-side-meta');
    const side = KM.forMeta(D, (k) => t(lang, k), { type, meta: null });
    if (side) { out.sideLeftHtml = side.left; out.sideRightHtml = side.right; }
  } catch (e) {  }
  return out;
}


function tagCloud(lang, rows) {
  const chip = (x) => `<a class="tag n${Math.min(5, Math.max(2, Math.ceil(x.cnt / Math.max(1, rows[0].cnt) * 5)))}" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">${esc(x.name)} <span class="tag-n">${x.cnt}</span></a>`;
  if (rows.length <= 120) {
    return `<div class="tags tags-page">${rows.map(chip).join('')}</div>`;
  }
  const tiers = [
    { key: 'hot', min: 20, label: t(lang, 'tag.hot'), open: true },
    { key: 'mid', min: 8, max: 19, label: t(lang, 'tag.mid'), open: false },
    { key: 'low', min: 3, max: 7, label: t(lang, 'tag.low'), open: false },
    { key: 'one', min: 1, max: 2, label: t(lang, 'tag.one'), open: false },
  ];
  const groups = tiers.map(t => ({
    ...t,
    items: rows.filter(x => x.cnt >= t.min && (t.max === undefined || x.cnt <= t.max)),
  })).filter(g => g.items.length);

  
  return `<div class="tag-tiers">${groups.map(g => `<details class="tag-tier"${g.open ? ' open' : ''}>
  <summary class="tag-tier-h"><span class="tag-tier-t">${esc(g.label)}</span><span class="tag-tier-n">${esc(tn(lang, 'tag.count', g.items.length))}</span></summary>
  <div class="tags tags-page">${g.items.map(chip).join('')}</div>
</details>`).join('')}</div>`;
}


function sitemapPage(ctx) {
  
  const tv = themeView('sitemapPage');
  if (tv) return tv(ctx);

  const { lang, origin } = ctx;
  const p = R.prefix(lang);

  
  const posts = D.listPosts(lang, 1, { perPage: 100000 }).rows;
  const cats = D.categories(lang).filter(c => c.cnt > 0);
  const tags = D.allTags(lang);
  const pages = D.open().prepare(`SELECT title, slug FROM contents
    WHERE ${D.PUB()} AND type='page' ORDER BY "order", id`).all();
  const langs = D.languages();

  const title = t(lang, 'ft.sitemap');
  const link = (href, text) => `<a href="${esc(href)}">${esc(text)}</a>`;

  const sec = (h, inner) => `<section class="sm-sec"><h2 class="sm-h">${esc(h)}</h2>${inner}</section>`;

  
  const mainList = `<ul class="sm-l">
  <li>${link(p + '/', t(lang, 'nav.home'))}</li>
  <li>${link(p + '/category/', t(lang, 'nav.category'))}</li>
  <li>${link(p + '/tag/', t(lang, 'nav.tags'))}</li>
  <li>${link(p + '/archives/', t(lang, 'nav.archive'))}</li>
  ${pages.length ? `<li>${link(p + '/pages/', t(lang, 'tt.pages'))}</li>` : ''}
  <li>${link(p + '/links', t(lang, 'lk.title'))}</li>
  <li>${link(p + '/search', t(lang, 'nav.search'))}</li>
</ul>`;

  
  const catsList = cats.length
    ? `<ul class="sm-l sm-l-num">${cats.map(c =>
      `<li>${link(R.metaUrl(lang, 'category', c.urlSlug), c.name)} <span class="sm-n">${c.cnt}</span></li>`).join('')}</ul>`
    : `<p class="sm-none">${esc(t(lang, 'list.empty'))}</p>`;

  
  const otherLangs = langs.filter(l => l !== lang);
  const langList = otherLangs.length
    ? `<ul class="sm-l">${otherLangs.map(l =>
      `<li>${link(R.prefix(l) + '/sitemap', langName(l))}</li>`).join('')}</ul>`
    : `<p class="sm-none">${esc(t(lang, 'list.empty'))}</p>`;

  
  const feedList = `<ul class="sm-l">
  <li>${link(p + '/feed', 'RSS')}</li>
  <li>${link('/sitemap.xml', 'sitemap.xml')}</li>
  <li>${link('/robots.txt', 'robots.txt')}</li>
</ul>
<p class="sm-note">${esc(t(lang, 'sm.xml_note'))}</p>`;

  const head = `<div class="page-head"><h1>${esc(title)}</h1>
  <p>${esc(fmtN(t(lang, 'sm.sub'), [posts.length, cats.length, tags.length]))}</p></div>`;
  const top = `<div class="sm-top">
  ${sec(t(lang, 'sm.main'), mainList)}
  ${sec(t(lang, 'nav.category'), catsList)}
  ${sec(t(lang, 'sm.langs'), langList)}
  ${sec(t(lang, 'sm.feeds'), feedList)}
</div>`;

  
  const byYear = new Map();
  for (const r of posts) {
    const y = String(r.published_at || '').slice(0, 4) || '—';
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(r);
  }
  const years = [...byYear.entries()].sort((a, b) => String(b[0]).localeCompare(String(a[0])));
  const yearsHtml = years.map(([y, list]) => {
    const items = list.map(r => {
      const md = String(r.published_at || '').slice(5, 10);
      return `<li>${link(R.postUrl(lang, r.slug), r.title)}${md ? `<time datetime="${esc(r.published_at ? T.bj(r.published_at).replace(' ', 'T') + '+08:00' : '')}">${esc(md)}</time>` : ''}</li>`;
    }).join('');
    return `<div class="sm-y">
  <h3 class="sm-y-h">${link(R.prefix(lang) + '/archives/' + y + '/', y)}<span>${list.length}</span></h3>
  <ul class="sm-y-l">${items}</ul>
</div>`;
  }).join('');

  const all = posts.length
    ? `<section class="sm-sec sm-all">
  <h2 class="sm-h">${esc(t(lang, 'sm.posts'))}<span class="sm-h-n">${posts.length}</span></h2>
  <div class="sm-years">${yearsHtml}</div>
</section>`
    : '';

  
  const tagSec = tags.length
    ? `<section class="sm-sec sm-tags">
  <h2 class="sm-h">${esc(t(lang, 'nav.tags'))}<span class="sm-h-n">${tags.length}</span></h2>
  <div class="tags">${tags.map(x =>
      `<a class="tag" href="${esc(R.metaUrl(lang, 'tag', x.urlSlug))}">${esc(x.name)}</a>`).join('')}</div>
</section>`
    : '';

  const counts = [posts.length, cats.length, tags.length];

  return {
    body: head + top + all + tagSec,
    title,
    desc: fmtN(t(lang, 'sm.sub'), counts),
    canonical: origin + p + '/sitemap',
  };
}






function blogIndex(ctx, opt) {
  const o = opt || {};
  const { lang } = ctx;
  const BH = require('./blog-host');
  const base = BH.baseDomain();
  const rows = BH.listBlogs(500);
  const blogs = rows.filter(b => Number(b.id) > 1 || Number(b.posts) > 0);
  const tenants = blogs.filter(b => b.subdomain);

  const UNIT = t(lang, 'ui.posts_unit');
  const totalPosts = tenants.reduce((s, b) => s + (Number(b.posts) || 0), 0);

  
  const feed = !!o.feed;
  const per = Math.max(1, Math.min(50, (o.per | 0) || 12));
  const page = Math.max(1, (o.page | 0) || 1);
  const total = feed ? BH.countAcrossBlogs() : 0;
  const pages = feed ? Math.max(1, Math.ceil(total / per)) : 1;
  const cur = feed ? Math.min(page, pages) : 1;

  const head = `<div class="page-head bp-head"><h1>${
    feed ? esc(t(lang, 'ui.all_posts')) : esc(L.siteName(lang))}</h1>
    <p>${tenants.length} ${esc(t(lang, 'ui.blogs'))} · ${feed ? total : totalPosts} ${esc(UNIT)}</p></div>`;

  const blogCards = tenants.map(b => {
    const url = 'https://' + b.subdomain + '.' + base + '/';
    return `<article class="post">
  <h2><a href="${esc(url)}">${esc(b.title || b.subdomain)}</a></h2>
  ${b.desc ? `<p class="post-excerpt">${esc(b.desc)}</p>` : ''}
  <div class="post-meta"><span>${esc(b.subdomain)}.${esc(base)}</span>
    <span class="dot">·</span><span>${Number(b.posts) || 0} ${esc(UNIT)}</span></div>
</article>`;
  }).join('\n');

  
  const row = r => {
    if (!r.sub) return '';
    const url = 'https://' + r.sub + '.' + base + R.postUrl(lang, r.slug);
    const home = 'https://' + r.sub + '.' + base + '/';
    const who = r.btitle || r.sub;
    const dt = fmtDate(lang, r.published_at);
    return `<article class="post bp-item">
  <div class="bp-top">
    <a class="bp-badge" href="${esc(home)}" rel="noopener">${esc(who)}</a>
    ${dt ? `<time class="bp-when">${esc(dt)}</time>` : ''}
  </div>
  <h2><a href="${esc(url)}">${esc(r.title)}</a></h2>
  ${r.excerpt ? `<p class="post-excerpt">${esc(r.excerpt)}</p>` : ''}
</article>`;
  };

  const recent = (feed
    ? BH.recentAcrossBlogs(per, (cur - 1) * per)
    : BH.recentAcrossBlogs(30)).map(row).filter(Boolean).join('\n');

  const pagerHtml = feed ? pager(lang, '/latest', cur, pages) : '';

  const body = head
    + (feed
      ? `<div class="posts bp-feed">${recent
          || L.empty(lang, t(lang, 'list.empty'), t(lang, 'list.empty_alt'))}</div>${pagerHtml}`
      : (blogCards ? `<h2 class="page-head">${esc(t(lang, 'ui.blogs'))}</h2><div class="posts">${blogCards}</div>` : '')
        + (recent ? `<h2 class="page-head">${esc(t(lang, 'tt.latest'))}</h2><div class="posts bp-feed">${recent}</div>` : '')
        + (!blogCards && !recent ? L.empty(lang, t(lang, 'list.empty'), t(lang, 'list.empty_alt')) : ''));

  
  const blogList = tenants.map(b => {
    const url = 'https://' + b.subdomain + '.' + base + '/';
    return `<li><a href="${esc(url)}" rel="noopener">${esc(b.title || b.subdomain)}<span class="n">${Number(b.posts) || 0}</span></a></li>`;
  }).join('');

  const sideRightHtml = `<div class="side-sec">
  <h4 class="side-sec-t">${esc(t(lang, 'bp.blogs'))}</h4>
  <ul class="side-list bp-blogs">${blogList}</ul>
</div>
<div class="side-sec">
  <h4 class="side-sec-t">${esc(t(lang, 'bp.browse'))}</h4>
  <ul class="side-list">
    <li><a href="/latest">${esc(t(lang, 'ui.all_posts'))}<span class="n">${total || totalPosts}</span></a></li>
    <li><a href="/archives">${esc(t(lang, 'bp.archives'))}</a></li>
    <li><a href="/search">${esc(t(lang, 'bp.search'))}</a></li>
    <li><a href="/">${esc(t(lang, 'bp.home'))}</a></li>
  </ul>
</div>
<div class="side-sec">
  <h4 class="side-sec-t">${esc(t(lang, 'bp.about_t'))}</h4>
  <p class="bp-about">${esc(tn(lang, 'bp.about', tenants.length))}</p>
</div>`;

  
  const extraCss = `
.page-head.bp-head{margin-bottom:22px}
.bp-head h1{letter-spacing:.01em}
.bp-feed{border-top:1px dotted var(--line-dot)}
.bp-item{padding:20px 0 19px}
.bp-item:last-child{border-bottom:0}
.bp-top{display:flex;align-items:center;gap:10px;margin-bottom:9px;flex-wrap:wrap}
.bp-badge{display:inline-flex;align-items:center;
  padding:2px 10px;border-radius:999px;
  background:var(--brand-dim);border:1px solid var(--brand-line);
  color:var(--brand-ink);font-size:12.5px;font-weight:600;line-height:1.75;
  text-decoration:none;transition:background .15s,color .15s,border-color .15s}
.bp-badge:hover{background:var(--brand);border-color:var(--brand);color:#fff}
.bp-when{font-size:13px;color:var(--ink3)}
.bp-blogs a{font-size:13.5px}
.bp-about{margin:0 12px;font-size:13.5px;line-height:1.75;color:var(--ink3)}
@media (max-width:640px){
  .bp-item{padding:18px 0 17px}
  .bp-badge{font-size:12px;padding:2px 9px}
  .bp-when{font-size:12.5px}
}`;

  
  const canonPath = (o.canonical || '/') + (feed && cur > 1 ? '/page/' + cur : '');

  return {
    body,
    title: feed ? t(lang, 'ui.all_posts') : '',
    pageType: 'blog-index',
    canonical: ctx.origin + canonPath,
    sideRightHtml,
    extraCss,
  };
}

function archivesOverview(ctx) {
  
  const tv = themeView('archivesOverview');
  if (tv) return tv(ctx);

  
  const { lang } = ctx;
  const ms = D.archiveMonths();
  const title = t(lang, 'tt.arch');
  if (!ms.length) return { body: L.empty(lang, t(lang, 'list.empty')), title };

  const byYear = new Map();
  for (const r of ms) {
    if (!byYear.has(r.y)) byYear.set(r.y, []);
    byYear.get(r.y).push(r);
  }
  const MON = t(lang, 'ui.month_fmt') || '%s';
  const UNIT = t(lang, 'ui.posts_unit');

  const html = [...byYear.entries()].map(([y, list]) => {
    const total = list.reduce((a, x) => a + x.n, 0);
    
    
    const maxN = Math.max(...list.map(r => r.n)) || 1;
    
    const sorted = list.slice().sort((a, b) => a.m - b.m);
    const cells = sorted.map(r => {
      const w = Math.max(6, Math.round(r.n / maxN * 100));
      return `<a class="arch-m" href="${esc(R.prefix(lang) + '/archives/' + r.y + '/' + r.m + '/')}">
  <span class="arch-m-t">${esc(String(MON).replace('%s', String(r.m)))}</span>
  <span class="arch-m-n">${r.n}</span>
  <span class="arch-m-bar" style="width:${w}%"></span>
</a>`;
    }).join('');

    return `<section class="arch-y">
  <div class="arch-y-head">
    <a class="arch-y-n" href="${esc(R.prefix(lang) + '/archives/' + y + '/')}">${y}</a>
    <span class="arch-y-c">${total} ${esc(UNIT)}</span>
  </div>
  <div class="arch-grid">${cells}</div>
</section>`;
  });

  
  const list = [...byYear.keys()];
  const fold = list.length > 15;
  let bodyHtml;
  if (!fold) {
    bodyHtml = `<div class="arch-wrap">${html.join('')}</div>`;
  } else {
    const decades = new Map();
    for (let i = 0; i < byYear.size; i++) {
      const y = [...byYear.keys()][i];
      const dec = Math.floor(Number(y) / 10) * 10;
      if (!decades.has(dec)) decades.set(dec, []);
      decades.get(dec).push(html[i]);
    }
    
    const decTotal = new Map();
    for (const [y, list] of byYear) {
      const dec = Math.floor(Number(y) / 10) * 10;
      decTotal.set(dec, (decTotal.get(dec) || 0) + list.reduce((acc, x) => acc + x.n, 0));
    }
    const wanted = Number(String(D.opt('blog.archives_decade', '') || '').trim());
    let newest = Math.max(...decades.keys());
    if (decTotal.has(wanted)) {
      newest = wanted;
    } else {
      let bestN = -1;
      for (const [dec, n] of decTotal) if (n > bestN) { bestN = n; newest = dec; }
    }
    bodyHtml = `<div class="arch-wrap arch-decades">${[...decades.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([dec, parts]) => {
        const yCount = byYear.size && [...byYear.keys()].filter(y => Math.floor(Number(y) / 10) * 10 === dec).length;
        const n = [...byYear.entries()]
          .filter(([y]) => Math.floor(Number(y) / 10) * 10 === dec)
          .reduce((a, [, l]) => a + l.reduce((s, x) => s + x.n, 0), 0);
        return `<details class="arch-dec"${dec === newest ? ' open' : ''}>
  <summary class="arch-dec-h"><span class="arch-dec-t">${dec} 年代</span><span class="arch-dec-n">${yCount} 年 · ${n} ${esc(t(lang, 'ui.posts_unit'))}</span></summary>
  <div class="arch-dec-b">${parts.join('')}</div>
</details>`;
      }).join('')}</div>`;
  }

  return {
    body: `<div class="page-head"><h1>${esc(title)}</h1><p>${byYear.size} ${esc(t(lang, 'ui.years'))} · ${ms.length} ${esc(t(lang, 'ui.months_total'))}</p></div>`
      + bodyHtml,
    title, sideType: 'archives',
    canonical: ctx.origin + R.prefix(lang) + '/archives/',
  };
}


function archivesList(ctx) {
  
  const tv = themeView('archivesList');
  if (tv) return tv(ctx);

  const { lang, year, month, page } = ctx;
  const d = D.listByArchive(year, month, lang, page);
  const label = month ? `${year}-${String(month).padStart(2, '0')}` : String(year);
  const title = t(lang, 'tt.arch_of').replace('%s', label);
  const base = R.prefix(lang) + '/archives/' + year + '/' + (month ? month + '/' : '');
  const head = `<div class="page-head"><h1>${esc(title)}</h1><p>${esc(tn(lang, 'ui.articles_n', d.total))}</p></div>`;
  if (!d.rows.length) return { body: head + L.empty(lang, t(lang, 'list.empty')), title };

  const items = d.rows.map((r, i) => {
    let cats = [];
    try { cats = D.metasOf(r.id, lang).cats || []; } catch (e) { cats = []; }
    return postItem(lang, r, (page - 1) * d.perPage + i + 1, cats);
  }).join('\n');
  return { body: head + `<div class="posts">${items}</div>` + pager(lang, base, d.page, d.pages), title, sideType: 'archives' };
}


function search(ctx) {
  
  const tv = themeView('search');
  if (tv) return tv(ctx);

  const { lang, q, page } = ctx;
  const d = D.search(q, lang, page, { exclude: ctx.exclude });
  const title = t(lang, 'sr.title');
  
  const ch = ctx.ch === 'all' ? 'all' : 'blog';
  const srHead = `<div class="sr-head"><h1>${esc(title)}</h1><span class="sr-sub">${esc(t(lang, 'sr.sub'))}</span></div>`;
  
  const srPh = String(D.opt('site.search_ph', '') || '').trim() || t(lang, 'sr.ph');
  const form = `<form class="sr-search" action="${esc(R.prefix(lang) + '/search')}" method="get" role="search">
  <button type="submit" class="sr-ic" aria-label="${esc(t(lang, 'sr.title'))}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="M21 21l-4.3-4.3"></path></svg></button>
  <input id="srQ" type="search" name="q" value="${esc(q)}" placeholder="${esc(srPh)}" autocomplete="off" aria-label="${esc(t(lang, 'sr.title'))}">
  <span class="search-kbd" aria-hidden="true">Ctrl K</span>
</form>`;

  
  const terms = d.terms || { phrases: [], grams: [] };
  const termHint = terms.phrases.length > 1
    ? `<p class="sr-terms">${esc(t(lang, 'sr.split'))}`
      + terms.phrases.map(w => `<span class="sr-term">${esc(w)}</span>`).join('')
      + `</p>`
    : '';

  const head = `<div class="search-page">${srHead}${form}${termHint}`;

  
  
  
  const other = (ch === 'all' && ctx.remoteSearch && ctx.remoteSearch.ok)
    ? otherChannelBlock(lang, q, ctx.remoteSearch) : '';

  if (!q) {
    return { body: head + L.empty(lang, t(lang, 'sr.title'), srPh) + '</div>', title, noindex: true };
  }
  if (!d.rows.length) {
    const msg = t(lang, 'sr.empty').replace(/%s/g, q);
    
    const tip = t(lang, 'sr.tip');
    return {
      body: head + `<p class="sr-result-note">${esc(msg)}</p>` + other + '</div>',
      title: `${title}: ${q}`, noindex: true,
    };
  }

  
  
  
  const base = (terms.phrases && terms.phrases.length ? terms.phrases.slice() : [q]);
  const extra = (d.plan === 'gram' || d.plan === 'phrase+gram') && terms.grams
    ? terms.grams.filter(g => g.length >= 2)
    : [];
  const words = [...new Set(base.concat(extra))]
    .filter(w => w && w.length)
    .sort((a, b) => b.length - a.length);
  let hiRe = null;
  try {
    hiRe = words.length
      ? new RegExp('(' + words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi')
      : null;
  } catch (e) { hiRe = null; }

  const hi = s0 => {
    const t0 = esc(s0 || '');
    if (!hiRe) return t0;
    return t0.replace(hiRe, m => `<mark>${m}</mark>`);
  };

  
  
  const items = d.rows.map((r, i) => {
    let cats = [];
    try { cats = D.metasOf(r.id, lang).cats || []; } catch (e) { cats = []; }
    let one = postItem(lang, r, (page - 1) * d.perPage + i + 1, cats);
    const plain = esc(r.title);
    const marked = hi(r.title);
    if (marked !== plain) one = one.replace(plain, marked);
    if (r.excerpt) one = one.replace(esc(r.excerpt), hi(r.excerpt));
    return one;
  }).join('\n');

  const summary = t(lang, 'sr.result').replace('%1$s', q).replace('%2$d', String(d.total)).replace(/\{n\}/g, d.total);
  return {
    body: head
      + `<p class="sr-result-note">${esc(summary)}</p>`
      + `<div class="posts">${items}</div>`
      + pager(lang, R.prefix(lang) + '/search?q=' + encodeURIComponent(q) + (ch === 'all' ? '&ch=all' : ''), d.page, d.pages)
      + other
      + '</div>',
    title: `${title}: ${q}`,
    sideType: 'search',
    noindex: true,
  };
}


function otherChannelBlock(lang, q, r) {
  const rows = (r.items || []).map(it => `<a class="xch-i" href="${esc(it.href)}">
    <span class="xch-t">${esc(it.title)}</span>
    <span class="xch-m">${esc([it.cat, it.date].filter(Boolean).join(' · '))}</span>
  </a>`).join('');
  const name = r.name || '论坛';
  return `<section class="xch">
  <div class="xch-hd">
    <h2 class="xch-h">${esc(name)}</h2>
    <a class="xch-more" href="${esc(r.more)}">${esc(t(lang, 'sr.in_channel').replace('%s', name))}</a>
  </div>
  ${rows ? `<div class="xch-list">${rows}</div>` : `<p class="xch-empty">${esc(t(lang, 'sr.ch_empty').replace('%s', name))}</p>`}
</section>`;
}


function pagesList(ctx) {
  
  const tv = themeView('pagesList');
  if (tv) return tv(ctx);

  const { lang } = ctx;
  const d = require('./db');
  const rows = d.open().prepare(`SELECT id,title,slug,excerpt FROM contents
    WHERE ${d.PUB()} AND type='page' ORDER BY \"order\", id`).all();
  const title = t(lang, 'tt.pages');
  const head = `<div class="page-head"><h1>${esc(title)}</h1></div>`;
  if (!rows.length) return { body: head + L.empty(lang, t(lang, 'list.empty')), title };
  const items = rows.map(r => `<article class="post">
  <h2><a href="${esc(R.postUrl(lang, r.slug))}">${esc(r.title)}</a></h2>
  ${r.excerpt ? `<p class="post-excerpt">${esc(r.excerpt)}</p>` : ''}</article>`).join('');
  return { body: head + `<div class="posts">${items}</div>`, title };
}

function linksPage(ctx) {
  
  const tv = themeView('linksPage');
  if (tv) return tv(ctx);

  const { lang } = ctx;
  const title = t(lang, 'lk.title');
  const sub = t(lang, 'lk.sub');

  let items = [];
  try {
    const raw = D.opt('links', '');
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        items = arr
          .filter(x => x && typeof x === 'object' && /^https?:\/\//i.test(String(x.url || '')))
          .slice(0, 200)
          .map(x => ({
            name: String(x.name || x.url).slice(0, 60),
            url: String(x.url).slice(0, 300),
            desc: String(x.desc || '').slice(0, 120),
          }));
      }
    }
  } catch (e) { items = []; }

  const head = `<div class="page-head"><h1>${esc(title)}</h1><p>${esc(sub)}</p></div>`;

  if (!items.length) {
    return {
      body: head + `<div class="empty" style="padding:48px 0">
  <p class="muted">${esc(t(lang, 'lk.empty'))}</p>
</div>`,
      title, noindex: false,
    };
  }

  const cards = items.map(x => `<li class="lk-i">
  <a class="lk-a" href="${esc(x.url)}" target="_blank" rel="noopener nofollow">
    <b>${esc(x.name)}</b>
    ${x.desc ? `<span>${esc(x.desc)}</span>` : ''}
    <i aria-hidden="true">↗</i>
  </a>
</li>`).join('');

  return {
    body: head + `<ul class="lk-grid">${cards}</ul>`,
    title,
  };
}


function contactPage(ctx) {
  
  const tv = themeView('contactPage');
  if (tv) return tv(ctx);

  const { lang } = ctx;
  const g = (k, d) => String(D.opt(k, '') || d || '').trim();
  const MAP = require('./map');
  const mapHtml = MAP.card({ ns: 'blog', zoom: 16 });

  const mail = g('blogger.email', '');
  const wechat = g('blogger.wechat', '');
  const weibo = g('blogger.weibo', '');
  const github = g('blogger.github', '');
  const bili = g('blogger.bilibili', '');
  const nick = g('blogger.nick', '') || g('site.name', '');

  const rows = [
    ['邮箱', mail ? `<a href="mailto:${esc(mail)}">${esc(mail)}</a>` : ''],
    ['微信', wechat ? esc(wechat) : ''],
    ['微博', /^https?:/.test(weibo) ? `<a href="${esc(weibo)}" target="_blank" rel="noopener nofollow">${esc(weibo.replace(/^https?:\/\//, ''))}</a>` : esc(weibo)],
    ['GitHub', /^https?:/.test(github) ? `<a href="${esc(github)}" target="_blank" rel="noopener nofollow">${esc(github.replace(/^https?:\/\//, ''))}</a>` : esc(github)],
    ['哔哩哔哩', /^https?:/.test(bili) ? `<a href="${esc(bili)}" target="_blank" rel="noopener nofollow">${esc(bili.replace(/^https?:\/\//, ''))}</a>` : esc(bili)],
  ].filter(x => x[1]);

  if (!mapHtml && !rows.length) return null;

  const title = g('map.contact_title', '') || (lang === 'zh' ? '联系我们' : 'Contact');
  const lead = g('map.lead', '') || (lang === 'zh'
    ? '写信、喝茶、聊点别的都行。下面这些方式都能找到我。' : '');

  const list = rows.length ? `<dl class="ct-list">${rows.map(([k, v]) =>
    `<div><dt>${esc(k)}</dt><dd>${v}</dd></div>`).join('')}</dl>` : '';

  return {
    body: `<div class="page-head"><h1>${esc(title)}</h1>${lead ? `<p>${esc(lead)}</p>` : ''}</div>
<div class="ct-wrap">
  ${mapHtml}
  ${list}
  ${nick && !rows.length ? `<p class="muted">${esc(nick)}</p>` : ''}
</div>`,
    title,
  };
}

function notFound(ctx) {
  const tv = themeView('notFound');
  if (tv) return tv(ctx);

  const { lang } = ctx;
  return {
    body: `<div class="empty" style="padding-top:70px">${ICON.empty}
  <h1 class="e404-t">404</h1><p>${esc(t(lang, 'e404.msg'))}</p>
  <p style="margin-top:18px"><a class="tag" href="${esc(R.prefix(lang) + '/')}">${esc(t(lang, 'e404.back'))}</a></p></div>`,
    title: '404', noindex: true,
  };
}

module.exports = {
  home, single, metaList, metaIndex, archivesOverview, archivesList,
  sitemapPage, blogIndex,
  search, pagesList, linksPage, contactPage, notFound, pager, fmtDate, postItem, firstImage,
};
