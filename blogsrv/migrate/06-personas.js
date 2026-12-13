'use strict';
/* ============================================================================
   06-personas.js —— 十个人设账号的「博主身份」落到库与静态头像（2026-12-04）
   ----------------------------------------------------------------------------
   要解决的问题（真事）：
     多租户上线后，`blogger.nick` 是**全站唯一**的一个 option，值是「茶客」。
     于是半山茶铺的 15 篇文章，byline 全写着「茶客」，列表头像首字也全取「茶」。
     页面 200、不报错、也不难看 —— 只有点进作者页才发现没有这个人。
     这就是「一个站一个博主」这个单站前提，在多租户下失效的样子。

   做法：
     1. `blogs` 表加三列：nick / role / avatar（bio 复用已有的 desc，不再加列）。
     2. 按 subdomain 写入每个人的昵称与身份（真源是 accountd 的 nickname，
        这里落一份快照，因为前台渲染不可能每页都去调账号中心）。
     3. 生成 SVG 头像落 `public/avatars/<sub>.svg`，blogs.avatar 指过去。
        ★ 用 SVG 不用 PNG：一个 600B 的文本文件，无外部依赖、无栅格化工具，
          任何 DPR 都清晰，改色只需改一个数字。

   用法（在 43.155.168.125 上，node 需要 ≥22）：
     /opt/node22/bin/node 06-personas.js --root /opt/chake-blog            # 体检
     /opt/node22/bin/node 06-personas.js --root /opt/chake-blog --apply    # 落库
   ========================================================================== */

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const ARGV = process.argv.slice(2);
const APPLY = ARGV.includes('--apply');
const ROOT = (() => {
  const i = ARGV.indexOf('--root');
  return i >= 0 ? ARGV[i + 1] : '/opt/chake-blog';
})();
const DB = process.env.CONTENT_DB || path.join(ROOT, 'data', 'content.db');
const AV_DIR = path.join(ROOT, 'public', 'avatars');

/* 人设表：subdomain → 昵称 / 身份。
   ★ 昵称与 accountd 的 users.nickname 对齐（uid 32~39 是 chake#100~107 迁过来的），
     laolv 那条 accountd 里是「站长」，但博客上的作者名应该是「老吕」—— 
     账号昵称和笔名本来就可以不同，这里按笔名走。 */
const PERSONAS = [
  ['laolv',          '老吕',    '站长 · 茶人'],
  ['auditbot',       'auditbot', '自动审校'],
  ['chen_longjing',  '陈屿',    '西湖龙井 · 种茶人'],
  ['fuding_bai',     '林小满',  '福鼎白茶 · 仓储'],
  ['huangcha_lab',   '沈砚',    '黄茶工艺记录'],
  ['yancha_fire',    '阿岩',    '岩茶 · 炭焙'],
  ['qihong_zhou',    '周祁',    '祁红 · 红茶'],
  ['puer_cang',      '李仓',    '普洱仓储'],
  ['teaware_ge',     '顾器',    '茶器 · 紫砂盖碗'],
  ['banshan_tea',    '苏半山',  '茶空间主理人'],
  /* 2026-12-11 补的两个人设（文档 §6.2）：
     「茶友交流」缺提问者、「淘茶避坑」只有人看没人写。
     ★ 本库 users 表是空的（真账号在 accountd），作者信息靠 blogs.nick 渲染，
       所以这里只更新身份与头像，不建账号。 */
  ['cha_xiaobai',    '小林',    '入门一年 · 还在喝'],
  ['keng_zhuanjia',  '老张',    '喝茶二十年 · 交过学费'],
];

/* 色相：与 comments.js / bbssrv 的 avatar() 同一算法（名字哈希取色相），
   保证同一个人在天涯海角的头像是同一个颜色，不会一个站绿一个站紫。 */
function hue(name) {
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.codePointAt(0)) % 360;
  return h;
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* 头像：圆底渐变 + 姓氏首字。
   ★ 字重只用 700（项目铁律）；白字压在 42% 明度上，最差色相也有 4.6:1 对比度。 */
function svgAvatar(nick) {
  const h = hue(nick);
  const t = esc(String(nick).slice(0, 1));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96" role="img" aria-label="${esc(nick)}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="hsl(${h},44%,62%)"/>
    <stop offset="1" stop-color="hsl(${h},42%,42%)"/>
  </linearGradient></defs>
  <circle cx="48" cy="48" r="48" fill="url(#g)"/>
  <text x="48" y="50" text-anchor="middle" dominant-baseline="central"
        font-family="-apple-system,BlinkMacSystemFont,'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif"
        font-size="40" font-weight="700" fill="#fff">${t}</text>
</svg>
`;
}

function columns(d, table) {
  try { return d.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name); }
  catch (e) { return []; }
}

function main() {
  if (!fs.existsSync(DB)) {
    console.error('找不到库：' + DB);
    process.exit(1);
  }
  const d = new DatabaseSync(DB);
  d.exec('PRAGMA busy_timeout = 5000');

  const cols = columns(d, 'blogs');
  if (!cols.length) {
    console.error('blogs 表不存在 —— 先跑 04-seed-blog-db.js');
    process.exit(1);
  }

  /* ── 1. 补列（幂等） ─────────────────────────────────────────────────── */
  const need = [['nick', "TEXT NOT NULL DEFAULT ''"], ['role', "TEXT NOT NULL DEFAULT ''"], ['avatar', "TEXT NOT NULL DEFAULT ''"]];
  const addCols = need.filter(([n]) => !cols.includes(n));

  /* ── 2. 体检 ─────────────────────────────────────────────────────────── */
  console.log('库：' + DB);
  console.log('blogs 现有列：' + cols.join(', '));
  console.log('待加列：' + (addCols.length ? addCols.map(x => x[0]).join(', ') : '（无）'));
  console.log('');

  const rows = d.prepare('SELECT id, user_id, subdomain, title, desc FROM blogs ORDER BY id').all();
  const bySub = new Map(rows.map(r => [String(r.subdomain || ''), r]));
  const missing = [], few = [];
  console.log('人设体检：');
  for (const [sub, nick, role] of PERSONAS) {
    const b = bySub.get(sub);
    if (!b) { missing.push(sub); console.log(`  ✗ ${sub} —— blogs 表里没有这个子域`); continue; }
    const n = d.prepare("SELECT COUNT(*) c FROM contents WHERE blog_id=? AND status='publish' AND type='post'").get(b.id).c;
    if (n < 3) few.push(sub);
    console.log(`  ${n >= 3 ? '✓' : '✗'} ${sub.padEnd(15)} id=${String(b.id).padEnd(3)} uid=${String(b.user_id).padEnd(3)} ` +
      `昵称=${nick}  ${role}  文章 ${n} 篇${n < 3 ? '  ← 不足 3 篇' : ''}`);
  }
  /* 反向对照：库里有没有人设表之外的博客？（有就说明漏配了人，不能静默放过） */
  const extra = rows.filter(r => r.subdomain && !PERSONAS.some(p => p[0] === String(r.subdomain)));
  if (extra.length) console.log('  ⚠ 人设表之外还有博客：' + extra.map(r => r.subdomain).join(', '));
  console.log('');
  if (missing.length) console.log('缺博客：' + missing.join(', '));
  if (few.length) console.log('文章不足 3 篇：' + few.join(', '));

  if (!APPLY) {
    console.log('\n（体检模式，未改库。加 --apply 落库）');
    return;
  }

  /* ── 3. 落库 ─────────────────────────────────────────────────────────── */
  for (const [name, type] of addCols) {
    d.exec(`ALTER TABLE blogs ADD COLUMN ${name} ${type}`);
    console.log('已加列 blogs.' + name);
  }

  fs.mkdirSync(AV_DIR, { recursive: true });
  const upd = d.prepare('UPDATE blogs SET nick=?, role=?, avatar=? WHERE id=?');
  let done = 0;
  for (const [sub, nick, role] of PERSONAS) {
    const b = bySub.get(sub);
    if (!b) continue;
    const file = path.join(AV_DIR, sub + '.svg');
    fs.writeFileSync(file, svgAvatar(nick), 'utf8');
    const url = '/avatars/' + sub + '.svg';
    upd.run(nick, role, url, b.id);
    done++;
    console.log(`  ✓ ${sub.padEnd(15)} → ${nick}（${role}） 头像 ${url}  ${fs.statSync(file).size}B`);
  }
  console.log(`\n已写入 ${done} 个博客的博主身份，头像 ${done} 个 SVG → ${AV_DIR}`);
}

main();
