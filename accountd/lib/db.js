'use strict';

const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const S = require('./sqlite-seam');

const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'account.db');

function openDb(file) {
  const f = file || DB_FILE;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const db = new DatabaseSync(f);
  S.tuneWrite(db, { busyTimeout: 5000 });
  S.wrapPrepare(db, { max: Number(process.env.ACCOUNTD_STMT_MAX) || 600 });
  migrate(db);
  if (db.__stmtCache) db.__stmtCache.clear();
  return db;
}

function openReadonly(file) {
  const f = file || DB_FILE;
  const db = new DatabaseSync(f, { readOnly: true });
  S.tuneRead(db, { busyTimeout: 3000, cacheSize: -4096, mmapMb: 0 });
  S.wrapPrepare(db, { max: Number(process.env.ACCOUNTD_STMT_MAX) || 600 });
  return db;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,

  -- 登录名：老站叫 username，唯一。允许中文（老站有个用户就叫「庄主」）
  username      TEXT NOT NULL,
  -- 邮箱：老站必填且唯一。这里允许留空（新注册可以只给用户名），
  -- 但要唯一 —— 用下面的部分索引实现（空串不占唯一性）
  email         TEXT NOT NULL DEFAULT '',

  pw_hash       TEXT NOT NULL,
  -- scrypt = 本服务自产；bcrypt = 老站 $2y$ 迁移过来的，登录一次后自动升级
  pw_algo       TEXT NOT NULL DEFAULT 'scrypt',

  nickname      TEXT NOT NULL DEFAULT '',
  bio           TEXT NOT NULL DEFAULT '',
  avatar        TEXT NOT NULL DEFAULT '',
  website       TEXT NOT NULL DEFAULT '',
  social        TEXT NOT NULL DEFAULT '',   -- JSON 字符串

  -- admin = 平台超管（唯一能进 /admin 的角色）；user = 普通用户
  role          TEXT NOT NULL DEFAULT 'user',
  status        TEXT NOT NULL DEFAULT 'active',   -- active | disabled

  -- 审核：老站用户迁移进来默认 approved=1（不能因为升级把老用户卡在门外）
  approved      INTEGER NOT NULL DEFAULT 1,
  approved_at   INTEGER NOT NULL DEFAULT 0,
  audit_note    TEXT NOT NULL DEFAULT '',

  -- 等级：free | vip。VIP 才能开录屏这类"体积大、增长快"的功能
  tier          TEXT NOT NULL DEFAULT 'free',

  -- ★ P0-12（2026-12-11）：这个账号的密码是"系统生成的一次性密码"，
  --   用过一次就得换。开源站最常见的翻车就是 admin/admin 一直没人改，
  --   而"提醒用户改密码"根本不管用 —— 必须在进后台这一步拦住。
  must_change_pw INTEGER NOT NULL DEFAULT 0,

  -- 注册时填的申请信息（老吕要人工审核，得看见"要统计哪个站、为什么用"）
  site_name     TEXT NOT NULL DEFAULT '',
  site_url      TEXT NOT NULL DEFAULT '',
  apply_reason  TEXT NOT NULL DEFAULT '',

  created_at    INTEGER NOT NULL DEFAULT 0,
  updated_at    INTEGER NOT NULL DEFAULT 0,
  last_login_at INTEGER NOT NULL DEFAULT 0,
  last_login_ip TEXT NOT NULL DEFAULT '',

  legacy_id     INTEGER NOT NULL DEFAULT 0,   -- 老站 ye_users.id，仅对账用
  legacy_src    TEXT NOT NULL DEFAULT ''      -- 'laolv' = 从老站迁来的
);

-- 登录名唯一（大小写不敏感：老站 MySQL 是 utf8mb4_unicode_ci，也是不敏感的）
CREATE UNIQUE INDEX IF NOT EXISTS uk_users_name ON users(lower(username));
-- 邮箱唯一，但空串不参与（多个用户都可以不填邮箱）
CREATE UNIQUE INDEX IF NOT EXISTS uk_users_mail ON users(lower(email)) WHERE email <> '';

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL DEFAULT 0,
  last_seen  INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL DEFAULT 0,
  ua         TEXT NOT NULL DEFAULT '',
  ip_hash    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_ses_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_ses_exp ON sessions(expires_at);

-- 审计：谁在什么时候改了谁。账号系统出问题只有这个能还原过程
CREATE TABLE IF NOT EXISTS audit (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  at        INTEGER NOT NULL DEFAULT 0,
  actor_id  INTEGER NOT NULL DEFAULT 0,
  actor     TEXT NOT NULL DEFAULT '',
  action    TEXT NOT NULL,
  target_id INTEGER NOT NULL DEFAULT 0,
  note      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit(at DESC);

-- 跨域一次性票据（2026-11-28）
-- 为什么需要：浏览器**不允许** .laolv.org 的 cookie 发给 xuecha.org，
--   这是安全机制，配置改不了。所以"一套用户系统"只能靠票据中转：
--   laolv.org 凭自己的 session 签一张票 → 浏览器带着票跳到 xuecha.org →
--   xuecha.org 服务端拿票（+ 服务端密钥）换一个新 session，种在自己域下。
--
-- ★ 四条硬约束，缺一条就是安全洞：
--   ① 一次性（used_at 用 UPDATE ... WHERE used_at=0 原子标记，靠 changes 判定）
--   ② 60 秒过期（created_at 比对）
--   ③ 绑定目标站（to_origin）—— A 站签的票只能在 A 站兑
--   ④ 兑换要 CHANNEL_ADMIN_KEY —— 即使票泄漏，浏览器也换不到 token
CREATE TABLE IF NOT EXISTS sso_codes (
  code       TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_origin  TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0,
  used_at    INTEGER NOT NULL DEFAULT 0,   -- 0 = 未使用
  used_from  TEXT NOT NULL DEFAULT ''      -- 兑换它的站（留痕，排查用）
);
CREATE INDEX IF NOT EXISTS idx_sso_created ON sso_codes(created_at);

-- 站点归属：一个账号能管多个站。这张表让"统计"和"博客"共用同一个账号
CREATE TABLE IF NOT EXISTS sites (
  id         TEXT PRIMARY KEY,           -- 8 位 hex，与统计系统一致
  owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL DEFAULT '',
  domain     TEXT NOT NULL DEFAULT '',
  kind       TEXT NOT NULL DEFAULT 'stat',   -- stat | blog
  created_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sites_owner ON sites(owner_id);
CREATE UNIQUE INDEX IF NOT EXISTS uk_sites_domain ON sites(lower(domain)) WHERE domain <> '';

-- 设备凭证：L2/L3 操作要求"这台设备被授权过"。三种 kind 共用一张表，
-- 只存公钥（webauthn）或公钥指纹（mtls），任何情况下不存私钥、不存可用的密钥明文。
CREATE TABLE IF NOT EXISTS devices (
  id           TEXT PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label        TEXT NOT NULL DEFAULT '',
  kind         TEXT NOT NULL DEFAULT 'webauthn',
  cred_id      TEXT NOT NULL DEFAULT '',
  pub_key      TEXT NOT NULL DEFAULT '',
  sign_count   INTEGER NOT NULL DEFAULT 0,
  fingerprint  TEXT NOT NULL DEFAULT '',
  secret_hash  TEXT NOT NULL DEFAULT '',
  level        INTEGER NOT NULL DEFAULT 2,
  created_at   INTEGER NOT NULL DEFAULT 0,
  last_used_at INTEGER NOT NULL DEFAULT 0,
  last_ip      TEXT NOT NULL DEFAULT '',
  revoked_at   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_dev_user ON devices(user_id, revoked_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_dev_cred ON devices(cred_id) WHERE cred_id <> '';

-- 挑战：一次性。purpose 绑定具体操作，防止"为 A 申请的被拿去过 B"
CREATE TABLE IF NOT EXISTS device_challenges (
  id         TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL,
  purpose    TEXT NOT NULL,
  data       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0,
  used_at    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_chal_user ON device_challenges(user_id, used_at);
`;

function migrate(db) {
  db.exec(SCHEMA);

  
  const cols = db.prepare('SELECT name FROM pragma_table_info(?)').all('users').map(c => c.name);
  if (!cols.includes('must_change_pw')) {
    db.exec('ALTER TABLE users ADD COLUMN must_change_pw INTEGER NOT NULL DEFAULT 0');
  }

  const ver = db.prepare('PRAGMA user_version').get().user_version | 0;
  if (ver < 1) {
    db.exec('PRAGMA user_version = 1');
  }

  const admins = db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").get().c;
  if (!admins && db.prepare('SELECT COUNT(*) c FROM users').get().c > 0) {
    const first = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get();
    if (first) db.prepare("UPDATE users SET role='admin' WHERE id=?").run(first.id);
  }
}

module.exports = { openDb, openReadonly, DB_FILE };
