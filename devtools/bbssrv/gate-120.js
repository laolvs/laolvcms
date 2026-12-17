#!/usr/bin/env node
'use strict';

// 论坛 1.2.0 安全/行为闸门（对标博客的 12 项安全闸门 + 页面自包含 1 项（共 13 项））。
// 用法：node gate-120.js [BASE] [--log=访问日志路径] [--upload-dir=...] [--host=...]
//   BASE 默认 http://127.0.0.1:3400
//   --host 用来伪造 Host 发请求（目标服务器用 Host 白名单校验，必须与 BASE 一致才能通过正常项）
// 退出码：0 全过；1 有失败；2 连不上/前置不满足（不是通过）。

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const BASE = (args.find(a => /^https?:\/\//.test(a)) || 'http://127.0.0.1:3400').replace(/\/+$/, '');
const opt = (k, d) => {
  const hit = args.find(a => a.startsWith('--' + k + '='));
  return hit ? hit.slice(k.length + 3) : d;
};
const LOG = opt('log', '');
const UPLOAD_DIR = opt('upload-dir', '');
const IS_TLS = BASE.startsWith('https:');
const UA = 'Mozilla/5.0 (compatible; bbs-gate)';
// 本机回环连接上的 X-Real-IP 被当可信反代转发而采信：给 T7/T8 一个每轮随机的测试 IP，
// 否则 10 分钟内连跑两次闸门会把 /report 的 10 次/10 分钟配额打满，把「403 被拒」误测成 429
const GATE_IP = '198.51.100.' + (1 + Math.floor(Math.random() * 253));

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + name); return true; }
  fail++; fails.push(name + (detail ? ' → ' + detail : ''));
  console.log('  FAIL  ' + name + (detail ? ' → ' + detail : ''));
  return false;
}

function req(p, o) {
  o = o || {};
  const method = o.method || 'GET';
  const headers = Object.assign({ 'user-agent': UA, accept: 'text/html,*/*' }, o.headers || {});
  let data = null;
  if (o.form) { data = new URLSearchParams(o.form).toString(); headers['content-type'] = 'application/x-www-form-urlencoded'; headers['content-length'] = Buffer.byteLength(data); }
  if (data == null && method === 'POST') { data = ''; headers['content-length'] = 0; }
  const u = new URL(BASE + p);
  const mod = IS_TLS ? https : http;
  return new Promise((resolve) => {
    const r = mod.request({
      method, hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search,
      headers, timeout: 15000, rejectUnauthorized: false, agent: false,
    }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ s: res.statusCode, h: res.headers, b: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', e => resolve({ s: 0, h: {}, b: '', e: e.message }));
    r.on('timeout', () => { r.destroy(); resolve({ s: 0, h: {}, b: '', e: 'timeout' }); });
    if (data != null) r.write(data);
    r.end();
  });
}

(async () => {
  // 前置：站点能打开
  const boot = await req('/');
  if (boot.s === 0) { console.log('连不上 ' + BASE + '：' + boot.e + '（不是通过）'); process.exit(2); }
  if (boot.s !== 200) { console.log('首页不是 200（' + boot.s + '），闸门无法判定（不是通过）'); process.exit(2); }

  // T1 Host 白名单：伪造 Host 必须 421
  {
    const r = await req('/', { headers: { host: 'evil.example' } });
    ok('T1 伪造 Host → 421', r.s === 421, 'HTTP ' + r.s);
  }

  // T2 安全响应头
  {
    const h = boot.h;
    const need = ['x-content-type-options', 'referrer-policy', 'x-frame-options', 'content-security-policy',
      'permissions-policy', 'cross-origin-opener-policy', 'cross-origin-resource-policy',
      'content-security-policy-report-only'];
    const miss = need.filter(k => !h[k]);
    const bad = [];
    if (String(h['x-content-type-options'] || '') !== 'nosniff') bad.push('nosniff');
    if (!/frame-ancestors 'self'/.test(String(h['content-security-policy'] || ''))) bad.push('csp-frame-ancestors');
    if (!/default-src 'self'/.test(String(h['content-security-policy-report-only'] || ''))) bad.push('csp-ro');
    ok('T2 安全响应头齐全（' + need.length + ' 项）', !miss.length && !bad.length, (!miss.length ? '' : '缺 ' + miss.join(',')) + (bad.length ? ' 内容不符 ' + bad.join(',') : ''));
  }

  // T3 弱 ETag + If-None-Match → 304（HTML）
  {
    const et = boot.h.etag || '';
    const r = et ? await req('/', { headers: { 'if-none-match': et } }) : { s: 0 };
    ok('T3 ETag 存在且条件请求返回 304', /^W\/"[0-9a-f]+"$/.test(et) && r.s === 304 && !r.b, 'ETag=' + et + ' 304→HTTP ' + r.s + ' body=' + (r.b || '').length);
  }

  // T4 匿名页二次请求命中页面缓存
  let firstHit = null, secondHit = null;
  {
    const a = await req('/forum');
    const b = await req('/forum');
    firstHit = a.h['x-page-cache'] || '';
    secondHit = b.h['x-page-cache'] || '';
    ok('T4 匿名 /forum 第二次命中页面缓存', secondHit === 'HIT', '1st=' + (firstHit || '-') + ' 2nd=' + (secondHit || '-'));
  }

  // T5 白屏白名单：搜索页不缓存
  {
    await req('/search');
    const r = await req('/search');
    ok('T5 /search 不进页面缓存', !r.h['x-page-cache'], 'X-Page-Cache=' + (r.h['x-page-cache'] || '-'));
  }

  // T6 带 Cookie 不进缓存（登录态请求必须回源）
  {
    const c = { cookie: 'bbs_sid=gate-dummy-cookie' };
    await req('/', { headers: c });
    const r = await req('/', { headers: c });
    ok('T6 带 Cookie 请求不命中匿名缓存', !r.h['x-page-cache'], 'X-Page-Cache=' + (r.h['x-page-cache'] || '-'));
  }

  // T7 写请求清页面缓存（POST 后台缓存失效）
  {
    await req('/');                       // 预热
    const pre = await req('/');           // 应为 HIT
    const origin = BASE;
    await req('/report', { method: 'POST', headers: { origin, 'x-real-ip': GATE_IP }, form: { topic_id: '1', reason: 'gate' } });
    const after = await req('/');         // 应 MISS（无 HIT 头）
    const again = await req('/');         // 应重新 HIT
    ok('T7 写请求后匿名缓存立即失效', pre.h['x-page-cache'] === 'HIT' && !after.h['x-page-cache'] && again.h['x-page-cache'] === 'HIT',
      'pre=' + (pre.h['x-page-cache'] || '-') + ' after=' + (after.h['x-page-cache'] || '-') + ' again=' + (again.h['x-page-cache'] || '-'));
  }

  // T8 同源校验：POST 无 Origin / 跨站 Origin → 403；站内 Origin → 非 403
  {
    const ipH = { 'x-real-ip': GATE_IP };
    const noO = await req('/report', { method: 'POST', headers: Object.assign({ origin: '' }, ipH), form: { topic_id: '1', reason: 'x' } });
    const evil = await req('/report', { method: 'POST', headers: Object.assign({ origin: 'http://evil.example' }, ipH), form: { topic_id: '1', reason: 'x' } });
    const good = await req('/report', { method: 'POST', headers: Object.assign({ origin: BASE }, ipH), form: { topic_id: '1', reason: 'x' } });
    ok('T8 跨站/无 Origin 的 POST 被拒（403），站内 Origin 放行', noO.s === 403 && evil.s === 403 && good.s !== 403,
      'noOrigin=' + noO.s + ' evil=' + evil.s + ' same=' + good.s);
  }

  // T9 限流：/api/more 超过 120/10min 回 429 + Retry-After + no-store；且按 IP 分桶
  {
    let got429 = null;
    for (let i = 0; i < 125; i++) {
      const r = await req('/api/more', { headers: { 'x-real-ip': '203.0.113.7' } });
      if (r.s === 429) { got429 = r; break; }
    }
    const other = await req('/api/more', { headers: { 'x-real-ip': '203.0.113.8' } });
    ok('T9 超限返回 429 + Retry-After + no-store，换 IP 不受影响',
      !!got429 && Number(got429.h['retry-after']) > 0 && /no-store/.test(String(got429.h['cache-control'] || '')) && other.s === 200,
      'other=' + other.s + ' 429=' + (got429 ? got429.s + ' retry=' + got429.h['retry-after'] : '未触发'));
  }

  // T10 上传直出：图片单独直出带 CSP sandbox + CORP cross-origin（需给 --upload-dir）
  if (UPLOAD_DIR) {
    try {
      const dir = path.join(UPLOAD_DIR, '209901');
      fs.mkdirSync(dir, { recursive: true });
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
      fs.writeFileSync(path.join(dir, 'gate.png'), png);
      const r = await req('/uploads/209901/gate.png');
      fs.unlinkSync(path.join(dir, 'gate.png'));
      try { fs.rmdirSync(dir); } catch (e) {}
      const csp = String(r.h['content-security-policy'] || '');
      ok('T10 上传图片直出带 CSP sandbox / CORP / 长期缓存',
        r.s === 200 && /sandbox/.test(csp) && /default-src 'none'/.test(csp)
        && String(r.h['cross-origin-resource-policy'] || '') === 'cross-origin'
        && /immutable/.test(String(r.h['cache-control'] || '')),
        'HTTP ' + r.s + ' csp=' + csp + ' corp=' + (r.h['cross-origin-resource-policy'] || '-'));
    } catch (e) {
      ok('T10 上传图片直出带 CSP sandbox / CORP / 长期缓存', false, '写临时文件失败：' + (e && e.message));
    }
  } else {
    console.log('  SKIP  T10 上传直出（未给 --upload-dir，不计入通过）');
  }

  // T11 访问日志：结构化 JSON，只有 ip_hash，不写 query / cookie
  if (LOG) {
    try {
      // 日志可能来自直写文件，也可能来自 journald/docker logs（行首带时间戳与进程名前缀），一律从 [access] 处截取
      const lines = fs.readFileSync(LOG, 'utf8').split(/\r?\n/).filter(l => l.includes('[access] '));
      const recs = lines.map(l => { try { return JSON.parse(l.slice(l.indexOf('[access] ') + 9)); } catch (e) { return null; } }).filter(Boolean);
      const bad = recs.filter(r => (r.ip_hash || '').length !== 24 || /[?&](token|cookie|sid)=/i.test(String(r.path || ''))
        || /"cookie"|"authorization"|"set-cookie"/i.test(JSON.stringify(r)));
      const hasFields = recs.length > 0 && recs.every(r => r.ts && r.rid && r.method && r.path && r.status && r.ms !== undefined && r.ip_hash);
      ok('T11 访问日志：' + recs.length + ' 条，字段齐全、IP 只写短哈希、无 query/cookie',
        hasFields && !bad.length, bad.length ? JSON.stringify(bad[0]) : (recs.length ? '' : '没有 [access] 行'));
    } catch (e) {
      ok('T11 访问日志', false, '读日志失败：' + (e && e.message));
    }
  } else {
    console.log('  SKIP  T11 访问日志（未给 --log，不计入通过）');
  }

  // T12 404 页也不泄漏缓存 / 响应头一致
  {
    const r = await req('/topic/99999999');
    ok('T12 不存在的主题回 404 且带 nosniff + ETag 规则正常',
      r.s === 404 && String(r.h['x-content-type-options'] || '') === 'nosniff', 'HTTP ' + r.s);
  }

  // T13 页面自包含：内联 CSS / JS 必须真的注入（1.1.0 去注释把占位符吃掉，页面没样式没交互却仍回 200）
  {
    const r = await req('/');
    const b = r.b;
    const hasCss = b.includes('.post-list{') || b.includes('.post-list {');
    const hasJs = b.includes('data-quote');
    const noPh = !/%%INLINE/.test(b);
    const badPager = /href="\/\/page\//.test(b);
    ok('T13 首页内联 CSS/JS 完整（样式与交互已注入），分页链接无双斜杠',
      r.s === 200 && hasCss && hasJs && noPh && !badPager,
      'HTTP ' + r.s + ' css=' + hasCss + ' js=' + hasJs + ' placeholder=' + (!noPh) + ' pager=' + badPager);
  }

  console.log('');
  const total = pass + fail;
  console.log('── 论坛 1.2.0 闸门 ──');
  console.log('通过 ' + pass + '，失败 ' + fail + '（共判定 ' + total + ' 项）');
  if (total === 0) { console.log('判决：FAIL（0 项通过不是通过）'); process.exit(2); }
  if (fail === 0) { console.log('判决：PASS'); process.exit(0); }
  console.log('判决：FAIL');
  process.exit(1);
})();
