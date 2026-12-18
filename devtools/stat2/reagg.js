'use strict';

/*
 * 从明细表重建 agg_day（只重建明细还留着的那些天）。
 *
 * 用法：
 *   node tools/reagg.js            演练，只报会改多少
 *   node tools/reagg.js --apply    真写
 *   node tools/reagg.js --apply --site=eb92d72f
 *
 * 为什么需要它（2026-11-25）：
 *   tools/purge-bots.js 修聚合时用的是 `WHERE key=?` 扣减，而 key 传的是机器分类
 *   （bot / bot_ai），可当初累加时 PV 记在 src_category 上（direct / internal / search）。
 *   两边 key 对不上 → UPDATE 一行都没命中 → 机器的 PV 一直留在 direct 里，
 *   同时 bot 行又加了 pv_bot。结果是 PV 既没减、又多记了一份。
 *   11-24 实测：direct pv=30305 原封不动，bot 行 pv_bot=28984。
 *
 *   扣减法本身就脆（要精确知道"当初记到哪个 key"）。重建不脆：
 *   拿明细重新算一遍，算出来是什么就是什么。
 *
 * 判据：机器与否**按 UA 重新分类**，不看会话表有没有这行
 *   —— 会话表里那批机器会话已经被 purge 删掉了，靠它会全判成"人"。
 *   好处是：名单以后再加爬虫，跑一遍这个脚本历史数据就一起修正。
 */

const fs = require('fs');
const path = require('path');
const dbm = require('../../stat2/lib/db');
const T = require('../../stat2/lib/time');
const agg = require('../../stat2/lib/agg');
const attr = require('../../stat2/lib/attr');
const mask = require('../../stat2/lib/mask');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
/* ★ --no-backup（2026-12-03）：本脚本默认 VACUUM 一份全库快照（493MB）。
 *   挂进每日定时后就是一天 493MB，几天吃满盘。而重算本身是**幂等**的
 *   （同样的明细算出来的结果一样），真正需要后悔药的是 mark-masked 那种"删数据"的操作，
 *   那边已经做了行级备份。所以定时任务里用 --no-backup，手动跑保留默认。 */
const NO_BACKUP = args.includes('--no-backup');
const only = (args.find(a => a.startsWith('--site=')) || '').split('=')[1] || '';

const DB = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'stats.db');
const db = dbm.openDb(DB);
// ★ 采集服务在写库：写前等锁（否则并发一撞就是 database is locked）
try { db.exec('PRAGMA busy_timeout = 30000'); } catch (e) { }

const sites = new Map(db.prepare('SELECT id, name, domain, tz_offset FROM sites').all().map(s => [s.id, s]));
const tables = T.existingTables(db);
console.log(`明细表 ${tables.length} 张 · 站点 ${sites.size} 个 · ${APPLY ? '写入' : '演练'}${only ? ' · 只处理 ' + only : ''}`);

if (APPLY && !NO_BACKUP) {
  const dir = path.join(path.dirname(DB), 'backup-' + new Date().toISOString().slice(0, 10));
  fs.mkdirSync(dir, { recursive: true });
  const bk = path.join(dir, 'stats-before-reagg-' + Date.now() + '.db');
  db.exec(`VACUUM INTO '${bk.replace(/'/g, "''")}'`);
  console.log('备份 → ' + bk);
} else if (APPLY) {
  console.log('跳过全库备份（--no-backup；重算幂等，明细未动）');
}

// ── 1. 聚合：`day|site|dim|key` -> [pv, pv_bot]
const acc = new Map();
const touched = new Set(); // `day|site`
let rows = 0, bots = 0, fakes = 0, masked = 0;

/* ★ 伪装流量必须在重算里一并重判（2026-12-03）：
 *   本脚本**按 UA 重新分类**，不看库里已存的 src_category —— 这是它能在爬虫名单
 *   更新后自动修正历史数据的原因。但同一个道理也意味着：如果 mark-masked.js
 *   写进去的 bot_masked 在这里不重算一遍，下一次跑 reagg 就会把它冲回 direct，
 *   那批刷量又回到真人榜里。所以判定逻辑只留一份（lib/mask.js），这里也调它。 */
const maskedScan = mask.scan(db, { site: only || '', tables });
const maskedSet = maskedScan.vids;
if (maskedSet.size) {
  console.log(`伪装流量判定：${maskedSet.size} 个 vid 命中（指纹簇 ${maskedScan.groups.length} 组`
    + ` / 渲染抓取 ${maskedScan.renderGroups.length} 组 ${maskedScan.renderStats.approvedVids} vid，都会算作 bot_masked）`);
}

const SEP = mask.SEP;

for (const t of tables) {
  // ★ 流式读（2026-12-18）：原来 .all() 把整表 130 万行 × 21 列拉进 JS，
  //   512MB 容器里直接 OOM（和 mark-masked 的 scan 同一个坑）。
  const sql = only
    ? `SELECT ts, vid, site_id, path, host, device, os, browser, sr, lang,
        geo_country, geo_region, geo_city, geo_isp, utm_source, utm_medium, utm_campaign,
        src_category, src_name, ua, ref
      FROM "${t}" WHERE event='pv' AND site_id=?`
    : `SELECT ts, vid, site_id, path, host, device, os, browser, sr, lang,
        geo_country, geo_region, geo_city, geo_isp, utm_source, utm_medium, utm_campaign,
        src_category, src_name, ua, ref
      FROM "${t}" WHERE event='pv'`;
  let st;
  try {
    st = only ? db.prepare(sql).iterate(only) : db.prepare(sql).iterate();
  } catch (e) {
    console.log(`  ${t}: 跳过（${e.message}）`);
    continue;
  }
  let n = 0;
  for (const v of st) {
    const site = sites.get(v.site_id);
    if (!site) continue;
    n++;
    rows++;
    let c;
    // ★ 已标 bot_masked 的行即使本轮新判据没再命中，也保持 bot_masked（2026-12-18）：
    //   reagg 按 UA 重分类是为「名单更新后自动修历史」，但 bot_masked 是判据落库的结果、
    //   不是 UA 决定的；不保留的话，判据一调整（如排除机器行）就会把以前标的静默洗回 direct。
    //   真要撤销必须显式走 mark-masked.js --unmark（有据可查）。
    if (maskedSet.has(v.site_id + SEP + v.vid) || v.src_category === 'bot_masked') {
      c = { category: 'bot_masked', name: 'masked', term: '' };
      masked++;
    } else {
      c = attr.classify({ ref: v.ref, ua: v.ua, siteDomain: site.domain, utmSource: v.utm_source, utmMedium: v.utm_medium });
    }
    const isBot = /^bot/.test(c.category);
    const botFake = c.category === 'bot_fake';
    if (isBot) bots++;
    if (botFake) fakes++;

    const day = T.localDay(v.ts, site.tz_offset | 0);
    touched.add(`${day}|${v.site_id}`);
    for (const [dim, key] of agg.dimValues({ ...v, isBot, botFake })) {
      const k = `${day}|${v.site_id}|${dim}|${key}`;
      let e = acc.get(k);
      if (!e) { e = [0, 0]; acc.set(k, e); }
      if (isBot) e[1]++; else e[0]++;
    }
  }
  console.log(`  ${t}: ${n} 行`);
}

console.log(`\n明细 ${rows} 行（机器 ${bots}，其中伪造 ${fakes} / 伪装 ${masked}）→ ${acc.size} 个聚合键 · ${touched.size} 个 (日,站)`);

// ── 2. 先删掉这些 (日,站) 的非 all 行，再按重算结果写入
if (APPLY) {
  const ins = db.prepare(`INSERT INTO agg_day (day, site_id, dim, key, pv, pv_bot, uv)
    VALUES (?,?,?,?,?,?,0)
    ON CONFLICT(day, site_id, dim, key) DO UPDATE SET pv=excluded.pv, pv_bot=excluded.pv_bot`);
  const del = db.prepare(`DELETE FROM agg_day WHERE day=? AND site_id=? AND dim<>'all'`);

  db.exec('BEGIN');
  try {
    for (const k of touched) {
      const [day, site] = k.split('|');
      del.run(day, site);
    }
    for (const [k, [pv, bot]] of acc) {
      const [day, site, dim, ...rest] = k.split('|');
      ins.run(day, site, dim, rest.join('|'), pv, bot);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    console.error('写入失败，已回滚:', e.message);
    process.exit(1);
  }

  // ── 3. all 行（UV 只能从会话算，重建不了明细的部分保持原值）
  const tzOf = id => (sites.get(id).tz_offset | 0);
  let n = 0;
  for (const k of touched) {
    const [day, site] = k.split('|');
    agg.refreshDayTotal(db, site, day, tzOf(site), true);
    n++;
  }
  console.log(`all 行重算 ${n} 个`);
}

// ── 4. 核对：category 维度的 PV 合计（演练用重算结果，写入后用库里实际值）
const before = db.prepare(`SELECT COALESCE(SUM(pv),0) pv, COALESCE(SUM(pv_bot),0) bot
  FROM agg_day WHERE dim='category'`).get();
let pv2 = 0, bot2 = 0;
for (const [k, [pv, bot]] of acc) {
  if (!k.includes('|category|')) continue;
  pv2 += pv; bot2 += bot;
}
if (APPLY) {
  const a = db.prepare(`SELECT COALESCE(SUM(pv),0) pv, COALESCE(SUM(pv_bot),0) bot
    FROM agg_day WHERE dim='category'`).get();
  console.log(`\n写入后：PV ${a.pv} · 爬虫 PV ${a.bot}（之前 ${before.pv} / ${before.bot}）`);
} else {
  console.log(`\n重算结果：PV ${pv2} · 爬虫 PV ${bot2}（库中现值 ${before.pv} / ${before.bot}）`);
  console.log('加 --apply 执行');
}
