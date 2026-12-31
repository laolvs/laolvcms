'use strict';

// 匿名页面内存 LRU（与博客内核同一套机制）。
// 实现在 lib/edge-guard.js（shared/edge-guard.js 的分发副本）；本文件只注入论坛白名单/键策略。
const G = require('./edge-guard');
const MAX = Math.max(50, Number(process.env.PAGE_CACHE_MAX) || 500);
const TTL = Math.max(1, Number(process.env.PAGE_CACHE_TTL || 60)) * 1000;
const ENABLED = String(process.env.PAGE_CACHE || '1') !== '0';

// 只缓存公开阅读页（白名单，不靠排除法：新加的后台/账号路径不会被误缓存）
// 入参是去掉语言前缀（/en）后的 rest 路径
const ALLOW_RE = new RegExp('^(?:'
  + '/'
  + '|/forum(?:/page/\\d+)?'
  + '|/category/[a-z0-9-]+(?:/page/\\d+)?'
  + '|/tag/[a-z0-9-]+(?:/page/\\d+)?'
  + '|/topic/\\d+'
  + '|/user/[^/]+'
  + '|/(?:rss|sitemap\\.xml)'
  + '|/(?:rules|about|privacy-policy|terms)'
  + ')$');

function pathAllowed(restPath) {
  return ALLOW_RE.test(String(restPath || '/'));
}

// 论坛页面不按 Accept-Language 分流（语言只在 /en 前缀里），键里不放它会减少无谓碎片
function keyOf(req, pathname, search) {
  return [
    String(req.headers.host || '').toLowerCase(),
    pathname,
    search || '',
  ].join('\n');
}

const cache = G.createPageCache({ max: MAX, ttlSec: TTL / 1000, enabled: ENABLED, pathAllowed, keyOf });

module.exports = Object.assign(cache, { ENABLED });
