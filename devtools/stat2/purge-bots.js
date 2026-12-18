'use strict';
/**
 * 把历史上漏判的机器流量摘出去（爬虫 / AI / 自动化浏览器）
 *
 *   node tools/purge-bots.js               演练：只报告会动多少
 *   node tools/purge-bots.js --apply       执行（先备份）
 *   node tools/purge-bots.js --site=xxx    只处理一个站点
 *
 * 背景（2026-11-25 老吕）：
 *   「liulanqi.com 几万人访问，不大可能，AI 访问没有隔离出去。」
 *   查下来 11-24 一天 30118 会话，其中 57136 条 PV 的 UA 是 HeadlessChrome/156，
 *   单 IP 203.175.14.x 就占 28853 次，凌晨 3–6 点集中跑 —— 全是机器。
 *   当时的名单没有 "Headless"，所以一条都没被识别，全算成了真人。
 *
 * 这个脚本做三件事，顺序不能换：
 *   ① 从明细表认出哪些 session 是机器（UA 命中 lib/sources.json 的名单）
 *   ② 把这些 session 的 pv 从 agg_day / agg_hour 的 pv 挪到 pv_bot
 *   ③ 删掉这些 session 行（明细保留，蜘蛛下钻还要用）
 *
 * 为什么必须挪聚合再删会话：报表的 UV / 会话数读 sessions，PV 读 agg_day。
 * 只删会话不改聚合，PV 还是虚高；只改聚合不删会话，UV 还是虚高。
 */
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const S = require('../../stat2/lib/sources.json');
const T = require('../../stat2/lib/time');

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const ONLY = (argv.find(a => a.startsWith('--site=')) || '').slice(7);
const DB = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'stats.db');

const db = new DatabaseSync(DB);
db.exec('PRAGMA busy_timeout=30000');

/** 把所有名单摊平成 [关键字, 类别, 名字]，按 类别优先级 排好 */
function rules() {
  const out = [];
  for (const b of S.aiBots) for (const ua of b.ua) out.push({ kw: ua, cat: 'bot_ai', name: b.name });
  for (const b of S.searchBots || []) for (const ua of b.ua) out.push({ kw: ua, cat: 'bot_search', name: b.name });
  for (const b of S.otherBots) for (const ua of b.ua) out.push({ kw: ua, cat: 'bot', name: b.name });
  // 长的关键字优先匹配（"HeadlessChrome" 应该赢过 "Headless"）
  return out.sort((a, b) => b.kw.length - a.kw.length);
}

const RULES = rules();

function hit(ua) {
  const s = String(ua || '');
  if (!s) return null;
  for (const r of RULES) if (s.includes(r.kw)) return r;
  return null;
}

/** 明细分表 */
function visitTables() {
  return db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'visits_%'").all().map(r => r.name);
}

const tables = visitTables();
if (!tables.length) {
  console.error('没有明细表（visits_YYYYMM），这个站的采集还没开始？');
  process.exit(1);
}
console.log('明细表:', tables.join(', '));

// ── ① 找出机器会话 ──
const sessBot = new Map();     // session_id -> { site, name, cat, ua }
const byName = new Map();      // name -> count
let scanned = 0;

for (const t of tables) {
  const rows = db.prepare(`SELECT site_id, session_id, ua, event FROM "${t}" WHERE ua IS NOT NULL AND ua <> ''`).all();
  for (const r of rows) {
    scanned++;
    if (ONLY && r.site_id !== ONLY) continue;
    if (!r.session_id) continue;
    const h = hit(r.ua);
    if (!h) continue;
    if (!sessBot.has(r.session_id)) {
      sessBot.set(r.session_id, { site: r.site_id, name: h.name, cat: h.cat, ua: String(r.ua).slice(0, 90) });
      byName.set(h.name, (byName.get(h.name) || 0) + 1);
    }
  }
}

console.log(`\n扫过明细 ${scanned} 条，认出机器会话 ${sessBot.size} 个`);
if (byName.size) {
  console.log('按来源：');
  for (const [n, c] of [...byName.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
    console.log(`  ${String(n).padEnd(22)} ${c}`);
  }
}

if (!sessBot.size) {
  console.log('\n没有需要处理的会话。');
  process.exit(0);
}

// ── ② 这些会话在 sessions 里的实际行数（有些 session_id 可能没有对应会话）──
const ids = [...sessBot.keys()];
const existing = [];
for (let i = 0; i < ids.length; i += 500) {
  const chunk = ids.slice(i, i + 500);
  const q = `SELECT id, site_id, vid, start_ts, pv FROM sessions WHERE id IN (${chunk.map(() => '?').join(',')})`;
  existing.push(...db.prepare(q).all(...chunk));
}
console.log(`其中在 sessions 表里的：${existing.length} 个（其余是爬虫的 pv 本来就没建会话）`);

// 按站点统计影响
const perSite = new Map();
for (const s of existing) {
  const o = perSite.get(s.site_id) || { n: 0, pv: 0 };
  o.n++; o.pv += s.pv || 0;
  perSite.set(s.site_id, o);
}
console.log('\n影响面：');
for (const [sid, o] of [...perSite.entries()].sort((a, b) => b[1].n - a[1].n)) {
  const site = db.prepare('SELECT name FROM sites WHERE id=?').get(sid);
  console.log(`  ${(site && site.name) || sid}  ${o.n} 个会话 · ${o.pv} 次 PV`);
}

if (!APPLY) {
  console.log('\n演练结束。执行加 --apply（会先 VACUUM INTO 备份）');
  process.exit(0);
}

// ── 备份 ──
const bkDir = path.join(path.dirname(DB), 'backup-' + new Date().toISOString().slice(0, 10));
fs.mkdirSync(bkDir, { recursive: true });
const bk = path.join(bkDir, 'stats-before-purge-' + Date.now() + '.db');
db.exec(`VACUUM INTO '${bk.replace(/'/g, "''")}'`);
console.log('\n备份 → ' + bk);

// ── ② 修聚合：把 bot 的 pv 从 pv 挪到 pv_bot ──
/* 按维度重算。用明细表的真实数据，不做"整体扣减"那种估算 ——
   估算法在多个维度上会算出不一致的数（首页 PV 和来源合计对不上）。 */
const DIMS = ['category', 'src', 'path', 'host', 'device', 'os', 'browser', 'sr', 'lang', 'country', 'region', 'city', 'isp', 'utm', 'bot'];

console.log('\n重算聚合…');
let movedPv = 0, movedHour = 0;

const sites = [...new Set([...sessBot.values()].map(v => v.site))];
for (const siteId of sites) {
  const site = db.prepare('SELECT * FROM sites WHERE id=?').get(siteId);
  if (!site) continue;
  const tz = site.tz_offset | 0;

  // 该站所有机器会话的 id
  const mine = new Set([...sessBot.entries()].filter(([, v]) => v.site === siteId).map(([k]) => k));
  if (!mine.size) continue;

  const dayAgg = new Map();     // `${day}|${dim}|${key}` -> n
  const hourAgg = new Map();    // `${hour}` -> n

  for (const t of tables) {
    const rows = db.prepare(`SELECT ts, session_id, event, path, host, device, os, browser, sr, lang,
        geo_country, geo_region, geo_city, geo_isp, utm_source, utm_medium, utm_campaign, src_category, src_name
      FROM "${t}" WHERE site_id=? AND event='pv' AND session_id IS NOT NULL`).all(siteId);
    for (const r of rows) {
      if (!mine.has(r.session_id)) continue;
      const b = sessBot.get(r.session_id);
      const day = T.localDay(r.ts, tz);
      const hour = T.localHour(r.ts, tz);
      hourAgg.set(hour, (hourAgg.get(hour) || 0) + 1);

      const push = (dim, key) => {
        if (!key) return;
        const k = `${day}|${dim}|${key}`;
        dayAgg.set(k, (dayAgg.get(k) || 0) + 1);
      };
      push('category', b.cat === 'bot_ai' ? 'bot_ai' : b.cat === 'bot_search' ? 'bot_search' : 'bot');
      push('path', r.path);
      push('host', r.host);
      push('device', 'bot');
      push('bot', b.name);
      // 其余维度对机器流量没意义，跳过（它们的 pv 会略高，但这些图看的是"真人偏好"）
    }
  }

  const upDay = db.prepare(`UPDATE agg_day SET pv=MAX(0,pv-?), pv_bot=pv_bot+?
    WHERE day=? AND site_id=? AND dim=? AND key=?`);
  db.exec('BEGIN');
  try {
    for (const [k, n] of dayAgg) {
      const [day, dim, key] = k.split('|');
      upDay.run(n, n, day, siteId, dim, key);
      movedPv += n;
    }
    const upHour = db.prepare('UPDATE agg_hour SET pv=MAX(0,pv-?), pv_bot=pv_bot+? WHERE hour=? AND site_id=?');
    for (const [hour, n] of hourAgg) {
      upHour.run(n, n, hour, siteId);
      movedHour += n;
    }
    db.exec('COMMIT');
    console.log(`  ${site.name}: 聚合挪动 ${[...dayAgg.values()].reduce((a, b) => a + b, 0)} 个 PV · ${hourAgg.size} 个小时桶`);
  } catch (e) {
    db.exec('ROLLBACK');
    console.error(`  ${site.name}: 失败 ${e.message}`);
  }
}

// ── ③ 删掉机器会话（明细保留）──
let del = 0;
db.exec('BEGIN');
try {
  for (let i = 0; i < existing.length; i += 500) {
    const chunk = existing.slice(i, i + 500).map(s => s.id);
    del += db.prepare(`DELETE FROM sessions WHERE id IN (${chunk.map(() => '?').join(',')})`).run(...chunk).changes;
  }
  db.exec('COMMIT');
} catch (e) {
  db.exec('ROLLBACK');
  console.error('删会话失败: ' + e.message);
  process.exit(1);
}

console.log(`\n完成：聚合挪动 ${movedPv} PV / ${movedHour} 个时段 · 删除 ${del} 个机器会话`);
console.log('明细表未动（蜘蛛下钻还要用）。');
