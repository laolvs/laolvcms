'use strict';

// 同源校验唯一出口（server.js 各处 sameOrigin 共用）。
// 旧写法只比 `Origin.host === Host`：Host 是请求方可影响的头，伪造 Host: evil.com +
// Origin: http://evil.com 就能过。这里先要求 Host 在本站白名单内，再比 Origin/Referer。
const PUBLIC_ORIGIN = (process.env.PUBLIC_ORIGIN || '').replace(/\/$/, '');
const OWN_HOST = (() => {
  try { return new URL(PUBLIC_ORIGIN).hostname.toLowerCase(); } catch (e) { return ''; }
})();
const BACK_HOSTS = new Set(
  String(process.env.BACK_HOSTS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
);
const LOOP = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0']);

function bareHost(h) {
  return String(h || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/:\d+$/, '');
}

// Host 是否属于本站：主域及其子域、BACK_HOSTS、回环（健康检查/本机自测）
function hostAllowed(hostHeader) {
  const h = bareHost(hostHeader);
  if (!h) return false;
  if (LOOP.has(h)) return true;
  if (OWN_HOST && (h === OWN_HOST || h.endsWith('.' + OWN_HOST))) return true;
  for (const b of BACK_HOSTS) if (h === bareHost(b)) return true;
  return false;
}

function hostOfHeaderValue(v) {
  if (!v) return null;
  try { return new URL(String(v)).host.toLowerCase(); } catch (e) { return null; }
}

function sameOrigin(req) {
  const hdr = (req && req.headers) || {};
  const host = String(hdr.host || '').toLowerCase();
  if (!host || !hostAllowed(host)) return false;
  const o = hostOfHeaderValue(hdr.origin) || hostOfHeaderValue(hdr.referer);
  return !!o && o === host;
}

module.exports = { sameOrigin, hostAllowed, bareHost, OWN_HOST, BACK_HOSTS };
