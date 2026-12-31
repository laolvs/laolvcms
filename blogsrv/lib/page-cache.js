'use strict';

// P2-1 匿名页面内存 LRU。
// 实现在 lib/edge-guard.js（shared/edge-guard.js 的分发副本）；本文件只注入博客路径/键策略。
const G = require('./edge-guard');
const MAX = Math.max(50, Number(process.env.PAGE_CACHE_MAX) || 500);
const TTL = Math.max(1, Number(process.env.PAGE_CACHE_TTL || 60)) * 1000;
const ENABLED = String(process.env.PAGE_CACHE || '1') !== '0';

// 这些前缀下都是个性化/动态/接口页，不进页面缓存
const SKIP_RE = /^\/(admin|admin-api|api|user|my|login|register|logout|forgot|comment|comment-vote|sso|cart|checkout|order|subscribe|unsubscribe|member|pricing|upgrade|domains|corp|shop|store|pay|wallet|device|passkey|theme\.css|theme\/|uploads\/|prod\/|avatars\/|search|feed|healthz|llms\.txt|sitemap)/;

function pathAllowed(pathname) {
  return !SKIP_RE.test(String(pathname || '/'));
}

function keyOf(req, pathname, search) {
  return [
    String(req.headers.host || '').toLowerCase(),
    String(req.headers['accept-language'] || '').split(',')[0].trim().toLowerCase(),
    pathname,
    search || '',
  ].join('\n');
}

const cache = G.createPageCache({ max: MAX, ttlSec: TTL / 1000, enabled: ENABLED, pathAllowed, keyOf });

module.exports = Object.assign(cache, { ENABLED });
