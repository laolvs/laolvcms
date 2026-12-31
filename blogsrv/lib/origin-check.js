'use strict';

// S0-2 同源校验唯一出口（server.js 与 lib/admin-api.js 共用）。
// 实现在 lib/edge-guard.js（shared/edge-guard.js 的分发副本）；本文件只注入本站 Host 策略。
const G = require('./edge-guard');
const ORIGIN = (process.env.PUBLIC_ORIGIN || '').replace(/\/$/, '');
const OWN_HOST = (() => {
  try { return new URL(ORIGIN).hostname.toLowerCase(); } catch (e) { return ''; }
})();
const BACK_HOSTS = new Set(
  String(process.env.BACK_HOSTS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
);

function opts() {
  let base = '';
  try { base = String(require('./blog-host').baseDomain() || '').toLowerCase(); } catch (e) { }
  return { ownHost: OWN_HOST, backHosts: [...BACK_HOSTS], extraHosts: base ? [base] : [] };
}

function hostAllowed(hostHeader) { return G.hostAllowed(hostHeader, opts()); }
function sameOrigin(req) { return G.sameOrigin(req, opts()); }

module.exports = {
  sameOrigin, hostAllowed, bareHost: G.bareHost, OWN_HOST, BACK_HOSTS,
};
