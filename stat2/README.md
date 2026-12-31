# mini-stats v2

轻量网站统计系统。**与 51.la V6 的 10 个模块一一对齐**，另加 AI 来路精确归因。
零依赖（Node ≥ 22 内置 `node:sqlite`），单进程单文件部署。

---

## 一句话说明它解决了什么

接入方只要贴**一行代码，永远不用改**：

```html
<script async src="https://stats.example.com/s.js" data-site="YOUR_SITE_ID"></script>
```

以后加功能、改逻辑、修 bug、开热力图/录屏/事件埋点 —— **全在后台勾选，客户网站一个字都不用动**。

---

## 快速开始

```bash
node seed.js                 # 造演示数据（90 天，账号 laolv@local / password123）
PORT=3100 node server.js     # 启动
# 打开 http://127.0.0.1:3100/admin

# 可选：录一段真实屏幕回放（需要 playwright）
PORT=3400 STAT_URL=http://127.0.0.1:3100 SITE_ID=<站点ID> node demo-server.js
node tools/record-demo.js <站点ID>
```

无需 `npm install`。必须 Node ≥ 22.5（依赖内置 `node:sqlite`）。

| 环境变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | 3100 | 监听端口 |
| `HOST` | 127.0.0.1 | 监听地址 |
| `DB_FILE` | `./data/stats.db` | 数据库路径 |
| `SALT` | `ministats-dev` | IP 哈希盐（生产必须改） |
| `PUBLIC_ORIGIN` | 自动推断 | 下发给客户的统计代码域名 |
| `REG_OPEN` | 开 | 设 `0` 关注册（只接受邀请） |
| `IP2REGION_DB` | `./data/ip2region_v4.xdb` | IP 库路径（缺失则地理维度为空） |

---

## 架构：三层数据 + 两段脚本

```
采集  /s.js（永久冻结的 loader，368 字节）
        └─→ /a.js?s=<站点>（按站点配置服务端拼接，未开功能的代码不下发）
              └─→ POST /collect
                    │
写入  ┌───────────────┴─────────────────┐
      │ visits_YYYYMM  明细（90 天）      │  下钻用
      │ sessions       会话（365 天）      │  UV/新老/停留/跳出/深度的唯一来源
      │ agg_day/hour   聚合（永久）        │  趋势/来源/设备/地理的唯一来源
      └───────────────────────────────────┘
                    │
查询  趋势类读聚合（几十行）· 访客类读会话（与会话数同量级）· 明细类读月表
```

**为什么这么分**：UV 不能靠聚合累加，必须有"每会话一行"的表；而会话行数通常只有 PV 的 1/3–1/5，扫它比扫明细快一个量级。趋势/占比只需 PV 求和，直接读聚合。这样最重的查询永不触碰明细表。

---

## 功能：10 个模块（对齐 51.la V6）

| 模块 | 面板 |
|---|---|
| ① 概况 | KPI 7 项 + 趋势图 + 来路/关键词/页面 Top |
| ② 实时 | 在线人数、今日 PV/UV、最近 30 分钟每分钟柱图、在线访客明细（5 秒刷新） |
| ③ 访问明细 | 51.la 式列表 + 页面/来路/设备筛选 + 分页 + CSV 导出 |
| ④ 趋势分析 | 7 指标 + 单日按小时/多日按天 + 明细表 |
| ⑤ 来路分析 | 来路概览 / 来路汇总 / 搜索引擎 / 外部链接 / 关键词 / **AI 引荐** |
| ⑥ 内容分析 | 页面受访（含阅读深度、跳出率）/ 域名受访 / 入口页 / 点击热区 / 事件埋点 / 屏幕录制 |
| ⑦ 吸引力分析 | 新老访客 / 互动度（时长 9 档 + 页数 8 档，**只算已结束会话**） |
| ⑧ 访问者信息 | 系统环境（设备/系统/浏览器/分辨率/语言）/ 地理与运营商 |
| ⑨ 蜘蛛统计 | AI 爬虫 / 搜索引擎蜘蛛 / 其他，三分法 |
| ⑩ 配置 | 统计代码 / 采集功能开关 / 站点参数 |

**比 51.la 多做的**：AI 来路精确到具体产品（ChatGPT / Perplexity / Gemini / Claude / DeepSeek / 豆包 / 元宝 / Kimi / Grok…），且 **AI 引荐（真人流量）与 AI 爬虫（GPTBot 抓取）完全分列**。51.la 免费版明细只留 15 天，我们留 90 天。

---

## 采集功能开关（后台勾选，不需改客户代码）

| 功能 | 采集内容 | 默认 |
|---|---|---|
| 基础 | PV / 离开 + 停留秒 | 必开 |
| `depth` | 阅读深度（滚动最大百分比，随 leave 上报，不额外发请求） | 开 |
| `ev` | 事件埋点（`data-ms` 属性自动 + `window.__ms.stat('名称')` 手动） | 关 |
| `heat` | 点击坐标 + 页面尺寸（热力图） | 关 |
| `rec` | rrweb 屏幕录制（受采样率控制，每访客最多 2 段、每段 ≤30 秒） | 关 |

改动 ≤60 秒生效；紧急停采在服务端拦截（`sites.enabled=0`），**不依赖浏览器缓存是否过期**。

---

## 关键口径（数对不对就看这几条）

| 指标 | 口径 |
|---|---|
| PV | `event='pv'` 且非爬虫。爬虫单独计 `pv_bot` |
| UV | `COUNT(DISTINCT vid)`。vid 存 localStorage，清缓存即算新访客（无 cookie 方案的固有限制） |
| 会话 | 同 vid 相邻 PV 间隔 > 30 分钟即新会话，**服务端侧计算** |
| 新访客 | `vid` 首次出现落在区间内。UV 按**访客**归类（不是按会话），新+老 = 总 UV |
| 跳出率 | `pv=1` 的会话占比 |
| 平均时长 | 按会话算，**排除最近 5 分钟仍活跃的会话**（否则越算越短） |
| 互动度 | 只用已结束的会话（51.la 也是 T-1 口径） |
| 时区 | 落库一律 UTC 秒；日/时/月的划分按站点 `tz_offset`（默认 +480） |
| IP 数 | 日盐哈希跨天会变，**只在跨度 ≤1 天时给**，跨天报表不展示 |
| 筛选 | IP/访客/省份/指标条件都下推到 SQL。**有筛选时 PV 改从 sessions 算**（聚合表没访客维度） |
| 环比 | 按天整移（今天 00:00 ↔ 昨天 00:00），**上期带同一套筛选条件** |
| 滚动深度 | `scroll_max` 落在 `leave` 事件上，按 leave 计数（不是 pv） |
| 热区坐标 | `pageX/pageY` 按当时的 `pw/ph` **归一化成 0~1**，SVG 用 1000×1000 相对坐标系 —— 换分辨率、换底图都不会错位 |
| 热区底图 | 优先用访客当时的 DOM 快照（rrweb fullSnapshot），没有才用实时 iframe（已禁脚本与鼠标事件） |

---

## 测试

```bash
npm test        # 一条命令跑全部
```

7 个文件、70 条断言，覆盖：

| 文件 | 断言 | 重点 |
|---|---|---|
| `loader` | 9 | loader 内容冻结（SHA-256 锁定）、体积、6 种异常场景静默 |
| `core` | 7 | **跨月不漏**、**时区分天**、会话切分边界、新老访客、三方数据一致 |
| `agent` | 8 | 功能裁剪、语法合法、体积、无 cookie/无 DOM、try/catch 配对、注入安全 |
| `report` | 20 | 跨月求和、趋势与 KPI 一致、`?r=` 等价、环比对齐、**筛选真生效**、分页不重不漏、热区档位、录屏静态文件 |
| `http` | 12 | 归属校验、去重、停采零写入、改配置立即生效、权限隔离 |
| `admin` | 10 | 模块齐全、DOM id 唯一、标签配平、**首屏 SSR 有数字**、默认不落空站 |
| `coverage` | 4 | 与 51.la 抓取清单逐页核对列名（26 页） |

其中三条是踩过坑之后补的：

- **筛选必须真的改变数字**：无效省份要得 0。否则"条件传了但没下到 SQL"看不出来
- **环比的上期要带同一套条件**：今天各放一条云南/广东数据，云南上期不能出广东那条
- **滚动深度按 leave 计数**：按 `session_id` 分组会把全部 leave 并成一条（该字段为空）

> **测试不能在线上容器里跑**：`core/http/admin` 会固定占端口。用独立容器：
> `docker run --rm -v "$PWD":/app -w /app --network none node:22-bookworm-slim node test/all.js`

---

## 运维

```bash
# 部署（改完必须重启，node 不热载）
rsync -r ./ user@server:/path/to/stat2/ && docker restart <容器名>

# 备份（VACUUM INTO 一致性快照 + integrity_check + gzip，保留 14 天）
sh backup.sh

# 健康检查
curl -s http://127.0.0.1:3100/api/health
# {"ok":true,"db":"/app/data/stats.db","queue":0,"lastFlushAgo":0,"up":1234}
```

| 数据 | 保留 | 说明 |
|---|---|---|
| `visits_YYYYMM` 明细 | 90 天 | 按月整表 DROP |
| `sessions` 会话 | 365 天 | UV/新老的唯一来源，必须长于明细 |
| `agg_day` / `agg_hour` | 永久 | 没有了历史趋势就没了 |
| `recordings` 录屏 | 7 天 | 体积大，gzip 存 BLOB |

---

## 目录结构

```
server.js            路由与上报校验（唯一入口）
lib/
  time.js            时间/时区/月表枚举（跨月与时区的唯一真源）
  db.js              建表/月表/明细写入
  session.js         会话切分/新老判定
  agg.js             聚合增量写入
  ingest.js          入库管线（明细+会话+聚合三处一致）
  attr.js            归因判定链 + UA 解析
  report.js          查询层（KPI/趋势/维度指标/热区/访客画像）
  filter.js          筛选条件 → SQL（IP 要经明细反查 vid）
  widgets.js         通用 UI：筛选栏 / 指标表（含环比）/ 分页 / 指标页签
  geo.js             IP 地理 + 隐私脱敏
  auth.js            认证与角色
  agent.js           agent 生成器（按站点裁功能）
  loader.js          永久冻结的 loader（SHA-256 被测试锁定）
views/
  html.js            通用组件（表格/卡片/图表容器/空态）
  layout.js          页面骨架 + 菜单
  panels.js          29 个面板的服务端渲染
public/
  admin.css
  admin.js           只做取片段/画图/热区叠加/点击，不算数据
  rrweb.min.js       采集端录屏（agent 从本站加载）
  rrweb-player.*     回放播放器（点「回放」时按需加载）
demo-site/           8 个演示页面（录屏用，不是产品的一部分）
demo-server.js       演示站静态服务（注入站点 ID）
demo-live.js         把"当前在线"刷新到此刻
tools/
  record-demo.js     真浏览器真实录制 8 个页面
  gen-heat.js        造点击/滚动数据（3 种视口，顺带验证跨分辨率对齐）
  audit-visual.js    逐页视觉审计（像素覆盖率/溢出/重叠）
  page-inventory.js  抓真实渲染生成页面功能清单
  crawl-charts.js    抓目标站图表结构（对齐依据）
test/                7 个测试文件 + all.js
docs/                设计与重做文档
```

---

## 与其他统计的差异

| | 51.la 免费版 | mini-stats v2 |
|---|---|---|
| 明细保留 | 15 天 | **90 天** |
| AI 来路 | 归到"外部链接" | **精确到具体产品** |
| AI 引荐 vs 爬虫 | 不区分 | **完全分列** |
| 数据位置 | 别人服务器 | **自己的机器，可 SQL 直查** |
| 功能开关 | 改页面参数 | **后台勾选，客户代码不动** |
| 接入代码 | 版本升级可能要换 | **永久不变** |

---

## 下载统计插件（lib/downloads.js）

后台侧栏「下载统计」（`/admin?p=downloads&site=...`）统计安装包/压缩包下载：

- 按站点开通：白名单 `ENABLED_DOMAINS`（`lib/downloads.js`，当前只有 `liulanqi.com`）里的站点才启用。
  其它站点侧栏不显示「下载统计」，直接访问 `p=downloads` 会 302 回概况，`/panel?p=downloads` 返回 404，
  `POST /api/downloads/sync`、`POST /api/downloads/config` 返回 403；调度器也跳过。要新增站点把域名加进 `ENABLED_DOMAINS` 即可。

- 数据源：Cloudflare 边缘日志 GraphQL（`httpRequestsAdaptiveGroups`，按小时取回后归到站点本地时区的自然日），
  只统计 GET 请求里扩展名属于 `.exe/.zip/.apk/.dmg/...` 的路径，状态码分 200（完整下载）与 206（分段/断点续传请求）。
- 存储：`plugin_downloads_hourly`（按小时明细，永久保留）、`plugin_downloads_sync`（同步状态）、`plugin_downloads_config`（追踪目标与扩展名）。
  同一天重复同步是覆盖写入（删除该天再插入），不会重复累加。
- 调度：启动后自动回补最近 31 天（`backfill_ok` 记录，未成功会重试）；之后每 30 分钟刷新近 2 天，每日 04:32 重算近 3 天。
- 令牌：`DOWNLOADS_CF_TOKEN` 环境变量，或容器内 `/app/data/downloads-cf-token`（宿主机 `data/downloads-cf-token`，权限 600，属主 1000）。
- 手动操作：面板内「立即同步（近 2 天）」「回补最近 31 天」；接口 `POST /api/downloads/sync` 与 `POST /api/downloads/config`（仅站点所有者，表单或 JSON）。
