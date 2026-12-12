/* AUTO-GENERATED from shared/modules.js (2e4bbac8e1cf) — 不要直接改这个文件，改 shared/modules.js 后跑 node shared/gen-modules.js */
'use strict';


const GROUPS = ['内容', '外观', '频道', '门店', '用户', '系统'];

const MODULES = {
  core: {
    key: 'core',
    name: '核心',
    always: true,
    about: {
      what: '账号、权限、设置、审计、备份 —— 装任何频道之前先有这些',
      needs: '无（这套程序自带）',
      data: 'users 表（账号真源在 accountd）、options 表',
    },
    menu: [
      { key: 'dash', href: '/admin', label: '仪表盘', icon: 'dash', exact: true, group: null },
      {
        key: 'users', href: '/admin/users', label: '用户', icon: 'users', group: '用户', minRole: 'admin',
        sub: [
          { href: '/admin/users', label: '所有用户' },
          { href: '/admin/users?status=pending', label: '注册审核', badge: 'pendingUsers' },
          { href: '/admin/users/roles', label: '角色与权限' },
        ],
      },
      { key: 'security', href: '/admin/security', label: '安全', icon: 'shield', group: '系统', minRole: 'admin' },
      
      { key: 'blogs', href: '/admin/blogs', label: '博客', icon: 'doc', group: null, minRole: 'admin', platformOnly: true },
      
      { key: 'corps', href: '/admin/corps', label: '企业站', icon: 'globe', group: null, minRole: 'admin', platformOnly: true, onlyWith: ['corp'] },
      { key: 'settings', href: '/admin/settings', label: '设置', icon: 'settings', group: '系统', minRole: 'admin' },
      
      { key: 'aiReview', href: '/admin/ai', label: 'AI 待审', icon: 'list', group: '系统', minRole: 'admin', onlyIf: 'admin-ai' },
      { key: 'audit', href: '/admin/audit', label: '操作审计', icon: 'list', group: '系统', minRole: 'admin' },
      
      
      {
        key: 'shop', href: '/admin/shop', label: '门店', icon: 'list', group: '门店', onlyWith: ['corp'],
        kinds: ['corp'],
        
        platformHide: true,
        
        onlyIf: 'store-admin',
        sub: [
          { href: '/admin/shop', label: '台位看板' },
          { href: '/admin/shop/bookings', label: '预约' },
          { href: '/admin/shop/orders', label: '台单' },
          { href: '/admin/shop/tables', label: '台位建档' },
          { href: '/admin/shop/menus', label: '茶单' },
          { href: '/admin/shop/members', label: '会员与储值' },
          { href: '/admin/shop/report', label: '日报' },
        ],
      },
      { key: 'export', href: '/admin/export', label: '导出数据', icon: 'download', group: '系统' },
      { key: 'backup', href: '/admin/backup', label: '备份与恢复', icon: 'download', group: '系统', minRole: 'admin' },
      { key: 'modules', href: '/admin/modules', label: '模块管理', icon: 'plug', group: '系统', minRole: 'admin' },
    ],
  },

  
  content: {
    key: 'content',
    name: '内容',
    requires: ['core'],
    
    always: true,
    probe: null,
    about: {
      what: '媒体库、分类与标签 —— 写内容要用的公共抽屉，博客与企业站共用',
      needs: '无（随核心一起装）',
      data: 'content.db 的 metas 表（分类/标签）、uploads/（图片与附件）',
    },
    menu: [
      { key: 'media', href: '/admin/media', label: '媒体库', icon: 'media', group: '内容', minRole: 'author' },
      {
        key: 'taxonomy', href: '/admin/cats', label: '分类与标签', icon: 'list', group: '内容', minRole: 'author',
        sub: [
          { href: '/admin/cats', label: '分类' },
          { href: '/admin/tags', label: '标签' },
        ],
      },
    ],
  },

  blog: {
    key: 'blog',
    name: '博客',
    requires: ['content'],             
    probe: null,                       
    about: {
      what: '文章、独立页面、评论、多语言、导入、主题与色系',
      needs: '一个域名（如 example.com）',
      data: 'content.db（文章/页面/评论）、themes/（版式与色系）',
    },
    menu: [
      {
        
        key: 'posts', href: '/admin/posts', label: '文章', icon: 'post', group: '内容', minRole: 'author',
        kinds: ['blog'],
        sub: [
          { href: '/admin/posts', label: '所有文章' },
          { href: '/admin/posts/new', label: '写文章' },
        ],
      },
      
      { key: 'pages', href: '/admin/pages', label: '页面', icon: 'page', group: '内容', minRole: 'author',
        hideWith: ['corp'], kinds: ['blog'] },
      
      { key: 'blogset', href: '/admin/blog', label: '博客设置', icon: 'settings', group: '内容', minRole: 'author', tenantOnly: true, kinds: ['blog'] },
      
      { key: 'comments', href: '/admin/comments', label: '评论', icon: 'comment', group: '内容', badge: 'pendingComments', minRole: 'editor', onlyWith: ['blog'], kinds: ['blog'] },
      
      { key: 'subscribers', href: '/admin/subscribers', label: '邮件订阅', icon: 'mail', group: '内容', minRole: 'editor', onlyWith: ['blog'], kinds: ['blog'] },
      { key: 'import', href: '/admin/import', label: '导入', icon: 'upload', group: '内容', minRole: 'editor', onlyWith: ['blog'], kinds: ['blog'] },

      { key: 'i18n', href: '/admin/i18n', label: '多语言', icon: 'globe', group: '内容', minRole: 'admin', kinds: ['blog'] },
      
      { key: 'appearance', href: '/admin/appearance', label: '主题与色系', icon: 'appearance', group: '外观', minRole: 'author', kinds: ['blog'] },
      
    ],
  },

  bbs: {
    key: 'bbs',
    name: '论坛',
    requires: ['core'],
    probe: { url: 'http://bbssrv:3400/health', env: 'BBS_ORIGIN', label: '论坛服务' },
    about: {
      what: '板块、发帖、回复、私信、通知、举报、禁言',
      needs: '一个子域名（如 bbs.example.com）',
      data: '自己的 SQLite（bbs.db），与博客库完全分开',
    },
    menu: [
      {
        key: 'bbs', href: '/admin/bbs', label: '论坛', icon: 'bbs', group: '频道', badge: 'bbsPending', minRole: 'editor',
        sub: [
          { href: '/admin/bbs?tab=overview', label: '概览' },
          { href: '/admin/bbs?tab=cats', label: '板块管理' },
          { href: '/admin/bbs?tab=topics', label: '帖子管理' },
          { href: '/admin/bbs?tab=users', label: '论坛用户' },
          { href: '/admin/bbs?tab=reports', label: '举报', badge: 'bbsReports' },
          { href: '/admin/bbs?tab=review', label: '待审' },
          { href: '/admin/bbs?tab=bans', label: '禁言' },
          { href: '/admin/bbs?tab=settings', label: '论坛设置' },
        ],
      },
    ],
  },

  dir: {
    key: 'dir',
    name: '博客集',
    requires: ['blog'],                 
    probe: { url: 'http://dirsrv:3611/health', env: 'DIR_ORIGIN', label: '博客集服务' },
    about: {
      what: '收录别人的博客：提交、自动审核、评级、维度分类、巡检下架',
      needs: '先装博客（后台寄宿在博客里），再给它一个子域名',
      data: 'dir.db（站点/维度/评级/审核队列）',
    },
    menu: [
      { key: 'dir', href: '/admin/dir', label: '博客集', icon: 'dir', group: '频道', badge: 'dirPending', minRole: 'editor' },
    ],
  },

  code: {
    key: 'code',
    name: '源码',
    requires: ['core'],
    probe: { url: 'http://codesrv:3600/health', env: 'CODE_ORIGIN', label: '源码服务' },
    about: {
      what: '产品列表、版本、下载地址、更新日志、下载计数',
      needs: '一个子域名（如 mycode.example.com）',
      data: 'products 配置 + 下载计数表',
    },
    menu: [
      { key: 'code', href: '/admin/code', label: '源码站', icon: 'code', group: '频道', minRole: 'admin' },
    ],
  },

  theme: {
    key: 'theme',
    name: '主题站',
    requires: ['dir'],                  
    probe: { url: 'http://dirsrv:3611/health', env: 'DIR_ORIGIN', label: '主题站服务' },
    about: {
      what: 'WordPress / Typecho 主题的上架、版本、截图、打包下载',
      needs: '先装博客集（同一个服务跑三个域名）',
      data: 'themes 表 + themes/ 打包产物',
    },
    menu: [
      { key: 'theme', href: '/admin/theme', label: '主题站', icon: 'theme', group: '频道', minRole: 'admin' },
    ],
  },

  stat: {
    key: 'stat',
    name: '统计',
    requires: ['core'],
    probe: { url: 'http://mini-stats:3100/health', env: 'STAT_ORIGIN', label: '统计服务' },
    about: {
      what: '访问统计（29 个报表）+ 管人管站（并到这个后台）',
      needs: '一个子域名（如 stat.example.com）；报表页是独立后台，不在这个菜单里',
      data: 'stats.db（站点/访问/事件）',
    },
    menu: [
      {
        key: 'platform', href: '/admin/platform', label: '统计管理', icon: 'shield', group: '频道', minRole: 'admin',
        sub: [
          { href: '/admin/platform?tab=users', label: '用户' },
          { href: '/admin/platform?tab=sites', label: '网站' },
          { href: '/admin/platform?tab=audit', label: '审计' },
          { href: '/admin/platform?tab=settings', label: '设置' },
        ],
      },
    ],
  },
  
  corp: {
    key: 'corp',
    name: '企业站',
    requires: ['content'],             
    defaultOff: true,
    about: {
      what: '产品、案例、招聘、留言收件箱、页面模板、首页区块 —— 把内容库变成企业官网',
      needs: '一个域名 + 企业信息（名称/电话/地址）',
      data: '复用 content.db 的 contents（type=product/case/job）；新增 corp_forms、corp_messages 两张表',
    },
    
    menu: [
      
      { key: 'corp', href: '/admin/corp', label: '概览', icon: 'dash', group: '内容', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpProducts', href: '/admin/corp/products', label: '茶品', icon: 'post', group: '内容', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpCases', href: '/admin/corp/cases', label: '案例', icon: 'list', group: '内容', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpDocs', href: '/admin/corp/docs', label: '专页', icon: 'page', group: '内容', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpMore', href: '/admin/corp/more', label: '招聘与资料', icon: 'download', group: '内容', minRole: 'editor', kinds: ['corp'], platformHide: true },

      { key: 'corpHome', href: '/admin/corp/home', label: '首页', icon: 'view', group: '外观', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpNav', href: '/admin/corp/nav', label: '导航与栏目', icon: 'dir', group: '外观', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpTheme', href: '/admin/corp/theme', label: '主题', icon: 'theme', group: '外观', minRole: 'editor', kinds: ['corp'], platformHide: true },

      

      { key: 'corpMessages', href: '/admin/corp/messages', label: '留言', icon: 'comment', group: '内容', badge: 'corpUnread', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpForms', href: '/admin/corp/forms', label: '表单', icon: 'upload', group: '内容', minRole: 'editor', kinds: ['corp'], platformHide: true },

      
      { key: 'corpShop', href: '/admin/corp/shop', label: '商城', icon: 'view', group: '门店', minRole: 'editor', kinds: ['corp'], platformHide: true,
        sub: [
          { href: '/admin/corp/shop', label: '商城设置', exact: true },
          { href: '/admin/corp/stock', label: '库存' },
          { href: '/admin/corp/orders', label: '订单' },
          { href: '/admin/corp/coupons', label: '优惠券' },
          { href: '/admin/corp/pay', label: '支付方式' },
        ] },

      { key: 'corpSettings', href: '/admin/corp/settings', label: '基本信息', icon: 'settings', group: '系统', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpContact', href: '/admin/corp/contact', label: '联系方式与地图', icon: 'globe', group: '系统', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpSeo', href: '/admin/corp/seo', label: '搜索与分享', icon: 'code', group: '系统', minRole: 'editor', kinds: ['corp'], platformHide: true },
      { key: 'corpPlugin', href: '/admin/corp/plugin', label: '插件', icon: 'plug', group: '系统', minRole: 'editor', kinds: ['corp'], platformHide: true },
    ],
  },

};

const ORDER = Object.keys(MODULES);


const VERSION = '1.0.0';

const ROLES = {
  admin: { key: 'admin', name: '超级管理员', rank: 40 },
  editor: { key: 'editor', name: '编辑', rank: 30 },
  author: { key: 'author', name: '作者', rank: 20 },
  viewer: { key: 'viewer', name: '只读', rank: 10 },
};
const ROLE_KEYS = ['admin', 'editor', 'author', 'viewer'];

function resolveModules(o) {
  const opt = o || {};
  const all = ORDER.slice();
  let declared = null;
  let source = 'all';

  if (Array.isArray(opt.configured) && opt.configured.length) {
    declared = opt.configured.slice();
    source = 'config';
  } else if (typeof opt.env === 'string' && opt.env.trim()) {
    declared = opt.env.split(',').map(x => x.trim()).filter(Boolean);
    source = 'env';
  }

  if (!declared) {
    
    const auto = all.filter(k => !(MODULES[k] && MODULES[k].defaultOff));
    return { installed: auto, declared: auto, added: [], unknown: [], source };
  }

  const unknown = declared.filter(k => !MODULES[k]);
  const set = new Set(declared.filter(k => MODULES[k]));
  
  for (const k of ORDER) if (MODULES[k] && MODULES[k].always) set.add(k);

  const added = [];
  let grew = true;
  while (grew) {
    grew = false;
    for (const k of Array.from(set)) {
      for (const dep of (MODULES[k].requires || [])) {
        if (!set.has(dep)) { set.add(dep); added.push(dep); grew = true; }
      }
    }
  }

  const installed = all.filter(k => set.has(k));
  return { installed, declared: declared.slice(), added, unknown, source };
}



function canResolve(name) {
  try {
    require.resolve('./' + String(name).replace(/\.js$/, ''));
    return true;
  } catch (e) { return false; }
}

function menuFor(o) {
  const opt = o || {};
  const installed = new Set(opt.installed || ORDER);
  const status = opt.status || {};
  const roleRank = (ROLES[opt.role] || ROLES.viewer).rank;
  const force = new Set(opt.force || []);
  const inUse = new Set(opt.inUse || []);
  
  const grant = new Set(opt.grant || []);
  
  const tenant = !!opt.tenant;
  
  const platform = !!opt.platform;
  
  const platformHide = platform;
  
  const kind = String(opt.kind || '').trim().toLowerCase();
  const hidden = [];                       

  const items = [];
  for (const key of ORDER) {
    if (!installed.has(key)) continue;
    const mod = MODULES[key];
    for (const m of (mod.menu || [])) {
      if (!m.href) { if (m.group) items.push({ head: m.group, module: key }); continue; }
      if (m.tenantOnly && !tenant) continue;
      if (m.platformOnly && !platform) continue;
      
      if (m.platformHide && platformHide) continue;
      
      if (kind && Array.isArray(m.kinds) && m.kinds.length && m.kinds.indexOf(kind) < 0) continue;
      if (!grant.has(m.key) && m.minRole && (ROLES[m.minRole] || ROLES.admin).rank > roleRank) continue;

      
      if (m.onlyIf && !canResolve(m.onlyIf)) continue;

      
      if (Array.isArray(m.onlyWith) && m.onlyWith.length) {
        if (!m.onlyWith.some(k => installed.has(k))) continue;
      }
      
      if (Array.isArray(m.hideWith) && m.hideWith.length) {
        const hit = m.hideWith.filter(k => installed.has(k));
        if (hit.length && !force.has(m.key) && !inUse.has(m.key)) {
          hidden.push({ key: m.key, label: m.label, href: m.href, by: hit });
          continue;
        }
      }
      items.push({ ...m, module: key, down: status[key] === 'down' });
    }
  }

  const heads = items.filter(x => !x.group);
  const byGroup = new Map();
  for (const x of items) {
    if (!x.group) continue;
    if (!byGroup.has(x.group)) byGroup.set(x.group, []);
    byGroup.get(x.group).push(x);
  }

  const out = heads.slice();
  const seen = new Set();
  const pushGroup = (g) => {
    out.push({ head: g });
    for (const x of byGroup.get(g)) out.push(x);
    seen.add(g);
  };
  for (const g of GROUPS) if (byGroup.has(g)) pushGroup(g);
  for (const g of byGroup.keys()) if (!seen.has(g)) pushGroup(g);
  
  out.hidden = hidden;
  return out;
}

function notInstalled(installed) {
  const set = new Set(installed || []);
  return ORDER.filter(k => !MODULES[k].always && !set.has(k)).map(k => MODULES[k]);
}

module.exports = {
  VERSION,
  MODULES, ORDER, GROUPS, ROLES, ROLE_KEYS,
  resolveModules, menuFor, notInstalled,
};


if (require.main === module && process.argv.includes('--version')) {
  process.stdout.write(VERSION + '\n');
}
