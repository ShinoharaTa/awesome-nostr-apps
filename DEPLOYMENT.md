# デプロイ手順（Coolify / Docker）

自宅の Coolify に、Nostr Bot と定期ジョブを **常駐コンテナ 1 つ**で動かす手順。
systemd（LXC）版の手順は [README.md](README.md) の「Debian/Ubuntu でデーモン化する」。

---

## 1. 構成

```
Coolify アプリ awesome-nostr-apps（プロジェクト bots / 環境 production、build pack = dockerfile）
└─ コンテナ（tini → node dist/app.js、node ユーザー、TZ=Asia/Tokyo）
   ├─ EventBus: 購読リレーに kind:1 を 1 本で購読し、各 Bot（shinoemon / flowmeterChan / management / monitor）へ配る
   ├─ JobRunner: node-cron で定期ジョブ（flowmeter / metadataRefresh / passport）を JST で実行
   ├─ /data: heartbeat.json（30 秒ごとに atomic write）。これ以外の状態は持たない
   └─ HEALTHCHECK: node dist/healthcheck.js
        heartbeat.json が 90 秒以内に書かれていて、購読リレーに 1 本以上つながっていれば healthy
```

- 機能の ON/OFF・リレー・cron は `src/config/config.ts`（Git 管理・非機密）。変えたらコミットして再デプロイ。
- 秘密は環境変数（Coolify の画面でユーザーが入れる）。
- cron と投稿文の日時はプロセスのローカル時刻で動く。サーバーは UTC なので、Dockerfile で `TZ=Asia/Tokyo` を固定している
  （config.ts の cron は JST のまま読める。Coolify の Scheduled Task は使わない）。

### 外への接続（すべて出ていくだけ。受信ポートは無い）

| 先 | 用途 |
| --- | --- |
| `wss://` 各リレー（config.ts の `relays` / `flowmeterChan.relays` ほか） | 購読・投稿・流速計測 |
| `https://api.switch-bot.com` | まいへや / 光ある？ / 光あれ（SwitchBot） |
| `https://www.jma.go.jp` / `https://www.data.jma.go.jp` | アメダス・気温グラフ |
| `https://nostr.build`（NIP-96） | 気温グラフ画像のアップロード |
| `https://openrouter.ai` / `https://api.openai.com` | calendar skill（既定は無効） |
| Discord Webhook | monitor（既定は無効） |

### 該当しないもの

| 項目 | 理由 |
| --- | --- |
| HTTP（ドメイン・ポート・Traefik） | 受信ポートが無い |
| DB | 持たない。クールダウンや既読 ID はメモリだけ（再起動で消えてよい） |
| Coolify の Scheduled Task | 定期ジョブはアプリ内の node-cron で動く（Bot と同じ接続を使うため） |
| `/metrics` | 作らない。heartbeat.json とログで足りる |

---

## 2. Docker のビルドと起動

Dockerfile は 3 段。

1. `deps`: `npm ci`
2. `build`: `npm run typecheck && npm run lint && npm test && npm run build`。**テストが落ちるとイメージができない**（デプロイも失敗する）
3. `runtime`: `node:24-slim` + tini + `fonts-noto-cjk`（気温グラフの日本語）+ tzdata。`npm ci --omit=dev` と `dist/` だけ

ローカルで試すとき（Docker がある機械で。**dry-run のまま**）:

```bash
docker build -t awesome-nostr-apps .
# 有効な Bot の鍵が無いと起動しない。試験用には使い捨ての鍵を入れる（本番の鍵は使わない）
docker run --rm --env-file .env.test -v nostr-apps-data:/data awesome-nostr-apps
docker ps                              # 60 秒ほどで (healthy)
docker kill --signal=TERM <container>  # "Received SIGTERM, shutting down..." で exit 0
```

---

## 3. 環境変数

全変数の説明は [.env.sample](.env.sample)。**秘密の値はユーザーが Coolify の画面で入れる**（チャット・ログ・コミットに出さない）。

| 名前 | 既定 | 秘密 | 必須になる条件（config.ts） | 意味 |
| --- | --- | --- | --- | --- |
| `BOT_MODE` | `dry-run` | いいえ | — | `dry-run` / `live`。**live への変更はユーザーの合図で**（5 章） |
| `LOG_FORMAT` | `text` | いいえ | — | `text` / `json` |
| `LOG_LEVEL` | config.ts の `logLevel` | いいえ | — | `debug` / `info` / `warn` / `error` |
| `TZ` | `Asia/Tokyo`（Dockerfile） | いいえ | — | 通常は入れない |
| `STATE_DIR` | `/data`（Dockerfile） | いいえ | — | 通常は入れない |
| `APP_ENV` | なし | いいえ | — | 入れない（入れると `config.<env>.ts` を重ねる。`LOCAL` は開発用） |
| `SHINOEMON_NSEC` | なし | **はい** | `shinoemon.enabled`（現在 true） | 無いと起動しない |
| `MANAGEMENT_NSEC` | なし | **はい** | `management.enabled`（現在 true） | 無いと起動しない |
| `FLOWMETER_CHAN_NSEC` | なし | **はい** | `flowmeterChan.enabled`（現在 true） | 無いと起動しない |
| `PASSPORT_NSEC` | なし | **はい** | `passport.enabled`（現在 false） | |
| `SWITCH_BOT_TOKEN` / `SWITCH_BOT_SECRET` | なし | **はい** | `shinoemon.skills.lightControl`（現在 true） | 無いと lightControl を無効にして起動（WARN） |
| `OPENROUTER_API_KEY` / `OPENAI_API_KEY` | なし | **はい** | `shinoemon.skills.calendar`（現在 false） | どちらか一方。任意 |
| `DISCORD_WEBHOOK_URL` | なし | **はい** | `monitor.enabled`（現在 false） | 無いと monitor を無効にして起動（WARN） |
| `METADATA_KEYS` | なし | **はい** | `metadataRefresh.enabled`（現在 false） | 対象アカウントの鍵（カンマ区切り）。無いと無効にして起動 |

- Coolify 側の確認は `list_env_keys`（名前だけ）で行う。値は読まない。
- **秘密の変数は「Available at Buildtime」を外す**（Runtime だけにする）。ビルドでは環境変数を使わず、build 引数に入るとイメージの履歴に残る。
- `BOT_MODE` を入れなければ dry-run。dry-run でも Nostr の購読と SwitchBot の状態取得（読み取り）は行う。

---

## 4. Coolify の設定

| 項目 | 設定 | 理由 |
| --- | --- | --- |
| プロジェクト / 環境 | `bots` / `production` | Bot は bots に置く |
| Build Pack | `dockerfile`（リポジトリ直下の `Dockerfile`） | |
| ドメイン | なし | 受信ポートが無い |
| ポート（Ports Exposes / Mappings） | なし | Dockerfile にも `EXPOSE` は無い。Coolify が必須とする場合は既定値のままで公開しない |
| Persistent Storage | **付けない**（2026-12-08 決定） | `/data` は heartbeat.json だけ。消えても次の書き込みで戻る。イメージ側で node 所有の `/data` を作ってあるので書ける。永続化が要る状態を足すときに Volume を付ける |
| Stop Grace Period | 既定（30 秒）でよい | SIGTERM で即座に購読を閉じて終了する（実行中のジョブは待たない） |
| Rolling Update | **無効（Consistent Container Names を有効）** | 新旧コンテナが重なると、同じ呼びかけに 2 回応答する・定期投稿が 2 回出る |
| Health Check（ダッシュボード） | **無効** | HTTP が無い。Dockerfile の `HEALTHCHECK` を使う |
| 自動デプロイ（push で Deploy） | **無効** | 手動デプロイ |
| PR プレビュー | **無効** | プレビューでも Bot が動いてしまう |

### Deploy / Restart を押さない時間帯（JST）

| 時間帯 | 理由 |
| --- | --- |
| 毎時 x0 分の前後 1 分 | flowmeter（`*/10 * * * *`）の計測・投稿中 |
| 有効にしている場合: 01:00 / 12:00 前後 | passport / metadataRefresh |

---

## 5. 切り替え（LXC → Coolify）

**旧環境を止めてから新環境を live にする**（同じ鍵で 2 か所が動くと二重応答・二重投稿になる）。

1. Coolify に dry-run でデプロイし、ログを確かめる
   - `MODE=DRY-RUN` の行、`Bot registered`、`relay connected`、`(healthy)`
   - 誰かが「しのえもん」と呼ぶと `[TEST_MODE] publish skipped` が出る
2. 旧環境（LXC の systemd）を止める: `systemctl stop awesome-nostr-apps && systemctl disable awesome-nostr-apps`
3. Coolify で `BOT_MODE=live` にして Restart
4. ログに `MODE=LIVE` が出ること、呼びかけに 1 回だけ応答することを確かめる

切り替えは「dry-run で確認 → LXC を止める → live」で一気に行う（並走期間は置かない。2026-12-08 決定）。

### 戻し方

LXC は**止めたまま残し、コードは更新しない**（2026-12-08 決定）。LXC のコードは BOT_MODE 導入前の版なので、
起動すればそのまま live で動く。

1. Coolify で Stop（または `BOT_MODE` を消して Restart → dry-run）
2. LXC で `systemctl enable --now awesome-nostr-apps`

> **注意**: `BOT_MODE` が無いと dry-run になる。LXC 版をこの版以降に `git pull` するなら、
> systemd の unit に `Environment=BOT_MODE=live` を足す（README の unit 例は追記済み）。足さないと投稿が止まる。

---

## 6. ログ

標準出力だけ（ファイルに書かない）。秘密の値（鍵・トークン・Webhook）はログに出さない。出るのは npub / pubkey まで。

```
# text（既定）
2026-12-08T09:49:01.862Z [INFO] MODE=DRY-RUN: no real publishes or external actions will be performed {"botMode":"dry-run","reason":"BOT_MODE is not live"}
2026-12-08T09:49:01.911Z [INFO] All systems started {"stateDir":"/data"}
2026-12-08T09:49:45.831Z [INFO] Received SIGTERM, shutting down...

# json（LOG_FORMAT=json）
{"level":"info","message":"All systems started","stateDir":"/data","timestamp":"2026-12-08T09:50:04.218Z"}
```

| 行 | 意味 |
| --- | --- |
| `MODE=LIVE` / `MODE=DRY-RUN` | 起動時のモード |
| `relay connected` / `relay disconnected` | リレーの接続変化（再接続はライブラリが行う） |
| `All relays disconnected; waiting for auto-reconnect` | 全断（60 秒ごとの点検）。続くと unhealthy |
| `No relay connection for 5 minutes; exiting to let the container restart` | 接続 0 本・受信なしが 5 分続いた。exit 1 してコンテナが再起動する（起動時の初回接続に失敗したリレーへは再接続されないため） |
| `Job running` / `Job complete` / `Job error` | 定期ジョブ |
| `heartbeat write failed` | `/data` に書けない（unhealthy になる） |

---

## 7. 未整備（Coolify 側）

- Volume のバックアップ先: 未登録（この Bot は /data を失っても困らない）
- Coolify の Discord 通知: 無効（再起動上限・デプロイ失敗の通知を使うなら有効にする）
- Loki / Prometheus: 未接続
