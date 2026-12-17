'use strict';

// S1-1 出站请求统一出口：只允许 http/https，解析后拒绝内网/回环/链路本地/组播，
// 每一跳重定向都重新校验，超时与响应体大小封顶。
// 连接时直接用已校验过的 IP（防 DNS rebinding），Host/SNI 仍用原域名。
const http = require('http');
const https = require('https');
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

// 返回解析后的安全地址列表；不安全/解析失败返回 null
function resolveSafe(hostname) {
  return new Promise(resolve => {
    const h = String(hostname || '').replace(/^\[|\]$/g, '');
    if (!h) return resolve(null);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':')) {
      return resolve(isPrivateIp(h) ? null : [h]);
    }
    if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(h)) return resolve(null);
    dns.lookup(h, { all: true }, (err, addrs) => {
      if (err || !addrs || !addrs.length) return resolve(null);
      if (addrs.some(a => isPrivateIp(a.address))) return resolve(null);
      resolve(addrs.map(a => a.address));
    });
  });
}

function hostIsSafe(hostname) {
  return resolveSafe(hostname).then(a => !!a);
}

function fetchBuffer(urlStr, opts) {
  const o = opts || {};
  const maxBytes = Math.max(1024, Number(o.maxBytes) || 2 * 1024 * 1024);
  const timeout = Math.max(500, Number(o.timeout) || 5000);
  const maxRedirects = Number.isFinite(o.maxRedirects) ? o.maxRedirects : 3;
  const headers = Object.assign({
    'user-agent': 'Mozilla/5.0 (compatible; laolv-safe-fetch/1.0)',
    accept: '*/*',
  }, o.headers || {});

  function step(urlStr, redirects) {
    return new Promise((resolve, reject) => {
      if (redirects > maxRedirects) return reject(new Error('too many redirects'));
      let u;
      try { u = new URL(urlStr); } catch (e) { return reject(new Error('bad url')); }
      if (!/^https?:$/.test(u.protocol)) return reject(new Error('bad protocol'));
      if (u.username || u.password) return reject(new Error('bad url'));
      resolveSafe(u.hostname).then(addrs => {
        if (!addrs || !addrs.length) return reject(new Error('地址不可用'));
        const mod = u.protocol === 'https:' ? https : http;
        const hdrs = Object.assign({}, headers, { host: u.host });
        const req = mod.request({
          method: 'GET',
          host: addrs[0],
          port: u.port || (u.protocol === 'https:' ? 443 : 80),
          path: u.pathname + u.search,
          headers: hdrs,
          timeout,
          ...(u.protocol === 'https:' ? { servername: u.hostname } : {}),
        }, res => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            let next;
            try { next = new URL(res.headers.location, u).toString(); } catch (e) { return reject(new Error('bad redirect')); }
            res.destroy();
            return step(next, redirects + 1).then(resolve, reject);
          }
          if (res.statusCode !== 200) { res.resume(); return reject(new Error('http ' + res.statusCode)); }
          const chunks = [];
          let n = 0;
          res.on('data', c => {
            n += c.length;
            if (n > maxBytes) { req.destroy(); reject(new Error('body too large')); return; }
            chunks.push(c);
          });
          res.on('end', () => resolve({ buf: Buffer.concat(chunks), headers: res.headers, url: u.toString() }));
          res.on('error', reject);
        });
        req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
        req.on('error', reject);
        req.end();
      }, () => reject(new Error('地址不可用')));
    });
  }
  return step(urlStr, 0);
}

module.exports = { isPrivateIp, hostIsSafe, resolveSafe, fetchBuffer };
