'use strict';
const H = require('./html');
const { BLOG, HUB } = require('../lib/origins');
const i18n = require('../lib/i18n');
const CH = require('../lib/chrome');
const S = require('../lib/shell');   
const SK = require('../lib/skins');  
const BRAND = require('../lib/icons');  
const T = require('../lib/theme');   
const { t } = i18n;

// 站名：配了 STAT_SITE_NAME 就用它，否则跟随语言（中文「网站统计」/ 英文 Analytics）。
// 这里以前是 t('老吕统计') —— 中文环境会把作者的名字印到每个页面的标题与 logo 上。
const SITE_NAME = (locale) => String(process.env.STAT_SITE_NAME || '').trim() || t('网站统计');

const MENU = [
  { p: 'overview', t: '概况', i: 'overview' },
  { p: 'realtime', t: '实时', i: 'realtime' },
  { p: 'visits', t: '访问明细', i: 'visits' },
  {
    t: '流量分析', i: 'trend', items: [
      ['trend', '趋势分析'], ['weekmonth', '周月分析'],
    ],
  },
  {
    t: '来路分析', i: 'src', items: [
      ['src-overview', '来路概览'], ['src-detail', '来路汇总'],
      ['src-search', '搜索引擎'], ['src-external', '外部链接'],
      ['src-keywords', '关键词'], ['src-ai', 'AI 引荐'],
    ],
  },
  {
    t: '内容分析', i: 'content', items: [
      ['content-pages', '受访页面'], ['content-entry', '入口页面'],
      ['content-dir', '目录分析'], ['content-hosts', '受访域名'],
    ],
  },
  {
    t: '吸引力分析', i: 'engage', items: [
      ['aud-vtype', '新老访客'], ['aud-engage', '互动度'],
    ],
  },
  {
    t: '访问者信息', i: 'visitor', items: [
      ['aud-sys', '系统环境'], ['aud-env', '环境详情'],
      ['aud-geo', '地域分布'], ['aud-isp', '运营商'], ['aud-ip', '访问IP'],
    ],
  },
  {
    t: '渠道追踪', i: 'utm', items: [
      ['utm-analysis', '渠道分析'], ['utm-setup', '渠道设置'],
      ['ga-import', 'GA 导入'],
    ],
  },
  { p: 'heatmap', t: '热力图', i: 'heat' },
  { p: 'record', t: '屏幕录制', i: 'record' },
  {
    t: '用户行为分析', i: 'events', items: [
      ['events', '事件分析'],
    ],
  },
  { p: 'bots', t: '蜘蛛统计', i: 'bots' },
  { p: 'downloads', t: '下载统计', i: 'download' },
  { p: 'config', t: '配置', i: 'config' },
];

const ADMIN_MENU = { p: 'platform', t: '统计管理' };

const RANGES = [
  ['today', '今日'], ['yesterday', '昨日'], ['7', '近 7 天'],
  ['30', '近 30 天'], ['90', '近 90 天'],
];

// 下载统计是按站点开通的插件：没开通的站点连菜单都不出现
function visibleMenu(plugins) {
  const on = !!(plugins && plugins.downloads);
  return on ? MENU : MENU.filter(m => m.p !== 'downloads');
}

function menuHtml(active, isAdmin, plugins) {
  const main = visibleMenu(plugins).map(m => {
    if (m.p) return `<a data-p="${m.p}"${active === m.p ? ' class="on"' : ''}>${navIcon(m.i)}<span class="ms-nl">${H.esc(t(m.t))}</span></a>`;
    const open = m.items.some(([p]) => p === active) ? ' open' : '';
    return `<div class="ms-nav-grp${open}">
      <div class="ms-nav-t" onclick="this.parentNode.classList.toggle('open')">${navIcon(m.i)}<span class="ms-nl">${H.esc(t(m.t))}</span><span class="ms-arr">▶</span></div>
      <div class="ms-nav-body">${m.items.map(([p, tt]) => `<a data-p="${p}"${active === p ? ' class="on"' : ''}>${H.esc(t(tt))}</a>`).join('')}</div>
    </div>`;
  }).join('');

  return main;
}

function flatPanels() {
  const out = [];
  for (const m of MENU) {
    if (m.p) out.push(m.p);
    else for (const [p] of m.items) out.push(p);
  }
  return out;
}

const NAVI = {
  overview: `<g><rect x="3.2" y="3.2" width="5.6" height="5.6" rx="1.3"/><rect x="11.2" y="3.2" width="5.6" height="5.6" rx="1.3"/>
    <rect x="3.2" y="11.2" width="5.6" height="5.6" rx="1.3"/><rect x="11.2" y="11.2" width="5.6" height="5.6" rx="1.3"/></g>`,
  realtime: `<path d="M2.6 10.6h3.2l2-5.4 2.7 9.2 2.1-3.8h3"/>`,
  visits: `<circle cx="3.6" cy="6" r=".9" fill="currentColor" stroke="none"/><path d="M6.6 6h10"/>
    <circle cx="3.6" cy="10" r=".9" fill="currentColor" stroke="none"/><path d="M6.6 10h10"/>
    <circle cx="3.6" cy="14" r=".9" fill="currentColor" stroke="none"/><path d="M6.6 14h6.4"/>`,
  trend: `<path d="M3 14.6 7.5 9.4l3.1 2.9L17 5.2"/><path d="M13.2 5.2H17v3.8"/>`,
  src: `<path d="M11 4.2h5.2v11.6H11"/><path d="M3 10h8.8"/><path d="M8.6 6.8 11.8 10l-3.2 3.2"/>`,
  content: `<path d="M5.2 2.8h6.4l3.2 3.2v11.2H5.2z"/><path d="M11.4 2.8v3.4h3.4"/><path d="M8 10.4h4.2M8 13.4h2.8"/>`,
  engage: `<path d="M10 16.4c-1.4-.9-6.6-4.1-6.6-8.2A3.5 3.5 0 0 1 10 6.2a3.5 3.5 0 0 1 6.6 2c0 4.1-5.2 7.3-6.6 8.2Z"/>`,
  visitor: `<circle cx="10" cy="6.8" r="3"/><path d="M4.2 16.6c.6-3.1 3-4.9 5.8-4.9s5.2 1.8 5.8 4.9"/>`,
  utm: `<path d="M9.6 3.2H3.2v6.4l7.3 7.3a1.5 1.5 0 0 0 2.1 0l4.3-4.3a1.5 1.5 0 0 0 0-2.1L9.6 3.2Z"/>
    <circle cx="6.5" cy="6.5" r="1.1"/>`,
  heat: `<path d="M3.4 3.4h13.2v13.2H3.4z"/><path d="M7.8 3.4v13.2M12.2 3.4v13.2M3.4 7.8h13.2M3.4 12.2h13.2"/>`,
  record: `<rect x="2.8" y="5.6" width="9.8" height="8.8" rx="1.8"/><path d="M12.6 9.3 17.2 6.9v6.2l-4.6-2.4"/>`,
  events: `<path d="M4.6 3.4 15 10.1l-4.4.9-1.7 4.3z"/>`,
  bots: `<rect x="3.4" y="7.2" width="13.2" height="9" rx="2.2"/>
    <circle cx="7.6" cy="11.6" r="1" fill="currentColor" stroke="none"/>
    <circle cx="12.4" cy="11.6" r="1" fill="currentColor" stroke="none"/>
    <path d="M10 7.2V4.6"/><circle cx="10" cy="3.6" r="1.1"/>`,
  download: `<path d="M10 3.4v9"/><path d="M6.5 9.2 10 12.8l3.5-3.6"/><path d="M4 14.6v2.2h12v-2.2"/>`,
  config: `<path d="M3.2 6.4h13.6M3.2 13.6h13.6"/>
    <circle cx="7.2" cy="6.4" r="1.9"/><circle cx="12.8" cy="13.6" r="1.9"/>`,
};

const ICONS = {
  home: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor"
    stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3.2 8.6 10 3.1l6.8 5.5"/><path d="M4.9 9.6V16h10.2V9.6"/><path d="M8.3 16v-3.6h3.4V16"/></svg>`,
  globe: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor"
    stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
    <circle cx="10" cy="10" r="6.9"/><path d="M3.1 10h13.8"/>
    <path d="M10 3.1c1.9 2 2.9 4.4 2.9 6.9s-1 4.9-2.9 6.9c-1.9-2-2.9-4.4-2.9-6.9S8.1 5.1 10 3.1Z"/></svg>`,
  check: `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor"
    stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M3.5 8.4 6.4 11.2 12.5 5"/></svg>`,
  shield: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor"
    stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M10 2.8 4.3 5.1v4.6c0 3.4 2.3 6.3 5.7 7.5 3.4-1.2 5.7-4.1 5.7-7.5V5.1L10 2.8Z"/>
    <path d="M7.6 9.9 9.4 11.7l3.2-3.4"/></svg>`,
  back: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor"
    stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M15.6 10H4.8"/><path d="M9.4 5.2 4.6 10l4.8 4.8"/></svg>`,
  user: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor"
    stroke-width="1.5" stroke-linecap="round" aria-hidden="true">
    <circle cx="10" cy="7.2" r="3.1"/><path d="M3.9 16.4c.5-3 3-4.7 6.1-4.7s5.6 1.7 6.1 4.7"/></svg>`,
  exit: `<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor"
    stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12.4 3.6H5.2v12.8h7.2"/><path d="M9.6 10h7.2"/><path d="M14.3 7.4 16.9 10l-2.6 2.6"/></svg>`,
};

function navIcon(name) {
  const d = NAVI[name];
  if (!d) return '';
  return `<svg class="ms-ni" viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor"
    stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}

function langMenu(locale, search) {
  const langs = i18n.list();
  if (langs.length < 2) return '';
  const cur = locale || 'zh-CN';
  const curName = (langs.find(l => l.code === cur) || {}).name || cur;
  const title = t('切换语言（当前 {a}）', { a: curName });

  const link = code => {
    let href;
    try {
      const q = new URLSearchParams(String(search || '').replace(/^\?/, ''));
      q.set('lang', code);
      href = '?' + q.toString();
    } catch (e) {
      href = '?lang=' + encodeURIComponent(code);
    }
    return href;
  };

  const items = langs.map(l => {
    const on = l.code === cur;
    return `<a class="ms-langitem${on ? ' on' : ''}" href="${H.esc(link(l.code))}"
      role="menuitemradio" aria-checked="${on ? 'true' : 'false'}"${on ? ' aria-current="true"' : ''}>
      <span>${H.esc(l.name)}</span>${on ? ICONS.check : ''}</a>`;
  }).join('');

  return `<details class="ms-langdd" id="langDD">
    <summary class="ms-topact" title="${H.esc(title)}" aria-label="${H.esc(title)}"
      aria-haspopup="true">${ICONS.globe}</summary>
    <div class="ms-langmenu" role="menu">${items}</div>
  </details>`;
}

function homeButton() {
  const title = t('回到首页');
  return `<a class="ms-topact" href="/" title="${H.esc(title)}" aria-label="${H.esc(title)}">${ICONS.home}</a>`;
}


function footBar(ctx) {
  const c = ctx || {};
  
  const links = [
    ['/admin', t('数据后台')],
    ['/account', t('用户中心')],
  ].concat(HUB ? [
    [BLOG + '/', t('博客')],
    [BLOG + '/privacy-policy.html', t('隐私政策')],
  ] : []).filter(([href]) => !(c.isShare && href === '/account'));   

  return S.footer({
    skin: SK.skinOf('stat'),
    current: 'stat',
    cols: [
      { title: t('产品'), links: links.slice(0, 2).map(([href, label]) => ({ href, label })) },
      { title: t('频道'), links: links.slice(2).map(([href, label]) => ({ href, label })) },
    ],
    about: HUB ? { href: BLOG + '/about.html' } : null,
    rights: t('版权所有'),
    year: new Date().getFullYear(),
  });
}

function noticeBar() {
  let txt = '';
  try { txt = String(require('../lib/platform-ops').getSetting('notice') || '').trim(); } catch (e) { txt = ''; }
  if (!txt) return '';
  return `<div class="ms-body" style="padding-bottom:0"><div class="ms-alert" style="margin-bottom:0">
  <b>${H.esc(t('平台公告'))}</b><div style="margin-top:4px;white-space:pre-wrap">${H.esc(txt)}</div></div></div>`;
}

function layout(ctx) {
  const { user, sites, site, active, range, isShare, content, hasData, build, isAdmin, search } = ctx;
  const locale = ctx.locale || 'zh-CN';
  const siteOptions = (sites || []).map(s =>
    `<option value="${H.esc(s.id)}"${site && s.id === site.id ? ' selected' : ''}>${H.esc(s.name)}（${H.esc(s.domain)}）</option>`
  ).join('');

  const adminLink = (!isShare && isAdmin && !ctx.standalone)
    ? `<a class="ms-topact ms-topact-admin" href="${H.esc(BLOG)}/admin/platform"
         title="${H.esc(t('统计管理（在博客后台里）'))}">${ICONS.shield}</a>`
    : '';
  const backLink = ctx.standalone
    ? `<a class="ms-topact" href="/admin" title="${H.esc(t('回统计后台'))}">${ICONS.back}</a>`
    : '';

  const acts = isShare
    ? `${homeButton()}${langMenu(locale, ctx.search)}
       <span class="ms-topact" style="cursor:default">${H.esc(t('只读分享'))}</span>`
    : `${backLink}${adminLink}${homeButton()}${langMenu(locale, ctx.search)}
       <a class="ms-topact" href="${H.esc(BLOG)}/account" title="${H.esc(t('账号'))}">${ICONS.user}</a>
       <a class="ms-topact" href="#" onclick="MS.logout();return false"
          title="${H.esc(t('退出'))}" aria-label="${H.esc(t('退出'))}">${ICONS.exit}</a>`;

  const chLang = String(locale).toLowerCase().startsWith('en') ? 'en' : 'zh';

  const wapItems = [
    { href: '/admin', label: t('数据后台'), icon: 'chart' },
    { href: `${BLOG}/account`, label: t('用户中心'), icon: 'user' },
  ];
  if (!isShare && isAdmin) {
    wapItems.push({ href: `${BLOG}/admin/platform`, label: t('统计管理'), icon: 'shield' });
  }
  const mNav = CH.wapMenu({
    current: 'stat',
    lang: chLang,
    search: {
      action: '/search',
      placeholder: t('搜索站点或页面'),
    },
    items: isShare ? [{ href: '/admin', label: t('数据后台'), icon: 'chart' }] : wapItems,
  });

  return `<!DOCTYPE html>
<html lang="${H.esc(locale)}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${ctx.standalone ? H.esc(t('统计管理')) + ' · ' : ''}${site ? H.esc(site.name) + ' · ' : ''}${H.esc(SITE_NAME(locale))}</title>
${BRAND.HEAD_LINKS}
${T.boot()}
${ctx.inlineStyle || `<link rel="stylesheet" href="${H.asset('/admin.css')}">`}
<style>${T.inlineCss()}</style>
</head><body${ctx.embed ? ' class="ms-embed"' : ''}>
${ctx.embed ? '' : `<header class="ms-hd"><div class="ms-hd-in">
  <a class="ms-logo" href="${ctx.standalone ? '/platform' : '/'}"><img src="/mark-white.svg" alt="" width="30" height="30" decoding="async"><span>${ctx.standalone ? H.esc(t('统计管理')) : H.esc(SITE_NAME(locale))}</span></a>
  <div class="ms-hd-mid">
    ${sites && sites.length > 1 && !isShare ? `<select class="ms-sitesel" id="siteSel" onchange="MS.switchSite(this.value)" aria-label="${H.esc(t('切换站点'))}">${siteOptions}</select>` : ''}
    ${sites && sites.length === 1 && !isShare ? `<div class="ms-siteone">${H.esc(sites[0].name)}（${H.esc(sites[0].domain)}）</div>` : ''}
    ${CH.bar('stat', { class: 'mod-switch d-only', lang: chLang })}
  </div>
  <div class="ms-topacts">${mNav}${acts}</div>
</div></header>`}
${ctx.standalone ? `<div class="ms-shell ms-shell-flat">
  <main class="ms-main">
    ${noticeBar()}
    <div class="ms-body" id="body">${content || ''}</div>
  </main>
</div>` : `<div class="ms-shell">
  <aside class="ms-side">
    <nav class="ms-nav" id="nav">${menuHtml(active, isAdmin, ctx.plugins)}</nav>
    ${isShare ? '' : `<div class="ms-side-foot">
      <span class="ms-foot-me" title="${H.esc(user?.display || user?.email || '')}">${H.esc(user?.display || user?.email || '')}</span>
    </div>`}
  </aside>
  <main class="ms-main">
    ${ctx.noTop ? '' : `<div class="ms-top" id="top">
      ${site ? `<span class="ms-cur${ctx.hasData ? '' : ' off'}"><i></i>${H.esc(site.name)}（${H.esc(site.domain)}）${ctx.hasData ? '' : ' · ' + H.esc(t('无数据'))}</span>` : ''}
      <span class="ms-seg" id="rangeSeg">${RANGES.map(([v, label]) =>
        `<button data-r="${v}"${range === v ? ' class="on"' : ''}>${H.esc(t(label))}</button>`).join('')}</span>
      <span class="ms-dates">
        <input type="date" id="d1" aria-label="${H.esc(t('开始日期'))}"><span class="ms-tilde">~</span><input type="date" id="d2" aria-label="${H.esc(t('结束日期'))}">
        <button class="ms-btn" onclick="MS.applyCustom()">${H.esc(t('查看'))}</button>
      </span>
      <span class="ms-hint" id="hint"></span>
    </div>`}
    ${noticeBar()}
    <div class="ms-body" id="body">${content || ''}</div>
  </main>
</div>`}
<div class="ms-drawer" id="drawer" onclick="if(event.target===this)MS.closeDrawer()"><div><button class="ms-close" onclick="MS.closeDrawer()">×</button><div id="drawerBody"></div></div></div>
<script>window.MS_BOOT=${JSON.stringify({
    siteId: site ? site.id : null,
    domain: site ? site.domain : null,
    baseUrl: site ? (site.base_url || '') : '',
    build: build || '',
    active, range, isShare: !!isShare,
    locale,
    sites: (sites || []).map(s => ({ id: s.id, name: s.name, domain: s.domain })),
  }).replace(/</g, '\\u003c')};</script>
${i18n.clientScript(locale)}
<script src="${H.asset('/admin.js')}"></script>
${ctx.embed ? `<script>(function(){
  var last = 0;
  function send() {
    var h = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight);
    if (h === last) return;
    last = h;
    try { parent.postMessage({ type: 'laolv-platform-height', h: h }, '*'); } catch (e) {}
  }
  if (window.ResizeObserver) new ResizeObserver(send).observe(document.body);
  window.addEventListener('load', send);
  window.addEventListener('resize', send);
  setTimeout(send, 60);
  setTimeout(send, 500);
})();</script>` : ''}
</body></html>`;
}

module.exports = { layout, footBar, noticeBar, menuHtml, visibleMenu, MENU, RANGES, flatPanels, esc: H.esc, fmt: H.fmt, pct: H.pct, dur: H.dur, bar: H.bar, empty: H.empty };
