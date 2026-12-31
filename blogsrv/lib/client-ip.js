'use strict';

// 真实客户端 IP 唯一出口（server.js 与 lib/corp-route.js 共用）。
// 实现在 lib/edge-guard.js（shared/edge-guard.js 的分发副本）；只信任来自本机/内网反代
// 的连接上的转发头，外网直连忽略客户端自带的 X-Real-IP / XFF / CF-Connecting-IP。
const G = require('./edge-guard');
const OPTS = { trustForwarded: true };

function clientIp(req) { return G.clientIp(req, OPTS); }
function isHttps(req) { return G.isHttps(req, OPTS); }
function isTrustedProxy(ip) { return G.isTrustedProxy(ip); }

module.exports = { isTrustedProxy, clientIp, isHttps };
