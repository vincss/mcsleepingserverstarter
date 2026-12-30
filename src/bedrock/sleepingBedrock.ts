import type {
  RakNetListener as RakNetListenerType,
  RakNetSession,
} from "@jsprismarine/raknet" with { "resolution-mode": "import" };
import { ISleepingServer } from "../sleepingServerInterface";
import { Player, PlayerConnectionCallBackType } from "../sleepingTypes";
import { Settings } from "../sleepingSettings";
import { getLogger, LoggerType } from "../sleepingLogger";

export class SleepingBedrock implements ISleepingServer {
  private settings: Settings;
  private playerConnectionCallBack: PlayerConnectionCallBackType;
  private logger: LoggerType;
  private server?: RakNetListenerType;

  constructor(
    settings: Settings,
    playerConnectionCallBack: PlayerConnectionCallBackType,
  ) {
    this.logger = getLogger();
    this.settings = settings;
    this.playerConnectionCallBack = playerConnectionCallBack;
  }

  init = async () => {
    this.logger.info(`[BedRock] Starting on ${this.settings.bedrockPort}`);
    const { RakNetListener, ServerName } = await import("@jsprismarine/raknet");
    const serverName = new ServerName(
      {
        getConfig: () => ({
          getMotd: () => this.settings.serverName,
          getGamemode: () => "Survival",
          getMaxPlayers: () => this.settings.maxPlayers,
        }),
      },
      { protocolVersion: 2225, minecraftVersions: ["1.26.60"] },
    );
    serverName.setName(this.settings.serverName);
    serverName.setPortV6(this.settings.bedrockPort ?? 19132);

    this.server = new RakNetListener(
      this.settings.maxPlayers,
      false,
      serverName,
      {
        info: (message: string) => this.logger.info(message),
        warn: (message: string) => this.logger.warn(message),
        error: (message: string) => this.logger.error(message),
        verbose: (message: string) => this.logger.info(message),
        debug: (message: string) => this.logger.info(message),
        silly: (message: string) => this.logger.silly(message),
      },
    );
    this.server.on("openConnection", (session: RakNetSession) =>
      this.onConnection(session),
    );
    const server = this.server;
    await new Promise<void>((resolve, reject) => {
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      const onError = (error: Error) => {
        server.off("listening", onListening);
        reject(error);
      };
      server.once("listening", onListening);
      server.once("error", onError);
      server.start("0.0.0.0", this.settings.bedrockPort ?? 19132);
    }).catch((error: unknown) => {
      this.logger.error("[BedRock] Init error", error);
      server.kill();
      this.server = undefined;
      throw error;
    });
    server.on("error", (error: Error) => {
      this.logger.error("[BedRock] Socket error", error);
    });
  };

  private onConnection(session: RakNetSession) {
    session.disconnect();
    this.logger.info(
      `[BedRock] A player connected ${this.settings.hideIpInLogs ? "" : session.rinfo.address}`,
    );
    this.playerConnectionCallBack(Player.bedrock());
  }

  close = async () => {
    this.logger.info(`[BedRock] Closing...`);
    this.server?.kill();
    this.server = undefined;
  };
}
