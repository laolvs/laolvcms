'use strict';

const attr = require('./attr');

const BUILTIN_RE = /MicroMessenger|QQBrowser|UCBrowser|Weibo|DingTalk|AlipayClient|baiduboxapp/i;

// ── 第二类：伪装成普通浏览器的渲染抓取（无头 Chrome / 渲染农场 / AI 代理）
//
// 背景（2026-12-18 老吕：「查统计系统日志，把 AI 拉取彻底分出去，以 51puer.com 为例」）：
//   51puer 12 月 direct 19,357 PV 里 16,018 条是「普通 Chrome UA」——但：
//     · 一个 PV 一个新 vid（uniq 0.99~1.00，真人 0.02~0.06）
//     · 几乎没有交互（click/ev ≈ 0，真人组几百次 click）
//     · 同一串精确 UA 一个月上千 PV，且版本号在马甲库（154/153/152/151/150/148/146/111/99…）里轮换
//     · 路径集中在 /、/shop、/article/lists.html、/browse；SR 固定 1920x1080 / 1600x1600
//   UA 名单永远追不上（它们不自报家门），但这批「一人一页、零交互」的簇在数据上分得开。
//
// 判据（按 站点 × 精确 UA 分簇；先排除 UA 已被名单认出的机器）：
//   A 新身份簇：pv>=50 且 唯一 vid 占比>=0.85 且 leave/pv<=0.05
//      · 站点埋了 heat/ev：还要求 click+ev==0（小簇有点击就放过，不能再按 5% 放行）
//      · 站点只有 depth：没有点击事件可看，改用 leave/pv<=0.05 当「零交互」代理
//   A2 大簇稀疏交互：pv>=1000 且 唯一 vid 占比>=0.85 且 交互 vid 占比<=1%
//      且 leave/pv<=0.05；只标零交互 vid，放过簇内有点击/事件的真人
//   B 单身份猛刷：pv>=150 且 唯一 vid 占比<=0.05 且 click+ev==0 且 leave/pv<=0.05 且 时间跨度<=2h
//   宁漏勿错：微信/QQ/UC 等内置浏览器与 AI App 真人流量一律排除；有人类点击或正常离开的灰组
//   （如 Chrome/148 221 PV/28 click、Chrome/111 489 PV/322 leave）直接放过。
//   命中的 vid 走既有 bot_masked（伪装流量）通道：改明细 + 删假会话 + 重算聚合。
const RENDER_DEFAULTS = {
  minPv: 50,
  minUniqueVid: 0.85,
  maxClickRate: 0.05,
  maxEvRate: 0.05,
  maxLeaveRate: 0.05,
  sparseMinPv: 1000,
  maxActiveVidRate: 0.01,
  burstMinPv: 150,
  burstMaxHours: 2,
  burstMaxUniqueVid: 0.05,
  minHitShare: 0.8,
};

const DEFAULTS = {
  minUv: 50,           
  maxUa: 15,           
  minUvPerUa: 8,       
  minTopPathShare: 0.8,
  minDesktopShare: 0.95,
  minVidRows: 1,       
                       
  minHitShare: 0.8,    
};

const SEP = '\u0000';


// 流式收集器：逐行喂 add()，不把整表行拉进内存（12 月表 130 万行，容器堆上限 ~256MB，数组版直接 OOM）
function baseCollector(O) {
  const groups = new Map();
  const vidTotal = new Map();
  let scanned = 0;

  function add(r) {
    scanned++;
    const vk = r.site_id + SEP + r.vid;
    vidTotal.set(vk, (vidTotal.get(vk) || 0) + 1);
    if (String(r.tz || '') !== '') return;

    const key = [r.site_id, r.device || '', r.lang || '', r.sr || '', r.tz || ''].join(SEP);
    let g = groups.get(key);
    if (!g) {
      g = {
        site: r.site_id, device: r.device || '', lang: r.lang || '', sr: r.sr || '', tz: r.tz || '',
        vids: new Set(), uas: new Set(), vidN: new Map(),
        paths: new Map(), n: 0, desktop: 0,
      };
      groups.set(key, g);
    }
    g.vids.add(r.vid);
    g.uas.add(r.ua || '');
    g.vidN.set(r.vid, (g.vidN.get(r.vid) || 0) + 1);
    g.paths.set(r.path, (g.paths.get(r.path) || 0) + 1);
    g.n++;
    if (r.device === 'desktop') g.desktop++;
  }

  function finish() {
    const hitGroups = [];
    const skipped = [];
    for (const g of groups.values()) {
      const uv = g.vids.size;
      const uas = g.uas.size;

      let topPathN = 0, topPathName = '';
      for (const [p, n] of g.paths) if (n > topPathN) { topPathN = n; topPathName = p; }
      const topPath = g.n ? topPathN / g.n : 0;
      const desktopShare = g.n ? g.desktop / g.n : 0;
      const uasArr = [...g.uas];
      const builtin = uasArr.some(u => BUILTIN_RE.test(u));

      const fail = [];
      if (builtin) fail.push('内含微信/QQ/UC 等内置浏览器');
      if (uv < O.minUv) fail.push(`uv ${uv}<${O.minUv}`);
      if (uas > O.maxUa) fail.push(`UA 种类 ${uas}>${O.maxUa}`);
      if (uv < uas * O.minUvPerUa) fail.push(`uv/UA ${(uv / Math.max(1, uas)).toFixed(1)}<${O.minUvPerUa}`);
      if (topPath < O.minTopPathShare) fail.push(`单页占比 ${topPath.toFixed(2)}<${O.minTopPathShare}`);
      if (desktopShare < O.minDesktopShare) fail.push(`桌面占比 ${desktopShare.toFixed(2)}<${O.minDesktopShare}`);

      const brief = {
        site: g.site, device: g.device, lang: g.lang, sr: g.sr, tz: g.tz,
        uv, uas, rows: g.n, topPath: +topPath.toFixed(3), desktopShare: +desktopShare.toFixed(3),
        topPathName, sampleUa: uasArr.slice(0, 3),
      };
      if (fail.length) skipped.push({ ...brief, why: fail.join('；') });
      else hitGroups.push({ ...brief, g });
    }

    const vids = new Set();
    let approved = 0;
    for (const hg of hitGroups) {
      for (const vid of hg.g.vids) {
        const vk = hg.site + SEP + vid;
        const total = vidTotal.get(vk) || 0;
        const inGroup = hg.g.vidN.get(vid) || 0;
        if (total < O.minVidRows) continue;
        if (inGroup / total < O.minHitShare) continue;
        vids.add(vk);
        approved++;
      }
    }

    return {
      vids,
      groups: hitGroups.map(({ g, ...rest }) => rest),
      skipped,
      stats: {
        scanned,
        groups: groups.size,
        hitGroups: hitGroups.length,
        approvedVids: approved,
        option: O,
      },
    };
  }

  return { add, finish };
}

function detect(rows, options) {
  const O = { ...DEFAULTS, ...(options || {}) };
  const acc = baseCollector(O);
  for (const r of rows) acc.add(r);
  return acc.finish();
}


// ── 渲染抓取簇判定（流式收集器 + 纯函数包装）
// rows: [{ site_id, vid, ua, event, path, ts }]，仅传非机器（且含已标 bot_masked）的行
function renderCollector(O) {
  const groups = new Map();
  const vidTotal = new Map();
  let scanned = 0;

  function add(r) {
    scanned++;
    const site = r.site_id || '';
    const ua = r.ua || '';
    const key = site + SEP + ua;
    let g = groups.get(key);
    if (!g) {
      g = {
        site, ua, pv: 0, clicks: 0, evs: 0, leaves: 0,
        vids: new Set(), vidPv: new Map(), paths: new Map(),
        activeVids: new Set(), leaveVids: new Set(),
        mn: Infinity, mx: -Infinity,
      };
      groups.set(key, g);
    }
    if (r.event === 'click') { g.clicks++; g.activeVids.add(r.vid); }
    else if (r.event === 'ev') { g.evs++; g.activeVids.add(r.vid); }
    else if (r.event === 'leave') { g.leaves++; g.leaveVids.add(r.vid); }
    else if (r.event === 'pv') {
      const vk = site + SEP + r.vid;
      vidTotal.set(vk, (vidTotal.get(vk) || 0) + 1);
      g.pv++;
      g.vids.add(r.vid);
      g.vidPv.set(r.vid, (g.vidPv.get(r.vid) || 0) + 1);
      g.paths.set(r.path, (g.paths.get(r.path) || 0) + 1);
      const ts = Number(r.ts) || 0;
      if (ts < g.mn) g.mn = ts;
      if (ts > g.mx) g.mx = ts;
    }
  }

  function finish() {
    const hitGroups = [];
    for (const g of groups.values()) {
      if (g.pv < O.minPv) continue;
      const uv = g.vids.size;
      const uniq = g.pv ? uv / g.pv : 0;
      const clickRate = g.pv ? g.clicks / g.pv : 0;
      const evRate = g.pv ? g.evs / g.pv : 0;
      const leaveRate = g.pv ? g.leaves / g.pv : 0;
      const spanH = g.mn <= g.mx ? (g.mx - g.mn) / 3600 : 0;
      const feats = String((O.siteFeatures && O.siteFeatures[g.site]) || '').split(',').map(s => s.trim());
      const instrumented = feats.includes('heat') || feats.includes('ev');
      // 有点击埋点时「零交互」必须是字面意义的 0；没有点击埋点时，leave 率是唯一可用的交互代理。
      const quiet = instrumented ? (g.clicks === 0 && g.evs === 0) : true;
      const leaveOk = leaveRate <= O.maxLeaveRate;
      const activeVidRate = uv ? g.activeVids.size / uv : 1;
      let rule = '';
      if (uniq >= O.minUniqueVid && quiet && leaveOk) rule = 'fresh-identity';
      else if (instrumented && g.pv >= O.sparseMinPv && uniq >= O.minUniqueVid &&
               activeVidRate <= O.maxActiveVidRate && leaveOk) rule = 'fresh-identity-sparse';
      else if (g.pv >= O.burstMinPv && uniq <= O.burstMaxUniqueVid && g.clicks === 0 && g.evs === 0 && leaveOk && spanH <= O.burstMaxHours) rule = 'burst';
      if (!rule) continue;

      let topPathN = 0, topPathName = '';
      for (const [p, n] of g.paths) if (n > topPathN) { topPathN = n; topPathName = p; }
      hitGroups.push({
        site: g.site, ua: g.ua, pv: g.pv, uv,
        uniq: +uniq.toFixed(3), clicks: g.clicks, evs: g.evs, leaves: g.leaves,
        clickRate: +clickRate.toFixed(3), evRate: +evRate.toFixed(3), leaveRate: +leaveRate.toFixed(3),
        instrumented, activeVids: g.activeVids.size, activeVidRate: +activeVidRate.toFixed(4),
        spanH: +spanH.toFixed(2), rule,
        topPathName, topPathShare: +(g.pv ? topPathN / g.pv : 0).toFixed(2),
        _g: g,
      });
    }

    const vids = new Set();
    let approved = 0;
    for (const hg of hitGroups) {
      for (const vid of hg._g.vids) {
        // 簇级命中后仍按身份复核：有明确交互的身份不标，宁可漏判也不误伤。
        if (hg.instrumented ? hg._g.activeVids.has(vid) : hg._g.leaveVids.has(vid)) continue;
        const vk = hg.site + SEP + vid;
        const total = vidTotal.get(vk) || 0;
        const inGroup = hg._g.vidPv.get(vid) || 0;
        if (!total) continue;
        if (inGroup / total < O.minHitShare) continue;
        vids.add(vk);
        approved++;
      }
    }

    return {
      vids,
      groups: hitGroups.map(({ _g, ...rest }) => rest),
      stats: { scanned, groups: groups.size, hitGroups: hitGroups.length, approvedVids: approved, option: O },
    };
  }

  return { add, finish };
}

function detectRender(rows, options) {
  const O = { ...RENDER_DEFAULTS, ...(options || {}) };
  const acc = renderCollector(O);
  for (const r of rows) acc.add(r);
  return acc.finish();
}

function scanRender(db, opts = {}) {
  // ★ 只排除已确认的机器分类（bot / bot_ai / bot_search / bot_fake），**保留 bot_masked**
  //   —— mark-masked 改完后这些行变成 bot_masked，下次 reagg 再跑 scan 时如果把它们排除掉，
  //   组的 pv 会缩水、判据不成立 → maskedSet 丢 vid → reagg 把已标的又冲回 direct，来回翻烧饼。
  const where = ["event IN ('pv','click','ev','leave')",
    "(src_category IS NULL OR src_category NOT IN ('bot','bot_ai','bot_search','bot_fake'))"];
  const args = [];
  if (opts.site) { where.push('site_id=?'); args.push(opts.site); }
  if (opts.since) { where.push('ts>=?'); args.push(opts.since); }
  const tables = opts.tables || require('./time').existingTables(db);
  let siteFeatures = {};
  try {
    siteFeatures = Object.fromEntries(db.prepare('SELECT id, features FROM sites').all().map(r => [r.id, r.features || '']));
  } catch (e) { /* 单测/旧库没有 sites 表时按无点击埋点处理 */ }
  const acc = renderCollector({ ...RENDER_DEFAULTS, ...(opts.options || {}), siteFeatures });
  const uaClass = new Map();   // ua -> 是否应排除（机器 / 社交 App / AI App 真人流量）
  const isExcludedUa = ua => {
    const s = String(ua || '');
    let v = uaClass.get(s);
    if (v === undefined) {
      const c = attr.classify({ ref: '', ua: s, siteDomain: '' }).category || '';
      v = BUILTIN_RE.test(s) || /^bot/.test(c) || c === 'social' || c === 'ai';
      uaClass.set(s, v);
    }
    return v;
  };
  for (const t of tables) {
    let st;
    try {
      st = db.prepare(`SELECT site_id, vid, ua, event, path, ts
        FROM "${t}" WHERE ${where.join(' AND ')}`).iterate(...args);
    } catch (e) {
      continue;
    }
    for (const r of st) {
      if (isExcludedUa(r.ua)) continue;
      acc.add(r);
    }
  }
  return acc.finish();
}

function scan(db, opts = {}) {
  // ★ 2026-12-18：只扫「非机器」行（含 bot_masked，理由同 scanRender）。
  //   线上 tz 列全空，旧 SQL 等于全表 pv 拉进 JS —— 12 月已涨到 130 万行，
  //   容器 512MB 里直接 OOM（每日定时从 12-04 起连挂 14 天没人发现）。
  //   机器行本来就归 bot*，不需要再判伪装；筛掉后只剩 6 万行量级。
  const where = ["event='pv'", "COALESCE(tz,'')=''",
    "(src_category IS NULL OR src_category NOT IN ('bot','bot_ai','bot_search','bot_fake'))"];
  const args = [];
  if (opts.site) { where.push('site_id=?'); args.push(opts.site); }
  if (opts.since) { where.push('ts>=?'); args.push(opts.since); }

  const tables = opts.tables || require('./time').existingTables(db);
  // 流式扫，不攒数组（rows.length 上 12 万级时会跟后面的渲染聚类叠加撑爆堆）
  const acc = baseCollector({ ...DEFAULTS, ...(opts.options || {}) });
  for (const t of tables) {
    let st;
    try {
      st = db.prepare(`SELECT site_id, vid, lang, sr, tz, ua, device, path
        FROM "${t}" WHERE ${where.join(' AND ')}`).iterate(...args);
    } catch (e) {
      continue;
    }
    for (const r of st) acc.add(r);
  }
  const base = acc.finish();
  const rr = scanRender(db, opts);
  const vids = new Set(base.vids);
  for (const v of rr.vids) vids.add(v);
  return {
    ...base,
    vids,
    renderGroups: rr.groups,
    renderStats: rr.stats,
    stats: {
      ...base.stats,
      approvedVids: vids.size,
      renderGroups: rr.groups.length,
      renderVids: rr.vids.size,
      renderRows: rr.stats.scanned,
    },
  };
}


function bySite(result) {
  const m = new Map();
  for (const vk of result.vids) {
    const i = vk.indexOf(SEP);
    const site = vk.slice(0, i);
    const vid = vk.slice(i + 1);
    if (!m.has(site)) m.set(site, []);
    m.get(site).push(vid);
  }
  return m;
}

module.exports = { detect, detectRender, scan, scanRender, bySite, DEFAULTS, RENDER_DEFAULTS, BUILTIN_RE, SEP };
