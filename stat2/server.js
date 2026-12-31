'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const G = require('./lib/edge-guard');
const { STAT: PUBLIC_ORIGIN, BLOG: PUBLIC_ORIGIN_BLOG, LOGIN_LOCAL } = require('./lib/origins');

const dbm = require('./lib/db');
const T = require('./lib/time');
const attr = require('./lib/attr');
const geo = require('./lib/geo');
const auth = require('./lib/auth');
const ACCOUNTD = require('./lib/accountd');
const identity = require('./lib/identity');
const ACCOUNTD_PW = identity.ACCOUNTD_PW;
const { buildAgent, parseFeatures, etagOf } = require('./lib/agent');
const { ingest } = require('./lib/ingest');
const { layout } = require('./views/layout');
const i18n = require('./lib/i18n');
const panels = require('./views/panels');
const platformView = require('./views/platform');
const homeView = require('./views/home');
const H = require('./views/html');
const CH = require('./lib/chrome');   
const ICONS = require('./lib/icons'); 
const CHANNELAPI = require('./lib/channel-api'); 
const reportRun = require('./lib/report-run');

const REPORT = require('./lib/report');
const { ReportPool } = require('./lib/report-offload');

const BUILD_ID = (function () {
  const t = Date.now().toString(36);
  try {
    const st = fs.statSync(path.join(__dirname, 'public', 'admin.js'));
    return t + '-' + Math.floor(st.mtimeMs).toString(36);
  } catch (e) { return t; }
})();

function pendingContent(sess) {
  const nick = (sess && (sess.display || sess.email)) || '';
  const note = (sess && sess.auditNote) || '';
  const applyName = (sess && sess.applySiteName) || '';
  const applyUrl = (sess && sess.applySiteUrl) || '';
  return `<h1 class="ms-h1">账号待审核</h1>
  <p class="ms-note" style="margin:0 0 18px">
    ${escapeHtml(nick)}，你的账号已经注册成功，但<b>还不能开通统计</b>。
    通过审核后即可拿到统计代码。</p>
  <section class="ms-card" style="max-width:620px">
    <h2 class="ms-h2">当前状态</h2>
    <table class="ms-table" style="margin-bottom:0">
      <tr><td style="width:120px">账号</td><td>${escapeHtml(sess ? sess.email : '')}</td></tr>
      <tr><td>审核状态</td><td><span class="ms-tag old">等待审核</span></td></tr>
      ${applyName || applyUrl ? `<tr><td>申请统计的网站</td><td>${escapeHtml(applyName || '-')}
        <span class="mono muted">${escapeHtml(applyUrl || '')}</span></td></tr>` : ''}
      <tr><td>说明</td><td>${note ? escapeHtml(note) : '人工审核通常当天处理。审核通过后，你申请的这个站会直接建好。'}</td></tr>
    </table>
  </section>
  <section class="ms-card" style="max-width:620px;margin-top:16px">
    <h2 class="ms-h2">审核通过后你能做什么</h2>
    <ul class="ms-note" style="margin:0;padding-left:20px;line-height:1.9">
      <li>站点已经建好，到「配置」页复制一段统计代码，贴到网站 <code>&lt;/head&gt;</code> 前</li>
      <li>看访问量、来客数（UV）与 IP 数、来路、受访页面、访客画像、实时在线</li>
      <li>点击热区与阅读深度（VIP 站点还能开屏幕录制）</li>
    </ul>
  </section>
  <p class="ms-note" style="margin-top:16px">
    你可以在 <a href="${PUBLIC_ORIGIN_BLOG}/account">用户中心</a> 修改昵称和密码。要改申请的网站，直接回复管理员即可。</p>`;
}

function welcomeContent(sess) {
  const nick = (sess && (sess.display || sess.email)) || '';
  return `<h1 class="ms-h1">欢迎，${escapeHtml(nick)}</h1>
  <p class="ms-note" style="margin:0 0 18px">
    还没有站点。加一个站点只要填域名，不用验证所有权、不用挂文件。加完就能拿到统计代码。</p>
  <section class="ms-card" style="max-width:560px">
    <h2 class="ms-h2">添加第一个站点</h2>
    <form id="firstSite" onsubmit="return MS.firstSite(this)">
      <div id="fsMsg" class="ms-msg"></div>
      <label style="display:block;margin-bottom:14px">
        <span style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:6px">
          站点域名 <em style="font-style:normal;color:var(--ink3)">不带 https://，例如 liulanqi.com</em></span>
        <input name="domain" placeholder="liulanqi.com" required
          style="width:100%;height:38px;padding:0 11px;border:1px solid #dfe3e8;border-radius:8px;font:inherit">
      </label>
      <label style="display:block;margin-bottom:16px">
        <span style="display:block;font-size:12.5px;color:var(--ink2);margin-bottom:6px">
          站点名称 <em style="font-style:normal;color:var(--ink3)">留空就用域名</em></span>
        <input name="name" placeholder="浏览工坊" maxlength="40"
          style="width:100%;height:38px;padding:0 11px;border:1px solid #dfe3e8;border-radius:8px;font:inherit">
      </label>
      <button type="submit"
        style="height:38px;padding:0 20px;border:0;border-radius:8px;background:var(--brand);
          color:#fff;font:inherit;font-size:13.5px;font-weight:600;cursor:pointer">创建站点</button>
    </form>
  </section>
  <p class="ms-note">也可以在 <a href="/account?p=sites">用户中心 → 我的站点</a> 里管理所有站点。</p>`;
}

function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function normDomain(input) {
  let s = String(input || '').trim().toLowerCase();
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');   
  s = s.split('/')[0].split('?')[0].split('#')[0]; 
  s = s.replace(/:\d+$/, '');                      
  s = s.replace(/^www\./, '');                     
  s = s.replace(/\.$/, '');                        
  return s;
}

function isValidDomain(d) {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(String(d || ''));
}

function siteFlows(ids) {
  const out = new Map();
  const list = (ids || []).filter(Boolean);
  if (!list.length) return out;
  const ph = list.map(() => '?').join(',');
  const t8 = Math.floor(Date.now() / 1000) + 8 * 3600;
  const dayStart = t8 - (t8 % 86400) - 8 * 3600;
  try {
    for (const r of db.prepare(`SELECT site_id, COUNT(DISTINCT vid) uv,
        COUNT(DISTINCT CASE WHEN ip_hash<>'' THEN ip_hash END) ip, COALESCE(SUM(pv),0) pv
      FROM sessions WHERE start_ts>=? AND site_id IN (${ph}) GROUP BY site_id`).all(dayStart, ...list)) {
      out.set(r.site_id, { uv: r.uv || 0, ip: r.ip || 0, pv: r.pv || 0, pv_total: 0 });
    }
  } catch (e) {  }
  try {
    for (const r of db.prepare(`SELECT site_id, COALESCE(SUM(pv),0) pv FROM agg_day
      WHERE dim='path' AND site_id IN (${ph}) GROUP BY site_id`).all(...list)) {
      const cur = out.get(r.site_id) || { uv: 0, ip: 0, pv: 0, pv_total: 0 };
      cur.pv_total = r.pv || 0;
      out.set(r.site_id, cur);
    }
  } catch (e) {  }
  return out;
}


function pickSite(want, sites, req, db) {
  if (!sites || !sites.length) return null;
  if (want && sites.some(s => s.id === want)) return want;

  const cookie = String(req.headers.cookie || '');
  const m = /(?:^|;\s*)ms_site=([a-f0-9]{8})/.exec(cookie);
  if (m && sites.some(s => s.id === m[1])) return m[1];

  let best = null, bestTs = -1;
  const st = db.prepare('SELECT MAX(end_ts) t FROM sessions WHERE site_id=?');
  for (const s of sites) {
    const t = (st.get(s.id) || {}).t || 0;
    if (t > bestTs) { bestTs = t; best = s.id; }
  }
  return best || sites[0].id;
}

function loginPage(share) {
  const back = share ? `?share=${encodeURIComponent(share)}` : '';
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>登录 · mini-stats</title><link rel="stylesheet" href="${require('./lib/build').asset('/admin.css')}"></head><body style="display:block">
<div class="ms-auth">
  <h1>mini-stats</h1>
  <p>网站统计 · AI 来路识别 · 明细保留 90 天</p>
  <input id="email" type="email" placeholder="邮箱" autocomplete="username">
  <input id="pw" type="password" placeholder="密码（至少 8 位）" autocomplete="current-password">
  <button onclick="MSA.login()">登录</button>
  <button class="ghost" onclick="MSA.register()">注册新账号</button>
  <div id="msg" class="ms-msg"></div>
</div>
<script>
var MSA={post:function(u,b){return fetch(u,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(function(r){return r.json().then(function(j){return {code:r.status,body:j}})})},
go:function(){location.href=location.pathname+'${back || ''}'},
ok:function(j){if(j.code===200){MSA.go()}else{document.getElementById('msg').className='ms-msg err';document.getElementById('msg').textContent=j.body.err||'失败'}},
login:function(){MSA.post('/api/login',{email:document.getElementById('email').value,pw:document.getElementById('pw').value}).then(MSA.ok)},
register:function(){MSA.post('/api/register',{email:document.getElementById('email').value,pw:document.getElementById('pw').value}).then(MSA.ok)}};
document.getElementById('pw').addEventListener('keydown',function(e){if(e.key==='Enter')MSA.login()});
</script>
</body></html>`;
}

const PORT = parseInt(process.env.PORT, 10) || 3100;
const HOST = process.env.HOST || '127.0.0.1';
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data', 'stats.db');
const SALT = process.env.SALT || 'ministats-dev';
const MAX_BODY = 64 * 1024;
const FLUSH_MS = 500;

const db = dbm.openDb(DB_FILE);
auth.init(db);
const OPS = require('./lib/platform-ops').init(db);

try {
  const built = dbm.ensureAllIndexes(db, null);
  if (built) console.log(`补建查询索引 ${built} 个（首次会慢几秒，之后不再重复）`);
} catch (e) { console.error('补索引失败（不影响运行，报表可能偏慢）:', e.message); }

const reportPool = new ReportPool(DB_FILE);

const LOADER = fs.readFileSync(path.join(__dirname, 'lib', 'loader.js'), 'utf8').trim();
const LOADER_ETAG = etagOf(LOADER);

const siteCache = new Map();
let siteCacheAt = 0;
function siteById(id) {
  if (Date.now() - siteCacheAt > 60000) { siteCache.clear(); siteCacheAt = Date.now(); }
  if (siteCache.has(id)) return siteCache.get(id);
  const row = db.prepare('SELECT * FROM sites WHERE id=?').get(id);
  siteCache.set(id, row || null);
  return row || null;
}
const panelCache = new Map();
const PANEL_TTL = 30 * 1000;
const PANEL_CACHE_MAX = 300;

function panelCacheKey(siteId, q) {
  const keys = Object.keys(q).sort();
  return siteId + '|' + keys.map(k => k + '=' + q[k]).join('&');
}
function panelCacheGet(k) {
  const e = panelCache.get(k);
  if (!e) return null;
  if (Date.now() - e.t > PANEL_TTL) { panelCache.delete(k); return null; }
  return e.v;
}
function panelCacheSet(k, v) {
  if (panelCache.size >= PANEL_CACHE_MAX) {
    let n = 0;
    for (const key of panelCache.keys()) { panelCache.delete(key); if (++n >= 60) break; }
  }
  panelCache.set(k, { t: Date.now(), v });
}

function dropSiteCache() {
  panelCache.clear();
  siteCache.clear();
  siteCacheAt = 0;
  try { require('./lib/cache').clearAll(); } catch (e) {  }
  try { if (reportPool) reportPool.broadcastClear(); } catch (e) {  }
}

const queue = [];
let flushTimer = null;
let lastFlushAt = Date.now();

function enqueue(rec) {
  queue.push(rec);
  if (queue.length >= 500) return flush();
  if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
}

function flush() {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
  if (!queue.length) return;
  const batch = queue.splice(0, queue.length);
  const bySite = new Map();
  for (const r of batch) {
    if (!bySite.has(r.site_id)) bySite.set(r.site_id, []);
    bySite.get(r.site_id).push(r);
  }
  for (const [siteId, rows] of bySite) {
    const site = siteById(siteId) || { id: siteId, tz_offset: 480 };
    try { ingest(db, rows, site); }
    catch (e) { console.error('ingest fail', siteId, e.message); }
  }
  lastFlushAt = Date.now();
}

function touchLogin(userId, req) {
  const now = Math.floor(Date.now() / 1000);
  try {
    db.prepare(`UPDATE users SET last_login_at=?, last_login_ip=?, login_count=login_count+1
      WHERE id=?`).run(now, auth.clientIp(req), userId);
  } catch (e) {  }
}


// C1 入口防务：Host 白名单、同源、可信 IP、限流统一走 edge-guard
const EDGE_OPTS = {
  trustForwarded: true,
  cfFirst: true,
  ownHost: (() => { try { return new URL(PUBLIC_ORIGIN).hostname.toLowerCase(); } catch (e) { return ''; } })(),
  backHosts: [
    HOST, 'stat2',
    // 同网段内部容器名（博客配色同步等 POST /api/channel/theme 用容器名做 Host）
    'bbssrv', 'mini-stats', 'blogsrv-new', 'accountd', 'dirsrv', 'codesrv',
    String(process.env.BACK_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
    ...(() => { try { return [new URL(PUBLIC_ORIGIN_BLOG).hostname.toLowerCase()]; } catch (e) { return []; } })(),
  ].flat(),
  extraHosts: [HOST, 'stat2'],
};
function isHttps(req) { return G.isHttps(req, EDGE_OPTS); }

const STAT_GATE = G.createRateGate({
  enabled: String(process.env.RATE_GATE || '1') !== '0',
  rules: [
    { id: 'stat-login', methods: ['POST'], re: /^\/api\/(?:login|register|forgot)/, limit: 20, win: 10 * 60e3 },
    { id: 'stat-admin', methods: ['GET','POST'], re: /^\/admin-api\//, limit: 300, win: 10 * 60e3 },
    { id: 'stat-write', methods: ['POST','PATCH','DELETE'], re: /^\/(?:api|admin)\//, limit: 300, win: 10 * 60e3 },
  ],
});

const PANEL_TYPE = 'text/plain; charset=utf-8';

const ENC_CACHE = new Map();      
const ENC_CACHE_MAX = 120;

function pickEnc(req) {
  const ae = String(req.headers['accept-encoding'] || '');
  if (/\bbr\b/.test(ae)) return 'br';
  if (/\bgzip\b/.test(ae)) return 'gzip';
  return 'identity';
}

function encodeCached(buf, enc, hash) {
  if (enc === 'identity') return buf;
  const k = hash + '|' + enc;
  const hit = ENC_CACHE.get(k);
  if (hit) return hit;
  const out = enc === 'br'
    ? zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })
    : zlib.gzipSync(buf, { level: 6 });
  if (ENC_CACHE.size >= ENC_CACHE_MAX) ENC_CACHE.delete(ENC_CACHE.keys().next().value);
  ENC_CACHE.set(k, out);
  return out;
}

function htmlEtag(res, req, html, code = 200, tag = '', extraHead = {}, type = 'text/html; charset=utf-8') {
  const idBuf = Buffer.from(html, 'utf8');
  const hash = crypto.createHash('sha1').update(idBuf).digest('base64url').slice(0, 22);
  const enc = pickEnc(req);
  const et = '"' + hash + (enc === 'identity' ? '' : '-' + enc) + '"';

  const headers = {
    'Cache-Control': 'private, max-age=0, must-revalidate',
    Vary: 'Cookie, Accept-Encoding',
    ETag: et,
    ...extraHead,
  };
  if (enc !== 'identity') headers['Content-Encoding'] = enc;

  const inm = req.headers['if-none-match'];
  if (inm && inm.split(',').map(s => s.trim()).indexOf(et) !== -1) {
    res.writeHead(304, tag ? { ...headers, 'X-Panel-Cache': 'etag' } : headers);
    return res.end();
  }

  const payload = encodeCached(idBuf, enc, hash);
  res.writeHead(code, {
    ...headers,
    'Content-Type': type,
    'Content-Length': payload.length,
    ...(tag ? { 'X-Panel-Cache': tag } : {}),
  });
  res.end(payload);
}

const cssCache = new Map();   
function readCss(file) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return null; }
  const hit = cssCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.buf;
  let src = fs.readFileSync(file, 'utf8');
  const risky = /["'][^"'\n]*(\/\*|\*\/)[^"'\n]*["']/.test(src);
  if (!risky) src = src.replace(/\/\*[\s\S]*?\*\//g, '');
  const buf = Buffer.from(src, 'utf8');
  cssCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, buf });
  return buf;
}

function inlineCss(files) {
  let out = '';
  for (const f of ['tokens.css', 'blocks.css', 'shell.css']) {
    const buf = readCss(path.join(__dirname, 'public', f));
    if (buf) out += buf.toString('utf8') + '\n';
  }
  for (const f of files) {
    const buf = readCss(path.join(__dirname, 'public', f));
    if (!buf) return '';                       
    out += buf.toString('utf8') + '\n';
  }
  out += CH.css(860);
  if (/<\/style/i.test(out)) return '';
  return `<style>${out}</style>`;
}

function json(res, code, obj, extra = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extra,
  });
  res.end(body);
}

function readBody(req, limit = MAX_BODY) {
  return new Promise(resolve => {
    let size = 0, chunks = [];
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    req.on('data', c => {
      size += c.length;
      if (size > limit) { req.destroy(); return finish(null); }
      chunks.push(c);
    });
    req.on('end', () => finish(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => finish(null));
  });
}

function txt(res, code, body, type = 'text/plain; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body), ...extra });
  res.end(body);
}




function parseFormBody(raw) {
  const s = String(raw || '');
  if (!s) return {};
  if (s.trim().startsWith('{')) { try { return JSON.parse(s); } catch (e) {  } }
  try { return Object.fromEntries(new URLSearchParams(s)); } catch (e) { return {}; }
}


function tokenFromSetCookie(list) {
  for (const c of list || []) {
    const m = new RegExp('^' + identity.COOKIE + '=([^;]+)').exec(String(c));
    if (m && m[1]) { try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; } }
  }
  return '';
}


function hubDomain() {
  if (LOGIN_LOCAL || !PUBLIC_ORIGIN_BLOG) return '';
  try {
    const h = new URL(PUBLIC_ORIGIN_BLOG).hostname.toLowerCase();
    if (!h || h === 'localhost') return h ? '.' + h : '';
    const parts = h.split('.');
    return '.' + (parts.length >= 2 ? parts.slice(-2).join('.') : h);
  } catch (e) { return ''; }
}

async function localLoginAttempt(req, raw) {
  
  if (identity.AUTH_LOCAL) {
    return { ok: false, login: '', err: '本站使用共享账号库（只读），登录请到主站进行', readonly: true };
  }
  const b = parseFormBody(raw);
  const login = String(b.login || b.username || b.email || '').trim().slice(0, 120);
  const pw = String(b.pw || b.password || '');
  if (!login || !pw) return { ok: false, login, err: '请输入账号和密码' };
  const r = await ACCOUNTD.verify(login, pw);
  if (r.ok) {
    const tok = tokenFromSetCookie(r.setCookie);
    if (!tok) return { ok: false, login, err: '账号服务返回的登录凭据不完整，请联系管理员' };
    return { ok: true, login, tok, user: r.user };
  }
  
  return { ok: false, login, err: r.down ? '账号服务暂时不可用，请稍后再试' : (r.err || '账号或密码不对') };
}

function sessionCookieHeader(req, tok) {
  return `${identity.COOKIE}=${encodeURIComponent(tok)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}`
    + (isHttps(req) ? '; Secure' : '');
}


function loginPageHtml(o) {
  const opt = o || {};
  const err = String(opt.err || '');
  const back = String(opt.back || '/admin');
  const login = String(opt.login || '');
  const t = i18n.t;
  
  const readonly = !!opt.readonly;
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${H.esc(t('登录'))}</title>
<meta name="robots" content="noindex">
${inlineCss(['admin.css'])}</head>
<body>
<div class="ms-body" style="max-width:420px;margin:8vh auto;padding:0 16px">
  <h1 class="ms-h1">${H.esc(t('登录'))}</h1>
  <p class="ms-note">${H.esc(t('用站长给你的账号登录，登录后进入统计后台。'))}</p>
  ${err ? `<div class="ms-empty" style="border-color:#c0392b;color:#c0392b;margin:12px 0"><b>${H.esc(err)}</b></div>` : ''}
  ${readonly ? '' : `<form method="post" action="/login?back=${H.esc(encodeURIComponent(back))}" style="display:flex;flex-direction:column;gap:12px;margin-top:16px">
    <label style="display:flex;flex-direction:column;gap:6px;font-size:13px">
      <span>${H.esc(t('账号'))}</span>
      <input class="ms-in" name="login" value="${H.esc(login)}" autocomplete="username" required autofocus>
    </label>
    <label style="display:flex;flex-direction:column;gap:6px;font-size:13px">
      <span>${H.esc(t('密码'))}</span>
      <input class="ms-in" type="password" name="pw" autocomplete="current-password" required>
    </label>
    <button class="ms-btn primary" type="submit">${H.esc(t('登录'))}</button>
  </form>`}
  <p class="ms-note" style="margin-top:18px">
    ${H.esc(readonly
      ? t('本站的账号库是共享的只读副本，登录请到主站。')
      : t('忘了密码，或还没有账号？找站长开通 —— 本站不开放自助注册。'))}
  </p>
</div>
</body></html>`;
}


function snippetFor(origin, id) {
  const o = String(origin || '').replace(/\/+$/, '');
  return `<script async src="${o}/s.js?s=${encodeURIComponent(id)}&amp;o=${encodeURIComponent(o)}" data-site="${id}"></script>`;
}

function agentFor(site, origin) {
  const base = (process.env.PUBLIC_ORIGIN || origin || '').replace(/\/+$/, '');
  const vip = auth.siteCanRecord(site);
  const feats = parseFeatures(site.features).filter(f => f !== 'rec' || vip);
  return buildAgent({
    site: site.id,
    endpoint: base + '/collect',
    features: feats,
    recordRate: vip ? site.record_rate : 0,
    enabled: site.enabled,
  });
}

function serveMergedAgent(req, res, u) {
  const siteId = String(u.searchParams.get('s') || '').slice(0, 32);
  const origin = String(u.searchParams.get('o') || '').slice(0, 200);
  const site = siteId ? siteById(siteId) : null;
  if (!site) return txt(res, 404, '/* unknown site */', 'application/javascript; charset=utf-8');
  const { code, etag } = agentFor(site, origin);
  const inm = req.headers['if-none-match'];
  if (inm && inm.includes(etag)) { res.writeHead(304, { ETag: etag }); return res.end(); }
  
  res.writeHead(200, {
    'Content-Type': 'application/javascript; charset=utf-8',
    'Cache-Control': 'public, max-age=300, stale-while-revalidate=86400',
    'Access-Control-Allow-Origin': '*',
    ETag: etag,
  });
  return res.end(code);
}

function hostOfOrigin(req) {
  const o = req.headers.origin;
  if (o) { try { return new URL(o).hostname.toLowerCase(); } catch {} }
  const r = req.headers.referer;
  if (r) { try { return new URL(r).hostname.toLowerCase(); } catch {} }
  return null;
}

function sameOriginWrite(req) { return G.sameOrigin(req, EDGE_OPTS); }

let _ikeyLoaded = false, _ikey = '';
function internalKey() {
  if (_ikeyLoaded) return _ikey;
  _ikeyLoaded = true;
  if (process.env.INTERNAL_KEY) { _ikey = String(process.env.INTERNAL_KEY); return _ikey; }
  try {
    const dir = require('path').dirname(String(process.env.DB_FILE || './data/stats.db'));
    _ikey = require('fs').readFileSync(require('path').join(dir, '.internal_key'), 'utf8').trim();
  } catch (e) { _ikey = ''; }
  return _ikey;
}

function internalServiceCall(req) {
  const key = internalKey();
  if (!key) return false;
  const got = String(req.headers['x-internal-key'] || '');
  if (!got || got.length !== key.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(key));
  } catch (e) { return false; }
}

function domainMatches(reqHost, siteDomain) {
  if (!reqHost || !siteDomain) return false;
  const a = reqHost.replace(/^www\./, '');
  const b = String(siteDomain).toLowerCase().replace(/^www\./, '');
  return a === b || a.endsWith('.' + b);
}

const INT_FIELD = new Set(['d', 'sm', 'x', 'y', 'pw', 'ph']);
function clampInt(v, min, max) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, n));
}

function normalize(b, req, site, ip, now) {
  const ua = String(req.headers['user-agent'] || '').slice(0, 400);
  const parsed = attr.parseUA(ua);
  const cls = attr.classify({
    ref: b.r, ua,
    siteDomain: site.domain,
    utmSource: '', utmMedium: '',
  });
  const isBot = cls.category.startsWith('bot');
  const device = isBot ? 'bot' : parsed.device;
  const { os, browser } = parsed;
  const g = isBot ? { country: '', region: '', city: '', isp: '' } : geo.lookup(ip);
  const { ip_hash, ip_prefix } = geo.digest(ip, SALT, T.localDay(now, site.tz_offset | 0));

  let utmSource = '', utmMedium = '', utmCampaign = '';
  if (b.u) {
    try {
      const u = new URL(b.u);
      utmSource = (u.searchParams.get('utm_source') || '').slice(0, 100);
      utmMedium = (u.searchParams.get('utm_medium') || '').slice(0, 100);
      utmCampaign = (u.searchParams.get('utm_campaign') || '').slice(0, 100);
    } catch {}
  }
  let final = cls;
  if (utmSource) {
    const again = attr.classify({ ref: b.r, ua, siteDomain: site.domain, utmSource, utmMedium });
    if (again.category === 'ai' || again.category === 'campaign') final = again;
  }

  let url = '';
  try { const u = new URL(String(b.u || '')); url = u.href.slice(0, 500); } catch {}
  let host = '';
  try { host = new URL(String(b.u || '')).hostname.toLowerCase(); } catch {}

  const t = String(b.t || 'pv');
  const event = t === 'leave' ? 'leave' : t === 'ev' ? 'ev' : t === 'click' ? 'click' : 'pv';

  return {
    ts: now,
    vid: String(b.sid || '').slice(0, 60) || 'anon',
    idm: /^(ls|fp|uid|tmp)$/.test(String(b.idm || '')) ? b.idm : 'ls',
    session_id: null,
    site_id: site.id,
    event,
    path: String(b.p || '/').slice(0, 500),
    title: event === 'pv' ? String(b.ti || '').slice(0, 300) : '',
    url: event === 'pv' ? url : '',
    host: event === 'pv' ? host.slice(0, 100) : '',
    dur: event === 'leave' ? clampInt(b.d, 0, 86400) : null,
    ref: String(b.r || '').slice(0, 500),
    src_category: final.category,
    src_name: final.name,
    src_term: event === 'pv' ? String(final.term || '').slice(0, 200) : '',
    ua,
    device,
    os,
    browser,
    lang: attr.parseLang(req.headers['accept-language']),
    tz: attr.safeTz(b.tz),
    sr: String(b.sr || '').slice(0, 20),
    scroll_max: event === 'leave' ? clampInt(b.sm, 0, 100) : null,
    ip_hash,
    ip_prefix,
    ip: site.store_ip ? ip : '',
    geo_country: g.country,
    geo_region: g.region,
    geo_city: g.city,
    geo_isp: g.isp,
    utm_source: utmSource,
    utm_medium: utmMedium,
    utm_campaign: utmCampaign,
    ev: event === 'ev' ? String(b.ev || '').slice(0, 60) : null,
    x: event === 'click' ? clampInt(b.x, 0, 50000) : null,
    y: event === 'click' ? clampInt(b.y, 0, 500000) : null,
    pw: event === 'click' ? clampInt(b.pw, 0, 50000) : null,
    ph: event === 'click' ? clampInt(b.ph, 0, 500000) : null,
    isBot,
  };
}

const dedupe = new Map();
setInterval(() => {
  const cutoff = Date.now() - 60000;
  for (const [k, v] of dedupe) if (v < cutoff) dedupe.delete(k);
}, 60000).unref();

const recBuf = new Map();
function saveRec(siteId, sid, pathName, ua, parts) {
  const data = zlib.gzipSync(Buffer.from(JSON.stringify(parts.flat())));
  db.prepare('INSERT INTO recordings (site_id,session_id,ts,path,ua,data) VALUES (?,?,?,?,?,?)')
    .run(siteId, sid, Math.floor(Date.now() / 1000), pathName, ua, data);
}

const server = http.createServer(async (req, res) => {
  let u;
  try {
    u = new URL(req.url, 'http://x');
  } catch (e) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('bad request');
  }
  const p = u.pathname;

  try {
    const locale = i18n.detect(req, u);
    if (u.searchParams.get('lang')) {
      res.setHeader('Set-Cookie',
        `mslang=${locale}; Path=/; Max-Age=31536000; SameSite=Lax${isHttps(req) ? '; Secure' : ''}`);
    }
    return await i18n.runWith(locale, () => handle(req, res, u, p, locale));
  } catch (e) {
    return fail500(req, res, e, p);
  }
});

function fail500(req, res, e, p) {
  console.error(`[500] ${req.method} ${p} — ${e && e.stack ? e.stack.split('\n').slice(0, 4).join('\n') : e}`);
  try {
    if (res.headersSent) return res.end();
    res.writeHead(500, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end('<!doctype html><meta charset="utf-8"><title>出错了</title>'
      + '<div style="font:16px/1.7 system-ui;max-width:32em;margin:15vh auto;padding:0 20px">'
      + '<h1 style="font-size:20px">这个页面出错了</h1>'
      + '<p style="color:#5b6472">已经记录下来。你可以先回<a href="/admin">数据后台</a>，或者稍后再试。</p></div>');
  } catch (e2) { try { res.destroy(); } catch (e3) {} }
}

async function handle(req, res, u, p, locale) {

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'");
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  // Host 白名单：伪造 Host 直接 421，不进入业务逻辑
  if (!G.hostAllowed(req.headers.host, EDGE_OPTS)) {
    return json(res, 421, { ok: false, err: 'misdirected request' });
  }
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');

  // 统一限流（采集入口 /collect 不在此列，避免误杀真实访客）
  try {
    const rg = STAT_GATE.check(req, p, auth.clientIp(req));
    if (rg) return json(res, 429, { ok: false, err: '操作太频繁，请稍后再试' }, {
      'Retry-After': String(rg.retryAfter), 'Cache-Control': 'no-store',
    });
  } catch (e) { console.error('[rate-gate]', e && e.message); }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, G.corsHeaders(req, { allowAny: true, methods: 'GET,POST,OPTIONS' }, true));
    return res.end();
  }

  if (await CHANNELAPI.mount(req, res, p, {
    channel: 'stat',
    label: '统计',
    dataDir: path.dirname(DB_FILE),
    db: () => db,
    summary: () => {
      const now = Math.floor(Date.now() / 1000);
      const dayStart = now - (now % 86400) + 8 * 3600;   
      const one = (sql, ...a) => { try { return db.prepare(sql).get(...a).n || 0; } catch (e) { return 0; } };
      const todayPv = one('SELECT COALESCE(SUM(pv),0) n FROM sessions WHERE start_ts>=?', dayStart);
      const todayUv = one('SELECT COUNT(DISTINCT vid) n FROM sessions WHERE start_ts>=?', dayStart);
      const online = one('SELECT COUNT(DISTINCT vid) n FROM sessions WHERE end_ts>=?', now - 300);
      const sites = one('SELECT COUNT(*) n FROM sites');
      const users = one('SELECT COUNT(*) n FROM users');
      const events = one('SELECT COALESCE(SUM(n),0) n FROM events WHERE day>=?',
        new Date(dayStart * 1000).toISOString().slice(0, 10));
      return { sites, users, todayPv, todayUv, online, todayEvents: events };
    },
  })) return;

  
  if (p === '/s.js' && u.searchParams.get('s')) {
    return serveMergedAgent(req, res, u);
  }
  if (p === '/s.js' || /^\/s\.v\d+\.js$/.test(p)) {
    const inm = req.headers['if-none-match'];
    if (inm && inm.includes(LOADER_ETAG)) { res.writeHead(304, { ETag: LOADER_ETAG }); return res.end(); }
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*',
      ETag: LOADER_ETAG,
    });
    return res.end(LOADER);
  }

  if (p === '/a.js') {
    const siteId = String(u.searchParams.get('s') || '').slice(0, 32);
    const origin = String(u.searchParams.get('o') || '').slice(0, 200);
    const site = siteId ? siteById(siteId) : null;
    if (!site) return txt(res, 404, '/* unknown site */', 'application/javascript; charset=utf-8');

    
    const { code, etag } = agentFor(site, origin);
    const inm = req.headers['if-none-match'];
    if (inm && inm.includes(etag)) { res.writeHead(304, { ETag: etag }); return res.end(); }
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=60, stale-while-revalidate=86400',
      'Access-Control-Allow-Origin': '*',
      ETag: etag,
    });
    return res.end(code);
  }

  if (p === '/rrweb.min.js' || p === '/rrweb-player.min.js' || p === '/rrweb-player.css') {
    const f = path.join(__dirname, 'public', p.slice(1));
    if (!fs.existsSync(f)) return txt(res, 404, 'not found');
    res.writeHead(200, {
      'Content-Type': p.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*',
    });
    return res.end(fs.readFileSync(f));
  }

  const CSRF_EXEMPT = new Set(['/api/logout']);
  if (req.method === 'POST' && p.startsWith('/api/') && p !== '/collect'
      && !CSRF_EXEMPT.has(p) && identity.tokenOf(req)) {
    if (!internalServiceCall(req) && !sameOriginWrite(req)) {
      return json(res, 403, { ok: false, err: '跨站请求已被拒绝（同源校验未通过）' });
    }
  }

  if (p === '/collect') {
    if (req.method !== 'POST') return json(res, 405, { ok: false }, { 'Access-Control-Allow-Origin': '*' });
    const raw = await readBody(req);
    if (raw == null) return json(res, 413, { ok: false, err: 'too large' }, { 'Access-Control-Allow-Origin': '*' });

    let b;
    try { b = JSON.parse(raw); } catch { return json(res, 400, { ok: false }, { 'Access-Control-Allow-Origin': '*' }); }

    const siteId = String(b.site || '').slice(0, 32);
    const site = siteId ? siteById(siteId) : null;
    if (!site) return json(res, 403, { ok: false, err: 'unknown site' }, { 'Access-Control-Allow-Origin': '*' });

    if (!domainMatches(hostOfOrigin(req), site.domain)) {
      return json(res, 403, { ok: false, err: 'domain mismatch' }, { 'Access-Control-Allow-Origin': '*' });
    }

    if (!site.enabled) return json(res, 200, { ok: true, off: 1 }, { 'Access-Control-Allow-Origin': '*' });

    const now = Math.floor(Date.now() / 1000);
    const ip = geo.clientIp(req);

    for (const r of db.prepare('SELECT cidr FROM ip_rules WHERE site_id=?').all(siteId)) {
      if (geo.ipInRule(ip, r.cidr)) return json(res, 200, { ok: true, filtered: 1 }, { 'Access-Control-Allow-Origin': '*' });
    }

    if (b.t === 'rec' && Array.isArray(b.ev)) {
      const rsid = String(b.sid || '').slice(0, 40) || 'anon';
      const k = rsid + '|' + String(b.p || '');
      const e = recBuf.get(k) || { parts: [], rc: 1, path: String(b.p || '/'), ua: String(req.headers['user-agent'] || '').slice(0, 400) };
      e.rc = Math.min(200, parseInt(b.rc, 10) || 1);
      e.parts[Math.min(200, parseInt(b.ri, 10) || 0)] = b.ev;
      recBuf.set(k, e);
      if (recBuf.size > 200) recBuf.delete(recBuf.keys().next().value);
      const got = e.parts.filter(Boolean).length;
      if (got >= e.rc) { saveRec(siteId, rsid, e.path, e.ua, e.parts.filter(Boolean)); recBuf.delete(k); }
      return json(res, 200, { ok: true }, { 'Access-Control-Allow-Origin': '*' });
    }

    const rec = normalize(b, req, site, ip, now);

    const dk = `${rec.site_id}|${rec.vid}|${rec.path}|${rec.event}`;
    if (dedupe.has(dk) && Date.now() - dedupe.get(dk) < 1000) {
      return json(res, 200, { ok: true, dedup: 1 }, { 'Access-Control-Allow-Origin': '*' });
    }
    dedupe.set(dk, Date.now());

    enqueue(rec);
    return json(res, 200, { ok: true }, { 'Access-Control-Allow-Origin': '*' });
  }

  if (p === '/api/health') {
    return json(res, 200, {
      ok: true, db: DB_FILE, queue: queue.length,
      lastFlushAgo: Math.round((Date.now() - lastFlushAt) / 1000),
      up: Math.round(process.uptime()),
      build: BUILD_ID,
      reports: reportPool.statsSnapshot(),
    });
  }

  if (p === '/api/register') {
    return json(res, 410, { ok: false, err: LOGIN_LOCAL ? '本站不开放自助注册，请找站长开通' : '注册在统一的账号入口，请到那边注册后再回来' });
  }

  if (p === '/api/login') {
    
    if (!LOGIN_LOCAL) {
      return json(res, 410, { ok: false, err: '登录已统一到账号入口', url: PUBLIC_ORIGIN_BLOG + '/login' });
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, err: '请用 POST' });
    const r = await localLoginAttempt(req, await readBody(req));
    if (!r.ok) return json(res, r.err.includes('暂时不可用') ? 503 : 401, { ok: false, err: r.err });
    const back = '/admin';
    return json(res, 200, { ok: true, next: back, user: r.user },
      { 'Set-Cookie': sessionCookieHeader(req, r.tok) });
  }

  if (p === '/api/logout') {
    await ACCOUNTD.logout(req.headers.cookie || '');
    identity.forget(identity.tokenOf(req));
    auth.destroySession(req);   

    const clear = [
      
      ...(LOGIN_LOCAL ? [] : [`lvsess=; Path=/; Domain=${hubDomain()}; HttpOnly; SameSite=Lax; Max-Age=0` + (isHttps(req) ? '; Secure' : '')]),
      `lvsess=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` + (isHttps(req) ? '; Secure' : ''),
      auth.clearCookie({ secure: isHttps(req) }),
    ];
    if (req.method === 'GET') {
      res.writeHead(302, { Location: PUBLIC_ORIGIN_BLOG + '/', 'Set-Cookie': clear, 'Cache-Control': 'no-store' });
      return res.end();
    }
    return json(res, 200, { ok: true, next: PUBLIC_ORIGIN_BLOG + '/' }, { 'Set-Cookie': clear });
  }

  if (p === '/api/me') {
    const s = await auth.getSession(req);
    if (!s) return json(res, 401, { ok: false });

    if (req.method === 'GET') {
      const u = db.prepare(`SELECT id,email,nickname,role,status,created_at,last_login_at,
        last_login_ip,login_count FROM users WHERE id=?`).get(s.userId);
      return json(res, 200, {
        ok: true, userId: s.userId, email: s.email, display: s.display,
        isAdmin: s.isAdmin, nickname: u.nickname,
        createdAt: u.created_at, lastLoginAt: u.last_login_at,
        lastLoginIp: u.last_login_ip, loginCount: u.login_count,
      });
    }

    if (req.method === 'PATCH') {
      const raw = await readBody(req);
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
      if (b.nickname !== undefined) {
        const nick = String(b.nickname).trim().slice(0, 20);
        if (/[\u0000-\u001f]/.test(nick)) return json(res, 400, { ok: false, err: '昵称包含非法字符' });
        db.prepare('UPDATE users SET nickname=? WHERE id=?').run(nick, s.userId);
      }
      return json(res, 200, { ok: true });
    }
  }

  if (p === '/api/me/password') {
    return json(res, 410, { ok: false, err: LOGIN_LOCAL ? '密码由站长管理，请联系站长重置' : '密码在账号入口的用户中心修改', url: LOGIN_LOCAL ? '' : PUBLIC_ORIGIN_BLOG + '/account?p=security' });
  }


  if (p.startsWith('/api/admin/')) {
    const s = await auth.getSession(req);
    if (!s) return json(res, 401, { ok: false, err: '请先登录' });
    if (p === '/api/admin/iam') {
      return json(res, 200, { ok: true, isAdmin: !!s.isAdmin, email: s.email, display: s.display });
    }
    if (!s.isAdmin) return json(res, 403, { ok: false, err: '只有统计管理员能做这个操作' });

    const A = (action, target, detail) => OPS.audit({
      actor: { userId: s.userId, email: s.email }, ip: auth.clientIp(req), action, target, detail,
    });

    if (p === '/api/admin/users' && req.method === 'POST') {
      const raw = await readBody(req);
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
      const email = String(b.email || '').trim().toLowerCase().slice(0, 120);
      const nickname = String(b.nickname || '').trim().slice(0, 20);
      if (!/^[a-z0-9][a-z0-9._@-]{2,119}$/.test(email)) {
        return json(res, 400, { ok: false, err: '账号只能包含字母、数字、点、下划线、横线和 @，3~120 位' });
      }
      const pw = String(b.pw || '').trim() || ('ms' + crypto.randomBytes(5).toString('hex'));
      if (pw.length < 8) return json(res, 400, { ok: false, err: '密码至少 8 位' });
      const tier = b.tier === 'vip' ? 'vip' : 'free';
      const role = b.role === 'admin' ? 'admin' : 'user';
      const now = Math.floor(Date.now() / 1000);

      const adc = await ACCOUNTD.register({
        username: email, pw,
        nickname: nickname || email,
        siteName: String(b.siteName || '').trim().slice(0, 60) || email,
        siteUrl: normDomain(b.siteUrl) || 'example.com',
        reason: '由统计管理员直接创建',
      });
      if (adc.down) return json(res, 503, { ok: false, err: '账号服务暂时不可用，请稍后重试' });
      if (!adc.ok) {
        return json(res, adc.status === 409 ? 409 : 400,
          { ok: false, err: adc.err || '创建账号失败' });
      }

      let uid;
      try {
        const info = db.prepare(`INSERT INTO users
          (email,pw_hash,created_at,nickname,role,pw_changed_at,approved,approved_at,audit_note,tier,
           apply_site_name,apply_site_url,apply_reason)
          VALUES (?,?,?,?,?,?,1,?,'管理员直接创建',?,?,?,'')`)
          .run(email, ACCOUNTD_PW, now, nickname,
            role, now, now, role === 'admin' ? 'vip' : tier,
            String(b.siteName || '').trim().slice(0, 60),
            normDomain(b.siteUrl));
        uid = Number(info.lastInsertRowid);
      } catch (e) {
        const hit = db.prepare('SELECT id FROM users WHERE email=?').get(email);
        if (hit) uid = hit.id;
        else return json(res, 500, { ok: false, err: '账号已建好，但本地资料没写成功' });
      }

      let site = null;
      const host = normDomain(b.siteUrl);
      if (isValidDomain(host) && !db.prepare('SELECT id FROM sites WHERE domain=?').get(host)) {
        const sid = crypto.randomBytes(4).toString('hex');
        db.prepare(`INSERT INTO sites (id,name,domain,tz_offset,retention_days,store_ip,features,record_rate,enabled,vip,created_at)
          VALUES (?,?,?,480,90,0,'depth',0,1,?,?)`)
          .run(sid, String(b.siteName || host).slice(0, 100), host, tier === 'vip' ? 1 : 0, now);
        db.prepare('INSERT INTO members (site_id,user_id,role,created_at) VALUES (?,?,?,?)')
          .run(sid, uid, 'owner', now);
        dropSiteCache();
        site = { id: sid, domain: host };
      }
      A('user.create', 'users:' + uid, `新建账号 ${email}` + (site ? `（含站点 ${site.domain}）` : ''));
      return json(res, 200, { ok: true, uid, password: pw, site,
        note: '把账号和密码转告对方，让他登录后到「安全设置」改掉密码' });
    }

    if (p === '/api/admin/settings') {
      if (req.method === 'GET') return json(res, 200, { ok: true, settings: OPS.getSettings(), quota: OPS.quotaLeft() });
      if (req.method === 'PATCH' || req.method === 'POST') {
        const raw = await readBody(req);
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
        const r = OPS.saveSettings(b);
        if (!r.ok) return json(res, 400, { ok: false, err: r.err });
        OPS.audit({
          actor: { userId: s.userId, email: s.email }, ip: auth.clientIp(req),
          action: 'settings.save', target: 'platform',
          detail: '改设置：' + Object.keys(b).filter(k => OPS.SETTING_KEYS.indexOf(k) !== -1).join(', '),
        });
        return json(res, 200, { ok: true, settings: r.saved, quota: OPS.quotaLeft() });
      }
    }

    if (p === '/api/admin/audit') {
      if (req.method !== 'GET') return json(res, 405, { ok: false });
      const q = Object.fromEntries(u.searchParams);
      return json(res, 200, { ok: true, ...OPS.listAudit(q) });
    }

    const mm = /^\/api\/admin\/sites\/([a-f0-9]{8})\/members(?:\/(\d+))?$/.exec(p);
    if (mm) {
      const siteId = mm[1];
      if (!db.prepare('SELECT 1 FROM sites WHERE id=?').get(siteId)) {
        return json(res, 404, { ok: false, err: '站点不存在' });
      }
      if (req.method === 'GET') {
        return json(res, 200, { ok: true, members: OPS.members(siteId) });
      }
      if (req.method === 'POST') {
        const raw = await readBody(req);
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
        const r = OPS.addMember(siteId, b.email);
        if (!r.ok) return json(res, 400, { ok: false, err: r.err });
        OPS.audit({
          actor: { userId: s.userId, email: s.email }, ip: auth.clientIp(req),
          action: 'site.member.add', target: 'sites:' + siteId,
          detail: '加入成员 ' + r.email,
        });
        dropSiteCache();
        return json(res, 200, { ok: true, members: OPS.members(siteId) });
      }
      if (req.method === 'DELETE') {
        const uid = parseInt(mm[2], 10) || 0;
        const r = OPS.removeMember(siteId, uid);
        if (!r.ok) return json(res, 400, { ok: false, err: r.err });
        OPS.audit({
          actor: { userId: s.userId, email: s.email }, ip: auth.clientIp(req),
          action: 'site.member.remove', target: 'sites:' + siteId,
          detail: '移除成员 users:' + uid,
        });
        dropSiteCache();
        return json(res, 200, { ok: true, members: OPS.members(siteId) });
      }
    }

    if (p === '/api/admin/sites' && req.method === 'POST') {
      const raw = await readBody(req);
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
      const domain = normDomain(b.domain);
      if (!isValidDomain(domain)) return json(res, 400, { ok: false, err: '域名格式不对，例如 example.com' });
      if (db.prepare('SELECT id FROM sites WHERE domain=?').get(domain)) {
        return json(res, 409, { ok: false, err: '这个域名已经登记过了' });
      }
      const ownerMail = String(b.owner || '').trim().toLowerCase().slice(0, 120);
      let owner = { id: s.userId, email: s.email, tier: s.isVip ? 'vip' : 'free' };
      if (ownerMail) {
        const u = db.prepare('SELECT id,email,tier FROM users WHERE email=?').get(ownerMail);
        if (!u) return json(res, 400, { ok: false, err: '没有这个账号：' + ownerMail });
        owner = u;
      }
      const id = crypto.randomBytes(4).toString('hex');
      const now = Math.floor(Date.now() / 1000);
      const name = String(b.name || '').trim().slice(0, 100) || domain;
      db.prepare(`INSERT INTO sites (id,name,domain,tz_offset,retention_days,store_ip,features,record_rate,enabled,vip,created_at)
        VALUES (?,?,?,480,90,0,'depth',0,1,?,?)`).run(id, name, domain, owner.tier === 'vip' ? 1 : 0, now);
      db.prepare('INSERT INTO members (site_id,user_id,role,created_at) VALUES (?,?,?,?)').run(id, owner.id, 'owner', now);
      dropSiteCache();
      A('site.create', 'sites:' + id, '新建站点 ' + domain + '（' + name + '），所有者 ' + owner.email);
      return json(res, 200, { ok: true, id });
    }

    const m = /^\/api\/admin\/(users|sites)\/(.+)$/.exec(p);
    if (!m) return json(res, 404, { ok: false });

    if (m[1] === 'users') {
      const uid = parseInt(m[2], 10) || 0;
      const target = db.prepare(`SELECT id,email,role,approved,approved_at,tier,
        apply_site_name,apply_site_url FROM users WHERE id=?`).get(uid);
      if (!target) return json(res, 404, { ok: false, err: '用户不存在' });

      if (req.method === 'PATCH') {
        const raw = await readBody(req);
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
        const sets = [], args = [];

        if (b.status !== undefined) {
          const st = b.status === 'active' ? 'active' : 'disabled';
          if (uid === s.userId && st === 'disabled') {
            return json(res, 400, { ok: false, err: '不能停用自己的账号' });
          }
          sets.push('status=?'); args.push(st);
          if (st === 'disabled') auth.killUserSessions(uid);   
        }
        if (b.role !== undefined) {
          const role = b.role === 'admin' ? 'admin' : 'user';
          if (uid === s.userId && role !== 'admin') {
            return json(res, 400, { ok: false, err: '不能撤销自己的超管权限' });
          }
          if (role === 'user') {
            const admins = db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").get().c;
            if (admins <= 1) return json(res, 400, { ok: false, err: '这是最后一名超管，不能降级' });
          }
          sets.push('role=?'); args.push(role);
          if (role === 'admin') {
            sets.push("tier=?");
            args.push('vip');
            if (!target.approved) {
              sets.push('approved=?', 'approved_at=?');
              args.push(1, Math.floor(Date.now() / 1000));
            }
          }
        }

        if (b.approved !== undefined) {
          const ok = b.approved ? 1 : 0;
          sets.push('approved=?', 'approved_at=?', 'approved_by=?');
          args.push(ok, Math.floor(Date.now() / 1000), s.userId);
          if (b.note !== undefined) { sets.push('audit_note=?'); args.push(String(b.note).slice(0, 200)); }
          else if (!ok) { sets.push('audit_note=?'); args.push('审核未通过，如有疑问请联系统计管理员'); }
        } else if (b.note !== undefined) {
          sets.push('audit_note=?'); args.push(String(b.note).slice(0, 200));
        }

        if (b.tier !== undefined) {
          const tier = b.tier === 'vip' ? 'vip' : 'free';
          sets.push('tier=?'); args.push(tier);
        }

        if (!sets.length) return json(res, 400, { ok: false, err: '没有要改的字段' });
        args.push(uid);
        db.prepare(`UPDATE users SET ${sets.join(',')} WHERE id=?`).run(...args);

        let createdSite = null;
        if (b.approved) {
          if (b.siteName !== undefined || b.siteUrl !== undefined) {
            db.prepare('UPDATE users SET apply_site_name=?, apply_site_url=? WHERE id=?').run(
              String(b.siteName || '').trim().slice(0, 60) || target.apply_site_name || '',
              normDomain(b.siteUrl) || target.apply_site_url || '', uid);
            target.apply_site_name = String(b.siteName || '').trim().slice(0, 60) || target.apply_site_name;
            target.apply_site_url = normDomain(b.siteUrl) || target.apply_site_url;
          }
          const host = normDomain(target.apply_site_url);
          if (isValidDomain(host)) {
            const exists = db.prepare('SELECT id FROM sites WHERE domain=?').get(host);
            const has = db.prepare('SELECT 1 FROM members WHERE user_id=? LIMIT 1').get(uid);
            if (!exists && !has) {
              const sid = crypto.randomBytes(4).toString('hex');
              const now2 = Math.floor(Date.now() / 1000);
              const vip = target.tier === 'vip' || target.role === 'admin' ? 1 : 0;
              db.prepare(`INSERT INTO sites (id,name,domain,tz_offset,retention_days,store_ip,features,record_rate,enabled,vip,created_at)
                VALUES (?,?,?,480,90,0,'depth',0,1,?,?)`)
                .run(sid, String(target.apply_site_name || host).slice(0, 100), host, vip, now2);
              db.prepare('INSERT INTO members (site_id,user_id,role,created_at) VALUES (?,?,?,?)')
                .run(sid, uid, 'owner', now2);
              dropSiteCache();
              createdSite = { id: sid, domain: host };
            } else if (exists) {
              db.prepare('UPDATE users SET audit_note=? WHERE id=?')
                .run(`审核通过。申请域名 ${host} 已被占用，请登录后自行添加站点`, uid);
            }
          }
        }

        if (b.tier !== undefined) {
          const tier = b.tier === 'vip' ? 'vip' : 'free';
          const siteIds = db.prepare('SELECT site_id FROM members WHERE user_id=?').all(uid).map(r => r.site_id);
          for (const sid of siteIds) {
            db.prepare('UPDATE sites SET vip=? WHERE id=?').run(tier === 'vip' ? 1 : 0, sid);
            if (tier !== 'vip') {
              db.prepare("UPDATE sites SET features=?, record_rate=0 WHERE id=?")
                .run(parseFeatures(
                  db.prepare('SELECT features FROM sites WHERE id=?').get(sid).features
                ).filter(f => f !== 'rec').join(','), sid);
            }
          }
          dropSiteCache();
        }
        if (b.approved === 0) auth.killUserSessions(uid);

        const who = target.email;
        if (b.approved !== undefined) A(b.approved ? 'user.approve' : 'user.reject', 'users:' + uid,
          (b.approved ? '通过审核 ' : '驳回审核 ') + who + (createdSite ? `（自动建站 ${createdSite.domain}）` : ''));
        if (b.role !== undefined) A('user.role', 'users:' + uid, (b.role === 'admin' ? '设为超管 ' : '撤销超管 ') + who);
        if (b.tier !== undefined) A('user.tier', 'users:' + uid, (b.tier === 'vip' ? '设为 VIP ' : '取消 VIP ') + who);
        if (b.status !== undefined) A('user.status', 'users:' + uid, (b.status === 'active' ? '启用 ' : '停用 ') + who);
        if (b.nickname !== undefined) A('user.nickname', 'users:' + uid, '改昵称 ' + who);

        return json(res, 200, { ok: true, createdSite });
      }

      if (req.method === 'POST' && /\/reset-password$/.test(p)) {
        const tmp = 'Ms' + crypto.randomBytes(5).toString('hex') + '9a';
        const cp = await ACCOUNTD.adminResetPassword(target.email, tmp, req.headers.cookie || '');
        if (cp.down) return json(res, 503, { ok: false, err: '账号服务暂时不可用，请稍后重试' });
        if (!cp.ok) return json(res, 400, { ok: false, err: cp.err || '重置失败' });

        const now = Math.floor(Date.now() / 1000);
        db.prepare('UPDATE users SET pw_hash=?, pw_changed_at=? WHERE id=?')
          .run(ACCOUNTD_PW, now, uid);
        auth.killUserSessions(uid);   
        A('user.resetpw', 'users:' + uid, '重置密码 ' + target.email);   
        return json(res, 200, { ok: true, password: tmp,
          note: '密码由统一账号中心管理，这次重置在那边同样生效。把临时密码告诉对方，让他登录后立刻改掉' });
      }

      if (req.method === 'DELETE') {
        if (uid === s.userId) return json(res, 400, { ok: false, err: '不能删除自己' });
        db.prepare('DELETE FROM members WHERE user_id=?').run(uid);
        db.prepare('DELETE FROM auth_sessions WHERE user_id=?').run(uid);
        const mail = (db.prepare('SELECT email FROM users WHERE id=?').get(uid) || {}).email || '';
        db.prepare('DELETE FROM users WHERE id=?').run(uid);
        A('user.delete', 'users:' + uid, '删除账号 ' + mail);
        return json(res, 200, { ok: true });
      }
    }

    if (m[1] === 'sites') {
      const siteId = String(m[2] || '');
      if (!/^[a-f0-9]{8}$/.test(siteId)) return json(res, 400, { ok: false });
      const site = db.prepare('SELECT id FROM sites WHERE id=?').get(siteId);
      if (!site) return json(res, 404, { ok: false, err: '站点不存在' });

      if (req.method === 'PATCH') {
        const raw = await readBody(req);
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
        const changed = [];
        if (b.enabled !== undefined) {
          db.prepare('UPDATE sites SET enabled=? WHERE id=?').run(b.enabled ? 1 : 0, siteId);
          changed.push(b.enabled ? '开启采集' : '停止采集');
        }
        if (b.name !== undefined) {
          const nm = String(b.name).trim().slice(0, 100);
          if (!nm) return json(res, 400, { ok: false, err: '站名不能为空' });
          db.prepare('UPDATE sites SET name=? WHERE id=?').run(nm, siteId);
          changed.push('改名');
        }
        if (b.domain !== undefined) {
          const dm = normDomain(b.domain);
          if (!isValidDomain(dm)) return json(res, 400, { ok: false, err: '域名格式不对，例如 example.com' });
          const dup = db.prepare('SELECT id FROM sites WHERE domain=? AND id<>?').get(dm, siteId);
          if (dup) return json(res, 409, { ok: false, err: '这个域名已经登记在别的站上了' });
          db.prepare('UPDATE sites SET domain=? WHERE id=?').run(dm, siteId);
          changed.push('改域名');
        }
        if (b.tz_offset !== undefined) {
          const tz = parseInt(b.tz_offset, 10);
          if (!Number.isFinite(tz) || tz < -720 || tz > 840 || tz % 15 !== 0) {
            return json(res, 400, { ok: false, err: '时区要填 -720~840 之间的 15 的倍数（分钟）' });
          }
          db.prepare('UPDATE sites SET tz_offset=? WHERE id=?').run(tz, siteId);
          changed.push('时区');
        }
        if (b.record_rate !== undefined) {
          const rr = parseInt(b.record_rate, 10) || 0;
          if (rr < 0 || rr > 100) return json(res, 400, { ok: false, err: '录屏采样要填 0~100（0 = 关闭）' });
          db.prepare('UPDATE sites SET record_rate=? WHERE id=?').run(rr, siteId);
          changed.push('录屏采样 ' + rr + '%');
        }
        if (changed.length) {
          dropSiteCache();   
          A('site.update', 'sites:' + siteId, changed.join('、'));
        }
        return json(res, 200, { ok: true });
      }

      if (req.method === 'DELETE') {
        const raw = await readBody(req);
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
        if (b.confirm !== siteId) {
          return json(res, 400, { ok: false, err: '需要确认：请把站点 ID 原样传回来' });
        }
        db.prepare('DELETE FROM members WHERE site_id=?').run(siteId);
        db.prepare('DELETE FROM sites WHERE id=?').run(siteId);
        db.prepare('DELETE FROM sessions WHERE site_id=?').run(siteId);
        db.prepare('DELETE FROM agg_day WHERE site_id=?').run(siteId);
        db.prepare('DELETE FROM agg_hour WHERE site_id=?').run(siteId);
        db.prepare('DELETE FROM events WHERE site_id=?').run(siteId);
        db.prepare('DELETE FROM recordings WHERE site_id=?').run(siteId);
        db.prepare('DELETE FROM share_tokens WHERE site_id=?').run(siteId);
        for (const t of T.existingTables(db)) {
          db.prepare(`DELETE FROM ${t} WHERE site_id=?`).run(siteId);
        }
        dropSiteCache();
        A('site.delete', 'sites:' + siteId, '删除站点（连同全部数据）');
        return json(res, 200, { ok: true });
      }
    }
    return json(res, 404, { ok: false });
  }

  if (p === '/api/sites') {
    const s = await auth.getSession(req);
    if (!s) return json(res, 401, { ok: false });
    if (req.method === 'GET') {
      const rows = db.prepare(`SELECT s.* FROM sites s JOIN members m ON m.site_id=s.id
        WHERE m.user_id=? AND COALESCE(s.archived,0)=0 ORDER BY s.created_at DESC`).all(s.userId);
      const origin = process.env.PUBLIC_ORIGIN || 'https://stat.laolv.org';
      const flow = siteFlows(rows.map(r => r.id));
      return json(res, 200, {
        ok: true,
        sites: rows.map(r => {
          const f = flow.get(r.id) || {};
          return {
            id: r.id, name: r.name, domain: r.domain, base_url: r.base_url || '', tz_offset: r.tz_offset,
            features: parseFeatures(r.features), record_rate: r.record_rate, enabled: !!r.enabled,
            uv: f.uv || 0, ip: f.ip || 0, pv: f.pv || 0, pv_total: f.pv_total || 0,
            snippet: snippetFor(origin, r.id),
          };
        }),
      });
    }
    if (req.method === 'POST') {
      if (!auth.canActivate(s)) {
        return json(res, 403, {
          ok: false, code: 'pending_approval',
          err: '账号还在审核中，通过后才能创建站点。审核结果会显示在用户中心。',
        });
      }

      const quota = OPS.quotaLeft();
      if (quota.remain !== null && quota.remain <= 0) {
        return json(res, 403, {
          ok: false, code: 'quota_full',
          quota,
          err: `免费名额已满（前 ${quota.quota} 个站点已全部用完）。可以写信告诉我你要统计哪个站，有空位我第一时间通知你。`,
        });
      }

      const raw = await readBody(req);
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
      let domain = normDomain(b.domain);
      if (!isValidDomain(domain)) {
        return json(res, 400, { ok: false, err: '域名格式不对，例如 example.com' });
      }
      if (db.prepare('SELECT id FROM sites WHERE domain=?').get(domain)) {
        return json(res, 409, { ok: false, err: '这个域名已经登记过了' });
      }
      const id = crypto.randomBytes(4).toString('hex');
      const now = Math.floor(Date.now() / 1000);
      const vip = s.isVip ? 1 : 0;
      db.prepare(`INSERT INTO sites (id,name,domain,tz_offset,retention_days,store_ip,features,record_rate,enabled,vip,created_at)
        VALUES (?,?,?,480,90,0,'depth',0,1,?,?)`).run(id, String(b.name || domain).slice(0, 100), domain, vip, now);
      db.prepare('INSERT INTO members (site_id,user_id,role,created_at) VALUES (?,?,?,?)').run(id, s.userId, 'owner', now);
      dropSiteCache();
      const origin = process.env.PUBLIC_ORIGIN || 'https://stat.laolv.org';
      return json(res, 200, { ok: true, id, snippet: snippetFor(origin, id) });
    }
  }

  
  const siteM = /^\/api\/sites\/([A-Za-z0-9_-]{1,40})(?:\/(.*))?$/.exec(p);
  if (siteM) {
    const s = await auth.getSession(req);
    const shareToken = String(u.searchParams.get('share') || req.headers['x-share-token'] || '');
    let role = null, viewerId = null;
    
    if (s) { role = auth.roleOfWithAdmin(siteM[1], s); viewerId = s.userId; }
    if (!role && shareToken) {
      const t = db.prepare('SELECT * FROM share_tokens WHERE token=? AND site_id=?').get(shareToken, siteM[1]);
      if (t && (!t.exp || t.exp > Date.now())) role = 'viewer';
    }
    if (!role) return json(res, s || shareToken ? 404 : 401, { ok: false, err: '站点不存在' });

    const sub = siteM[2] || '';
    const site = db.prepare('SELECT * FROM sites WHERE id=?').get(siteM[1]);
    if (!site) return json(res, 404, { ok: false, err: '站点不存在' });

    if (sub === 'ip-rules') {
      if (!auth.canWrite(role)) return json(res, 403, { ok: false, err: '只读成员不能修改' });
      if (req.method === 'POST') {
        const raw = await readBody(req);
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
        const cidr = String(b.cidr || '').trim().slice(0, 60);
        if (!/^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/.test(cidr)) {
          return json(res, 400, { ok: false, err: 'IP 格式不对，例如 1.2.3.4 或 10.0.0.0/8' });
        }
        db.prepare('INSERT INTO ip_rules (site_id,cidr,note,created_at) VALUES (?,?,?,?)')
          .run(site.id, cidr, String(b.note || '').slice(0, 100), Math.floor(Date.now() / 1000));
        return json(res, 200, { ok: true });
      }
      if (req.method === 'GET') {
        return json(res, 200, { ok: true, rules: db.prepare('SELECT * FROM ip_rules WHERE site_id=? ORDER BY id DESC').all(site.id) });
      }
    }

    const ruleM = /^ip-rules\/(\d+)$/.exec(sub);
    if (ruleM && req.method === 'DELETE') {
      if (!auth.canWrite(role)) return json(res, 403, { ok: false, err: '只读成员不能修改' });
      db.prepare('DELETE FROM ip_rules WHERE id=? AND site_id=?').run(parseInt(ruleM[1], 10) || 0, site.id);
      return json(res, 200, { ok: true });
    }

    
    if (sub === 'share') {
      if (!auth.canWrite(role)) return json(res, 403, { ok: false, err: '只读成员不能生成公开链接' });

      if (req.method === 'POST') {
        const raw = await readBody(req);
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
        const name = String(b.name || '').slice(0, 40) || '公开看板';
        
        const days = Math.max(0, Math.min(3650, Number(b.days) || 0));
        const exp = days ? Date.now() + days * 86400000 : 0;
        const token = crypto.randomBytes(12).toString('base64url');
        db.prepare('INSERT INTO share_tokens(token,site_id,name,exp,created_at) VALUES (?,?,?,?,?)')
          .run(token, site.id, name, exp, Math.floor(Date.now() / 1000));
        const base = (process.env.PUBLIC_ORIGIN || 'https://stat.laolv.org').replace(/\/$/, '');
        return json(res, 200, { ok: true, token, name, exp, url: base + '/admin?share=' + token });
      }
      return json(res, 405, { ok: false });
    }

    const shareM = /^share\/([A-Za-z0-9_-]{8,64})$/.exec(sub);
    if (shareM) {
      if (!auth.canWrite(role)) return json(res, 403, { ok: false, err: '只读成员不能撤销公开链接' });
      if (req.method === 'DELETE') {
        const r2 = db.prepare('DELETE FROM share_tokens WHERE token=? AND site_id=?').run(shareM[1], site.id);
        return json(res, 200, { ok: true, removed: Number(r2.changes || 0) });
      }
      return json(res, 405, { ok: false });
    }

    
    if (sub === 'export.csv') {
      if (req.method !== 'GET') return json(res, 405, { ok: false });
      const q = Object.fromEntries(u.searchParams);
      const w = REPORT.windowOf(site, q, Math.floor(Date.now() / 1000));
      const tz = site.tz_offset | 0;

      
      const where = ['site_id=?', 'start_ts>=?', 'start_ts<?'];
      const args = [site.id, w.from, w.to];
      const like = (col, v) => { if (v) { where.push(`${col}=?`); args.push(String(v).slice(0, 200)); } };
      like('host', q.host);
      like('device', q.device);
      like('entry_path', q.path);
      like('src_category', q.cat);
      if (q.vtype) { where.push('is_new=?'); args.push(q.vtype === 'new' ? 1 : 0); }
      if (q.city) { where.push('geo_city=?'); args.push(String(q.city).slice(0, 100)); }
      if (q.term) { where.push('src_term LIKE ?'); args.push('%' + String(q.term).slice(0, 100) + '%'); }

      const CAP = 50000;
      let rows = [];
      try {
        rows = db.prepare(`SELECT * FROM sessions
          WHERE ${where.join(' AND ')}
          ORDER BY start_ts DESC LIMIT ${CAP + 1}`).all(...args);
      } catch (e) {
        return json(res, 500, { ok: false, err: '导出失败：' + (e && e.message || e) });
      }
      const truncated = rows.length > CAP;
      if (truncated) rows = rows.slice(0, CAP);

      
      const cell = v => {
        const s = (v === null || v === undefined) ? '' : String(v);
        return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
      };
      const head = ['开始时间', '域名', '入口页', '退出页', '来源类别', '来源',
        '搜索词', '设备', '操作系统', '浏览器', '语言', '国家', '省/州', '城市',
        'IP', '页数', '时长(秒)', '滚动(%)', '新访客', '跳出'];
      const lines = [head.map(cell).join(',')];

      for (const r of rows) {
        lines.push([
          T.fmtDT(r.start_ts, tz),
          r.host || '',
          r.entry_path || '',
          r.exit_path || '',
          r.src_category || '',
          r.src_name || '',
          r.src_term || '',
          r.device || '',
          r.os || '',
          r.browser || '',
          r.lang || '',
          r.geo_country || '',
          r.geo_region || '',
          r.geo_city || '',
          
          (site.store_ip ? (r.ip || '') : (r.ip_prefix || '')),
          r.pv == null ? '' : r.pv,
          r.dur == null ? '' : r.dur,
          r.scroll_avg == null ? '' : r.scroll_avg,
          r.is_new ? '新访客' : '回访',
          r.bounce ? '是' : '否',
        ].map(cell).join(','));
      }

      const fname = `visits-${site.domain || site.id}-${T.dashYm(T.localYm(w.to, tz))}.csv`;
      const body = '\ufeff' + lines.join('\r\n') + '\r\n';
      res.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${fname.replace(/[^\w.\-]/g, '_')}"`,
        'content-length': Buffer.byteLength(body),
        'cache-control': 'no-store',
        'x-export-rows': String(rows.length),
        'x-export-truncated': truncated ? '1' : '0',
      });
      return res.end(body);
    }

    if (!sub || sub === 'report') {
      if (req.method === 'GET') {
        const q = Object.fromEntries(u.searchParams);
        const flags = {
          parts: u.searchParams.get('parts') || 'kpi',
          limit: u.searchParams.get('limit'),
          realtime: u.searchParams.has('realtime'),
          visits: u.searchParams.has('visits'),
          events: u.searchParams.has('events'),
          heat: u.searchParams.has('heat'),
          recs: u.searchParams.has('recs'),
          visitor: u.searchParams.has('visitor'),
          snapshot: u.searchParams.has('snapshot'),
          bot: u.searchParams.has('bot') ? (u.searchParams.get('bot') || '') : null,
          rec: u.searchParams.has('rec') ? u.searchParams.get('rec') : null,
        };
        const out = await reportPool.run('report', { siteId: site.id, q, flags },
          () => reportRun.runReport(db, site, q, flags));
        if (out.notFound) return json(res, 404, { ok: false });
        return json(res, 200, out);
      }
    }

    if (!sub) {
      if (req.method === 'GET') {
        return json(res, 200, { ok: true, site: { ...site, features: parseFeatures(site.features) }, role });
      }
      if (req.method === 'PATCH') {
        if (!auth.canWrite(role)) return json(res, 403, { ok: false, err: '只读成员不能修改' });
        const raw = await readBody(req);
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch {}
        const sets = [], args = [];
        if (b.name !== undefined) { sets.push('name=?'); args.push(String(b.name).slice(0, 100)); }
        if (b.domain !== undefined) {
          const dm = String(b.domain).trim().toLowerCase()
            .replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').slice(0, 100);
          if (!/^[a-z0-9.-]+(:\d+)?$/.test(dm)) return json(res, 400, { ok: false, err: '域名格式不对' });
          const dup = db.prepare('SELECT id FROM sites WHERE domain=? AND id<>?').get(dm, siteM[1]);
          if (dup) return json(res, 409, { ok: false, err: '这个域名已被其它站点使用' });
          sets.push('domain=?'); args.push(dm);
        }
        if (b.tz_offset !== undefined) { sets.push('tz_offset=?'); args.push(Math.max(-720, Math.min(840, parseInt(b.tz_offset, 10) || 0))); }
        if (b.base_url !== undefined) {
          let bu = String(b.base_url).trim().replace(/\/+$/, '');
          if (bu && !/^https?:\/\//i.test(bu)) bu = 'http://' + bu;
          if (bu && !/^https?:\/\/[^\s/]+$/.test(bu)) return json(res, 400, { ok: false, err: '完整地址格式不对，例如 http://127.0.0.1:3400' });
          sets.push('base_url=?'); args.push(bu.slice(0, 200));
        }
        const wantRec = b.features !== undefined
          && parseFeatures(Array.isArray(b.features) ? b.features.join(',') : b.features).includes('rec');
        const wantRate = b.record_rate !== undefined && (parseInt(b.record_rate, 10) || 0) > 0;
        if ((wantRec || wantRate) && !auth.siteCanRecord(site)) {
          return json(res, 403, {
            ok: false, code: 'vip_required',
            err: '屏幕录制是 VIP 功能。当前站点不是 VIP，无法开启。需要开通请联系统计管理员。',
          });
        }

        if (b.features !== undefined) { sets.push('features=?'); args.push(parseFeatures(Array.isArray(b.features) ? b.features.join(',') : b.features).join(',')); }
        if (b.record_rate !== undefined) { sets.push('record_rate=?'); args.push(Math.max(0, Math.min(100, parseInt(b.record_rate, 10) || 0))); }
        if (b.enabled !== undefined) { sets.push('enabled=?'); args.push(b.enabled ? 1 : 0); }
        if (b.store_ip !== undefined) { sets.push('store_ip=?'); args.push(b.store_ip ? 1 : 0); }
        if (!sets.length) return json(res, 400, { ok: false, err: '没有要修改的字段' });
        args.push(siteM[1]);
        db.prepare(`UPDATE sites SET ${sets.join(',')} WHERE id=?`).run(...args);
        dropSiteCache();
        return json(res, 200, { ok: true });
      }
      if (req.method === 'DELETE') {
        if (role !== 'owner') return json(res, 403, { ok: false, err: '只有站点所有者能删除' });
        db.prepare('DELETE FROM members WHERE site_id=?').run(siteM[1]);
        db.prepare('DELETE FROM sites WHERE id=?').run(siteM[1]);
        db.prepare('DELETE FROM sessions WHERE site_id=?').run(siteM[1]);
        db.prepare('DELETE FROM agg_day WHERE site_id=?').run(siteM[1]);
        db.prepare('DELETE FROM agg_hour WHERE site_id=?').run(siteM[1]);
        db.prepare('DELETE FROM events WHERE site_id=?').run(siteM[1]);
        db.prepare('DELETE FROM recordings WHERE site_id=?').run(siteM[1]);
        dropSiteCache();
        return json(res, 200, { ok: true });
      }
    }
    void viewerId;
  }


  
  if (p === '/api/ga/import' || p === '/api/ga/clear') {
    if (req.method !== 'POST') return json(res, 405, { ok: false, err: '只接受 POST' });
    const sess = await auth.getSession(req);
    if (!sess) return json(res, 401, { ok: false, err: '请先登录' });
    const raw = await readBody(req, 2 * 1024 * 1024);
    if (raw === null) return json(res, 413, { ok: false, err: '文件太大（超过 2MB）' });

    
    const isForm = /application\/x-www-form-urlencoded/i.test(String(req.headers['content-type'] || ''));
    let b = {};
    if (isForm) {
      if (!sameOriginWrite(req)) return json(res, 403, { ok: false, err: '来源不对，拒绝写入' });
      b = Object.fromEntries(new URLSearchParams(raw));
    } else {
      try { b = JSON.parse(raw || '{}'); } catch (e) { return json(res, 400, { ok: false, err: '请求不是 JSON' }); }
    }

    const site = siteById(String(b.site || ''));
    if (!site) return json(res, 404, { ok: false, err: '没有这个站点' });
    if (!auth.canWrite(auth.roleOfWithAdmin(site.id, sess))) {
      return json(res, 403, { ok: false, err: '只有站点所有者能导入数据' });
    }

    const GA = require('./lib/ga-import');
    let r;
    if (p === '/api/ga/clear') {
      r = GA.clear(db, site.id);
      OPS.audit({
        actor: { userId: sess.userId, email: sess.email }, ip: auth.clientIp(req),
        action: 'ga.clear', target: 'sites:' + site.id, detail: '清空 GA 导入数据（' + r.removed + ' 天）',
      });
    } else {
      r = GA.importCsv(db, {
        siteId: site.id, text: String(b.text || ''),
        fileName: String(b.fileName || '').slice(0, 200),
        force: b.force === '1' || b.force === 1 || b.force === true,
      });
      if (r.ok) {
        OPS.audit({
          actor: { userId: sess.userId, email: sess.email }, ip: auth.clientIp(req),
          action: 'ga.import', target: 'sites:' + site.id,
          detail: `导入 GA 汇总 ${r.days} 天（${r.from}~${r.to}），跳过 ${r.skipped.length} 条`,
        });
      }
    }
    
    if (r.ok) dropSiteCache();

    
    if (isForm) {
      const m = r.ok
        ? (p === '/api/ga/clear'
          ? `已清空 GA 导入数据（${r.removed} 天）`
          : `导入成功：${r.days} 天（${r.from}~${r.to}）${r.skipped.length ? '，跳过 ' + r.skipped.length + ' 条' : ''}`)
        : ('导入失败：' + (r.err || '原因不明'));
      const to = '/panel?p=ga-import&site=' + encodeURIComponent(site.id) + '&m=' + encodeURIComponent(m);
      res.writeHead(303, { Location: to, 'Cache-Control': 'no-store' });
      return res.end();
    }
    return json(res, r.ok ? 200 : 400, r);
  }

  if (p === '/api/downloads/sync' || p === '/api/downloads/config') {
    if (req.method !== 'POST') return json(res, 405, { ok: false, err: '只接受 POST' });
    const sess = await auth.getSession(req);
    if (!sess) return json(res, 401, { ok: false, err: '请先登录' });
    const raw = await readBody(req, 256 * 1024);
    if (raw === null) return json(res, 413, { ok: false, err: '请求太大' });
    const isForm = /application\/x-www-form-urlencoded/i.test(String(req.headers['content-type'] || ''));
    let b = {};
    if (isForm) {
      if (!sameOriginWrite(req)) return json(res, 403, { ok: false, err: '来源不对，拒绝写入' });
      b = Object.fromEntries(new URLSearchParams(raw));
    } else {
      try { b = JSON.parse(raw || '{}'); } catch (e) { return json(res, 400, { ok: false, err: '请求不是 JSON' }); }
    }
    const site = siteById(String(b.site || ''));
    if (!site) return json(res, 404, { ok: false, err: '没有这个站点' });
    if (!auth.canWrite(auth.roleOfWithAdmin(site.id, sess))) {
      return json(res, 403, { ok: false, err: '只有站点所有者能操作' });
    }
    const DL = require('./lib/downloads');
    if (!DL.siteAllowed(site)) return json(res, 403, { ok: false, err: '该站点未开通下载统计插件' });
    const back = '/admin?p=downloads&r=' + encodeURIComponent(String(b.r || 'today')) + '&site=' + encodeURIComponent(site.id);
    if (p === '/api/downloads/sync' && !DL.pluginOn(db, site)) {
      return json(res, 403, { ok: false, err: '该站点未启用下载统计插件' });
    }
    if (p === '/api/downloads/config') {
      const targets = String(b.targets || '').split(/\r?\n/).map(line => {
        const m = /^\s*(\S+)(?:\s+(\S+))?\s*$/.exec(line);
        return m ? { host: m[1], prefix: m[2] || '/' } : null;
      }).filter(Boolean);
      const cfg = DL.saveConfig(db, site, {
        enabled: b.enabled === '1' || b.enabled === 1 || b.enabled === true || b.enabled === 'on' || b.enabled === 'true',
        zone: b.zone, tokenFile: b.tokenFile, targets,
        exts: b.exts, backfillDays: b.backfillDays,
      });
      OPS.audit({
        actor: { userId: sess.userId, email: sess.email }, ip: auth.clientIp(req),
        action: 'downloads.config', target: 'sites:' + site.id,
        detail: '改下载统计插件配置：' + cfg.targets.map(t => t.host + t.prefix).join(', '),
      });
      dropSiteCache();
      if (isForm) {
        res.writeHead(303, { Location: back + '&m=' + encodeURIComponent('配置已保存'), 'Cache-Control': 'no-store' });
        return res.end();
      }
      return json(res, 200, { ok: true, config: cfg });
    }
    const mode = String(b.mode || 'recent');
    if (mode === 'backfill') {
      const cfg = DL.getConfig(db, site);
      const days = cfg.backfillDays || 31;
      DL.syncSite(db, site, { days, backfill: true }).catch(() => { });
      const m = '已开始后台回补最近 ' + days + ' 天，约半分钟后刷新本页查看';
      if (isForm) {
        res.writeHead(303, { Location: back + '&m=' + encodeURIComponent(m), 'Cache-Control': 'no-store' });
        return res.end();
      }
      return json(res, 202, { ok: true, started: true, msg: m });
    }
    const r = await DL.syncSite(db, site, { days: 2 });
    if (r.ok) dropSiteCache();
    const m = r.ok ? ('同步完成：' + r.from + ' ~ ' + r.to + '，' + r.rows + ' 行') : ('同步失败：' + r.err);
    if (isForm) {
      res.writeHead(303, { Location: back + '&m=' + encodeURIComponent(m), 'Cache-Control': 'no-store' });
      return res.end();
    }
    return json(res, r.ok ? 200 : 500, r);
  }

  if (p === '/panel') {
    const q = Object.fromEntries(u.searchParams);
    const sess = await auth.getSession(req);
    const site = q.site ? siteById(q.site) : null;
    if (!site) return txt(res, 404, panels.render(null, db, null, null, {}), 'text/html; charset=utf-8');

    let role = null;
    
    if (sess) role = auth.roleOfWithAdmin(site.id, sess);
    if (!role && q.share) {
      const t = db.prepare('SELECT * FROM share_tokens WHERE token=? AND site_id=?').get(q.share, site.id);
      if (t && (!t.exp || t.exp > Date.now())) role = 'viewer';
    }
    if (!role) return txt(res, 403, '<div class="ms-empty"><b>没有权限</b>登录或让管理员给你授权</div>', 'text/html; charset=utf-8');

    const panel = q.p || 'overview';
    // 下载统计只对开通的站点开放（/panel 是面板片段接口，同样要挡）
    if (panel === 'downloads' && !require('./lib/downloads').pluginOn(db, site)) {
      return txt(res, 404, '<div class="ms-empty"><b>没有这个面板</b></div>', 'text/html; charset=utf-8');
    }
    const cacheable = panel !== 'realtime' && !q.nocache;

    const useEtag = cacheable && panel !== 'realtime';

    const ck = panelCacheKey(site.id, q);
    if (cacheable) {
      const hit = panelCacheGet(ck);
      if (hit) {
        if (useEtag) return htmlEtag(res, req, hit, 200, 'hit', {}, PANEL_TYPE);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Panel-Cache': 'hit',
        });
        return res.end(hit);
      }
    }

    const rep = require('./lib/report');
    const w = rep.makeWindow(db, site, q);
    const html = panels.render(panel, db, site, w, q, {
      role, origin: process.env.PUBLIC_ORIGIN || (req.headers.host ? 'https://' + req.headers.host : ''),
    });
    if (cacheable) panelCacheSet(ck, html);
    if (useEtag) return htmlEtag(res, req, html, 200, 'miss', {}, PANEL_TYPE);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Panel-Cache': 'miss',
    });
    return res.end(html);
  }

  if (p === '/') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=120',
    });
    const sess = await auth.getSession(req);
    return res.end(homeView.layoutHome(db, {
      inlineStyle: inlineCss(['admin.css', 'home.css']),
      user: sess ? sess.display : '',
    }));
  }
  if (p === '/home.css') {
    const f = path.join(__dirname, 'public', 'home.css');
    const css = readCss(f);
    if (!css) return txt(res, 404, 'not found');
    const versioned = u.searchParams.has('v');
    res.writeHead(200, {
      'Content-Type': 'text/css; charset=utf-8',
      'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    return res.end(css);
  }

  if (p === '/terms' || p === '/privacy') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    const lsess = await auth.getSession(req);
    return res.end(homeView.legalPage(p === '/terms' ? 'terms' : 'privacy',
      { inlineStyle: inlineCss(['admin.css', 'home.css']), user: lsess ? lsess.display : '' }));
  }

  if (ICONS.serve(res, p)) return;
  if (p === '/favicon-192.svg') {
    const f = path.join(__dirname, 'public', p.slice(1));
    if (!fs.existsSync(f)) return txt(res, 404, 'not found');
    res.writeHead(200, {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Cache-Control': u.searchParams.has('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=604800',
    });
    return res.end(fs.readFileSync(f));
  }
  if (p === '/favicon.ico') { res.writeHead(204); return res.end(); }

  if (/^\/(admin|auth|account)\.(css|js)$/.test(p)) {
    const f = path.join(__dirname, 'public', p.slice(1));
    if (!fs.existsSync(f)) return txt(res, 404, 'not found');
    const versioned = u.searchParams.has('v');
    const body = p.endsWith('.css') ? readCss(f) : fs.readFileSync(f);
    res.writeHead(200, {
      'Content-Type': p.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8',
      'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'no-cache',
      'Content-Length': body.length,
    });
    return res.end(body);
  }

  if (p === '/login' || p === '/register' || p === '/forgot' || p === '/account') {
    const q = Object.fromEntries(u.searchParams);
    if (p !== '/account' && (await auth.getSession(req))) {
      const back = G.safeBack(q.back, '/admin');
      res.writeHead(302, { Location: back, 'Cache-Control': 'no-store' });
      return res.end();
    }
    
    if (LOGIN_LOCAL && p === '/login') {
      const back = G.safeBack(q.back, '/admin');
      if (req.method === 'POST') {
        const r = await localLoginAttempt(req, await readBody(req));
        if (r.ok) {
          res.writeHead(302, {
            Location: back, 'Cache-Control': 'no-store',
            'Set-Cookie': sessionCookieHeader(req, r.tok),
          });
          return res.end();
        }
        const page = loginPageHtml({ err: r.err, login: r.login, back });
        return htmlEtag(res, req, page, 200, '', { 'Cache-Control': 'no-store' });
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return txt(res, 405, 'method not allowed');
      const page = loginPageHtml({
        back, readonly: identity.AUTH_LOCAL,
        err: q.e === '1' ? '上次登录没有成功，请再试一次' : '',
      });
      return htmlEtag(res, req, page, 200, '', { 'Cache-Control': 'no-store' });
    }
    const backPath = G.safeBack(q.back, '/admin');
    const target = p === '/forgot' ? '/forgot'
      : p === '/account' ? '/account' + (q.p ? '?p=' + encodeURIComponent(q.p) : '')
      : (p === '/register' ? '/register' : '/login');
    const sep = target.includes('?') ? '&' : '?';
    const tail = p === '/account' ? ''
      : sep + 'back=' + encodeURIComponent(PUBLIC_ORIGIN + backPath);
    res.writeHead(302, { Location: PUBLIC_ORIGIN_BLOG + target + tail, 'Cache-Control': 'no-store' });
    return res.end();
  }

  if (p === '/search') {
    const t = i18n.t;
    const sess = await auth.getSession(req);
    if (!sess) {
      const back = encodeURIComponent(PUBLIC_ORIGIN + '/search' + (u.search || ''));
      res.writeHead(302, { Location: PUBLIC_ORIGIN_BLOG + '/login?back=' + back, 'Cache-Control': 'no-store' });
      return res.end();
    }
    const q = String(u.searchParams.get('q') || '').trim().slice(0, 60);
    const like = '%' + q.replace(/[\\%_]/g, m => '\\' + m) + '%';
    const rows = !q ? [] : (sess.isAdmin
      ? db.prepare(`SELECT s.* FROM sites s
          WHERE COALESCE(s.archived,0)=0 AND (s.name LIKE ? ESCAPE '\\' OR s.domain LIKE ? ESCAPE '\\')
          ORDER BY s.created_at DESC, s.id LIMIT 40`).all(like, like)
      : db.prepare(`SELECT s.* FROM sites s JOIN members m ON m.site_id=s.id AND m.user_id=?
          WHERE COALESCE(s.archived,0)=0 AND (s.name LIKE ? ESCAPE '\\' OR s.domain LIKE ? ESCAPE '\\')
          ORDER BY s.created_at DESC, s.id LIMIT 40`).all(sess.userId, like, like));

    const list = rows.map(s => `<a class="sr-i" href="/admin?site=${encodeURIComponent(s.id)}">
      <span class="sr-n">${H.esc(s.name)}</span>
      <span class="sr-d">${H.esc(s.domain)}</span>
    </a>`).join('');

    const content = `<h1 class="ms-h1">${H.esc(t('搜索站点'))}</h1>
      <form class="ms-filters" method="get" action="/search" role="search" style="display:flex;gap:8px;flex-wrap:wrap">
        <input class="ms-in" type="search" name="q" value="${H.esc(q)}"
          placeholder="${H.esc(t('站点名称或域名'))}" aria-label="${H.esc(t('搜索站点'))}">
        <button class="ms-btn primary" type="submit">${H.esc(t('搜索'))}</button>
      </form>
      ${!q ? `<div class="ms-empty">${H.esc(t('输入站点名称或域名开始搜索'))}</div>`
        : rows.length
          ? `<div class="sr-list">${list}</div>
             <p class="ms-note">${H.esc(i18n.tn('找到 1 个站点', '找到 {n} 个站点', rows.length))}</p>`
          : `<div class="ms-empty"><b>${H.esc(t('没有匹配的站点'))}</b>${H.esc(t('换个名字，或者只输域名的一部分'))}</div>`}`;

    const page = layout({
      user: { email: sess.email, display: sess.display },
      sites: [], site: null, active: '', range: '',
      isShare: false, hasData: true, noTop: true,
      build: BUILD_ID, isAdmin: !!sess.isAdmin,
      locale, search: u.search,
      content,
      inlineStyle: inlineCss(['admin.css']),
    });
    return htmlEtag(res, req, page, 200, '', {}, 'text/html; charset=utf-8');
  }

  if (p === '/platform') {
    const sess = await auth.getSession(req);
    if (!sess) {
      const back = encodeURIComponent(PUBLIC_ORIGIN + '/platform' + (u.search || ''));
      res.writeHead(302, { Location: PUBLIC_ORIGIN_BLOG + '/login?back=' + back, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (!sess.isAdmin) {
      res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>403</title>
${inlineCss(['admin.css'])}</head><body>
<div class="ms-body" style="max-width:560px;margin:60px auto">
  <h1 class="ms-h1">这个页面只有统计管理员能访问</h1>
  <p class="ms-note">你当前登录的账号没有统计管理权限。<a href="/admin">回到数据后台</a></p>
</div></body></html>`);
    }

    const q = Object.fromEntries(u.searchParams);

    if (q.embed === '1') {
      res.removeHeader('X-Frame-Options');
      const ancestors = ["'self'"];
      try { ancestors.push(new URL(PUBLIC_ORIGIN_BLOG).origin); } catch (e) {  }
      for (const o of String(process.env.EMBED_EXTRA_ANCESTORS || '').split(/[,\s]+/)) {
        if (!o) continue;
        try { ancestors.push(new URL(o).origin); } catch (e) {  }
      }
      res.setHeader('Content-Security-Policy',
        `frame-ancestors ${ancestors.join(' ')}; base-uri 'self'; object-src 'none'; form-action 'self'`);
    }

    const sub = ['users', 'sites', 'audit', 'settings'].includes(q.tab) ? q.tab : 'users';
    const page = platformView.render(sub, platformView.buildData(db, sub, q), {
      user: { email: sess.email, display: sess.display },
      build: BUILD_ID,
      search: u.search,
      content: platformView.content(sub, db, q),
      inlineStyle: inlineCss(['admin.css']),
      embed: q.embed === '1',
    });
    return htmlEtag(res, req, page, 200, '', {}, 'text/html; charset=utf-8');
  }

  if (p === '/admin') {
    const q = Object.fromEntries(u.searchParams);
    const share = q.share || '';
    const sess = await auth.getSession(req);

    let sites = [];
    if (sess) {
      
      sites = sess.isAdmin
        ? db.prepare(`SELECT * FROM sites WHERE COALESCE(archived,0)=0 ORDER BY created_at DESC, id`).all()
        : db.prepare(`SELECT s.* FROM sites s JOIN members m ON m.site_id=s.id
            WHERE m.user_id=? AND COALESCE(s.archived,0)=0 ORDER BY s.created_at DESC, s.id`).all(sess.userId);
    }

    let shareSite = null;
    if (!sites.length && share) {
      const t = db.prepare('SELECT * FROM share_tokens WHERE token=?').get(share);
      if (t && (!t.exp || t.exp > Date.now())) {
        shareSite = db.prepare('SELECT * FROM sites WHERE id=?').get(t.site_id);
        if (shareSite) sites = [shareSite];
      }
    }
    if (!sess && !sites.length) {
      const back = PUBLIC_ORIGIN + '/admin' + (u.search || '');
      res.writeHead(302, { Location: PUBLIC_ORIGIN_BLOG + '/login?back=' + encodeURIComponent(back), 'Cache-Control': 'no-store' });
      return res.end();
    }

    if (q.p === 'platform') {
      const tab = ['users', 'sites', 'audit', 'settings'].includes(q.tab) ? '?tab=' + q.tab : '';
      res.writeHead(302, { Location: '/platform' + tab, 'Cache-Control': 'no-store' });
      return res.end();
    }

    const siteId = pickSite(q.site, sites, req, db);

    if (!siteId) {
      const pending = sess && !sess.approved && !sess.isAdmin;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(layout({
        user: { email: sess.email, display: sess.display },
        sites: [], site: null, active: pending ? 'pending' : 'overview', range: 'today',
        isShare: false, hasData: true, build: BUILD_ID,
        isAdmin: !!(sess && sess.isAdmin),
        locale, search: u.search,
        content: pending ? pendingContent(sess) : welcomeContent(sess),
      }));
    }

    const site = sites.find(s => s.id === siteId);
    // 下载统计插件按站点开通：未开通的站点不显示菜单，直接访问 p=downloads 也拉回概况
    const dlOn = require('./lib/downloads').pluginOn(db, site);
    const range = q.r || 'today';
    let active = q.p && panels.MAP[q.p] ? q.p : 'overview';
    if (active === 'downloads' && !dlOn) {
      const qs = new URLSearchParams();
      qs.set('p', 'overview');
      qs.set('r', range);
      qs.set('site', site.id);
      res.writeHead(302, { Location: '/admin?' + qs.toString(), 'Cache-Control': 'no-store' });
      return res.end();
    }

    let content = '';
    let hasData = true;
    try {
      const q2 = { ...q, range };
      const ctx = {
        role: sess ? auth.roleOfWithAdmin(site.id, sess) : 'viewer',
        origin: process.env.PUBLIC_ORIGIN || (req.headers.host ? 'https://' + req.headers.host : ''),
      };
      const r = await reportPool.run('panel', { siteId: site.id, panel: active, q: q2, ctx, locale },
        () => reportRun.renderPanel(db, site, active, q2, ctx));
      content = r.html || '';
      hasData = r.hasData !== false;
    } catch (e) {
      console.error('ssr panel fail', e.message);
      content = panels.render(null, db, null, null, {});
    }

    const page = layout({
      user: sess ? { email: sess.email, display: sess.display } : null,
      sites, site, active, range,
      isShare: !sess && !!shareSite,
      hasData,
      build: BUILD_ID,
      isAdmin: !!(sess && sess.isAdmin),
      locale, search: u.search,
      plugins: { downloads: dlOn },
      content,
      inlineStyle: inlineCss(['admin.css']),
    });
    return htmlEtag(res, req, page, 200, '', {
      'Set-Cookie': `ms_site=${site.id}; Path=/; SameSite=Lax; Max-Age=31536000`,
    });
  }

  txt(res, 404, 'not found');
}

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`mini-stats v2 listening ${HOST}:${PORT} db=${DB_FILE}`);
    startRetention();
    try {
      require('./lib/downloads').startScheduler(db, (m) => console.log(m), () => { try { dropSiteCache(); } catch (e) { } });
    } catch (e) { console.error('下载统计调度启动失败:', e.message); }
  });
}

function startRetention() {
  const R = require('./lib/retention');
  try {
    const stat = R.storageStats(db);
    console.log(`存储概况: 库 ${(stat.dbBytes / 1024 / 1024).toFixed(1)} MB, ` +
      `录屏 ${stat.recordings.count} 段 ${(stat.recordings.bytes / 1024 / 1024).toFixed(1)} MB ` +
      `(保留 ${stat.keep.recDays} 天 / 上限 ${stat.keep.recMaxMb} MB)` +
      (stat.keep.off ? ' [RETENTION_OFF=1 仅盘点]' : ''));
    const dry = R.runRetention(db, Math.floor(Date.now() / 1000), { dryRun: true });
    if (dry.visits.dropped || dry.visits.rows || dry.sessions || dry.recordings) {
      console.log(`待清理: 整月表 ${dry.visits.dropped} 张, 明细 ${dry.visits.rows} 行, ` +
        `会话 ${dry.sessions} 行, 录屏 ${dry.recordings} 段 (约 ${(dry.bytesFreed / 1024 / 1024).toFixed(1)} MB)`);
    }
  } catch (e) { console.error('存储盘点失败:', e.message); }

  const everyDay = () => {
    const now = new Date();
    const next = new Date(now);
    next.setHours(4, 10, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    setTimeout(() => {
      try {
        const r = R.runRetention(db, Math.floor(Date.now() / 1000));
        if (r.visits.dropped || r.visits.rows || r.sessions || r.recordings) {
          console.log(`[retention] 清理完成: 整月表 ${r.visits.dropped} 张, 明细 ${r.visits.rows} 行, ` +
            `会话 ${r.sessions} 行, 录屏 ${r.recordings} 段, 释放约 ${(r.bytesFreed / 1024 / 1024).toFixed(1)} MB`);
        }
      } catch (e) { console.error('[retention] 清理失败:', e.message); }
      everyDay();
    }, next - now).unref();
  };
  everyDay();
}

module.exports = { server, db, flush, enqueue, normalize, siteById, dropSiteCache,
  LOADER, LOADER_ETAG, reportPool };
