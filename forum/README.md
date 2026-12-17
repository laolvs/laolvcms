# laolvforum · 论坛

一个完整的论坛：板块、主题、楼层、举报、禁言、待审、版主、私信，**统一账号登录**，
前台与后台分离。适合做社群、售后答疑、把用户留在自己域名下。

| | |
|---|---|
| **模块** | `core` + `content` + `bbs` |
| **安装包** | `laolv-forum-1.2.0.tgz` |
| **宿主端口** | 前台 `8083`（`BBS_PORT`）· 后台 `8084`（`FORUM_PORT`） |
| **容器内端口** | 前台 `3400`（`bbssrv`）· 后台 `3300`（`app-forum`） |
| **数据** | `data/bbs/bbs.db`（`topics` `posts` 等表） |
| **代码** | [`bbssrv/`](../bbssrv)（论坛本体）· [`blogsrv/`](../blogsrv)（后台壳）· [`accountd/`](../accountd) |
| **配置** | [`opensource/shells/forum/site.config.js`](../opensource/shells/forum/site.config.js) |

## 只装这一款

```bash
tar xzf laolv-forum-1.2.0.tgz && cd laolv-forum-1.2.0
./laolvctl init
docker compose up -d
```

或从源码：`cd ../opensource && docker compose --profile core --profile forum up -d`

已有博客的人加论坛，走后台 → 模块管理 → 未安装频道 → **安装**，或命令行：

```bash
./laolvctl channel add forum      # 装
./laolvctl channel remove forum   # 停容器，不删数据
```

## 它有什么

- **板块与主题**：多级板块、置顶、精华、锁帖、移动
- **楼层**：引用回复、编辑留痕、删帖留空位
- **治理**：举报、待审队列、禁言（可设时长）、版主任命、信任等级
- **私信**：站内私信，可举报
- **统一账号**：一套 `accountd` 账号登遍所有壳，不用每个站再注册一遍
- **前台与后台分离**：`bbssrv` 只管读帖发帖，管理动作在 `app-forum`（3300）里

## 为什么是两个容器

前台要扛并发和匿名访问，后台要跑管理逻辑，两件事的安全边界不一样，所以拆开：

- `bbssrv`（3400）：对外，只读多、写少，`AUTH_TIMEOUT_MS` 限住账号中心超时
- `app-forum`（3300）：管理壳，复用 `blogsrv` 的后台框架，菜单与其他壳一致

两个容器共享同一份 `data/bbs/bbs.db`，`app-forum` 用 `node:sqlite` 直连。

## 代码在哪

论坛本体在 [`bbssrv/`](../bbssrv)，是独立的 Node 服务；后台壳复用 [`blogsrv/`](../blogsrv)。
这个目录不含第二份源码。

## 常见坑

- **帖子列表空、板块有**：`BBS_LOCAL_PAGES=1` 时走本站页面，改 `0` 才会走账号中心的频道页
- **登录跳回中文**：论坛页的 `lang` 来自路由前缀（`/en/`），不带前缀就是中文
- **装完 8083 打不开**：前台只监听 `127.0.0.1`，公网要配 `BBS_HOST` + `./laolvctl proxy on`
- **两个端口别搞混**：`BBS_PORT` 是看帖的，`FORUM_PORT` 是管理的，改错一个就有一半页面失效
