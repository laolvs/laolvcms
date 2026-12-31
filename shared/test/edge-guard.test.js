'use strict';

const assert = require('node:assert/strict');
const G = require('../edge-guard');

let n = 0;
function ok(label, cond, detail) {
  n++;
  if (!cond) { console.error('FAIL', label, detail || ''); process.exit(1); }
}

const OPTS = {
  ownHost: 'laolv.org',
  backHosts: ['bbs.laolv.org', 'accountd'],
  extraHosts: ['laolv.org'],
};

// Host 白名单与同源
ok('H1 主域放行', G.hostAllowed('laolv.org', OPTS));
ok('H2 子域放行', G.hostAllowed('stat.laolv.org', OPTS));
ok('H3 回环放行', G.hostAllowed('127.0.0.1:3200', OPTS));
ok('H4 BACK_HOSTS 放行', G.hostAllowed('bbs.laolv.org', OPTS));
ok('H5 伪造 Host 拒绝', !G.hostAllowed('evil.com', OPTS));
ok('H6 伪造后缀域拒绝', !G.hostAllowed('evil-laolv.org', OPTS));
ok('H7 同源通过', G.sameOrigin({ headers: { host: 'stat.laolv.org', origin: 'https://stat.laolv.org' } }, OPTS));
ok('H8 参考头同源通过', G.sameOrigin({ headers: { host: 'stat.laolv.org', referer: 'https://stat.laolv.org/admin' } }, OPTS));
ok('H9 伪造 Host + Origin 拒绝', !G.sameOrigin({ headers: { host: 'evil.com', origin: 'https://evil.com' } }, OPTS));
ok('H10 跨站 Origin 拒绝', !G.sameOrigin({ headers: { host: 'stat.laolv.org', origin: 'https://evil.com' } }, OPTS));

// 可信 IP 出口
const fakeHdr = {
  socket: { remoteAddress: '203.0.113.9' },
  headers: { 'cf-connecting-ip': '1.2.3.4', 'x-real-ip': '5.6.7.8',
    'x-forwarded-for': '9.9.9.9', 'x-forwarded-proto': 'https' },
};
ok('I1 外网直连忽略伪造转发头', G.clientIp(fakeHdr, { trustForwarded: true }) === '203.0.113.9');
ok('I2 外网直连忽略伪造 X-Forwarded-Proto', !G.isHttps(fakeHdr, { trustForwarded: true }));
const proxyHdr = {
  socket: { remoteAddress: '127.0.0.1' },
  headers: { 'x-real-ip': '5.6.7.8', 'x-forwarded-for': '9.9.9.9', 'x-forwarded-proto': 'https' },
};
ok('I3 可信反代采信 X-Real-IP', G.clientIp(proxyHdr, { trustForwarded: true }) === '5.6.7.8');
ok('I4 可信反代采信 X-Forwarded-Proto', G.isHttps(proxyHdr, { trustForwarded: true }));
ok('I5 未开启 trustForwarded 一律取 socket', G.clientIp(proxyHdr, { trustForwarded: false }) === '127.0.0.1');
const cfHdr = {
  socket: { remoteAddress: '::ffff:172.17.0.2' },
  headers: { 'cf-connecting-ip': '1.2.3.4', 'x-real-ip': '5.6.7.8' },
};
ok('I6 cfFirst 保持采集口径', G.clientIp(cfHdr, { trustForwarded: true, cfFirst: true }) === '1.2.3.4');

// Location 与回跳
ok('L1 中文路径编码', G.asciiLoc('/tag/怎么泡茶') === '/tag/%E6%80%8E%E4%B9%88%E6%B3%A1%E8%8C%B6');
ok('L2 已有 %XX 不二次编码', G.asciiLoc('/tag/%E6%80%8E') === '/tag/%E6%80%8E');
ok('L3 拒绝协议相对回跳', G.safeBack('//evil.com', '/admin') === '/admin');
ok('L4 拒绝反斜杠回跳', G.safeBack('/\\evil.com', '/admin') === '/admin');
ok('L5 拒绝引号与空白', G.safeBack("/admin';alert(1)", '/admin') === '/admin');
ok('L6 合法站内回跳保留', G.safeBack('/admin?p=src-overview&r=today', '/') === '/admin?p=src-overview&r=today');

// CORS 预检与实际响应共用白名单
const CORS = { allowedOrigins: ['.laolv.org', 'xuecha.org'], allowCredentials: true };
ok('C1 白名单内预检带凭据', G.corsHeaders({ headers: { origin: 'https://stat.laolv.org' } }, CORS, true)
  ['Access-Control-Allow-Origin'] === 'https://stat.laolv.org');
ok('C1b 裸域 apex 也命中 .laolv.org 白名单', G.corsHeaders({ headers: { origin: 'https://laolv.org' } }, CORS, true)
  ['Access-Control-Allow-Origin'] === 'https://laolv.org');
ok('C2 任意 Origin 不再反射', !('Access-Control-Allow-Origin' in
  G.corsHeaders({ headers: { origin: 'https://evil.com' } }, CORS, true)));
ok('C3 任意 Origin 无 Allow-Credentials', !('Access-Control-Allow-Credentials' in
  G.corsHeaders({ headers: { origin: 'https://evil.com' } }, CORS, true)));
ok('C4 allowAny 无凭据保持 *', G.corsHeaders({ headers: { origin: 'https://any.example' } },
  { allowAny: true }, true)['Access-Control-Allow-Origin'] === '*');

// 统一限流
const RG = G.createRateGate({
  rules: [
    { id: 'r', methods: ['POST'], re: /^\/api\/x/, limit: 2, win: 10000 },
    { id: 'a', methods: ['GET'], re: /^\/admin-api\//, limit: 3, win: 10000, anon: 1 },
  ],
  anonCookieRe: /(?:^|;\s*)(lvsess|lvlsess)=/,
});
const rq = (ip, method, path, cookie) => ({ method, url: path, headers: { cookie: cookie || '' } });
const t0 = 1000000;
ok('R1 首次放行', RG.check(rq('1.1.1.1', 'POST', '/api/x'), '/api/x', '1.1.1.1', t0) === null);
ok('R2 第二次放行', RG.check(rq('1.1.1.1', 'POST', '/api/x'), '/api/x', '1.1.1.1', t0 + 1) === null);
const r3 = RG.check(rq('1.1.1.1', 'POST', '/api/x'), '/api/x', '1.1.1.1', t0 + 2);
ok('R3 超限返回 429 信息', r3 && r3.rule === 'r' && r3.retryAfter > 0, JSON.stringify(r3));
ok('R4 按 IP 分桶互不影响', RG.check(rq('2.2.2.2', 'POST', '/api/x'), '/api/x', '2.2.2.2', t0 + 2) === null);
ok('R5 anon 档匿名首过、第二次即拦', RG.check(rq('3.3.3.3', 'GET', '/admin-api/home'), '/admin-api/home', '3.3.3.3', t0) === null
  && RG.check(rq('3.3.3.3', 'GET', '/admin-api/home'), '/admin-api/home', '3.3.3.3', t0 + 1) !== null);
ok('R6 anon 档带 cookie 放宽到 3 次', RG.check(rq('4.4.4.4', 'GET', '/admin-api/home', 'lvsess=abc'), '/admin-api/home', '4.4.4.4', t0) === null
  && RG.check(rq('4.4.4.4', 'GET', '/admin-api/home', 'lvsess=abc'), '/admin-api/home', '4.4.4.4', t0 + 1) === null
  && RG.check(rq('4.4.4.4', 'GET', '/admin-api/home', 'lvsess=abc'), '/admin-api/home', '4.4.4.4', t0 + 2) === null);

// 键空间溢出不清半数
const RG2 = G.createRateGate({
  maxKeys: 10,
  rules: [{ id: 'k', methods: ['GET'], re: /^\/x/, limit: 1, win: 10000 }],
});
for (let i = 0; i < 20; i++) RG2.check(rq('', 'GET', '/x'), '/x', 'ip-' + i, t0);
ok('R7 溢出后保留 >=90% 桶（不清半数）', RG2.stats(t0).keys >= 9, String(RG2.stats(t0).keys));

// 匿名页面缓存
const PC = G.createPageCache({
  max: 50, ttlSec: 60,
  pathAllowed: p => !p.startsWith('/admin'),
  keyOf: (req, p) => p,
});
ok('P1 路径策略生效', PC.pathAllowed('/') && !PC.pathAllowed('/admin'));
PC.set('/a', { body: 'A' });
ok('P2 命中缓存', PC.get('/a') && PC.get('/a').body === 'A');
for (let i = 0; i < 50; i++) PC.set('/p' + i, { body: 'P' + i });
ok('P3 有界 LRU 淘汰最久未用', PC.get('/a') === null && PC.stats().size === 50);
PC.clear();
ok('P4 版本号失效', PC.get('/c') === null);
PC.set('/a', { body: 'A2' });
PC.clear();
PC.set('/a', { body: 'A3' });
ok('P5 并发旧渲染回填被丢弃', PC.get('/a').body === 'A3');

console.log(`edge-guard 全部通过: ${n} 项`);
