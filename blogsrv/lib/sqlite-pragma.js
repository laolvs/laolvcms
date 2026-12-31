'use strict';

// P0-4 写连接统一 PRAGMA：薄 adapter，实现在 lib/sqlite-seam.js（shared/sqlite-seam.js 分发副本）。
// 只读连接（{ readOnly: true }）不要调用本函数。
const { tuneWrite } = require('./sqlite-seam');

module.exports = { tuneWrite };
