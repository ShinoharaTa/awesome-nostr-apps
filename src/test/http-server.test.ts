import { afterEach, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { HeartbeatState } from "../core/heartbeat.js";
import { healthResponse, startHttpServer } from "../core/http-server.js";

const state: HeartbeatState = {
  at: "2026-12-18T00:00:00.000Z",
  startedAt: "2026-12-18T00:00:00.000Z",
  mode: "dry-run",
  relaysConnected: 1,
  relaysTotal: 5,
  lastEventAt: null,
};
const t0 = Date.parse(state.at);

describe("healthResponse", () => {
  it("起動前は 503", () => {
    expect(healthResponse(null, t0).status).toBe(503);
  });

  it("healthy なら 200", () => {
    const res = healthResponse(state, t0 + 10_000);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
  });

  it("古ければ 503 と理由", () => {
    const res = healthResponse(state, t0 + 200_000);
    expect(res.status).toBe(503);
    expect(res.body.reason).toMatch(/stale/);
  });
});

describe("startHttpServer", () => {
  let server: Server | undefined;
  afterEach(() => {
    server?.close();
  });

  it("/healthz を返し、それ以外は 404", async () => {
    server = startHttpServer({
      host: "127.0.0.1",
      port: 0,
      current: () => ({ ...state, at: new Date().toISOString() }),
    });
    await new Promise((resolve) => server?.once("listening", resolve));
    const { port } = server.address() as AddressInfo;

    const ok = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { status: string }).status).toBe("ok");

    const missing = await fetch(`http://127.0.0.1:${port}/`);
    expect(missing.status).toBe(404);
  });
});
