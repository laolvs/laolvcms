'use strict';

// accountd 入口防务端到端回归：Host 白名单、OPTIONS 预检白名单、安全头。
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');

function raw(method, urlPath, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT_NOW, path: urlPath, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}
let PORT_NOW = 0;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

(async () => {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accountd-edge-'));
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      DB_FILE: path.join(dir, 'account.db'),
      PUBLIC_ORIGIN: 'https://laolv.org',
      SSO_ORIGINS: 'https://xuecha.org',
      RATE_GATE: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errOut = '';
  child.stderr.on('data', d => { errOut += d.toString(); });

  PORT_NOW = port;
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await raw('GET', '/api/health');
      if (r.status === 200) { ready = true; break; }
    } catch (e) { }
    await new Promise(r => setTimeout(r, 100));
  }
  if (!ready) {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error('accountd 启动失败: ' + errOut.slice(0, 400));
  }

  let n = 0;
  const ok = (label, cond, detail) => {
    n++;
    if (!cond) throw new Error('FAIL ' + label + ' ' + (detail || ''));
  };

  try {
    let r = await raw('GET', '/api/health', { host: 'evil.com' });
    ok('E1 伪造 Host → 421', r.status === 421, 'HTTP ' + r.status);

    r = await raw('GET', '/api/health');
    ok('E2 正常 Host → 200', r.status === 200, 'HTTP ' + r.status);
    ok('E3 安全响应头齐全', r.headers['x-content-type-options'] === 'nosniff'
      && r.headers['x-frame-options'] === 'SAMEORIGIN'
      && /frame-ancestors/.test(r.headers['content-security-policy'] || ''));

    r = await raw('OPTIONS', '/api/login', { origin: 'https://evil.com', 'access-control-request-method': 'POST' });
    ok('E4 OPTIONS 任意 Origin 不反射', r.status === 204
      && !r.headers['access-control-allow-origin']
      && !r.headers['access-control-allow-credentials'],
      JSON.stringify(r.headers));

    r = await raw('OPTIONS', '/api/login', { origin: 'https://stat.laolv.org', 'access-control-request-method': 'POST' });
    ok('E5 OPTIONS 白名单 Origin 带凭据', r.status === 204
      && r.headers['access-control-allow-origin'] === 'https://stat.laolv.org'
      && r.headers['access-control-allow-credentials'] === 'true');

    r = await raw('GET', '/api/health', { origin: 'https://xuecha.org' });
    ok('E6 SSO 白名单实际响应带 CORS', r.headers['access-control-allow-origin'] === 'https://xuecha.org');

    r = await raw('GET', '/api/health', { origin: 'https://evil.com' });
    ok('E7 非白名单实际响应不带 CORS', !r.headers['access-control-allow-origin']);

    console.log(`accountd edge 全部通过: ${n} 项`);
  } finally {
    child.kill();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { }
  }
})().catch(e => { console.error(e); process.exit(1); });
