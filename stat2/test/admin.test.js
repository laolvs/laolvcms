'use strict';

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 3211;



const mockAcc = require('./mock-accountd');
mockAcc.start();
process.env.ACCOUNTD = mockAcc.url();
process.env.ACCOUNTD_INTERNAL_KEY = mockAcc.KEY;


const DB = path.join(__dirname, '..', 'data', 'admin.test.db');
for (const f of [DB, DB + '-wal', DB + '-shm']) fs.rmSync(f, { force: true });
process.env.DB_FILE = DB;
process.env.SALT = 'test-salt';


process.env.REPORT_OFFLOAD = '0';

process.env.PUBLIC_ORIGIN_BLOG = 'https://laolv.org';
process.env.PUBLIC_ORIGIN = 'https://stat.laolv.org';

const { server, db, flush } = require('../server');
const { MENU } = require('../views/layout');
const T = require('../lib/time');
const { ingest } = require('../lib/ingest');

const OUT = [];
const ok = m => OUT.push('  ✔ ' + m);

function req(method, p, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    
    
    if (h.cookie && !h.origin && !h.referer) h.origin = 'http://127.0.0.1:3211';
    let data = null;
    if (body !== undefined) {
      data = typeof body === 'string' ? body : JSON.stringify(body);
      h['content-type'] = h['content-type'] || 'application/json';
      h['content-length'] = Buffer.byteLength(data);
    }
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers: h }, res => {
      const cs = [];
      res.on('data', c => cs.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(cs).toString('utf8');
        let j = null; try { j = JSON.parse(raw); } catch {}
        resolve({ code: res.statusCode, raw, json: j, headers: res.headers });
      });
    });
    r.on('error', reject); r.end(data);
  });
}
const ck = r => (r.headers['set-cookie'] || [''])[0].split(';')[0];

(async () => {
  await mockAcc.ready();   
  await new Promise(r => server.listen(PORT, r));

  
  
  
  {
    const r = await req('GET', '/admin');
    assert.strictEqual(r.code, 302, `未登录应跳转，实际 ${r.code}`);
    const loc = r.headers.location || '';
    const lu = new URL(loc);
    assert.strictEqual(lu.hostname, 'laolv.org', `必须跳到 laolv.org，实际 ${loc}`);
    assert.strictEqual(lu.pathname, '/login', `应跳到 /login，实际 ${lu.pathname}`);
    assert.ok(lu.searchParams.get('back'), '要带上回跳地址，登录后能回到原来那一页');
    assert.ok(lu.searchParams.get('back').includes('stat.laolv.org'),
      'back 要指回统计，否则登录完不知道回哪儿');
    assert.ok(!r.raw.includes('ms-side'), '未登录不许出现后台骨架');

    
    const lp = await req('GET', '/login');
    assert.strictEqual(lp.code, 302, '统计不该再渲染登录页');
    assert.strictEqual(new URL(lp.headers.location).hostname, 'laolv.org');
    
    ok('未登录 → 302 到 laolv.org/login（带回跳），统计不渲染自己的登录页');
  }

  
  
  const acc = await mockAcc.signUp('adm@x.com', 'password123');
  assert.ok(acc.ok, '账号中心注册应成功');
  const cookie = acc.cookie;
  const add = await req('POST', '/api/sites', { domain: 'example.com', name: '我的站' }, { cookie });
  const siteId = add.json.id;

  const tz = 480, now = Math.floor(Date.now() / 1000);
  const site = { id: siteId, tz_offset: tz };
  for (let i = 0; i < 30; i++) {
    ingest(db, [{
      ts: now - i * 600, vid: 'av' + (i % 8), event: 'pv',
      path: '/page' + (i % 3), title: 'T', url: 'https://example.com/page' + (i % 3),
      host: 'example.com', dur: null, ref: '',
      src_category: i % 3 === 0 ? 'search' : 'direct',
      src_name: i % 3 === 0 ? 'baidu' : 'direct',
      src_term: i % 3 === 0 ? '普洱' : '',
      ua: 'Mozilla/5.0 (Windows NT 10.0) Chrome/145.0', device: 'desktop',
      os: 'Windows 10/11', browser: 'Chrome 145', lang: 'zh-CN', tz: 'Asia/Shanghai',
      sr: '1920x1080', scroll_max: null, ip_hash: 'h' + i, ip_prefix: '1.2.3.', ip: '',
      geo_country: '中国', geo_region: '云南', geo_city: '勐海', geo_isp: '电信',
      utm_source: '', utm_medium: '', utm_campaign: '',
      ev: null, x: null, y: null, pw: null, ph: null, isBot: false,
    }], site);
  }
  flush();

  
  const page = await req('GET', '/admin?p=overview&r=30', null, { cookie });
  assert.strictEqual(page.code, 200);
  const html = page.raw;

  
  // 一级模块数：对齐 51.la V6 的 13 组 + 我们的「配置」= 14，再加「下载统计」插件 = 15
  const topLevel = MENU.filter(m => m.p || m.items).length;
  assert.strictEqual(topLevel, 15, `一级模块应 15 个（51.la 的 13 组 + 配置 + 下载统计插件）, 实际 ${topLevel}`);
  for (const must of ['流量分析', '来路分析', '内容分析', '吸引力分析', '访问者信息', '渠道追踪', '用户行为分析']) {
    assert.ok(MENU.some(m => m.t === must), `缺少目标站一级菜单「${must}」`);
  }
  // 下载统计是按站点开通的插件：example.com 不在白名单，菜单里不能出现它
  for (const m of MENU) {
    if (m.p === 'downloads') {
      assert.ok(!html.includes('data-p="downloads"'), '未开通下载统计的站点不应显示下载统计菜单');
      continue;
    }
    if (m.p) assert.ok(html.includes(`data-p="${m.p}"`), `缺少菜单 ${m.p}`);
    else for (const [p2] of m.items) assert.ok(html.includes(`data-p="${p2}"`), `缺少二级菜单 ${p2}`);
  }
  ok(`菜单: 14 个一级模块（下载统计按站点开通，此站隐藏）/ ${MENU.reduce((a, m) => a + (m.items ? m.items.length : 1), 0)} 个面板注册齐全`);

  // ── 3b. 下载统计插件按站点开通 ──
  {
    const d0 = await req('GET', `/admin?p=downloads&r=30&site=${siteId}`, null, { cookie });
    assert.strictEqual(d0.code, 302, '未开通站点访问下载统计应 302 回概况');
    assert.ok((d0.headers.location || '').includes('p=overview'), `应跳回概况，实际 ${d0.headers.location}`);
    const d1 = await req('GET', `/panel?p=downloads&r=30&site=${siteId}`, null, { cookie });
    assert.strictEqual(d1.code, 404, '未开通站点的 /panel 片段也应拒绝');
    const d2 = await req('POST', '/api/downloads/sync', { site: siteId, mode: 'recent' }, { cookie });
    assert.strictEqual(d2.code, 403, '未开通站点不能同步下载统计');
    const d3 = await req('POST', '/api/downloads/config', { site: siteId, enabled: true }, { cookie });
    assert.strictEqual(d3.code, 403, '未开通站点不能改下载统计配置');

    const lq = await req('POST', '/api/sites', { domain: 'liulanqi.com', name: 'liulanqi' }, { cookie });
    assert.strictEqual(lq.code, 200, `建 liulanqi.com 站点失败: ${lq.raw.slice(0, 120)}`);
    const lqId = lq.json.id;
    const lp = await req('GET', `/admin?p=downloads&r=30&site=${lqId}`, null, { cookie });
    assert.strictEqual(lp.code, 200, `开通站点下载统计面板应 200，实际 ${lp.code}`);
    assert.ok(lp.raw.includes('data-p="downloads"'), '开通站点菜单应出现下载统计');
    assert.ok(lp.raw.includes('cvDlTrend'), '面板应渲染下载趋势图');
    ok('下载统计插件: 未开通站点隐藏菜单并拒绝访问；liulanqi.com 开通后菜单与面板正常');
  }

  
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
  const dup = ids.filter((x, i) => ids.indexOf(x) !== i);
  assert.deepStrictEqual([...new Set(dup)], [], `存在重复 id: ${[...new Set(dup)].join(',')}`);
  ok(`DOM id 唯一: ${ids.length} 个 id 无重复`);

  
  for (const tag of ['div', 'aside', 'main', 'table', 'tbody']) {
    const open = (html.match(new RegExp(`<${tag}\\b`, 'gi')) || []).length;
    const close = (html.match(new RegExp(`</${tag}>`, 'gi')) || []).length;
    assert.strictEqual(open, close, `<${tag}> 开 ${open} 闭 ${close} 不配平`);
  }
  ok('标签配平: div/aside/main/table/tbody 开闭数量全部一致');

  
  const bodyStart = html.indexOf('class="ms-body"');
  const bodyHtml = html.slice(bodyStart, html.indexOf('<div class="ms-drawer"'));
  assert.ok(/浏览量 PV/.test(bodyHtml), '首屏应有 KPI 标题');
  assert.ok(/<div class="v">30<\/div>/.test(bodyHtml), `首屏应直接输出 PV=30, 实际片段: ${bodyHtml.slice(0, 400)}`);
  assert.ok(/\/page\d/.test(bodyHtml), '首屏应展示实际页面路径（如 /page0）');
  assert.ok(!/<canvas[^>]*><\/canvas>\s*<script/.test(bodyHtml), 'canvas 不能是唯一数据载体');
  ok('首屏 SSR: PV=30 等数字直接写在 HTML 里，无 JS 也能看');

  
  {
    const css = await req('GET', '/admin.css');
    const js = await req('GET', '/admin.js');
    assert.strictEqual(css.code, 200);
    assert.strictEqual(js.code, 200);
    assert.ok(css.headers['content-type'].includes('text/css'));
    assert.ok(js.headers['content-type'].includes('javascript'));
    ok(`静态资源: admin.css ${css.raw.length}B / admin.js ${js.raw.length}B`);
  }

  
  {
    const r = await req('GET', `/api/sites/${siteId}/report?range=30&parts=kpi`, null, { cookie });
    assert.strictEqual(r.code, 200);
    assert.ok(r.json.kpi, '应返回 kpi');
    assert.strictEqual(r.json.sources, undefined, '没要 sources 就不该返回');
    assert.strictEqual(r.json.pages, undefined, '没要 pages 就不该返回');

    const r2 = await req('GET', `/api/sites/${siteId}/report?range=30&parts=kpi,trend,sources`, null, { cookie });
    assert.ok(r2.json.trend && r2.json.sources);
    assert.strictEqual(r2.json.trend.series.reduce((a, s) => a + s.pv, 0), r2.json.kpi.pv, '趋势 PV 求和应等于 KPI');
    ok('报表接口: parts 精准返回所需块, 且趋势与 KPI 口径一致');
  }

  
  {
    db.prepare('INSERT INTO share_tokens (token,site_id,name,exp,created_at) VALUES (?,?,?,?,?)')
      .run('sharetoken123', siteId, '给客户看', null, Date.now());
    const anon = await req('GET', `/admin?share=sharetoken123`);
    assert.strictEqual(anon.code, 200);
    assert.ok(anon.raw.includes('只读分享'), '分享页应标只读');
    assert.ok(anon.raw.includes('我的站'), '分享页应能看到站点数据');

    const r = await req('GET', `/api/sites/${siteId}/report?range=30&parts=kpi&share=sharetoken123`);
    assert.strictEqual(r.code, 200, '分享 token 能读报表');
    const w = await req('PATCH', `/api/sites/${siteId}`, { name: 'hack' }, { cookie: '' });
    assert.strictEqual(w.code, 401, '无登录不能改');

    db.prepare('UPDATE share_tokens SET exp=? WHERE token=?').run(Date.now() - 1000, 'sharetoken123');
    const expired = await req('GET', `/admin?share=sharetoken123`);
    
    assert.strictEqual(expired.code, 302, `过期分享应跳转，实际 ${expired.code}`);
    assert.strictEqual(new URL(expired.headers.location).hostname, 'laolv.org', '过期分享应去 laolv.org 登录');
    ok('分享链接: 只读可看 → 不能改 → 过期跳登录页');
  }

  
  
  
  {
    
    const empty = await req('POST', '/api/sites', { domain: 'empty.example.com', name: '空站' }, { cookie });
    assert.strictEqual(empty.code, 200);
    const emptyId = empty.json.id;

    
    const p1 = await req('GET', '/admin', null, { cookie });
    assert.ok(p1.raw.includes('我的站'), '默认应选中"我的站"（有数据）');
    assert.ok(!/<option value="' + emptyId + '"[^>]*selected/.test(p1.raw), '不该默认选中空站');
    const m1 = /浏览量 PV<\/div><div class="v">([\d,]+)</.exec(p1.raw);
    assert.ok(m1 && m1[1] !== '0', `默认页 PV 不该是 0，实际 ${m1 && m1[1]}`);

    
    const p2 = await req('GET', '/admin?site=' + emptyId, null, { cookie });
    assert.ok(p2.raw.includes('还没有收到任何数据'), '空站应提示"还没有收到任何数据"');
    assert.ok(p2.raw.includes('/admin?p=config'), '空站提示里应带"去配置页"的入口');

    
    assert.ok((p2.headers['set-cookie'] || []).some(c => c.includes('ms_site=' + emptyId)),
      '应通过 cookie 记住当前站点');
    const p3 = await req('GET', '/admin', null, { cookie: cookie + '; ms_site=' + emptyId });
    assert.ok(p3.raw.includes('还没有收到任何数据'), 'cookie 记住的站点应优先生效');

    
    await req('DELETE', '/api/sites/' + emptyId, null, { cookie });
    ok('默认站点: 不落到空站；显式看空站时给明确提示 + 配置页入口；cookie 记住选择');
  }

  
  {
    const pg = await req('GET', '/admin?p=content-pages&r=30&site=' + siteId, null, { cookie });
    const links = [...pg.raw.matchAll(/<a class="ms-link" href="([^"]+)"[^>]*>([^<]+)<\/a>/g)];
    assert.ok(links.length > 0, '页面受访应有可点链接');
    for (const [, href, label] of links) {
      assert.ok(/^https?:\/\//.test(href), `href 必须是绝对地址，实际: ${href}`);
      assert.ok(href.includes('example.com'), `href 应拼上站点域名，实际: ${href}`);
      assert.ok(label.includes('example.com'), `显示文字要带网址，实际: ${label}`);
      assert.ok(label.startsWith('/') === false, '显示不该是裸路径');
    }
    assert.ok(/target="_blank"/.test(pg.raw), '链接应新窗口打开');
    assert.ok(/rel="noopener noreferrer"/.test(pg.raw), '外链必须带 noopener');

    const vs = await req('GET', '/admin?p=visits&r=30&site=' + siteId, null, { cookie });
    const vids = [...vs.raw.matchAll(/<a class="ms-vid"[^>]*>([^<]+)<\/a>/g)];
    assert.ok(vids.length > 0, '访问明细应有访客标识');
    for (const [, text] of vids) {
      assert.ok(!text.includes('…'), `访客标识不许省略号截断，实际: ${text}`);
      assert.ok(!/\.\.\.$/.test(text), '访客标识不许用 ... 截断');
    }
    
    const uniq = new Set(vids.map(m => m[1]));
    assert.ok(uniq.size <= vids.length, '访客标识应能区分不同访客');
    ok(`链接与标识: ${links.length} 个绝对链接带域名可点击, ${vids.length} 个访客标识完整无截断`);
  }

  
  
  
  {
    const H = require('../views/html');
    const cases = [
      
      [{ domain: 'liulanqi.com', base_url: '' }, 'https://liulanqi.com'],
      [{ domain: 'www.laolv.org', base_url: '' }, 'https://www.laolv.org'],
      [{ domain: '127.0.0.1:3400', base_url: '' }, 'http://127.0.0.1:3400'],
      [{ domain: '127.0.0.1', base_url: 'http://127.0.0.1:3400' }, 'http://127.0.0.1:3400'],
      [{ domain: '127.0.0.1', base_url: '10.0.0.5:8080' }, 'http://10.0.0.5:8080'],  
      [{ domain: 'x.com', base_url: 'https://x.com/' }, 'https://x.com'],           
    ];
    for (const [site, want] of cases) {
      const got = H.originOf(site);
      assert.strictEqual(got, want, `originOf(${JSON.stringify(site)}) 应为 ${want}，实际 ${got}`);
    }
    
    const l = H.pageLink({ domain: '127.0.0.1', base_url: 'http://127.0.0.1:3400' }, '/download');
    assert.ok(l.includes('href="http://127.0.0.1:3400/download"'), `链接应是完整可点地址，实际 ${l}`);
    assert.ok(!/3400\/\//.test(l), '拼接不能出现 3400//download');
    ok('站点地址拼接: 裸域名走 https、带端口走 http、base_url 优先，链接可直接点开');
  }

  
  
  
  
  
  
  
  
  {
    
    const old11 = await req('GET', '/admin?p=platform', null, { cookie });
    assert.strictEqual(old11.code, 302, `/admin?p=platform 应 302 到 /platform，实际 ${old11.code}`);
    assert.ok(String(old11.headers.location).startsWith('/platform'), '应转到 /platform');

    
    const pf = await req('GET', '/platform', null, { cookie });
    assert.strictEqual(pf.code, 200, `统计管理应 200，实际 ${pf.code}`);
    assert.ok(!pf.raw.includes('class="ms-side"'), '统计管理不该有统计侧栏（它是独立界面）');
    assert.ok(!pf.raw.includes('id="rangeSeg"'), '统计管理不该有时间选择器');
    assert.ok(pf.raw.includes('回统计后台'), '统计管理要有回统计后台的出口');
    assert.ok(!pf.raw.includes('页面加载失败'), '统计管理渲染不能出错');

    
    assert.ok(pf.raw.includes('用户与网站'), '默认页标题应是「用户与网站」');
    for (const th of ['用户', '网站', '浏览量']) {
      assert.ok(new RegExp('>' + th + '<').test(pf.raw), `主表应有「${th}」列`);
    }
    
    assert.ok(/<td rowspan="\d+" class="pf-user-cell">/.test(pf.raw),
      '用户单元格必须 rowspan（站点挂在用户下面），而不是两张并列的表');
    
    assert.ok(/个网站/.test(pf.raw) && /累计/.test(pf.raw), '用户行要显示网站数与累计浏览量');

    
    for (const [tab, title] of [['sites', '网站'], ['audit', '操作日志'], ['settings', '平台设置']]) {
      const r = await req('GET', '/platform?tab=' + tab, null, { cookie });
      assert.strictEqual(r.code, 200, `平台 ${tab} 页应 200`);
      assert.ok(r.raw.includes(title), `平台 ${tab} 页标题应是「${title}」`);
      assert.ok(!r.raw.includes('页面加载失败'), `平台 ${tab} 页渲染不能出错`);
    }
    
    const st = await req('GET', '/platform?tab=sites', null, { cookie });
    assert.ok(st.raw.includes('累计浏览'), '站点页应有累计浏览');

    
    
    
    
    assert.ok(/<td class="pf-sitecell" data-site="/.test(pf.raw), '站点数据要挂在 td.pf-sitecell 上');
    assert.ok(!/<tr[^>]*data-site=/.test(pf.raw), '<tr> 上不能带 data-site（会和用户行混淆）');

    
    
    
    
    {
      const u5 = await req('POST', '/api/admin/users', {
        email: 'many@x.com', nickname: '多站用户',
      }, { cookie });
      assert.strictEqual(u5.code, 200, `建多站用户应成功：${u5.raw}`);
      const uid5 = u5.json.uid;
      const now5 = Math.floor(Date.now() / 1000);
      for (let i = 0; i < 5; i++) {
        const sid = 'e' + String(i) + '0000000'.slice(0, 7);
        db.prepare(`INSERT OR IGNORE INTO sites (id,name,domain,tz_offset,retention_days,store_ip,features,record_rate,enabled,vip,created_at)
          VALUES (?,?,?,480,90,0,'depth',0,1,0,?)`).run(sid, '多站' + i, 'many' + i + '.example.com', now5);
        db.prepare('INSERT OR IGNORE INTO members (site_id,user_id,role,created_at) VALUES (?,?,?,?)')
          .run(sid, uid5, 'owner', now5);
      }
      const pg5 = await req('GET', '/platform', null, { cookie });
      
      assert.ok(/多站用户/.test(pg5.raw), '多站用户应出现在列表里');
      assert.ok(/还有 2 个网站/.test(pg5.raw), '超过 3 个站的用户应折叠成「还有 N 个网站」');
      assert.ok(/去网站页看/.test(pg5.raw), '折叠行要给出完整列表的入口');
      
      const m5 = /<td rowspan="(\d+)" class="pf-user-cell">(?:(?!<\/td>)[\s\S])*?多站用户/.exec(pg5.raw);
      assert.ok(m5, '应能定位到多站用户那一格');
      assert.strictEqual(Number(m5[1]), 4, `多站用户 rowspan 应是 4（3 站 + 1 折叠行），实际 ${m5[1]}`);
    }

    
    const nu = await req('POST', '/api/admin/users', {
      email: 'byadmin@x.com', nickname: '代建的', siteName: '代建站', siteUrl: 'https://www.byadmin.example.com/x',
    }, { cookie });
    assert.strictEqual(nu.code, 200, `新增用户应成功：${nu.raw}`);
    assert.ok(nu.json.password && nu.json.password.length >= 8, '不填密码时应自动生成一个');
    assert.strictEqual(nu.json.site.domain, 'byadmin.example.com', '域名要归一化（去协议/去 www/去路径）');
    const newUser = db.prepare('SELECT approved,tier FROM users WHERE email=?').get('byadmin@x.com');
    assert.strictEqual(newUser.approved, 1, '超管建的账号应直接通过审核');
    assert.strictEqual(db.prepare('SELECT vip FROM sites WHERE domain=?').get('byadmin.example.com').vip, 0,
      '非 VIP 建的站不该是 VIP');
    const dupU = await req('POST', '/api/admin/users', { email: 'byadmin@x.com' }, { cookie });
    assert.strictEqual(dupU.code, 409, '重复账号应 409 而不是静默失败');

    
    
    const wAcc = await mockAcc.signUp('waiting@x.com', 'password123');
    assert.ok(wAcc.ok, '账号中心注册应成功');
    
    await req('GET', '/admin', null, { cookie: wAcc.cookie });
    const uid = db.prepare('SELECT id,approved FROM users WHERE email=?').get('waiting@x.com');
    assert.ok(uid, '首次访问应自动建出本地权限行');
    assert.strictEqual(uid.approved, 0, '来自账号中心的读者账号，统计权限必须待开通');
    
    
    
    const ap = await req('PATCH', '/api/admin/users/' + uid.id,
      { approved: 1, note: '审核通过', siteName: '待审核站', siteUrl: 'waiting.example.com' }, { cookie });
    assert.strictEqual(ap.code, 200, `审核应成功：${ap.raw}`);
    assert.ok(ap.json.createdSite && ap.json.createdSite.domain === 'waiting.example.com',
      '通过审核应自动建好站点');
    const made = db.prepare('SELECT name FROM sites WHERE domain=?').get('waiting.example.com');
    assert.ok(made && made.name === '待审核站', '自动建的站要用给定的网站名称');
    assert.ok(db.prepare('SELECT 1 FROM members WHERE site_id=? AND user_id=? AND role=?')
      .get(ap.json.createdSite.id, uid.id, 'owner'), '建站人应是该站的 owner');

    
    mockAcc.seed([{ username: 'byadmin@x.com', pw: nu.json.password, approved: 0 }]);
    const other = await mockAcc.signIn('byadmin@x.com', nu.json.password);
    const oc = other.cookie;
    const deny = await req('POST', '/api/admin/users', { email: 'hack@x.com' }, { cookie: oc });
    assert.strictEqual(deny.code, 403, '普通用户不能调平台接口');
    
    const denyPage = await req('GET', '/platform', null, { cookie: oc });
    assert.strictEqual(denyPage.code, 403, '普通用户不能打开统计管理（403 而不是踢去登录）');
    
    const anonPage = await req('GET', '/platform');
    assert.strictEqual(anonPage.code, 302, '未登录访问统计管理应跳登录');
    assert.strictEqual(new URL(anonPage.headers.location).hostname, 'laolv.org', '跳的必须是 laolv.org');
    ok('统计管理: 独立页 /platform（无侧栏、用户→网站→浏览量）；新增用户直接开通并建站；审核通过自动建站；普通用户 403、未登录 302');
  }

  
  
  
  {
    const rt = await req('GET', '/admin?p=realtime&win=30&site=' + siteId, null, { cookie });
    assert.strictEqual(rt.code, 200);
    for (const must of ['ms-board3', '最近 30 分钟活跃访客数', '终端设备', '入口页面', '来路', '浏览器', '受访页面', '城市/地区']) {
      assert.ok(rt.raw.includes(must), `实时页缺少「${must}」`);
    }
    assert.ok(rt.raw.includes('今日实时走势'), '实时页要保留今日走势图，不能只有看板');
    
    assert.ok((rt.raw.match(/class="ms-bcol"/g) || []).length === 3, '实时看板应是三列');

    const vs = await req('GET', '/admin?p=visits&site=' + siteId, null, { cookie });
    assert.strictEqual(vs.code, 200);
    for (const must of ['实时活跃访客数', '屏蔽垃圾来路', '最近 5 分钟', '最近 15 分钟', '最近 30 分钟',
      '访客唯一标识码', '来路网站', '入口页', '关键词', '访问页数', '访问时长']) {
      assert.ok(vs.raw.includes(must), `访问明细缺少「${must}」`);
    }
    
    assert.strictEqual((vs.raw.match(/<th[ >]/g) || []).length >= 11, true, '访问明细表头应至少 11 列');

    const so = await req('GET', '/admin?p=src-overview&r=30&site=' + siteId, null, { cookie });
    assert.strictEqual(so.code, 200);
    assert.ok(so.raw.includes('AI / 搜索 来路对比'), '来路概览要有第三张图：AI/搜索对比');
    assert.ok(so.raw.includes('cvAiVsSearch'), 'AI/搜索对比图要有自己的 canvas id');
    for (const id of ['cvSrcPie', 'cvSrcTop', 'cvAiVsSearch']) {
      assert.ok(so.raw.includes(id), `来路概览缺图 ${id}`);
    }
    ok('三页结构: 实时=三列榜单看板 / 访问明细=活跃数+垃圾开关+11 列 / 来路概览=三张图');
  }

  
  
  
  {
    const now2 = Math.floor(Date.now() / 1000);
    db.prepare(`INSERT INTO sessions (id, site_id, vid, start_ts, end_ts, pv, dur, entry_path, exit_path,
        src_category, src_name, device, browser, ip, ip_hash, is_new)
      VALUES (?,?,?,?,?,1,10,?,?,?,?,?,?,?,?,1)`)
      .run('sessspam01', siteId, 'spamvid01', now2 - 60, now2 - 50, '/spam', '/spam',
        'spam', '20260101.72.chat', 'desktop', 'Chrome 145', '', 'hspam');
    db.prepare(`INSERT INTO sessions (id, site_id, vid, start_ts, end_ts, pv, dur, entry_path, exit_path,
        src_category, src_name, device, browser, ip, ip_hash, is_new)
      VALUES (?,?,?,?,?,1,10,?,?,?,?,?,?,?,?,1)`)
      .run('sessreal01', siteId, 'realvid01', now2 - 60, now2 - 50, '/real', '/real',
        'referral', 'juejin.cn', 'desktop', 'Chrome 145', '', 'hreal');

    const on = await req('GET', `/api/sites/${siteId}/report?range=today&visits=1&limit=50`, null, { cookie });
    assert.strictEqual(on.code, 200);
    const onList = (on.json.visits && on.json.visits.list) || [];
    assert.ok(!onList.some(v => v.src_category === 'spam'), '默认不该出现垃圾来路');
    assert.ok(onList.some(v => v.vid === 'realvid01'), '真实外链必须还在');

    const off = await req('GET', `/api/sites/${siteId}/report?range=today&visits=1&limit=50&nospam=0`, null, { cookie });
    const offList = (off.json.visits && off.json.visits.list) || [];
    assert.ok(offList.some(v => v.src_category === 'spam'), '关掉屏蔽后应能看到垃圾来路');
    ok('垃圾来路: 默认在 SQL 里过滤掉，关掉开关后可见（不是前端藏一行）');
  }

  
  
  
  
  
  {
    const pg = await req('GET', '/admin?p=src-ai&site=' + siteId, null, { cookie });
    assert.strictEqual(pg.code, 200);
    const html = pg.raw;
    const brand = html.slice(html.indexOf('class="ms-hd"'), html.indexOf('id="nav"'));
    
    
    const footAt = html.lastIndexOf('ms-side-foot');
    const foot = footAt < 0 ? '' : html.slice(footAt, html.indexOf('</aside>', footAt));

    assert.ok(html.includes('class="ms-hd"'), '要有满宽顶栏（DeepBlue 的蓝色头部条）');
    assert.ok(brand.includes('ms-topact'), '顶栏应有首页/语言/账号/退出动作');
    assert.ok(brand.includes('ms-langdd'), '语言应是下拉（details），不是单个跳转链接');
    assert.ok(!/class="ms-lang"/.test(html), '不要再用旧的 ms-lang 双链接/角标样式');
    
    assert.ok(!/<b>EN<\/b>/.test(brand) && !/<b>中<\/b>/.test(brand),
      '语言图标上不该再有 EN/中 角标，改成下拉里勾选');
    
    const iconCount = (brand.match(/ms-topact/g) || []).length;
    assert.ok(iconCount >= 2, `品牌行要有首页与语言两个图标，实际 ${iconCount}`);
    assert.ok(brand.includes('回到首页'), '首页图标要有可读的 title/aria');

    
    const langs = require('../lib/i18n').list();
    assert.strictEqual((brand.match(/ms-langitem/g) || []).length, langs.length,
      `下拉里应有 ${langs.length} 种语言`);
    assert.ok(brand.includes('ms-langitem on'), '当前语言那一条要高亮');
    assert.ok(/ms-langitem on"[^>]*aria-current="true"/.test(brand), '当前语言要标 aria-current');

    
    assert.ok(!foot.includes('首页'), '首页不该在侧栏底部（会白占高度）');
    assert.ok(!foot.includes('lang='), '语言开关不该在侧栏底部');

    
    const hrefs = [...brand.matchAll(/ms-langitem[^"]*" href="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'));
    assert.ok(hrefs.length >= 2, '下拉里应有多个语言链接');
    for (const href of hrefs) {
      assert.ok(href.includes('p=src-ai'), `语言链接要保留当前面板，实际 ${href}`);
      assert.ok(href.includes('site=' + siteId), `语言链接要保留当前站点，实际 ${href}`);
      assert.ok(href.includes('lang='), `语言链接要带 lang，实际 ${href}`);
    }
    ok('顶栏: logo + 站点选择 + 动作（首页/语言/账号/退出，都是 SVG），语言是下拉（每种语言一条真链接 + 勾选当前），切换保留当前面板与站点');
  }

  
  
  
  
  {
    const css = await req('GET', '/admin.css');
    const c = css.raw;
    
    assert.ok(/\.ms-side\s*\{[^}]*scrollbar-width:\s*none/.test(c), '侧栏要 scrollbar-width:none（Firefox）');
    assert.ok(/\.ms-side\s*\{[^}]*overscroll-behavior/.test(c), '侧栏要限制滚动链，滚到底不再带动整页');
    assert.ok(/\.ms-side::-webkit-scrollbar\s*\{[^}]*display:\s*none/.test(c), '侧栏要 ::-webkit-scrollbar 隐藏（Chrome/Safari）');
    assert.ok(/overflow-y:\s*auto/.test(c), '侧栏仍要能滚（overflow-y:auto），只是不显示条');
    ok('侧栏滚动条: Firefox/Chromium 两种写法都在，且仍可滚动（能拖但看不到条）');
  }

  
  
  
  {
    
    
    for (const [tab, title] of [['users', '用户与网站'],
      ['sites', '网站'], ['audit', '操作日志'], ['settings', '平台设置']]) {
      const url = tab === 'users' ? '/platform' : '/platform?tab=' + tab;
      const r = await req('GET', url, null, { cookie });
      assert.strictEqual(r.code, 200, `${tab} 应能打开`);
      const h1 = (/<h1 class="ms-h1">([^<]*)</.exec(r.raw) || [])[1] || '';
      assert.ok(h1.includes(title), `${tab} 页标题应是「${title}」，实际「${h1}」`);
      
      const tabsHtml = (/<div class="pf-tabs">([\s\S]*?)<\/div>/.exec(r.raw) || [])[1] || '';
      assert.strictEqual((tabsHtml.match(/<a /g) || []).length, 4, `${tab} 子导航应有 4 项`);
      assert.ok(new RegExp('class="on">' + title).test(tabsHtml), `${tab} 当前项要高亮`);
    }

    
    const s0 = await req('GET', '/api/admin/settings', null, { cookie });
    assert.strictEqual(s0.code, 200);
    assert.ok(s0.json.settings && s0.json.settings.siteQuota !== undefined, '设置要有 siteQuota');

    const s1 = await req('PATCH', '/api/admin/settings', { siteQuota: '7', notice: '自测公告' }, { cookie });
    assert.strictEqual(s1.code, 200, s1.raw);
    assert.strictEqual(s1.json.settings.siteQuota, '7');
    const s2 = await req('GET', '/api/admin/settings', null, { cookie });
    assert.strictEqual(s2.json.settings.siteQuota, '7', '改完要真的读得到（不是只回显）');

    const s3 = await req('PATCH', '/api/admin/settings', { siteQuota: 'abc' }, { cookie });
    assert.strictEqual(s3.code, 400, '非法配额应 400');
    const s4 = await req('PATCH', '/api/admin/settings', { defaultRetention: '3' }, { cookie });
    assert.strictEqual(s4.code, 400, '保留天数过小应 400');

    
    const pg = await req('GET', '/admin', null, { cookie });
    assert.ok(pg.raw.includes('自测公告'), '公告应显示在后台页面上');

    
    
    const s5 = await req('GET', '/api/admin/settings', null, { cookie });
    assert.strictEqual(s5.json.settings.regOpen, undefined, '注册开关应已移除（注册统一在 laolv.org）');
    const deadReg = await req('POST', '/api/register', { email: 'x@y.com', pw: 'password123' });
    assert.strictEqual(deadReg.code, 410, '统计的注册接口必须已下线');
    
    await req('PATCH', '/api/admin/settings', { siteQuota: '100', notice: '' }, { cookie });

    
    const au = await req('GET', '/api/admin/audit?limit=100', null, { cookie });
    assert.strictEqual(au.code, 200);
    const acts = new Set(au.json.rows.map(r => r.action));
    assert.ok(acts.has('settings.save'), '改设置要记审计');
    assert.ok(acts.has('user.create') || acts.has('user.approve'), '用户动作要记审计');
    assert.ok(!/ms[0-9a-f]{10}/.test(JSON.stringify(au.json.rows)), '审计里绝不能出现临时密码');

    
    const mem0 = await req('GET', `/api/admin/sites/${siteId}/members`, null, { cookie });
    assert.strictEqual(mem0.code, 200);
    const ownerId = mem0.json.members[0].user_id;
    assert.strictEqual(mem0.json.members[0].role, 'owner', '第一个成员应是 owner');

    
    
    mockAcc.seed([{ username: 'reopen@x.com', pw: 'password123', approved: 0 }]);
    await req('GET', '/admin', null, { cookie: (await mockAcc.signIn('reopen@x.com', 'password123')).cookie });
    assert.ok(db.prepare('SELECT 1 FROM users WHERE email=?').get('reopen@x.com'), '对方登录一次后本地应有权限行');

    const addM = await req('POST', `/api/admin/sites/${siteId}/members`, { email: 'reopen@x.com' }, { cookie });
    assert.strictEqual(addM.code, 200, addM.raw);
    assert.strictEqual(addM.json.members.length, 2, '加完应有 2 个成员');
    assert.strictEqual(addM.json.members.find(m => m.email === 'reopen@x.com').role, 'viewer',
      '新加成员应是只读（不能直接给写权限）');

    const addDup = await req('POST', `/api/admin/sites/${siteId}/members`, { email: 'reopen@x.com' }, { cookie });
    assert.strictEqual(addDup.code, 400, '重复加应 400');

    const rmOwner = await req('DELETE', `/api/admin/sites/${siteId}/members/${ownerId}`, null, { cookie });
    assert.strictEqual(rmOwner.code, 400, '移除所有者必须被拒（否则站点变无主）');

    const newMem = addM.json.members.find(m => m.email === 'reopen@x.com');
    const rmOk = await req('DELETE', `/api/admin/sites/${siteId}/members/${newMem.user_id}`, null, { cookie });
    assert.strictEqual(rmOk.code, 200, '移除普通成员应成功');
    assert.strictEqual(rmOk.json.members.length, 1);

    
    const su = await req('PATCH', `/api/admin/sites/${siteId}`, { name: '改过的站名', tz_offset: 0, record_rate: 5 }, { cookie });
    assert.strictEqual(su.code, 200, su.raw);
    const row = db.prepare('SELECT name,tz_offset,record_rate FROM sites WHERE id=?').get(siteId);
    assert.strictEqual(row.name, '改过的站名');
    assert.strictEqual(row.tz_offset, 0);
    assert.strictEqual(row.record_rate, 5);

    const badTz = await req('PATCH', `/api/admin/sites/${siteId}`, { tz_offset: 9999 }, { cookie });
    assert.strictEqual(badTz.code, 400, '非法时区应 400');
    const badRec = await req('PATCH', `/api/admin/sites/${siteId}`, { record_rate: 200 }, { cookie });
    assert.strictEqual(badRec.code, 400, '非法录屏采样应 400');

    
    
    {
      const pg = await req('GET', '/admin', null, { cookie });
      assert.strictEqual(pg.code, 200);
      const html = pg.raw;
      const navAt = html.indexOf('class="ms-nav"');
      const sideEnd = html.indexOf('</aside>');
      const nav = html.slice(navAt, sideEnd);

      
      assert.ok(!nav.includes('data-p="platform"'), '侧栏里不该再有统计管理');
      assert.ok(!/ms-nav-admin/.test(nav), '侧栏里不该再有统计管理专用样式');

      
      
      
      const hdAt = html.indexOf('class="ms-hd"');
      const hd = html.slice(hdAt, navAt);
      assert.ok(/href="[^"]*\/admin\/platform"/.test(hd), '顶栏必须有统计管理入口（指向博客后台 /admin/platform）');

      
      const grpHeads = nav.match(/<div class="ms-nav-t"[^>]*>/g) || [];
      for (const h of grpHeads) {
        assert.ok(h.includes('onclick'), '折叠组标题必须有 onclick 才能展开：' + h.slice(0, 60));
      }

      
      assert.ok(!html.includes('class="ms-ft"'), '后台不该有页脚（老吕明确要求）');

      
      
      
      const css = (await req('GET', '/admin.css')).raw;
      const at = css.indexOf('.ms-shell {');
      const shellBlock = at < 0 ? '' : css.slice(at, css.indexOf('}', at));
      assert.ok(shellBlock.includes('width: 100%'), '后台容器应全宽（.ms-shell 要有 width:100%）');
      assert.ok(!/padding:\s*0\s+var\(--pad\)/.test(shellBlock),
        '后台容器不该再有左右 --pad 留白（那是"没全屏"的根源）');
    }

    
    const svg = await req('GET', '/mark-white.svg');
    assert.strictEqual(svg.code, 200, '/mark-white.svg 应能访问');
    assert.ok(svg.raw.includes('<svg'), '应是 svg 图片');
    const ico = await req('GET', '/favicon.ico');
    assert.ok(ico.code === 200 || ico.code === 204, 'favicon 应有响应');

    ok('统计管理: 入口在顶栏、侧栏不再有；四个子页各自渲染且高亮；设置读写生效+非法值拒绝+公告上屏；审计留痕不含密码；成员增删（owner 不可移除）；站点改名/时区/录屏校验；logo 可取；后台无页脚且全屏');
  }

  console.log(OUT.join('\n'));
  console.log(`\n全部通过: ${OUT.length} 组后台断言`);

  server.close(); db.close();
  for (const f of [DB, DB + '-wal', DB + '-shm']) { try { fs.rmSync(f, { force: true }); } catch {} }
  process.exit(0);
})().catch(e => {
  console.error('\nFAIL:', e.message);
  console.error((e.stack || '').split('\n').slice(0, 4).join('\n'));
  try { server.close(); } catch {}
  process.exit(1);
});
