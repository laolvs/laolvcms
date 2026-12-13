'use strict';


const D = require('./db');
const C = require('./corp');
const L = require('./layout');
const R = require('./route');
const { esc } = require('./md');
const CSS = require('./theme-css');
const SEO = require('./corp-seo');

const CT = require('./corp-theme');

const F = require('./corp-fields');


function homeOn() {
  try { return String(D.opt('corp.channel_home', '0') || '0') === '1'; } catch (e) { return false; }
}
function homePath(lang) {
  const p = R.prefix(lang);
  return homeOn() ? p + '/home' : p + '/';
}

function channelPath(lang) {
  const p = R.prefix(lang);
  return homeOn() ? (p + '/') : (p + '/company/');
}


function graph(list) {
  const items = (list || []).filter(Boolean);
  if (!items.length) return '';
  if (items.length === 1) {
    const one = { ...items[0] };
    delete one['@context'];
    return JSON.stringify({ '@context': 'https://schema.org', ...one });
  }
  return JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': items.map(x => { const c = { ...x }; delete c['@context']; return c; }),
  });
}


function detailPath(lang, type, slug) {
  
  return R.prefix(lang) + '/' + C.segOf(type) + '/' + encodeURIComponent(slug) + '.html';
}


function tv(ctx) { return CT.views((ctx && ctx.layout) || CT.current()); }
function pick(ctx, name, ctxArg) {
  const m = tv(ctx);
  if (typeof m[name] !== 'function') return null;
  try {
    const r = m[name](ctxArg || ctx, api(ctxArg || ctx));
    return (r === undefined || r === null) ? null : r;
  } catch (e) {
    console.error('[corp-views] 主题 ' + ((ctx && ctx.layout) || '?') + ' 的 ' + name + ' 失败：' + (e && e.message));
    return null;
  }
}


function api(ctx) {
  return {
    ctx, esc, R, D, C, CT,
    o, oj, BRAND, BRAND_EN, TEL, SLOGAN,
    detailPath, formHtml, formEntries, formPathOf, serviceFab, goodCard, jobCard, dlCard, mapBtn,
    
    pluginSlot: (slot, pos, over) => pluginSlot(ctx, slot, pos, over),
    
    nav: (c) => navHtml(c || ctx, (c || ctx).prefix || R.prefix((c || ctx).lang)),
    
    navList: (p2) => navList(p2 || R.prefix(ctx.lang)),
    
    
    map: over => require('./map').card(Object.assign({ ns: 'corp' }, over || {})),
    form: (c, k, preset, pfx) => formHtml(c, k, preset, pfx),
    labelOf: t => C.labelOf(t),
    
    BRANDLINE: () => brandLine(),
    
    label: (t, fb) => String(D.opt('corp.label_' + t, '') || '').trim() || fb || C.labelOf(t),
    segOf: t => C.segOf(t),
    head: c => head(c || ctx),
    foot: c => foot(c || ctx),
    items: (type, q) => C.list(type, q || {}),
    bySlug: (slug, type) => C.bySlug(slug, type),
    cats: () => C.productCats(),
    blocks: () => C.blocks(),
    md: src => require('./md').render(src || ''),
    
    data: (k, fb, cols) => F.lines(k, fb, cols),
    stats: fb => F.stats('', fb),
    
    SEO, graph,
    homeHref: () => R.prefix((ctx && ctx.lang) || 'zh') + '/',
  };
}


const o = (k, d) => String(D.opt('corp.' + k, '') || d || '');
const oj = (k, d, cols) => F.lines(k, d, cols || ['t', 'd']);


function siteOwn() {
  try {
    const b = require('./blog-host').current();
    if (b && b.title) return String(b.title).trim();
  } catch (e) {  }
  try { return String(D.opt('site.name', '') || '').trim(); } catch (e) { return ''; }
}

const BRAND = () => o('brand', '') || siteOwn();
const BRAND_EN = () => o('brand_en', '');

const TEL = () => o('tel', '');

const EN_LABEL = { product: 'Tea', case: 'Terroir', job: 'Join us', download: 'Download', doc: 'About' };
const SLOGAN = () => o('slogan', '');

function brandLine(sep) {
  const b = BRAND();
  const s = SLOGAN();
  return s ? b + (sep || ' · ') + s : b;
}


function logoEm() {
  const e = BRAND_EN();
  return e ? '<em>' + esc(e) + '</em>' : '';
}




function navHtml(ctx, p) {
  const A = ctx.active || '';
  
  const on = k => (A === k ? ' class="c-on"' : '');
  let items = null;
  try { items = require('./nav').navFor('corp:main'); } catch (e) { items = null; }

  if (items && items.length) {
    return items.map(x => {
      const ext = x.external
        ? ' target="_blank" rel="noopener"'
        : '';
      
      const href = (!x.external && x.href.startsWith('/') && !x.href.startsWith('/#'))
        ? p + x.href : x.href;
      return `<a href="${esc(href)}"${ext}>${esc(x.label)}</a>`;
    }).join('\n      ');
  }

  
  return `<a href="${p}/product/"${on('goods')}>${esc(o('label_product', '茶品'))}</a>
      <a href="${p}/#why"${on('why')}>源头</a>
      <a href="${p}/#craft"${on('craft')}>工艺</a>
      <a href="${p}/#case"${on('case')}>合作</a>
      <a href="${p}/#about"${on('about')}>关于</a>
      <a href="${p}/#news"${on('news')}>茶事</a>
      ${o('show_job', '0') === '1' ? `<a href="${p}/job/"${on('job')}>${esc(o('label_job', '招聘'))}</a>` : ''}
      ${o('show_download', '0') === '1' ? `<a href="${p}/download/"${on('download')}>${esc(o('label_download', '下载'))}</a>` : ''}`;
}


function navList(p) {
  let items = null;
  try { items = require('./nav').navFor('corp:main'); } catch (e) { items = null; }
  if (!items || !items.length) return '';
  return items.map(x => {
    const ext = x.external ? ' target="_blank" rel="noopener"' : '';
    const href = (!x.external && x.href.startsWith('/') && !x.href.startsWith('/#')) ? p + x.href : x.href;
    return `<a href="${esc(href)}"${ext}>${esc(x.label)}</a>`;
  }).join('\n      ');
}

function defHead(ctx) {
  const p = R.prefix(ctx.lang);
  const A = ctx.active || '';
  const on = k => (A === k ? ' class="c-on"' : '');
  return `<header class="c-hd">
  <div class="c-hd-in">
    <a class="c-logo" href="${p}/"><i></i>${esc(BRAND())}${logoEm()}</a>
    <nav class="c-nav">
      ${navHtml(ctx, p)}
    </nav>
    <div class="c-hd-tel">
      <svg viewBox="0 0 24 24"><path d="M22 16.9v3a2 2 0 01-2.2 2 19.8 19.8 0 01-8.6-3.1 19.5 19.5 0 01-6-6A19.8 19.8 0 012.1 4.2 2 2 0 014.1 2h3a2 2 0 012 1.7c.1 1 .4 1.9.7 2.8a2 2 0 01-.5 2.1L8.1 9.9a16 16 0 006 6l1.3-1.2a2 2 0 012.1-.5c.9.3 1.8.6 2.8.7a2 2 0 011.7 2z"/></svg>
      ${esc(TEL())}
    </div>
    <a class="c-btn c-btn-p" href="${p}/#cta">索取样品</a>
  </div>
</header>`;
}


function serviceFab(ctx) {
  const tel = TEL();
  const wx = o('wechat', '');
  const qr = o('qrcode', '');
  if (!tel && !wx && !qr) return '';
  return `<div class="c-fab" id="cFab">
  <button type="button" class="c-fab-btn" id="cFabBtn" aria-expanded="false" aria-controls="cFabCard" aria-label="联系客服">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 01-9 8.4 9 9 0 01-4-.9L3 20.5l1.4-4.2A8.3 8.3 0 013 11.5C3 6.8 7 3 12 3s9 3.8 9 8.5z"/></svg>
  </button>
  <div class="c-fab-card" id="cFabCard" hidden>
    <button type="button" class="c-fab-x" id="cFabX" aria-label="关闭">×</button>
    ${tel ? `<a class="c-fab-row" href="tel:${esc(tel.replace(/[\s-]/g, ''))}">
      <b>电话</b><span>${esc(tel)}</span></a>` : ''}
    ${wx ? `<div class="c-fab-row"><b>微信</b><span>${esc(wx)}</span></div>` : ''}
    ${qr ? `<img class="c-fab-qr" src="${esc(qr)}" alt="微信二维码" loading="lazy">` : ''}
    <a class="c-fab-row c-fab-go" href="${R.prefix(ctx.lang)}/contact"><b>留言</b><span>留下电话我们回你 →</span></a>
    <p class="c-fab-note">工作时间 ${esc(o('hours', '周一至周六'))} ${esc(o('hours2', ''))}</p>
  </div>
</div>
<script>(function(){var b=document.getElementById('cFabBtn'),c=document.getElementById('cFabCard'),x=document.getElementById('cFabX');
if(!b||!c)return;function set(o){c.hidden=!o;b.setAttribute('aria-expanded',o?'true':'false');}
b.addEventListener('click',function(){set(c.hidden);});
if(x)x.addEventListener('click',function(){set(false);b.focus();});
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!c.hidden)set(false);});
})();</script>`;
}


function defFoot(ctx) {
  const p = R.prefix(ctx.lang);
  return `<footer class="c-ft">
  <div class="c-wrap">
    <div class="c-ft-g">
      <div>
        <a class="c-logo" href="${p}/"><i></i>${esc(BRAND())}${logoEm()}</a>
        <p class="c-ft-about">${esc(o('about_short', ''))}</p>
      </div>
      <div>
        <h4>茶品</h4>
        <ul>
          ${(C.productCats().slice(0, 5).map(c =>
            `<li><a href="${p}/product/${esc(c.slug)}/">${esc(c.name)}</a></li>`).join('')) ||
            `<li><a href="${p}/product/">全部茶品</a></li>`}
        </ul>
      </div>
      <div>
        <h4>合作</h4>
        <ul>
          <li><a href="${p}/#cta">批发进货</a></li>
          <li><a href="${p}/#cta">企业定制</a></li>
          <li><a href="${p}/#cta">贴牌代工</a></li>
          <li><a href="${p}/#cta">索取样品</a></li>
        </ul>
      </div>
      <div>
        <h4>联系</h4>
        <ul>
          ${TEL() ? `<li>${esc(TEL())}</li>` : ''}
          ${o('addr', '') ? `<li>${esc(o('addr', ''))}</li>` : ''}
          <li><a href="${p}/contact">在线留言</a></li>
          <li><a href="${p}/sitemap.xml">网站地图</a></li>
        </ul>
      </div>
    </div>
    <div class="c-ft-bot">
      <span>${(() => {
        const since = String(o('since', '') || '').trim();
        const now = new Date().getFullYear();
        const ys = since ? (String(now) === since ? since : since + '–' + now) : String(now);
        const who = o('company', '') || BRAND();
        return '© ' + esc(ys) + (who ? ' ' + esc(who) : '') + (o('icp', '') ? ' · ' + esc(o('icp')) : '');
      })()}</span>
      <span><a href="${p}/contact">联系我们</a></span>
    </div>
  </div>
</footer>`;
}


function blkHero(ctx) {
  const p = R.prefix(ctx.lang);
  
  const stats = F.stats('', []);
  const showStats = C.blocks().some(b => b.k === 'stats' && b.on);
  return `<section class="c-hero">
  <div class="c-hero-in">
    <div>
      ${(() => {
        const a = o('hero_tag_l', ''), b2 = o('hero_tag_b', ''), c2 = o('hero_tag_r', '');
        const parts = [a, b2 ? '<b>' + esc(b2) + '</b>' : '', c2].filter(Boolean);
        return parts.length ? '<span class="c-hero-tag">' + parts.join(' · ') + '</span>' : '';
      })()}
      <h1>${o('hero_title', '') || esc(BRAND())}</h1>
      ${o('hero_desc', '') ? `<p class="c-hero-sub">${esc(o('hero_desc', ''))}</p>` : ''}
      <div class="c-hero-act">
        <a class="c-btn c-btn-p c-btn-lg" href="${p}/product/">看茶品</a>
        <a class="c-btn c-btn-g c-btn-lg" href="#cta">批发与定制</a>
      </div>
    </div>
    <aside class="c-hero-side">
      <div class="cake"></div>
      ${(() => {
        const ROWS = [
          ['品名', o('hero_p_name', '')],
          ['年份', o('hero_p_year', '')],
          ['产区', o('hero_p_area', '')],
          ['工艺', o('hero_p_craft', '')],
        ].filter(r => String(r[1] || '').trim());
        const note = o('hero_p_note', '');
        if (!ROWS.length && !note) return '';
        const dl = ROWS.length
          ? '<dl>' + ROWS.map(r => '<div><dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd></div>').join('') + '</dl>'
          : '';
        return dl + (note ? '<p class="scan">' + esc(note) + '</p>' : '');
      })()}
    </aside>
  </div>
  ${showStats && stats.length ? `<div class="c-stats">${stats.slice(0, 4).map(s =>
    `<div><b>${esc(s.n)}<i>${esc(s.u || '')}</i></b><span>${esc(s.t || '')}</span></div>`).join('')}</div>` : ''}
</section>`;
}


function blkProducts(ctx) {
  const p = R.prefix(ctx.lang);
  const n = Number(o('block_products_n', '4')) || 4;
  const d = C.list('product', { per: n });
  const cats = C.productCats();
  if (!d.rows.length) return '';
  return `<section class="c-sec" id="goods">
  <div class="c-wrap">
    <div class="c-sec-t">
      <h2><small>Tea</small>当季茶品</h2>
      <p>${esc(o('block_products_desc', '按山头分，按年份排。每一款都标清楚是哪片林子、哪一天采的。'))}</p>
      <a class="c-more" href="${p}/product/">全部产品 →</a>
    </div>
    ${cats.length ? `<div class="c-tabs">
      <a href="${p}/product/" class="c-on">全部</a>
      ${cats.slice(0, 6).map(c => `<a href="${p}/product/${esc(c.slug)}/">${esc(c.name)}</a>`).join('')}
    </div>` : ''}
    <div class="c-goods">${d.rows.map(it => goodCard(ctx, it)).join('')}</div>
  </div>
</section>`;
}

function goodCard(ctx, it) {
  const p = R.prefix(ctx.lang);
  const price = String(it.description || '');
  const specs = it.specs.slice(0, 3).map(s => `<span>${esc(s.v || s.k)}</span>`).join('');
  const cover = it.cover
    ? `<img src="${esc(it.cover)}" alt="${esc(it.title)}" loading="lazy">`
    : `<div class="cake"></div>`;
  return `<article class="c-good">
  <a class="c-good-pic" href="${detailPath(ctx.lang, 'product', it.slug)}">${it.featured ? '<span class="c-badge">推荐</span>' : ''}${cover}</a>
  <div class="c-good-b">
    <h3><a href="${detailPath(ctx.lang, 'product', it.slug)}">${esc(it.title)}</a></h3>
    <p class="c-good-meta">${esc(it.excerpt || '')}</p>
    ${specs ? `<div class="c-good-spec">${specs}</div>` : ''}
    <div class="c-good-foot">
      ${price ? `<span class="c-price">${esc(price)}</span>` : '<span></span>'}
      <a class="c-ask" href="${p}/contact?p=${encodeURIComponent(it.title)}">询价</a>
    </div>
  </div>
</article>`;
}


function dlCard(ctx, it) {
  const url = it.fileUrl || '';
  const size = it.fileSize ? `<span class="c-dl-size">${esc(it.fileSize)}</span>` : '';
  const inner = `<div class="c-dl-ico" aria-hidden="true">
      <svg viewBox="0 0 24 24"><path d="M12 3v12"/><path d="M7.5 10.5 12 15l4.5-4.5"/><path d="M4 19h16"/></svg>
    </div>
    <div class="c-dl-b">
      <h3>${esc(it.title)}</h3>
      ${it.excerpt ? `<p>${esc(it.excerpt)}</p>` : ''}
      <div class="c-dl-meta">${size}${url ? '<span class="c-dl-go">下载</span>' : '<span class="c-dl-na">文件未上传</span>'}</div>
    </div>`;
  
  return url
    ? `<a class="c-dl" href="${esc(url)}" download rel="noopener">${inner}</a>`
    : `<div class="c-dl c-dl-off">${inner}</div>`;
}


function jobCard(ctx, it) {
  const p = R.prefix(ctx.lang);
  const tags = it.specs.slice(0, 3).map(s => `<span>${esc(s.v)}</span>`).join('');
  return `<article class="c-job">
  <div class="c-job-h">
    <h3><a href="${detailPath(ctx.lang, 'job', it.slug)}">${esc(it.title)}</a></h3>
    ${it.description ? `<b class="c-job-pay">${esc(it.description)}</b>` : ''}
  </div>
  ${it.excerpt ? `<p class="c-job-lead">${esc(it.excerpt)}</p>` : ''}
  ${tags ? `<div class="c-good-spec">${tags}</div>` : ''}
  <a class="c-job-go" href="${detailPath(ctx.lang, 'job', it.slug)}">看岗位详情 →</a>
</article>`;
}


function blkAdvantage() {
  
  const items = F.lines('advantage', [], ['i', 't', 'd']);
  if (!items.length) return '';
  const ICO = {
    pin: '<path d="M12 21s7-6.4 7-11a7 7 0 10-14 0c0 4.6 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/>',
    factory: '<path d="M3 21h18M5 21V9l7-5 7 5v12"/><path d="M9 21v-6h6v6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    code: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM18 18h3v3h-3z"/>',
  };
  return `<section class="c-sec c-why" id="why">
  <div class="c-wrap">
    <div class="c-sec-t"><h2><small>Source</small>${esc(o('advantage_title', '为什么选我们'))}</h2></div>
    <div class="c-why-g">${items.slice(0, 4).map(x => `<div>
      <div class="c-why-ico"><svg viewBox="0 0 24 24">${ICO[x.i] || ICO.pin}</svg></div>
      <h3>${esc(x.t || '')}</h3>
      <p>${esc(x.d || '')}</p>
    </div>`).join('')}</div>
  </div>
</section>`;
}


function blkCraft() {
  const steps = F.lines('craft', [
    { t: '采：只采春秋两季', d: '春茶在清明前后，秋茶在白露之后。夏茶不采——雨水多，叶薄味淡。宁可少做，不做凑数的。' },
    { t: '炒：锅温看得见', d: '铁锅烧到约 200 度下叶，一锅四到五斤，抖闷结合。杀青不透会红梗，过头会焦边，全在手上。' },
    { t: '晒：靠太阳，不靠机器', d: '摊在竹席上，厚薄一致，日光萎凋四到六小时。阴天就等，烘干机出来的茶少了那层日头气。' },
    { t: '压：石磨，357 克', d: '传统石磨压制，饼形松紧适中，撬得开、醒得快。压完静置定型，再阴干七天。' },
  ], ['t', 'd']);
  const pic = String(o('craft_pic', '') || '').trim();

  
  const picBlk = pic
    ? `<div class="c-craft-pic" style="background-image:url('${esc(pic)}');background-size:cover"></div>`
    : `<div class="c-craft-pic is-diagram" aria-hidden="true">
        <div class="c-craft-steps">
          ${['采', '炒', '晒', '压'].map((n, i) => `<span class="c-craft-dot"><b>${i + 1}</b><i>${n}</i></span>`).join('')}
        </div>
        <p class="c-craft-note">四道工序，一道不减</p>
      </div>`;

  return `<section class="c-sec" id="craft">
  <div class="c-wrap">
    <div class="c-craft">
      <div>
        <div class="c-sec-t" style="margin-bottom:26px"><h2><small>Process</small>${esc(o('craft_title', '一片叶子到一饼茶'))}</h2></div>
        <div class="c-steps">${steps.slice(0, 6).map(s => `<div class="c-step">
          <div class="c-step-n"></div>
          <div><h3>${esc(s.t || '')}</h3><p>${esc(s.d || '')}</p></div>
        </div>`).join('')}</div>
      </div>
      ${picBlk}
    </div>
  </div>
</section>`;
}


function blkCases(ctx) {
  const p = R.prefix(ctx.lang);
  const d = C.list('case', { per: 3 });
  if (!d.rows.length) return '';
  return `<section class="c-sec c-why" id="case">
  <div class="c-wrap">
    <div class="c-sec-t">
      <h2><small>Clients</small>${esc(o('case_title', '他们怎么用我们的茶'))}</h2>
      <p>${esc(o('case_desc', '茶空间、企业礼、连锁茶饮。同样的毛茶，三种用法。'))}</p>
    </div>
    <div class="c-cases">${d.rows.map(it => `<article class="c-case">
      ${it.cats.length ? `<span class="c-case-tag">${esc(it.cats[0].name)}</span>` : ''}
      <h3><a href="${detailPath(ctx.lang, 'case', it.slug)}">${esc(it.title)}</a></h3>
      <p>${esc(it.excerpt || '')}</p>
      ${it.specs.length ? `<div class="c-case-kpi">${it.specs.slice(0, 3).map(s =>
        `<div><b>${esc(s.v)}</b><span>${esc(s.k)}</span></div>`).join('')}</div>` : ''}
    </article>`).join('')}</div>
  </div>
</section>`;
}


function blkAbout() {
  
  const facts = F.lines('facts', [], ['b', 's']);
  return `<section class="c-sec c-about" id="about">
  <div class="c-wrap">
    <div>
      <h2>${o('about_title', '') || esc(BRAND())}</h2>
      <div class="c-prose" style="margin-top:22px">
        ${o('about_p1', '') ? `<p>${esc(o('about_p1', ''))}</p>` : ''}
        ${o('about_p2', '') ? `<p>${esc(o('about_p2', ''))}</p>` : ''}
      </div>
      ${o('about_quote', '') ? `<blockquote class="quote">${esc(o('about_quote', ''))}</blockquote>` : ''}
    </div>
    ${facts.length ? `<div class="c-about-facts">${facts.slice(0, 4).map(f =>
      `<div><b>${esc(f.b || '')}</b><span>${esc(f.s || '')}</span></div>`).join('')}</div>` : ''}
  </div>
</section>`;
}


function blkNews(ctx) {
  const p = R.prefix(ctx.lang);
  const d = D.latest(ctx.lang, 4);
  if (!d || !d.length) return '';
  const main = d[0];
  const rest = d.slice(1, 4);
  const pic = (() => {
    try { return D.firstImage ? D.firstImage(main.content) : ''; } catch (e) { return ''; }
  })();
  return `<section class="c-sec" id="news">
  <div class="c-wrap">
    <div class="c-sec-t">
      <h2><small>Journal</small>${esc(o('news_title', '茶事'))}</h2>
      <p>${esc(o('news_desc', '山头的变化、工艺的争论、还有我们自己没想明白的问题。'))}</p>
      <a class="c-more" href="${p}/archives/">全部文章 →</a>
    </div>
    <div class="c-news">
      <article class="c-news-main">
        <div class="c-news-pic"${pic ? ` style="background-image:url('${esc(pic)}');background-size:cover"` : ''}></div>
        <div class="bd">
          <h3><a href="${p}${R.postUrl(ctx.lang, main.slug)}">${esc(main.title)}</a></h3>
          <p>${esc(main.excerpt || '')}</p>
        </div>
      </article>
      <div class="c-news-list">${rest.map(it => `<article class="c-news-item">
        <time>${esc(String(it.published_at || '').slice(0, 10))}</time>
        <h4><a href="${p}${R.postUrl(ctx.lang, it.slug)}">${esc(it.title)}</a></h4>
      </article>`).join('')}</div>
    </div>
  </div>
</section>`;
}


function blkCta(ctx) {
  const p = R.prefix(ctx.lang);
  return `<section class="c-sec c-cta" id="cta">
  <div class="c-wrap">
    <div class="c-cta-in">
      <div>
        <h2>${esc(o('cta_title', ''))}</h2>
        ${o('cta_desc', '') ? `<div class="c-prose"><p>${esc(o('cta_desc', ''))}</p></div>` : ''}
        ${(() => {
          const tel = TEL();
          const h1 = o('hours', ''), h2 = o('hours2', '');
          if (!tel && !h1 && !h2) return '';
          return '<div class="c-cta-tel">' + (tel ? '<b>' + esc(tel) + '</b>' : '')
            + ((h1 || h2) ? '<span>' + esc(h1) + (h2 ? '<br>' + esc(h2) : '') + '</span>' : '')
            + '</div>';
        })()}
        <p style="margin-top:22px;font-size:14px;color:var(--ink-3);line-height:1.8">
          ${o('addr_full', '') ? '地址：' + esc(o('addr_full', '')) : ''}${o('addr2', '') ? '<br>办事处：' + esc(o('addr2')) : ''}
        </p>
      </div>
      ${formHtml(ctx, 'inquiry')}
    </div>
  </div>
</section>`;
}



function formHtml(ctx, key, preset, pfx) {
  const X = pfx || 'c';
  const f = C.form(key);
  if (!f || !f.enabled) return '';
  const p = R.prefix(ctx.lang);
  const fields = f.fields || [];
  
  const hasFile = fields.some(fd => fd.type === 'file');

  const rowOf = (fd) => {
    const req = fd.required ? ' required' : '';
    const reqMark = fd.required ? ' <i>*</i>' : '';
    const ph = fd.ph ? ` placeholder="${esc(fd.ph)}"` : '';
    const hint = fd.hint
      ? `<p class="${X}-fld-hint">${esc(fd.hint)}</p>` : '';

    
    if (fd.type === 'file') {
      return `<div class="${X}-fld ${X}-fld-file">
        <label for="f_${esc(fd.k)}">${esc(fd.label)}${reqMark}</label>
        <input id="f_${esc(fd.k)}" name="${esc(fd.k)}" type="file"
          accept=".pdf,image/jpeg,image/png,image/webp"${req}>
        <span class="${X}-fld-pick" aria-hidden="true">选择文件</span>
        ${hint}</div>`;
    }
    
    if (fd.type === 'check') {
      const boxes = (fd.opts || []).map((x, i) => `<label class="${X}-chk">
        <input type="checkbox" name="${esc(fd.k)}" value="${esc(x)}" id="f_${esc(fd.k)}_${i}"><span>${esc(x)}</span></label>`).join('');
      return `<div class="${X}-fld ${X}-fld-check"><span class="${X}-fld-lab">${esc(fd.label)}${reqMark}</span>
        <div class="${X}-chks">${boxes}</div>${hint}</div>`;
    }
    if (fd.type === 'textarea') {
      return `<div class="${X}-fld"><label for="f_${esc(fd.k)}">${esc(fd.label)}${reqMark}</label>
        <textarea id="f_${esc(fd.k)}" name="${esc(fd.k)}"${ph}${req}></textarea>${hint}</div>`;
    }
    if (fd.type === 'select') {
      const opts = (fd.opts || []).map(x => `<option>${esc(x)}</option>`).join('');
      return `<div class="${X}-fld"><label for="f_${esc(fd.k)}">${esc(fd.label)}${reqMark}</label>
        <select id="f_${esc(fd.k)}" name="${esc(fd.k)}"${req}>${opts}</select>${hint}</div>`;
    }
    return `<div class="${X}-fld"><label for="f_${esc(fd.k)}">${esc(fd.label)}${reqMark}</label>
      <input id="f_${esc(fd.k)}" name="${esc(fd.k)}" type="${esc(fd.type || 'text')}"${ph}${req}>${hint}</div>`;
  };

  
  const solo = fields.filter(fd => ['textarea', 'file', 'check'].includes(fd.type));
  const short = fields.filter(fd => !['textarea', 'file', 'check'].includes(fd.type));
  let body = '';
  for (let i = 0; i < short.length; i += 2) {
    const pair = short.slice(i, i + 2);
    body += pair.length === 2
      ? `<div class="${X}-row2">${pair.map(rowOf).join('')}</div>`
      : rowOf(pair[0]);
  }
  
  body += solo.map(rowOf).join('');

  
  const BTN = { apply: '投递简历', sample: '申请样品', inquiry: '发询价单', contact: '发送' };
  const btnLabel = BTN[key] || '提交';

  return `<form class="f" method="post" action="${p}/inquiry" id="corpForm"${hasFile ? ' enctype="multipart/form-data"' : ''}>
  <input type="hidden" name="form" value="${esc(key)}">
  <input type="hidden" name="_t" value="${Date.now()}">
  ${preset ? `<input type="hidden" name="page" value="${esc(preset)}">` : ''}
  <input type="text" name="_hp" value="" tabindex="-1" autocomplete="off" aria-hidden="true" class="${X}-hp">
  ${body}
  <button class="${X}-btn ${X}-btn-p" type="submit">${esc(btnLabel)}</button>
  <p class="${X}-f-hint">${esc(o('form_hint', '提交后进入后台收件箱，不会漏在某个邮箱里。我们不会把你的号码给别人。'))}</p>
</form>`;
}




function defHome(ctx) {
  const blocks = C.blocks().filter(b => b.on);
  const map = {
    hero: () => blkHero(ctx),
    stats: () => '',            
    products: () => blkProducts(ctx),
    advantage: () => blkAdvantage(ctx),
    craft: () => blkCraft(ctx),
    cases: () => blkCases(ctx),
    about: () => blkAbout(ctx),
    news: () => blkNews(ctx),
    cta: () => blkCta(ctx),
  };
  
  const parts = blocks.map(b => (map[b.k] ? map[b.k]() : '')).filter(Boolean);
  const homePlugins = pluginSlot(ctx, 'corp:home');
  const tail = (blocks.length && blocks[blocks.length - 1].k === 'cta') ? parts.pop() : '';
  const body = parts.join('\n') + (homePlugins ? '\n' + homePlugins : '') + (tail ? '\n' + tail : '');

  return {
    title: o('seo_title', '') || brandLine(),
    desc: o('seo_desc', '') || o('about_short', ''),
    body: head({ ...ctx, active: '' }) + '<main>' + body + '</main>'
      + pluginSlot(ctx, 'corp:footer') + pluginSlot(ctx, 'corp:float')
      + foot(ctx) + serviceFab(ctx),
    bare: true,
    noSide: true,
    pageType: 'corp-home',
    canonical: ctx.origin + R.prefix(ctx.lang) + '/',
    
    ogImage: o('og_image', '') || o('hero_img', ''),
    
    jsonld: graph([SEO.org(ctx.origin, ctx.lang)]),
  };
}


function defListPage(ctx) {
  const type = ctx.corpType || 'product';
  const p = R.prefix(ctx.lang);
  const d = C.list(type, { cat: ctx.catId, page: ctx.page || 1, per: 12 });
  const cats = type === 'product' ? C.productCats() : [];
  
  const title = type === 'product' ? (o('label_product', '茶品') || '茶品') : C.labelOf(type);

  const cards = d.rows.map(it => {
    if (type === 'product') return goodCard(ctx, it);
    if (type === 'job') return jobCard(ctx, it);
    if (type === 'download') return dlCard(ctx, it);
    if (type === 'doc') return `<article class="c-case">
      <h3><a href="${detailPath(ctx.lang, 'doc', it.slug)}">${esc(it.title)}</a></h3>
      <p>${esc(it.excerpt || '')}</p>
    </article>`;
    return `<article class="c-case">
      ${it.cats.length ? `<span class="c-case-tag">${esc(it.cats[0].name)}</span>` : ''}
      <h3><a href="${detailPath(ctx.lang, type, it.slug)}">${esc(it.title)}</a></h3>
      <p>${esc(it.excerpt || '')}</p>
    </article>`;
  }).join('');

  const pager = d.pages > 1 ? `<nav class="c-pager">${Array.from({ length: d.pages }, (_, i) => i + 1)
    .map(n => n === d.page ? `<b>${n}</b>` : `<a href="?page=${n}">${n}</a>`).join('')}</nav>` : '';

  const body = `<section class="c-sec" style="padding-top:48px">
  <div class="c-wrap">
    <div class="c-sec-t">
      <h1><small>${EN_LABEL[type] || ''}</small>${esc(title)}</h1>
      <p>${esc(o('list_desc_' + type, type === 'product' ? '按山头分，按年份排。每一款都标清楚是哪片林子、哪一天采的。' : ''))}</p>
    </div>
    ${cats.length ? `<div class="c-tabs">
      <a href="${p}/product/"${!ctx.catId ? ' class="c-on"' : ''}>全部</a>
      ${cats.map(c => `<a href="${p}/product/${esc(c.slug)}/"${ctx.catId === c.id ? ' class="c-on"' : ''}>${esc(c.name)}</a>`).join('')}
    </div>` : ''}
    ${d.rows.length
      ? `<div class="${type === 'product' ? 'c-goods' : type === 'job' ? 'c-jobs' : 'c-cases'}">${cards}</div>${pager}`
      : `<p class="c-empty">还没有内容。</p>`}
  </div>
</section>`;

  return {
    title: title + ' · ' + BRAND(),
    desc: o('seo_desc', '') || o('about_short', ''),
    body: head({ ...ctx, active: 'goods' }) + '<main>' + body + '</main>' + foot(ctx) + serviceFab(ctx),
    bare: true, noSide: true, pageType: 'corp-list',
    jsonld: graph([
      SEO.org(ctx.origin, ctx.lang),
      SEO.breadcrumb(ctx.origin, ctx.lang, [
        { name: '首页', path: '/' },
        { name: title, path: '/' + C.segOf(type) + '/' },
      ]),
    ]),
  };
}


function defSinglePage(ctx) {
  const it = ctx.item;
  const p = R.prefix(ctx.lang);
  const type = it.type;
  const title = C.labelOf(type);

  
  if (type === 'doc') return defDocPage(ctx, it, title, p);

  const specs = it.specs.length ? `<div class="c-d-spec">${it.specs.map(s =>
    `<div><dt>${esc(s.k)}</dt><dd>${esc(s.v)}</dd></div>`).join('')}</div>` : '';

  const gallery = it.gallery.length ? `<div class="c-d-gal">${it.gallery.map(g =>
    `<img src="${esc(g)}" alt="${esc(it.title)}" loading="lazy">`).join('')}</div>` : '';

  const body = `<section class="c-sec" style="padding-top:44px">
  <div class="c-wrap">
    <nav class="c-crumb"><a href="${p}/">首页</a> <span>/</span>
      <a href="${p}/${C.segOf(type)}/">${esc(title)}</a>
      <span>/</span> <b>${esc(it.title)}</b></nav>

    <div class="c-d-wrap">
      <div class="c-d-pic">${it.cover ? `<img src="${esc(it.cover)}" alt="${esc(it.title)}">` : '<div class="cake"></div>'}</div>
      <div class="c-d-b">
        <h1>${esc(it.title)}</h1>
        ${it.excerpt ? `<p class="c-d-lead">${esc(it.excerpt)}</p>` : ''}
        ${specs}
        ${type === 'product' ? `<div class="c-d-act">
          <a class="c-btn c-btn-p c-btn-lg" href="${p}/contact?p=${encodeURIComponent(it.title)}">索取样品 / 询价</a>
          <a class="c-btn c-btn-g c-btn-lg" href="${p}/product/">看其他茶品</a>
        </div>` : ''}
      </div>
    </div>

    ${gallery}
    ${(() => {
      const PT = require('./product-text');
      const html = PT.render(it.slug);
      if (!html) return `<div class="article-content c-d-body">${require('./md').render(it.content || '')}</div>`;
      return `<div class="article-content c-d-body has-pt">${html}</div>` + PT.script();
    })()}
    ${type === 'product' ? `<div class="c-d-form"><h2>就这款，聊聊</h2>${formHtml(ctx, 'inquiry', it.title)}</div>` : ''}
    ${type === 'download' && it.fileUrl ? `<p style="margin-top:24px">
      <a class="btn btn-p btn-lg" href="${esc(it.fileUrl)}" download rel="noopener">下载这个文件${it.fileSize ? '（' + esc(it.fileSize) + '）' : ''}</a></p>` : ''}
    ${type === 'job' ? `<div class="c-d-form"><h2>投递这个岗位</h2>
      <p class="c-muted">${esc(o('job_how', '把简历发到下面的地址，或直接在下方留言。我们看完了会回你，不管成不成。'))}</p>
      ${o('mail', '') ? `<p><b>邮箱：</b>${esc(o('mail'))}</p>` : ''}
      ${formHtml(ctx, 'contact', '应聘：' + it.title)}</div>` : ''}
  </div>
</section>`;

  return {
    title: it.title + ' · ' + BRAND(),
    desc: it.excerpt || o('seo_desc', '') || o('about_short', ''),
    ogImage: it.cover,
    body: head({ ...ctx, active: 'goods' }) + '<main>' + body + '</main>' + foot(ctx) + serviceFab(ctx),
    bare: true, noSide: true, pageType: 'corp-single',
    jsonld: graph([
      SEO.org(ctx.origin, ctx.lang),
      SEO.breadcrumb(ctx.origin, ctx.lang, [
        { name: '首页', path: '/' },
        { name: title, path: '/' + C.segOf(type) + '/' },
        
        { name: it.title, path: SEO.detailUrl('', ctx.lang, type, it.slug) },
      ]),
      type === 'product' ? SEO.product(it, ctx.origin, ctx.lang) : null,
      type === 'job' ? SEO.jobPosting(it, ctx.origin, ctx.lang) : null,
    ]),
  };
}


function defDocPage(ctx, it, title, p) {
  const body = `<section class="c-sec" style="padding-top:44px">
  <div class="c-wrap">
    <nav class="c-crumb"><a href="${p}/">首页</a> <span>/</span>
      <a href="${p}/${C.segOf('doc')}/">${esc(title)}</a>
      <span>/</span> <b>${esc(it.title)}</b></nav>
    <div class="c-doc">
      <h1>${esc(it.title)}</h1>
      ${it.excerpt ? `<p class="c-doc-lead">${esc(it.excerpt)}</p>` : ''}
      ${it.cover ? `<figure class="c-doc-fig"><img src="${esc(it.cover)}" alt="${esc(it.title)}"></figure>` : ''}
      <div class="article-content c-doc-body">${require('./md').render(it.content || '')}</div>
      <div class="c-doc-foot">
        <p>${esc(o('doc_foot', '还有别的想问？直接留言，我们看完了就回。'))}</p>
        <a class="c-btn c-btn-p" href="${p}/contact?p=${encodeURIComponent(it.title)}">联系我们</a>
      </div>
    </div>
  </div>
</section>`;

  return {
    title: it.title + ' · ' + BRAND(),
    desc: it.excerpt || o('seo_desc', '') || o('about_short', ''),
    ogImage: it.cover,
    body: head({ ...ctx, active: '' }) + '<main>' + body + '</main>' + foot(ctx) + serviceFab(ctx),
    bare: true, noSide: true, pageType: 'corp-doc',
    jsonld: graph([
      SEO.org(ctx.origin, ctx.lang),
      SEO.breadcrumb(ctx.origin, ctx.lang, [
        { name: '首页', path: '/' },
        { name: title, path: '/' + C.segOf('doc') + '/' },
        { name: it.title, path: SEO.detailUrl('', ctx.lang, 'doc', it.slug) },
      ]),
    ]),
  };
}


function mapBtn() {
  const lat = o('lat', '');
  const lng = o('lng', '');
  if (!/^-?\d+(\.\d+)?$/.test(lat) || !/^-?\d+(\.\d+)?$/.test(lng)) return '';
  
  const name = encodeURIComponent(o('company', '') || BRAND() || o('addr_full', ''));
  const href = `https://uri.amap.com/marker?position=${lng},${lat}&name=${name}&src=corp&coordinate=gaode&callnative=1`;
  return `<p style="margin-top:16px">
    <a class="btn btn-g" href="${href}" target="_blank" rel="noopener">
      <svg viewBox="0 0 24 24" style="width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.7" aria-hidden="true">
        <path d="M12 21s7-6.4 7-11a7 7 0 10-14 0c0 4.6 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>
      在地图上查看</a>
  </p>`;
}




function formPathOf(key) {
  const k = String(key || '');
  if (!k) return '/contact';
  return '/contact/' + (k === 'contact' ? 'message' : k);
}


function hours2Line() {
  const H1 = String(o('hours', '') || '').trim();
  const H2 = String(o('hours2', '') || '').trim();
  const n = s => String(s || '').replace(/[^\d]/g, '');
  return H2 && n(H1) !== n(H2) ? H2 : '';
}


function pluginSlot(ctx, slot, pos, over) {
  try {
    const P = require('./plugins');
    const c2 = { ...ctx, pathname: (ctx && ctx.pathname) || '' };
    return P.render(c2, slot, { pos: pos || '', ...(over || {}) });
  } catch (e) {
    
    console.error('[corp-views] pluginSlot 失败 slot=' + slot + '：' + (e && e.message));
    return '';
  }
}


function formEntries(ctx) {
  const p = R.prefix(ctx.lang);
  const CARDS = {
    inquiry: { t: '询价与批发', d: '报个量，按量给价。散客买一饼也在这一页。' },
    sample: { t: '申请样品', d: '20 克一份，运费我们出。' },
    apply: { t: '投递简历', d: '在招岗位与要求，简历可以直接传。' },
    contact: { t: '其他留言', d: '想聊什么都行，我们都会看。' },
  };
  
  const ORDER = ['inquiry', 'sample', 'apply', 'contact'];
  const rank = k => { const i = ORDER.indexOf(k); return i < 0 ? 99 : i; };
  let forms = [];
  try { forms = C.forms(true) || []; } catch (e) { forms = []; }
  const items = forms
    .filter(f => f.key && !String(f.key).startsWith('_'))
    .filter(f => Array.isArray(f.fields) && f.fields.length)
    .sort((a, b) => rank(a.key) - rank(b.key))
    .map(f => {
      const c = CARDS[f.key] || { t: f.name, d: '' };
      return `<a class="cf-entry" href="${p}${formPathOf(f.key)}">
      <b>${esc(c.t)}</b><span>${esc(c.d)}</span><i>→</i></a>`;
    }).join('');
  return items ? `<div class="cf-entries">${items}</div>` : '';
}


function formProfile(key) {
  const P = {
    inquiry: {
      kicker: 'Wholesale',
      h1: '询价与批发',
      sub: '报个量，我们按量给价。散客买一饼也在这一页，不用换地方。',
      points: [
        { b: '起订量', t: '批发 5 饼起，散客 1 饼也发。' },
        { b: '发货', t: o('faq_ship', '') },
        { b: '账期', t: '首次合作款到发货；老客户可谈月结。' },
      ],
      note: '我们不做的：不压价换量、不换料充数、不接"照着某款做便宜版"。',
      kind: 'list',
    },
    sample: {
      kicker: 'Sample',
      h1: '申请样品',
      sub: '20 克一份，一份够泡三次。运费我们出，不用你付邮费。',
      steps: [
        { t: '填这张单', d: '收件信息填全，地址写清省市区。' },
        { t: '我们挑茶', d: '按你说的方向配 2–3 款，当天装袋。' },
        { t: '顺丰发出', d: '一般 48 小时内发出。' },
        { t: '喝完给句反馈', d: '好喝不好喝都说，比订单有用。' },
      ],
      kind: 'steps',
    },
    apply: {
      kicker: 'Careers',
      h1: '投递简历',
      sub: '简历可以没有，但得让我们知道你会干什么、想干什么。',
      jobsTitle: '现在在招',
      jobsFallback: '暂时没有公开岗位，也欢迎投——我们常年缺懂茶的人。',
      
      points: [
        { b: '做过什么茶', t: '采过、炒过、压过、卖过，说得出季节和山头，比年限有用。' },
        { b: '能不能待住', t: '制茶是慢活。上一份工作干了多久，我们会看。' },
        { b: '愿不愿意下茶山', t: '办公室的岗位也要在春茶季上过一次山，不然写不出好东西。' },
      ],
      note: '投完五天内没回音，就是这次不合适；简历我们只留在这个收件箱里，不外传。',
      kind: 'jobs',
    },
    contact: {
      kicker: 'Contact',
      h1: '联系我们',
      sub: '电话最快。不着急的事写在下面，我们都会看。',
      kind: 'contact',
    },
  };
  return P[key] || P.contact;
}


function formAside(ctx, key, prof) {
  const p = R.prefix(ctx.lang);

  if (prof.kind === 'jobs') {
    
    const jobs = (() => { try { return C.list('job', { per: 5 }).rows || []; } catch (e) { return []; } })();
    const list = jobs.length
      ? `<ul class="cf-jobs">${jobs.map(j => `<li>
          <a href="${esc(detailPath(ctx.lang, 'job', j.slug))}">${esc(j.title)}</a>
          ${j.description ? `<i>${esc(j.description)}</i>` : ''}</li>`).join('')}</ul>`
      : `<p class="cf-note">${esc(prof.jobsFallback || '')}</p>`;
    return `<aside class="cf-aside">
      <h2 class="cf-h2">${esc(prof.jobsTitle || '现在在招')}</h2>
      ${list}
      ${prof.points ? `<dl class="cf-points">${prof.points.map(x => `<div>
        <dt>${esc(x.b)}</dt><dd>${esc(x.t)}</dd></div>`).join('')}</dl>` : ''}
      <p class="cf-note">${esc(prof.note || '')}</p>
    </aside>`;
  }

  if (prof.kind === 'steps') {
    return `<aside class="cf-aside">
      <ol class="cf-steps">${(prof.steps || []).map((s, i) => `<li>
        <b>${i + 1}</b><div><h3>${esc(s.t)}</h3><p>${esc(s.d)}</p></div></li>`).join('')}</ol>
    </aside>`;
  }

  if (prof.kind === 'list') {
    return `<aside class="cf-aside">
      <dl class="cf-points">${(prof.points || []).map(x => `<div>
        <dt>${esc(x.b)}</dt><dd>${esc(x.t)}</dd></div>`).join('')}</dl>
      ${prof.note ? `<p class="cf-note">${esc(prof.note)}</p>` : ''}
    </aside>`;
  }

  
  const addr = o('addr_full', '');
  
  const normT = s => String(s || '').replace(/[^\d]/g, '');
  const H1 = String(o('hours', '') || '').trim();
  const H2 = String(o('hours2', '') || '').trim();
  const hoursLine = H2 && normT(H1) !== normT(H2) ? H1 + '　' + H2 : H1;
  return `<aside class="cf-aside">
    <div class="cf-tel"><b>${esc(TEL())}</b>
      <span>${esc(hoursLine)}</span></div>
    <p class="cf-note">${esc(addr)}${o('addr2', '') ? '<br>办事处：' + esc(o('addr2')) : ''}
      ${o('mail', '') ? '<br>' + esc(o('mail')) : ''}</p>
    ${require('./map').card({ ns: 'corp', zoom: 16, cls: 'mp-form' })}
  </aside>`;
}


function defFormPage(ctx, key) {
  const f = C.form(key);
  if (!f || !f.enabled) return null;
  const prof = formProfile(key);
  const p = R.prefix(ctx.lang);
  const sent = String((ctx.url && ctx.url.searchParams.get('sent')) || '') === '1';
  const err = String((ctx.url && ctx.url.searchParams.get('err')) || '');

  
  const banner = sent
    ? `<div class="cf-ok"><b>收到了</b><p>${esc(f.success_msg || '已收到。')}</p></div>`
    : (err ? `<div class="cf-err"><b>没发出去</b><p>${esc(err)}</p></div>` : '');

  const body = `<section class="cf-sec">
  <div class="cf-wrap">
    <div class="cf-hd">
      <p class="cf-kicker">${esc(prof.kicker || '')}</p>
      <h1>${esc(prof.h1)}</h1>
      <p class="cf-lead">${esc(prof.sub || '')}</p>
    </div>
    ${banner}
    <div class="cf-form-wrap">
      ${formAside(ctx, key, prof)}
      <div class="cf-main">
        ${pluginSlot(ctx, 'corp:contact', 'before-form')}
        ${formHtml(ctx, key, ctx.preset || '', 'cf')}
        ${pluginSlot(ctx, 'corp:contact', 'after-form')}
      </div>
    </div>
    <p class="cf-back"><a href="${p}/contact">← 所有联系方式</a></p>
  </div>
</section>`;

  return {
    title: prof.h1 + ' · ' + BRAND(),
    desc: prof.sub || '',
    body: head({ ...ctx, active: '' }) + '<main>' + body + '</main>' + foot(ctx) + serviceFab(ctx),
    bare: true, noSide: true, pageType: 'corp-form',
    jsonld: graph([
      SEO.org(ctx.origin, ctx.lang),
      SEO.breadcrumb(ctx.origin, ctx.lang, [
        { name: '首页', path: '/' }, { name: '联系我们', path: '/contact' }, { name: prof.h1, path: '/contact/' + key },
      ]),
    ]),
  };
}


function defContactPage(ctx) {
  const p = R.prefix(ctx.lang);
  const addr = o('addr_full', '');
  
  const body = `<section class="c-sec" style="padding-top:48px">
  <div class="c-wrap">
    <div class="cf-sec-t"><h1><small>Contact</small>联系我们</h1></div>
    <p class="cf-lead" style="max-width:40em">要报价、要样品、要投简历、只想问一句——分开走，填的东西不一样，回得也快。</p>
    ${formEntries(ctx)}
    ${pluginSlot(ctx, 'corp:contact', 'after-form')}
    <div class="c-cta-in" style="margin-top:clamp(30px,4vw,48px)">
      <div>
        ${(() => {
          const tel = TEL(), h1 = o('hours', ''), h2 = hours2Line();
          if (!tel && !h1 && !h2) return '';
          return '<div class="c-cta-tel">' + (tel ? '<b>' + esc(tel) + '</b>' : '')
            + ((h1 || h2) ? '<span>' + esc(h1) + (h2 ? '<br>' + esc(h2) : '') + '</span>' : '')
            + '</div>';
        })()}
        <p style="margin-top:22px;font-size:15px;color:var(--ink-2);line-height:1.85">
          ${addr ? '地址：' + esc(addr) : ''}
          ${o('addr2', '') ? '<br>办事处：' + esc(o('addr2')) : ''}
          ${o('mail', '') ? '<br>邮箱：' + esc(o('mail')) : ''}
          ${o('wechat', '') ? '<br>微信：' + esc(o('wechat')) : ''}
        </p>
        ${require('./map').card({ ns: 'corp', zoom: 16, cls: 'mp-contact' })}
      </div>
      ${formHtml(ctx, 'contact', ctx.preset || '')}
    </div>
  </div>
</section>`;
  return {
    title: '联系我们 · ' + BRAND(),
    
    desc: [TEL() ? '电话 ' + TEL() : '', o('addr_full', '')].filter(Boolean).join(' · ') || ('联系我们 · ' + BRAND()),
    body: head({ ...ctx, active: '' }) + '<main>' + body + '</main>' + foot(ctx) + serviceFab(ctx),
    bare: true, noSide: true, pageType: 'corp-contact',
    jsonld: graph([
      SEO.org(ctx.origin, ctx.lang),
      SEO.breadcrumb(ctx.origin, ctx.lang, [
        { name: '首页', path: '/' }, { name: '联系我们', path: '/contact' },
      ]),
    ]),
  };
}


function home(ctx) { return pick(ctx, 'home') || defHome(ctx); }
function listPage(ctx) { return pick(ctx, 'listPage') || defListPage(ctx); }
function singlePage(ctx) { return pick(ctx, 'singlePage') || defSinglePage(ctx); }

function formPage(ctx, key) {
  const c2 = { ...ctx, formKey: key };
  return pick(c2, 'formPage') || defFormPage(c2, key);
}
function contactPage(ctx) { return pick(ctx, 'contactPage') || defContactPage(ctx); }
function head(ctx) { return pick(ctx, 'head') || defHead(ctx); }
function foot(ctx) { return pick(ctx, 'foot') || defFoot(ctx); }

module.exports = {
  home, listPage, singlePage, contactPage, formPage, formHtml, head, foot, serviceFab, api,
  homeOn, homePath, channelPath,
};
