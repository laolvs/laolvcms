'use strict';
const R = require('../lib/report');
const H = require('./html');
const { t: __ } = require('../lib/i18n');
const W = require('./widgets');

const { esc, fmt, pct, dur, bar, empty, table, card, kpis, chart, catLabel, totalOf } = H;

const h1 = (t, sub) => `<h1 class="ms-h1">${esc(t)}${sub ? ` <small class="ms-h2" style="font-weight:400">${esc(sub)}</small>` : ''}</h1>`;



function cmpCol(def, prev, key) {
  return Object.assign({}, def, {
    metric: 1, metricKey: key,
  });
}

function metricCols(firstCol, opt = {}) {
  const cols = [firstCol];
  const pick = opt.metrics || ['ip', 'pv', 'uv', 'nu', 'sessions', 'avgPv', 'bounceRate', 'avgDur'];
  const def = {
    ip: { t: __('IP数'), k: 'ip', num: 1, metric: 1, metricKey: 'ip', sumMode: 'none' },
    pv: { t: __('浏览量(PV)'), k: 'pv', num: 1, metric: 1, metricKey: 'pv', sumMode: 'sum' },
    uv: { t: __('访客数(UV)'), k: 'uv', num: 1, metric: 1, metricKey: 'uv', sumMode: 'none' },
    nu: { t: __('新访客数'), k: 'nu', num: 1, metric: 1, metricKey: 'nu', sumMode: 'sum' },
    sessions: { t: __('会话数'), k: 'sessions', num: 1, metric: 1, metricKey: 'sessions', sumMode: 'sum' },
    avgPv: { t: __('平均浏览页数'), render: r => r.avgPv ?? '-', num: 1, metric: 1, metricKey: 'avgPv', sumMode: 'weighted' },
    bounceRate: { t: __('跳出率'), render: r => pct(r.bounceRate), num: 1, metric: 1, metricKey: 'bounceRate', sumMode: 'weighted' },
    avgDur: { t: __('平均访问时长'), render: r => dur(r.avgDur), num: 1, metric: 1, metricKey: 'avgDur', sumMode: 'weighted' },
  };
  for (const m of pick) cols.push(def[m]);
  return cols;
}

function pageCharts(db, site, w, dim, q, opt = {}) {
  const tr = R.trend(db, site, w);
  const METRICS = [
    ['pv', __('浏览量(PV)')], ['uv', __('访客数(UV)')], ['sessions', __('会话数')], ['newVisitors', __('新访客数')],
  ];
  const mi = (q && q['m_' + (opt.tabId || 'pageTabs')]) || opt.metric || 'pv';
  const cur = METRICS.find(x => x[0] === mi) || METRICS[0];

  const line = H.chart(opt.lineId || 'cvPageTrend', {
    kind: 'line',
    labels: tr.series.map(r => r.label),
    series: [{ name: cur[1], values: tr.series.map(r => r[mi] || 0), color: '#0093f0' }],
    height: 230,
  });

  const rows = R.dimMetrics(db, site, w, dim, { limit: opt.topN || 12, skipIp: true, where: opt.where })
    .filter(r => r.pv > 0);
  const labelOf = opt.labelOf || (k => k);
  const pieRows = rows.map(r => ({ k: labelOf(r.key), pv: r.pv }));

  const pie = H.chart(opt.pieId || 'cvPagePie', {
    kind: 'pie',
    labels: pieRows.map(r => r.k),
    series: [{ name: 'PV', values: pieRows.map(r => r.pv) }],
    height: 250,
    centerLabel: opt.centerLabel || '合计 PV',
    maxSlices: 8,
    emptyText: opt.emptyPie || '没有可归因的数据',
  });

  const tabs = W.metricTabs(opt.tabId || 'pageTabs', mi, METRICS.map(([k, t]) => [k, t]));

  return '<div class="ms-row ms-row-wide">' +
    card(`${esc(opt.title || '指标趋势')} <small>${tr.bucket === 'hour' ? '按小时' : '按天'}</small>`,
      `<div class="ms-filters-row" style="margin-bottom:8px">${tabs}</div>` + line) +
    card(esc(opt.pieTitle || '占比'), pie) +
    '</div>';
}

function pageOf(q = {}) {
  const n = parseInt(q.limit, 10);
  const limit = [15, 20, 30, 40].includes(n) ? n : 15;
  const offset = Math.max(0, parseInt(q.offset, 10) || 0);
  return { limit, offset };
}

function listTable(cols, rows, q, opt = {}) {
  const html = W.metricTable(cols, rows, opt);
  const total = rows && rows.total != null ? rows.total : (rows || []).length;
  if (total <= (opt.pageSize || 15) && !(parseInt(q && q.offset, 10) > 0)) return html;
  return html + W.pager(q || {}, total, { size: opt.pageSize });
}

function dimTable(db, site, w, dim, firstCol, opt = {}) {
  const q = opt.q || {};
  const pg = pageOf(q);
  const rows = R.dimMetrics(db, site, w, dim, {
    limit: opt.pager === false ? (opt.limit || 100) : pg.limit,
    offset: opt.pager === false ? 0 : pg.offset,
    where: opt.where, whereArgs: opt.whereArgs,
  });
  if (opt.filter) rows.splice(0, rows.length, ...rows.filter(opt.filter));
  const cmp = opt.compare !== false;
  const prev = cmp ? R.dimPrevMap(db, site, R.prevWindow(w), dim, { where: opt.where, whereArgs: opt.whereArgs }) : null;
  const cols = metricCols(firstCol, opt);
  const html = W.metricTable(cols, rows, {
    compare: cmp,
    sum: opt.sum !== false,
    deltaOf: (r, key) => {
      if (!prev) return null;
      const p = prev.get(r.key);
      return R.delta(r[key], p ? p[key] : 0);
    },
    emptyTitle: opt.emptyTitle, emptyHint: opt.emptyHint,
  });
  const sumNote = opt.sum !== false
    ? '<p class="ms-note">合计行：PV / 会话 / 新访客可直接相加；<b>UV 与 IP 是去重人数，跨天相加会重复计人，故留空</b>（全期去重值见页面顶部指标）。跳出率与平均时长按会话数加权。</p>'
    : '';
  const pagerHtml = (opt.pager === false || !rows.total) ? '' : W.pager(q, rows.total, { size: pg.limit });
  return html + sumNote + pagerHtml;
}

function visitBadge(n) {
  if (!n || n <= 0) return '<span class="muted">-</span>';
  if (n === 1) return '<span class="ms-tag new">首次</span>';
  if (n <= 3) return `<span class="ms-tag old">第 ${n} 次</span>`;
  return `<span class="ms-tag old" title="这个访客累计来过 ${n} 次">${n} 次回头</span>`;
}

function noDataBanner(site, everHad) {
  return `<div class="ms-alert">
    <b>「${esc(site.name)}」${everHad ? '这个时间范围内没有访问' : '还没有收到任何数据'}</b>
    <div style="margin-top:6px;line-height:1.9">
      ${everHad
        ? '换一个时间范围试试（右上角「今日 / 近 7 天 / 近 30 天」）。'
        : `最常见的原因是统计代码还没加到这个网站上。把下面这行加到 <code>${esc(site.domain)}</code> 的 <code>&lt;/head&gt;</code> 前即可：`}
    </div>
    ${everHad ? '' : `<code class="ms-code" style="margin-top:8px">&lt;script async src="/s.js" data-site="${esc(site.id)}"&gt;&lt;/script&gt;</code>
      <div style="margin-top:8px"><a href="/admin?p=config&amp;site=${esc(site.id)}">去「配置」页复制完整代码 →</a></div>`}
  </div>`;
}


const refOf = (refs, k) => (refs && refs.get(String(k || ''))) || null;

function kwCell(term, engine, refs) {
  const q = String(term || '');
  if (!q) return '<span class="ms-td-na">-</span>';
  const hit = refOf(refs, q);
  const href = H.serpLink(engine, q, hit && hit.ref);
  const again = H.searchUrl(engine, q);
  const main = H.srcLink(href, q, { title: href });
  if (!href || !again || href === again) return main;
  return main + `<a class="ms-link-sub" href="${esc(again)}" target="_blank" rel="noopener noreferrer"` +
    ` title="${esc('按这个词重新搜一次（' + (engine || '搜索') + '）')}">重搜</a>`;
}

function extCell(host, refs) {
  const h = String(host || '');
  if (!h) return '';
  const hit = refOf(refs, h) || {};
  const real = H.safeExternal(hit.ref);
  if (real) return H.srcLink(real, h, { title: real }) + H.refPath(real, hit.pages, hit.n);
  if (/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(h)) {
    return H.srcLink('https://' + h + '/', h);
  }
  return esc(h);
}

function srcCell(key, refs, cat) {
  const k = String(key || '');
  if (!k) return '';
  const hit = refOf(refs, k);
  const c = String(cat || (hit && hit.cat) || '');
  if (c === 'spam' || c === 'internal' || c === 'direct' || c.indexOf('bot') === 0) return esc(k);
  if (c === 'search') return esc(k);
  const real = H.safeExternal((hit || {}).ref);
  if (real) return H.srcLink(real, k, { title: real }) + H.refPath(real, hit.pages, hit.n);
  return k.includes('.') ? extCell(k, refs) : esc(k);
}

function overview(db, site, w, q, ctx) {
  const k = R.kpi(db, site, w);
  const tr = R.trend(db, site, w);
  const src = R.sources(db, site, w);
  const pg = R.pages(db, site, w, 8);

  let banner = '';
  if (k.pv === 0 && k.sessions === 0) {
    const ever = !!db.prepare('SELECT 1 FROM sessions WHERE site_id=? LIMIT 1').get(site.id);
    banner = noDataBanner(site, ever);
  }

  const list = [
    [__('浏览量 PV'), fmt(k.pv), __('不含爬虫'), 1],
    [__('访客数 UV'), fmt(k.uv), __('独立访客')],
    [__('访问次数'), fmt(k.sessions), __('会话数')],
    [__('新访客'), fmt(k.newSessions), '占会话 ' + pct(k.newRatio)],
    [__('跳出率'), pct(k.bounceRate), __('只看一页即离开')],
    [__('平均时长'), dur(k.avgDur), __('按会话')],
    [__('页均浏览'), k.pagesPerSession, __('页/次')],
  ];
  if (k.pvBot) list.push(['爬虫抓取', fmt(k.pvBot), __('不计入 PV')]);

  const topTable = (arr, kk, vk, title, render) => {
    const t = (arr || []).reduce((a, r) => a + (r[vk] || 0), 0);
    return card(title, table([
      { t: __('项'), k: kk, render },
      { t: 'PV', k: vk, num: 1 },
      { t: __('占比'), render: r => bar(r[vk], t), w: '130px' },
    ], (arr || []).slice(0, 8), { emptyTitle: '没有数据', emptyHint: '' }));
  };

  const rows = tr.series.slice(-14).reverse();

  const aud = R.audience(db, site, w);
  const mi = q['m_ovTabs'] || 'pv';
  const MET = { pv: '浏览量(PV)', uv: '访客数(UV)', sessions: '会话数', newVisitors: '新访客数' };
  const trendCard = card('访问趋势 <small>' + MET[mi] + '</small>',
    `<div class="ms-filters-row" style="margin-bottom:8px">` +
    W.metricTabs('ovTabs', mi, Object.keys(MET).map(x => [x, MET[x]])) + `</div>` +
    H.chart('cvTrend', {
      kind: 'line', labels: tr.labels,
      series: [{ name: MET[mi], values: tr.series.map(s => s[mi] || 0), color: '#0093f0' }],
      height: 250,
    }) +
    '<div style="height:10px"></div>' + table([
      { t: __('日期'), k: 'k' }, { t: 'PV', k: 'pv', num: 1 },
      { t: __('访问次数'), k: 'sessions', num: 1 }, { t: __('访客'), k: 'uv', num: 1 },
      { t: __('新访客'), k: 'newVisitors', num: 1 },
    ], rows, {
      emptyTitle: '这段时间没有访问',
      emptyHint: '确认统计代码已加到网站 </head> 前，或换个时间范围',
      sum: 'auto',
    }));

  const pieOf = (id, arr, label, key = 'pv', nameKey = 'k') => H.chart(id, {
    kind: 'pie',
    labels: (arr || []).slice(0, 8).map(r => r[nameKey]),
    series: [{ name: label, values: (arr || []).slice(0, 8).map(r => r[key]) }],
    height: 240, centerLabel: label, maxSlices: 8,
    emptyText: '没有' + label + '数据',
  });

  
  const ch = R.channelSplit(db, site, w);
  const channelCard = ch.multi ? card(
    __('频道分布') + ' <small>' + __('按域名') + '</small>',
    table([
      { t: __('频道域名'), k: 'key' },
      { t: 'PV', k: 'pv', num: 1 },
      { t: __('访客'), k: 'uv', num: 1 },
      { t: __('访问次数'), k: 'sessions', num: 1 },
      { t: __('占比'), render: r => bar(r.pv, ch.total), w: '130px' },
    ], ch.rows, {
      emptyTitle: '这段时间没有访问',
      emptyHint: '确认各频道的统计代码已加到页面 </head> 前',
      sum: 'auto',
    })
  ) : '';

  const miniCharts = channelCard + '<div class="ms-row ms-row-3">' +
    card(__('来路类别'), pieOf('cvOvSrc', src.category, __('来路 PV'), 'pv', 'name')) +
    card(__('设备类别'), pieOf('cvOvDevice', aud.device, '设备 PV')) +
    card(__('浏览器'), pieOf('cvOvBrowser', aud.browser, '浏览器 PV')) +
    '</div>';

  const top2 = '<div class="ms-row ms-row-wide">' +
    card(__('Top 10 页面'), H.chart('cvOvPages', {
      kind: 'hbar', labels: pg.pages.slice(0, 10).map(p => p.path),
      series: [{ name: 'PV', values: pg.pages.slice(0, 10).map(p => p.pv) }],
      height: Math.max(200, Math.min(400, pg.pages.slice(0, 10).length * 26 + 20)),
      emptyText: '没有页面数据',
    })) +
    card(__('Top 10 来路'), H.chart('cvOvSrcTop', {
      kind: 'hbar',
      labels: (src.detail || []).slice(0, 10).map(r => r.name),
      series: [{ name: 'PV', values: (src.detail || []).slice(0, 10).map(r => r.pv) }],
      height: Math.max(200, Math.min(400, (src.detail || []).slice(0, 10).length * 26 + 20)),
      emptyText: '没有来路数据',
    })) + '</div>';

  const kwRef = new Map();
  for (const x of src.keywords || []) {
    if (x.ref && !kwRef.has(x.term)) kwRef.set(x.term, { ref: x.ref });
  }
  const kwEngine = new Map();
  for (const x of src.keywords || []) {
    const cur = kwEngine.get(x.term);
    if (!cur || x.n > cur.n) kwEngine.set(x.term, { engine: x.engine, n: x.n });
  }

  return h1(__('概况')) + W.filters(q || {}, { province: true }) + banner + kpis(list) +
    '<div style="height:14px"></div>' + trendCard + miniCharts + top2 +
    '<div class="ms-row">' +
    topTable(src.category, 'name', 'pv', '来路 Top', r => esc(catLabel(r.name))) +
    topTable(src.keywords.map(x => ({ t: x.term, n: x.n })), 't', 'n', '关键词 Top',
      r => kwCell(r.t, (kwEngine.get(r.t) || {}).engine, kwRef)) +
    topTable(pg.pages, 'path', 'pv', '热门页面 Top') + '</div>';
}


function rankRows(rows, opt = {}) {
  const total = rows.reduce((a, r) => a + (r.n || 0), 0) || 1;
  if (!rows.length) return `<div class="ms-empty">${esc(opt.empty || '这段时间没有数据')}</div>`;
  const color = opt.color || 'var(--brand)';
  return `<div class="ms-rank">${rows.map((r, i) => {
    const w = Math.max(2, Math.round((r.n || 0) / total * 100));
    return `<div class="ms-rank-row">
      <span class="ms-rank-no">${i + 1}</span>
      <span class="ms-rank-k" title="${esc(r.k)}">${opt.render ? opt.render(r) : esc(r.k)}</span>
      <span class="ms-rank-n">${fmt(r.n || 0)}</span>
      <span class="ms-rank-pct">${pct((r.n || 0) / total)}</span>
      <i class="ms-rank-bar" style="width:${w}%;background:${color}"></i>
    </div>`;
  }).join('')}</div>`;
}

function realtime(db, site, w, q) {
  q = q || {};
  const win = parseInt(q.win, 10) || 5;   
  const rt = R.realtime(db, site);
  const online = (rt.online || []).filter(o => (o.idleSec || 0) <= win * 60);
  rt.online = online;
  rt.onlineCount = online.length;
  const k = R.kpi(db, site, R.windowOf(site, { range: 'today' }));
  const board = R.realtimeBoard(db, site, win);

  const winTabs = `<div class="ms-filters-row"><span class="ms-seg ms-mtabs">${[5, 15, 30].map(n =>
    `<button type="button"${win === n ? ' class="on"' : ''} onclick="MS.setWin(${n})">${n}分钟</button>`).join('')}</span>
    <span class="ms-note" style="margin:0">${__('下面几块都是「最近 {n} 分钟」的数据', { n: win })}</span></div>`;

  const colA =
    card(__('最近 {n} 分钟活跃访客数', { n: win }), `<div class="ms-bignum">${fmt(board.active)}</div>
      <p class="ms-note" style="margin:6px 0 0">${__('这 {n} 分钟里有 {s} 次访问', { n: win, s: fmt(board.sessions) })}</p>`) +
    card(__('终端设备'), rankRows(board.devices, {
      color: '#0093f0',
      render: r => esc(({ desktop: __('电脑端'), mobile: __('移动端'), tablet: __('平板'), other: __('其他') })[r.k] || r.k),
    })) +
    card(__('入口页面'), board.entries.length ? `<table class="ms-t"><thead><tr>
        <th>${esc(__('入口页面'))}</th><th class="num" style="width:70px">${esc(__('次数'))}</th></tr></thead>
        <tbody>${board.entries.map(r => `<tr><td>${H.pageLink(site, r.k)}</td>
          <td class="num">${fmt(r.n)}</td></tr>`).join('')}</tbody></table>`
      : `<div class="ms-empty">${esc(__('这段时间没有新进入的访问'))}</div>`);

  const colB =
    card(__('来路'), rankRows(board.sources, {
      color: '#12b76a',
      render: r => r.c === 'ai' ? `<span class="ms-tag ai">AI</span> ${esc(r.k)}` : esc(r.k),
    })) +
    card(__('浏览器'), rankRows(board.browsers, { color: '#7a5af8' }));

  const colC =
    card(__('受访页面'), board.pages.length ? `<table class="ms-t"><thead><tr>
        <th class="num" style="width:64px">${esc(__('访客数'))}</th>
        <th>${esc(__('受访页面'))}</th>
        <th class="num" style="width:72px">${esc(__('查看次数'))}</th></tr></thead>
        <tbody>${board.pages.map(r => `<tr>
          <td class="num">${fmt(r.vids)}</td>
          <td title="${esc(r.title || '')}">${H.pageLink(site, r.k)}</td>
          <td class="num">${fmt(r.views)}</td></tr>`).join('')}</tbody></table>`
      : `<div class="ms-empty">${esc(__('这段时间没有页面浏览'))}</div>`) +
    card(__('城市/地区'), board.cities.length ? `<table class="ms-t"><thead><tr>
        <th>${esc(__('城市'))}</th><th class="num" style="width:80px">${esc(__('访客数'))}</th></tr></thead>
        <tbody>${board.cities.map(r => `<tr><td>${esc(r.k)}</td><td class="num">${fmt(r.n)}</td></tr>`).join('')}</tbody></table>`
      : `<div class="ms-empty">${esc(__('这段时间没有地域数据'))}</div>`);

  return h1(__('实时')) + W.filters(q, { metric: false, extra: winTabs }) + kpis([
    [__('实时在线'), fmt(rt.onlineCount), __('{n} 分钟内有动作', { n: win }), 1, 'rtNow'],
    [__('今日 PV'), fmt(rt.pvToday), '', 0, 'rtPv'],
    [__('今日访客'), fmt(rt.uvToday), '', 0, 'rtUv'],
    [__('今日访问次数'), fmt(k.sessions), ''],
  ]) + '<div style="height:14px"></div>' +
    card(__('今日实时走势') + ' <small>' + esc(__('按小时，PV 与 UV')) + '</small>', (() => {
      const todayW = R.makeWindow(db, site, { r: 'today' });
      const trT = R.trend(db, site, todayW);
      return H.chart('cvRtHour', {
        kind: 'line',
        labels: trT.series.map(r => r.label),
        series: [
          { name: __('浏览量(PV)'), values: trT.series.map(r => r.pv), color: '#0093f0' },
          { name: __('访客数(UV)'), values: trT.series.map(r => r.uv), color: '#12b76a' },
        ],
        legend: true, height: 200,
      });
    })()) +
    `<div class="ms-board3">
      <div class="ms-bcol">${colA}</div>
      <div class="ms-bcol">${colB}</div>
      <div class="ms-bcol">${colC}</div>
    </div>` +
    card(__('最近 30 分钟每分钟 PV'), chart('cvMin', 'bars',
      rt.minute.map(m => require('../lib/time').fmtHM(m.m, site.tz_offset | 0)),
      rt.minute.map(m => m.pv))) +
    card(`在线访客 <small>${rt.online.length} 人 · 每 5 秒自动刷新</small>`, table([
      { t: __('时间'), k: 'time', w: '92px' },
      { t: __('访客标识'), render: r => H.vidCell(r.sid), w: '190px' },
      { t: __('类型'), render: r => r.isNew ? '<span class="ms-tag new">新访客</span>' : '<span class="ms-tag old">老访客</span>' },
      { t: __('城市'), k: 'city' }, { t: __('浏览器'), k: 'browser' },
      { t: __('来路'), render: r => r.src === 'ai' ? `<span class="ms-tag ai">AI</span>` : esc(r.src) },
      { t: __('入口页'), render: r => H.pageLink(site, r.entry) },
      { t: __('页数'), k: 'pv', num: 1 },
      { t: __('停留'), render: r => dur(r.dur), num: 1 },
      { t: __('当前页'), render: r => H.pageLink(site, r.current) },
    ], rt.online, { emptyTitle: '现在没有人在线', emptyHint: '有人打开你的网站后会立即出现在这里' }));
}

function visits(db, site, w, q) {
  q = q || {};
  const d = R.visits(db, site, w, q);
  const list = d.list;
  const rtNow = R.realtime(db, site);

  const activeN = mins => (rtNow.online || []).filter(o => (o.idleSec || 0) <= mins * 60).length;
  const actCard = `<div class="ms-card"><h2 class="ms-h2">${esc(__('实时活跃访客数'))}</h2>
    <div class="ms-active3">${[5, 15, 30].map(m => `<div>
      <div class="k">${esc(__('最近 {n} 分钟', { n: m }))}</div>
      <div class="v">${fmt(activeN(m))}</div></div>`).join('')}</div></div>`;

  const noSpam = q.nospam !== '0';
  const refs = R.refUrls(db, site, w, { dim: 'src_name' });
  const hint = `<div class="ms-visitnote">
    <p class="ms-note" style="margin:0">
      ${__('按会话记录，一个会话一条。明细保留 {n} 天，超出请用「流量分析」看聚合数据。', { n: site.retention_days || 90 })}
    </p>
    <label class="ms-switch" title="${esc(__('伪造的垃圾来路会把真实外链挤下去，默认屏蔽'))}">
      <input type="checkbox" id="fNoSpam"${noSpam ? ' checked' : ''} onchange="MS.applyVisitFilter()">
      <span>${esc(__('屏蔽垃圾来路'))}</span>
    </label>
  </div>`;

  const inp = (id, ph, val, wd) => `<input id="${id}" placeholder="${esc(ph)}" value="${esc(val || '')}"
    style="height:34px;padding:0 10px;border:1px solid var(--line);border-radius:7px;font:inherit;width:${wd || '150px'}">`;
  const sel = (id, options, cur) => `<select id="${id}"
    style="height:34px;padding:0 8px;border:1px solid var(--line);border-radius:7px;font:inherit">${
    options.map(([v, t]) => `<option value="${v}"${cur === v ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`;

  
  const hostSel = (d.hosts || []).length > 1
    ? sel('fHost', [['', __('全部域名')]].concat(d.hosts.map(h => [h, h])), q.host || '')
    : '';

  const filters = `<div class="ms-visitfilter">
    <div class="ms-vf-row">
      ${sel('fVtype', [['', __('全部访客')], ['new', __('新访客')], ['old', __('老访客')]], q.vtype || '')}
      ${hostSel}
      ${sel('fCat', [
        ['', __('全部来路')], ['direct', __('直接访问')], ['search', __('搜索引擎')], ['ai', __('AI 引荐')],
        ['social', __('社交')], ['referral', __('外部链接')], ['internal', __('站内')], ['campaign', __('UTM 活动')],
        ['spam', __('垃圾来路')],
      ], q.cat || '')}
      ${inp('fCity', __('城市，如 杭州'), q.city, '130px')}
      ${inp('fPath', __('入口页包含，如 /blog'), q.path, '190px')}
      ${inp('fTermV', __('搜索引擎关键词'), q.term, '160px')}
      <span class="ms-vf-pad"></span>
      <button class="ms-seg primary" style="padding:7px 16px" onclick="MS.applyVisitFilter()">${esc(__('查询'))}</button>
      <button class="ms-seg" style="padding:7px 14px" onclick="MS.resetVisitFilter()">${esc(__('重置'))}</button>
      <a class="ms-vf-export" href="#" onclick="MS.exportCsv(event);return false">${esc(__('导出 CSV'))}</a>
    </div>
  </div>`;

  return h1(__('访问明细')) + W.filters(q || {}, { metric: false }) + actCard + hint + filters +
    card('', table([
      { t: __('访问时间'), k: 'time', w: '112px' },
      { t: __('访客唯一标识码'), render: r => H.vidCell(r.vid), w: '215px' },
      { t: __('访客类型'), render: r => visitBadge(r.visits), w: '88px' },
      
      { t: __('域名'), w: '150px', render: r => {
          if (!r.host) return '<span class="ms-td-na" title="' + esc(__('会话里没记到域名（旧数据或上报时没带页面地址）')) + '">—</span>';
          return `<a class="ms-link" href="https://${esc(r.host)}" target="_blank" rel="noopener noreferrer"
            title="https://${esc(r.host)}">${esc(r.host)}</a>`;
        } },
      { t: __('城市'), render: r => esc(r.geo_city || '-') },
      { t: 'IP', render: r => esc(r.ip || '-') },
      { t: __('浏览器'), render: r => esc(r.browser || '-') },
      { t: __('来路网站'), render: r => {
          if (r.src_category === 'spam') return `<span class="ms-tag old">${esc(__('垃圾来路'))}</span> ${esc(r.src_name || '')}`;
          if (r.src_category === 'ai') return `<span class="ms-tag ai">AI</span> ${srcCell(r.src_name, refs, 'ai')}`;
          if (!r.src_name || r.src_category === 'direct' || r.src_category === 'internal') return esc(__('直接访问'));
          if (r.src_category === 'search') return esc(r.src_name);
          return srcCell(r.src_name, refs, r.src_category);
        } },
      { t: __('入口页'), render: r => H.pageLink(site, r.entry_path) },
      { t: __('关键词'), render: r => kwCell(r.src_term, r.src_name, refs) },
      { t: __('访问页数'), k: 'pv', num: 1 },
      { t: __('访问时长'), render: r => dur(r.dur), num: 1 },
    ], list, { emptyTitle: '这个条件下没有访问记录', emptyHint: '换个筛选条件或时间范围试试' })) +
    (function () {
      const PER = 50;
      const total = parseInt(d.total, 10) || 0;
      const off = Math.max(0, parseInt(q.offset, 10) || 0);
      const pages = Math.max(1, Math.ceil(total / PER));
      const pg = Math.max(1, parseInt(q.page, 10) || (Math.floor(off / PER) + 1));
      const next = d.nextCursor || '';
      const hasMore = !!d.hasMore || (off + list.length) < total;

      
      if (off > 0 && total > 0 && off >= total) {
        return `<div style="margin-top:12px">
          <p class="ms-note" style="margin:0 0 8px">${__('这个条件下只有 {n} 条，没有第 {p} 页。', { n: fmt(total), p: pg })}</p>
          <button class="ms-seg" style="padding:6px 12px" onclick="MS.visitPage(0)">${esc(__('回到第 1 页'))}</button>
        </div>`;
      }
      if (off > 0 && total === 0) {
        return `<div style="margin-top:12px">
          <p class="ms-note" style="margin:0 0 8px">${__('这个条件下没有访问记录。')}</p>
          <button class="ms-seg" style="padding:6px 12px" onclick="MS.visitPage(0)">${esc(__('回到第 1 页'))}</button>
        </div>`;
      }
      return `<div style="margin-top:12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <button class="ms-seg" style="padding:6px 12px" onclick="MS.visitPage(-1)"${pg <= 1 ? ' disabled' : ''}>${esc(__('上一页'))}</button>
      <button class="ms-seg" style="padding:6px 12px" data-cur="${esc(next)}" onclick="MS.visitPage(1, this.getAttribute('data-cur'))"${hasMore ? '' : ' disabled'}>${esc(__('下一页'))}</button>
      <span class="ms-note" style="margin:0">${__('第 {p}/{pages} 页 · 共 {n} 次访问 · 每页 50 条', { p: pg, pages, n: fmt(total) })}</span>
    </div>`;
    })();
}

function trend(db, site, w, q) {
  const tr = R.trend(db, site, w);
  const pw = R.prevWindow(w);
  const prev = R.trend(db, site, pw);
  const prevMap = new Map((prev.series || []).map(x => [x.k, x]));

  const expr = tr.bucket === 'hour' ? require('../lib/time').hourExpr(w.tz, 'start_ts')
    : require('../lib/time').dayExpr(w.tz, 'start_ts');
  const extra = new Map();
  for (const r of db.prepare(`SELECT ${expr} k, COUNT(*) sessions,
      COALESCE(SUM(bounce),0) bounceN, COALESCE(SUM(dur),0) durSum
    FROM sessions WHERE site_id=? AND start_ts>=? AND start_ts<?
    GROUP BY 1`).all(site.id, w.from, w.to)) {
    extra.set(r.k, r);
  }
  const T = require('../lib/time');
  const tables = T.monthsInRange(db, w.from, w.to, w.tz);
  const sub = T.unionOf(tables);
  const ipMap = new Map();
  if (sub) {
    const iexpr = tr.bucket === 'hour' ? T.hourExpr(w.tz, 'ts') : T.dayExpr(w.tz, 'ts');
    for (const r of db.prepare(`SELECT ${iexpr} k, COUNT(DISTINCT ip_hash) ip FROM ${sub} v
        WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<? AND v.ip_hash<>''
        GROUP BY 1`).all(site.id, w.from, w.to)) ipMap.set(r.k, r.ip);
  }

  const rows = tr.series.map(x => {
    const e = extra.get(x.k) || {};
    const p = prevMap.get(x.k) || {};
    const pe = p.sessions ? p.sessions : 0;
    return {
      k: x.k, label: x.label,
      ip: ipMap.get(x.k) || 0,
      pv: x.pv, uv: x.uv, nu: x.newVisitors, sessions: x.sessions,
      bounceRate: e.sessions ? (e.bounceN || 0) / e.sessions : 0,
      avgDur: e.sessions ? Math.round((e.durSum || 0) / e.sessions) : 0,
      _prev: p, _prevSessions: pe,
    };
  });

  const cols = metricCols({ t: __('时间'), k: 'label' },
    { metrics: ['ip', 'pv', 'uv', 'nu', 'sessions', 'bounceRate', 'avgDur'] });

  const METRICS = [
    ['pv', __('浏览量(PV)'), 'pv'], ['uv', __('访客数(UV)'), 'uv'], ['ip', __('IP数'), 'ip'],
    ['sessions', __('会话数'), 'sessions'], ['bounceRate', __('跳出率'), 'bounceRate'],
  ];
  const mi = (q['m_trendTabs'] || 'pv');
  const cur = METRICS.find(x => x[0] === mi) || METRICS[0];
  const valOf = (r) => (mi === 'bounceRate' ? +(r.bounceRate * 100).toFixed(1) : (r[mi] || 0));

  const series = [{ name: cur[1], values: rows.map(valOf), color: '#0093f0' }];
  if (q.cmp === '1') {
    series.push({
      name: '上期' + cur[1], color: '#98a2b3',
      values: rows.map(r => {
        const p = r._prev || {};
        if (mi === 'bounceRate') return 0;   
        return p[mi] || 0;
      }),
    });
  }

  const tabs = W.metricTabs('trendTabs', mi,
    METRICS.map(([k, t]) => [k, t]));
  const cmpOn = q.cmp === '1';
  const cmpBtn = `<label class="ms-heat-toggle" style="margin-left:auto">
      <input type="checkbox" id="trendCmp"${cmpOn ? ' checked' : ''} onchange="MS.setTrendCmp(this.checked)"> 对比上期
    </label>`;

  const chartCard = card(
    `趋势曲线 <small>${tr.bucket === 'hour' ? '按小时' : '按天'}${mi === 'bounceRate' ? '（单位 %）' : ''}</small>`,
    `<div class="ms-filters-row" style="margin-bottom:10px">${tabs}${cmpBtn}</div>` +
    H.chart('cvTrendMain', {
      kind: 'line', labels: rows.map(r => r.label), series,
      legend: series.length > 1, height: 260, unit: mi === 'bounceRate' ? '%' : '',
    })
  );

  const kSum = R.kpi(db, site, w);
  const gaNote = tr.gaDays
    ? '<div class="ms-alert"><b>' + esc(__('GA 导入')) + '</b>' +
      esc(__('这段区间有 {n} 天是 GA 导入的汇总数。', { n: tr.gaDays })) +
      esc(__('它只有每日 PV / UV / 会话，没有页面、来源、地域、会话明细，')) +
      esc(__('所以不进下面的明细表，也不算进区间 KPI（两套口径不能相加）。')) +
      '</div>'
    : '';
  const sumKpi = '<div class="ms-kpis">' + [
    [__('区间浏览量(PV)'), fmt(kSum.pv), __('不含爬虫'), 1],
    [__('区间访客数(UV)'), fmt(kSum.uv), __('去重人数')],
    [__('区间会话数'), fmt(kSum.sessions), ''],
    [__('平均每会话页数'), kSum.pagesPerSession, ''],
    [__('跳出率'), pct(kSum.bounceRate), __('按会话')],
    [__('平均时长'), dur(kSum.avgDur), ''],
  ].map(a => `<div class="ms-kpi${a[3] ? ' accent' : ''}"><div class="k">${esc(a[0])}</div>` +
    `<div class="v">${a[1]}</div><div class="s">${esc(a[2] || '')}</div></div>`).join('') + '</div>';

  return h1(__('趋势分析')) + W.filters(q || {}, { province: true }) + gaNote + sumKpi +
    chartCard +
    card(`按${tr.bucket === '小时' ? '小时' : '天'}明细`, W.metricTable(cols, rows, {
      compare: true,
      sum: true,
      deltaOf: (r, key) => {
        const p = r._prev || {};
        let curV = r[key], prevV = 0;
        if (key === 'bounceRate' || key === 'avgDur' || key === 'sessions') {
          prevV = key === 'sessions' ? (p.sessions || 0) : 0;
        } else {
          prevV = p[key] || 0;
        }
        return R.delta(curV, prevV);
      },
      emptyTitle: '这段时间没有访问', emptyHint: '',
      sum: true,
    }));
}

function srcOverview(db, site, w, q) {
  const rows = R.dimMetrics(db, site, w, 'src_category', { limit: 50 });
  const prev = R.dimPrevMap(db, site, R.prevWindow(w), 'src_category');
  const internal = rows.find(r => r.key === 'internal');
  const cat = rows.filter(r => r.key !== 'internal');
  const total = cat.reduce((a, r) => a + r.pv, 0) || 1;
  const cols = metricCols({
    t: '来路类别',
    render: r => esc(catLabel(r.key)),
  }, { metrics: ['ip', 'pv', 'uv', 'nu', 'sessions', 'bounceRate', 'avgDur'] });

  const note = internal
    ? `<p class="ms-note">另有 <b>${fmt(internal.pv)}</b> 次站内翻页不计入来路（那是同一次访问里的跳转，不是来源）。</p>`
    : '';

  const pieRows = cat.map(r => ({ k: catLabel(r.key), pv: r.pv })).sort((a, b) => b.pv - a.pv);
  const A = require('../lib/attr');
  const topSrcAll = R.dimMetrics(db, site, w, 'src_name', { limit: 40 })
    .filter(r => r.key !== 'internal' && r.pv > 0);
  const spamPv = topSrcAll.filter(r => A.isSpamHost(r.key)).reduce((a, r) => a + r.pv, 0);
  const topSrc = topSrcAll.filter(r => !A.isSpamHost(r.key)).slice(0, 10)
    .map(r => ({ k: r.key, pv: r.pv }));
  const ais = R.aiVsSearch(db, site, w);
  const aiNote = ais.search
    ? __('AI 引荐是搜索引擎的 {p}', { p: (ais.rate * 100).toFixed(1) + '%' })
    : (ais.ai ? __('这段时间没有搜索引擎流量，AI 引荐 {n} 次', { n: fmt(ais.ai) }) : __('这段时间既没有搜索也没有 AI 引荐'));

  const charts = '<div class="ms-row">' +
    card(__('来路类别占比'), H.chart('cvSrcPie', {
      kind: 'pie', labels: pieRows.map(r => r.k),
      series: [{ name: 'PV', values: pieRows.map(r => r.pv) }],
      height: 260, centerLabel: '有来路 PV', maxSlices: 8,
      emptyText: '这段时间没有可归因的来路',
    })) +
    card(__('Top 10 具体来路'), H.chart('cvSrcTop', {
      kind: 'hbar', labels: topSrc.map(r => r.k),
      series: [{ name: 'PV', values: topSrc.map(r => r.pv) }],
      height: Math.max(200, topSrc.length * 26 + 20),
      emptyText: '没有具体来路数据',
    })) +
    card(__('AI / 搜索 来路对比') + ` <small>${esc(aiNote)}</small>`, H.chart('cvAiVsSearch', {
      kind: 'line',
      labels: ais.series.map(r => r.day.slice(5)),
      series: [
        { name: __('AI 引荐'), values: ais.series.map(r => r.ai), color: '#7a5af8' },
        { name: __('搜索引擎'), values: ais.series.map(r => r.search), color: '#0093f0' },
      ],
      legend: true, height: 260,
      emptyText: '这段时间没有搜索或 AI 来路',
      emptyHint: '有人从搜索引擎或 AI 工具点进来后就会有',
    })) +
    '</div>';

  return h1(__('来路概览')) + W.filters(q || {}, { province: true }) +
    W.dimKpis(cat, { label: '来路类别' }) + charts +
    (spamPv ? `<p class="ms-note" style="margin:-2px 0 12px">${
      __('Top 榜已排除 {n} 次垃圾来路（伪造的外链，不是真实来源）。它们在类别占比里单独算「垃圾来路」。', { n: fmt(spamPv) })}</p>` : '') +
    card('按类别 <small>只统计"人从哪来"，站内翻页不算</small>',
      W.metricTable(cols, cat, {
        compare: true,
        sum: true,
        deltaOf: (r, key) => {
          const p = prev.get(r.key);
          return R.delta(r[key], p ? p[key] : 0);
        },
        emptyTitle: '这段时间没有访问', emptyHint: '',
      }) + note);
}

function srcDetail(db, site, w, q) {
  const now = Math.floor(Date.now() / 1000);
  const todayW = R.makeWindow(db, site, { r: 'today' }, now);
  const todayK = R.kpi(db, site, todayW);
  const todayPrev = R.prevWindow(todayW);
  const yK = R.kpi(db, site, todayPrev);
  const ds = (a, b) => R.delta(a, b);

  const spark = (label, curV, prevV, render) => {
    const d = ds(curV, prevV);
    const cls = d.diff > 0 ? 'up' : d.diff < 0 ? 'down' : 'flat';
    const sign = d.diff > 0 ? '+' : '';
    const rateTxt = d.rate === null ? (d.diff > 0 ? '新增' : '-') : (sign + (d.rate * 100).toFixed(1) + '%');
    return `<div class="ms-kpi accent">
      <div class="k">${esc(label)}</div>
      <div class="v">${render ? render(curV) : fmt(curV)}</div>
      <div class="s">比昨日同时段 <span class="ms-td-delta ${cls}" style="padding:0;background:none">${sign}${fmt(d.diff)} · ${rateTxt}</span></div>
    </div>`;
  };

  const todayBlock = `<div class="ms-card">
    <h2 class="ms-h2">当前日期汇总 <small>${esc(require('../lib/time').fmtDT(now, site.tz_offset | 0).slice(0, 10))} 全天，对比昨日同时段</small></h2>
    <div class="ms-kpis" style="margin:0">
      ${spark('今日浏览量(PV)', todayK.pv, yK.pv)}
      ${spark('今日访客数(UV)', todayK.uv, yK.uv)}
      ${spark('今日会话数', todayK.sessions, yK.sessions)}
      ${spark('今日新访客', todayK.newSessions, yK.newSessions)}
      ${spark('今日跳出率', +(todayK.bounceRate * 100).toFixed(1), +(yK.bounceRate * 100).toFixed(1), v => v + '%')}
      ${spark('今日平均时长', todayK.avgDur, yK.avgDur, v => dur(v))}
    </div>
  </div>`;

  const srcRows = R.dimMetrics(db, site, w, 'src_name', { limit: 200 });
  const valid = srcRows.filter(r => r.key !== 'internal' && r.pv > 0);
  const top10 = valid.slice(0, 10).map(r => ({ k: r.key, pv: r.pv }));
  const catRows = R.dimMetrics(db, site, w, 'src_category', { limit: 50 })
    .filter(r => r.key !== 'internal' && r.pv > 0)
    .map(r => ({ k: catLabel(r.key), pv: r.pv }));

  const charts = '<div class="ms-row">' +
    card('Top 10 来路 <small>按浏览量</small>', H.chart('cvSrcTop2', {
      kind: 'hbar', labels: top10.map(r => r.k),
      series: [{ name: 'PV', values: top10.map(r => r.pv) }],
      height: Math.max(200, top10.length * 26 + 20),
      emptyText: '没有来源数据',
    })) +
    card(__('来路类别占比'), H.chart('cvSrcPie2', {
      kind: 'pie', labels: catRows.map(r => r.k),
      series: [{ name: 'PV', values: catRows.map(r => r.pv) }],
      height: 260, centerLabel: '有来路 PV', maxSlices: 8,
      emptyText: '没有可归因的来路',
    })) +
    '</div>';

  const PG = pageOf(q);
  const rows = R.dimMetrics(db, site, w, 'src_name', {
    limit: PG.limit, offset: PG.offset,
  });
  const prev = R.dimPrevMap(db, site, R.prevWindow(w), 'src_name');
  const refs = R.refUrls(db, site, w, { dim: 'src_name' });
  const cols = metricCols({ t: __('来路'), k: 'key', render: r => srcCell(r.key, refs) }, {});

  const tbl = W.metricTable(cols, rows, {
    compare: true,
    sum: true,
    deltaOf: (r, key) => {
      const p = prev.get(r.key);
      return R.delta(r[key], p ? p[key] : 0);
    },
    emptyTitle: '没有来源数据',
    emptyHint: '别的网站链接到你、或从搜索引擎点进来时会记录在这里',
  });

  const sum = {
    ip: rows.reduce((a, r) => a + (r.ip || 0), 0),
    pv: rows.reduce((a, r) => a + (r.pv || 0), 0),
    uv: rows.reduce((a, r) => a + (r.uv || 0), 0),
    nu: rows.reduce((a, r) => a + (r.nu || 0), 0),
    sessions: rows.reduce((a, r) => a + (r.sessions || 0), 0),
    avgPv: rows.length ? +(rows.reduce((a, r) => a + (r.avgPv || 0), 0) / rows.length).toFixed(2) : 0,
    bounceRate: pct(rows.length ? rows.reduce((a, r) => a + r.bounceRate, 0) / rows.length : 0),
    avgDur: dur(rows.length ? Math.round(rows.reduce((a, r) => a + r.avgDur, 0) / rows.length) : 0),
  };

  return h1(__('来路汇总')) + W.filters(q || {}, { province: true }) +
    todayBlock + charts +
    card(__('全部来路明细'), tbl +
      `<div class="ms-sumline">本页 ${rows.length} 项合计：PV ${fmt(sum.pv)} · UV ${fmt(sum.uv)} · 会话 ${fmt(sum.sessions)} · 新访客 ${fmt(sum.nu)}</div>` +
      (rows.total > PG.limit ? W.pager(q, rows.total, { size: PG.limit }) : ''));
}

function srcSearch(db, site, w, q) {
  const kpiRows = R.dimMetrics(db, site, w, 'src_name', { limit: 200, skipIp: true, where: "src_category='search'" });
  return h1(__('搜索引擎')) + W.filters(q || {}, { province: true }) +
    W.dimKpis(kpiRows, { label: '来源' }) +
    pageCharts(db, site, w, 'src_name', q, {
      title: '搜索流量趋势', pieTitle: '各搜索引擎占比',
      lineId: 'cvSearchTrend', pieId: 'cvSearchPie', tabId: 'searchTabs',
      where: "src_category='search'",
      labelOf: k => k, emptyPie: '这段时间没有搜索流量',
    }) +
    card('', dimTable(db, site, w, 'src_name', { t: __('搜索引擎'), k: 'key' }, {
      q, where: "src_category='search'",
      emptyTitle: '这段时间没有搜索流量',
      emptyHint: '确认网站已被搜索引擎收录；Google 因加密多数拿不到关键词，这是全行业现状',
    }));
}

function srcExternal(db, site, w, q) {
  const kpiRows = R.dimMetrics(db, site, w, 'src_name', { limit: 200, skipIp: true, where: "src_category IN ('referral','social','campaign')" });
  const refs = R.refUrls(db, site, w, { dim: 'src_name' });
  return h1(__('外部链接')) + W.filters(q || {}, { province: true }) +
    W.dimKpis(kpiRows, { label: '来源' }) +
    pageCharts(db, site, w, 'src_name', q, {
      title: '外链流量趋势', pieTitle: '各外链来源占比',
      lineId: 'cvExtTrend', pieId: 'cvExtPie', tabId: 'extTabs',
      where: "src_category IN ('referral','social','campaign')",
      labelOf: k => k, emptyPie: '没有外部链接流量',
    }) +
    card('', dimTable(db, site, w, 'src_name', {
      t: __('外部链接'), k: 'key',
      render: r => extCell(r.key, refs),
    }, {
      q, where: "src_category IN ('referral','social','campaign')",
      emptyTitle: '没有外部链接流量',
      emptyHint: '别的网站链接到你这里时会出现在这里',
    }));
}

function srcKeywords(db, site, w, q) {
  const src = R.sources(db, site, w);
  const kw = src.keywords || [];
  const ENGINES = [
    [['baidu'], __('百度')],
    [['so360', 'so'], __('360搜索')],
    [['sogou'], __('搜狗')],
    [['sm', 'm.sm.cn', 'sm.cn'], __('神马搜索')],
    [['toutiao'], __('头条')],
    [['google'], 'Google'],
    [['bing'], 'Bing'],
  ];
  const agg = new Map();
  for (const k of kw) {
    const e = agg.get(k.term) || { term: k.term, n: 0, byEngine: {} };
    e.n += k.n;
    e.byEngine[k.engine] = (e.byEngine[k.engine] || 0) + k.n;
    agg.set(k.term, e);
  }
  const rows = [...agg.values()].sort((a, b) => b.n - a.n);
  const total = rows.reduce((a, r) => a + r.n, 0) || 1;

  const kwRef = new Map();
  for (const x of kw) if (x.ref && !kwRef.has(x.term)) kwRef.set(x.term, { ref: x.ref });
  const engineOf = new Map();
  for (const r of rows) {
    const best = Object.entries(r.byEngine).sort((a, b) => b[1] - a[1])[0];
    engineOf.set(r.term, best ? best[0] : '');
  }

  const cols = [
    { t: __('关键词'), k: 'term', render: r => kwCell(r.term, engineOf.get(r.term), kwRef) },
    { t: __('总访问次数'), k: 'n', num: 1 },
    { t: __('占比'), render: r => pct(r.n / total), num: 1 },
    ...ENGINES.map(([keys, label]) => ({
      t: label, num: 1,
      render: r => {
        const v = keys.reduce((a, k) => a + (r.byEngine[k] || 0), 0);
        return v ? fmt(v) : '<span class="ms-td-na">-</span>';
      },
    })),
  ];

  const kwKpi = '<div class="ms-kpis">' + [
    [__('搜索词数'), fmt(rows.length), __('拿到关键词的去重数量'), 1],
    [__('搜索访问合计'), fmt(total), __('这些词带来的访问')],
    [__('有词占比'), pct(total && src.sourcedPv ? total / src.sourcedPv : 0), __('占全部有来路访问')],
  ].map(a => `<div class="ms-kpi${a[3] ? ' accent' : ''}"><div class="k">${esc(a[0])}</div>` +
    `<div class="v">${a[1]}</div><div class="s">${esc(a[2] || '')}</div></div>`).join('') + '</div>';

  return h1(__('关键词')) + W.filters(q || {}, { province: true }) + kwKpi +
    card(__('搜索词与来源引擎'), table(cols, rows, {
      emptyTitle: '没有拿到搜索词',
      emptyHint: 'Google 已基本不再传递关键词；百度、360、搜狗、神马可以拿到',
    }));
}

function srcAi(db, site, w, q) {
  const ai = R.aiReport(db, site, w);
  const rt = totalOf(ai.referral);
  const bt = totalOf(ai.bots, 'hits');
  const aiPie = (ai.referral && ai.referral.length) ? card(__('AI 产品占比'), H.chart('cvAiPie', {
    kind: 'pie', labels: ai.referral.map(r => r.name),
    series: [{ name: 'PV', values: ai.referral.map(r => r.pv) }],
    height: 250, centerLabel: 'AI 引荐 PV', maxSlices: 8,
  })) : '';

  return h1(__('AI 引荐')) + W.filters(q || {}, { province: true }) + aiPie + kpis([
    [__('AI 引荐流量'), fmt(rt), __('真人从 AI 点进来'), 1],
    [__('AI 爬虫抓取'), fmt(bt), __('GPTBot 等，不算流量')],
  ]) + '<div style="height:14px"></div><div class="ms-row">' +
    card('AI 引荐 <small>真人从哪家 AI 点进来的</small>', table([
      { t: __('AI 产品'), k: 'name' }, { t: 'PV', k: 'pv', num: 1 },
      { t: __('占比'), render: r => bar(r.pv, rt), w: '130px' },
    ], ai.referral, { emptyTitle: '没有 AI 引荐流量', emptyHint: 'ChatGPT / Perplexity / Gemini 等带链接过来时会记录在这里' })) +
    card('AI 爬虫 <small>抓取不是流量</small>', table([
      { t: __('爬虫'), k: 'name' }, { t: __('抓取次数'), k: 'hits', num: 1 },
    ], ai.bots, { emptyTitle: '没有被 AI 爬虫抓取', emptyHint: '' })) + '</div>';
}

function contentPages(db, site, w, q) {
  const PG = pageOf(q), pages = R.dimMetrics(db, site, w, 'entry_path', { limit: PG.limit, offset: PG.offset });
  const detail = R.pages(db, site, w, 300);
  const pvMap = new Map(detail.pages.map(p => [p.path, p]));
  const rows = pages.map(r => ({
    ...r,
    path: r.key,
    entries: r.sessions,
    exitRate: pvMap.get(r.key)?.bounceRate ?? 0,
    avgStay: r.avgDur,
  }));
  const prev = R.dimPrevMap(db, site, R.prevWindow(w), 'entry_path');
  const cols = metricCols({ t: __('页面URL'), render: r => H.pageLink(site, r.path) },
    { metrics: ['ip', 'pv', 'uv', 'nu', 'sessions'] }).concat([
      { t: __('入口页次数'), k: 'entries', num: 1 },
      { t: __('平均停留时长'), render: r => dur(r.avgStay), num: 1 },
      { t: __('退出率'), render: r => pct(r.exitRate), num: 1 },
    ]);
  return h1(__('受访页面')) + W.filters(q || {}, { province: true }) +
    W.dimKpis(pages, { label: '页面' }) +
    pageCharts(db, site, w, 'entry_path', q, {
      title: '页面访问趋势', pieTitle: 'Top 页面占比',
      lineId: 'cvPageTrend2', pieId: 'cvPagePie2', tabId: 'pagesTabs',
      labelOf: k => k, centerLabel: '页面 PV',
    }) +
    card('', W.metricTable(cols, rows, {
      compare: true,
      deltaOf: (r, key) => {
        const p = prev.get(r.path);
        return R.delta(r[key], p ? p[key] : 0);
      },
      emptyTitle: '这段时间没有页面数据', emptyHint: '',
      sum: true,
    }) + (pages.total > PG.limit ? W.pager(q, pages.total, { size: PG.limit }) : ''));
}

function contentHosts(db, site, w, q) {
  const T = require('../lib/time');
  const F = require('../lib/filter');
  const tables = T.monthsInRange(db, w.from, w.to, w.tz);
  const sub = T.unionOf(tables);
  const DW = F.detailWhere(w, 'v');
  const extraD = DW.sql.length ? ' AND ' + DW.sql.join(' AND ') : '';
  const PG = pageOf(q), rows = [];

  if (sub) {
    const base = db.prepare(`SELECT host AS key,
        COUNT(*) pv,
        COUNT(DISTINCT vid) uv,
        COUNT(DISTINCT ip_hash) ip,
        COUNT(DISTINCT session_id) sessions
      FROM ${sub} v WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<? AND host<>''${extraD}
      GROUP BY 1 ORDER BY pv DESC`).all(site.id, w.from, w.to, ...DW.args);

    const total = base.length;
    const page_ = base.slice(PG.offset, PG.offset + PG.limit);
    for (const r of page_) {
      r.avgPv = r.sessions ? +(r.pv / r.sessions).toFixed(2) : 0;
      r.bounceRate = null;
      r.avgDur = null;
      r.nu = null;
      rows.push(r);
    }
    rows.total = total;
  }

  const prev = new Map();
  const psub = T.unionOf(T.monthsInRange(db, R.prevWindow(w).from, R.prevWindow(w).to, w.tz));
  if (psub) {
    for (const r of db.prepare(`SELECT host k, COUNT(*) pv, COUNT(DISTINCT vid) uv
      FROM ${psub} v WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<? AND host<>''
      GROUP BY 1`).all(site.id, R.prevWindow(w).from, R.prevWindow(w).to)) prev.set(r.k, r);
  }

  const cols = metricCols({
    t: '域名',
    render: r => `<a class="ms-link" href="https://${esc(r.key)}" target="_blank" rel="noopener noreferrer" title="https://${esc(r.key)}">${esc(r.key)}</a>`,
  }, { metrics: ['ip', 'pv', 'uv'] }).concat([
    { t: __('新访客数'), render: () => '<span class="ms-td-na" title="按域名拆新访客需要扫描全站会话，口径也不唯一（一次访问可能跨域名）">—</span>', num: 1 },
    { t: __('会话数'), k: 'sessions', num: 1 },
    { t: __('平均浏览页数'), render: r => r.avgPv, num: 1 },
    { t: __('跳出率'), render: () => '<span class="ms-td-na" title="一次会话可能跨多个域名，按域名拆跳出率没有唯一口径">—</span>', num: 1 },
    { t: __('平均访问时长'), render: () => '<span class="ms-td-na" title="同上">—</span>', num: 1 },
  ]);

  const tr = R.trend(db, site, w);
  const mi = q['m_hostTabs'] || 'pv';
  const MET = { pv: '浏览量(PV)', uv: '访客数(UV)', sessions: '会话数', newVisitors: '新访客数' };
  const hostCharts = '<div class="ms-row ms-row-wide">' +
    card(__('域名访问趋势'), `<div class="ms-filters-row" style="margin-bottom:8px">` +
      W.metricTabs('hostTabs', mi, Object.keys(MET).map(k => [k, MET[k]])) + `</div>` +
      H.chart('cvHostTrend', {
        kind: 'line', labels: tr.series.map(r => r.label),
        series: [{ name: MET[mi], values: tr.series.map(r => r[mi] || 0), color: '#0093f0' }],
        height: 230,
      })) +
    card(__('Top 域名占比'), H.chart('cvHostPie', {
      kind: 'pie', labels: rows.slice(0, 9).map(r => r.key),
      series: [{ name: 'PV', values: rows.slice(0, 9).map(r => r.pv) }],
      height: 250, centerLabel: '域名 PV', maxSlices: 8,
      emptyText: '没有域名数据',
    })) +
    '</div>';

  return h1(__('受访域名')) + W.filters(q || {}, { province: true }) +
    W.dimKpis(rows, { label: '域名' }) + hostCharts +
    card('', W.metricTable(cols, rows, {
      compare: true,
      sum: true,
      deltaOf: (r, key) => {
        const p = prev.get(r.key) || {};
        return R.delta(r[key], p[key] || 0);
      },
      emptyTitle: '没有数据', emptyHint: '',
    }) +
      (rows.total > PG.limit ? W.pager(q, rows.total, { size: PG.limit }) : '') +
      '<p class="ms-note">「新访客数 / 跳出率 / 平均访问时长」这三列在这一页是空的：' +
      '一次会话可能访问多个域名，按域名拆这几个指标没有唯一口径。' +
      '要看它们请到「受访页面」「入口页面」或「吸引力分析 → 新老访客」，那里按页面/访客拆是明确的。</p>');
}

function contentEntry(db, site, w, q) {
  const PG = pageOf(q), rows = R.dimMetrics(db, site, w, 'entry_path', { limit: PG.limit, offset: PG.offset });
  const prev = R.dimPrevMap(db, site, R.prevWindow(w), 'entry_path');
  const cols = [
    { t: __('页面URL'), render: r => H.pageLink(site, r.key) },
    { t: __('IP数'), k: 'ip', num: 1, metric: 1, metricKey: 'ip' },
    { t: __('访客数(UV)'), k: 'uv', num: 1, metric: 1, metricKey: 'uv' },
    { t: __('新访客数'), k: 'nu', num: 1, metric: 1, metricKey: 'nu' },
    { t: __('贡献浏览量'), k: 'pv', num: 1, metric: 1, metricKey: 'pv' },
    { t: __('平均浏览页数'), render: r => r.avgPv, num: 1 },
    { t: __('平均访问时长'), render: r => dur(r.avgDur), num: 1 },
    { t: __('跳出率'), render: r => pct(r.bounceRate), num: 1 },
  ];
  return h1(__('入口页面')) + W.filters(q || {}, { province: true }) +
    W.dimKpis(rows, { label: '入口页' }) +
    pageCharts(db, site, w, 'entry_path', q, {
      title: '入口访问趋势', pieTitle: 'Top 入口页占比',
      lineId: 'cvEntryTrend', pieId: 'cvEntryPie', tabId: 'entryTabs',
      labelOf: k => k, centerLabel: '入口 PV',
    }) +
    card(__('作为访问起点最多的页面'), W.metricTable(cols, rows, {
      compare: true,
      deltaOf: (r, key) => {
        const p = prev.get(r.key);
        return R.delta(r[key], p ? p[key] : 0);
      },
      emptyTitle: '没有入口页数据', emptyHint: '',
      sum: true,
    }) + (rows.total > PG.limit ? W.pager(q, rows.total, { size: PG.limit }) : ''));
}

function contentHeat(db, site, w, q) {
  const p = R.pages(db, site, w, 200);
  const paths = p.pages.filter(x => x.pv > 0 || 1).map(x => x.path);
  const uniq = [...new Set(paths)];
  if (!uniq.length) {
    return h1(__('点击热区')) + card('', empty(__('还没有页面数据'), __('等有访问量后再看这里')));
  }
  const cur = q.path && uniq.includes(q.path) ? q.path : uniq[0];
  const hd = R.heat(db, site, w, cur);
  const mode = q.hmode === 'scroll' ? 'scroll' : 'click';

  const sel = `<select onchange="MS.heat('' + this.value)" class="ms-in" style="min-width:280px">` +
    uniq.slice(0, 80).map(x => `<option value="${esc(x)}"${x === cur ? ' selected' : ''}>${esc(x)}</option>`).join('') +
    '</select>';

  const mtabs = `<span class="ms-seg ms-mtabs">` +
    `<button type="button"${mode === 'click' ? ' class="on"' : ''} onclick="MS.heatMode('click')">${esc(__('点击热区'))}</button>` +
    `<button type="button"${mode === 'scroll' ? ' class="on"' : ''} onclick="MS.heatMode('scroll')">${esc(__('滚动深度'))}</button>` +
    `</span>`;

  const baseUrl = (function () {
    const raw = String(cur || '/');
    if (/^https?:\/\//i.test(raw)) return raw;
    const origin = H.originOf(site);
    if (!origin) return raw;
    return `${origin}${raw.startsWith('/') ? '' : '/'}${raw}`;
  })();

  const pw = hd.pw || 1440, ph = hd.ph || 2200;

  const GRID_N = 40;
  let grid = [];
  if (mode === 'click' && hd.clicks.length) {
    const cells = new Map();
    let maxN = 1;
    for (const c of hd.clicks) {
      const xr = c.xr != null ? c.xr : (c.pw ? c.x / c.pw : 0);
      const yr = c.yr != null ? c.yr : (c.ph ? c.y / c.ph : 0);
      if (!isFinite(xr) || !isFinite(yr)) continue;
      const k = Math.floor(xr * GRID_N) + ',' + Math.floor(yr * GRID_N);
      const n = (cells.get(k) || 0) + 1;
      cells.set(k, n);
      if (n > maxN) maxN = n;
    }
    for (const [k, n] of cells) {
      const [gx, gy] = k.split(',').map(Number);
      grid.push({ xr: (gx + 0.5) / GRID_N, yr: (gy + 0.5) / GRID_N, n, t: n / maxN });
    }
    grid.sort((a, b) => a.t - b.t);
  }

  const scrollTop = (hd.scroll && hd.scroll.length) ? hd.scroll[hd.scroll.length - 1] : null;
  const scrollRows = (hd.scroll || []).slice().reverse();

  const snapAvailable = R.hasSnapshot(db, site, cur);
  const layers = JSON.stringify({ mode, pw, ph, gridN: GRID_N, grid, scroll: hd.scroll || [], snap: snapAvailable, path: cur })
    .replace(/</g, '\\u003c');

  const stage = `<div class="ms-heat-wrap">
    <div class="ms-heat-bar">
      ${sel}
      ${mtabs}
      <label class="ms-heat-toggle"><input type="checkbox" id="heatBase" checked onchange="MS.heatBase(this.checked)"> ${esc(__('用真实页面做底图'))}</label>
      <span class="ms-note" style="margin:0">${hd.pw ? __('页面尺寸 {w}×{h}', { w: hd.pw, h: hd.ph }) : esc(__('缺少页面尺寸，按 1440×2200 估算'))}</span>
    </div>
    <div class="ms-heat-stage" id="heatStage">
      <div class="ms-heat-fit" id="heatFit">
        <!-- 底图 iframe 的两个关键属性，缺一个都会出问题：
             ① sandbox 只给 allow-same-origin，不给 allow-scripts：
                否则页面里的统计脚本 s.js 会照常执行，每看一次热力图就给自己的站点
                记一条假访问 —— 报表会越看越脏（真踩过，2 小时污染 631 条）。
             ② 样式里 pointer-events:none：滚轮必须落到外层舞台，
                不能让 iframe 自己滚，否则热区不跟着动就错位。
             详见 docs/热力图底图.md -->
        <div id="heatSnap" class="ms-heat-snap"></div>
        <!-- src 先给 about:blank，真实地址放在 data-src 里，等真要显示备用底图时才赋值。
             原因：iframe 即使 display:none 也会真的发请求，而它的地址是客户站点 ——
             站点挂了 / 地址不对时，这个隐藏 iframe 会一直挂着等，把整页的 load 卡住，
             用户看到的就是「热力图页面一直转圈、底图一片空白」。有快照时它一次都不用加载。 -->
        <iframe id="heatFrame" class="ms-heat-frame" data-src="${esc(baseUrl)}" src="about:blank" width="${pw}" height="${ph}"
          loading="lazy" referrerpolicy="no-referrer" sandbox="allow-same-origin"
          scrolling="no"></iframe>
        <svg id="heatSvg" class="ms-heat-svg" viewBox="0 0 ${pw} ${ph}" preserveAspectRatio="none"></svg>
      </div>
    </div>
    <p class="ms-note" id="heatNote"></p>
  </div>
  <script type="application/json" id="heatData">${layers}</script>`;

  const scrollTable = mode === 'scroll'
    ? card('滚动深度分布 <small>按「每次访问在该页面滚到的最深处」统计</small>', table([
        { t: __('深度区间'), render: r => `${r.from}% – ${r.to}%` },
        { t: __('访问次数'), k: 'n', num: 1 },
        { t: __('占比'), render: r => pct(r.ratio), num: 1 },
        { t: __('到达过这一档'), k: 'reached', num: 1 },
        { t: __('分布'), render: r => bar(r.ratio, 1), w: '160px' },
      ], scrollRows, {
        emptyTitle: '还没有滚动深度数据',
        emptyHint: '需要在「配置」里打开「阅读深度」采集（默认已开），访客滚动页面后离开时就会上报',
      }))
    : card('点击坐标明细 <small>前 200 条</small>', table([
        { t: 'X', k: 'x', num: 1 }, { t: 'Y', k: 'y', num: 1 },
        { t: __('页面宽'), k: 'pw', num: 1 }, { t: __('页面高'), k: 'ph', num: 1 },
      ], hd.clicks.slice(0, 200), { emptyTitle: '这个页面还没有点击数据', emptyHint: '需要在「配置」里打开「点击热区」采集' }));

  return h1(__('点击热区')) +
    (w.f && w.f.active ? `<div class="ms-alert" style="background:var(--brand-dim);border-color:var(--brand-line)">
      <b>已按筛选条件统计</b><div style="margin-top:6px">${esc(require('../lib/filter').describe(w))}</div></div>` : '') +
    card('', stage) +
    (mode === 'scroll'
      ? `<p class="ms-note">最高一档（${scrollTop ? scrollTop.from : 90}%–100%）有 ${scrollTop ? fmt(scrollTop.n) : 0} 次访问滚到底。</p>`
      : `<p class="ms-note">${__('共 {n} 次点击。热区按页面坐标归一化，换分辨率也能对齐；颜色越红点越集中。', { n: fmt(hd.total) })}` +
        `底图是<b>现在实时加载</b>的页面，用于参照位置 —— 如果页面改过版，底图和你访客当时看到的会不一样，但热区坐标本身是访客当时的真实记录。</p>`) +
    scrollTable;
}

function contentEvents(db, site, w, q) {
  const e = R.events(db, site, w);
  const evKpi = '<div class="ms-kpis">' + [
    [__('事件总次数'), fmt(e.total), __('所有事件合计'), 1],
    [__('事件种类'), fmt(e.list.length), __('去重后的事件名')],
    [__('覆盖访客'), fmt(e.list.reduce((a, r) => a + (r.uv || 0), 0)), __('人次')],
  ].map(a => `<div class="ms-kpi${a[3] ? ' accent' : ''}"><div class="k">${esc(a[0])}</div>` +
    `<div class="v">${a[1]}</div><div class="s">${esc(a[2] || '')}</div></div>`).join('') + '</div>';

  return h1(__('事件埋点'), __('共 {n} 次', { n: fmt(e.total) })) + W.filters(q || {}, { province: true }) + evKpi +
    (e.list.length ? card(__('事件次数排行'), H.chart('cvEvBar', {
      kind: 'hbar', labels: e.list.slice(0, 12).map(r => r.name),
      series: [{ name: '次数', values: e.list.slice(0, 12).map(r => r.n) }],
      height: Math.max(180, Math.min(400, e.list.slice(0, 12).length * 26 + 20)),
    })) : '') +
    card(__('事件汇总'), table([
      { t: __('事件名'), k: 'name' }, { t: __('次数'), k: 'n', num: 1 }, { t: __('访客'), k: 'uv', num: 1 },
    ], e.list, { emptyTitle: '还没有事件数据', emptyHint: '在「配置」里打开「事件埋点」，或给元素加 data-ms="事件名"', sum: 'auto' })) +
    card(__('事件 × 页面'), table([
      { t: __('事件名'), k: 'name' }, { t: __('页面'), render: r => H.pageLink(site, r.path) }, { t: __('次数'), k: 'n', num: 1 },
    ], e.detail, { emptyTitle: '没有明细', emptyHint: '' }));
}
function contentRec(db, site, q) {
  const r = R.recordings(db, site, 60);
  const playable = r.filter(x => !x.broken);
  const withDur = playable.filter(x => x.dur > 0);

  const feats = String(site.features || '').split(',').map(s => s.trim());
  const recOff = !feats.includes('rec') || !(site.record_rate > 0);
  const canRec = !!site.vip;
  const recWarn = !canRec
    ? `<div class="ms-alert"><b>屏幕录制是 VIP 功能，当前站点未开通</b>
        <div style="margin-top:6px">录屏会把访客的操作过程录下来（每段约 50 KB，保留 30 天），
        是这套系统里唯一体积大、增长快的采集项，所以只对 VIP 站点开放。</div>
        <div style="margin-top:6px">需要开通请联系统计管理员。开通后在这个页面就能直接开启。</div>
        <div style="margin-top:6px" class="ms-note">不开录屏不影响其他统计：访问量、来路、受访页面、访客画像、点击热区都正常。</div></div>`
    : (recOff
      ? `<div class="ms-alert"><b>${esc(__('屏幕录制默认关闭，这个站点没有在录'))}</b>
        <div style="margin-top:6px">${esc(__('录屏会在磁盘上占空间（每段约 50 KB，保留 30 天自动清理），所以默认不开启。开启后访客的操作才会被录下来，每访客最多 2 段、每段不超过 30 秒。'))}</div>
        <div style="margin-top:10px"><button class="ms-btn" onclick="MS.enableRec(this)">${esc(__('开启屏幕录制'))}</button>
        <span class="ms-note" style="margin-left:10px">${esc(__('默认 5% 采样，随时可在「配置」页调或关掉'))}</span></div></div>`
      : '');

  const allBroken = r.length > 0 && playable.length === 0;
  const brokenWarn = allBroken
    ? `<div class="ms-alert"><b>这 ${r.length} 段录制是早期采集的残缺数据，无法回放</b>
        <div style="margin-top:6px">它们的页面快照不完整（缺 &lt;html&gt; 根节点），
        播放器建不出画面。这不是现在的采集有问题，是历史数据。
        ${recOff ? '先开启上面的录屏，等有新访问后就会有可回放的录制。' : '新的录制会正常可回放。'}</div></div>`
    : '';

  const recKpi = '<div class="ms-kpis">' + [
    [__('录制段数'), fmt(r.length), __('最近 {n} 段', { n: r.length }), 1],
    [__('可回放'), fmt(playable.length), __('带完整页面快照')],
    [__('平均时长'), withDur.length
      ? (Math.round(withDur.reduce((a, x) => a + x.dur, 0) / withDur.length * 10) / 10) + ' 秒'
      : '-', __('按有时长的算')],
    [__('涉及页面'), fmt(new Set(r.map(x => x.path)).size), __('不同页面')],
    [__('总大小'), Math.round(r.reduce((a, x) => a + (x.sz || 0), 0) / 1024) + ' KB', __('gzip 后')],
  ].map(a => `<div class="ms-kpi${a[3] ? ' accent' : ''}"><div class="k">${esc(a[0])}</div>` +
    `<div class="v">${a[1]}</div><div class="s">${esc(a[2] || '')}</div></div>`).join('') + '</div>';

  const list = table([
    { t: __('录制时间'), k: 'time', w: '104px' },
    { t: __('页面'), render: x => H.pageLink(site, x.path) },
    { t: __('时长'), render: x => x.dur == null ? '-' : x.dur + ' 秒', num: 1, w: '68px' },
    { t: __('动作'), w: '120px', render: x => {
        if (x.evCount == null) return '<span class="muted">-</span>';
        return `<span class="ms-rec-act">滚 ${x.scrolls || 0} · 点 ${x.clicks || 0}` +
          (x.inputs ? ` · 输 ${x.inputs}` : '') + `</span>`;
      } },
    { t: __('事件数'), render: x => x.evCount == null ? '-' : fmt(x.evCount), num: 1, w: '68px' },
    { t: __('大小'), render: x => Math.round((x.sz || 0) / 1024) + ' KB', num: 1, w: '68px' },
    { t: __('状态'), w: '78px', render: x => x.broken
        ? '<span class="ms-tag old">缺快照</span>'
        : '<span class="ms-tag new">可回放</span>' },
    { t: __('操作'), w: '72px', render: x => x.broken
        ? '<span class="muted">无法回放</span>'
        : `<a href="#" onclick="MS.playRec(${x.id});return false">回放</a>` },
  ], r, {
    emptyTitle: '还没有录制',
    emptyHint: __('在「配置」里把录屏采样率调到大于 0 才会开始录制（每访客最多 2 段，每段不超过 30 秒）'),
  });

  return h1(__('屏幕录制'), __('{n} 段可回放', { n: playable.length })) + recWarn + brokenWarn + recKpi +
    card(esc(__('录制列表')) + ` <small>` + __('{n} 段', { n: r.length }) + `</small>`, list) +
    `<p class="ms-note">点「回放」会打开播放器：可以拖进度条、切换 1×/2×/4×/8× 速度、跳过没有操作的片段。` +
    `「动作」列是这段录制里真实发生的滚动 / 点击 / 输入次数 —— 如果三项都是 0，说明访客只是打开了页面没动，回放会像一张静图。</p>`;
}

function audVtype(db, site, w, q) {
  const a = R.audience(db, site, w);
  const v = a.visitorType;
  const all = db.prepare(`SELECT COALESCE(SUM(pv),0) pv, COUNT(DISTINCT vid) uv, COUNT(*),
      COALESCE(SUM(dur),0) durSum FROM sessions WHERE site_id=? AND start_ts>=? AND start_ts<?`)
    .get(site.id, w.from, w.to);
  const nw = db.prepare(`SELECT COALESCE(SUM(pv),0) pv, COUNT(DISTINCT vid) uv, COUNT(*),
      COALESCE(SUM(dur),0) durSum FROM sessions WHERE site_id=? AND start_ts>=? AND start_ts<? AND is_new=1`)
    .get(site.id, w.from, w.to);
  const od = db.prepare(`SELECT COALESCE(SUM(pv),0) pv, COUNT(DISTINCT vid) uv, COUNT(*),
      COALESCE(SUM(dur),0) durSum FROM sessions WHERE site_id=? AND start_ts>=? AND start_ts<? AND is_new=0`)
    .get(site.id, w.from, w.to);

  const T = require('../lib/time');
  const tables = T.monthsInRange(db, w.from, w.to, w.tz);
  const sub = T.unionOf(tables);
  const totalIp = sub ? db.prepare(`SELECT COUNT(DISTINCT ip_hash) n FROM ${sub} v
    WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<? AND v.ip_hash<>''`)
    .get(site.id, w.from, w.to).n : 0;

  const rows = [
    { label: '全部访客', ip: totalIp, pv: all.pv, uv: all.uv, sessions: all[2], avgPv: all[2] ? +(all.pv / all[2]).toFixed(2) : 0, avgDur: all[2] ? Math.round(all.durSum / all[2]) : 0 },
    { label: '新访客', ip: 0, pv: nw.pv, uv: nw.uv, sessions: nw[2], avgPv: nw[2] ? +(nw.pv / nw[2]).toFixed(2) : 0, avgDur: nw[2] ? Math.round(nw.durSum / nw[2]) : 0 },
    { label: '老访客', ip: 0, pv: od.pv, uv: od.uv, sessions: od[2], avgPv: od[2] ? +(od.pv / od[2]).toFixed(2) : 0, avgDur: od[2] ? Math.round(od.durSum / od[2]) : 0 },
  ];
  void v;

  const trV = R.trend(db, site, w);
  const chartsV = '<div class="ms-row ms-row-wide">' +
    card(__('新老访客趋势'), `<div class="ms-filters-row" style="margin-bottom:8px">` +
      W.metricTabs('vtypeTabs', q['m_vtypeTabs'] || 'uv', [['uv', __('访客数')], ['sessions', __('会话数')], ['nv', __('新访客')]]) +
      `</div>` +
      H.chart('cvVtypeTrend', {
        kind: 'line', labels: trV.series.map(r => r.label),
        series: (q['m_vtypeTabs'] === 'sessions'
          ? [{ name: '会话数', values: trV.series.map(r => r.sessions), color: '#0093f0' }]
          : q['m_vtypeTabs'] === 'nv'
            ? [{ name: '新访客', values: trV.series.map(r => r.newVisitors), color: '#12b76a' }]
            : [
              { name: '访客数(UV)', values: trV.series.map(r => r.uv), color: '#0093f0' },
              { name: '新访客数', values: trV.series.map(r => r.newVisitors), color: '#12b76a' },
            ]),
        legend: q['m_vtypeTabs'] !== 'sessions', height: 230,
      })) +
    card(__('新老占比'), H.chart('cvVtypePie', {
      kind: 'pie', labels: ['新访客', __('老访客')],
      series: [{ name: 'UV', values: [nw.uv || 0, od.uv || 0] }],
      height: 250, centerLabel: '总 UV', maxSlices: 2,
    })) +
    '</div>';

  const nv = nw.uv || 0, ov = od.uv || 0;
  const totalUvV = nv + ov || 1;
  const vtypeKpi = '<div class="ms-kpis">' + [
    [__('总访客数(UV)'), fmt(totalUvV), __('新 + 老'), 1],
    [__('新访客'), fmt(nv), '占 ' + pct(nv / totalUvV)],
    [__('老访客'), fmt(ov), '占 ' + pct(ov / totalUvV)],
    [__('回访率'), pct(ov / totalUvV), __('老访客 ÷ 总访客')],
    [__('新访客页均'), nw[2] ? +(nw.pv / nw[2]).toFixed(2) : 0, __('页/次')],
    [__('老访客页均'), od[2] ? +(od.pv / od[2]).toFixed(2) : 0, __('页/次')],
  ].map(a => `<div class="ms-kpi${a[3] ? ' accent' : ''}"><div class="k">${esc(a[0])}</div>` +
    `<div class="v">${a[1]}</div><div class="s">${esc(a[2] || '')}</div></div>`).join('') + '</div>';

  return h1(__('新老访客')) + W.filters(q || {}, { province: true }) + vtypeKpi + chartsV +
    card(__('对比'), table([
      { t: __('访客类型'), render: r => r.label === '新访客'
        ? '<span class="ms-tag new">新访客</span>'
        : r.label === '老访客' ? '<span class="ms-tag old">老访客</span>' : '<b>' + esc(r.label) + '</b>' },
      { t: __('IP数'), render: r => r.ip ? fmt(r.ip) : '-', num: 1, sumMode: 'none' },
      { t: __('浏览量(PV)'), k: 'pv', num: 1 },
      { t: __('访客数(UV)'), k: 'uv', num: 1, sumMode: 'none' },
      { t: __('会话数'), k: 'sessions', num: 1 },
      { t: __('平均浏览页数'), k: 'avgPv', num: 1 },
      { t: __('平均访问时长'), render: r => dur(r.avgDur), num: 1 },
    ], rows, { sum: 'auto' })) +
    '<p class="ms-note">UV 按访客归类：同一访客在区间内首次出现算新访客，之后算老访客，两者相加等于总 UV。' +
    'IP 数无法按新老拆分（日盐哈希每天变化），故只给总量。</p>';
}

function audEngage(db, site, w, q) {
  const a = R.audience(db, site, w);
  const k = R.kpi(db, site, w);
  const dt = totalOf(a.duration, 'sessions');
  const pt = totalOf(a.depth, 'sessions');
  const aud0 = R.audience(db, site, w);
  const durChart = card(__('访问时长分布'), H.chart('cvDurBar', {
    kind: 'bar',
    labels: aud0.duration.map(r => r.k),
    series: [{ name: '会话数', values: aud0.duration.map(r => r.sessions), color: '#0093f0' }],
    height: 220, emptyText: '还没有已结束的会话',
  })) + card(__('访问页数分布'), H.chart('cvDepBar', {
    kind: 'bar',
    labels: aud0.depth.map(r => r.k),
    series: [{ name: '会话数', values: aud0.depth.map(r => r.sessions), color: '#12b76a' }],
    height: 220, emptyText: '还没有已结束的会话',
  }));

  return h1(__('互动度'), '只统计已结束的会话，不含最近 5 分钟') + W.filters(q || {}, { province: true }) +
    '<div class="ms-row ms-row-wide">' + durChart + '</div>' + kpis([
    [__('访问次数'), fmt(k.sessions), ''], ['页面浏览量', fmt(k.pv), ''],
    [__('跳出率'), pct(k.bounceRate), ''], ['平均时长', dur(k.avgDur), ''],
  ]) + '<div style="height:14px"></div><div class="ms-row">' +
    card(__('访问时长分布'), table([
      { t: __('时长'), k: 'k' }, { t: __('会话数'), k: 'sessions', num: 1 },
      { t: __('占比'), render: r => bar(r.sessions, dt), w: '130px' }, { t: 'PV', k: 'pv', num: 1 },
    ], a.duration, { emptyTitle: '没有数据', emptyHint: '', sum: 'auto' })) +
    card(__('浏览页数分布'), table([
      { t: __('页数'), k: 'k' }, { t: __('会话数'), k: 'sessions', num: 1 },
      { t: __('占比'), render: r => bar(r.sessions, pt), w: '130px' }, { t: 'PV', k: 'pv', num: 1 },
    ], a.depth, { emptyTitle: '没有数据', emptyHint: '', sum: 'auto' })) + '</div>';
}

function dimBlock(title, arr, col) {
  const t = totalOf(arr);
  return card(title, table([
    { t: col, k: 'k' }, { t: 'PV', k: 'pv', num: 1 },
    { t: __('占比'), render: r => bar(r.pv, t), w: '130px' },
  ], arr, { emptyTitle: '没有数据', emptyHint: '' }));
}
function audSys(db, site, w, q) {
  const a = R.audience(db, site, w);
  const env = R.audience(db, site, w);
  const pieOf = (id, rows, label, center) => H.chart(id, {
    kind: 'pie',
    labels: (rows || []).slice(0, 8).map(r => r.k),
    series: [{ name: 'PV', values: (rows || []).slice(0, 8).map(r => r.pv) }],
    height: 240, centerLabel: center || label, maxSlices: 8,
    emptyText: '没有' + label + '数据',
  });
  const envCharts = '<div class="ms-row ms-row-3">' +
    card(__('设备类别占比'), pieOf('cvEnvDevice', env.device, __('设备'), '设备 PV')) +
    card(__('操作系统占比'), pieOf('cvEnvOs', env.os, __('系统'), '系统 PV')) +
    card(__('浏览器占比'), pieOf('cvEnvBrowser', env.browser, __('浏览器'), '浏览器 PV')) +
    '</div>';

  return h1(__('系统环境')) + W.filters(q || {}, { province: true }) +
    W.dimKpis(R.dimMetrics(db, site, w, 'device', { limit: 20, skipIp: true }), { label: '设备' }) +
    envCharts + '<div class="ms-row">' +
    dimBlock('设备类别', a.device, '设备') + dimBlock('操作系统', a.os, '系统') +
    dimBlock('浏览器', a.browser, '浏览器') + '</div><div class="ms-row">' +
    dimBlock('屏幕分辨率', a.sr, '分辨率') + dimBlock('语言', a.lang, '语言') + '</div>';
}
function audGeo(db, site, w, q) {
  const mode = q.geo || 'region';   
  const dim = mode === 'city' ? 'geo_city' : mode === 'isp' ? 'geo_isp' : 'geo_region';
  const PG = pageOf(q), rows = R.dimMetrics(db, site, w, dim, { limit: PG.limit, offset: PG.offset });
  const TABS = [['region', __('省份')], ['city', __('按城市展开')], ['isp', __('按接入商展开')]];
  const tabs = `<div class="ms-filters-row"><span class="ms-seg ms-mtabs">${TABS.map(([v, t]) =>
    `<button type="button" data-g="${v}"${mode === v ? ' class="on"' : ''} onclick="MS.setGeo('${v}')">${t}</button>`).join('')}</span></div>`;

  return h1(__('地域分布')) + W.filters(q || {}, { province: true }) +
    W.dimKpis(rows, { label: mode === 'city' ? '城市' : mode === 'isp' ? '接入商' : '省份' }) +
    pageCharts(db, site, w, dim, q, {
      title: '地域访问趋势', pieTitle: mode === 'city' ? '城市占比' : mode === 'isp' ? '接入商占比' : '省份占比',
      lineId: 'cvGeoTrend', pieId: 'cvGeoPie', tabId: 'geoTabs',
      labelOf: k => k, centerLabel: '地域 PV',
    }) +
    card('', tabs + table([
      { t: mode === 'city' ? '城市' : mode === 'isp' ? '接入商' : '省份', k: 'key' },
      { t: __('IP数'), k: 'ip', num: 1, sumMode: 'none' },
      { t: __('浏览量(PV)'), k: 'pv', num: 1 },
      { t: __('访客数(UV)'), k: 'uv', num: 1 },
      { t: __('新访客数'), k: 'nu', num: 1 },
      { t: __('会话数'), k: 'sessions', num: 1 },
    ], rows, { emptyTitle: '没有地域数据', emptyHint: '需要 IP 库文件 ip2region_v4.xdb 才能解析地理位置', sum: 'auto' }) +
      (rows.total > PG.limit ? W.pager(q, rows.total, { size: PG.limit }) : ''));
}

function bots(db, site, w, q) {
  const b = R.bots(db, site, w);
  const rows = b.list.map(x => ({ ...x, urls: x.hits, ips: x.ips || 0 }));
  const tabs = W.metricTabs('botTabs', q.m || 'hits', [['hits', __('抓取次数')], ['urls', __('访问URL数')], ['ips', __('蜘蛛IP数')]]);
  
  const fakePct = b.total ? Math.round(b.fakeTotal / b.total * 100) : 0;
  return h1(__('蜘蛛统计'), __('共 {n} 次抓取', { n: fmt(b.total) }) +
      (b.fakeTotal ? ` · ${__('其中伪造 {n} 次（{p}%）', { n: fmt(b.fakeTotal), p: fakePct })}` : '')) + kpis([
    [__('AI 引用爬虫'), fmt(b.counts['AI 引用爬虫']), __('OAI-SearchBot / PerplexityBot · 会带来访问')],
    [__('AI 训练爬虫'), fmt(b.counts['AI 训练爬虫']), __('GPTBot / Bytespider · 只训练不回访')],
    [__('搜索引擎蜘蛛'), fmt(b.counts['搜索引擎蜘蛛']), __('Googlebot / 百度等')],
    [__('其他爬虫'), fmt(b.counts['其他爬虫']), ''],
    [__('伪造蜘蛛'), fmt(b.counts['伪造蜘蛛']), __('冒名顶替，已单独归类')],
    [__('伪装流量'), fmt(b.counts['伪装流量']), __('不报 UA 的渲染抓取 / AI 拉取，已从真人口径剔除')],
  ]) + '<div style="height:14px"></div>' + W.filters(q || {}, { metric: false }) +
    (() => {
      const T2 = require('../lib/time');
      const tbls = T2.monthsInRange(db, w.from, w.to, w.tz);
      const sub = T2.unionOf(tbls);
      let labels = [], hits = [];
      if (sub) {
        const exp = T2.dayExpr(w.tz, 'ts');
        const m = new Map();
        for (const r of db.prepare(`SELECT ${exp} k, COUNT(*) n FROM ${sub} v
            WHERE v.site_id=? AND v.ts>=? AND v.ts<? AND v.event='pv'
              AND v.src_category IN ('bot','bot_ai','bot_search','bot_masked') GROUP BY 1 ORDER BY 1`)
          .all(site.id, w.from, w.to)) m.set(r.k, r.n);
        labels = [...m.keys()].map(k => String(k).slice(5));
        hits = [...m.values()];
      }
      return '<div class="ms-row ms-row-wide">' +
        card(__('蜘蛛抓取趋势') + ' <small>' + __('按天') + '</small>', H.chart('cvBotTrend', {
          kind: 'line', labels, series: [{ name: __('抓取次数'), values: hits, color: '#0093f0' }],
          height: 230, emptyText: '这段时间没有被爬虫抓取',
        })) +
        card(__('蜘蛛类型占比'), H.chart('cvBotPie', {
          kind: 'pie',
          labels: Object.keys(b.counts || {}),
          series: [{ name: '次数', values: Object.values(b.counts || {}) }],
          height: 250, centerLabel: __('抓取次数'), maxSlices: 6,
          emptyText: '没有被爬虫抓取',
        })) +
        '</div>';
    })() +
    card('', tabs + table([
      { t: __('蜘蛛引擎'), render: r => `<span class="ms-tag ${r.cls === 'AI 引用爬虫' ? 'botai' : r.cls === '伪造蜘蛛' ? 'bot' : r.cls === '搜索引擎蜘蛛' ? '' : 'bot'}">${esc(r.cls)}</span> ${esc(r.name)}` },
      { t: __('蜘蛛IP数'), k: 'ips', num: 1 },
      { t: __('访问URL总数'), k: 'urls', num: 1 },
      { t: __('最近访问时间'), k: 'last' },
      { t: __('查看'), render: r => `<a href="#" onclick="MS.botDetail('${esc(r.name)}');return false">明细</a>` },
    ], rows, { emptyTitle: '没有被爬虫抓取', emptyHint: '', sum: 'auto' }));
}


function weekmonth(db, site, w, q) {
  const now = Math.floor(Date.now() / 1000);
  const span = q.months === '24' ? 24 : 12;                 
  const all = R.monthReport(db, site, now, span);
  const tot = k => all.reduce((a, r) => a + r[k], 0) || 1;
  const firstIdx = all.findIndex(r => r.pv > 0 || r.sessions > 0);
  const rows = firstIdx > 0 ? all.slice(firstIdx) : all;
  const emptyMonths = rows.filter(r => !r.pv && !r.sessions).length;

  const METRICS = [
    ['pv', __('浏览量(PV)')], ['uv', __('访客数(UV)')], ['sessions', __('会话数')], ['newUv', __('新访客数')],
  ];
  const mi = q['m_wmTabs'] || 'pv';
  const cur = METRICS.find(x => x[0] === mi) || METRICS[0];

  const spanTabs = `<span class="ms-seg ms-mtabs">` +
    [['12', __('近 12 月')], ['24', __('近 24 月')]].map(([v, t]) =>
      `<button type="button"${span === +v ? ' class="on"' : ''} onclick="MS.setMonthSpan('${v}')">${t}</button>`).join('') +
    `</span>`;

  const line = H.chart('cvWM', {
    kind: 'line',
    labels: rows.map(r => r.ym),
    series: [
      { name: cur[1], values: rows.map(r => r[mi] || 0), color: '#0093f0' },
    ],
    height: 240,
  });

  const bars = H.chart('cvWMBars', {
    kind: 'bar',
    labels: rows.map(r => r.ym),
    series: [
      { name: '浏览量(PV)', values: rows.map(r => r.pv), color: '#0093f0' },
      { name: '访客数(UV)', values: rows.map(r => r.uv), color: '#12b76a' },
    ],
    legend: true,
    height: 220,
  });

  const note = emptyMonths > 0
    ? `<p class="ms-note">有 ${emptyMonths} 个月没有任何数据（该月还没接入或站点刚上线），已一并列出便于对比累计。</p>`
    : '';

  const wmKpi = '<div class="ms-kpis">' + [
    [__('月均浏览量(PV)'), fmt(Math.round(tot('pv') / Math.max(1, rows.length))), `${rows.length} 个月平均`, 1],
    [__('区间总浏览量'), fmt(tot('pv')), ''],
    [__('月均访客数(UV)'), fmt(Math.round(tot('uv') / Math.max(1, rows.length))), __('各月 UV 平均')],
    [__('区间总会话'), fmt(tot('sessions')), ''],
    [__('最高月 PV'), fmt(Math.max(...rows.map(r => r.pv), 0)), ''],
    [__('爬虫合计'), fmt(tot('pvBot')), ''],
  ].map(a => `<div class="ms-kpi${a[3] ? ' accent' : ''}"><div class="k">${esc(a[0])}</div>` +
    `<div class="v">${a[1]}</div><div class="s">${esc(a[2] || '')}</div></div>`).join('') + '</div>';

  return h1(__('周月分析'), `近 ${span} 个月，${rows.length} 个月有记录`) +
    W.filters(q || {}, { metric: false }) + wmKpi +
    card(`月度走势 <small>${esc(cur[1])}</small>`,
      `<div class="ms-filters-row" style="margin-bottom:10px">` +
      W.metricTabs('wmTabs', mi, METRICS.map(([k, t]) => [k, t])) + spanTabs.replace('ms-mtabs', 'ms-mtabs2') +
      `</div>` + line + note) +
    card(__('月度 PV / UV 对比'), bars) +
    card(__('按月汇总'), table([
      { t: __('时间'), k: 'ym' },
      { t: __('IP数'), k: 'ip', num: 1 },
      { t: __('浏览量(PV)'), render: r => fmt(r.pv) + '　' + pct(r.pv / tot('pv')), num: 1, sumKey: 'pv' },
      { t: __('访客数(UV)'), render: r => fmt(r.uv) + '　' + pct(r.uv / tot('uv')), num: 1, sumKey: 'uv', sumMode: 'none' },
      { t: __('新访客'), k: 'newUv', num: 1 },
      { t: __('会话数'), render: r => fmt(r.sessions) + '　' + pct(r.sessions / tot('sessions')), num: 1, sumKey: 'sessions' },
      { t: __('爬虫'), k: 'pvBot', num: 1 },
      { t: __('人均页数'), render: r => (r.uv ? +(r.pv / r.uv).toFixed(2) : 0), num: 1 },
    ], rows.slice().reverse(), {
      emptyTitle: '还没有跨月数据', emptyHint: '周月分析需要至少两个月的数据才有对比意义',
      sum: 'auto',
    }));
}

function contentDir(db, site, w, q) {
  const PG = pageOf(q);
  const pages = R.dimMetrics(db, site, w, 'entry_path', { limit: 500 });
  const byDir = new Map();
  for (const r of pages) {
    const seg = String(r.key).split('/').filter(Boolean);
    const dir = seg.length ? '/' + seg[0] : '/';
    const cur = byDir.get(dir) || { dir: dir, ip: 0, pv: 0, uv: 0, nu: 0, sessions: 0 };
    cur.ip += r.ip; cur.pv += r.pv; cur.uv += r.uv; cur.nu += r.nu; cur.sessions += r.sessions;
    byDir.set(dir, cur);
  }
  const rows = [...byDir.values()].sort((a, b) => b.pv - a.pv);
  return h1(__('目录分析')) + W.filters(q || {}, { province: true }) +
    W.dimKpis(rows, { label: '目录' }) +
    (rows.length ? card(__('目录 PV 排行'), H.chart('cvDirBar', {
      kind: 'hbar', labels: rows.slice(0, 12).map(r => r.dir),
      series: [{ name: 'PV', values: rows.slice(0, 12).map(r => r.pv) }],
      height: Math.max(180, Math.min(400, rows.slice(0, 12).length * 26 + 20)),
    })) : '') +
    card(__('把页面按一级目录归组'), table([
      { t: __('目录名称'), render: r => H.pageLink(site, r.dir) },
      { t: __('IP数'), k: 'ip', num: 1, sumMode: 'none' },
      { t: __('页面浏览量(PV)'), k: 'pv', num: 1 },
      { t: __('访客数(UV)'), k: 'uv', num: 1 },
      { t: __('新访客数'), k: 'nu', num: 1 },
      { t: __('会话数'), k: 'sessions', num: 1 },
    ], rows, { emptyTitle: '这段时间没有页面数据', emptyHint: '', sum: 'auto' }));
}

function audEnv(db, site, w, q) {
  const rows = R.dimMetrics(db, site, w, 'device', { limit: 20 });
  const DEV = { desktop: '电脑端', mobile: '移动端', tablet: '平板', bot: '爬虫' };
  const aud = R.audience(db, site, w);
  const envPie = (id, arr, label) => H.chart(id, {
    kind: 'pie', labels: (arr || []).slice(0, 8).map(r => r.k),
    series: [{ name: 'PV', values: (arr || []).slice(0, 8).map(r => r.pv) }],
    height: 240, centerLabel: label, maxSlices: 8, emptyText: '没有' + label + '数据',
  });
  const audP = R.audience(db, site, w);
  const envCharts2 = '<div class="ms-row ms-row-3">' +
    card(__('屏幕分辨率'), envPie('cvEnvSr', audP.sr, '分辨率 PV')) +
    card(__('语言'), envPie('cvEnvLang', audP.lang, '语言 PV')) +
    card(__('屏幕尺寸'), envPie('cvEnvSrSize', audP.sr, '尺寸 PV')) +
    '</div>';

  return h1(__('环境详情')) + W.filters(q || {}, { province: true }) +
    W.dimKpis(R.dimMetrics(db, site, w, 'device', { limit: 20, skipIp: true }), { label: '设备' }) +
    envCharts2 +
    card(__('设备类别 × 指标'), table([
      { t: __('设备类别'), render: r => esc(DEV[r.key] || r.key) },
      { t: __('IP数'), k: 'ip', num: 1, sumMode: 'none' },
      { t: __('浏览量(PV)'), k: 'pv', num: 1 },
      { t: __('访客数(UV)'), k: 'uv', num: 1 },
      { t: __('新访客数'), k: 'nu', num: 1 },
      { t: __('会话数'), k: 'sessions', num: 1 },
    ], rows, { emptyTitle: '没有数据', emptyHint: '', sum: 'auto' })) +
    '<div class="ms-row">' + dimBlock('操作系统', aud.os, '系统') +
    dimBlock('浏览器', aud.browser, '浏览器') +
    dimBlock('屏幕分辨率', aud.sr, '分辨率') + '</div>';
}

function audIsp(db, site, w, q) {
  const PG = pageOf(q), rows = R.dimMetrics(db, site, w, 'geo_isp', { limit: PG.limit, offset: PG.offset });
  return h1(__('运营商')) + W.filters(q || {}, { province: true }) +
    W.dimKpis(rows, { label: '运营商' }) +
    pageCharts(db, site, w, 'geo_isp', q, {
      title: '运营商访问趋势', pieTitle: '各运营商占比',
      lineId: 'cvIspTrend', pieId: 'cvIspPie', tabId: 'ispTabs',
      labelOf: k => k, centerLabel: '运营商 PV',
    }) +
    card('', table([
      { t: __('运营商'), k: 'key' },
      { t: __('IP数'), k: 'ip', num: 1, sumMode: 'none' },
      { t: __('页面浏览量(PV)'), k: 'pv', num: 1 },
      { t: __('访客数(UV)'), k: 'uv', num: 1 },
      { t: __('新访客数'), k: 'nu', num: 1 },
      { t: __('会话数'), k: 'sessions', num: 1 },
    ], rows, { emptyTitle: '没有数据', emptyHint: '', sum: 'auto' }) +
      (rows.total > PG.limit ? W.pager(q, rows.total, { size: PG.limit }) : ''));
}

function audIp(db, site, w, q) {
  const T = require('../lib/time');
  const F = require('../lib/filter');
  const blocked = !site.store_ip;
  const tables = T.monthsInRange(db, w.from, w.to, w.tz);
  const sub = T.unionOf(tables);
  const DW = F.detailWhere(w, 'v');
  const extraD = DW.sql.length ? ' AND ' + DW.sql.join(' AND ') : '';
  let rows = [];
  if (sub) {
    rows = db.prepare(`SELECT CASE WHEN ip<>'' THEN ip ELSE ip_prefix||'x' END AS ip,
        geo_city city, COUNT(*) pv, COUNT(DISTINCT vid) uv, COUNT(DISTINCT session_id) sessions
      FROM ${sub} v WHERE v.event='pv' AND v.site_id=? AND v.ts>=? AND v.ts<?${extraD}
      GROUP BY 1 ORDER BY pv DESC LIMIT 200`).all(site.id, w.from, w.to, ...DW.args);
  }
  const alert = blocked
    ? '<div class="ms-alert"><b>这个站点没有保存明文 IP</b>' +
      '<div style="margin-top:6px;line-height:1.9">当前只保存「加盐哈希 + 网段前缀」，用于去重和地域判断，无法还原成完整 IP —— 这是无 Cookie 统计的标准做法。' +
      '确有需要可在「配置」里打开「保存明文 IP」，但请注意随之而来的合规责任。</div></div>'
    : '';

  const rules = db.prepare('SELECT id, cidr, note FROM ip_rules WHERE site_id=? ORDER BY id DESC').all(site.id);
  const ipKpi = '<div class="ms-kpis">' + [
    [__('IP/网段条数'), fmt(rows.length), __('本页列出的条目'), 1],
    [__('PV 合计'), fmt(rows.reduce((a, r) => a + (r.pv || 0), 0)), ''],
    [__('会话合计'), fmt(rows.reduce((a, r) => a + (r.sessions || 0), 0)), ''],
    [__('已屏蔽规则'), fmt(rules.length), __('命中后不写库')],
  ].map(a => `<div class="ms-kpi${a[3] ? ' accent' : ''}"><div class="k">${esc(a[0])}</div>` +
    `<div class="v">${a[1]}</div><div class="s">${esc(a[2] || '')}</div></div>`).join('') + '</div>';

  return h1(__('访问IP')) + alert + W.filters(q || {}, { metric: false }) + ipKpi +
    card(__('访问 IP / 网段'), table([
      { t: __('访问IP'), k: 'ip' },
      { t: __('城市'), k: 'city' },
      { t: __('浏览量(PV)'), k: 'pv', num: 1 },
      { t: __('访客数(UV)'), k: 'uv', num: 1, sumMode: 'none' },
      { t: __('会话数'), k: 'sessions', num: 1 },
      { t: __('操作'), render: () => '' },
    ], rows, { emptyTitle: '没有 IP 数据', emptyHint: '', sum: 'auto' })) +
    card('已屏蔽的 IP / 网段 <small>命中后不写入任何数据</small>',
      (rules.length
        ? table([
          { t: __('IP / 网段'), k: 'cidr' }, { t: __('备注'), k: 'note' },
          { t: __('操作'), render: r => '<a href="#" onclick="MS.unblockIp(' + r.id + ');return false">解除</a>' },
        ], rules)
        : empty('还没有屏蔽任何 IP', '排除自己或内部同事的访问，数据会更干净')) +
      '<div style="margin-top:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">' +
      '<input id="blkCidr" class="ms-in" placeholder="IP 或网段，如 1.2.3.4 或 10.0.0.0/8" style="width:280px">' +
      '<input id="blkNote" class="ms-in" placeholder="备注（可选）" style="width:160px">' +
      '<button class="ms-btn primary" onclick="MS.addBlock()">添加屏蔽</button></div>');
}

function utmAnalysis(db, site, w, q) {
  const a = R.audience(db, site, w);
  const rows = (a.utm || []).map(r => {
    const p = String(r.k).split('/');
    return { source: p[0] || '-', medium: p[1] || '-', campaign: p[2] || '-', pv: r.pv };
  });
  const t = totalOf(rows);
  const utmKpi = '<div class="ms-kpis">' + [
    [__('渠道数'), fmt(rows.length), __('utm 组合去重后'), 1],
    [__('渠道访问合计'), fmt(t), __('本页 PV')],
    [__('最大渠道占比'), pct(rows.length ? (rows[0].pv / (t || 1)) : 0), rows.length ? String(rows[0].source) : ''],
  ].map(a => `<div class="ms-kpi${a[3] ? ' accent' : ''}"><div class="k">${esc(a[0])}</div>` +
    `<div class="v">${a[1]}</div><div class="s">${esc(a[2] || '')}</div></div>`).join('') + '</div>';

  return h1(__('渠道分析'), 'URL 带 utm_source / utm_medium / utm_campaign 即可追踪') +
    W.filters(q || {}, { province: true }) + utmKpi +
    card(__('渠道明细'), table([
      { t: 'utm_source', k: 'source' }, { t: 'utm_medium', k: 'medium' },
      { t: 'utm_campaign', k: 'campaign' },
      { t: __('浏览量(PV)'), k: 'pv', num: 1 },
      { t: __('占比'), render: r => bar(r.pv, t), num: 1 },
    ], rows, {
      emptyTitle: '还没有 UTM 渠道流量',
      emptyHint: '在推广链接后加 ?utm_source=xxx&utm_medium=yyy 就会出现在这里',
    }));
}

function utmSetup(db, site) {
  return h1(__('渠道设置')) + card(__('怎么用'),
    '<p class="ms-note" style="margin-top:0">在要推广的链接后面加参数，统计会自动识别，<b>不需要改页面</b>。</p>' +
    '<table class="ms-t" style="margin-top:10px"><thead><tr><th>参数</th><th>含义</th><th>例子</th></tr></thead><tbody>' +
    '<tr><td><code>utm_source</code></td><td>来源（必填）</td><td>wechat / weibo / douyin / newsletter</td></tr>' +
    '<tr><td><code>utm_medium</code></td><td>媒介</td><td>cpc / banner / email / qrcode</td></tr>' +
    '<tr><td><code>utm_campaign</code></td><td>活动名</td><td>shuang11 / yiwu-2026</td></tr>' +
    '</tbody></table>' +
    '<p class="ms-note">完整示例：<code>https://' + esc(site.domain) +
    '/download?utm_source=wechat&amp;utm_medium=qrcode&amp;utm_campaign=shuang11</code></p>' +
    '<p class="ms-note">线下海报、二维码同样适用：把带参数的短链印上去即可。</p>');
}


function shareCard(db, site, canWrite) {
  let rows = [];
  try {
    rows = db.prepare('SELECT token,name,exp,created_at FROM share_tokens WHERE site_id=? ORDER BY created_at DESC')
      .all(site.id) || [];
  } catch (e) { rows = []; }

  const base = require('../lib/origins').STAT;
  const fmtExp = (exp) => {
    if (!exp) return '永久有效';
    const d = new Date(Number(exp));
    const left = Math.floor((Number(exp) - Date.now()) / 86400000);
    if (left < 0) return '<span class="ms-tag bot">已过期</span>';
    return d.toISOString().slice(0, 10) + '（还剩 ' + left + ' 天）';
  };

  const list = rows.length
    ? '<table class="ms-t" style="margin-top:10px">' +
      '<thead><tr><th>名称</th><th>链接</th><th>有效期</th>' + (canWrite ? '<th></th>' : '') + '</tr></thead><tbody>' +
      rows.map(r => {
        const url = base + '/admin?share=' + r.token;
        return '<tr><td>' + esc(r.name || '公开看板') + '</td>' +
          '<td><a href="' + esc(url) + '" target="_blank" rel="noopener" class="ms-link">' + esc(url) + '</a></td>' +
          '<td>' + fmtExp(r.exp) + '</td>' +
          (canWrite ? '<td class="aright"><button class="ms-seg" style="padding:4px 10px" ' +
            'onclick="MS.revokeShare(\'' + esc(r.token) + '\')">撤销</button></td>' : '') +
          '</tr>';
      }).join('') + '</tbody></table>'
    : '<p class="ms-note" style="margin-top:10px">' + esc(__('还没有公开链接。')) + '</p>';

  const btn = canWrite
    ? '<div style="margin-top:14px"><button class="ms-seg" style="padding:7px 14px" onclick="MS.newShare()">' +
      esc(__('生成公开链接')) + '</button><span id="shareMsg" class="ms-note" style="margin-left:10px"></span></div>'
    : '<p class="ms-note">只读成员不能生成公开链接</p>';

  return card(__('公开看板') + ' <small>' + __('只读分享，不给后台') + '</small>',
    '<p class="ms-note" style="margin-top:0">' +
    esc(__('把链接发给别人，他不用登录就能看图表；打开链接的人只能看这一个站点，进不了后台，也改不了任何设置。')) +
    '</p>' + list + btn);
}

function config(db, site, w, q, ctx) {
  const origin = ctx.origin || require('../lib/origins').STAT;
  const snippet = `<script async src="${origin}/s.js" data-site="${site.id}"></script>`;
  const f = (site.features || '').split(',').map(s => s.trim()).filter(Boolean);
  const canWrite = ctx.role === 'owner' || ctx.role === 'admin';
  const dis = canWrite ? '' : ' disabled';
  const chk = (v, label, desc, extraDis) =>
    `<label style="display:flex;gap:9px;align-items:flex-start;margin:11px 0;cursor:pointer${extraDis ? ';opacity:.55' : ''}">` +
    `<input type="checkbox" data-f="${v}"${f.includes(v) ? ' checked' : ''}${dis}${extraDis ? ' disabled' : ''} style="margin-top:3px">` +
    `<span><b>${esc(label)}</b><br><span class="ms-note" style="margin:0">${esc(desc)}</span></span></label>`;

  return h1(__('配置')) +
    card(__('统计代码') + ' <small>' + __('一次贴好，以后永不用改') + '</small>',
      `<code class="ms-code">${esc(snippet)}</code>
      <div style="margin-top:10px"><button class="ms-seg" style="padding:6px 12px" onclick="MS.copySnippet()">${esc(__('复制代码'))}</button>
      <span class="ms-note" style="margin-left:10px">${esc(__('粘到网站 </head> 前即可'))}</span></div>
      <p class="ms-note">${esc(__('功能开关在下面勾选，'))}<b>${esc(__('你的网站不用动一个字'))}</b>${esc(__('。这段代码异步加载、不阻塞渲染、不写 Cookie、出错也不影响你的网站，Lighthouse 分数不会变。'))}</p>`) +
    card(__('采集功能'),
      chk('depth', __('阅读深度'), __('记录访客在一页上滚动了多少，随离开事件一起上报，不额外发请求')) +
      chk('ev', __('事件埋点'), __('记录链接/按钮点击，也可用 window.__ms.stat("加购") 手动埋点')) +
      chk('heat', __('点击热区'), __('记录点击坐标与页面尺寸，用于热力图')) +
      chk('rec', __('屏幕录制'),
        site.vip
          ? __('用 rrweb 录制访客操作。会占磁盘（每段约 50 KB），所以默认关闭；开启后自动保留 30 天')
          : __('VIP 功能，当前站点未开通。需要开通请联系统计管理员'),
        !site.vip) +
      (canWrite
        ? `<div style="margin-top:14px"><button class="ms-seg" style="padding:7px 14px" onclick="MS.saveFeatures()">${esc(__('保存功能设置'))}</button><span id="cfgMsg" class="ms-note" style="margin-left:10px"></span></div>`
        : '<p class="ms-note">只读成员不能修改配置</p>')) +
    card(__('站点参数'), `<table class="ms-t">
      <tr><td style="width:150px">站点名称</td><td>${esc(site.name)}</td></tr>
      <tr><td>域名</td><td>${esc(site.domain)}</td></tr>
      <tr><td>${esc(__('时区'))}</td><td>UTC${site.tz_offset >= 0 ? '+' : ''}${site.tz_offset / 60}　${esc(__('所有「一天」的划分按这个时区'))}</td></tr>
      <tr><td>${esc(__('明细保留'))}</td><td>${__('{n} 天（会话保留 365 天，日聚合永久）', { n: site.retention_days })}</td></tr>
      <tr><td>${esc(__('录屏采样率'))}</td><td>${site.record_rate}%</td></tr>
      <tr><td>${esc(__('保存明文 IP'))}</td><td>${site.store_ip ? esc(__('是')) : esc(__('否（只存加盐哈希与网段前缀）'))}</td></tr>
      <tr><td>${esc(__('采集状态'))}</td><td>${site.enabled ? '<span class="ms-tag new">' + esc(__('正常采集')) + '</span>' : '<span class="ms-tag bot">' + esc(__('已停止（数据不写入）')) + '</span>'}</td></tr>
      <tr><td>我的角色</td><td>${esc(ctx.role || '-')}</td></tr>
    </table>`) +
    shareCard(db, site, canWrite) +
    (function storageCard() {
      let st;
      try { st = require('../lib/retention').storageStats(db); } catch (e) { return ''; }
      const MB = n => (n / 1024 / 1024).toFixed(1) + ' MB';
      const GB = n => (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
      const sz = n => n >= 1024 * 1024 * 1024 ? GB(n) : MB(n);
      const recAvg = st.recordings.count ? st.recordings.bytes / st.recordings.count : 0;
      return card(__('存储与保留') + ' <small>' + __('录屏是唯一会快速长大的表') + '</small>', `<table class="ms-t">
        <tr><td style="width:170px">${esc(__('整个数据库'))}</td><td><b>${sz(st.dbBytes)}</b></td></tr>
        <tr><td>${esc(__('录屏占用'))}</td><td><b>${sz(st.recordings.bytes)}</b>${__('（{n} 段，平均 {kb} KB/段）', { n: st.recordings.count, kb: recAvg ? (recAvg / 1024).toFixed(0) : '-' })}</td></tr>
        <tr><td>${esc(__('录屏保留'))}</td><td>${__('{d} 天，且总量不超过 {mb} MB', { d: st.keep.recDays, mb: st.keep.recMaxMb })}${st.keep.off ? '　<span class="ms-tag bot">' + esc(__('清理已关闭')) + '</span>' : ''}</td></tr>
        <tr><td>${esc(__('明细 / 会话保留'))}</td><td>${__('明细 {a} 天　　会话 {b} 天', { a: site.retention_days, b: st.keep.sessDays })}</td></tr>
      </table>
      <p class="ms-note">清理每天凌晨 4:10 自动跑，从最旧的删起；日聚合数据永久保留，所以删掉的只是明细和录像，
      历史趋势、UV、来源这些数字不会因为清理而变小。<br>
      估算磁盘：<code>node tools/estimate-storage.js 100000 30</code>
      （第一个参数是每日 PV，第二个是新访客占比%）。</p>`);
    })();
}

function gaImport(db, site, w, q, ctx) {
  const GA = require('../lib/ga-import');
  let s = { days: 0, d1: null, d2: null, pv: 0, uv: 0, last: null };
  try { s = GA.summary(db, site.id) || s; } catch (e) {  }

  const canWrite = !!(ctx && (ctx.role === 'owner' || ctx.role === 'admin'));
  const msg = q && q.m ? String(q.m) : '';
  const bad = /失败|拒收|不是|不对|没有/.test(msg);
  const msgBar = msg
    ? '<div class="ms-alert"><b>' + esc(bad ? __('没能导入') : __('已处理')) + '</b>' + esc(msg) + '</div>'
    : '';

  const tsText = (t) => {
    const n = Number(t) || 0;
    if (!n) return '-';
    const d = new Date(n * 1000);
    const p = (x) => String(x).padStart(2, '0');
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) +
      ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ' UTC';
  };

  const sumTable = s.days
    ? '<table class="ms-t"><tbody>' +
      '<tr><td style="width:170px">' + esc(__('已导入天数')) + '</td><td><b>' + fmt(s.days) + '</b> ' + esc(__('天')) + '</td></tr>' +
      '<tr><td>' + esc(__('日期区间')) + '</td><td>' + esc(s.d1 || '-') + ' → ' + esc(s.d2 || '-') + '</td></tr>' +
      '<tr><td>' + esc(__('累计浏览量')) + '</td><td>' + fmt(s.pv) + '</td></tr>' +
      '<tr><td>' + esc(__('累计访客数')) + '</td><td>' + fmt(s.uv) + '</td></tr>' +
      '<tr><td>' + esc(__('最近一次导入')) + '</td><td>' + esc(tsText(s.last && s.last.imported_at)) + '</td></tr>' +
      '</tbody></table>'
    : '<p class="ms-note" style="margin:0">' + esc(__('还没有导入过任何数据。')) + '</p>';

  const form = canWrite
    ? '<form method="post" action="/api/ga/import" accept-charset="utf-8" style="margin:0">' +
      '<input type="hidden" name="site" value="' + esc(site.id) + '">' +
      '<div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:10px">' +
      '<input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" onchange="MS.gaRead(this)">' +
      '<span class="ms-note" style="margin:0">' + esc(__('选好文件会自动填进下面的框，也可以直接把表格内容粘进来')) + '</span>' +
      '</div>' +
      '<textarea id="gaText" name="text" rows="9" spellcheck="false" ' +
      'placeholder="Date,Users,Pageviews&#10;2024-01-01,1204,3456&#10;2024-01-02,980,2100" ' +
      'style="width:100%;box-sizing:border-box;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px;' +
      'line-height:1.65;padding:10px 12px;border:1px solid var(--line);border-radius:var(--r);background:#fff;resize:vertical"></textarea>' +
      '<div style="display:flex;gap:16px;align-items:center;margin-top:11px;flex-wrap:wrap">' +
      '<button class="ms-seg" type="submit" style="padding:7px 18px">' + esc(__('导入')) + '</button>' +
      '<label style="display:inline-flex;gap:7px;align-items:center;cursor:pointer">' +
      '<input type="checkbox" name="force" value="1">' + esc(__('覆盖已有实测的日期')) + '</label>' +
      '<span class="ms-note" style="margin:0">' + esc(__('不勾就跳过那一天，我们的实测数据优先')) + '</span>' +
      '</div></form>'
    : '<p class="ms-note" style="margin:0">' + esc(__('只读成员不能导入数据，请让站点所有者来操作。')) + '</p>';

  const clearBox = canWrite && s.days
    ? '<form method="post" action="/api/ga/clear" style="margin:0" ' +
      'onsubmit="return confirm(\'' + esc(__('清空后已导入的 GA 汇总全部删除，实测数据不受影响。确定吗？')) + '\')">' +
      '<input type="hidden" name="site" value="' + esc(site.id) + '">' +
      '<button class="ms-seg" type="submit" style="padding:7px 16px">' + esc(__('清空 GA 导入数据')) + '</button>' +
      '<span class="ms-note" style="margin-left:10px">' + esc(__('只删 GA 那部分，我们自己采集的数据一条都不动')) + '</span>' +
      '</form>'
    : '';

  return h1(__('GA 导入')) + msgBar +
    card(__('这个页面的用途') ,
      '<p class="ms-note" style="margin-top:0">' +
      esc(__('从 Google Analytics 后台导出每日汇总（CSV），把统计上线之前、或者还在用 GA 的那段时间补进来，趋势图才不会有断档。')) +
      '</p>' +
      '<p class="ms-note"><b>' + esc(__('只有每日汇总')) + '</b>：GA 导出的这个维度只给 PV、UV、会话三个数，' +
      esc(__('没有页面、来源、地域、会话明细')) + esc(__('，所以它不参与受访页面、来路、地域这些明细分析，只在趋势里单独画一条线。')) + '</p>' +
      '<p class="ms-note"><b>' + esc(__('两套口径不能相加')) + '</b>：' +
      esc(__('区间 KPI、访客数、跳出率、平均时长都只用我们自己的实测数据；GA 那几天单独标注，绝不并进实测里。')) + '</p>') +
    card(__('导入'), form) +
    card(__('已经导进来的'), sumTable) +
    (clearBox ? card(__('清空'), clearBox) : '') +
    card(__('怎么导出'),
      '<p class="ms-note" style="margin-top:0">' + esc(__('GA4：报告 → 获取 → 流量获取概览，右上角选「导出」→「CSV」，日期维度只保留「日期」一个，别加页面或其他维度。')) + '</p>' +
      '<p class="ms-note">' + esc(__('老版 UA：受众群体 → 概览 → 导出 → CSV，列里要有日期、用户数、浏览量、会话数。')) + '</p>' +
      '<p class="ms-note">' + esc(__('同一个文件导两次不会翻倍（覆盖语义，不是累加）；报告里的「总计」行会被跳过，不会当成某一天。')) + '</p>');
}


function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v >= 1024 * 1024 * 1024) return (v / 1073741824).toFixed(2) + ' GB';
  if (v >= 1024 * 1024) return (v / 1048576).toFixed(1) + ' MB';
  if (v >= 1024) return (v / 1024).toFixed(1) + ' KB';
  return v + ' B';
}

function downloads(db, site, w, q, ctx) {
  const DL = require('../lib/downloads');
  const T = require('../lib/time');
  const s = DL.stats(db, site, w, q || {});
  const qq = q || {};
  const canWrite = !!(ctx && (ctx.role === 'owner' || ctx.role === 'admin'));
  let cfg = { enabled: false, zone: '', tokenFile: '', targets: [], exts: [], backfillDays: 31 };
  try { cfg = DL.getConfig(db, site); } catch (e) { }
  let tok = { ok: false, from: '' };
  try { tok = DL.tokenStatus(cfg); } catch (e) { }
  const msg = qq.m ? String(qq.m) : '';
  const msgBar = msg ? '<div class="ms-alert"><b>' + esc(__('下载统计')) + '</b> ' + esc(msg) + '</div>' : '';
  const delta = (cur, prev) => {
    cur = Number(cur) || 0; prev = Number(prev) || 0;
    if (!prev) return cur ? __('新增') : '-';
    const r = (cur - prev) / prev;
    return (r >= 0 ? '+' : '') + (r * 100).toFixed(1) + '%';
  };
  const hrefFor = (product) => {
    const p = new URLSearchParams();
    p.set('p', 'downloads');
    if (qq.from && qq.to) { p.set('from', qq.from); p.set('to', qq.to); }
    else p.set('r', qq.r || qq.range || 'today');
    p.set('site', site.id);
    if (product) p.set('product', product);
    return '/admin?' + p.toString();
  };
  const tableHtml = (head, rows, foot) => {
    if (!rows.length) return '<p class="ms-note" style="margin:6px 0 0">' + esc(__('这个区间还没有下载数据')) + '</p>';
    return '<table class="ms-t"><thead><tr>' + head.map(h => '<th' + (h.num ? ' class="num"' : '') + '>' + esc(h.t) + '</th>').join('') + '</tr></thead><tbody>' +
      rows.join('') + '</tbody>' + (foot ? '<tfoot><tr>' + foot + '</tr></tfoot>' : '') + '</table>';
  };

  const chips = '<a class="ms-qbtn' + (!s.product ? ' on' : '') + '" style="text-decoration:none" href="' + esc(hrefFor('')) + '">' + esc(__('全部产品')) + '</a>' +
    s.products.map(p => '<a class="ms-qbtn' + (s.product === p.product ? ' on' : '') + '" style="text-decoration:none" href="' + esc(hrefFor(p.product)) + '">' + esc(p.product) + '</a>').join('');
  const filter = '<div class="ms-filters"><div class="ms-filters-row"><span class="ms-quick">' + chips + '</span>' +
    '<span class="ms-note" style="margin:0 0 0 auto">' + esc(__('按站点时区的自然日汇总')) + ' · ' + esc(s.from === s.to ? s.from : s.from + ' ~ ' + s.to) + '</span></div></div>';

  const kpi = H.kpis([
    [__('完整下载'), fmt(s.c200), __('较上期') + ' ' + delta(s.c200, s.prev.c200)],
    [__('分段请求'), fmt(s.c206), __('较上期') + ' ' + delta(s.c206, s.prev.c206)],
    [__('成功请求合计'), fmt(s.calls), __('较上期') + ' ' + delta(s.calls, s.prev.calls)],
    [__('下载流量'), fmtBytes(s.bytes), __('较上期') + ' ' + delta(s.bytes, s.prev.bytes)],
    [__('下载文件数'), fmt(s.files), ''],
  ]);

  const labels = s.byDay.map(d => d.day.slice(5));
  const chartHtml = H.chart('cvDlTrend', {
    kind: 'line', labels,
    series: [
      { name: __('完整下载'), values: s.byDay.map(d => d.c200), color: '#1690ff' },
      { name: __('分段请求'), values: s.byDay.map(d => d.c206), color: '#7a5af8' },
    ],
    height: 240, legend: true,
    emptyText: __('还没有任何下载数据'),
  });

  const sumRow = (c200, c206, calls, bytes, files) => '<td class="ms-sum-l">' + esc(__('合计')) + '</td>' +
    '<td class="num ms-sum">' + fmt(c200) + '</td><td class="num ms-sum">' + fmt(c206) + '</td>' +
    '<td class="num ms-sum">' + fmt(calls) + '</td><td class="num ms-sum">' + esc(fmtBytes(bytes)) + '</td>' +
    (files === undefined ? '' : '<td class="num ms-sum">' + fmt(files) + '</td>');

  const prodTotal = s.byProduct.reduce((a, r) => a + (Number(r.c200) || 0), 0);
  const prodRows = s.byProduct.map(r =>
    '<tr><td><b>' + esc(r.product) + '</b></td><td class="num">' + fmt(r.c200) + '</td>' +
    '<td class="num">' + fmt(r.c206) + '</td><td class="num">' + esc(fmtBytes(r.bytes)) + '</td>' +
    '<td class="num">' + fmt(r.versions) + '</td><td>' + bar(r.c200, prodTotal) + '</td></tr>');
  const prodTable = tableHtml([{ t: __('产品') }, { t: __('完整下载'), num: 1 }, { t: __('分段'), num: 1 }, { t: __('下载流量'), num: 1 }, { t: __('版本数'), num: 1 }, { t: __('占比') }],
    prodRows, sumRow(s.c200, s.c206, s.calls, s.bytes, undefined));

  const verRows = s.byVersion.map(r =>
    '<tr><td>' + esc(r.product) + '</td><td>' + esc(r.platform || '-') + '</td><td><code>' + esc(r.version || '-') + '</code></td>' +
    '<td class="num">' + fmt(r.c200) + '</td><td class="num">' + fmt(r.c206) + '</td>' +
    '<td class="num">' + fmt(r.calls) + '</td><td class="num">' + esc(fmtBytes(r.bytes)) + '</td></tr>');
  const verTable = tableHtml([{ t: __('产品') }, { t: __('平台') }, { t: __('版本') }, { t: __('完整下载'), num: 1 }, { t: __('分段'), num: 1 }, { t: __('请求合计'), num: 1 }, { t: __('下载流量'), num: 1 }], verRows, '');

  const fileRows = s.byFile.map(r =>
    '<tr><td>' + esc(r.product) + '</td><td>' + esc(r.platform || '-') + '</td><td><code>' + esc(r.version || '-') + '</code></td>' +
    '<td>' + esc(r.file || '') + '</td><td style="word-break:break-all"><span class="ms-note" style="margin:0">' + esc(r.host + r.path) + '</span></td>' +
    '<td class="num">' + fmt(r.c200) + '</td><td class="num">' + fmt(r.c206) + '</td><td class="num">' + esc(fmtBytes(r.bytes)) + '</td></tr>');
  const fileTable = tableHtml([{ t: __('产品') }, { t: __('平台') }, { t: __('版本') }, { t: __('文件') }, { t: __('路径') }, { t: __('完整下载'), num: 1 }, { t: __('分段'), num: 1 }, { t: __('下载流量'), num: 1 }], fileRows, '');

  const dayRows = [];
  for (let i = s.byDay.length - 1; i >= 0; i--) {
    const d = s.byDay[i];
    const pd = i > 0 ? s.byDay[i - 1] : null;
    dayRows.push('<tr><td>' + esc(d.day) + '</td><td class="num">' + fmt(d.c200) + '</td><td class="num">' + fmt(d.c206) + '</td>' +
      '<td class="num">' + fmt(d.calls) + '</td><td class="num">' + esc(fmtBytes(d.bytes)) + '</td>' +
      '<td class="num">' + esc(pd ? delta(d.c200, pd.c200) : '-') + '</td></tr>');
  }
  const dayTable = tableHtml([{ t: __('日期') }, { t: __('完整下载'), num: 1 }, { t: __('分段'), num: 1 }, { t: __('请求合计'), num: 1 }, { t: __('下载流量'), num: 1 }, { t: __('较前一天'), num: 1 }],
    dayRows, sumRow(s.c200, s.c206, s.calls, s.bytes, undefined));

  const sy = s.sync || {};
  const stText = sy.status === 'ok' ? __('同步完成') : sy.status === 'error' ? __('同步失败')
    : sy.status === 'running' ? __('正在同步') : __('还没有同步过');
  const stCls = sy.status === 'ok' ? 'new' : sy.status === 'error' ? 'bot' : 'old';
  const tsStr = (t) => t ? T.fmtDT(Number(t), site.tz_offset | 0) : '-';
  const syncHtml = '<table class="ms-t">' +
    '<tr><td style="width:170px">' + esc(__('状态')) + '</td><td><span class="ms-tag ' + stCls + '">' + esc(stText) + '</span> ' + esc(sy.message || '') + '</td></tr>' +
    '<tr><td>' + esc(__('最近同步')) + '</td><td>' + esc(tsStr(sy.last_ok_at)) + '</td></tr>' +
    '<tr><td>' + esc(__('数据范围')) + '</td><td>' + esc(s.span.min ? s.span.min + ' ~ ' + s.span.max : '-') + '</td></tr>' +
    '<tr><td>' + esc(__('覆盖天数')) + '</td><td>' + fmt(s.span.days) + ' ' + esc(__('天')) + (s.span.calls ? ' · ' + esc(__('累计成功请求')) + ' ' + fmt(s.span.calls) : '') + '</td></tr>' +
    '</table>';
  const rangeHidden = '<input type="hidden" name="r" value="' + esc(qq.r || qq.range || 'today') + '">';
  const syncForm = canWrite
    ? '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-top:12px">' +
      '<form method="post" action="/api/downloads/sync" style="margin:0;display:inline">' +
      '<input type="hidden" name="site" value="' + esc(site.id) + '"><input type="hidden" name="mode" value="recent">' + rangeHidden +
      '<button class="ms-seg" type="submit" style="padding:7px 14px">' + esc(__('立即同步（近 2 天）')) + '</button></form>' +
      '<form method="post" action="/api/downloads/sync" style="margin:0;display:inline">' +
      '<input type="hidden" name="site" value="' + esc(site.id) + '"><input type="hidden" name="mode" value="backfill">' + rangeHidden +
      '<button class="ms-seg" type="submit" style="padding:7px 14px">' + esc(__('回补最近 31 天')) + '</button></form>' +
      '<span class="ms-note" style="margin:0">' + esc(__('自动同步：每 30 分钟刷新近 2 天，每日 04:32 重算近 3 天')) + '</span></div>'
    : '<p class="ms-note" style="margin-top:10px">' + esc(__('只有站点所有者可以手动同步或改配置')) + '</p>';

  const cfgCard = canWrite ? card(__('插件配置'),
    '<form method="post" action="/api/downloads/config" style="margin:0">' +
    '<input type="hidden" name="site" value="' + esc(site.id) + '">' + rangeHidden +
    '<label style="display:flex;gap:8px;align-items:center;margin-bottom:10px"><input type="checkbox" name="enabled" value="1"' + (cfg.enabled ? ' checked' : '') + '> <b>' + esc(__('启用下载统计')) + '</b></label>' +
    '<div style="display:grid;gap:10px;max-width:760px">' +
    '<label>' + esc(__('追踪域名与路径（每行一个：域名 路径前缀）')) + '<textarea name="targets" rows="3" class="ms-in" style="width:100%;box-sizing:border-box;font-family:ui-monospace,monospace">' +
      esc((cfg.targets || []).map(t => t.host + ' ' + t.prefix).join('\n')) + '</textarea></label>' +
    '<label>' + esc(__('识别为下载的扩展名（逗号分隔）')) + '<input name="exts" class="ms-in" style="width:100%;box-sizing:border-box" value="' + esc((cfg.exts || []).join(',')) + '"></label>' +
    '<label>' + esc(__('Cloudflare Zone ID')) + '<input name="zone" class="ms-in" style="width:100%;box-sizing:border-box" value="' + esc(cfg.zone || '') + '"></label>' +
    '<label>' + esc(__('回补天数')) + ' <input name="backfillDays" class="ms-in" style="width:90px" value="' + esc(String(cfg.backfillDays || 31)) + '"></label>' +
    '<div class="ms-note" style="margin:0">' + esc(__('Cloudflare API 令牌')) + '：' + (tok.ok ? '<span class="ms-tag new">' + esc(__('已配置')) + '</span> ' : '<span class="ms-tag bot">' + esc(__('未配置')) + '</span> ') + '<code>' + esc(tok.from || '-') + '</code></div>' +
    '<div><button class="ms-seg" type="submit" style="padding:7px 16px">' + esc(__('保存配置')) + '</button></div>' +
    '</div></form>') : '';

  const notes = '<p class="ms-note" style="margin-top:0">' + esc(__('数据每天自动从 Cloudflare 边缘日志读取并写入本站数据库，历史永久保留（Cloudflare 原始日志只留约 31 天）。')) + '</p>' +
    '<p class="ms-note"><b>' + esc(__('口径')) + '</b>：' + esc(__('完整下载 = HTTP 200 的安装包请求；分段请求 = HTTP 206（断点续传、多线程下载会拆成多次请求，一次下载可能对应多条 206）；下载流量按边缘响应字节数汇总。')) + '</p>' +
    '<p class="ms-note">' + esc(__('只统计扩展名属于安装包/压缩包的 GET 请求，自动排除 registry.json、签名、配置文本等非下载文件。')) + '</p>';

  return h1(__('下载统计'), __('安装包下载量 · 每日自动读取日志同步')) + msgBar + filter + kpi +
    card(__('每日下载趋势'), chartHtml) +
    '<div class="ms-row ms-row-wide">' + card(__('按产品'), prodTable) + card(__('按版本'), verTable) + '</div>' +
    card(__('按文件'), fileTable) +
    card(__('按日'), dayTable) +
    card(__('数据同步'), syncHtml + syncForm) +
    cfgCard +
    card(__('数据来源与口径'), notes);
}

const MAP = {
  overview, realtime, visits,
  downloads,
  'ga-import': gaImport,
  trend, weekmonth,
  'src-overview': srcOverview, 'src-detail': srcDetail, 'src-search': srcSearch,
  'src-external': srcExternal, 'src-keywords': srcKeywords, 'src-ai': srcAi,
  'content-pages': contentPages, 'content-entry': contentEntry,
  'content-dir': contentDir, 'content-hosts': contentHosts,
  'aud-vtype': audVtype, 'aud-engage': audEngage,
  'aud-sys': audSys, 'aud-env': audEnv, 'aud-geo': audGeo, 'aud-isp': audIsp, 'aud-ip': audIp,
  'utm-analysis': utmAnalysis, 'utm-setup': utmSetup,
  heatmap: contentHeat, record: contentRec,
  events: contentEvents,
  bots, config,
};

const PANEL_PARTS = {
  overview: ['kpi', 'trend', 'sources', 'pages'],
  realtime: [],
  visits: [],
  trend: ['kpi', 'trend'],
  weekmonth: [],
  'src-overview': ['sources'], 'src-detail': ['sources'], 'src-search': ['sources'],
  'src-external': ['sources'], 'src-keywords': ['sources'], 'src-ai': ['ai'],
  'content-pages': ['pages'], 'content-host': ['pages'], 'content-entry': ['pages'],
  'content-dir': ['pages'], 'content-hosts': ['pages'],
  'aud-vtype': ['audience'], 'aud-engage': ['audience', 'kpi'],
  'aud-sys': ['audience'], 'aud-env': ['audience'], 'aud-geo': ['audience'],
  'aud-isp': ['audience'], 'aud-ip': ['audience'],
  'utm-analysis': ['audience'], 'utm-setup': [],
  heatmap: ['pages'], record: [], events: [],
  downloads: [],
  'ga-import': [],
  bots: ['bots'], config: [],
};

function filterChip(w) {
  const F = require('../lib/filter');
  const txt = F.describe(w);
  const clamp = w && w.clamp;
  const clampLine = clamp
    ? `<div class="ms-clamp-tip">筛选查询要逐条比对访客维度，范围越大越慢，
        已自动收窄为<b>最近 ${clamp.days} 天</b>（你选的是 ${clamp.askedDays} 天）。
        想看更长的区间，请去掉筛选条件。</div>`
    : '';
  if (!txt) return clamp ? `<div class="ms-alert ms-filter-chip">${clampLine}</div>` : '';
  return `<div class="ms-alert ms-filter-chip">
    <b>已按筛选条件统计</b>
    <span class="ms-chip-txt">${esc(txt)}</span>
    <a href="#" onclick="MS.resetFilter();return false" class="ms-chip-clear">清除条件</a>
    ${clampLine}
  </div>`;
}

function render(panel, db, site, w, q, ctx) {
  const fn = MAP[panel];
  if (!fn) return H.empty('这个面板还没做', '');
  try {
    const html = fn(db, site, w, q || {}, ctx || {});
    return filterChip(w) + html;
  } catch (e) {
    console.error('panel render fail', panel, e.message);
    return H.empty('这个面板加载失败', e.message);
  }
}

module.exports = { render, MAP, PANEL_PARTS, srcCell, kwCell, extCell };
