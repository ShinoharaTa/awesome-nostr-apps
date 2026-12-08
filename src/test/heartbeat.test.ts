import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  type HeartbeatState,
  checkHeartbeat,
  readHeartbeat,
  writeHeartbeat,
} from "../core/heartbeat.js";

const base: HeartbeatState = {
  at: "2026-12-08T00:00:00.000Z",
  startedAt: "2026-12-08T00:00:00.000Z",
  mode: "dry-run",
  relaysConnected: 2,
  relaysTotal: 5,
  lastEventAt: null,
};
const t0 = Date.parse(base.at);

describe("checkHeartbeat", () => {
  it("新しくてリレーにつながっていれば healthy", () => {
    expect(checkHeartbeat(base, t0 + 30_000)).toBeNull();
  });

  it("90 秒より古ければ stale", () => {
    expect(checkHeartbeat(base, t0 + 91_000)).toMatch(/stale/);
  });

  it("全リレーが切れていれば unhealthy", () => {
    expect(checkHeartbeat({ ...base, relaysConnected: 0 }, t0)).toMatch(/disconnected/);
  });

  it("まだ接続先が無い（total=0）なら接続数では落とさない", () => {
    expect(checkHeartbeat({ ...base, relaysConnected: 0, relaysTotal: 0 }, t0)).toBeNull();
  });

  it("時刻が壊れていれば unhealthy", () => {
    expect(checkHeartbeat({ ...base, at: "x" }, t0)).toMatch(/invalid/);
  });
});

describe("writeHeartbeat / readHeartbeat", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("書いた内容を読める（ディレクトリが無ければ作る）", () => {
    dir = mkdtempSync(join(tmpdir(), "hb-"));
    const stateDir = join(dir, "nested");
    writeHeartbeat(stateDir, base);
    expect(readHeartbeat(stateDir)).toEqual(base);
  });
});
