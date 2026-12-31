'use strict';

const crypto = require('crypto');
const { execFile, execFileSync } = require('child_process');

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function fmtScrypt(salt, dk) {
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), dk.toString('base64')].join('$');
}

function scryptAsync(pw, salt, keylen, opts) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(pw), salt, keylen, opts, (err, dk) => (err ? reject(err) : resolve(dk)));
  });
}

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(String(pw), salt, SCRYPT.keylen, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p,
    maxmem: 128 * SCRYPT.N * SCRYPT.r * 2,
  });
  return { hash: fmtScrypt(salt, dk), algo: 'scrypt' };
}

// P1-1：异步哈希/校验（crypto.scrypt 在线程池里跑，不再卡住事件循环）
async function hashPasswordAsync(pw) {
  const salt = crypto.randomBytes(16);
  const dk = await scryptAsync(pw, salt, SCRYPT.keylen, {
    N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p,
    maxmem: 128 * SCRYPT.N * SCRYPT.r * 2,
  });
  return { hash: fmtScrypt(salt, dk), algo: 'scrypt' };
}

async function verifyScryptAsync(pw, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  try {
    const dk = await scryptAsync(pw, Buffer.from(saltB64, 'base64'),
      Buffer.from(hashB64, 'base64').length,
      { N: Number(N), r: Number(r), p: Number(p), maxmem: 128 * Number(N) * Number(r) * 2 });
    return safeEqual(dk.toString('base64'), hashB64);
  } catch (e) {
    return false;
  }
}

async function verifyPasswordAsync(pw, stored, algo) {
  if (!stored) return { ok: false, needUpgrade: false, reason: 'no_hash' };
  if (String(stored).startsWith('scrypt$')) {
    return { ok: await verifyScryptAsync(pw, stored), needUpgrade: false };
  }
  if (/^\$2[aby]\$/.test(String(stored))) {
    const r = await verifyBcryptWithPhpAsync(pw, stored);
    if (r === 'ok') return { ok: true, needUpgrade: true };
    if (r === 'bad') return { ok: false, needUpgrade: false };
    return { ok: false, needUpgrade: false, reason: 'bcrypt_unavailable' };
  }
  return { ok: await verifyScryptAsync(pw, stored), needUpgrade: false };
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) {
    crypto.timingSafeEqual(ba, ba);
    return false;
  }
  return crypto.timingSafeEqual(ba, bb);
}

function verifyScrypt(pw, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  try {
    const dk = crypto.scryptSync(String(pw), Buffer.from(saltB64, 'base64'),
      Buffer.from(hashB64, 'base64').length,
      { N: Number(N), r: Number(r), p: Number(p), maxmem: 128 * Number(N) * Number(r) * 2 });
    return safeEqual(dk.toString('base64'), hashB64);
  } catch (e) {
    return false;
  }
}

let phpBinCache;
function phpBin() {
  if (phpBinCache !== undefined) return phpBinCache;
  phpBinCache = null;
  if (process.env.PHP_BIN) {
    phpBinCache = process.env.PHP_BIN;
    return phpBinCache;
  }
  for (const p of ['/usr/bin/php', '/usr/local/bin/php', '/www/server/php/83/bin/php']) {
    try {
      require('fs').accessSync(p, require('fs').constants.X_OK);
      phpBinCache = p;
      break;
    } catch (e) {  }
  }
  return phpBinCache;
}

const BCRYPT_CODE = '$h=getenv("BC_H");$p=stream_get_contents(STDIN);'
  + 'echo (is_string($h)&&$h!==""&&password_verify($p,$h))?"ok":"bad";';

// P1-1 / C4：登录热路径一律走异步 execFile，不阻塞事件循环。
function verifyBcryptWithPhpAsync(pw, stored) {
  const bin = phpBin();
  if (!bin) return Promise.resolve('unavailable');
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    const child = execFile(bin, ['-d', 'display_errors=0', '-r', BCRYPT_CODE], {
      env: { ...process.env, BC_H: String(stored) },
      timeout: 8000,
      encoding: 'utf8',
    }, (err, stdout) => {
      if (err) return finish('unavailable');
      finish(String(stdout || '').trim() === 'ok' ? 'ok' : 'bad');
    });
    try { child.stdin.end(String(pw)); }
    catch (e) { try { child.kill(); } catch (e2) { } finish('unavailable'); }
  });
}

// 仅 CLI 工具（tools/_mk-bcrypt.js）兼容用；server.js 登录链不调用本函数。
function verifyBcryptWithPhp(pw, stored) {
  const bin = phpBin();
  if (!bin) return 'unavailable';
  try {
    const out = execFileSync(bin, ['-d', 'display_errors=0', '-r', BCRYPT_CODE], {
      input: String(pw),
      env: { ...process.env, BC_H: String(stored) },
      timeout: 8000,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    return out.trim() === 'ok' ? 'ok' : 'bad';
  } catch (e) {
    return 'unavailable';
  }
}

function verifyPassword(pw, stored, algo) {
  if (!stored) return { ok: false, needUpgrade: false, reason: 'no_hash' };

  if (String(stored).startsWith('scrypt$')) {
    return { ok: verifyScrypt(pw, stored), needUpgrade: false };
  }
  if (/^\$2[aby]\$/.test(String(stored))) {
    const r = verifyBcryptWithPhp(pw, stored);
    if (r === 'ok') return { ok: true, needUpgrade: true };     
    if (r === 'bad') return { ok: false, needUpgrade: false };
    return { ok: false, needUpgrade: false, reason: 'bcrypt_unavailable' };
  }
  return { ok: verifyScrypt(pw, stored), needUpgrade: false };
}

const WEAK_PW = new Set(['12345678', '123456789', '1234567890', 'password', 'password1',
  'qwertyui', 'qwerty123', '11111111', '00000000', '88888888', 'abc12345', 'iloveyou',
  'admin123', 'letmein1', 'welcome1', 'passw0rd', 'woaini1314', 'a123456789', 'q12345678']);

function checkStrength(pw) {
  const s = String(pw == null ? '' : pw);
  if (s.length < 8) return '密码至少 8 位';
  if (s.length > 128) return '密码太长了（最多 128 位）';
  if (/^[0-9]+$/.test(s)) return '不要用纯数字做密码';
  if (/^(.)\1+$/.test(s)) return '不要用重复字符做密码';
  if (WEAK_PW.has(s.toLowerCase())) return '这个密码太常见了，换一个';
  return null;
}

module.exports = { hashPassword, verifyPassword, hashPasswordAsync, verifyPasswordAsync, verifyBcryptWithPhpAsync, checkStrength, phpBin, PHP_AVAILABLE: () => !!phpBin() };
