# 安装详解

快速上手那三条命令能装起来，但装得稳不稳，取决于 `.env` 和权限这几处。这一页把「为什么」讲清楚。

## 前置条件

| 项 | 要求 | 说明 |
|---|---|---|
| Docker | 24 以上 | 需要 `compose` 子命令（v2），不是老的 `docker-compose` |
| 内存 | 1G 起 | 应用容器上限 384M，加账号中心与初始化 |
| 磁盘 | 2G 起 | 程序本体约 50M，其余是数据库与附件 |
| 系统 | Linux x86_64 / arm64 | 任何能跑 Docker 的发行版都行；macOS 可跑但只适合试用 |
| 端口 | 8081–8087 空闲 | 全部只绑 `127.0.0.1`，冲突了改 `.env` 里的 `*_PORT` |

**不需要**：node、npm、MySQL、Redis、Nginx（最后一项看你要不要反代）。

## 四个包怎么选

先想清楚要哪个站，再下载对应的包 —— 包里只有它需要的模块，不装多余的东西。

| 包 | 起几个容器 | 前台 | 后台 | 数据库文件 |
|---|---|---|---|---|
| laolv-blog | 3（data-init / accountd / app-blog） | 8082 | 8082（同进程） | `data/blog/content.db` |
| laolv-forum | 4（+ bbssrv） | 8083 | 8084 | `data/bbs/bbs.db` + `data/forum/content.db` |
| laolv-stat | 4（+ statsrv） | 8085 | 8087 | `data/stat/stats.db` + `data/statadm/content.db` |
| laolv-corp | 3 | 8086 | 8086（同进程） | `data/corp/content.db` |

论坛和统计是**前后台分离**：前台给访客看，后台是统一后台（登录、管理）。所以它们有两个端口。

不确定要哪个？**先装博客**。它是唯一一个「装上就有内容可写、有后台可管、不需要别的频道」的包，另外三个都能在它的后台里一键加装。

## 解压与初始化

```bash
tar xzf laolv-blog-1.2.0.tgz
cd laolv-blog-1.2.0
./laolvctl init
```

`init` 处理 `.env` 的三种状态：

| `.env` 状态 | 行为 |
|---|---|
| 不存在 | 用 `.env.example` 生成，填入三个随机密钥 |
| 存在但密钥为空（模板副本 / 你只改了端口域名） | **沿用它**，只补空着的密钥与路径，你改过的行原样保留 |
| 存在且已有密钥 | 拒绝，提示加 `--force`（换了密钥，已运行的数据会对不上） |

所以「先 `cp .env.example .env` 改好配置，再 `init`」和「直接 `init`」都能走通，这是刻意的。

生成的三项密钥分别是：

- `CHANNEL_ADMIN_KEY`：四个壳之间互调的通行证。**上线后不要改** —— 改了跨频道接口全部 401。
- `BBS_ADMIN_KEY`：论坛自己的管理密钥。
- `STAT_SALT`：访客哈希盐。**上线后永不改** —— 改了历史访客全部变成「新访客」，数据断层。

自己生成也行，别用短串：

```bash
openssl rand -hex 24
```

## 文件权限：`LAOLV_UID` / `LAOLV_GID`

容器里进程不是 root，用的是 `LAOLV_UID:LAOLV_GID`（默认 1000:1000）。如果你宿主机的用户不是 1000，容器写进 `data/` 的文件你会「改不动、删不掉」。

先看自己的：

```bash
id -u
id -g
```

把输出填进 `.env`：

```
LAOLV_UID=1001
LAOLV_GID=1001
```

改完 `docker compose up -d` 重建容器即可。已有的文件权限不会自动变，需要手动 `chown -R` 一次。

## 目录长什么样

```
laolv-blog-1.2.0/
├── compose.yml           本频道的服务定义
├── compose.proxy.yml     公网反代（Caddy），默认不启
├── compose.install.yml  一键安装频道用的安装器，默认不启
├── compose.tools.yml     本机没有 node 时，用镜像跑 laolvctl
├── .env / .env.example   配置
├── laolvctl / laolvctl.js 命令行
├── Caddyfile             反代规则（域名从 .env 读）
├── src/                  内核与本频道源码（只读挂进容器）
│   ├── blogsrv/          应用（前台 + 统一后台）
│   ├── accountd/         账号中心
│   ├── shared/           共用模块（生成物的源）
│   └── stat2/ bbssrv/    按包不同
├── shells/blog/          这个频道的模块清单
├── channels/             加装进来的频道（初始只有 catalog.json）
└── data/                 所有数据：库、附件、密钥
```

`src/` 挂进容器是**只读**的：容器里的代码改不了。要改代码，改宿主机的 `src/`，重启容器。

## 首次登录

1. 打开 `http://127.0.0.1:8082/`，首页顶部会有「登录」。
2. 没有账号时，走注册或第一次访问的引导，创建管理员。
3. 进后台：`http://127.0.0.1:8082/admin`（其他包分别是 8084 / 8087 / 8086）。
4. 未登录访问 `/admin` 会被 302 跳到登录页 —— 这是判据之一，不是 bug。

管理员账号存在**账号中心**（`data/accountd/account.db`），不在频道自己的库里。所以加装第二个频道后，用同一个账号直接登录。

## 没有 node 的机器

`laolvctl` 是 shell 包装：有 node 就直接跑 `laolvctl.js`，没有就用镜像里的 node。

- `init` / `backup` / `list` 这类只碰文件的命令：用 app 镜像跑（`compose.tools.yml`），只要 Docker。
- `status` / `channel` / `proxy` 这类要调 docker 的命令：需要 `laolv-installer` 镜像，第一次先构建：

```bash
docker compose -f compose.install.yml build installer
```

## 完全离线装

目标机器不出网也能装：

```bash
# 在有网的机器上
docker pull node:22-bookworm-slim
docker save node:22-bookworm-slim -o node22.tar
# 连同安装包一起拷过去
scp node22.tar laolv-blog-1.2.0.tgz root@目标机IP:/srv/

# 在目标机器上
docker load -i node22.tar
tar xzf laolv-blog-1.2.0.tgz && cd laolv-blog-1.2.0
./laolvctl init && docker compose up -d
```

「一键安装频道」需要联网下载频道包（或把包预先放到 `CHANNELS_BASE` 指向的目录）。

## 装完自检清单

```bash
./laolvctl status                        # 服务与端口
docker compose ps                        # 容器都 running
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8082/        # 200
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8082/admin   # 302
ls -l data/blog/content.db               # 库文件存在
./laolvctl backup --all                  # 能备份，且 integrity_check 通过
```

四项都对，就说明装好了。下一步：给它一个域名 → [域名与 HTTPS](/docs/proxy)。
