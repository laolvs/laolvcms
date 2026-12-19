#!/usr/bin/env node
'use strict';

/**
 * 垃圾内容拦截 + 定时巡查 自测（不依赖线上库，自己造一个临时库）
 * 用法：node devtools/blogsrv/test-spam-guard.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.join(__dirname, '..', '..', 'blogsrv');
const TMP = path.join(os.tmpdir(), 'lv-spam-guard-' + Date.now());
fs.mkdirSync(TMP, { recursive: true });
const DB = path.join(TMP, 'content.db');

// 用仓库里的 schema.sql 建一个干净的库
{
  const d = new DatabaseSync(DB);
  d.exec(fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8'));
  d.close();
}
process.env.CONTENT_DB = DB;

const R = require(path.join(ROOT, 'lib', 'spam-rules.js'));
const P = require(path.join(ROOT, 'lib', 'plugins.js'));
const A = require(path.join(ROOT, 'lib', 'admin-db.js'));
const BH = require(path.join(ROOT, 'lib', 'blog-host.js'));

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra ? '  → ' + extra : '')); }
}

const SPAM_TITLE = 'xs10692.com新盛公司游戏会员直属注册官网链接';
const SPAM_BODY = '咨询微lizh678w【QQ2295450175】邮箱zheyi_1@qq.com\n'
  + '钉钉xs10692电话19577184970-17649056320新盛-腾龙 博安-三家已合并'
  + '【新盛官网—xs10692.com】【腾龙官网—TL12581.com】';
const LEGIT = { title: '普洱生茶放几年最好喝', content: '存茶这件事，先说仓。东莞仓梅雨季湿度高，饼茶要离地离墙。', status: 'publish' };

console.log('— 规则 —');
{
  const a = R.analyze({ title: SPAM_TITLE, content: SPAM_BODY });
  ok('垃圾样例命中且分数明显超阈值', a.hit && a.score >= 15, 'score=' + a.score);
  ok('理由里点到域名/联系方式', /xs10692\.com/.test(a.brief) && /微信/.test(a.brief), a.brief);
  ok('正常茶文章不命中（0 分）', R.analyze(LEGIT).score === 0);
  ok('正常文章提到自家属地域名不误杀',
    R.analyze({ title: '写在 chake.org 的一周年', content: '欢迎来 laolv.org 看更多茶文。' }).score === 0);
  ok('单个站外域名链接不误杀',
    !R.analyze({ title: '参考了知乎的一篇回答', content: '见 https://www.zhihu.com/question/123 这个回答。' }).hit);
  ok('茶铺留自己电话不误杀',
    !R.analyze({ title: '本店地址', content: '勐海县茶叶市场，电话 13800138000 欢迎来喝茶。' }).hit);
  ok('自定义屏蔽词生效', R.analyze({ title: '包过办证代刷刷单', content: '茶' }, { extraWords: '包过,办证,代刷,刷单' }).hit);
}

console.log('— 插件拦截（content.beforeSave） —');
{
  const m = P.manifests(true).find(x => x.key === 'anti-spam');
  ok('插件清单里有 anti-spam', !!m);
  const st = P.state('anti-spam');
  ok('anti-spam 默认启用、不占前台位置', st && st.enabled && st.slot === '', JSON.stringify({ en: st && st.enabled, slot: st && st.slot }));

  const before = A.open().prepare('SELECT COUNT(*) c FROM contents').get().c;
  let blocked = false, code = '', msg = '';
  try { A.createContent({ title: SPAM_TITLE, content: SPAM_BODY, status: 'publish' }); }
  catch (e) { blocked = true; code = e.code; msg = e.message; }
  ok('保存垃圾标题被拦', blocked && code === 'SPAM_BLOCKED', code + ' ' + msg);
  ok('拦截提示是中文可读', /拦下|拦截|广告/.test(msg), msg);
  ok('被拦内容没有入库', A.open().prepare('SELECT COUNT(*) c FROM contents').get().c === before);
  ok('拦截日志有记录', A.open().prepare("SELECT COUNT(*) c FROM plugin_anti_spam WHERE kind='content'").get().c === 1);

  let lid = 0;
  try { lid = A.createContent({ ...LEGIT, type: 'post', author_id: 1 }); } catch (e) { ok('正常茶文章应放行', false, e.message); }
  ok('正常茶文章可保存', lid > 0);
  A.setStatus(lid, 'draft');

  // 模拟存量垃圾：下架不拦，再发布被拦
  const d = A.open();
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const r = d.prepare(`INSERT INTO contents (type,status,title,slug,excerpt,description,keywords,content,words,content_format,author_id,template,"order",featured,allow_comment,views,password,published_at,pub_y,pub_m,created_at,updated_at,blog_id)
    VALUES ('post','publish',?,?,?,'','',?,10,'markdown',1,'',0,0,1,0,'',?,2026,12,?,?,1)`)
    .run(SPAM_TITLE, 'xs-spam-test', '', SPAM_BODY, now, now, now);
  const spamId = Number(r.lastInsertRowid);
  let downOk = true;
  try { A.setStatus(spamId, 'draft'); } catch (e) { downOk = false; }
  ok('存量垃圾可以下架（不被拦死）', downOk);
  let repBlocked = false;
  try { A.setStatus(spamId, 'publish'); } catch (e) { repBlocked = e.code === 'SPAM_BLOCKED'; }
  ok('存量垃圾再发布被拦', repBlocked);
  let trBlocked = false;
  try { A.saveTranslation(spamId, 'en', { title: 'xs10692.com casino', content: SPAM_BODY, status: 'publish' }); }
  catch (e) { trBlocked = e.code === 'SPAM_BLOCKED'; }
  ok('译文里的垃圾也被拦', trBlocked);
  A.deleteContent(lid);

  // 频率上限
  P.save('anti-spam', { enabled: true, slot: '', settings: { maxPerHour: '2', maxPerDay: '80', extraWords: '' } });
  ok('插件设置可保存', String(P.state('anti-spam').settings.maxPerHour) === '2');
  const made = [], errs = [];
  for (let i = 0; i < 5; i++) {
    try { made.push(A.createContent({ title: '频率探测' + i, content: '茶山今天下雨，采茶的人少。' + i, status: 'publish' })); }
    catch (e) { errs.push(e.message); }
  }
  ok('频率限制生效', errs.length > 0 && /频繁|上限/.test(errs[0]), errs[0]);
  for (const id of made) A.deleteContent(id);

  // 关掉插件 → 放行
  P.save('anti-spam', { enabled: false, slot: '', settings: { maxPerHour: '20', maxPerDay: '80' } });
  let offOk = true;
  try { A.createContent({ title: SPAM_TITLE + '关闭测试', content: SPAM_BODY, status: 'draft' }); }
  catch (e) { offOk = false; }
  ok('关掉插件后不拦', offOk);
  for (const row of A.open().prepare("SELECT id FROM contents WHERE title LIKE '%关闭测试%'").all()) A.deleteContent(row.id);
  P.save('anti-spam', { enabled: true, slot: '', settings: { maxPerHour: '20', maxPerDay: '80', extraWords: '' } });
}

console.log('— HTTP 接口（/admin-api/save 返回 422 而不是 500） —');

async function apiSaveTest() {
  const { Readable } = require('stream');
  const API = require(path.join(ROOT, 'lib', 'admin-api.js'));
  const body = Buffer.from(JSON.stringify({ title: SPAM_TITLE, content: SPAM_BODY, status: 'publish' }));
  const req = Readable.from([body]);
  req.method = 'POST';
  req.headers = { host: '127.0.0.1:8085', origin: 'http://127.0.0.1:8085', 'content-type': 'application/json' };
  let status = 0, payload = '';
  const res = {
    writeHead(c) { status = c; return this; },
    end(s) { payload = String(s || ''); },
    setHeader() {},
  };
  const n0 = A.open().prepare('SELECT COUNT(*) c FROM contents').get().c;
  await API.handle({
    req, res, url: new URL('http://127.0.0.1:8085/admin-api/save'),
    me: { id: 1, role: 'admin', username: 'tester' }, scope: { role: 'admin' },
  });
  let j = {};
  try { j = JSON.parse(payload); } catch (e) { /* 非 JSON */ }
  ok('垃圾内容保存返回 422', status === 422, 'status=' + status + ' ' + payload.slice(0, 120));
  ok('错误体带 ok:false 与原因', j.ok === false && j.code === 'SPAM_BLOCKED' && /拦|广告/.test(j.err || ''), JSON.stringify(j).slice(0, 160));
  ok('接口层也没有入库', A.open().prepare('SELECT COUNT(*) c FROM contents').get().c === n0, 'n0=' + n0);
}

async function patrolTest() {
console.log('— 定时巡查（spam-patrol） —');
{
  // 造一个垃圾博客（3 篇）+ 一个正常博客里混 1 篇垃圾
  const d = A.open();
  BH.createBlog({ user_id: 9001, subdomain: 'spamtest', title: '垃圾站' });
  const b = BH.blogBySub('spamtest');
  const sp = BH.blogBySub('laolv') || null;
  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const ins = d.prepare(`INSERT INTO contents (type,status,title,slug,excerpt,description,keywords,content,words,content_format,author_id,template,"order",featured,allow_comment,views,password,published_at,pub_y,pub_m,created_at,updated_at,blog_id)
    VALUES ('post','publish',?,?,?,'','',?,10,'markdown',1,'',0,0,1,0,'',?,2026,12,?,?,?)`);
  for (let i = 0; i < 3; i++) ins.run(SPAM_TITLE + i, 'xs-' + i, '', SPAM_BODY, now, now, now, b.id);
  const okRow = ins.run('正常茶文一', 'normal-1', '', '喝茶就是喝水，慢慢喝。', now, now, now, 1);
  const mix = ins.run(SPAM_TITLE + 'mix', 'xs-mix', '', SPAM_BODY, now, now, now, 1);
  void sp; void okRow; void mix;

  const patrol = path.join(ROOT, 'tools', 'spam-patrol.js');
  const dry = execFileSync(process.execPath, [patrol, '--db=' + DB], { encoding: 'utf8' });
  ok('演练模式报出命中与计划', /命中垃圾内容 5 条/.test(dry) && /停用 1 个垃圾博客/.test(dry), dry.slice(0, 200));
  ok('演练模式不动库', d.prepare('SELECT COUNT(*) c FROM contents').get().c >= 4);

  const run = execFileSync(process.execPath, [patrol, '--apply', '--db=' + DB], { encoding: 'utf8' });
  ok('真删输出删除数', /已删 5 条垃圾内容、停用 1 个垃圾博客/.test(run), run.slice(0, 200));
  ok('垃圾博客内容清零', d.prepare('SELECT COUNT(*) c FROM contents WHERE blog_id=?').get(b.id).c === 0);
  ok('垃圾博客已停用', d.prepare('SELECT status FROM blogs WHERE id=?').get(b.id).status === 'closed');
  ok('正常文章仍在', d.prepare("SELECT COUNT(*) c FROM contents WHERE slug='normal-1'").get().c === 1);
  ok('混入的垃圾篇被删', d.prepare("SELECT COUNT(*) c FROM contents WHERE slug='xs-mix'").get().c === 0);
  const bks = fs.readdirSync(path.join(TMP, 'backups')).filter(f => /^spam-patrol-.*\.json$/.test(f));
  ok('删除前落了 JSON 备份', bks.length === 1);
  const bk = JSON.parse(fs.readFileSync(path.join(TMP, 'backups', bks[0]), 'utf8'));
  ok('备份里含被删正文', Array.isArray(bk.contents) && bk.contents.length === 5 && /xs10692/.test(bk.contents[0].title));
  const again = execFileSync(process.execPath, [patrol, '--db=' + DB], { encoding: 'utf8' });
  ok('再次巡查无残留', /没发现垃圾内容/.test(again), again.slice(0, 120));
}
}

(async () => {
  await apiSaveTest();
  await patrolTest();
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* 临时目录清不掉不影响结论 */ }
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('测试脚本异常：', e && e.stack || e);
  process.exit(1);
});
