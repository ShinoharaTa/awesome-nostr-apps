# awesome-nostr-apps

Nostr の Bot（イベント駆動）と定期ジョブを 1 プロセスで常駐させる TypeScript（ESM）プロジェクト。
EEW 配信は含めない（別システム）。機能の一覧は docs/features.md、設定の詳細は README.md、運用は DEPLOYMENT.md。

## 構成

```
src/app.ts          起動。Bot・ジョブ・heartbeat を登録して開始。SIGTERM で終了
src/config/         env.ts=環境変数（秘密・BOT_MODE・HOST/PORT 等）/ config.ts=非機密の既定（APP_CONFIG・RELAYS_* で上書き）/
                    endpoints.ts=外部サービスの URL（環境変数で差し替え）/ config.local.ts=APP_ENV=LOCAL 時の上書き
src/core/           NostrClient・EventBus（kind:1 購読は 1 本だけ）・BotManager・JobRunner（node-cron）・logger・heartbeat・http-server（/healthz）
src/bots/           shinoemon（呼びかけ / SwitchBot / アメダス）・flowmeter-command・management・monitor・calendar
src/jobs/           flowmeter・metadata-refresh・passport
src/integrations/   switchbot・amedas（resvg で PNG）・nostr-media（NIP-96）・llm・discord
src/healthcheck.ts  STATE_DIR/heartbeat.json を判定する CLI（Docker の HEALTHCHECK / pct exec 用）
.github/workflows/  image.yml: main への push ごとにイメージをビルドして GHCR に push
src/test/           vitest
```

## コマンド

Node は `~/.nvm/versions/node/v24.20.0/bin`（非対話シェルに PATH が無い）。

```bash
npm ci
npm run typecheck
npm run lint                     # biome lint
npx vitest run src/test/<file>   # 最小テスト。変えた所に対応するファイルだけ
npm test                         # 全件（PR 前に 1 回）
npm run build && node dist/app.js
```

最小テストの対応: config/env → `config.test.ts` `bot-mode.test.ts` / bots → `bots-matching.test.ts` `basic-bots.test.ts` /
switchbot → `switchbot.test.ts` / heartbeat → `heartbeat.test.ts` / /healthz → `http-server.test.ts` / nostr-client → `nostr-client.test.ts`

## 起動・停止（ローカル）

- **既定は dry-run**。`BOT_MODE=live` を付けたときだけ投稿する。ローカルで live にしない（本番と同じ鍵で二重投稿になる）。
- 有効な Bot の `<BOT>_NSEC` が無いと起動しない。試験には使い捨て鍵を作って環境変数で渡す（.env に本番鍵を置かない）。
- 起動すると実リレーに接続する（購読のみ）。確かめたら SIGTERM で止める。PID で止める（`pkill -f` を使わない）。
- heartbeat は `STATE_DIR`（既定 `./data`、Git 管理外）に書く。
- `/healthz` は既定で `0.0.0.0:8080`。**この機で試すときは `HOST=127.0.0.1` と空いている `PORT` を渡す**（`ss -ltnp` で確認）。

## 罠

- **TZ**: cron（node-cron）と投稿文の日時（date-fns）はローカル時刻。実行先のホストは UTC のことがあるので Dockerfile で `TZ=Asia/Tokyo` を固定している。外すと 9 時間ずれる。
- **フォント**: 気温グラフは resvg の `loadSystemFonts`。日本語フォント（イメージでは fonts-noto-cjk）が無いと文字が消える。
- **リレー接続数**: `pool.listConnectionStatus()` は再接続に一度失敗したリレーを一覧から消し、復帰後も戻さないことがある。
  分母は設定上のリレー数を使い、接続 0 本でも直近 5 分に受信していれば healthy とする（`checkHeartbeat`）。
  起動時の初回接続に失敗したリレーへは再接続されないので、接続 0 本・受信なしが 5 分続いたら購読を張り直す（#5）。
- **プロセスを終了させない**: LXC では PID 1（tini → node）が終わると CT ごと止まり、自動では起き上がらない。致命的でない異常は内側で立て直す。
- **biome format**: 既存ファイルに整形差分が残っている。新規・変更箇所だけ整形し、無関係な整形を PR に混ぜない。
- `config.ts` は Git 管理で秘密を置かない。秘密は環境変数（.env / CT の環境変数）。
- 新旧の CT・旧環境との並走は二重応答になる。2 つを同時に live にしない。

## 運用（Proxmox VE の OCI イメージ由来 LXC）

- イメージ: `ghcr.io/shinoharata/awesome-nostr-apps:<SHA>`（GitHub Actions が main への push ごとに linux/amd64 でビルド。`latest` も付く）。
- Proxmox は Dockerfile をビルドしない。イメージを pull して unprivileged の CT を作る。CT 1 台 = プロセス 1 つ。
- 作業機に docker は無い。イメージのビルド確認は GitHub Actions の実行結果で見る（`gh run list --workflow image.yml`）。
- 設定は CT の環境変数（`APP_CONFIG` / `RELAYS_*` / 秘密）。config.ts を変えたらイメージを作り直して CT を作り直す。
- 秘密はユーザーが Proxmox の画面で入れる。リポジトリ・ログ・チャットに値を出さない。
- 切り替え・更新は毎時 x0 分（flowmeter）を避け、「旧を止める → 新を live」の順。手順は DEPLOYMENT.md。
- 移行中: Proxmox への切り替えはユーザーの指示があってから。それまで今の本番には触らない。
