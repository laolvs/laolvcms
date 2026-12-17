# 五分钟装起来

前置只有一条硬要求：**装好 Docker 与 docker compose v2**。宿主机不需要 node、不需要数据库、不需要编译工具。

## 三条命令

```bash
tar xzf laolv-blog-1.2.0.tgz
cd laolv-blog-1.2.0
./laolvctl init
docker compose up -d
```

`./laolvctl init` 会做四件事：

1. **从 `.env.example` 生成 `.env`**（不需要你先 `cp`）；
2. 生成三个随机密钥（`CHANNEL_ADMIN_KEY` / `BBS_ADMIN_KEY` / `STAT_SALT`）写进去；
3. 把安装目录记成 `LAOLV_HOME`（在线装频道要用）；
4. 把 `.env` 权限设成 `600`（里面有密钥）。

它只补还空着的项：你已经改过的端口、域名、站名都会原样保留。三个密钥都填过的 `.env` 不会被覆盖（要重来加 `--force`）。

## 打开它

```
http://127.0.0.1:8082/
```

第一次打开会引导建管理员账号。这个账号是**账号中心**的账号，四个频道通用；以后再加装论坛或统计，用同一个账号登录。

各包默认端口：

| 包 | 前台 | 后台 | 账号中心 |
|---|---|---|---|
| 博客 | 8082 | 8082（同一个进程） | 8081 |
| 论坛 | 8083 | 8084 | 8081 |
| 统计 | 8085 | 8087 | 8081 |
| 企业站 | 8086 | 8086（同一个进程） | 8081 |

全部只绑 `127.0.0.1`，所以这些地址只在本机能开。要给别人看，看[域名与 HTTPS](/docs/proxy)。

## 确认它真的起来了

```bash
./laolvctl status
docker compose ps
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8082/
```

- `status` 打印服务、端口、已装频道；
- `ps` 里 `app-blog` 与 `accountd` 应该是 `running`；
- `curl` 应该回 `200`（`/login` 回 200，`/admin` 未登录回 302 跳登录页）。

## 装完就做的三件事

**一、改站名。** `.env` 里 `BLOG_SITE_NAME`（论坛是 `BBS_SITE_NAME`）改成你的名字。不改的话页头是中性默认值，不会出错，但看着不像你的站。

**二、设对外地址。** `.env` 里 `BLOG_ORIGIN` 改成你最终要用的地址（如 `https://blog.example.com`）。它决定 canonical、站内绝对链接、邮件里的回跳。**先在本地随便点没问题，但上公网前必须改**，否则邮件里的链接会指向 `localhost`。

**三、挂个备份。** 现在就跑一次，确认命令能用：

```bash
./laolvctl backup --all
```

备份文件落在 `backups/`，带 `integrity_check` 结果。习惯从第一天养起，比出事那天才学强。

## 下一步

- 想再加一个频道（论坛/统计/企业站）→ [频道与一键安装](/docs/channels)
- 要绑定域名、开 HTTPS → [域名与 HTTPS](/docs/proxy)
- 要改代码、换主题 → [二次开发](/docs/dev) / [主题与外观](/docs/theme)
- 起不来、打不开 → [常见问题](/docs/faq)
