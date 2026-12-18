import { type Server, createServer } from "node:http";
import { type HeartbeatState, checkHeartbeat } from "./heartbeat.js";
import { logger } from "./logger.js";

/**
 * 死活確認用の HTTP サーバー。Bot は受信ポートを必要としないので、これだけを開ける。
 * - GET /healthz: heartbeat の判定が healthy なら 200、そうでなければ 503。本文は JSON
 * それ以外のパスは 404。秘密は返さない（モード・接続数・時刻だけ）。
 */
export interface HealthResponse {
  status: 200 | 503;
  body: {
    status: "ok" | "unhealthy";
    reason: string | null;
    heartbeat: HeartbeatState | null;
  };
}

export function healthResponse(state: HeartbeatState | null, now: number): HealthResponse {
  if (!state) {
    return {
      status: 503,
      body: { status: "unhealthy", reason: "not started yet", heartbeat: null },
    };
  }
  const reason = checkHeartbeat(state, now);
  return {
    status: reason ? 503 : 200,
    body: { status: reason ? "unhealthy" : "ok", reason, heartbeat: state },
  };
}

export function startHttpServer(options: {
  host: string;
  port: number;
  current: () => HeartbeatState | null;
}): Server {
  const server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    if (req.method === "GET" && path === "/healthz") {
      const { status, body } = healthResponse(options.current(), Date.now());
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found\n");
  });
  server.on("error", (error) => {
    // ポートが使えなくても Bot 本体は止めない（死活確認ができなくなるだけ）
    logger.error("health server error", { error: String(error) });
  });
  server.listen(options.port, options.host, () => {
    logger.info("Health server listening", { host: options.host, port: options.port });
  });
  return server;
}
