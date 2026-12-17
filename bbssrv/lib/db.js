'use strict';

const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');

const DB_FILE = process.env.BBS_DB || path.join(__dirname, '..', 'data', 'bbs.db');
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA busy_timeout = 3000');
db.exec('PRAGMA foreign_keys = ON');
// P0：每连接 PRAGMA（写连接统一）。synchronous=NORMAL 在 WAL 下安全且省 fsync；
// temp_store=MEMORY 让排序/临时表不进磁盘；cache_size=-16000 给约 16MB 页缓存。
db.exec('PRAGMA synchronous = NORMAL');
db.exec('PRAGMA temp_store = MEMORY');
db.exec('PRAGMA cache_size = -16000');

// P0：prepared statement 缓存（原先是每次请求重新编译同一句 SQL）。
// 直接给主连接包一层 prepare：server.js 与各 lib 的 db.prepare(...) 零改动就会命中。
// 有界 LRU（默认 600 条），命中后挪到队尾；动态拼接（IN (?,?,…)）的 SQL 多了也不会无限涨。
const STMT_MAX = Math.max(50, Number(process.env.BBS_STMT_MAX) || 600);
const _stmts = new Map();
const _prepare = db.prepare.bind(db);
db.prepare = function (sql) {
  const k = String(sql);
  const hit = _stmts.get(k);
  if (hit) { _stmts.delete(k); _stmts.set(k, hit); return hit; }
  const st = _prepare(sql);
  if (_stmts.size >= STMT_MAX) _stmts.delete(_stmts.keys().next().value);
  _stmts.set(k, st);
  return st;
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS categories (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  descr       TEXT NOT NULL DEFAULT '',
  icon        TEXT NOT NULL DEFAULT '',
  sort        INTEGER NOT NULL DEFAULT 0,
  closed      INTEGER NOT NULL DEFAULT 0,
  topic_count INTEGER NOT NULL DEFAULT 0,
  post_count  INTEGER NOT NULL DEFAULT 0,
  last_at     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS topics (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  cat_id      INTEGER NOT NULL REFERENCES categories(id),
  user_id     INTEGER NOT NULL DEFAULT 0,
  user_name   TEXT NOT NULL DEFAULT '',
  title       TEXT NOT NULL,
  pinned      INTEGER NOT NULL DEFAULT 0,
  digest      INTEGER NOT NULL DEFAULT 0,
  locked      INTEGER NOT NULL DEFAULT 0,
  solved      INTEGER NOT NULL DEFAULT 0,
  views       INTEGER NOT NULL DEFAULT 0,
  replies     INTEGER NOT NULL DEFAULT 0,
  likes       INTEGER NOT NULL DEFAULT 0,
  last_at     INTEGER NOT NULL DEFAULT 0,
  last_user   TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT 0,
  deleted_at  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_topics_cat ON topics(cat_id, pinned DESC, last_at DESC);
CREATE INDEX IF NOT EXISTS idx_topics_last ON topics(last_at DESC);

CREATE TABLE IF NOT EXISTS posts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  topic_id    INTEGER NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  user_id     INTEGER NOT NULL DEFAULT 0,
  user_name   TEXT NOT NULL DEFAULT '',
  floor       INTEGER NOT NULL,
  body        TEXT NOT NULL,
  body_html   TEXT NOT NULL DEFAULT '',
  quote_id    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL DEFAULT 0,
  deleted_at  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_posts_topic ON posts(topic_id, floor);

CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS topic_tags (
  topic_id INTEGER NOT NULL, tag_id INTEGER NOT NULL,
  PRIMARY KEY (topic_id, tag_id)
);

CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS notifications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_name   TEXT NOT NULL,              -- 收件人
  actor_name  TEXT NOT NULL,              -- 触发者
  kind        TEXT NOT NULL,              -- reply | mention
  topic_id    INTEGER NOT NULL DEFAULT 0,
  post_id     INTEGER NOT NULL DEFAULT 0, -- 触发的那一层
  floor       INTEGER NOT NULL DEFAULT 0,
  excerpt     TEXT NOT NULL DEFAULT '',
  read_at     INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_name COLLATE NOCASE, read_at, id DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_notif ON notifications(user_name COLLATE NOCASE, kind, post_id);

CREATE TABLE IF NOT EXISTS favorites (
  user_name  TEXT NOT NULL COLLATE NOCASE,
  topic_id   INTEGER NOT NULL,
  created_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_name, topic_id)
);
CREATE INDEX IF NOT EXISTS idx_fav_topic ON favorites(topic_id);

CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  target_kind TEXT NOT NULL DEFAULT 'post',   -- topic | post
  target_id   INTEGER NOT NULL DEFAULT 0,
  topic_id    INTEGER NOT NULL DEFAULT 0,     -- 便于直接跳到主题（楼层举报也有）
  reporter    TEXT NOT NULL COLLATE NOCASE,
  reason      TEXT NOT NULL DEFAULT 'other',  -- ad | spam | abuse | other
  note        TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'pending',-- pending | wip | resolved | rejected
  action      TEXT NOT NULL DEFAULT '',       -- delete | lock | ignore（处理动作留痕）
  by_name     TEXT NOT NULL DEFAULT '',
  handled_at  INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_report ON reports(reporter COLLATE NOCASE, target_kind, target_id);
CREATE INDEX IF NOT EXISTS idx_report_status ON reports(status, id DESC);

CREATE TABLE IF NOT EXISTS bans (
  user_name  TEXT PRIMARY KEY COLLATE NOCASE,
  reason     TEXT NOT NULL DEFAULT '',
  until      INTEGER NOT NULL DEFAULT 0,
  by_name    TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0
);
`;

db.exec(SCHEMA);

function version() { return db.prepare('PRAGMA user_version').get().user_version; }
function setVersion(v) { db.exec('PRAGMA user_version = ' + (Number(v) | 0)); }
function hasCol(table, col) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col);
}

let VER = version();
if (VER < 1) {
  db.exec('BEGIN IMMEDIATE');
  try {
    if (version() < 1) { seed(); setVersion(1); }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch (e2) {  }
    throw e;
  }
  VER = version();
}
if (VER < 2) { migrateV2(); VER = 2; setVersion(VER); }
if (VER < 3) { migrateV3(); VER = 3; setVersion(VER); }
if (VER < 4) { migrateV4(); VER = 4; setVersion(VER); }
if (VER < 5) { migrateV5(); VER = 5; setVersion(VER); }
if (VER < 6) { migrateV6(); VER = 6; setVersion(VER); }
if (VER < 7) { migrateV7(); VER = 7; setVersion(VER); }
if (VER < 8) { migrateV8(); VER = 8; setVersion(VER); }
if (VER < 9) { migrateV9(); VER = 9; setVersion(VER); }
if (VER < 10) { migrateV10(); VER = 10; setVersion(VER); }


function migrateV9() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS likes (
      user_name  TEXT NOT NULL COLLATE NOCASE,
      post_id    INTEGER NOT NULL,
      topic_id   INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_name, post_id)
    );
    CREATE INDEX IF NOT EXISTS idx_likes_post ON likes(post_id);
    CREATE INDEX IF NOT EXISTS idx_likes_topic ON likes(topic_id);


    CREATE TABLE IF NOT EXISTS mod_log (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      actor       TEXT NOT NULL COLLATE NOCASE DEFAULT '',
      action      TEXT NOT NULL DEFAULT '',
      target_kind TEXT NOT NULL DEFAULT 'topic',
      target_id   INTEGER NOT NULL DEFAULT 0,
      topic_id    INTEGER NOT NULL DEFAULT 0,
      note        TEXT NOT NULL DEFAULT '',
      created_at  INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_modlog_time ON mod_log(id DESC);
    CREATE INDEX IF NOT EXISTS idx_modlog_topic ON mod_log(topic_id);

    CREATE TABLE IF NOT EXISTS mail_queue (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      to_name     TEXT NOT NULL,
      to_email    TEXT NOT NULL DEFAULT '',
      subject     TEXT NOT NULL DEFAULT '',
      body        TEXT NOT NULL DEFAULT '',
      kind        TEXT NOT NULL DEFAULT 'reply',
      topic_id    INTEGER NOT NULL DEFAULT 0,
      post_id     INTEGER NOT NULL DEFAULT 0,
      tries       INTEGER NOT NULL DEFAULT 0,
      last_err    TEXT NOT NULL DEFAULT '',
      sent_at     INTEGER NOT NULL DEFAULT 0,
      created_at  INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_mail_pending ON mail_queue(sent_at, id);
  `);

  
  if (!hasCol('topics', 'solved_post_id')) {
    db.exec('ALTER TABLE topics ADD COLUMN solved_post_id INTEGER NOT NULL DEFAULT 0');
  }

  
  db.exec(`
    CREATE TABLE IF NOT EXISTS notify_pref (
      user_name  TEXT PRIMARY KEY COLLATE NOCASE,
      mail_reply INTEGER NOT NULL DEFAULT 1,
      mail_mention INTEGER NOT NULL DEFAULT 1,
      mail_pm    INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL DEFAULT 0
    );
  `);

  
  db.exec(`UPDATE topics SET likes=0 WHERE likes<>0`);
}


function migrateV10() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_flags (
      user_name TEXT NOT NULL,
      flag      TEXT NOT NULL,
      at        INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_name, flag)
    );
  `);
}


function migrateV7() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS messages (
      id           INTEGER PRIMARY KEY AUTOINCREMENT,
      from_name    TEXT NOT NULL COLLATE NOCASE,
      to_name      TEXT NOT NULL COLLATE NOCASE,
      body         TEXT NOT NULL,
      read_at      INTEGER NOT NULL DEFAULT 0,
      from_deleted INTEGER NOT NULL DEFAULT 0,
      to_deleted   INTEGER NOT NULL DEFAULT 0,
      created_at   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_msg_from ON messages(from_name COLLATE NOCASE, id DESC);
    CREATE INDEX IF NOT EXISTS idx_msg_to ON messages(to_name COLLATE NOCASE, read_at, id DESC);
  `);
}

function migrateV8() {
  if (!hasCol('posts', 'is_demo')) {
    db.exec('ALTER TABLE posts ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasCol('topics', 'is_demo')) {
    db.exec('ALTER TABLE topics ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_posts_demo ON posts(is_demo)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_topics_demo ON topics(is_demo)');
}

function migrateV6() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS topic_views (
      user_name TEXT NOT NULL COLLATE NOCASE,
      topic_id  INTEGER NOT NULL,
      at        INTEGER NOT NULL,
      PRIMARY KEY (user_name, topic_id)
    );
    CREATE INDEX IF NOT EXISTS idx_tv_user ON topic_views(user_name COLLATE NOCASE, at DESC);
  `);
}

function migrateV5() {
  const ORDER = ['gust', 'gustwriter', 'laolvblog', 'laolvforum', 'stat', 'chat'];
  const up = db.prepare('UPDATE categories SET sort=? WHERE slug=?');
  ORDER.forEach((slug, i) => up.run(i + 1, slug));
  const known = ORDER.map(s => `'${s}'`).join(',');
  db.prepare(`UPDATE categories SET sort=sort+100 WHERE slug NOT IN (${known})`).run();
}

function migrateV4() {
  const now = Math.floor(Date.now() / 1000);
  const DAY = 86400;

  const CATS = [
    ['gust', 'Gust 疾风 · 浏览器', '自研内核（Gust Core），运行时按需加载，安装包不到 3 MB', '🌐', 1],
    ['gustwriter', 'GustWriter 简记 · 写作', '本地优先的 Markdown 写作工具：双栏预览、回收站、多格式导出', '✍️', 2],
    ['laolvblog', 'laolvblog 博客系统', '服务端渲染、零依赖、SQLite 单文件，一条命令跑起来的博客', '📄', 3],
    ['laolvforum', 'laolvforum 论坛系统', '小社区够用的论坛：版块、审核、举报、通知，不用管服务器', '🧩', 4],
    ['stat', '网站统计', '自建网站统计：实时在线、AI 来路归因、点击热区；不写 Cookie', '📊', 5],
  ];
  const insCat = db.prepare('INSERT OR IGNORE INTO categories (slug,name,descr,icon,sort,topic_count,post_count,last_at) VALUES (?,?,?,?,?,0,0,0)');
  for (const c of CATS) insCat.run(...c);

  const old = db.prepare("SELECT id FROM categories WHERE slug='program'").get();
  if (old) {
    const hasStat = db.prepare("SELECT id FROM categories WHERE slug='stat'").get();
    if (hasStat) {
      db.prepare('UPDATE topics SET cat_id=? WHERE cat_id=?').run(hasStat.id, old.id);
      db.prepare('DELETE FROM categories WHERE id=?').run(old.id);
    } else {
      db.prepare("UPDATE categories SET slug='stat', name=?, descr=?, icon=?, sort=? WHERE id=?")
        .run('网站统计', '自建网站统计：实时在线、AI 来路归因、点击热区；不写 Cookie', '📊', 5, old.id);
    }
  }

  const MOVE = [
    [/^统计 v2 上线了/, 'stat'],
    [/^博客从 PHP 换到 Node/, 'laolvblog'],
    [/^node:sqlite 并发写/, 'laolvforum'],
    [/^你们都拿什么机器跑统计/, 'stat'],
  ];
  for (const [re, slug] of MOVE) {
    const c = db.prepare('SELECT id FROM categories WHERE slug=?').get(slug);
    if (!c) continue;
    for (const t of db.prepare('SELECT id, title FROM topics').all()) {
      if (re.test(t.title)) db.prepare('UPDATE topics SET cat_id=? WHERE id=?').run(c.id, t.id);
    }
  }

  const DATES = [
    [/^论坛开张/, 21],
    [/^统计 v2 上线了/, 15],
    [/^博客从 PHP 换到 Node/, 14],
    [/^node:sqlite 并发写/, 12],
    [/^你们都拿什么机器跑统计/, 10],
    [/^今天把老站关了/, 9.5],
    [/^零依赖到底值不值/, 9],
  ];
  const getT = db.prepare('SELECT id, title, created_at FROM topics').all();
  for (const t of getT) {
    const hit = DATES.find(([re]) => re.test(t.title));
    if (!hit) continue;
    if (t.created_at <= now - 7 * DAY) continue;          
    const want = Math.round(now - hit[1] * DAY);
    const delta = want - t.created_at;
    if (!delta) continue;
    db.prepare('UPDATE topics SET created_at=created_at+?, last_at=last_at+? WHERE id=?').run(delta, delta, t.id);
    db.prepare('UPDATE posts SET created_at=created_at+? WHERE topic_id=?').run(delta, t.id);
    const last = db.prepare('SELECT MAX(created_at) m FROM posts WHERE topic_id=? AND deleted_at=0').get(t.id);
    if (last && last.m) db.prepare('UPDATE topics SET last_at=? WHERE id=?').run(last.m, t.id);
  }

  db.exec(`UPDATE categories SET
      topic_count = (SELECT COUNT(*) FROM topics WHERE cat_id = categories.id AND deleted_at = 0),
      post_count  = (SELECT COUNT(*) FROM posts p JOIN topics t ON t.id=p.topic_id WHERE t.cat_id=categories.id AND p.deleted_at=0),
      last_at     = COALESCE((SELECT MAX(last_at) FROM topics WHERE cat_id=categories.id AND deleted_at=0),0)`);
}

function migrateV2() {
  if (!hasCol('topics', 'approved')) {
    db.exec('ALTER TABLE topics ADD COLUMN approved INTEGER NOT NULL DEFAULT 1');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_topics_user ON topics(user_name COLLATE NOCASE, created_at DESC)');
  db.exec("INSERT OR IGNORE INTO settings (k,v) VALUES ('review_first','3')");
}

function migrateV3() {
  if (!hasCol('topics', 'excerpt')) {
    db.exec("ALTER TABLE topics ADD COLUMN excerpt TEXT NOT NULL DEFAULT ''");
  }
  const rows = db.prepare(`SELECT t.id, p.body FROM topics t
    JOIN posts p ON p.topic_id=t.id AND p.floor=1 WHERE t.excerpt=''`).all();
  const up = db.prepare('UPDATE topics SET excerpt=? WHERE id=?');
  for (const r of rows) up.run(stripMd(r.body), r.id);
}

function stripMd(s) {
  return String(s || '')
    .replace(/```[\s\S]*?```/g, ' ')          
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')     
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')   
    .replace(/^\s{0,3}[>#\-*+]\s+/gm, '')      
    .replace(/^\s*\|.*\|\s*$/gm, ' ')          
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110);
}

function seed() {
  const now = Math.floor(Date.now() / 1000);
  const H = 3600;
  const insCat = db.prepare('INSERT INTO categories (slug,name,descr,icon,sort,topic_count,post_count,last_at) VALUES (?,?,?,?,?,0,0,0)');
  insCat.run('gust', 'Gust 疾风 · 浏览器', '自研内核（Gust Core），运行时按需加载，安装包不到 3 MB', '🌐', 1);
  insCat.run('gustwriter', 'GustWriter 简记 · 写作', '本地优先的 Markdown 写作工具：双栏预览、回收站、多格式导出', '✍️', 2);
  insCat.run('laolvblog', 'laolvblog 博客系统', '服务端渲染、零依赖、SQLite 单文件，一条命令跑起来的博客', '📄', 3);
  insCat.run('laolvforum', 'laolvforum 论坛系统', '小社区够用的论坛：版块、审核、举报、通知，不用管服务器', '🧩', 4);
  insCat.run('stat', '网站统计', '自建网站统计：实时在线、AI 来路归因、点击热区；不写 Cookie', '📊', 5);
  insCat.run('chat', '灌水与站务', '随便聊；公告、版务、意见建议也放这里', '💬', 6);

  const cat = slug => db.prepare('SELECT id FROM categories WHERE slug=?').get(slug).id;
  const insTopic = db.prepare(`INSERT INTO topics (cat_id,user_id,user_name,title,pinned,digest,locked,views,replies,likes,last_at,last_user,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insPost = db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,body_html,created_at) VALUES (?,?,?,?,?,?,?)');

  const T = [
    {
      cat: 'chat', user: 'laolv', title: '论坛开张：先说几条规矩', pinned: 1, digest: 1, views: 186, likes: 12,
      at: now - 30 * H, lastUser: 'laolv', lastAt: now - 2 * H,
      body: `这里只聊两件事：**程序怎么写**，和**网站怎么运营**。别的也能聊，但这两件是主业。

几条规矩，先说清楚：

1. 提问请带环境与版本。比如「统计 v2.1，Node 22，报 500」，不要只说「打不开」。
2. 报错贴日志，但**别贴密钥、别贴数据库文件**。
3. 广告、拉群、卖课一律删，不解释。
4. 吵架可以，人身攻击不行。

版块按程序拆：疾风、简记、laolvblog、laolvforum 各一个，统计一个，站务一个。
一开始只有两个版，是怕人少的时候版块越多越冷清；现在每个程序都有具体的安装/配置/报错要问，挤在一个版里互相盖噪音，就拆开了。`,
      replies: [
        { user: 'nodefan', at: now - 28 * H, body: '分区挺细的，但每个都有东西可看就行。最烦那种分十几个版块结果每个版块一天没一个帖的论坛。' },
        { user: 'sqlite狗', at: now - 2 * H, body: '同意。另外建议置顶一个「提问模板」，省得每次都要追问版本号。' },
      ],
    },
    {
      cat: 'stat', user: 'laolv', title: '统计 v2 上线了：录屏默认关闭、报表挪到 worker 线程', pinned: 1, views: 143, likes: 8,
      at: now - 26 * H, lastUser: 'nginxer', lastAt: now - 5 * H,
      body: `统计系统重做完了，说三个跟以前不一样的地方。

**一、录屏默认关闭，默认保留一个月**

新建站点是关闭状态，要开得自己进后台点。原因很简单：录屏吃空间，单段约 50 KB，10% 采样、10 万 PV/天就是 4.3 GB/月。关着的时候前端根本不加载 rrweb。

**二、报表挪到 worker 线程**

以前一个筛选查询能把整个进程卡死 2.3 秒，期间上报全排队。现在主线程只管收数，报表交给只读连接的 worker。实测报表跑 5.2 秒期间，采集最大延迟 9ms。

**三、筛选查询限制 31 天**

带筛选扫全表是真的慢，收窄到 31 天并**在界面上写明**，比让用户等 8 秒强。

有问题直接在这帖回，或者新开一帖。`,
      replies: [
        { user: 'nginxer', at: now - 5 * H, body: 'worker 这个思路好。之前我也遇到过 SQLite 同步 API 卡住整个 Node，当时以为是网络问题，查了半天。' },
        { user: 'nodefan', at: now - 12 * H, body: '问一下，31 天限制是硬编码还是可配？' },
      ],
    },
    {
      cat: 'laolvblog', user: 'laolv', title: '博客从 PHP 换到 Node，2932 条收录地址一条没丢', digest: 1, views: 231, likes: 15,
      at: now - 22 * H, lastUser: 'laolv', lastAt: now - 8 * H,
      body: `老站是 PHP + YeCha，跑了好几年，2932 条地址被搜索引擎收录了。重写成 Node 最怕的就是这个：换完一片 404。

做法很简单，但必须做全：

**URL 规则一条不改。** 先把老站的 Router 逻辑抄成表，逐条对。包括分页、标签、归档、多语言前缀。

**Markdown 渲染逐字节对齐。** 老站是 PHP 的 Markdown 实现，新站用 JS 重写，两边对 1278 篇正文做 diff。踩到一个坑：PHP 的 \`trim()\` 不去全角空格和 NBSP，JS 的 \`trim()\` 会去 —— 结果每篇正文末尾空行数量都不一样。

**写完跑全量验收。** 2932 条地址，6 并发，结果 2924 条 200 + 8 条 302（那 8 条本来在老站就是跳转）。

现在的教训是：换程序不可怕，**没对齐就切流量**才可怕。`,
      replies: [
        { user: 'sqlite狗', at: now - 8 * H, body: 'phpTrim 这个坑太真实了。我上次迁数据也栽在全角空格上，肉眼完全看不出来。' },
      ],
    },
    {
      cat: 'laolvforum', user: 'sqlite狗', title: 'node:sqlite 并发写，什么时候会 database is locked', views: 97, likes: 6,
      at: now - 18 * H, lastUser: 'laolv', lastAt: now - 9 * H,
      body: `Node 22 内置 sqlite 之后我就把 better-sqlite3 卸了，零依赖真香。但并发写还是有问题。

现象：一个进程读、一个进程写，偶尔报 \`SQLITE_BUSY: database is locked\`。

我的处理：

1. \`PRAGMA journal_mode=WAL\`，一写多读；
2. \`PRAGMA busy_timeout=3000\`，等 3 秒而不是立刻报错；
3. 读连接加 \`PRAGMA query_only=ON\`，防止只读进程误写。

还有一个坑：**只读挂载的容器里不能用 WAL**。WAL 要建 \`-shm\` 文件，容器 \`--read-only\` 时建不出来，直接 \`unable to open database file\`。所以博客那边用的是 \`journal_mode=delete\`。`,
      replies: [
        { user: 'laolv', at: now - 9 * H, body: '补充一条：同步 API 还有一个隱形问题 —— 慢查询会卡住整个进程。不要以为加了 busy_timeout 就万事大吉，该拆 worker 还是得拆。' },
      ],
    },
    {
      cat: 'stat', user: 'nginxer', title: '你们都拿什么机器跑统计？2核4G 够不够', views: 64, likes: 3,
      at: now - 14 * H, lastUser: 'nodefan', lastAt: now - 11 * H,
      body: `手上三个站，加起来每天大概 8000 PV，现在跑在 2核4G 上，感觉还行。

但担心的是数据量涨上来之后。按我算的，一天 8000 PV、明细留 90 天、会话留一年，库大概长到 2 GB 左右。这个量级 SQLite 还扛得住吗？

另外带宽：1M 够不够？我记得每次浏览要发两个请求（PV + 离开），加起来快 2 KB。`,
      replies: [
        { user: 'nodefan', at: now - 11 * H, body: '8000 PV 完全没压力。我这边单机跑到 3 万 PV 都没换机器。真正的瓶颈是带宽不是 CPU。' },
        { user: 'laolv', at: now - 10 * H, body: '2 核 4G + 5M 带宽 + 500G 盘是够的。1M 带宽按 500 站 × 1000 IP/天算就顶不住了，建议直接 5M。' },
      ],
    },
    {
      cat: 'chat', user: 'nodefan', title: '今天把老站关了，有点舍不得', views: 88, likes: 9,
      at: now - 6 * H, lastUser: 'laolv', lastAt: now - 3 * H,
      body: `跑了六年的站，昨晚把最后一台机器上的服务停了。

其实数据都迁完了，新站也跑了几天没出问题。但关掉那个瞬间还是有点怪 —— 那台机器上的 /var/log 里全是这几年的访问记录，一条一条，都是真人。

写程序的人大概都会有这种时刻吧。`,
      replies: [
        { user: 'laolv', at: now - 3 * H, body: '会。我删老统计库那天也坐了会儿才点下去。不过东西还在新站里跑，人没走就行。' },
      ],
    },
    {
      cat: 'chat', user: 'sqlite狗', title: '零依赖到底值不值？说说我的看法', views: 112, likes: 7,
      at: now - 4 * H, lastUser: 'sqlite狗', lastAt: now - 1 * H,
      body: `一开始觉得是自虐：什么都得自己写，连个路由都要手撸。

用了半年，反而回不去了。好处不是「省了 npm install」这么简单：

- **部署就是一个文件**，scp 上去重启，没有锁文件、没有版本冲突、没有供应链投毒。
- **升级 Node 不会炸**，因为没有依赖挑 Node 版本。
- **看代码的人能看到全部**，不用去 node_modules 里猜行为。

代价也真实：Markdown 解析、压缩、模板这些轮子得自己造，而且容易造出 bug（我那条 phpTrim 就栽了）。

结论：**小项目值得，大项目不值得**。判断标准是——你团队的规模撑不撑得起自己维护这些轮子。`,
      replies: [
        { user: 'laolv', at: now - 1 * H, body: '我的判断跟你一样。这三个程序（统计、博客、论坛）都是零依赖，因为它们要能被人下载下来一条命令跑起来。如果是我公司内部系统，我可能就用框架了。' },
      ],
    },
  ];

  const tagOf = {};
  const insTag = db.prepare('INSERT OR IGNORE INTO tags (slug,name,count) VALUES (?,?,0)');
  const getTag = db.prepare('SELECT id FROM tags WHERE slug=?');
  const linkTag = db.prepare('INSERT OR IGNORE INTO topic_tags (topic_id,tag_id) VALUES (?,?)');
  const TAGS = { 'SQLite': 'sqlite', 'Node': 'node', '统计': 'stat', '博客': 'blog', '运维': 'ops', '闲聊': 'chat' };
  Object.entries(TAGS).forEach(([n, s]) => insTag.run(s, n));

  let order = 0;
  for (const t of T) {
    const created = t.at;
    const tid = Number(insTopic.run(
      cat(t.cat), 0, t.user, t.title, t.pinned || 0, t.digest || 0, 0,
      t.views, t.replies.length, t.likes, t.lastAt, t.lastUser, created
    ).lastInsertRowid);
    insPost.run(tid, 0, t.user, 1, t.body, '', created);
    t.replies.forEach((r, i) => insPost.run(tid, 0, r.user, i + 2, r.body, '', r.at));

    const tags = [];
    if (/SQLite|sqlite/.test(t.title + t.body)) tags.push('sqlite');
    if (/Node|node/.test(t.title + t.body)) tags.push('node');
    if (/统计/.test(t.title)) tags.push('stat');
    if (/博客/.test(t.title)) tags.push('blog');
    if (t.cat === 'chat') tags.push('chat');
    tags.forEach(s => { const r = getTag.get(s); if (r) { linkTag.run(tid, r.id); } });
    order++;
  }

  db.exec(`UPDATE categories SET
      topic_count = (SELECT COUNT(*) FROM topics WHERE cat_id = categories.id AND deleted_at = 0),
      post_count  = (SELECT COUNT(*) FROM posts p JOIN topics t ON t.id=p.topic_id WHERE t.cat_id=categories.id AND p.deleted_at=0),
      last_at     = COALESCE((SELECT MAX(last_at) FROM topics WHERE cat_id=categories.id AND deleted_at=0),0)`);
  db.exec('UPDATE tags SET count = (SELECT COUNT(*) FROM topic_tags tt WHERE tt.tag_id = tags.id)');
}

module.exports = { db, DB_FILE, stripMd };
