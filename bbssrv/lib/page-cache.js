'use strict';

// 匿名页面内存 LRU（与博客内核同一套机制）。
// 只缓存：GET/HEAD、无任何 Cookie、白名单里的公开阅读页、状态 200 的 HTML。
// 失效：① 任何非 GET 请求结束即全清；② 60 秒 TTL；③ PAGE_CACHE=0 秒关。
const MAX = Math.max(50, Number(process.env.PAGE_CACHE_MAX) || 500);
const TTL = Math.max(1, Number(process.env.PAGE_CACHE_TTL || 60)) * 1000;
const ENABLED = String(process.env.PAGE_CACHE || '1') !== '0';

const map = new Map();
let version = 0;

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

module.exports = { get, set, clear, stats, keyOf, pathAllowed, ENABLED };
