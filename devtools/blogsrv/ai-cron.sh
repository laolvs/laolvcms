#!/bin/sh
# ============================================================================
# ai-cron.sh —— AI 内容流水线的 cron 外壳（2026-12-04）
# ----------------------------------------------------------------------------
# ★ 为什么需要这层壳而不是直接写 crontab 调 node：
#   ① DEEPSEEK_API_KEY 只在 /etc/environment 里，**cron 不读它**（那是 PAM 的活），
#      直接跑会静默失败 —— 报错是"生成失败"，看着像模型的问题，实际是没 key。
#   ② node 必须是 /opt/node22/bin/node（系统 node v20 没有 node:sqlite）。
#   ③ 日志要带日期与轮转，否则 /var/log 会被它吃满。
#
# 用法：ai-cron.sh run [--limit N]   |   ai-cron.sh plan --weeks 1
# ============================================================================
set -u

# ① 把 /etc/environment 的变量导入本进程（KEY=VALUE 每行一条，没有 export）
set -a
. /etc/environment 2>/dev/null || true
set +a

NODE=/opt/node22/bin/node
APP=/opt/chake-blog
LOG=/var/log/chake-ai.log

# ③ 日志轮转：超过 2MB 就留最后一份
if [ -f "$LOG" ] && [ "$(stat -c %s "$LOG" 2>/dev/null || echo 0)" -gt 2097152 ]; then
  mv -f "$LOG" "$LOG.1"
fi

cd "$APP" || exit 1
{
  echo "──── $(date '+%F %T')  $*"
  # ★ 2026-12-11：短帖走另一个入口（ai-bbs.js），但**共用这层壳**。
  #   壳的职责是 source /etc/environment 与轮转日志 —— 两个入口都需要，不该各写一份。
  #   ★ 不加这一行的话，`ai-cron.sh bbs run` 会被当成 ai-run.js 的子命令，
  #     而 ai-run.js 不认识 bbs，只会打印用法、退出码 0 —— cron 上就是"每天都在跑，什么都没发生"。
  if [ "${1:-}" = "bbs" ]; then
    shift
    "$NODE" tools/ai-bbs.js "$@" 2>&1
  else
    "$NODE" tools/ai-run.js "$@" 2>&1
  fi
  echo "──── rc=$?"
} >> "$LOG" 2>&1
