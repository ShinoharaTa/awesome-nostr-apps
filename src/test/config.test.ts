import { describe, expect, it } from "vitest";
import { applyEnvOverrides, deepMerge, resolveOverrideName } from "../config/schema.js";

describe("resolveOverrideName", () => {
  it("returns undefined when APP_ENV is unset (base config.ts only)", () => {
    expect(resolveOverrideName()).toBeUndefined();
    expect(resolveOverrideName("")).toBeUndefined();
    expect(resolveOverrideName("  ")).toBeUndefined();
  });

  it("builds a lowercased override filename from APP_ENV", () => {
    expect(resolveOverrideName("LOCAL")).toBe("config.local.ts");
    expect(resolveOverrideName("Production")).toBe("config.production.ts");
  });
});

describe("deepMerge", () => {
  it("recursively merges objects and overrides scalars", () => {
    const base = { a: 1, nested: { b: 2, c: 3 } };
    const merged = deepMerge(base, { nested: { b: 9 } });
    expect(merged).toEqual({ a: 1, nested: { b: 9, c: 3 } });
  });

  it("replaces arrays wholesale (does not concat)", () => {
    const base = { relays: ["wss://a", "wss://b"] };
    const merged = deepMerge(base, { relays: ["wss://x"] });
    expect(merged.relays).toEqual(["wss://x"]);
  });

  it("does not mutate the base object", () => {
    const base = { nested: { b: 2 } };
    deepMerge(base, { nested: { b: 9 } });
    expect(base.nested.b).toBe(2);
  });

  it("ignores undefined override values", () => {
    const base = { a: 1, b: 2 };
    const merged = deepMerge(base, { b: undefined });
    expect(merged).toEqual({ a: 1, b: 2 });
  });
});

describe("applyEnvOverrides", () => {
  const base = {
    logLevel: "info",
    relays: { subscribe: ["wss://a"], publish: ["wss://a"] },
    shinoemon: { enabled: true, home: { lightDeviceNames: ["あかり"], allowControl: true } },
  };

  it("環境変数が無ければそのまま", () => {
    const { config, applied } = applyEnvOverrides(base, {});
    expect(config).toEqual(base);
    expect(applied).toEqual([]);
  });

  it("APP_CONFIG をディープマージする（配列は置き換え）", () => {
    const { config, applied } = applyEnvOverrides(base, {
      APP_CONFIG: JSON.stringify({
        shinoemon: { home: { allowControl: false } },
        logLevel: "debug",
      }),
    });
    expect(config.logLevel).toBe("debug");
    expect(config.shinoemon?.home).toEqual({ lightDeviceNames: ["あかり"], allowControl: false });
    expect(applied).toEqual(["APP_CONFIG"]);
  });

  it("RELAYS_* は APP_CONFIG より後に効く", () => {
    const { config } = applyEnvOverrides(base, {
      APP_CONFIG: JSON.stringify({ relays: { subscribe: ["wss://x"], publish: ["wss://x"] } }),
      RELAYS_SUBSCRIBE: " wss://s1 , wss://s2 ",
    });
    expect(config.relays).toEqual({ subscribe: ["wss://s1", "wss://s2"], publish: ["wss://x"] });
  });

  it("壊れた JSON・オブジェクト以外は起動エラー", () => {
    expect(() => applyEnvOverrides(base, { APP_CONFIG: "{" })).toThrow(/APP_CONFIG/);
    expect(() => applyEnvOverrides(base, { APP_CONFIG: "[]" })).toThrow(/object/);
  });

  it("リレーを空にする上書きは起動エラー", () => {
    expect(() =>
      applyEnvOverrides(base, { APP_CONFIG: JSON.stringify({ relays: { subscribe: "x" } }) }),
    ).toThrow(/relays/);
  });
});
