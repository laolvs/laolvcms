'use strict';

const fs = require('fs');
const path = require('path');
const { VERSION, IMAGE, APP, CHANNELS, ORDER } = require('./spec');

const OS = path.join(__dirname, '..');
const REPO = path.join(OS, '..');
const DIST = path.join(OS, 'dist');

const MODULES_OF = {
  blog: ['content', 'blog'],
  forum: ['content', 'bbs'],
  stat: ['content', 'stat'],
  corp: ['content', 'corp'],
};

function isPlain(s) {
  return /^[A-Za-z0-9_.\/-]+$/.test(s) && !/^(true|false|null|yes|no|on|off|~)$/i.test(s);
}

function quote(s) {
  if (typeof s === 'boolean' || typeof s === 'number') return String(s);
  const t = String(s);
  if (t === '') return '""';
  if (/^-?\d+(\.\d+)?$/.test(t)) return '"' + t + '"';
  if (isPlain(t)) return t;
  return '"' + t.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

function yaml(node, ind) {
  const pad = ' '.repeat(ind);
  const out = [];
  if (Array.isArray(node)) {
    for (const item of node) {
      if (item && typeof item === 'object') {
        const sub = yaml(item, ind + 2);
        out.push(pad + '- ' + sub[0].trimStart());
        for (let i = 1; i < sub.length; i++) out.push(sub[i]);
      } else {
        out.push(pad + '- ' + quote(item));
      }
    }
    return out;
  }
  for (const [k, v] of Object.entries(node)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'object') {
      out.push(pad + k + ':');
      out.push(...yaml(v, ind + 2));
    } else {
      out.push(pad + k + ': ' + quote(v));
    }
  }
  return out;
}

function mkApp() {
  return JSON.parse(JSON.stringify(APP));
}

function service(spec) {
  const s = mkApp();
  s.container_name = spec.container;
  s.ports = ['127.0.0.1:${' + spec.port + ':-' + spec.defaultPort + '}:' + spec.iport];
  if (spec.command) s.command = spec.command;
  s.environment = spec.env;
  s.volumes = spec.volumes.map(v => v.join(':'));
  if (spec.needs && spec.needs.length) {
    const dep = {};
    for (const n of spec.needs) {
      dep[n] = { condition: n === 'data-init' ? 'service_completed_successfully' : 'service_started' };
    }
    s.depends_on = dep;
  }
  return s;
}

function dataInit() {
  return {
    image: IMAGE + ':${LAOLV_TAG:-' + VERSION + '}',
    build: { context: '.', dockerfile: 'Dockerfile' },
    container_name: 'laolv-data-init',
    user: '0:0',
    read_only: true,
    cap_drop: ['ALL'],
    cap_add: ['CHOWN', 'DAC_OVERRIDE', 'FOWNER'],
    security_opt: ['no-new-privileges:true'],
    command: 'sh -c "mkdir -p /data/accountd /data/blog /data/bbs /data/forum /data/stat /data/statadm /data/corp && chown -R ${LAOLV_UID:-1000}:${LAOLV_GID:-1000} /data && echo data-init-ok"',
    volumes: ['${LAOLV_DATA:-./data}:/data:rw'],
    networks: ['laolv'],
  };
}

function accountd() {
  const s = mkApp();
  s.container_name = 'laolv-accountd';
  s.ports = ['127.0.0.1:${ACCOUNT_PORT:-8081}:3200'];
  s.environment = {
    NODE_ENV: 'production',
    HOST: '0.0.0.0',
    PORT: '3200',
    DB_FILE: '/app/data/account.db',
    PUBLIC_ORIGIN: '${PUBLIC_ORIGIN:-http://localhost:8080}',
    COOKIE_DOMAIN: '${COOKIE_DOMAIN:-localhost}',
    COOKIE_DOMAINS: '${COOKIE_DOMAINS:-}',
    DEVICE_AUTH: '${DEVICE_AUTH:-off}',
    WEBAUTHN_RP_ID: '${WEBAUTHN_RP_ID:-}',
    WEBAUTHN_RP_NAME: '${WEBAUTHN_RP_NAME:-}',
    WEBAUTHN_ORIGINS: '${WEBAUTHN_ORIGINS:-}',
    CHANNEL_ADMIN_KEY: '${CHANNEL_ADMIN_KEY:?先在 .env 里设一个随机串}',
  };
  s.volumes = ['${LAOLV_SRC:-./src}/accountd:/app:ro', '${LAOLV_DATA:-./data}/accountd:/app/data:rw'];
  s.depends_on = { 'data-init': { condition: 'service_completed_successfully' } };
  return s;
}

function composeFor(ch) {
  const doc = { name: 'laolv-' + ch.key, services: {} };
  const svcs = doc.services;
  svcs['data-init'] = dataInit();
  if (ch.services.some(s => (s.needs || []).includes('accountd'))) svcs.accountd = accountd();
  for (const s of ch.services) svcs[s.name] = service(s);
  doc.networks = { laolv: { driver: 'bridge' } };
  return '# laolv ' + ch.name + ' · ' + VERSION + '\n' + yaml(doc, 0).join('\n') + '\n';
}

function installOverlay(ch) {
  const doc = {
    services: {
      installer: {
        image: 'laolv-installer:${LAOLV_TAG:-' + VERSION + '}',
        build: { context: './installer', dockerfile: 'Dockerfile' },
        container_name: 'laolv-installer',
        restart: 'unless-stopped',
        working_dir: '${LAOLV_HOME:?laolvctl init 会写这一项}',
        environment: {
          LAOLV_HOME: '${LAOLV_HOME:?laolvctl init 会写这一项}',
          LAOLV_PROJECT: 'laolv-' + ch.key,
          LAOLV_VERSION: VERSION,
          LAOLV_DATA: '${LAOLV_DATA:-./data}',
          LAOLV_UID: '${LAOLV_UID:-1000}',
          LAOLV_GID: '${LAOLV_GID:-1000}',
          CHANNEL_ADMIN_KEY: '${CHANNEL_ADMIN_KEY}',
          CHANNELS_BASE: '${CHANNELS_BASE:-https://github.com/laolvs/laolvcms/releases/download/v' + VERSION + '/}',
        },
        volumes: [
          '/var/run/docker.sock:/var/run/docker.sock',
          '${LAOLV_HOME:?laolvctl init 会写这一项}:${LAOLV_HOME:?laolvctl init 会写这一项}',
        ],
        networks: ['laolv'],
        mem_limit: '256m',
        security_opt: ['no-new-privileges:true'],
      },
    },
  };
  return '# 只有显式开启「后台在线安装」才用这个文件叠加\n' + yaml(doc, 0).join('\n') + '\n';
}

function proxyOverlay(ch) {
  const hosts = ch.services.filter(s => s.shell || s.name === 'bbssrv');
  const env = { ACME_EMAIL: '${ACME_EMAIL:-admin@example.com}' };
  const dep = {};
  for (const s of hosts) {
    env[s.name === 'bbssrv' ? 'BBS_HOST' : ch.hostVar] = '${' + (s.name === 'bbssrv' ? 'BBS_HOST' : ch.hostVar) + '}';
    dep[s.name] = { condition: 'service_started' };
  }
  const doc = {
    services: {
      caddy: {
        image: 'caddy:2-alpine',
        container_name: 'laolv-caddy',
        restart: 'unless-stopped',
        ports: ['80:80', '443:443', '443:443/udp'],
        environment: env,
        volumes: [
          './Caddyfile:/etc/caddy/Caddyfile:ro',
          '${LAOLV_DATA:-./data}/caddy/data:/data',
          '${LAOLV_DATA:-./data}/caddy/config:/config',
        ],
        depends_on: dep,
        networks: ['laolv'],
        mem_limit: '192m',
        security_opt: ['no-new-privileges:true'],
      },
    },
  };
  return '# 上公网才叠加这个文件：docker compose -f compose.yml -f compose.proxy.yml up -d\n' +
    '# （或者一条命令：./laolvctl proxy on）\n' + yaml(doc, 0).join('\n') + '\n';
}

function channelFragment(ch) {
  const doc = { services: {} };
  const core = ['blogsrv', 'accountd', 'shared'];
  for (const s of ch.services) {
    const x = service(s);
    x.volumes = s.volumes.map(v => {
      let src = String(v[0]);
      const m = src.match(/^\$\{LAOLV_SRC:-\.\/src\}\/(.+)$/);
      if (m) {
        src = core.includes(m[1])
          ? '${LAOLV_SRC:-./src}/' + m[1]
          : './channels/' + ch.key + '/src/' + m[1];
      } else if (src.startsWith('./shells/')) {
        src = './channels/' + ch.key + '/' + src.slice(2);
      }
      return [src, v[1], v[2]].join(':');
    });
    if (x.depends_on) delete x.depends_on['accountd'];
    doc.services[s.name] = x;
  }
  return doc;
}

function envFor(ch) {
  const L = [];
  L.push('# ' + ch.title + ' · 环境变量样板（' + VERSION + '）');
  L.push('#');
  L.push('# 用法：cp .env.example .env，然后跑 ./laolvctl init 自动填三个随机密钥。');
  L.push('# 标着「必须改」的项没有默认值：不填，compose 直接报错停下 ——');
  L.push('# 这比给一个占位默认值好，占位值一定会被忘在生产上。');
  L.push('');
  L.push('# ── 必填：密钥 ─────────────────────────────────────────────────────');
  L.push('# 生成：openssl rand -hex 24');
  L.push('# 三个都先填好：现在只用得上第一个，但以后在线安装论坛/统计要用另外两个 ——');
  L.push('# 等装的时候再补，就得停服务改 .env 再起，不如一次填完。');
  L.push('CHANNEL_ADMIN_KEY=');
  L.push('# 论坛自己的管理密钥（另一个随机串，不要与上面相同）');
  L.push('BBS_ADMIN_KEY=');
  L.push('# 统计的访客哈希盐：生成一次，之后永不改动');
  L.push('STAT_SALT=');
  L.push('');
  L.push('# ── 安装目录与数据目录 ─────────────────────────────────────────────');
  L.push('# LAOLV_HOME = 这个包解压后的绝对路径（后台在线安装要用它挂给安装器）');
  L.push('#   不填也能跑；开启在线安装时 laolvctl 会自动写进来。');
  L.push('LAOLV_HOME=');
  L.push('# 源码就在包里的 src/，一般不用改');
  L.push('LAOLV_SRC=./src');
  L.push('# 数据放哪（一个频道一个子目录，升级/r 备份都只动这里）');
  L.push('LAOLV_DATA=./data');
  L.push('');
  L.push('# 容器进程的 uid/gid：改成 `id -u` / `id -g` 的输出，');
  L.push('# 否则 data/ 里生成的文件你在宿主机上改不动');
  L.push('LAOLV_UID=1000');
  L.push('LAOLV_GID=1000');
  L.push('');
  L.push('# ── 域名 ───────────────────────────────────────────────────────────');
  L.push('PUBLIC_ORIGIN=' + ch.originDefault);
  for (const e of ch.env) L.push(e[0] + '=' + (e[1] === '' ? '' : e[1]) + (e[2] ? '   # ' + e[2] : ''));
  L.push('# 证书到期/异常的通知邮箱（只在起 Caddy 时用）');
  L.push('ACME_EMAIL=admin@example.com');
  L.push('');
  L.push('# ── 登录态 ─────────────────────────────────────────────────────────');
  L.push('COOKIE_DOMAIN=localhost');
  L.push('COOKIE_DOMAINS=');
  L.push('DEVICE_AUTH=off');
  L.push('# 开了 DEVICE_AUTH（passkey / 设备指纹登录）时才需要下面三项：');
  L.push('#   留空 = 从 PUBLIC_ORIGIN 自动推（域名是 IP 或 localhost 时用 localhost）');
  L.push('#   站点挂在多个域名/子域上，就把每个源的完整地址写进 WEBAUTHN_ORIGINS，逗号分隔');
  L.push('WEBAUTHN_RP_ID=');
  L.push('WEBAUTHN_RP_NAME=');
  L.push('WEBAUTHN_ORIGINS=');
  L.push('');
  L.push('# ── 登录后回跳白名单 ───────────────────────────────────────────────');
  L.push('# 默认只允许跳回本站域名与它的子域。还要放行别的域名时写在这里（逗号分隔）。');
  L.push('BACK_HOSTS=');
  L.push('');
  L.push('# ── 顶栏频道条 ─────────────────────────────────────────────────────');
  L.push('# 默认 off：一条都不显示。装了自己的论坛/统计，想让页头出现入口再写，');
  L.push('# 例如 SITE_CHANNELS=blog,bbs。');
  L.push('SITE_CHANNELS=off');
  L.push('');
  L.push('# ── 本机端口（都绑 127.0.0.1，公网访问不到）────────────────────────');
  L.push('ACCOUNT_PORT=8081');
  for (const s of ch.services) L.push(s.port + '=' + s.defaultPort);
  L.push('');
  L.push('# ── 在线安装其他频道 ───────────────────────────────────────────────');
  L.push('# 频道包的下载基址。私有镜像/内网离线时改成本地目录或内网地址。');
  L.push('CHANNELS_BASE=https://github.com/laolvs/laolvcms/releases/download/v' + VERSION + '/');
  L.push('');
  L.push('# ── 其他频道的地址（现在不用改；在线装上那个频道后才生效）─────────');
  for (const k of ORDER) {
    if (k === ch.key) continue;
    for (const e of CHANNELS[k].env) {
      if (e[0] === 'STAT_SALT') continue;
      L.push('# ' + e[0] + '=' + (e[1] === '' ? '' : e[1]) + (e[2] ? '   # ' + e[2] : ''));
    }
  }
  L.push('');
  return L.join('\n');
}

function caddyFor(ch) {
  const L = [];
  L.push('# ' + ch.title + ' · Caddyfile');
  L.push('# 只有叠加 compose.proxy.yml（或 ./laolvctl proxy on）才读这个文件。');
  L.push('# 域名全部来自 .env，换域名不用改这里；不填域名就只在本机 127.0.0.1 上用。');
  L.push('');
  L.push('{');
  L.push('\temail {$ACME_EMAIL:admin@example.com}');
  L.push('\tadmin off');
  L.push('}');
  L.push('');
  const hosts = ch.services.filter(s => s.shell || s.name === 'bbssrv');
  for (const s of hosts) {
    const hv = s.name === 'bbssrv' ? 'BBS_HOST' : ch.hostVar;
    const hd = s.name === 'bbssrv' ? 'bbs.example.com' : ch.hostDefault;
    L.push('{$' + hv + ':' + hd + '} {');
    L.push('\tencode zstd gzip');
    L.push('\treverse_proxy ' + s.name + ':' + s.iport + ' {');
    L.push('\t\theader_up X-Real-IP {remote_host}');
    L.push('\t}');
    L.push('}');
    L.push('');
  }
  return L.join('\n');
}

function readmeFor(ch) {
  const others = ORDER.filter(k => k !== ch.key).map(k => CHANNELS[k]);
  const quick = ch.services.filter(s => s.shell || s.name === 'bbssrv');
  const L = [];
  L.push('# ' + ch.title + ' ' + VERSION);
  L.push('');
  L.push('> ' + ch.doc.what);
  L.push('>');
  L.push('> 适合：' + ch.doc.who);
  L.push('');
  L.push('MIT 许可 · 零运行时依赖 · 数据全在一个 SQLite 文件里 · 一个后台管全部频道。');
  L.push('');
  L.push('## 一分钟装起来');
  L.push('');
  L.push('```bash');
  L.push('tar xzf laolv-' + ch.key + '-' + VERSION + '.tgz && cd laolv-' + ch.key + '-' + VERSION);
  L.push('cp .env.example .env');
  L.push('./laolvctl init            # 填三个随机密钥 + 安装目录，权限 600');
  L.push('docker compose up -d       # 只起本频道需要的服务');
  L.push('```');
  L.push('');
  L.push('起来后打开：');
  L.push('');
  L.push('| 用途 | 地址 |');
  L.push('|---|---|');
  for (const s of quick) {
    const label = s.name === 'bbssrv' ? '前台（访客看的）' : (s.name === 'statsrv' ? '统计服务' : '统一后台（先来这里建管理员）');
    L.push('| ' + label + ' | http://127.0.0.1:' + s.defaultPort + '/ |');
  }
  L.push('');
  L.push('第一次打开会引导建管理员账号。建完从「统一后台」登录，所有管理都在那一个后台里。');
  L.push('');
  L.push('## 上公网（自动签 HTTPS 证书）');
  L.push('');
  L.push('前提：域名 A 记录已经指向这台机器，80 / 443 没被别的程序占着。');
  L.push('');
  L.push('```bash');
  L.push('# 1. 把域名写进 .env（换成你自己的）');
  for (const s of quick) {
    const hv = s.name === 'bbssrv' ? 'BBS_HOST' : ch.hostVar;
    const hd = s.name === 'bbssrv' ? 'bbs.example.com' : ch.hostDefault;
    L.push("sed -i 's/^" + hv + "=.*/" + hv + "=" + hd + "/' .env");
  }
  L.push('# 2. 起 Caddy：读包内 Caddyfile，自动申请并续期证书');
  L.push('./laolvctl proxy on');
  L.push('```');
  L.push('');
  L.push('`proxy on` 会先检查 .env 里的域名是不是还停在 `example.com` 占位——是就拒绝启动，');
  L.push('不会让你挂着一个签不出证书的空站点。');
  L.push('');
  L.push('之后 `https://' + (quick[0].name === 'bbssrv' ? 'bbs.example.com' : ch.hostDefault) + '` 就是前台，');
  L.push('Caddy 反代到只监听 `127.0.0.1` 的应用容器，应用端口不对公网开放。');
  L.push('关掉公网入口：`./laolvctl proxy off`（容器删掉，数据与证书都留着）。');
  L.push('');
  L.push('## 装了这一个，还能在线装另外三个');
  L.push('');
  L.push('后台 → 模块管理 → 未安装频道 → 一键安装。它会：');
  L.push('');
  L.push('1. 从发布页下载对应频道包，校验 sha256；');
  L.push('2. 解到 `channels/<频道>/`，不改动你现有的数据；');
  L.push('3. 用 `docker compose` 起该频道的容器；');
  L.push('4. 把频道启用进后台菜单（数据还是各自的库，删了容器数据也在）。');
  L.push('');
  L.push('要开这个能力，宿主机执行一次：');
  L.push('');
  L.push('```bash');
  L.push('./laolvctl web-install on     # 起安装器容器（挂 docker socket，只在内网）');
  L.push('./laolvctl web-install off    # 用完关掉，容器和 socket 一起撤掉');
  L.push('```');
  L.push('');
  L.push('不开也能装：`./laolvctl channel add forum` 走命令行，效果一样。');
  L.push('');
  L.push('可直接安装的频道：' + others.map(o => o.name + '（' + o.key + '）').join('、') + '。');
  L.push('');
  L.push('## 常用命令');
  L.push('');
  L.push('```bash');
  L.push('./laolvctl status             # 哪些服务在跑、端口、版本');
  L.push('./laolvctl backup --all       # 备份（VACUUM INTO + 当场 integrity_check）');
  L.push('./laolvctl channel list       # 已装/可装的频道');
  L.push('./laolvctl channel add stat   # 命令行装一个频道');
  L.push('docker compose logs -f ' + ch.services[0].name + '   # 看日志');
  L.push('```');
  L.push('');
  L.push('## 升级');
  L.push('');
  L.push('```bash');
  L.push('./laolvctl backup --all            # 先备份');
  L.push('docker compose down                # 停（数据不动）');
  L.push('# 用新包覆盖除 data/ 与 .env 之外的全部文件');
  L.push('docker compose up -d --build');
  L.push('```');
  L.push('');
  L.push('数据目录 `data/` 与 `.env` 全程不动，所以升级不会碰你的内容。');
  L.push('');
  L.push('## 安全基线（默认就这么跑）');
  L.push('');
  L.push('- 程序目录只读挂载，容器内进程不是 root，能力全收；');
  L.push('- 所有服务只绑 `127.0.0.1`，公网必须经 Caddy；');
  L.push('- 安装器默认**不启动**，开启后也只在内网，靠 `CHANNEL_ADMIN_KEY` 校验；');
  L.push('- 后台所有写操作走同源校验 + 会话 + 审计日志。');
  L.push('');
  L.push('## 许可');
  L.push('');
  L.push('MIT。详见 LICENSE。');
  L.push('');
  return L.join('\n');
}

function channelSha() {
  try { return JSON.parse(fs.readFileSync(path.join(DIST, '_channels', 'sha256.json'), 'utf8')); }
  catch (e) { return {}; }
}

function channelsCatalog(all) {
  const c = {};
  for (const k of ORDER) {
    const ch = CHANNELS[k];
    const asset = 'laolv-channel-' + k + '-' + VERSION + '.tgz';
    c[k] = {
      key: k,
      name: ch.name,
      asset,
      url: 'https://github.com/laolvs/laolvcms/releases/download/v' + VERSION + '/' + asset,
      sha256: (all && all[k]) || '',
      services: ch.services.map(s => s.name),
      modules: MODULES_OF[k],
    };
  }
  return { version: VERSION, channels: c };
}

function pruneEmpty(dir, keep) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const p = path.join(dir, e.name);
    pruneEmpty(p, keep);
    if (keep.has(e.name)) continue;
    if (fs.readdirSync(p).length === 0) fs.rmdirSync(p);
  }
}

const KEEP_EMPTY = new Set(['data']);

function cpTree(from, to, skip) {
  const st = fs.statSync(from);
  if (st.isDirectory()) {
    const base = path.basename(from);
    if (skip(base, from)) return;
    fs.mkdirSync(to, { recursive: true });
    for (const e of fs.readdirSync(from)) cpTree(path.join(from, e), path.join(to, e), skip);
  } else {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
}

const SKIP_DIR = new Set(['node_modules', '.git', 'tmp', '_tmp', 'dist', 'data', 'uploads', '.github', 'test', 'tests']);
function skipFile(name, full) {
  if (name.endsWith('.db') || name.endsWith('.sqlite') || name.endsWith('.sqlite3')) return true;
  if (name.endsWith('.log') || name.endsWith('.tgz') || name.endsWith('.tar.gz')) return true;
  if (/^preview-.*\.png$/.test(name) || /^_p_/.test(name) || /^_sb-/.test(name)) return true;
  return false;
}
function skip(name, full) {
  if (SKIP_DIR.has(name)) return true;
  if (skipFile(name, full)) return true;
  return false;
}

function buildChannel(ch) {
  const dirName = 'laolv-' + ch.key + '-' + VERSION;
  const root = path.join(DIST, dirName);
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });

  for (const d of ch.srcDirs) {
    if (d.startsWith('shells/')) continue;
    const from = path.join(REPO, d);
    if (!fs.existsSync(from)) throw new Error('源目录不存在：' + from);
    const to = path.join(root, 'src', d);
    cpTree(from, to, (n, f) => skip(n, f));
    fs.mkdirSync(path.join(to, 'data'), { recursive: true });
  }

  const shellDir = path.join(root, 'shells', ch.key);
  fs.mkdirSync(shellDir, { recursive: true });
  fs.copyFileSync(path.join(OS, 'shells', ch.key, 'site.config.js'), path.join(shellDir, 'site.config.js'));

  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  for (const s of ch.services) {
    const sub = s.volumes.find(v => v[1] === '/app/data');
    if (sub) fs.mkdirSync(path.join(root, 'data', sub[0].split('/data/')[1] || 'app'), { recursive: true });
  }

  fs.copyFileSync(path.join(OS, 'Dockerfile'), path.join(root, 'Dockerfile'));
  fs.copyFileSync(path.join(OS, 'LICENSE'), path.join(root, 'LICENSE'));
  fs.copyFileSync(path.join(OS, 'CHANGELOG.md'), path.join(root, 'CHANGELOG.md'));
  fs.copyFileSync(path.join(OS, 'PAGE-SPEC.md'), path.join(root, 'PAGE-SPEC.md'));
  fs.copyFileSync(path.join(OS, 'laolvctl'), path.join(root, 'laolvctl'));
  fs.chmodSync(path.join(root, 'laolvctl'), 0o755);
  fs.copyFileSync(path.join(OS, 'laolvctl.js'), path.join(root, 'laolvctl.js'));
  fs.copyFileSync(path.join(OS, 'compose.tools.yml'), path.join(root, 'compose.tools.yml'));

  fs.writeFileSync(path.join(root, 'compose.yml'), composeFor(ch));
  fs.writeFileSync(path.join(root, 'compose.install.yml'), installOverlay(ch));
  fs.writeFileSync(path.join(root, 'compose.proxy.yml'), proxyOverlay(ch));
  fs.writeFileSync(path.join(root, '.env.example'), envFor(ch));
  fs.writeFileSync(path.join(root, 'Caddyfile'), caddyFor(ch));
  fs.writeFileSync(path.join(root, 'README.md'), readmeFor(ch));

  const inst = path.join(root, 'installer');
  fs.mkdirSync(inst, { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'installer', 'server.js'), path.join(inst, 'server.js'));
  fs.copyFileSync(path.join(__dirname, 'installer', 'Dockerfile'), path.join(inst, 'Dockerfile'));

  fs.mkdirSync(path.join(root, 'channels'), { recursive: true });
  fs.writeFileSync(path.join(root, 'channels', 'catalog.json'), JSON.stringify(channelsCatalog(channelSha()), null, 2) + '\n');
  pruneEmpty(root, KEEP_EMPTY);
  return root;
}

function buildChannelPackage(ch) {
  const dirName = 'laolv-channel-' + ch.key + '-' + VERSION;
  const root = path.join(DIST, '_channels', dirName);
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  for (const d of ch.srcDirs) {
    if (d === 'accountd' || d === 'blogsrv' || d === 'shared' || d.startsWith('shells/')) continue;
    cpTree(path.join(REPO, d), path.join(root, 'src', d), (n, f) => skip(n, f));
    fs.mkdirSync(path.join(root, 'src', d, 'data'), { recursive: true });
  }
  if (ch.key !== 'corp' && ch.key !== 'forum' && ch.key !== 'stat' && ch.key !== 'blog') throw new Error('未知频道');
  if (ch.key === 'forum' || ch.key === 'stat' || ch.key === 'corp' || ch.key === 'blog') {
    const sd = path.join(root, 'shells', ch.key);
    fs.mkdirSync(sd, { recursive: true });
    fs.copyFileSync(path.join(OS, 'shells', ch.key, 'site.config.js'), path.join(sd, 'site.config.js'));
  }
  const frag = channelFragment(ch);
  fs.writeFileSync(path.join(root, 'compose.yml'), '# 频道包 · ' + ch.name + '\n' + yaml(frag, 0).join('\n') + '\n');
  fs.writeFileSync(path.join(root, 'channel.json'), JSON.stringify({
    key: ch.key, name: ch.name, version: VERSION,
    services: ch.services.map(s => s.name),
    containers: ch.services.map(s => s.container),
    ports: ch.services.map(s => ({ service: s.name, iport: s.iport, envPort: s.port, defaultPort: s.defaultPort })),
    src: 'src',
  }, null, 2) + '\n');
  pruneEmpty(root, KEEP_EMPTY);
  return root;
}

function main() {
  fs.mkdirSync(DIST, { recursive: true });
  const made = [];
  for (const k of ORDER) made.push(buildChannelPackage(CHANNELS[k]));
  for (const k of ORDER) made.push(buildChannel(CHANNELS[k]));
  console.log('已生成：');
  for (const m of made) console.log('  ' + path.relative(OS, m));
}

main();
