'use strict';

/*
 * AI / 搜索来路体检：node tools/ai-audit.js [站点 id 或域名] [选项]
 *
 * 为什么要有它（2026-12-03）：
 *   老吕问「AI 统计有问题，都没多少 AI 数据」。查了一圈，代码没错 ——
 *   采集端 referrer 正常、判定规则正常。真正的原因是**物理上看不见**：
 *   AI 站点的出链默认 `rel="noreferrer"`，浏览器不发 Referer，
 *   于是这些访问只能落进 direct，与「书签 / 地址栏 / App 内打开」混在一起。
 *   这个脚本把「能确证多少 / 看不清多少 / 上游被谁挡了」三件事分开量化，
 *   免得下次又把「看不出来」当成「统计坏了」。
 *
 * 它只陈述事实，不做推断：
 *   · 明确命中 = 有 utm_source / referrer / UA 证据
 *   · 看不清 = direct 且落深页（这里**包含** AI，但不能算成 AI）
 *
 * 用法：
 *   node tools/ai-audit.js                      # 全部站点，最近 30 天
 *   node tools/ai-audit.js liulanqi.com         # 单站（也可写站点 id）
 *   node tools/ai-audit.js eb92d72f --days 7
 *   node tools/ai-audit.js --db /app/data/stats.db
 */

const path = require('path');
const fs = require('fs');

const args = process.argv.slice(2);
const val = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const DB = val('db', path.join(__dirname, '..', 'data', 'stats.db'));
const DAYS = Math.max(1, Math.min(400, parseInt(val('days', '30'), 10) || 30));
const WANT = args.find(a => !a.startsWith('--') && a !== val('db') && a !== val('days')) || '';

if (!fs.existsSync(DB)) {
  console.error('找不到库：' + DB);
  process.exit(1);
}

const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(DB, { readOnly: true });

const now = Math.floor(Date.now() / 1000);
const since = now - DAYS * 86400;

/* 月份分表：visits_YYYYMM。只取与时间窗重叠的那些表。 */
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'visits\\_2%' ESCAPE '\\'")
  .all().map(r => r.name).filter(t => {
    const m = /^visits_(\d{4})(\d{2})$/.exec(t);
    if (!m) return false;
    const start = Math.floor(Date.UTC(+m[1], +m[2] - 1, 1) / 1000);
    return start + 32 * 86400 >= since;
  }).sort();

if (!tables.length) { console.error('没有可用的明细表（visits_YYYYMM）'); process.exit(1); }

/* 站点：支持 id / 域名，两种写法都能用（老吕习惯直接写域名） */
const sites = db.prepare('SELECT id, domain, name FROM sites ORDER BY id').all();
let pick = sites;
if (WANT) {
  const w = WANT.toLowerCase();
  pick = sites.filter(s => s.id === WANT || String(s.domain).toLowerCase().includes(w) || String(s.name).toLowerCase().includes(w));
  if (!pick.length) { console.error('没有匹配的站点：' + WANT); process.exit(1); }
}

const pct = (a, b) => b ? (a / b * 100).toFixed(1) + '%' : '-';
const pad = (s, n) => String(s === null || s === undefined ? '' : s).padEnd(n);

console.log(`\nAI / 搜索来路体检 · 最近 ${DAYS} 天 · 表 ${tables.join(', ')}`);
console.log('库 ' + DB + '\n');

for (const site of pick) {
  /* ★ 全部用 SQL 聚合，不把明细拉进内存（2026-12-03 踩）：
     原来写 `rows.push(...db.prepare(...).all())`，单站 7 天就有 30 万行，
     展开参数直接把调用栈撑爆（RangeError），又被外层 try 静默吞掉 ——
     结果 51puer 明明有 30 万条数据，工具却打印「该时间窗内没有数据」。
     **异常被吞 + 数据量大 = 静默错误**，这种比报错更难发现。 */
  /* ★ 口径必须统一（2026-12-03 自己踩）：只有 event='pv' 才算一次访问，
     click/ev/leave 是同一页的附加上报。原来总 PV 加了 event 条件、direct 没加，
     于是出现「direct 104.8%」这种自相矛盾的数字 —— 看的人当场就不信了。 */
  const PV = "(event='pv' OR event IS NULL)";
  const q1 = (sql, ...p) => {
    let n = 0;
    for (const t of tables) {
      try { n += (db.prepare(sql.replace('{T}', t)).get(site.id, since, ...p) || {}).n || 0; } catch (e) {}
    }
    return n;
  };

  const total = q1('SELECT count(*) n FROM {T} WHERE site_id=? AND ts>=? AND (event=\'pv\' OR event IS NULL)');
  if (!total) { console.log(`── ${site.domain}（${site.id}）：该时间窗内没有数据\n`); continue; }

  // ① 分类构成
  const byCat = {};
  for (const t of tables) {
    try {
      for (const r of db.prepare(`SELECT src_category c, count(*) n FROM ${t} WHERE site_id=? AND ts>=? AND (event='pv' OR event IS NULL) GROUP BY src_category`).all(site.id, since)) {
        byCat[r.c] = (byCat[r.c] || 0) + r.n;
      }
    } catch (e) {}
  }

  // ② AI 明细
  const aiHits = {};
  for (const t of tables) {
    try {
      for (const r of db.prepare(`SELECT src_category c, src_name nm, count(*) n FROM ${t}
        WHERE site_id=? AND ts>=? AND ${PV} AND src_category IN ('ai','bot_ai') GROUP BY src_category, src_name`).all(site.id, since)) {
        const k = (r.c === 'bot_ai' ? '爬虫 ' : '') + (r.nm || '?');
        aiHits[k] = (aiHits[k] || 0) + r.n;
      }
    } catch (e) {}
  }

  // ③ direct 与深页
  const dirTotal = q1(`SELECT count(*) n FROM {T} WHERE site_id=? AND ts>=? AND ${PV} AND src_category='direct'`);
  const dirDeep = q1(`SELECT count(*) n FROM {T} WHERE site_id=? AND ts>=? AND ${PV} AND src_category='direct' AND path NOT IN ('/','') AND path IS NOT NULL`);

  // ④ 搜索明细
  const seName = {};
  for (const t of tables) {
    try {
      for (const r of db.prepare(`SELECT src_name nm, count(*) n FROM ${t}
        WHERE site_id=? AND ts>=? AND ${PV} AND src_category='search' GROUP BY src_name`).all(site.id, since)) {
        seName[r.nm || '?'] = (seName[r.nm || '?'] || 0) + r.n;
      }
    } catch (e) {}
  }

  // ⑤ direct 深页 TOP
  const topDeep = {};
  for (const t of tables) {
    try {
      for (const r of db.prepare(`SELECT path p, count(*) n FROM ${t}
        WHERE site_id=? AND ts>=? AND ${PV} AND src_category='direct' AND path NOT IN ('/','') AND path IS NOT NULL
        GROUP BY path ORDER BY n DESC LIMIT 8`).all(site.id, since)) {
        topDeep[r.p] = (topDeep[r.p] || 0) + r.n;
      }
    } catch (e) {}
  }

  /* ★ 演示数据识别：人类来源里既不带来路也没有 utm 的比例过高 → 不可信。
     bot* 不参与（蜘蛛本来就没有 referrer）。 */
  const HUMAN = "('ai','search','social','referral','campaign','internal','spam')";
  const humanN = q1(`SELECT count(*) n FROM {T} WHERE site_id=? AND ts>=? AND ${PV} AND src_category IN ${HUMAN}`);
  const noEv = q1(`SELECT count(*) n FROM {T} WHERE site_id=? AND ts>=? AND ${PV} AND src_category IN ${HUMAN}
    AND (ref IS NULL OR ref='') AND (utm_source IS NULL OR utm_source='')`);
  const suspect = humanN > 50 && noEv / humanN > 0.5;

  const pct = (a, b) => b ? (a / b * 100).toFixed(1) + '%' : '-';
  console.log(`── ${site.name || ''}（${site.domain} / ${site.id}）  共 ${total} PV`);
  if (suspect) {
    console.log(`   ⚠ 这批数据不可信：${humanN} 条人类来源记录里 ${noEv} 条既无 referrer 也无 utm` +
      `（${(noEv / humanN * 100).toFixed(0)}%）。seed.js 演示数据的特征，比例别拿去下结论。`);
  }

  const cats = ['direct', 'search', 'ai', 'social', 'referral', 'campaign', 'internal', 'spam',
    'bot', 'bot_search', 'bot_ai', 'bot_fake', 'bot_masked'];
  console.log('   构成: ' + cats.filter(c => byCat[c]).map(c => `${c} ${byCat[c]}(${pct(byCat[c], total)})`).join(' · '));

  const aiTotal = Object.values(aiHits).reduce((a, b) => a + b, 0);
  console.log(`   明确 AI：${aiTotal} PV / ${pct(aiTotal, total)}` +
    (aiTotal ? '  ← ' + Object.entries(aiHits).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join('、') : '  ← 一条可确证的证据都没有'));

  console.log(`   direct：${dirTotal} PV / ${pct(dirTotal, total)}  其中落深页 ${dirDeep}（${pct(dirDeep, total)}）← AI/App/书签 都混在这里，无法区分`);

  const seTotal = Object.values(seName).reduce((a, b) => a + b, 0);
  console.log(`   搜索：${seTotal} PV / ${pct(seTotal, total)}` +
    (seTotal ? '  ← ' + Object.entries(seName).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k} ${n}`).join('、') : ''));

  /* 蜘蛛告警要把「真蜘蛛」和「伪造」分开看：
     伪造占大头时，说明有人在刷量，此时任何 PV 曲线都不可信；
     真蜘蛛占大头时，只是收录活跃，人类数据仍然可用（用 sessions 表看）。 */
  const fakeS = byCat.bot_fake || 0;
  const realBot = (byCat.bot || 0) + (byCat.bot_search || 0) + (byCat.bot_ai || 0);
  if (fakeS > 0) {
    console.log(`   ⚠ 伪造蜘蛛 ${fakeS}（${pct(fakeS, total)}）：UA 冒充引擎名 + 高频散点，已单独归类，不计入任何人类口径`);
  }
  const maskedS = byCat.bot_masked || 0;
  if (maskedS > 0) {
    console.log(`   ⚠ 伪装流量 ${maskedS}（${pct(maskedS, total)}）：不报 UA 的渲染抓取 / AI 拉取（Chrome/154 那类「一页一身份、零交互」），已从 direct 与 sessions 里剔除`);
  }
  if (realBot / total > 0.5) {
    console.log(`   ⚠ 真蜘蛛占比 ${pct(realBot, total)}：收录很活跃，看人类口径请用 sessions 表`);
  }

  const top = Object.entries(topDeep).sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (top.length) console.log('   direct 深页 TOP5: ' + top.map(([p, n]) => `${p} ${n}`).join(' · '));

  console.log('');
}

console.log('说明：AI 出链默认 noreferrer，浏览器不带 Referer，所以大部分 AI 来客只能落进 direct。');
console.log('      本工具不把 direct 算成 AI —— 只有 utm_source / referrer / UA 有证据的才进「明确 AI」。');
console.log('      想知道 AI 最多可能是多少，看 direct 深页那一行的上限。\n');
