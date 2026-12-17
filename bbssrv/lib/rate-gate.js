'use strict';

// 统一限流闸门：按「路由 + IP」分桶，窗口内超限返回 429 + Retry-After。
// 只挂在会被刷、消耗资源的入口上：搜索、接口、预览、上传、发帖、回复、点赞、收藏、举报、私信、版务。
// BBS_RATE_OFF=1（或 RATE_GATE=0）整体关闭，用于压测/排障。
const ENABLED = String(process.env.RATE_GATE || '1') !== '0' && String(process.env.BBS_RATE_OFF || '') !== '1';

const RULES = [
  { id: 'search',  methods: ['GET'],         re: /(^|\/)search\/?$/,                    limit: 60,  win: 10 * 60e3 },
  { id: 'search',  methods: ['GET'],         re: /^\/api\/search\/?$/,                  limit: 60,  win: 10 * 60e3 },
  { id: 'upload',  methods: ['POST'],        re: /^\/api\/upload\/?$/,                  limit: 20,  win: 10 * 60e3 },
  { id: 'preview', methods: ['POST'],        re: /^\/api\/preview\/?$/,                 limit: 60,  win: 10 * 60e3 },
  { id: 'more',    methods: ['GET'],         re: /^\/api\/more\/?$/,                    limit: 120, win: 10 * 60e3 },
  { id: 'new',     methods: ['POST'],        re: /^\/(?:new-topic|new)\/?$/,            limit: 10,  win: 10 * 60e3 },
  { id: 'reply',   methods: ['POST'],        re: /^\/(?:topic|t)\/\d+\/reply\/?$/,      limit: 30,  win: 10 * 60e3 },
  { id: 'like',    methods: ['POST'],        re: /^\/post\/\d+\/like\/?$/,              limit: 60,  win: 10 * 60e3 },
  { id: 'fav',     methods: ['POST'],        re: /^\/(?:topic|t)\/\d+\/(?:favorite|fav|accept)\/?$/, limit: 60, win: 10 * 60e3 },
  { id: 'report',  methods: ['POST'],        re: /^\/report\/?$/,                       limit: 10,  win: 10 * 60e3 },
  { id: 'pm',      methods: ['POST'],        re: /^\/messages\/[^\/]+\/(?:send|delete)\/?$/, limit: 30, win: 10 * 60e3 },
  { id: 'mod',     methods: ['POST'],        re: /^\/(?:topic|t)\/\d+\/(?:moderate|mod)\/?$/, limit: 60, win: 10 * 60e3 },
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
    return hit(r, String(ip || '').trim() || 'unknown', r.limit, t);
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
