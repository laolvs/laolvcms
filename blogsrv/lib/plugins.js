'use strict';


const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'plugins');

const DB = () => require('./admin-db');


const SLOTS = {
  'corp:home': { where: '前台 · 首页区块流', multi: true, weight: 200 },
  'corp:contact': { where: '前台 · 联系我们页', multi: true, weight: 100 },
  'corp:footer': { where: '前台 · 页脚上方', multi: true, weight: 120 },
  'corp:page': { where: '前台 · 专页正文之后', multi: true, weight: 140 },
  'corp:single': { where: '前台 · 产品/案例详情页', multi: true, weight: 160 },
  'corp:float': { where: '前台 · 悬浮层（会挡内容，默认关）', multi: true, weight: 900, guard: 1 },
  'admin:dashboard': { where: '后台 · 仪表盘卡片区', multi: true, weight: 90 },
  'admin:corp': { where: '后台 · 企业站概览', multi: true, weight: 90 },
  
  'blog:single': { where: '前台 · 文章右侧栏', multi: true, weight: 10 },
  'blog:after': { where: '前台 · 文章正文之后', multi: true, weight: 200 },
  'blog:footer': { where: '前台 · 博客页脚上方', multi: true, weight: 120 },
};


const IN_SLOT = { 'corp:contact': ['before-form', 'after-form'] };



let _manifests = null;


function manifests(force) {
  if (_manifests && !force) return _manifests;
  const out = [];
  let names = [];
  try { names = fs.readdirSync(DIR, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name); }
  catch (e) { names = []; }

  for (const dir of names) {
    const f = path.join(DIR, dir, 'plugin.json');
    if (!fs.existsSync(f)) continue;
    let m;
    try { m = JSON.parse(fs.readFileSync(f, 'utf8')); }
    catch (e) {
      console.error('[plugins] manifest 解析失败，已跳过：' + dir + ' — ' + (e && e.message));
      continue;
    }
    
    if (!m.key || m.key !== dir) {
      console.error('[plugins] manifest key 与目录名不一致，已跳过：' + dir + ' → ' + (m.key || '(无)'));
      continue;
    }
    if (!fs.existsSync(path.join(DIR, dir, 'index.js'))) {
      console.error('[plugins] 缺 index.js，已跳过：' + dir);
      continue;
    }
    m.dir = dir;
    m.enabledByDefault = m.enabledByDefault !== false;   
    m.placement = m.placement || {};
    m.placement.allowed = Array.isArray(m.placement.allowed) ? m.placement.allowed : [];
    if (!m.placement.default) m.placement.default = m.placement.allowed[0] || '';
    
    if (m.placement.default && !SLOTS[m.placement.default]) {
      console.error('[plugins] ' + dir + ' 的默认位置不在白名单：' + m.placement.default + '，已跳过');
      continue;
    }
    m.placement.allowed = m.placement.allowed.filter(s => SLOTS[s]);
    out.push(m);
  }
  out.sort((a, b) => String(a.name || a.key).localeCompare(String(b.name || b.key), 'zh'));
  _manifests = out;
  return out;
}

function manifest(key) {
  return manifests().find(m => m.key === key) || null;
}



let _schema = false;
function ensureSchema() {
  if (_schema) return;
  const d = DB().open();
  d.exec(`CREATE TABLE IF NOT EXISTS plugins (
    key         TEXT PRIMARY KEY,
    enabled     INTEGER,
    placement   TEXT DEFAULT '',
    slot        TEXT DEFAULT '',
    settings    TEXT DEFAULT '{}',
    sort        INTEGER DEFAULT 0,
    updated_at  TEXT
  )`);
  _schema = true;
}

const now = () => new Date().toISOString().replace('T', ' ').slice(0, 19);


function state(key) {
  const m = manifest(key);
  if (!m) return null;
  ensureSchema();
  let row = null;
  try {
    row = DB().open().prepare('SELECT * FROM plugins WHERE key=?').get(key);
  } catch (e) { row = null; }

  const enabled = row && row.enabled !== null && row.enabled !== undefined
    ? Number(row.enabled) === 1
    : !!m.enabledByDefault;

  let settings = {};
  try { settings = JSON.parse((row && row.settings) || '{}') || {}; } catch (e) { settings = {}; }

  return {
    ...m,
    enabled,
    
    slot: (row && row.slot) || m.placement.default,
    slotPos: (row && row.placement) || m.placement.slot || '',
    
    settings,
    schema: m.settings || [],
    sort: row ? Number(row.sort) || 0 : Number(m.placement.weight) || 100,
    
    configured: !!row,
  };
}


function all() {
  return manifests().map(m => state(m.key)).filter(Boolean);
}


function save(key, patch) {
  const m = manifest(key);
  if (!m) return { ok: false, err: '没有这个插件' };
  const p = patch || {};
  const cur = state(key);

  const enabled = p.enabled === undefined ? (cur.enabled ? 1 : 0) : (p.enabled ? 1 : 0);

  let slot = cur.slot;
  if (p.slot !== undefined && p.slot !== '') {
    if (!m.placement.allowed.includes(p.slot)) {
      return { ok: false, err: '「' + (m.name || key) + '」不支持放在这个位置' };
    }
    slot = p.slot;
  }
  if (!slot) slot = m.placement.default;

  
  let settings = { ...cur.settings };
  if (p.settings && typeof p.settings === 'object') {
    const allow = new Set((m.settings || []).map(x => x.k));
    for (const [k, v] of Object.entries(p.settings)) {
      if (allow.has(k)) settings[k] = typeof v === 'string' ? v.slice(0, 2000) : v;
    }
  }

  ensureSchema();
  const d = DB().open();
  const ex = d.prepare('SELECT key FROM plugins WHERE key=?').get(key);
  if (ex) {
    d.prepare('UPDATE plugins SET enabled=?, slot=?, settings=?, updated_at=? WHERE key=?')
      .run(enabled, slot, JSON.stringify(settings), now(), key);
  } else {
    d.prepare('INSERT INTO plugins (key,enabled,placement,slot,settings,sort,updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(key, enabled, m.placement.slot || '', slot, JSON.stringify(settings), Number(m.placement.weight) || 100, now());
  }
  return { ok: true, state: state(key) };
}


function install(key) {
  const m = manifest(key);
  if (!m) return { ok: false, err: '没有这个插件' };
  let mod;
  try { mod = require(path.join(DIR, m.dir, 'index.js')); }
  catch (e) { return { ok: false, err: '插件代码加载失败：' + (e && e.message) }; }

  if (typeof mod.install === 'function') {
    try { mod.install(DB().open()); }
    catch (e) { return { ok: false, err: '初始化失败：' + (e && e.message) }; }
  }
  
  ensureSchema();
  const d = DB().open();
  if (!d.prepare('SELECT key FROM plugins WHERE key=?').get(key)) {
    d.prepare('INSERT INTO plugins (key,enabled,placement,slot,settings,sort,updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(key, m.enabledByDefault ? 1 : 0, m.placement.slot || '', m.placement.default,
        '{}', Number(m.placement.weight) || 100, now());
  }
  return { ok: true };
}




function render(ctx, slot, opt) {
  const o = opt || {};
  if (!SLOTS[slot]) return '';
  const wantPos = String(o.pos || '');
  const limit = Number(o.limit) > 0 ? Number(o.limit) : 99;

  let list = [];
  try {
    list = manifests()
      .map(m => state(m.key))
      .filter(s => s && s.enabled && s.slot === slot)
      
      .filter(s => {
        if (!wantPos) return true;
        const allowed = IN_SLOT[slot];
        if (!allowed) return true;              
        return !s.slotPos || s.slotPos === wantPos;
      })
      .sort((a, b) => (a.sort - b.sort) || String(a.key).localeCompare(String(b.key)));
  } catch (e) {
    console.error('[plugins] 取插件列表失败 slot=' + slot + ' — ' + (e && e.message));
    return '';
  }

  const parts = [];
  for (const s of list.slice(0, limit)) {
    let html = '';
    try {
      const mod = require(path.join(DIR, s.dir, 'index.js'));
      if (typeof mod.render !== 'function') continue;
      html = mod.render({ ctx, slot, s, settings: s.settings });
    } catch (e) {
      
      console.error('[plugins] ' + s.key + ' 渲染失败（已跳过这一块）：' + (e && e.message));
      continue;
    }
    if (html && String(html).trim()) parts.push(String(html));
  }
  if (!parts.length) return '';            
  return `<div class="pl-slot" data-slot="${escAttr(slot)}"${wantPos ? ` data-pos="${escAttr(wantPos)}"` : ''}>`
    + parts.join('\n') + '</div>';
}

function escAttr(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}


function adminCards(ctx) {
  return render(ctx, 'admin:dashboard');
}


// ── 写入前检查钩子 ──────────────────────────────────────────────
// 插件除了「往前台塞一块 HTML」，还可以在**内容写入前**把关：
// 插件 index.js 导出同名函数（如 content.beforeSave），返回 {ok:false,err} 即拦下。
// 没装/关掉的插件不参与；钩子自己报错按放行处理（不让插件的 bug 堵住发文）。
function check(hook, data, ctx) {
  let list = [];
  try { list = all().filter(s => s && s.enabled); } catch (e) { list = []; }
  for (const s of list) {
    let mod;
    try { mod = require(path.join(DIR, s.dir, 'index.js')); } catch (e) { continue; }
    const fn = mod && mod[hook];
    if (typeof fn !== 'function') continue;
    let r;
    try { r = fn({ data: data || {}, ctx: ctx || {}, settings: s.settings || {}, s }); }
    catch (e) {
      console.error('[plugins] ' + s.key + ' 钩子 ' + hook + ' 执行出错（已放行）：' + (e && e.message));
      continue;
    }
    if (r && r.ok === false) {
      return {
        ok: false,
        err: String(r.err || '内容被拦截'),
        code: String(r.code || ''),
        plugin: s.key,
      };
    }
  }
  return { ok: true };
}


function slotLabel(s) {
  return (SLOTS[s] && SLOTS[s].where) || s || '(未设置)';
}
function slotList() { return Object.keys(SLOTS); }

module.exports = {
  SLOTS, IN_SLOT, slotList, slotLabel,
  manifests, manifest, state, all, save, install,
  render, adminCards, ensureSchema, check, DIR,
};
