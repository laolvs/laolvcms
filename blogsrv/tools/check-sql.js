#!/usr/bin/env node
'use strict';

// S1-2：SQL 拼接静态检查。
// 规则：凡是 prepare()/exec()/stmt() 收到模板字符串（或字符串拼接）里出现变量，
// 该变量必须来自白名单的安全构造器 / 常量；否则判红。
// 用法：node tools/check-sql.js [--json]
//   exit 0 全绿；exit 1 有未放行的插值（需人工确认后加进 SAFE_EXPRS 或改成参数绑定）。

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TARGETS = ['server.js', ...fs.readdirSync(path.join(ROOT, 'lib'))
  .filter(f => f.endsWith('.js')).map(f => 'lib/' + f)];

// 允许的插值表达式（精确匹配，或匹配 ALLOW_RE 形状）。
// 命名约定：W/w/where/cond/... 为 WHERE 片段构造器；sets/cols 为列名集合（来自代码常量）；
// PUB 为发布状态条件；dir 为 ASC/DESC（已限死取值）。
const SAFE_EXACT = new Set([
  // 状态/租户条件构造器（返回常量 SQL 片段）
  'PUB', 'PUB()', 'CMT_OWN', 'CMT_OWN()', 'WHERE_CMT_OWN', 'TENANT_MATCH', 'TENANT_PFX',
  // WHERE 片段（全部由常量字符串 + 参数占位符拼出）
  'W', 'w', 'where', 'whereSql', 'cond', 'filters', 'w1', 'w2',
  // 列名集合（来自代码常量数组）
  'sets', 'set', 'cols', 'dir', 'DIR', 'order', 'orderBy', 'orderSql', 'orders',
  // 表名（来自代码常量白名单）
  'table', 'tab', 'tbl', 't', 'T', 'R', 'B',
  // 已验证安全的局部量：VACUUM 目标路径已手动转义单引号；SQL 片段为静态常量；bid 均 Number() 而来
  'target', 'sql', 'n', 'pw', 'bid', 'spec.table', 'where.join', 'sets.join',
  'marks', 'phs', 'placeholders', 'holes',
]);
// 允许的"条件构造器"调用形态：任意模块的 .PUB(...) 以及下列工具函数
const SAFE_CALL_RE = /^(?:[A-Za-z_$][\w$]*\.)?(PUB|cond|where|orderBy|cols|marks|inClause|ph|placeholders|q|cmtOwn|cmtOwnWhere|notDeleted|pubCond|_metaCond)\s*\(/;
// 允许对"列名/条件数组"做拼接
const SAFE_JOIN_RE = /^(sets|cols|where|parts|conds|conds2|wheres|filters|vals|keys|fields|items|list|names|arr|cond|order|orders|t)\s*\.\s*(map|join|filter|slice)\s*\(/;
// 参数占位符生成：t.map(() => '?').join(',')
const SAFE_MARKS_RE = /\bt\s*\.\s*map\s*\(\s*\(\s*\)\s*=>\s*'\?'\s*\)\s*\.\s*join\s*\(/;
// 数字/三元只含数字与字面量（如 bid ? ' AND blog_id=' + bid : ''，bid 已 Number()）
const SAFE_NUM_TERNARY_RE = /^[A-Za-z_$][\w$]*\s*\?\s*'[^']*'\s*\+\s*[A-Za-z_$][\w$]*\s*:\s*''$/;

function parseFile(src) {
  const out = [];
  const re = /(?:\.prepare|\bprepare|\bstmt|\bexec)\s*\(\s*/g;
  let m;
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length;
    const ch = src[i];
    if (ch !== '`' && ch !== "'" && ch !== '"') continue;
    const line = src.slice(0, m.index).split('\n').length;
    if (ch !== '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== ch) { if (src[j] === '\\') j++; j++; }
      const tail = src.slice(j + 1, j + 60);
      const cm = tail.match(/^\s*\+\s*([A-Za-z_$][\w$]*(?:\.[\w$]+)?)/);
      if (cm) out.push({ line, expr: cm[1], kind: 'concat' });
      continue;
    }
    // 模板字符串：逐字符找 ${...}，支持内部嵌套与字符串
    let j = i + 1;
    while (j < src.length) {
      const c = src[j];
      if (c === '\\') { j += 2; continue; }
      if (c === '$' && src[j + 1] === '{') {
        const st = j + 2;
        j += 2;
        let d = 1, q = null;
        while (j < src.length && d > 0) {
          const cc = src[j];
          if (q) {
            if (cc === '\\') { j += 2; continue; }
            if (cc === q) q = null;
          } else if (cc === "'" || cc === '"' || cc === '`') q = cc;
          else if (cc === '{') d++;
          else if (cc === '}') d--;
          j++;
        }
        const expr = src.slice(st, j - 1).trim();
        out.push({ line, expr, kind: 'tpl' });
        continue;
      }
      if (c === '`') break;
      j++;
    }
    re.lastIndex = j;
  }
  return out;
}

function allowed(expr) {
  if (SAFE_EXACT.has(expr)) return true;
  if (SAFE_CALL_RE.test(expr)) return true;
  if (SAFE_JOIN_RE.test(expr)) return true;
  if (SAFE_MARKS_RE.test(expr)) return true;
  if (SAFE_NUM_TERNARY_RE.test(expr)) return true;
  // 纯数字字面量不构成注入
  if (/^\d+$/.test(expr)) return true;
  return false;
}

const findings = [];
let total = 0;
for (const rel of TARGETS) {
  const f = path.join(ROOT, rel);
  if (!fs.existsSync(f)) continue;
  const src = fs.readFileSync(f, 'utf8');
  for (const it of parseFile(src)) {
    total++;
    if (!allowed(it.expr)) findings.push({ file: rel, line: it.line, expr: it.expr.slice(0, 120) });
  }
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ total, findings }, null, 2));
} else {
  console.log(`check-sql: 扫描 SQL 调用点插值 ${total} 处，未放行 ${findings.length} 处`);
  for (const f of findings) console.log(`  ${f.file}:${f.line}  \${${f.expr}}`);
}
process.exit(findings.length ? 1 : 0);
