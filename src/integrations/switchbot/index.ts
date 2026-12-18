import crypto from "node:crypto";
import { endpoints } from "../../config/endpoints.js";
import { logger } from "../../core/logger.js";

export interface SwitchBotDevice {
  deviceId: string;
  deviceName: string;
  deviceType: string;
  /** 赤外線リモコン（ハブ3 等を経由）なら true。status 取得は不可。 */
  infrared?: boolean;
  /** 赤外線リモコンが経由するハブのデバイスID */
  hubDeviceId?: string;
}

/** /devices の赤外線リモコン項目。deviceType ではなく remoteType を持つ。 */
interface InfraredRemote {
  deviceId: string;
  deviceName: string;
  remoteType: string;
  hubDeviceId?: string;
}

export interface SwitchBotConfig {
  token: string;
  secret: string;
  /** 実デバイス操作 (turnOn/turnOff 等) を許可するか */
  allowControl: boolean;
  testMode: boolean;
}

/**
 * SwitchBot Open API v1.1 クライアント。
 * 出自: NostrIot の SwitchBot.js。デバイス操作は allowControl が true のときのみ。
 */
export class SwitchBotClient {
  constructor(private readonly config: SwitchBotConfig) {}

  get allowControl(): boolean {
    return this.config.allowControl;
  }

  private authHeaders(): Record<string, string> {
    const t = Date.now().toString();
    const nonce = crypto.randomUUID();
    const sign = crypto
      .createHmac("sha256", this.config.secret)
      .update(Buffer.from(this.config.token + t + nonce, "utf-8"))
      .digest("base64");
    return {
      Authorization: this.config.token,
      sign,
      nonce,
      t,
      "Content-Type": "application/json",
    };
  }

  async getDevices(): Promise<SwitchBotDevice[]> {
    try {
      const res = await fetch(`${endpoints.switchbot()}/devices`, { headers: this.authHeaders() });
      const data = (await res.json()) as {
        body?: { deviceList?: SwitchBotDevice[]; infraredRemoteList?: InfraredRemote[] };
      };
      const physical = data.body?.deviceList ?? [];
      // ハブ3 等を経由する赤外線リモコン（ライト・エアコン等）。remoteType を deviceType 扱いにする。
      const infrared: SwitchBotDevice[] = (data.body?.infraredRemoteList ?? []).map((remote) => ({
        deviceId: remote.deviceId,
        deviceName: remote.deviceName,
        deviceType: remote.remoteType,
        infrared: true,
        hubDeviceId: remote.hubDeviceId,
      }));
      return [...physical, ...infrared];
    } catch (error) {
      logger.error("SwitchBot getDevices failed", { error: String(error) });
      return [];
    }
  }

  async getStatus(deviceId: string): Promise<Record<string, unknown> | null> {
    try {
      const res = await fetch(`${endpoints.switchbot()}/devices/${deviceId}/status`, {
        headers: this.authHeaders(),
      });
      const data = (await res.json()) as { body?: Record<string, unknown> };
      return data.body ?? null;
    } catch (error) {
      logger.error("SwitchBot getStatus failed", { error: String(error) });
      return null;
    }
  }

  /**
   * デバイスにコマンドを送る。allowControl が false の場合は実行しない。
   */
  async sendCommand(deviceId: string, command: string, parameter = "default"): Promise<boolean> {
    if (!this.config.allowControl) {
      logger.warn("SwitchBot control disabled (SWITCH_BOT_ALLOW_CONTROL=false)", { command });
      return false;
    }
    if (this.config.testMode) {
      logger.info("[TEST_MODE] switchbot command skipped", { deviceId, command });
      return true;
    }
    try {
      const res = await fetch(`${endpoints.switchbot()}/devices/${deviceId}/commands`, {
        method: "POST",
        headers: this.authHeaders(),
        body: JSON.stringify({ command, parameter, commandType: "command" }),
      });
      return res.ok;
    } catch (error) {
      logger.error("SwitchBot sendCommand failed", { error: String(error) });
      return false;
    }
  }
}
