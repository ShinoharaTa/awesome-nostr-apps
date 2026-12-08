import { describe, expect, it } from "vitest";
import { resolveBotMode } from "../config/env.js";

describe("resolveBotMode", () => {
  it("未設定・空は dry-run", () => {
    expect(resolveBotMode(undefined)).toBe("dry-run");
    expect(resolveBotMode("")).toBe("dry-run");
  });

  it("live / dry-run を受け付ける（大文字・空白は無視）", () => {
    expect(resolveBotMode("live")).toBe("live");
    expect(resolveBotMode(" LIVE ")).toBe("live");
    expect(resolveBotMode("dry-run")).toBe("dry-run");
  });

  it("それ以外は起動を止める", () => {
    expect(() => resolveBotMode("true")).toThrow(/BOT_MODE/);
    expect(() => resolveBotMode("production")).toThrow(/BOT_MODE/);
  });
});
