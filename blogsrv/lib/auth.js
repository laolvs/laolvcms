'use strict';

const http = require('http');
const https = require('https');
const { esc } = require('./md');
const T = require('./theme');
const L = require('./layout');
const I18N = require('./i18n');

const SITE_VERSION = String(process.env.BUILD_ID || '1');


const SITE = (() => {
  try {
    const D = require('./db');
    const n = String(D.opt('site.name', '') || '').trim();
    return n || '老吕';
  } catch (e) { return '老吕'; }
})();


const CH = require('./chrome');

const pathCache = new Map();


const SITE_HOST = String(process.env.PUBLIC_ORIGIN || '')
  .replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();

function postForm(base, path, body, cookie) {
  return new Promise(resolve => {
    const u = new URL(base + path);
    const mod = u.protocol === 'https:' ? https : http;
    const payload = JSON.stringify(body);
    const r = mod.request({
      method: 'POST',
      hostname: u.hostname,
      port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search,
      timeout: 6000,
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        accept: 'application/json',
        ...(cookie ? { cookie } : {}),
        ...(SITE_HOST ? { 'x-forwarded-host': SITE_HOST } : {}),
      },
    }, res => {
      let d = '';
      res.on('data', c => { d += c; });
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(d); } catch (e) {  }
        resolve({ status: res.statusCode, headers: res.headers, body: j, raw: d });
      });
    });
    r.on('timeout', () => { r.destroy(); resolve({ status: 0, headers: {}, body: null, raw: 'timeout' }); });
    r.on('error', e => resolve({ status: 0, headers: {}, body: null, raw: e.message }));
    r.write(payload);
    r.end();
  });
}

async function forward(kind, fields, accountd, reqCookie) {
  const action = kind === 'register' ? 'register' : kind === 'logout' ? 'logout' : 'login';
  const known = kind === 'logout' ? null : pathCache.get(action);
  const candidates = known ? [known] : ['/api/' + action, '/' + action];

  let last = null;
  for (const p of candidates) {
    const r = await postForm(accountd, p, fields, reqCookie);
    if (r.status !== 404) {
      if (kind !== 'logout') pathCache.set(action, p);
      const setCookie = r.headers['set-cookie'] || [];
      const ok = r.status >= 200 && r.status < 300 && r.body && r.body.ok !== false;
      return {
        ok,
        
        status: r.status,
        setCookie: Array.isArray(setCookie) ? setCookie : [setCookie],
        err: ok ? '' : ((r.body && r.body.err) || ('登录服务返回 ' + r.status)),
      };
    }
    last = r;
  }
  return { ok: false, status: last ? last.status : 0, setCookie: [], err: '账号服务不可用（' + (last ? last.status : 'no response') + '）' };
}


const CSS = `
:root{
--lblue:var(--brand,#3f81f0);--ldeep:var(--head-bg,var(--brand-deep,#2f6fdc));
--link:var(--ink,#14181d);--link2:var(--ink2,var(--ink-2,#454d57));
--link3:var(--ink3,var(--ink-3,#616a75));--lline:var(--line,#dfe3e9);
--lbg:var(--bg,#f0f3f7);--lcard:var(--panel,#fff);
--lbtn:var(--brand,#2f6fdc);--lbtnh:var(--brand-deep,#2a63c9);
--lerr:#b3261e;--lerrbg:#fdecea;
--font:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif}
*{box-sizing:border-box}
html,body{scrollbar-width:none;-ms-overflow-style:none}
html::-webkit-scrollbar,body::-webkit-scrollbar{width:0;height:0;display:none}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;
background:var(--lbg);color:var(--link);font-size:16px;line-height:1.7;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif;
-webkit-font-smoothing:antialiased}
.wrap{flex:1;display:flex;align-items:center;justify-content:center;padding:32px 16px 56px}
.card{width:100%;max-width:392px;background:var(--lcard);border:1px solid var(--lline);
border-radius:10px;box-shadow:0 10px 28px -14px rgba(20,32,42,.22);padding:28px 28px 24px}
h1{margin:0 0 6px;font-size:21px;line-height:1.35;letter-spacing:-.01em}
.sub{margin:0 0 20px;font-size:13.5px;color:var(--link3)}
.opt{font-weight:400;color:var(--link3);font-size:13px}
label{display:block;margin:0 0 14px;font-size:13px;font-weight:700;color:var(--link2)}
input{display:block;width:100%;margin-top:5px;padding:9px 11px;border:1px solid var(--lline);
border-radius:5px;font:inherit;font-size:16px;background:#fff;color:var(--link)}
input:focus{outline:none;border-color:var(--lblue);box-shadow:0 0 0 3px rgba(63,129,240,.13)}
button{width:100%;height:40px;margin-top:4px;border:0;border-radius:5px;
background:var(--lbtn);color:#fff;font:inherit;font-size:15px;font-weight:700;cursor:pointer}
button:hover{background:var(--lbtnh)}
button:disabled{opacity:.6;cursor:not-allowed}
.err{margin:0 0 16px;padding:9px 12px;border-radius:5px;background:var(--lerrbg);
border:1px solid #f3c9c5;color:#8e1f19;font-size:13.5px}
.alt{margin:16px 0 0;font-size:13.5px;color:var(--link3);text-align:center}
.alt a{color:var(--brand-ink,#1f6ad4)}
.foot{padding:0 16px 28px;text-align:center;font-size:13px;color:var(--link3,#78828e)}
`;

function page(o) {
  const isReg = o.kind === 'register';
  
  const lang = o.lang || I18N.DEFAULT;
  const tr = k => I18N.t(lang, k);
  const title = tr(isReg ? 'auth.title_reg' : 'auth.title_login');
  const htmlLang = I18N.htmlLang(lang);
  const dir = I18N.isRtl(lang) ? ' dir="rtl"' : '';
  
  const sub = isReg ? String(o.sub || '').trim().slice(0, 20) : '';
  const subAsUser = /^[a-zA-Z0-9_-]{3,20}$/.test(sub) ? sub : '';
  const subAsNick = subAsUser ? '' : sub;
  return `<!DOCTYPE html>
<html lang="${esc(htmlLang)}"${dir}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · ${esc(SITE)}</title>
<meta name="robots" content="noindex">
<link rel="stylesheet" href="/tokens.css?v=${esc(SITE_VERSION)}">
<link rel="stylesheet" href="/shell.css?v=${esc(SITE_VERSION)}">
<style>${CH.css()}</style>
<style>${CSS}</style>
${T.boot()}<style>${T.inlineCss()}</style>
</head>
<body>
${L.header({ lang, path: '/login', pageType: 'login', loggedIn: false })}

<div class="wrap">
<form class="card" method="post" action="/${isReg ? 'register' : 'login'}?back=${esc(encodeURIComponent(o.back || '/'))}">
  <h1>${esc(title)}</h1>
  <p class="sub">${esc(tr(isReg ? 'auth.sub_reg' : 'auth.sub_login'))}</p>
  ${o.err ? `<div class="err">${esc(o.err)}</div>` : ''}

  ${/* ★ 把"想开的地址"原样带到 POST（2026-12-04 老吕：「用户查询了二级域名可用，
        注册成功之后，默认就应该开通刚刚查询过的二级域名博客」）。
        没有这个隐藏字段，服务端在注册成功那一刻就不知道他挑的是什么名字 ——
        只能事后再问一次，等于把一次注册拆成两步。
      ★ 传的是**原始值**（sub），不是上面那两个清洗过的变量：
        清洗是给输入框预填用的（决定填账号还是昵称），而"想开哪个地址"
        必须原样交到服务端去做正式的 SUB.check —— 在模板里判一次、
        在服务端再判一次，以服务端那次为准。模板里判过的结果不可信。 */''}
  ${isReg && sub ? `<input type="hidden" name="sub" value="${esc(sub)}">` : ''}

  <label for="u">${esc(tr(isReg ? 'auth.username' : 'auth.username_or_email'))}${isReg ? `<span class="opt">${esc(tr('auth.login_use'))}</span>` : ''}
    <input id="u" name="username" type="text" autocomplete="username"
           value="${esc(o.username || subAsUser)}" required autofocus>
  </label>
  <label for="p">${esc(tr('auth.password'))}${isReg ? `<span class="opt">${esc(tr('auth.pw_min8'))}</span>` : ''}
    <input id="p" name="password" type="password" autocomplete="${isReg ? 'new-password' : 'current-password'}" required>
  </label>
  ${isReg ? `<label for="e">${esc(tr('auth.email'))}<span class="opt">${esc(tr('auth.email_hint'))}</span>
    <input id="e" name="email" type="email" autocomplete="email" inputmode="email">
  </label>
  <label for="n">${esc(tr('auth.nick'))}<span class="opt">${esc(tr('auth.nick_hint'))}</span>
    <input id="n" name="nickname" type="text" autocomplete="nickname" maxlength="20"
           value="${esc(subAsNick)}">
  </label>` : ''}

  <button type="submit">${esc(title)}</button>

  <p class="alt">${isReg
    ? `${esc(tr('auth.have_account'))}<a href="/login?back=${esc(encodeURIComponent(o.back || '/'))}">${esc(tr('auth.go_login'))}</a>`
    : `${esc(tr('auth.no_account'))}<a href="/register?back=${esc(encodeURIComponent(o.back || '/'))}">${esc(tr('auth.go_reg'))}</a>`}</p>
</form>
</div>

<p class="foot">${esc(tr(isReg ? 'auth.foot_reg' : 'auth.foot_login'))}</p>
</body>
</html>`;
}

function pageWithError(o, err, username) {
  return page({ ...o, err, username });
}

const genericPath = new Map();

async function postApi(accountd, name, body, reqCookie) {
  const known = genericPath.get(name);
  const candidates = known ? [known] : ['/api/' + name, '/' + name];
  let last = null;
  for (const p of candidates) {
    const r = await postForm(accountd, p, body, reqCookie);
    if (r.status !== 404) {
      genericPath.set(name, p);
      return {
        ok: r.status >= 200 && r.status < 300 && !!(r.body && r.body.ok !== false),
        status: r.status,
        body: r.body,
        err: (r.body && r.body.err) || (r.status === 0 ? '账号服务连不上' : ''),
        setCookie: (r.headers['set-cookie'] || []),
      };
    }
    last = r;
  }
  return { ok: false, status: 0, body: null, err: '账号服务不可用（' + (last ? last.status : 'no response') + '）', setCookie: [] };
}

module.exports = { page, pageWithError, forward, postApi, paths: () => Object.fromEntries(pathCache) };
