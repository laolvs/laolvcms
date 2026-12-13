/* AUTO-GENERATED from shared/nav.json (0ce81bd1c64d) + shared/chrome.js (cf054bb43c4c) — 不要直接改这个文件，改 shared/nav.json / shared/chrome.js 后跑 node shared/gen-nav.js */
'use strict';

const CHANNELS = require('./nav.data.json').channels;


const CH_TEXT = {
  zh: { menu: '菜单', site: '本站', ch: '频道', search: '搜索', foot: '页脚', all: '全部', searchCh: '在其它频道搜索' },
  tw: { menu: '選單', site: '本站', ch: '頻道', search: '搜尋', foot: '頁腳', all: '全部', searchCh: '在其它頻道搜尋' },
  en: { menu: 'Menu', site: 'This site', ch: 'Channels', search: 'Search', foot: 'Footer', all: 'All', searchCh: 'Search other channels' },
  ja: { menu: 'メニュー', site: 'このサイト', ch: 'チャンネル', search: '検索', foot: 'フッター', all: 'すべて', searchCh: '他のチャンネルで検索' },
  ko: { menu: '메뉴', site: '이 사이트', ch: '채널', search: '검색', foot: '푸터', all: '전체', searchCh: '다른 채널 검색' },
  fr: { menu: 'Menu', site: 'Ce site', ch: 'Canaux', search: 'Rechercher', foot: 'Pied de page', all: 'Tout', searchCh: 'Rechercher dans les autres canaux' },
  es: { menu: 'Menú', site: 'Este sitio', ch: 'Canales', search: 'Buscar', foot: 'Pie de página', all: 'Todo', searchCh: 'Buscar en otros canales' },
  ru: { menu: 'Меню', site: 'Этот сайт', ch: 'Каналы', search: 'Поиск', foot: 'Подвал', all: 'Все', searchCh: 'Поиск по другим каналам' },
  ar: { menu: 'القائمة', site: 'هذا الموقع', ch: 'القنوات', search: 'بحث', foot: 'تذييل الصفحة', all: 'الكل', searchCh: 'البحث في القنوات الأخرى' },
};
function chText(lang) { return CH_TEXT[lang] || CH_TEXT.zh; }


const SITE_CHANNELS = String(process.env.SITE_CHANNELS || '').trim();
const SITE_HOME = String(process.env.SITE_HOME || '').trim();


const CH_OFF = /^(off|none|-|0|false)$/i.test(SITE_CHANNELS);


const HOME_CH = {
  key: 'home',
  href: SITE_HOME,
  name: {
    zh: '首页', tw: '首頁', en: 'Home', ja: 'ホーム', ko: '홈',
    fr: 'Accueil', es: 'Inicio', ru: 'Главная', ar: 'الرئيسية',
  },
  desc: {
    zh: '网站首页', tw: '網站首頁', en: 'Home page', ja: 'サイトのトップ',
    ko: '사이트 첫 페이지', fr: 'Page d’accueil', es: 'Página de inicio',
    ru: 'Главная страница', ar: 'الصفحة الرئيسية',
  },
};
const SITE_LINKS = (function () {
  const out = {};
  String(process.env.SITE_CHANNEL_LINKS || '').split(',').forEach((kv) => {
    const i = kv.indexOf('=');
    if (i > 0) out[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
  });
  return out;
})();


const EXTRA_DEF = {
  corp: {
    key: 'corp',
    name: {
      zh: '企业站', tw: '企業站', en: 'Company', ja: '企業サイト', ko: '기업 사이트',
      fr: 'Entreprise', es: 'Empresa', ru: 'Компании', ar: 'موقع الشركة',
    },
    desc: {
      zh: '茶企官网', tw: '茶企官網', en: 'Company site', ja: '企業サイト', ko: '기업 홈페이지',
      fr: 'Site d’entreprise', es: 'Sitio de empresa', ru: 'Сайт компании', ar: 'موقع الشركة',
    },
  },
};
const SITE_EXTRA = (function () {
  const out = [];
  String(process.env.SITE_CHANNEL_EXTRA || '').split(',').forEach((kv) => {
    const i = kv.indexOf('=');
    if (i <= 0) return;
    const key = kv.slice(0, i).trim();
    const href = kv.slice(i + 1).trim();
    const def = EXTRA_DEF[key];
    if (!def || !href) {
      console.error('[chrome] SITE_CHANNEL_EXTRA 里有认不出的项：' + kv
        + '（可用：' + Object.keys(EXTRA_DEF).join(',') + '）');
      return;
    }
    out.push(Object.assign({}, def, { href }));
  });
  return out;
})();

function channelsOf() {
  
  if (CH_OFF) return [];
  let list = CHANNELS;
  if (SITE_CHANNELS) {
    const keep = SITE_CHANNELS.split(',').map(s => s.trim()).filter(Boolean);
    const hit = CHANNELS.filter(c => keep.indexOf(c.key) >= 0);
    
    if (!hit.length) {
      console.error('[chrome] SITE_CHANNELS 没有匹配到任何频道：' + SITE_CHANNELS
        + '（可用：' + CHANNELS.map(c => c.key).join(',') + '）');
    } else list = hit;
  }
  if (Object.keys(SITE_LINKS).length) {
    list = list.map(c => (SITE_LINKS[c.key] ? Object.assign({}, c, { href: SITE_LINKS[c.key] }) : c));
  }
  
  if (SITE_EXTRA.length) {
    const add = SITE_EXTRA.filter(e => !list.some(c => c.key === e.key));
    if (add.length) {
      const at = list.findIndex(c => c.key === 'bbs');
      const pos = at >= 0 ? at + 1 : list.length;
      list = list.slice(0, pos).concat(add, list.slice(pos));
    }
  }
  
  if (SITE_HOME) list = [HOME_CH].concat(list);
  return list;
}

function nameOf(ch, lang) {
  const n = ch.name || {};
  return n[lang] || n.zh || ch.key;
}
function descOf(ch, lang) {
  const d = ch.desc || {};
  return d[lang] || d.zh || '';
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function baseOf(ch) {
  const h = String(ch.href || '');
  return h.endsWith('/') ? h : h + '/';
}

function bar(current, opts) {
  const o = opts || {};
  const lang = o.lang || 'zh';
  const cls = o.class || 'ch-bar';
  const sep = '<span class="ch-sep" aria-hidden="true">·</span>';
  const link = (ch) => {
    const on = ch.key === current;
    const label = esc(nameOf(ch, lang));
    const title = esc(descOf(ch, lang));
    return `<a class="ch-i${on ? ' on' : ''}" href="${esc(ch.href)}"`
      + (title ? ` title="${title}"` : '')
      + (on ? ' aria-current="page"' : '')
      + `>${label}</a>`;
  };

  
  const LIST = channelsOf();
  if (!LIST.length) return '';
  const html = o.sep === false
    ? LIST.map(link).join('')
    : LIST.map(link).join(sep);
  return `<nav class="${esc(cls)}" aria-label="${esc(chText(lang).ch)}">${html}</nav>`;
}

function footerLinks(current, opts) {
  const lang = (opts && opts.lang) || 'zh';
  return channelsOf().filter(ch => ch.key !== current).map(ch =>
    `<a href="${esc(ch.href)}">${esc(nameOf(ch, lang))}</a>`
  ).join('');
}

function list() {
  return channelsOf().map(ch => ({ key: ch.key, href: ch.href, zh: nameOf(ch, 'zh') }));
}


const ICON = {
  menu: '<svg viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M3.4 6h13.2M3.4 10h13.2M3.4 14h13.2"/></svg>',
  search: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><circle cx="9" cy="9" r="5.4"/><path d="M13.2 13.2 17 17"/></svg>',
  home: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 8.6 10 3.1l6.8 5.5"/><path d="M4.9 9.6V16h10.2V9.6"/><path d="M8.3 16v-3.6h3.4V16"/></svg>',
  folder: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.8 6.1h5l1.4 1.7h8v7.4H2.8z"/><path d="M2.8 6.1V4.9h4.3l1.3 1.2"/></svg>',
  tag: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 9.4V3.4h6l7.4 7.4-6 6z"/><circle cx="6.4" cy="6.6" r="1.1"/></svg>',
  board: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.4 4.6h13.2v8.2H8.6L5 15.8v-3H3.4z"/><path d="M6.4 7.6h7.2M6.4 10.2h4.6"/></svg>',
  chart: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 16.4V9.6h3.2v6.8zM8.4 16.4V3.6h3.2v12.8zM13.6 16.4v-4.4h3.2v4.4z"/></svg>',
  user: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="7.2" r="3.1"/><path d="M3.9 16.4c.5-3 3-4.7 6.1-4.7s5.6 1.7 6.1 4.7"/></svg>',
  shield: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2.8 4.3 5.1v4.6c0 3.4 2.3 6.3 5.7 7.5 3.4-1.2 5.7-4.1 5.7-7.5V5.1L10 2.8Z"/><path d="M7.6 9.9 9.4 11.7l3.2-3.4"/></svg>',
  plus: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M10 4.6v10.8M4.6 10h10.8"/></svg>',
  code: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 6.4 3.4 10 7 13.6M13 6.4 16.6 10 13 13.6"/></svg>',
  book: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.6 4.4h4.8a2 2 0 0 1 2 2v9.2H5.6a2 2 0 0 1-2-2z"/><path d="M16.4 4.4h-4.8a2 2 0 0 0-2 2v9.2h4.8a2 2 0 0 0 2-2z"/></svg>',
  pencil: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.1 3.7 16.3 6.9 7.4 15.8H4.2v-3.2z"/><path d="M11.3 5.5 14.5 8.7"/></svg>',
  feather: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.7 4.6c-2.5-2.5-6.6-2.5-9.1 0L3.5 16.5l11.9-2.8c2.5-2.5 2.5-6.6.3-9.1z"/><path d="M5.6 14.4 11 9"/></svg>',
  
  globe: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M3.6 8.2h12.8M3.6 11.8h12.8M10 3.2c1.9 2 2.9 4.4 2.9 6.8s-1 4.8-2.9 6.8M10 3.2C8.1 5.2 7.1 7.6 7.1 10s1 4.8 2.9 6.8"/></svg>',
  dots: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><circle cx="4.6" cy="10" r="1.2"/><circle cx="10" cy="10" r="1.2"/><circle cx="15.4" cy="10" r="1.2"/></svg>',
  list: '<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 4.4h13.6M3.2 9.4h13.6M3.2 14.4h9"/></svg>',
};

function wapMenu(o) {
  const opt = o || {};
  const lang = opt.lang || 'zh';
  const current = opt.current || '';
  const s = opt.search || null;
  
  const grid = !!opt.grid;

  const searchHtml = s && s.action
    ? `<form class="wap-search" action="${esc(s.action)}" method="get" role="search">
      <input type="search" name="q" value="${esc(s.value || '')}"
        placeholder="${esc(s.placeholder || chText(lang).search)}"
        aria-label="${esc(s.label || chText(lang).search)}">
      <button type="submit" aria-label="${esc(s.label || chText(lang).search)}">${ICON.search}</button>
    </form>`
    : '';

  
  const itemList = (opt.items || []).filter(it => it && it.href);
  const items = itemList.map(it =>
    `<a href="${esc(it.href)}"${it.on ? ' class="on" aria-current="page"' : ''}`
    + `${it.ext ? ' target="_blank" rel="noopener"' : ''}>`
    + `${ICON[it.icon] || ''}<span>${esc(it.label)}</span></a>`
  ).join('');

  
  const gridItems = itemList.map(it => {
    const on = it.on || (current === 'home' && it.icon === 'home');
    return `<a href="${esc(it.href)}"${on ? ' class="on" aria-current="page"' : ''}`
      + `${it.ext ? ' target="_blank" rel="noopener"' : ''}>`
      + `<span class="gi">${ICON[it.icon] || ICON.code}</span>`
      + `<span class="gt">${esc(it.label)}</span></a>`;
  }).join('');

  const showCh = opt.channels !== false;
  const CH_ICON = {
    home: 'home', blog: 'folder', blogs: 'book', bbs: 'board', code: 'code',
    stat: 'chart', wp: 'pencil', tc: 'feather',
  };
  
  const hasHomeItem = itemList.some(it => it.icon === 'home');
  const chList = channelsOf().filter(ch => !(grid && hasHomeItem && ch.key === 'home'));
  const chs = showCh ? chList.map(ch => {
    const on = ch.key === current;
    
    return grid
      ? `<a href="${esc(ch.href)}"${on ? ' class="on" aria-current="page"' : ''}>`
        + `<span class="gi">${ICON[CH_ICON[ch.key] || 'code']}</span>`
        + `<span class="gt">${esc(nameOf(ch, lang))}</span></a>`
      : `<a href="${esc(ch.href)}"${on ? ' class="on" aria-current="page"' : ''}>`
        + `${ICON[CH_ICON[ch.key] || 'code']}<span>${esc(nameOf(ch, lang))}</span></a>`;
  }).join('') : '';

  
  const authHtml = opt.auth
    ? `<div class="wap-auth">${opt.auth}</div>`
    : '';
  const tipHtml = opt.tip ? `<p class="wap-tip">${opt.tip}</p>` : '';

  const js = `<script>(function(){
if(window.__wapNavOn)return;window.__wapNavOn=1;
function close(e){
  var inside=e&&e.target&&e.target.closest&&e.target.closest('.wap-nav');
  var all=document.querySelectorAll('.wap-nav[open]');
  for(var i=0;i<all.length;i++){if(all[i]!==inside)all[i].removeAttribute('open');}
}
document.addEventListener('click',close);
document.addEventListener('keydown',function(e){if(e.key==='Escape')close(null);});
})();</script>`;

  
  const chGroup = chs && !grid
    ? `<div class="wap-nav-sep">${esc(chText(lang).ch)}</div>
    <nav class="wap-nav-list" aria-label="${esc(chText(lang).ch)}">${chs}</nav>`
    : '';

  return `<details class="wap-nav${grid ? ' wap-nav--grid' : ''}">
  <summary class="wap-nav-btn" title="${esc(chText(lang).menu)}"
    aria-label="${esc(chText(lang).menu)}">${ICON.menu}</summary>
  <div class="wap-nav-body${grid ? ' wap-nav-body--full' : ''}">
    ${searchHtml}
    ${grid
      ? `<nav class="wap-grid" aria-label="${esc(chText(lang).site)}">${gridItems}${chs}</nav>`
      : (items ? `<nav class="wap-nav-list" aria-label="${esc(chText(lang).site)}">${items}</nav>` : '')}
    ${chGroup}
    ${authHtml}
    ${tipHtml}
  </div>
</details>${js}`;
}


const SEARCHABLE = ['blog', 'blogs', 'bbs', 'code'];

function searchTabs(o) {
  const opt = o || {};
  const lang = opt.lang || 'zh';
  const q = String(opt.q || '');
  const qq = encodeURIComponent(q);
  const current = opt.current || 'blog';

  const allowed = channelsOf().map(c => c.key);
  
  const LIST = channelsOf();
  
  const SEARCH_AT = (function () {
    const out = {};
    String(process.env.SITE_CHANNEL_SEARCH || '').split(',').forEach((kv) => {
      const i = kv.indexOf('=');
      if (i > 0) out[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
    });
    return out;
  })();
  const searchBase = (ch) => (SEARCH_AT[ch.key] ? baseOf({ href: SEARCH_AT[ch.key] }) : baseOf(ch));
  const blogBase = searchBase(LIST.find(c => c.key === 'blog') || { href: '/' });
  const rows = [{ key: 'all', label: chText(lang).all, href: `${blogBase}search?q=${qq}&ch=all` }];
  for (const ch of LIST) {
    if (allowed.indexOf(ch.key) < 0) continue;
    if (SEARCHABLE.indexOf(ch.key) < 0) continue;
    rows.push({
      key: ch.key,
      label: nameOf(ch, lang),
      href: `${searchBase(ch)}search?q=${qq}`,
    });
  }

  const items = rows.map(r => {
    const on = r.key === current;
    return `<a class="search-ch-i${on ? ' on' : ''}" href="${esc(r.href)}"`
      + (on ? ' aria-current="page"' : '') + `>${esc(r.label)}</a>`;
  }).join('');

  return `<nav class="search-ch" aria-label="${esc(chText(lang).searchCh)}">${items}</nav>`;
}


function css(bp) {
  const n = Number(bp) > 0 ? Number(bp) : 860;
  return `
.wap-nav{display:none;flex:0 0 auto}
.wap-nav>summary{list-style:none;cursor:pointer}
.wap-nav>summary::-webkit-details-marker{display:none}
.wap-nav-btn{display:flex;align-items:center;justify-content:center;width:34px;height:34px;border-radius:4px;border:1px solid transparent;background:transparent;color:#fff;cursor:pointer}
.wap-nav-btn:hover{background:rgba(255,255,255,.2)}
.wap-nav[open]>.wap-nav-btn{background:rgba(255,255,255,.22)}
.wap-nav-btn svg{display:block}
.wap-nav-body{position:absolute;right:8px;top:calc(100% + 6px);z-index:60;width:min(302px,calc(100vw - 24px));max-height:calc(100vh - 84px);overflow:auto;padding:8px;background:#fff;border:1px solid var(--box-line,#dfdfdf);border-radius:6px;box-shadow:0 12px 32px rgba(0,0,0,.18);text-align:left}
.wap-search{display:flex;gap:6px;padding:2px 2px 9px;margin-bottom:7px;border-bottom:1px solid var(--line2,#ececec)}
.wap-search input{flex:1 1 auto;min-width:0;height:38px;padding:0 11px;border:1px solid var(--line,#ddd);border-radius:4px;background:#fff;color:var(--ink,#1f2328);font:inherit;font-size:16px}
.wap-search input:focus{outline:none;border-color:var(--brand-deep,#0076c2);box-shadow:0 0 0 3px rgba(0,147,240,.16)}
.wap-search button{flex:0 0 auto;width:38px;height:38px;border:0;border-radius:4px;background:var(--brand-deep,#0076c2);color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center}
.wap-search button:hover{background:var(--brand,#0093f0)}
.wap-nav-list{display:block}
.wap-nav-list a{display:flex;align-items:center;gap:10px;padding:10px 11px;border-radius:4px;font-size:15px;line-height:1.3;color:var(--ink,#1f2328);text-decoration:none}
.wap-nav-list a svg{flex:0 0 auto;color:var(--ink3,#626c7a)}
.wap-nav-list a:hover{background:var(--brand-dim,#eaf6fe);color:var(--brand-ink,#21759b);text-decoration:none}
.wap-nav-list a:hover svg{color:var(--brand-ink,#21759b)}
.wap-nav-list a.on{background:var(--brand-dim,#eaf6fe);color:var(--brand-ink,#21759b);font-weight:700}
.wap-nav-list a.on svg{color:var(--brand-ink,#21759b)}
.wap-nav-sep{margin:7px 0 2px;padding:7px 11px 1px;border-top:1px solid var(--line2,#ececec);font-size:13px;letter-spacing:.02em;color:var(--ink3,#626c7a)}

.wap-nav-body--full{position:fixed;left:0;right:0;top:var(--hd,56px);bottom:0;
  width:auto;max-height:none;height:auto;
  border:0;border-top:1px solid var(--line2,#ececec);border-radius:0;box-shadow:none;
  padding:14px var(--pad,18px) calc(24px + env(safe-area-inset-bottom,0px));
  background:#fff;overflow-y:auto;overscroll-behavior:contain;text-align:left}
.wap-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:2px;margin:6px 0 2px}
.wap-grid a{display:flex;flex-direction:column;align-items:center;gap:6px;
  padding:9px 2px 7px;border-radius:var(--r,4px);text-decoration:none;
  -webkit-tap-highlight-color:transparent}
.wap-grid a:hover{background:var(--brand-dim,#eaf6fe);text-decoration:none}
.wap-grid .gi{width:44px;height:44px;flex:none;border-radius:12px;display:grid;place-items:center;
  background:var(--brand-dim,#eaf6fe);color:var(--brand-ink,#21759b)}
.wap-grid .gi svg{width:22px;height:22px;stroke-width:1.6}
.wap-grid .gt{font-size:12.5px;line-height:1.2;color:var(--ink2,#4a5361);text-align:center;
  max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wap-grid a.on .gi{background:var(--brand,#0093f0);color:#fff}
.wap-grid a.on .gt{color:var(--brand-ink,#21759b);font-weight:600}
.wap-auth{display:flex;gap:10px;margin:16px 0 0;padding-top:14px;border-top:1px solid var(--line2,#ececec)}
.wap-auth a{flex:1 1 0;display:flex;align-items:center;justify-content:center;height:42px;
  border:1px solid var(--brand-deep,#0076c2);border-radius:var(--r,4px);background:#fff;
  color:var(--brand-deep,#0076c2);font-size:15px;font-weight:700;text-decoration:none}
.wap-auth a:hover{text-decoration:none;background:var(--brand-dim,#eaf6fe)}
.wap-auth a.primary{background:var(--brand-deep,#0076c2);color:#fff}
.wap-auth a.primary:hover{background:var(--brand,#0093f0);border-color:var(--brand,#0093f0)}
.wap-tip{margin:12px 0 0;font-size:12.5px;line-height:1.6;color:var(--ink3,#626c7a);text-align:center}

@media (max-width:${n}px){.wap-nav{display:block}}

.search-ch{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px}
.search-ch-i{display:inline-flex;align-items:center;height:30px;padding:0 13px;border:1px solid var(--line,#ddd);border-radius:99px;background:#fff;color:var(--ink2,#4a5361);font-size:13.5px;text-decoration:none}
.search-ch-i:hover{border-color:var(--brand-deep,#0076c2);color:var(--brand-ink,#21759b);text-decoration:none}
.search-ch-i.on{background:var(--brand-deep,#0076c2);border-color:var(--brand-deep,#0076c2);color:#fff;font-weight:700}
`;
}

module.exports = {
  bar, footerLinks, list, wapMenu, searchTabs, css, ICON,
  nameOf, descOf, baseOf, CHANNELS, SEARCHABLE, chText,
  
  channelsOf,
};
