'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { URL } = require('url');

const VERSION = process.env.LAOLV_VERSION || '1.2.0';
const HOME = path.resolve(process.env.LAOLV_HOME || '/home');
const KEY = String(process.env.CHANNEL_ADMIN_KEY || '');
const BASE = String(process.env.CHANNELS_BASE || '');
const PROJECT = String(process.env.LAOLV_PROJECT || 'laolv-blog');
const DATA = path.resolve(process.env.LAOLV_DATA || path.join(HOME, 'data'));
const LIMIT = 200 * 1024 * 1024;

if (!KEY) {
  console.error('[installer] CHANNEL_ADMIN_KEY 为空，拒绝启动（没有密钥等于谁都能装东西）');
  process.exit(1);
}

const jobs = new Map();
let busy = null;

function now() { return new Date().toISOString(); }

function sha256File(f) {
  return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
}

function catalog() {
  const p = path.join(HOME, 'channels', 'catalog.json');
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) { return { version: VERSION, channels: {} }; }
}

function installed() {
  const dir = path.join(HOME, 'channels');
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { names = []; }
  for (const n of names) {
    const f = path.join(dir, n, 'channel.json');
    if (!fs.existsSync(f)) continue;
    try {
      const c = JSON.parse(fs.readFileSync(f, 'utf8'));
      out.push({ key: c.key, name: c.name, version: c.version, services: c.services || [] });
    } catch (e) { out.push({ key: n, name: n, broken: String(e && e.message) }); }
  }
  return out;
}

function run(cmd, args, opt) {
  return new Promise((resolve) => {
    const o = opt || {};
    const p = spawn(cmd, args, { cwd: o.cwd || HOME, env: Object.assign({}, process.env, o.env || {}) });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      try { p.kill('SIGKILL'); } catch (e) {}
      resolve({ code: 124, out, err: err + '\n[超时]' });
    }, o.timeout || 180000);
    p.stdout.on('data', d => { out += d; if (o.onLine) String(d).split('\n').forEach(x => x && o.onLine(x)); });
    p.stderr.on('data', d => { err += d; if (o.onLine) String(d).split('\n').forEach(x => x && o.onLine(x)); });
    p.on('error', e => { clearTimeout(timer); resolve({ code: 127, out, err: String(e && e.message) }); });
    p.on('close', c => { clearTimeout(timer); resolve({ code: c, out, err }); });
  });
}

function log(job, line) {
  const s = '[' + now().slice(11, 19) + '] ' + line;
  job.log.push(s);
  if (job.log.length > 400) job.log.shift();
}

function download(url, dest, job, hop) {
  return new Promise((resolve, reject) => {
    const n = hop || 0;
    if (n > 5) return reject(new Error('重定向太多'));
    const u = new URL(url);
    const mod = u.protocol === 'http:' ? require('http') : require('https');
    const req = mod.get(u, { timeout: 60000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, u).toString();
        return download(next, dest, job, n + 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error('下载失败 HTTP ' + res.statusCode));
      }
      const total = Number(res.headers['content-length'] || 0);
      if (total && total > LIMIT) { res.resume(); return reject(new Error('包太大：' + total)); }
      let got = 0;
      const h = crypto.createHash('sha256');
      const w = fs.createWriteStream(dest);
      res.on('data', d => {
        got += d.length;
        if (got > LIMIT) { req.destroy(); w.destroy(); reject(new Error('超过大小上限')); return; }
        h.update(d);
      });
      res.pipe(w);
      w.on('finish', () => resolve({ bytes: got, sha256: h.digest('hex') }));
      w.on('error', reject);
    });
    req.on('timeout', () => { req.destroy(new Error('下载超时')); });
    req.on('error', reject);
  });
}

async function extract(tgz, dest, job) {
  const list = await run('tar', ['-tzf', tgz], { timeout: 60000 });
  if (list.code !== 0) throw new Error('包读不了：' + list.err.slice(0, 300));
  const bad = list.out.split('\n').filter(Boolean).some(x => x.startsWith('/') || x.split('/').includes('..'));
  if (bad) throw new Error('包里含绝对路径或 ..，拒绝解包');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  const r = await run('tar', ['-xzf', tgz, '-C', dest, '--strip-components=1'], { timeout: 120000 });
  if (r.code !== 0) throw new Error('解包失败：' + r.err.slice(0, 300));
}

function composeArgs(extra) {
  return ['compose', '--project-directory', HOME, '-p', PROJECT, '-f', path.join(HOME, 'compose.yml')].concat(extra);
}

async function ensureData(job) {
  const ch = installed();
  const dirs = ['accountd', 'blog', 'bbs', 'forum', 'stat', 'statadm', 'corp'];
  for (const c of ch) {
    const f = path.join(HOME, 'channels', c.key, 'channel.json');
    try {
      const m = JSON.parse(fs.readFileSync(f, 'utf8'));
      for (const s of m.services || []) {
        const vol = (s.volumes || []).find(v => v[1] === '/app/data');
        if (vol) dirs.push(path.basename(vol[0]));
      }
    } catch (e) {}
  }
  const uniq = [...new Set(dirs)];
  const script = 'mkdir -p ' + uniq.map(d => path.join(DATA, d)).join(' ') +
    ' && chown -R ' + (process.env.LAOLV_UID || '1000') + ':' + (process.env.LAOLV_GID || '1000') + ' ' + DATA + ' && echo ok';
  const r = await run('docker', ['run', '--rm', '--user', '0:0',
    '-v', DATA + ':' + DATA, '--entrypoint', 'sh',
    'laolv-app:' + (process.env.LAOLV_TAG || VERSION), '-c', script], { timeout: 60000 });
  if (r.code !== 0) log(job, '数据目录准备失败（继续尝试启动）：' + r.err.slice(0, 200));
}

async function probe(service, iport, tries) {
  const n = tries || 1;
  for (let i = 0; i < n; i++) {
    const ok = await new Promise(resolve => {
      const req = http.get({ host: service, port: iport, path: '/', timeout: 4000 }, res => {
        res.resume();
        resolve(true);
      });
      req.on('timeout', () => { req.destroy(); resolve(false); });
      req.on('error', () => resolve(false));
    });
    if (ok) return true;
    await new Promise(r => setTimeout(r, 2000));
  }
  return false;
}

async function doInstall(key, job) {
  const cat = catalog();
  const ch = cat.channels && cat.channels[key];
  if (!ch) throw new Error('没有这个频道：' + key);
  if (installed().some(x => x.key === key)) { log(job, '已经装过 ' + key + '，直接启动服务'); }
  else {
    const dest = path.join(HOME, 'channels', key);
    const tgz = path.join('/tmp', 'ch-' + key + '.tgz');
    const url = BASE ? BASE.replace(/\/?$/, '/') + ch.asset : (ch.url || '');
    let d;
    if (/^https?:/i.test(url)) {
      log(job, '下载 ' + url);
      d = await download(url, tgz, job);
      log(job, '下载完成 ' + d.bytes + ' 字节');
    } else {
      log(job, '从本地取 ' + url);
      fs.copyFileSync(url, tgz);
      d = { bytes: fs.statSync(tgz).size, sha256: sha256File(tgz) };
      log(job, '已读取 ' + d.bytes + ' 字节');
    }
    if (ch.sha256 && ch.sha256 !== d.sha256) {
      throw new Error('校验不过：期望 ' + ch.sha256.slice(0, 12) + '，实际 ' + d.sha256.slice(0, 12));
    }
    await extract(tgz, dest, job);
    fs.rmSync(tgz, { force: true });
    log(job, '解包完成 → channels/' + key);
  }

  await ensureData(job);
  const frag = path.join(HOME, 'channels', key, 'compose.yml');
  if (!fs.existsSync(frag)) throw new Error('频道包缺 compose.yml');
  const meta = JSON.parse(fs.readFileSync(path.join(HOME, 'channels', key, 'channel.json'), 'utf8'));
  const services = meta.services || [];
  log(job, '启动服务：' + services.join(' '));
  const up = await run('docker', composeArgs(['-f', frag, 'up', '-d', '--no-build']).concat(services), {
    timeout: 240000,
    onLine: l => log(job, '  ' + l),
  });
  if (up.code !== 0) throw new Error('启动失败：' + (up.err || up.out).slice(-500));
  for (const p of meta.ports || []) {
    const ok = await probe(p.service, p.iport, 10);
    log(job, p.service + ':' + p.iport + (ok ? ' 已就绪' : ' 暂时没响应（稍后刷新再看）'));
  }
  job.ok = true;
}

function start(key) {
  if (busy) return { error: '已有安装在进行，等它结束' };
  const job = { id: crypto.randomBytes(6).toString('hex'), key, at: now(), log: [], done: false, ok: false };
  jobs.set(job.id, job);
  busy = job.id;
  doInstall(key, job).catch(e => {
    job.err = String((e && e.message) || e);
    log(job, '失败：' + job.err);
  }).then(() => {
    job.done = true;
    busy = null;
  });
  return { id: job.id };
}

function json(res, code, obj) {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'content-length': b.length, 'cache-control': 'no-store' });
  res.end(b);
}

function authed(req) {
  const k = String(req.headers['x-laolv-key'] || '');
  if (k.length !== KEY.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(k), Buffer.from(KEY)); } catch (e) { return false; }
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/health') return json(res, 200, { ok: true, version: VERSION, home: HOME, busy: !!busy });
  if (!authed(req)) return json(res, 401, { err: 'unauthorized' });
  if (u.pathname === '/channels') return json(res, 200, { installed: installed(), catalog: catalog() });
  if (u.pathname === '/install' && req.method === 'POST') {
    let body = '';
    req.on('data', d => { body += d; if (body.length > 4096) req.destroy(); });
    req.on('end', () => {
      let b = {};
      try { b = JSON.parse(body || '{}'); } catch (e) { return json(res, 400, { err: 'bad json' }); }
      const key = String(b.key || '');
      if (!/^[a-z][a-z0-9-]{0,15}$/.test(key)) return json(res, 400, { err: 'bad key' });
      const r = start(key);
      if (r.error) return json(res, 409, { err: r.error });
      return json(res, 202, r);
    });
    return;
  }
  const m = u.pathname.match(/^\/jobs\/([a-f0-9]+)$/);
  if (m) {
    const j = jobs.get(m[1]);
    if (!j) return json(res, 404, { err: 'no such job' });
    return json(res, 200, { id: j.id, key: j.key, done: j.done, ok: j.ok, err: j.err || '', log: j.log.slice(-60) });
  }
  return json(res, 404, { err: 'not found' });
});

server.listen(Number(process.env.PORT || 8099), '0.0.0.0', () => {
  console.error('[installer] ' + VERSION + ' · ' + HOME + ' · 端口 ' + (process.env.PORT || 8099));
});
