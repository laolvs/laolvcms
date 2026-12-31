'use strict';

// C4：本地认证同步/异步共用同一套判据，结果一致
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const os = require('os');
const path = require('path');
const LA = require('../lib/local-auth');

let n = 0;
function ok(label, cond, detail) {
  n++;
  if (!cond) { console.error('FAIL', label, detail || ''); process.exit(1); }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'la-sync-'));
const file = path.join(dir, 'content.db');
const db = new DatabaseSync(file);
db.exec(`CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT, email TEXT, password TEXT,
  role TEXT, display_name TEXT, bio TEXT, avatar TEXT, website TEXT,
  last_login_ip TEXT, status TEXT, created_at TEXT, updated_at TEXT
)`);

(async () => {
  // pw-async 的 worker 用 unref()，测试进程需保活到 bcrypt 算完
  const keepAlive = setInterval(() => {}, 1000);
  try {
    const r1 = await LA.registerAsync(db, 'alice', 'a-strong-pass-2026', 'alice@test.invalid', 'Alice');
    ok('L1 异步注册成功', !!r1.id && !r1.err, JSON.stringify(r1));
    const dup = await LA.registerAsync(db, 'alice', 'a-strong-pass-2026', '', '');
    ok('L2 重名拒绝', /已经被用了/.test(dup.err || ''));
    const u1 = await LA.verifyAsync(db, 'alice', 'a-strong-pass-2026');
    ok('L3 异步正确密码通过', u1 && u1.id === r1.id);
    ok('L4 异步错误密码拒绝', (await LA.verifyAsync(db, 'alice', 'bad')) === null);
    ok('L5 同步与异步判据一致', LA.verify(db, 'alice', 'a-strong-pass-2026').id === r1.id);
    ok('L6 不存在账号时序拉平后仍返回 null', (await LA.verifyAsync(db, 'nobody', 'x')) === null);

    const r2 = LA.register(db, 'bob', 'another-strong-pass', '', 'Bob');
    ok('L7 同步注册仍兼容', !!r2.id);

    const badPw = await LA.changePasswordAsync(db, r1.id, 'wrong', 'new-strong-pass-2026');
    ok('L8 原密码错误拒绝', /原密码不对/.test(badPw.err || ''));
    const weakPw = await LA.changePasswordAsync(db, r1.id, 'a-strong-pass-2026', '12345678');
    ok('L9 弱口令拒绝', /纯数字|常见/.test(weakPw.err || ''));
    const okPw = await LA.changePasswordAsync(db, r1.id, 'a-strong-pass-2026', 'new-strong-pass-2026');
    ok('L10 改密成功', !okPw.err);
    ok('L11 改后新密码可登录', (await LA.verifyAsync(db, 'alice', 'new-strong-pass-2026')).id === r1.id);
    ok('L12 改后旧密码失效', (await LA.verifyAsync(db, 'alice', 'a-strong-pass-2026')) === null);

    console.log(`local-auth 全部通过: ${n} 项`);
  } finally {
    clearInterval(keepAlive);
    try { db.close(); } catch (e) { }
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { }
  }
})().catch(e => { console.error(e); process.exit(1); });
