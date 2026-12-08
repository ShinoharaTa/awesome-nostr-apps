import winston from "winston";

/**
 * ログは標準出力だけに出す（ファイルに書かない）。
 * - text（既定）: `2026-01-01T00:00:00.000Z [INFO] message {"meta":...}`
 * - json: 1 行 1 JSON（`{"level":"info","message":"...","timestamp":"...",...meta}`）。Loki 向け。
 */
export type LogFormat = "text" | "json";

const textFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.printf(({ timestamp, level, message, ...meta }) => {
    const rest = Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : "";
    return `${timestamp} [${level.toUpperCase()}] ${message}${rest}`;
  }),
);

const jsonFormat = winston.format.combine(winston.format.timestamp(), winston.format.json());

function pickFormat(format: string | undefined): winston.Logform.Format {
  return format?.trim() === "json" ? jsonFormat : textFormat;
}

/** 設定の読み込み後に呼ぶ。読み込み中のログも同じ形式になるよう、初期値も LOG_FORMAT から取る。 */
export function configureLogger(level: string, format: LogFormat = "text"): void {
  logger.level = level;
  logger.format = pickFormat(format);
}

export const logger = winston.createLogger({
  level: "info",
  format: pickFormat(process.env.LOG_FORMAT),
  transports: [new winston.transports.Console()],
});
