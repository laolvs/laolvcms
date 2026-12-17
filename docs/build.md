# 打包与发版

这是给自己改完代码之后用的：怎么把改好的源码变成别人能装的发行包，以及怎么确认「包没问题」而不是「看起来打出来了」。

## 一次打包做了什么

```
pack/spec.js      四包的定义：服务、端口、环境变量、数据文件（唯一真源）
      ↓
pack/build.js     生成每个包的目录：compose.yml / README / .env.example / Caddyfile
      ↓
pack/pack-release.js  打成 tar.gz，写 manifest.json（八个包的 sha256）
```

产物在 `dist/`：

```
dist/
├── laolv-blog-1.2.0/      展开的目录（可检查）
├── laolv-forum-1.2.0/
├── laolv-stat-1.2.0/
├── laolv-corp-1.2.0/
├── _channels/             四个频道包（在线加装用）
└── _assets/               最终要上传的九个文件
    ├── laolv-blog-1.2.0.tgz
    ├── laolv-channel-*.tgz
    └── manifest.json
```

**加一个配置项或改一个端口，只改 `pack/spec.js`**。不要手改生成出来的 `compose.yml` —— 下次打包就没了。

## 可复现打包

同一份源码，在任何机器、任何时间打出来的包，sha256 应该完全一样。做法是把 tar 会把「时间、属主、顺序」写进包头的地方全钉死：

```js
const TAR_OPTS = [
  '--force-local',
  '--sort=name',        // 条目按名字排序，不受文件系统遍历顺序影响
  '--mtime=@0',         // 修改时间归零
  '--owner=0', '--group=0', '--numeric-owner',
  '--format=gnu',
  '--use-compress-program=gzip -9n',   // -n 不把时间写进 gzip 头
];
```

自检开关：

```bash
REPRO=1 node pack/pack-release.js
```

它会**把每个包连打两遍比 sha256**，不一致就退非 0。这不是「跑一次看着没问题」，是每次打包都在验。

想更狠一点，跑两整轮再比 `manifest.json`：

```bash
node pack/pack-release.js && cp dist/_assets/manifest.json /tmp/m1.json
node pack/pack-release.js && diff /tmp/m1.json dist/_assets/manifest.json
```

逐字节相同才叫可复现。

**已知边界**：同一台机器跨时间可复现，已经反复验过；**跨机器没验**。不同 tar 版本、不同 umask 可能让包头里的 mode 位不同，真要做到跨机器一致，还得把 `--mode` 也钉死。

## 打包时的一个坑

`build.js` 在 `pack-release.js` 里被调用两次（先打频道包，再打安装包）。第二次要重建已有的 `dist` 目录，一轮下来删除条目会超过某些环境的安全闸门阈值，表现为：

```
Error: Command failed: node .../build.js
status: 1
stderr: （空）
```

`stdio: 'inherit'` 的输出被外层重定向吞了，所以父进程只看到一个 exit 1。**排查办法是翻整段日志**，不是看最后一行。真错通常长这样：

```
[safe-delete][SAFE_DELETE_BULK_CONFIRM_REQUIRED] {"count":60,"threshold":50}
```

在受管环境里给构建进程放宽阈值即可（例如 `CODEBUDDY_SAFE_DELETE_BULK_THRESHOLD=100000`）。不要先手动 `rm -rf dist` 再打包 —— 有些环境里 shell 的 `rm` 走的是另一道闸门，环境变量对它不生效，反而把打包带崩。

## 四包闸门：不许「看起来能跑」

打包不等于能用。发版前必须过一遍 `tools/check-pack.sh`：

```bash
BASE=/opt/gate bash tools/check-pack.sh dist/_assets
```

它逐包做这些事（**任何一项 FAIL 都不发**）：

| 判据 | 查什么 |
|---|---|
| 解包 | tar 能解开，包内有 `README.md` |
| README | 模板变量都已替换（残留占位符 = 用户照抄会失败） |
| `cp` 后 `init` | 文档里写的「先 `cp .env.example .env` 再 `init`」能跑通，密钥真的写进去了 |
| 直接 `init` | 没有 `.env` 时也能生成 |
| `compose up` | 容器能起来 |
| 端口探活 | 前台、后台、登录页按预期返回 200 / 302 |
| 页面判据 | `head` 八字段齐全、canonical 指向本站、页面里没有作者域名、`/admin` 未登录不放行 |
| 品牌 | 页面里没有 `laolv.org` / 作者名 |
| 容器数 | 起够了该起的服务（不是「起来一个就算成功」） |
| 在线装频道 | 在博客包上真装一次统计频道，等容器稳，打它的前台与后台 |
| 结论 | 四包全 PASS 且失败行 0 才算通过 |

两个细节：

- **0 项通过不是通过**。内存不够跳过、解包失败、脚本缺失，都记 FAIL。
- 闸门要读 `/proc/meminfo`、要 docker，所以在 Linux 上跑；本机 Docker Desktop 通常跑不了。

## 发版清单

```bash
# 1) 改版本号（pack/spec.js 的 VERSION）
# 2) 可复现打包
REPRO=1 node pack/pack-release.js
# 3) 过闸门
BASE=/opt/gate bash tools/check-pack.sh dist/_assets
# 4) 上传九个资产到 GitHub Release
# 5) 核对：GitHub 返回的 digest 与本地 sha256 逐个相等
sha256sum dist/_assets/*.tgz dist/_assets/manifest.json
# 6) 匿名下载抽验（不带 token）：200 且 sha 对
```

第四步要小心：**替换资产不是覆盖，是删了重传**。资产 URL 不变，但内容变了；只核对「名字对」是不够的，必须比 sha256。

## 私有定制怎么打包

想拿这套程序做一个客户站，别 fork 发行包（下次升级没法合）。正确做法：

1. 用 `src/` 作为你的仓库，改动提交到自己的分支；
2. `pack/` 只用来产出分发包；
3. `shells/<key>/site.config.js` 是「这个客户装哪些模块」的唯一开关 —— 定制版通常是「同一份代码 + 不同的一行配置」。

这样上游升级时，你只需要 rebase，不用重新对比几十个文件。
