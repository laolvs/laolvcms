'use strict';


const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.CONTENT_DB || path.join(__dirname, '..', 'data', 'content.db');

let _db = null;
let _schema = false;

function open() {
  if (_db) return _db;
  _db = new DatabaseSync(DB_FILE);
  _db.exec('PRAGMA busy_timeout = 5000');
  require('./sqlite-pragma').tuneWrite(_db);
  return _db;
}


function ro() {
  if (_ro) return _ro;
  _ro = new DatabaseSync(DB_FILE, { readOnly: true });
  _ro.exec('PRAGMA busy_timeout = 3000');
  // 只读连接也可调的会话级参数：临时表走内存、页缓存 8MB、mmap（只读安全）
  for (const p of ['PRAGMA temp_store = MEMORY', 'PRAGMA cache_size = -8000', 'PRAGMA mmap_size = 268435456']) {
    try { _ro.exec(p); } catch (e) { }
  }
  return _ro;
}
let _ro = null;

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);


function ensureSchema() {
  if (_schema) return;
  const d = open();
  d.exec(`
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
    CREATE INDEX IF NOT EXISTS idx_cmsg_form ON corp_messages(form_key, id DESC);
    CREATE INDEX IF NOT EXISTS idx_corp_type ON contents(type, status);
  `);
  
  const ins = d.prepare(`INSERT OR IGNORE INTO corp_forms
    (key, name, fields, success_msg, enabled, created_at) VALUES (?,?,?,?,?,?)`);
  for (const f of DEFAULT_FORMS) {
    ins.run(f.key, f.name, JSON.stringify(f.fields), f.success, 1, now());
  }

  
  try {
    
    const vr = d.prepare("SELECT value FROM options WHERE name='corp.forms_version'").get();
    if (String((vr && vr.value) || '') !== '2') {
      const legacy = JSON.stringify(DEFAULT_FIELDS_LEGACY);
      for (const f of DEFAULT_FORMS) {
        const cur = d.prepare('SELECT id, fields FROM corp_forms WHERE key=?').get(f.key);
        if (!cur) continue;                       
        if (String(cur.fields || '') === legacy) {
          d.prepare('UPDATE corp_forms SET name=?, fields=?, success_msg=? WHERE id=?')
            .run(f.name, JSON.stringify(f.fields), f.success, cur.id);
        }
      }
      d.prepare(`INSERT INTO options (name,value,autoload,updated_at) VALUES ('corp.forms_version','2',0,?)
        ON CONFLICT(name) DO UPDATE SET value='2'`).run(now());
    }
  } catch (e) {
    
    console.error('[corp] forms migrate', e && e.message);
  }

  _schema = true;
}




const FIELDS_INQUIRY = [
  { k: 'name', label: '称呼', type: 'text', required: 1, ph: '怎么称呼您' },
  { k: 'phone', label: '电话 / 微信', type: 'tel', required: 1, ph: '方便联系的号码' },
  { k: 'company', label: '公司 / 门店', type: 'text', required: 0, ph: '茶空间、企业、门店名称' },
  { k: 'role', label: '您是', type: 'select', required: 0, opts: ['老板 / 主理人', '采购', '店长', '茶艺师', '其他'] },
  { k: 'volume', label: '月用量', type: 'select', required: 0, opts: ['先少量试', '5 饼以内', '5–20 饼', '20–100 饼', '100 饼以上'] },
  { k: 'area', label: '想找哪个山头', type: 'select', required: 0, opts: ['没定，听推荐', '易武', '老班章', '景迈', '南糯', '勐宋', '其他'] },
  { k: 'message', label: '需求说明', type: 'textarea', required: 0, ph: '什么时候要、要不要定制包装、有没有指定年份' },
];


const FIELDS_SAMPLE = [
  { k: 'name', label: '收件人', type: 'text', required: 1, ph: '身份证上的名字，快递要核对' },
  { k: 'phone', label: '收件电话', type: 'tel', required: 1, ph: '快递员会打这个号' },
  { k: 'addr', label: '收件地址', type: 'text', required: 1, ph: '省 / 市 / 区 + 详细地址' },
  
  { k: 'want', label: '想试哪几款', type: 'select', required: 0, opts: ['生茶', '熟茶', '红茶 / 白茶', '乌龙 / 其他', '都来一点，你安排'] },
  { k: 'express', label: '快递', type: 'select', required: 0, opts: ['顺丰（推荐）', '中通 / 圆通', '其他，备注里写'] },
  { k: 'note', label: '备注', type: 'textarea', required: 0, ph: '工作日不在？放快递柜？要不要一起寄样泡袋？' },
];


const FIELDS_APPLY = [
  { k: 'name', label: '姓名', type: 'text', required: 1, ph: '你的名字' },
  { k: 'phone', label: '电话 / 微信', type: 'tel', required: 1, ph: '方便联系的号码' },
  { k: 'job', label: '应聘岗位', type: 'select', required: 1, opts: ['门店销售 / 茶艺', '生产 / 制茶', '内容 / 新媒体', '仓储物流', '其他（备注里写）'] },
  { k: 'city', label: '现居地', type: 'text', required: 0, ph: '省 / 市' },
  { k: 'years', label: '从业年限', type: 'select', required: 0, opts: ['没做过，想学', '1–2 年', '3–5 年', '5 年以上'] },
  { k: 'resume', label: '简历（PDF / 图片）', type: 'file', required: 0, ph: '', hint: '没有简历也可以投，写清经历就行' },
  { k: 'photo', label: '近照（可选）', type: 'file', required: 0, ph: '', hint: '门店岗需要，办公室岗不需要' },
  { k: 'message', label: '简单介绍一下自己', type: 'textarea', required: 0, ph: '做过什么、为什么想来做茶、什么时候能到岗' },
];


const FIELDS_CONTACT = [
  { k: 'name', label: '称呼', type: 'text', required: 1, ph: '怎么称呼您' },
  { k: 'phone', label: '电话 / 微信', type: 'tel', required: 1, ph: '方便联系的号码' },
  { k: 'type', label: '想聊什么', type: 'select', required: 0, opts: ['茶山与工艺', '合作与批发', '招聘', '媒体 / 采访', '其他'] },
  { k: 'message', label: '留言', type: 'textarea', required: 0, ph: '想说什么都行' },
];


const DEFAULT_FORMS = [
  { key: 'inquiry', name: '询价 / 批发', fields: FIELDS_INQUIRY, success: '已收到，我们 1 个工作日内联系你。' },
  { key: 'sample', name: '样品申请', fields: FIELDS_SAMPLE, success: '已登记，样品 2 个工作日内寄出，运费我们出。' },
  { key: 'apply', name: '招聘投递', fields: FIELDS_APPLY, success: '已收到你的简历，合适的话 5 个工作日内联系你。' },
  { key: 'contact', name: '联系我们', fields: FIELDS_CONTACT, success: '已收到，谢谢。' },
];


const DEFAULT_FIELDS_LEGACY = [
  { k: 'name', label: '称呼', type: 'text', required: 1, ph: '怎么称呼您' },
  { k: 'phone', label: '电话', type: 'tel', required: 1, ph: '方便联系的号码' },
  { k: 'company', label: '公司', type: 'text', required: 0, ph: '茶空间 / 企业 / 门店' },
  { k: 'type', label: '想聊什么', type: 'select', required: 0, opts: ['要样品', '批发进货', '企业定制', '贴牌代工', '其他'] },
  { k: 'message', label: '需求说明', type: 'textarea', required: 0, ph: '大概要多少、什么时候要、有没有指定山头' },
];
const DEFAULT_FIELDS = DEFAULT_FIELDS_LEGACY;



const TYPES = { product: '产品', case: '案例', job: '招聘', download: '下载', doc: '专页' };


const SEG = { product: 'product', case: 'case', job: 'job', download: 'download', doc: 'doc' };


const LABEL = { product: '产品', case: '案例', job: '招聘', download: '资料', doc: '专页' };


function labelOf(type) {
  const t = TYPES[type] ? type : 'product';
  let v = '';
  try { v = String(require('./db').opt('corp.label_' + t, '') || '').trim(); } catch (e) { v = ''; }
  return v || LABEL[t] || t;
}


function segOf(type) { return SEG[type] || 'product'; }




function list(type, q) {
  const t = TYPES[type] ? type : 'product';
  const o = q || {};
  const per = Math.min(60, Math.max(1, Number(o.per) || 12));
  const page = Math.max(1, Number(o.page) || 1);
  
  const where = ['c.type = ?', 'c.deleted_at IS NULL'];
  const args = [t];
  const st = String(o.status || 'publish');
  if (st !== 'all') { where.push('c.status = ?'); args.push(st); }

  if (o.cat) {
    where.push('EXISTS (SELECT 1 FROM relationships r WHERE r.content_id=c.id AND r.meta_id=?)');
    args.push(Number(o.cat));
  }
  if (o.kw) {
    
    where.push('(c.title LIKE ? OR c.excerpt LIKE ? OR c.content LIKE ?)');
    const k = '%' + String(o.kw).trim() + '%';
    args.push(k, k, k);
  }
  if (o.featured) where.push('c.featured = 1');

  const W = where.join(' AND ');
  const d = ro();
  const total = d.prepare(`SELECT COUNT(*) n FROM contents c WHERE ${W}`).get(...args).n;
  const rows = d.prepare(`SELECT c.* FROM contents c WHERE ${W}
    ORDER BY c."order" ASC, c.published_at DESC, c.id DESC
    LIMIT ? OFFSET ?`).all(...args, per, (page - 1) * per);

  
  const counts = (() => {
    try {
      const cs = d.prepare(`SELECT c.status, COUNT(*) n FROM contents c
        WHERE c.type=? AND c.deleted_at IS NULL GROUP BY c.status`).all(t);
      const m = { publish: 0, draft: 0, private: 0 };
      for (const r of cs) if (m[r.status] !== undefined) m[r.status] = r.n;
      return m;
    } catch (e) { return { publish: 0, draft: 0, private: 0 }; }
  })();

  
  let out;
  try {
    const CM = require('./content-model');
    if (CM.v2Enabled()) {
      const vals = CM.readValuesBulk(rows.map(r => r.id));
      
      out = rows.map(r => (vals.has(r.id) ? hydrateV2(r, vals.get(r.id)) : hydrate(r)));
    } else {
      out = rows.map(hydrate);
    }
  } catch (e) {
    console.error('[corp] V2 读失败，回落老路径：' + (e && e.message));
    out = rows.map(hydrate);
  }
  return { rows: out, total, page, per, counts, pages: Math.max(1, Math.ceil(total / per)) };
}

function bySlug(slug, type) {
  const d = ro();
  const t = type && TYPES[type] ? [type] : Object.keys(TYPES);
  const row = d.prepare(`SELECT * FROM contents WHERE type IN (${t.map(() => '?').join(',')})
    AND slug = ? AND status='publish' AND deleted_at IS NULL`).get(...t, String(slug));
  if (!row) return null;
  try {
    const CM = require('./content-model');
    if (CM.v2Enabled()) {
      const vals = CM.readValuesBulk([row.id]);
      if (vals.has(row.id)) return hydrateV2(row, vals.get(row.id));
    }
  } catch (e) {  }
  return hydrate(row);
}


function hydrate(row) {
  if (!row) return null;
  const d = ro();
  let specs = [];
  let gallery = [];
  let fileUrl = '';
  let fileSize = '';
  let cover = '';
  try {
    for (const f of d.prepare('SELECT name,value FROM fields WHERE content_id=? ORDER BY id').all(row.id)) {
      const n = String(f.name || '');
      if (n.startsWith('spec_')) specs.push({ k: n.slice(5), v: String(f.value || '') });
      else if (n === 'gallery') gallery = String(f.value || '').split(/[\n,]/).map(s => s.trim()).filter(Boolean);
      
      else if (n === 'file_url') fileUrl = String(f.value || '');
      else if (n === 'file_size') fileSize = String(f.value || '');
      // cover 原来单独再查一次 fields（每行多一条查询），并入同一次扫描
      else if (n === 'cover') cover = String(f.value || '');
    }
  } catch (e) {  }
  let cats = [];
  try {
    cats = d.prepare(`SELECT m.id,m.name,m.slug FROM relationships r JOIN metas m ON m.id=r.meta_id
      WHERE r.content_id=? AND m.type='category'`).all(row.id);
  } catch (e) { }
  return { ...row, specs, gallery, cats, fileUrl, fileSize, cover: cover || firstImg(row.content) };
}




function hydrateV2(row, vals) {
  if (!row) return null;
  const v = vals || {};
  const specs = [];
  let gallery = [];
  for (const k of Object.keys(v)) {
    if (k.startsWith('spec_')) specs.push({ k: k.slice(5), v: String(v[k]) });
    else if (k === 'gallery') gallery = String(v[k]).split(/[\n,]/).map(s => s.trim()).filter(Boolean);
  }
  const d = ro();
  let cats = [];
  try {
    cats = d.prepare(`SELECT m.id,m.name,m.slug FROM relationships r JOIN metas m ON m.id=r.meta_id
      WHERE r.content_id=? AND m.type='category'`).all(row.id);
  } catch (e) { }
  return {
    ...row,
    specs, gallery, cats,
    fileUrl: v.file_url || '',
    fileSize: v.file_size || '',
    cover: v.cover || firstImg(row.content),
  };
}

function firstImg(md) {
  const m = String(md || '').match(/!\[[^\]]*\]\(([^)\s]+)/);
  return m ? m[1] : '';
}




const BLOCK_KINDS = {
  hero:      { name: '首屏（图 + 标题）', where: '最上面那一屏：大图、主标题、副标题、右下角浮片', fixed: true },
  stats:     { name: '数据条', where: '第一屏下方：四个数字（款数 / 年份 / 股东…）' },
  products:  { name: '产品推荐', where: '「当季茶品」那几排卡片' },
  advantage: { name: '优势（四格）', where: '为什么是我们的料：四格图标 + 说明' },
  craft:     { name: '工艺步骤', where: '一片叶子到一饼茶：编号步骤 + 配图' },
  cases:     { name: '合作案例', where: '他们怎么用我们的茶' },
  about:     { name: '关于我们', where: '只做森林茶：一段长文 + 数据' },
  news:      { name: '最新资讯', where: '茶事：文章列表' },
  cta:       { name: '留言区', where: '最下面：一句招呼 + 表单' },
};

const DEFAULT_BLOCKS = [
  { k: 'hero', on: 1 },
  { k: 'stats', on: 1 },
  { k: 'products', on: 1 },
  { k: 'advantage', on: 1 },
  { k: 'craft', on: 1 },
  { k: 'cases', on: 1 },
  { k: 'about', on: 1 },
  { k: 'news', on: 1 },
  { k: 'cta', on: 1 },
];



let _blocksSchema = false;
function ensureBlocksTable() {
  if (_blocksSchema) return;
  open().exec(`
    CREATE TABLE IF NOT EXISTS blocks (
      id        INTEGER PRIMARY KEY AUTOINCREMENT,
      owner     TEXT NOT NULL DEFAULT 'corp:home',
      k         TEXT NOT NULL,
      on_       INTEGER DEFAULT 1,
      sort      INTEGER DEFAULT 0,
      settings  TEXT DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS ix_blocks_owner ON blocks(owner, sort);
  `);
  _blocksSchema = true;
}


function blocks() {
  try {
    ensureBlocksTable();
    const rows = open().prepare("SELECT k,on_ FROM blocks WHERE owner='corp:home' ORDER BY sort, id").all();
    if (rows.length) {
      
      return rows.filter(x => x && BLOCK_KINDS[x.k])
        .map(x => ({ k: x.k, on: Number(x.on_) ? 1 : 0 }));
    }
  } catch (e) {  }

  
  let raw = '';
  try {
    raw = String(require('./db').opt('corp.home', '') || '');
  } catch (e) { raw = ''; }
  if (!raw) return DEFAULT_BLOCKS.slice();
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return DEFAULT_BLOCKS.slice();
    return arr.filter(x => x && BLOCK_KINDS[x.k]).map(x => ({ k: x.k, on: x.on === 0 ? 0 : 1 }));
  } catch (e) { return DEFAULT_BLOCKS.slice(); }
}

function saveBlocks(arr) {
  ensureSchema();
  ensureBlocksTable();
  const clean = (Array.isArray(arr) ? arr : [])
    .filter(x => x && BLOCK_KINDS[x.k])
    .map(x => ({ k: x.k, on: x.on === 0 ? 0 : 1 }));

  
  try {
    const d0 = open();
    d0.exec('BEGIN');
    d0.prepare("DELETE FROM blocks WHERE owner='corp:home'").run();
    const ins = d0.prepare("INSERT INTO blocks (owner,k,on_,sort,settings) VALUES ('corp:home',?,?,?,'{}')");
    clean.forEach((x, i) => ins.run(x.k, x.on, i));
    d0.exec('COMMIT');
  } catch (e) {
    try { open().exec('ROLLBACK'); } catch (e2) {  }
    console.error('[corp] 写 blocks 表失败（已回落 options）：' + (e && e.message));
  }

  const d = open();
  const val = JSON.stringify(clean);
  
  const ex = d.prepare("SELECT 1 FROM options WHERE name='corp.home'").get();
  if (ex) d.prepare("UPDATE options SET value=?, updated_at=? WHERE name='corp.home'").run(val, now());
  else d.prepare("INSERT INTO options (name,value,autoload,updated_at) VALUES ('corp.home',?,1,?)").run(val, now());
  try { require('./db').reload(); } catch (e) { }
  return clean;
}



function forms(onlyEnabled) {
  ensureSchema();
  const rows = ro().prepare('SELECT * FROM corp_forms ORDER BY id').all();
  const out = rows.map(r => ({ ...r, fields: safeJson(r.fields, []) }));
  return onlyEnabled ? out.filter(r => r.enabled) : out;
}

function form(key) {
  ensureSchema();
  const r = ro().prepare('SELECT * FROM corp_forms WHERE key=?').get(String(key));
  return r ? { ...r, fields: safeJson(r.fields, []) } : null;
}

function saveForm(key, patch) {
  ensureSchema();
  const d = open();
  const ex = d.prepare('SELECT id FROM corp_forms WHERE key=?').get(String(key));
  const f = patch || {};
  if (ex) {
    d.prepare('UPDATE corp_forms SET name=?, fields=?, notify_mail=?, success_msg=?, enabled=? WHERE key=?')
      .run(f.name || key, JSON.stringify(f.fields || []), f.notify_mail || '',
        f.success_msg || '', f.enabled ? 1 : 0, String(key));
  } else {
    d.prepare(`INSERT INTO corp_forms (key,name,fields,notify_mail,success_msg,enabled,created_at)
      VALUES (?,?,?,?,?,?,?)`).run(String(key), f.name || key, JSON.stringify(f.fields || []),
      f.notify_mail || '', f.success_msg || '', f.enabled ? 1 : 0, now());
  }
  return form(key);
}


function submit(key, data, meta) {
  ensureSchema();
  const f = form(key);
  if (!f || !f.enabled) return { ok: false, err: '表单不存在或已关闭' };

  const d = data || {};
  const m = meta || {};
  const val = {};
  for (const fd of f.fields) {
    let v = String(d[fd.k] == null ? '' : d[fd.k]).trim();
    if (v.length > 2000) v = v.slice(0, 2000);            
    if (fd.required && !v) return { ok: false, err: '请填写' + (fd.label || fd.k) };
    if (fd.type === 'tel' && v && !/^[\d\s\-+()（）、,，]{6,}$/.test(v)) {
      return { ok: false, err: '电话格式不对' };
    }
    val[fd.k] = v;
  }

  let spam = 0;
  if (String(d._hp || '').trim()) spam = 1;                       
  const born = Number(d._t || 0);
  if (born && Date.now() - born < 2000) spam = 1;                 
  const all = Object.values(val).join(' ');
  if (/https?:\/\//i.test(all) && !val.phone) spam = 1;           

  const db = open();
  const r = db.prepare(`INSERT INTO corp_messages (form_key,data,page,ip,ua,spam,handled,created_at)
    VALUES (?,?,?,?,?,?,0,?)`).run(String(key), JSON.stringify(val),
    String(m.page || '').slice(0, 300), String(m.ip || '').slice(0, 64),
    String(m.ua || '').slice(0, 300), spam, now());
  return { ok: true, id: Number(r.lastInsertRowid), spam, msg: f.success_msg || '已收到' };
}

function messages(q) {
  ensureSchema();
  const o = q || {};
  const per = Math.min(100, Math.max(1, Number(o.per) || 30));
  const page = Math.max(1, Number(o.page) || 1);
  const where = [];
  const args = [];
  if (o.form) { where.push('form_key=?'); args.push(String(o.form)); }
  if (o.spam === '0' || o.spam === '1') { where.push('spam=?'); args.push(Number(o.spam)); }
  if (o.handled === '0' || o.handled === '1') { where.push('handled=?'); args.push(Number(o.handled)); }
  const W = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const d = ro();
  const total = d.prepare(`SELECT COUNT(*) n FROM corp_messages ${W}`).get(...args).n;
  const rows = d.prepare(`SELECT * FROM corp_messages ${W} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...args, per, (page - 1) * per);
  return { rows: rows.map(r => ({ ...r, data: safeJson(r.data, {}) })), total, page, per, pages: Math.max(1, Math.ceil(total / per)) };
}

function unreadCount() {
  try {
    ensureSchema();
    const r = ro().prepare('SELECT COUNT(*) n FROM corp_messages WHERE handled=0 AND spam=0').get();
    return Number(r.n || 0);
  } catch (e) { return 0; }
}

function markMessage(id, patch) {
  ensureSchema();
  const d = open();
  const p = patch || {};
  if (p.delete) { d.prepare('DELETE FROM corp_messages WHERE id=?').run(Number(id)); return true; }
  d.prepare('UPDATE corp_messages SET handled=?, spam=?, note=? WHERE id=?')
    .run(p.handled ? 1 : 0, p.spam ? 1 : 0, String(p.note || ''), Number(id));
  return true;
}

function safeJson(s, dflt) {
  try { const v = JSON.parse(s); return v == null ? dflt : v; } catch (e) { return dflt; }
}


function productCats() {
  const d = ro();
  try {
    return d.prepare(`SELECT m.id,m.name,m.slug,
        (SELECT COUNT(*) FROM relationships r JOIN contents c ON c.id=r.content_id
          WHERE r.meta_id=m.id AND c.type='product' AND c.status='publish') cnt
      FROM metas m WHERE m.type='category' AND m.name NOT LIKE '%.%'
      ORDER BY m."order", m.id`).all().filter(x => x.cnt > 0);
  } catch (e) { return []; }
}

module.exports = {
  ensureSchema, open, ro,
  TYPES, SEG, LABEL, labelOf, segOf, DEFAULT_FIELDS,
  list, bySlug, hydrate, firstImg,
  BLOCK_KINDS, DEFAULT_BLOCKS, blocks, saveBlocks,
  forms, form, saveForm, submit, messages, markMessage, unreadCount,
  productCats,
};
