# 垃圾内容拦截与定时巡查

针对多租户博客上的「批量注册 → 用后台接口狂发赌博 SEO 垃圾文」（例如
`shuaishaoshuai.chake.org` 三天 4,590 篇 `xs10692.com` 赌博广告）的两道闸：

| 闸门 | 位置 | 作用 |
| --- | --- | --- |
| 源头禁止 | 插件 `plugins/anti-spam`（`content.beforeSave` 钩子） | 保存/发布内容时按规则拦下，内容不入库，后台直接提示原因 |
| 定时巡查 | `tools/spam-patrol.js` + cron | 扫描已入库的内容，命中就删；整站垃圾连站一起停掉 |

两边共用**同一份判据** `lib/spam-rules.js`（唯一真源，不给第二份）。

## 判据（lib/spam-rules.js，v1.0.0，阈值 10 分）

- 站外域名：标题里带站外域名 +4/个（最多 8）、摘要/关键词 +2/个、正文 ≥3 个 +4；
  `chake.org / laolv.org / xuecha.org / houyue.com / yecha.org` 及其子域不算。
- 博彩硬词（网赌/博彩/娱乐城/真人视讯/百家乐/老虎机/六合彩/返水/首存/棋牌…）：
  标题 +4/个、正文 +2/个。
- 导流话术（注册网址/登录网址/官网入口/下载安装/APP下载/会员注册/账号注册/直属注册…）：
  标题 +3/个、正文 +1/个。
- 联系方式多通道：微信/QQ/钉钉/电话/邮箱，各 +3，多通道再 +3（最多 12）。
  「咨询微xxxx」「【QQ123456】」这类变体已覆盖。
- 管理员自定义屏蔽词（插件设置）：命中一个 +10，直接拦。
- 插件另有一条**发布频率**限制：同一博客 1 小时最多 20 篇、24 小时最多 80 篇
  （可在插件设置里改，填 0 = 不限；新建即发布或草稿→发布才计数，编辑已发布文章不算）。

正常茶文章实测最高 3 分；线上 4,591 篇垃圾文最低 14 分、最高 24 分；全库 307 篇正常内容 0 误报。

## 插件：垃圾内容拦截（`plugins/anti-spam`）

- 默认启用（`enabledByDefault: true`），不占前台位置；后台「插件」页可以开关、改阈值。
- 钩子出口在 `lib/admin-db.js`：`createContent` / `updateContent` / `saveTranslation`
  统一调 `plugins.check('content.beforeSave', fields, ctx)`，返回 `ok:false` 时抛
  `SPAM_BLOCKED`；`lib/admin-api.js` 把它转成 HTTP 422 + 中文原因（后台编辑器 toast 显示）。
- 往下的操作不拦（改回草稿/移回收站），不然存量垃圾反而删不掉；再发布时重新拦。
- 拦截记录写 `plugin_anti_spam` 表（留最近 1000 条），插件卡片里能看到累计次数与最近 8 条。
- AI 内容流水线（`lib/ai-content.js` 直接 INSERT）属于站内可信产线，不走这个钩子。

## 巡查：`tools/spam-patrol.js`

```bash
node tools/spam-patrol.js                 # 演练：只列命中，不动库
node tools/spam-patrol.js --apply         # 真删（先落 JSON 备份到 data/backups/）
node tools/spam-patrol.js --apply --quiet # 定时任务用：没事不吭声
```

- 单篇命中 → 删这一篇（连带 relationships / poly_contents / content_values / fields /
  comments / views / user_views / favorites / marks / annotations / notifications /
  autosaves / paywall_items / product_stock / ai_review 的挂靠行）。
- 整站垃圾（命中 ≥3 篇且占该站 ≥60%；或全站 ≤2 篇但有一篇 ≥15 分）→
  清空该站全部内容 + `blogs.status='closed'`（前台 404，记录留作回溯），并清掉该站的
  `options`（`%@<blog_id>`）。主站（blog_id=1）永不停用，只删命中篇。
- 备份文件名 `data/backups/spam-patrol-YYYYMMDD-HHMMSS.json`，含被删内容全行 + 关系行 +
  被停用的 blogs 行；保留最近 40 份。

### cron（43 机 chake-blog）

```cron
*/10 * * * * flock -n /tmp/chake-spam-patrol.lock /opt/node22/bin/node /opt/chake-blog/tools/spam-patrol.js --apply --quiet >> /opt/chake-blog/data/logs/spam-patrol.log 2>&1
```

## 自测

```bash
node devtools/blogsrv/test-spam-guard.js   # 33 条断言：规则 / 插件 / 422 接口 / 巡查
```
