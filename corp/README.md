# laolvcom · 企业站

一个自己的官网：产品、案例、专页、留言表单、招聘、门店商城，**五套版式**，后台 26 项。
不用每月交建站平台费用，内容和数据都在自己库里。

| | |
|---|---|
| **模块** | `core` + `content` + `corp` |
| **安装包** | `laolv-corp-1.1.0.tgz` |
| **宿主端口** | `8086`（`CORP_PORT`） |
| **容器内端口** | `3300`（`app-corp`） |
| **数据** | `data/corp/content.db` |
| **代码** | [`blogsrv/`](../blogsrv)（与博客共用内核）· [`shared/`](../shared) · [`accountd/`](../accountd) |
| **配置** | [`opensource/shells/corp/site.config.js`](../opensource/shells/corp/site.config.js) |

## 只装这一款

```bash
tar xzf laolv-corp-1.1.0.tgz && cd laolv-corp-1.1.0
./laolvctl init
docker compose up -d
```

或从源码：`cd ../opensource && docker compose --profile core --profile corp up -d`

## 它有什么

- **首页与专页**：可拖区块的首页、独立专页（活动、招商、品牌故事）
- **产品与案例**：分类、参数表、图集、关联案例
- **留言表单**：字段可配、提交有通知、后台可导出
- **招聘**：职位列表与投递
- **门店商城**：门店信息、到店自提（可选模块）
- **五套官网版式**：一套后台数据，五套不同气质的前台
- **后台 26 项**：内容、导航、表单、SEO、多语言都在里面

## 和博客的关系

企业站与博客（[`blog`](../blog)）**共用同一份内容内核** [`blogsrv/`](../blogsrv)。
差别只在模块数组：`corp` 给你产品、案例与表单，`blog` 给你文章与订阅。

共用意味着：登录、媒体库、分类标签、后台框架、多语言、主题引擎都只有一份实现。
所以这个目录里没有第二份 `blogsrv`，改内核是改 [`../blogsrv`](../blogsrv)。

## 多语言

企业站的多语言走内容层：同一篇内容挂 9 种语言版本（存在 `poly_contents` 里），
路由形如 `/en/products/xxx.html`。页面里的 `html lang`、canonical、hreflang 都自动生成。

界面文案在[`blogsrv/lib/locales/ui.json`](../blogsrv/lib/locales/ui.json)，9 种语言一份表。

## 常见坑

- **改版式后整站没样式**：版式是从 `site.config.js` 的 `theme` 读的，改成不存在的 key 会静默回落
- **表单收不到通知**：通知走账号中心的邮件通道，检查 `ACCOUNTD` 是否可达
- **英文页仍是中文**：内容没挂译文时会回落原文，这是有意的，不是 bug —— 补 `poly_contents` 就好
- **8086 打不开**：只监听 `127.0.0.1`，公网要配 `CORP_HOST` + `./laolvctl proxy on`
