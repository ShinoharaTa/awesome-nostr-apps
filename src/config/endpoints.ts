/**
 * 外部サービスの接続先 URL。ホスト名をコードに固定せず、環境変数で差し替えられるようにする。
 * 未設定なら既定（公開サービスの本来の URL）を使う。値は呼び出し時に読む（dotenv の読み込み後に効くように）。
 */
function env(name: string, fallback: string): string {
  const value = process.env[name]?.trim();
  return value ? value.replace(/\/+$/, "") : fallback;
}

export const endpoints = {
  /** SwitchBot API（v1.1 のベース URL） */
  switchbot: () => env("SWITCHBOT_API_URL", "https://api.switch-bot.com/v1.1"),
  /** 気象庁アメダス（bosai/amedas のベース URL） */
  amedas: () => env("AMEDAS_API_URL", "https://www.jma.go.jp/bosai/amedas"),
  /** 気象庁の過去の気象データ（日別値のページ） */
  amedasEtrn: () =>
    env("AMEDAS_ETRN_URL", "https://www.data.jma.go.jp/stats/etrn/view/daily_a1.php"),
  /** 気温グラフ画像のアップロード先（NIP-96） */
  nip96Upload: () => env("NIP96_UPLOAD_URL", "https://nostr.build/api/v2/nip96/upload"),
  /**
   * LLM の chat completions エンドポイント。未設定ならキーの種類で決める
   * （sk-or- なら OpenRouter、それ以外は OpenAI）。
   */
  llm: (apiKey?: string) =>
    env(
      "LLM_API_URL",
      apiKey?.startsWith("sk-or-")
        ? "https://openrouter.ai/api/v1/chat/completions"
        : "https://api.openai.com/v1/chat/completions",
    ),
};
