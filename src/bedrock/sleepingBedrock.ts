import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
  KeyObject,
} from "crypto";
import { createSocket, RemoteInfo, Socket } from "dgram";
import { existsSync, readFileSync, writeFileSync } from "fs";
import {
  createServer as createHttpServer,
  IncomingMessage,
  Server as HttpServer,
  ServerResponse,
} from "http";
import { join } from "path";
import {
  Server as NetherNetServer,
  SignalStructure,
  SignalType,
} from "nethernet";
import { ISleepingServer } from "../sleepingServerInterface";
import { Player, PlayerConnectionCallBackType } from "../sleepingTypes";
import { Settings } from "../sleepingSettings";
import { getLogger, LoggerType } from "../sleepingLogger";
import {
  createConnectionAccepted,
  createDisconnectFrameSet,
  createOpenConnectionReply1,
  createOpenConnectionReply2,
  createPong,
  writeAck,
} from "./sleepingBedrockProtocol";
import { BedrockPacket, parseBedrockDatagram } from "./sleepingBedrockParser";

type RakNetSession = {
  outputSequenceNumber: number;
  outputReliableIndex: number;
  outputOrderingIndex: number;
};

const MaxNetherNetOfferSize = 64 * 1024;
const NetherNetAnswerTimeoutMs = 15_000;

export class SleepingBedrock implements ISleepingServer {
  private settings: Settings;
  private playerConnectionCallBack: PlayerConnectionCallBackType;
  private logger: LoggerType;
  private server?: Socket;
  private netherNetServer?: NetherNetServer;
  private httpServer?: HttpServer;
  private netherNetIdentity: KeyObject;
  private readonly serverGuid = randomBytes(8).readBigUInt64BE();
  private sessions = new Map<string, RakNetSession>();

  constructor(
    settings: Settings,
    playerConnectionCallBack: PlayerConnectionCallBackType,
    identityPath = join(process.cwd(), "nethernet-identity.pem"),
  ) {
    this.logger = getLogger();
    this.settings = settings;
    this.playerConnectionCallBack = playerConnectionCallBack;
    this.netherNetIdentity = loadOrCreateIdentity(identityPath);
  }

  init = async () => {
    this.logger.info(`[BedRock] Starting on ${this.settings.bedrockPort}`);
    this.server = createSocket("udp4");
    this.server.on("message", (message, remote) =>
      this.onMessage(message, remote),
    );
    this.server.on("error", (error) => {
      this.logger.error("[BedRock] Socket error", error);
    });

    this.netherNetServer = new NetherNetServer({ webrtcBackend: "werift" });
    this.netherNetServer.on("openConnection", () => {
      this.logger.info("[BedRock] A player connected over NetherNet");
      this.playerConnectionCallBack(Player.bedrock());
    });
    this.netherNetServer.on("closeConnection", (_connectionId, reason) => {
      this.logger.silly(`[BedRock] NetherNet connection closed: ${reason}`);
    });
    this.httpServer = createHttpServer(
      { requestTimeout: 10_000, headersTimeout: 5_000, keepAliveTimeout: 0 },
      (request, response) => {
        void this.handleNetherNetRequest(request, response);
      },
    );
    this.httpServer.on("error", (error) => {
      this.logger.error("[BedRock] NetherNet signaling error", error);
    });

    await new Promise<void>((resolve, reject) => {
      this.server?.once("listening", resolve);
      this.server?.once("error", reject);
      this.server?.bind(this.settings.bedrockPort, "0.0.0.0");
    }).catch((error) => {
      this.logger.error("[BedRock] Init error", error);
    });

    await new Promise<void>((resolve, reject) => {
      this.httpServer?.once("error", reject);
      this.httpServer?.listen(this.settings.bedrockPort, "0.0.0.0", resolve);
    }).catch((error) => {
      this.logger.error("[BedRock] NetherNet signaling init error", error);
    });
  };

  onMessage = (message: Buffer, remote: RemoteInfo) => {
    try {
      const packet = parseBedrockDatagram(message);
      if (!packet) {
        return;
      }

      switch (packet.type) {
        case "ping":
          this.handlePing(packet, remote);
          break;
        case "open_connection_request_1":
          this.send(
            createOpenConnectionReply1(this.serverGuid, packet.mtuSize),
            remote,
          );
          break;
        case "open_connection_request_2":
          this.handleOpenConnectionRequest2(packet.mtuSize, remote);
          break;
        case "frame_set":
          this.handleFrameSet(packet, remote);
          break;
      }
    } catch {
      // Ignore malformed and unsupported datagrams.
    }
  };

  private handlePing(
    packet: Extract<BedrockPacket, { type: "ping" }>,
    remote: RemoteInfo,
  ) {
    this.send(
      createPong(
        packet.timestamp,
        this.serverGuid,
        this.settings.serverName,
        this.settings.maxPlayers,
        this.settings.bedrockPort ?? 0,
      ),
      remote,
    );
  }

  private async handleNetherNetRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ) {
    const path = (request.url ?? "").split("?", 1)[0];
    if (request.method === "GET" && path === "/v1/join") {
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(this.getNetherNetStatus()));
      return;
    }

    if (request.method !== "POST" || !/^\/v1\/join\/[^/]+$/.test(path)) {
      response
        .writeHead(404, { "Content-Type": "text/plain" })
        .end("Not Found");
      return;
    }

    try {
      const offer = await readNetherNetOffer(request);
      const server = this.netherNetServer;
      if (!server) {
        response.writeHead(503).end("NetherNet is unavailable");
        return;
      }

      let connectionId = randomBytes(8).readBigUInt64BE();
      while (server.connections.has(connectionId)) {
        connectionId = randomBytes(8).readBigUInt64BE();
      }

      let settled = false;
      const finish = (status: number, body: string) => {
        if (settled || response.writableEnded) return;
        settled = true;
        clearTimeout(timeout);
        response
          .writeHead(status, {
            "Content-Type": status === 200 ? "application/sdp" : "text/plain",
          })
          .end(body);
      };
      const timeout = setTimeout(() => {
        server.connections.get(connectionId)?.close("Signaling timed out");
        finish(504, "Timed out waiting for answer");
      }, NetherNetAnswerTimeoutMs);
      const signal = new SignalStructure(
        SignalType.ConnectRequest,
        connectionId,
        offer,
        server.networkId,
      );

      await server.handleOffer(signal, (reply) => {
        if (reply.type === SignalType.ConnectResponse) {
          void addNetherNetIdentity(reply.data, this.netherNetIdentity)
            .then((answer) => finish(200, answer))
            .catch((error: unknown) => {
              this.logger.error(
                "[BedRock] Could not sign NetherNet answer",
                error,
              );
              finish(500, "Could not sign NetherNet answer");
            });
        } else if (reply.type === SignalType.ConnectError) {
          finish(400, reply.data);
        }
      });
    } catch (error) {
      const status =
        error instanceof Error &&
        error.message === "NetherNet offer is too large"
          ? 413
          : 400;
      response
        .writeHead(status, { "Content-Type": "text/plain" })
        .end(
          error instanceof Error ? error.message : "Invalid NetherNet offer",
        );
    }
  }

  private getNetherNetStatus() {
    return {
      name: this.settings.serverName,
      protocol: 2193,
      version: "1.26.51",
      level: "Bedrock level",
      players: this.netherNetServer?.connections.size ?? 0,
      maxPlayers: this.settings.maxPlayers,
      gameType: 0,
    };
  }

  private handleOpenConnectionRequest2(mtuSize: number, remote: RemoteInfo) {
    this.sessions.set(this.getSessionKey(remote), {
      outputSequenceNumber: 0,
      outputReliableIndex: 0,
      outputOrderingIndex: 0,
    });
    this.send(
      createOpenConnectionReply2(this.serverGuid, remote, mtuSize),
      remote,
    );
  }

  private handleFrameSet(
    packet: Extract<BedrockPacket, { type: "frame_set" }>,
    remote: RemoteInfo,
  ) {
    const key = this.getSessionKey(remote);
    const session = this.sessions.get(key);
    if (!session) {
      return;
    }

    this.send(writeAck(packet.sequenceNumber), remote);
    for (const controlPacket of packet.packets) {
      switch (controlPacket.type) {
        case "connection_request":
          this.send(
            createConnectionAccepted(
              remote,
              controlPacket.timestamp,
              BigInt(Date.now()),
              session.outputSequenceNumber++,
              session.outputReliableIndex++,
              session.outputOrderingIndex++,
            ),
            remote,
          );
          break;
        case "new_incoming_connection":
          this.disconnectClient(key, session, remote);
          return;
      }
    }
  }

  private disconnectClient(
    key: string,
    session: RakNetSession,
    remote: RemoteInfo,
  ) {
    this.send(
      createDisconnectFrameSet(
        session.outputSequenceNumber++,
        session.outputReliableIndex++,
        session.outputOrderingIndex++,
      ),
      remote,
    );
    this.sessions.delete(key);
    this.logger.info(
      `[BedRock] A player connected ${this.settings.hideIpInLogs ? "" : remote.address}`,
    );
    this.playerConnectionCallBack(Player.bedrock());
  }

  private send(message: Buffer, remote: RemoteInfo) {
    this.server?.send(message, remote.port, remote.address);
  }

  private getSessionKey(remote: RemoteInfo) {
    return `${remote.address}:${remote.port}`;
  }

  close = async () => {
    this.logger.info(`[BedRock] Closing...`);
    const server = this.server;
    this.server = undefined;
    this.sessions.clear();
    this.netherNetServer?.close();
    this.netherNetServer = undefined;
    const httpServer = this.httpServer;
    this.httpServer = undefined;
    if (httpServer?.listening) {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
        httpServer.closeAllConnections();
      });
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
}

const loadOrCreateIdentity = (identityPath: string) => {
  if (existsSync(identityPath)) {
    return createPrivateKey(readFileSync(identityPath));
  }

  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "secp384r1" });
  writeFileSync(
    identityPath,
    privateKey.export({ type: "pkcs8", format: "pem" }),
    {
      mode: 0o600,
    },
  );
  return privateKey;
};

const readNetherNetOffer = async (request: IncomingMessage) => {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += buffer.length;
    if (size > MaxNetherNetOfferSize) {
      throw new Error("NetherNet offer is too large");
    }
    chunks.push(buffer);
  }

  const offer = Buffer.concat(chunks).toString("utf8");
  if (!offer.trim()) throw new Error("Missing NetherNet offer");
  return offer;
};

const addNetherNetIdentity = async (
  description: string,
  privateKey: KeyObject,
) => {
  const fingerprints = [
    ...description.matchAll(/^a=fingerprint:(\S+)\s+(\S+)/gm),
  ].map(([, algorithm, digest]) => ({ algorithm, digest }));
  if (fingerprints.length === 0) {
    throw new Error("NetherNet answer has no DTLS fingerprint");
  }

  const publicKey = createPublicKey(privateKey);
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "ES384" })).toString(
    "base64url",
  );
  const payload = Buffer.from(
    JSON.stringify({
      exp: now + 60,
      iat: now,
      cpk: publicKey.export({ format: "jwk" }),
    }),
  ).toString("base64url");
  const tokenInput = `${header}.${payload}`;
  const tokenSignature = cryptoSign("sha384", Buffer.from(tokenInput), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
  const token = `${tokenInput}.${tokenSignature}`;

  const fingerprintPayload = Buffer.from(
    JSON.stringify({ fingerprint: fingerprints }),
  ).toString("base64url");
  const fingerprintInput = `${header}.${fingerprintPayload}`;
  const fingerprintSignature = cryptoSign(
    "sha384",
    Buffer.from(fingerprintInput),
    { key: privateKey, dsaEncoding: "ieee-p1363" },
  ).toString("base64url");
  const assertion = JSON.stringify({
    fingerprints: `${header}..${fingerprintSignature}`,
    token,
  });
  const identity = Buffer.from(
    JSON.stringify({
      assertion,
      idp: { domain: "self", protocol: "default" },
    }),
  ).toString("base64");
  const lines = description
    .split(/\r?\n/)
    .filter((line) => !line.startsWith("a=identity:"));
  const mediaLine = lines.findIndex((line) => line.startsWith("m="));
  const identityLine = `a=identity:${identity}`;
  if (mediaLine < 0) lines.push(identityLine);
  else lines.splice(mediaLine, 0, identityLine);
  return lines.join(description.includes("\r\n") ? "\r\n" : "\n");
};
