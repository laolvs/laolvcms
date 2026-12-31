'use strict';

const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../sqlite-seam');

let n = 0;
function ok(label, cond, detail) {
  n++;
  if (!cond) { console.error('FAIL', label, detail || ''); process.exit(1); }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sqlite-seam-'));
const file = path.join(dir, 't.db');

try {
  const db = new DatabaseSync(file);
  S.tuneWrite(db, { busyTimeout: 3000 });
  S.wrapPrepare(db, { max: 50 });
  db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
  db.prepare('INSERT INTO t (v) VALUES (?)').run('a');

  const s1 = db.prepare('SELECT v FROM t WHERE id=?');
  const s2 = db.prepare('SELECT v FROM t WHERE id=?');
  ok('S1 同 SQL 复用 StatementSync', s1 === s2);
  ok('S2 查询结果正确', s1.get(1).v === 'a');
  ok('S3 命中统计递增', db.__stmtCache.stats().hits >= 1, JSON.stringify(db.__stmtCache.stats()));
  ok('S4 WAL 生效', String(db.prepare('PRAGMA journal_mode').get().journal_mode).toLowerCase() === 'wal');
  ok('S5 synchronous=NORMAL', String(db.prepare('PRAGMA synchronous').get().synchronous) === '1');
  ok('S6 foreign_keys=ON', Number(db.prepare('PRAGMA foreign_keys').get().foreign_keys) === 1);

  for (let i = 0; i < 60; i++) db.prepare('SELECT ' + i + ' AS n').get();
  ok('S7 有界 LRU 不超过上限', db.__stmtCache.stats().size <= 50, JSON.stringify(db.__stmtCache.stats()));
  ok('S8 被淘汰后可重新编译并复用', db.prepare('SELECT v FROM t WHERE id=?') === db.prepare('SELECT v FROM t WHERE id=?'));
  for (let i = 0; i < 49; i++) db.prepare('SELECT ' + i + ' AS n').get();
  const keep = db.prepare('SELECT v FROM t WHERE id=?'); // 刷新到队尾
  for (let i = 100; i < 149; i++) db.prepare('SELECT ' + i + ' AS n').get();
  ok('S8b 最近使用的语句不被淘汰', db.prepare('SELECT v FROM t WHERE id=?') === keep);

  db.__stmtCache.clear();
  ok('S9 clear 后重建语句', db.prepare('SELECT v FROM t WHERE id=?') !== s1);
  db.close();
  ok('S10 close 自动清缓存', s1 && !db.__stmtCache.stats().size);

  const ro = new DatabaseSync(file, { readOnly: true });
  S.tuneRead(ro, { cacheSize: -4096, mmapMb: 0 });
  S.wrapPrepare(ro, { max: 50 });
  ok('S11 只读连接 query_only=ON', Number(ro.prepare('PRAGMA query_only').get().query_only) === 1);
  ok('S12 只读查询正常', ro.prepare('SELECT v FROM t').get().v === 'a');
  ro.close();

  console.log(`sqlite-seam 全部通过: ${n} 项`);
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { }
}
