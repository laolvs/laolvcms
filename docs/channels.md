# 频道与一键安装

在 laolv CMS 里，「频道」就是一套模块清单。四个产品其实是同一份内核 + 不同的模块组合：

```js
// shells/blog/site.config.js
module.exports = { modules: ['core', 'content', 'blog'] };
```

内核（账号、权限、设置、审计、后台框架）永远在，`content` 是内容底座，`blog` / `bbs` / `stat` / `corp` 才是各自的功能。加一个频道，就是往一个已经跑起来的站上再叠一组模块和一组容器。

## 四个频道住在一起是什么样

| | 博客 | 论坛 | 统计 | 企业站 |
|---|---|---|---|---|
| 前台端口 | 8082 | 8083 | 8085 | 8086 |
| 后台端口 | 8082 | 8084 | 8087 | 8086 |
| 数据库 | `data/blog/content.db` | `data/bbs/bbs.db` | `data/stat/stats.db` | `data/corp/content.db` |
| 附件 | `data/blog/uploads` | — | — | `data/corp/uploads` |
| 共用 | 账号中心 `data/accountd/account.db`、`data/forum` `data/statadm`（后台自己的库） | | | |

一个频道崩了，其他频道照常跑；备份可以只备某一个频道的目录。

## 三种加装方式

### 一、后台点一下（推荐给不碰命令行的人）

```bash
./laolvctl web-install on
```

它起一个安装器容器（只在内网，没有公网端口），后台「模块管理 → 未安装频道」里就会出现「安装」按钮。点一下，它会：

1. 按 `channels/catalog.json` 里的地址下载频道包；
2. 校验 `sha256`（对不上就中止，不会装半个）；
3. 解到 `channels/<key>/`；
4. 起这个频道的容器；
5. 启用菜单。

**这个能力要显式打开**，因为它需要挂 Docker socket —— 等于把「能起容器」的权限交给一个 web 容器。用完记得关：

```bash
./laolvctl web-install off      # 容器一起撤掉
```

### 二、命令行（推荐给能登服务器的人）

```bash
./laolvctl channel list          # 已装什么、还能装什么
./laolvctl channel add forum     # 装论坛
./laolvctl channel add stat
./laolvctl channel remove forum  # 停容器，不删数据
```

`add` 的过程和后台一致：下载 → 校验 sha256 → 解包 → `docker compose -f compose.yml -f channels/<key>/compose.yml up -d`。

装完刷新后台，菜单里就有了。如果菜单没出现，去「模块管理」点一下「只启用菜单」—— 有时是浏览器缓存了旧的后台页面。

### 三、离线装（目标机器不出网）

`channel add` 支持从本地目录取包：把频道包放进一个目录，用 `CHANNELS_BASE` 指过去。

```bash
mkdir -p /srv/laolv-channels
cp laolv-channel-forum-1.2.0.tgz /srv/laolv-channels/
CHANNELS_BASE=/srv/laolv-channels ./laolvctl channel add forum
```

也可以写进 `.env`，以后不用每次带环境变量：

```
CHANNELS_BASE=/srv/laolv-channels
```

它会先拼 `$CHANNELS_BASE/<asset>`，找不到再退回 catalog 里的在线地址。

## 卸载 ≠ 删数据

```bash
./laolvctl channel remove forum
```

做的事是 `docker compose rm -sf`：**停容器、删容器，不删 `channels/forum/` 和 `data/bbs`**。

想装回来，再 `channel add forum` 一次即可，数据接着用。真要清空某个频道，手动删它的数据目录 —— 但先备份：

```bash
./laolvctl backup --all
rm -rf data/bbs data/forum
```

## 版本必须对齐

频道包和内核是同一版本号（1.2.0）。`catalog.json` 里带着 `sha256`，混装不同版本的频道会出现「菜单有、路由没有」或反过来的情况。

升级时把四个包一起换成同一版本，别只升一个。

## 端口冲突怎么办

同一台机器上装了两个博客（比如两个客户站），会抢 8082。改 `.env`：

```
BLOG_PORT=8092
ACCOUNT_PORT=8091
```

账号中心也要跟着改（每个安装目录是独立的一套容器，端口不能复用）。改完 `docker compose up -d` 重建。

## 频道和「模块」不是一回事

- **频道**（channel）= 一套可安装的容器 + 源码 + 模块清单。有独立的数据库、可能独立的进程。
- **模块**（module）= 后台里的菜单组与功能开关，比如 `blog` 模块给后台加「文章 / 分类 / 评论」三个菜单。

装频道会带来模块；但模块可以在后台单独关掉，不影响频道运行。要精细控制后台给谁看什么，看[二次开发 · 模块系统](/docs/dev#h-3)。
