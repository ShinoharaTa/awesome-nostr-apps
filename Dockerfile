# syntax=docker/dockerfile:1

# Coolify（build pack = dockerfile）用。Nostr Bot と定期ジョブを 1 プロセス（dist/app.js）で常駐させる。
# 受信ポートは無い。状態ファイルは STATE_DIR（/data）にだけ書く。手順は DEPLOYMENT.md。

FROM node:24-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# CI が無いので、ビルドのたびに typecheck・lint・test を通す（落ちたらイメージを作らない）。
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
# cron（node-cron）と投稿文の日時（date-fns）はプロセスのローカル時刻で動く。
# 既存の運用（JST）に合わせるため TZ を固定する。Coolify サーバーは UTC。
ENV NODE_ENV=production \
  TZ=Asia/Tokyo \
  STATE_DIR=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# 名前付き Volume は初回にイメージ側の所有者を引き継ぐので、先に node に渡しておく。
# VOLUME は書かない（マウントは Coolify 側で行う）。
RUN mkdir -p /data && chown node:node /data
USER node
# heartbeat.json が 90 秒以内に書かれていて、リレーに 1 本以上つながっていれば healthy。
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "dist/healthcheck.js"]
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/app.js"]
