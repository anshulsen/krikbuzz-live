import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { parseSince } from "../routes/matches.js";
import { isAllowedRequestOrigin } from "../config/cors.js";
import type { MatchEventSource } from "./match-data.js";
import { MatchHub } from "./match-hub.js";

function reject(socket: Duplex, status: number, message: string) {
  const body = `${message}\n`;
  socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`);
  socket.destroy();
}

export function installMatchWebSocket(server: Server, source: MatchEventSource, hub: MatchHub, options: { allowedOrigins?: readonly string[]; environment?: string } = {}) {
  const allowedOrigins = options.allowedOrigins ?? [];
  const environment = options.environment ?? "development";
  const wss = new WebSocketServer({ noServer: true, clientTracking: false, maxPayload: 16 * 1024 });
  let closing = false;
  const upgrade = async (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (closing) return reject(socket, 503, "Server shutting down");
    let url: URL;
    try { url = new URL(request.url ?? "/", "http://localhost"); }
    catch { return reject(socket, 400, "Bad Request"); }
    if (url.pathname !== "/ws") return reject(socket, 404, "Not Found");
    if (!isAllowedRequestOrigin(request.headers.origin, allowedOrigins, environment)) return reject(socket, 403, "Forbidden Origin");
    const matchIds = url.searchParams.getAll("matchId");
    const sinceValues = url.searchParams.getAll("since");
    const matchId = matchIds[0];
    const since = sinceValues.length <= 1 ? parseSince(sinceValues[0]) : null;
    if (matchIds.length !== 1 || !matchId || !/^[A-Za-z0-9_-]{1,30}$/.test(matchId) || since === null) {
      return reject(socket, 400, "Invalid matchId or since");
    }
    try {
      if (!await source.matchExists(matchId)) return reject(socket, 404, "Match Not Found");
      // Keep the alias as the subscription room so the socket follows later demo cycles.
      const roomId = matchId === "demo" ? "demo" : await source.resolveMatchId?.(matchId) ?? source.canonicalMatchId?.(matchId) ?? matchId;
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
        void hub.subscribe(ws, roomId, since);
      });
    } catch (error) {
      console.error("WebSocket match connection failed", { name: error instanceof Error ? error.name : "UnknownError" });
      reject(socket, 500, "Connection Failed");
    }
  };
  server.on("upgrade", upgrade);
  return {
    close() {
      closing = true;
      server.off("upgrade", upgrade);
      hub.closeAll();
      wss.close();
    },
  };
}
