'use strict';


const LANDING_ON = String(process.env.CH_LANDING || '') === '1';
const SEG_PAGES = new Set(['chaqi', 'chachang', 'chadian', 'chaguan', 'chalou', 'chahuosuo', 'charen']);

const RESERVED = new Set([
  'login', 'register', 'user', 'admin', 'feed', 'sitemap.xml', 'search', 'healthz',
  'page', 'category', 'tag', 'archives', 'themes', 'plugins', 'uploads', 'install',
  'logout', 'count', 'sitemap', 'pages', 'svg-dl', 'comment', 'comment-vote', 'links', 'contact',
  
  'latest',
  
  'domains',
  
  'help',
  
  'my',
  
  'subscribe', 'unsubscribe',
  
  'member',
]);


if (LANDING_ON) {
  for (const w of ['pricing', 'upgrade', 'order', ...SEG_PAGES]) RESERVED.add(w);
}

function resolve(path, query, langs) {
  const segs = String(path || '').split('/').filter(s => s !== '');
  const q = query || new URLSearchParams();

  if (segs.length === 0) {
    return { kind: 'home', page: pageOf(q) };
  }

  const head = segs[0].toLowerCase();

  if (head === 'healthz') return { kind: 'health' };

  if (Array.isArray(langs) && langs.includes(head) && head !== 'zh') {
    const r = resolve('/' + segs.slice(1).join('/'), q, langs);
    r.lang = head;
    return r;
  }

  
  if (LANDING_ON) {
    if (head === 'pricing') return { kind: 'pricing' };
    if (head === 'upgrade') {
      const no = String(segs[1] || '').trim().toUpperCase();
      if (!no) {
        return {
          kind: 'upgrade',
          kindArg: String(q.get('kind') || '').toLowerCase(),
          site: String(q.get('site') || ''),
        };
      }
      if (!/^CK\d{8}-[0-9A-F]{6}$/.test(no)) return { kind: '404' };
      const act = String(segs[2] || '').toLowerCase();
      if (!act) return { kind: 'order', no };
      if (act === 'proof') return { kind: 'order_proof', no };
      return { kind: '404' };
    }
    if (SEG_PAGES.has(head)) return { kind: 'segment', slug: head };
  }

  if (head === 'category' || head === 'tag') {
    const type = head === 'category' ? 'category' : 'tag';
    if (!segs[1]) {
      return { kind: type === 'tag' ? 'tags_index' : 'cats_index' };
    }
    let page = 1;
    if (segs[2] === 'page' && segs[3] && /^\d+$/.test(segs[3])) page = Math.max(1, Number(segs[3]));
    return { kind: 'meta_list', type, slug: segs[1], page };
  }

  if (head === 'archives') {
    if (!segs[1]) return { kind: 'archives_overview' };
    const y = Number(segs[1]);
    const m = segs[2] && /^\d+$/.test(segs[2]) ? Number(segs[2]) : 0;
    if (!Number.isInteger(y) || y < 1970 || y > 2200 || m < 0 || m > 12) return { kind: '404' };
    
    let page = 1;
    if (segs[3] === 'page' && segs[4] && /^\d+$/.test(segs[4])) page = Math.max(1, Number(segs[4]));
    else if (segs[2] === 'page' && segs[3] && /^\d+$/.test(segs[3])) page = Math.max(1, Number(segs[3]));
    return { kind: 'archives_list', year: y, month: m, page };
  }

  if (head === 'search') {
    
    return { kind: 'search', q: String(q.get('q') || '').trim(), page: pageOf(q) };
  }

  if (head === 'feed') return { kind: 'feed' };
  
  if (head === 'latest') {
    let page = 1;
    if (segs[1] === 'page' && segs[2] && /^\d+$/.test(segs[2])) page = Math.max(1, Number(segs[2]));
    else if (segs[1] && /^\d+$/.test(segs[1])) page = Math.max(1, Number(segs[1]));
    return { kind: 'latest', page };
  }
  if (head === 'sitemap.xml') return { kind: 'sitemap' };
  if (head === 'sitemap' || head === 'sitemap.html') return { kind: 'sitemap_page' };
  if (head === 'pages') return { kind: 'pages_list' };
  if (head === 'links') return { kind: 'links' };
  
  if (head === 'contact') return { kind: 'contact' };
  
  if (head === 'help') return { kind: 'help' };

  
  if (head === 'subscribe') {
    return { kind: 'subscribe', act: (segs[1] || '').toLowerCase() };
  }
  if (head === 'unsubscribe') return { kind: 'unsubscribe' };

  
  if (head === 'member') return { kind: 'member', act: (segs[1] || '').toLowerCase() };

  if (head === 'login') return { kind: 'login' };
  if (head === 'register') return { kind: 'register' };
  
  if (head === 'domains') return { kind: 'domains', act: (segs[1] || '').toLowerCase() };
  if (head === 'logout') return { kind: 'logout' };
  if (head === 'comment') return { kind: 'comment' };
  if (head === 'comment-vote') return { kind: 'comment_vote' };

  if (head === 'user') {
    const sub = (segs[1] || 'profile').toLowerCase();
    return { kind: 'user', sub };
  }

  
  if (head === 'my') {
    const sub = (segs[1] || 'profile').toLowerCase();
    return { kind: 'user', sub, viaMy: true };
  }

  if (head === 'account') {
    const p = String(q.get('p') || '').toLowerCase();
    const MAP = {
      '': 'profile', overview: 'profile', security: 'profile', password: 'profile',
      sites: 'sites', site: 'sites',
      favorites: 'favorites', fav: 'favorites',
      notifications: 'notifications', notify: 'notifications',
      comments: 'comments', notes: 'notes', forum: 'forum', history: 'history',
      messages: 'messages', inbox: 'messages', pm: 'messages',
    };
    return { kind: 'user', sub: MAP[p] || (segs[1] || 'profile').toLowerCase(), viaAccount: true };
  }

  if (head === 'page' && segs[1] && /^\d+$/.test(segs[1])) {
    return { kind: 'home', page: Math.max(1, Number(segs[1])) };
  }

  if (segs.length === 1) {
    const last = segs[0];
    if (/\.html$/i.test(last)) {
      const slug = last.slice(0, -5);
      if (!slug || RESERVED.has(slug.toLowerCase())) return { kind: '404' };
      return { kind: 'single', slug };
    }
  }

  return { kind: '404' };
}

function pageOf(q) {
  const n = Number(q.get('page') || 1);
  return Number.isInteger(n) && n > 0 ? n : 1;
}

function prefix(lang) {
  return !lang || lang === 'zh' ? '' : '/' + lang;
}

function postUrl(lang, slug) {
  return prefix(lang) + '/' + encodeURIComponent(slug) + '.html';
}

const FIXED_PAGE = new Set(['links']);

function pagePath(lang, slug) {
  const s = String(slug || '');
  if (FIXED_PAGE.has(s.toLowerCase())) return prefix(lang) + '/' + encodeURIComponent(s);
  return postUrl(lang, s);
}

function metaUrl(lang, type, slug) {
  return prefix(lang) + '/' + type + '/' + encodeURIComponent(slug) + '/';
}

function pageUrl(lang, base, page) {
  if (!page || page <= 1) return base;
  const tail = base.endsWith('/') ? 'page/' + page + '/' : '/page/' + page;
  return prefix(lang) + base.replace(prefix(lang), '') + tail;
}

module.exports = { resolve, prefix, postUrl, pagePath, FIXED_PAGE, metaUrl, pageUrl, RESERVED, pageOf };
