# laolv CMS · 1.2.0

**中文** · [English](README.en.md) · [英文文档站](docs-en/index.html)

四个能单独安装的中文站点程序，共用一个内核和一个后台：

| 包 | 是什么 | 一个后台能做 |
|---|---|---|
| **laolv-blog** | 博客 / 内容站 | 文章、分类标签、页面、评论、订阅、媒体库、主题色系、导入导出 |
| **laolv-forum** | 论坛 / 社群 | 板块、主题、楼层、举报、禁言、待审、版主、私信、统一登录 |
| **laolv-stat** | 网站统计 | PV/UV、来路与 AI 来路归因、事件、漏斗、留存、实时看板 |
| **laolv-corp** | 企业站 / 官网 | 官网、产品、案例、专页、留言、招聘、门店商城、五套版式 |

装哪一个，就起哪一个；想再加别的，在后台点一下「一键安装」，不用重装，也不动已有数据。

- **MIT**，商用、修改都可以。
- **零运行时依赖**：只用 Node 内置模块，没有 npm 安装这一步。
- **数据是一个文件**：每个频道一个 SQLite，备份就是拷一个文件。
- **一套账号**：四个频道共用一个用户中心，同一个账号登录所有频道。
- **默认安全**：程序目录只读、容器非 root、能力全收、端口只绑 `127.0.0.1`。

## 装一个频道

```bash
tar xzf laolv-blog-1.2.0.tgz && cd laolv-blog-1.2.0
./laolvctl init          # 从 .env.example 生成 .env，三个密钥随机，权限 600
docker compose up -d
```

`init` 自己会生成 `.env`，不需要先 `cp`。如果你想先改端口或域名再初始化，也可以
`cp .env.example .env` 改完再跑 `./laolvctl init` —— 它只补还空着的密钥，**不会覆盖你改过的行**。

起来后打开 `http://127.0.0.1:8082/`，第一次会引导建管理员账号。之后所有管理都在这一个后台里。

- 本机没有 node 也能初始化：`laolvctl` 会用镜像里那份 node 跑，只需要 Docker。
- 上公网：域名写进 `.env`，`./laolvctl proxy on` 起 Caddy 自动签证书（等价于叠加 `compose.proxy.yml`）。

## 再加别的频道

后台 → 模块管理 → 未安装频道 → **安装**。

它会：下载官方频道包 → 校验 sha256 → 解到 `channels/<频道>/` → 起容器 → 启用菜单。
停掉容器数据还在，装回来接着用。

这个能力要显式开启（要挂 docker socket，默认关）：

```bash
./laolvctl web-install on     # 起安装器容器，只在内网，没有公网端口
./laolvctl web-install off    # 用完关掉，容器一起撤掉
```

不开也行：

```bash
./laolvctl channel list              # 已装 / 可装
./laolvctl channel add forum         # 命令行装论坛
./laolvctl channel remove forum      # 停容器，不删数据
```

## 常用命令

```bash
./laolvctl status                    # 服务、端口、频道
./laolvctl backup --all              # 备份（VACUUM INTO + 当场 integrity_check）
./laolvctl backup --all --gzip --keep 7
./laolvctl channel list
docker compose logs -f app-blog      # 看日志
```

## 端口

| 服务 | 默认端口 | 说明 |
|---|---|---|
| 账号中心 | 8081 | 四个频道共用 |
| 博客 / 企业站 | 8082 / 8086 | 前台 + 后台同一个进程 |
| 论坛前台 | 8083 | 访客看的 |
| 论坛后台 | 8084 | 管理员看的统一后台 |
| 统计服务 | 8085 | 采集与报表 |
| 统计后台 | 8087 | 统一后台 |

全部只绑 `127.0.0.1`，公网必须经反代。

## 升级

```bash
./laolvctl backup --all
docker compose down
# 用新包覆盖除 data/ 与 .env 之外的文件
docker compose up -d --build
```

`data/` 与 `.env` 全程不动。

## 发布纪律：仓库与生产必须一致

**规则**：本仓库就是源。线上跑的代码与这里不一致时，**以这里为准** ——
要么把线上的改动搬进仓库，要么把线上多出来的删掉，不允许两套并行。

这不是洁癖。1.1.0 之前就吃过一次：线上已经把登录页做成九种语言、企业站做了
频道首页、博客集做了 `/latest` 分页信息流、还接了七类落地页路由，
仓库里一个都没有。结果**发出去的包和作者自己跑的站不是同一个程序**，
装的人看不到这些功能，作者也说不清差在哪。

### 自检怎么跑

```bash
# 1) 在生产机上打个快照（排除运行数据、备份、开发脚本）
cd /opt/chake-blog && tar czf /tmp/prod.tgz \
  --exclude=data --exclude='*.bak*' --exclude=node_modules \
  --exclude=tools --exclude=public/avatars --exclude=public/uploads .

# 2) 拉回来解开
scp 服务器:/tmp/prod.tgz . && mkdir -p prod && tar xzf prod.tgz -C prod

# 3) 比
npm run drift -- --prod ./prod --verbose
```

一致时输出 `✓ 一致`，退出码 0；不一致逐条列出「只在生产有 / 只在仓库有 /
内容不同（带首次差异行号）」，退出码 1。

### 判定口径

比对前两边都过一遍 `pack/strip-comments.js`（仓库按约定存去注释版，线上是带注释
源码），再丢掉空行、行尾空白、自动生成文件的哈希头 —— 这四样不算差异。
剩下还有不同，就是**代码真的不同**。

以下不参与比对，也不需要改：

| 豁免 | 为什么 |
|---|---|
| `data/`、`public/uploads/`、`public/avatars/` | 运行数据，每个部署天然不同 |
| `node_modules/` | 按 `package.json` 装 |
| `tools/` | 开发/运维一次性脚本，不在服务启动路径上 |
| `*.bak*`、`.release.json`、`*.log` | 手工备份与部署标记 |

## 目录

```
laolv-blog-1.2.0/
├── compose.yml           # 这个频道的服务
├── compose.install.yml   # 一键安装用的安装器（默认不启动）
├── compose.tools.yml     # 本机没有 node 时，用镜像跑 laolvctl
├── .env.example
├── laolvctl              # 命令行入口
├── laolvctl.js           # 命令行主体
├── src/                  # 本频道 + 内核源码
├── shells/blog/          # 这个频道的模块清单
├── channels/catalog.json # 可在线安装的频道
└── Dockerfile
```

## 许可

MIT。见 LICENSE。
