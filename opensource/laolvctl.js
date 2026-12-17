#!/usr/bin/env node
'use strict';


const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const VERSION = '1.2.0';


const DBS = [
  { key: 'account', label: '统一账号中心', dir: 'accountd', file: 'account.db', tables: ['users'] },
  
  { key: 'blog', label: '博客（laolvblog）', dir: 'blog', file: 'content.db', tables: ['blogs', 'contents', 'options'] },
  { key: 'corp', label: '企业站（laolvcom）', dir: 'corp', file: 'content.db', tables: ['poly_contents', 'content_models'] },
  { key: 'stat', label: '统计（laolvstat）', dir: 'stat', file: 'stats.db', tables: ['sites', 'events'] },
  { key: 'bbs', label: '论坛（laolvforum）', dir: 'bbs', file: 'bbs.db', tables: ['topics', 'posts'] },
];

function arg(name, dflt) {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  return v && !v.startsWith('--') ? v : true;
}
const flag = name => process.argv.includes('--' + name);

function dataRoot() {
  return path.resolve(claim(process.env.LAOLV_DATA) || path.join(__dirname, 'data'));
}
function claim(v) { return typeof v === 'string' ? v : ''; }

function stamp(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}


function backupOne(spec, root, outDir, opt) {
  const src = path.join(root, spec.dir, spec.file);
  const rec = { key: spec.key, label: spec.label, src, ok: false };
  if (!fs.existsSync(src)) {
    rec.skipped = '库文件不存在（这个壳可能没装）';
    return rec;
  }
  const { DatabaseSync } = require('node:sqlite');
  const dst = path.join(outDir, `${spec.key}-${spec.file}`);

  const t0 = Date.now();
  let db = null;
  try {
    
    db = new DatabaseSync(src, { readOnly: true });
    const before = {};
    for (const t of spec.tables) {
      try { before[t] = db.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c; } catch (e) { before[t] = null; }
    }
    try { fs.rmSync(dst, { force: true }); } catch (e) {}
    db.exec(`VACUUM INTO '${dst.replace(/'/g, "''")}'`);
    rec.rows = before;
  } catch (e) {
    rec.err = String((e && e.message) || e);
    return rec;
  } finally {
    try { if (db) db.close(); } catch (e) {}
  }
  rec.ms = Date.now() - t0;
  rec.snapshot_at = new Date(t0).toISOString();

  let chk = null;
  try {
    const v = new DatabaseSync(dst, { readOnly: true });
    const integ = v.prepare('PRAGMA integrity_check').get();
    chk = { integrity: String(Object.values(integ || {})[0] || 'unknown'), rows: {} };
    for (const t of spec.tables) {
      try { chk.rows[t] = v.prepare(`SELECT COUNT(*) c FROM "${t}"`).get().c; } catch (e) { chk.rows[t] = null; }
    }
    v.close();
  } catch (e) {
    rec.err = '备份文件打不开：' + String((e && e.message) || e);
    return rec;
  }
  rec.verify = chk;
  const sameRows = spec.tables.every(t => chk.rows[t] === rec.rows[t] || rec.rows[t] === null);
  if (chk.integrity !== 'ok') { rec.err = 'integrity_check = ' + chk.integrity; return rec; }
  if (!sameRows) { rec.err = '备份里的行数跟源库不一致（备份不可信）'; return rec; }

  rec.bytes = fs.statSync(dst).size;
  rec.sha256 = sha256(dst);
  if (opt.gzip) {
    const gz = dst + '.gz';
    fs.writeFileSync(gz, zlib.gzipSync(fs.readFileSync(dst), { level: 9 }));
    rec.gzip_bytes = fs.statSync(gz).size;
    fs.rmSync(dst, { force: true });
    rec.file = path.basename(gz);
  } else {
    rec.file = path.basename(dst);
  }
  rec.ok = true;
  return rec;
}

function cmdBackup() {
  const root = dataRoot();
  if (!fs.existsSync(root)) {
    console.error(`找不到数据目录：${root}（用 LAOLV_DATA 指定）`);
    process.exit(2);
  }
  const only = arg('db', '');
  let list = DBS;
  if (only && only !== true) {
    list = DBS.filter(d => d.key === String(only));
    if (!list.length) {
      console.error(`没有这个库：${only}（可选：${DBS.map(d => d.key).join(' / ')}）`);
      process.exit(2);
    }
  } else if (!flag('all')) {
    console.error('要么 --all，要么 --db <account|blog|corp|stat|bbs>');
    process.exit(2);
  }

  const t0 = new Date();
  const outDir = path.join(root, 'backups', stamp(t0));
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`── 备份 ${list.length} 个库 → ${outDir} ──`);
  const recs = [];
  for (const spec of list) {
    const r = backupOne(spec, root, outDir, { gzip: flag('gzip') });
    recs.push(r);
    if (r.ok) {
      console.log(`  ✔ ${r.key.padEnd(7)} ${(r.bytes / 1024).toFixed(0)}KB  ${r.ms}ms  integrity=ok  `
        + Object.entries(r.rows).map(([k, v]) => `${k}=${v}`).join(' '));
    } else if (r.skipped) {
      console.log(`  – ${r.key.padEnd(7)} ${r.skipped}`);
    } else {
      console.log(`  ✘ ${r.key.padEnd(7)} ${r.err}`);
    }
  }
  const t1 = new Date();

  const manifest = {
    tool: 'laolvctl',
    version: VERSION,
    kind: 'backup',
    consistency: '每个库各自是一致快照（VACUUM INTO）。四库之间没有跨库事务，'
      + '只保证落在同一个备份窗口内 —— 窗口大小见 window_ms 与每库的 snapshot_at。',
    window_ms: t1 - t0,
    started_at: t0.toISOString(),
    finished_at: t1.toISOString(),
    data_root: root,
    dbs: recs,
  };
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  const bad = recs.filter(r => !r.ok && !r.skipped);
  console.log(`  窗口 ${manifest.window_ms}ms；manifest.json 已写入`);
  if (bad.length) { console.log(`判决：FAIL（${bad.length} 个库失败）`); process.exit(1); }
  console.log('判决：PASS');

  if (arg('keep', '')) prune(root, Number(arg('keep')) || 0);
}

function prune(root, keep) {
  if (!keep) return;
  const bdir = path.join(root, 'backups');
  const all = fs.readdirSync(bdir, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^\d{8}-\d{6}$/.test(d.name))
    .map(d => d.name).sort();
  const drop = all.slice(0, Math.max(0, all.length - keep));
  for (const d of drop) {
    fs.rmSync(path.join(bdir, d), { recursive: true, force: true });
    console.log(`  清掉旧备份 ${d}（--keep ${keep}）`);
  }
}

function cmdList() {
  const bdir = path.join(dataRoot(), 'backups');
  if (!fs.existsSync(bdir)) { console.log('还没有备份。'); return; }
  const rows = fs.readdirSync(bdir, { withFileTypes: true })
    .filter(d => d.isDirectory()).map(d => d.name).sort();
  if (!rows.length) { console.log('还没有备份。'); return; }
  for (const name of rows) {
    const mf = path.join(bdir, name, 'manifest.json');
    let info = '（没有 manifest）';
    if (fs.existsSync(mf)) {
      try {
        const m = JSON.parse(fs.readFileSync(mf, 'utf8'));
        const okN = (m.dbs || []).filter(d => d.ok).length;
        info = `${okN} 个库 · 窗口 ${m.window_ms}ms · ${m.finished_at}`;
      } catch (e) { info = '（manifest 坏了）'; }
    }
    console.log(`  ${name}  ${info}`);
  }
}

function cmdInit() {
  const dir = path.resolve(__dirname);
  const hostDir = path.resolve(process.env.LAOLV_HOME_HOST || dir);
  const src = path.join(dir, '.env.example');
  const dst = path.join(dir, '.env');

  if (!fs.existsSync(src)) {
    console.error('找不到 ' + src + ' —— 这个目录不完整，重新解压发行包。');
    process.exit(1);
  }

  // .env 的三种状态，分别对待：
  //   ① 不存在          → 用 .env.example 当模板生成
  //   ② 存在但密钥还是空的（模板副本 / 只改了端口域名）→ 就地补密钥，**保留你已经改过的行**
  //   ③ 存在且已有密钥  → 拒绝，除非 --force（换了密钥，已经跑起来的站会对不上）
  // 之所以要管 ②：README 一直写「cp .env.example .env」再 init，如果这里一刀切拒绝，
  // 用户照文档抄的第一步就跑不通 —— 文档教的操作必须能跑通。
  const KEYS = ['CHANNEL_ADMIN_KEY', 'BBS_ADMIN_KEY', 'STAT_SALT'];
  const blankOf = (text) => KEYS.filter(k => {
    const m = text.match(new RegExp('^' + k + '=(.*)$', 'm'));
    return !m || m[1].trim() === '';
  });

  let txt;
  if (fs.existsSync(dst) && !flag('force')) {
    const cur = fs.readFileSync(dst, 'utf8');
    const blank = blankOf(cur);
    if (!blank.length) {
      console.error('.env 已经存在，而且三个密钥都填过（' + dst + '）。');
      console.error('要重新生成请加 --force —— 注意：会覆盖现有密钥，已经跑起来的站会对不上。');
      process.exit(1);
    }
    console.log('沿用已有的 .env，只补还没填的项：' + blank.join(' / '));
    txt = cur;
  } else {
    txt = fs.readFileSync(src, 'utf8');
  }
  const made = [];

  for (const k of KEYS) {
    const v = crypto.randomBytes(24).toString('hex');
    const re = new RegExp('^' + k + '=.*$', 'm');
    if (re.test(txt)) { txt = txt.replace(re, k + '=' + v); made.push(k); }
    else { txt += '\n' + k + '=' + v + '\n'; made.push(k + '(追加)'); }
  }

  const pkgMode = fs.existsSync(path.join(dir, 'src', 'blogsrv'));
  const envSrc = (process.env.LAOLV_SRC || '').trim();
  const inDocker = fs.existsSync('/.dockerenv');

  const root = pkgMode ? path.join(dir, 'src') : (envSrc || path.dirname(dir));
  if (!inDocker) {
    const missing = ['blogsrv', 'accountd'].filter(function (d) {
      return !fs.existsSync(path.join(root, d));
    });
    if (missing.length) {
      console.error('源码目录不像这一版的结构：' + root);
      console.error('  缺：' + missing.join(' / '));
      console.error('  发行包里应该是 <包目录>/src/blogsrv 与 <包目录>/src/accountd。');
      process.exit(1);
    }
  }
  if (inDocker && !envSrc && !pkgMode) {
    console.error('在容器里运行：没法判断宿主机上的路径，写进 .env 会让 compose 挂错目录。');
    console.error('  加环境变量：  -e LAOLV_SRC="$(pwd)/src"');
    process.exit(1);
  }

  const srcVal = pkgMode ? './src' : root;
  const setVar = (k, v) => {
    const re = new RegExp('^' + k + '=.*$', 'm');
    if (re.test(txt)) txt = txt.replace(re, k + '=' + v);
    else txt += '\n' + k + '=' + v + '\n';
  };
  setVar('LAOLV_SRC', srcVal);
  setVar('LAOLV_HOME', hostDir);

  fs.writeFileSync(dst, txt, { mode: 0o600 });

  console.log('已生成 ' + dst);
  console.log('  密钥（随机，未打印）: ' + made.join(' / '));
  console.log('  源码 = ' + srcVal + '（安装目录 ' + hostDir + '）');
  console.log('');
  console.log('下一步：');
  console.log('  docker compose up -d');
  const ports = chPorts(dir);
  for (const p of ports) console.log('  http://127.0.0.1:' + p.port + '/   ' + p.label);
}

function chPorts(dir) {
  const out = [];
  try {
    const y = fs.readFileSync(path.join(dir, 'compose.yml'), 'utf8');
    const re = /container_name:\s*(\S+)[\s\S]{0,400}?127\.0\.0\.1:\$\{([A-Z_]+):-(\d+)\}/g;
    let m;
    const label = { 'laolv-bbs': '论坛前台', 'laolv-forum-admin': '统一后台', 'laolv-stat': '统计服务', 'laolv-stat-admin': '统一后台', 'laolv-accountd': '账号中心' };
    while ((m = re.exec(y))) {
      out.push({ c: m[1], port: m[3], label: label[m[1]] || '统一后台' });
    }
  } catch (e) { /* 读不到就不打印 */ }
  return out.filter(x => x.c !== 'laolv-accountd');
}

function readEnv() {
  const f = path.join(__dirname, '.env');
  const o = {};
  if (!fs.existsSync(f)) return o;
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) o[m[1]] = m[2].trim();
  }
  return o;
}

function ensureHome() {
  const f = path.join(__dirname, '.env');
  if (!fs.existsSync(f)) {
    console.error('还没有 .env，先跑 ./laolvctl init');
    process.exit(2);
  }
  const env = readEnv();
  if (env.LAOLV_HOME) return;
  const hostDir = path.resolve(process.env.LAOLV_HOME_HOST || __dirname);
  let t = fs.readFileSync(f, 'utf8');
  const re = /^LAOLV_HOME=.*$/m;
  if (re.test(t)) t = t.replace(re, 'LAOLV_HOME=' + hostDir);
  else t += '\nLAOLV_HOME=' + hostDir + '\n';
  fs.writeFileSync(f, t, { mode: 0o600 });
  console.log('已把 LAOLV_HOME=' + hostDir + ' 写进 .env');
}

function dc(args, quiet) {
  const r = require('child_process').spawnSync('docker', ['compose'].concat(args), {
    cwd: __dirname, encoding: 'utf8', stdio: quiet ? 'pipe' : 'inherit',
  });
  if (r.error) {
    console.error('docker 调不起来：' + r.error.message);
    process.exit(2);
  }
  return r;
}

function projectName() {
  try {
    const y = fs.readFileSync(path.join(__dirname, 'compose.yml'), 'utf8');
    const m = y.match(/^name:\s*(\S+)$/m);
    return m ? m[1] : 'laolv';
  } catch (e) { return 'laolv'; }
}

function catalog() {
  try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'channels', 'catalog.json'), 'utf8')); }
  catch (e) { return { version: VERSION, channels: {} }; }
}

function installedChannels() {
  const dir = path.join(__dirname, 'channels');
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return out; }
  for (const n of names) {
    const f = path.join(dir, n, 'channel.json');
    if (!fs.existsSync(f)) continue;
    try { out.push(JSON.parse(fs.readFileSync(f, 'utf8'))); } catch (e) { out.push({ key: n, name: n }); }
  }
  return out;
}

function fetchTo(url, dest) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const mod = u.protocol === 'http:' ? require('http') : require('https');
    const req = mod.get(u, { timeout: 60000 }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return fetchTo(new URL(res.headers.location, u).toString(), dest).then(resolve, reject);
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const w = fs.createWriteStream(dest);
      res.pipe(w);
      w.on('finish', resolve);
      w.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('下载超时')));
    req.on('error', reject);
  });
}

async function cmdChannel() {
  const op = process.argv[3] || 'list';
  const key = process.argv[4] || '';
  if (op !== 'list' && op !== 'add' && op !== 'remove') {
    console.error('不认识：channel ' + op + '（只有 list / add / remove）');
    process.exit(2);
  }
  if (op !== 'list' && !key) {
    console.error('用法：./laolvctl channel ' + op + ' <blog|forum|stat|corp>');
    process.exit(2);
  }
  const cat = catalog();
  const inst = installedChannels();

  if (op === 'list') {
    console.log('已装：');
    if (!inst.length) console.log('  （还没有）');
    for (const c of inst) console.log('  ' + c.key.padEnd(6) + (c.name || '') + '  v' + (c.version || '?') + '  ' + (c.services || []).join(' '));
    console.log('');
    console.log('可装：');
    const have = new Set(inst.map(c => c.key));
    const keys = Object.keys(cat.channels || {});
    if (!keys.length) console.log('  （频道目录读不到：channels/catalog.json）');
    for (const k of keys) {
      const c = cat.channels[k];
      if (have.has(k)) continue;
      console.log('  ' + k.padEnd(6) + c.name + '  ' + c.asset);
    }
    console.log('');
    console.log('用法：./laolvctl channel add <key>   或   后台 → 模块管理 → 一键安装');
    return;
  }

  const ch = (cat.channels || {})[key];
  if (!ch) {
    console.error('没有这个频道：' + key);
    console.error('可用的：' + Object.keys(cat.channels || {}).join(' / '));
    process.exit(2);
  }

  if (op === 'remove') {
    const meta = inst.find(c => c.key === key);
    if (!meta) { console.error('没装这个频道：' + key); process.exit(2); }
    const args = ['--project-directory', __dirname, '-p', projectName(),
      '-f', 'compose.yml', '-f', path.join('channels', key, 'compose.yml'), 'rm', '-sf'].concat(meta.services || []);
    dc(args);
    console.log('已停掉 ' + key + ' 的容器。文件与数据都还在，重新装回来数据不丢。');
    return;
  }



  const dest = path.join(__dirname, 'channels', key);
  let meta = null;
  if (fs.existsSync(path.join(dest, 'channel.json'))) {
    meta = JSON.parse(fs.readFileSync(path.join(dest, 'channel.json'), 'utf8'));
    console.log('频道文件已在本机，跳过下载');
  } else {
    const env = readEnv();
    const base = String(process.env.CHANNELS_BASE || env.CHANNELS_BASE || '').trim();
    const url = base ? base.replace(/\/?$/, '/') + ch.asset : ch.url;
    const tgz = path.join(require('os').tmpdir(), ch.asset);
    if (/^https?:/i.test(url)) {
      console.log('下载 ' + url);
      await fetchTo(url, tgz);
    } else {
      console.log('从本地取 ' + url);
      fs.copyFileSync(url, tgz);
    }
    const sha = sha256(tgz);
    if (ch.sha256 && ch.sha256 !== sha) {
      console.error('校验不过：期望 ' + ch.sha256.slice(0, 12) + '，实际 ' + sha.slice(0, 12));
      process.exit(1);
    }
    console.log('校验 OK ' + sha.slice(0, 12));
    fs.mkdirSync(dest, { recursive: true });
    const r = require('child_process').spawnSync('tar', ['-xzf', tgz, '-C', dest, '--strip-components=1'], { stdio: 'inherit' });
    if (r.status !== 0) { console.error('解包失败'); process.exit(1); }
    fs.rmSync(tgz, { force: true });
    meta = JSON.parse(fs.readFileSync(path.join(dest, 'channel.json'), 'utf8'));
  }

  const args = ['--project-directory', __dirname, '-p', projectName(),
    '-f', 'compose.yml', '-f', path.join('channels', key, 'compose.yml'),
    'up', '-d', '--no-build'].concat(meta.services || []);
  const r = dc(args);
  if (r.status !== 0) { console.error('启动失败，看上面的日志'); process.exit(1); }
  console.log('已启动 ' + key + '：' + (meta.services || []).join(' '));
  console.log('到后台「模块管理」点一下「只启用菜单」，或直接刷新后台即可。');
}

function cmdStatus() {
  console.log('安装目录：' + __dirname);
  const inst = installedChannels();
  console.log('频道：' + (inst.length ? inst.map(c => c.key).join(' / ') : '（只有本频道）'));
  console.log('');
  dc(['--project-directory', __dirname, '-p', projectName(), 'ps']);
}

function cmdWebInstall() {
  const sub = process.argv[3] || 'status';
  ensureHome();
  const base = ['--project-directory', __dirname, '-p', projectName(), '-f', 'compose.yml', '-f', 'compose.install.yml'];
  if (sub === 'on') {
    console.log('起安装器（挂 docker socket，只在内网，无公网端口）…');
    const r = dc(base.concat(['up', '-d', '--build', 'installer']));
    if (r.status !== 0) { console.error('起不来，看上面的日志'); process.exit(1); }
    console.log('好了。回后台「模块管理」刷新，未安装的频道会出现「安装」按钮。');
    console.log('用完关掉：./laolvctl web-install off');
    return;
  }
  if (sub === 'off') {
    dc(base.concat(['rm', '-sf', 'installer']));
    console.log('安装器已停止并移除容器。');
    return;
  }
  dc(base.concat(['ps', 'installer']));
}


function hostVars() {
  const out = [];
  try {
    const c = fs.readFileSync(path.join(__dirname, 'Caddyfile'), 'utf8');
    const re = /\{\$([A-Z_]+_HOST):([^}]*)\}/g;
    let m;
    while ((m = re.exec(c))) out.push({ key: m[1], dflt: m[2] });
  } catch (e) { /* 没有 Caddyfile 就当没有域名要求 */ }
  return out;
}

function isPlaceholder(v) {
  const s = String(v || '').trim();
  if (!s) return true;
  return /^([a-z0-9-]+\.)*example\.(com|org|net)$/i.test(s) || /^(localhost|127\.0\.0\.1)$/i.test(s);
}

function cmdProxy() {
  const sub = process.argv[3] || 'status';
  const base = ['--project-directory', __dirname, '-p', projectName(), '-f', 'compose.yml', '-f', 'compose.proxy.yml'];

  if (sub === 'off') {
    dc(base.concat(['rm', '-sf', 'caddy']));
    console.log('Caddy 已停止并移除容器。证书与数据留在 data/caddy/，下次 proxy on 不用重新签。');
    return;
  }
  if (sub === 'status') {
    dc(base.concat(['ps', 'caddy']));
    const env = readEnv();
    for (const h of hostVars()) {
      const v = String(env[h.key] || '').trim();
      console.log(h.key + ' = ' + (v || '（.env 里没有，会退回占位 ' + h.dflt + '）') + (isPlaceholder(v) ? '   ← 还是占位，签不出证书' : ''));
    }
    return;
  }
  if (sub !== 'on') {
    console.error('用法：./laolvctl proxy on|off|status');
    process.exit(2);
  }

  if (!fs.existsSync(path.join(__dirname, 'compose.proxy.yml'))) {
    console.error('包里没有 compose.proxy.yml，这个版本不支持 proxy。');
    process.exit(2);
  }
  const env = readEnv();
  if (!Object.keys(env).length) { console.error('还没有 .env，先跑 ./laolvctl init'); process.exit(2); }

  const bad = hostVars().filter(h => isPlaceholder(env[h.key]));
  if (bad.length) {
    console.error('先填域名，别让 Caddy 去给 example.com 签证书：');
    for (const h of bad) console.error('  改 .env 里的 ' + h.key + '（现在是 ' + (env[h.key] || '没填') + '）');
    console.error('');
    console.error('  例：sed -i \'s/^' + bad[0].key + '=.*/' + bad[0].key + '=blog.你的域名.com/\' .env');
    process.exit(2);
  }

  console.log('起 Caddy（80 / 443，自动申请证书）…');
  const r = dc(base.concat(['up', '-d', 'caddy']));
  if (r.status !== 0) {
    console.error('');
    console.error('起不来。最常见的原因是 80 或 443 已经被别的程序（nginx / apache / 别人家的 caddy）占着：');
    console.error('  ss -ltnp | grep -E \':(80|443) \'');
    console.error('占着就先停掉它，再跑一次 ./laolvctl proxy on。');
    process.exit(1);
  }

  const st = require('child_process').spawnSync('docker', ['inspect', '-f',
    '{{.State.Status}} {{.RestartCount}}', 'laolv-caddy'], { encoding: 'utf8' });
  const info = String(st.stdout || '').trim();
  if (/restarting|exited/i.test(info)) {
    console.error('Caddy 起来了但没稳住（状态：' + info + '），证书大概没签成。最近日志：');
    console.error('');
    require('child_process').spawnSync('docker', ['logs', '--tail', '25', 'laolv-caddy'], { stdio: 'inherit' });
    console.error('');
    console.error('常见原因：DNS 还没指过来、80 端口被占、域名写错。');
    process.exit(1);
  }
  console.log('好了（状态：' + (info || '未取到') + '）。打开 https://' + String(env[hostVars()[0].key] || hostVars()[0].dflt) + ' 试试。');
  console.log('查看状态：./laolvctl proxy status    关掉：./laolvctl proxy off');
}

function main() {
  if (flag('version') || process.argv.includes('-v')) { console.log(VERSION); return; }
  const cmd = process.argv[2] || '';
  if (cmd === 'init') return cmdInit();
  if (cmd === 'backup') return cmdBackup();
  if (cmd === 'list') return cmdList();
  if (cmd === 'status') return cmdStatus();
  if (cmd === 'channel') return cmdChannel();
  if (cmd === 'web-install') return cmdWebInstall();
  if (cmd === 'proxy') return cmdProxy();
  console.log('laolvctl ' + VERSION);
  console.log('  laolvctl init                          # 生成 .env 并填好三个随机密钥');
  console.log('  laolvctl status                        # 服务与频道一览');
  console.log('  laolvctl channel list                  # 已装 / 可装');
  console.log('  laolvctl channel add <blog|forum|stat|corp>');
  console.log('  laolvctl channel remove <key>          # 停容器，不删数据');
  console.log('  laolvctl web-install on|off            # 后台一键安装（挂 docker socket）');
  console.log('  laolvctl proxy on|off|status           # 上公网：Caddy 自动签 HTTPS 证书');
  console.log('  laolvctl backup --all [--gzip] [--keep N]');
  console.log('  laolvctl backup --db <account|blog|corp|stat|bbs>');
  console.log('  laolvctl list');
  console.log('  laolvctl --version');
}

main();
