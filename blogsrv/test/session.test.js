'use strict';

const assert = require('node:assert/strict');
const REQ_CTX = require('../lib/req-ctx');
const SESSION = require('../lib/session');

let n = 0;
function ok(label, cond, detail) {
  n++;
  if (!cond) { console.error('FAIL', label, detail || ''); process.exit(1); }
}

(async () => {
  // 本地会话：同请求多次 get 只解析一次，续期与 cookie 写回集中在 session module
  let userOfN = 0, slideN = 0, cookieN = 0;
  const LA = {
    db: () => ({}),
    userOf: () => { userOfN++; return { id: 7, username: 'laolv' }; },
    slideSession: () => { slideN++; return 'tok-new'; },
    cookieHeader: tok => { cookieN++; return 'lvlsess=' + tok + '; HttpOnly'; },
  };
  SESSION.init({ AUTH_LOCAL: true, LA, cookieDomain: () => '.laolv.org' });

  const req = { headers: { cookie: 'lvlsess=tok-old' } };
  const res = { headersSent: false, setHeader: (k, v) => { res[k] = v; } };
  await REQ_CTX.run({ req, res }, async () => {
    const a = await SESSION.get(req);
    const b = await SESSION.get(req);
    ok('S1 同一用户', a.id === 7 && b.id === 7);
    ok('S2 userOf 只调一次', userOfN === 1, String(userOfN));
    ok('S3 slideSession 只调一次', slideN === 1, String(slideN));
    ok('S4 cookie 写回只调一次', cookieN === 1 && res['Set-Cookie'] === 'lvlsess=tok-new; HttpOnly');

    SESSION.clear(req);
    const c = await SESSION.get(req);
    ok('S5 clear 后重新解析', c.id === 7 && userOfN === 2);
  });

  // 远程会话：同请求并发 get 只发一次探测
  let probeN = 0;
  SESSION.init({
    AUTH_LOCAL: false,
    ACCOUNTD: 'http://127.0.0.1:1',
    getSessionPath: () => '',
    probeSessionPath: async () => { probeN++; return { loggedIn: true, user: { id: 9 } }; },
    applyRoster: u => u,
  });
  const req2 = { headers: { cookie: 'lvsess=abc' } };
  const res2 = { headersSent: false, setHeader: () => {} };
  await REQ_CTX.run({ req: req2, res: res2 }, async () => {
    const [a, b] = await Promise.all([SESSION.get(req2), SESSION.get(req2)]);
    ok('S6 并发 get 返回同一用户', a.id === 9 && b.id === 9);
    ok('S7 远程探测只发一次', probeN === 1, String(probeN));
  });

  console.log(`session locality 全部通过: ${n} 项`);
})().catch(e => { console.error(e); process.exit(1); });
