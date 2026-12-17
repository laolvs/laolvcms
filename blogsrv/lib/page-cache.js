'use strict';

// P2-1 匿名页面内存 LRU。
// 只缓存：GET/HEAD、无任何 Cookie（不含登录态/语言偏好/购物车）、非后台/账号/接口路径、状态 200 的 HTML。
// 失效：① 任何非 GET 请求结束即全清；② lib/db.js reload() 清；③ 60 秒 TTL；④ PAGE_CACHE=0 秒关。
const MAX = Math.max(50, Number(process.env.PAGE_CACHE_MAX) || 500);
const TTL = Math.max(1, Number(process.env.PAGE_CACHE_TTL || 60)) * 1000;
const ENABLED = String(process.env.PAGE_CACHE || '1') !== '0';

const map = new Map();
let version = 0;

// 这些前缀下都是个性化/动态/接口页，不进页面缓存
// 不缓存的路径：带登录态/带副作用（GET 也会改状态，如订阅确认、退订、下单）/动态资源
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

function get(key) {
  if (!ENABLED || !key) return null;
  const e = map.get(key);
  if (!e) return null;
  if (e.exp <= Date.now() || e.ver !== version) { map.delete(key); return null; }
  // LRU：命中后挪到队尾
  map.delete(key);
  map.set(key, e);
  return e;
}

function set(key, entry) {
  if (!ENABLED || !key || !entry) return;
  if (map.size >= MAX) map.delete(map.keys().next().value);
  map.set(key, Object.assign({}, entry, { exp: Date.now() + TTL, ver: version }));
}

// 写入口调它：全清 + 版本号 +1（并发中的旧渲染回填会因 ver 不符被丢弃）
function clear() {
  map.clear();
  version += 1;
}

function stats() {
  return { enabled: ENABLED, size: map.size, max: MAX, ttlSec: TTL / 1000, version };
}

module.exports = { get, set, clear, stats, keyOf, pathAllowed, ENABLED };
