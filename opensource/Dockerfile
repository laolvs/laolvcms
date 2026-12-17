# S1-7：固定 Node 22 LTS 小版本（不跟随 :22 浮动，升级需跑完整闸门）
# 与生产 blogsrv-new 容器一致：v22.23.5
FROM node:22.23.5-bookworm-slim

RUN mkdir -p /app/data /shell && chown -R 1000:1000 /app /shell

WORKDIR /app

CMD ["node", "server.js"]
