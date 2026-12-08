/**
 * Docker の HEALTHCHECK から呼ぶ。状態ファイル（STATE_DIR/heartbeat.json）を読み、
 * 新しくてリレーにつながっていれば exit 0、それ以外は理由を出して exit 1。
 * 設定や .env は読まない（秘密を扱わない・速く終わる）。
 */
import { checkHeartbeat, readHeartbeat } from "./core/heartbeat.js";

const stateDir = process.env.STATE_DIR?.trim() || "./data";

try {
  const reason = checkHeartbeat(readHeartbeat(stateDir), Date.now());
  if (reason) {
    console.error(`unhealthy: ${reason}`);
    process.exit(1);
  }
  process.exit(0);
} catch (error) {
  console.error(`unhealthy: cannot read heartbeat: ${String(error)}`);
  process.exit(1);
}
