# デプロイ手順（Proxmox VE の OCI イメージ由来 LXC）

Nostr Bot と定期ジョブを、Proxmox VE 9.3 の **OCI イメージから作る LXC（CT）1 台**で動かす。
CT 1 台 = イメージ 1 つ = プロセス 1 つ（`node dist/app.js`）。他のサービスとの名前解決には頼らない。

---

## 1. イメージ

| 項目 | 値 |
| --- | --- |
| イメージ名 | `ghcr.io/shinoharata/awesome-nostr-apps` |
| タグ | `<commit の SHA（40 桁）>` と `latest` |
| プラットフォーム | `linux/amd64` |
| ビルド | GitHub Actions（`.github/workflows/image.yml`）。main への push ごと。手動実行（workflow_dispatch）も可 |

- Dockerfile の build 段で typecheck・lint・test を通す。落ちたらイメージは push されない。
- 実行段は `node:24-slim` + tini + `fonts-noto-cjk`（気温グラフの日本語）+ tzdata。`dist/` と本番依存だけ。
- 実行ユーザーは `node`（uid 1000）。`/data` は 1777 なので、別の uid で動いても書ける。
- 本番で使うタグは **SHA を固定**する（`latest` は戻し先が分からなくなる）。

### GHCR の公開設定

初回の push で作られるパッケージは、既定で非公開になる。Proxmox から認証なしで取得するなら、
GitHub の Packages → `awesome-nostr-apps` → Package settings で **Public** にする（リポジトリは public なので中身は同じ）。
非公開のまま使う場合は、`read:packages` だけの PAT で registry にログインして取得する。

---

## 2. 構成

```
CT（unprivileged、linux/amd64）
└─ tini → node dist/app.js（uid 1000）
   ├─ EventBus: 購読リレーに kind:1 を 1 本で購読し、各 Bot（shinoemon / flowmeterChan / management / monitor）へ配る
   ├─ JobRunner: node-cron で定期ジョブ（flowmeter / metadataRefresh / passport）を JST で実行
   ├─ HTTP: HOST:PORT（既定 0.0.0.0:8080）で GET /healthz だけを返す
   └─ /data: heartbeat.json（30 秒ごとに atomic write）
```

### 外への接続（すべて出ていくだけ）

接続先のホスト名はコードに固定していない。既定は公開サービスの本来の URL で、環境変数で差し替えられる（3 章）。

| 先 | 既定 | 差し替える変数 |
| --- | --- | --- |
| Nostr リレー（購読・投稿） | `src/config/config.ts` の `relays` | `RELAYS_SUBSCRIBE` / `RELAYS_PUBLISH` / `APP_CONFIG` |
| 流速計測・metadata・passport のリレー | `config.ts` の各機能の `relays` | `APP_CONFIG` |
| SwitchBot API | `https://api.switch-bot.com/v1.1` | `SWITCHBOT_API_URL` |
| 気象庁アメダス | `https://www.jma.go.jp/bosai/amedas` | `AMEDAS_API_URL` |
| 気象庁 過去の気象データ | `https://www.data.jma.go.jp/stats/etrn/view/daily_a1.php` | `AMEDAS_ETRN_URL` |
| 画像アップロード（NIP-96） | `https://nostr.build/api/v2/nip96/upload` | `NIP96_UPLOAD_URL` |
| LLM（calendar skill、既定は無効） | キーが `sk-or-` なら OpenRouter、それ以外は OpenAI | `LLM_API_URL` |
| Discord（monitor、既定は無効） | — | `DISCORD_WEBHOOK_URL` |

DB は使わない。他のサービスにも依存しない。

---

## 3. 環境変数

設定はすべて環境変数で渡す。値はここに書かない。**秘密は Proxmox の CT の設定でだけ入れる**（リポジトリ・ログ・チャットに出さない）。
`.env` はイメージに入らない（`.dockerignore`）。

### 実行・待ち受け

| 名前 | 既定 | 意味 |
| --- | --- | --- |
| `BOT_MODE` | `dry-run` | `dry-run` / `live`。live のときだけ投稿・外部操作する。それ以外の値は起動エラー |
| `HOST` | `0.0.0.0` | `/healthz` の待ち受けアドレス |
| `PORT` | `8080` | `/healthz` の待ち受けポート（1〜65535） |
| `STATE_DIR` | `/data` | 状態ファイルの置き場所 |
| `TZ` | `Asia/Tokyo` | cron と投稿文の日時のタイムゾーン。変えない |
| `LOG_FORMAT` | `text` | `text` / `json`（1 行 1 JSON） |
| `LOG_LEVEL` | `config.ts` の `logLevel`（`info`） | `debug` / `info` / `warn` / `error` |

### 機能の設定（非機密）

| 名前 | 意味 |
| --- | --- |
| `APP_CONFIG` | `src/config/config.ts` と同じ形の JSON。イメージに入っている config.ts にディープマージする（オブジェクトは再帰、配列は丸ごと置き換え）。機能の ON/OFF・cron・リレー・ACL・ライト名など、すべての非機密設定を変えられる。壊れた JSON は起動エラー |
| `RELAYS_SUBSCRIBE` / `RELAYS_PUBLISH` | カンマ区切りのリレー URL。`relays.subscribe` / `relays.publish` を置き換える（`APP_CONFIG` より後に効く） |
| `SWITCHBOT_API_URL` / `AMEDAS_API_URL` / `AMEDAS_ETRN_URL` / `NIP96_UPLOAD_URL` / `LLM_API_URL` | 外部サービスの接続先（2 章の表）。通常は入れない |
| `APP_ENV` | 入れない（開発用。`config.<env>.ts` を重ねる） |

`APP_CONFIG` の例（形だけ。値は運用に合わせる）:

```json
{"flowmeterChan":{"cron":"*/10 * * * *"},"shinoemon":{"home":{"allowControl":true}}}
```

起動ログの 1 行目に、どの上書きが効いたかが出る（値は出ない）:
`Loaded config: config.ts + env(APP_CONFIG, RELAYS_SUBSCRIBE)`

### 秘密

| 名前 | 必要になる条件（config.ts の既定） | 意味 |
| --- | --- | --- |
| `SHINOEMON_NSEC` | `shinoemon.enabled`（true） | しのえもんの投稿鍵。無いと起動しない |
| `MANAGEMENT_NSEC` | `management.enabled`（true） | management の投稿鍵。無いと起動しない |
| `FLOWMETER_CHAN_NSEC` | `flowmeterChan.enabled`（true） | 流速ちゃんの投稿鍵。無いと起動しない |
| `PASSPORT_NSEC` | `passport.enabled`（false） | passport の投稿鍵 |
| `SWITCH_BOT_TOKEN` / `SWITCH_BOT_SECRET` | `shinoemon.skills.lightControl`（true） | SwitchBot の認証。無いと照明・まいへやを無効にして起動（WARN） |
| `OPENROUTER_API_KEY` / `OPENAI_API_KEY` | `shinoemon.skills.calendar`（false） | どちらか一方。任意 |
| `DISCORD_WEBHOOK_URL` | `monitor.enabled`（false） | 無いと monitor を無効にして起動（WARN） |
| `METADATA_KEYS` | `metadataRefresh.enabled`（false） | 対象アカウントの鍵（カンマ区切り）。無いと無効にして起動 |

鍵は `nsec1...` でも 64 文字 hex でもよい。

---

## 4. /data

| パス | 中身 | 消えたら |
| --- | --- | --- |
| `/data/heartbeat.json` | 最終更新時刻・起動時刻・モード・リレー接続数・最後の受信時刻（秘密は含まない） | 次の書き込み（30 秒以内）で戻る |
| `/data/heartbeat.json.tmp` | 書き込み途中の一時ファイル | 問題なし |

これ以外は書かない。クールダウンや既読 ID はメモリだけで、再起動で消えてよい。
**永続化は必須ではない**（mount point を付けなくても動く）。付ける場合は 6 章の権限に注意。

---

## 5. 待ち受けとヘルスチェック

- 待ち受け: `HOST:PORT`（既定 `0.0.0.0:8080`）。HTTP の `GET /healthz` だけ。それ以外は 404。認証は無いので、外部には公開しない。
- 判定: 購読リレーに 1 本以上つながっていれば `200`。つながっていなくても直近 5 分以内に受信していれば `200`。それ以外は `503`。

```bash
curl -s http://<CT の IP>:8080/healthz
# {"status":"ok","reason":null,"heartbeat":{"at":"...","startedAt":"...","mode":"live","relaysConnected":3,"relaysTotal":5,"lastEventAt":"..."}}
```

- CT の中から（ネットワークを使わずに）: `pct exec <ctid> -- node /app/dist/healthcheck.js`
  （`/data/heartbeat.json` を読む。exit 0 = healthy、1 = unhealthy）
- Proxmox は Dockerfile の `HEALTHCHECK` を実行しない。監視は上の `/healthz` を外から叩く。
- 接続 0 本・受信なしが 5 分続くと、プロセスは終了せずに購読を張り直す（ログ: `No relay connection for 5 minutes; resubscribing`）。
  起動時の初回接続に失敗したリレーへ nostr-tools は再接続しないため。**プロセスを終了しないのは、PID 1 が終わると CT ごと止まり、自動では起き上がらないから。**

---

## 6. Proxmox での作り方（目安）

1. イメージを取得する: ストレージ（CT テンプレート）で OCI registry から `ghcr.io/shinoharata/awesome-nostr-apps:<SHA>` を pull
2. そのテンプレートから CT を作る: **unprivileged**、ネットワークは DHCP か固定 IP、リソースは 1 vCPU / 512 MB 程度
3. CT の環境変数に 3 章の値を入れる。**最初は `BOT_MODE=dry-run`**
4. （任意）mount point を `/data` に付ける。unprivileged の CT では mount point の所有者が CT の root になり、uid 1000 では書けない。次のどちらかで直す:
   - CT の中で: `pct exec <ctid> -- chmod 1777 /data`
   - ホストで: 実体のディレクトリを `chown 101000:101000`（CT の uid 1000 = ホストの 101000）
5. 起動し、ログに `MODE=DRY-RUN` と `Health server listening`、`/healthz` が 200 になることを確かめる
6. 「起動時に起動」（onboot）を有効にする

`/data` に書けないと、ログに `heartbeat write failed` が出る（Bot は動き続けるが、`healthcheck.js` は unhealthy になる）。

### 更新

1. GitHub Actions が push したイメージの SHA を確かめる（Actions の実行結果、または GHCR のタグ一覧）
2. その SHA のイメージを pull し、CT を作り直す（環境変数と mount point を引き継ぐ）
3. 古い CT を止めてから新しい CT を起動する（**2 つ同時に live で動かさない**: 同じ鍵で二重応答・二重投稿になる）

### Deploy / 切り替えを避ける時間帯（JST）

| 時間帯 | 理由 |
| --- | --- |
| 毎時 x0 分の前後 1 分 | flowmeter（`*/10 * * * *`）の計測・投稿中 |
| 有効にしている場合: 01:00 / 12:00 前後 | passport / metadataRefresh |

---

## 7. 切り替え（いまの本番 → Proxmox）

**旧環境を止めてから新環境を live にする**（同じ鍵で 2 か所が live だと二重応答・二重投稿になる）。

1. Proxmox の CT を `BOT_MODE=dry-run` で起動し、ログと `/healthz` を確かめる
   - 誰かが「しのえもん」と呼ぶと `[TEST_MODE] publish skipped` が出る
2. いまの本番を止める
3. CT の `BOT_MODE` を `live` にして再起動する
4. ログに `MODE=LIVE`、呼びかけに 1 回だけ応答することを確かめる

戻し方: CT を止める → 旧環境を起動する。

---

## 8. DB マイグレーション

**無い。** このアプリは DB を使わない（状態は `/data/heartbeat.json` だけ）。マイグレーションの手順も不要。

---

## 9. ログ

標準出力だけ（ファイルに書かない）。秘密の値はログに出さない。出るのは npub / pubkey まで。

| 行 | 意味 |
| --- | --- |
| `Loaded config: ...` | 設定の読み込み元（効いた環境変数の名前） |
| `MODE=LIVE` / `MODE=DRY-RUN` | 起動時のモード |
| `Health server listening {"host":...,"port":...}` | `/healthz` の待ち受け開始 |
| `relay connected` / `relay disconnected` | リレーの接続変化（再接続はライブラリが行う） |
| `All relays disconnected; waiting for auto-reconnect` | 全断（60 秒ごとの点検） |
| `No relay connection for 5 minutes; resubscribing` | 接続 0 本・受信なしが 5 分続いたので購読を張り直した |
| `Job running` / `Job complete` / `Job error` | 定期ジョブ |
| `heartbeat write failed` | `/data` に書けない |
| `health server error` | `/healthz` を開けない（ポートの衝突など）。Bot 本体は動き続ける |
