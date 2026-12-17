# laolvstat · 网站统计

一套**自托管**的网站统计：PV/UV、来路与 AI 来路归因、事件、漏斗、留存、实时看板。
数据落在自己的 `stats.db` 里，不经过任何第三方统计服务。

| | |
|---|---|
| **模块** | `core` + `content` + `stat` |
| **安装包** | `laolv-stat-1.2.0.tgz` |
| **宿主端口** | 报表 `8085`（`STAT_PORT`）· 管理 `8087`（`STAT_ADMIN_PORT`） |
| **容器内端口** | 采集与报表 `3100`（`statsrv`）· 后台壳 `3300`（`app-stat`） |
| **数据** | `data/stat/stats.db`（`sites` `events` 等表） |
| **代码** | [`stat2/`](../stat2)（统计本体）· [`blogsrv/`](../blogsrv)（后台壳）· [`accountd/`](../accountd) |
| **配置** | [`opensource/shells/stat/site.config.js`](../opensource/shells/stat/site.config.js) |

## 只装这一款

```bash
tar xzf laolv-stat-1.2.0.tgz && cd laolv-stat-1.2.0
./laolvctl init
docker compose up -d
```

或从源码：`cd ../opensource && docker compose --profile core --profile stat up -d`

## 它有什么

- **29 张报表**：概览、实时、页面、来源、地域、设备、浏览器、留存、漏斗、事件……
- **受访域名**：一个实例可以接多个站，按域名分开看
- **AI 来路归因**：把从 AI 助手带过来的流量单独标出来，不和搜索引擎混一起
- **事件与漏斗**：自定义事件、转化路径、流失步骤
- **实时看板**：最近 5 分钟的在线人数与动作流
- **轻量采集脚本**：一段 `<script>` 贴进任意站，不依赖 cookie 做跨站画像

## 挂到已有站点上

1. 后台建一个站点，拿到站点 ID 与采集地址
2. 把采集脚本贴进目标站的 `<head>`
3. 数据十几秒内出现在实时看板

采集端只认 `PUBLIC_ORIGIN` 与 `STAT_SALT`，**`STAT_SALT` 为空时统计会拒绝写入** ——
所以 `./laolvctl init` 一定要跑过，它会自动生成这个盐。

## 代码在哪

统计本体在 [`stat2/`](../stat2)，是独立服务；后台壳复用 [`blogsrv/`](../blogsrv)。

## 常见坑

- **报表全 0**：九成是 `STAT_SALT` 空的，或采集脚本贴在了 `<body>` 之后
- **实时看板不动**：采集端口只监听 `127.0.0.1`，公网要配 `STAT_HOST` + 反代
- **域名识别错**：反向代理要传 `X-Forwarded-Host`，否则记到的是反代机器
- **8085 和 8087 分不清**：8085 是看报表的，8087 是改配置的
