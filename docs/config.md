# 配置手册

全部配置都在安装目录的 `.env` 里。改完要 `docker compose up -d` 让容器重建才生效（改的是容器的环境变量，不是读文件）。

## 必填三项（没有安全默认值）

| 变量 | 说明 | 风险 |
|---|---|---|
| `CHANNEL_ADMIN_KEY` | 四个壳之间互调的通行证，`laolvctl init` 生成 | **上线后不要改**：改了跨频道接口全部 401，备份也只导一个壳 |
| `BBS_ADMIN_KEY` | 论坛自己的管理密钥 | 建议与上面不同 |
| `STAT_SALT` | 访客哈希盐 | **永不要改**：改了历史访客全部变成新访客，数据断层 |

`.env.example` 里这三项是空的，`docker compose` 里写的是 `${CHANNEL_ADMIN_KEY:?错误信息}` —— 不填就直接起不来。这是刻意的：占位默认值会被忘在生产上。

## 路径与权限

| 变量 | 默认 | 说明 |
|---|---|---|
| `LAOLV_HOME` | 安装目录 | `init` 自动写。在线装频道用它定位 |
| `LAOLV_SRC` | `./src` | 源码根。发行包里就是 `./src`；从仓库直接跑时改成绝对路径 |
| `LAOLV_DATA` | `./data` | 数据根，四个频道各一个子目录 |
| `LAOLV_UID` / `LAOLV_GID` | `1000` | 容器进程的 uid/gid。填 `id -u` / `id -g` 的输出，否则 `data/` 里的文件你在宿主机改不动 |
| `LAOLV_TAG` | `1.2.0` | 镜像 tag，只在自建镜像时有用 |

## 域名

| 变量 | 默认 | 说明 |
|---|---|---|
| `PUBLIC_ORIGIN` | `http://localhost:8080` | 账号中心/主站对外地址。**回环地址只适合试用** |
| `BLOG_ORIGIN` | `http://localhost:8082` | 博客对外地址：canonical、站内绝对链接、邮件回跳 |
| `BBS_ORIGIN` | `http://localhost:8083` | 论坛前台 |
| `FORUM_ORIGIN` | `http://localhost:8084` | 论坛后台 |
| `STAT_ORIGIN` | `http://localhost:8085` | 统计站点（接入代码里带的就是它） |
| `STAT_ADMIN_ORIGIN` | `http://localhost:8087` | 统计后台 |
| `CORP_ORIGIN` | `http://localhost:8086` | 企业站 |
| `BLOG_HOST` 等 | `*.example.com` | 只被 `./laolvctl proxy on` 读，占位值会被拒绝 |
| `ACME_EMAIL` | `you@你的域名` | Let's Encrypt 通知邮箱 |

细节见[域名与 HTTPS](/docs/proxy)。

## 登录态

| 变量 | 默认 | 说明 |
|---|---|---|
| `COOKIE_DOMAIN` | `localhost` | 单域名留空或写域名；多子域写父域（`.example.com`）才能共用登录 |
| `COOKIE_DOMAINS` | 空 | 多个父域时用逗号分隔 |
| `DEVICE_AUTH` | `off` | WebAuthn 免密登录。**第一次部署建议 off**，跑通了再开 |
| `WEBAUTHN_RP_ID` | 空 | 留空则从 `PUBLIC_ORIGIN` 推导（IP/localhost 时退化为 `localhost`） |
| `WEBAUTHN_RP_NAME` | 空 | 同上，显示在系统的 passkey 提示里 |
| `WEBAUTHN_ORIGINS` | 空 | 允许的源，逗号分隔。留空时只允许 `PUBLIC_ORIGIN` 一个 —— 跨子域 passkey 会挂 |

## 站名与导航

| 变量 | 默认 | 说明 |
|---|---|---|
| `BBS_SITE_NAME` | `论坛` | 论坛站名：页头、`<title>`、页脚一起变 |
| `STAT_SITE_NAME` | `网站统计` | 统计站名 |
| `SITE_CHANNELS` | `off` | 顶栏频道条。默认关，因为内置的七个频道指向作者的站 |
| `BACK_HOSTS` | 空 | 登录回跳白名单，逗号分隔域名。多域名部署必须写 |
| `BBS_LOCAL_PAGES` | `1` | 关于/隐私/条款走站内三页（1）还是外链（0） |

`SITE_CHANNELS` 的取值：

- `off` —— 一条都不显示（默认）
- `blog,bbs` —— 只显示这两条，顺序仍按内置顺序
- 删掉这一行 —— 恢复「全显示」

**为什么默认关**：程序里内置的七个频道是作者的站（博客 / 源码 / 论坛 / 博客集 / WordPress / Typecho / 统计）。你装自己的站，页头却链到别人家七个站，那是添乱。

## 端口（全部只绑 127.0.0.1）

| 变量 | 默认 |
|---|---|
| `ACCOUNT_PORT` | 8081 |
| `BLOG_PORT` | 8082 |
| `BBS_PORT` | 8083 |
| `FORUM_PORT` | 8084 |
| `STAT_PORT` | 8085 |
| `STAT_ADMIN_PORT` | 8087 |
| `CORP_PORT` | 8086 |

同一台机器装两套时，每套都要改成不同的值（包括 `ACCOUNT_PORT`）。

## 频道安装

| 变量 | 默认 | 说明 |
|---|---|---|
| `CHANNELS_BASE` | 空 | 频道包本地目录，离线装频道时用；留空则用 `catalog.json` 里的在线地址 |

## 改了会出事的三项

```bash
# 这三项不要动
CHANNEL_ADMIN_KEY=...   # 动了：跨频道接口 401
STAT_SALT=...           # 动了：统计历史访客全变新人
LAOLV_DATA=./data       # 动了：容器找不到旧库，等于换了台新机器
```

## 配置从哪一层生效

模块清单（哪些菜单出现、哪些功能可用）的解析顺序，从高到低：

1. **`src/shells/<key>/site.config.js`** —— 频道自己的模块清单，最高；
2. **库里的 `options.admin.modules`** —— 后台「模块管理」里启用/停用的结果；
3. **容器环境变量** —— 就是 `.env` 这些。

站名这类单项配置：`BBS_SITE_NAME` / `STAT_SITE_NAME` 配了就用配的，没配用程序里的中性默认值。

判断「为什么改了不生效」，先看是不是被更上层盖住了 —— 后台里有的开关会写进库，比 `.env` 优先。改 `.env` 之后必须 `docker compose up -d` 重建容器，否则环境变量根本没换。
