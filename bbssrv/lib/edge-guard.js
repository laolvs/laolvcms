/* ⚠ 本文件由 shared/gen-edge-guard.js 生成，改请改 shared/edge-guard.js（hash 9fbc292f9103） */
'use strict';

// 入口防务统一实现（由 shared/gen-edge-guard.js 分发到各服务的 lib/edge-guard.js）。
// 各服务只保留薄 adapter 注入本站策略：Host 白名单来源、限流规则、缓存路径策略、
// CORS 白名单、代理信任开关。零 npm 依赖，Node >= 22。

const LOOP = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0']);

function bareHost(h) {
  return String(h || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/:\d+$/, '');
}

function hostOfHeaderValue(v) {
  if (!v) return null;
  try { return new URL(String(v)).host.toLowerCase(); } catch (e) { return null; }
}

// Host 是否属于本站：主域及其子域、BACK_HOSTS（精确）、extraHosts（含子域）、回环。
function hostAllowed(hostHeader, opts) {
  const h = bareHost(hostHeader);
  if (!h) return false;
  const o = opts || {};
  if (LOOP.has(h)) return true;
  const own = o.ownHost ? bareHost(o.ownHost) : '';
  if (own && (h === own || h.endsWith('.' + own))) return true;
  for (const b of o.backHosts || []) if (h === bareHost(b)) return true;
  for (const e of o.extraHosts || []) {
    const x = bareHost(e);
    if (x && (h === x || h.endsWith('.' + x))) return true;
  }
  return false;
}

// 先查 Host 白名单，再比 Origin/Referer 的 host（防伪造 Host + Origin 绕过）。
function sameOrigin(req, opts) {
  const hdr = (req && req.headers) || {};
  const host = String(hdr.host || '').toLowerCase();
  if (!host || !hostAllowed(host, opts)) return false;
  const o = hostOfHeaderValue(hdr.origin) || hostOfHeaderValue(hdr.referer);
  return !!o && o === host;
}

function isTrustedProxy(ip) {
  const s = String(ip || '').replace(/^::ffff:/, '');
  if (!s) return false;
  if (s === '::1' || s === '127.0.0.1') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  if (!m) return /^f[cd]/i.test(s);
  const a = Number(m[1]), b = Number(m[2]);
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function sockIp(req) {
  return String((req && req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
}

// 真实客户端 IP 唯一出口。只有来自可信反代的连接才采信转发头；
// 外网直连一律忽略客户端自带的 X-Real-IP / X-Forwarded-For / CF-Connecting-IP。
function clientIp(req, opts) {
  const o = opts || {};
  const sock = sockIp(req);
  if (!o.trustForwarded || !isTrustedProxy(sock)) return sock;
  // cfFirst 供前置 Cloudflare 的采集入口保持既有「CF-Connecting-IP 优先」口径
  if (o.cfFirst) {
    const cf = String((req && req.headers && req.headers['cf-connecting-ip']) || '').trim();
    if (cf) return cf.replace(/^::ffff:/, '');
  }
  const xr = String((req && req.headers && req.headers['x-real-ip']) || '').trim();
  if (xr) return xr.replace(/^::ffff:/, '');
  const xff = String((req && req.headers && req.headers['x-forwarded-for']) || '')
    .split(',').map(s => s.trim()).filter(Boolean);
  if (xff.length) return xff[xff.length - 1];
  return sock;
}

function isHttps(req, opts) {
  const o = opts || {};
  if (o.trustForwarded && isTrustedProxy(sockIp(req))) {
    const cf = String((req && req.headers && req.headers['cf-visitor']) || '');
    if (cf) { try { return JSON.parse(cf).scheme === 'https'; } catch (e) { } }
    const p = String((req && req.headers && req.headers['x-forwarded-proto']) || '')
      .split(',')[0].trim().toLowerCase();
    if (p) return p === 'https';
  }
  return !!(req && req.socket && req.socket.encrypted);
}

// HTTP 头只能是 ASCII 可见字符：中文路径直写 Location 会抛 ERR_INVALID_CHAR → 500。
// 已是 %XX 的不动（避免二次编码），空格/CR/LF 一并编码。
function asciiLoc(u) {
  return String(u == null ? '' : u).replace(/[^\x21-\x7e]/gu, c => encodeURIComponent(c));
}

// 站内回跳：拒绝协议相对 //evil.com 与反斜杠绕过，并编码非 ASCII。
function safeBack(v, dflt) {
  const t = String(v == null ? '' : v).trim();
  const fallback = dflt || '/';
  if (!t || !t.startsWith('/') || t.startsWith('//') || t.includes('\\')
    || /[\s'"`<>]/.test(t)) return fallback;
  return asciiLoc(t);
}

// CORS 预检与实际响应共用同一白名单，杜绝「OPTIONS 任意 Origin 反射」。
function corsAllowedOrigin(req, opts) {
  const o = opts || {};
  const origin = String((req && req.headers && req.headers.origin) || '');
  if (o.allowAny) return o.allowCredentials && origin ? origin : '*';
  if (!origin) return '';
  let oh = '';
  try { oh = new URL(origin).hostname.toLowerCase(); } catch (e) { return ''; }
  for (const item of o.allowedOrigins || []) {
    const s = String(item).toLowerCase();
    if (s === '*') return o.allowCredentials ? origin : '*';
    if (s.startsWith('.')) { const apex = s.slice(1); if (oh === apex || oh.endsWith(s)) return origin; }
    else if (s === origin.toLowerCase() || s === oh) return origin;
  }
  return '';
}

function corsHeaders(req, opts, isPreflight) {
  const allow = corsAllowedOrigin(req, opts);
  if (!allow) return {};
  const o = opts || {};
  const h = { 'Access-Control-Allow-Origin': allow, 'Vary': 'Origin' };
  if (o.allowCredentials) h['Access-Control-Allow-Credentials'] = 'true';
  if (isPreflight) {
    h['Access-Control-Allow-Methods'] = o.methods || 'GET,POST,PATCH,DELETE,OPTIONS';
    h['Access-Control-Allow-Headers'] = o.headers || 'content-type';
    h['Access-Control-Max-Age'] = String(o.maxAge || 86400);
  }
  return h;
}

// 按「路由 + IP」分桶的入口限流；超限返回 { rule, limit, retryAfter }，放行返回 null。
function createRateGate(opts) {
  const o = opts || {};
  const ENABLED = o.enabled !== false;
  const RULES = o.rules || [];
  const MAX_KEYS = Number(o.maxKeys) || 20000;
  const anonCookieRe = o.anonCookieRe || null;
  const store = new Map();

  function prune(now) {
    for (const [k, b] of store) if (now - b.t0 >= b.win) store.delete(k);
    if (store.size <= MAX_KEYS) return;
    // 只淘汰最老的少量桶，不一次清半数：避免灌满键空间把受限 IP 计数冲掉。
    let drop = store.size - Math.floor(MAX_KEYS * 0.9);
    for (const k of store.keys()) { if (drop-- <= 0) break; store.delete(k); }
  }

  function hit(rule, ip, limit, now) {
    const key = rule.id + ':' + ip;
    let b = store.get(key);
    if (!b || now - b.t0 >= rule.win) {
      b = { n: 0, t0: now, win: rule.win };
      store.set(key, b);
      if (store.size > MAX_KEYS) prune(now);
    }
    b.n += 1;
    if (b.n > limit) {
      return {
        rule: rule.id,
        limit,
        retryAfter: Math.max(1, Math.ceil((b.t0 + rule.win - now) / 1000)),
      };
    }
    return null;
  }

  function check(req, pathname, ip, now) {
    if (!ENABLED) return null;
    const p = String(pathname || '');
    const m = String((req && req.method) || 'GET').toUpperCase();
    const t = Number(now) || Date.now();
    for (const r of RULES) {
      if (!r.methods.includes(m) || !r.re.test(p)) continue;
      let limit = r.limit;
      if (r.anon && anonCookieRe) {
        const ck = String((req && req.headers && req.headers.cookie) || '');
        if (!anonCookieRe.test(ck)) limit = r.anon;
      }
      return hit(r, String(ip || '').trim() || 'unknown', limit, t);
    }
    return null;
  }

  function reset() { store.clear(); }
  function stats(now) {
    const t = Number(now) || Date.now();
    let live = 0;
    for (const b of store.values()) if (t - b.t0 < b.win) live += 1;
    return { keys: store.size, live, enabled: ENABLED, rules: RULES.map(r => ({ id: r.id, limit: r.limit, win: r.win })) };
  }

  return { check, reset, stats, RULES, ENABLED };
}

// 匿名页面内存 LRU + 版本号失效（路径策略与键策略由各服务注入）。
function createPageCache(opts) {
  const o = opts || {};
  const MAX = Math.max(50, Number(o.max) || 500);
  const TTL = Math.max(1, Number(o.ttlSec) || 60) * 1000;
  const ENABLED = o.enabled !== false;
  const pathAllowed = o.pathAllowed || (() => true);
  const keyOf = o.keyOf || ((req, pathname, search) => [pathname, search || ''].join('\n'));
  const map = new Map();
  let version = 0;

  function get(key) {
    if (!ENABLED || !key) return null;
    const e = map.get(key);
    if (!e) return null;
    if (e.exp <= Date.now() || e.ver !== version) { map.delete(key); return null; }
    map.delete(key);
    map.set(key, e);
    return e;
  }

  function set(key, entry) {
    if (!ENABLED || !key || !entry) return;
    if (map.size >= MAX) map.delete(map.keys().next().value);
    map.set(key, Object.assign({}, entry, { exp: Date.now() + TTL, ver: version }));
  }

  function clear() {
    map.clear();
    version += 1;
  }

  function stats() {
    return { enabled: ENABLED, size: map.size, max: MAX, ttlSec: TTL / 1000, version };
  }

  return { get, set, clear, stats, keyOf, pathAllowed, ENABLED };
}

module.exports = {
  LOOP, bareHost, hostOfHeaderValue, hostAllowed, sameOrigin,
  isTrustedProxy, clientIp, isHttps, asciiLoc, safeBack,
  corsAllowedOrigin, corsHeaders, createRateGate, createPageCache,
};
