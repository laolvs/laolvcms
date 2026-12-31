'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const MEDIA = require('./lib/media-name');

const WEBP = require('./lib/webp');

const DB = require('./lib/db');
const AUTH = require('./lib/auth');
const MD = require('./lib/md');
const TAG = require('./lib/tag-slug');   
const { t, tn } = require('./lib/i18n');
const T = require('./lib/time');
const L = require('./views/layout');
const CH = require('./lib/chrome');   
const ICONS = require('./lib/icons'); 
const LIST = require('./views/list');
const STATS = require('./lib/stats-cache');   
const TOPIC = require('./views/topic');
const ME = require('./views/me');
const PMVIEW = require('./views/pm');
const SOCIAL = require('./lib/social');
const MOD = require('./lib/mod');
const TRUST = require('./lib/trust');   
const WORDS = require('./lib/words');   

const POINTS = require('./lib/points');
const ADMINAPI = require('./lib/channel-api');
const PM = require('./lib/pm');
const QUOTA = require('./lib/quota');
const SEARCH = require('./lib/search');
const GUIDE = require('./lib/guide');
const VGUIDE = require('./views/guide');
const MAIL = require('./lib/mail');

const IMPORT = require('./lib/import');

const PLUGINS = require('./lib/plugins');

// 1.2.0 内核同级：同源/Host 白名单、统一限流、匿名页面缓存、请求上下文
const ORIGIN_CHECK = require('./lib/origin-check');
const RATE_GATE = require('./lib/rate-gate');
const PAGE_CACHE = require('./lib/page-cache');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3400);
const ORIGIN = (process.env.PUBLIC_ORIGIN || 'http://127.0.0.1:3400').replace(/\/$/, '');
const SITE_NAME = String(process.env.BBS_SITE_NAME || '').trim() || '论坛';
const BLOG = (process.env.BLOG_ORIGIN || 'https://laolv.org').replace(/\/$/, '');
const ACCOUNTD = AUTH.ACCOUNTD;

function cssOf(file) {
  try { return fs.readFileSync(path.join(__dirname, 'public', file), 'utf8') + '\n'; }
  catch (e) { return ''; }
}
const CSS = cssOf('tokens.css') + cssOf('blocks.css') + cssOf('shell.css')
  + fs.readFileSync(path.join(__dirname, 'public', 'bbs.css'), 'utf8') + CH.css(960);
const EDJS = fs.readFileSync(path.join(__dirname, 'public', 'editor.js'), 'utf8');

const FEJS = (() => {
  try { return fs.readFileSync(path.join(__dirname, 'public', 'feed.js'), 'utf8'); }
  catch (e) { console.warn('[bbs] 缺少 public/feed.js，滚动加载不会生效'); return ''; }
})();

const UPLOAD_DIR = path.join(__dirname, 'data', 'uploads');
const UPLOAD_MAX = 8 * 1024 * 1024;   

const JS = `
(function(){
  document.addEventListener('click', function(e){
    var a = e.target.closest('[data-quote]');
    if(!a) return;
    var box = document.getElementById('rt');
    if(!box) return;
    e.preventDefault();
    var floor = a.getAttribute('data-quote');
    var user = a.getAttribute('data-user') || '';
    var pre = '> ' + (user ? user + '：' : '') + '（见 ' + floor + ' 楼）\\n\\n';
    if(box.value.indexOf(pre) === 0) return;
    box.value = pre + box.value;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    box.scrollIntoView({block:'center'});
  });
  var SENDY = /发送|发布|提交|回复|保存|登录|注册/;
  document.querySelectorAll('form[method=post]').forEach(function(f){
    f.addEventListener('submit', function(e){
      var b = e.submitter || f.querySelector('button[type=submit]');
      if(!b || b.disabled) return;
      var n = b.getAttribute('name');
      if(n){
        var h = document.createElement('input');
        h.type='hidden'; h.name=n; h.value=b.value;
        f.appendChild(h);
      }
      b.disabled = true;
      if(SENDY.test(b.textContent || '')) b.textContent = '发送中…';
      else b.style.opacity = '.55';
    });
  });

  var ed = document.querySelector('.aeditor[data-live]');
  var pv = document.getElementById('btnPreview');
  if (ed) {
    var split = ed.querySelector('.aed-split');
    var ta = ed.querySelector('.aed-text');
    var out = ed.querySelector('.aed-prev');
    var timer = 0, seq = 0, last = null;

    function setOn(on) {
      if (!split || !out) return;
      split.classList.toggle('prev-on', on);
      if (pv) {
        pv.classList.toggle('on', on);
        pv.setAttribute('aria-expanded', on ? 'true' : 'false');
      }
      if (on) render();
    }

    function render() {
      if (!split || !out || !split.classList.contains('prev-on')) return;
      var v = ta ? ta.value : '';
      if (v === last) return;
      last = v;
      var my = ++seq;
      fetch('/api/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        credentials: 'same-origin',
        body: 'body=' + encodeURIComponent(v)
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (my !== seq) return;
        out.innerHTML = (j && j.ok && j.html) ? j.html : '';
      }).catch(function () {
        if (my !== seq) return;
        out.innerHTML = '<p class="muted">预览暂时不可用，发布后排版正常。</p>';
      });
    }

    if (window.matchMedia('(min-width: 901px)').matches
      && !ed.classList.contains('compact')) setOn(true);

    if (ta) ta.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(render, 450);
    });
    if (pv) pv.addEventListener('click', function () {
      setOn(!split.classList.contains('prev-on'));
    });
  }
})();
`;

const db = DB.db;


const PLUG_CTX = () => ({ db: () => db, MD, ORIGIN, BLOG, esc });

function esc(s) { return MD.esc(s); }


const BASE = String(process.env.BBS_BASE || '').replace(/\/+$/, '');

function mountOut(body) {
  if (!BASE || typeof body !== 'string') return body;
  return body
    .replace(/href="\/(?!bbs\/)/g, `href="${BASE}/`)
    .replace(/src="\/(?!bbs\/)/g, `src="${BASE}/`)
    .replace(/action="\/(?!bbs\/)/g, `action="${BASE}/`)
    .replace(/url\(\/(?!bbs\/)/g, `url(${BASE}/`)
    
    .replace(/(['"])\/(api|collect)\//g, `$1${BASE}/$2/`);
}

// 1.2.0 同款安全响应头（CSP 先 Report-Only，不拦现有内联脚本）
const SEC_HEADERS = {
  'x-frame-options': 'SAMEORIGIN',
  'content-security-policy': "frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'",
  'permissions-policy': 'geolocation=(), microphone=(), camera=(), interest-cohort=()',
  'cross-origin-opener-policy': 'same-origin-allow-popups',
  'cross-origin-resource-policy': 'same-site',
  'content-security-policy-report-only': "default-src 'self'; img-src 'self' data: https:; media-src 'self' https:; "
    + "style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'self'; "
    + "base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests",
};

function send(res, code, body, type, extra) {
  const st = Number(code) || 200;
  const out = mountOut(body == null ? '' : body);
  const buf = Buffer.isBuffer(out) ? out : Buffer.from(String(out), 'utf8');
  const h = Object.assign({
    'content-type': (type || 'text/html') + '; charset=utf-8',
    'content-length': buf.length,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
    ...SEC_HEADERS,
  }, extra || {});
  if (h.location) h.location = require('./lib/edge-guard').asciiLoc(h.location);
  if (BASE && h.location && /^\/(?!bbs\/)/.test(String(h.location))) {
    h.location = BASE + h.location;
  }
  // P1-2：弱 ETag + If-None-Match → 304（HTML 与静态资源都不必重传）
  if (st === 200) {
    const etag = 'W/"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"';
    if (!h.ETag && !h.etag) h.ETag = etag;
    const inm = String((res.req && res.req.headers && res.req.headers['if-none-match']) || '');
    if (inm && inm.split(',').some(t => t.trim() === h.ETag)) {
      res.writeHead(304, {
        'ETag': h.ETag,
        'Cache-Control': h['cache-control'] || 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        ...SEC_HEADERS,
      });
      res.end();
      return;
    }
    // P2-1：匿名 HTML 进页面缓存（由入口设置 res._pcKey）
    const isHtml = !type || /^text\/html/.test(String(type));
    if (isHtml && res._pcKey && !h['set-cookie']) {
      try { PAGE_CACHE.set(res._pcKey, { status: 200, headers: Object.assign({}, h), body: buf }); } catch (e) { }
    }
  }
  res.writeHead(st, h);
  res.end(buf);
}

function splitLang(p) {
  if (p === '/en' || p === '/en/' || p.startsWith('/en/')) {
    return { lang: 'en', rest: p.replace(/^\/en/, '') || '/' };
  }
  return { lang: 'zh', rest: p };
}
const pre = lang => lang === 'en' ? '/en' : '';


const PAGES_DIR = process.env.PAGES_DIR || path.join(__dirname, 'data', 'pages');
const PAGES = new Map();   
function staticPage(slug) {
  const now = Date.now();
  const hit = PAGES.get(slug);
  if (hit && now - hit.at < 60000) return hit.html;
  let html = null;
  try {
    html = fs.readFileSync(path.join(PAGES_DIR, slug + '.html'), 'utf8').trim() || null;
  } catch (e) { html = null; }
  PAGES.set(slug, { at: now, html });
  return html;
}

function render(req, res, o, code) {
  o.path = String(req.url || "/").slice(0, 300);
  if (o.me && o.me.username && o.unread === undefined) o.unread = SOCIAL.unread(o.me.username);
  if (o.me && o.me.username && o.pmUnread === undefined) o.pmUnread = PM.unread(o.me.username);
  const html = L.page(o).replace('%%INLINE_CSS%%', () => CSS).replace('%%INLINE_JS%%', () => JS);
  send(res, code || 200, html, 'text/html', { 'cache-control': 'no-cache' });
}

function nf(res, lang) {
  const html = L.page({
    lang,
    me: null,
    title: '页面不存在',
    main: `<div class="empty"><p class="empty-t">页面不存在</p>
      <p class="muted">地址可能已经变了，或者帖子被删了。</p>
      <a class="btn btn-primary btn-sm" href="${pre(lang)}/">回首页</a></div>`,
  }).replace('%%INLINE_CSS%%', () => CSS).replace('%%INLINE_JS%%', () => JS);
  send(res, 404, html);
}

function readBody(req, max) {
  return new Promise(resolve => {
    const chunks = [];
    let size = 0, over = false;
    req.on('data', d => {
      size += d.length;
      if (size > (max || 64 * 1024)) { over = true; req.destroy(); return; }
      chunks.push(d);
    });
    req.on('end', () => resolve(over ? '' : Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
}

function form(str) {
  const o = {};
  String(str || '').split('&').forEach(kv => {
    if (!kv) return;
    const i = kv.indexOf('=');
    const k = decodeURIComponent((i < 0 ? kv : kv.slice(0, i)).replace(/\+/g, ' '));
    const v = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' '));
    o[k] = v;
  });
  return o;
}

function sameOrigin(req) {
  // 唯一出口在 lib/origin-check.js：先要求 Host 在站内白名单，再比 Origin/Referer
  return ORIGIN_CHECK.sameOrigin(req);
}

const RATE_OFF = process.env.BBS_RATE_OFF === '1';
const rl = new Map();
function limited(key, ms) {
  if (RATE_OFF) return false;
  const now = Date.now();
  const last = rl.get(key) || 0;
  if (now - last < ms) return true;
  rl.set(key, now);
  if (rl.size > 5000) rl.clear();
  return false;
}

// 只信任来自本机/内网反代（Caddy / nginx）的连接上的 X-Real-IP / XFF 末位；
// 外网直连时忽略客户端自带的转发头（否则伪造 X-Real-IP 就能绕过限流）。
function isTrustedProxy(ip) {
  const s = String(ip || '').replace(/^::ffff:/, '');
  if (!s) return false;
  if (s === '::1' || s === '127.0.0.1') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return /^f[cd]/i.test(s);
  const a = Number(m[1]), b = Number(m[2]);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}
function ipOf(req) {
  const sock = String((req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
  if (isTrustedProxy(sock)) {
    const xr = String(req.headers['x-real-ip'] || '').trim();
    if (xr) return xr.replace(/^::ffff:/, '');
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];
    return sock;
  }
  return sock;
}

// 访问日志用的加盐 IP 短哈希：密钥优先 env SALT，否则 data/.salt（首次启动随机生成，0600）
const SALT = (() => {
  const v = String(process.env.SALT || '').trim();
  if (v) return v;
  try {
    const dir = path.dirname(String(process.env.BBS_DB || path.join(__dirname, 'data', 'bbs.db')));
    const f = path.join(dir, '.salt');
    try {
      const cur = fs.readFileSync(f, 'utf8').trim();
      if (cur.length >= 32) return cur;
    } catch (e) { }
    const nv = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(f, nv + '\n', { mode: 0o600 });
    console.log('[salt] 已生成数据目录 .salt（随机密钥，访问日志 ip_hash 用）');
    return nv;
  } catch (e) {
    console.error('[salt] 无法持久化随机密钥，使用进程内临时值：', e && e.message);
    return crypto.randomBytes(32).toString('hex');
  }
})();
function ipHash(req) {
  const ip = ipOf(req);
  if (!ip) return '';
  return crypto.createHash('sha256').update(ip + '|' + SALT).digest('hex').slice(0, 24);
}

function tooMany(res, info) {
  const msg = '请求太频繁了，请稍后再试。';
  const buf = Buffer.from(msg, 'utf8');
  res.writeHead(429, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    'Retry-After': String((info && info.retryAfter) || 60),
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(buf);
}

const TOPIC_SQL = `SELECT t.*, c.slug cat_slug, c.name cat_name, c.icon cat_icon
  FROM topics t JOIN categories c ON c.id=t.cat_id WHERE t.deleted_at=0 AND t.approved=1`;

const TOPIC_ALL = `SELECT t.*, c.slug cat_slug, c.name cat_name, c.icon cat_icon
  FROM topics t JOIN categories c ON c.id=t.cat_id WHERE t.id=?`;

function isAdmin(me) { return !!me && me.role === 'admin'; }
function sameUser(a, b) {
  return !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
}

function tagsFor(ids) {
  if (!ids.length) return {};
  const q = ids.map(() => '?').join(',');
  const rows = db.prepare(`SELECT tt.topic_id, tg.slug, tg.name FROM topic_tags tt
    JOIN tags tg ON tg.id=tt.tag_id WHERE tt.topic_id IN (${q})`).all(...ids);
  const m = {};
  rows.forEach(r => { (m[r.topic_id] = m[r.topic_id] || []).push({ slug: r.slug, name: r.name }); });
  return m;
}

function pageOf(qs) {
  const n = Number((new URLSearchParams(qs).get('page') || 1));
  return Math.max(1, Math.min(500, isFinite(n) ? Math.floor(n) : 1));
}


const TOPIC_FIRST = Math.max(5, Math.min(200, Number(process.env.BBS_TOPIC_FIRST || 20) || 20));

const TOPIC_WINDOW_MAX = Math.max(TOPIC_FIRST, Math.min(1000, Number(process.env.BBS_TOPIC_MAX || 200) || 200));
const SLICE_MAX = 50;


function firstFloorsOf(url) {
  if (url && String(url.searchParams.get('all') || '') === '1') return 0;
  const p = Number((url && url.searchParams.get('p')) || 0);
  if (!isFinite(p) || p <= TOPIC_FIRST) return TOPIC_FIRST;
  return Math.min(TOPIC_WINDOW_MAX, (Math.floor((p - 1) / TOPIC_FIRST) + 1) * TOPIC_FIRST);
}

const BBS_ADMIN_KEY = process.env.BBS_ADMIN_KEY || '';

function keyOk(req) {
  const got = String(req.headers['x-bbs-key'] || '');
  if (!got) return false;
  const a = Buffer.from(got);
  const b = Buffer.from(BBS_ADMIN_KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function modApi(req, res, rest, u) {
  const j = (code, obj) => send(res, code, JSON.stringify(obj), 'application/json',
    { 'cache-control': 'no-store' });

  if (!BBS_ADMIN_KEY) {
    console.warn('[bbs] BBS_ADMIN_KEY 未配置，/api/mod/* 已关闭');
    return j(503, { ok: false, err: '管理接口未启用' });
  }
  if (!keyOk(req)) return j(401, { ok: false, err: 'unauthorized' });

  const act = rest.slice('/api/mod/'.length);

  try {
    if (req.method === 'GET' || req.method === 'HEAD') {
      switch (act) {
        case 'summary': return j(200, { ok: true, data: MOD.summary() });
        
        case 'reports': return j(200, { ok: true, data: MOD.reportList(u.searchParams.get('status') || 'pending') });
        
        case 'trust': {
          const th = TRUST.thresholds();
          return j(200, {
            ok: true,
            ladder: TRUST.LADDER.map(x => ({
              level: x.lv, name: x.name, key: x.key,
              min: x.lv === 0 ? 0 : (th[x.lv] || x.min), maxLinks: x.links, note: x.note,
            })),
            dist: TRUST.distribution(),
          });
        }
        case 'pending': return j(200, { ok: true, data: MOD.pendingTopics(100) });
        
        case 'points': return j(200, {
          ok: true,
          rules: POINTS.rules(),
          actions: POINTS.ACTIONS.map(a => ({ key: a.key, name: a.name, max: a.max, note: a.note })),
          ladder: POINTS.ladder(),
          dist: POINTS.distribution(),
          top: POINTS.topUsers(20),
          achievements: POINTS.ACHIEVEMENTS.map(a => ({ key: a.key, name: a.name, icon: a.icon, hint: a.hint })),
        });
        
        case 'words': return j(200, {
          ok: true,
          data: WORDS.list(),
          levels: WORDS.LEVELS.map(k => ({ key: k, name: WORDS.LEVEL_NAME[k] })),
          queue: WORDS.queueList(100),
          queueCount: WORDS.queueCount(),
        });
        case 'bans': return j(200, { ok: true, data: MOD.banList() });
        case 'topics': return j(200, { ok: true, data: MOD.topicList(u.searchParams.get('q') || '', 100) });
        case 'cats': return j(200, { ok: true, data: MOD.categories() });
        case 'admin/topics': {
          const sp = u.searchParams;
          return j(200, { ok: true, data: MOD.adminTopicList({
            q: sp.get('q') || '', catId: sp.get('catId') || '', state: sp.get('state') || '',
            limit: sp.get('limit') || 40, offset: sp.get('offset') || 0,
          }) });
        }
        
        case 'admin/posts': {
          const sp = u.searchParams;
          return j(200, { ok: true, data: MOD.adminPostList({
            q: sp.get('q') || '', catId: sp.get('catId') || '',
            limit: sp.get('limit') || 40, offset: sp.get('offset') || 0,
          }) });
        }
        case 'admin/users': {
          const sp = u.searchParams;
          return j(200, { ok: true, data: MOD.forumUsers({
            q: sp.get('q') || '', limit: sp.get('limit') || 50, offset: sp.get('offset') || 0,
          }) });
        }
        case 'user': return j(200, { ok: true, data: MOD.userBundle(u.searchParams.get('name') || '', 20) });
        
        case 'modlog': {
          const sp = u.searchParams;
          const r = MOD.logList({ limit: sp.get('limit') || 30, offset: sp.get('offset') || 0 });
          return j(200, { ok: true, data: r.rows, total: r.total });
        }
        
        case 'orphans': {
          const sp = u.searchParams;
          return j(200, { ok: true, data: MOD.orphanList(sp.get('limit') || 50) });
        }
        default: return j(404, { ok: false, err: 'no such action' });
      }
    }
    if (req.method !== 'POST') return j(405, { ok: false, err: 'method not allowed' });

    let b = {};
    try { b = JSON.parse((await readBody(req)) || '{}'); } catch (e) { return j(400, { ok: false, err: 'bad json' }); }
    const by = String(b.by || '').slice(0, 120);
    const id = Number(b.id) || 0;

    switch (act) {
      case 'report/handle': {
        const act2 = String(b.action || '');
        
        if (act2 === 'pick') {
          const r = MOD.pickReport(id, by);
          return j(r.ok ? 200 : 400, r);
        }
        const r = MOD.handleReport(id, act2, by);
        return j(r.ok ? 200 : 400, r);
      }
      case 'topic/act': {
        const a = String(b.action || '');
        if (a === 'approve') { MOD.approveTopic(id, by); return j(200, { ok: true }); }
        if (a === 'reject') { MOD.rejectTopic(id, by); return j(200, { ok: true }); }
        
        const r = MOD.actTopic(id, a, { catId: Number(b.catId) || 0, by });
        return j(r.ok ? 200 : 400, r);
      }
      case 'post/act': {
        const r = MOD.actPost(id, String(b.action || ''), { by });
        return j(r.ok ? 200 : 400, r);
      }
      case 'ban': {
        const user = String(b.user || '').trim();
        if (!user) return j(400, { ok: false, err: '请填用户名' });
        const r = MOD.ban(user, Number(b.hours) || 0, b.reason, by);
        return j(200, { ok: true, data: r });
      }
      
      case 'word/add': {
        const r = WORDS.add(b.word, String(b.level || 'warn'), b.note);
        return j(r.ok ? 200 : 400, r);
      }
      case 'word/del': {
        const r = WORDS.del(b.id);
        MOD.log({ actor: by, action: 'word_del', targetKind: 'word', targetId: Number(b.id) || 0, note: '删除敏感词' });
        return j(200, r);
      }
      
      case 'review/approve': {
        const q = WORDS.queueGet(b.id);
        if (!q) return j(400, { ok: false, err: '这条待审已经不在了' });
        const maxFloor = db.prepare('SELECT COALESCE(MAX(floor),0) m FROM posts WHERE topic_id=?').get(q.topic_id).m;
        const floor = maxFloor + 1;
        const t0 = Math.floor(Date.now() / 1000);
        const pid = Number(db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,body_html,created_at) VALUES (?,?,?,?,?,?,?)')
          .run(q.topic_id, q.user_id, q.user_name, floor, q.body, MD.render(q.body), t0).lastInsertRowid);
        db.prepare('UPDATE topics SET replies=replies+1, last_at=?, last_user=? WHERE id=?').run(t0, q.user_name, q.topic_id);
        WORDS.queueDel(q.id);
        MOD.log({ actor: by, action: 'post_approve', targetKind: 'post', targetId: pid, topicId: q.topic_id,
          note: '待审回复通过（' + q.user_name + '，命中 ' + (q.hits || '—') + '）' });
        return j(200, { ok: true, postId: pid, floor });
      }
      case 'review/reject': {
        const q = WORDS.queueGet(b.id);
        if (!q) return j(400, { ok: false, err: '这条待审已经不在了' });
        WORDS.queueDel(q.id);
        MOD.log({ actor: by, action: 'post_reject', targetKind: 'post', targetId: 0, topicId: q.topic_id,
          note: '待审回复驳回（' + q.user_name + '，命中 ' + (q.hits || '—') + '）' });
        return j(200, { ok: true });
      }
      case 'unban': {
        const user = String(b.user || '').trim();
        if (!user) return j(400, { ok: false, err: '请填用户名' });
        return j(200, { ok: true, removed: MOD.unban(user, by) });
      }
      case 'setting': {
        
        if (b.reviewFirst === undefined && b.introTopic === undefined) {
          return j(400, { ok: false, err: '缺少要保存的项' });
        }
        if (b.reviewFirst !== undefined) {
          MOD.setSetting('review_first', Math.max(0, Math.min(50, Number(b.reviewFirst) || 0)));
        }
        if (b.introTopic !== undefined) {
          MOD.setSetting('intro_topic', Math.max(0, Number(b.introTopic) || 0));
        }
        return j(200, { ok: true, reviewFirst: MOD.reviewFirst(), introTopic: GUIDE.introTopicId() });
      }
      
      case 'trust': {
        const clamp = (v, dflt) => {
          const n = Number(v);
          if (!isFinite(n) || n < 0) return dflt;
          return Math.max(0, Math.min(10000, Math.floor(n)));
        };
        if (b.tl1 !== undefined) MOD.setSetting('trust_tl1', clamp(b.tl1, 10));
        if (b.tl2 !== undefined) MOD.setSetting('trust_tl2', clamp(b.tl2, 50));
        if (b.tl3 !== undefined) MOD.setSetting('trust_tl3', clamp(b.tl3, 200));
        const th = TRUST.thresholds();
        return j(200, { ok: true, thresholds: th, ladder: TRUST.LADDER.map(x => ({ level: x.lv, name: x.name, min: th[x.lv] || 0, maxLinks: x.links })) });
      }
      
      case 'points': {
        const applied = POINTS.saveRules(b);
        return j(200, {
          ok: true, applied, rules: POINTS.rules(),
          ladder: POINTS.ladder(), dist: POINTS.distribution(), top: POINTS.topUsers(20),
        });
      }
      
      case 'limit': {
        const clampInt = (v, dflt, min, max) => {
          const n = Number(v);
          if (!isFinite(n) || n < 0) return dflt;
          return Math.max(min, Math.min(max, Math.floor(n)));
        };
        if (b.topicPerHour !== undefined) MOD.setSetting('rl_topic_per_hour', clampInt(b.topicPerHour, 3, 0, 50));
        if (b.postPerMin !== undefined) MOD.setSetting('rl_post_per_min', clampInt(b.postPerMin, 5, 0, 60));
        if (b.newbieWaitMin !== undefined) MOD.setSetting('newbie_wait_min', clampInt(b.newbieWaitMin, 10, 0, 1440));
        return j(200, { ok: true, limits: QUOTA.snapshot() });
      }
      
      case 'mail': {
        const on = (v) => (Number(v) === 1 ? '1' : '0');
        if (b.notify_mail !== undefined) MOD.setSetting('notify_mail', on(b.notify_mail));
        if (b.notify_reply !== undefined) MOD.setSetting('notify_reply', on(b.notify_reply));
        if (b.notify_mention !== undefined) MOD.setSetting('notify_mention', on(b.notify_mention));
        return j(200, { ok: true });
      }

      case 'cat/create': {
        const r = MOD.createCategory(b);
        return j(r.ok ? 200 : 400, r);
      }
      case 'cat/update': {
        const r = MOD.updateCategory(id, b);
        return j(r.ok ? 200 : 400, r);
      }
      case 'cat/delete': {
        const r = MOD.deleteCategory(id);
        return j(r.ok ? 200 : 400, r);
      }
      case 'cat/move': {
        const r = MOD.moveCategory(id, Number(b.dir) || 0);
        return j(r.ok ? 200 : 400, r);
      }
      case 'user/purge': {
        const user = String(b.user || '').trim();
        if (!user) return j(400, { ok: false, err: '请填用户名' });
        return j(200, { ok: true, data: MOD.purgeUser(user) });
      }
      case 'topics/bulk': {
        const r = MOD.bulkTopics(b.ids, String(b.action || ''), by);
        return j(r.ok ? 200 : 400, r);
      }
      default: return j(404, { ok: false, err: 'no such action' });
    }
  } catch (e) {
    console.error('[bbs] mod-api', act, e && e.message);
    return j(500, { ok: false, err: '内部错误' });
  }
}

const ORDERS = {
  latest: 'ORDER BY t.pinned DESC, t.last_at DESC',
  new: 'ORDER BY t.created_at DESC',
  featured: 'ORDER BY t.digest DESC, t.likes DESC, t.last_at DESC',
  hot: 'ORDER BY t.replies DESC, t.views DESC, t.last_at DESC',
};
function sortOf(url) {
  const s = (url.searchParams.get('sort') || 'latest');
  return ORDERS[s] ? s : 'latest';
}

function homePage(req, res, lang, url) {
  const sort = sortOf(url);
  const order = ORDERS[sort];

  
  const HOME_N = LIST.HOME_FEED ? 5 : LIST.PER_PAGE;
  const total0 = LIST.HOME_FEED ? 0 : null;

  
  const ST = LIST.HOME_FEED ? STATS.counts(db, T.dayStart()) : null;
  const total = ST ? ST.topics
    : db.prepare('SELECT COUNT(*) c FROM topics WHERE deleted_at=0 AND approved=1').get().c;
  const pages = Math.max(1, Math.ceil(total / LIST.PER_PAGE));
  const p = pageOf(url.search);
  const topics = db.prepare(`${TOPIC_SQL} ${order} LIMIT ? OFFSET ?`)
    .all(HOME_N, (p - 1) * LIST.PER_PAGE);

  AUTH.whoami(req).then(async (me) => {
    
    let guideHtml = '';
    if (me) {
      let born = 0;
      if (!GUIDE.off(me.username)) {
        const pr = await AUTH.profile(me.id).catch(() => null);
        born = pr ? Number(pr.createdAt) || 0 : 0;
      }
      if (GUIDE.shouldShow(me.username, born)) {
        guideHtml = VGUIDE.card({
          lang,
          introTopicId: GUIDE.introTopicId(),
          cats: GUIDE.cats(5),
        });
      }
    }
    render(req, res, {
      lang, me,
      
      home: LIST.HOME_FEED,
      
      scripts: LIST.HOME_FEED ? '' : '<script src="/feed.js" defer></script>',
      
      chan: LIST.HOME_FEED ? 'home' : undefined,
      title: sort === 'latest' ? '' : t(lang, 'bbs.sort_' + sort),
      canonical: pre(lang) + '/',
      
      desc: (String(process.env.BBS_SITE_TAGLINE || '').trim()
        ? t(lang, 'bbs.tagline')
        : '') || (t(lang, 'bbs.forum') || '论坛') + ' · ' + (t(lang, 'bbs.tagline') || ''),
      main: (LIST.HOME_FEED
        ? LIST.homeTop({ lang, counts: { topics: ST.topics, replies: ST.posts }, me })
          
          + LIST.secHead({
            title: t(lang, 'bbs.latest_topics') || '论坛 · 最新主题',
            sub: t(lang, 'bbs.people_talking') || '有人在说话',
            moreHref: pre(lang) + '/forum',
            moreText: t(lang, 'bbs.all_topics') || '全部主题 →',
          })
        : ''      ) + guideHtml + LIST.listBody({
        lang, topics, page: p, total: LIST.HOME_FEED ? 1 : pages, count: total,
        base: pre(lang) + (LIST.HOME_FEED ? '/forum' : '/'), sort,
        moreUrl: LIST.HOME_FEED ? '' : pre(lang) + '/api/more?k=list&kind=forum&sort=' + sort,
        unread: me ? SOCIAL.unreadSet(me.username, topics) : null,
      }),
    });
  });
  void total0;
}


function forumPage(req, res, lang, url) {
  const sort = sortOf(url);
  const order = ORDERS[sort];
  const total = db.prepare('SELECT COUNT(*) c FROM topics WHERE deleted_at=0 AND approved=1').get().c;
  const pages = Math.max(1, Math.ceil(total / LIST.PER_PAGE));
  const p = pageOf(url.search);
  const topics = db.prepare(`${TOPIC_SQL} ${order} LIMIT ? OFFSET ?`)
    .all(LIST.PER_PAGE, (p - 1) * LIST.PER_PAGE);

  AUTH.whoami(req).then(me => {
    render(req, res, {
      lang, me,
      chan: 'bbs',
      
      homeHref: pre(lang) + '/forum',
      title: t(lang, 'bbs.forum') || '论坛',
      canonical: pre(lang) + '/forum',
      
      desc: t(lang, 'bbs.latest_topics') || '论坛 · 最新主题',
      scripts: '<script src="/feed.js" defer></script>',
      main: LIST.listBody({
        lang, topics, page: p, total: pages, count: total, sort,
        base: pre(lang) + '/forum',
        moreUrl: pre(lang) + '/api/more?k=list&kind=forum&sort=' + sort,
        heading: t(lang, 'bbs.forum') || '论坛',
        unread: me ? SOCIAL.unreadSet(me.username, topics) : null,
      }),
    });
  });
}

function catPage(req, res, lang, slug, url) {
  const ALIAS = { program: 'stat' };
  if (ALIAS[slug]) {
    const qs = url.search || '';
    return send(res, 301, '', 'text/html', { location: pre(lang) + '/category/' + ALIAS[slug] + qs });
  }
  const cat = db.prepare('SELECT * FROM categories WHERE slug=?').get(slug);
  if (!cat) return nf(res, lang);
  const sort = sortOf(url);
  const total = db.prepare('SELECT COUNT(*) c FROM topics WHERE cat_id=? AND deleted_at=0 AND approved=1').get(cat.id).c;
  const pages = Math.max(1, Math.ceil(total / LIST.PER_PAGE));
  const p = pageOf(url.search);
  const topics = db.prepare(`${TOPIC_SQL} AND t.cat_id=? ${ORDERS[sort]} LIMIT ? OFFSET ?`)
    .all(cat.id, LIST.PER_PAGE, (p - 1) * LIST.PER_PAGE);

  AUTH.whoami(req).then(me => {
    render(req, res, {
      lang, me, activeCat: slug,
      title: cat.name,
      canonical: pre(lang) + '/category/' + slug,
      desc: cat.descr,
      scripts: '<script src="/feed.js" defer></script>',
      main: LIST.listBody({
        lang, topics, cat, page: p, total: pages, count: total, sort,
        base: pre(lang) + '/category/' + slug, heading: cat.name,
        moreUrl: pre(lang) + '/api/more?k=list&kind=category&slug=' + encodeURIComponent(slug) + '&sort=' + sort,
        unread: me ? SOCIAL.unreadSet(me.username, topics) : null,
      }),
    });
  });
}

function tagPage(req, res, lang, slug, url) {
  const tag = db.prepare('SELECT * FROM tags WHERE slug=?').get(slug);
  if (!tag) return nf(res, lang);
  const sort = sortOf(url);
  const total = db.prepare(`SELECT COUNT(*) c FROM topics t JOIN topic_tags tt ON tt.topic_id=t.id
    WHERE tt.tag_id=? AND t.deleted_at=0 AND t.approved=1`).get(tag.id).c;
  const pages = Math.max(1, Math.ceil(total / LIST.PER_PAGE));
  const p = pageOf(url.search);
  const topics = db.prepare(`${TOPIC_SQL} AND t.id IN (SELECT topic_id FROM topic_tags WHERE tag_id=?)
    ${ORDERS[sort]} LIMIT ? OFFSET ?`).all(tag.id, LIST.PER_PAGE, (p - 1) * LIST.PER_PAGE);

  AUTH.whoami(req).then(me => {
    render(req, res, {
      lang, me, title: '#' + tag.name, activeNav: 'tags',
      canonical: pre(lang) + '/tag/' + slug,
      scripts: '<script src="/feed.js" defer></script>',
      main: LIST.listBody({
        lang, topics, page: p, total: pages, count: total, sort,
        base: pre(lang) + '/tag/' + slug, heading: '#' + tag.name,
        moreUrl: pre(lang) + '/api/more?k=list&kind=tag&slug=' + encodeURIComponent(slug) + '&sort=' + sort,
        unread: me ? SOCIAL.unreadSet(me.username, topics) : null,
      }),
    });
  });
}

function gonePage(req, res, lang, me, x) {
  const who = me ? esc(me.nickname || me.username) : '';
  const del = !!x.deleted_at;
  render(req, res, {
    lang, me,
    title: del ? '主题已删除' : '待审核',
    main: `<div class="empty"><p class="empty-t">${del ? '这条主题已被删除' : '这条主题还在等审核'}</p>
      <p class="muted">${del
        ? '如果不是你自己删的，可能是不符合社区规则被处理了。有疑问可以去「灌水与站务」问一句。'
        : '通过审核后其他人就能看到，不需要你再发一遍。'}</p>
      <a class="btn btn-primary btn-sm" href="${pre(lang)}/">回首页</a>
      <a class="btn btn-ghost btn-sm" href="${pre(lang)}/category/chat">去站务版块</a></div>`,
  }, del ? 410 : 200);
}

async function topicPage(req, res, lang, id, url) {
  const me = await AUTH.whoami(req);
  const x = db.prepare(TOPIC_ALL).get(id);
  if (!x) return nf(res, lang);

  const admin = isAdmin(me);
  const owner = me && sameUser(me.username, x.user_name);
  
  if (x.deleted_at && !admin) return gonePage(req, res, lang, me, x);
  if (!x.approved && !(admin || owner)) return nf(res, lang);

  const now = Math.floor(Date.now() / 1000);
  if (!x.deleted_at && x.approved) bumpView(x.id, ipOf(req), now);
  if (me && !x.deleted_at && x.approved) recordView(me.username, x.id, now, x.last_at);

  
  if (me && url && url.searchParams.get('p')) {
    try { SOCIAL.markReadAtFloor(me.username, x.id, url.searchParams.get('p')); } catch (e) {  }
  }

  
  const firstN = firstFloorsOf(url);
  const totalFloors = db.prepare('SELECT COUNT(*) c FROM posts WHERE topic_id=? AND deleted_at=0').get(x.id).c;
  const posts = db.prepare('SELECT * FROM posts WHERE topic_id=? AND deleted_at=0 ORDER BY floor'
    + (firstN ? ' LIMIT ?' : '')).all(...(firstN ? [x.id, firstN] : [x.id]));
  posts.forEach(p => { if (!p.body_html) p.body_html = MD.render(p.body); });

  const tm = tagsFor([x.id]);
  const tags = tm[x.id] || [];

  const isFav = me ? SOCIAL.isFav(me.username, x.id) : false;
  const reported = !!(url && url.searchParams.get('reported'));
  
  const pendingReply = !!(url && url.searchParams.get('pending'));
  const flash = reported
    ? `<div class="note-ok">${esc(t(lang, 'bbs.reported'))}</div>`
    : (pendingReply
      ? `<div class="note-ok">这条回复需要版主看过才会显示，已经收下了，不用再发一次。</div>`
      : '');

  
  const postIds = posts.map(p => p.id);
  const likedPosts = me ? SOCIAL.likedSet(me.username, postIds) : new Set();
  const likeCounts = SOCIAL.likeCounts(postIds);
  
  const canAccept = !!me && (admin || sameUser(me.username, x.user_name));

  
  const pointsMap = POINTS.badgesOfMany(posts.map(p => p.user_name));

  
  let solvedInfo = null;
  if (x.solved && Number(x.solved_post_id)) {
    const hit = posts.find(y => Number(y.id) === Number(x.solved_post_id));
    if (hit) solvedInfo = { floor: hit.floor, user: hit.user_name };
    else {
      const r = db.prepare('SELECT floor,user_name FROM posts WHERE id=? AND deleted_at=0').get(Number(x.solved_post_id));
      if (r) solvedInfo = { floor: r.floor, user: r.user_name };
    }
  }

  
  const more = (firstN && posts.length && posts.length < totalFloors) ? {
    url: pre(lang) + '/api/more?k=floors&id=' + x.id,
    after: posts[posts.length - 1].floor,
    shown: posts.length,
    total: totalFloors,
    allHref: pre(lang) + '/topic/' + x.id + '?all=1',
  } : null;

  render(req, res, {
    lang, me, activeCat: x.cat_slug,
    title: x.title,
    desc: MD.excerpt(posts[0] ? posts[0].body : '', 120),
    canonical: pre(lang) + '/topic/' + x.id,
    scripts: '<script src="/feed.js" defer></script>'
      + (me ? '<script src="/editor.js" defer></script>' : ''),
    main: flash + TOPIC.topicBody({
      lang, me, topic: x, posts, isFav, tags,
      canMod: admin,
      canAccept,
      likedPosts, likeCounts,
      pointsMap,
      solvedInfo, more,
      cats: admin ? MOD.categories() : null,
    }),
  });
}


async function apiMore(req, res, lang, u) {
  
  const shape = String(u.searchParams.get('k') || 'list');
  const now = Math.floor(Date.now() / 1000);

  if (shape === 'floors') {
    const id = Number(u.searchParams.get('id') || 0);
    if (!id) return jsonOut(res, 400, { ok: false, err: '缺少主题 id' });
    const me = await AUTH.whoami(req);
    const x = db.prepare(TOPIC_ALL).get(id);
    if (!x) return jsonOut(res, 404, { ok: false, err: '这条主题不存在' });
    const admin = isAdmin(me);
    if (x.deleted_at && !admin) return jsonOut(res, 410, { ok: false, err: '这条主题已被删除' });
    if (!x.approved && !(admin || (me && sameUser(me.username, x.user_name)))) {
      return jsonOut(res, 404, { ok: false, err: '这条主题不存在' });
    }
    
    const after = Math.max(0, Math.floor(Number(u.searchParams.get('after') || 0) || 0));
    const lim = Math.max(1, Math.min(SLICE_MAX,
      Math.floor(Number(u.searchParams.get('limit') || TOPIC_FIRST) || TOPIC_FIRST)));
    const rows = db.prepare('SELECT * FROM posts WHERE topic_id=? AND deleted_at=0 AND floor>? ORDER BY floor LIMIT ?')
      .all(id, after, lim);
    rows.forEach(p => { if (!p.body_html) p.body_html = MD.render(p.body); });
    const ids = rows.map(p => p.id);
    const o = {
      lang, me, topic: x,
      canMod: admin,
      canAccept: !!me && (admin || sameUser(me.username, x.user_name)),
      likedPosts: me ? SOCIAL.likedSet(me.username, ids) : new Set(),
      likeCounts: SOCIAL.likeCounts(ids),
      
      pointsMap: POINTS.badgesOfMany(rows.map(p => p.user_name)),
    };
    const last = rows.length ? rows[rows.length - 1].floor : after;
    const left = db.prepare('SELECT COUNT(*) c FROM posts WHERE topic_id=? AND deleted_at=0 AND floor>?')
      .get(id, last).c;
    return jsonOut(res, 200, {
      ok: true, html: rows.map(p => TOPIC.floorHtml(p, o)).join(''),
      after: last, got: rows.length, left, more: left > 0,
    });
  }

  
  const kind = String(u.searchParams.get('kind') || 'forum');
  const KINDS = { forum: 1, category: 1, tag: 1 };
  if (!KINDS[kind]) return jsonOut(res, 400, { ok: false, err: '不认识的列表类型' });
  const sort = sortOf(u);
  const page = pageOf(u.search);
  const me = await AUTH.whoami(req);
  const off = (page - 1) * LIST.PER_PAGE;
  let total = 0, topics = [];

  if (kind === 'category') {
    const cat = db.prepare('SELECT * FROM categories WHERE slug=?').get(String(u.searchParams.get('slug') || ''));
    if (!cat) return jsonOut(res, 404, { ok: false, err: '没有这个版块' });
    total = db.prepare('SELECT COUNT(*) c FROM topics WHERE cat_id=? AND deleted_at=0 AND approved=1').get(cat.id).c;
    topics = db.prepare(`${TOPIC_SQL} AND t.cat_id=? ${ORDERS[sort]} LIMIT ? OFFSET ?`)
      .all(cat.id, LIST.PER_PAGE, off);
  } else if (kind === 'tag') {
    const tag = db.prepare('SELECT * FROM tags WHERE slug=?').get(String(u.searchParams.get('slug') || ''));
    if (!tag) return jsonOut(res, 404, { ok: false, err: '没有这个标签' });
    total = db.prepare(`SELECT COUNT(*) c FROM topics t JOIN topic_tags tt ON tt.topic_id=t.id
      WHERE tt.tag_id=? AND t.deleted_at=0 AND t.approved=1`).get(tag.id).c;
    topics = db.prepare(`${TOPIC_SQL} AND t.id IN (SELECT topic_id FROM topic_tags WHERE tag_id=?)
      ${ORDERS[sort]} LIMIT ? OFFSET ?`).all(tag.id, LIST.PER_PAGE, off);
  } else {
    total = db.prepare('SELECT COUNT(*) c FROM topics WHERE deleted_at=0 AND approved=1').get().c;
    topics = db.prepare(`${TOPIC_SQL} ${ORDERS[sort]} LIMIT ? OFFSET ?`)
      .all(LIST.PER_PAGE, off);
  }

  const pages = Math.max(1, Math.ceil(total / LIST.PER_PAGE));
  const unread = me ? SOCIAL.unreadSet(me.username, topics) : null;
  const html = topics.map(x => LIST.topicRow({
    topic: x, lang, now, unread: !!(unread && unread.has(Number(x.id))),
  })).join('');
  return jsonOut(res, 200, { ok: true, html, page, pages, count: total, more: page < pages });
}

const viewSeen = new Map();
function bumpView(id, ip, now) {
  const key = id + '|' + ip;
  const last = viewSeen.get(key) || 0;
  if (now - last < 600) return;
  viewSeen.set(key, now);
  if (viewSeen.size > 20000) viewSeen.clear();
  db.prepare('UPDATE topics SET views = views + 1 WHERE id=?').run(id);
}

const viewWho = new Map();

function recordView(name, topicId, now, lastAt) {
  const u = String(name || '').trim();
  if (!u || !topicId) return;
  const key = u + '|' + topicId;

  let hasNew = true;
  try {
    const prev = db.prepare(
      'SELECT at FROM topic_views WHERE user_name=? COLLATE NOCASE AND topic_id=?'
    ).get(u, topicId);
    hasNew = !prev || Number(lastAt) > Number(prev.at);
  } catch (e) {  }

  const last = viewWho.get(key) || 0;
  if (!hasNew && now - last < 600) return;
  viewWho.set(key, now);
  if (viewWho.size > 20000) viewWho.clear();
  try {
    db.prepare(`INSERT INTO topic_views (user_name, topic_id, at) VALUES (?,?,?)
      ON CONFLICT(user_name, topic_id) DO UPDATE SET at=excluded.at`).run(u, topicId, now);
  } catch (e) {  }
}


function userPage(req, res, lang, name) {
  const who = String(name || '').trim().slice(0, 120);
  if (!who) return nf(res, lang);

  const topics = db.prepare(`${TOPIC_SQL} AND t.user_name=? COLLATE NOCASE ORDER BY t.created_at DESC LIMIT 30`).all(who);
  const posts = db.prepare(`SELECT p.id, p.floor, p.body, p.created_at, t.title, t.id AS tid
    FROM posts p JOIN topics t ON t.id=p.topic_id
    WHERE p.user_name=? COLLATE NOCASE AND p.deleted_at=0 AND p.floor>1
      AND t.deleted_at=0 AND t.approved=1
    ORDER BY p.created_at DESC LIMIT 15`).all(who);
  
  const agg = db.prepare(`SELECT
      (SELECT COUNT(*) FROM topics WHERE user_name=? COLLATE NOCASE AND deleted_at=0 AND approved=1) AS topics,
      (SELECT COUNT(*) FROM posts p JOIN topics t ON t.id=p.topic_id
        WHERE p.user_name=? COLLATE NOCASE AND p.deleted_at=0 AND p.floor>1 AND t.deleted_at=0) AS posts,
      (SELECT MAX(p.created_at) FROM posts p JOIN topics t ON t.id=p.topic_id
        WHERE p.user_name=? COLLATE NOCASE AND p.deleted_at=0 AND t.deleted_at=0) AS lastAt`).get(who, who, who);

  const tm = tagsFor(topics.map(x => x.id));
  topics.forEach(x => { x.tags = tm[x.id] || []; });

  AUTH.whoami(req).then(async me => {
    const nameUid = db.prepare('SELECT user_id FROM posts WHERE user_name=? COLLATE NOCASE AND user_id>0 LIMIT 1').get(who)
      || db.prepare('SELECT user_id FROM topics WHERE user_name=? COLLATE NOCASE AND user_id>0 LIMIT 1').get(who);
    const prof = nameUid && nameUid.user_id ? await AUTH.profile(nameUid.user_id) : null;

    const now = Math.floor(Date.now() / 1000);
    const mine = !!me && sameUser(me.username, who);
    
    if (!mine && !topics.length && !posts.length) return nf(res, lang);
    const pmHref = pre(lang) + '/messages/' + encodeURIComponent(who);
    const act = mine
      ? `<a class="btn btn-ghost btn-sm" href="${pre(lang)}/messages">${esc(t(lang, 'bbs.pm_my'))}</a>`
      : `<a class="btn btn-primary btn-sm" href="${me ? esc(pmHref) : '/login?back=' + encodeURIComponent(ORIGIN + pmHref)}">${esc(t(lang, 'bbs.pm_send'))}</a>`;

    const meta = [
      prof && prof.createdAt ? `${esc(t(lang, 'bbs.user_joined'))} ${esc(T.day(prof.createdAt))}` : '',
      `${esc(t(lang, 'bbs.topics'))} ${agg.topics}`,
      `${esc(t(lang, 'bbs.reply_word'))} ${agg.posts}`,
      agg.lastAt ? `${esc(t(lang, 'bbs.user_active'))} ${esc(T.rel(agg.lastAt, now))}` : '',
    ].filter(Boolean).join('<i>·</i>');

    const relRows = posts.map(p => `<li class="rel-row">
      <a class="rel-t" href="${pre(lang)}/topic/${p.tid}#p${p.floor}">${esc(p.title)}</a>
      <p class="rel-x">${esc(MD.excerpt(p.body, 120))}</p>
      <div class="rel-m"><time>${esc(T.rel(p.created_at, now))}</time><i>·</i><a href="${pre(lang)}/topic/${p.tid}#p${p.floor}">${esc(t(lang, 'bbs.floor', { n: p.floor }))}</a></div>
    </li>`).join('');

    
    const pt = POINTS.profileOf(who);
    const ptItems = pt.items.map(x => `<li>
        <span class="pt-n">${esc(x.name)}</span>
        <span class="pt-c">${esc(t(lang, 'bbs.points_unit', { count: x.count, unit: x.unit }))}</span>
        <b class="pt-s">+${x.sub}</b>
      </li>`).join('');
    const ptBadges = pt.badges.length
      ? pt.badges.map(b => `<span class="pt-badge" title="${esc(b.hint)}">${b.icon} ${esc(b.name)}</span>`).join('')
      : `<span class="muted">${esc(t(lang, 'bbs.points_none'))}</span>`;
    const ptNext = pt.nextLevel == null
      ? esc(t(lang, 'bbs.points_max'))
      : esc(t(lang, 'bbs.points_next', { n: pt.need, name: pt.nextName }));
    const ptCard = `<section class="pt-card" aria-label="${esc(t(lang, 'bbs.points'))}">
      <div class="pt-top">
        <span class="pt-score"><b>${pt.points}</b><i>${esc(t(lang, 'bbs.points'))}</i></span>
        <span class="lvl lvl-${pt.level}">${esc(pt.levelName)}</span>
        <span class="pt-next">${ptNext}</span>
      </div>
      ${pt.items.length ? `<h3 class="pt-h">${esc(t(lang, 'bbs.points_how'))}</h3>
      <ul class="pt-list">${ptItems}</ul>` : ''}
      <h3 class="pt-h">${esc(t(lang, 'bbs.points_badges'))}</h3>
      <div class="pt-badges">${ptBadges}</div>
    </section>`;

    render(req, res, {
      lang, me, title: who,
      canonical: pre(lang) + '/user/' + encodeURIComponent(who),
      main: `<div class="user-head">
        ${L.avatar(who, 56)}
        <div class="user-head-id">
          <h1>${esc(who)}</h1>
          <p class="user-head-meta">${meta}</p>
        </div>
        <div class="user-head-acts">${act}</div>
      </div>
      ${ptCard}
      <h2 class="sec-h">${esc(t(lang, 'bbs.topics'))} <em class="sec-n">${agg.topics}</em></h2>
      ${topics.length ? `<ol class="post-list">${topics.map(x => LIST.topicRow({ topic: x, lang, now })).join('')}</ol>` : `<p class="muted">${esc(t(lang, 'bbs.user_no_topics'))}</p>`}
      <h2 class="sec-h">${esc(t(lang, 'bbs.reply_word'))} <em class="sec-n">${agg.posts}</em></h2>
      ${posts.length ? `<ol class="post-list">${relRows}</ol>` : `<p class="muted">${esc(t(lang, 'bbs.user_no_replies'))}</p>`}`,
    });
  });
}

const SEARCH_CACHE = new Map();   
function apiSearch(res, u) {
  const q = String(u.searchParams.get('q') || '').trim().slice(0, 80);
  const limit = Math.min(20, Math.max(1, parseInt(u.searchParams.get('limit'), 10) || 6));
  const head = { 'cache-control': 'public, max-age=60' };
  if (!q) return send(res, 200, JSON.stringify({ ok: true, total: 0, items: [] }), 'application/json', head);

  const key = q + '|' + limit;
  const now = Date.now();
  const hit = SEARCH_CACHE.get(key);
  if (hit && now - hit.t < 30000) return send(res, 200, hit.body, 'application/json', head);

  const like = '%' + q.replace(/[%_]/g, '') + '%';
  const rows = db.prepare(`${TOPIC_SQL} AND (t.title LIKE ? OR t.id IN
    (SELECT topic_id FROM posts WHERE body LIKE ? AND deleted_at=0))
    ORDER BY t.last_at DESC LIMIT ?`).all(like, like, limit);
  const items = rows.map(x => ({
    title: x.title,
    href: '/topic/' + x.id,
    cat: x.cat_name,
    date: new Date(x.last_at * 1000).toISOString().slice(0, 10),
  }));
  const body = JSON.stringify({ ok: true, total: items.length, items });
  if (SEARCH_CACHE.size > 500) SEARCH_CACHE.clear();
  SEARCH_CACHE.set(key, { t: now, body });
  return send(res, 200, body, 'application/json', head);
}

function searchPage(req, res, lang, url) {
  const q = (url.searchParams.get('q') || '').trim();
  let topics = [];
  if (q) {
    
    topics = SEARCH.query(q, 50);
    const tm = tagsFor(topics.map(x => x.id));
    topics.forEach(x => { x.tags = tm[x.id] || []; });
  }
  AUTH.whoami(req).then(me => {
    const tabs = CH.searchTabs({ q, current: 'bbs', lang });

    render(req, res, {
      lang, me, title: q ? `搜索：${q}` : '搜索', activeNav: 'search', q,
      main: `<div class="list-head"><h1>搜索</h1></div>
        <form class="search-big" action="${pre(lang)}/search" method="get">
          <input name="q" type="search" value="${esc(q)}" placeholder="搜索主题与正文">
          <button class="btn btn-primary" type="submit">搜索</button>
        </form>
        ${tabs}
        ${q ? (topics.length
          ? `<p class="search-note">论坛里找到 ${topics.length >= 50 ? '前 50' : topics.length} 条与「${esc(q)}」相关的主题</p>
             <ol class="post-list">${topics.map(x => LIST.topicRow({
               topic: x, lang, now: Math.floor(Date.now() / 1000),
               titleHtml: SEARCH.titleHit(x.title, q) ? SEARCH.highlight(x.title, q) : '',
               hit: SEARCH.snippet(x.hit_body || '', q),
             })).join('')}</ol>`
          : `<div class="empty" style="margin-top:14px"><p class="empty-t">论坛里没有「${esc(q)}」</p>
             <p class="muted">换个词试试，或者去上面的频道里搜一次。</p></div>`)
        : ''}`,
    });
  });
}

function newPage(req, res, lang, url) {
  AUTH.whoami(req).then(me => {
    if (!me) return send(res, 302, '', 'text/html', {
      location: '/login?back=' + encodeURIComponent(pre(lang) + '/new-topic'),
      'set-cookie': '',
    });
    const cats = db.prepare('SELECT * FROM categories ORDER BY sort').all();
    const sel = url.searchParams.get('cat') || (cats[0] && cats[0].slug) || '';
    const ver = String(url.searchParams.get('ver') || '').replace(/[^\w.\-]/g, '').slice(0, 20);
    const tagSlug = String(url.searchParams.get('tag') || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40);
    const prefill = ver ? `程序版本：${ver}\n系统：\n\n` : '';
    render(req, res, {
      lang, me, title: '发新帖',
      scripts: '<script src="/editor.js" defer></script>',
      main: `<div class="list-head"><h1>${esc(t(lang, 'bbs.new_topic'))}</h1></div>
        <form class="compose" method="post" action="${pre(lang)}/new">
          <label class="fld"><span>版块</span>
            <select name="cat">${cats.map(c => `<option value="${esc(c.slug)}"${c.slug === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
          </label>
          ${tagSlug ? `<input type="hidden" name="tag" value="${esc(tagSlug)}"><p class="compose-tag">${esc(t(lang, 'bbs.auto_tag_pre'))} <b>${esc(tagSlug)}</b>${esc(t(lang, 'bbs.auto_tag_post'))}</p>` : ''}
          <label class="fld"><span>标题</span>
            <input name="title" maxlength="80" required placeholder="一句话说清楚问题，别写「求助」两个字">
          </label>
          <label class="fld"><span>正文</span>
            <div class="aeditor" data-live>
              <div class="aed-bar" data-bar></div>
              <div class="aed-split">
                <textarea class="aed-text" id="fBody" name="body" required
                  data-stat="edStat" placeholder="环境、版本、做了什么、看到什么、完整报错。&#10;&#10;可以直接粘贴或拖入截图，会自动压缩后上传。">${esc(prefill)}</textarea>
                <div class="aed-prev md" id="previewBox" aria-live="polite"></div>
              </div>
            </div>
          </label>
          <div class="reply-ft">
            <span class="aed-stat" id="edStat">0 字</span>
            <span class="muted small">支持 Markdown，可直接粘贴截图</span>
            <button type="button" class="btn btn-ghost btn-sm" id="btnPreview"
              aria-controls="previewBox" aria-expanded="true">切换预览</button>
            <button class="btn btn-primary" type="submit">发布</button>
          </div>
        </form>`,
    });
  });
}

function safeBack(v, dflt) {
  const t = String(v || '').trim();
  if (t === '/') return t;
  return /^\/[^\/\\]/.test(t) ? t : dflt;
}

async function notifPage(req, res, lang, u) {
  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + '/account/notifications'),
    });
  }
  const page = Math.max(1, Number(u.searchParams.get('page') || 1) || 1);
  const now = Math.floor(Date.now() / 1000);
  const total = SOCIAL.total(me.username);
  const items = SOCIAL.list(me.username, ME.PER_PAGE, (page - 1) * ME.PER_PAGE);

  
  const unreadIds = SOCIAL.unreadIds(me.username);

  render(req, res, {
    lang, me, title: t(lang, 'bbs.notif'), activeNav: 'notif', noindex: true,
    main: ME.notifPage({ lang, items, unreadIds, now, total, page }),
  });
  SOCIAL.markAllRead(me.username); 
}

async function favPage(req, res, lang, u) {
  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + '/account/favorites'),
    });
  }
  const page = Math.max(1, Number(u.searchParams.get('page') || 1) || 1);
  const now = Math.floor(Date.now() / 1000);
  const total = SOCIAL.favCount(me.username);
  const topics = SOCIAL.favList(me.username, ME.PER_PAGE, (page - 1) * ME.PER_PAGE);
  render(req, res, {
    lang, me, title: t(lang, 'bbs.my_favs'), activeNav: 'fav', noindex: true,
    main: ME.favPage({ lang, topics, now, total, page }),
  });
}

async function doFav(req, res, lang, tid) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + '/topic/' + tid),
    });
  }
  const f = form(await readBody(req));
  const back = safeBack(f.back, pre(lang) + '/topic/' + tid);
  if (!db.prepare('SELECT 1 x FROM topics WHERE id=? AND deleted_at=0').get(tid)) return nf(res, lang);
  SOCIAL.toggleFav(me.username, tid);
  send(res, 302, '', 'text/html', { location: back });
}

const PM_LOGIN_BACK = (lang, sub) => '/login?back=' + encodeURIComponent(ORIGIN + pre(lang) + (sub || '/messages'));


async function doLike(req, res, lang, pid) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const p = db.prepare('SELECT id, topic_id, floor FROM posts WHERE id=? AND deleted_at=0').get(pid);
  if (!p) return nf(res, lang);
  const anchor = '/topic/' + p.topic_id + '#p' + p.floor;

  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + anchor),
    });
  }
  const f = form(await readBody(req));
  
  const backPath = String(safeBack(f.back, '/topic/' + p.topic_id)).replace(/#.*$/, '');
  const back = pre(lang) + backPath.replace(pre(lang), '') + '#p' + p.floor;
  const r = SOCIAL.toggleLike(me.username, pid);
  if (!r.ok && r.err && r.err !== 'self') {
    return send(res, 400, r.err, 'text/plain; charset=utf-8');
  }
  send(res, 302, '', 'text/html', { location: back });
}


async function doAccept(req, res, lang, tid) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + '/topic/' + tid),
    });
  }
  const f = form(await readBody(req));
  const postId = Number(f.post || 0) || 0;
  const x = db.prepare('SELECT * FROM topics WHERE id=? AND deleted_at=0').get(tid);
  if (!x) return nf(res, lang);

  
  const floorOf = postId
    ? (db.prepare('SELECT floor FROM posts WHERE id=? AND topic_id=?').get(postId, tid) || {}).floor || 0
    : 0;
  const back = pre(lang) + '/topic/' + tid + (floorOf ? '#p' + floorOf : '');

  const admin = isAdmin(me);
  
  const unmark = postId
    ? (Number(x.solved_post_id) === postId && !!x.solved)
    : !!x.solved;
  const r = unmark
    ? SOCIAL.unacceptAnswer(tid, me.username, admin)
    : SOCIAL.acceptAnswer(tid, postId, me.username, admin);
  if (!r.ok) return send(res, 403, String(r.err || '操作失败'), 'text/plain; charset=utf-8');
  
  MOD.log({
    actor: me.username, action: unmark ? 'unaccept' : 'accept',
    targetKind: 'topic', targetId: tid, topicId: tid,
    note: postId ? postId + ' 楼层' : '只标已解决',
  });
  send(res, 302, '', 'text/html', { location: back });
}

async function pmInbox(req, res, lang, u) {
  const me = await AUTH.whoami(req);
  if (!me) return send(res, 302, '', 'text/html', { location: PM_LOGIN_BACK(lang, '/messages') });

  const to = String(u.searchParams.get('to') || '').trim();
  if (to && PM.validName(to) && !PM.sameUser(me.username, to)) {
    return send(res, 302, '', 'text/html', { location: pre(lang) + '/messages/' + encodeURIComponent(to) });
  }

  const now = Math.floor(Date.now() / 1000);
  const unread = PM.unread(me.username);
  render(req, res, {
    lang, me, title: t(lang, 'bbs.pm'), pmUnread: unread, noindex: true,
    main: PMVIEW.inboxPage({ lang, items: PM.threads(me.username, 40), now, unread }),
  });
}

async function pmThread(req, res, lang, peer, u) {
  const me = await AUTH.whoami(req);
  const href = pre(lang) + '/messages/' + encodeURIComponent(peer);
  if (!me) return send(res, 302, '', 'text/html', { location: PM_LOGIN_BACK(lang, '/messages/' + encodeURIComponent(peer)) });
  if (!PM.validName(peer)) return nf(res, lang);

  const now = Math.floor(Date.now() / 1000);
  if (PM.sameUser(me.username, peer)) {
    return render(req, res, {
      lang, me, title: t(lang, 'bbs.pm'), noindex: true,
      main: `<div class="empty"><p class="empty-t">${esc(t(lang, 'bbs.pm_self'))}</p>
        <p class="muted">${esc(t(lang, 'bbs.pm_pick'))}</p>
        <a class="btn btn-primary btn-sm" href="${pre(lang)}/messages">${esc(t(lang, 'bbs.pm_back'))}</a></div>`,
    });
  }

  const items = PM.thread(me.username, peer, 200);

  const known = !!db.prepare(`SELECT 1 x FROM posts WHERE user_name=? COLLATE NOCASE LIMIT 1`).get(peer);
  const hint = (!known && !items.length) ? t(lang, 'bbs.pm_unknown') : '';

  PM.markRead(me.username, peer);
  const unread = PM.unread(me.username);

  const errKey = String(u.searchParams.get('e') || '');
  const notice = errKey && { self: 'bbs.pm_self', long: 'bbs.pm_too_long', name: 'bbs.pm_bad_name', body: 'bbs.pm_thread_empty', fast: 'bbs.pm_too_fast' }[errKey];

  render(req, res, {
    lang, me, title: peer + ' · ' + t(lang, 'bbs.pm'), pmUnread: unread, noindex: true,
    main: PMVIEW.threadPage({
      lang, me, peer, items, now, unread,
      items2: PM.threads(me.username, 40),
      hint,
      notice: notice ? t(lang, notice) : '',
    }),
  });
}

async function pmSend(req, res, lang, peer) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  const href = pre(lang) + '/messages/' + encodeURIComponent(peer);
  if (!me) return send(res, 302, '', 'text/html', { location: PM_LOGIN_BACK(lang, '/messages/' + encodeURIComponent(peer)) });
  const banned = MOD.activeBan(me.username);
  if (banned) return send(res, 403, banMsg(lang, banned), 'text/plain; charset=utf-8');

  if (limited('pm:' + me.username.toLowerCase(), 5000)) {
    return send(res, 302, '', 'text/html', { location: addQuery(href, 'e=fast') });
  }

  const f = form(await readBody(req, 32 * 1024));
  const r = PM.send({ from: me.username, to: peer, body: f.body });
  if (!r.ok) {
    const code = r.err === 'self' ? 'self' : r.err === 'long' ? 'long' : r.err === 'name' ? 'name' : 'body';
    return send(res, 302, '', 'text/html', { location: addQuery(href, 'e=' + code) });
  }
  
  try {
    MAIL.enqueue({
      to: peer, kind: 'pm',
      toName: peer,
      title: `${me.username} 给你发了私信`,
      line1: `${me.username} 给你发了一条私信：`,
      line2: '（正文不放进邮件，点下面的按钮去论坛看）',
      path: '/messages/' + encodeURIComponent(me.username),
    });
  } catch (e) {  }
  send(res, 302, '', 'text/html', { location: href + '#pm-end' });
}


async function notifyPage(req, res, lang, u) {
  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + '/account/notify'),
    });
  }
  const st = MAIL.status();
  render(req, res, {
    lang, me, title: '邮件通知', activeNav: 'notif', noindex: true,
    main: ME.notifyPage({
      lang,
      pref: MAIL.prefOf(me.username),
      mailOn: st.on,
      mailStatus: st,
      saved: !!(u && u.searchParams.get('saved')),
    }),
  });
}


async function doGuideOff(req, res, lang) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) return send(res, 302, '', 'text/html', { location: '/login' });
  GUIDE.setOff(me.username);
  send(res, 302, '', 'text/html', { location: pre(lang) + '/' });
}

async function doNotifyPref(req, res, lang) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) {
    return send(res, 302, '', 'text/html', {
      location: pre(lang) + '/login?back=' + encodeURIComponent(ORIGIN + '/account/notify'),
    });
  }
  const f = form(await readBody(req, 8 * 1024));
  
  MAIL.setPref(me.username, {
    mail_reply: f.mail_reply ? 1 : 0,
    mail_mention: f.mail_mention ? 1 : 0,
    mail_pm: f.mail_pm ? 1 : 0,
  });
  send(res, 302, '', 'text/html', { location: pre(lang) + '/account/notify?saved=1' });
}

async function pmDelete(req, res, lang, peer) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) return send(res, 302, '', 'text/html', { location: PM_LOGIN_BACK(lang, '/messages') });
  PM.hide(me.username, peer);
  send(res, 302, '', 'text/html', { location: pre(lang) + '/messages' });
}

const REASON_LABEL = {
  ad: '广告、拉群、卖课',
  spam: '垃圾内容、刷屏',
  abuse: '人身攻击、辱骂',
  other: '其它',
};

function addQuery(u, kv) {
  const s = String(u || '/');
  const i = s.indexOf('#');
  const p0 = i < 0 ? s : s.slice(0, i);
  const hash = i < 0 ? '' : s.slice(i);
  return p0 + (p0.includes('?') ? '&' : '?') + kv + hash;
}

async function reportPage(req, res, lang, u, rawUrl) {
  const me = await AUTH.whoami(req);
  const kind = u.searchParams.get('kind') === 'topic' ? 'topic' : 'post';
  const id = Number(u.searchParams.get('id') || 0) || 0;
  const back = safeBack(u.searchParams.get('back'), pre(lang) + '/');

  let target = null;
  let topicId = 0;
  if (kind === 'topic') {
    target = db.prepare('SELECT id,title,user_name,created_at FROM topics WHERE id=? AND deleted_at=0').get(id);
    if (target) topicId = target.id;
  } else {
    target = db.prepare(`SELECT p.id, p.floor, p.body, p.user_name, p.created_at, t.id AS tid, t.title
      FROM posts p JOIN topics t ON t.id=p.topic_id
      WHERE p.id=? AND p.deleted_at=0 AND t.deleted_at=0`).get(id);
    if (target) topicId = target.tid;
  }
  if (!target) return nf(res, lang);

  if (!me) {
    const here = ORIGIN + (rawUrl || '/report');
    return send(res, 302, '', 'text/html', { location: '/login?back=' + encodeURIComponent(here) });
  }
  if (sameUser(me.username, target.user_name)) {
    return render(req, res, {
      lang, me, title: '举报',
      main: `<div class="empty"><p class="empty-t">这是你自己发的</p>
        <p class="muted">要改内容可以联系管理员；要删的话，管理员能在后台删掉。</p>
        <a class="btn btn-primary btn-sm" href="${esc(back)}">回去</a></div>`,
    });
  }

  const excerpt = kind === 'post'
    ? `<p class="rp-quote">${esc(MD.excerpt(target.body, 160))}</p>`
    : '';

  render(req, res, {
    lang, me, title: '举报',
    main: `<div class="list-head"><h1>举报</h1></div>
      <form class="report-form" method="post" action="${pre(lang)}/report">
        <input type="hidden" name="kind" value="${kind}">
        <input type="hidden" name="id" value="${target.id}">
        <input type="hidden" name="back" value="${esc(back)}">
        <div class="rp-target">
          <p class="rp-what">${kind === 'post' ? `第 ${target.floor} 楼 · ${esc(target.user_name)}` : `主题 · ${esc(target.user_name)}`}</p>
          <a class="rp-title" href="${pre(lang)}/topic/${topicId}">${esc(target.title)}</a>
          ${excerpt}
        </div>
        <fieldset class="rp-reasons">
          <legend>哪里有问题</legend>
          ${Object.entries(REASON_LABEL).map(([k, v], i) => `<label class="rp-r">
            <input type="radio" name="reason" value="${k}"${i === 0 ? ' checked' : ''}> <span>${esc(v)}</span>
          </label>`).join('')}
        </fieldset>
        <label class="fld"><span>补充说明（可选）</span>
          <textarea name="note" rows="3" maxlength="500" placeholder="一句话说明情况就行"></textarea>
        </label>
        <div class="reply-ft">
          <span class="muted small">举报会进管理员队列，处理完不会有回复通知。</span>
          <span class="rp-acts">
            <a class="btn btn-ghost" href="${esc(back)}">取消</a>
            <button class="btn btn-primary" type="submit">提交举报</button>
          </span>
        </div>
      </form>`,
  });
}

async function doReport(req, res, lang) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) return send(res, 302, '', 'text/html', { location: '/login' });
  if (limited('report:' + ipOf(req), 3000)) {
    return send(res, 429, '提交得太频繁了，稍等几秒。', 'text/plain; charset=utf-8');
  }
  const f = form(await readBody(req));
  const back = safeBack(f.back, pre(lang) + '/');
  const r = MOD.addReport({
    kind: f.kind, targetId: Number(f.id || 0),
    reporter: me.username, reason: f.reason, note: f.note,
  });
  if (!r.ok) {
    return send(res, 400, String(r.err || '举报没提交上'), 'text/plain; charset=utf-8');
  }
  send(res, 302, '', 'text/html', { location: addQuery(back, 'reported=1') });
}

async function doMod(req, res, lang, tid) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!isAdmin(me)) return send(res, 403, '需要管理员权限', 'text/plain; charset=utf-8');

  const f = form(await readBody(req));
  const home = pre(lang) + '/';
  const back = safeBack(f.back, pre(lang) + '/topic/' + tid);
  const action = String(f.action || '');

  let r = { ok: true };
  let to = back;

  
  const by = me.username;
  if (action === 'delpost') {
    r = MOD.actPost(Number(f.post || 0), 'delete', { by });
  } else if (action === 'approve') {
    MOD.approveTopic(tid, by);
  } else if (action === 'reject') {
    MOD.rejectTopic(tid, by);
    to = home;
  } else if (action === 'delete') {
    r = MOD.actTopic(tid, 'delete', { by });
    to = home;          
  } else {
    r = MOD.actTopic(tid, action, { catId: Number(f.cat || 0), by });
  }

  if (!r.ok) return send(res, 400, String(r.err || '操作失败'), 'text/plain; charset=utf-8');
  send(res, 302, '', 'text/html', { location: to });
}

function banMsg(lang, b) {
  const when = b.until
    ? new Date(b.until * 1000).toLocaleString('zh-CN', { hour12: false }).slice(0, 16)
    : '永久';
  return lang === 'en'
    ? `Your account is muted${b.until ? ' until ' + when : ' permanently'}.${b.reason ? ' Reason: ' + b.reason : ''}`
    : `你的账号被禁言${b.until ? '到 ' + when : '（永久）'}。${b.reason ? '原因：' + b.reason : ''}`;
}


const UP_RE = /^\/(?:uploads|up)\/(\d{6})\/([\p{L}\p{N}-]{1,70}\.(?:webp|png|jpg|jpeg|gif))$/u;
const UP_MIME = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif' };

function jsonOut(res, code, obj) {
  return send(res, code, JSON.stringify(obj), 'application/json',
    { 'cache-control': 'no-store' });
}

function readRaw(req, max) {
  return new Promise(resolve => {
    const chunks = [];
    let size = 0, over = false;
    req.on('data', d => {
      size += d.length;
      if (size > max) { over = true; req.destroy(); return; }
      chunks.push(d);
    });
    req.on('end', () => resolve(over ? null : Buffer.concat(chunks)));
    req.on('error', () => resolve(null));
  });
}

function sniffImage(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF'
    && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.slice(0, 4).toString('latin1') === 'GIF8') return 'gif';
  return '';
}

async function apiUpload(req, res) {
  if (!sameOrigin(req)) return jsonOut(res, 403, { ok: false, err: '来源不明' });
  const me = await AUTH.whoami(req);
  if (!me) return jsonOut(res, 401, { ok: false, err: '请先登录' });
  const banned = MOD.activeBan(me.username);
  if (banned) return jsonOut(res, 403, { ok: false, err: banMsg('zh', banned) });
  if (limited('up:' + ipOf(req), 1000)) {
    return jsonOut(res, 429, { ok: false, err: '传得太快了，稍等一下' });
  }

  const buf = await readRaw(req, UPLOAD_MAX);
  if (!buf) return jsonOut(res, 413, { ok: false, err: '图片超过 8MB' });
  const kind = sniffImage(buf);
  if (!kind) return jsonOut(res, 400, { ok: false, err: '这不是图片（只收 png/jpg/gif/webp）' });

  
  const w = await WEBP.toWebp(buf, kind);
  WEBP.noteIfFailed(w, 'bbs upload');

  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const q = new URL(req.url, 'http://local').searchParams;
  const ctx = {
    name: q.get('name') || '',
    alt: q.get('alt') || '',
    title: q.get('title') || '',
  };
  const dir = path.join(UPLOAD_DIR, ym);
  let put;
  try {
    put = MEDIA.place(dir, MEDIA.nameFor(ctx, w.buf, w.ext), w.buf);
  } catch (e) {
    console.error('[bbs] upload write', e && e.message);
    return jsonOut(res, 500, { ok: false, err: '保存失败，稍后再试' });
  }
  return jsonOut(res, 200, {
    ok: true, url: '/uploads/' + ym + '/' + put.name, name: put.name,
    bytes: w.buf.length, reused: put.reused,
    alt: MEDIA.altFor(ctx),
    
    webp: w.converted, ext: w.ext, before: w.before, after: w.after,
  });
}

async function apiPreview(req, res) {
  if (!sameOrigin(req)) return jsonOut(res, 403, { ok: false, err: '来源不明' });
  const f = form(await readBody(req, 200 * 1024));
  const src = String(f.body || '').slice(0, 20000);
  return jsonOut(res, 200, { ok: true, html: MD.render(src) });
}

function serveUpload(res, rest) {
  const m = rest.match(UP_RE);
  if (!m) return false;
  const ext = m[2].split('.').pop();
  fs.readFile(path.join(UPLOAD_DIR, m[1], m[2]), (e, buf) => {
    if (e) return send(res, 404, 'not found', 'text/plain');
    send(res, 200, buf, UP_MIME[ext], {
      'content-type': UP_MIME[ext],
      'cache-control': 'public, max-age=31536000, immutable',
      // 用户上传的图片单独直出：即使被塞进 SVG/HTML 之类也当不了页面执行；允许跨站引用（图床语义）
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'cross-origin-resource-policy': 'cross-origin',
    });
  });
  return true;
}

async function doNew(req, res, lang) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) return send(res, 302, '', 'text/html', { location: '/login' });
  const banned = MOD.activeBan(me.username);
  if (banned) return send(res, 403, banMsg(lang, banned), 'text/plain; charset=utf-8');
  
  if (limited('new:' + ipOf(req) + ':' + me.username, 10 * 1000)) {
    return send(res, 429, '刚提交过一次，10 秒后再试。', 'text/plain; charset=utf-8');
  }

  
  const admin = isAdmin(me);
  let born = 0;
  if (!admin && QUOTA.rules.newbieWaitMin() > 0) {
    const pr = await AUTH.profile(me.id).catch(() => null);
    born = pr ? Number(pr.createdAt) || 0 : 0;
  }
  const q = QUOTA.checkTopic(me.username, { createdAt: born, isAdmin: admin });
  if (!q.ok) return send(res, 429, q.msg, 'text/plain; charset=utf-8');

  const f = form(await readBody(req));
  const title = String(f.title || '').trim().slice(0, 80);
  const body = String(f.body || '').trim().slice(0, 20000);
  const cat = db.prepare('SELECT * FROM categories WHERE slug=?').get(String(f.cat || ''));
  if (!cat || title.length < 4 || body.length < 2) {
    return send(res, 400, '版块/标题/正文不合法（标题至少 4 个字）', 'text/plain');
  }
  
  const tv = TRUST.checkLinks(me.username, title + '\n' + body, admin);
  if (!tv.ok) return send(res, 403, tv.msg, 'text/plain; charset=utf-8');
  
  const wc = WORDS.scan(title + '\n' + body);
  if (wc.level === 'block') {
    return send(res, 403,
      '这条内容里有不能发表的内容：' + wc.words.filter(x => x.level === 'block').map(x => '「' + x.word + '」').join('')
      + '。换个说法再发一次。', 'text/plain; charset=utf-8');
  }
  if (wc.words.length) WORDS.bump(wc.ids);
  const now = Math.floor(Date.now() / 1000);
  
  const review = MOD.needReview(me.username) || wc.level === 'review';
  const info = db.prepare(`INSERT INTO topics (cat_id,user_id,user_name,title,excerpt,views,replies,likes,last_at,last_user,created_at,approved)
    VALUES (?,?,?,?,?,0,0,0,?,?,?,?)`)
    .run(cat.id, me.id || 0, me.username, title, DB.stripMd(body), now, me.username, now, review ? 0 : 1);
  const tid = Number(info.lastInsertRowid);
  const pid = Number(db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,body_html,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(tid, me.id || 0, me.username, 1, body, MD.render(body), now).lastInsertRowid);
  SOCIAL.fanout({ actor: me.username, topicOwner: '', topicId: tid, postId: pid, floor: 1, text: body, topicTitle: title });
  const tagSlug = TAG.slug(f.tag || '');
  if (tagSlug) {
    const same = db.prepare('SELECT name FROM categories WHERE slug=?').get(tagSlug);
    const tagName = same ? same.name.split(' · ')[0] : tagSlug;
    db.prepare('INSERT OR IGNORE INTO tags (slug,name,count) VALUES (?,?,0)').run(tagSlug, tagName);
    const tg = db.prepare('SELECT id FROM tags WHERE slug=?').get(tagSlug);
    if (tg) {
      db.prepare('INSERT OR IGNORE INTO topic_tags (topic_id,tag_id) VALUES (?,?)').run(tid, tg.id);
      db.prepare('UPDATE tags SET count=(SELECT COUNT(*) FROM topic_tags WHERE tag_id=?) WHERE id=?').run(tg.id, tg.id);
    }
  }
  if (!review) {
    db.prepare('UPDATE categories SET topic_count=topic_count+1, post_count=post_count+1, last_at=? WHERE id=?').run(now, cat.id);
  }

  
  if (!review) {
    PLUGINS.afterPost({ kind: 'topic', topicId: tid, postId: pid, floor: 1, userName: me.username, body, topicTitle: title }, PLUG_CTX());
  }

  send(res, 302, '', 'text/html', { location: pre(lang) + '/topic/' + tid });
}

async function doReply(req, res, lang, tid) {
  if (!sameOrigin(req)) return send(res, 403, 'forbidden', 'text/plain');
  const me = await AUTH.whoami(req);
  if (!me) return send(res, 302, '', 'text/html', { location: '/login' });
  const banned = MOD.activeBan(me.username);
  if (banned) return send(res, 403, banMsg(lang, banned), 'text/plain; charset=utf-8');
  
  if (limited('reply:' + ipOf(req) + ':' + me.username, 10 * 1000)) {
    return send(res, 429, '刚回复过一次，10 秒后再试。', 'text/plain; charset=utf-8');
  }
  const qr = QUOTA.checkReply(me.username, { isAdmin: isAdmin(me) });
  if (!qr.ok) return send(res, 429, qr.msg, 'text/plain; charset=utf-8');
  const x = db.prepare('SELECT * FROM topics WHERE id=? AND deleted_at=0').get(tid);
  if (!x) return nf(res, lang);
  if (x.locked) return send(res, 403, '主题已锁定', 'text/plain');
  if (!x.approved && !(isAdmin(me) || sameUser(me.username, x.user_name))) {
    return send(res, 403, '这条主题还在审核中', 'text/plain; charset=utf-8');
  }

  const f = form(await readBody(req));
  const body = String(f.body || '').trim().slice(0, 20000);
  if (body.length < 1) return send(res, 400, '内容不能为空', 'text/plain');
  
  const tv = TRUST.checkLinks(me.username, body, isAdmin(me));
  if (!tv.ok) return send(res, 403, tv.msg, 'text/plain; charset=utf-8');
  
  const wc = WORDS.scan(body);
  if (wc.level === 'block') {
    return send(res, 403,
      '这条回复里有不能发表的内容：' + wc.words.filter(x => x.level === 'block').map(x => '「' + x.word + '」').join('')
      + '。换个说法再发一次。', 'text/plain; charset=utf-8');
  }
  if (wc.words.length) WORDS.bump(wc.ids);
  if (wc.level === 'review') {
    WORDS.queuePost({ topicId: tid, catId: x.cat_id, userId: me.id, userName: me.username, body, words: wc.words });
    MOD.log({
      actor: me.username, action: 'word_review', targetKind: 'topic', targetId: tid, topicId: tid,
      note: '回复待审（命中 ' + wc.words.map(y => y.word).join('、') + '）',
    });
    send(res, 302, '', 'text/html', { location: pre(lang) + '/topic/' + tid + '?pending=1' });
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  const maxFloor = db.prepare('SELECT COALESCE(MAX(floor),0) m FROM posts WHERE topic_id=?').get(tid).m;
  const floor = maxFloor + 1;
  const pid = Number(db.prepare('INSERT INTO posts (topic_id,user_id,user_name,floor,body,body_html,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(tid, me.id || 0, me.username, floor, body, MD.render(body), now).lastInsertRowid);
  db.prepare('UPDATE topics SET replies=replies+1, last_at=?, last_user=? WHERE id=?').run(now, me.username, tid);
  SOCIAL.fanout({ actor: me.username, topicOwner: x.user_name, topicId: tid, postId: pid, floor, text: body, topicTitle: x.title });
  db.prepare('UPDATE categories SET post_count=post_count+1, last_at=? WHERE id=?').run(now, x.cat_id);

  
  PLUGINS.afterPost({ kind: 'reply', topicId: tid, postId: pid, floor, userName: me.username, body, topicTitle: x.title }, PLUG_CTX());

  send(res, 302, '', 'text/html', { location: pre(lang) + '/topic/' + tid + '?p=' + floor + '#p' + floor });
}

function rss(res, lang) {
  const topics = db.prepare(`${TOPIC_SQL} ORDER BY t.last_at DESC LIMIT 30`).all();
  const items = topics.map(x => `<item>
  <title>${esc(x.title)}</title>
  <link>${ORIGIN}/topic/${x.id}</link>
  <guid isPermaLink="true">${ORIGIN}/topic/${x.id}</guid>
  <pubDate>${new Date(x.created_at * 1000).toUTCString()}</pubDate>
  <description>${esc(MD.excerpt(x.title, 120))}</description>
</item>`).join('');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>${esc(SITE_NAME)}</title><link>${ORIGIN}/</link>
<description>程序讨论社区</description><language>zh-CN</language>
${items}
</channel></rss>`;
  send(res, 200, xml, 'application/rss+xml', { 'cache-control': 'public, max-age=600' });
}

function sitemap(res) {
  const cats = db.prepare('SELECT slug FROM categories').all();
  const topics = db.prepare('SELECT id,last_at FROM topics WHERE deleted_at=0 AND approved=1 ORDER BY last_at DESC LIMIT 2000').all();
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>${ORIGIN}/</loc><changefreq>hourly</changefreq><priority>1.0</priority></url>
${cats.map(c => `<url><loc>${ORIGIN}/category/${esc(c.slug)}</loc><changefreq>daily</changefreq><priority>0.8</priority></url>`).join('')}
${topics.map(x => `<url><loc>${ORIGIN}/topic/${x.id}</loc><lastmod>${new Date(x.last_at * 1000).toISOString().slice(0, 10)}</lastmod><priority>0.6</priority></url>`).join('')}
</urlset>`;
  send(res, 200, body, 'application/xml', { 'cache-control': 'public, max-age=600' });
}

const ACCESS_LOG = String(process.env.ACCESS_LOG || '1') !== '0';
const ACCESS_SKIP = /^\/(?:uploads|up|bbs\.css|editor\.js|feed\.js|favicon|healthz|\.well-known)/;

const server = http.createServer(async (req, res) => {
  req._rid = crypto.randomBytes(6).toString('hex');
  req._t0 = process.hrtime.bigint();
  try {
    res.on('finish', () => {
      // 任何写请求结束清页面缓存（保留新渲染）
      try { if (req.method !== 'GET' && req.method !== 'HEAD') PAGE_CACHE.clear(); } catch (e) { }
      // P1-6：结构化访问日志（不写 cookie / token / query 原值，IP 只写加盐短哈希）
      if (!ACCESS_LOG) return;
      try {
        const pathOnly = String(req.url || '').split('?')[0];
        if (ACCESS_SKIP.test(pathOnly)) return;
        const ms = Number(process.hrtime.bigint() - req._t0) / 1e6;
        console.log('[access] ' + JSON.stringify({
          ts: new Date().toISOString(), rid: req._rid, method: req.method, path: pathOnly,
          status: res.statusCode, ms: Math.round(ms * 10) / 10, ip_hash: ipHash(req),
        }));
      } catch (e) { }
    });
  } catch (e) { }
  const u = new URL(req.url, ORIGIN);
  
  if (BASE) {
    if (u.pathname === BASE) { res.writeHead(302, { Location: BASE + '/' }); return res.end(); }
    if (u.pathname.startsWith(BASE + '/')) u.pathname = u.pathname.slice(BASE.length) || '/';
  }
  const u2 = u;
  let p = decodeURIComponent(u2.pathname.replace(/\/+$/, '')) || '/';
  const { lang, rest } = splitLang(p);
  
  if (lang === 'en' && String(process.env.BBS_LANG_SWITCH || '1') === '0') return nf(res, 'en');
  const m = req.method;

  // S0-2：Host 白名单。伪造 Host（如 evil.com）直接 421，不进入业务逻辑
  if (!ORIGIN_CHECK.hostAllowed(req.headers.host)) {
    return send(res, 421, 'misdirected request', 'text/plain');
  }
  // S0-4：统一限流闸门（搜索/接口/预览/上传/发帖/回复/点赞/举报/私信/版务）
  try {
    const rg = RATE_GATE.check(req, rest, ipOf(req));
    if (rg) return tooMany(res, rg);
  } catch (e) { console.error('[rate-gate]', e && e.message); }

  // P2-1：匿名 GET/HEAD 页面缓存（无 Cookie、白名单公开阅读页）
  try {
    if ((m === 'GET' || m === 'HEAD') && !String(req.headers.cookie || '').trim() && PAGE_CACHE.pathAllowed(rest)) {
      const k = PAGE_CACHE.keyOf(req, u2.pathname, u2.search || '');
      const hit = PAGE_CACHE.get(k);
      if (hit) {
        res.setHeader('X-Page-Cache', 'HIT');
        // 命中缓存时仍记一次浏览（与 topicPage 内同一个去重窗口 bumpView）
        const tm = rest.match(/^\/topic\/(\d+)$/);
        if (tm) { try { bumpView(Number(tm[1]), ipOf(req), Math.floor(Date.now() / 1000)); } catch (e) { } }
        const inm = String(req.headers['if-none-match'] || '');
        if (inm && inm.split(',').some(t => t.trim() === hit.headers.ETag)) {
          res.writeHead(304, {
            'ETag': hit.headers.ETag,
            'Cache-Control': hit.headers['cache-control'] || 'no-cache',
            'X-Content-Type-Options': 'nosniff',
            ...SEC_HEADERS,
          });
          return res.end();
        }
        res.writeHead(hit.status, hit.headers);
        return res.end(hit.body);
      }
      res._pcKey = k;
    }
  } catch (e) { console.error('[page-cache]', e && e.message); }

  
  if (m === 'POST') res.on('finish', () => L.clearStats());

  try {
    if (rest.startsWith('/api/mod/')) return modApi(req, res, rest, u);

    if (await ADMINAPI.mount(req, res, rest, {
      channel: 'bbs',
      label: '论坛',
      dataDir: path.dirname(String(process.env.BBS_DB || path.join(__dirname, 'data', 'bbs.db'))),
      db: () => DB.db,
      summary: () => {
        const s = MOD.summary();
        const one = (sql) => { try { return db.prepare(sql).get().n || 0; } catch (e) { return 0; } };
        return Object.assign({}, s, {
          cats: one('SELECT COUNT(*) n FROM categories'),
          todayNewSpeakers: one(`SELECT COUNT(*) n FROM (SELECT user_id, MIN(created_at) t FROM posts
            WHERE user_id>0 GROUP BY user_id HAVING t > ${Math.floor(Date.now() / 1000) - 86400})`),
        });
      },
    })) return;

    
    if (await PLUGINS.mount(req, res, rest, u, PLUG_CTX())) return;

    if (m === 'GET' || m === 'HEAD') {
      let mm;
      if (rest === '/bbs.css') return send(res, 200, CSS, 'text/css', { 'cache-control': 'public, max-age=3600' });
      if (rest === '/editor.js') return send(res, 200, EDJS, 'text/javascript', { 'cache-control': 'public, max-age=3600' });
      if (rest === '/feed.js') return send(res, 200, FEJS, 'text/javascript', { 'cache-control': 'public, max-age=3600' });
      
      if (rest === '/api/more') return apiMore(req, res, lang, u);
      if (serveUpload(res, rest)) return;
      if (ICONS.serve(res, rest)) return;
      if (rest === '/healthz') return send(res, 200, JSON.stringify({ ok: true, service: 'bbssrv' }), 'application/json');
      if (rest === '/') return homePage(req, res, lang, u);
      
      if (rest === '/help') {
        const blog = (CH.channelsOf() || []).find(c => c.key === 'blog');
        const to = blog ? CH.baseOf(blog) : '';
        if (to) {
          res.writeHead(302, { Location: String(to).replace(/\/$/, '') + '/help', 'cache-control': 'public, max-age=300' });
          return res.end();
        }
        return nf(res, lang);   
      }
      
      if ((mm = rest.match(/^\/forum(?:\/page\/(\d+))?$/))) {
        if (mm[1]) u.searchParams.set('page', mm[1]);
        return forumPage(req, res, lang, u);
      }
      if (rest === '/tags') {
        const tags = db.prepare('SELECT * FROM tags WHERE count > 0 ORDER BY count DESC').all();
        return AUTH.whoami(req).then(me => render(req, res, {
          lang, me, title: '标签', activeNav: 'tags',
          main: `<div class="list-head"><h1>标签</h1></div><div class="tags-cloud big">${tags.map(g => `<a class="tag-chip" href="${pre(lang)}/tag/${esc(g.slug)}">${esc(g.name)}<i>${g.count}</i></a>`).join('')}</div>`,
        }));
      }
      if ((mm = rest.match(/^\/account\/notifications(?:\/page\/(\d+))?$/))) {
        if (mm[1]) u.searchParams.set('page', mm[1]);
        return notifPage(req, res, lang, u);
      }
      if ((mm = rest.match(/^\/account\/favorites(?:\/page\/(\d+))?$/))) {
        if (mm[1]) u.searchParams.set('page', mm[1]);
        return favPage(req, res, lang, u);
      }
      if (rest === '/account/notify') return notifyPage(req, res, lang, u);
      if (rest === '/messages') return pmInbox(req, res, lang, u);
      if ((mm = rest.match(/^\/messages\/([^\/]+)$/))) return pmThread(req, res, lang, mm[1], u);
      if (rest === '/search') return searchPage(req, res, lang, u);
      if (rest === '/report') return reportPage(req, res, lang, u, req.url);
      if (rest === '/new-topic') return newPage(req, res, lang, u);
      if (rest === '/rss') return rss(res, lang);
      if (rest === '/sitemap.xml') return sitemap(res);

      const absBack = raw => {
        const s = String(raw || '/');
        if (/^https?:\/\//.test(s)) return s;
        return ORIGIN + (s.startsWith('/') ? s : '/' + s);
      };
      if (rest === '/login') {
        const back = absBack(u.searchParams.get('back') || u.searchParams.get('r') || '/');
        return send(res, 302, '', 'text/html', { location: `${BLOG}/login?back=${encodeURIComponent(back)}` });
      }
      if (rest === '/register') {
        const back = absBack(u.searchParams.get('back') || '/');
        return send(res, 302, '', 'text/html', { location: `${BLOG}/register?back=${encodeURIComponent(back)}` });
      }
      if (rest === '/logout') {
        const ref = String(req.headers.referer || '');
        const guess = ref && ref.includes('://') ? ref : '/';
        const back = absBack(u.searchParams.get('back') || guess);
        return send(res, 302, '', 'text/html', { location: `${BLOG}/logout?back=${encodeURIComponent(back)}` });
      }
      if (rest === '/rules') {
        
        return AUTH.whoami(req).then(me => render(req, res, {
          lang, me, title: '社区规则',
          main: `<div class="list-head"><h1>社区规则</h1></div>
            <div class="post-list-wrap"><article class="post"><div class="post-main"><div class="post-body md">
            ${staticPage('rules') || `<p>这里只聊两件事：程序怎么写，网站怎么运营。别的也能聊，但这两件是主业。</p>
            <ol><li>提问带环境与版本，不要只说「打不开」。</li>
            <li>可以贴日志，不要贴密钥和数据库文件。</li>
            <li>广告、拉群、卖课一律删，不解释。</li>
            <li>吵架可以，人身攻击不行。</li></ol>
            <p>违反的处理：先删帖，再禁言，屡犯封号。对小号不看情面。</p>`}
            </div></div></article></div>`,
        }));
      }

      
      if (rest === '/about' || rest === '/privacy-policy' || rest === '/terms') {
        const slug = rest.slice(1);
        const body = staticPage(slug);
        if (!body) return send(res, 404, '未找到这一页', 'text/html');
        const titleOf = { about: '关于本站', 'privacy-policy': '隐私政策', terms: '服务条款' }[slug];
        return AUTH.whoami(req).then(me => render(req, res, {
          lang, me, title: titleOf,
          main: `<div class="list-head"><h1>${titleOf}</h1></div>
            <div class="post-list-wrap"><article class="post"><div class="post-main"><div class="post-body md">${body}</div></div></article></div>`,
        }));
      }

      if ((mm = rest.match(/^\/category\/([a-z0-9-]+)(?:\/page\/(\d+))?$/))) {
        return catPage(req, res, lang, mm[1], u);
      }
      if ((mm = rest.match(/^\/tag\/([a-z0-9-]+)(?:\/page\/(\d+))?$/))) {
        return tagPage(req, res, lang, mm[1], u);
      }
      if ((mm = rest.match(/^\/topic\/(\d+)$/))) {
        return topicPage(req, res, lang, Number(mm[1]), u);
      }
      if ((mm = rest.match(/^\/user\/(.+)$/))) {
        return userPage(req, res, lang, decodeURIComponent(mm[1]));
      }
      if ((mm = rest.match(/^\/(?:page\/(\d+))$/))) {
        u.searchParams.set('page', mm[1]);
        return homePage(req, res, lang, u);
      }

      if ((mm = rest.match(/^\/(t|c|u)\/(.+)$/))) {
        const seg = { t: 'topic', c: 'category', u: 'user' }[mm[1]];
        return send(res, 301, '', 'text/html', {
          location: pre(lang) + '/' + seg + '/' + encodeURI(mm[2]) + (u.search || ''),
        });
      }
      if (rest === '/me' || rest.startsWith('/me/') || rest === '/my' || rest.startsWith('/my/')) {
        return send(res, 301, '', 'text/html', {
          location: pre(lang) + rest.replace(/^\/(me|my)/, '/account') + (u.search || ''),
        });
      }
      if (rest === '/new') {
        return send(res, 301, '', 'text/html', {
          location: pre(lang) + '/new-topic' + (u.search || ''),
        });
      }
      
      const rd = IMPORT.lookupRedirect(rest, u.search);
      if (rd) {
        return send(res, Number(rd.code) || 301, '', 'text/html',
          { location: pre(lang) + rd.dst, 'cache-control': 'public, max-age=3600' });
      }
      return nf(res, lang);
    }

    if (m === 'POST') {
      let mm;
      if (rest === '/api/upload') return apiUpload(req, res);
      if (rest === '/api/preview') return apiPreview(req, res);
      if (rest === '/new-topic' || rest === '/new') return doNew(req, res, lang);
      if (rest === '/report') return doReport(req, res, lang);
      if ((mm = rest.match(/^\/(?:topic|t)\/(\d+)\/reply$/))) return doReply(req, res, lang, Number(mm[1]));
      if ((mm = rest.match(/^\/(?:topic|t)\/(\d+)\/(?:favorite|fav)$/))) return doFav(req, res, lang, Number(mm[1]));
      if ((mm = rest.match(/^\/(?:topic|t)\/(\d+)\/accept$/))) return doAccept(req, res, lang, Number(mm[1]));
      if ((mm = rest.match(/^\/post\/(\d+)\/like$/))) return doLike(req, res, lang, Number(mm[1]));
      if (rest === '/account/notify') return doNotifyPref(req, res, lang);
      if (rest === '/guide/off') return doGuideOff(req, res, lang);
      if ((mm = rest.match(/^\/(?:topic|t)\/(\d+)\/(?:moderate|mod)$/))) return doMod(req, res, lang, Number(mm[1]));
      if ((mm = rest.match(/^\/messages\/([^\/]+)\/send$/))) return pmSend(req, res, lang, mm[1]);
      if ((mm = rest.match(/^\/messages\/([^\/]+)\/delete$/))) return pmDelete(req, res, lang, mm[1]);
      return send(res, 404, 'not found', 'text/plain');
    }

    send(res, 405, 'method not allowed', 'text/plain');
  } catch (e) {
    console.error('[bbs]', e && e.stack || e);
    try { send(res, 500, '服务器开小差了', 'text/plain'); } catch (e2) {}
  }
});

// 1.2.0 同级：显式 HTTP 超时。keepAlive 要大于反代 upstream 空闲；requestTimeout 防慢速攻击
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 120000;

// 启动自检 fail-fast：生产环境（NODE_ENV=production）下密钥「设了却太短」直接拒绝启动
// （没设不算错：论坛后台可走 CHANNEL_ADMIN_KEY 之外的模式；LAOLV_ALLOW_INSECURE=1 可临时放行）
// 非生产（开发/测试脚本随手写的短 key）不拦，否则 test/all.js 与 devtools 的闸门脚本全起不来。
(function checkStartupSecrets() {
  if (String(process.env.NODE_ENV || '') !== 'production') return;
  const allow = String(process.env.LAOLV_ALLOW_INSECURE || '') === '1';
  const bad = [];
  for (const k of ['BBS_ADMIN_KEY', 'CHANNEL_ADMIN_KEY']) {
    const raw = process.env[k];
    const v = String(raw == null ? '' : raw).trim();
    if (v && v.length < 32) bad.push(k + ' 长度 ' + v.length + ' < 32');
  }
  if (!bad.length) return;
  const msg = '[startup] 安全自检失败：' + bad.join('；');
  if (allow) { console.error(msg + '（LAOLV_ALLOW_INSECURE=1，已放行）'); return; }
  console.error(msg + '。请补齐后重启；临时放行请设 LAOLV_ALLOW_INSECURE=1');
  process.exit(1);
})();

server.listen(PORT, HOST, () => {
  console.log(`[bbs] http://${HOST}:${PORT}  (accountd: ${ACCOUNTD})  1.2.0`);
  console.log(`[bbs] page-cache=${PAGE_CACHE.ENABLED ? 'on' : 'off'} rate-gate=${RATE_GATE.ENABLED ? 'on' : 'off'} access-log=${ACCESS_LOG ? 'on' : 'off'}`);
  
  PLUGINS.list();
  
  if (MAIL.enabled()) {
    MAIL.flush().catch(() => {});
    MAIL.start(30000);
    console.log('[bbs] 邮件通知已启用，队列每 30 秒处理一次');
  } else {
    console.log('[bbs] 邮件通知未启用（没配 SMTP_HOST / SMTP_PORT / SMTP_FROM）');
  }
});

process.on('unhandledRejection', e => console.error('[bbs] unhandled', e));
