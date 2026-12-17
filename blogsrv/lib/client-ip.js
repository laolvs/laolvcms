'use strict';

// 真实客户端 IP 唯一出口（server.js 与 lib/corp-route.js 共用）。
// 只信任来自本机/内网反代（Caddy / nginx）的连接上的 X-Real-IP / XFF 末位；
// 外网直连时忽略客户端自带的转发头（否则伪造 X-Real-IP 就能绕过限流、污染线索 IP）。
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
  const sock = String((req && req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
  if (isTrustedProxy(sock)) {
    // 生产 Caddy：header_up X-Real-IP {CF-Connecting-IP}（同时覆写 X-Forwarded-For）
    const xr = String((req && req.headers && req.headers['x-real-ip']) || '').trim();
    if (xr) return xr.replace(/^::ffff:/, '');
    const xff = String((req && req.headers && req.headers['x-forwarded-for']) || '')
      .split(',').map(s => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1];
    return sock;
  }
  return sock;
}

module.exports = { isTrustedProxy, clientIp };
