'use strict';


const C = require('./corp');
const V = require('./corp-views');
const D = require('./db');
const R = require('./route');


function isOn() {
  try { return require('./installed').has('corp'); } catch (e) { return false; }
}


const PFX = {};
for (const [type, seg] of Object.entries(C.SEG)) PFX[seg] = type;


function match(pathname, opts) {
  if (!isOn()) return null;
  
  if (!((opts && opts.company) || isCorpLayout())) return null;

  const segs = String(pathname || '').split('/').filter(s => s !== '');
  
  if (!segs.length) {
    
    let channelHome = false;
    try { channelHome = String(D.opt('corp.channel_home', '0') || '0') === '1'; } catch (e) { channelHome = false; }
    if (channelHome && !(opts && opts.noChannel)) return { kind: 'corp_channel' };

    let demoHome = false;
    try { demoHome = String(D.opt('corp.demo_home', '0') || '0') === '1'; } catch (e) { demoHome = false; }
    if (demoHome) return { kind: 'corp_demo_index' };
    return { kind: 'corp_home' };
  }

  const head = segs[0].toLowerCase();

  
  if (head === 'company') {
    if (segs.length !== 1) return { kind: '404' };
    let ch = false;
    try { ch = String(D.opt('corp.channel_home', '0') || '0') === '1'; } catch (e) { ch = false; }
    return ch ? { kind: 'corp_redirect', location: R.prefix('') + '/' } : { kind: 'corp_channel' };
  }

  
  if (head === 'home') {
    if (segs.length !== 1) return { kind: '404' };
    let ch = false;
    try { ch = String(D.opt('corp.channel_home', '0') || '0') === '1'; } catch (e) { ch = false; }
    return ch ? { kind: 'corp_home' } : { kind: 'corp_redirect', location: R.prefix('') + '/' };
  }

  
  if (head === 'demo') {
    const CT = require('./corp-theme');
    if (segs.length === 1) return { kind: 'corp_demo_index' };

    const want = String(segs[1] || '').toLowerCase();
    
    if (!CT.THEMES.some(t => t.key === want)) return { kind: '404' };

    const rest = '/' + segs.slice(2).join('/');
    const inner = match(rest, { ...(opts || {}), noChannel: true });
    if (!inner || String(inner.kind || '') === '404') return { kind: '404' };
    return { ...inner, demoTheme: want };
  }

  if (head === 'contact') {
    
    if (segs.length === 1) return { kind: 'corp_contact', preset: '' };
    if (segs.length === 2) {
      const key = String(segs[1] || '').toLowerCase();
      
      const real = key === 'message' ? 'contact' : key;
      if (/^[a-z][a-z0-9_-]{0,20}$/.test(real)) {
        return { kind: 'corp_form', formKey: real, preset: '' };
      }
      return { kind: '404' };
    }
    return { kind: '404' };
  }
  if (head === 'inquiry') return { kind: 'corp_inquiry' };

  const type = PFX[head];
  if (!type) return null;

  
  if (segs.length === 1) return { kind: 'corp_list', corpType: type, page: 1 };

  const last = segs[segs.length - 1];
  if (segs.length === 2 && /\.html$/i.test(last)) {
    return { kind: 'corp_single', corpType: type, slug: last.slice(0, -5) };
  }
  if (segs.length === 2 || (segs.length === 3 && segs[2] === '')) {
    
    const meta = safe(() => D.metaBySlug('category', segs[1], 'zh'));
    if (meta) return { kind: 'corp_list', corpType: type, catId: meta.id, catSlug: segs[1], page: 1 };
    return { kind: '404' };
  }
  if (segs.length === 4 && segs[2] === 'page') {
    const meta = safe(() => D.metaBySlug('category', segs[1], 'zh'));
    return { kind: 'corp_list', corpType: type, catId: meta ? meta.id : 0, catSlug: segs[1], page: Math.max(1, Number(segs[3]) || 1) };
  }
  return { kind: '404' };
}

function safe(fn) { try { return fn(); } catch (e) { return null; } }


function isCorpLayout() {
  try {
    if (String(D.opt('site.kind', '') || '') === 'corp') return true;
    
    const lay = String(D.opt('blog.layout', '') || '');
    
    if (lay && require('./theme-css').isCorp(lay)) return true;
    
    const I = require('./installed');
    if (I.has('corp') && !I.has('blog')) return true;
    return false;
  } catch (e) { return false; }
}


function render(route, lang, url, ctx) {
  if (!route || !String(route.kind || '').startsWith('corp_')) return null;

  
  if (/^corp_(home|contact|form|list|single|demo_index)$/.test(String(route.kind))) {
    try {
      const P = require('./plugins');
      const st = P.state('simple-stat');
      if (st && st.enabled) {
        
        const p = String((url && url.pathname) || (ctx && ctx.pathname) || '/');
        require('../plugins/simple-stat').hit(p);
      }
    } catch (e) {  }
  }
  
  const T = require('./corp-theme');
  
  const lay = route.demoTheme ? T.layoutOf(route.demoTheme) : T.layout();
  const base = { ...ctx, lang, layout: lay };

  
  const DD = route.demoTheme ? require('./corp-demo') : null;
  const demoBar = DD ? DD.bar(lay) : '';

  
  const finish = (r) => {
    if (!r || typeof r !== 'object') return r;
    r.layout = lay;
    if (!DD) return r;
    
    r.body = DD.rebase(r.body, lay);
    
    r.body = demoBar + DD.GUARD + String(r.body || '');
    
    r.noindex = true;
    return r;
  };

  switch (route.kind) {
    case 'corp_demo_index': {
      const r = require('./corp-demo').indexPage(base);
      
      if (r && String((url && url.pathname) || (ctx && ctx.pathname) || '') === '/') {
        r.canonical = (ctx && ctx.origin ? ctx.origin : '') + '/';
      }
      return finish(r);
    }
    case 'corp_home':
      return finish(V.home(base));
    case 'corp_contact':
      return finish(V.contactPage({ ...base, preset: url.searchParams.get('p') || '' }));
    case 'corp_form': {
      
      const r = V.formPage({ ...base, url }, route.formKey);
      return finish(r || { kind: '404' });
    }
    case 'corp_list':
      return finish(V.listPage({ ...base, corpType: route.corpType, catId: route.catId || 0, page: route.page || 1 }));
    case 'corp_channel':
      
      return finish(require('./corp-channel').indexPage(base));
    case 'corp_redirect':
      
      return route.location ? { redirect: route.location, noindex: true } : { kind: '404' };
    case 'corp_single': {
      const it = C.bySlug(route.slug, route.corpType);
      if (!it) return { kind: '404' };
      return finish(V.singlePage({ ...base, item: it }));
    }
    default:
      return null;
  }
}




const FORM_FILE_MAX = 5 * 1024 * 1024;      
const FORM_FILE_TOTAL = 3;                  

function takeFiles(files, form) {
  const out = {};
  const want = new Set((form.fields || []).filter(fd => fd.type === 'file').map(fd => fd.k));
  if (!files || !files.length) return out;
  const A = require('./admin-api');
  let n = 0;
  for (const fl of files) {
    if (!fl.field || !fl.data || !fl.data.length) continue;
    
    if (!want.has(fl.field)) {
      throw new Error('「' + (fl.filename || '附件') + '」传错地方了：这张表不收附件，请刷新页面重填');
    }
    if (++n > FORM_FILE_TOTAL) break;
    if (fl.data.length > FORM_FILE_MAX) {
      throw new Error((fl.filename || '附件') + ' 超过 5MB');
    }
    const isImg = A.sniffImage(fl.data);
    const isDoc = isImg ? null : A.sniffDoc(fl.data, fl.filename);
    if (!isImg && !isDoc) {
      throw new Error('「' + (fl.filename || '附件') + '」格式不支持，只收 PDF 和图片');
    }
    const saved = isImg ? A.saveImage(fl.data, isImg, '') : A.saveFile(fl.data, isDoc, '');
    out[fl.field] = saved.url;
  }
  return out;
}



function formPath(key) {
  const k = String(key || '');
  if (!k) return '/contact';
  return '/contact/' + (k === 'contact' ? 'message' : k);
}

function handleSubmit(req, res, url, body0, files) {
  const body = { ...(body0 || {}) };
  const form = String(body.form || 'inquiry');
  const f = safe(() => require('./corp').form(form));
  if (!f) return { redirect: '/contact?err=' + encodeURIComponent('表单不存在') };

  
  const rawBack = String(body.page || '');
  const back = /^\/[a-z]{0,3}\/?contact(\/[a-z][a-z0-9_-]{0,20})?(\?[!-~]*)?$/.test(rawBack)
    ? rawBack
    : formPath(form);
  
  try {
    const got = takeFiles(files, f);
    for (const [k, v] of Object.entries(got)) body[k] = v;
  } catch (e) {
    
    return { redirect: back + (back.includes('?') ? '&' : '?') + 'err=' + encodeURIComponent(e.message || '附件上传失败') };
  }

  const r = C.submit(form, body, {
    page: String(body.page || '').slice(0, 200),
    ip: String((req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket?.remoteAddress || ''),
    ua: String(req.headers['user-agent'] || ''),
  });
  if (!r.ok) {
    return { redirect: back + (back.includes('?') ? '&' : '?') + 'err=' + encodeURIComponent(r.err) };
  }
  
  return { redirect: back + (back.includes('?') ? '&' : '?') + 'sent=1' };
}

module.exports = { isOn, match, render, handleSubmit, PFX };
