# 更新日志

本文件记录每一次发布的**用户能感知到**的变化。只写"装的人需要知道的事"，
不写内部重构细节。

版本号规则：`主.次.修订`。主版本变化 = 数据结构需要迁移；次版本 = 加功能；
修订 = 只修 bug。

---

## 1.3.0 — 内核架构统一 + 反垃圾 / 统计下载 / AI 来路校正（2026-12-31）

**装的人能感觉到的事**：跨站伪造 Host、任意 Origin 预检反射、登录页开放重定向、中文跳转 500 全部堵住；
同一请求不再重复解析会话、SQLite 语句准备缓存扩到四个服务、登录热路径不再被同步 bcrypt 子进程卡住；
博客新增垃圾内容拦截与定时巡查，统计新增下载统计插件与更准的 AI / 搜索来路，论坛恢复 AI 定时排期。

### 内核 C1–C4：速度与安全

- **C1 统一入口防务**：`shared/edge-guard.js` 作为唯一实现，分发到四服务 `lib/edge-guard.js`；
  各服务原 `origin-check / client-ip / rate-gate / page-cache` 降为薄 adapter 只注入本站策略。
  修 accountd OPTIONS 任意 Origin 反射与无条件信任转发头、stat2 缺 Host 白名单与统一限流、
  stat2 `/login?back=` 开放重定向、bbssrv 中文 `Location` 500；内部容器名加入白名单避免配色同步误拦。
- **C2 统一 SQLite seam**：`shared/sqlite-seam.js` 统一 `tuneWrite / tuneRead / wrapPrepare`，
  有界 LRU `StatementSync` 缓存覆盖四服务主连接与写连接，close/migrate 时自动清空。
- **C3 会话 locality**：`blogsrv/lib/session.js` 用 `REQ_CTX.memo('session')` 收口同请求会话解析与滑动续期；
  `req-ctx.js` 补 `clearMemo`。
- **C4 认证异步 interface**：accountd 登录热路径 bcrypt 校验改 `execFile` 异步；blogsrv 同步/异步认证
  共用判据与注册/改密 validate+commit。

**优化效果实测（同一份代码、受控本地基准；线上容器内串行验证，未做压测）**：

| 项 | 对照 | 优化后 | 证据 |
|---|---|---|---|
| C2 SQLite 语句准备 | 2000 次 `prepare+get` 18.78ms | **5.14ms（3.65x）** | 命中 1950 / 未命中 50，命中率 97.5% |
| C3 会话解析 | 同请求 34 处调用 582.56ms / 34 次 accountd 往返 | **15.46ms / 1 次往返（37.7x）** | 模拟 12ms 往返，`REQ_CTX.memo('session')` |
| C4 认证事件循环 | 8 次 scrypt 同步 501.20ms，期间 0 次打点 | **171.96ms（2.91x）**，期间 19 次打点、最大间隔 16.78ms | 2ms 定时器打点，8 次校验判据全 `ok` |
| C1 防务开销 | — | **4.7µs / 次** | 10000 次 6 项判据组合 47.04ms，纯 CPU 零 I/O |
| 线上博客首页 | — | **10ms → 3ms** | 容器内直连，`X-Page-Cache: HIT`，37,530B，弱 ETag 条件请求 304 / 0B |
| 线上安全判据 | — | 四服务伪造 Host **421**；accountd OPTIONS 任意 Origin 不反射、apex 带凭据正常；stat2 `back` 落站内；bbssrv `/login` 302 地址 ASCII 编码 | 容器内串行 14 例，无异常日志 |

回归：edge-guard 39 项、sqlite-seam 13 项、session 7 项、local-auth 12 项、accountd edge 7 项、
pass-async 8 项、device-auth 30 项、stat2 19 文件 198 项、bbssrv 13 文件全过；
生产四服务代码哈希与仓库 0 差异。

- **统计下载统计插件入库**：生产 12-19 上线的 `lib/downloads.js`（Cloudflare 边缘日志同步安装包下载量）
  合并回仓库，含表迁移、面板、菜单按站点开通、英文词条与闸门测试；生产与仓库恢复逐字节一致。

### 博客：垃圾内容拦截插件 + 定时巡查（12-19）

- 插件系统新增**写入前钩子** `plugins.check('content.beforeSave', data, ctx)`：
  插件除展示位外可在内容写入前把关；`lib/admin-db.js` 的
  `createContent / updateContent / saveTranslation` 统一走这一道，被拦返回 HTTP 422 + 中文原因。
- 新插件 `plugins/anti-spam`（默认启用，无前台位置，后台「插件」页可开关/配词/调频率）：
  按标题/摘要/正文里的站外域名、博彩词、注册下载话术、微信/QQ/钉钉/电话/邮箱多通道
  打分拦截（阈值 10）；另限制单博客 1 小时 20 篇 / 24 小时 80 篇。拦截记录入库
  `plugin_anti_spam`，插件卡片可见。
- 新工具 `tools/spam-patrol.js` + 小时级 cron：与插件共用判据 `lib/spam-rules.js`；
  单篇命中删单篇（连同分类/标签/评论/浏览等挂靠行），整站垃圾清空并 `blogs.status='closed'`；
  删除前先落行级 JSON 备份到 `data/backups/`。停用/改回草稿不拦，避免存量垃圾删不掉。
- 2026-12-19 线上处置：`shuaishaoshuai`（blog 444，4,590 篇）与 `jackbook`（blog 443，1 篇）
  共 4,591 篇全部清除并停站，正常内容 307 篇零误删。
- 自测：`devtools/blogsrv/test-spam-guard.js` 33 条断言（规则/插件/422 接口/巡查）。

### 论坛：恢复 AI 定时更新排期（12-21）

- 根因：1.2.0 升级用主线版覆盖了 `lib/ai-content.js`，论坛短帖所需的
  `planBbs / bbsPublish / generateBbs / gatesBbs`、人设与题目池一并消失。
  cron 还在跑，但每周一排期报 `AI.planBbs is not a function`，此后每 15 分钟
  只打印「没有到点的选题」——**空跑不报错，看日志像正常**。
- 修复：把论坛短帖流水线完整收进仓库（`blogsrv/lib/ai-content.js`、
  `devtools/blogsrv/ai-bbs.js`、`devtools/blogsrv/ai-cron.sh` 的 `bbs` 分支），
  生产与仓库同源；保留 1.2.0 的 `sqlite-pragma.tuneWrite` 写入调优。
- 线上恢复：doctor 全通过；补排 13 条（12-22～12-27），逐条试跑闸门通过、不发布。
- 已知正常跳过：`bikeng` 主笔「老张」同名不同人（改成手动或未排），
  站务公告只手动发——这两类不是故障。

### 统计：AI / 机器拉取与伪装流量两轮校正（12-18 / 12-24）

- 来源判定：UA 关键字改**大小写不敏感**（`meta-externalagent/1.1` 曾落 direct 768 条）；
  新增 `Lightpanda` / `CorepinBot` / `ShapBot` / `Reflectionbot`（自报家门短 UA 不判伪造）
  与 9 条通用爬虫；`Sogou web spider` 官方短 UA 不再判伪造；
  `Electron/` 桌面客户端、AI App 内置 WebView（`AppName/doubao` 等，归 AI 引荐）不误判。
- 伪装流量判据按站点实际埋点能力区分：有 heat/ev 时小簇零点击/事件才命中；只有 depth 时
  改用离开率，离开率 >5% 直接放过。大簇允许 ≤1% 交互身份，且只标零交互身份。
- 修复每日清理 OOM 静默挂掉（12-04 起）：`mask.scan` / `reagg` 改流式读取 + 只扫非机器行；
  工具补 `busy_timeout=30000`；`reagg` 保留已标 `bot_masked`（撤销只走 `--unmark`）。
  修复高量簇超过 SQLite 参数上限导致整批回滚：`mark-masked.js` 改为分批读写。
- 蜘蛛面板增加「伪装流量」KPI；`ai-audit.js` 增 `bot_masked` 分类与告警行。
- 全站回填：12-18 改 59,496 条明细、删 59,255 个假会话（51puer 12 月 direct 19,357 → 2,801 PV）；
  12-24 新标 40,749 条、删 40,569 个假会话，恢复旧误标 9,816 条 / 9,645 个会话，
  来源明细修正 34,459 条；另有 819 条缺完整备份暂保留原标记。

### 升级

无数据结构变化，覆盖代码重启即可；首次启动自动完成 WAL、索引与缓存初始化。
若 `.env` 未设 `CHANNEL_ADMIN_KEY`，升级前补上（≥32 位）或临时设 `LAOLV_ALLOW_INSECURE=1`。

---

## 1.2.0 — 内核提速与安全加固（2026-12-17）

**装的人能感觉到的事**：页面更快、登录不再卡住整站、默认更安全。

这一版不动数据结构、不加新功能，全部是内核层的速度与安全改造（方案见仓库
`laolvcms内核优化升级方案.md`，P0/P1/P2 已全部落地并在线上验证）。

**速度**

- 列表页查询瘦身：统计字数改存 `words` 列，列表不再对每篇全文做正则清洗；
  数据库启动时幂等进入 WAL 并补两个索引（实测 1333 行约 0.4 秒，只做一次）。
- 匿名页面缓存（LRU 500 条 / 60 秒）：只缓存无 Cookie 的 GET/HEAD 静态渲染页，
  响应头带 `X-Page-Cache: HIT`；任何写请求或后台改内容立即失效，登录/后台/接口路径不缓存。
- HTTP 条件请求：动态 HTML 与静态资源都发 `ETag`，带 `If-None-Match` 且内容未变返回 `304`。
  静态资源 `Cache-Control` 长期缓存。
- 写入连接统一 PRAGMA（`synchronous=NORMAL`、`temp_store`、`cache_size`），
  会话/限流等热路径查询全部走预编译语句缓存。
- 登录、改密、重置密码的 scrypt 计算改为异步（工作线程池），**不再阻塞事件循环**：
  压测下 20 并发登录期间首页最大延迟 ~30ms。

**安全**

- 启动自检：生产环境未设置 `CHANNEL_ADMIN_KEY` 或长度 < 32 拒绝启动；
  `BBS_ADMIN_KEY` 已设置但 < 32 同样拒绝（未设置不拦，发行包单频道可正常起）。
  临时放行设 `LAOLV_ALLOW_INSECURE=1`（只建议排障用）。
- 不再使用硬编码的默认 SALT：首次启动在 `data/.salt` 生成随机密钥（权限 600）并持久化。
- 出站请求收口 `lib/safe-fetch.js`：只允许 http/https，DNS 解析后拒绝回环/私网/链路本地，
  逐跳复检、直连已校验 IP、超时与响应体积封顶 —— 代理取图不再能被用来探测内网。
- 统一限流 `lib/rate-gate.js`：搜索、评论、投票、订阅、上传、登录、接口分别限速，
  超限返回 `429` + `Retry-After`。来源 IP 只信本机/内网反代传进来的 `X-Real-IP`。
- 同源/Host 白名单 `lib/origin-check.js`：伪造 Host 直接 `421`。
- 上传目录里的危险类型（svg/svgz/html/xhtml/xml/mhtml/shtml）强制
  `Content-Disposition: attachment` + `octet-stream` + `CSP sandbox`，全站 `nosniff`。
- 安全响应头补 `Cross-Origin-Opener-Policy`、`Cross-Origin-Resource-Policy`、
  `Content-Security-Policy-Report-Only`（只报告不拦，避免误伤现有站点）。
- 会话策略：登录会话 7 天有效，活跃即自动续期（滑动窗口）；登录成功轮换 token 并作废旧 token；
  账号中心登录成功/失败写入审计日志。
- 账号中心密码策略加弱密码表（`12345678`、`password`、`qwerty123`、`woaini1314` 等 19 个直接拒绝）。
- 结构化访问日志：`[access] {ts,rid,method,path,status,ms,ip_hash}`，不记 cookie/token/query；
  `ACCESS_LOG=0` 可关闭。
- 请求封装 `AsyncLocalStorage` 请求上下文、SQL 静态检查工具 `tools/check-sql.js`
  （102 处插值全部白名单，0 处未放行）。

**修复**

- **论坛页面没有样式的回归**：1.1.0 给源码去注释时，把 `views/layout.js` 里的
  `<style>/*INLINE_CSS*/</style>` 与 `<script>/*INLINE_JS*/</script>` 两个占位符当注释删掉了，
  新装 / 覆盖升级的论坛页面因此只回 200 空样式、无交互（线上用旧代码的实例一直没受影响，
  这次整包升级后才暴露）。占位符改为不会被注释清洗误删的 `%%INLINE_CSS%%` / `%%INLINE_JS%%`
  （替换用函数形式，避免 CSS/JS 里的 `$` 被当成替换模式）；闸门新增 T13「首页内联 CSS/JS 完整、
  分页链接无双斜杠」，专抓这类「200 但页面上没东西」。
- **论坛首页分页死链**：分页器在 `base` 为 `/` 时拼出 `//page/2`（404），归一去重尾斜杠后为 `/page/2`。
- SSO 回跳带中文路径（如 `/tag/怎么泡茶`）时，`Location` 头含非 ASCII 字符会让 Node 抛错返回 500：
  所有重定向的 `Location` 现在统一把非 ASCII / 空格做百分号编码（已是 `%XX` 的不动），
  既修 500 也顺带挡掉换行注入。

**账号中心（accountd）修正**

- 修复登录轮换时把同一用户其它设备的会话一起踢掉的问题（现在只作废请求自带的旧 token）。
- 修复 `publicUser` 重复定义导致响应丢字段的问题（`approved/avatar/bio/website/social/createdAt` 恢复返回）。

**升级**：无数据结构变化，覆盖文件重启即可；首次启动会自动做一次 WAL + 索引 + `words` 回填
（约 0.4 秒，可重复执行）。若此前在 `.env` 里没设 `CHANNEL_ADMIN_KEY`，升级前请补上
（至少 32 位），或临时加 `LAOLV_ALLOW_INSECURE=1`。
镜像基础镜像固定为 `node:22.23.5-bookworm-slim`（与线上验证版本一致）。

**测过的数**（同机对照，c=20 并发 8 秒）：旧版 65.5 RPS / P95 414ms →
新版开页面缓存 3318~3350 RPS / P95 9~10.8ms；安全闸门 12/12，行为断言 8/8，
12 个路由输出与旧版逐字节一致（仅资源版本号不同）。

**论坛（laolv forum）同步到同一套 1.2.0 内核**

- 匿名页面缓存（LRU 500 条 / 60 秒）：白名单只缓 `/`、`/forum`、分类/标签、
  主题页、用户页、RSS、sitemap 与规则说明页；带 Cookie、登录态与写操作不缓存，
  写请求立即失效；响应头 `X-Page-Cache: HIT`，`PAGE_CACHE=0` 可关。
- HTTP 条件请求：HTML 发弱 `ETag`（`W/"sha1-16"`），`If-None-Match` 命中回 `304`；
  上传图片静态直出一律带一年 `immutable` 缓存。
- 同源校验：全部 14 个写入口（发帖、回复、上传、举报、私信、版主操作等）必须带同站
  `Origin`，跨站或无 `Origin` 回 `403`；伪造 `Host` 回 `421`（`lib/origin-check.js`）。
- 统一限流（`lib/rate-gate.js`）：搜索 60、上传 20、预览 60、加载更多 120、
  发帖 10、回复 30、点赞 60、收藏 60、举报 10、私信 30、版主 60（每 10 分钟，按 IP 分桶），
  超限回 `429` + `Retry-After` + `no-store`；`RATE_GATE=0` 可关。
- 结构化访问日志 `[access]`：只记 `ip_hash`（24 位短哈希）+ 方法 + 去 query 的路径 +
  状态 + 耗时，不写 cookie/token/query；SALT 首次启动随机生成写入 `data/.salt`（600）。
- 上传图片直出加 `CSP sandbox`、`CORP: cross-origin`、`nosniff`：即使被塞进 SVG/HTML
  也当不了页面执行，同时允许跨站引用（图床语义）。
- 数据库：写入连接统一 PRAGMA（`synchronous=NORMAL`、`temp_store=MEMORY`、`cache_size=-16000`）
  + LRU 预编译语句缓存（默认 600 条）；`keepAliveTimeout / headersTimeout / requestTimeout`
  按反代场景设定（65s / 66s / 120s）。
- 安全响应头 8 项（`X-Frame-Options`、`CSP frame-ancestors`、`CSP Report-Only`、
  `Permissions-Policy`、`COOP`、`CORP` 等）；404 页同样带 `nosniff`。
- 启动自检：生产环境 `BBS_ADMIN_KEY` / `CHANNEL_ADMIN_KEY` 已设置但 < 32 位拒绝启动
  （未设置不拦；临时放行 `LAOLV_ALLOW_INSECURE=1`）。
- 首页「开博客 / 开企业站」双栏切换改为可配置（`BBS_HERO_TABS=1` 开启，原为茶客站
  本地定制，现合入仓库）；不配置时渲染逐字节不变。

**企业站（laolv corp）**

- 线索表单 `POST /inquiry`（含 `/en/inquiry` 等语言前缀）新增限流：10 次 / 10 分钟，
  超限 `429` + `Retry-After` + `no-store`。
- 线索入库 IP 改走与博客同一出口 `lib/client-ip.js`：只信本机/内网反代传的
  `X-Real-IP` 或 `X-Forwarded-For` 末位，不再取可被伪造的 `XFF` 首位。
- 企业站只读连接加会话级 PRAGMA（`temp_store=MEMORY`、`cache_size=-8000`、
  `mmap_size=256MB`）；内容水合把封面字段并入同一次字段扫描，每条内容少一次 SQL。

**测过的数（论坛，同机同库对照，c=20 并发 8 秒）**：旧版 4.3 RPS / P95 9091.6ms →
新版（页面缓存开）418.1 RPS / P95 17.2ms；单请求 `/` 115ms → 2ms、
`/category/chat` 130ms → 3ms、`/topic/500` 306ms → 4.4ms，响应体逐字节一致。
诚实说明：`PAGE_CACHE=0` 关掉页面缓存后，新版单请求比旧版略慢（弱 ETag、安全头、
访问日志的固定开销），提速几乎全部来自匿名页面缓存。
论坛闸门 `devtools/bbssrv/gate-120.js` 13/13（生产容器与旧机两套部署均过），
容器内既有测试 13/13 全过；企业站表单限流实测第 11 次 `429`、入库 IP 为真实客户端 IP。

---

## 1.1.0 第四次重发：每个博客用自己的配色（2026-12-13）

**装的人能感觉到的事**：同一套博客程序里，不同博客可以是不同颜色。

以前不管建多少个子站，前台都是同一个色系 —— 版式是分开的（五种版式各站不同），
颜色却全站一份。原因在 `lib/theme.js`：写 `data-palette` 属性的那段起始脚本只读
`data/theme.json`（全站一份），从来没问过"当前是哪个站"。

这一版：

- `blog.palette` 与 `blog.layout` 一样按站隔离（`blog.palette@<站点 id>`，1 号站不加后缀）；
- 起始色系按 **访客自己选的 cookie > 本站色系 > 全站默认** 三级取，缺哪级就往下落；
- 后台「色系」卡从"只有管理员可见"改成**每个站的站长都能改**，改的是自己那一站，
  不会影响别人；管理员仍然改全站默认；
- 新建博客时自动分配版式与配色，`PALETTE_MATCH` 保证配色和版式不撞：
  teabook → tea/warmpaper/amber，teadoc → cyan/slate/tea，liumo → paper/warmpaper/violet，
  jianbai → ink/paper/slate，vitedoc → slate/violet/cyan，其余 → cyan/amber/violet。

**升级**：无数据结构变化，覆盖文件即可。老库里的 `blog.palette` 若是单值，
1 号站照旧生效；子站没配过色的会跟着全站默认走（与升级前表现一致）。
想给已有的子站分批配色，后台逐个改一遍即可，或直接写 `blog.palette@<bid>`。

**顺手补的一条纪律**：`lib/theme.js`、`lib/shell.js` 这类"由 `shared/` 生成"的文件，
不允许在生产上手改 —— 该改 `shared/` 里的源，再跑 `node shared/gen-shell.js`。
这次的注释就加错地方了，导致 drift 检查报差异；改回源文件后两边一致。

---

## 1.1.0 第三次重发：把线上跑的代码全部搬进仓库（2026-12-13）

这一版没有新功能，是把**作者自己的生产站已经在跑、但一直没进仓库**的代码全部补进来，
并且加了一道自检，防止以后再分叉。

**补进来的**（都是 1.1.0 前两次发版时漏掉的）：

- **登录 / 注册页九种语言**：`<html lang>`、`dir="rtl"`（阿拉伯语）、标签文案全部走翻译，
  以前是写死的中文。
- **企业站可以设「频道首页」**：`corp.channel_home=1` 时站根 `/` 是企业站首页，`/company/`
  变成内容列表。两级入口互换，老站默认关着，行为不变。
- **博客集 `/latest`**：跨站文章流带分页（原来只有首页最近 30 篇），右侧加站列表与导航。
- **七类专题页 + 三张收费页的路由**：`/pricing`、`/upgrade`、`/order/...` 与
  `chaqi / chachang / chadian / chaguan / chalou / chahuosuo / charen`。
  只在 `CH_LANDING=1` 时启用，默认关 —— 不需要收费站的部署不受影响。
- **`corp.*` 配置按租户隔离**：企业站 68 个配置项（品牌名、电话、地址、SEO……）
  以前全租户共用一个品牌名，现在按 `corp.tel@<站点 id>` 分开，1 号站不加后缀。
- **首页 `hreflang`**：站根与 `/page/N/` 输出九语 alternate 与 `x-default`。
- **标签分级页、分享插件、目录插件**的文案接入翻译（以前硬编码中文）。
- **导航**的「全部 / 在其它频道搜索」接入九语（源在 `shared/chrome.js`，四个频道的
  `lib/chrome.js` 重新生成）。
- `blogsrv/migrate/` 两个迁移脚本：博客内容从旧站搬入、十个人设的博主身份落库。

**加了什么约束**：

- `pack/check-drift.js` + `npm run drift -- --prod <生产目录>`：把线上目录与仓库逐文件比对
  （两边都去注释、丢空行），不一致就逐条列出来、退出码 1。
- README 新增「发布纪律：仓库与生产必须一致」，写清了判定口径与豁免清单。
- 发版流程多一步：**先跑 drift，绿了才打包**。

**升级**：无数据结构变化，覆盖文件即可（`data/` 与 `.env` 不动）。
默认行为与 1.1.0 第二次发版相同 —— 新增的收费页与频道首页都要显式开开关。

---

## 1.1.0 再发一次：博客版式不再全站一个样（2026-12-13）

v1.1.0 的九个资产**第二次重新生成**，只为一件事：修「所有博客长得一模一样」。

**问题**：后台「外观 → 版式」那张卡片上写着"只影响这个博客，不会推给其它站"，
但读取那一侧只认全站那一份配置，写入也写在全站那一份上。结果是 ——
**一个博主换版式，所有站跟着一起换**；反过来看，所有博客永远是同一个版式。
开了多个子站（`xxx.你的域名`）的部署上，这一点最扎眼。

**修好了什么**：

- 每个子站有自己的版式配置。1 号站仍用原来的键名，老部署零改动、不用迁移。
- 博客所有者现在能进「外观」页，但只看到**六套博客版式**（企业站、专题站那几套不给他碰 ——
  那些要产品/案例这类栏目数据，套到个人博客上是空壳）。改完只影响自己这一个站。
- 色系与侧栏条数仍然属于站级设置。博主在页面上看到的是"这两项请找站长"，
  而不是一个点了就报错的按钮。
- 新开的博客自动分一套版式（按子域名取，同一个名字永远是同一套，重启也不变）。

**装的人需要知道**：

- sha256 又变了，仍以 Release 上的 `manifest.json` 为准。
- 只跑一个博客的站，这次可以不升 —— 单博客用不上这个修复。
- 多博客的站升级后，想给已有子站补上各自的版式，在各自的「外观」页选一次即可。

---

## 1.1.0 资产重发（2026-12-12）

发布地址从 `ye-cha/laolv-cms` 迁到 `laolvs/laolvcms`，v1.1.0 的九个资产**重新生成**。

**装的人需要知道的三件事**：

- **sha256 全变了**，以 Release 上的 `manifest.json` 为准。旧清单（`d3f9291d` 那一版）已作废。
  已下载过旧包的人请重新下载 —— 旧包的 `channels/catalog.json` 里写的是旧地址，装频道会 404。
- **包变干净了**：上一版打包直接把本地工作目录压进去，混进了 33 个调试残留
  （27 张 `preview-*.png`、3 张 `_sb-*.png`、`_p_ck.txt` 这类 cookie 文件）。
  所以 **stat 包从 17MB 降到 7.2MB**，channel-stat 从 9.4MB 降到 0.4MB —— 少的全是截图，
  代码一个文件没少（旧 642 项 → 新 609 项，差的 33 项全在上述清单里）。
- `CHANNELS_BASE` 与 `catalog.json` 里的四个频道包地址已指向新仓库。装过旧包的站，
  把 `.env` 里的 `CHANNELS_BASE` 改成 `https://github.com/laolvs/laolvcms/releases/download/v1.1.0/`
  即可，不必重装。

**有意不动**：`opensource/package.json` 的 `name`（不是地址）、
本文件下面对 1.0.1 那条历史记录里的 `laolv-cms-1.0.1.tgz`（改了就篡改历史）。

---

## 1.1.0 — 2026-12-11

**这一版拆成四个能各自安装的项目，并且装完一个就能在后台装另外三个。**

### 四个独立发行包

- 不再是「一个包 + `--profile` 选壳」：发布 **laolv-blog / laolv-forum / laolv-stat /
  laolv-corp** 四个包，每个包自带 `compose.yml`，只声明自己需要的服务，`docker compose up -d`
  一条命令起完，不用记 profile。
- 每个包只带本频道源码（加内核），论坛包不含统计代码，统计包不含论坛代码。
- 各包有各自的 `.env.example`、README、Caddyfile、端口表。

### 上公网不再是半截

- 每个包多一个 `compose.proxy.yml`：叠加它才有 Caddy（80/443、自动申请并续期证书），
  `./laolvctl proxy on` 一条命令起好。之前 README 让人 `--profile proxy up`，
  但包里根本没有 proxy 服务 —— 这条命令是空的，现在补上了。
- `proxy on` 会先检查 `.env` 里的域名是不是还停在 `example.com` 占位，是就拒绝启动；
  起完再查 Caddy 有没有在重启循环，没稳住就把最近日志打出来。

### 后台一键在线安装其他频道

- 模块管理页新增「在线安装频道」：列出未安装的频道，点「安装」即
  下载官方频道包 → 校验 sha256 → 解到 `channels/<key>/` → 起容器 → 启用菜单，全程有日志。
- 安装器是独立容器，**默认不启动**；要开就在宿主机执行 `./laolvctl web-install on`
  （挂 docker socket，只在内网，无公网端口），用完 `off` 一并撤掉。
- 命令行等价物：`laolvctl channel add|remove|list`。
- 频道包可离线：`CHANNELS_BASE` 指向本地目录即可，不联外网也能装。

### 工具拆分

- 真闸门（`check-*`、`*-test.js`）留在源码仓库；一次性迁移、调试、截图、种子脚本
  （135 个）从发行包移出，核包里不再出现几十个看不懂的脚本。
- 运维能力收进「运维工具箱」插件（后台仪表盘卡片）：库大小、最近备份、磁盘余量、
  维护入口。默认关，勾上才出现。

### 其它

- `laolvctl` 在没有 node 的机器上也能跑（自动用镜像里的 node）。
- 去掉了源码与页面模板里的内部注释、默认语言包里的旧站名。
- 统计语言包补齐最后两条英文缺译，`t()` 覆盖率 100%。

---

## 1.0.1 — 2026-12-11

**这一版修的是「装完之后看起来不像自己的站」。** 1.0.0 能装能登录，但四款单独装起来
各有几处把 laolv.org 的东西带到了你的站上。功能没变，只改观感与身份归属。

### 装完是你的站，不是我的站

- **顶栏不再出现 laolv.org 的七个频道。** 1.0.0 里那排「博客 / 源码 / 论坛 / 博客集 /
  WordPress / Typecho / 统计」指向的是 laolv.org 体系，你装自己的博客，页头却链到别人家。
  现在开源版默认关掉（`SITE_CHANNELS=off`）；想自己配就在 `.env` 里写 key，
  比如 `SITE_CHANNELS=blog,bbs`，顺序仍按内置顺序（它只是筛子，不是排序器）。
- **只装企业站时，首页是官网，不再是博客空壳。** 1.0.0 装完 corp 打开首页，
  看到的是「首页 / 文章分类 / 标签 / 还没有内容」——企业站的路由其实都在，
  只是首页被博客版式接管了。现在：装了 corp 且没装 blog，本站身份就是企业站。
  博客+企业站都装（向导里的「两个都要」）时，首页归谁仍由你在后台定的版式决定。
- **统计首页的 canonical / og:url 不再指向别人。** 1.0.0 里这两个标签写死成
  `https://stat.laolv.org/`，等于告诉搜索引擎「这页的正版在别人的域名上」。
  现在跟着 `PUBLIC_ORIGIN` 走。
- **论坛站名与页脚不再是「老吕论坛」。** 页头默认站名改为中性的「论坛」
  （`BBS_SITE_NAME` 可改）；页脚的「关于 / 隐私政策 / 服务条款」从外链
  `laolv.org/about.html` 改成站内三页，占位文件随包发布在
  `bbssrv/data/pages/`，改文件即生效。统计站名同理（`STAT_SITE_NAME`）。

### 新增一道验收闸门

`opensource/tools/check-g1c-pages.sh` —— 四个壳**分别单独装**，然后判三件事：

| 判据 | 为什么单列 |
|---|---|
| `/` 200 且命中该壳的特征词 | G1 只判 `/login`。页面渲染出来了，不代表是对的那一页 |
| 页面里不出现 laolv.org 系域名 | 品牌泄漏靠肉眼review 必漏，只能靠判据 |
| `/admin` 未登录 302 / 200 | 「菜单里没有、手打地址能进」是另一种错 |

实测 **4/4 PASS**（论坛前台没有 `/admin`，后台在另一个服务上，404 是设计）。

### 升级

从 1.0.0 升上来**不需要迁移数据结构**，只换了模板与默认值：

```bash
tar -xzf laolv-cms-1.0.1.tgz
# 覆盖代码目录，保留你的 data/ 与 .env
docker compose --profile core --profile blog up -d --force-recreate
```

已经在 `.env` 里配过 `SITE_CHANNELS` 的站不受影响（不配才用新默认 `off`）。
**laolv.org 自己那几个生产站不在这条影响面里** —— 它们不走这份 compose，
不传这个变量就是原来七个频道的行为。

---

## 1.0.0 — 2026-12-11

首个开源版本。

### 发版当天修掉的四处问题

端到端验收获客（从 Release 公开链接下载 → 解压 → init → 起容器）抓出来的，
不在真实下载安装这条路上跑一遍是看不见的：

- **发行包里缺 `stat2/data` 这类空目录，`up` 直接失败**。每个壳都把程序目录只读挂到
  `/app`，再把数据目录嵌套挂到 `/app/data`；嵌套挂载要求目标已存在，而 `/app` 是只读的，
  新建不了，于是报 `make mountpoint "/app/data": read-only file system`。
  git 不存空目录，`stat2/.gitignore` 里又写着 `data/`（连目录一起排掉），
  所以打包时这几个占位目录丢了。现在改成 `data/*` + `!data/.gitkeep`，注释里写清了原因。
- **`./laolvctl init` 现在会先说要 Node 22+**。之前 README 只写这一句命令，
  没装 Node 的人执行会得到 `env: 'node': No such file or directory`，卡在第一步。
  两份 README 都补上了前提，并给了一条等价的 Docker 命令（把仓库根挂进容器跑）。
- **`laolvctl init` 在容器里必须显式给 `LAOLV_SRC`**。容器里算出来的仓库根是容器内路径
  （如 `/w`），写进 `.env` 后宿主机上不存在。现在在容器里检测到这种情况直接停下并给出改法；
  宿主机上则会对账 `blogsrv/ bbssrv/ stat2/ accountd/` 四个目录，缺一个就不写。
- **`tools/check-g1-compose.sh` 之前是假红**：它 curl 的是 9082/9084/9085/9086，
  但 `up` 时没把端口变量传进去，容器照样绑 `.env` 里的 8082 —— 判据和实际情况对不上，
  四个壳全 000，看着像"全都起不来"，实际全都起来了。现在按
  `docker compose port <服务> <容器内端口>` 读**实际发布的端口**再探，与
  `check-g1b-login.sh` 同一套做法。另外论坛本体的 `/login` 是 302 跳到博客壳的登录页
  （一个账号登四个站的设计），现在 302 只要跳到 laolv 自己的域名就算活着，
  跳到别处照样判红。修完在发行包上跑：**7/7 PASS**。

### 一个内核 + 四个壳

不再是四个各自独立的程序（那样加起来 11 万行、415 个文件，同一件事写四遍），
改成**一个内容内核 + 四份模块清单**：

| 壳 | 模块 | 默认端口 | 装什么 |
|---|---|---|---|
| laolvblog | `blog` | 3300 | 文章、页面、评论、媒体库、6 款版式 |
| laolvforum | `bbs` | 3400 | 板块、发帖、私信、举报、禁言、信任等级 |
| laolvstat | `stat` | 3100 | 29 张报表、受访域名、来源、访客画像 |
| laolvcom | `corp` | 3300 | 产品/茶品、案例、专页、留言、5 套官网主题 |

**一个壳 = 一份 `site.config.js` 的 `modules` 数组。** 装的模块不同，后台菜单、
路由、个人中心页签三处同时跟着变 —— 不装就没有那个菜单，也不响应那个地址。
不需要注释掉代码，也不是打包四份产物。

### 内核提供什么

账号与权限、后台框架、媒体库、分类标签、模块开关、主题引擎、审计日志、备份、
数据导出、安装向导。四款共用一份，修一个 bug 四款一起好。

### 部署

- `docker compose up -d` 一条命令，四款可以只装一款，也可以全装。
- **`./laolvctl init` 一条命令准备好 `./env`**：三个密钥自动生成（24 字节 hex）、
  `LAOLV_SRC` 自动指向仓库根、权限 600、不打印密钥。
  没有这条命令的话，`cp .env.example .env` 之后第一条 `up` 必然报
  `CHANNEL_ADMIN_KEY is missing a value` —— 因为三个密钥故意没有默认值
  （防止有人拿默认密钥上线）。让用户第一步就撞墙不符合"2 分钟能跑起来"。
- 镜像只做一件事：把 `/app`、`/app/data` 挂载点先烤进去。因为所有服务都带
  `read_only: true`（与线上生产同一套安全基线），rootfs 只读时容器无法新建挂载点。
  这是 2026-12-11 四壳闸门抓出来的问题，不是猜的。
- 不装任何 npm 依赖：四个程序只用 node 内置模块（`node:sqlite` / `http` 等），
  所以没有 `npm ci`，构建也不需要联网。

### 单机模式（不要账号中心）

每个模块都支持两种形态，换一个环境变量即可，代码不改：

```
形态 A：模块 --HTTP--> accountd     ACCOUNTD=http://accountd:3200
形态 B：模块 --直读--> 本站 users    AUTH_LOCAL=1  CONTENT_DB=/app/data/content.db
```

### 安全

- 全部服务 `read_only` + `cap_drop: ALL` + `no-new-privileges` + 内存上限。
- 登录有限流：按「IP+账号」「账号」「IP」三个维度分别计数，且**闸门在校验密码之前**——
  被锁后不会再去算一次密码哈希（实测被锁后 5ms，正常路径 142ms）。
- Cookie 带 `HttpOnly; SameSite=Lax; Secure`。
- 安全响应头齐全：HSTS、CSP `frame-ancestors/object-src`、`X-Frame-Options`、
  `X-Content-Type-Options`、`Referrer-Policy`、`Permissions-Policy`。
- 页面输出统一过一道注释清洗（HTML / 内联 CSS / 内联 JS 三类），
  但 `<pre>`/`<code>`/`<textarea>` 里的内容原样保留。

### 验收

本版本发布前跑过两道机器闸门，都在真实容器里跑，不是"看代码觉得对"：

- **G1 四壳闸门 7/7**：四个壳各自 `docker compose up`，`/login` 全部在
  **1–3 秒**内返回 200（门槛 60 秒），跑完不留容器与网络。
- **G1b 登录链路 6/6**：建首个账号（自动超管）→ 表单 POST 拿到 302 +
  `Set-Cookie: lvsess` → 带会话 `/api/me` 认得出人 → 进 `/admin` 不被弹回 →
  错密码被拒。

### 已知限制

- 交易系统（订单 / 支付 / 优惠券 / 退款）的表、代码、后台与闸门都在
  （`blogsrv/lib/pay/` 五个渠道，`check-p11-shop.js` 14 项），
  但**没有真实商户跑过收款**。要卖东西得自己填商户号，并先自测一笔小额。
- 论坛的审核体系（举报闭环 / 信任等级 / 软删恢复）尚不完整。

---

## 关于升级

升级脚本会自动备份 → 迁移 → 自检 → 失败自动回滚。升级前请先看本文件对应的
版本说明，主版本变化意味着数据结构有迁移，回滚要用升级时自动生成的那份备份。
