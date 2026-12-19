'use strict';

/**
 * 垃圾内容判据（唯一真源）
 * ─────────────────────────────────────────────────────────────
 * 两个地方共用这一份规则，不许各写一套：
 *   1. plugins/anti-spam —— 保存内容时拦截（source: 源头禁止）
 *   2. tools/spam-patrol.js —— 定时巡查，发现已入库的垃圾就删
 *
 * 判的是「赌博 / 引流 SEO 垃圾」这一类：
 *   标题里塞站外域名（xs10692.com 这种）、博彩词、注册/下载/官网入口话术、
 *   微信/QQ/钉钉/电话/邮箱多通道留联系方式。
 * 正常茶文章（哪怕提到某个站、留自己的联系方式）分数远达不到 HIT_SCORE。
 */

const VERSION = '1.0.0';

// 命中阈值：达到或超过即判垃圾
const HIT_SCORE = 10;

// 站内/自家域名不算站外域名
const SAFE_DOMAIN_SUFFIX = [
  'chake.org', 'laolv.org', 'xuecha.org', 'houyue.com', 'yecha.org',
];

const TLD = 'com|net|org|cn|cc|vip|xyz|top|club|app|icu|win|bet|tv|me|io|co|'
  + 'site|online|live|pro|asia|link|shop|store|info|biz|wang|ink|ltd|games|casino|fun|cc';

const DOMAIN_RE = new RegExp(
  '(?:^|[^a-z0-9._-])((?:[a-z0-9][a-z0-9-]{0,30}\\.)+(?:' + TLD + '))(?![a-z0-9-])', 'gi');
const EMAIL_RE = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)/g;

// 博彩硬词：出现即很可疑（标题权重更高）
const GAMBLE = [
  '网赌', '赌博', '博彩', '赌场', '娱乐城', '娱乐平台', '博彩平台',
  '真人视讯', '电子游艺', '百家乐', '老虎机', '六合彩', '炸金花', '龙虎斗',
  '返水', '首存', '棋牌', '滚球', '盘口', '赔率', '捕鱼', '体育投注',
  '线上赌', '注册送', '送彩金', '彩金', '菠菜', '投注平台', '下注平台',
];

// 站外导流话术：注册/下载/官网/入口（单独出现不算，要叠加）
const CTA = [
  '注册网址', '登录网址', '登陆网址', '官网入口', '官方网址', '官网网址', '备用网址',
  '官方直营', '官网直营', '下载安装', 'APP下载', 'app下载', '安装链接',
  '会员注册', '平台注册', '账号注册', '账户注册', '直属注册', '会员申请',
  '在线开户', '免费开户', '代理加盟', '招商代理', '代理招募', '优惠活动',
  '立即注册', '马上注册', '点击进入', '立即下载', '扫码加',
];

// 联系方式（导流）：不同通道分开算，多通道叠加
const CONTACTS = [
  {
    k: '微信', w: 3,
    re: /(?:咨询|联系|客服|加)?\s*(?:微信|薇信|V信|v信|vx|wx|咨询微|加微|薇)\s*(?:号|同号)?\s*[:：]?\s*[A-Za-z0-9][A-Za-z0-9_-]{3,}/gi,
  },
  { k: 'QQ', w: 3, re: /(?:QQ|qq|扣扣)\s*(?:号)?\s*[:：]?\s*\d{5,12}/g },
  { k: 'QQ', w: 3, re: /【\s*QQ\s*\d{5,12}\s*】/gi },
  { k: '钉钉', w: 3, re: /(?:钉钉|dingtalk|telegram|telegram号|电报|飞机号?)\s*[:：]?\s*[A-Za-z0-9_@-]{3,}/gi },
  { k: '电话', w: 3, re: /(?:电话|手机|热线|联系方式)\s*[:：]?\s*1[3-9]\d{9}(?:[\s\-—,，/]+\d{6,})?/g },
  { k: '邮箱', w: 2, re: /[A-Za-z0-9._%+-]+@(?:qq|163|126|gmail|outlook|hotmail|foxmail|sina|sohu|139|189|icloud|proton)\.com/gi },
];

function norm(s) {
  return String(s == null ? '' : s);
}

function isSafeDomain(d) {
  const x = String(d || '').toLowerCase();
  return SAFE_DOMAIN_SUFFIX.some(s => x === s || x.endsWith('.' + s));
}

// 抽站外域名（排除邮箱里的域名和自家域名）
function domainsIn(text) {
  const src = norm(text).replace(EMAIL_RE, ' ');
  const out = new Set();
  let m;
  DOMAIN_RE.lastIndex = 0;
  while ((m = DOMAIN_RE.exec(src))) {
    const d = String(m[1] || '').toLowerCase().replace(/\.+$/, '');
    if (!d || isSafeDomain(d)) continue;
    // 纯数字 IP / 版本号样式排除：域名主体至少含一个字母
    if (!/[a-z]/.test(d.split('.')[0] || '')) continue;
    out.add(d);
  }
  return [...out];
}

function hitsOf(words, text) {
  const t = norm(text);
  const out = [];
  for (const w of words) {
    if (!w) continue;
    if (t.indexOf(w) >= 0) out.push(w);
  }
  return out;
}

function parseExtraWords(v) {
  if (Array.isArray(v)) return v.map(x => String(x || '').trim()).filter(Boolean).slice(0, 200);
  return String(v || '').split(/[\s,，、;；|]+/).map(x => x.trim()).filter(Boolean).slice(0, 200);
}

/**
 * @param {object} f  {title, slug, excerpt, description, keywords, content}
 * @param {object} opt {extraWords}
 * @returns {{hit:boolean, score:number, reasons:Array<{k:string,w:number,text:string}>, brief:string}}
 */
function analyze(f, opt) {
  const o = f || {};
  const cfg = opt || {};
  const title = norm(o.title);
  const kw = norm(o.keywords);
  const exc = norm(o.excerpt) + '\n' + norm(o.description);
  const body = norm(o.content);
  const slugTxt = norm(o.slug).replace(/[-_]+/g, ' ');

  const reasons = [];
  let score = 0;
  const add = (k, w, text) => {
    if (!w) return;
    score += w;
    reasons.push({ k, w, text: text || '' });
  };

  // 1) 站外域名
  const dTitle = domainsIn(title);
  const dMeta = domainsIn((kw + ' ' + exc + ' ' + slugTxt));
  const dBody = domainsIn(body);
  const dAll = new Set([...dTitle, ...dMeta, ...dBody]);
  if (dTitle.length) {
    add('标题站外域名', Math.min(8, 4 * dTitle.length), dTitle.slice(0, 3).join('、'));
  }
  const dMetaOnly = dMeta.filter(d => !dTitle.includes(d));
  if (dMetaOnly.length) {
    add('摘要/关键词站外域名', Math.min(4, 2 * dMetaOnly.length), dMetaOnly.slice(0, 3).join('、'));
  }
  if (dAll.size >= 3) {
    add('正文多站外域名', Math.min(4, dAll.size), [...dAll].slice(0, 4).join('、'));
  } else if (!dTitle.length && dBody.length) {
    // 只在正文里出现站外域名：单独不算重罪，记一点
    add('正文站外域名', Math.min(2, dBody.length), dBody.slice(0, 3).join('、'));
  }

  // 2) 博彩词（标题更重）
  const gTitle = hitsOf(GAMBLE, title);
  const gOther = hitsOf(GAMBLE, (kw + ' ' + exc + ' ' + body)).filter(w => !gTitle.includes(w));
  if (gTitle.length) add('标题博彩词', Math.min(8, 4 * gTitle.length), gTitle.slice(0, 3).join('、'));
  if (gOther.length) add('正文博彩词', Math.min(8, 2 * gOther.length), gOther.slice(0, 4).join('、'));

  // 3) 导流话术（注册网址/官网入口/下载安装…）
  const cTitle = hitsOf(CTA, title);
  const cOther = hitsOf(CTA, (kw + ' ' + exc + ' ' + body)).filter(w => !cTitle.includes(w));
  if (cTitle.length) add('标题导流话术', Math.min(6, 3 * cTitle.length), cTitle.slice(0, 3).join('、'));
  if (cOther.length) add('正文导流话术', Math.min(4, 1 * cOther.length), cOther.slice(0, 4).join('、'));

  // 4) 联系方式多通道
  const allTxt = title + '\n' + kw + '\n' + exc + '\n' + body;
  const chans = [];
  for (const c of CONTACTS) {
    c.re.lastIndex = 0;
    if (c.re.test(allTxt)) {
      c.re.lastIndex = 0;
      if (!chans.includes(c.k)) chans.push(c.k);
    }
    c.re.lastIndex = 0;
  }
  if (chans.length) {
    const w = Math.min(9, 3 * chans.length);
    add('引流联系方式', w, chans.join('/'));
    if (chans.length >= 2) add('多通道联系方式', 3, chans.join('+'));
  }

  // 5) 管理员自定义词（插件设置里填的）
  const extra = parseExtraWords(cfg.extraWords);
  if (extra.length) {
    const ex = hitsOf(extra, allTxt);
    if (ex.length) add('自定义屏蔽词', Math.min(20, 10 * ex.length), ex.slice(0, 4).join('、'));
  }

  const hit = score >= HIT_SCORE;
  const brief = reasons
    .filter(r => r.w > 0)
    .map(r => r.text ? (r.k + '「' + r.text + '」') : r.k)
    .join('；');

  return { hit, score, reasons, brief };
}

module.exports = {
  VERSION, HIT_SCORE, GAMBLE, CTA, CONTACTS, SAFE_DOMAIN_SUFFIX,
  analyze, parseExtraWords, domainsIn,
};
