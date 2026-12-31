'use strict';

// 统一限流闸门：按「路由 + IP」分桶，窗口内超限返回 429 + Retry-After。
// 实现在 lib/edge-guard.js（shared/edge-guard.js 的分发副本）；本文件只注入论坛规则。
const G = require('./edge-guard');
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

const gate = G.createRateGate({ enabled: ENABLED, rules: RULES });

module.exports = Object.assign(gate, { RULES, ENABLED });
