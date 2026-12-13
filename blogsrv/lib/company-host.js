'use strict';


const D = require('./db');


function norm(v) {
  return String(v || '').trim().toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
}


function host() {
  try { return norm(D.opt('site.company_host', '')); } catch (e) { return ''; }
}


function isCompany(req) {
  const H = host();
  if (H) {
    const raw = String((req && req.headers
      && (req.headers['x-forwarded-host'] || req.headers.host)) || '');
    const h = norm(raw.split(',')[0]);
    if (h === H || h === 'www.' + H) return true;
  }
  return isCorpTenant(req);
}


function isCorpTenant(req) {
  try {
    const B = require('./blog-host');
    const b = B.current && B.current();
    if (!b) return false;
    return String(b.kind || '') === 'corp';
  } catch (e) { return false; }
}


function corpOn() {
  try { return require('./installed').has('corp'); } catch (e) { return false; }
}


function active(req) { return isCompany(req) && corpOn(); }


function origin() {
  const H = host();
  if (!H) return '';
  
  const local = /^(localhost|127\.)/.test(H) || !H.includes('.');
  return (local ? 'http://' : 'https://') + H;
}


const KEEP = [
  '/theme.css', '/theme/', '/uploads/', '/static/', '/favicon', '/site.webmanifest',
  '/robots.txt', '/sitemap.xml', '/account-api/', '/health', '/inquiry',
];
function keepPath(p) {
  const s = String(p || '');
  return KEEP.some(k => (k.endsWith('/') ? s.startsWith(k) : s === k || s.startsWith(k)));
}

module.exports = { host, isCompany, corpOn, active, origin, keepPath, norm };
