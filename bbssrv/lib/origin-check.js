'use strict';

// 同源校验唯一出口（server.js 各处 sameOrigin 共用）。
// 实现在 lib/edge-guard.js（shared/edge-guard.js 的分发副本）；本文件只注入论坛 Host 策略。
const G = require('./edge-guard');
const PUBLIC_ORIGIN = (process.env.PUBLIC_ORIGIN || '').replace(/\/$/, '');
const OWN_HOST = (() => {
  try { return new URL(PUBLIC_ORIGIN).hostname.toLowerCase(); } catch (e) { return ''; }
})();
// 同网段内部容器互调（如博客配色同步 POST /api/channel/theme）用容器名做 Host，
// 必须放进精确白名单，否则 C1 的 Host 闸门会把内部调用误判 421。
const INTERNAL_BACK_HOSTS = ['bbssrv', 'mini-stats', 'blogsrv-new', 'accountd', 'dirsrv', 'codesrv'];
const BACK_HOSTS = new Set(
  String(process.env.BACK_HOSTS || '')
    .split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
);
const OPTS = { ownHost: OWN_HOST, backHosts: [...BACK_HOSTS, ...INTERNAL_BACK_HOSTS] };

function hostAllowed(hostHeader) { return G.hostAllowed(hostHeader, OPTS); }
function sameOrigin(req) { return G.sameOrigin(req, OPTS); }

module.exports = {
  sameOrigin, hostAllowed, bareHost: G.bareHost, OWN_HOST, BACK_HOSTS,
};
