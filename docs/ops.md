# 备份、升级、回滚

「数据在哪、怎么备、升级失败了怎么退」这三件事，最好在出事之前读一遍。

## 数据在哪

```
data/
├── accountd/account.db      账号中心（四个频道共用，**这个最重要**）
├── blog/content.db          博客
├── blog/uploads/            博客附件
├── bbs/bbs.db               论坛
├── forum/content.db         论坛后台自己的库
├── stat/stats.db            统计事件
├── statadm/content.db       统计后台
├── corp/content.db          企业站
├── corp/uploads/
└── backups/                 备份输出
```

整个 `data/` 目录就是你的站。程序本体（`src/`、`compose.yml`、镜像）随时可以重装，`data/` 丢了就真丢了。

## 备份

```bash
./laolvctl backup --all                    # 全部库
./laolvctl backup --all --gzip             # 压缩（库大时用）
./laolvctl backup --db blog                # 只备一个（可选 account/blog/corp/stat/bbs）
./laolvctl backup --all --keep 7           # 只留最近 7 份
```

产物在 `data/backups/<时间戳>/`：

```
20261212-030000/
├── account.db      每个库一份一致快照
├── blog.db
├── stat.db
└── manifest.json   这次备份的元信息
```

两个关键点：

- **`VACUUM INTO` 导出**，不是 `cp` 数据库文件。运行中的 SQLite 直接拷可能拷到写了一半的页，`VACUUM INTO` 出来的是一致快照。
- **当场 `integrity_check`**。坏了立刻在这一行标 `integrity=ok` 或报错，不会给你一个「看起来 200MB 其实打不开」的备份。

`manifest.json` 里有一句重要的话：四个库各自是一致快照，但**库之间没有跨库事务**，只保证落在同一个备份窗口内（`window_ms`）。也就是说：博客备份里的一篇文章，和论坛备份里引用它的帖子，理论上可能差几秒。对内容站这没问题；要做严格一致，就停服再备。

## 恢复

```bash
# 1) 停
docker compose down

# 2) 把备份文件换回去（注意对应关系：blog.db → data/blog/content.db）
cp data/backups/20261212-030000/blog.db     data/blog/content.db
cp data/backups/20261212-030000/account.db  data/accountd/account.db

# 3) 起
docker compose up -d

# 4) 验
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8082/
./laolvctl backup --db blog      # 再备一次，确认 integrity=ok
```

**只回滚一个频道是可以的**：博客的库坏了，只换 `data/blog/content.db`，其他频道不动。前提是账号中心没坏 —— 账号坏了要四个频道一起停。

## 升级

```bash
./laolvctl backup --all          # ① 先备
docker compose down              # ② 停
# ③ 用新包覆盖：只覆盖程序文件，不要动 data/ 与 .env
tar xzf laolv-blog-1.1.1.tgz --strip-components=1 \
    --exclude='./data/*' --exclude='./.env' -C .
docker compose up -d             # ④ 起
```

覆盖时**不要带 `--delete`**（`rsync` 同理）。包内没有你后来加的东西：自定义的 `channels/<key>/`、`data/`、`.env`、`.gitattributes`、备份文件 —— 一删全没了。

升级后逐项验：

```bash
docker compose ps                                  # 都 running
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8082/ http://127.0.0.1:8082/admin
docker compose logs --tail 50 app-blog | grep -i error
./laolvctl backup --db blog                        # 库还能读
```

**版本要对齐**：四个频道必须同版本。只升博客、频道包还是旧版，会出现「菜单有、路由没有」。

## 回滚

留三样东西，就能退回去：

1. **旧包**（升级前的 tgz）；
2. **升级前的备份**（`data/backups/<时间戳>/`）；
3. **旧容器**（如果只是改了代码，`docker compose down` 之前的镜像还在）。

```bash
docker compose down
# 用旧包覆盖回去（同样不带 --delete）
tar xzf laolv-blog-1.2.0.tgz --strip-components=1 --exclude='./data/*' --exclude='./.env' -C .
docker compose up -d
```

如果真的动了数据库结构（比如新版本加了列），光换回旧代码不够，得同时把库换回备份 —— 这就是为什么升级前必须备份。

## 日志

```bash
docker compose logs -f app-blog        # 前台看
docker compose logs --tail 200 app-blog
docker compose logs --since 30m accountd
```

日志按 `max-size=10m`、`max-file=3` 轮转，不会把磁盘写满。**看日志前先 `docker compose ps`**：容器反复重启时，日志会被截断，先看 `RestartCount`。

## 资源

| 项 | 默认 | 在哪改 |
|---|---|---|
| 应用内存上限 | 384M | `pack/spec.js` 生成，改配置需重新打包；单机可直接改 `compose.yml` |
| 程序目录 | 只读 | `read_only: true`，容器里改不了代码 |
| 权限 | `cap_drop: ALL` | 不需要任何 Linux 能力 |
| 临时目录 | `/tmp` tmpfs | 32M，`noexec` |
| 端口 | 只绑 `127.0.0.1` | 公网必须反代 |

内存打满时容器会被杀（OOM），表现是「用着用着就重启」。看 `docker inspect --format '{{.State.OOMKilled}}'`。统计库很大或附件很多时，给应用容器加内存。

## 安全清单（上线前逐项对）

- [ ] `.env` 权限 600，三个密钥都是随机长串
- [ ] 端口只绑 `127.0.0.1`（`docker compose ps` 里看 `127.0.0.1:8082->3300`）
- [ ] 反代配了 HTTPS，且传了 `X-Forwarded-Proto`
- [ ] `PUBLIC_ORIGIN` / `*_ORIGIN` 都是真实域名，不是 `localhost`
- [ ] `DEVICE_AUTH` 如果不是特别需要，保持 `off`
- [ ] `web-install` 用完关掉（它挂 docker socket）
- [ ] 备份有定时任务，且**验证过一次能恢复**（没验过的备份不算备份）
- [ ] `LAOLV_UID`/`LAOLV_GID` 与本机用户一致，`data/` 里的文件你能改

## 监控

最低成本的探活：定时打健康端点。

```bash
# 博客/论坛/统计/企业站：/health 返回 ok
curl -fsS http://127.0.0.1:8082/health || echo "挂了"
```

配合 cron 每分钟一次，连续失败再告警。别直接打首页 —— 首页有渲染成本，出问题时反而加重负担。
