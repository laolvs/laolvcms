'use strict';

// S0-4 统一限流闸门：按「路由 + IP」分桶，窗口内超限返回 429 + Retry-After。
// 实现在 lib/edge-guard.js（shared/edge-guard.js 的分发副本）；本文件只注入博客规则。
const G = require('./edge-guard');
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

const gate = G.createRateGate({
  enabled: ENABLED,
  rules: RULES,
  anonCookieRe: /(?:^|;\s*)(lvsess|lvlsess)=/,
});

module.exports = Object.assign(gate, { RULES, ENABLED });
