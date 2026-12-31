'use strict';

// C4：认证异步 interface 回归（登录热路径不得依赖同步 execFileSync）
process.env.PHP_BIN = '__nonexistent_php_bin__';
const assert = require('node:assert/strict');
const P = require('../lib/pass');

let n = 0;
function ok(label, cond, detail) {
  n++;
  if (!cond) { console.error('FAIL', label, detail || ''); process.exit(1); }
}

(async () => {
  const h = await P.hashPasswordAsync('correct horse battery staple');
  ok('A1 scrypt 格式', h.algo === 'scrypt' && h.hash.startsWith('scrypt$'));
  ok('A2 正确密码通过', (await P.verifyPasswordAsync('correct horse battery staple', h.hash)).ok === true);
  ok('A3 错误密码拒绝', (await P.verifyPasswordAsync('wrong', h.hash)).ok === false);
  ok('A4 空哈希给出 no_hash', (await P.verifyPasswordAsync('x', '')).reason === 'no_hash');

  const p = P.verifyBcryptWithPhpAsync('x', '$2y$12$abcdefghijklmnopqrstuv');
  ok('A5 bcrypt 校验返回 Promise', p instanceof Promise);
  ok('A6 无 PHP 组件时异步降级 unavailable', await p === 'unavailable');
  const r = await P.verifyPasswordAsync('x', '$2y$12$abcdefghijklmnopqrstuv');
  ok('A7 bcrypt unavailable 原因明确', r.reason === 'bcrypt_unavailable');

  // 登录热路径不得出现同步子进程调用（同步版仅保留给 CLI 工具兼容）
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'pass.js'), 'utf8');
  const hot = src.slice(src.indexOf('async function verifyPasswordAsync'), src.indexOf('function safeEqual'));
  ok('A8 登录热路径不含 execFileSync', !hot.includes('execFileSync'));

  console.log(`accountd pass-async 全部通过: ${n} 项`);
})().catch(e => { console.error(e); process.exit(1); });
