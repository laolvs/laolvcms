/* ⚠ 本文件由 shared/gen-sqlite-seam.js 生成，改请改 shared/sqlite-seam.js（hash 28bc393108c4） */
'use strict';

// SQLite 连接与语句缓存统一实现（由 shared/gen-sqlite-seam.js 分发到各服务）。
// 零 npm 依赖，Node >= 22；只做每连接 PRAGMA 与有界 LRU prepare 缓存，不改 SQL 语义。

function tuneWrite(db, opts) {
  if (!db) return;
  const o = opts || {};
  const attempt = sql => { try { db.exec(sql); } catch (e) { } };
  attempt('PRAGMA busy_timeout = ' + (Number(o.busyTimeout) || 5000));
  try {
    const r = db.prepare('PRAGMA journal_mode').get();
    const jm = String((r && (r.journal_mode || Object.values(r)[0])) || '').toLowerCase();
    if (jm && jm !== 'wal') attempt('PRAGMA journal_mode = WAL');
  } catch (e) { }
  attempt('PRAGMA synchronous = NORMAL');
  attempt('PRAGMA temp_store = MEMORY');
  attempt('PRAGMA cache_size = ' + (Number(o.cacheSize) || -16000));
  if (o.foreignKeys !== false) attempt('PRAGMA foreign_keys = ON');
}

function tuneRead(db, opts) {
  if (!db) return;
  const o = opts || {};
  const attempt = sql => { try { db.exec(sql); } catch (e) { } };
  attempt('PRAGMA busy_timeout = ' + (Number(o.busyTimeout) || 4000));
  attempt('PRAGMA query_only = ON');
  attempt('PRAGMA temp_store = MEMORY');
  attempt('PRAGMA cache_size = ' + (Number(o.cacheSize) || -16000));
  const mb = Math.max(0, Number(o.mmapMb) || 0);
  if (mb) attempt('PRAGMA mmap_size = ' + (mb * 1024 * 1024));
}

// 给连接包一层有界 LRU 语句缓存：所有 db.prepare(sql) 零改动自动复用 StatementSync。
// schema 变更后可调用 db.__stmtCache.clear()；close() 时自动清空缓存。
function wrapPrepare(db, opts) {
  if (!db) return db;
  const o = opts || {};
  const MAX = Math.max(50, Number(o.max) || 600);
  const map = new Map();
  const orig = db.prepare.bind(db);
  let hits = 0, misses = 0;

  db.prepare = function (sql) {
    const k = String(sql);
    const hit = map.get(k);
    if (hit) { hits++; map.delete(k); map.set(k, hit); return hit; }
    misses++;
    const st = orig(sql);
    if (map.size >= MAX) map.delete(map.keys().next().value);
    map.set(k, st);
    return st;
  };

  const clear = () => { map.clear(); };
  const stats = () => ({ size: map.size, max: MAX, hits, misses });
  db.__stmtCache = { clear, stats };

  const origClose = typeof db.close === 'function' ? db.close.bind(db) : null;
  if (origClose) db.close = function () { clear(); return origClose(); };
  return db;
}

module.exports = { tuneWrite, tuneRead, wrapPrepare };
