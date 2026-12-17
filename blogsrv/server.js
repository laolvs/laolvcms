'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const D = require('./lib/db');
const R = require('./lib/route');
const L = require('./lib/layout');
const V = require('./lib/views');

const HELP = require('./lib/help');
const ADMIN = require('./lib/admin');
const AUTH = require('./lib/auth');
const ADMIN_API = require('./lib/admin-api');
const CHANNELAPI = require('./lib/channel-api');
const BBS = require('./lib/bbs-admin');
const DIRS = require('./lib/dir-bridge');
const CHANNELS = require('./lib/channels');

const CO = require('./lib/company-host');

const BH = require('./lib/blog-host');

const CO_THEME = () => require('./lib/corp-theme');
const COMMENTS = require('./lib/comments');
const MOVE = require('./lib/import-pack');
const UC = require('./lib/uc');
const UD = require('./lib/user-db');

const PW = require('./lib/paywall');
const CSS = require('./lib/theme-css');   
const { t, langName, htmlLang, isRtl } = require('./lib/i18n');

const I18N_NAMES = require('./lib/i18n').NAMES;
const { esc } = require('./lib/md');
const feed = require('./lib/feed');
const CH = require('./lib/chrome');

const KF = (() => { try { return require('./lib/kangri-forum'); } catch (e) { return null; } })();
const KP = (() => { try { return require('./lib/kangri-pages'); } catch (e) { return null; } })();

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3300);
const ORIGIN = (process.env.PUBLIC_ORIGIN || 'http://127.0.0.1:3300').replace(/\/$/, '');
const ACCOUNTD = process.env.ACCOUNTD || 'http://127.0.0.1:3200';

const AUTH_LOCAL = String(process.env.AUTH_LOCAL || '') === '1';
const LA = require('./lib/local-auth');

const LG = require('./lib/login-guard');

const BBS_ORIGIN = (process.env.BBS_ORIGIN || process.env.CH_BBS || 'http://bbssrv:3400')
  .replace(/\/$/, '');
const THEME_DIR = path.join(__dirname, 'themes');
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, 'data', 'uploads'));
const BUILD = String(Date.now()).slice(-8);

const PALETTE_ENV = process.env.PALETTE || 'laolv';
function currentTheme() {
  const v = String(D.opt('blog.palette', '') || D.opt('blog.theme', '') || '').trim();
  if (v) return CSS.normKey(v);
  /* 2026-12-13：一个站**没有**显式色系时，要沿用全站默认（data/theme.json），
     不能直接掉到 PALETTE_ENV。原来 normKey('') 会返回基准色 laolv，
     于是站长在后台挑的"默认色系"对没配过的站根本不起作用 —— 单站部署上
     表现为"后台选了墨色，前台还是蓝的"。租户化之后这条更要紧：
     389 个子站里总有几个没配色，它们该跟着全站默认走。 */
  try {
    const t = require('./lib/theme').fallback();
    if (t) return CSS.normKey(t);
  } catch (e) {  }
  return CSS.normKey(PALETTE_ENV);
}

function paletteFor(me, url) {
  const q = url && url.searchParams ? url.searchParams.get('palette') : '';
  if (q && me && me.role === 'admin') return CSS.normKey(q);
  return currentTheme();
}

const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.webm': 'video/webm',
};

// S0-1：上传目录里这些类型同源直出会执行脚本（存储型 XSS），一律降级为附件下载
const UNSAFE_INLINE_EXT = new Set(['.svg', '.svgz', '.html', '.htm', '.xhtml', '.xml', '.mhtml', '.shtml']);

function sendFile(res, file, cacheSeconds, forceType, opts) {
  let st;
  try { st = fs.statSync(file); } catch (e) { return false; }
  if (!st.isFile()) return false;
  const ext = path.extname(file).toLowerCase();
  const isUpload = !!(opts && opts.upload);
  const unsafe = isUpload && UNSAFE_INLINE_EXT.has(ext);
  const etag = 'W/"' + st.mtimeMs.toString(16) + '-' + st.size.toString(16) + '"';
  const headers = {
    'Content-Type': unsafe ? 'application/octet-stream' : (forceType || MIME[ext] || 'application/octet-stream'),
    'Content-Length': st.size,
    'Cache-Control': cacheSeconds ? `public, max-age=${cacheSeconds}` : 'no-cache',
    'Last-Modified': st.mtime.toUTCString(),
    'ETag': etag,
    'X-Content-Type-Options': 'nosniff',
  };
  // P1-2：If-None-Match / If-Modified-Since 命中回 304（静态资源与上传图不必重传）
  try {
    const hq = (res.req && res.req.headers) || {};
    const inm = String(hq['if-none-match'] || '');
    let hit304 = !!inm && inm.split(',').some(t => t.trim() === etag);
    if (!hit304 && !inm && hq['if-modified-since']) {
      const t = Date.parse(hq['if-modified-since']);
      if (Number.isFinite(t) && Math.floor(st.mtimeMs / 1000) <= Math.floor(t / 1000)) hit304 = true;
    }
    if (hit304) {
      res.writeHead(304, { 'ETag': etag, 'Cache-Control': headers['Cache-Control'], 'Last-Modified': headers['Last-Modified'], 'X-Content-Type-Options': 'nosniff' });
      res.end();
      return true;
    }
  } catch (e) {  }
  if (unsafe) {
    const base = path.basename(file);
    const ascii = base.replace(/["\\\r\n]/g, '_').replace(/[^\x20-\x7e]/g, '_');
    headers['Content-Disposition'] = `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(base)}`;
    headers['Content-Security-Policy'] = "default-src 'none'; sandbox";
  } else if (isUpload) {
    headers['Content-Security-Policy'] = "default-src 'none'; sandbox";
  }
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
  return true;
}

const SEC_HEADERS = {
  'X-Frame-Options': 'SAMEORIGIN',
  'Content-Security-Policy': "frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'",
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), interest-cohort=()',
  // S1-4：跨源隔离头（COOP 留 allow-popups 以免挡登录/Passkey 弹窗；CORP 限制别的站 embed 本站资源）
  'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
  'Cross-Origin-Resource-Policy': 'same-site',
  // S0-5：CSP 先 Report-Only 收集违规样本（不拦截，不影响现有内联脚本）；稳定后再改 Enforce
  'Content-Security-Policy-Report-Only': "default-src 'self'; img-src 'self' data: https:; media-src 'self' https:; "
    + "style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'self'; "
    + "base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests",
};



const { stripComments } = require('./lib/html-strip');
// P0-5：去注释做成开关。实测单次 0.13ms/页（1.1 版方案里估的 1–3ms 偏高），
// 而它同时兜着「模板注释不外泄」（安全闸门 #12），所以默认保持开启；
// 排障/压测需要对比时用 STRIP_HTML=0 关掉。
const STRIP_HTML = String(process.env.STRIP_HTML || '1') !== '0';

function html(res, body, code, cacheable, extra) {
  const cleaned = STRIP_HTML ? stripComments(body) : body;
  const buf = Buffer.from(cleaned, 'utf8');
  const st = code || 200;
  const ok = st === 200 && cacheable === true;
  const xh = (extra && typeof extra === 'object') ? extra : {};
  const etag = 'W/"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16) + '"';
  const headers = {
    ...xh,
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': buf.length,
    ...(ok
      ? {
        'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=600',
        'CDN-Cache-Control': 'public, s-maxage=60, stale-while-revalidate=600',
        'Cloudflare-CDN-Cache-Control': 'public, s-maxage=60, stale-while-revalidate=600',
      }
      : {
        'Cache-Control': 'no-cache, must-revalidate',
        'CDN-Cache-Control': 'no-store',
        'Cloudflare-CDN-Cache-Control': 'no-store',
      }),
    'ETag': etag,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...SEC_HEADERS,
  };
  // P1-2：If-None-Match 命中回 304（不带正文）
  try {
    const inm = String((res.req && res.req.headers && res.req.headers['if-none-match']) || '');
    if (st === 200 && inm && inm.split(',').some(t => t.trim() === etag)) {
      res.writeHead(304, {
        'ETag': etag,
        'Cache-Control': headers['Cache-Control'],
        'Content-Length': 0,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': headers['Referrer-Policy'],
        ...SEC_HEADERS,
      });
      res.end();
      return;
    }
  } catch (e) {  }
  // P2-1：匿名 HTML 进页面缓存（由 handle() 设置 res._pcKey）
  if (ok && res._pcKey && !xh['Set-Cookie'] && !xh['set-cookie']) {
    try { require('./lib/page-cache').set(res._pcKey, { status: st, headers: headers, body: buf }); } catch (e) {  }
  }
  res.writeHead(st, headers);
  res.end(buf);
}

function text(res, body, type, code, cache) {
  const buf = Buffer.from(body, 'utf8');
  res.writeHead(code || 200, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': cache || 'public, max-age=300',
  });
  res.end(buf);
}

function json(res, code, obj) {
  const buf = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
  });
  res.end(buf);
}


function webmanifest() {
  const name = String(D.opt('site.name', '') || '老吕');
  const cut = name.split(/\s+[-–—|·]\s+/)[0].trim() || name;
  const short = String(D.opt('site.short_name', '') || cut);
  const desc = String(D.opt('site.description', '') || '');
  const color = String(D.opt('site.theme_color', '') || '#1690ff');
  const bg = String(D.opt('site.theme_bg', '') || '#f7f8fa');
  return JSON.stringify({
    name, short_name: short, description: desc,
    start_url: '/', display: 'standalone',
    background_color: bg, theme_color: color,
    icons: [
      { src: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
    ],
  }, null, 2) + '\n';
}

/* HTTP 头只能是 ASCII 可见字符：中文路径（/tag/怎么泡茶）直接写进 Location 会让
   Node 抛 ERR_INVALID_CHAR → 500。把非 ASCII 按 UTF-8 百分号编码；已是 %XX 的
   不动（不会二次编码），空格/CR/LF 也一并编码（顺带挡头注入）。 */
function asciiLoc(u) {
  return String(u == null ? '' : u).replace(/[^\x21-\x7e]/gu, (c) => encodeURIComponent(c));
}

function redirect(res, to, code) {
  res.writeHead(code || 302, { Location: asciiLoc(to), 'Cache-Control': 'no-store' });
  res.end();
}


function robotsTxt(base) {
  
  const SITE = String(base || ORIGIN).replace(/\/$/, '');
  const host = SITE.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return `# robots.txt · ${host}
#
# 说明：本文件由博客程序生成（按站点域名，见 server.js 的 robotsTxt()）。
# 之前源站没有这个文件，Cloudflare 回的是它自己的 Content Signals 模板（只有注释、
# 没有 Sitemap 声明），结果搜索引擎不知道 sitemap 在哪 —— 新文章只能靠外链慢慢发现。

User-agent: *
# 后台、登录、用户中心不需要被索引（也避免爬虫把登录页当入口）
Disallow: /admin
Disallow: /admin-api/
Disallow: /login
Disallow: /register
Disallow: /forgot
Disallow: /user/
Disallow: /my/
Disallow: /comment
Disallow: /comment-vote
# 搜索结果页是动态的，收录进去会产生大量重复内容
Disallow: /search

# 静态资源目录本身不必单独收录（页面里都引用了）
Allow: /uploads/
Allow: /theme/

# 全站地图：全部内容 × 各语言，带 hreflang
Sitemap: ${SITE}/sitemap.xml
`;
}

// P1-3：按 Buffer 收再整体解码，避免多字节 UTF-8 被分片切断（原先 d += chunk 按字符转）
function readForm(req, limit = 8192) {
  return new Promise(resolve => {
    const chunks = [];
    let n = 0;
    let done = false;
    req.on('data', c => {
      if (done) return;
      n += c.length;
      if (n > limit) { done = true; req.destroy(); return resolve({}); }
      chunks.push(c);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const o = {};
      try {
        for (const [k, v] of new URLSearchParams(Buffer.concat(chunks).toString('utf8'))) o[k] = v;
      } catch (e) {  }
      resolve(o);
    });
    req.on('error', () => { if (!done) { done = true; resolve({}); } });
  });
}


function readRaw(req, limit = 24 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', c => {
      n += c.length;
      if (n > limit) { req.destroy(); reject(new Error('body too large')); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}


function installModules(f, INST) {
  const PRESET = {
    blog: ['blog'],
    corp: ['corp'],
    both: ['blog', 'corp'],
  };
  const preset = String((f && f.preset) || '').trim();
  const base = PRESET[preset] || [];
  const extra = [].concat((f && f.modules) || []);
  const out = [];
  for (const k of [...base, ...extra]) {
    if (!k || !INST.MODULES[k]) continue;
    if (INST.MODULES[k].always) continue;      
    if (!out.includes(k)) out.push(k);
  }
  
  if (!out.length) return ['blog'];
  return out;
}

async function handleLoginPost(req, res, url, back, kind) {
  const f = await readForm(req);
  
  let lang = 'zh';
  try {
    const rt = R.resolve(url.pathname, url.searchParams, D.languages());
    lang = detectLang(rt, url, req);
  } catch (e) { lang = 'zh'; }
  const username = String(f.username || '').trim().slice(0, 120);
  const password = String(f.password || '').slice(0, 200);
  const email = String(f.email || '').trim().slice(0, 190);
  const nickname = String(f.nickname || '').trim().slice(0, 20);
  const isReg = kind === 'register';
  
  const wantSub = isReg ? String(f.sub || '').trim().toLowerCase().slice(0, 40) : '';

  if (!username || !password) {
    return html(res, AUTH.pageWithError({ kind, back, build: BUILD, origin: ORIGIN, lang }, t(lang, 'auth.err_empty'), username), 400);
  }

  
  const gIn = { kind: isReg ? 'register' : 'login', ip: clientIp(req), username };
  const gHit = LG.check(gIn);
  if (!gHit.ok) {
    return html(res,
      AUTH.pageWithError({ kind, back, build: BUILD, origin: ORIGIN, lang }, gHit.msg, username),
      429, false, { 'Retry-After': String(gHit.retryAfter) });
  }

  const fields = { username, pw: password };
  if (nickname) fields.nickname = nickname;

  if (isReg) {
    if (email) fields.email = email;
    fields.siteName = String(D.opt('site.name', '') || '老吕博客').slice(0, 60);
    fields.siteUrl = String(new URL(ORIGIN).host).slice(0, 120);
    fields.reason = '在博客注册的读者账号';
  }

  
  if (AUTH_LOCAL) {
    const db = LA.db();
    let user = null;
    if (isReg) {
      const reg = await LA.registerAsync(db, username, password, email, nickname);
      if (reg.err) return html(res, AUTH.pageWithError({ kind, back, build: BUILD, origin: ORIGIN }, reg.err, username), 400);
      user = db.prepare('SELECT * FROM users WHERE id=? LIMIT 1').get(reg.id);
    } else {
      user = await LA.verifyAsync(db, username, password);
      if (!user) {
        
        LG.fail(gIn);
        try { require('./lib/audit').log({ action: 'login.fail', target: username, ip: clientIp(req), detail: 'local' }); } catch (e) {  }
        return html(res, AUTH.pageWithError({ kind, back, build: BUILD, origin: ORIGIN, lang }, t(lang, 'auth.err_bad'), username), 401);
      }
    }
    // S0-3：登录成功轮换 token——旧会话立刻作废，防固定会话
    try { LA.logout(db, req.headers.cookie || ''); } catch (e) {  }
    const token = LA.createSession(db, user, req.headers['user-agent'], clientIp(req));
    try { require('./lib/audit').log({ action: 'login.ok', target: username, ip: clientIp(req), detail: isReg ? 'register' : 'local' }); } catch (e) {  }
    
    LG.succeed(gIn);
    
    try {
      db.prepare('UPDATE users SET last_login_at=?,last_login_ip=?,updated_at=? WHERE id=?')
        .run(new Date().toISOString(), clientIp(req), new Date().toISOString(), Number(user.id));
    } catch (e) {  }
    
    const claimLocal = isReg ? await claimBlogOnRegister({
      sub: wantSub, userId: Number(user.id) || 0,
      title: nickname || username, desc: '',
    }) : null;
    
    const to = claimLocal && claimLocal.ok ? claimLocal.admin
      : (claimLocal && claimLocal.code !== 'no-multitenant' ? claimLocal.fallback : safeBack(back, '/'));
    const heads = { Location: asciiLoc(to), 'Cache-Control': 'no-store',
      'Set-Cookie': LA.cookieHeader(token, cookieDomain()) };
    res.writeHead(302, heads);
    return res.end();
  }
  const r = await AUTH.forward(kind, fields, ACCOUNTD, req.headers.cookie || '');
  if (!r.ok) {
    try { require('./lib/audit').log({ action: 'login.fail', target: username, ip: clientIp(req), detail: 'accountd:' + (r.status || 0) }); } catch (e) {  }
    if (r.status !== 429) LG.fail(gIn);
    return html(res,
      AUTH.pageWithError({ kind, back, build: BUILD, origin: ORIGIN, lang }, r.err || t(lang, isReg ? 'auth.err_reg' : 'auth.err_login'), username), 401);
  }
  LG.succeed(gIn);

  
  let to = safeBack(back, '/');
  if (isReg && wantSub) {
    let uid = 0;
    try {
      const u = await BH.lookupUser(username);
      uid = u && u.id ? Number(u.id) : 0;
    } catch (e) { uid = 0; }
    const claim = await claimBlogOnRegister({
      sub: wantSub, userId: uid, title: nickname || username, desc: '',
    });
    if (claim && claim.ok) to = claim.admin;
    
    else if (claim && claim.code !== 'no-multitenant') to = claim.fallback;
  }

  const heads = { Location: asciiLoc(to), 'Cache-Control': 'no-store' };
  if (r.setCookie.length) heads['Set-Cookie'] = r.setCookie;
  res.writeHead(302, heads);
  res.end();
}


async function claimBlogOnRegister(o) {
  const sub = String((o && o.sub) || '').trim().toLowerCase();
  const uid = Number((o && o.userId) || 0);

  
  const base = String(BH.baseDomain() || '');
  if (!base) return { ok: false, code: 'no-multitenant', fallback: '/' };
  if (!sub) return { ok: false, code: 'empty', fallback: '/domains' };

  const wantDomains = '/domains?sub=' + encodeURIComponent(sub);

  const SUB = require('./lib/subdomain');
  const chk = SUB.check(sub, {
    RESERVED: BH.RESERVED,
    blogBySub: BH.blogBySub,
    
    ...(uid ? { userId: uid, blogsOfUser: (id) => blogsOfUser(id) } : {}),
    kind: 'blog',       
  });
  if (!chk.ok) {
    console.error('[register] 注册后未开通 ' + sub + '：' + chk.code + ' / ' + chk.msg);
    return { ok: false, code: chk.code, fallback: wantDomains + '&warn=' + encodeURIComponent(chk.msg || '这个地址现在开不了') };
  }

  const c = BH.createBlog({
    user_id: uid, subdomain: chk.sub || sub,
    title: String((o && o.title) || chk.sub || sub),
    desc: String((o && o.desc) || ''),
  });
  if (!c.ok || !c.row) {
    console.error('[register] 注册后开通失败 ' + sub + '：' + (c && c.err));
    return { ok: false, code: 'create-failed', fallback: wantDomains + '&warn=' + encodeURIComponent('开通没成功，再试一次') };
  }
  const host = String(c.row.subdomain || sub) + '.' + base;
  console.log('[register] 已开通 ' + host + '（user_id=' + uid + '）');
  return { ok: true, admin: 'https://' + host + '/admin' };
}


function blogsOfUser(uid) {
  
  try {
    const d = require('./lib/admin-db').open();
    return d.prepare("SELECT * FROM blogs WHERE user_id=? AND status='open' ORDER BY id").all(Number(uid) || 0);
  } catch (e) { return []; }
}



function adminScope(me) {
  if (!me) return null;
  if (!String(BH.baseDomain() || '')) {
    return me.role === 'admin' ? { role: 'admin', blog: null } : null;
  }
  if (BH.isAgg()) return null;                       
  const blog = BH.current();
  if (!blog || !blog.id) {                           
    return me.role === 'admin' ? { role: 'admin', blog: null } : null;
  }
  
  
  const isCorpSite = String(blog.kind || '') === 'corp';
  const isOwner = Number(blog.user_id) && Number(blog.user_id) === Number(me.id);
  if (me.role === 'admin' || isOwner) {
    return { role: isCorpSite ? 'editor' : 'author', blog };
  }
  return null;
}



const AUTHOR_OK = /^\/admin(\/(posts|pages|media|cats|tags|comments|blog|member|appearance)(\/[\w-]+)?)?\/?$/;

const CORP_OK = /^\/admin\/corp(\/[\w-]+)?\/?$/;

function adminAllowed(scope, pathname) {
  if (!scope) return false;
  if (scope.role === 'admin') return true;
  if (CORP_OK.test(pathname)) {
    
    try {
      const b = require('./lib/blog-host').current();
      if (b && String(b.kind || '') === 'corp' && String(scope.role) === 'editor') return true;
    } catch (e) {  }
    return false;
  }
  return AUTHOR_OK.test(pathname);
}



function renderView(res, view, o) {
  if (!view) return text(res, 'not found', null, 404);
  const opt = o || {};
  const L = require('./lib/layout');
  return html(res, L.page({
    lang: opt.lang || 'zh',
    origin: ORIGIN,
    build: BUILD,
    theme: paletteFor(opt.me || null, opt.url),
    me: opt.me || null,
    loggedIn: !!(opt.me && opt.me.id),
    body: view.body,
    title: view.title,
    desc: view.desc || '',
    noSide: view.noSide,
    pageType: view.pageType,
    
    noindex: opt.index ? false : true,
    canonical: opt.canonical || '',
    extraCss: view.css || '',
  }), 200);
}


async function handleDomains(req, res, url, route, lang) {
  const base = String(BH.baseDomain() || '');
  
  if (!base) return text(res, 'not found', null, 404);

  const me = await session(req);
  if (!me) {
    
    
    let dfltCorp = false;
    try { dfltCorp = require('./lib/corp').isCompany(req); } catch (e) { dfltCorp = false; }
    const wantPreset = String(url.searchParams.get('preset') || (dfltCorp ? 'corp' : ''));
    const keepPreset = wantPreset === 'corp' ? '?preset=corp' : '';
    return redirect(res, '/login?back=' + encodeURIComponent('/domains' + keepPreset));
  }

  const act = String(route.act || '');

  if (req.method === 'POST') {
    if (act !== 'claim') return text(res, 'not found', null, 404);
    if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);

    const f = await readForm(req, 16 * 1024);
    const sub = String(f.sub || '').trim().toLowerCase().slice(0, 40);
    
    const preset = String(f.preset || 'blog').trim() === 'corp' ? 'corp' : 'blog';
    const SUB = require('./lib/subdomain');
    const uid = Number(me.id) || 0;
    const nick = String(me.nickname || me.username || '').trim().slice(0, 40);

    const backFail = (msg) => redirect(
      res, '/domains?sub=' + encodeURIComponent(sub)
        + '&preset=' + encodeURIComponent(preset)
        + '&warn=' + encodeURIComponent(msg || '这个地址现在开不了'), 303);

    
    const chk = SUB.check(sub, {
      RESERVED: BH.RESERVED,
      blogBySub: BH.blogBySub,
      ...(uid ? { userId: uid, blogsOfUser, domain: base } : {}),
      kind: preset,       
    });
    if (!chk.ok) return backFail(chk.msg);

    const c = BH.createBlog({
      user_id: uid,
      subdomain: chk.sub || sub,
      title: nick || chk.sub || sub,
      desc: '',
      kind: preset,
    });
    if (!c.ok || !c.row) {
      console.error('[domains] 开通失败 ' + sub + '：' + (c && c.err));
      return backFail('开通没成功，再试一次');
    }
    
    if (c.existed && Number(c.row.user_id) !== uid) {
      console.error('[domains] 竞态：' + sub + ' 已被 user_id=' + c.row.user_id + ' 占用');
      return backFail(sub + ' 刚刚被别人占用了，换一个');
    }
    
    if (Number(c.row.user_id) !== uid) {
      try {
        require('./lib/admin-db').open()
          .prepare('UPDATE blogs SET user_id=?, title=? WHERE id=?')
          .run(uid, nick || c.row.subdomain, Number(c.row.id));
      } catch (e) {
        console.error('[domains] 认领已有博客失败 id=' + c.row.id + '：' + e.message);
      }
    }

    const host = String(c.row.subdomain || sub);

    
    if (preset === 'corp' && !c.existed) {
      try {
        const r = require('./lib/corp').seedTenant(Number(c.row.id) || 0);
        console.log('[domains] 企业站播种 id=' + c.row.id + ' →', JSON.stringify(r));
      } catch (e) {
        console.error('[domains] 企业站播种失败 id=' + c.row.id + '：' + (e && e.message));
      }
    }

    console.log('[domains] 已开通 ' + host + '.' + base + '（' + preset + '，user_id=' + uid + '）');
    
    return redirect(res, 'https://' + host + '.' + base + '/admin', 303);
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return text(res, 'method not allowed', null, 405);

  const DM = require('./lib/domains-page');
  const view = DM.page({
    lang, me,
    blog: BH.blogOfUser(me.id),
    blogs: blogsOfUser(me.id),        
    base,
    sub: url.searchParams.get('sub'),
    warn: url.searchParams.get('warn'),
    
    kind: url.searchParams.get('preset') || (function () {
      try { return require('./lib/corp').isCompany(req) ? 'corp' : ''; } catch (e) { return ''; }
    })(),
    
    orders: (function () {
      try { return require('./lib/billing').ofUser(me.id, 20); } catch (e) { return []; }
    })(),
  });
  if (!view) return text(res, 'not found', null, 404);

  return html(res, L.page({
    lang, origin: ORIGIN, build: BUILD, theme: paletteFor(me, url),
    me, loggedIn: true,
    body: view.body,
    title: view.title,
    noSide: view.noSide,
    pageType: view.pageType,
    noindex: true,
    canonical: ORIGIN + '/domains',
    extraCss: view.css,
  }), 200);
}



// 只信任来自本机/内网反代（Caddy 容器）的连接上的 X-Real-IP；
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

function clientIp(req) {
  const sock = String(req.socket && req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  if (isTrustedProxy(sock)) {
    // 生产 Caddy：header_up X-Real-IP {CF-Connecting-IP}（同时覆写 X-Forwarded-For）
    const xr = String(req.headers['x-real-ip'] || '').trim();
    if (xr) return xr.replace(/^::ffff:/, '');
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];
    return sock;
  }
  return sock;
}

// S1-5：去掉 'blogsrv-vote' 硬编码回退。没配 SALT 时用 data 目录下持久化的随机密钥
// （首次启动生成，0600；不落进代码仓库，也不会因为重启导致 ip_hash 全变）。
const SALT = (() => {
  const v = String(process.env.SALT || '').trim();
  if (v) return v;
  try {
    const dir = path.dirname(process.env.CONTENT_DB || path.join(__dirname, 'data', 'content.db'));
    const f = path.join(dir, '.salt');
    try {
      const cur = fs.readFileSync(f, 'utf8').trim();
      if (cur.length >= 32) return cur;
    } catch (e) {  }
    const nv = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(f, nv + '\n', { mode: 0o600 });
    console.log('[salt] 已生成 data/.salt（随机密钥，替代硬编码默认值）');
    return nv;
  } catch (e) {
    console.error('[salt] 无法持久化随机密钥，使用进程内临时值：', e && e.message);
    return crypto.randomBytes(32).toString('hex');
  }
})();

function ipHash(req) {
  const ip = clientIp(req);
  if (!ip) return '';
  return crypto.createHash('sha256')
    .update(ip + '|' + SALT)
    .digest('hex').slice(0, 24);
}

// S0-2：同源校验收敛到 lib/origin-check.js（admin-api.js 共用同一出口）
const ORIGIN_CHECK = require('./lib/origin-check');
const RATE_GATE = require('./lib/rate-gate');

function sameOrigin(req) {
  return ORIGIN_CHECK.sameOrigin(req);
}

function tooMany(res, info) {
  const buf = Buffer.from('请求太频繁了，请稍后再试。', 'utf8');
  res.writeHead(429, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    'Retry-After': String((info && info.retryAfter) || 60),
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(buf);
}


async function handleSubscribe(req, res, url, route, lang) {
  const SUB = require('./lib/subscribe');
  const SV = require('./lib/subscribe-views');

  
  const bid = require('./lib/blog-host').blogId();
  const token = url.searchParams.get('t') || '';

  if (route.kind === 'unsubscribe') {
    return renderView(res, SV.unsubPage({ token }), { lang, url });
  }
  if (route.act === 'confirm') {
    return renderView(res, SV.confirmPage({ token }), { lang, url });
  }

  if (!SUB.enabled()) return text(res, 'not found', null, 404);

  if (req.method === 'POST') {
    const f = await readForm(req);
    let r;
    try {
      r = await SUB.subscribe(bid, String(f.email || '').trim(), {
        name: String(f.name || '').trim(),
        ip: ipHash(req),
        base: ORIGIN,
      });
    } catch (e) {
      
      console.error('[subscribe] 提交失败：', e && e.message);
      r = { ok: false, state: 'err' };
    }

    
    let back = String(f.back || '').trim();
    
    if (!back || back.charAt(0) !== '/' || back.startsWith('//')) {
      back = require('./lib/route').prefix(lang) + '/subscribe';
    }
    const sep = back.includes('?') ? '&' : '?';
    return redirect(res, back + sep + 'sub=' + encodeURIComponent(r.state || 'err'), 303);
  }

  if (req.method !== 'GET') return text(res, 'method not allowed', null, 405);
  return renderView(res, SV.page({
    done: url.searchParams.get('sub') || '',
    blogName: String(D.opt('blog.name', '') || ''),
  }), { lang, url });
}


async function handleCorpDo(req, res, me) {
  const f = await readForm(req, 65536);
  const op = String(f.op || '').trim();
  const C = require('./lib/corp');
  const AUDIT = (() => { try { return require('./lib/audit'); } catch (e) { return null; } })();
  
  const BACK_OF = {
    msg: '/admin/corp/messages', form: '/admin/corp/forms', profile: '/admin/corp/settings',
    theme: '/admin/corp/theme', block: '/admin/corp/home', item: '/admin/corp/products',
  };
  const back = BACK_OF[op] || '/admin/corp/home';
  
  const jump = (path, params) => {
    const sp = new URLSearchParams(params || {});
    const qs = sp.toString();
    return path + (qs ? (path.includes('?') ? '&' : '?') + qs : '');
  };

  try {
    
    if (op.startsWith('shop-') || op.startsWith('stock-') || op.startsWith('order-') || op.startsWith('pay-') || op.startsWith('coupon-')) {
      const S = require('./lib/shop');
      const ADB = require('./lib/admin-db');
      const S2 = require('./lib/shop-views');

      if (op === 'shop-save') {
        ADB.setOption('shop.on', String(f.on || '') === '1' ? '1' : '0');
        ADB.setOption('shop.ship_fee', String(S.yuanToFen(f.ship_fee) || 0));
        ADB.setOption('shop.free_ship_over', String(S.yuanToFen(f.free_ship_over) || 0));
        return redirect(res, '/admin/corp/shop?saved=1', 303);
      }
      if (op === 'stock-set') {
        const cid = Number(f.cid) || 0;
        const v = String(f.stock || '').trim();
        if (!cid) return redirect(res, '/admin/corp/stock?err=' + encodeURIComponent('没有指定商品'), 303);
        if (!v) {
          
          try { ADB.open().prepare('DELETE FROM product_stock WHERE content_id=?').run(cid); } catch (e) {  }
        } else {
          S.setStock(cid, Number(v));
        }
        return redirect(res, '/admin/corp/stock?saved=1', 303);
      }
      if (op === 'order-ship') {
        const id = Number(f.id) || 0;
        const r = S.setStatus(id, 'shipped', { ship_company: f.company, ship_no: f.no });
        if (!r.ok) return redirect(res, '/admin/corp/orders?err=' + encodeURIComponent(r.err || '发货失败'), 303);
        return redirect(res, '/admin/corp/orders?msg=' + encodeURIComponent('已标记发货'), 303);
      }
      if (op === 'order-refund' || op === 'order-refund-done') {
        const SC = require('./lib/shop-coupon');
        const id = Number(f.id) || 0;
        if (op === 'order-refund') {
          const amt = S.yuanToFen(f.amount);
          const r = SC.applyRefund(id, amt, f.reason || '', me && me.id);
          if (!r.ok) return redirect(res, '/admin/corp/orders?err=' + encodeURIComponent(r.err), 303);
          return redirect(res, '/admin/corp/orders?msg=' + encodeURIComponent(
            '已申请退 ¥' + S.fenToYuan(r.amount) + '，等渠道退成功后再点「确认已退」'), 303);
        }
        const r = SC.settleRefund(id, f.channel_refund_no || '', '');
        if (!r.ok) return redirect(res, '/admin/corp/orders?err=' + encodeURIComponent(r.err), 303);
        return redirect(res, '/admin/corp/orders?msg=' + encodeURIComponent(
          '已确认退款 ¥' + S.fenToYuan(r.amount) + (r.full ? '（已全额退完）' : '（部分退款）')), 303);
      }

      if (op === 'order-status') {
        const id = Number(f.id) || 0;
        const to = String(f.to || '');
        const r = S.setStatus(id, to);
        if (!r.ok) return redirect(res, '/admin/corp/orders?err=' + encodeURIComponent(r.err || '改状态失败'), 303);
        return redirect(res, '/admin/corp/orders?msg=' + encodeURIComponent('状态已改'), 303);
      }
      if (op === 'coupon-save') {
        const SC = require('./lib/shop-coupon');
        const r = SC.saveCoupon({
          code: f.code, kind: f.kind, value: f.value,
          min_amount: f.min_amount, total: f.total, per_user: f.per_user,
          scope: f.scope || 'all', starts_at: f.starts_at, ends_at: f.ends_at,
          enabled: String(f.enabled || '') === '1',
        });
        if (!r.ok) return redirect(res, '/admin/corp/coupons?err=' + encodeURIComponent(r.err), 303);
        return redirect(res, '/admin/corp/coupons?msg=' + encodeURIComponent('优惠码已保存'), 303);
      }
      if (op === 'coupon-del') {
        require('./lib/shop-coupon').delCoupon(f.id);
        return redirect(res, '/admin/corp/coupons?msg=' + encodeURIComponent('已删除'), 303);
      }

      if (op === 'pay-save') {
        const PAY = require('./lib/pay');
        const ch = String(f.channel || '');
        const vals = { on: String(f.on || '') === '1' };
        const m = PAY.load().find(x => x.key === ch);
        for (const fd of ((m && m.fields) || [])) {
          const v = f['f_' + fd.k];
          if (v !== undefined) vals[fd.k] = String(v).slice(0, 4000);
        }
        const r = PAY.saveCfg(ch, vals);
        if (!r.ok) return redirect(res, '/admin/corp/pay?err=' + encodeURIComponent(r.err || '保存失败'), 303);
        
        const st = PAY.status(ch);
        const msg = st.ok ? (vals.on ? '已保存，结账页会显示这个方式' : '已保存（未启用）')
          : '已保存，但还缺：' + (st.miss || []).join('、');
        return redirect(res, '/admin/corp/pay?msg=' + encodeURIComponent(msg), 303);
      }
    }

    
    if (op.startsWith('nav-')) {
      const NAV = require('./lib/nav');
      const backNav = '/admin/corp/nav';
      if (op === 'nav-seed') {
        const CV = require('./lib/corp-views').api({ lang: 'zh' });
        const r = NAV.seedFromDefault({
          product: CV.o('label_product', '茶品'),
          showJob: CV.o('show_job', '0'), showDownload: CV.o('show_download', '0'),
          job: CV.o('label_job', '招聘'), download: CV.o('label_download', '下载'),
        });
        if (!r.ok) return redirect(res, jump(backNav, { err: r.err || '保存失败' }), 303);
        return redirect(res, jump(backNav, { msg: '已保存为你的导航，现在可以增删了' }), 303);
      }
      if (op === 'nav-add') {
        const label = String(f.label || '').trim();
        const chk = NAV.checkHref(f.href, String(f.external || '') === '1');
        if (!label) return redirect(res, jump(backNav, { err: '名字不能空' }), 303);
        if (!chk.ok) return redirect(res, jump(backNav, { err: chk.err }), 303);
        const r = NAV.add('corp:main', { label, href: chk.href, external: chk.external, on: 1, k: 'n' + Date.now() });
        if (!r.ok) return redirect(res, jump(backNav, { err: r.err || '添加失败' }), 303);
        return redirect(res, jump(backNav, { msg: '已加进导航' }), 303);
      }
      if (op === 'nav-del') {
        NAV.remove('corp:main', f.id);
        return redirect(res, jump(backNav, { msg: '已删除' }), 303);
      }
      if (op === 'nav-move') {
        NAV.move('corp:main', f.id, String(f.dir || 'up'));
        return redirect(res, backNav, 303);
      }
    }

    if (op === 'block') {
      const k = String(f.k || '').trim();
      const act = String(f.do || '').trim();
      let arr = C.blocks().slice();
      const i = arr.findIndex(x => x.k === k);
      if (act === 'up' && i > 0) { const t = arr[i - 1]; arr[i - 1] = arr[i]; arr[i] = t; }
      else if (act === 'down' && i >= 0 && i < arr.length - 1) { const t = arr[i + 1]; arr[i + 1] = arr[i]; arr[i] = t; }
      else if (act === 'toggle' && i >= 0) { arr[i] = { k, on: arr[i].on ? 0 : 1 }; }
      else if (act === 'add' && i < 0) { arr.push({ k, on: 1 }); }
      C.saveBlocks(arr);
      if (AUDIT) AUDIT.log({ me, action: 'corp.block', target: k, detail: act });
      
      return redirect(res, jump(back, { saved: k }) + (k ? '#b-' + encodeURIComponent(k) : ''), 303);
    }

    if (op === 'msg') {
      const id = Number(f.id) || 0;
      if (String(f.del || '') === '1') C.markMessage(id, { delete: true });
      else C.markMessage(id, { handled: String(f.handled || '') === '1' });
      return redirect(res, back, 303);
    }

    if (op === 'form') {
      const key = String(f.key || '').trim();
      const lines = String(f.fields || '').split('\n').map(x => x.trim()).filter(Boolean);
      
      const OLD = (() => {
        try {
          const cur = C.form(key);
          const m = {};
          for (const x of (cur && cur.fields) || []) m[x.k] = x;
          return m;
        } catch (e) { return {}; }
      })();

      const fields = lines.map(ln => {
        const req = /\*\s*$/.test(ln) ? 1 : 0;
        const body = ln.replace(/\s*\*\s*$/, '');
        const parts = body.split(/[:：]/).map(x => String(x || '').trim());
        const k = String(parts[0] || '').replace(/[^\w]/g, '') || 'field';
        const label = parts[1] || k;
        
        const raw = parts.slice(2).join(':') || 'text';
        const eq = raw.indexOf('=');
        const typeName = (eq >= 0 ? raw.slice(0, eq) : raw).trim().toLowerCase();
        const optStr = eq >= 0 ? raw.slice(eq + 1) : '';
        const TYPES_OK = ['text', 'tel', 'textarea', 'select', 'file', 'check', 'email'];
        const type = TYPES_OK.includes(typeName) ? typeName : 'text';
        const prev = OLD[k] || {};
        let opts = optStr ? optStr.split(/[|｜]/).map(x => x.trim()).filter(Boolean) : null;
        if (!opts && (type === 'select' || type === 'check')) {
          
          opts = Array.isArray(prev.opts) ? prev.opts : [];
        }
        const out = { k, label: label || k, type, required: req };
        if (opts) out.opts = opts;
        
        if (prev.ph) out.ph = prev.ph;
        if (prev.hint) out.hint = prev.hint;
        return out;
      }).filter(x => x.k);
      C.saveForm(key, {
        name: String(f.name || key).slice(0, 60),
        fields, enabled: String(f.enabled || '') === '1',
        success_msg: String(f.success_msg || '').slice(0, 200),
      });
      
      return redirect(res, jump(back, { saved: key }) + (key ? '#f-' + encodeURIComponent(key) : ''), 303);
    }

    
    if (op === 'item') {
      const id = Number(f.id) || 0;
      const act = String(f.act || '').trim();
      const A2 = require('./lib/admin-db');
      
      const rawBack = String(f.back || '');
      const backOk = /^\/admin\/corp(\/[a-z]+)?(\?[!-~]*)?$/.test(rawBack);
      const to = backOk ? rawBack : back;
      if (!id) return redirect(res, jump(to, { err: '缺少条目' }), 303);
      if (act === 'publish') A2.setStatus(id, 'publish');
      else if (act === 'draft') A2.setStatus(id, 'draft');
      else if (act === 'trash') A2.setStatus(id, 'trash');
      else if (act === 'restore') A2.setStatus(id, 'draft');
      else if (act === 'purge') A2.deleteContent(id);
      else if (act === 'feature') {
        const cur = A2.getContent(id);
        A2.updateContent(id, { featured: cur && cur.featured ? 0 : 1 });
      } else return redirect(res, jump(to, { err: '不认识的操作' }), 303);
      require('./lib/db').reload();
      if (AUDIT) AUDIT.log({ me, action: 'corp.item', detail: act + ' #' + id });
      
      return redirect(res, jump(to, { saved: 1 }), 303);
    }

    
    if (op === 'theme') {
      const CT = require('./lib/corp-theme');
      const want = String(f.key || '').trim().toLowerCase();
      if (!CT.THEMES.some(t => t.key === want)) {
        return redirect(res, jump(back, { err: '没有这个主题' }), 303);
      }
      require('./lib/admin-db').setOption('corp.theme', want);
      CT.bust();
      require('./lib/db').reload();
      if (AUDIT) AUDIT.log({ me, action: 'corp.theme', detail: want });
      return redirect(res, jump(back, { saved: 1 }), 303);
    }

    if (op === 'profile') {
      const A2 = require('./lib/admin-db');
      
      const ALLOW = new Set(Object.keys(require('./lib/corp-fields').FIELDS));
      let n = 0;
      for (const [k, v] of Object.entries(f)) {
        if (!ALLOW.has(k)) continue;
        
        A2.setOption('corp.' + k, String(v == null ? '' : v).slice(0, 8000));
        n++;
      }
      
      if (!n) return redirect(res, jump(back, { err: '没有可保存的字段（表单与字段表不一致）' }), 303);
      require('./lib/db').reload();
      if (AUDIT) AUDIT.log({ me, action: 'corp.profile', detail: n + ' keys' });
      const g = String(f.group || '').trim();
      
      const GPAGE = {
        basic: '/admin/corp/settings',
        contact: '/admin/corp/contact', loc: '/admin/corp/contact',
        seo: '/admin/corp/seo',
        nav: '/admin/corp/nav',
        job: '/admin/corp/more', download: '/admin/corp/more',
        doc: '/admin/corp/docs',
        
        demo: '/admin/corp/theme',
      };
      const pagePath = GPAGE[g] || '/admin/corp/home';
      
      const anchor = GPAGE[g] ? '#g-' + encodeURIComponent(g) : (g ? '#b-' + encodeURIComponent(g) : '');
      return redirect(res, pagePath + '?saved=' + encodeURIComponent(g) + anchor, 303);
    }

    return redirect(res, jump(back, { err: '不认识的操作' }), 303);
  } catch (e) {
    console.error('[blogsrv] corp do', op, e && e.message);
    return redirect(res, jump(back, { err: e.message || '操作失败' }), 303);
  }
}

async function handleBbsDo(req, res) {
  if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
  const me = await session(req);
  if (!me) return redirect(res, '/login?back=' + encodeURIComponent('/admin/bbs'));
  if (me.role !== 'admin') return text(res, 'forbidden', null, 403);

  const f = await readForm(req, 4096);
  const TABS = ['overview', 'cats', 'topics', 'users', 'reports', 'review', 'bans', 'settings'];
  const tab = TABS.includes(f.tab) ? f.tab : 'overview';
  const by = me.nickname || me.username || '';
  const op = String(f.op || '');
  const id = Number(f.id) || 0;

  const keep = ['q', 'state', 'catId', 'page'].filter(k => f[k])
    .map(k => k + '=' + encodeURIComponent(f[k])).join('&');
  const back = q => '/admin/bbs?tab=' + tab + (keep ? '&' + keep : '') + '&' + q;
  const AUDIT = require('./lib/audit');
  const done = msg => {
    BBS.bust();
    AUDIT.log({ me, ip: clientIp(req), action: 'bbs.' + op, target: 'id=' + id + (f.user ? ' user=' + f.user : ''), detail: msg });
    return redirect(res, back('msg=' + encodeURIComponent(msg)));
  };
  const fail = msg => {
    BBS.bust();
    AUDIT.log({ me, ip: clientIp(req), action: 'bbs.' + op, target: 'id=' + id, detail: '失败：' + msg });
    return redirect(res, back('err=' + encodeURIComponent(msg)));
  };

  try {
    switch (op) {
      case 'report_handle': {
        
        const act = ['delete', 'lock', 'ignore', 'pick', 'resolve'].includes(f.act) ? f.act : '';
        if (!act) return fail('不认识的处理方式。');
        const r = await BBS.handleReport(id, act, by);
        if (!r.ok) return fail(r.err || '处理失败。');
        return done({
          delete: '已删除并结掉这条举报。',
          lock: '已锁定主题并结掉这条举报。',
          ignore: '已忽略这条举报。',
          pick: '已接单，别人再点会看到是你接的。',
          resolve: '已了结，内容保持原样。',
        }[act]);
      }
      
      case 'post_act': {
        const act = String(f.act || '');
        if (!['delete', 'restore'].includes(act)) return fail('不认识的操作。');
        const r = await BBS.postAct(id, act, by);
        if (!r.ok) return fail(r.err || '操作失败。');
        return done(act === 'restore' ? '已恢复这一楼。' : '已删除这一楼。');
      }
      case 'topic_act': {
        const act = String(f.act || '');
        const r = await BBS.topicAct(id, act, { catId: Number(f.catId) || 0 }, by);
        if (!r.ok) return fail(r.err || '操作失败。');
        const M = {
          approve: '已通过，帖子现在所有人可见。',
          reject: '已驳回，帖子已删除。',
          pin: '已置顶。', unpin: '已取消置顶。',
          lock: '已锁定，没人能再回复。', unlock: '已解除锁定。',
          digest: '已加精。', undigest: '已取消精华。',
          delete: '已删除主题。', restore: '已恢复主题。',
          move: '已移动到新分类。',
        };
        return done(M[act] || '已完成。');
      }
      case 'ban': {
        const user = String(f.user || '').trim();
        if (!user) return fail('要禁言谁？账号名没填。');
        if (user.toLowerCase() === String(me.username || '').toLowerCase()) {
          return fail('不能禁言自己。');
        }
        const hours = Math.max(0, Number(f.hours) || 0);
        const r = await BBS.ban(user, hours, String(f.reason || '').slice(0, 300), by);
        if (!r.ok) return fail(r.err || '禁言失败。');
        return done(`已禁言 ${user}（${hours ? hours + ' 小时' : '永久'}）。`);
      }
      case 'unban': {
        const user = String(f.user || '').trim();
        if (!user) return fail('没指定要解禁谁。');
        const r = await BBS.unban(user, by);
        if (!r.ok) return fail(r.err || '解禁失败。');
        return done(`已解除 ${user} 的禁言。`);
      }
      case 'review_first': {
        const n = Math.max(0, Math.min(50, Number(f.n) || 0));
        const r = await BBS.setReview(n, by);
        if (!r.ok) return fail(r.err || '保存失败。');
        return done(n ? `已保存：新人前 ${n} 个主题先审后发。` : '已关闭新人审核。');
      }

      case 'bbs_settings': {
        const n = Math.max(0, Math.min(50, Number(f.reviewFirst) || 0));
        const r = await BBS.setReview(n, by);
        if (!r.ok) return fail(r.err || '保存失败。');
        return done(n ? `已保存：新人前 ${n} 个主题先审后发。` : '已关闭新人审核。');
      }

      
      
      
      case 'bbs_settings_guide': {
        const id = Math.max(0, Number(f.introTopic) || 0);
        const r = await BBS.setIntro(id, by);
        if (!r.ok) return fail(r.err || '保存失败。');
        return done(id
          ? `已保存：引导卡会指向主题 #${id}。`
          : '已保存：引导卡里不再出现「自我介绍」那一项。');
      }

      case 'bbs_settings_limit': {
        const pick = (k) => {
          const raw = String(f[k] === undefined ? '' : f[k]).trim();
          return raw === '' ? undefined : Number(raw);
        };
        const v = {
          topicPerHour: pick('topicPerHour'),
          postPerMin: pick('postPerMin'),
          newbieWaitMin: pick('newbieWaitMin'),
        };
        const r = await BBS.setLimits(v, by);
        if (!r.ok) return fail(r.err || '保存失败。');
        return done('已保存：配额与冷却设置生效。');
      }

      
      case 'bbs_settings_points': {
        const pickInt = (k) => {
          const raw = String(f[k] === undefined ? '' : f[k]).trim();
          if (raw === '') return undefined;
          const n = Number(raw);
          return isFinite(n) ? n : undefined;
        };
        const keys = ['topic', 'reply', 'liked', 'accepted', 'digest',
          'replyCapPerTopic', 'lv1', 'lv2', 'lv3', 'lv4', 'lv5'];
        const v = {};
        for (const k of keys) {
          const n = pickInt(k);
          if (n !== undefined) v[k] = n;
        }
        if (!Object.keys(v).length) return fail('没有填任何一项，什么都没改。');
        const r = await BBS.setPoints(v, by);
        if (!r.ok) return fail(r.err || '保存失败。');
        const changed = Object.keys(v).map(k => k + '=' + v[k]).join('、');
        return done('积分规则已保存（' + changed + '）。');
      }

      case 'bbs_settings_mail': {
        const r = await BBS.setMail({
          notify_mail: f.notify_mail ? 1 : 0,
          notify_reply: f.notify_reply ? 1 : 0,
          notify_mention: f.notify_mention ? 1 : 0,
        }, by);
        if (!r.ok) return fail(r.err || '保存失败。');
        return done(f.notify_mail
          ? '已保存：邮件通知已开启。'
          : '已保存：邮件通知总开关已关闭，全站不再发信。');
      }

      case 'cat_create': {
        const r = await BBS.createCat({
          name: f.name, slug: f.slug, descr: f.descr, icon: f.icon,
        });
        if (!r.ok) return fail(r.err || '建板块失败。');
        return done(`已建板块「${String(f.name || '').slice(0, 40)}」，地址 /c/${r.slug}。`);
      }
      case 'cat_update': {
        const r = await BBS.updateCat(id, {
          name: f.name, descr: f.descr, icon: f.icon,
          sort: f.sort === undefined ? undefined : Number(f.sort),
          closed: f.closed ? 1 : 0,
        });
        if (!r.ok) return fail(r.err || '保存失败。');
        return done('板块已保存。');
      }
      case 'cat_delete': {
        if (String(f.confirm || '') !== 'delete') return fail('删除板块要勾选确认。');
        const r = await BBS.deleteCat(id);
        if (!r.ok) return fail(r.err || '删除失败。');
        return done('板块已删除。');
      }
      case 'cat_move': {
        const r = await BBS.moveCat(id, Number(f.dir) || 0);
        if (!r.ok) return fail(r.err || '移动失败。');
        return done('顺序已调整。');
      }
      case 'user_purge': {
        const user = String(f.user || '').trim();
        if (!user) return fail('没指定用户。');
        if (String(f.confirm || '') !== 'purge') return fail('清空内容要勾选确认。');
        const r = await BBS.purgeUser(user);
        if (!r.ok) return fail(r.err || '清空失败。');
        return done(`已清空 ${user} 的 ${r.data && r.data.topics || 0} 个主题、${r.data && r.data.posts || 0} 条回复（软删，可恢复）。`);
      }
      default:
        
        console.error('[bbs-do] 未知 op:', JSON.stringify(op), '字段:', Object.keys(f).join(','));
        return fail(`不认识的操作（收到了 ${op ? '「' + op + '」' : '空 op'}）。如果是点了按钮就出现这句，说明页面与服务端版本不一致，刷新一次再试；仍然出现请把这句话原样发给我。`);
    }
  } catch (e) {
    console.error('[bbs-do]', op, e && e.message);
    return fail('操作没成功，稍后再试。');
  }
}

async function handleCommentPost(req, res) {
  const f = await readForm(req, 32 * 1024);      
  const backRaw = String(f.back || '/');
  const back = safeBack(backRaw, '/');

  if (!sameOrigin(req)) {
    return text(res, 'forbidden', null, 403);
  }

  let me = null;
  try { me = await session(req); } catch (e) { me = null; }

  const r = COMMENTS.submit(f, {
    ip: clientIp(req),
    ua: req.headers['user-agent'] || '',
    me,
  });

  const sep = back.includes('?') ? '&' : '?';
  return redirect(res, back + sep + 'cm=' + encodeURIComponent(r.flash) + '#comments');
}

async function handleVotePost(req, res) {
  const f = await readForm(req, 4096);
  const backRaw = String(f.back || '/');
  const back = safeBack(backRaw, '/');

  if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);

  let me = null;
  try { me = await session(req); } catch (e) { me = null; }

  const v = Number(f.v);
  if (v !== 1 && v !== -1) return json(res, 400, { ok: false, err: 'bad vote' });
  const cid = Number(f.cid) || 0;
  if (!cid) return json(res, 400, { ok: false, err: 'bad comment' });

  const voter = UD.voterOf(me, ipHash(req));
  const r = UD.vote(cid, voter, v);

  const wantJson = /application\/json/.test(String(req.headers.accept || '')) ||
    /fetch/.test(String(req.headers['sec-fetch-mode'] || ''));
  if (wantJson) {
    return json(res, r.ok ? 200 : 400, r.ok ? r : { ok: false });
  }
  return redirect(res, back + '#cm-' + cid);
}

const UC_PAGES = {
  profile: 'overview', overview: 'overview',
  favorites: 'favorites', notes: 'notes',
  notifications: 'notifications', comments: 'myComments',
  forum: 'forum', history: 'history', sites: 'sites', messages: 'messages',
};

const UC_NEEDS = {
  overview: ['forum', 'stat'],
  forum: ['forum'],
  history: ['forum'],
  messages: ['forum'],
  sites: ['stat'],
  
  notifications: ['forum'],
};
const UC_ALIAS = { fav: 'favorites', notify: 'notifications', notification: 'notifications', comment: 'comments' };
const UC_ACTIONS = new Set(['favorite', 'password', 'profile', 'notify-read', 'annotation-del', 'site-add']);


function ucBaseOf(route) {
  return (route && route.viaMy) ? '/my' : '/user';
}

function ucBackPath(sub, lang, viaMy) {
  const head = viaMy ? '/my' : '/user';
  const p = sub === 'overview' || sub === 'profile' ? head : head + '/' + sub;
  return R.prefix(lang) + p;
}


function UC_NAV_ALLOWED(sub) {
  try {
    return UC.navAllowedByKey(sub, require('./lib/installed').resolve().installed);
  } catch (e) {
    return true;
  }
}

async function handleUserCenter(req, res, url, route, lang) {
  let sub = String(route.sub || 'profile').toLowerCase();
  sub = UC_ALIAS[sub] || sub;
  const viaMy = !!route.viaMy;
  const base = ucBaseOf(route);

  const me = await session(req);
  if (!me) {
    return redirect(res, '/login?back=' + encodeURIComponent(url.pathname + url.search));
  }
  UD.remember(me);        

  if (req.method === 'POST') {
    if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
    if (!UC_ACTIONS.has(sub)) return text(res, 'not found', null, 404);
    return userAction(req, res, url, sub, me, lang, viaMy);
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return text(res, 'method not allowed', null, 405);

  if (!UC_PAGES[sub]) {
    const nf = V.notFound({ lang });
    return html(res, L.page({
      lang, origin: ORIGIN, build: BUILD, theme: paletteFor(me, url), me, loggedIn: true,
      ...nf, pageType: '404', noSide: true,
    }), 404);
  }
  const page = UC_PAGES[sub];

  
  const NAVOK = UC_NAV_ALLOWED(sub);
  if (!NAVOK) return redirect(res, ucBackPath('overview', lang, viaMy));
  const ch = {};
  const needs = UC_NEEDS[page] || [];
  if (needs.length) {
    const cookie = String(req.headers.cookie || '');
    await Promise.all(needs.map(async k => {
      if (k === 'forum') ch.forum = await CHANNELS.forumUser(me.username);
      else if (k === 'stat') ch.stat = await CHANNELS.statSites(cookie);
    }));
  }

  const out = UC[page]({ lang, me, ch });
  const unread = UD.countUnread(Number(me.id));

  const okMap = { pw: 'uc.pw_ok', saved: 'uc.saved_ok', fav: 'uc.fav_added', site: 'uc.sites_ok' };
  const code = url.searchParams.get('ok');
  const errCode = url.searchParams.get('err');

  const body = UC.shell({
    lang, me,
    active: out.active,
    title: out.title,
    body: out.body,
    unread,
    
    base,
    installed: (() => { try { return require('./lib/installed').resolve().installed; } catch (e) { return null; } })(),
    pmUnread: (ch.forum && ch.forum.pm && ch.forum.pm.unread) || 0,
    flash: code ? t(lang, okMap[code] || 'uc.saved_ok') : (errCode ? errCode.slice(0, 120) : ''),
    flashKind: errCode ? 'err' : 'ok',
  });

  return html(res, L.page({
    lang, origin: ORIGIN, build: BUILD, theme: paletteFor(me, url),
    me, loggedIn: true,
    body, title: out.title,
    noSide: true, pageType: 'user',
    canonical: ORIGIN + ucBackPath(sub, 'zh', viaMy),
    noindex: true,          
  }), 200);
}

async function userAction(req, res, url, sub, me, lang, viaMy) {
  const f = await readForm(req, 32 * 1024);
  const uid = Number(me.id);

  const backRaw = String(f.back || '');
  const NO_PAGE_BACK = { password: 'overview', favorite: 'favorites', 'notify-read': 'notifications', 'annotation-del': 'notes' };
  const fallback = ucBackPath(NO_PAGE_BACK[sub] || sub, lang, viaMy);
  const back = safeBack(backRaw, fallback);
  const withCode = (k, v) => back + (back.includes('?') ? '&' : '?') + k + '=' + encodeURIComponent(v) + '#';

  if (sub === 'favorite') {
    const cid = Number(f.content_id) || 0;
    const on = UD.toggleFav(uid, cid);
    const to = (back === '/user/favorite' || back === '/my/favorite') ? ucBackPath('favorites', lang, viaMy) : back;
    return redirect(res, to + (to.includes('?') ? '&' : '?') + (on ? 'fav=ok' : 'fav=off') + '#fav-bar');
  }

  if (sub === 'notify-read') {
    UD.markAllRead(uid);
    return redirect(res, ucBackPath('notifications', lang, viaMy));
  }

  if (sub === 'annotation-del') {
    const id = Number(f.id) || 0;
    if (id) {
      if (f.mark) UD.delMark(uid, id); else UD.delAnnotation(uid, id);
    }
    return redirect(res, ucBackPath('notes', lang, viaMy));
  }

  if (sub === 'site-add') {
    const domain = String(f.domain || '').trim().slice(0, 200);
    const name = String(f.name || '').trim().slice(0, 100);
    if (!domain) {
      return redirect(res, ucBackPath('sites', lang, viaMy) + '?err=' + encodeURIComponent(t(lang, 'uc.sites_domain_req')));
    }
    const r = await CHANNELS.statAddSite(req.headers.cookie || '', { domain, name });
    return redirect(res, ucBackPath('sites', lang, viaMy) + (r.ok
      ? '?ok=site'
      : '?err=' + encodeURIComponent(r.err || t(lang, 'uc.sites_add_fail'))));
  }

  if (sub === 'password') {
    const oldPw = String(f.old || '');
    const pw = String(f.pw || '');
    const pw2 = String(f.pw2 || '');
    const pwErr = LA.passwordPolicy(pw, me.username || '');
    if (pwErr) return redirect(res, withCode('err', pwErr));
    if (pw !== pw2) return redirect(res, withCode('err', t(lang, 'uc.pw_mismatch')));
    
    if (AUTH_LOCAL) {
      const rr = await LA.changePasswordAsync(LA.db(), me.id, oldPw, pw);
      if (rr.err) return redirect(res, withCode('err', rr.err));
      try { require('./lib/audit').log({ me, action: 'password.change', target: me.username, ip: clientIp(req) }); } catch (e) {  }
      return redirect(res, withCode('ok', 'pw'));
    }
    const r = await AUTH.postApi(ACCOUNTD, 'password', { old: oldPw, pw }, req.headers.cookie || '');
    return redirect(res, r.ok ? withCode('ok', 'pw') : withCode('err', r.err || '修改失败'));
  }

  if (sub === 'profile') {
    const fields = {
      nickname: String(f.nickname || '').trim().slice(0, 20),
      bio: String(f.bio || '').trim().slice(0, 500),
      website: String(f.website || '').trim().slice(0, 300),
      avatar: String(f.avatar || '').trim().slice(0, 300),
    };
    if (!fields.nickname) return redirect(res, withCode('err', t(lang, 'uc.nick') + ' ✕'));
    
    if (AUTH_LOCAL) {
      try {
        const db = LA.db();
        db.prepare('UPDATE users SET display_name=?,bio=?,website=?,avatar=?,updated_at=? WHERE id=?')
          .run(fields.nickname, fields.bio, fields.website, fields.avatar, new Date().toISOString(), Number(me.id));
        UD.remember({ ...me, ...fields, nickname: fields.nickname });
        return redirect(res, withCode('ok', 'saved'));
      } catch (e) { return redirect(res, withCode('err', '保存失败')); }
    }
    const r = await AUTH.postApi(ACCOUNTD, 'profile', fields, req.headers.cookie || '');
    if (r.ok) UD.remember({ ...me, ...fields, nickname: fields.nickname });
    return redirect(res, r.ok ? withCode('ok', 'saved') : withCode('err', r.err || '保存失败'));
  }

  return redirect(res, ucBackPath('overview', lang, viaMy));
}


let sessionPath = null;
function probeSessionPath(cookie) {
  const paths = ['/api/session', '/session'];
  let i = 0;
  return new Promise(resolve => {
    const tryNext = () => {
      if (i >= paths.length) return resolve(null);
      const p = paths[i++];
      const u = new URL(ACCOUNTD + p);
      const mod = u.protocol === 'https:' ? https : http;
      const r = mod.request({
        method: 'GET', hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        headers: { cookie, accept: 'application/json' }, timeout: 800,
      }, res => {
        let d = '';
        res.on('data', c => { d += c; });
        res.on('end', () => {
          if (res.statusCode === 200) {
            try {
              const j = JSON.parse(d);
              sessionPath = p;   
              return resolve(j);
            } catch (e) {  }
          } else {
            res.resume();
          }
          tryNext();
        });
      });
      r.on('timeout', () => { r.destroy(); tryNext(); });
      r.on('error', () => tryNext());
      r.end();
    };
    tryNext();
  });
}



function cookieDomain() {
  try {
    const h = new URL(ORIGIN).hostname.toLowerCase();
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h === 'localhost') return '';   
    const seg = h.split('.');
    return '.' + (seg.length >= 2 ? seg.slice(-2).join('.') : h);
  } catch (e) { return ''; }
}

function postJson(target, body, headers) {
  return new Promise(resolve => {
    const u = new URL(target);
    const mod = u.protocol === 'https:' ? https : http;
    const payload = JSON.stringify(body || {});
    const r = mod.request({
      method: 'POST', hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      headers: Object.assign({
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        accept: 'application/json',
      }, headers || {}),
      timeout: 3000,
    }, res => {
      let d = '';
      res.on('data', c => { d += c; });
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { resolve(null); } });
    });
    r.on('timeout', () => { r.destroy(); resolve(null); });
    r.on('error', () => resolve(null));
    r.end(payload);
  });
}


function localSession(req) {
  try {
    const db = LA.db();
    const u = LA.userOf(db, req.headers.cookie || '');
    // S0-3：滑动续期——剩余不足 6 天时续满 7 天，并顺手重发 Cookie（≤1 小时一次）
    if (u) {
      try {
        const t = LA.slideSession(db, req.headers.cookie || '');
        if (t) {
          const r0 = require('./lib/req-ctx').currentRes();
          if (r0 && !r0.headersSent) r0.setHeader('Set-Cookie', LA.cookieHeader(t, cookieDomain()));
        }
      } catch (e) {  }
    }
    return u;
  } catch (e) { return null; }
}


async function session(req) {
  return require('./lib/admin-roster').apply(await sessionRaw(req));
}

function sessionRaw(req) {
  if (AUTH_LOCAL) return Promise.resolve(localSession(req));
  return new Promise(resolve => {
    const cookie = req.headers.cookie || '';
    if (!cookie) return resolve(null);

    if (sessionPath) {
      const u = new URL(ACCOUNTD + sessionPath);
      const mod = u.protocol === 'https:' ? https : http;
      const r = mod.request({
        method: 'GET', hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        headers: { cookie, accept: 'application/json' }, timeout: 800,
      }, res => {
        let d = '';
        res.on('data', c => { d += c; });
        res.on('end', () => {
          try {
            const j = JSON.parse(d);
            resolve(j && j.loggedIn ? j.user : null);
          } catch (e) { resolve(null); }
        });
      });
      r.on('timeout', () => { r.destroy(); resolve(null); });
      r.on('error', () => resolve(null));
      r.end();
      return;
    }

    probeSessionPath(cookie).then(j => resolve(j && j.loggedIn ? j.user : null));
  });
}



const BACK_HOSTS = new Set(
  String(process.env.BACK_HOSTS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
);
const OWN_HOST = (() => {
  try { return new URL(String(process.env.PUBLIC_ORIGIN || '')).hostname.toLowerCase(); }
  catch (e) { return ''; }
})();


function safeBack(raw, fallback) {
  const s = String(raw || '').trim();
  const fb = fallback || '/';
  if (!s) return fb;
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return fb;
    const h = u.hostname.toLowerCase();
    if (BACK_HOSTS.has(h)) return u.toString();
    if (OWN_HOST && h === OWN_HOST) return u.toString();
    const base = String(BH.baseDomain() || '');
    if (base && h.endsWith('.' + base)) return u.toString();
    if (base && h === base) return u.toString();
  } catch (e) {  }
  return fb;
}

function detectLang(route, url, req) {
  const langs = D.languages();
  if (route.lang && langs.includes(route.lang)) return route.lang;

  const ql = url.searchParams.get('lang');
  if (ql && langs.includes(ql)) return ql;

  const ck = /(?:^|;\s*)lvlang=([^;]*)/.exec(req.headers.cookie || '');
  if (ck) {
    const v = decodeURIComponent(ck[1]).trim();
    if (langs.includes(v)) return v;
  }

  const al = String(req.headers['accept-language'] || '');
  for (const part of al.split(',')) {
    const code = part.split(';')[0].trim().toLowerCase().slice(0, 2);
    if (!code) continue;
    if (code === 'zh') return 'zh';
    if (langs.includes(code)) return code;
  }
  return 'zh';
}

function makeLangHref(base, route, ctx) {
  return code => {
    if (route.kind === 'single' && ctx.translations) {
      const tr = ctx.translations.find(x => x.lang === code);
      if (!tr) return R.prefix(code) + '/';
      return R.postUrl(code, tr.slug);
    }
    if (route.kind === 'home') return code === 'zh' ? '/' : '/' + code + '/';
    if (route.kind === 'sitemap_page') return R.prefix(code) + '/sitemap';
    return R.prefix(code) + '/';
  };
}

function hreflangTags(ctx, route) {
  if (!ctx.translations || ctx.translations.length < 2) return '';
  return ctx.translations.map(x =>
    `<link rel="alternate" hreflang="${esc(htmlLang(x.lang))}" href="${esc(ORIGIN + R.postUrl(x.lang, x.slug))}">`
  ).join('\n') + (ctx.translations.some(x => x.lang === 'zh')
    ? `\n<link rel="alternate" hreflang="x-default" href="${esc(ORIGIN + R.postUrl('zh', ctx.translations.find(x => x.lang === 'zh').slug))}">`
    : '');
}


function homeHreflang(page) {
  const n = Number(page) > 1 ? Number(page) : 0;
  const at = l => ORIGIN + R.prefix(l) + (n ? '/page/' + n + '/' : '/');
  const tags = D.languages().map(l =>
    `<link rel="alternate" hreflang="${esc(htmlLang(l))}" href="${esc(at(l))}">`);
  tags.push(`<link rel="alternate" hreflang="x-default" href="${esc(at('zh'))}">`);
  return tags.join('\n');
}

async function handle(req, res) {
  
  const onCompany = CO.isCompany(req);
  
  const ORG = (onCompany && CO.origin()) || BH.currentOrigin() || ORIGIN;

  let url;
  try { url = new URL(req.url, 'http://' + (req.headers.host || 'localhost')); }
  catch (e) { return text(res, 'bad request', null, 400); }

  let pathname;
  try { pathname = decodeURIComponent(url.pathname); }
  catch (e) { return text(res, 'bad path', null, 400); }

  // S0-2：Host 白名单。伪造 Host（如 evil.com）直接 421，不进入业务逻辑
  if (!ORIGIN_CHECK.hostAllowed(req.headers.host)) {
    return text(res, 'misdirected request', null, 421);
  }

  // S0-4：统一限流闸门（搜索/评论/投票/订阅/上传/admin-api/api）
  try {
    const rg = RATE_GATE.check(req, pathname, clientIp(req));
    if (rg) return tooMany(res, rg);
  } catch (e) { console.error('[rate-gate]', e && e.message); }

  // P2-1：匿名 GET/HEAD 页面缓存（无 Cookie、非后台/接口路径）
  try {
    if ((req.method === 'GET' || req.method === 'HEAD') && !String(req.headers.cookie || '').trim()
      && require('./lib/page-cache').pathAllowed(pathname)) {
      const PC = require('./lib/page-cache');
      const k = PC.keyOf(req, pathname, url.search || '');
      const hit = PC.get(k);
      if (hit) {
        const inm = String(req.headers['if-none-match'] || '');
        res.setHeader('X-Page-Cache', 'HIT');
        if (inm && inm.split(',').some(t => t.trim() === hit.headers.ETag)) {
          res.writeHead(304, {
            'ETag': hit.headers.ETag,
            'Cache-Control': hit.headers['Cache-Control'],
            'Content-Length': 0,
            'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': hit.headers['Referrer-Policy'],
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

  
  
  if (url.searchParams.has('as') && (pathname === '/admin' || pathname.startsWith('/admin/'))) {
    const want = String(url.searchParams.get('as') || '').trim().toLowerCase();
    if (want === 'blog' || want === 'corp') {
      const me0 = await session(req);
      if (me0) {
        const u2 = new URL(url.toString());
        u2.searchParams.delete('as');
        
        const qs = u2.search && u2.search !== '?' ? u2.search : '';
        const dest = '/admin' + qs;
        res.writeHead(302, {
          location: dest,
          
          'set-cookie': 'lvkind=' + want + '; Path=/; Max-Age=2592000; SameSite=Lax',
          'cache-control': 'no-store',
        });
        return res.end();
      }
    }
  }

  if (url.searchParams.has('palette')) {
    const want = CSS.normKey(url.searchParams.get('palette') || '');
    const me = await session(req);
    if (want && me && me.role === 'admin') {
      const u2 = new URL(url.toString());
      u2.searchParams.delete('palette');
      const dest = u2.pathname + (u2.search || '');
      res.writeHead(302, {
        location: dest,
        
        'set-cookie': `lv_pal=${encodeURIComponent(want)}; Path=/; Max-Age=3600; SameSite=Lax`,
        'cache-control': 'no-store',
      });
      return res.end();
    }
  }

  
  
  if (pathname === '/llms.txt') {
    const bid0 = Number(BH.blogId()) || 1;
    let txt = '';
    try { txt = require('./lib/site-export').llmsTxt(bid0, BH.currentOrigin() || ORIGIN); } catch (e) {
      console.error('[llms.txt] ' + (e && e.message));
      txt = '';
    }
    if (!txt) return text(res, 'not found', 'text/plain; charset=utf-8', 404);
    return text(res, txt, 'text/plain; charset=utf-8', 200, 'public, max-age=600');
  }

  if (pathname === '/theme.css') {
    
    
    
    const dfltLayout = onCompany ? CO_THEME().layout() : CSS.blogLayout();
    const wantL = url.searchParams.get('l');
    const layout = wantL ? CSS.layoutDir(wantL) : dfltLayout;
    
    const css = CSS.themeCssMin(layout);
    if (!css) return text(res, '/* no theme */', 'text/css; charset=utf-8', 404);
    const want = url.searchParams.get('v') || '';
    const hash = CSS.bundleHash(layout);
    const buf = Buffer.from(css, 'utf8');
    res.writeHead(200, {
      'Content-Type': 'text/css; charset=utf-8',
      'Content-Length': buf.length,
      
      'Cache-Control': want && want === hash
        ? 'public, max-age=31536000, immutable'
        : 'public, max-age=60',
      'X-Content-Type-Options': 'nosniff',
    });
    return res.end(buf);
  }

  if (pathname.startsWith('/theme/')) {
    const rel = pathname.replace(/^\/theme\//, '');
    const file = path.join(THEME_DIR, rel);
    if (!file.startsWith(THEME_DIR + path.sep)) return text(res, 'forbidden', null, 403);
    if (sendFile(res, file, url.searchParams.has('v') ? 31536000 : 0)) return;
    return text(res, 'not found', null, 404);
  }

  if (pathname.startsWith('/uploads/')) {
    const rel = pathname.replace(/^\/uploads\//, '');
    const file = path.join(UPLOAD_DIR, rel);
    if (!file.startsWith(UPLOAD_DIR + path.sep)) return text(res, 'forbidden', null, 403);
    if (sendFile(res, file, 2592000, null, { upload: true })) return;   
    return text(res, 'not found', null, 404);
  }

  
  if (pathname.startsWith('/prod/')) {
    const m2 = /^\/prod\/([a-z0-9-]{2,60})\/([A-Za-z0-9_-]{1,40}\.(?:webp|jpe?g|png))$/.exec(pathname);
    if (!m2) return text(res, 'forbidden', null, 403);
    const file = path.join(__dirname, 'public', 'prod', m2[1], m2[2]);
    if (sendFile(res, file, 2592000)) return;
    return text(res, 'not found', null, 404);
  }


  
  if (pathname.startsWith('/avatars/')) {
    const m3 = /^\/avatars\/([a-z0-9_-]{2,40}\.svg)$/.exec(pathname);
    if (!m3) return text(res, 'forbidden', null, 403);
    const file = path.join(__dirname, 'public', 'avatars', m3[1]);
    if (sendFile(res, file, 604800)) return;
    return text(res, 'not found', null, 404);
  }

  
  if (/^\/(cart|checkout|order)(\/|$)/.test(pathname)) {
    try {
      const SHOP = require('./lib/shop');
      const SV = require('./lib/shop-views');

      
      let shopOn = false;
      try {
        const INST = require('./lib/installed');
        const ADB = require('./lib/admin-db');
        shopOn = (INST.resolve().installed || []).includes('corp')
          && String(ADB.getOption('shop.on') || '0') === '1';
      } catch (e) { shopOn = false; }

      if (!shopOn) {
        
        return text(res, 'not found', null, 404);
      }

      const jar = (req.headers.cookie || '');
      const m = new RegExp('(?:^|;\\s*)' + SV.COOKIE + '=([^;]+)').exec(jar);
      const items = SV.parse(m ? decodeURIComponent(m[1]) : '');

      if (pathname === '/cart' && req.method === 'GET') {
        
        return html(res, SV.cartPage({ lang: 'zh' }, items), 200);
      }
      if (pathname === '/cart/set' && req.method === 'POST') {
        const f = await readForm(req);
        const cid = Number(f.cid) || 0;
        const qty = Math.max(0, Math.min(999, Number(f.qty) || 0));
        let next = items.filter(x => x.content_id !== cid);
        if (qty > 0) next.push({ content_id: cid, qty });
        if (!next.length) next = [];
        SV.setCookie(res, next);
        return redirect(res, '/cart', 303);
      }
      if (pathname === '/cart/del' && req.method === 'POST') {
        const f = await readForm(req);
        const cid = Number(f.cid) || 0;
        SV.setCookie(res, items.filter(x => x.content_id !== cid));
        return redirect(res, '/cart', 303);
      }
      if (pathname === '/cart/add' && req.method === 'POST') {
        const f = await readForm(req);
        const cid = Number(f.cid) || 0;
        const qty = Math.max(1, Math.min(999, Number(f.qty) || 1));
        if (!cid) return redirect(res, '/cart', 303);
        const next = items.slice();
        const ex = next.find(x => x.content_id === cid);
        if (ex) ex.qty = Math.min(999, ex.qty + qty);
        else next.push({ content_id: cid, qty });
        SV.setCookie(res, next);
        return redirect(res, String(f.back || '/cart'), 303);
      }
      if (pathname === '/checkout' && req.method === 'GET') {
        if (!items.length) return redirect(res, '/cart', 303);
        
        const cm = new RegExp('(?:^|;\\s*)lvcoupon=([^;]*)').exec(jar);
        const code = cm ? decodeURIComponent(cm[1]) : '';
        const rows0 = SV.loadItems(items);
        const goods0 = rows0.reduce((a, x) => a + x.subtotal, 0);
        let co = { ok: false, discount: 0, err: '' };
        if (code) {
          try { co = require('./lib/shop-coupon').checkCoupon(code, goods0, { user_id: 0, contentIds: rows0.map(x => x.content_id) }); }
          catch (e) { co = { ok: false, discount: 0, err: '' }; }
        }
        return html(res, SV.checkoutPage({ lang: 'zh' }, items, '', {
          coupon_code: code, discount: co.ok ? co.discount : 0, coupon_msg: co.err || '',
        }), 200);
      }
      if (pathname === '/checkout/coupon' && req.method === 'POST') {
        const f = await readForm(req);
        const code = String(f.code || '').trim().toUpperCase();
        res.setHeader('Set-Cookie', 'lvcoupon=' + encodeURIComponent(code)
          + '; Path=/; Max-Age=1800; SameSite=Lax');
        return redirect(res, '/checkout', 303);
      }
      if (pathname === '/checkout/do' && req.method === 'POST') {
        if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
        const f = await readForm(req);
        const rows = SV.loadItems(items);
        if (!rows.length) return redirect(res, '/cart', 303);

        
        const goods = rows.reduce((a, x) => a + x.subtotal, 0);
        const freeOver = Number(require('./lib/admin-db').getOption('shop.free_ship_over') || 19900);
        const ship = goods >= freeOver ? 0 : Number(require('./lib/admin-db').getOption('shop.ship_fee') || 0);
        
        let co = { ok: false, discount: 0 };
        const codeIn = String(f.coupon_code || '').trim();
        if (codeIn) {
          try {
            co = require('./lib/shop-coupon').checkCoupon(codeIn, goods, {
              user_id: 0, contentIds: rows.map(x => x.content_id),
            });
          } catch (e) { co = { ok: false, discount: 0 }; }
        }
        const discount = co.ok ? co.discount : 0;

        const r = SHOP.createOrder({
          items: rows.map(x => ({
            content_id: x.content_id, qty: x.qty, price: x.price,
            title: x.title, sku: x.sku, kind: 'goods',
          })),
          amount_ship: ship,
          amount_discount: discount,
          coupon_code: co.ok ? String(codeIn).toUpperCase() : '',
          ship: { name: f.name, tel: f.tel, province: f.province, city: f.city, district: f.district, addr: f.addr },
          remark: f.remark,
          user_id: 0,   
          ip: clientIp(req), ua: req.headers['user-agent'],
        });
        if (!r.ok) {
          const msg = r.err === '库存不足'
            ? '有商品库存不够了，请回购物车调整数量。'
            : (r.err || '下单失败，请重试');
          return html(res, SV.checkoutPage({ lang: 'zh' }, items, msg), 400);
        }
        
        if (co.ok && co.coupon) {
          try { require('./lib/shop-coupon').useCoupon(co.coupon.id, r.order_id, 0, discount); }
          catch (e) { console.error('[shop] 记券失败：' + (e && e.message)); }
        }
        SV.setCookie(res, []);                    
        res.setHeader('Set-Cookie', [
          SV.COOKIE + '=; Path=/; Max-Age=0; SameSite=Lax',
          'lvcoupon=; Path=/; Max-Age=0; SameSite=Lax',
        ]);
        return redirect(res, '/order/' + r.order_no, 303);
      }
      if (/^\/order\/[0-9]{8}-[0-9]{6}$/.test(pathname)) {
        const no = pathname.slice(7);
        const o = SHOP.byNo(no);
        if (!o) return text(res, '找不到这个订单', 404, 404);
        let payHtml = '';
        if (o.status === 'pending') {
          try { payHtml = require('./lib/pay').renderPicker(o, { lang: 'zh' }); } catch (e) { payHtml = ''; }
        }
        return html(res, SV.orderPage(o, payHtml), 200);
      }
      return redirect(res, '/cart', 303);
    } catch (e) {
      console.error('[shop] 路由失败', pathname, e && e.stack || e);
      return text(res, '商店暂时不可用', 500, 500);
    }
  }

  
  if (pathname === '/pay/create' && req.method === 'POST') {
    if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
    try {
      const PAY = require('./lib/pay');
      const SHOP = require('./lib/shop');
      const SV = require('./lib/shop-views');
      const f = await readForm(req);
      const o = SHOP.byNo(String(f.order_no || '').trim());
      if (!o) return text(res, '找不到订单', 404, 404);
      if (o.status !== 'pending') return redirect(res, '/order/' + o.order_no, 303);

      const r = await PAY.create(o, String(f.channel || ''), {});
      if (!r.ok) {
        return html(res, SV.orderPage(o,
          `<div class="card"><h2>这个支付方式现在用不了</h2>
           <p class="muted">${SV.esc(r.err || '原因不明')}</p>
           <p><a class="btn ghost" href="/order/${SV.esc(o.order_no)}">换个方式</a></p></div>`), 400);
      }
      
      if (r.form_html) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(SV.page(r.form_html, '正在跳转支付…'));
      }
      return redirect(res, '/order/' + o.order_no, 303);
    } catch (e) {
      console.error('[pay] create 失败', e && e.stack || e);
      return text(res, '支付暂时不可用', 500, 500);
    }
  }

  if (/^\/pay\/notify\/[a-z-]+$/.test(pathname)) {
    const channel = pathname.slice('/pay/notify/'.length);
    try {
      const PAY = require('./lib/pay');
      
      const raw = await new Promise(resolve => {
        let b = '';
        let over = false;
        req.on('data', c => { b += c; if (b.length > 200000) { over = true; req.destroy(); } });
        req.on('end', () => resolve(over ? '' : b));
        req.on('error', () => resolve(''));
      });
      const r = await PAY.notify(channel, req.headers, raw);
      const rep = (r && r.reply) || { status: 200 };
      const type = rep.type || 'text/plain; charset=utf-8';
      res.writeHead(rep.status || 200, { 'content-type': type, 'cache-control': 'no-store' });
      return res.end(String(rep.body == null ? '' : rep.body));
    } catch (e) {
      console.error('[pay] notify 异常', channel, e && e.stack || e);
      return text(res, 'error', 500, 500);
    }
  }

  
  if (pathname === '/admin/corp/orders/export') {
    const me0 = await session(req);
    if (!me0 || me0.role !== 'admin') return text(res, 'forbidden', null, 403);
    try {
      const csv = require('./lib/shop-coupon').exportCsv({
        from: url.searchParams.get('from') || '',
        to: url.searchParams.get('to') || '',
        status: url.searchParams.get('status') || 'all',
      });
      const stamp = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
      res.writeHead(200, {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="orders-' + stamp + '.csv"',
        'cache-control': 'no-store',
      });
      return res.end(csv);
    } catch (e) {
      console.error('[shop] 导出失败', e && e.stack || e);
      return text(res, '导出失败', 500, 500);
    }
  }

  if (pathname === '/health' || pathname === '/healthz') {
    return json(res, 200, {
      ok: true, service: 'blogsrv', build: BUILD,
      langs: D.languages().length, ...D.siteCounts(),
    });
  }

  
  if (pathname === '/api/domains/check' && (req.method === 'POST' || req.method === 'GET')) {
    const SUB = require('./lib/subdomain');
    const BH = require('./lib/blog-host');
    const isJson = /json/i.test(String(req.headers['content-type'] || ''));
    const q = new URLSearchParams(String(url.search || '').replace(/^\?/, ''));
    let body = {};
    if (req.method === 'POST') {
      if (isJson) {
        try {
          const raw = await readRaw(req, 4096);
          body = JSON.parse(raw.toString('utf8') || '{}');
        } catch (e) { body = {}; }
      } else {
        body = await readForm(req, 4096);
      }
    }
    const sub = String((body.sub != null ? body.sub : q.get('sub')) || '').slice(0, 64);
    
    const me = await session(req).catch(() => null);
    const uid = me && me.id ? Number(me.id) : 0;
    const r = SUB.check(sub, {
      RESERVED: BH.RESERVED,
      blogBySub: BH.blogBySub,
      userId: uid,
      blogsOfUser: (id) => {
        try {
          const d = require('./lib/admin-db').open();
          
          return d.prepare("SELECT * FROM blogs WHERE user_id=? AND status='open' ORDER BY id").all(id);
        } catch (e) { return []; }
      },
      kind: String(url.searchParams.get('preset') || 'blog') === 'corp' ? 'corp' : 'blog',
    });
    return json(res, 200, {
      ok: !!r.ok, code: r.code, msg: r.msg || '',
      sub: r.sub || String(sub).trim().toLowerCase(),
      ...(r.alts ? { alts: r.alts } : {}),
      ...(r.mine ? { mine: r.mine } : {}),
    });
  }

  if (await CHANNELAPI.mount(req, res, pathname, {
    channel: 'blog',
    label: '博客',
    
    palette: false,
    dataDir: require('path').dirname(String(process.env.CONTENT_DB || require('path').join(__dirname, 'data', 'content.db'))),
    db: () => require('./lib/admin-db').open(),
    summary: () => {
      const c = require('./lib/admin-db');
      const posts = c.counts('post');
      const pages = c.counts('page');
      const sc = D.siteCounts();
      const cm = c.commentCounts();
      let media = 0;
      try { media = c.listMedia(100000).length; } catch (e) { media = 0; }
      return {
        posts: posts.all, published: posts.publish, drafts: posts.draft,
        pages: pages.all,
        comments: cm.all, commentsPending: cm.pending,
        views: Number(sc.views || 0),
        langs: D.languages().length,
        media,
      };
    },
  })) return;

  
  if (pathname === '/robots.txt') {
    
    return text(res, robotsTxt(onCompany ? ORG : ''), 'text/plain; charset=utf-8', 200, 'no-cache');
  }

  
  if (pathname === '/site.webmanifest') {
    return text(res, webmanifest(), 'application/manifest+json; charset=utf-8', 200, 60);
  }

  
  if (/^\/(favicon(-\d+)?\.(ico|svg|png)|icon-[\w-]+\.(svg|png)|apple-touch-icon\.png|blog\.js|admin\.(css|js)|tokens\.css|shell\.css|blocks\.css|editor\.js|logo-lockup\.png|lockup-[\w-]+\.svg|mark-[\w-]+\.svg|app-icon-512\.svg)$/.test(pathname)) {
    const f = path.join(__dirname, 'public', pathname.slice(1));
    const shortCache = /^\/(blog\.js|admin\.(css|js)|tokens\.css|shell\.css|blocks\.css|editor\.js)$/.test(pathname);
    const longCache = shortCache ? 60 : 604800;
    if (sendFile(res, f, longCache)) return;
    return text(res, 'not found', null, 404);
  }

  if (pathname === '/favicon.ico') {
    res.writeHead(204); return res.end();
  }

  
  const isKangri = D.opt('site.kind', '') === 'kangri'
    || (D.opt('blog.layout', '') || '') === 'kangri';
  
  if (isKangri && pathname === '/count' && req.method === 'POST') {
    const f = await readForm(req);
    const id = Number(f.content_id || f.cid || 0);
    if (!id) return json(res, 400, { ok: false });
    const db = D.open();
    const row = db.prepare('SELECT views FROM contents WHERE id=?').get(id);
    const sum = db.prepare('SELECT COALESCE(SUM(n),0) AS n FROM views WHERE content_id=?').get(id);
    return json(res, 200, { ok: true, views: Number(row && row.views || 0) + Number(sum && sum.n || 0) });
  }
  
  if (isKangri && (pathname === '/docs' || pathname === '/changelog')) {
    return redirect(res, String(D.opt('site.docs_redirect', '') || '/about-editorial.html'), 301);
  }
  if (isKangri && pathname.startsWith('/static/')) {
    const rel = pathname.slice('/static/'.length);
    const base = path.join(path.dirname(UPLOAD_DIR), 'static');
    const file = path.join(base, rel);
    if (!file.startsWith(base + path.sep)) return text(res, 'forbidden', null, 403);
    if (sendFile(res, file, 31536000)) return;
    return text(res, 'not found', null, 404);
  }
  if (isKangri && pathname.startsWith('/themes/kangri/')) {
    const rel = pathname.slice('/themes/kangri/'.length);
    const base = path.join(THEME_DIR, 'kangri');
    const file = path.join(base, rel);
    if (!file.startsWith(base + path.sep)) return text(res, 'forbidden', null, 403);
    if (sendFile(res, file, 31536000)) return;
    return text(res, 'not found', null, 404);
  }

  
  if (!D.i18nOn()) {
    const seg0 = pathname.split('/').filter(Boolean)[0];
    
    if (seg0 && Object.prototype.hasOwnProperty.call(I18N_NAMES, seg0)) {
      const restArr = pathname.split('/').filter(Boolean).slice(1);
      const rest = '/' + restArr.join('/');
      const qs = url.search && url.search !== '?' ? url.search : '';
      res.writeHead(302, { location: rest + qs, 'cache-control': 'no-store' });
      return res.end();
    }
  }

  const langs = D.languages();
  let route = R.resolve(pathname, url.searchParams, langs);
  
  let specialRoute = null, specialMod = null;
  if (isKangri && KF) {
    specialRoute = KF.resolve(pathname, url.searchParams);
    if (specialRoute) specialMod = KF;
  }
  if (!specialRoute && isKangri && KP) {
    specialRoute = KP.resolve(pathname, url.searchParams);
    if (specialRoute) specialMod = KP;
  }

  
  if (!specialRoute) {
    try {
      const CR = require('./lib/corp-route');
      const cr = CR.match(pathname, { company: onCompany });
      if (cr) specialRoute = cr;
    } catch (e) {
      if (process.env.CORP_DEBUG) console.error('[corp] match', e && e.message);
    }
  }
  if (specialRoute) route = { ...specialRoute, lang: 'zh', special: true };
  const lang = detectLang(route, url, req);
  route.lang = lang;

  
  
  const BLOG_KINDS = new Set(['single', 'post', 'page', 'meta_list', 'tags_index', 'cats_index',
    'archives_overview', 'archives_list', 'search', 'pages_list', 'links', 'sitemap_page']);
  
  const BLOG_ENTRY = /^\/(admin|admin-api|login|register|logout|forgot|user|comment|comment-vote|sso)(\/|$)/;
  
  const corpTenant = (() => {
    try { const b = BH.current && BH.current(); return !!(b && String(b.kind || '') === 'corp'); }
    catch (e) { return false; }
  })();
  const staysLocal = corpTenant && /^\/(admin|admin-api)(\/|$)/.test(pathname);
  let goBlog = BLOG_KINDS.has(String(route.kind || '')) || (BLOG_ENTRY.test(pathname) && !staysLocal);
  
  if (corpTenant) goBlog = false;
  
  if (goBlog && String(route.kind) === 'single') {
    try { if (!D.findBySlug(route.slug, lang)) goBlog = false; } catch (e) { goBlog = false; }
  }
  
  const sameHost = (a, b) => {
    const h = u => { try { return new URL(u).host.toLowerCase(); } catch (e) { return String(u).toLowerCase(); } };
    return h(a) === h(b);
  };
  const reqOrigin = (req.headers['x-forwarded-proto'] || 'http') + '://' + String(req.headers.host || '');
  if (onCompany && goBlog && !sameHost(reqOrigin, ORIGIN) && !CO.keepPath(pathname)) {
    return redirect(res, ORIGIN + pathname + (url.search || ''), 301);
  }

  if (route.kind === 'feed') {
    
    if (onCompany && !corpTenant) return redirect(res, ORIGIN + pathname, 301);
    return text(res, feed.rss(lang, ORG), 'application/rss+xml; charset=utf-8', 200, 'public, max-age=600');
  }
  if (route.kind === 'sitemap') {
    
    if (onCompany) {
      return text(res, feed.sitemapCorp(ORG), 'application/xml; charset=utf-8', 200, 'public, max-age=600');
    }
    return text(res, feed.sitemap(ORG), 'application/xml; charset=utf-8', 200, 'public, max-age=600');
  }
  if (route.kind === 'health') {
    return json(res, 200, { ok: true, service: 'blogsrv', build: BUILD, langs: langs.length });
  }

  
  if (pathname === '/sso/start') {
    const to = String(url.searchParams.get('to') || '');
    const SSO_ORIGINS = String(process.env.SSO_ORIGINS || 'https://xuecha.org,https://test.xuecha.org')
      .split(',').map(x => x.trim().replace(/\/+$/, '')).filter(Boolean);
    
    const hit = SSO_ORIGINS.find(o => to.startsWith(o + '/sso-cb'));
    if (!hit) return text(res, 'bad to', null, 400);

    const addQ = (u, kv) => u + (u.includes('?') ? '&' : '?') + kv;
    const me = await session(req);
    if (!me) {
      
      return redirect(res, addQ(to, 'code=none'), 302);
    }

    let j = null;
    try {
      j = await postJson(ACCOUNTD + '/api/sso/issue', { to: hit }, { cookie: req.headers.cookie || '' });
    } catch (e) { j = null; }
    if (!j || !j.ok || !j.code) {
      return redirect(res, addQ(to, 'code=none&err=' + encodeURIComponent((j && j.err) || '签票失败')), 302);
    }
    return redirect(res, addQ(to, 'code=' + encodeURIComponent(j.code)), 302);
  }

  
  if (pathname === '/sso' || pathname === '/sso-cb') {
    const localPath = (v) => {
      const t = String(v || '/').trim();
      
      return (/^\/(?!\/)/.test(t) && !t.includes('\\')) ? t.slice(0, 500) : '/';
    };
    const to = localPath(url.searchParams.get('to'));
    /* Location 头只接受 ASCII：中文路径（/tag/怎么泡茶）直接写会让 Node 抛
       ERR_INVALID_CHAR → 500（日志里那串 Invalid character in header content）。
       asciiLoc 只编码非 ASCII / 空格，原本的 %XX 不动。 */
    const toLoc = asciiLoc(to);
    
    const SSO_HUB = String(process.env.SSO_HUB || '').replace(/\/+$/, '');
    const setProbe = 'sso_probe=1; Path=/; Max-Age=86400; SameSite=Lax';

    if (pathname === '/sso') {
      
      if (!SSO_HUB) return redirect(res, '/login?back=' + encodeURIComponent(to), 302);
      const me0 = await session(req);
      if (me0) { const h = { Location: toLoc, 'Cache-Control': 'no-store' }; res.writeHead(302, h); return res.end(); }
      const cb = ORIGIN + '/sso-cb?to=' + encodeURIComponent(to);
      const h = {
        Location: SSO_HUB + '/sso/start?to=' + encodeURIComponent(cb),
        'Cache-Control': 'no-store',
      };
      res.writeHead(302, h); return res.end();
    }

    
    const code = String(url.searchParams.get('code') || '');
    if (!code || code === 'none') {
      res.writeHead(302, { Location: toLoc, 'Cache-Control': 'no-store', 'Set-Cookie': setProbe });
      return res.end();
    }
    const KEY = String(process.env.CHANNEL_ADMIN_KEY || '');
    let j = null;
    try {
      j = await postJson(ACCOUNTD + '/api/sso/redeem', { code, origin: ORIGIN },
        { 'x-channel-key': KEY });
    } catch (e) { j = null; }

    if (j && j.ok && j.token) {
      const ua = String(req.headers['user-agent'] || '').slice(0, 300);
      try { UD.remember({ ...j.user, userAgent: ua }); } catch (e) {  }
      const dom = cookieDomain();
      const ck = [
        `lvsess=${j.token}; Path=/; Max-Age=${30 * 86400}; HttpOnly; SameSite=Lax; Secure`
          + (dom ? '; Domain=' + dom : ''),
        setProbe,
      ];
      res.writeHead(302, { Location: toLoc, 'Cache-Control': 'no-store', 'Set-Cookie': ck });
      return res.end();
    }
    
    res.writeHead(302, {
      Location: toLoc + (to.includes('?') ? '&' : '?') + 'sso=fail',
      'Cache-Control': 'no-store', 'Set-Cookie': setProbe,
    });
    return res.end();
  }

  if (route.kind === 'logout' && AUTH_LOCAL) {
    try { LA.logout(LA.db(), req.headers.cookie || ''); } catch (e) {  }
    const backOut = safeBack(url.searchParams.get('back'), '/');
    res.writeHead(302, { Location: asciiLoc(backOut), 'Cache-Control': 'no-store',
      'Set-Cookie': LA.cookieHeader('', cookieDomain()) });
    return res.end();
  }
  if (route.kind === 'logout') {
    const r = await AUTH.forward('logout', {}, ACCOUNTD, req.headers.cookie || '');
    const backOut = safeBack(url.searchParams.get('back'), '/');
    const heads = { Location: asciiLoc(backOut), 'Cache-Control': 'no-store' };
    
    const dom = cookieDomain();
    heads['Set-Cookie'] = [
      ...((r && r.setCookie) || []),
      'lvsess=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
      `lvsess=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${dom ? '; Domain=' + dom : ''}`,
      'lvsess=; Path=/account-api; Max-Age=0; HttpOnly; SameSite=Lax',
    ];
    res.writeHead(302, heads);
    res.end();
    return;
  }

  if (route.kind === 'login' || route.kind === 'register') {
    const back = safeBack(url.searchParams.get('back'), '/');
    
    if (req.method === 'GET' || req.method === 'HEAD') {
      const done = await session(req);
      if (done) {
        const sub0 = String(url.searchParams.get('sub') || '').trim().slice(0, 20);
        const to = (route.kind === 'register' && BH.baseDomain())
          ? '/domains' + (sub0 ? '?sub=' + encodeURIComponent(sub0) : '')
          : back;
        return redirect(res, to, 302);
      }
    }
    if (req.method === 'POST') {
      return handleLoginPost(req, res, url, back, route.kind);
    }
    
    const sub = String(url.searchParams.get('sub') || '').trim().slice(0, 20);
    return html(res, AUTH.page({ kind: route.kind, back, build: BUILD, origin: ORIGIN, lang, sub }), 200);
  }
  if (route.kind === 'user') {
    return handleUserCenter(req, res, url, route, lang);
  }
  
  if (route.kind === 'pricing') {
    const me0 = await session(req).catch(() => null);
    const v = require('./lib/order-page').pricingPage({
      me: me0, base: String(BH.baseDomain() || ''),
    });
    return renderView(res, v, {
      me: me0, url, lang, canonical: ORIGIN + '/pricing', index: true,
    });
  }

  if (route.kind === 'upgrade') {
    const me0 = await session(req).catch(() => null);
    const wantKind = route.kindArg === 'corp' ? 'corp' : 'blog';
    if (!me0) {
      
      const sid0 = Number(route.site) || 0;
      return redirect(res, '/login?back=' + encodeURIComponent(
        '/upgrade?kind=' + wantKind + (sid0 ? '&site=' + sid0 : '')));
    }
    const BIL = require('./lib/billing');
    const mine = blogsOfUser(me0.id);
    
    let row = null;
    const sid = Number(route.site) || 0;
    if (sid) row = mine.find(b => Number(b.id) === sid) || null;
    if (!row) row = mine.find(b => (String(b.kind || '') === 'corp' ? 'corp' : 'blog') === wantKind) || null;
    
    if (!row) {
      return redirect(res, '/domains?preset=' + encodeURIComponent(wantKind)
        + '&warn=' + encodeURIComponent('先免费开一个' + (wantKind === 'corp' ? '企业站' : '茶博客') + '，开好之后再升级到自有域名'));
    }
    const c = BIL.create({ blog_id: Number(row.id), user_id: Number(me0.id) });
    if (!c.ok) {
      return redirect(res, '/domains?warn=' + encodeURIComponent(c.err || '下单没成功'));
    }
    return redirect(res, '/upgrade/' + encodeURIComponent(c.order.order_no), 303);
  }

  if (route.kind === 'order') {
    const me0 = await session(req).catch(() => null);
    if (!me0) {
      return redirect(res, '/login?back=' + encodeURIComponent('/upgrade/' + route.no));
    }
    const BIL = require('./lib/billing');
    const o = BIL.byNo(route.no);
    if (!o) return text(res, 'not found', null, 404);
    
    const isOwner = Number(o.user_id) === Number(me0.id);
    if (!isOwner && String(me0.role || '') !== 'admin') {
      return text(res, 'forbidden', null, 403);
    }
    const v = require('./lib/order-page').orderPage({
      order: o, base: String(BH.baseDomain() || ''), me: me0,
      warn: String(url.searchParams.get('warn') || ''),
      ok: String(url.searchParams.get('ok') || ''),
    });
    return renderView(res, v, { me: me0, url, lang, canonical: ORIGIN + '/upgrade/' + route.no });
  }

  
  if (route.kind === 'member' && req.method === 'POST') {
    if (route.act !== 'order') return text(res, 'not found', null, 404);
    
    let paidPost = 0;
    try { paidPost = PW.paidCount(Number((BH.current() || {}).id) || 1); } catch (e) { paidPost = 0; }
    if (paidPost <= 0) return text(res, 'not found', null, 404);

    const meM = await session(req).catch(() => null);
    if (!meM) return redirect(res, '/login?back=' + encodeURIComponent('/member'));
    const blogM = BH.current() || { id: 1 };
    const rM = require('./lib/billing').create({
      blog_id: Number(blogM.id) || 1, user_id: Number(meM.id), kind: 'member',
    });
    if (!rM.ok) {
      return redirect(res, '/member?warn=' + encodeURIComponent(rM.err || '下单没成功'), 303);
    }
    return redirect(res, '/upgrade/' + encodeURIComponent(rM.order.order_no), 303);
  }

  if (route.kind === 'order_proof') {
    if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
    const me0 = await session(req).catch(() => null);
    if (!me0) return redirect(res, '/login?back=' + encodeURIComponent('/upgrade/' + route.no));
    const BIL = require('./lib/billing');
    const o = BIL.byNo(route.no);
    if (!o) return text(res, 'not found', null, 404);
    if (Number(o.user_id) !== Number(me0.id) && String(me0.role || '') !== 'admin') {
      return text(res, 'forbidden', null, 403);
    }
    const backTo = '/upgrade/' + encodeURIComponent(route.no);

    
    let f = {};
    let file = null;
    try {
      const raw = await readRaw(req, 12 * 1024 * 1024);
      const MP = require('./lib/multipart');
      const parsed = MP.parse(raw, req.headers['content-type']);
      f = parsed.fields || {};
      file = (parsed.files || []).find(x => x.field === 'proof') || null;
    } catch (e) {
      console.error('[order/proof] 收图失败：' + (e && e.message));
      return redirect(res, backTo + '?warn=' + encodeURIComponent(
        e && /too large/i.test(e.message) ? '图片太大（上限 12MB），压一下再传' : '传图没成功，再试一次'), 303);
    }
    if (!file || !file.data || !file.data.length) {
      return redirect(res, backTo + '?warn=' + encodeURIComponent('没收到图片，重新选一张'), 303);
    }
    const ext = (String(file.filename || '').split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const sniff = require('./lib/admin-api').sniffImage(file.data);
    if (!sniff) {
      return redirect(res, backTo + '?warn=' + encodeURIComponent('这不是一张图片，换一张截图'), 303);
    }
    
    let buf = file.data;
    let outExt = sniff || ext || 'png';
    try {
      const w = await require('./lib/webp').toWebp(file.data, sniff || ext || 'png');
      buf = w.buf; outExt = w.ext || outExt;
      if (!w.converted && w.why && w.why !== 'already-webp') {
        console.error('[order/proof] 转 webp 未成功（按原格式存）：' + w.why);
        require('./lib/webp').noteIfFailed(w.why);
      }
    } catch (e) {
      console.error('[order/proof] webp 异常（按原格式存）：' + (e && e.message));
    }
    let saved;
    try {
      saved = require('./lib/admin-api').saveImage(buf, outExt, '付款凭证');
    } catch (e) {
      console.error('[order/proof] 落盘失败：' + (e && e.message));
      return redirect(res, backTo + '?warn=' + encodeURIComponent('存图没成功，再试一次'), 303);
    }
    const r = BIL.markProof(Number(o.id), saved.url, f.payer || '', f.note || '');
    if (!r.ok) {
      return redirect(res, backTo + '?warn=' + encodeURIComponent(r.err || '没记上'), 303);
    }
    
    try {
      const site = BH.blogById(Number(o.blog_id));
      require('./lib/push').orderReview(r.order, site, String(BH.baseDomain() || ''));
    } catch (e) {
      console.error('[order/proof] 推送失败（订单已入队）：' + (e && e.message));
    }
    console.log('[order/proof] ' + o.order_no + ' 已传凭证 → 待审');
    return redirect(res, backTo + '?ok=' + encodeURIComponent('收到截图了，我在审 —— 通过后会给你发通知'), 303);
  }

  
  if (route.kind === 'segment') {
    const me0 = await session(req).catch(() => null);
    
    let gateOk = true;
    try {
      const cur = BH.current();
      if (cur && String(cur.subdomain || '')) {
        gateOk = String(require('./lib/db').opt('corp.channel_home', '0') || '0') === '1';
      }
    } catch (e) { gateOk = true; }
    if (!gateOk) return text(res, 'not found', null, 404);
    let v = null;
    try {
      v = require('./lib/segment-page').page({
        slug: route.slug, me: me0, base: String(BH.baseDomain() || ''),
      });
    } catch (e) {
      console.error('[segment] ' + route.slug + ' 渲染失败：' + (e && e.message));
      v = null;
    }
    if (!v) return text(res, 'not found', null, 404);
    return renderView(res, v, {
      me: me0, url, lang, canonical: ORIGIN + '/' + route.slug, index: true,
    });
  }

  
  if (route.kind === 'domains') {
    return handleDomains(req, res, url, route, lang);
  }

  
  if (route.kind === 'subscribe' || route.kind === 'unsubscribe') {
    return handleSubscribe(req, res, url, route, lang);
  }

  if (route.kind === 'comment') {
    if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
    return handleCommentPost(req, res);
  }

  if (route.kind === 'comment_vote') {
    if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
    return handleVotePost(req, res);
  }

  
  
  
  if (route.kind === 'corp_booking' && req.method === 'POST') {
    let body = {};
    try {
      body = await readForm(req, 16 * 1024);
    } catch (e) {
      return redirect(res, '/booking?err=' + encodeURIComponent('提交太慢或太大，再试一次'), 303);
    }
    const r = require('./lib/store-views').submit(body);
    return redirect(res, (r && r.redirect) || '/booking', 303);
  }

  if (route.kind === 'corp_inquiry') {
    if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
    try {
      const CR = require('./lib/corp-route');
      const ctype = String(req.headers['content-type'] || '').toLowerCase();
      let body = {};
      let files = [];
      if (ctype.includes('multipart/form-data')) {
        
        const raw = await readRaw(req, 24 * 1024 * 1024);
        const MP = require('./lib/multipart');
        const r = MP.parse(raw, req.headers['content-type']);
        body = r.fields || {};
        files = r.files || [];
      } else {
        
        body = await readForm(req, 32768);
      }
      const r = CR.handleSubmit(req, res, url, body, files);
      if (r && r.redirect) return redirect(res, r.redirect, 303);
      return text(res, '提交失败', null, 400);
    } catch (e) {
      console.error('[blogsrv] corp inquiry', e && e.message);
      
      if (/too large|超过/.test(String(e && e.message))) {
        return text(res, '附件太大，单个请控制在 5MB 以内', null, 413);
      }
      return text(res, '提交失败', null, 500);
    }
  }

  if (pathname === '/install') {
    const INSTALL = require('./lib/install');

    if (req.method === 'POST') {
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const f = await readForm(req, 32 * 1024);
      const step = Number(f.step) || 1;
      const go = String(f.go || 'next');
      const A = require('./lib/admin-db');
      const INST = require('./lib/installed');

      if (go === 'back') {
        return html(res, INSTALL.page({
          step: Math.max(step - 1, 1),
          form: {
            siteName: f.siteName, subtitle: f.subtitle,
            modules: [].concat(f.modules || []),
            username: f.username, email: f.email,
          },
        }));
      }

      if (step === 1) {
        const name = String(f.siteName || '').trim().slice(0, 40);
        if (!name) {
          return html(res, INSTALL.page({
            step: 1, err: '站点名不能为空 —— 它会显示在每一页的标题里。',
            form: { siteName: f.siteName, subtitle: f.subtitle },
          }), 400);
        }
        return html(res, INSTALL.page({
          step: 2,
          form: { siteName: name, subtitle: String(f.subtitle || '').slice(0, 80) },
        }));
      }

      if (step === 2) {
        const mods = installModules(f, INST);
        if (!mods.length) {
          return html(res, INSTALL.page({
            step: 2, err: '至少选一种形态 —— 只装「核心」的后台没有内容可管。',
            form: { siteName: f.siteName, subtitle: f.subtitle, modules: [] },
          }), 400);
        }
        return html(res, INSTALL.page({
          step: 3,
          form: { siteName: f.siteName, subtitle: f.subtitle, modules: mods },
        }));
      }

      
      const rawPw = String(f.pw || '');
      if (rawPw) {
        const uname = String(f.username || '').trim();
        const bad = rawPw.length < 8 ? '密码至少 8 位。'
          : /^(admin|password|12345678|123456789|qwertyui|letmein1|11111111)$/i.test(rawPw) ? '这个密码太常见了，换一个。'
            : (uname && rawPw.toLowerCase() === uname.toLowerCase()) ? '密码不能和账号一样。'
              : '';
        if (bad) {
          return html(res, INSTALL.page({
            step: 3, err: bad,
            form: { siteName: f.siteName, subtitle: f.subtitle, modules: [].concat(f.modules || []), username: f.username, email: f.email },
          }), 400);
        }
      }
      const r = await require('./lib/admin-users').act('', {
        op: 'create',
        username: String(f.username || '').trim(),
        email: String(f.email || '').trim(),
        pw: rawPw,
        role: 'admin',
      });

      if (!r.ok) {
        return html(res, INSTALL.page({
          step: 3, err: r.err || '账号没建成',
          form: { siteName: f.siteName, subtitle: f.subtitle, modules: [].concat(f.modules || []), username: f.username, email: f.email },
        }), 400);
      }

      try {
        A.setOption('site.name', String(f.siteName || '').slice(0, 40));
        A.setOption('site.subtitle', String(f.subtitle || '').slice(0, 80));
        
        const mods = installModules(f, INST);
        A.setOption('admin.modules', mods.join(','));
        INST.bust();
        A.setOption('install.done_at', new Date().toISOString().slice(0, 19));
      } catch (e) {
        console.error('[install] 写设置失败', e && e.message);
      }

      require('./lib/audit').log({
        me: { username: String(f.username || '') }, ip: clientIp(req),
        action: 'install.done', target: String(f.siteName || ''),
        detail: '模块：' + installModules(f, INST).join(','),
      });

      
      return html(res, INSTALL.donePage({
        siteName: String(f.siteName || ''),
        username: String(f.username || ''),
        password: r.password || '',
      }), 200);
    }

    if (!INSTALL.needed()) return redirect(res, '/admin', 303);
    return html(res, INSTALL.page({ step: 1 }));
  }

  if (pathname.startsWith('/admin-api/')) {
    const me = await session(req);
    
    return ADMIN_API.handle({ req, res, url, me, scope: adminScope(me) });
  }
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    
    if (pathname === '/admin/subscribers.csv') {
      if (req.method !== 'GET') return text(res, 'method not allowed', null, 405);
      const meC = await session(req);
      if (!meC) return redirect(res, '/login?back=' + encodeURIComponent('/admin/subscribers'));
      if (meC.role !== 'admin' && meC.role !== 'editor') return html(res, ADMIN.forbidden(meC), 403);
      const SUBc = require('./lib/subscribe');
      const bidC = (() => { try { return Number(require('./lib/blog-host').blogId()) || 1; } catch (e) { return 1; } })();
      const body = SUBc.csv(bidC);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        
        'Content-Disposition': `attachment; filename="subscribers-${new Date().toISOString().slice(0, 10)}.csv"`,
        
        'Cache-Control': 'no-store',
      });
      return res.end(body);
    }
    if (pathname === '/admin/subscribers/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const meS = await session(req);
      if (!meS) return redirect(res, '/login?back=' + encodeURIComponent('/admin/subscribers'));
      if (meS.role !== 'admin' && meS.role !== 'editor') return html(res, ADMIN.forbidden(meS), 403);
      const fS = await readForm(req);
      const rS = await require('./lib/admin-subscribe').handlePost({ me: meS, url }, fS);
      return redirect(res, rS.redirect, 303);
    }

    if (pathname === '/admin/bbs/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      return handleBbsDo(req, res);
    }

    
    if (pathname === '/admin/corp/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const me1 = await session(req);
      if (!me1) return redirect(res, '/login?back=' + encodeURIComponent('/admin/corp'));
      if (me1.role !== 'admin' && me1.role !== 'editor') {
        return html(res, ADMIN.forbidden(me1), 403);
      }
      return handleCorpDo(req, res, me1);
    }

    
    if (pathname === '/admin/corp/plugin/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const meP = await session(req);
      if (!meP) return redirect(res, '/login?back=' + encodeURIComponent('/admin/corp/plugin'));
      if (meP.role !== 'admin' && meP.role !== 'editor') {
        return html(res, ADMIN.forbidden(meP), 403);
      }
      const fp = await readForm(req);
      try {
        const r = require('./lib/admin-plugins').handlePluginPost(null, fp, meP);
        if (r && r.redirect) return redirect(res, r.redirect, 303);
      } catch (e) {
        console.error('[plugins] 后台操作失败', e && e.stack || e);
        return redirect(res, '/admin/corp/plugin?err=' + encodeURIComponent('操作失败：' + (e && e.message)), 303);
      }
      return redirect(res, '/admin/corp/plugin', 303);
    }

    
    if (pathname === '/admin/ai/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const meA = await session(req);
      if (!meA) return redirect(res, '/login?back=' + encodeURIComponent('/admin/ai'));
      if (meA.role !== 'admin' && meA.role !== 'editor') return html(res, ADMIN.forbidden(meA), 403);
      const fp = await readForm(req);
      const r = require('./lib/admin-ai').handlePost(fp, meA);
      try {
        require('./lib/audit').log({
          me: meA, ip: clientIp(req), action: 'ai.review',
          target: 'ai_review#' + (fp.id || ''), detail: String(fp.act || ''),
        });
      } catch (e) {  }
      return redirect(res, r.redirect, 303);
    }

    if (pathname === '/admin/modules/state' || pathname === '/admin/modules/job') {
      const meS = await session(req);
      if (!meS || meS.role !== 'admin') return json(res, 403, { ok: false, err: 'forbidden' });
      const INSX = require('./lib/installer');
      if (pathname === '/admin/modules/state') {
        const s = await INSX.state();
        return json(res, 200, s);
      }
      const jid = String(url.searchParams.get('id') || '').replace(/[^a-f0-9]/g, '');
      const jr = await INSX.job(jid);
      if (!jr.ok) return json(res, 200, { ok: false, err: jr.err });
      return json(res, 200, jr.data);
    }

    if (pathname === '/admin/modules/deploy') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const meD = await session(req);
      if (!meD || meD.role !== 'admin') return json(res, 403, { ok: false, err: 'forbidden' });
      const fd = await readForm(req);
      const MAP = { blog: 'blog', bbs: 'forum', stat: 'stat', corp: 'corp' };
      const chKey = MAP[String(fd.key || '')];
      if (!chKey) return json(res, 400, { ok: false, err: '这个模块没有对应的可安装频道' });
      const INSX = require('./lib/installer');
      const r = await INSX.install(chKey);
      if (!r.ok) return json(res, 502, { ok: false, err: r.err || '安装器没有接受这次安装' });
      try {
        require('./lib/audit').log({
          me: meD, ip: clientIp(req), action: 'module.deploy', target: chKey,
          detail: 'job ' + r.id,
        });
      } catch (e) {  }
      return json(res, 200, { ok: true, id: r.id, mod: String(fd.key || '') });
    }

    if (pathname === '/admin/backup/do' || pathname === '/admin/modules/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const me0 = await session(req);
      if (!me0) return redirect(res, '/login?back=' + encodeURIComponent('/admin'));
      if (me0.role !== 'admin') return html(res, ADMIN.forbidden(me0), 403);

      const f = await readForm(req);
      const AUDIT = require('./lib/audit');
      const INST = require('./lib/installed');

      if (pathname === '/admin/backup/do') {
        const op = String(f.op || '');
        if (op !== 'make') return redirect(res, '/admin/backup?err=' + encodeURIComponent('不认识的操作'));
        try {
          const BA = require('./lib/backup-all');
          const r = await BA.runAll({ keep: 7 });
          const okN = r.items.filter(x => x.ok).length;
          const badN = r.items.filter(x => x.ok === false).length;
          AUDIT.log({
            me: me0, ip: clientIp(req), action: 'backup.all',
            target: r.stamp,
            detail: `成功 ${okN} 个频道${badN ? `，失败 ${badN} 个` : ''}`,
          });
          const q = badN
            ? { err: encodeURIComponent(`备份完成，但有 ${badN} 个频道没备成（见下表）`), made: r.stamp }
            : { made: r.stamp };
          return redirect(res, '/admin/backup?' + new URLSearchParams(q).toString());
        } catch (e) {
          console.error('[backup]', e && e.stack || e);
          return redirect(res, '/admin/backup?err=' + encodeURIComponent('备份失败：' + (e && e.message)));
        }
      }

      const key = String(f.key || '');
      const op = String(f.op || '');

      
      if (op === 'force' || op === 'unforce') {
        if (!/^[a-z][a-z0-9_-]{0,30}$/.test(key)) {
          return redirect(res, '/admin/modules?err=' + encodeURIComponent('操作参数不对'));
        }
        const ADB = require('./lib/admin-db');
        let list = String(ADB.getOption('admin.menu_force') || '').trim()
          .split(',').map(x => x.trim()).filter(Boolean);
        if (op === 'force') { if (!list.includes(key)) list.push(key); }
        else list = list.filter(x => x !== key);
        ADB.setOption('admin.menu_force', list.join(','));
        AUDIT.log({ me: me0, ip: clientIp(req), action: 'menu.' + op, target: key, detail: list.join(',') });
        return redirect(res, '/admin/modules?msg=' + encodeURIComponent(
          op === 'force' ? '已强制显示，左侧菜单里能看到它了' : '已恢复自动隐藏'));
      }

      if (!INST.MODULES[key]) return redirect(res, '/admin/modules?err=' + encodeURIComponent('没有这个模块'));
      if (INST.MODULES[key].always) return redirect(res, '/admin/modules?err=' + encodeURIComponent('核心模块不能卸载'));

      let cur = INST.resolve().installed.filter(k => !INST.MODULES[k].always);
      if (op === 'install') {
        if (cur.includes(key)) return redirect(res, '/admin/modules?msg=' + encodeURIComponent('已经装了'));
        cur.push(key);
      } else if (op === 'remove') {
        if (String(f.confirm) !== 'yes') return redirect(res, '/admin/modules?err=' + encodeURIComponent('卸载要勾选确认'));
        const dependents = cur.filter(k => k !== key && (INST.MODULES[k].requires || []).includes(key));
        if (dependents.length) {
          const names = dependents.map(k => (INST.MODULES[k].name || k)).join('、');
          return redirect(res, '/admin/modules?err=' + encodeURIComponent(`「${names}」还依赖它，先卸掉那个`));
        }
        cur = cur.filter(k => k !== key);
      } else {
        return redirect(res, '/admin/modules?err=' + encodeURIComponent('不认识的操作'));
      }

      require('./lib/admin-db').setOption('admin.modules', cur.join(','));
      INST.bust();
      AUDIT.log({ me: me0, ip: clientIp(req), action: 'module.' + op, target: key, detail: cur.join(',') });
      ADMIN.refreshStatus().catch(() => {});
      return redirect(res, '/admin/modules?msg=' + encodeURIComponent(
        op === 'install' ? `已启用「${INST.MODULES[key].name}」，菜单里已经出现` : `已卸载「${INST.MODULES[key].name}」（数据还在）`));
    }

    if (pathname === '/admin/backup/download') {
      const me0 = await session(req);
      if (!me0 || me0.role !== 'admin') return text(res, 'forbidden', null, 403);
      const BA = require('./lib/backup-all');
      const s = String(url.searchParams.get('s') || '');
      const f = String(url.searchParams.get('f') || '');
      const full = BA.fileIn(s, f);
      if (!full) return text(res, 'not found', null, 404);
      let st;
      try { st = fs.statSync(full); } catch (e) { return text(res, 'not found', null, 404); }
      res.writeHead(200, {
        'content-type': /\.json$/i.test(f) ? 'application/json; charset=utf-8' : 'application/octet-stream',
        'content-length': st.size,
        'content-disposition': `attachment; filename="${require('path').basename(f)}"`,
        'cache-control': 'no-store',
      });
      const rs = fs.createReadStream(full);
      rs.on('error', () => { try { res.destroy(); } catch (e) {  } });
      return rs.pipe(res);
    }

    if (pathname === '/admin/backup/zip') {
      const me0 = await session(req);
      if (!me0 || me0.role !== 'admin') return text(res, 'forbidden', null, 403);
      const BA = require('./lib/backup-all');
      const s = String(url.searchParams.get('s') || '');
      const found = BA.list().find(x => x.stamp === s);
      if (!found) return text(res, 'not found', null, 404);
      let names = [];
      try { names = fs.readdirSync(found.dir).filter(f => /^[a-z0-9._-]{3,80}$/i.test(f)); } catch (e) { names = []; }
      if (!names.length) return text(res, '这个备份是空的', null, 404);

      res.writeHead(200, {
        'content-type': 'application/zip',
        'content-disposition': `attachment; filename="laolv-backup-${s}.zip"`,
        'cache-control': 'no-store',
      });
      return require('./lib/zip-stream').streamZip(
        names.map(f => ({ file: require('path').join(found.dir, f), name: `laolv-backup-${s}/${f}` })),
        res,
      ).catch(e => {
        console.error('[backup-zip]', e && e.message);
        try { res.destroy(); } catch (e2) {  }
      });
    }

    if (pathname === '/admin/users/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const me0 = await session(req);
      if (!me0) return redirect(res, '/login?back=' + encodeURIComponent('/admin/users'));
      if (me0.role !== 'admin') return html(res, ADMIN.forbidden(me0), 403);

      const form = await readForm(req);
      const r = await require('./lib/admin-users').act(req.headers.cookie || '', form);
      require('./lib/audit').log({
        me: me0, ip: clientIp(req),
        action: 'user.' + String(form.op || '?'),
        target: 'id=' + String(form.id || form.username || ''),
        detail: r.ok ? (r.msg || '') : ('失败：' + (r.err || '')),
      });
      return redirect(res, '/admin/users?' + new URLSearchParams(
        r.ok ? { msg: r.msg || '已处理' } : { err: r.err || '操作失败' },
      ).toString());
    }

    const me = await session(req);
    if (!me) return redirect(res, '/login?back=' + encodeURIComponent(pathname + url.search));
    
    if (me.mustChangePw) {
      return html(res, `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>请先修改初始密码</title>
<link rel="stylesheet" href="/tokens.css"><link rel="stylesheet" href="/admin.css">
<meta name="robots" content="noindex,nofollow"></head>
<body class="admin"><main class="inst-wrap">
<div class="inst-brand"><span>还差一步</span></div>
<p class="inst-lead">你现在用的是<b>系统生成的一次性密码</b>。为了站点安全，请先改成你自己的密码，之后就能进后台了。</p>
<div class="anote">「一次性密码」只在装站那一刻显示过一次，很多人会把它存进备忘录一直用 ——
这正是开源站最常见的翻车方式：全世界都知道默认口令长什么样。改一次就好，之后不再问。</div>
<p style="margin:24px 0 0"><a class="abtn" href="/account">去改密码</a>
<a class="abtn abtn-ghost" href="/" style="margin-left:8px">先回首页</a></p>
</main></body></html>`, 428);
    }
    
    const scope = adminScope(me);
    if (!scope || !adminAllowed(scope, pathname)) {
      return html(res, ADMIN.forbidden(me), 403);
    }

    if (pathname === '/admin/import/apply') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const IMP = require('./lib/admin-import');
      const r = await IMP.handleApply(req, res, me);
      return redirect(res, r.redirect);
    }
    if (pathname === '/admin/import' && req.method === 'POST') {
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const IMP = require('./lib/admin-import');
      const r = await IMP.handleUpload(req, res, me, ORIGIN);
      return redirect(res, r.redirect);
    }

    
    if (pathname === '/admin/sites/act') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (scope.role !== 'admin') return text(res, 'forbidden', null, 403);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const f = await readForm(req, 8 * 1024);
      const bid = Number(f.id) || 0;
      const op = String(f.op || '');
      if (!bid || (op !== 'close' && op !== 'open')) {
        return redirect(res, '/admin/blogs?err=' + encodeURIComponent('参数不对'), 303);
      }
      
      let sub = '';
      try {
        const db = require('./lib/admin-db').open();
        const row = db.prepare("SELECT id, subdomain FROM blogs WHERE id=?").get(bid);
        if (!row) return redirect(res, '/admin/blogs?err=' + encodeURIComponent('没有这个站点'), 303);
        sub = String(row.subdomain || '');
        if (Number(row.id) === 1 || !sub) {
          return redirect(res, '/admin/blogs?err=' + encodeURIComponent('主站不能停用'), 303);
        }
        db.prepare('UPDATE blogs SET status=? WHERE id=?').run(op === 'close' ? 'closed' : 'open', bid);
      } catch (e) {
        console.error('[sites/act] ' + (e && e.message));
        return redirect(res, '/admin/blogs?err=' + encodeURIComponent('没改成，再试一次'), 303);
      }
      try { BH.forget(sub); } catch (e) {  }
      require('./lib/audit').log({
        me, ip: clientIp(req), action: 'site.' + op, target: 'id=' + bid + ' ' + sub,
        detail: op === 'close' ? '停用站点' : '恢复站点',
      });
      return redirect(res, '/admin/blogs?msg=' + encodeURIComponent(
        op === 'close' ? ('已停用 ' + sub + '，前台现在打不开') : ('已恢复 ' + sub)), 303);
    }

    
    if (pathname === '/admin/orders' && scope.role !== 'admin') {
      return text(res, 'forbidden', null, 403);
    }
    if (pathname === '/admin/orders/act') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (scope.role !== 'admin') return text(res, 'forbidden', null, 403);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const f = await readForm(req, 8 * 1024);
      const oid = Number(f.id) || 0;
      const op = String(f.op || '');
      const BIL = require('./lib/billing');
      const o = BIL.byId(oid);
      if (!o) return redirect(res, '/admin/orders?err=' + encodeURIComponent('没有这张单'), 303);
      if (op === 'approve') {
        const r = BIL.approve(oid, Number(me.id) || 0, '');
        if (!r.ok) return redirect(res, '/admin/orders?err=' + encodeURIComponent(r.err || '没改成'), 303);
        try {
          const site = BH.blogById(Number(o.blog_id));
          require('./lib/push').orderResult(BIL.byId(oid), site, String(BH.baseDomain() || ''), true, '');
        } catch (e) { console.error('[admin/orders] 通过后通知失败：' + (e && e.message)); }
        require('./lib/audit').log({
          me, ip: clientIp(req), action: 'order.approve',
          target: 'order=' + o.order_no, detail: '开通到 ' + String(r.ends || '').slice(0, 10),
        });
        return redirect(res, '/admin/orders?msg=' + encodeURIComponent(
          '已通过：' + o.subdomain + ' 开通到 ' + String(r.ends || '').slice(0, 10)), 303);
      }
      if (op === 'reject') {
        const note = String(f.note || '').slice(0, 200);
        const r = BIL.reject(oid, Number(me.id) || 0, note);
        if (!r.ok) return redirect(res, '/admin/orders?err=' + encodeURIComponent(r.err || '没改成'), 303);
        try {
          const site = BH.blogById(Number(o.blog_id));
          require('./lib/push').orderResult(BIL.byId(oid), site, String(BH.baseDomain() || ''), false, note);
        } catch (e) { console.error('[admin/orders] 驳回后通知失败：' + (e && e.message)); }
        require('./lib/audit').log({
          me, ip: clientIp(req), action: 'order.reject',
          target: 'order=' + o.order_no, detail: note,
        });
        return redirect(res, '/admin/orders?msg=' + encodeURIComponent('已驳回，用户会收到通知'), 303);
      }
      return redirect(res, '/admin/orders?err=' + encodeURIComponent('不认识的 op'), 303);
    }
    
    if (pathname === '/admin/export' || pathname === '/admin/export/download') {
      if (scope.role !== 'admin' && scope.role !== 'author' && scope.role !== 'editor') {
        return text(res, 'forbidden', null, 403);
      }
      const EX = require('./lib/site-export');
      const bid = Number(BH.blogId()) || 1;
      
      
      if (!bid) return redirect(res, '/admin', 303);
      const srow = BH.current() || {};
      const host = String(srow.subdomain || '') ? 'https://' + srow.subdomain + '.' + String(BH.baseDomain() || '') : ORIGIN;
      const fmt = String(url.searchParams.get('fmt') || '').toLowerCase();
      if (pathname === '/admin/export/download' || fmt === 'json' || fmt === 'csv') {
        const stamp = new Date().toISOString().slice(0, 10);
        const name = String(srow.subdomain || 'site') + '-' + stamp;
        const body = fmt === 'csv' ? EX.csv(bid) : EX.json(bid);
        const type = fmt === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8';
        res.writeHead(200, {
          'content-type': type,
          'content-disposition': 'attachment; filename="' + name + '.' + (fmt === 'csv' ? 'csv' : 'json') + '"',
          'cache-control': 'no-store',
        });
        return res.end(body);
      }
      const v = EX.page({ bid, origin: host });
      return html(res, (require('./lib/layout').page({
        lang, origin: ORIGIN, build: BUILD, theme: paletteFor(me, url), me, loggedIn: true,
        body: v.body, title: v.title, noSide: v.noSide, pageType: v.pageType,
        noindex: true, canonical: ORIGIN + '/admin/export', extraCss: v.css,
      })), 200);
    }

    
    if (pathname === '/admin/shop/do') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (['admin', 'author', 'editor'].indexOf(String(scope.role)) < 0) {
        return text(res, 'forbidden', null, 403);
      }
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const SH = require('./lib/store');
      const f = await readForm(req, 16 * 1024);
      const op = String(f.op || '');
      const num = (k) => Number(f[k]) || 0;
      const back = (ok, msg, where) => redirect(res, (where || '/admin/shop')
        + (ok ? '?msg=' : '?err=') + encodeURIComponent(msg), 303);
      
      const dt = String(f.date || '').trim() || SH.bjToday();

      try {
        switch (op) {
          case 'table_save': {
            const r = SH.tableSave({
              id: num('id'), name: f.name, kind: f.kind, seats: num('seats'),
              price: f.price, min_hours: f.min_hours, zone: f.zone,
              
              min: f.min, sort: num('sort'), enabled: num('enabled'),
            });
            return back(r.ok, r.ok ? '台位已保存' : r.err, '/admin/shop/tables');
          }
          case 'table_del': {
            const r = SH.tableDelete(num('id'));
            return back(r.ok, r.ok ? '删掉了' : r.err, '/admin/shop/tables');
          }
          case 'menu_save': {
            const r = SH.menuSave({
              id: num('id'), name: f.name, cat: f.cat, price: f.price,
              unit: f.unit, spec: f.spec, desc: f.desc, sort: num('sort'), enabled: num('enabled'),
            });
            return back(r.ok, r.ok ? '茶单已保存' : r.err, '/admin/shop/menus');
          }
          case 'menu_del': {
            SH.menuDelete(num('id'));
            return back(true, '从茶单里删掉了', '/admin/shop/menus');
          }
          case 'bk_save': {
            const r = SH.bookingSave({
              id: num('id'), date: f.date, start: f.start, end: f.end,
              table_id: num('table_id'), name: f.name, phone: f.phone,
              people: num('people'), source: f.source, deposit: f.deposit, note: f.note,
            });
            return back(r.ok, r.ok ? '预约记下了' : r.err, '/admin/shop/bookings?date=' + encodeURIComponent(dt));
          }
          case 'bkst': {
            const r = SH.bookingStatus(num('id'), f.st);
            return back(r.ok, r.ok ? '状态改了' : r.err, '/admin/shop/bookings?date=' + encodeURIComponent(dt));
          }
          case 'seat': {
            
            const b = SH.bookingById(num('id'));
            if (!b) return back(false, '这条预约不在了', '/admin/shop');
            const r = SH.openOrder({ table_id: b.table_id, booking_id: b.id });
            if (!r.ok) return back(false, r.err, '/admin/shop');
            return redirect(res, '/admin/shop/order?id=' + Number(r.id), 303);
          }
          case 'walkin': {
            const r = SH.openOrder({ table_id: num('table_id'), guest: f.guest || '散客', people: num('people') });
            if (!r.ok) return back(false, r.err, '/admin/shop');
            return redirect(res, '/admin/shop/order?id=' + Number(r.id), 303);
          }
          case 'item_add': {
            const r = SH.addItem(num('order'), num('menu'), Number(f.qty) || 1, f.note);
            return back(r.ok, r.ok ? '' : r.err, '/admin/shop/order?id=' + num('order'));
          }
          case 'item_st': {
            const r = SH.itemStatus(num('id'), f.st);
            return back(r.ok, r.ok ? '' : r.err, '/admin/shop/order?id=' + num('order'));
          }
          case 'item_qty': {
            const r = SH.itemQty(num('id'), Number(f.qty) || 0);
            return back(r.ok, r.ok ? '' : r.err, '/admin/shop/order?id=' + num('order'));
          }
          case 'add_hour': {
            const r = SH.addHour(num('order'), Number(f.hours) || 1);
            return back(r.ok, r.ok ? '续时了' : r.err, '/admin/shop/order?id=' + num('order'));
          }
          case 'move': {
            const r = SH.moveTable(num('order'), num('table_id'));
            return back(r.ok, r.ok ? '转台了' : r.err, '/admin/shop/order?id=' + num('order'));
          }
          case 'close': {
            const r = SH.closeOrder({
              order_id: num('order'), pay_kind: f.pay_kind, member_id: num('member_id'),
              discount: f.discount, note: f.note,
            });
            return back(r.ok, r.ok ? ('结账 ' + SH.yuan(r.total) + ' 元，台位已放开') : r.err, '/admin/shop');
          }
          case 'recharge': {
            const r = SH.recharge(f.phone, f.name, f.principal, f.gift, f.note);
            return back(r.ok, r.ok ? '充好了' : r.err, '/admin/shop/members');
          }
          case 'refund': {
            const r = SH.refund(num('id'), f.note);
            return back(r.ok, r.ok ? ('退卡：退本金 ' + SH.yuan(r.cash) + ' 元，赠送作废') : r.err, '/admin/shop/members');
          }
          case 'seed': {
            const r = SH.seedIfEmpty();
            return back(true, r.seeded ? '装了一套样板台位和茶单' : '已经有台位了，没动', '/admin/shop');
          }
          default:
            return back(false, '不认识的 op');
        }
      } catch (e) {
        console.error('[admin/shop/do] ' + op + ' ' + (e && e.message));
        return back(false, '没改成：' + String((e && e.message) || '未知错误').slice(0, 80));
      }
    }

    if (pathname === '/admin/orders/push') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (scope.role !== 'admin') return text(res, 'forbidden', null, 403);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const f = await readForm(req, 4 * 1024);
      const A = require('./lib/admin-db');
      A.setOption('site.push_webhook', String(f.webhook || '').trim().slice(0, 500));
      A.setOption('site.push_kind', String(f.kind || 'auto').trim().slice(0, 20));
      
      if (f.secret !== undefined) A.setOption('site.push_secret', String(f.secret || '').trim().slice(0, 200));
      if (f.agent !== undefined) A.setOption('site.push_agent', String(f.agent || '').trim().slice(0, 20));
      if (f.touser !== undefined) A.setOption('site.push_touser', String(f.touser || '@all').trim().slice(0, 64) || '@all');
      const filled = String(f.webhook || '').trim() || (String(f.secret || '').trim() && String(f.agent || '').trim());
      return redirect(res, '/admin/orders?msg=' + encodeURIComponent(
        filled ? '推送配置已保存 —— 建议点一次「发条测试消息」确认能收到' : '推送已清空（回到只用后台红点）'), 303);
    }
    if (pathname === '/admin/orders/test') {
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (scope.role !== 'admin') return text(res, 'forbidden', null, 403);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const f = await readForm(req, 4 * 1024);
      const A = require('./lib/admin-db');
      
      if (f.webhook !== undefined) {
        A.setOption('site.push_webhook', String(f.webhook || '').trim().slice(0, 500));
        A.setOption('site.push_kind', String(f.kind || 'auto').trim().slice(0, 20));
      }
      const r = await require('./lib/push').test();
      return redirect(res, '/admin/orders?' + (r.ok
        ? 'msg=' + encodeURIComponent('测试消息已发出（' + r.kind + '），去群里看看')
        : 'err=' + encodeURIComponent('没发出去：' + (r.err || '未知原因'))), 303);
    }

    if (pathname === '/admin/blog/do') {
      
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const bid = Number(BH.blogId()) || 1;
      const b = BH.current();
      if (!b || bid === 1) return text(res, 'not found', null, 404);

      const f = await readForm(req, 8 * 1024);
      const title = String(f.title || '').trim().slice(0, 40);
      const desc = String(f.desc || '').trim().slice(0, 120);
      if (!title) return redirect(res, '/admin/blog?err=' + encodeURIComponent('博客名不能空着'), 303);
      try {
        require('./lib/admin-db').open()
          .prepare('UPDATE blogs SET title=?, desc=? WHERE id=? AND user_id=?')
          .run(title, desc, bid, Number(me.id) || 0);
        
        BH.forget(b.subdomain);
      } catch (e) {
        console.error('[blogset] ' + e.message);
        return redirect(res, '/admin/blog?err=' + encodeURIComponent('没存上，再试一次'), 303);
      }
      return redirect(res, '/admin/blog?msg=' + encodeURIComponent('已保存，前台已经变了'), 303);
    }

    if (pathname === '/admin/member/do') {
      
      if (req.method !== 'POST') return text(res, 'method not allowed', null, 405);
      if (!sameOrigin(req)) return text(res, 'forbidden', null, 403);
      const fMw = await readForm(req, 8 * 1024);
      const rMw = await require('./lib/admin-member').post(
        { blogId: Number(BH.blogId()) || 1 }, fMw);
      return redirect(res, rMw.redirect, 303);
    }

    const INST = require('./lib/installed');

    const owner = INST.ownerOf(pathname);
    if (!INST.has(owner)) {
      const mod = INST.MODULES[owner] || { name: owner };
      return html(res, ADMIN.uninstalled({ me, build: BUILD, origin: ORIGIN, mod, pathname }), 404);
    }

    let bbsData = null;
    if (pathname === '/admin/bbs') {
      bbsData = await BBS.pageData(url);
    }

    let userList = null;
    
    
    if (pathname === '/admin/users' || /^\/admin\/users\/\d+$/.test(pathname)) {
      userList = await require('./lib/admin-users').fetchUsers(req.headers.cookie || '', {
        kw: url.searchParams.get('kw') || '',
        status: url.searchParams.get('status') || '',
      });
    }
    let deviceState = null;
    
    
    if (pathname === '/admin/security' || pathname === '/admin/users' || /^\/admin\/users\/\d+$/.test(pathname)) {
      const r = await require('./lib/admin-users').acc(req.headers.cookie || '', 'GET', '/api/device/state');
      deviceState = (r && r.ok) ? { ok: true, state: r } : { ok: false, err: (r && r.err) || '取不到设备状态' };
    }
    
    const bbsSummary = scope.role === 'admin' && INST.has('bbs') ? await BBS.summary() : null;
    const dirSummary = scope.role === 'admin' && INST.has('dir') ? await DIRS.summary() : null;

    let channelStats = null;
    if (pathname === '/admin' && scope.role === 'admin') {
      channelStats = await require('./lib/channel-client').allSummaries();
    }

    const out = ADMIN.page({
      pathname, url, me, build: BUILD, origin: ORIGIN,
      
      adminRole: scope.role,
      
      tenant: !!(scope.blog && scope.blog.id && Number(scope.blog.id) !== 1),
      
      platform: !!(BH.baseDomain() && !scope.blog && scope.role === 'admin'),
      
      kind: (() => {
        let own = '';
        try { const b = BH.current(); own = b ? String(b.kind || '') : ''; } catch (e) { own = ''; }
        const m = /(?:^|;\s*)lvkind=(blog|corp)/.exec(req.headers.cookie || '');
        const want = m ? m[1] : '';
        if (!want) return own;
        try {
          const inst = (INST.resolve().installed || []);
          if (inst.indexOf(want) >= 0) return want;
        } catch (e) {  }
        return own;
      })(),
      bbsData, bbsSummary, dirSummary, userList, channelStats, deviceState,
    });
    
    if (out && out.redirect) return redirect(res, out.redirect, 301);
    if (!out) return text(res, 'not found', null, 404);
    return html(res, out, 200);
  }

  const me = await session(req);

  
  if (!me && process.env.SSO_AUTO === '1'
      && (req.method === 'GET' || req.method === 'HEAD')
      && /text\/html/i.test(String(req.headers.accept || ''))) {
    const ck = String(req.headers.cookie || '');
    const hasSession = /(?:^|;\s*)lvsess=[0-9a-f]{64}/.test(ck);
    const hasProbe = /(?:^|;\s*)sso_probe=1/.test(ck);
    const ua = String(req.headers['user-agent'] || '');
    const isBot = !ua || /bot|spider|crawl|slurp|curl|wget|python|java|headless|phantom|scrap/i.test(ua);
    if (!hasSession && !hasProbe && !isBot) {
      const back = pathname + (url.search || '');
      res.writeHead(302, {
        Location: '/sso?to=' + encodeURIComponent(back.slice(0, 400)),
        'Cache-Control': 'no-store',
      });
      return res.end();
    }
  }

  const ctx = {
    lang, origin: ORG, build: BUILD, theme: paletteFor(me, url),
    
    layout: onCompany ? CO_THEME().layout() : '',
    
    corpHost: onCompany,
    active: '', loggedIn: !!me, me,
    
    path: pathname,
    q: url.searchParams.get('q') || '',
    ipHash: ipHash(req),          
    noSide: false,
  };
  ctx.langHref = makeLangHref(pathname, route, ctx);

  
  if (!onCompany && BH.baseDomain()) {
    if (BH.isAgg()) {
      const isAsset = /\.[a-z0-9]{2,5}$/i.test(pathname)
        || pathname.startsWith('/account-api/') || pathname === '/health';
      
      
      const AGG_OK = /^\/(latest|archives|search|links|pages|help)(\/|$)/;
      if (!isAsset && pathname !== '/' && !AGG_OK.test(pathname)) return redirect(res, '/', 302);
      if (pathname === '/') {
        
        const HS = String(D.opt('blog.home_style', '') || '');
        if (!/^[a-z][a-z0-9_-]{2,19}$/.test(HS)) {
          const v = V.blogIndex(ctx);
          return html(res, L.page({ ...ctx, ...v, pageType: 'blog-index', noSide: true }));
        }
      }
      
      const LM = /^\/latest(?:\/page\/(\d+))?\/?$/.exec(pathname);
      if (LM) {
        
        const v = V.blogIndex(ctx, { canonical: '/latest', feed: true, page: Number(LM[1]) || 1, per: 12 });
        return html(res, L.page({ ...ctx, ...v, pageType: 'blog-index', sideType: 'blog-index' }));
      }      
    } else {
      const cur = BH.current();
      const sh = BH.shape(BH.hostOf(req));
      
      if (!cur && sh && sh.kind === 'tenant') {
        const nf = V.notFound(ctx);
        return html(res, L.page({ ...ctx, ...nf, pageType: '404', sideType: '' }), 404);
      }
    }
  }
  

  
  if (specialRoute && specialMod) {
    if (specialMod === KF) {
      const canon = KF.routeOf(specialRoute);
      if (canon && canon !== pathname + (url.search || '')) return redirect(res, canon, 301);
      if (req.method === 'POST' && typeof KF.post === 'function') {
        const form = await readForm(req, 65536);
        const done = await KF.post(req, res, specialRoute, { ...form, me });
        if (done && done.ok) return redirect(res, done.redirect || '/forum.html', 302);
        if (done === false) return text(res, 'not allowed', null, 405);
      }
    }
    if (specialMod === KP && specialRoute.location) return redirect(res, specialRoute.location, 301);
    const sp = specialMod.render(specialRoute, url, ctx);
    if (sp) {
      
      if (specialMod === KF) {
        try {
          const TV = require('./themes/kangri/views');
          if (TV && typeof TV.shell === 'function') sp.body = TV.shell('zh', sp.body, { noSide: true });
        } catch (e) {  }
      }
      const status = sp.status || 200;
      
      const isForum = specialMod === KF;
      
      
      const localCss = require('./lib/kangri-local').LOCAL_CSS;
      return html(res, L.page({
        ...ctx, ...sp,
        layout: '',
        pageType: isForum ? 'forum' : (specialRoute.kind || 'kangri'),
        noSide: isForum ? true : sp.noSide,
        foot: (sp.foot || '') + localCss,
      }), status, !me && status === 200);
    }
  }

  if (route.kind === 'search' && url.searchParams.get('ch') === 'all' && ctx.q) {
    ctx.ch = 'all';
    ctx.remoteSearch = await searchBbs(ctx.q, lang);
  }

  let page;
  try {
    page = renderRoute(route, lang, url, ctx);
  } catch (e) {
    console.error('[blogsrv] render', pathname, e && e.message);
    page = { body: V.notFound(ctx).body, title: '404', status: 500, noindex: true };
  }

  
  if (page && page.redirect) return redirect(res, page.redirect, 302);

  if (!page) {
    if (req.method === 'GET' || req.method === 'HEAD') {
      const alias = MOVE.resolveAlias(pathname);
      if (alias && alias !== pathname) return redirect(res, alias, 301);
    }
    const nf = V.notFound(ctx);
    return html(res, L.page({ ...ctx, ...nf, pageType: '404', sideType: 'search' }), 404);
  }

  const out = L.page({
    ...ctx, ...page,
    sideType: page.sideType || route.kind,
    pageType: page.pageType || (route.kind === 'single' ? 'post' : route.kind),
  });
  
  const cacheable = !me && (req.method === 'GET' || req.method === 'HEAD');
  return html(res, out, page.status || 200, cacheable);
}

async function searchBbs(q, lang) {
  
  const ch = (CH.channelsOf() || []).find(c => c.key === 'bbs');
  if (!ch) return { ok: false };
  const base = CH.baseOf(ch);
  const more = `${base}search?q=${encodeURIComponent(q)}`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 900);
  try {
    const r = await fetch(`${BBS_ORIGIN}/api/v1/search?q=${encodeURIComponent(q)}&limit=6`, {
      signal: ctl.signal, headers: { accept: 'application/json' },
    });
    if (!r.ok) return { ok: false };
    const j = await r.json();
    const items = (j.items || []).map(it => ({
      title: String(it.title || '').slice(0, 120),
      href: /^https?:/i.test(it.href || '') ? it.href : base.replace(/\/$/, '') + (it.href || ''),
      cat: String(it.cat || ''),
      date: String(it.date || ''),
    }));
    return { ok: true, name: CH.nameOf(ch, lang) || '论坛', items, more };
  } catch (e) {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

function renderRoute(route, lang, url, ctx) {
  switch (route.kind) {
    case 'home': {
      const r = V.home({ lang, page: route.page || 1, origin: ctx.origin, me: ctx.me });
      ctx.active = 'home';
      r.hreflang = homeHreflang(route.page || 1);
      return r;
    }

    
    case 'latest': {
      const r = V.home({ lang, page: route.page || 1, origin: ctx.origin, me: ctx.me });
      ctx.active = 'home';
      r.hreflang = homeHreflang(route.page || 1);
      return r;
    }

    
    case 'help': {
      ctx.active = '';
      return HELP.page({ lang, origin: ctx.origin, me: ctx.me });
    }

    
    case 'member': {
      
      let paidNow = 0;
      try { paidNow = PW.paidCount(Number((BH.current() || {}).id) || 1); } catch (e) { paidNow = 0; }
      if (paidNow <= 0) return null;      

      const MV = require('./lib/member-views');
      const blogM = BH.current() || { id: 1, title: D.opt('site.name', '') };
      const bid = Number(blogM.id) || 1;
      const member = ctx.me ? PW.memberOf(bid, Number(ctx.me.id)) : null;
      let openOrder = null;
      if (ctx.me) {
        try { openOrder = require('./lib/billing').openMemberOrder(bid, Number(ctx.me.id)); }
        catch (e) { openOrder = null; }
      }
      let items = [];
      try {
        
        items = PW.listItems(bid).filter(x => String(x.status) === 'publish' && x.slug);
      } catch (e) { items = []; }
      ctx.active = '';
      return MV.memberPage({
        me: ctx.me, blog: blogM, money: PW.priceInfo(bid), items,
        member, active: PW.memberActive(member), open: openOrder,
        ok: url.searchParams.get('ok') || '',
        warn: url.searchParams.get('warn') || '',
        postUrl: (lg, slug) => R.postUrl(lg || lang, slug),
      });
    }

    case 'single': {
      
      let item = D.findBySlug(route.slug, lang);
      if (!item) {
        if (lang !== 'zh') {
          const zh = D.findBySlug(route.slug, 'zh');
          if (zh) return { redirect: R.postUrl('zh', zh.slug) };
        }
        return null;
      }
      item = PW.mask(item, ctx.me, { lang });
      ctx.translations = D.translations(item.id);
      if (ctx.me) UD.rememberView(Number(ctx.me.id), item.id);
      ctx.langHref = code => {
        const tr = ctx.translations.find(x => x.lang === code);
        return tr ? R.postUrl(code, tr.slug) : R.prefix(code) + '/';
      };
      const r = V.single({
        lang, item, origin: ctx.origin,
        me: ctx.me,                                   
        flash: url.searchParams.get('cm') || '',      
        cpage: Number(url.searchParams.get('cpage') || 1),  
        back: R.postUrl(lang, item.slug),
        fav: ctx.me ? UD.isFav(Number(ctx.me.id), item.id) : false,   
        favFlash: url.searchParams.get('fav') || '',                   
        
        subDone: url.searchParams.get('sub') || '',
      });
      r.hreflang = hreflangTags(ctx, route);
      ctx.active = '';
      return r;
    }

    case 'meta_list': {
      const meta = D.metaBySlug(route.type, route.slug, lang);
      if (!meta) return null;
      return V.metaList({ lang, meta, type: route.type, page: route.page || 1, origin: ctx.origin });
    }

    
    case 'tags_index': return V.metaIndex({ lang, type: 'tag', origin: ctx.origin, sort: url.searchParams.get('sort') || '' });
    case 'cats_index': return V.metaIndex({ lang, type: 'category', origin: ctx.origin, sort: url.searchParams.get('sort') || '' });

    case 'archives_overview': return V.archivesOverview({ lang, origin: ctx.origin });
    
    case 'archives_list': return V.archivesList({ lang, year: route.year, month: route.month, page: route.page || 1, origin: ctx.origin });

    case 'search': return V.search({
      lang, q: route.q, page: route.page || 1, origin: ctx.origin,
      ch: ctx.ch, remoteSearch: ctx.remoteSearch,
      
      exclude: (function () { try { return PW.hiddenIds(ctx.me); } catch (e) { return []; } })(),
    });
    
    case 'corp_home':
    case 'corp_contact':
    case 'corp_form':
    case 'corp_list':
    case 'corp_single':
    case 'corp_news':
    case 'corp_post':
    case 'corp_channel':
    
    case 'corp_redirect':
    
    case 'corp_booking':
    case 'corp_demo_index': {
      try {
        
        const r = require('./lib/corp-route').render(route, lang, url, ctx);
        if (r && r.kind === '404') return null;
        return r;
      } catch (e) {
        console.error('[blogsrv] corp render', route.kind, e && e.message);
        return null;
      }
    }

    case 'pages_list': return V.pagesList({ lang, origin: ctx.origin });
    case 'links': return V.linksPage({ lang });
    case 'contact': return V.contactPage({ lang, origin: ctx.origin });
    case 'sitemap_page': return V.sitemapPage({ lang, origin: ctx.origin });

    default: return null;
  }
}


const ACCESS_LOG = String(process.env.ACCESS_LOG || '1') !== '0';
const ACCESS_SKIP = /^\/(uploads|theme\.css|avatars|prod|favicon|robots|healthz|\.well-known)/;

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'POST') {
    return text(res, 'method not allowed', null, 405);
  }
  // S1-6：结构化访问日志（脱敏：不写 cookie/token/query 原值，IP 只写加盐短哈希）
  req._rid = crypto.randomBytes(6).toString('hex');
  req._t0 = process.hrtime.bigint();
  try {
    res.on('finish', () => {
      if (!ACCESS_LOG) return;
      try {
        const u = String(req.url || '').split('?')[0];
        if (ACCESS_SKIP.test(u)) return;
        const ms = Number(process.hrtime.bigint() - req._t0) / 1e6;
        const rec = {
          ts: new Date().toISOString(), rid: req._rid, method: req.method, path: u,
          status: res.statusCode, ms: Math.round(ms * 10) / 10, ip_hash: ipHash(req),
        };
        console.log('[access] ' + JSON.stringify(rec));
      } catch (e) {  }
    });
  } catch (e) {  }

  // P1-4：请求上下文（res 可供会话滑动续期写 Cookie）；任何写请求结束清页面缓存
  try {
    res.on('finish', () => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        try { require('./lib/page-cache').clear(); } catch (e) {  }
      }
    });
  } catch (e) {  }
  const REQ_CTX = require('./lib/req-ctx');
  Promise.resolve()
    .then(() => BH.resolveAsync(req))
    .then(resolved => BH.runWith(resolved, () => REQ_CTX.run({ req, res }, () => handle(req, res))))
    .catch(err => {
      console.error('[blogsrv]', req.method, req.url, err && err.message);
      if (!res.headersSent) text(res, 'server error', null, 500);
      else res.end();
    });
});

// P1-4：显式 HTTP 超时。keepAlive 要大于 Caddy upstream 空闲；requestTimeout 防慢速攻击
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 120000;

// S1-5：启动自检 fail-fast。生产环境（NODE_ENV=production）下基础密钥必须存在且 >=32 字符；
// 非生产环境仅在"已设置但过短"时失败。逃生阀 LAOLV_ALLOW_INSECURE=1（会打醒目警告）。
(function checkStartupSecrets() {
  const prod = process.env.NODE_ENV === 'production';
  const allow = String(process.env.LAOLV_ALLOW_INSECURE || '') === '1';
  const bad = [];
  // CHANNEL_ADMIN_KEY：渠道管理接口的共享密钥，生产必填（发行包 compose 里也是必填项）
  // BBS_ADMIN_KEY：只有接了论坛（forum 渠道 / 装了 BBS）才配；发行包里的 blog/corp/stat 包没有它，
  //   所以「没设」不算错，但「设了却太短」要拦（防止随手写个 123456）。
  {
    const v = String(process.env.CHANNEL_ADMIN_KEY == null ? '' : process.env.CHANNEL_ADMIN_KEY).trim();
    if (!v) { if (prod) bad.push('CHANNEL_ADMIN_KEY 未设置'); }
    else if (v.length < 32) bad.push('CHANNEL_ADMIN_KEY 长度 ' + v.length + ' < 32');
  }
  {
    const raw = process.env.BBS_ADMIN_KEY;
    const v = String(raw == null ? '' : raw).trim();
    if (v && v.length < 32) bad.push('BBS_ADMIN_KEY 长度 ' + v.length + ' < 32');
  }
  if (prod && !String(process.env.SALT || '').trim()) {
    console.warn('[startup] SALT 未设置：使用 data/.salt 持久化随机密钥（正常）');
  }
  if (!bad.length) return;
  const msg = '[startup] 安全自检失败：' + bad.join('；');
  if (allow) { console.error(msg + '（LAOLV_ALLOW_INSECURE=1，已放行）'); return; }
  console.error(msg + '。请补齐后重启；临时放行请设 LAOLV_ALLOW_INSECURE=1');
  try { D.close && D.close(); } catch (e) {  }
  process.exit(1);
})();

// P0-3 / P0-4：启动时一次性库级升级（WAL + 索引 + words 回填）；幂等，只读目录下自动降级
try {
  const u = D.upgrade();
  if (u && u.err) console.error('[db] 升级失败（照常服务）：', u.err);
  else if (u && !u.skipped) console.log(`[db] 升级完成：WAL=${u.wal} 索引=${u.indexes} 字数回填=${u.words}${u.walErr ? ' walErr=' + u.walErr : ''}`);
} catch (e) { console.error('[db] 升级异常（照常服务）：', e && e.message); }

// S0-3 配套：过期会话启动清一次 + 每 6 小时清一次（原先只在 createSession 时顺带清）
try {
  const _clean = () => { try { LA.cleanup(LA.db()); } catch (e) { } };
  _clean();
  const _ct = setInterval(_clean, 6 * 3600 * 1000);
  if (_ct.unref) _ct.unref();
} catch (e) { console.error('[session] 清理任务启动失败：', e && e.message); }


try {
  const T = require('./lib/theme');
  const fsx = require('fs');
  if (!fsx.existsSync(T.file())) {
    const cur = currentTheme();
    if (T.setDefault(cur)) console.log(`  配色迁移：blog.palette=${cur} → data/theme.json`);
  }
} catch (e) { console.error('[theme] 迁移失败（不影响启动）:', e && e.message); }

server.listen(PORT, HOST, () => {
  const C = D.siteCounts();
  console.log(`blogsrv listening on http://${HOST}:${PORT}`);
  console.log(`  内容 ${C.posts} 篇 + ${C.pages} 页 · 语言 ${D.languages().length} 种`);
  console.log(`  theme=${currentTheme()}  accountd=${ACCOUNTD}`);
  console.log(`  content=${process.env.CONTENT_DB || '(默认路径)'}`);
  console.log(`  uploads=${UPLOAD_DIR}`);
  try { require('./lib/backup-all').startAuto(); } catch (e) { console.error('[backup] 启动失败', e && e.message); }
  
  try {
    const MEDIA = require('./lib/media');
    const sweep = (why) => {
      try {
        const n = MEDIA.purgeExpired(MEDIA.KEEP_DAYS);
        if (n) console.log(`[media] ${why}：清掉 ${n} 个超过 ${MEDIA.KEEP_DAYS} 天的回收站文件`);
      } catch (e) { console.error('[media] 回收站清理失败：', e && e.message); }
    };
    setTimeout(() => sweep('启动补跑'), 60000).unref?.();
    const t = setInterval(() => sweep('定期'), 6 * 3600 * 1000);
    if (t.unref) t.unref();
    console.log(`[media] 回收站保留 ${MEDIA.KEEP_DAYS} 天，每 6 小时清一次`);
  } catch (e) { console.error('[media] 回收站定时任务启动失败：', e && e.message); }

  
  try { require('./lib/subscribe').start({ origin: ORIGIN }); }
  catch (e) { console.error('[subscribe] 启动失败：', e && e.message); }

  
  setTimeout(async () => {
    
    if (String(process.env.PALETTE_PUSH || '1') === '0') return;
    try {
      const T = require('./lib/theme');
      const cur = T.fallback();
      const r = await require('./lib/theme-push').apply(cur);
      const bad = r.channels.filter(x => !x.ok);
      if (bad.length) {
        console.log(`  配色同步：${cur} → 已推 ${r.channels.length - bad.length}/${r.channels.length}`
          + `（${bad.map(x => x.label + ' ' + x.err).join('；')}）`);
      } else if (r.channels.length) {
        console.log(`  配色同步：${cur} → ${r.channels.map(x => x.label).join('、')} 全部到位`);
      }
    } catch (e) { console.error('[theme] 同步失败（不影响服务）:', e && e.message); }
  }, 2500);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('SIGINT', () => server.close(() => process.exit(0)));

module.exports = { server, handle };
