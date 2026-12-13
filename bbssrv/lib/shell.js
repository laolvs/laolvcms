/* AUTO-GENERATED from shared/shell.js (9df9ba98a794) — 不要直接改这个文件，改 shared/shell.js 后跑 node shared/gen-shell.js */
'use strict';

const CH = require('./chrome');
const T = require('./theme');

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
function esc(s) {
  const v = String(s == null ? '' : s);
  if (!/["'&<>]/.test(v)) return v;
  return v.replace(/["'&<>]/g, c => ESC[c]);
}


function head(o) {
  const opt = o || {};
  const desc = clip(opt.desc || '', 150);
  const og = opt.og || {};
  const out = [];

  out.push('<meta charset="utf-8">');
  out.push('<meta name="viewport" content="width=device-width, initial-scale=1">');
  out.push(`<title>${esc(opt.title || '')}</title>`);
  if (desc) out.push(`<meta name="description" content="${esc(desc)}">`);
  if (opt.canonical) out.push(`<link rel="canonical" href="${esc(opt.canonical)}">`);
  if (opt.noindex) {
    out.push(`<meta name="robots" content="noindex,${opt.noindex === 'nofollow' ? 'nofollow' : 'follow'}">`);
  }

  if (og.title || opt.title) out.push(`<meta property="og:type" content="${esc(og.type || 'website')}">`);
  if (og.title || opt.title) out.push(`<meta property="og:title" content="${esc(og.title || opt.title)}">`);
  if (og.desc || desc) out.push(`<meta property="og:description" content="${esc(og.desc || desc)}">`);
  if (og.url || opt.canonical) out.push(`<meta property="og:url" content="${esc(og.url || opt.canonical)}">`);
  if (og.image) {
    out.push(`<meta property="og:image" content="${esc(og.image)}">`);
    out.push('<meta name="twitter:card" content="summary_large_image">');
  }

  if (opt.rss && opt.rss.href) {
    out.push(`<link rel="alternate" type="application/rss+xml" title="${esc(opt.rss.title || 'RSS')}" href="${esc(opt.rss.href)}">`);
  }
  if (opt.sitemap !== null) {
    out.push(`<link rel="sitemap" type="application/xml" title="Sitemap" href="${esc(opt.sitemap || '/sitemap.xml')}">`);
  }
  if (opt.icons) out.push(opt.icons);
  if (opt.manifest) out.push(`<link rel="manifest" href="${esc(opt.manifest)}">`);
  if (opt.jsonld) out.push(`<script type="application/ld+json">${opt.jsonld}</script>`);

  
  out.push(T.boot(opt.palette || opt.theme));

  if (opt.css && opt.css.full) out.push(opt.css.full);
  else if (opt.css && opt.css.href) out.push(`<link rel="stylesheet" href="${esc(opt.css.href)}">`);

  const pal = T.inlineCss();
  if (pal) out.push(`<style>${pal}</style>`);

  if (opt.extra) out.push(opt.extra);
  return out.join('\n');
}

function clip(s, n) {
  const v = String(s || '').replace(/\s+/g, ' ').trim();
  return v.length > n ? v.slice(0, n - 1) + '…' : v;
}


function header(o) {
  const opt = o || {};
  const skin = opt.skin || {};
  const current = opt.current || '';
  const lang = opt.lang || 'zh';
  const slots = opt.slots || {};

  const brand = `<a class="sh-brand" href="${esc(skin.home || '/')}" aria-label="${esc(skin.name || '')}">`
    
    + (skin.mark === 'none' ? ''
      : `<img class="sh-mark" src="${esc(skin.mark || '/mark-white.svg')}" alt="" width="28" height="28" decoding="async">`)
    + `<span class="sh-name">${esc(skin.name || '')}</span>`
    + '</a>';

  const search = opt.search && opt.search.action
    ? `<form class="sh-search" action="${esc(opt.search.action)}" method="get" role="search">
      <input type="search" name="q" value="${esc(opt.search.value || '')}"
        placeholder="${esc(opt.search.placeholder || CH.chText(lang).search)}"
        aria-label="${esc(opt.search.placeholder || CH.chText(lang).search)}">
      <button type="submit" aria-label="${esc(CH.chText(lang).search)}">${CH.ICON.search}</button>
    </form>`
    : '';

  
  const wapOpt = opt.wap === false ? null : Object.assign({ current, lang }, opt.wap || {});
  const wapGrid = !!(wapOpt && wapOpt.grid);
  const wap = wapOpt ? CH.wapMenu(wapOpt) : '';

  
  const navBand = opt.noChan ? '' : `<div class="sh-hd-nav"><div class="sh-hd-nav-in">
      ${CH.bar(current, { lang, class: 'sh-ch', sep: false })}
    </div></div>`;

  return `<header class="sh-hd${wapGrid ? ' sh-hd--wapgrid' : ''}">
<div class="sh-hd-in">
  <div class="sh-hd-l">
    ${brand}
    ${slots.left || ''}
  </div>
  ${search}
  <div class="sh-acts">
    ${slots.right || ''}
    ${wap}
    ${opt.acts || ''}
  </div>
</div>
${navBand}
</header>`;
}



function footer(o) {
  const opt = o || {};
  const skin = opt.skin || {};
  const current = opt.current || '';
  
  const lang = opt.lang || 'zh';
  const year = opt.year || new Date().getFullYear();
  const nav = (opt.nav || []).filter(x => x && x.href);
  const pages = (opt.pages || []).filter(x => x && x.href).slice(0, 4);
  const extra = (skin.footLinks || []).filter(x => x && x.href).slice(0, 4);
  const cols = opt.cols || null;

  
  const link = (x) => {
    const ext = /^https?:/i.test(String(x.href || ''));
    return `<a href="${esc(x.href)}"${ext ? ' target="_blank" rel="noopener"' : ''}>${esc(x.label)}</a>`;
  };

  const colsHtml = cols && cols.length
    ? `<div class="sh-ft-cols">${cols.map(c => `<div class="sh-ft-col">
      <h5>${esc(c.title || '')}</h5>${(c.links || []).filter(x => x && x.href).map(link).join('')}
    </div>`).join('')}</div>`
    : `<nav class="sh-ft-links" aria-label="${esc(opt.ariaLabel || CH.chText(lang).foot)}">`
      + [...nav, ...pages, ...extra].map(link).join('')
      + '</nav>';

  const about = opt.about && opt.about.href
    ? `<a href="${esc(opt.about.href)}">${esc(skin.name || '')}</a>`
    : esc(skin.name || '');

  const icp = opt.icp && opt.icp.text
    ? `<a href="${esc(opt.icp.href || 'https://beian.miit.gov.cn/')}" target="_blank" rel="noopener nofollow">${esc(opt.icp.text)}</a>`
    : '';

  const sub = skin.tagline ? `<span class="sh-ft-sub">${esc(skin.tagline)}</span>` : '';
  const intro = skin.intro ? `<p class="sh-ft-intro">${esc(skin.intro)}</p>` : '';

  
  
  const pick = opt.noPalette ? '' : T.switcher(opt.lang || 'zh');

  
  
  const chan = (opt.chanLinks || []).filter(x => x && x.href && x.label);
  
  const chanHtml = chan.length
    ? `\n  <nav class="sh-ft-ch" aria-label="${esc(opt.chanLabel || '')}">`
      + `<span class="sh-ft-ch-t">${esc(opt.chanLabel || '')}</span>`
      + chan.map(link).join('')
      + '</nav>'
    : '';

  
  const supHtml = opt.support && opt.support.name && opt.support.href
    ? `\n    <span class="sh-ft-sup">技术支持：<a href="${esc(opt.support.href)}"${
      /^https?:/i.test(String(opt.support.href)) ? ' target="_blank" rel="noopener"' : ''
    }>${esc(opt.support.name)}</a></span>`
    : '';

  if (opt.minimal) {
    return `<footer class="sh-ft sh-ft-min"><div class="sh-ft-in">
  <nav class="sh-ft-links" aria-label="${esc(opt.ariaLabel || CH.chText(lang).foot)}">${[...nav, ...pages, ...extra].map(link).join('')}</nav>${chanHtml}
  <div class="sh-ft-bot">
    <span>${esc(opt.minimalNote || ('© ' + year + ' ' + (skin.name || '')))}</span>
    ${icp}${supHtml}
    ${skin.footNote ? `<span class="sh-ft-note">${esc(skin.footNote)}</span>` : ''}
    ${pick}
  </div>
</div></footer>${pick ? T.script() : ''}`;
  }

  return `<footer class="sh-ft"><div class="sh-ft-in">
  <div class="sh-ft-top">
    <div class="sh-ft-brand">
      <span class="sh-ft-name">${esc(skin.name || '')}</span>${sub}
      ${intro}
    </div>
    ${colsHtml}
  </div>${chanHtml}
  <div class="sh-ft-bot">
    <span>© ${year} · ${about} ${esc(opt.rights || '版权所有')}</span>
    ${icp}${supHtml}
    ${skin.footNote ? `<span class="sh-ft-note">${esc(skin.footNote)}</span>` : ''}
    ${pick}
  </div>
</div></footer>${pick ? T.script() : ''}`;
}

module.exports = { head, header, footer, esc, clip };
