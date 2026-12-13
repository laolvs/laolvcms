'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const A = require('./admin-db');
const D = require('./db');

const WEBP = require('./webp');

const MAX_BODY = 32 * 1024 * 1024;   
const MAX_IMG = 12 * 1024 * 1024;    


const AUTHOR_API = new Set([
  'save', 'status', 'delete',
  'meta/save', 'meta/delete',
  'comment/status', 'comment/delete', 'comment/bulk',
  'upload', 'media-alt', 'media-del',
  'preview', 'proxy-image',
  'layout', 'palette',
  'ai/suggest',
]);

function json(res, code, obj) {
  const s = JSON.stringify(obj);
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(s),
  });
  res.end(s);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let n = 0;
    req.on('data', c => {
      n += c.length;
      if (n > MAX_BODY) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  try { return JSON.parse(buf.toString('utf8')); } catch (e) { throw new Error('bad json'); }
}


function sniffImage(buf) {
  if (buf.length < 16) return null;
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf[0] === 0x89 && buf.slice(1, 4).toString('latin1') === 'PNG') return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.slice(0, 3).toString('latin1') === 'GIF') return 'gif';
  if (buf.slice(4, 12).toString('latin1') === 'ftypavif') return 'avif';
  return null;
}


const DOC_EXT = {
  pdf: 'pdf', zip: 'zip',
  doc: 'doc', docx: 'docx', xls: 'xls', xlsx: 'xlsx', ppt: 'ppt', pptx: 'pptx',
  txt: 'txt', csv: 'csv',
};
function sniffDoc(buf, name) {
  const ext = String(name || '').toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  const e = ext ? ext[1] : '';
  if (!DOC_EXT[e]) return null;
  
  const head = buf.slice(0, 5).toString('latin1');
  if (e === 'pdf' && head.slice(0, 5) !== '%PDF-') return null;
  if (['zip', 'docx', 'xlsx', 'pptx'].includes(e) && head.slice(0, 2) !== 'PK') return null;
  return DOC_EXT[e];
}
function saveFile(buf, ext, alt) {
  const root = A.uploadsDir();
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const dir = path.join(root, ym);
  fs.mkdirSync(dir, { recursive: true });
  const name = crypto.randomBytes(8).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(dir, name), buf);
  return { url: '/uploads/' + ym + '/' + name, name, bytes: buf.length, alt: alt || '', doc: true };
}


function saveImage(buf, ext, alt) {
  const root = A.uploadsDir();
  const ym = new Date().toISOString().slice(0, 7).replace('-', '');
  const dir = path.join(root, ym);
  fs.mkdirSync(dir, { recursive: true });
  const name = crypto.randomBytes(8).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(dir, name), buf);
  return { url: '/uploads/' + ym + '/' + name, name, bytes: buf.length, alt: alt || '' };
}

const dns = require('dns');

function isPrivateIp(ip) {
  const s = String(ip || '').toLowerCase();
  if (!s) return true;                       

  if (s.includes(':')) {
    if (s === '::1' || s === '::') return true;
    const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
    if (m) return isPrivateIp(m[1]);
    if (/^f[cd][0-9a-f]{2}:/.test(s)) return true;
    if (/^fe[89ab][0-9a-f]:/.test(s)) return true;
    if (/^ff[0-9a-f]{2}:/.test(s)) return true;
    return false;
  }

  const parts = s.split('.').map(Number);
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0) return true;                              
  if (a === 10) return true;                             
  if (a === 127) return true;                            
  if (a === 169 && b === 254) return true;               
  if (a === 172 && b >= 16 && b <= 31) return true;      
  if (a === 192 && b === 168) return true;               
  if (a === 100 && b >= 64 && b <= 127) return true;     
  if (a >= 224) return true;                             
  if (a === 192 && b === 0) return true;                 
  if (a === 198 && (b === 18 || b === 19)) return true;  
  return false;
}

function hostIsSafe(hostname) {
  return new Promise(resolve => {
    const h = String(hostname || '').replace(/^\[|\]$/g, '');
    if (!h) return resolve(false);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':')) {
      return resolve(!isPrivateIp(h));
    }
    if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(h)) return resolve(false);

    dns.lookup(h, { all: true }, (err, addrs) => {
      if (err || !addrs || !addrs.length) return resolve(false);
      resolve(addrs.every(a => !isPrivateIp(a.address)));
    });
  });
}

function fetchRemote(urlStr, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 3) return reject(new Error('too many redirects'));
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(new Error('bad url')); }
    if (!/^https?:$/.test(u.protocol)) return reject(new Error('bad protocol'));

    hostIsSafe(u.hostname).then(safe => {
      if (!safe) return reject(new Error('地址不可用'));
      doFetch(u, redirects).then(resolve, reject);
    }, () => reject(new Error('地址不可用')));
  });
}

function doFetch(u, redirects) {
  return new Promise((resolve, reject) => {
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request({
      method: 'GET',
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      timeout: 12000,
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; laolv-blog-imgproxy/1.0)',
        accept: 'image/*,*/*;q=0.8',
        referer: u.origin + '/',
      },
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(fetchRemote(new URL(res.headers.location, u).toString(), redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('http ' + res.statusCode)); }
      const chunks = [];
      let n = 0;
      res.on('data', c => {
        n += c.length;
        if (n > MAX_IMG) { req.destroy(); reject(new Error('image too large')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
    req.on('error', reject);
    req.end();
  });
}


function sameOrigin(req) {
  const host = String(req.headers.host || '').toLowerCase();
  const pick = (h) => {
    const v = req.headers[h];
    if (!v) return null;
    try { return new URL(v).host.toLowerCase(); } catch (e) { return null; }
  };
  const o = pick('origin');
  if (o) return o === host;
  const r = pick('referer');
  return r ? r === host : false;
}


const AI_HITS = new Map();
function aiLimitOk(me) {
  const who = String((me && me.username) || '') || '_';
  const now = Date.now();
  const WINDOW = 10 * 60 * 1000;
  const MAX = Number(process.env.AI_ASSIST_PER10MIN || 30);
  const arr = (AI_HITS.get(who) || []).filter(t => now - t < WINDOW);
  if (arr.length >= MAX) { AI_HITS.set(who, arr); return false; }
  arr.push(now);
  AI_HITS.set(who, arr);
  
  if (AI_HITS.size > 500) {
    for (const [k, v] of AI_HITS) {
      if (!v.some(t => now - t < WINDOW)) AI_HITS.delete(k);
    }
  }
  return true;
}

async function handle(ctx) {
  const { req, res, url, me } = ctx;
  const p = url.pathname;
  if (!p.startsWith('/admin-api/')) return false;

  if (!me) return json(res, 401, { ok: false, err: '未登录' }), true;
  
  const scope = ctx.scope || (me.role === 'admin' ? { role: 'admin' } : null);
  if (!scope) return json(res, 403, { ok: false, err: '需要管理员权限' }), true;

  if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) {
    return json(res, 403, { ok: false, err: '跨站请求被拒绝' }), true;
  }

  const action = p.slice('/admin-api/'.length);
  if (scope.role !== 'admin' && !AUTHOR_API.has(action)) {
    return json(res, 403, {
      ok: false,
      err: '这个操作属于平台管理，博主的后台里没有它（要改站点配置请找站长）。',
    }), true;
  }

  try {
    if (action === 'save' && req.method === 'POST') {
      const b = await readJson(req);
      
      const TYPES = ['page', 'post', 'product', 'case', 'job', 'download', 'doc'];
      
      const type = TYPES.includes(String(b.type || '')) ? String(b.type) : 'post';
      const fields = {
        title: String(b.title || '').trim().slice(0, 300) || '(无标题)',
        slug: A.slugify(b.slug || '') || undefined,
        excerpt: String(b.excerpt || '').slice(0, 2000),
        content: String(b.content || ''),
        keywords: String(b.keywords || '').slice(0, 500),
        description: String(b.description || '').slice(0, 500),
        status: ['publish', 'draft', 'private'].includes(b.status) ? b.status : 'draft',
      };
      if (!fields.slug) delete fields.slug;

      let id = Number(b.id) || 0;
      if (id) {
        
        if (!A.updateContent(id, fields)) {
          return json(res, 404, { ok: false, err: '这篇文章不在你的博客里，改不了。' }), true;
        }
      } else {
        id = A.createContent({ ...fields, type, author_id: me.id || 0 });
      }
      if (Array.isArray(b.cats) || Array.isArray(b.tags)) {
        A.setMetas(id, b.cats || [], b.tags || []);
      }
      
      if (type === 'post' && b.pw !== undefined) {
        try {
          const PWA = require('./paywall');
          const pwOn = !!(b.pw && b.pw.on);
          const bid = Number(A.blogId ? A.blogId() : 1) || 1;
          PWA.setItem(id, bid, pwOn ? {
            on: true,
            price: Math.max(0, Number(b.pw.price) || 0),
            free_pct: Math.min(95, Math.max(1, Number(b.pw.free_pct) || 35)),
            free_chars: Math.max(0, Number(b.pw.free_chars) || 0),
            note: String(b.pw.note || ''),
          } : null);
        } catch (e) { console.error('[api] paywall ' + (e && e.message)); }
      }
      
      if (['product', 'case', 'job', 'download'].includes(type) && typeof b.specs === 'string') {
        const sp = {};
        for (const ln of b.specs.split('\n')) {
          const s2 = ln.trim();
          if (!s2) continue;
          const i2 = s2.search(/[:：]/);
          if (i2 <= 0) continue;                       
          const k = s2.slice(0, i2).trim();
          const v = s2.slice(i2 + 1).trim();
          if (k && v) sp[k] = v;
        }
        try { A.setSpecs(id, sp); } catch (e) { console.error('[api] setSpecs', e && e.message); }
      }
      
      if (['product', 'case', 'job', 'download'].includes(type)) {
        try {
          
          if (typeof b.file_url === 'string' || typeof b.file_size === 'string') {
            const db3 = A.open();
            db3.prepare("DELETE FROM fields WHERE content_id=? AND name IN ('file_url','file_size')").run(id);
            const ins2 = db3.prepare('INSERT INTO fields (content_id,name,value) VALUES (?,?,?)');
            if (String(b.file_url || '').trim()) ins2.run(id, 'file_url', String(b.file_url).trim());
            if (String(b.file_size || '').trim()) ins2.run(id, 'file_size', String(b.file_size).trim());
          }
          if (typeof b.cover === 'string') {
            const db2 = A.open();
            db2.prepare("DELETE FROM fields WHERE content_id=? AND name='cover'").run(id);
            if (b.cover.trim()) db2.prepare('INSERT INTO fields (content_id,name,value) VALUES (?,?,?)')
              .run(id, 'cover', b.cover.trim());
          }
          if (b.featured !== undefined) {
            A.updateContent(id, { featured: b.featured ? 1 : 0 });
          }
          
          A.syncValues(id);
        } catch (e) { console.error('[api] corp fields', e && e.message); }
      }
      if (b.tr && typeof b.tr === 'object') {
        for (const [lang, f] of Object.entries(b.tr)) {
          if (!f || lang === 'zh') continue;
          A.saveTranslation(id, lang, {
            title: String(f.title || '').slice(0, 300),
            excerpt: String(f.excerpt || '').slice(0, 2000),
            content: String(f.content || ''),
            status: ['publish', 'draft'].includes(f.status) ? f.status : 'publish',
          });
        }
      }
      return json(res, 200, { ok: true, id, url: '/' + (fields.slug || '') }), true;
    }

    if (action === 'status' && req.method === 'POST') {
      const b = await readJson(req);
      A.setStatus(Number(b.id), ['publish', 'draft', 'private', 'trash'].includes(b.status) ? b.status : 'draft');
      return json(res, 200, { ok: true }), true;
    }
    if (action === 'delete' && req.method === 'POST') {
      const b = await readJson(req);
      A.deleteContent(Number(b.id));
      return json(res, 200, { ok: true }), true;
    }

    if (action === 'meta/save' && req.method === 'POST') {
      const b = await readJson(req);
      const type = b.type === 'tag' ? 'tag' : 'category';
      const name = String(b.name || '').trim().slice(0, 80);
      if (!name) return json(res, 400, { ok: false, err: '名称不能为空' }), true;
      if (b.id) {
        A.renameMeta(Number(b.id), name, b.slug ? A.slugify(b.slug) : null);
        return json(res, 200, { ok: true, id: Number(b.id) }), true;
      }
      const id = A.createMeta(type, name, b.slug ? A.slugify(b.slug) : '');
      return json(res, 200, { ok: true, id }), true;
    }
    if (action === 'meta/delete' && req.method === 'POST') {
      const b = await readJson(req);
      A.deleteMeta(Number(b.id));
      return json(res, 200, { ok: true }), true;
    }

    if (action === 'comment/status' && req.method === 'POST') {
      const b = await readJson(req);
      A.setCommentStatus(Number(b.id), String(b.status || ''));
      return json(res, 200, { ok: true }), true;
    }
    if (action === 'comment/delete' && req.method === 'POST') {
      const b = await readJson(req);
      A.deleteComment(Number(b.id));
      return json(res, 200, { ok: true }), true;
    }
    if (action === 'comment/bulk' && req.method === 'POST') {
      const b = await readJson(req);
      const act = String(b.act || '');
      const n = A.bulkComments(b.ids, act === 'delete' ? 'delete' : act);
      return json(res, 200, { ok: true, n }), true;
    }
    if (action === 'comment/settings' && req.method === 'POST') {
      const b = await readJson(req);
      A.setOption('comment.moderation', b.moderation ? '1' : '0');
      A.setOption('comment.max_links', String(Math.max(0, Math.min(20, Number(b.maxLinks) || 0))));
      A.setOption('comment.blacklist', String(b.blacklist || '').slice(0, 20000));
      A.setOption('comment.banned', String(b.banned || '').slice(0, 20000));
      D.reload();     
      return json(res, 200, { ok: true }), true;
    }

    if (action === 'stat/settings' && req.method === 'POST') {
      const b = await readJson(req);
      const siteId = String(b.siteId || '').trim();
      if (siteId && !/^[a-z0-9_-]{4,32}$/i.test(siteId)) {
        return json(res, 400, { ok: false, err: '站点 ID 格式不对（8 位字母数字，例如 b1ee735e）' }), true;
      }
      let origin = String(b.origin || '').trim().replace(/\/+$/, '');
      if (origin && !/^https?:\/\/[^\s"'<>]{3,200}$/i.test(origin)) {
        return json(res, 400, { ok: false, err: '统计地址要以 http(s):// 开头' }), true;
      }
      A.setOption('stats.enabled', b.enabled ? '1' : '0');
      A.setOption('stats.site_id', siteId);
      A.setOption('stats.origin', origin);
      D.reload();     
      return json(res, 200, { ok: true }), true;
    }

    if (action === 'links/save' && req.method === 'POST') {
      const b = await readJson(req);
      const raw = String(b.text || '');
      const out = [], dropped = [];
      for (const line0 of raw.split(/\r?\n/)) {
        const line = line0.trim();
        if (!line || line.startsWith('#')) continue;
        const parts = line.split('|').map(s => s.trim());
        const name = parts[0] || '';
        const url = parts[1] || '';
        const desc = parts.slice(2).join(' ').trim();
        if (!/^https?:\/\/[^\s]+$/i.test(url)) { dropped.push(line.slice(0, 40)); continue; }
        out.push({ name: (name || url).slice(0, 60), url: url.slice(0, 300), desc: desc.slice(0, 120) });
      }
      if (out.length > 200) {
        return json(res, 400, { ok: false, err: '最多 200 条，现在有 ' + out.length + ' 条' }), true;
      }
      A.setOption('links', JSON.stringify(out));
      D.reload();
      return json(res, 200, { ok: true, count: out.length, dropped: dropped.slice(0, 8) }), true;
    }

    
    if (action === 'palette' && req.method === 'POST') {
      const b = await readJson(req);
      const key = String(b.palette || '').trim();
      const T = require('./theme');
      if (!T.KINDS.has(key)) return json(res, 400, { ok: false, err: '色系名不对' }), true;

      const bid = Number(A.blogId()) || 1;
      if (scope.role !== 'admin' && bid > 1) {
        A.setOption(D.tenantKey('blog.palette', bid), key);
        D.reload();
        return json(res, 200, { ok: true, palette: key, blogId: bid, local: true }), true;
      }

      let r;
      try {
        r = await require('./theme-push').apply(key);
      } catch (e) {
        return json(res, 500, { ok: false, err: String(e && e.message || e).slice(0, 160) }), true;
      }
      
      try { A.setOption('blog.palette', key); } catch (e) {  }
      D.reload();
      return json(res, 200, {
        ok: r.self,
        palette: key,
        channels: r.channels,
        failed: r.channels.filter(x => !x.ok).length,
      }), true;
    }

    
    if (action === 'layout' && req.method === 'POST') {
      const b = await readJson(req);
      const key = String(b.layout || '').trim().toLowerCase();
      const CSS = require('./theme-css');
      if (!CSS.LAYOUTS.has(key)) {
        return json(res, 400, { ok: false, err: '版式名不对（可用：' + [...CSS.LAYOUTS].join(' / ') + '）' }), true;
      }
      if (scope.role !== 'admin' && CSS.BLOG_LAYOUTS.indexOf(key) < 0) {
        return json(res, 400, { ok: false, err: '这套版式只能给企业站/专题站用，博客上请从这六套里选' }), true;
      }
      const bid = Number(A.blogId()) || 1;
      A.setOption(D.tenantKey('blog.layout', bid), key);
      D.reload();
      return json(res, 200, { ok: true, layout: key, blogId: bid }), true;
    }

    if (action === 'option' && req.method === 'POST') {
      const b = await readJson(req);
      const name = String(b.name || '').trim();
      if (!/^[\w.-]{1,80}$/.test(name)) return json(res, 400, { ok: false, err: 'bad name' }), true;
      A.setOption(name, b.value === undefined ? '' : String(b.value).slice(0, 20000));
      D.reload();
      return json(res, 200, { ok: true }), true;
    }

    if (action === 'upload' && req.method === 'POST') {
      const buf = await readBody(req);
      if (!buf.length) return json(res, 400, { ok: false, err: '空文件' }), true;
      let body = buf;
      const head = buf.slice(0, 64).toString('latin1');
      if (head.startsWith('data:')) {
        const txt = buf.toString('utf8');
        const i = txt.indexOf(',');
        body = Buffer.from(txt.slice(i + 1), 'base64');
      }
      const name = url.searchParams.get('name') || '';
      
      const stamp = (r) => {
        try { A.setMediaMeta(r.url, { by: A.blogId() }); } catch (e) {  }
        try {
          require('./media').record(r.url, {
            blogId: A.blogId(),
            name: r.name,
            ext: (r.name || '').split('.').pop(),
            size: r.bytes,
            source: 'upload',
          });
        } catch (e) {  }
        return r;
      };
      const iext = sniffImage(body);
      if (iext) {
        if (body.length > MAX_IMG) return json(res, 413, { ok: false, err: '图片超过 12MB' }), true;
        
        const w = await WEBP.toWebp(body, iext);
        WEBP.noteIfFailed(w, 'admin upload');
        const saved = saveImage(w.buf, w.ext, name);
        return json(res, 200, {
          ok: true,
          ...stamp(saved),
          
          webp: w.converted, ext: w.ext, before: w.before, after: w.after,
        }), true;
      }
      
      const dext = sniffDoc(body, name);
      if (!dext) return json(res, 415, { ok: false, err: '只支持图片，或 pdf / zip / office / txt / csv' }), true;
      if (body.length > 24 * 1024 * 1024) return json(res, 413, { ok: false, err: '文件超过 24MB' }), true;
      return json(res, 200, { ok: true, ...stamp(saveFile(body, dext, name)) }), true;
    }

    
    if (action === 'media-alt' && req.method === 'POST') {
      const b = await readJson(req);
      const u = String(b.url || '');
      if (!/^\/(uploads|static)\//.test(u)) return json(res, 400, { ok: false, err: '地址不对' }), true;
      A.setMediaMeta(u, { alt: String(b.alt || '').slice(0, 300) });
      return json(res, 200, { ok: true }), true;
    }

    
    if (action === 'media-del' && req.method === 'POST') {
      const b = await readJson(req);
      const u = String(b.url || '');
      if (!/^\/(uploads|static)\//.test(u)) return json(res, 400, { ok: false, err: '地址不对' }), true;

      const MEDIA = require('./media');

      
      if (A.blogId() !== 1) {
        let bid = 0;
        try {
          const row = A.open().prepare('SELECT blog_id FROM attachments WHERE file_path=?').get(u);
          bid = row ? Number(row.blog_id) || 0 : 0;
        } catch (e) { bid = 0; }
        
        if (bid && bid !== A.blogId()) {
          return json(res, 403, {
            ok: false,
            err: '这张图不是你这个博客上传的，不能在这里删。要用就先用着，它不会消失。',
          }), true;
        }
      }

      
      if (!b.force) {
        let refs = [];
        try { refs = A.findRefsTo(u) || []; } catch (e) { refs = []; }
        if (refs.length) return json(res, 409, { ok: false, refs }), true;
      }

      let r;
      try { r = MEDIA.moveToTrash(u, { blogId: A.blogId(), force: !!b.force }); } catch (e) {
        r = { ok: false, err: '删除失败：' + e.message };
      }
      if (!r.ok) return json(res, 400, { ok: false, err: r.err || '删除失败' }), true;
      return json(res, 200, {
        ok: true,
        id: r.id,
        trash: true,
        
        msg: '已移入回收站，30 天内可以在「回收站」里恢复',
      }), true;
    }

    
    if (action === 'media-restore' && req.method === 'POST') {
      const b = await readJson(req);
      const MEDIA = require('./media');
      const r = MEDIA.restore(Number(b.id || 0), { blogId: A.blogId() });
      if (!r.ok) return json(res, 400, r), true;
      return json(res, 200, { ok: true, msg: '已恢复到媒体库' }), true;
    }

    if (action === 'media-purge' && req.method === 'POST') {
      const b = await readJson(req);
      const MEDIA = require('./media');
      const r = MEDIA.purge(Number(b.id || 0), { blogId: A.blogId() });
      if (!r.ok) return json(res, 400, r), true;
      return json(res, 200, { ok: true, msg: '已彻底删除，不可恢复' }), true;
    }

    if (action === 'media-empty' && req.method === 'POST') {
      const MEDIA = require('./media');
      const n = MEDIA.emptyTrash({ blogId: A.blogId() });
      return json(res, 200, { ok: true, n, msg: '已清空 ' + n + ' 项，不可恢复' }), true;
    }

    
    if (action === 'media-backfill' && req.method === 'POST') {
      const MEDIA = require('./media');
      let up, site;
      try { up = MEDIA.backfill({ blogId: A.blogId(), source: 'upload', note: 'admin-backfill' }); } catch (e) { up = { added: 0, scanned: 0 }; }
      try { site = MEDIA.backfill({ blogId: 1, source: 'site', note: 'admin-backfill' }); } catch (e) { site = { added: 0, scanned: 0 }; }
      return json(res, 200, {
        ok: true,
        added: (up.added || 0) + (site.added || 0),
        scanned: (up.scanned || 0) + (site.scanned || 0),
        msg: (up.added || 0) + (site.added || 0) + ' 个文件补录进库，其余 ' +
          ((up.scanned || 0) + (site.scanned || 0)) + ' 个已在库里',
      }), true;
    }

    
    if (action === 'media-sweep' && req.method === 'POST') {
      const MEDIA = require('./media');
      const r = MEDIA.sweepOrphans({ blogId: A.blogId() });
      return json(res, 200, {
        ok: true, swept: r.swept, scanned: r.scanned,
        msg: '扫了 ' + r.scanned + ' 个文件，' + r.swept + ' 个无记录 → 已移入回收站',
      }), true;
    }

    
    if (action === 'release' && req.method === 'POST') {
      const b = await readJson(req);
      const act = String(b.action || '');
      if (!['status', 'check', 'push', 'bump', 'info', 'history', 'rollback'].includes(act)) {
        return json(res, 400, { ok: false, err: '不支持的 action' }), true;
      }
      const token = String(D.opt('release.token', '') || '').trim();
      if (!token) return json(res, 503, { ok: false, err: '还没配发布令牌（服务器上的 release.token）' }), true;

      const payload = { action: act };
      if (b.module) payload.module = String(b.module).slice(0, 40);
      if (b.only) payload.only = String(b.only).slice(0, 200);
      if (b.from) payload.from = String(b.from).slice(0, 20);
      if (b.limit) payload.limit = Number(b.limit) || 30;
      if (b.dry) payload.dry = true;
      payload.by = String((me.nickname || me.username) || ('uid' + (me.id || 0))).slice(0, 40);

      const out = await new Promise(resolve => {
        const u = new URL(String(process.env.RELEASE_DAEMON || 'http://release-daemon:3499') + '/run');
        const mod = u.protocol === 'https:' ? require('https') : require('http');
        const body = Buffer.from(JSON.stringify(payload));
        const rq = mod.request({
          method: 'POST', hostname: u.hostname, port: u.port, path: u.pathname,
          timeout: 10 * 60 * 1000,
          headers: {
            'content-type': 'application/json',
            'content-length': body.length,
            'x-release-token': token,
          },
        }, rs => {
          let d = '';
          rs.setEncoding('utf8');
          rs.on('data', c => { d += c; });
          rs.on('end', () => {
            try { resolve({ code: rs.statusCode, j: JSON.parse(d) }); }
            catch (e) { resolve({ code: rs.statusCode, j: { ok: false, err: '发布服务返回了非 JSON' } }); }
          });
        });
        rq.on('timeout', () => { rq.destroy(); resolve({ code: 504, j: { ok: false, err: '发布服务超时' } }); });
        rq.on('error', e => resolve({ code: 502, j: { ok: false, err: '连不上发布服务：' + e.message } }));
        rq.end(body);
      });

      
      if (act === 'push' || act === 'rollback' || act === 'bump') {
        try {
          require('./audit').log({
            me, ip: String(req.socket && req.socket.remoteAddress || ''),
            action: 'release.' + act,
            target: payload.only || payload.module || '',
            detail: (out.j && out.j.ok ? '成功' : '失败') + (payload.only ? ' → ' + payload.only : ''),
          });
        } catch (e) {  }
      }

      return json(res, out.code || 200, out.j || { ok: false }), true;
    }

    
    if (action === 'ai/suggest' && req.method === 'POST') {
      const AI = require('./ai-assist');
      if (!AI.enabled()) return json(res, 404, { ok: false, err: '没有这个功能' }), true;
      if (!aiLimitOk(me)) {
        return json(res, 429, { ok: false, err: 'AI 用得有点密，等几分钟再来（草稿没动）。' }), true;
      }
      const b = await readJson(req);
      const r = await AI.suggest({
        kind: String(b.kind || 'continue'),
        title: String(b.title || ''),
        draft: String(b.draft || ''),
        n: Number(b.n) || 3,
      });
      
      if (!r.ok) {
        const code = /慢/.test(r.err || '') ? 504 : 502;
        return json(res, code, { ok: false, err: r.err }), true;
      }
      return json(res, 200, { ok: true, items: r.items, kind: r.kind, ms: r.ms }), true;
    }

    if (action === 'preview' && req.method === 'POST') {
      const b = await readJson(req);
      const md = require('./md');
      const html = md.render(String(b.md || '').slice(0, 400000));
      return json(res, 200, { ok: true, html }), true;
    }

    if (action === 'proxy-image' && req.method === 'POST') {
      const b = await readJson(req);
      const src = String(b.url || '');
      if (!/^https?:\/\//i.test(src)) return json(res, 400, { ok: false, err: 'bad url' }), true;
      let buf;
      try {
        buf = await fetchRemote(src);
      } catch (e) {
        console.error('[admin-api] proxy-image', src, e && e.message);
        return json(res, 502, { ok: false, err: '这个地址取不到图片' }), true;
      }
      const ext = sniffImage(buf);
      if (!ext) return json(res, 415, { ok: false, err: '远程地址不是图片' }), true;
      res.writeHead(200, {
        'content-type': 'image/' + ext === 'jpg' ? 'image/jpeg' : 'image/' + ext,
        'cache-control': 'no-store',
        'content-length': buf.length,
      });
      res.end(buf);
      return true;
    }

    return json(res, 404, { ok: false, err: 'no such action' }), true;
  } catch (e) {
    console.error('[admin-api]', action, e && e.message);
    return json(res, 500, { ok: false, err: e && e.message || 'error' }), true;
  }
}


module.exports = { handle, sniffImage, saveImage, sniffDoc, saveFile, MAX_IMG };
