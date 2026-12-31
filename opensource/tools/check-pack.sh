#!/usr/bin/env bash
set -uo pipefail

ASSETS="${1:-${ASSETS:-$(cd "$(dirname "$0")/../dist/_assets" 2>/dev/null && pwd)}}"
BASE="${BASE:-/opt/laolv-open/gate}"
MIN_AVAIL_MB="${MIN_AVAIL_MB:-350}"
DEADLINE="${DEADLINE:-90}"
DOCKER="${DOCKER:-docker}"
TMP="${BASE}/.gp"
mkdir -p "$BASE" 2>/dev/null || true
export DOCKER

say() { printf '%s\n' "$*"; }
avail() { awk '/MemAvailable/{printf "%d", $2/1024}' /proc/meminfo; }

ROWS=()
add() { ROWS+=("$1|$2|$3"); }

cleanup() {
  for k in blog forum stat corp; do
    ( cd "$BASE/$k" 2>/dev/null && $DOCKER compose down -v --remove-orphans >/dev/null 2>&1 )
  done
}
trap cleanup EXIT

probe() {
  local port="$1" path="$2" want="$3" i code
  for ((i = 0; i < DEADLINE; i += 3)); do
    code=$(curl -s -o $TMP.body -w '%{http_code}' --max-time 8 "http://127.0.0.1:$port$path" 2>/dev/null)
    if [ "$code" = "$want" ]; then
      echo ok
      return 0
    fi
    sleep 3
  done
  echo "$code"
  return 1
}

brand_check() {
  local html="$1" bad
  bad=$(grep -o "laolv\.org\|老吕" "$html" 2>/dev/null | sort -u | tr '\n' ' ')
  if [ -n "$bad" ]; then echo "$bad"; else echo ok; fi
}

say "资产目录：${ASSETS:-（空）}"
if [ -z "${ASSETS:-}" ] || [ ! -d "$ASSETS" ]; then
  say "FAIL：资产目录不存在（ASSETS=${ASSETS:-空}）—— 这项不算通过，是这一轮根本没跑"
  exit 2
fi
VER="${VER:-$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$ASSETS/manifest.json" 2>/dev/null | head -1)}"
if [ -z "${VER:-}" ]; then
  say "FAIL：资产目录没有 manifest.json，无法确定版本（跳过不算通过）"
  exit 2
fi
say "版本：${VER}"

for k in blog forum stat corp; do
  if [ ! -f "$ASSETS/laolv-$k-$VER.tgz" ]; then
    say "FAIL：缺资产 laolv-$k-$VER.tgz"
    exit 2
  fi
done

for k in blog forum stat corp; do
  a=$(avail)
  if [ "$a" -lt "$MIN_AVAIL_MB" ]; then
    add "$k" "结论" "FAIL"
    add "$k" "原因" "内存只剩 ${a}MB，跳过即不通过"
    continue
  fi

  rm -rf "$BASE/$k"
  mkdir -p "$BASE/$k"
  if ! tar xzf "$ASSETS/laolv-$k-$VER.tgz" -C "$BASE/$k" --strip-components=1 2>$TMP.tar; then
    add "$k" "结论" "FAIL"
    add "$k" "原因" "解包失败：$(tail -1 $TMP.tar)"
    continue
  fi
  if [ ! -f "$BASE/$k/README.md" ]; then
    add "$k" "结论" "FAIL"
    add "$k" "原因" "包内没有 README.md"
    continue
  fi
  u=$(grep -c 'undefined' "$BASE/$k/README.md" 2>/dev/null || true)
  if [ "${u:-0}" != "0" ]; then
    add "$k" "结论" "FAIL"
    add "$k" "原因" "README 里有 ${u} 处 undefined —— 模板变量没填，用户照抄会失败"
    continue
  fi
  add "$k" "README" "ok"
  ok=1

  # 判据一：文档里写的「先 cp .env.example .env 再 init」必须能跑通。
  # 起因：init 原来看到 .env 已存在就 exit 1，而 README 第一步就是 cp —— 用户照抄必失败。
  ( cd "$BASE/$k" && cp .env.example .env && ./laolvctl init >$TMP.init2 2>&1 )
  if [ -f "$BASE/$k/.env" ] && grep -q '^CHANNEL_ADMIN_KEY=[0-9a-f]\{20,\}' "$BASE/$k/.env"; then
    add "$k" "cp 后 init" "ok"
  else
    add "$k" "cp 后 init" "FAIL（文档第一步跑不通：$(tail -1 $TMP.init2)）"
    ok=0
  fi

  # 判据二：主路径「没有 .env，直接 init」也要能生成
  rm -f "$BASE/$k/.env"
  ( cd "$BASE/$k" && ./laolvctl init >$TMP.init 2>&1 )
  if [ ! -f "$BASE/$k/.env" ]; then
    add "$k" "结论" "FAIL"
    add "$k" "原因" "init 没生成 .env：$(tail -1 $TMP.init)"
    continue
  fi
  add "$k" "直接 init" "ok"

  ( cd "$BASE/$k" && $DOCKER compose up -d >$TMP.up 2>&1 )
  if [ $? -ne 0 ]; then
    add "$k" "结论" "FAIL"
    add "$k" "原因" "compose up 失败：$(tail -2 $TMP.up | tr '\n' ' ')"
    continue
  fi

  case "$k" in
    blog) P1="8082:/login:200" P2="8082:/:200" ;;
    forum) P1="8084:/login:200" P2="8083:/:200" ;;
    stat) P1="8087:/login:200" P2="8085:/:200" ;;
    corp) P1="8086:/login:200" P2="8086:/:200" ;;
  esac

  for spec in "$P1" "$P2"; do
    IFS=: read -r port path want <<<"$spec"
    r=$(probe "$port" "$path" "$want") || ok=0
    add "$k" "$path" "$r"
  done

  # 页面级判据：head 八字段 / canonical 是本站 / 无作者域名 / /admin 未登录不放行
  PTOOL="$(cd "$(dirname "$0")" && pwd)/check-pack-pages.sh"
  if [ ! -f "$PTOOL" ]; then
    add "$k" "页面" "FAIL 缺 check-pack-pages.sh（脚本不在，等于这项没跑）"
    ok=0
  else
    pr=$(bash "$PTOOL" "$BASE/$k" "$k" 2>&1)
    while IFS='|' read -r lbl item res; do
      [ -n "${item:-}" ] || continue
      add "$k" "$item" "$res"
      case "$res" in ok*) ;; *) ok=0 ;; esac
    done <<<"$pr"
  fi

  code=$(curl -s -o $TMP.html -w '%{http_code}' --max-time 8 "http://127.0.0.1:${P1%%:*}/" 2>/dev/null)
  b=$(brand_check $TMP.html)
  add "$k" "brand" "$b"
  [ "$b" = "ok" ] || ok=0

  cnt=$($DOCKER ps --filter "name=laolv-" --format '{{.Names}}' | wc -l)
  add "$k" "容器" "$cnt 个"
  [ "$cnt" -ge 2 ] || ok=0

  # 在线装频道只验一次（在博客包上装统计）：真的装、等容器稳、打它的页面
  if [ "$k" = "blog" ]; then
    ITOOL="$(cd "$(dirname "$0")" && pwd)/check-pack-install.sh"
    if [ ! -f "$ITOOL" ]; then
      add "$k" "在线装频道" "FAIL 缺 check-pack-install.sh（脚本不在，等于这项没跑）"
      ok=0
    else
      ir=$(bash "$ITOOL" "$BASE/$k" "$ASSETS" 2>&1)
      while IFS='|' read -r lbl item res; do
        [ -n "${item:-}" ] || continue
        add "$k" "在线装·$item" "$res"
        case "$res" in ok*) ;; *) ok=0 ;; esac
      done <<<"$ir"
    fi
    # 装过频道的包，down 要连带频道容器一起（它们在 channels/*/compose.yml 里）
    ( cd "$BASE/$k" && for cf in channels/*/compose.yml; do
        [ -f "$cf" ] || continue
        $DOCKER compose -f compose.yml -f "$cf" down -v --remove-orphans >/dev/null 2>&1
      done )
  fi

  ( cd "$BASE/$k" && $DOCKER compose down -v >/dev/null 2>&1 )
  add "$k" "结论" "$([ "$ok" = 1 ] && echo PASS || echo FAIL)"
done

say ""
say "包 | 项 | 结果"
for r in "${ROWS[@]}"; do say "$r" | tr '|' '\t'; done

fails=$(printf '%s\n' "${ROWS[@]}" | awk -F'|' '$3 ~ /^FAIL/' | wc -l)
passes=$(printf '%s\n' "${ROWS[@]}" | awk -F'|' '$2=="结论" && $3=="PASS"' | wc -l)
say ""
say "四包结论 PASS ${passes}/4，失败行 ${fails} 项"
if [ "$fails" = 0 ] && [ "$passes" = 4 ]; then
  say "结论：四个包全部通过"
  exit 0
fi
say "结论：不通过（0 项通过不是通过；跳过、解包失败、起不来都算失败）"
exit 1
