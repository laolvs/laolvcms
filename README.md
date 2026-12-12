# laolv CMS

四款可以各自单独跑、也可以一起跑的个人建站程序。**一个内核 + 四个壳。**

| 壳 | 干什么 | 模块 | 端口 |
|---|---|---|---|
| **laolvblog** | 博客。文章、页面、评论、媒体库、6 款版式 | `blog` | 3300 |
| **laolvforum** | 论坛。板块、发帖、私信、举报、禁言、信任等级 | `bbs` | 3400 |
| **laolvstat** | 网站统计。29 张报表、受访域名、来源、访客画像 | `stat` | 3100 |
| **laolvcom** | 企业站。产品、案例、专页、留言、5 套官网主题 | `corp` | 3300 |

许可 **MIT** —— 用、改、再发布、商用都可以，不要求署名付费。见 [`LICENSE`](LICENSE)。

---

## 为什么是「一个内核 + 四个壳」

一开始这是四个各自独立的程序，加起来 11 万行、415 个文件。真正的问题不是代码多，
而是**同一件事被写了四遍**：登录、媒体库、分类标签、后台框架、模块开关。
改一处忘三处，四个站的行为慢慢分叉。

现在内核只有一份（`blogsrv/` 里的内容内核 + 后台 + `accountd/` 账号），
四款各自只是一份 `opensource/shells/*/site.config.js` 里的 `modules` 数组。

**装的模块不同，后台菜单、路由、个人中心三处同时跟着变。** 不装就没有那个菜单，
也不响应那个地址。不需要注释掉代码，也不是打包四份产物。

---

## 两分钟跑起来

```bash
cd opensource
./laolvctl init                                        # 生成 .env，密钥自动随机，LAOLV_SRC 自动指向仓库根
docker compose --profile core --profile blog up -d     # 只做博客
# docker compose --profile core --profile blog --profile forum --profile stat --profile corp up -d   # 四款全要
```

需要 Docker 和 **Node 22+**（`laolvctl` 是 Node 脚本）。没装 Node 的话，
`opensource/README.md` 里有一条等价的 Docker 命令，效果一样。

第一次访问走安装向导 `/install`，建的第一个账号自动是超管。
账号真源在 `accountd`，四个壳共用一份 `users` 表 —— 这就是「一个账号登四个站」。

**完整文档在 [`opensource/README.md`](opensource/README.md)**：目录结构、Caddy 按域名分流、
两种登录模式（账号中心 / 单机直读本站库）、备份与恢复、以及几条刻意的取舍。
英文文档：[`opensource/README.en.md`](opensource/README.en.md)，另有离线文档站 `opensource/docs-en/`。

更新记录见 [`CHANGELOG.md`](opensource/CHANGELOG.md)。

---

## 四款产品各自的入口

根下这四个目录是**每款产品的入口**：点进去有这一款的模块组合、安装方式（单包 / 源码 / 装到已有站上）、
独有能力、以及踩过的坑。代码不在这些目录里 —— 四款共用一份内核，各自的差别只有一个 `modules` 数组。

| 目录 | 产品 | 代码本体 | 单包 |
|---|---|---|---|
| [`blog/`](blog/) | laolvblog · 博客 | [`blogsrv/`](blogsrv) + [`shared/`](shared) | `laolv-blog-1.1.0.tgz` |
| [`forum/`](forum/) | laolvforum · 论坛 | [`bbssrv/`](bbssrv)（后台壳复用 `blogsrv/`） | `laolv-forum-1.1.0.tgz` |
| [`stat/`](stat/) | laolvstat · 统计 | [`stat2/`](stat2)（后台壳复用 `blogsrv/`） | `laolv-stat-1.1.0.tgz` |
| [`corp/`](corp/) | laolvcom · 企业站 | [`blogsrv/`](blogsrv)（与博客同一内核，模块不同） | `laolv-corp-1.1.0.tgz` |

**为什么不在每个目录里放一份完整源码**：那样四份 `blogsrv` 会立刻分叉 —— 登录、媒体库、
分类标签、后台框架各改一遍，改一处忘三处，正是这个项目一开始要解决的问题。

---

## 目录

```
opensource/        compose、Caddyfile、.env.example、四个壳的 site.config.js、文档、闸门
blogsrv/           内容内核 + 后台 + 主题引擎（laolvblog 与 laolvcom 共用）
bbssrv/            论坛（laolvforum）
stat2/             统计（laolvstat）
accountd/          账号中心（四壳共用）
shared/            模块表与前端产物的**真源**（改完跑 shared/gen-*.js 生成到各程序）
```

`shared/` 里的东西是生成源：各程序的 `lib/modules.js`、`lib/shell.js`、`lib/icons.js`
都是它生成的产物（文件头写着 AUTO-GENERATED）。**要改模块表或页头页脚，改 `shared/` 再跑生成器**，
不要直接改产物——下次生成会被覆盖。

---

## 文档

| 想看什么 | 在哪 |
|---|---|
| 装起来：完整步骤、Caddy 按域名分流、两种登录模式、备份与恢复 | [`opensource/README.md`](opensource/README.md) · [`README.en.md`](opensource/README.en.md) |
| 英文离线文档站（6 页，可离线打开） | [`opensource/docs-en/index.html`](opensource/docs-en/index.html) |
| 这一版改了什么、怎么升 | [`opensource/CHANGELOG.md`](opensource/CHANGELOG.md) |
| 博客后台：每个菜单管什么 | [`blogsrv/docs/admin.md`](blogsrv/docs/admin.md) |
| 博客搜索的实现与限制 | [`blogsrv/docs/search.md`](blogsrv/docs/search.md) |
| 写主题必读：模板变量、版式、颜色 | [`blogsrv/docs/theme-spec.md`](blogsrv/docs/theme-spec.md) |
| 页面规范：head 必备字段、顶栏页脚、字体间距 | [`opensource/PAGE-SPEC.md`](opensource/PAGE-SPEC.md) |
| 论坛：前台进程、25 个环境变量、页脚三页 | [`bbssrv/README.md`](bbssrv/README.md) |
| 统计：报表口径与 AI 来路判定 | [`stat2/README.md`](stat2/README.md) · [`来源判定与AI可见度`](stat2/docs/来源判定与AI可见度.md) · [`伪装流量判定`](stat2/docs/伪装流量判定.md) · [`i18n`](stat2/docs/i18n.md) |
| 账号中心（四壳共用的唯一 users 表） | [`accountd/README.md`](accountd/README.md) |
| 共用内核与生成器：改 `shared/` 后要跑什么 | [`shared/README.md`](shared/README.md) |

写文档的规矩：**能指到代码位置的话才写**。数字要标来源（闸门项数、菜单项数、实测耗时），
"应该可以"不算结论；已知限制照实写，不为了好看删掉。

---

## 验收方式

不靠"看代码觉得对"。发布前跑的是真容器里的闸门：

| 闸门 | 脚本 | 结果 |
|---|---|---|
| 四壳各自起得来 | `opensource/tools/check-g1-compose.sh` | **7/7**，四个壳的 `/login` 全部 1–3 秒内 200（门槛 60 秒） |
| 登录链路真的通 | `opensource/tools/check-g1b-login.sh` | **6/6**，建号→POST→cookie→`/api/me`→`/admin`→错密码被拒 |
| 页面规范（head 字段齐全） | `opensource/tools/check-g1d-page-spec.py` | **4/4**，四壳首页的 charset/viewport/title/description/og:title/og:description/og:url/canonical 全齐，canonical host 为本机 |
| 单壳是**自己的站** | `opensource/tools/check-g1c-pages.sh` | **4/4**，四壳各自单独装：首页命中该壳特征词、页面 0 处 laolv.org 系域名、`/admin` 未登录 302 |
| 文档无死链 | `opensource/tools/check-doc-links.py` | md + 文档站相对链接全部指向真实文件 |
| 英文文档完整 | `opensource/tools/check-docs-i18n.js` | 见脚本输出 |
| 备份能恢复 | `opensource/tools/check-p1-8-backup.js` | 见脚本输出 |

---

## 已知限制

- **交易系统已实现，但要你自己填商户配置。** 订单、库存预留、优惠券、退款、对账导出都在
  （`blogsrv/lib/pay/`），五个渠道各一个文件，加第六个不用改内核；**没填商户号时结账页
  不出现该渠道**（不是点了报错）。闸门 `check-p11-shop.js` 14 项，只把微信服务器换掉、
  真 RSA 密钥真验签。**但没有真实商户跑过**，所以不宣传"开箱即用的电商"。
- 论坛审核体系（举报闭环 / 信任等级 / 软删恢复）尚不完整，所以默认不开放注册
  （`reports` / `messages` / `notifications` 三张表没跑过真实流量）。
- 客户端自动更新、手机原生 App 不在本期范围。响应式 + 小程序够用。
