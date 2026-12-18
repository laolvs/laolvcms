#!/bin/bash
# 每日伪装流量清理（laolv.org /browse 那类刷量）
#
# 做什么：
#   1. 跑 lib/mask.js 的簇判定，把命中 vid 标成 bot_masked，删掉它们的假会话
#   2. 只有真的改了东西才跑 reagg 重建聚合（避免每天白扫 58 万行）
#   3. 清理 14 天前的行级备份
#
# 为什么要有它：刷量是持续的。手工标一次只管当天，第二天新来的一批又会被
# 当成真人数进 UV / 跳出率，后台照样骗人。判据本身宁漏勿错，所以每天扫一遍
# 比在采集链路上加"猜"要安全得多。
#
# 装：crontab -e 加一行（服务器是 UTC，20:00 UTC = 北京时间 04:00）
#   0 20 * * * /opt/mini-stats-v2/tools/daily-masked.sh

set -u
C=mini-stats
ROOT=/opt/mini-stats-v2
LOG=/var/log/mini-stats-masked.log

OUT=$(docker exec $C node /app/tools/mark-masked.js --apply 2>&1)
{
  echo "=== $(date -u '+%F %T UTC') ==="
  echo "$OUT" | grep -E '命中 vid|渲染抓取|明细改为|删除假会话|行级备份|当天汇总'
} >> "$LOG"

if echo "$OUT" | grep -qE '明细改为 bot_masked：[1-9]'; then
  docker exec $C node /app/tools/reagg.js --apply --no-backup 2>&1 \
    | grep -E '明细 [0-9]+ 行|写入后|伪装流量判定' >> "$LOG"
  echo "已重建聚合" >> "$LOG"
else
  echo "无改动，跳过重算" >> "$LOG"
fi

# 备份只留最近 14 份（每份几十 KB，但别无限涨）
ls -1t "$ROOT"/data/rollback/mask-*.json 2>/dev/null | tail -n +15 | xargs -r rm -f

# 日志超过 2MB 就截断（只留最近 500 行）
if [ -f "$LOG" ] && [ "$(stat -c%s "$LOG")" -gt 2097152 ]; then
  tail -n 500 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi
