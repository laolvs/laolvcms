'use strict';

const assert = require('assert');
const mask = require('../lib/mask');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

const UA154 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Safari/537.36';
const UA_HUMAN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

let seq = 0;
function pv(site, ua, vid, ts, path = '/') {
  return { site_id: site, vid, ua, event: 'pv', path, ts };
}
function clk(site, ua, vid, ts) {
  return { site_id: site, vid, ua, event: 'click', path: '/', ts };
}

{
  // A 新身份簇：60 PV / 60 vid / 零交互 → fresh-identity
  const rows = [];
  for (let i = 0; i < 60; i++) rows.push(pv('s1', UA154, 'v' + (++seq), 1000 + i, i % 3 ? '/' : '/shop'));
  const r = mask.detectRender(rows);
  assert.strictEqual(r.groups.length, 1, '新身份簇应命中 1 组');
  assert.strictEqual(r.groups[0].rule, 'fresh-identity');
  assert.strictEqual(r.vids.size, 60, '组内 60 个 vid 全部命中');
  ok('新身份簇（60 PV / 60 vid / 零点击零事件）→ fresh-identity');
}

{
  // 门槛：49 PV 不命中（minPv=50）
  const rows = [];
  for (let i = 0; i < 49; i++) rows.push(pv('s2', UA154, 'w' + (++seq), 1000 + i));
  const r = mask.detectRender(rows);
  assert.strictEqual(r.groups.length, 0, '49 PV 低于门槛，不该命中');
  ok('门槛：49 PV 不命中（minPv=50）');
}

{
  // 真人反例：600 PV / 12 vid、52 次点击 → 不命中
  const rows = [];
  const vids = Array.from({ length: 12 }, (_, i) => 'h' + i);
  for (let i = 0; i < 600; i++) rows.push(pv('s3', UA_HUMAN, vids[i % 12], 1000 + i * 10));
  for (let i = 0; i < 52; i++) rows.push(clk('s3', UA_HUMAN, vids[i % 12], 1000 + i));
  const r = mask.detectRender(rows);
  assert.strictEqual(r.groups.length, 0, '真人有重复身份且有点击，不该命中');
  ok('真人反例（600 PV / 12 vid / 52 click）→ 不命中');
}

{
  // 灰组：一页一身份但有点击（Chrome/148 221 PV / 28 click，点击率 12.7%）→ 放过
  const rows = [];
  for (let i = 0; i < 221; i++) rows.push(pv('s4', UA_HUMAN, 'g' + (++seq), 1000 + i));
  for (let i = 0; i < 28; i++) rows.push(clk('s4', UA_HUMAN, 'g' + i, 1000 + i));
  const r = mask.detectRender(rows);
  assert.strictEqual(r.groups.length, 0, '点击率 >5% 的灰组应放过（宁漏勿错）');
  ok('灰组（221 PV / 28 click，点击率 12.7%）→ 放过');
}

{
  // B 单身份猛刷：160 PV / 2 vid、零交互、跨度 1h → burst
  const rows = [];
  for (let i = 0; i < 160; i++) rows.push(pv('s5', UA_HUMAN, i % 2 ? 'b1' : 'b2', 1000 + i * 20));
  const r = mask.detectRender(rows);
  assert.strictEqual(r.groups.length, 1, '单身份猛刷应命中 1 组');
  assert.strictEqual(r.groups[0].rule, 'burst');
  assert.strictEqual(r.vids.size, 2);
  ok('单身份猛刷（160 PV / 2 vid / 1 小时内 / 零交互）→ burst');
}

{
  // B 的时间跨度上限：同样 160 PV / 2 vid，但散在 300 小时 → 不算猛刷
  const rows = [];
  for (let i = 0; i < 160; i++) rows.push(pv('s6', UA_HUMAN, i % 2 ? 'c1' : 'c2', 1000 + i * 6800));
  const r = mask.detectRender(rows);
  assert.strictEqual(r.groups.length, 0, '跨度 300h 不该判 burst');
  ok('burst 跨度上限：同样 160 PV / 2 vid 但跨 300h → 不命中');
}

{
  // minHitShare 复核：vid 同时出现在两个命中 UA 组里（各占 50%）→ 都不采纳
  const rows = [];
  for (let i = 0; i < 60; i++) {
    rows.push(pv('s7', UA154, 'm' + i, 1000 + i));
    rows.push(pv('s7', UA_HUMAN, 'm' + i, 2000 + i));
  }
  const r = mask.detectRender(rows);
  assert.strictEqual(r.groups.length, 2, '两个 UA 各自都满足簇规则');
  assert.strictEqual(r.vids.size, 0, '每个 vid 在各自组里只占 50% < minHitShare(0.8)，不许采纳');
  ok('minHitShare 复核：vid 跨 UA 各占 50% → 不采纳');
}

{
  // 自定义阈值（options 透传给 detectRender）
  const rows = [];
  for (let i = 0; i < 60; i++) rows.push(pv('s8', UA154, 'o' + i, 1000 + i));
  assert.strictEqual(mask.detectRender(rows, { minPv: 70 }).groups.length, 0);
  ok('阈值可配置：minPv=70 时 60 PV 不命中');
}

{
  assert.ok(mask.RENDER_DEFAULTS && mask.RENDER_DEFAULTS.minPv === 50, 'RENDER_DEFAULTS 已导出');
  assert.strictEqual(typeof mask.scanRender, 'function', 'scanRender 已导出');
  assert.strictEqual(typeof mask.detect, 'function', '旧 detect 仍导出');
  ok('导出契约：detect / detectRender / scan / scanRender / RENDER_DEFAULTS');
}

console.log(OUT.join('\n'));
console.log(`\n全部通过: ${OUT.length} 组渲染抓取判定断言`);
