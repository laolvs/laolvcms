# laolvblog · 博客

一个完整的独立博客：文章、分类标签、页面、评论、邮件订阅、媒体库、主题色系、导入导出都在里面。
数据在自己的库里，域名是自己的，不经过任何第三方平台。

| | |
|---|---|
| **模块** | `core` + `content` + `blog` |
| **安装包** | `laolv-blog-1.2.0.tgz`（约 9 MB） |
| **宿主端口** | `8082`（`BLOG_PORT`），只开在 `127.0.0.1` 上 |
| **容器内端口** | `3300` |
| **数据** | `data/blog/content.db` + `data/blog/uploads/` |
| **代码** | [`blogsrv/`](../blogsrv) [`shared/`](../shared) [`accountd/`](../accountd) |
| **配置** | [`opensource/shells/blog/site.config.js`](../opensource/shells/blog/site.config.js)，装的就是那三行 `modules` |

## 只装这一款

**方式一：下载单包**（最省事，包是自包含的）

```bash
tar xzf laolv-blog-1.2.0.tgz && cd laolv-blog-1.2.0
./laolvctl init          # 生成 .env，密钥自动随机
docker compose up -d
```

起来后打开 `http://127.0.0.1:8082/`，第一次访问会引导建管理员账号。

**方式二：从源码起**（改代码的人用）

```bash
cd ../opensource
./laolvctl init
docker compose --profile core --profile blog up -d
```

**方式三：装到已有的站上**

后台 → 模块管理 → 未安装频道 → 安装。它下载官方包、校验 sha256、起容器、挂菜单，一步到位。
停容器不会删数据，装回来接着用。

## 它有什么

- **文章**：Markdown 编辑、定时发布、草稿、置顶、多语言版本（一篇原文可挂 9 种译文）
- **分类与标签**：两级分类、标签云、标签页；标签名支持多语言（`metas.names_i18n`）
- **页面**：关于、隐私政策这类独立页，可固定在页脚
- **评论**：审核、回复、举报、垃圾过滤、登录后评论
- **邮件订阅**：新文通知、退订链接
- **媒体库**：上传即转 WebP（动图转动画 WebP），保留 ICC 与 EXIF
- **主题与版式**：6 款版式、9 套色系，改 CSS 变量就换风格
- **导入导出**：内容可整体导出，迁移时不用重写

## 代码在哪

博客和企业站（[`corp`](../corp)）**共用同一份内容内核** —— 就是 [`blogsrv/`](../blogsrv)。两者差别只在 `site.config.js` 的模块数组：
`blog` 给你文章与订阅，`corp` 给你产品与留言。共用是为了让登录、媒体库、分类标签、后台框架只写一遍。

所以这个目录里没有第二份 `blogsrv`。改内核是改 [`../blogsrv`](../blogsrv)，两个站同时生效 —— 这是设计，不是偷懒。

## 这一款独有的东西

- 前台 `/en/`、`/ja/` 等 9 种语言路径，`html lang`、canonical、hreflang 都在页面里生成
- 订阅与 RSS 走的是同一份内容，改一处两边都对
- 文章页右侧本页目录、分享按钮是插件（[`blogsrv/plugins/`](../blogsrv/plugins)），可单站开关

## 常见坑

- **8082 打不开**：容器只在 `127.0.0.1` 上监听，从别的机器访问要配域名 + `./laolvctl proxy on`
- **后台菜单少了订阅**：检查模块是不是只装了 `core`，`content` 和 `blog` 都要有
- **换域名后图片 404**：`BLOG_ORIGIN` 要跟着改，canonical 和邮件回跳都读它
