import { afterEach, describe, expect, it, vi } from "vitest";
import { SwitchBotClient } from "../integrations/switchbot/index.js";

function createClient(): SwitchBotClient {
  return new SwitchBotClient({
    token: "token",
    secret: "secret",
    allowControl: true,
    testMode: true,
  });
}

function stubDevicesResponse(body: unknown): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ json: async () => ({ statusCode: 100, body }) })),
  );
}

describe("SwitchBotClient.getDevices", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("includes infrared remotes (via hub) with remoteType as deviceType", async () => {
    stubDevicesResponse({
      deviceList: [{ deviceId: "meter-1", deviceName: "温湿度計", deviceType: "Meter" }],
      infraredRemoteList: [
        { deviceId: "ir-light", deviceName: "ライト", remoteType: "Light", hubDeviceId: "hub-3" },
        {
          deviceId: "ir-aircon",
          deviceName: "エアコン",
          remoteType: "Air Conditioner",
          hubDeviceId: "hub-3",
        },
      ],
    });

    const devices = await createClient().getDevices();

    expect(devices).toEqual([
      { deviceId: "meter-1", deviceName: "温湿度計", deviceType: "Meter" },
      {
        deviceId: "ir-light",
        deviceName: "ライト",
        deviceType: "Light",
        infrared: true,
        hubDeviceId: "hub-3",
      },
      {
        deviceId: "ir-aircon",
        deviceName: "エアコン",
        deviceType: "Air Conditioner",
        infrared: true,
        hubDeviceId: "hub-3",
      },
    ]);
  });

  it("returns physical devices only when infraredRemoteList is absent", async () => {
    stubDevicesResponse({
      deviceList: [{ deviceId: "meter-1", deviceName: "温湿度計", deviceType: "Meter" }],
    });

    const devices = await createClient().getDevices();

    expect(devices).toEqual([{ deviceId: "meter-1", deviceName: "温湿度計", deviceType: "Meter" }]);
  });
});
