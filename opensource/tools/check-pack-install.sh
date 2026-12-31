#!/usr/bin/env bash
# 在线装频道端到端：不用假装「compose up 退出码 0 就算装好」，
# 而是真的把第二个频道装上、等容器稳、再打它的页面。
#
# 用法：check-pack-install.sh <blog 包解压目录> <资产目录>
#   前置：blog 包已 ./laolvctl init 且 compose up 过（闸门里就是这么做的）。
# 输出：`install|<项>|<结果>`，全过退 0。
set -uo pipefail

PKG="${1:?用法: check-pack-install.sh <blog包目录> <资产目录>}"
ASSETS="${2:?缺资产目录}"
LABEL="install"
DEADLINE="${DEADLINE:-90}"
DOCKER="${DOCKER:-docker}"

fail=0
row() { printf '%s|%s|%s\n' "$LABEL" "$1" "$2"; }
bad() { row "$1" "FAIL $2"; fail=1; }

[ -f "$PKG/compose.yml" ] || { bad 前置 "包里没有 compose.yml: $PKG"; exit 2; }
[ -f "$PKG/.env" ]       || { bad 前置 "包没 init 过（没有 .env）"; exit 2; }
VER="${VER:-$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$ASSETS/manifest.json" 2>/dev/null | head -1)}"
[ -n "${VER:-}" ] || { bad 前置 "资产里没有 manifest.json，无法确定版本"; exit 2; }
[ -f "$ASSETS/laolv-channel-stat-$VER.tgz" ] || { bad 前置 "资产里没有 stat 频道包 ($VER)"; exit 2; }

say_avail() { awk '/MemAvailable/{printf "%d", $2/1024}' /proc/meminfo; }
a=$(say_avail)
if [ "${a:-0}" -lt "${MIN_AVAIL_MB:-300}" ]; then
  bad 内存 "只剩 ${a}MB，跳过即不通过"
  exit 1
fi

# 1. 真的装。频道包先放进包目录里再喂给 laolvctl ——
#    主机没 node 时 laolvctl 会进容器跑，而容器只挂载了包目录，
#    指到包外的路径它看不见（第一版就栽在这，结果它跑去 GitHub 下了旧包）。
mkdir -p "$PKG/.chtest"
cp "$ASSETS/laolv-channel-stat-$VER.tgz" "$PKG/.chtest/" || { bad 前置 "复制频道包失败"; exit 2; }
export CHANNELS_BASE="$PKG/.chtest"
row "频道源" "ok ($CHANNELS_BASE)"
out=$(cd "$PKG" && ./laolvctl channel add stat 2>&1)
rc=$?
rm -rf "$PKG/.chtest"
if [ "$rc" -ne 0 ]; then
  bad "channel add stat" "退出码 $rc：$(printf '%s' "$out" | tail -2 | tr '\n' ' ')"
else
  row "channel add stat" "ok"
fi

# 2. 容器必须真的在跑（不是「起来了又退了」）
if printf '%s' "$out" | grep -q '已启动 stat'; then row "启动回执" "ok"; else bad "启动回执" "laolvctl 没报已启动"; fi

# 容器名从 channel.json 的 containers 取（services 是服务名，不是容器名）
CTN=$(sed -n '/"containers"/,/]/p' "$PKG/channels/stat/channel.json" 2>/dev/null \
  | grep -o '"laolv-[a-z-]*"' | tr -d '"' | tr '\n' ' ')
[ -n "$CTN" ] || CTN="laolv-stat laolv-stat-admin"

# 这个脚本起的容器必须自己收掉：它们不在包的 compose.yml 里，
# 别人 `docker compose down` 是停不掉它们的（会留在 laolv 网络里耗内存）。
cleanup_inst() {
  for c in $CTN; do $DOCKER rm -f "$c" >/dev/null 2>&1 || true; done
}
trap cleanup_inst EXIT

running=0
for ((i = 0; i < DEADLINE; i += 3)); do
  running=1
  for c in $CTN; do
    st=$($DOCKER inspect -f '{{.State.Status}}' "$c" 2>/dev/null || echo missing)
    [ "$st" = "running" ] || running=0
  done
  [ "$running" = 1 ] && break
  sleep 3
done
if [ "$running" = 1 ]; then
  row "容器状态" "ok ($CTN)"
else
  bad "容器状态" "没稳住：$(for c in $CTN; do printf '%s=%s ' "$c" "$($DOCKER inspect -f '{{.State.Status}}' "$c" 2>/dev/null || echo missing)"; done)"
fi

# 3. 装上的东西必须真的能打开（这才是「装好了」）
if [ "$rc" -ne 0 ] || [ ! -d "$PKG/channels/stat" ]; then
  bad "后续检查" "频道没装上，后面几项跳过 —— 跳过即不通过"
  exit 1
fi

probe() {
  local port="$1" path="$2" want="$3" i code
  for ((i = 0; i < DEADLINE; i += 3)); do
    code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 "http://127.0.0.1:$port$path" 2>/dev/null)
    [ "${code:-000}" = "$want" ] && { echo ok; return 0; }
    sleep 3
  done
  echo "${code:-000}"; return 1
}
r=$(probe 8085 / 200) && row "stat 前台" "ok" || bad "stat 前台" "HTTP $r"
r=$(probe 8087 /login 200) && row "stat 后台登录页" "ok" || bad "stat 后台登录页" "HTTP $r"

# 4. 装上之后不能把主站弄坏
r=$(probe 8082 / 200) && row "blog 仍在" "ok" || bad "blog 仍在" "HTTP $r"

# 5. 频道元数据要落盘（后台菜单靠它）
if [ -f "$PKG/channels/stat/channel.json" ]; then
  row "channel.json" "ok"
else
  bad "channel.json" "解包后没有 channel.json"
fi

exit $([ "$fail" = 0 ] && echo 0 || echo 1)
