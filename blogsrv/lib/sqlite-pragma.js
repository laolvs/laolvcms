'use strict';

// P0-4 写连接统一 PRAGMA：
// - WAL 是库级持久设置（lib/db.js upgrade() 负责首次切换），这里只兜底；
// - synchronous=NORMAL / temp_store=MEMORY / cache_size 是每连接设置，写连接逐个打开，必须逐个设。
// 只读连接（{ readOnly: true }）不要调用本函数。
let _warned = false;

function tuneWrite(db) {
  if (!db) return;
  try {
    let jm = '';
    try {
      const r = db.prepare('PRAGMA journal_mode').get();
      jm = String((r && (r.journal_mode || Object.values(r)[0])) || '').toLowerCase();
    } catch (e) { }
    if (jm && jm !== 'wal') {
      try { db.exec('PRAGMA journal_mode = WAL'); } catch (e) {
        if (!_warned) { _warned = true; console.warn('[sqlite] WAL 切换失败（沿用现有 journal_mode）：' + (e && e.message)); }
      }
    }
    for (const p of ['PRAGMA synchronous = NORMAL', 'PRAGMA temp_store = MEMORY', 'PRAGMA cache_size = -16000']) {
      try { db.exec(p); } catch (e) { }
    }
  } catch (e) { }
}

module.exports = { tuneWrite };
