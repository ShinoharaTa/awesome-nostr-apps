# syntax=docker/dockerfile:1

# Nostr Bot と定期ジョブを 1 プロセス（dist/app.js）で常駐させるイメージ。
# GitHub Actions（.github/workflows/image.yml）が linux/amd64 でビルドし、GHCR に push する。
# 実行先は Proxmox VE の OCI イメージ由来の LXC（unprivileged）。手順は DEPLOYMENT.md。
# 設定はすべて環境変数。状態は /data にだけ書く。死活確認は HTTP の /healthz（既定 0.0.0.0:8080）。

FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# ビルドのたびに typecheck・lint・test を通す（落ちたらイメージを作らない）。
FROM deps AS build
COPY . .
RUN npm run typecheck && npm run lint && npm test && npm run build

FROM node:24-slim AS runtime
# tini: PID 1 でシグナルを転送し、ゾンビを回収する。
# fonts-noto-cjk: まいへや応答の気温グラフ（resvg で SVG→PNG）の日本語表示に使う。
# tzdata: TZ=Asia/Tokyo を libc 側でも解決できるようにする。
# hadolint ignore=DL3008
RUN apt-get update \
  && apt-get install -y --no-install-recommends tini fonts-noto-cjk tzdata \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# cron（node-cron）と投稿文の日時（date-fns）はプロセスのローカル時刻で動くので、TZ を JST に固定する。
ENV NODE_ENV=production \
  TZ=Asia/Tokyo \
  STATE_DIR=/data \
  HOST=0.0.0.0 \
  PORT=8080
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# /data はどの uid からも書けるようにする（1777: sticky + 全員書き込み可）。
# 実行ユーザーが node（uid 1000）でも、CT 側の都合で別の uid でも書ける。
# VOLUME は書かない（マウントは Proxmox の mount point で行う）。
RUN mkdir -p /data && chmod 1777 /data
USER node
EXPOSE 8080
# heartbeat.json が 90 秒以内に書かれていて、リレーに 1 本以上つながっていれば healthy。
# Proxmox は HEALTHCHECK を実行しない。外からは HTTP の /healthz で確かめる（DEPLOYMENT.md）。
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "dist/healthcheck.js"]
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/app.js"]
