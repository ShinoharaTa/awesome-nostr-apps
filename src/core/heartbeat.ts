import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { logger } from "./logger.js";

/**
 * コンテナの HEALTHCHECK 用に、生存情報を状態ファイルへ定期的に書く。
 * HTTP を開けない常駐 Bot なので、ファイルの更新時刻と中身で死活を判定する
 * （判定は src/healthcheck.ts）。状態はこのファイルだけで、消えても次の書き込みで戻る。
 */
export interface HeartbeatState {
  /** 最後に書いた時刻 (ISO8601) */
  at: string;
  startedAt: string;
  mode: "dry-run" | "live";
  relaysConnected: number;
  relaysTotal: number;
  /** 最後に kind:1 を受信した時刻。未受信なら null */
  lastEventAt: string | null;
}

export const HEARTBEAT_FILE = "heartbeat.json";
export const HEARTBEAT_INTERVAL_MS = 30_000;

export function heartbeatPath(stateDir: string): string {
  return join(stateDir, HEARTBEAT_FILE);
}

export function writeHeartbeat(stateDir: string, state: HeartbeatState): void {
  mkdirSync(stateDir, { recursive: true });
  const target = heartbeatPath(stateDir);
  const tmp = `${target}.tmp`;
  // 書きかけを読まれないよう、一時ファイルに書いてから rename する
  writeFileSync(tmp, `${JSON.stringify(state)}\n`);
  renameSync(tmp, target);
}

export function readHeartbeat(stateDir: string): HeartbeatState {
  return JSON.parse(readFileSync(heartbeatPath(stateDir), "utf8")) as HeartbeatState;
}

/** 接続数が 0 でも、これより新しい受信があれば聞こえているとみなす */
export const RECENT_EVENT_MS = 5 * 60_000;

/**
 * 判定: 最終書き込みが maxAgeMs 以内で、リレーに 1 本以上つながっていれば healthy。
 * nostr-tools は再接続に一度失敗したリレーを接続一覧から外し、復帰後も戻さないことがある。
 * そのため接続数が 0 でも、直近 RECENT_EVENT_MS 以内に受信していれば healthy とする。
 * 理由を文字列で返す（healthy なら null）。
 */
export function checkHeartbeat(
  state: HeartbeatState,
  now: number,
  maxAgeMs = HEARTBEAT_INTERVAL_MS * 3,
): string | null {
  const age = now - Date.parse(state.at);
  if (!Number.isFinite(age)) return "heartbeat has invalid timestamp";
  if (age > maxAgeMs) return `heartbeat is stale (${Math.round(age / 1000)}s old)`;
  if (state.relaysTotal > 0 && state.relaysConnected === 0) {
    const lastEvent = state.lastEventAt ? Date.parse(state.lastEventAt) : Number.NaN;
    if (Number.isFinite(lastEvent) && now - lastEvent <= RECENT_EVENT_MS) return null;
    return "all relays disconnected and no recent events";
  }
  return null;
}

export class Heartbeat {
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly startedAt = new Date().toISOString();
  private readonly stuck = new StuckDetector();

  /**
   * onStuck: 接続 0 本かつ受信なしが STUCK_RESUBSCRIBE_MS 続くたびに呼ぶ。
   * nostr-tools は起動時の初回接続に失敗したリレーへ再接続しないので、
   * 呼び出し側で購読を張り直す（#5）。プロセスは終了しない
   * （LXC では PID 1 が終わると CT ごと止まり、自動では起き上がらないため）。
   */
  constructor(
    private readonly stateDir: string,
    private readonly collect: () => Omit<HeartbeatState, "at" | "startedAt">,
    private readonly onStuck?: (reason: string) => void,
  ) {}

  start(): void {
    this.beat();
    this.timer = setInterval(() => this.beat(), HEARTBEAT_INTERVAL_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * いまの状態（HTTP の /healthz 用）。問い合わせのたびに測り直す。
   * 起動前（start() 前）は null。
   */
  current(): HeartbeatState | null {
    if (!this.timer) return null;
    return { at: new Date().toISOString(), startedAt: this.startedAt, ...this.collect() };
  }

  private beat(): void {
    const now = Date.now();
    const state: HeartbeatState = {
      at: new Date(now).toISOString(),
      startedAt: this.startedAt,
      ...this.collect(),
    };
    try {
      writeHeartbeat(this.stateDir, state);
    } catch (error) {
      // 書けないと HEALTHCHECK が unhealthy になる。本体は止めない。
      logger.error("heartbeat write failed", { dir: this.stateDir, error: String(error) });
    }

    const reason = checkHeartbeat(state, now);
    if (this.stuck.update(reason, now) && reason) {
      this.onStuck?.(reason);
    }
  }
}

/** 接続 0 本かつ受信なしがこれだけ続いたら、聞こえないまま残っているとみなして購読を張り直す */
export const STUCK_RESUBSCRIBE_MS = 5 * 60_000;

/**
 * unhealthy（接続なし・受信なし）が続いている時間を数える。
 * limitMs 続くたびに true を返す（張り直しても戻らなければ、また limitMs 後に true）。
 * healthy に戻ったらリセット。
 */
export class StuckDetector {
  private since: number | null = null;

  constructor(private readonly limitMs = STUCK_RESUBSCRIBE_MS) {}

  update(reason: string | null, now: number): boolean {
    if (!reason) {
      this.since = null;
      return false;
    }
    this.since ??= now;
    if (now - this.since >= this.limitMs) {
      this.since = now;
      return true;
    }
    return false;
  }
}
