'use strict';

// 请求级上下文（P1-4 请求级 memo / 会话滑动续期写 Cookie 用）：
// 在 server.js 入口用 run({req,res}, ...) 包住一次请求，业务代码随时可拿到当前 res。
const { AsyncLocalStorage } = require('node:async_hooks');

const als = new AsyncLocalStorage();
const memos = new WeakMap();

function run(ctx, fn) { return als.run(ctx, fn); }
function current() { return als.getStore() || null; }
function currentRes() { const c = als.getStore(); return c ? c.res : null; }

// 同一请求内同一个 key 只算一次（跨请求绝不共享）
function memo(key, fn) {
  const c = als.getStore();
  if (!c || !c.req) return fn();
  let m = memos.get(c.req);
  if (!m) { m = new Map(); memos.set(c.req, m); }
  if (m.has(key)) return m.get(key);
  const v = fn();
  m.set(key, v);
  return v;
}

function clearMemo(req, key) {
  if (!req) return;
  const m = memos.get(req);
  if (!m) return;
  if (key == null) m.clear(); else m.delete(key);
}

module.exports = { run, current, currentRes, memo, clearMemo };
