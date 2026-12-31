'use strict';
/**
 * 下载统计插件（站内插件模块）
 *
 * 数据来源：Cloudflare 边缘日志（GraphQL httpRequestsAdaptiveGroups，按小时维度取回后
 * 归到站点本地时区的自然日），只统计 GET 请求里扩展名属于安装包/压缩包的下载路径，
 * 状态码只认 200（完整下载）与 206（分段/断点续传请求）。
 *
 * 为什么要存本地库：CF 的边缘日志只保留约 31 天，插件每日同步一份到 stats.db 后，
 * 历史下载量就永久保留（与访问数据一样，可以按任意区间回看趋势）。
 *
 * 采集节奏：
 *   - 启动后自动同步（没有历史数据时回补最近 backfillDays 天，有数据只刷近 2 天）
 *   - 每 30 分钟刷新近 2 天（当天的下载量可以近实时看到）
 *   - 每天 04:32 重算近 3 天（补 CF 日志的迟到）
 */
const fs = require('fs');
const https = require('https');
const T = require('./time');

const DEFAULT_TOKEN_FILE = '/app/data/downloads-cf-token';
const CF_URL = 'https://api.cloudflare.com/client/v4/graphql';
const DFLT_EXTS = ['.exe', '.msi', '.msix', '.zip', '.7z', '.rar', '.dmg', '.pkg',
  '.apk', '.xapk', '.deb', '.rpm', '.tar.gz', '.tgz', '.appimage'];

// 下载统计是按站点开通的插件：只有白名单里的站点（且配置 enabled）才启用，
// 菜单、面板、同步接口、调度器都按这个闸判定，其它站点完全看不到这个插件。
const ENABLED_DOMAINS = ['liulanqi.com'];

function siteAllowed(site) {
  const domain = String((site && site.domain) || '').toLowerCase().replace(/^www\./, '');
  return ENABLED_DOMAINS.indexOf(domain) >= 0;
}

/** 默认配置：只有白名单站点预置追踪目标并启用，其它站点默认关闭 */
function defaultConfig(site) {
  const domain = String((site && site.domain) || '').toLowerCase().replace(/^www\./, '');
  if (domain === 'liulanqi.com') {
    return {
      enabled: true,
      zone: '5c8eb6392565c862deb25e93abfde8ee',
      tokenFile: DEFAULT_TOKEN_FILE,
      targets: [
        { host: 'dl.liulanqi.com', prefix: '/' },
        { host: 'liulanqi.com', prefix: '/dl/' },
        { host: 'gustwriter.liulanqi.com', prefix: '/dl/' },
      ],
      exts: DFLT_EXTS.slice(),
      backfillDays: 31,
    };
  }
  return {
    enabled: false, zone: '', tokenFile: DEFAULT_TOKEN_FILE,
    targets: [], exts: DFLT_EXTS.slice(), backfillDays: 31,
  };
}

function normalizeConfig(raw, site) {
  const base = defaultConfig(site);
  const c = raw && typeof raw === 'object' ? raw : {};
  let rawTargets = c.targets;
  if (typeof rawTargets === 'string') {
    rawTargets = rawTargets.split(/\r?\n/).map(line => {
      const m = /^\s*(\S+)(?:\s+(\S+))?\s*$/.exec(line);
      return m ? { host: m[1], prefix: m[2] || '/' } : null;
    }).filter(Boolean);
  }
  const targets = Array.isArray(rawTargets) ? rawTargets : base.targets;
  const exts = Array.isArray(c.exts)
    ? c.exts
    : String(c.exts == null ? '' : c.exts).split(/[\s,，]+/);
  return {
    enabled: c.enabled === undefined ? !!base.enabled : !!c.enabled,
    zone: String(c.zone == null ? base.zone : c.zone).trim().slice(0, 64),
    tokenFile: String(c.tokenFile == null ? base.tokenFile : c.tokenFile).trim().slice(0, 200) || DEFAULT_TOKEN_FILE,
    targets: targets.map(t => ({
      host: String((t && t.host) || '').trim().toLowerCase().slice(0, 120),
      prefix: String((t && t.prefix) || '/').trim().slice(0, 200) || '/',
    })).filter(t => t.host).slice(0, 20),
    exts: exts.map(s => String(s || '').trim().toLowerCase()).filter(Boolean)
      .map(s => (s.startsWith('.') ? s : '.' + s)).slice(0, 30),
    backfillDays: Math.max(1, Math.min(60, parseInt(c.backfillDays, 10) || base.backfillDays || 31)),
  };
}

function getConfig(db, site) {
  let row = null;
  try {
    row = db.prepare('SELECT config FROM plugin_downloads_config WHERE site_id=?').get(site.id);
  } catch (e) { row = null; }
  if (row && row.config) {
    try { return normalizeConfig(JSON.parse(row.config), site); } catch (e) { }
  }
  return defaultConfig(site);
}

/** 该站点是否启用了下载统计插件（白名单 + 面板配置 enabled） */
function pluginOn(db, site) {
  if (!site || !siteAllowed(site)) return false;
  try { return !!getConfig(db, site).enabled; } catch (e) { return false; }
}

function saveConfig(db, site, cfg) {
  const clean = normalizeConfig(cfg, site);
  try {
    db.prepare(`INSERT INTO plugin_downloads_config(site_id,config,updated_at) VALUES (?,?,?)
      ON CONFLICT(site_id) DO UPDATE SET config=excluded.config, updated_at=excluded.updated_at`)
      .run(site.id, JSON.stringify(clean), Math.floor(Date.now() / 1000));
  } catch (e) { /* 表不存在时静默：面板仍可用默认配置 */ }
  return clean;
}

function readToken(cfg) {
  if (process.env.DOWNLOADS_CF_TOKEN) return String(process.env.DOWNLOADS_CF_TOKEN).trim();
  const files = [];
  if (cfg && cfg.tokenFile) files.push(cfg.tokenFile);
  if (files.indexOf(DEFAULT_TOKEN_FILE) < 0) files.push(DEFAULT_TOKEN_FILE);
  for (const f of files) {
    try {
      const s = fs.readFileSync(f, 'utf8').trim();
      if (s) return s;
    } catch (e) { }
  }
  return '';
}

function tokenStatus(cfg) {
  if (process.env.DOWNLOADS_CF_TOKEN) return { ok: true, from: 'env' };
  const f = (cfg && cfg.tokenFile) || DEFAULT_TOKEN_FILE;
  try {
    if (fs.statSync(f).size > 0) return { ok: true, from: f };
  } catch (e) { }
  return { ok: false, from: f };
}

function safeDecode(s) {
  try { return decodeURIComponent(s); } catch (e) { return String(s); }
}

function extMatch(file, exts) {
  const f = String(file || '').toLowerCase();
  return (exts || []).some(e => f.endsWith(e));
}

function platOf(s) {
  const x = String(s || '').toLowerCase();
  if (x.startsWith('win')) return 'Windows';
  if (x.startsWith('mac') || x === 'osx' || x === 'darwin') return 'macOS';
  if (x.startsWith('linux')) return 'Linux';
  if (x.startsWith('android')) return 'Android';
  if (x.startsWith('ios')) return 'iOS';
  return '';
}

function parseDownload(host, path, exts) {
  const h = String(host || '').toLowerCase();
  const rawPath = String(path || '');
  const file = safeDecode(rawPath.split('/').pop() || '');
  if (!file || !extMatch(file, exts)) return null;
  const segs = rawPath.split('/').filter(Boolean).map(safeDecode);
  const lower = segs.map(s => s.toLowerCase());
  const verIn = (s) => {
    const m = /(\d+\.\d+(?:\.\d+){0,2})/.exec(String(s || ''));
    return m ? m[1] : '';
  };
  let product = '';
  let platform = '';
  let version = '';

  if (h === 'liulanqi.com' || h === 'www.liulanqi.com') {
    const i = lower.indexOf('dl');
    if (i >= 0 && segs[i + 1]) {
      product = lower[i + 1];
      platform = platOf(lower[i + 2]) || '';
      if (lower[i + 2] && /^\d/.test(lower[i + 2])) version = verIn(lower[i + 2]);
    }
  } else if (h === 'dl.liulanqi.com') {
    if (segs.length >= 2) {
      product = lower[0];
      platform = platOf(lower[1]);
      if (segs[2] && /^\d/.test(segs[2])) version = verIn(segs[2]);
    }
  } else if (h.endsWith('.liulanqi.com')) {
    const sub = h.replace(/\.liulanqi\.com$/, '');
    if (sub !== 'www') product = sub;
    if (!product) {
      const i = lower.indexOf('dl');
      if (i >= 0 && segs[i + 1]) product = lower[i + 1].split(/[_\-. ]/)[0];
    }
  } else {
    product = lower[0] || '';
  }

  if (!product) product = lower[0] || 'other';
  if (!platform) {
    const pf = /(windows|win64|win32|x64|x86|macos|osx|mac|dmg|linux|android|ios|arm64)/i.exec(file);
    if (pf) platform = platOf(pf[0]) || '';
    if (!platform && /mac/i.test(rawPath)) platform = 'macOS';
    if (!platform && /win/i.test(rawPath)) platform = 'Windows';
  }
  if (!version) version = verIn(file) || verIn(rawPath);

  const cleanProduct = product.replace(/[^a-z0-9_-]/g, '') || 'other';
  return { product: cleanProduct, platform, version, file };
}

function cfRequest(token, query, variables, timeoutMs) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ query, variables });
    const req = https.request(CF_URL, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'User-Agent': 'mini-stats-downloads/1.0',
      },
      timeout: timeoutMs || 30000,
    }, res => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => { if (buf.length < 16 * 1024 * 1024) buf += c; });
      res.on('end', () => {
        if (res.statusCode !== 200) {
          return reject(new Error('CF API HTTP ' + res.statusCode + ' ' + buf.slice(0, 120)));
        }
        let d;
        try { d = JSON.parse(buf); } catch (e) { return reject(new Error('CF 返回解析失败')); }
        if (d.errors && d.errors.length) {
          return reject(new Error('CF: ' + (d.errors[0].message || '未知错误')));
        }
        const z = d.data && d.data.viewer && d.data.viewer.zones && d.data.viewer.zones[0];
        resolve((z && z.httpRequestsAdaptiveGroups) || []);
      });
    });
    req.on('timeout', () => req.destroy(new Error('CF 请求超时')));
    req.on('error', reject);
    req.end(body);
  });
}

const CF_QUERY = `query($z:String!,$a:DateTime!,$b:DateTime!,$host:String!,$like:String){
  viewer{zones(filter:{zoneTag:$z}){
    httpRequestsAdaptiveGroups(filter:{
      datetime_geq:$a, datetime_leq:$b,
      clientRequestHttpHost:$host,
      clientRequestHttpMethodName:"GET",
      clientRequestPath_like:$like
    }, limit:10000){
      count
      sum{edgeResponseBytes}
      dimensions{datetimeHour clientRequestHttpHost clientRequestPath edgeResponseStatus}
    }
  }}
}`;

function isoUtc(sec) {
  return new Date(sec * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function setSync(db, siteId, o) {
  try {
    const now = o.now || Math.floor(Date.now() / 1000);
    const ok = o.status === 'ok' ? 1 : 0;
    db.prepare(`INSERT INTO plugin_downloads_sync
        (site_id,last_run_at,last_ok_at,last_day,status,message,rows,backfill_ok)
        VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(site_id) DO UPDATE SET
        last_run_at=excluded.last_run_at,
        last_ok_at=CASE WHEN excluded.status='ok' THEN excluded.last_ok_at ELSE plugin_downloads_sync.last_ok_at END,
        last_day=CASE WHEN excluded.status='ok' THEN excluded.last_day ELSE plugin_downloads_sync.last_day END,
        status=excluded.status, message=excluded.message, rows=excluded.rows,
        backfill_ok=CASE WHEN excluded.backfill_ok=1 THEN 1 ELSE plugin_downloads_sync.backfill_ok END`)
      .run(siteId, now, ok ? now : 0, o.lastDay || '', o.status || '', String(o.message || '').slice(0, 300),
        o.rows || 0, o.backfillOk ? 1 : 0);
  } catch (e) { /* 表未建时忽略 */ }
}

function getSync(db, siteId) {
  try {
    return db.prepare('SELECT * FROM plugin_downloads_sync WHERE site_id=?').get(siteId) || null;
  } catch (e) { return null; }
}

const inFlight = new Map();

/**
 * 同步一个站点的下载日志
 * opts.days      要同步的天数（本地自然日，默认 2）
 * opts.daysList  直接指定日期数组 ['YYYY-MM-DD', ...]
 * opts.backfill  是否视作回补（成功后写 backfill_ok=1）
 */
function syncSite(db, site, opts) {
  const key = site.id;
  if (inFlight.has(key)) return inFlight.get(key);
  const p = doSync(db, site, opts || {}).finally(() => inFlight.delete(key));
  inFlight.set(key, p);
  return p;
}

async function doSync(db, site, opts) {
  const cfg = getConfig(db, site);
  const tz = site.tz_offset | 0;
  const nowSec = Math.floor(Date.now() / 1000);
  const want = Math.max(1, Math.min(62, parseInt(opts.days, 10) || 2));
  let days = Array.isArray(opts.daysList) && opts.daysList.length
    ? opts.daysList.slice().sort()
    : T.lastDays(want, nowSec, tz);

  if (!cfg.enabled) {
    return { ok: false, err: '下载统计插件未启用' };
  }
  if (!cfg.zone) {
    const msg = '未配置 Cloudflare Zone ID';
    setSync(db, site.id, { status: 'error', message: msg });
    return { ok: false, err: msg };
  }
  const token = readToken(cfg);
  if (!token) {
    const msg = '未找到 Cloudflare API 令牌（' + cfg.tokenFile + '）';
    setSync(db, site.id, { status: 'error', message: msg });
    return { ok: false, err: msg };
  }
  if (!cfg.targets.length) {
    const msg = '未配置要追踪的下载域名/路径';
    setSync(db, site.id, { status: 'error', message: msg });
    return { ok: false, err: msg };
  }
  setSync(db, site.id, { status: 'running', message: '正在同步 ' + days[0] + ' ~ ' + days[days.length - 1] });

  let totalRows = 0;
  try {
    // 每次最多查 7 天，避免单次 GraphQL 返回过大
    for (let i = 0; i < days.length; i += 7) {
      const chunk = days.slice(i, i + 7);
      const daySet = new Set(chunk);
      const fromSec = T.dayStartUtc(chunk[0], tz);
      const toSec = T.dayEndUtc(chunk[chunk.length - 1], tz);
      const a = isoUtc(fromSec);
      const b = isoUtc(Math.min(toSec, nowSec + 3600));
      const agg = new Map();

      for (const target of cfg.targets) {
        const like = target.prefix === '/' ? '/%' : (target.prefix.endsWith('/%') ? target.prefix : target.prefix.replace(/\/?$/, '/') + '%');
        const rows = await cfRequest(token, CF_QUERY, { z: cfg.zone, a, b, host: target.host, like });
        for (const r of rows) {
          const dm = r.dimensions || {};
          const status = Number(dm.edgeResponseStatus);
          if (status !== 200 && status !== 206) continue;
          const hourRaw = String(dm.datetimeHour || '');
          const hourSec = Math.floor(Date.parse(hourRaw) / 1000);
          if (!Number.isFinite(hourSec)) continue;
          const day = T.localDay(hourSec, tz);
          if (!daySet.has(day)) continue;
          const parsed = parseDownload(dm.clientRequestHttpHost || target.host, dm.clientRequestPath || '', cfg.exts);
          if (!parsed) continue;
          const hour = hourRaw.slice(0, 13) + ':00:00Z';
          const k = [hour, target.host, dm.clientRequestPath, status].join('\t');
          const cur = agg.get(k);
          const cnt = Number(r.count) || 0;
          const bytes = Number(r.sum && r.sum.edgeResponseBytes) || 0;
          if (cur) { cur.count += cnt; cur.bytes += bytes; }
          else {
            agg.set(k, {
              day, hour, host: target.host, path: String(dm.clientRequestPath || ''),
              status, count: cnt, bytes,
              product: parsed.product, platform: parsed.platform, version: parsed.version, file: parsed.file,
            });
          }
        }
      }

      const ins = db.prepare(`INSERT INTO plugin_downloads_hourly
        (site_id,day,hour,host,path,status,count,bytes,product,platform,version,file)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(site_id,hour,host,path,status) DO UPDATE SET
          day=excluded.day, count=excluded.count, bytes=excluded.bytes,
          product=excluded.product, platform=excluded.platform, version=excluded.version, file=excluded.file`);
      db.exec('BEGIN');
      try {
        const del = db.prepare('DELETE FROM plugin_downloads_hourly WHERE site_id=? AND day=?');
        for (const d of chunk) del.run(site.id, d);
        for (const v of agg.values()) {
          ins.run(site.id, v.day, v.hour, v.host, v.path, v.status, v.count, v.bytes,
            v.product, v.platform || '', v.version || '', v.file || '');
        }
        db.exec('COMMIT');
      } catch (e) {
        try { db.exec('ROLLBACK'); } catch (e2) { }
        throw e;
      }
      totalRows += agg.size;
      setSync(db, site.id, {
        status: 'running',
        message: '正在同步 ' + days[0] + ' ~ ' + days[days.length - 1] + '（已处理 ' + Math.min(i + 7, days.length) + '/' + days.length + ' 天）',
      });
    }

    const lastDay = days[days.length - 1];
    setSync(db, site.id, {
      status: 'ok',
      message: '同步完成：' + days[0] + ' ~ ' + lastDay + '，' + totalRows + ' 条',
      lastDay: lastDay,
      rows: totalRows,
      backfillOk: !!opts.backfill,
    });
    return { ok: true, rows: totalRows, days, from: days[0], to: lastDay };
  } catch (e) {
    const msg = String((e && e.message) || e || '同步失败').slice(0, 200);
    setSync(db, site.id, { status: 'error', message: msg, rows: totalRows });
    return { ok: false, err: msg, rows: totalRows };
  }
}

/** 汇总：按本地自然日窗口取数据；q.product 可筛某个产品 */
function stats(db, site, w, q) {
  const tz = site.tz_offset | 0;
  const qq = q || {};
  const product = qq.product ? String(qq.product).slice(0, 40) : '';
  const d1 = T.localDay(w.from, tz);
  const d2 = T.localDay(Math.max(w.from, Math.max(w.from, w.to - 1)), tz);
  const empty = {
    from: d1, to: d2, product, c200: 0, c206: 0, calls: 0, bytes: 0, files: 0,
    prev: { c200: 0, c206: 0, calls: 0, bytes: 0 },
    byDay: [], byProduct: [], byVersion: [], byFile: [],
    products: [], days: [], span: { min: null, max: null, days: 0 },
    sync: getSync(db, site.id),
  };
  try {
    const where = ['site_id=?', 'day>=?', 'day<=?'];
    const args = [site.id, d1, d2];
    if (product) { where.push('product=?'); args.push(product); }
    const W = where.join(' AND ');

    const tot = db.prepare(`SELECT
        COALESCE(SUM(CASE WHEN status=200 THEN count ELSE 0 END),0) c200,
        COALESCE(SUM(CASE WHEN status=206 THEN count ELSE 0 END),0) c206,
        COALESCE(SUM(count),0) calls,
        COALESCE(SUM(bytes),0) bytes,
        COUNT(DISTINCT host || path) files
      FROM plugin_downloads_hourly WHERE ${W}`).get(...args) || {};

    const spanDays = Math.max(1, Math.round((w.to - w.from) / 86400));
    const pw = reportWindowPrev(w, spanDays, tz);
    const pWhere = ['site_id=?', 'day>=?', 'day<=?'];
    const pArgs = [site.id, pw.d1, pw.d2];
    if (product) { pWhere.push('product=?'); pArgs.push(product); }
    const prev = db.prepare(`SELECT
        COALESCE(SUM(CASE WHEN status=200 THEN count ELSE 0 END),0) c200,
        COALESCE(SUM(CASE WHEN status=206 THEN count ELSE 0 END),0) c206,
        COALESCE(SUM(count),0) calls,
        COALESCE(SUM(bytes),0) bytes
      FROM plugin_downloads_hourly WHERE ${pWhere.join(' AND ')}`).get(...pArgs) || {};

    const byDayRaw = db.prepare(`SELECT day,
        SUM(CASE WHEN status=200 THEN count ELSE 0 END) c200,
        SUM(CASE WHEN status=206 THEN count ELSE 0 END) c206,
        SUM(count) calls, SUM(bytes) bytes
      FROM plugin_downloads_hourly WHERE ${W} GROUP BY day ORDER BY day`).all(...args);
    const dayMap = new Map(byDayRaw.map(r => [r.day, r]));

    const byProduct = db.prepare(`SELECT product,
        SUM(CASE WHEN status=200 THEN count ELSE 0 END) c200,
        SUM(CASE WHEN status=206 THEN count ELSE 0 END) c206,
        SUM(count) calls, SUM(bytes) bytes,
        COUNT(DISTINCT platform) platforms,
        COUNT(DISTINCT version) versions
      FROM plugin_downloads_hourly WHERE ${W}
      GROUP BY product ORDER BY c200 DESC, c206 DESC, calls DESC LIMIT 30`).all(...args);

    const byVersion = db.prepare(`SELECT product, platform, version,
        SUM(CASE WHEN status=200 THEN count ELSE 0 END) c200,
        SUM(CASE WHEN status=206 THEN count ELSE 0 END) c206,
        SUM(count) calls, SUM(bytes) bytes
      FROM plugin_downloads_hourly WHERE ${W}
      GROUP BY product, platform, version
      ORDER BY c200 DESC, c206 DESC, calls DESC LIMIT 60`).all(...args);

    const byFile = db.prepare(`SELECT product, platform, version, file, host, path,
        SUM(CASE WHEN status=200 THEN count ELSE 0 END) c200,
        SUM(CASE WHEN status=206 THEN count ELSE 0 END) c206,
        SUM(count) calls, SUM(bytes) bytes
      FROM plugin_downloads_hourly WHERE ${W}
      GROUP BY product, platform, version, file, host, path
      ORDER BY c200 DESC, c206 DESC, calls DESC LIMIT 80`).all(...args);

    const prodAll = db.prepare(`SELECT product, SUM(count) n FROM plugin_downloads_hourly
      WHERE site_id=? GROUP BY product ORDER BY n DESC LIMIT 30`).all(site.id);
    const span = db.prepare(`SELECT MIN(day) min, MAX(day) max, COUNT(DISTINCT day) days,
        SUM(count) calls FROM plugin_downloads_hourly WHERE site_id=?`).get(site.id) || {};

    // 补齐区间内每一天（图表用），最多绘 180 天
    const byDay = [];
    const allDays = daysBetween(d1, d2);
    const drawn = allDays.length > 180 ? allDays.slice(allDays.length - 180) : allDays;
    for (const d of drawn) {
      const r = dayMap.get(d);
      byDay.push({
        day: d,
        c200: r ? Number(r.c200) || 0 : 0,
        c206: r ? Number(r.c206) || 0 : 0,
        calls: r ? Number(r.calls) || 0 : 0,
        bytes: r ? Number(r.bytes) || 0 : 0,
      });
    }

    return Object.assign(empty, {
      c200: Number(tot.c200) || 0,
      c206: Number(tot.c206) || 0,
      calls: Number(tot.calls) || 0,
      bytes: Number(tot.bytes) || 0,
      files: Number(tot.files) || 0,
      prev: {
        c200: Number(prev.c200) || 0, c206: Number(prev.c206) || 0,
        calls: Number(prev.calls) || 0, bytes: Number(prev.bytes) || 0,
      },
      byDay, byProduct, byVersion, byFile, products: prodAll,
      span: {
        min: span.min || null, max: span.max || null,
        days: Number(span.days) || 0, calls: Number(span.calls) || 0,
      },
      sync: getSync(db, site.id),
    });
  } catch (e) {
    return empty;
  }
}

function reportWindowPrev(w, spanDays, tz) {
  const d1 = T.localDay(w.from - spanDays * 86400, tz);
  const d2 = T.localDay(w.from - 1, tz);
  return { d1, d2 };
}

function daysBetween(d1, d2) {
  const out = [];
  const a = Date.parse(d1 + 'T00:00:00Z') / 1000;
  const b = Date.parse(d2 + 'T00:00:00Z') / 1000;
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return out;
  const n = Math.min(1000, Math.round((b - a) / 86400));
  for (let i = 0; i <= n; i++) out.push(new Date((a + i * 86400) * 1000).toISOString().slice(0, 10));
  return out;
}

let schedulerStarted = false;

/** 启动自动同步（只在 server.js 直接运行时调用） */
function startScheduler(db, log, onSynced) {
  if (schedulerStarted) return;
  schedulerStarted = true;
  const say = (m) => { if (typeof log === 'function') log(m); };

  const tick = async (why) => {
    let sites = [];
    try { sites = db.prepare('SELECT * FROM sites WHERE COALESCE(archived,0)=0').all(); } catch (e) { return; }
    for (const site of sites) {
      if (!siteAllowed(site)) continue;
      let cfg;
      try { cfg = getConfig(db, site); } catch (e) { continue; }
      if (!cfg.enabled || !cfg.targets.length) continue;
      const sy = getSync(db, site.id);
      const needBackfill = !sy || !sy.backfill_ok;
      try {
        if (needBackfill) {
          const r = await syncSite(db, site, { days: cfg.backfillDays, backfill: true });
          say('[downloads] ' + site.id + ' 回补 ' + cfg.backfillDays + ' 天: ' + (r.ok ? 'ok ' + r.rows + ' 行' : r.err));
          if (r.ok && typeof onSynced === 'function') { try { onSynced(site); } catch (e) { } }
        } else {
          const days = why === 'daily' ? 3 : 2;
          const r = await syncSite(db, site, { days });
          if (!r.ok) say('[downloads] ' + site.id + ' 同步失败: ' + r.err);
          else if (typeof onSynced === 'function') { try { onSynced(site); } catch (e) { } }
        }
      } catch (e) {
        say('[downloads] ' + site.id + ' 同步异常: ' + (e && e.message));
      }
    }
  };

  const t0 = setTimeout(() => { tick('startup').catch(() => { }); }, 8000);
  if (t0.unref) t0.unref();
  const iv = setInterval(() => { tick('refresh').catch(() => { }); }, 30 * 60 * 1000);
  if (iv.unref) iv.unref();
  const daily = () => {
    const now = new Date();
    const next = new Date(now);
    next.setHours(4, 32, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    const t = setTimeout(() => { tick('daily').catch(() => { }); daily(); }, next - now);
    if (t.unref) t.unref();
  };
  daily();
}

module.exports = {
  ENABLED_DOMAINS, siteAllowed, pluginOn,
  defaultConfig, normalizeConfig, getConfig, saveConfig,
  readToken, tokenStatus, parseDownload,
  syncSite, getSync, stats, startScheduler,
  DEFAULT_TOKEN_FILE,
};
