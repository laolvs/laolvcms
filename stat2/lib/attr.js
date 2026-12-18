'use strict';

const S = require('./sources.json');

function hostOf(raw) {
  if (!raw) return null;
  try { return new URL(raw, 'https://x.invalid').hostname.toLowerCase().replace(/^www\./, ''); }
  catch { return null; }
}

function urlOf(raw) {
  try { return new URL(raw, 'https://x.invalid'); } catch { return null; }
}

const stripWww = h => String(h || '').toLowerCase().replace(/^www\./, '');

function inDomain(host, domain) {
  const d = stripWww(domain);
  return host === d || host.endsWith('.' + d);
}

function matchEntry(host, list) {
  if (!host) return null;
  const h = stripWww(host);
  for (const e of list || []) {
    if ((e.hosts || []).some(x => h === stripWww(x))) return e;
    if ((e.domains || []).some(d => inDomain(h, d))) return e;
    for (const w of e.wildcard || []) if (h.startsWith(w)) return e;
  }
  return null;
}

let spamRe = null;
function isSpamHost(host) {
  if (!host) return false;
  if (!spamRe) {
    const pats = (S.spam && S.spam.hostPatterns) || [];
    spamRe = new RegExp(pats.join('|'), 'i');
  }
  return spamRe.test(stripWww(host));
}

function matchAiByUrl(u) {
  if (!u) return null;
  const h = stripWww(u.hostname);
  for (const e of S.ai) {
    for (const r of e.pathRules || []) {
      if (inDomain(h, r.domain) && String(u.pathname || '').includes(r.includes)) return e;
    }
    for (const r of e.queryRules || []) {
      if (inDomain(h, r.domain) && u.searchParams.get(r.param) === r.value) return e;
    }
  }
  return null;
}

function extractTerm(u, entry) {
  if (!entry || !entry.termParams || !u) return '';
  for (const p of entry.termParams) {
    const v = u.searchParams.get(p);
    if (v) return v.slice(0, 200);
  }
  return '';
}

function matchAiByUtm(src) {
  const u = stripWww(src);
  for (const e of S.ai) {
    if ((e.aliases || []).some(a => a === u)) return e;
  }
  return matchEntry(u, S.ai);
}


function isFakeBot(ua, engineName) {
  const s = String(ua || '').trim();
  if (!s) return false;
  const F = S.fakeBot || {};
  if (F.uaEqualsName !== false && engineName) {
    
    const norm = s.replace(/\s+/g, '').toLowerCase();
    const base = String(engineName).replace(/\([^)]*\)/g, '').replace(/\s+/g, '').toLowerCase();
    if (norm === base) return true;
  }
  const minLen = Number(F.uaMinLen) || 25;
  if (s.length < minLen && !/Mozilla/i.test(s)) return true;
  return false;
}

function uaListsHit(list, uaLow) {
  for (const k of list || []) {
    if (uaLow.includes(String(k).toLowerCase())) return true;
  }
  return false;
}

// 国产 AI 助手 App 的内置浏览器（豆包 / 元宝 / Kimi / 通义…）：
// UA 里带 `AppName/doubao` 或 `;doubao;` —— 这是**真人在 AI App 里打开网页**（AI 引荐流量），
// 不是爬虫。此前 `Doubao` 关键字大小写敏感，`AppName/doubao` 侥幸没被撞上；
// 改成大小写不敏感后会误归 bot_ai/Doubao-Bot，所以在这里先认出来，直接归 ai。
const AI_APP_UA = /(?:\bAppName\/|;)(doubao|kimi|qwen|yuanbao|deepseek|wenxin|yiyan)(?:[;\s/]|$)/i;
const AI_APP_NAME = { doubao: 'doubao', kimi: 'kimi', qwen: 'qwen', yuanbao: 'yuanbao', deepseek: 'deepseek', wenxin: 'wenxin', yiyan: 'wenxin' };

function classify({ ref, ua, siteDomain, utmSource, utmMedium }) {
  const uaStr = ua || '';
  const uaLow = uaStr.toLowerCase();

  const aiApp = AI_APP_UA.exec(uaStr);
  if (aiApp) return { category: 'ai', name: AI_APP_NAME[aiApp[1].toLowerCase()] || aiApp[1].toLowerCase(), term: '' };

  // ★ UA 关键字一律大小写不敏感（2026-12-18）：
  //   sources.json 里写的是 Meta-ExternalAgent，线上真实 UA 是
  //   `...(compatible; meta-externalagent/1.1)`，全小写 —— 旧的 includes 大小写敏感，
  //   240 条 51puer 抓取全落进 direct。搜索引擎/工具类同理，不能要求对方按我们的写法大小写。
  // ★ 但 Electron 桌面 App 外壳不是爬虫（2026-12-18）：
  //   大小写不敏感之后 `@deepseek-ai/dsh-desktop/0.2.2 ... Electron/44.7.0` 会撞上
  //   aiBots 的 `DeepSeek` 关键字；WorkBuddy/Qoder/MiCo 这些桌面客户端同理。
  //   对方是人用客户端在看网页 —— 名单匹配一律跳过，让它们按 direct/来路正常归类。
  const appShell = /Electron\/|AppName\/|aweme_[A-Za-z0-9_]+ |JsSdk\/|MicroMessenger/i.test(uaStr);
  for (const b of appShell ? [] : S.aiBots) {
    if (uaListsHit(b.ua, uaLow)) {
      return (!b.noFake && isFakeBot(uaStr, b.name))
        ? { category: 'bot_fake', name: b.name, term: '', kind: b.kind || 'training' }
        : { category: 'bot_ai', name: b.name, term: '', kind: b.kind || 'training' };
    }
  }
  for (const b of appShell ? [] : S.searchBots || []) {
    if (uaListsHit(b.ua, uaLow)) {
      return (!b.noFake && isFakeBot(uaStr, b.name))
        ? { category: 'bot_fake', name: b.name, term: '', kind: 'search' }
        : { category: 'bot_search', name: b.name, term: '', kind: 'search' };
    }
  }
  for (const b of S.otherBots) {
    if (uaListsHit(b.ua, uaLow)) return { category: 'bot', name: b.name, term: '', kind: 'other' };
  }

  const u = ref ? urlOf(ref) : null;
  const refHost = u ? stripWww(u.hostname) : null;
  const self = stripWww(siteDomain);
  if (refHost && self && inDomain(refHost, self)) return { category: 'internal', name: 'internal', term: '' };

  if (utmSource) {
    const hit = matchAiByUtm(utmSource);
    if (hit) return { category: 'ai', name: hit.name, term: '' };
  }

  const byUrl = matchAiByUrl(u);
  if (byUrl) return { category: 'ai', name: byUrl.name, term: '' };

  const aiHit = matchEntry(refHost, S.ai);
  if (aiHit) return { category: 'ai', name: aiHit.name, term: '' };

  const sh = matchEntry(refHost, S.search);
  if (sh) return { category: 'search', name: sh.name, term: extractTerm(u, sh) };

  if (utmSource) return { category: 'campaign', name: utmSource.slice(0, 100), term: utmMedium || '' };

  const so = matchEntry(refHost, S.social) || S.social.find(e => (e.ua || []).some(k => uaStr.includes(k)));
  if (so) return { category: 'social', name: so.name, term: '' };

  if (isSpamHost(refHost)) return { category: 'spam', name: refHost, term: '' };

  if (refHost) return { category: 'referral', name: refHost, term: '' };

  return { category: 'direct', name: 'direct', term: '' };
}


const MOBILE_RE = /Mobile|iPhone|iPod|Android(?!.*Tablet)|Windows Phone|HarmonyOS/i;
const TABLET_RE = /iPad|Tablet|PlayBook|Silk/i;

function parseUA(ua) {
  const s = ua || '';

  let device = 'desktop';
  if (TABLET_RE.test(s)) device = 'tablet';
  else if (MOBILE_RE.test(s)) device = 'mobile';

  let os = '其他';
  if (/Windows NT 10/.test(s)) os = 'Windows 10/11';
  else if (/Windows NT 6\.3/.test(s)) os = 'Windows 8.1';
  else if (/Windows NT 6\.1/.test(s)) os = 'Windows 7';
  else if (/Windows/.test(s)) os = 'Windows';
  else if (/HarmonyOS/.test(s)) os = 'HarmonyOS';
  else if (/Android[\/ ]?([\d.]+)/.test(s)) os = 'Android ' + (/Android[\/ ]?([\d.]+)/.exec(s)[1] || '');
  else if (/iPhone|iPad|iPod/.test(s)) {
    const m = /OS (\d+)[._](\d+)/.exec(s);
    os = m ? `iOS ${m[1]}.${m[2]}` : 'iOS';
  } else if (/Mac OS X/.test(s)) {
    const m = /Mac OS X (\d+)[._](\d+)/.exec(s);
    os = m ? `macOS ${m[1]}.${m[2]}` : 'macOS';
  } else if (/CrOS/.test(s)) os = 'Chrome OS';
  else if (/Linux/.test(s)) os = 'Linux';

  let browser = '其他';
  const v = re => { const m = re.exec(s); return m ? ' ' + String(m[1]).split('.')[0] : ''; };
  if (/MicroMessenger/i.test(s)) browser = '微信内置' + v(/MicroMessenger\/([\d.]+)/i);
  else if (/QQBrowser\//i.test(s)) browser = 'QQ 浏览器' + v(/QQBrowser\/([\d.]+)/i);
  else if (/UCBrowser\//i.test(s)) browser = 'UC 浏览器' + v(/UCBrowser\/([\d.]+)/i);
  else if (/Edg\//i.test(s)) browser = 'Edge' + v(/Edg\/([\d.]+)/i);
  else if (/EdgA\//i.test(s)) browser = 'Edge' + v(/EdgA\/([\d.]+)/i);
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera' + v(/(?:OPR|Opera)\/([\d.]+)/i);
  else if (/Firefox\//i.test(s)) browser = 'Firefox' + v(/Firefox\/([\d.]+)/i);
  else if (/Chrome\//i.test(s)) browser = 'Chrome' + v(/Chrome\/([\d.]+)/i);
  else if (/Safari\//.test(s)) browser = 'Safari' + v(/Version\/([\d.]+)/i);

  return { device, os: os.trim(), browser: browser.trim() };
}

function parseLang(h) {
  if (!h) return '';
  const first = String(h).split(',')[0].trim();
  return first.slice(0, 20);
}

function safeTz(tz) {
  const s = String(tz || '');
  return /^[A-Za-z_\/+-]{1,40}$/.test(s) ? s : '';
}

module.exports = { classify, parseUA, parseLang, safeTz, hostOf, matchEntry, inDomain, isSpamHost, matchAiByUtm, isFakeBot };
