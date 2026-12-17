# 常见问题

按「症状 → 原因 → 怎么处理」写，都是实际踩过的。

## 容器起不来，日志里有 `CHANNEL_ADMIN_KEY` 之类的报错

**原因**：`.env` 里必填项是空的。`docker compose` 里写的是 `${CHANNEL_ADMIN_KEY:?先在 .env 里设一个随机串}`，空值直接拒绝启动 —— 这是刻意的，占位默认值会被忘在生产上。

**处理**：

```bash
./laolvctl init      # 只补空的密钥，不会覆盖你改过的行
docker compose up -d
```

## `permission denied` 连着 `/var/run/docker.sock`

**原因**：当前用户不在 `docker` 组，或用了 `sudo` 但 `.env` 里的路径是相对路径解析错。

**处理**：

```bash
sudo usermod -aG docker $USER    # 之后重新登录
id                               # 看到 docker 组才生效
```

## 在服务器上装了，自己电脑打不开 8082

**原因**：端口只绑 `127.0.0.1`（默认安全策略），外部访问不到。这是设计如此，不是配错了。

**处理**：配域名与反代 → [域名与 HTTPS](/docs/proxy)。临时调试可以用 SSH 隧道：

```bash
ssh -L 8082:127.0.0.1:8082 用户名@服务器IP
# 然后本机浏览器打开 http://127.0.0.1:8082/
```

## 访问 `/admin` 被跳到 `/login`

**原因**：没登录。302 是正确行为。

**处理**：登录即可。若登录后仍反复跳回，检查 `PUBLIC_ORIGIN` 与实际访问的域名是否一致 —— 不一致时登录态写到了另一个域上。

## 忘记管理员密码

**原因**：密码是 bcrypt 哈希，没有「看回明文」这回事。

**处理**：在服务器上重置（`accountd` 容器里带着工具）：

```bash
docker compose exec accountd node tools/create-user.js --list
docker compose exec accountd node tools/create-user.js --reset 你的账号 --pw 新密码
```

不写 `--pw` 会随机生成一个并打印出来。

## 上传图片失败 / 提示 413

**原因**：反代的请求体上限。Nginx 默认 `client_max_body_size 1m`。

**处理**：

```nginx
client_max_body_size 20m;
```

如果反代没问题还失败，看 `data/*/uploads` 的权限：`LAOLV_UID` 与本机用户不一致时容器写不进去。

## 上传的图片变成 `.webp`

**原因**：这是刻意的。所有上传的图片落盘前转成 WebP（体积小一半左右），GIF 转成**动图 WebP**，不会变成静止图。

**处理**：不用处理。要保留原图，改代码里的转换开关（`shared/webp.js`）。

## 统计装了但没数据

**原因**：接入代码没放，或者域名没对上。采集接口会校验来源：域名不符返回 `403 domain mismatch`，未知站点返回 `403 unknown site` —— 这两种都**不写库**。

**处理**：

1. 后台 → 站点 → 拿到 `data-site` 的接入代码；
2. 把 `<script async src="https://你的统计域名/s.js" data-site="xxxx"></script>` 放进要统计的页面；
3. 刷新页面，后台「实时」里应该 5 秒内出现访客。

## 后台「统计 / 博客集 / 频道」几页显示一句提示，不是内容

**原因**：这几页是 iframe 嵌入，需要知道被嵌的站地址。没配时宁可不嵌，也不给白屏。

**处理**：`.env` 里补上：

```
STAT_PUBLIC_ORIGIN=https://stat.example.com
DIR_PUBLIC_ORIGIN=https://blog.example.com
BLOG_PUBLIC_ORIGIN=https://blog.example.com
```

然后 `docker compose up -d`。

## 页头出现「博客 / 源码 / 论坛 / 博客集 / WordPress / Typecho / 统计」

**原因**：`SITE_CHANNELS` 被设成了非 `off`。这些是内置的七个频道，指向作者的站。

**处理**：`.env` 里 `SITE_CHANNELS=off`（默认就是 off）。只想留几条就写 `blog,bbs`。

## 换了 `CHANNEL_ADMIN_KEY` 之后，后台几个跨频道功能全报错

**原因**：这个密钥是四个壳之间互调的通行证，四个容器都要用同一个值。换了一半，接口就 401。

**处理**：换回原值（在备份的 `.env` 里），或者**四个容器同时**换成新值并重启。**上线后不要动它**。

## 换了 `STAT_SALT`，统计里所有人都变成新访客

**原因**：访客 ID 是 `hash(salt + 访客特征)`。盐变了，历史访客的哈希对不上，全部算新人。

**处理**：换回原值。这个值**永不要改**。

## 数据搬家到新服务器

```bash
# 老机器
./laolvctl backup --all
tar czf site-data.tgz data/ .env

# 新机器：装同一版本的包，先 up 一次让它建目录，再停
tar xzf laolv-blog-1.2.0.tgz && cd laolv-blog-1.2.0
./laolvctl init && docker compose up -d && docker compose down

# 覆盖 data/ 与 .env（密钥必须原样带过来）
rm -rf data && tar xzf ../site-data.tgz
docker compose up -d
```

**`.env` 里的三个密钥必须原样带过去**：换了盐，统计数据断层；换了 admin key，跨频道接口全挂。

## 时间显示不对（差 8 小时）

**原因**：容器默认 UTC。

**处理**：在 `compose.yml` 里给应用容器加 `TZ=Asia/Shanghai`，或在后台把时间格式统一成固定时区显示。数据库里存的时间戳本身是 UTC，改时区只影响显示。

## 数据库越来越大

**原因**：删了内容但 SQLite 不会自动收缩文件。

**处理**：

```bash
./laolvctl backup --all --gzip     # 先备份
# 然后用 VACUUM 重建（会短暂锁库，挑低峰）
```

统计库增长最快，可以按需只保留近 N 个月的事件 —— 但删之前先备份。

## 想改端口

改 `.env` 里对应的 `*_PORT`，然后 `docker compose up -d` 重建。**同一台机器装两套时，`ACCOUNT_PORT` 也要各用各的**，否则第二个站的账号中心起不来。

## 装了两个频道，只有一个能登录

**原因**：账号中心是每个安装目录各一套。两个安装目录 = 两个账号中心，账号不互通。

**处理**：这是设计边界。要共用账号，就得装在同一套目录里（用「一键安装频道」而不是「再解压一份新包」）。
