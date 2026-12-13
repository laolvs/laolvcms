#!/usr/bin/env node
'use strict';

/* 仓库 ↔ 生产 一致性检查
   ===========================================================================
   解决的问题（真事，2026-12-13 老吕）：
     「chake.org 的仓库版全部落地到开源版。以后不允许出现仓库和生产版本不一致。」
   在那之前，生产上已经长出了 i18n 登录页、企业站频道首页、/latest 分页信息流、
   七类落地页路由…… 而开源仓库里一个都没有。表现是：别人装了包看不到这些功能，
   老吕自己也说不清"线上那份"和"发出去那份"到底差在哪。

   这个脚本把"一致"变成一个可以跑的判断，而不是一句口头约定：
     把生产目录复制一份 → 过同一把去注释脚本 → 与仓库逐文件比对。

   ★ 为什么两边都要去注释：生产是带注释的源码，仓库按约定存的是去注释版
     （pack/strip-comments.js --apply 的产物）。直接 diff 会把每一段注释都算成差异，
     真正的问题（代码不同）反而被淹没。两边用同一把脚本过一遍，剩下的差异才是真的。

   ★ 为什么"只是空行不同"不算差异：去注释会在原注释处留下空行，
     两边空行数量不一定一样。折叠空白后再比，避免为了几个空行反复提交。

   用法：
     node pack/check-drift.js --prod /path/to/生产目录快照
     node pack/check-drift.js --prod /path/to/snapshot --shell blogsrv --verbose

   生产快照怎么来（在服务器上打包，排除运行数据）：
     cd /opt/chake-blog && tar czf /tmp/prod.tgz \
       --exclude=data --exclude='*.bak*' --exclude=node_modules \
       --exclude=tools --exclude=public/avatars --exclude=public/uploads .
     scp 服务器:/tmp/prod.tgz . && mkdir prod && tar xzf prod.tgz -C prod

   退出码：0 = 一致；1 = 有差异；2 = 用法错误。
*/

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const STRIP = path.join(__dirname, 'strip-comments.js');

/* 不参与比对的东西 —— 每一类都要说清楚为什么，否则这个清单会变成藏污纳垢的地方。
   想加一条进来，先问：这东西是服务器启动后会执行的代码吗？不是就别加。 */
const EXEMPT_DIRS = new Set([
  'data',          // 运行数据（sqlite、上传的图），每个部署天然不同
  'node_modules',  // 依赖，按 package.json 装
  'tools',         // 开发/运维脚本，不进运行路径（chake 上 50 多个一次性脚本）
  '_logo-src',     // logo 设计源文件
  '.git',
  'avatars',       // public/avatars 用户头像
  'uploads',       // public/uploads 用户上传
]);
const EXEMPT_FILE_RES = [
  /\.bak/,            // 手工备份（chake 上有几十个 server.js.bak-0731 这种）
  /\.log$/,
  /\.release\.json$/, // 部署标记，由部署脚本写
  /\.DS_Store$/,
];
const SKIP_DIR_PATHS = new Set(['public/avatars', 'public/uploads']);

function isExempt(rel) {
  const parts = rel.split('/');
  if (parts.some(p => EXEMPT_DIRS.has(p))) return true;
  for (const d of SKIP_DIR_PATHS) if (rel === d || rel.startsWith(d + '/')) return true;
  return EXEMPT_FILE_RES.some(re => re.test(parts[parts.length - 1]));
}

function copyTree(src, dst, base) {
  let entries = [];
  try { entries = fs.readdirSync(src, { withFileTypes: true }); } catch (e) { return; }
  fs.mkdirSync(dst, { recursive: true });
  for (const e of entries) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    const rel = base ? base + '/' + e.name : e.name;
    if (isExempt(rel)) continue;
    if (e.isDirectory()) copyTree(s, d, rel);
    else if (e.isFile()) {
      try { fs.copyFileSync(s, d); } catch (err) { /* 读不了就跳过，后面会报缺失 */ }
    }
  }
}

function strip(root, dirs) {
  const r = spawnSync(process.execPath, [STRIP, '--apply'], {
    env: Object.assign({}, process.env, { STRIP_ROOT: root, STRIP_DIRS: dirs }),
    encoding: 'utf8',
  });
  if (r.status !== 0) {
    console.error('去注释失败：' + (r.stderr || r.stdout || '').trim());
    process.exit(2);
  }
  return (r.stdout || '').trim();
}

/* 归一化：BOM、换行、行尾空格、空行、自动生成文件的哈希头。
   ★ 空行全部丢掉再比：去注释会在注释原来的位置留下空行，两边空行数量本来就会差，
     拿空行当差异只会让人为了几个回车反复提交。空行在 JS/CSS 里没有语义。
   ★ 自动生成头要抹掉：chrome.js 这类文件第一行带"由 shared/chrome.js (hash) 生成"，
     hash 是源文件的哈希；仓库里的源文件与生产那份的注释不同，哈希必然不同。 */
function norm(file) {
  let s = fs.readFileSync(file, 'utf8');
  if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
  s = s.replace(/\r\n?/g, '\n');
  s = s.split('\n').map(l => l.replace(/[ \t]+$/, '')).filter(l => l !== '').join('\n');
  s = s.replace(/AUTO-GENERATED from [^\n]*/, 'AUTO-GENERATED');
  return s.trim();
}

function walk(root) {
  const out = [];
  (function go(dir, base) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    for (const e of entries) {
      const rel = base ? base + '/' + e.name : e.name;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) go(full, rel);
      else if (e.isFile()) out.push(rel);
    }
  })(root, '');
  return out.sort();
}

function firstDiff(a, b) {
  const la = a.split('\n');
  const lb = b.split('\n');
  const n = Math.max(la.length, lb.length);
  for (let i = 0; i < n; i++) {
    if ((la[i] || '') !== (lb[i] || '')) {
      return { line: i + 1, repo: (la[i] || '').slice(0, 90), prod: (lb[i] || '').slice(0, 90) };
    }
  }
  return null;
}

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')
    ? process.argv[i + 1] : dflt;
}

function main() {
  const prodDir = arg('prod');
  const shell = arg('shell', 'blogsrv');
  const keep = process.argv.includes('--keep');
  const verbose = process.argv.includes('--verbose');

  if (!prodDir) {
    console.error('用法：node pack/check-drift.js --prod <生产目录> [--shell blogsrv] [--verbose] [--keep]');
    process.exit(2);
  }
  const prodAbs = path.resolve(prodDir);
  const repoShell = path.join(REPO_ROOT, shell);
  if (!fs.existsSync(prodAbs) || !fs.statSync(prodAbs).isDirectory()) {
    console.error('生产目录不存在：' + prodAbs);
    process.exit(2);
  }
  if (!fs.existsSync(repoShell)) {
    console.error('仓库里没有这个频道：' + repoShell);
    process.exit(2);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lcms-drift-'));
  const repoStage = path.join(tmp, 'repo');
  const prodStage = path.join(tmp, 'prod');
  fs.mkdirSync(repoStage, { recursive: true });

  copyTree(repoShell, path.join(repoStage, shell), '');
  copyTree(prodAbs, prodStage, '');
  strip(repoStage, shell);
  strip(prodStage, '.');

  const a = walk(path.join(repoStage, shell));
  const b = walk(prodStage);
  const setA = new Set(a);
  const setB = new Set(b);

  const onlyRepo = a.filter(r => !setB.has(r));
  const onlyProd = b.filter(r => !setA.has(r));
  const differ = [];
  for (const rel of a) {
    if (!setB.has(rel)) continue;
    if (norm(path.join(repoStage, shell, rel)) !== norm(path.join(prodStage, rel))) differ.push(rel);
  }

  console.log('频道 ' + shell + '：仓库 ' + a.length + ' 个文件 / 生产 ' + b.length + ' 个文件');
  console.log('已豁免：' + [...EXEMPT_DIRS].join(' ') + ' 及 *.bak*、*.log、.release.json');
  console.log('');

  if (!onlyRepo.length && !onlyProd.length && !differ.length) {
    console.log('✓ 一致：仓库与生产逐文件相同（去注释、折叠空白后）。');
    if (!keep) fs.rmSync(tmp, { recursive: true, force: true });
    return 0;
  }

  if (onlyProd.length) {
    console.log('✗ 只在生产有（生产上多出来的代码，仓库里没有）：');
    for (const r of onlyProd) console.log('   + ' + r);
  }
  if (onlyRepo.length) {
    console.log('✗ 只在仓库有（发了包但生产没跑过）：');
    for (const r of onlyRepo) console.log('   - ' + r);
  }
  if (differ.length) {
    console.log('✗ 内容不同（' + differ.length + ' 个）：');
    for (const rel of differ) {
      const d = firstDiff(norm(path.join(repoStage, shell, rel)), norm(path.join(prodStage, rel)));
      console.log('   ! ' + rel + (d ? '  第 ' + d.line + ' 行' : ''));
      if (verbose && d) {
        console.log('       仓库: ' + d.repo);
        console.log('       生产: ' + d.prod);
      }
    }
  }
  console.log('');
  console.log('处理办法：差异要落到仓库里（仓库是源），或从生产上删掉再重发版。');
  console.log('中间目录已保留：' + tmp + '（处理完自己删）');
  return 1;
}

process.exit(main());
