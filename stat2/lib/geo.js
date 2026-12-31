'use strict';
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const ip2 = require('./ip2region');

const XDB = process.env.IP2REGION_DB || path.join(__dirname, '..', 'data', 'ip2region_v4.xdb');
let available = null;
function ready() {
  if (available === null) available = fs.existsSync(XDB);
  return available;
}

function clientIp(req) {
  return String(require('./edge-guard').clientIp(req, { trustForwarded: true, cfFirst: true }))
    .replace(/^::ffff:/, '').slice(0, 60);
}

function digest(ip, salt, day) {
  const ip_hash = crypto.createHash('sha256').update(ip + '|' + day + '|' + (salt || 'ministats')).digest('hex').slice(0, 16);
  const m = /^(\d{1,3}\.\d{1,3}\.\d{1,3}\.)\d{1,3}$/.exec(ip);
  const ip_prefix = m ? m[1] : '';
  return { ip_hash, ip_prefix };
}

function lookup(ip) {
  const empty = { country: '', region: '', city: '', isp: '' };
  if (!ip || !ready()) return empty;
  let r = null;
  try { r = ip2.search(ip, XDB); } catch { return empty; }
  if (!r || !r.country || r.country === 'Reserved') return empty;
  const clean = v => (v && v !== '0' ? v : '');
  return {
    country: r.country,
    region: clean(r.region),
    city: clean(r.city),
    isp: clean(r.isp),
  };
}

function ipInRule(ip, cidr) {
  if (!ip) return false;
  const rule = String(cidr || '').trim();
  if (!rule) return false;
  if (!rule.includes('/')) return rule === ip || rule === ip.replace(/\.\d+$/, '.0');
  const [net, bitsStr] = rule.split('/');
  const bits = parseInt(bitsStr, 10);
  const toNum = a => a.split('.').reduce((n, x) => (n << 8) + (parseInt(x, 10) || 0), 0) >>> 0;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(net) || !/^\d+\.\d+\.\d+\.\d+$/.test(ip)) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (toNum(ip) & mask) === (toNum(net) & mask);
}

module.exports = { clientIp, digest, lookup, ipInRule, ready, XDB };
