'use strict';

const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const T = require('./time');
const S = require('./sqlite-seam');

const VISIT_COLS = [
  'ts', 'vid', 'session_id', 'site_id', 'event',
  'path', 'title', 'url', 'host', 'dur',
  'ref', 'src_category', 'src_name', 'src_term',
  'ua', 'device', 'os', 'browser',
  'lang', 'tz', 'sr', 'scroll_max',
  'ip_hash', 'ip_prefix', 'ip',
  'geo_country', 'geo_region', 'geo_city', 'geo_isp',
  'utm_source', 'utm_medium', 'utm_campaign',
  'ev', 'x', 'y', 'pw', 'ph',
  'idm',   
];
const INT_COLS = new Set(['ts', 'dur', 'scroll_max', 'x', 'y', 'pw', 'ph']);

function visitDDL(table) {
  const cols = VISIT_COLS.map(c => `${c} ${INT_COLS.has(c) ? 'INTEGER' : 'TEXT'}`).join(', ');
  return `CREATE TABLE IF NOT EXISTS ${table} (
    id INTEGER PRIMARY KEY AUTOINCREMENT, ${cols}
  )`;
}

const MAIN_DDL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  pw_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  nickname TEXT NOT NULL DEFAULT '',        -- 昵称（界面显示，可空时退回邮箱前缀）
  role TEXT NOT NULL DEFAULT 'user',        -- user | admin（admin=平台超管，能管所有人）
  status TEXT NOT NULL DEFAULT 'active',    -- active | disabled（禁用后不能登录）
  avatar TEXT NOT NULL DEFAULT '',          -- 头像标识（暂时只用首字母色块，留字段）
  last_login_at INTEGER NOT NULL DEFAULT 0,
  last_login_ip TEXT NOT NULL DEFAULT '',
  login_count INTEGER NOT NULL DEFAULT 0,
  pw_changed_at INTEGER NOT NULL DEFAULT 0, -- 改密后要把旧登录会话全部作废
  -- 审核：注册不等于能用。0=待审核（能登录、能看引导页，但不能建站采集）
  approved INTEGER NOT NULL DEFAULT 0,
  approved_at INTEGER NOT NULL DEFAULT 0,
  approved_by INTEGER NOT NULL DEFAULT 0,
  audit_note TEXT NOT NULL DEFAULT '',      -- 审核备注 / 拒绝原因，给用户看
  -- 等级：free | vip。VIP 才允许开启屏幕录制（录屏是唯一"体积大、增长快"的采集项）
  tier TEXT NOT NULL DEFAULT 'free',
  -- 申请信息（注册时填）：审核要看"哪个站、为什么用"，否则只能凭账号名放行
  apply_site_name TEXT NOT NULL DEFAULT '',
  apply_site_url TEXT NOT NULL DEFAULT '',
  apply_reason TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  domain TEXT NOT NULL UNIQUE,
  base_url TEXT NOT NULL DEFAULT '',        -- 完整站点地址(含协议端口)，空=按 domain 推 https
  tz_offset INTEGER NOT NULL DEFAULT 480,   -- 分钟, 东八区=480
  retention_days INTEGER NOT NULL DEFAULT 90,
  store_ip INTEGER NOT NULL DEFAULT 0,      -- 0=只存 ip_hash + ip_prefix
  -- 采集功能位：默认只开「阅读深度」。
  -- 录屏(rec) 默认**不开** —— 它是唯一体积大、增长快的采集项，
  -- 默认打开等于给用户埋存储炸弹。要录由用户在后台主动开启。
  features TEXT NOT NULL DEFAULT 'depth',
  record_rate INTEGER NOT NULL DEFAULT 0,   -- 录屏采样率 %，0 = 不录（默认）
  enabled INTEGER NOT NULL DEFAULT 1,       -- 0=停采（/collect 直接丢弃，立即生效）
  -- VIP 站点：唯一允许开启屏幕录制的站点。
  -- 建站时按所有者等级继承，超管改等级时同步；判定只认这一个字段，避免两处标准打架。
  vip INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS members (
  site_id TEXT NOT NULL, user_id INTEGER NOT NULL, role TEXT NOT NULL DEFAULT 'viewer',
  created_at INTEGER NOT NULL, PRIMARY KEY (site_id, user_id)
);

CREATE TABLE IF NOT EXISTS share_tokens (
  token TEXT PRIMARY KEY, site_id TEXT NOT NULL, name TEXT,
  exp INTEGER, created_at INTEGER NOT NULL
);

-- 登录会话（注意：与统计会话 sessions 区分，不叫 sessions）
CREATE TABLE IF NOT EXISTS auth_sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, email TEXT, exp INTEGER NOT NULL,
  -- 登录时间：用户中心的「登录记录」要显示"什么时候登录的"，
  -- 之前只有 exp（过期时间），靠 exp-30天 反推是取巧且不准（TTL 改过就全错）
  created_at INTEGER NOT NULL DEFAULT 0,
  ip TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT ''
);

-- 统计会话：UV/新老/停留/跳出/深度的唯一来源（与会话数同量级，远小于明细）
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  vid TEXT NOT NULL,
  start_ts INTEGER NOT NULL,
  end_ts INTEGER NOT NULL,
  pv INTEGER NOT NULL DEFAULT 0,
  dur INTEGER NOT NULL DEFAULT 0,
  entry_path TEXT, exit_path TEXT,
  -- 会话入口域名（2026-12-10 老吕）：老吕要求「分 www 和不带 www，要区分开」。
  -- ★ 为什么必须存在会话上：明细表 visits_* 有 host，但「访问明细」查的是
  --   sessions（会话一条一行），会话里没有 host ⇒ 页面上根本看不到域名，
  --   www.houyue.com 与 houyue.com 的访问混在一张表里分不出来。
  -- ★ 存**入口**那一条的 host，不是"会话里出现过的所有域名"：实测 12 月
  --   76 万条明细里跨域名会话只有 1 个，为一例把结构复杂化不值得。
  host TEXT NOT NULL DEFAULT '',
  scroll_avg INTEGER,
  src_category TEXT, src_name TEXT, src_term TEXT,   -- 首触归因，整会话不变
  device TEXT, os TEXT, browser TEXT, lang TEXT, tz TEXT,
  geo_country TEXT, geo_region TEXT, geo_city TEXT, geo_isp TEXT,
  -- 会话首包 IP：以前「访问明细」要靠 session_id 回明细表跨月 UNION 查 IP，
  -- 实测 90 天窗口 1 秒（优化器会挑 event 索引扫全站 pv）。会话一条只有几十字节，
  -- 直接存下来，明细表怎么过期都不影响这里。
  ip TEXT NOT NULL DEFAULT '', ip_prefix TEXT NOT NULL DEFAULT '',
  -- 会话首包 IP 的加盐哈希：明文 IP 默认不存（store_ip=0），
  -- 但"有多少个 IP 在看"这个数字还得算得出来，而且跨站统计只能靠会话表
  -- （明细 90 天会 DROP，会话留 365 天）。
  ip_hash TEXT NOT NULL DEFAULT '',
  is_new INTEGER NOT NULL DEFAULT 1,
  bounce INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ses_site_start ON sessions(site_id, start_ts);
CREATE INDEX IF NOT EXISTS idx_ses_vid ON sessions(site_id, vid, end_ts);
CREATE INDEX IF NOT EXISTS idx_ses_src ON sessions(site_id, src_category, start_ts);
CREATE INDEX IF NOT EXISTS idx_ses_entry ON sessions(site_id, entry_path);
-- 「实时在线」按 end_ts 倒序取最近 5 分钟：没有这个索引会全站扫描 + 临时排序（实测 217ms）
CREATE INDEX IF NOT EXISTS idx_ses_end ON sessions(site_id, end_ts);
-- 平台概况要跨所有站点算总 UV/IP（点击量、访客数、IP 数）。
-- 上面几个索引都以 site_id 打头，跨站查询用不上，只能全表扫 sessions；
-- 加上这条按时间的索引，超管首页才能在数据量涨上来之后还是一眼就出来。
CREATE INDEX IF NOT EXISTS idx_ses_start ON sessions(start_ts);
-- 覆盖索引：KPI/趋势的会话汇总与 UV 去重都是「按站扫一段时间窗」，
-- 走它就不必回主表取列（实测聚合 120→47ms、UV 145→64ms）。
-- 列顺序按查询条件排：site_id、start_ts 是过滤，其余是 SELECT 用到的列。
CREATE INDEX IF NOT EXISTS idx_ses_cover ON sessions(site_id, start_ts, vid, pv, is_new, bounce, dur, end_ts);

-- 日聚合（永久）：dim 取 category|src|path|host|device|os|browser|sr|lang|country|region|city|isp|utm|bot
CREATE TABLE IF NOT EXISTS agg_day (
  day TEXT NOT NULL, site_id TEXT NOT NULL, dim TEXT NOT NULL, key TEXT NOT NULL,
  pv INTEGER NOT NULL DEFAULT 0, pv_bot INTEGER NOT NULL DEFAULT 0,
  uv INTEGER NOT NULL DEFAULT 0,
  sessions INTEGER NOT NULL DEFAULT 0, new_sessions INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, site_id, dim, key)
);
-- 报表固定按「站点 + 维度 + 日期区间」查。主键是 (day, site_id, dim, key)，
-- day 在最左且是范围条件 → 用不上主键，只能扫全表再临时分组。
-- 站点一多这张表会到千万行，必须给它一条能直接定位的索引。
CREATE INDEX IF NOT EXISTS idx_aggd_site_dim_day ON agg_day(site_id, dim, day);

CREATE TABLE IF NOT EXISTS agg_hour (
  hour TEXT NOT NULL, site_id TEXT NOT NULL,
  pv INTEGER NOT NULL DEFAULT 0, pv_bot INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (hour, site_id)
);
-- 分时报表按「站点 + 小时区间」查，主键 hour 在最左是范围 → 用不上，补一条
CREATE INDEX IF NOT EXISTS idx_aggh_site_hour ON agg_hour(site_id, hour);

CREATE TABLE IF NOT EXISTS events (
  site_id TEXT NOT NULL, ev TEXT NOT NULL, path TEXT NOT NULL, day TEXT NOT NULL,
  n INTEGER NOT NULL DEFAULT 0, uv INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (site_id, ev, path, day)
);
-- 事件面板固定按「站点 + 日期区间」汇总，主键第四列是 day → 用不上，补一条
CREATE INDEX IF NOT EXISTS idx_ev_site_day ON events(site_id, day);

CREATE TABLE IF NOT EXISTS recordings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id TEXT NOT NULL, session_id TEXT, ts INTEGER NOT NULL,
  path TEXT, ua TEXT, data BLOB
);
CREATE INDEX IF NOT EXISTS idx_rec_site ON recordings(site_id, ts);

-- 审计日志：超管做的每一次"改变别人/别人站点"的操作都留一条
-- 为什么必须有：统计管理能停用账号、降 VIP、删站点、重置密码。
-- 出了事（"我账号怎么被停用了""这个站谁删的"）必须能回答"谁在什么时候干的"。
-- 只记"动作 + 对象 + 结果 + 来源 IP"，**不记被改的具体值**（密码、备注内容不落库），
-- 日志本身不该成为新的泄露点。
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  actor_id INTEGER NOT NULL,            -- 操作人 user id
  actor_email TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,                 -- user.approve / user.tier / site.delete / settings.save …
  target TEXT NOT NULL DEFAULT '',      -- users:3 / sites:aaaa0001 / ''
  detail TEXT NOT NULL DEFAULT '',      -- 一句人话（不含敏感值）
  ip TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(ts DESC);

-- 平台设置：超管在后台能改的运行参数（注册开关、站点配额、公告…）
-- 用 k/v 而不是加列：这些参数会零散增减，加列要写迁移，k/v 直接读写。
CREATE TABLE IF NOT EXISTS platform_settings (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS ip_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  site_id TEXT NOT NULL, cidr TEXT NOT NULL, note TEXT, created_at INTEGER NOT NULL
);

-- 下载统计插件（lib/downloads.js）：按小时存 Cloudflare 边缘日志里的安装包下载
-- 主键保证同一天重复同步是「覆盖」而不是累加（断点续传 206 与 200 分开存）
CREATE TABLE IF NOT EXISTS plugin_downloads_hourly (
  site_id TEXT NOT NULL,
  day TEXT NOT NULL,
  hour TEXT NOT NULL,
  host TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  product TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '',
  file TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (site_id, hour, host, path, status)
);
CREATE INDEX IF NOT EXISTS idx_pdl_day ON plugin_downloads_hourly(site_id, day);
CREATE TABLE IF NOT EXISTS plugin_downloads_config (
  site_id TEXT PRIMARY KEY,
  config TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS plugin_downloads_sync (
  site_id TEXT PRIMARY KEY,
  last_run_at INTEGER NOT NULL DEFAULT 0,
  last_ok_at INTEGER NOT NULL DEFAULT 0,
  last_day TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  rows INTEGER NOT NULL DEFAULT 0,
  backfill_ok INTEGER NOT NULL DEFAULT 0
);
`;

function openDb(file, opt) {
  const readOnly = !!(opt && opt.readOnly);
  if (!readOnly && file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = readOnly ? new DatabaseSync(file, { readOnly: true }) : new DatabaseSync(file);
  if (readOnly) {
    S.tuneRead(db, { cacheSize: -4096, mmapMb: 0 });
  } else {
    S.tuneWrite(db, { foreignKeys: false });
  }
  db.exec('PRAGMA foreign_keys = OFF');
  try { db.exec('PRAGMA trusted_schema = OFF'); } catch (e) {  }
  S.wrapPrepare(db, { max: Number(process.env.STAT_STMT_MAX) || 600 });
  if (readOnly) return db;
  db.exec(MAIN_DDL);
  migrateColumns(db, 'sites', [
    ['base_url', "TEXT NOT NULL DEFAULT ''"],
    ['vip', 'INTEGER NOT NULL DEFAULT 1'],
  ]);
  migrateColumns(db, 'users', [
    ['nickname', "TEXT NOT NULL DEFAULT ''"],
    ['role', "TEXT NOT NULL DEFAULT 'user'"],
    ['status', "TEXT NOT NULL DEFAULT 'active'"],
    ['avatar', "TEXT NOT NULL DEFAULT ''"],
    ['last_login_at', 'INTEGER NOT NULL DEFAULT 0'],
    ['last_login_ip', "TEXT NOT NULL DEFAULT ''"],
    ['login_count', 'INTEGER NOT NULL DEFAULT 0'],
    ['pw_changed_at', 'INTEGER NOT NULL DEFAULT 0'],
    ['approved', 'INTEGER NOT NULL DEFAULT 0'],
    ['approved_at', 'INTEGER NOT NULL DEFAULT 0'],
    ['approved_by', 'INTEGER NOT NULL DEFAULT 0'],
    ['audit_note', "TEXT NOT NULL DEFAULT ''"],
    ['tier', "TEXT NOT NULL DEFAULT 'free'"],
    ['apply_site_name', "TEXT NOT NULL DEFAULT ''"],
    ['apply_site_url', "TEXT NOT NULL DEFAULT ''"],
    ['apply_reason', "TEXT NOT NULL DEFAULT ''"],
  ]);
  try {
    const ver = db.prepare('PRAGMA user_version').get().user_version | 0;
    if (ver < 2) {
      const now = Math.floor(Date.now() / 1000);
      db.prepare(`UPDATE users SET approved=1, approved_at=?, audit_note='升级前已有账号，自动通过'`)
        .run(now);
      db.prepare(`UPDATE users SET tier='vip' WHERE role='admin'`).run();
      db.prepare(`UPDATE sites SET vip=1 WHERE id IN (
        SELECT m.site_id FROM members m JOIN users u ON u.id=m.user_id
        WHERE u.role='admin' OR u.tier='vip')`).run();
      db.exec('PRAGMA user_version = 2');
    }
  } catch (e) {  }
  migrateColumns(db, 'members', [
    ['invited_by', 'INTEGER NOT NULL DEFAULT 0'],
  ]);
  migrateColumns(db, 'sessions', [
    ['ip', "TEXT NOT NULL DEFAULT ''"],
    ['ip_prefix', "TEXT NOT NULL DEFAULT ''"],
    ['ip_hash', "TEXT NOT NULL DEFAULT ''"],
    
    ['host', "TEXT NOT NULL DEFAULT ''"],
  ]);
  try {
    const ver = db.prepare('PRAGMA user_version').get().user_version | 0;
    if (ver < 3) {
      db.exec('DROP TABLE IF EXISTS temp._iph');
      db.exec('CREATE TEMP TABLE _iph (sid TEXT PRIMARY KEY, h TEXT)');
      for (const t of T.existingTables(db)) {
        db.exec(`INSERT OR REPLACE INTO _iph
          SELECT session_id, MAX(ip_hash) FROM ${t} WHERE ip_hash<>'' AND session_id<>'' GROUP BY session_id`);
      }
      db.exec(`UPDATE sessions SET ip_hash=(SELECT h FROM _iph WHERE sid=sessions.id)
        WHERE ip_hash='' AND id IN (SELECT sid FROM _iph)`);
      db.exec('DROP TABLE _iph');
      db.exec('PRAGMA user_version = 3');
    }
  } catch (e) {  }
  try {
    const mv = require('./migrate-sources').run(db);
    if (!mv.skipped && mv.moves && mv.moves.length) {
      console.log(`来路分类修正: ${mv.moves.length} 个来源，会话 ${mv.sChanged} 行，聚合 ${mv.aggChanged} 个键`);
    }
  } catch (e) { console.error('来路分类修正失败（不影响采集）:', e.message); }
  try {
    const ver = db.prepare('PRAGMA user_version').get().user_version | 0;
    if (ver < 4) db.exec('PRAGMA user_version = 4');
  } catch (e) {  }
  

  migrateColumns(db, 'agg_day', [
    ['uv', 'INTEGER NOT NULL DEFAULT 0'],
    ['sessions', 'INTEGER NOT NULL DEFAULT 0'],
    ['new_sessions', 'INTEGER NOT NULL DEFAULT 0'],
  ]);
  migrateColumns(db, 'auth_sessions', [
    ['created_at', 'INTEGER NOT NULL DEFAULT 0'],
    ['ip', "TEXT NOT NULL DEFAULT ''"],
    ['ua', "TEXT NOT NULL DEFAULT ''"],
  ]);
  if (db.__stmtCache) db.__stmtCache.clear();
  return db;
}

function migrateColumns(db, table, cols) {
  try {
    const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
    for (const [name, ddl] of cols) {
      if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`);
    }
  } catch (e) {  }
}

const EXTRA_INDEXES = [
  ['srch', '(site_id, event, src_category, ts)'],
  ['ipeq', '(site_id, ip, ts)'],
];

function ensureMonth(db, ym) {
  const t = T.tableName(ym);
  db.exec(visitDDL(t));
  try {
    const have = new Set(db.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name));
    for (const c of VISIT_COLS) {
      if (!have.has(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${INT_COLS.has(c) ? 'INTEGER' : 'TEXT'}`);
    }
  } catch (e) {  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_site_ts ON ${t}(site_id, ts)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_ses ON ${t}(site_id, session_id, ts)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_path ON ${t}(site_id, path, ts)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_ev ON ${t}(site_id, event, ts)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_vid ON ${t}(vid, ts)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_ip ON ${t}(site_id, event, ip_hash)`);
  for (const [name, cols] of EXTRA_INDEXES) {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_${name} ON ${t}${cols}`);
  }
  return t;
}

function ensureAllIndexes(db, log) {
  let built = 0;
  for (const t of T.existingTables(db)) {
    for (const [name, cols] of EXTRA_INDEXES) {
      const idx = `idx_${t}_${name}`;
      const has = db.prepare(`SELECT 1 FROM sqlite_master WHERE type='index' AND name=?`).get(idx);
      if (has) continue;
      const t0 = Date.now();
      db.exec(`CREATE INDEX IF NOT EXISTS ${idx} ON ${t}${cols}`);
      built++;
      if (log) log(`补索引 ${idx} (${Date.now() - t0} ms)`);
    }
  }
  return built;
}

const insCache = new Map();
function insertVisit(db, v, tzOffMin = 480) {
  const ym = T.localYm(v.ts, tzOffMin);
  let stmt = insCache.get(ym);
  if (!stmt) {
    const t = ensureMonth(db, ym);
    stmt = db.prepare(`INSERT INTO ${t} (${VISIT_COLS.join(',')})
      VALUES (${VISIT_COLS.map(() => '?').join(',')})`);
    insCache.set(ym, stmt);
  }
  stmt.run(...VISIT_COLS.map(c => (v[c] === undefined ? null : v[c])));
}

function pruneVisits(db, keepDays, nowSec) {
  const cutoff = nowSec - keepDays * T.DAY;
  let dropped = 0;
  for (const name of T.existingTables(db)) {
    const ym = name.slice(7);
    const mEnd = T.monthEndUtc(ym, 0); 
    if (mEnd <= cutoff) { db.exec(`DROP TABLE ${name}`); insCache.delete(ym); dropped++; }
  }
  return dropped;
}

function clearStmtCache() { insCache.clear(); }

module.exports = {
  VISIT_COLS, INT_COLS, visitDDL,
  openDb, ensureMonth, ensureAllIndexes, insertVisit, pruneVisits, clearStmtCache,
};
