'use strict';

// S0-4 统一限流闸门：按「路由 + IP」分桶，窗口内超限返回 429 + Retry-After。
// 只挂在可被刷、会消耗资源的入口上：搜索、评论、评论投票、订阅、上传、admin-api、api。
// 与 lib/login-guard.js 互补：登录是「账号级四档」限流，这里管的是「按 IP 的入口级」限流。
//
// 可通过 RATE_GATE=0 整体关闭（压测/排障时用）。
const ENABLED = String(process.env.RATE_GATE || '1') !== '0';

const RULES = [
  { id: 'search',    methods: ['GET'],         re: /(^|\/)search\/?$/,            limit: 60,  win: 10 * 60e3 },
  { id: 'comment',   methods: ['POST'],        re: /(^|\/)comment\/?$/,           limit: 5,   win: 10 * 60e3 },
  { id: 'vote',      methods: ['POST'],        re: /(^|\/)comment-vote\/?$/,      limit: 30,  win: 10 * 60e3 },
  { id: 'subscribe', methods: ['POST'],        re: /(^|\/)subscribe\/?$/,         limit: 10,  win: 10 * 60e3 },
  // 企业站表单提交（/inquiry，含 /en/inquiry 等语言前缀）：防刷线索/灌爆收件箱
  { id: 'corpform',  methods: ['POST'],        re: /(^|\/)inquiry\/?$/,           limit: 10,  win: 10 * 60e3 },
  { id: 'upload',    methods: ['POST'],        re: /^\/admin-api\/(upload|media)/, limit: 20, win: 10 * 60e3 },
  // 登录用户（带会话 cookie）300 / 10min；匿名 60 / 10min
  { id: 'admin',     methods: ['GET', 'POST'], re: /^\/admin-api\//,              limit: 300, win: 10 * 60e3, anon: 60 },
  { id: 'api',       methods: ['GET', 'POST'], re: /^\/api\//,                    limit: 60,  win: 10 * 60e3 },
];

const MAX_KEYS = 20000;
const store = new Map();

function prune(now) {
  let oldest = null, oldestT = Infinity;
  for (const [k, b] of store) {
    const live = now - b.t0 < b.win;
    if (!live) { store.delete(k); continue; }
    if (b.t0 < oldestT) { oldestT = b.t0; oldest = k; }
  }
  if (store.size > MAX_KEYS && oldest) store.delete(oldest);
  // 仍然过大：丢最早的一半
  if (store.size > MAX_KEYS) {
    let drop = Math.ceil(store.size / 2);
    for (const k of store.keys()) { if (drop-- <= 0) break; store.delete(k); }
  }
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

// 返回 null 表示放行；返回 { rule, limit, retryAfter } 表示超限（调用方回 429）
function check(req, pathname, ip, now) {
  if (!ENABLED) return null;
  const p = String(pathname || '');
  const m = String((req && req.method) || 'GET').toUpperCase();
  const t = Number(now) || Date.now();
  for (const r of RULES) {
    if (!r.methods.includes(m) || !r.re.test(p)) continue;
    let limit = r.limit;
    if (r.anon) {
      const ck = String((req && req.headers && req.headers.cookie) || '');
      if (!/(?:^|;\s*)(lvsess|lvlsess)=/.test(ck)) limit = r.anon;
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

module.exports = { check, reset, stats, RULES, ENABLED };
