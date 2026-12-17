-- =============================================================================
-- laolvblog / laolvcom 基础 schema（44 张表 + 42 个索引）
-- -----------------------------------------------------------------------------
-- ★★ 这个文件是**从真实生产库导出的 DDL**，不是手写的。
--    导出命令（v22 内置 node:sqlite，机器上不需要 sqlite3 命令行）：
--      node tools/dump-schema.js <content.db> > db/schema.sql
--    为什么用导出而不是手写 CREATE TABLE：
--      这个项目 44 张表是半年里一路加出来的，手写必然漏列、漏默认值、
--      漏索引；而漏一个索引在大表上就是某一页偶尔慢 3 秒，没人能查出来。
--    什么时候要重新导：任何一次 ALTER TABLE / CREATE INDEX 之后。
--    判据：tools/check-g1-compose.sh 的 T1 会比对空库建出来的表数与真源一致。
-- =============================================================================
BEGIN;
CREATE TABLE IF NOT EXISTS admin_audit (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT    NOT NULL,
  actor   TEXT    NOT NULL DEFAULT '',
  ip      TEXT    NOT NULL DEFAULT '',
  action  TEXT    NOT NULL,
  target  TEXT    NOT NULL DEFAULT '',
  detail  TEXT    NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS annotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      content_id INTEGER NOT NULL,
      mark_id INTEGER,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
CREATE TABLE IF NOT EXISTS attachments (
  "id" INTEGER,
  "content_id" INTEGER,
  "user_id" INTEGER NOT NULL,
  "file_path" TEXT NOT NULL,
  "file_name" TEXT NOT NULL,
  "file_type" TEXT NOT NULL,
  "file_ext" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "width" INTEGER,
  "height" INTEGER,
  "md5" TEXT,
  "source" TEXT NOT NULL,
  "created_at" TEXT NOT NULL, blog_id INTEGER NOT NULL DEFAULT 1, deleted_at TEXT, note TEXT,
  PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS autosaves (
  "id" INTEGER,
  "content_id" INTEGER NOT NULL,
  "type" TEXT NOT NULL,
  "lang" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "content" TEXT,
  "rich_html" TEXT,
  "chars" INTEGER NOT NULL,
  "plain_chars" INTEGER NOT NULL,
  "sig" TEXT NOT NULL,
  "user_id" INTEGER NOT NULL,
  "ip" TEXT NOT NULL,
  "created_at" TEXT NOT NULL,
  PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS blocks (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      owner     TEXT NOT NULL DEFAULT 'corp:home',
      k         TEXT NOT NULL,
      on_       INTEGER DEFAULT 1,
      sort      INTEGER DEFAULT 0,
      settings  TEXT DEFAULT '{}'
    );
CREATE TABLE IF NOT EXISTS blogs (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER NOT NULL DEFAULT 0,
      subdomain  TEXT    NOT NULL UNIQUE,
      title      TEXT    NOT NULL DEFAULT '',
      desc       TEXT    NOT NULL DEFAULT '',
      status     TEXT    NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL DEFAULT 0
    , plan TEXT NOT NULL DEFAULT 'free', paid_until TEXT NOT NULL DEFAULT '', domain TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS comment_votes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      comment_id INTEGER NOT NULL,
      voter TEXT NOT NULL,
      value INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
CREATE TABLE IF NOT EXISTS comments (
  "id" INTEGER,
  "content_id" INTEGER NOT NULL,
  "parent_id" INTEGER,
  "author_id" INTEGER,
  "author_name" TEXT NOT NULL,
  "author_email" TEXT NOT NULL,
  "author_url" TEXT NOT NULL,
  "ip" TEXT NOT NULL,
  "agent" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "quote" TEXT,
  "kind" TEXT NOT NULL,
  "anchor_kind" TEXT,
  "anchor_ref" TEXT,
  "anchor_quote" TEXT,
  "status" TEXT NOT NULL,
  "created_at" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL,
  PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS content_models (
      type        TEXT PRIMARY KEY,
      name        TEXT NOT NULL DEFAULT '',
      seg         TEXT NOT NULL DEFAULT '',
      icon        TEXT DEFAULT '',
      core        INTEGER DEFAULT 1,
      schema      TEXT NOT NULL DEFAULT '[]',
      created_at  TEXT, updated_at TEXT
    );
CREATE TABLE IF NOT EXISTS content_values (
      content_id  INTEGER NOT NULL,
      k           TEXT NOT NULL,
      v_text      TEXT DEFAULT '',
      v_num       REAL,
      v_meta      INTEGER DEFAULT 0,
      /* ★★ ord：这一条内容里字段的**显示顺序**（2026-12-03 闸门抓到）
         ------------------------------------------------------------------
         主键是 (content_id, k)，SQLite 天然按 k 排序返回 —— 于是参数表
         从"客户填的顺序（品类→众筹→产区）"变成"字母序（产区→众筹→品类）"。
         客户看到的是"我排好的参数顺序乱了"，而且不报错、数据也不缺，
         只是看起来不对 —— 最难发现的那种。
         ⇒ 显式存一列顺序号，读的时候 ORDER BY ord。 */
      ord         INTEGER DEFAULT 0,
      PRIMARY KEY (content_id, k)
    );
CREATE TABLE IF NOT EXISTS contents (
  "id" INTEGER,
  "type" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "slug" TEXT,
  "excerpt" TEXT,
  "description" TEXT NOT NULL,
  "keywords" TEXT NOT NULL,
  "content" TEXT,
  "words" INTEGER NOT NULL,
  "content_format" TEXT NOT NULL,
  "author_id" INTEGER NOT NULL,
  "template" TEXT NOT NULL,
  "order" INTEGER NOT NULL,
  "featured" INTEGER NOT NULL,
  "allow_comment" INTEGER NOT NULL,
  "views" INTEGER NOT NULL,
  "password" TEXT NOT NULL,
  "published_at" TEXT,
  "pub_y" INTEGER,
  "pub_m" INTEGER,
  "created_at" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL,
  "deleted_at" TEXT, blog_id INTEGER DEFAULT 1,
  PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS corp_forms (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      key         TEXT NOT NULL UNIQUE,     -- 'inquiry' 询价 / 'contact' 联系 / 'sample' 样品
      name        TEXT NOT NULL,            -- 后台显示名
      fields      TEXT NOT NULL,            -- JSON：[{k,label,type,required,opts}]
      notify_mail TEXT DEFAULT '',          -- 有新留言时通知（空=不通知）
      success_msg TEXT DEFAULT '',
      enabled     INTEGER DEFAULT 1,
      created_at  TEXT
    );
CREATE TABLE IF NOT EXISTS corp_messages (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      form_key   TEXT NOT NULL,
      data       TEXT NOT NULL,             -- JSON：{name,phone,company,type,message}
      page       TEXT DEFAULT '',           -- 来源页（哪一页提交的）
      ip         TEXT DEFAULT '',
      ua         TEXT DEFAULT '',
      spam       INTEGER DEFAULT 0,         -- 0 正常 / 1 可疑（蜜罐或关键词命中）
      handled    INTEGER DEFAULT 0,         -- 0 未处理 / 1 已联系
      note       TEXT DEFAULT '',
      created_at TEXT
    );
CREATE TABLE IF NOT EXISTS coupon_uses (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      coupon_id  INTEGER NOT NULL,
      order_id   INTEGER NOT NULL,
      user_id    INTEGER DEFAULT 0,
      amount     INTEGER DEFAULT 0,
      created_at TEXT
    );
CREATE TABLE IF NOT EXISTS coupons (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      code        TEXT NOT NULL UNIQUE,
      kind        TEXT NOT NULL DEFAULT 'fixed',
      value       INTEGER NOT NULL DEFAULT 0,
      min_amount  INTEGER DEFAULT 0,
      total       INTEGER DEFAULT 0,
      used        INTEGER DEFAULT 0,
      per_user    INTEGER DEFAULT 1,
      scope       TEXT DEFAULT 'all',
      starts_at   TEXT DEFAULT '', ends_at TEXT DEFAULT '',
      enabled     INTEGER DEFAULT 1,
      created_at  TEXT
    );
CREATE TABLE IF NOT EXISTS favorites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      content_id INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
CREATE TABLE IF NOT EXISTS fields (
  "id" INTEGER,
  "content_id" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "value" TEXT,
  PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS marks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      content_id INTEGER NOT NULL,
      quote TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT 'ffd66b',
      anchor_ref TEXT,
      created_at TEXT NOT NULL
    );
CREATE TABLE IF NOT EXISTS metas (
  "id" INTEGER,
  "type" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "name_en" TEXT NOT NULL,
  "names_i18n" TEXT,
  "slug_i18n" TEXT,
  "slug" TEXT NOT NULL,
  "parent" INTEGER NOT NULL,
  "description" TEXT NOT NULL,
  "order" INTEGER NOT NULL,
  "count" INTEGER NOT NULL,
  "created_at" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL, blog_id INTEGER DEFAULT 1,
  PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS nav_items (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      slot      TEXT NOT NULL DEFAULT 'corp:main',
      k         TEXT NOT NULL DEFAULT '',
      label     TEXT NOT NULL DEFAULT '',
      href      TEXT NOT NULL DEFAULT '',
      sort      INTEGER DEFAULT 0,
      on_       INTEGER DEFAULT 1,
      external  INTEGER DEFAULT 0,
      children  TEXT DEFAULT '[]'
    );
CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      comment_id INTEGER,
      content_id INTEGER,
      body TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
CREATE TABLE IF NOT EXISTS options (
  "name" TEXT,
  "value" TEXT,
  "autoload" INTEGER NOT NULL,
  "updated_at" TEXT NOT NULL,
  PRIMARY KEY ("name")
);
CREATE TABLE IF NOT EXISTS order_items (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id   INTEGER NOT NULL,
      content_id INTEGER NOT NULL DEFAULT 0,
      title      TEXT NOT NULL DEFAULT '',
      sku        TEXT DEFAULT '',
      spec       TEXT DEFAULT '',
      price      INTEGER NOT NULL DEFAULT 0,
      qty        INTEGER NOT NULL DEFAULT 1,
      subtotal   INTEGER NOT NULL DEFAULT 0,
      kind       TEXT DEFAULT 'goods'
    );
CREATE TABLE IF NOT EXISTS orders (
      id              INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no        TEXT NOT NULL UNIQUE,
      user_id         INTEGER DEFAULT 0,
      status          TEXT NOT NULL DEFAULT 'pending',
      currency        TEXT NOT NULL DEFAULT 'CNY',
      amount_goods    INTEGER NOT NULL DEFAULT 0,
      amount_ship     INTEGER NOT NULL DEFAULT 0,
      amount_discount INTEGER NOT NULL DEFAULT 0,
      amount_total    INTEGER NOT NULL DEFAULT 0,
      amount_paid     INTEGER NOT NULL DEFAULT 0,
      amount_refunded INTEGER NOT NULL DEFAULT 0,
      channel         TEXT DEFAULT '',
      coupon_code     TEXT DEFAULT '',
      ship_name       TEXT DEFAULT '', ship_tel TEXT DEFAULT '',
      ship_province   TEXT DEFAULT '', ship_city TEXT DEFAULT '',
      ship_district   TEXT DEFAULT '', ship_addr TEXT DEFAULT '',
      ship_status     TEXT DEFAULT 'none',
      ship_company    TEXT DEFAULT '', ship_no TEXT DEFAULT '',
      invoice_kind    TEXT DEFAULT 'none',
      invoice_title   TEXT DEFAULT '', invoice_tax_no TEXT DEFAULT '',
      remark          TEXT DEFAULT '',
      ip              TEXT DEFAULT '', ua TEXT DEFAULT '',
      created_at      TEXT, paid_at TEXT, shipped_at TEXT, closed_at TEXT
    );
CREATE TABLE IF NOT EXISTS pay_events (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      channel    TEXT NOT NULL,
      event_key  TEXT NOT NULL,
      headers    TEXT DEFAULT '',
      body       TEXT NOT NULL DEFAULT '',
      sig_ok     INTEGER DEFAULT 0,
      handled    INTEGER DEFAULT 0,
      note       TEXT DEFAULT '',
      created_at TEXT
    );
CREATE TABLE IF NOT EXISTS pay_sessions (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id         INTEGER NOT NULL,
      channel          TEXT NOT NULL,
      out_trade_no     TEXT NOT NULL,
      amount           INTEGER NOT NULL DEFAULT 0,
      status           TEXT NOT NULL DEFAULT 'created',
      channel_trade_no TEXT DEFAULT '',
      pay_url          TEXT DEFAULT '',
      expires_at       TEXT,
      raw_create       TEXT DEFAULT '',
      created_at       TEXT, paid_at TEXT
    );
CREATE TABLE IF NOT EXISTS plugin_cert (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL DEFAULT '', caption TEXT DEFAULT '', sort INTEGER DEFAULT 0, on_ INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS plugin_client (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT DEFAULT '', logo TEXT NOT NULL DEFAULT '', url TEXT DEFAULT '', sort INTEGER DEFAULT 0, on_ INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS plugin_gallery (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL DEFAULT '', caption TEXT DEFAULT '', sort INTEGER DEFAULT 0, on_ INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS plugin_stat_daily (
      day TEXT NOT NULL, path TEXT NOT NULL, pv INTEGER DEFAULT 0, uv INTEGER DEFAULT 0,
      PRIMARY KEY (day, path));
CREATE TABLE IF NOT EXISTS plugin_store (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL DEFAULT '', addr TEXT DEFAULT '', tel TEXT DEFAULT '', hours TEXT DEFAULT '', lat REAL, lng REAL, note TEXT DEFAULT '', sort INTEGER DEFAULT 0, on_ INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS plugin_team (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL DEFAULT '', title TEXT DEFAULT '', bio TEXT DEFAULT '', photo TEXT DEFAULT '', sort INTEGER DEFAULT 0, on_ INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS plugins (
    key         TEXT PRIMARY KEY,
    enabled     INTEGER,
    placement   TEXT DEFAULT '',
    slot        TEXT DEFAULT '',
    settings    TEXT DEFAULT '{}',
    sort        INTEGER DEFAULT 0,
    updated_at  TEXT
  );
CREATE TABLE IF NOT EXISTS poly_contents (
  "id" INTEGER,
  "group_id" INTEGER NOT NULL,
  "lang" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "excerpt" TEXT,
  "keywords" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "content" TEXT,
  "status" TEXT NOT NULL,
  "ai_generated" INTEGER NOT NULL,
  "source_lang" TEXT,
  "created_at" TEXT NOT NULL,
  "updated_at" TEXT NOT NULL,
  "cat_ids" TEXT,
  "tag_ids" TEXT,
  "manual_override" INTEGER NOT NULL,
  "ai_revision" INTEGER NOT NULL,
  "stale" INTEGER NOT NULL,
  "last_ai_at" TEXT,
  PRIMARY KEY ("id")
);
CREATE TABLE IF NOT EXISTS product_stock (
      content_id  INTEGER PRIMARY KEY,
      stock       INTEGER NOT NULL DEFAULT 0,
      reserved    INTEGER NOT NULL DEFAULT 0,
      updated_at  TEXT
    );
CREATE TABLE IF NOT EXISTS refunds (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id   INTEGER NOT NULL,
      session_id INTEGER DEFAULT 0,
      amount     INTEGER NOT NULL DEFAULT 0,
      reason     TEXT DEFAULT '',
      status     TEXT DEFAULT 'pending',
      channel_refund_no TEXT DEFAULT '',
      operator   INTEGER DEFAULT 0,
      created_at TEXT, done_at TEXT
    );
CREATE TABLE IF NOT EXISTS relationships (
  "content_id" INTEGER,
  "meta_id" INTEGER,
  "order" INTEGER NOT NULL,
  PRIMARY KEY ("content_id", "meta_id")
);
CREATE TABLE IF NOT EXISTS sessions (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      user_id    INTEGER NOT NULL,
      ua         TEXT,
      ip         TEXT,
      created_at TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
CREATE TABLE IF NOT EXISTS site_orders (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no    TEXT NOT NULL UNIQUE,
      user_id     INTEGER NOT NULL DEFAULT 0,
      blog_id     INTEGER NOT NULL DEFAULT 0,
      subdomain   TEXT NOT NULL DEFAULT '',
      kind        TEXT NOT NULL DEFAULT 'blog',
      plan        TEXT NOT NULL DEFAULT 'sale',
      amount      INTEGER NOT NULL DEFAULT 0,
      months      INTEGER NOT NULL DEFAULT 12,
      status      TEXT NOT NULL DEFAULT 'created',
      payer_name  TEXT NOT NULL DEFAULT '',
      pay_note    TEXT NOT NULL DEFAULT '',
      proof_file  TEXT NOT NULL DEFAULT '',
      proof_at    TEXT NOT NULL DEFAULT '',
      audit_by    INTEGER NOT NULL DEFAULT 0,
      audit_at    TEXT NOT NULL DEFAULT '',
      audit_note  TEXT NOT NULL DEFAULT '',
      starts_at   TEXT NOT NULL DEFAULT '',
      ends_at     TEXT NOT NULL DEFAULT '',
      created_at  TEXT NOT NULL DEFAULT '',
      updated_at  TEXT NOT NULL DEFAULT ''
    );
CREATE TABLE IF NOT EXISTS url_alias (
    old_path   TEXT PRIMARY KEY,
    new_path   TEXT NOT NULL,
    old_url    TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL DEFAULT 'post',
    hits       INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
CREATE TABLE IF NOT EXISTS user_mirror (
      uid INTEGER PRIMARY KEY,
      username TEXT NOT NULL,
      nickname TEXT NOT NULL,
      avatar TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    );
CREATE TABLE IF NOT EXISTS user_views (
      user_id    INTEGER NOT NULL,
      content_id INTEGER NOT NULL,
      viewed_at  TEXT NOT NULL,
      PRIMARY KEY (user_id, content_id)
    );
CREATE TABLE IF NOT EXISTS users (
  id INTEGER,
  username TEXT NOT NULL,
  email TEXT NOT NULL,
  password TEXT NOT NULL,
  role TEXT NOT NULL,
  display_name TEXT NOT NULL,
  bio TEXT NOT NULL,
  avatar TEXT NOT NULL,
  website TEXT NOT NULL,
  social TEXT,
  status TEXT NOT NULL,
  reset_code TEXT,
  reset_expires TEXT,
  last_login_at TEXT,
  last_login_ip TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL, must_change_pw INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (id)
);
CREATE TABLE IF NOT EXISTS views (
  "day" TEXT,
  "content_id" INTEGER,
  "n" INTEGER NOT NULL,
  PRIMARY KEY ("day", "content_id")
);
CREATE INDEX IF NOT EXISTS idx_att_blog ON attachments(blog_id, deleted_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_att_path ON attachments(file_path);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON admin_audit(actor);
CREATE INDEX IF NOT EXISTS idx_audit_at ON admin_audit(at DESC);
CREATE INDEX IF NOT EXISTS idx_blogs_sub ON blogs(subdomain);
CREATE INDEX IF NOT EXISTS idx_cmsg_form ON corp_messages(form_key, id DESC);
CREATE INDEX IF NOT EXISTS idx_comments_content ON comments(content_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_pending ON comments(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contents_blog ON contents(blog_id);
CREATE INDEX IF NOT EXISTS idx_contents_pub ON contents(type, status, published_at DESC, id DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_contents_slug ON contents(slug);
CREATE INDEX IF NOT EXISTS idx_contents_ym ON contents(pub_y, pub_m, type, status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_corp_type ON contents(type, status);
CREATE INDEX IF NOT EXISTS idx_metas_blog ON metas(blog_id);
CREATE INDEX IF NOT EXISTS idx_metas_type ON metas(type, slug);
CREATE INDEX IF NOT EXISTS idx_poly_group ON poly_contents(group_id, lang);
CREATE INDEX IF NOT EXISTS idx_poly_lang_status ON poly_contents(lang, status);
CREATE INDEX IF NOT EXISTS idx_poly_slug ON poly_contents(lang, slug);
CREATE INDEX IF NOT EXISTS idx_rel_meta ON relationships(meta_id);
CREATE INDEX IF NOT EXISTS ix_annotations_user ON annotations(user_id, id DESC);
CREATE INDEX IF NOT EXISTS ix_blocks_owner ON blocks(owner, sort);
CREATE INDEX IF NOT EXISTS ix_cu ON coupon_uses(coupon_id, order_id);
CREATE INDEX IF NOT EXISTS ix_cv_k_num  ON content_values(k, v_num);
CREATE INDEX IF NOT EXISTS ix_cv_k_text ON content_values(k, v_text);
CREATE INDEX IF NOT EXISTS ix_cvote_comment ON comment_votes(comment_id);
CREATE INDEX IF NOT EXISTS ix_marks_user ON marks(user_id, id DESC);
CREATE INDEX IF NOT EXISTS ix_nav_slot ON nav_items(slot, sort);
CREATE INDEX IF NOT EXISTS ix_notif_user ON notifications(user_id, is_read, id DESC);
CREATE INDEX IF NOT EXISTS ix_oi_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS ix_orders_st  ON orders(status, id DESC);
CREATE INDEX IF NOT EXISTS ix_orders_usr ON orders(user_id, id DESC);
CREATE INDEX IF NOT EXISTS ix_ps_order ON pay_sessions(order_id);
CREATE INDEX IF NOT EXISTS ix_rf_order ON refunds(order_id);
CREATE INDEX IF NOT EXISTS ix_sessions_exp  ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS ix_so_blog   ON site_orders(blog_id);
CREATE INDEX IF NOT EXISTS ix_so_status ON site_orders(status);
CREATE INDEX IF NOT EXISTS ix_so_user   ON site_orders(user_id);
CREATE INDEX IF NOT EXISTS ix_views_user ON user_views(user_id, viewed_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS ux_cvote ON comment_votes(comment_id, voter);
CREATE UNIQUE INDEX IF NOT EXISTS ux_favorites ON favorites(user_id, content_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_pe ON pay_events(channel, event_key);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ps_out ON pay_sessions(channel, out_trade_no);
COMMIT;
