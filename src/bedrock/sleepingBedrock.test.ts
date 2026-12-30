import { createSocket } from "dgram";
import { SleepingBedrock } from "./sleepingBedrock";
import { DefaultSettings } from "../sleepingSettings";
import { Player } from "../sleepingTypes";

const clientLogger = {
  info: (_message: string) => undefined,
  warn: (_message: string) => undefined,
  error: (_message: string) => undefined,
  verbose: (_message: string) => undefined,
  debug: (_message: string) => undefined,
  silly: (_message: string) => undefined,
};

const getAvailablePort = async () => {
  const socket = createSocket("udp4");
  await new Promise<void>((resolve) => socket.bind(0, "127.0.0.1", resolve));
  const port = socket.address().port;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
};

test("handles RakNet discovery and disconnects before Bedrock login", async () => {
  const { ClientSocket } = await import("@jsprismarine/raknet");
  let resolvePlayer: (player: Player) => void = () => undefined;
  const playerConnected = new Promise<Player>((resolve) => {
    resolvePlayer = resolve;
  });
  const settings = {
    ...DefaultSettings,
    bedrockPort: await getAvailablePort(),
  };
  const listener = new SleepingBedrock(settings, resolvePlayer);
  const client = new ClientSocket(clientLogger);

  try {
    await listener.init();

    const ping = await client.ping("127.0.0.1", settings.bedrockPort);
    expect(ping.serverName.split(";")).toEqual([
      "MCPE",
      settings.serverName,
      "2225",
      "1.26.60",
      "0",
      String(settings.maxPlayers),
      String(ping.serverGuid),
      settings.serverName,
      "Survival",
      "1",
      String(settings.bedrockPort),
      String(settings.bedrockPort),
      "0",
      "0",
      "",
    ]);

    const disconnected = new Promise<void>((resolve) => {
      client.once("closeConnection", () => resolve());
    });
    const connection = client.connect("127.0.0.1", settings.bedrockPort);
    const player = await playerConnected;
    await disconnected;
    await connection;

    expect(player).toMatchObject({
      playerName: "A BedRock Player",
      realUser: false,
    });
  } finally {
    client.kill();
    await listener.close();
  }
});
