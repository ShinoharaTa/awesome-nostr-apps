import { describe, expect, it } from "vitest";
import { createIoTBot } from "../bots/shinoemon/iot/index.js";
import { createMonitorBot } from "../bots/monitor/index.js";
import type { BotClient, BotContext } from "../core/bot-handler.js";
import type { TempRangeChart } from "../integrations/amedas/chart.js";
import type { AmedasClient, AmedasObservation } from "../integrations/amedas/index.js";
import type { SwitchBotClient, SwitchBotDevice } from "../integrations/switchbot/index.js";
import { MockNostrClient, createMockEvent } from "./helpers/mock-client.js";

function ctxOf(client: MockNostrClient): BotContext {
  return { client: client as unknown as BotClient };
}

describe("IoTBot", () => {
  const home = {
    lightDeviceNames: ["まいへやライト"],
    allowControl: true,
  };
  // createMockEvent の既定 pubkey。ACL 許可鍵として使う。
  const ALLOWED = "a".repeat(64);

  it("does not react to salmon keywords", () => {
    const client = new MockNostrClient();
    const bot = createIoTBot({ switchBot: null, home, allowedPubkeys: [ALLOWED] });
    const event = createMockEvent({ content: "サーモン食べたい" });

    expect(bot.filter.matches(event, ctxOf(client))).toBe(false);
  });

  it("does not react to its own posts", () => {
    const client = new MockNostrClient();
    const bot = createIoTBot({ switchBot: null, home, allowedPubkeys: [ALLOWED] });
    const event = createMockEvent({ content: "サーモン", pubkey: client.getPublicKey() });

    expect(bot.filter.matches(event, ctxOf(client))).toBe(false);
  });

  it("ignores light commands when SwitchBot is not configured", () => {
    const client = new MockNostrClient();
    const bot = createIoTBot({ switchBot: null, home, allowedPubkeys: [ALLOWED] });
    const event = createMockEvent({
      content: "光あれ",
      tags: [["p", client.getPublicKey()]],
    });

    expect(bot.filter.matches(event, ctxOf(client))).toBe(false);
  });

  it("denies smart home commands from pubkeys not in the ACL", async () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "light-1", deviceName: "まいへやライト", deviceType: "Ceiling Light" },
    ]);
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      home,
      allowedPubkeys: ["b".repeat(64)],
    });
    const event = createMockEvent({ content: "光あれ" });

    expect(bot.filter.matches(event, ctxOf(client))).toBe(false);
    await bot.action.execute(event, ctxOf(client));

    expect(switchBot.commands).toEqual([]);
    expect(client.sent).toHaveLength(0);
  });

  it("denies all smart home commands when the ACL is empty", () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "meter-1", deviceName: "まいへや温湿度計", deviceType: "Meter" },
    ]);
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      home,
      allowedPubkeys: [],
    });

    expect(bot.filter.matches(createMockEvent({ content: "まいへや" }), ctxOf(client))).toBe(false);
  });

  it("rejects a stale 光あれ operation but still allows fresh reads", () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "light-1", deviceName: "まいへやライト", deviceType: "Ceiling Light" },
    ]);
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      home,
      allowedPubkeys: [ALLOWED],
    });
    const stale = createMockEvent({
      content: "光あれ",
      created_at: Math.floor(Date.now() / 1000) - 3600,
    });
    const freshRead = createMockEvent({
      content: "光ある？",
      created_at: Math.floor(Date.now() / 1000) - 3600,
    });

    expect(bot.filter.matches(stale, ctxOf(client))).toBe(false);
    expect(bot.filter.matches(freshRead, ctxOf(client))).toBe(true);
  });

  it("replies with room temperature and humidity for まいへや", async () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "meter-1", deviceName: "まいへや温湿度計", deviceType: "Meter" },
    ]);
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      home,
      allowedPubkeys: [ALLOWED],
    });
    const event = createMockEvent({ content: "まいへや" });

    expect(bot.filter.matches(event, ctxOf(client))).toBe(true);
    await bot.action.execute(event, ctxOf(client));

    expect(client.sent[0].content).toBe("🏠 部屋の現在の状況：\nまいへや温湿度計：23.4℃ / 56.0%");
  });

  it("appends AMeDAS weather to まいへや when configured", async () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "meter-1", deviceName: "まいへや温湿度計", deviceType: "Meter" },
    ]);
    const amedas = new MockAmedasClient([
      {
        stationId: "43241",
        stationName: "さいたま",
        time: "10:50",
        temperature: 27.2,
        humidity: 51,
        precipitation1h: 0,
        windSpeed: 0.7,
        windDirection: "南南西",
      },
    ]);
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      amedas: amedas as unknown as AmedasClient,
      home,
      allowedPubkeys: [ALLOWED],
    });

    await bot.action.execute(createMockEvent({ content: "まいへや" }), ctxOf(client));

    expect(client.sent[0].content).toBe(
      "🏠 部屋の現在の状況：\nまいへや温湿度計：23.4℃ / 56.0%\n" +
        "🌤 そとの様子（アメダス）：\nさいたま（10:50）：27.2℃ / 51.0% / 降水 0.0mm/h / 風 南南西 0.7m/s",
    );
  });

  it("appends temp range chart image after weather for まいへや", async () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "meter-1", deviceName: "まいへや温湿度計", deviceType: "Meter" },
    ]);
    const amedas = new MockAmedasClient([
      { stationId: "43241", stationName: "さいたま", time: "10:50", temperature: 27.2, humidity: 51 },
    ]);
    const chartUrl = "https://media.example/chart.png";
    const tempChart = {
      generate: async () => ({ url: chartUrl, imeta: ["imeta", `url ${chartUrl}`, "m image/png"] }),
    };
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      amedas: amedas as unknown as AmedasClient,
      tempChart: tempChart as unknown as TempRangeChart,
      home,
      allowedPubkeys: [ALLOWED],
    });

    await bot.action.execute(createMockEvent({ content: "まいへや" }), ctxOf(client));

    expect(client.sent[0].content).toBe(
      `🏠 部屋の現在の状況：\nまいへや温湿度計：23.4℃ / 56.0%\n🌤 そとの様子（アメダス）：\nさいたま（10:50）：27.2℃ / 51.0% / 降水 取得不可\n${chartUrl}`,
    );
    expect(client.sent[0].tags).toEqual([
      ["imeta", `url ${chartUrl}`, "m image/png"],
      ["r", chartUrl],
    ]);
  });

  it("posts text without image when chart generation fails", async () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "meter-1", deviceName: "まいへや温湿度計", deviceType: "Meter" },
    ]);
    const tempChart = { generate: async () => null };
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      tempChart: tempChart as unknown as TempRangeChart,
      home,
      allowedPubkeys: [ALLOWED],
    });

    await bot.action.execute(createMockEvent({ content: "まいへや" }), ctxOf(client));

    expect(client.sent[0].content).toBe("🏠 部屋の現在の状況：\nまいへや温湿度計：23.4℃ / 56.0%");
    expect(client.sent[0].tags).toBeUndefined();
  });

  it("keeps まいへや reply unchanged when AMeDAS fetch returns nothing", async () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "meter-1", deviceName: "まいへや温湿度計", deviceType: "Meter" },
    ]);
    const amedas = new MockAmedasClient([]);
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      amedas: amedas as unknown as AmedasClient,
      home,
      allowedPubkeys: [ALLOWED],
    });

    await bot.action.execute(createMockEvent({ content: "まいへや" }), ctxOf(client));

    expect(client.sent[0].content).toBe("🏠 部屋の現在の状況：\nまいへや温湿度計：23.4℃ / 56.0%");
  });

  it("orders room status by device name and skips unavailable values", async () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "meter-living", deviceName: "リビング温湿度", deviceType: "Meter" },
      { deviceId: "meter-rack-top", deviceName: "サーバーラック上部", deviceType: "Meter" },
      { deviceId: "meter-dead", deviceName: "取得不可センサー", deviceType: "Meter" },
    ]);
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      home,
      allowedPubkeys: [ALLOWED],
    });

    await bot.action.execute(createMockEvent({ content: "まいへや" }), ctxOf(client));

    expect(client.sent[0].content).toBe(
      "🏠 部屋の現在の状況：\nサーバーラック上部：25.4℃ / 74.0%\nリビング温湿度：25.1℃ / 74.0%",
    );
  });

  it("replies with light status for 光ある？", async () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "light-1", deviceName: "まいへやライト", deviceType: "Ceiling Light" },
    ]);
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      home,
      allowedPubkeys: [ALLOWED],
    });
    const event = createMockEvent({ content: "光ある？" });

    await bot.action.execute(event, ctxOf(client));

    expect(client.sent[0].content).toBe("まいへやライト: ついてる");
  });

  it("turns on configured lights for 光あれ！", async () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "light-1", deviceName: "まいへやライト", deviceType: "Ceiling Light" },
    ]);
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      home,
      allowedPubkeys: [ALLOWED],
    });
    const event = createMockEvent({ content: "光あれ！" });

    await bot.action.execute(event, ctxOf(client));

    expect(switchBot.commands).toEqual([{ deviceId: "light-1", command: "turnOn" }]);
    expect(client.sent[0].content).toBe("光あれ");
  });

  it("turns on lights for 光あれ without punctuation", async () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "light-1", deviceName: "まいへやライト", deviceType: "Ceiling Light" },
    ]);
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      home,
      allowedPubkeys: [ALLOWED],
    });

    await bot.action.execute(createMockEvent({ content: "光あれ" }), ctxOf(client));

    expect(switchBot.commands).toEqual([{ deviceId: "light-1", command: "turnOn" }]);
  });

  describe("light selection with infrared remotes", () => {
    const devices: SwitchBotDevice[] = [
      { deviceId: "ceiling", deviceName: "あかり", deviceType: "Ceiling Light" },
      { deviceId: "ir-light", deviceName: "寝室ライト", deviceType: "Light", infrared: true },
      {
        deviceId: "ir-aircon",
        deviceName: "エアコン",
        deviceType: "Air Conditioner",
        infrared: true,
      },
    ];

    it("turns on only the named light and leaves other lights and the aircon alone", async () => {
      const client = new MockNostrClient();
      const switchBot = new MockSwitchBotClient(devices);
      const bot = createIoTBot({
        switchBot: switchBot as unknown as SwitchBotClient,
        home: { lightDeviceNames: ["あかり"], allowControl: true },
        allowedPubkeys: [ALLOWED],
      });

      await bot.action.execute(createMockEvent({ content: "光あれ" }), ctxOf(client));

      expect(switchBot.commands).toEqual([{ deviceId: "ceiling", command: "turnOn" }]);
    });

    it("does not fall back to other lights when no device matches the configured names", async () => {
      const client = new MockNostrClient();
      const switchBot = new MockSwitchBotClient(devices);
      const bot = createIoTBot({
        switchBot: switchBot as unknown as SwitchBotClient,
        home: { lightDeviceNames: ["ライト"], allowControl: true },
        allowedPubkeys: [ALLOWED],
      });

      await bot.action.execute(createMockEvent({ content: "光あれ" }), ctxOf(client));

      expect(switchBot.commands).toEqual([]);
      expect(client.sent[0].content).toBe("点灯するライトが見つかりませんでした");
    });

    it("selects light-type devices (including infrared) when no names are configured", async () => {
      const client = new MockNostrClient();
      const switchBot = new MockSwitchBotClient(devices);
      const bot = createIoTBot({
        switchBot: switchBot as unknown as SwitchBotClient,
        home: { lightDeviceNames: [], allowControl: true },
        allowedPubkeys: [ALLOWED],
      });

      await bot.action.execute(createMockEvent({ content: "光あれ" }), ctxOf(client));

      expect(switchBot.commands).toEqual([
        { deviceId: "ceiling", command: "turnOn" },
        { deviceId: "ir-light", command: "turnOn" },
      ]);
    });
  });

  it("matches commands in mention-prefixed content", async () => {
    const client = new MockNostrClient();
    const switchBot = new MockSwitchBotClient([
      { deviceId: "light-1", deviceName: "まいへやライト", deviceType: "Ceiling Light" },
    ]);
    const bot = createIoTBot({
      switchBot: switchBot as unknown as SwitchBotClient,
      home,
      allowedPubkeys: [ALLOWED],
    });
    const event = createMockEvent({ content: "nostr:npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq 光ある？" });

    expect(bot.filter.matches(event, ctxOf(client))).toBe(true);
    await bot.action.execute(event, ctxOf(client));

    expect(client.sent[0].content).toBe("まいへやライト: ついてる");
  });
});

class MockSwitchBotClient {
  readonly commands: Array<{ deviceId: string; command: string }> = [];

  constructor(
    private readonly devices: SwitchBotDevice[],
    readonly allowControl = true,
  ) {}

  async getDevices(): Promise<SwitchBotDevice[]> {
    return this.devices;
  }

  async getStatus(deviceId: string): Promise<Record<string, unknown> | null> {
    if (deviceId === "meter-rack-top") return { temperature: 25.4, humidity: 74 };
    if (deviceId === "meter-living") return { temperature: 25.1, humidity: 74 };
    if (deviceId === "meter-dead") return {};
    if (deviceId.startsWith("meter")) return { temperature: 23.4, humidity: 56 };
    if (deviceId.startsWith("light")) return { power: "on" };
    return null;
  }

  async sendCommand(deviceId: string, command: string): Promise<boolean> {
    this.commands.push({ deviceId, command });
    return true;
  }
}

class MockAmedasClient {
  constructor(private readonly observations: AmedasObservation[]) {}

  async getLatestAll(): Promise<AmedasObservation[]> {
    return this.observations;
  }
}

describe("MonitorBot", () => {
  it("is disabled without a webhook URL", () => {
    const bot = createMonitorBot({
      keywords: ["緊急"],
      npubs: [],
      mentionNpubs: [],
      testMode: true,
    });
    expect(bot.enabled).toBe(false);
  });

  it("matches configured keywords", () => {
    const client = new MockNostrClient();
    const bot = createMonitorBot({
      webhookUrl: "https://discord.example/webhook",
      keywords: ["緊急"],
      npubs: [],
      mentionNpubs: [],
      testMode: true,
    });
    const hit = createMockEvent({ content: "これは緊急です" });
    const miss = createMockEvent({ content: "ふつうの投稿" });

    expect(bot.filter.matches(hit, ctxOf(client))).toBe(true);
    expect(bot.filter.matches(miss, ctxOf(client))).toBe(false);
  });
});
