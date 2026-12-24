# 来源判定与 AI 可见度（2026-12-03 实测）

> 本文的域名与站点 ID 已替换为示例（`example.com` / `example.net` / `example.org`），
> 结论与判据不变。

> 起因：老吕「查 example.net 和 example.org 的统计日志，把 AI、搜索浏览真正搞清楚」
> 结论先说：**统计代码没坏，是流量本身看不见 + 被机器人淹没。**

## 一、AI 数据为什么少（三条原因，都有实测证据）

| 原因 | 证据 | 能不能修 |
|---|---|---|
| **AI 出链默认 noreferrer** | ChatGPT/Claude/Perplexity 的链接带 rel="noreferrer"，浏览器不发 Referer → document.referrer 为空 → 只能落 direct | 不能。Web 协议层，谁都拿不到 |
| **robots.txt 主动挡了训练爬虫** | 两站都 `Disallow: /` 给 GPTBot / ClaudeBot / anthropic-ai / Bytespider / CCBot / Google-Extended / Applebot-Extended / Amazonbot / Diffbot / omgili / cohere-ai | 能。但要作者决定（内容策略） |
| **搜索类 AI 没挡，量本来就小** | OAI-SearchBot 7 条、PerplexityBot 18 条（11 月） | 不用改，已经在抓 |

**能识别的那部分做得很好**：实测 55 个真实写法（域名 + utm 变体），AI 域名全部正确命中，没有误伤搜索/社媒。

## 二、真正的口径问题：PV 被蜘蛛淹没（这是「看不清楚」的主因）

近 7 天线上实测：

| 站 | 总 PV | bot_search | 占比 | 真人会话 |
|---|---|---|---|---|
| example.org | 296,509 | 293,262 | **98.9%** | 2,258（13 天） |
| example.net | 27,692 | 16,301 | **58.9%** | 16,481（13 天） |

### 其中最大的一股是伪造的神马蜘蛛

```
UA:  YisouSpider          纯字符串，没有 Mozilla 前缀（真蜘蛛不会这样）
量:  51puer 294,023 次 / 7 天（约 4.2 万次/天）
IP:  4,273 个，集中在中国移动段 124.239.12 / 106.8.136-139 / 116.132.252
```

真神马蜘蛛从阿里云出口、UA 带完整 Mozilla 头、抓取频率受站长平台配额约束。
「纯 UA + 移动家宽段 + 每天 4 万次」= 伪造。

后果：后台「蜘蛛统计」里神马抓了 29 万次是假的；总 PV 30 万、真人只有 2258 个会话。

## 三、工具：tools/ai-audit.js

```
node tools/ai-audit.js                     # 全站，默认 30 天
node tools/ai-audit.js example.net --days 7
node tools/ai-audit.js --db /app/data/stats.db
```

输出：分类构成、明确 AI（有证据的）、direct 深页上限、搜索明细、蜘蛛占比告警、direct 深页 TOP5。
**它不把 direct 算成 AI** —— 只有 utm / referrer / UA 有证据的才进「明确 AI」。

### 写这个工具时踩的两个坑（都已修）

1. **rows.push(...bigArray) 撑爆调用栈**：单站 7 天 30 万行，展开参数抛 RangeError，
   又被外层 try 静默吞掉 → 工具打印「该时间窗内没有数据」，而库里明明有 30 万条。
   **异常被吞 + 数据量大 = 静默错误**。改成 SQL 聚合。
2. **统计口径不统一**：总 PV 只算 event='pv'，direct 却算了所有事件，
   于是输出「direct 104.8%」。**同一个报告里两套口径，看的人当场就不信了。** 统一成一个 PV 常量。

## 四、顺带修掉的 P0（日期切换又回到昨天）

/panel 用 auth.roleOf()（只查 members 表），而 /admin 用 roleOfWithAdmin()（超管视同 owner）。
超管没有 membership 行 → /panel 403 → 前端 location.reload() → 整页回到初始 URL 的状态。
用户看到的就是「点了今天还是回到昨天」。

三处（/api/sites/**、/panel、SSR 渲染）统一成 roleOfWithAdmin。
另外前端 rangeSeg 点击后没同步地址栏 → 刷新必回昨天，已加 syncUrl()。

★ **测试把 bug 固化成了标准答案**：security.test.js 里用「A（超管）看 B 的站应 403」做横向越权断言，
而超管本来就该能看所有站 —— 那个 403 正是 bug。已改为用「普通且无授权」的用户 C 测越权，
并新增一条「超管必须能看任意站」防回归。

---

## 五、2026-12-18 增补：把没分出去的 AI / 机器拉取彻底分出去

老吕：「查统计系统日志，把 AI 拉取彻底分出去，以 51puer.com 为例，肯定还有很多是 AI
的记录没有分出去。」查完后确认两类漏判，并已全站回填。

### 5.1 UA 名单侧（大小写 + 缺条目）

| 漏判 | 量（11+12 月） | 原因 | 修正 |
|---|---|---|---|
| `meta-externalagent/1.1`（小写，带 Mozilla 前缀） | **768 PV** | `includes()` 大小写敏感，名单写的是 `Meta-ExternalAgent` | classify 改大小写不敏感 → `bot_ai/Meta-ExternalAgent` |
| `Meta-webindexer` | 少量 | 名单缺关键字 | 并入 Meta-ExternalAgent |
| `HeadlessChrome/156` 等 | **30,219 PV** | 旧数据入库时还没这条规则（11 月） | reagg 按 UA 重新分类 → `bot/HeadlessChrome` |
| `Lightpanda/1.0`、`CorepinCrawl/1.0`、`ShapBot/0.1.0` | 各几条 | 短 UA 被判 `bot_fake` | 新增 aiBots 条目并加 `noFake:true`（自报家门不算伪造） |
| `Dataprovider`、`Storebot-Google`、`SoftThinkSiteIndex`、`PagePeeker`、`HanaleiBot` 等 9 种 | 各几条 | 名单缺 | 补进 otherBots |
| `HubSpot Crawler`（大写 Crawler） | 1 | 大小写敏感 | 大小写不敏感后命中 generic-bot |

**例外（不能误伤）**：
- `Electron/` 桌面客户端（WorkBuddy / Qoder / MiCo / `@deepseek-ai/dsh-desktop`）不是爬虫 ——
  大小写不敏感后 `DeepSeek` 会撞上 `deepseek-ai` 桌面壳，已跳过名单匹配；
- **AI App 内置 WebView 是真人**：豆包 UA 含 `AppName/doubao`，大小写不敏感后会撞 `Doubao`
  → 归成 `bot_ai/Doubao-Bot` 是错的；已识别为 `ai/doubao`（真人在 AI App 里打开网页 = AI 引荐）。

### 5.2 不自报家门的渲染抓取（匿名 Chrome 簇）

`51puer.com` 12 月 `direct` 19,357 PV 里 16,018 是「普通 Chrome UA」，但一页一身份
（uv/pv 0.98–1.00）、零点击、精确 UA 月量上千 —— 不是人。已在 `lib/mask.js` 增加第二类判据
（`fresh-identity` / `burst`），走 `bot_masked` 通道；详见《伪装流量判定》第 8 节。

### 5.3 回填结果（全站 19 站，11+12 月）

- 明细改 `bot_masked` **59,496** 条；删假会话 **59,255** 个（行级备份 `data/rollback/mask-2026-12-18T04-00-55-994Z.json`）
- 51puer 12 月 direct 19,357 → **2,801 PV**；伪装流量 **16,741 PV**（3.0%）
- 51puer 12-16/12-17 sessions 3,095/2,929 → **145/167**（UV 139/156）
- reagg 全站重算后：人类 PV 约 3.07 万（11+12 月），机器 PV 109.6 万
- `ai-audit.js` 分类构成增加 `bot_masked` 并输出「伪装流量」行；蜘蛛面板 KPI 增加「伪装流量」

### 5.4 顺带修掉的运维坑

1. 每日清理从 12-04 起 OOM 静默挂掉 14 天（全表拉 JS）→ 改非机器行过滤 + 流式收集器；
   `reagg.js` 同步改流式；工具补 `busy_timeout=30000`。
2. `reagg.js` 保留已标 `bot_masked`（避免判据调整后把旧标记洗回 direct）。
3. 复测：`stat2/test/all.js` 19 个测试文件 / 192 条断言全过（新增 `mask-render.test.js` 9 组、
   `ai-sources.test.js` 加大小写/新名单/Electron/豆包 WebView 断言）。

### 5.5 2026-12-24 增补：以 atsvg.com 复核 AI / 搜索来路

- 明确 AI：Meta-ExternalAgent、ChatGPT、豆包 App 均能识别；Reflectionbot 补进 AI 训练爬虫。
- 搜索：Bing、百度、搜狗、360、Google、DuckDuckGo 主机识别正常；Bing 关键词被跳转/Referrer-Policy
  剥离，现有明细无法恢复，不猜关键词。
- `Sogou web spider/4.0` 是官方真蜘蛛，短 UA 不再判伪造；历史明细 4,509 条改为 `bot_search`。
- 今日 direct 从异常高位回落到正常量级；30 日 `bot_masked` 25,366 PV，明确 AI 3,151 PV、
  搜索 680 PV。完整判据与恢复边界见《伪装流量判定》8.7。
- 回归测试：19 个文件 / 197 条断言全过。
