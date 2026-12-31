'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(__dirname, 'edge-guard.js');
const TARGETS = [
  'blogsrv/lib/edge-guard.js',
  'bbssrv/lib/edge-guard.js',
  'accountd/lib/edge-guard.js',
  'stat2/lib/edge-guard.js',
];

const body = fs.readFileSync(SRC, 'utf8');
const hash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 12);
const banner = `/* ⚠ 本文件由 shared/gen-edge-guard.js 生成，改请改 shared/edge-guard.js（hash ${hash}） */\n`;

const check = process.argv.includes('--check');
let bad = 0, wrote = 0;

for (const rel of TARGETS) {
  const abs = path.join(ROOT, rel);
  const want = banner + body;
  let cur = '';
  try { cur = fs.readFileSync(abs, 'utf8'); } catch (e) { }
  if (cur === want) {
    if (!check) console.log(`  · ${rel} 已是最新`);
    continue;
  }
  if (check) {
    bad++;
    console.log(`  ✗ ${rel} 与 shared/edge-guard.js 不同步（hash 应为 ${hash}）`);
    continue;
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, want);
  wrote++;
  console.log(`  ✓ ${rel} 已写入（hash ${hash}）`);
}

if (check) {
  if (bad) {
    console.log(`\n✗ ${bad} 处不同步 —— 跑 node shared/gen-edge-guard.js`);
    process.exit(1);
  }
  console.log(`edge-guard 实现一致（hash ${hash}）`);
} else {
  console.log(wrote ? `\n写好 ${wrote} 处` : '\n无需改动');
}
