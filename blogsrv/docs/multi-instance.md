# 多实例扩容前置条件（P2-2）

> 结论：**单进程 + 页面缓存现在够用**（本机实测缓存命中 3300+ RPS / P95 ~10ms）。
> 在下面的状态全部外置之前，**不要起第二个 blogsrv 进程**——限流、缓存失效、会话都会各算各的。

## 现状：进程内存里的状态

| 状态 | 位置 | 多实例下的后果 | 外置方案 |
|---|---|---|---|
| 入口限流计数 | `lib/rate-gate.js` `store` Map | 每个实例单独计数 → 实际额度 ×N | SQLite 共享表 `rate_buckets(rule,ip,window_start,n)`（同机 WAL 可跨进程），或 Redis `INCR + EXPIRE` |
| 登录失败四档限流 | `lib/login-guard.js` `store` Map | 同上，爆破次数 ×N | 与上表合并成一张共享表，键 `login:pair|account|ip|regip` |
| 评论频率 | `lib/comments.js` `hits` Map | 同上 | 同上 |
| 页面缓存 | `lib/page-cache.js` LRU（500 条 / 60s） | 纯缓存，各实例各存无害；但**失效要广播**，否则写后另一实例仍吐旧页 | 写操作后通过 `flock`/表版本号（`meta.page_ver`）校验；或直接缩短 TTL 到 5s |
| 配置缓存 | `lib/db.js` `_optCache`（30s）、`lib/blog-host.js` `_cache`（60s） | 同上：写后最长 30–60s 旧值 | 同上，靠版本号或接受延迟 |
| 会话 | `local-auth` / `accountd` 的 SQLite `sessions` 表 | **共享（好）**——已在库里，多实例天然一致 | 无需改 |
| 上传目录 | `UPLOAD_DIR` 本地盘 | 各实例看不到对方写的文件 | 共享卷（NFS/对象存储），或统一上传到单实例 |

## 直接外置 SQLite 的限制

- **写连接只有一个**：SQLite 允许多进程读写（WAL），但写是串行的；跨主机（多台 VPS）共享文件系统会损坏 WAL。
  跨主机扩容必须换 PostgreSQL / MySQL，属于大版本迁移，不在本次范围。
- **同机多进程**（同一台 VPS 起 2 个容器）可以用 SQLite 共享表，但要在 `lib/rate-gate.js`
  把 `store` 换成一张表并加 `busy_timeout`；`comments.hits` 建议直接删掉，统一走 `rate-gate`。

## 判断要不要扩的信号

1. 单实例 CPU 持续 > 70%（`docker stats`），且页面缓存命中率已经 > 80%；
2. 缓存命中率低是因为**登录用户占比高**（缓存只服务匿名 GET）；
3. P95 在缓存命中时仍 > 30ms。

到这三条再动；否则先调大 `page-cache.js` 的 `MAX/TTL` 更划算。

## 页面缓存失效边界（P2-1 已实现）

- 只缓存：`GET/HEAD`、无 `lvsess/lvlsess` cookie、路径不在 `SKIP_RE`
  （`/admin*`、`/admin-api*`、`/api*`、`/user*`、`/login`、`/search`、`/feed`、`/uploads` 等不缓存）。
- 第 4 条失效：① 任何非 GET/HEAD 请求 `finish` → 全清；② `D.reload()`（改配置/发布/改主题）→ 全清；
  ③ 60s TTL 到期；④ 超过 500 条 LRU 淘汰。
- 命中响应带 `X-Page-Cache: HIT`；带 `ETag`，客户端带 `If-None-Match` 直接回 304。
- 关掉：`PAGE_CACHE=0`。
