'use strict';

// 会话解析与续期唯一出口（C3）：
// - 同一请求内通过 req-ctx.memo 只解析一次，AUTH_LOCAL=0 时避免 34 处重复远程往返；
// - 本地会话滑动续期与 Set-Cookie 写回集中在本 module，不再散落 ALS 反向写。
const REQ_CTX = require('./req-ctx');

let D = null;
function init(deps) { D = deps; }

function writeSlideCookie(req, token) {
  if (!token || !D || !D.LA || !D.cookieDomain) return;
  const r0 = REQ_CTX.currentRes();
  if (r0 && !r0.headersSent) r0.setHeader('Set-Cookie', D.LA.cookieHeader(token, D.cookieDomain()));
}

function localSession(req) {
  try {
    const LA = D.LA;
    const db = LA.db();
    const cookie = req.headers.cookie || '';
    const u = LA.userOf(db, cookie);
    // S0-3：滑动续期——剩余不足 6 天时续满 7 天，并顺手重发 Cookie（≤1 小时一次）
    if (u) {
      try { writeSlideCookie(req, LA.slideSession(db, cookie)); } catch (e) { }
    }
    return u;
  } catch (e) { return null; }
}

function sessionRaw(req) {
  if (D.AUTH_LOCAL) return Promise.resolve(localSession(req));
  return new Promise(resolve => {
    const cookie = req.headers.cookie || '';
    if (!cookie) return resolve(null);

    const sp = D.getSessionPath();
    if (sp) {
      const u = new URL(D.ACCOUNTD + sp);
      const mod = u.protocol === 'https:' ? D.https : D.http;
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

    D.probeSessionPath(cookie).then(j => resolve(j && j.loggedIn ? j.user : null));
  });
}

function get(req) {
  const p = REQ_CTX.memo('session', () => Promise.resolve(sessionRaw(req)));
  return D.applyRoster ? Promise.resolve(p).then(u => D.applyRoster(u)) : p;
}

function clear(req) { REQ_CTX.clearMemo(req, 'session'); }

module.exports = { init, get, clear, localSession, sessionRaw };
