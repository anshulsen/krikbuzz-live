import type { WebSocket } from "ws";
import type { CommittedBallEvent } from "../cricket/persistence.js";
import type { LeaderboardUpdateEvent } from "../predictions/settlement.js";
import type { ChatMessageEvent } from "../chat/repository.js";
import type { CommentaryEvent } from "../ai/commentary-repository.js";
import { isDemoMatchId, type MatchEventSource } from "./match-data.js";

type Mode = "buffering" | "live";
type AuxiliaryEvent = LeaderboardUpdateEvent | ChatMessageEvent | CommentaryEvent;
type Subscriber = { socket: WebSocket; matchId: string; mode: Mode; lastSent: number; buffered: Map<number, CommittedBallEvent>; auxiliary: AuxiliaryEvent[]; ordered: Map<number, CommittedBallEvent>; closed: boolean };
const PAGE_SIZE = 500;
const MAX_BUFFERED_BYTES = 1_048_576;
const MAX_RECOVERY_EVENTS = 10_000;

export class MatchHub {
  private readonly subscribers = new Map<string, Map<WebSocket, Subscriber>>();
  constructor(private readonly source: MatchEventSource) {}

  publish(event: CommittedBallEvent | AuxiliaryEvent) {
    if (event.type !== "ball") {
      const clients = new Set([
        ...(this.subscribers.get(event.matchId)?.values() ?? []),
        ...(isDemoMatchId(event.matchId) ? this.subscribers.get("demo")?.values() ?? [] : []),
      ]);
      for (const subscriber of clients) {
        if (subscriber.closed) continue;
        if (subscriber.mode === "buffering") {
          subscriber.auxiliary.push(event);
          if (subscriber.auxiliary.length > MAX_RECOVERY_EVENTS) this.closeSlow(subscriber);
        } else this.deliverAuxiliary(subscriber, event);
      }
      return;
    }
    if (!Number.isSafeInteger(event.seq) || event.seq < 1) return;
    const clients = new Set([
      ...(this.subscribers.get(event.matchId)?.values() ?? []),
      ...(isDemoMatchId(event.matchId) ? this.subscribers.get("demo")?.values() ?? [] : []),
    ]);
    for (const subscriber of clients) {
      if (subscriber.closed) continue;
      if (subscriber.mode === "buffering") {
        if (event.seq > subscriber.lastSent) subscriber.buffered.set(event.seq, event);
        if (subscriber.buffered.size > MAX_RECOVERY_EVENTS) this.closeSlow(subscriber);
      } else {
        this.queueOrdered(subscriber, event);
      }
    }
  }

  async subscribe(socket: WebSocket, matchId: string, since: number) {
    const subscriber: Subscriber = { socket, matchId, mode: "buffering", lastSent: since, buffered: new Map(), auxiliary: [], ordered: new Map(), closed: false };
    let clients = this.subscribers.get(matchId);
    if (!clients) { clients = new Map(); this.subscribers.set(matchId, clients); }
    clients.set(socket, subscriber);
    socket.on("close", () => this.remove(subscriber));
    socket.on("error", () => this.remove(subscriber));
    try {
      const floor = await this.source.sequenceFloor?.(matchId, since);
      if (floor !== undefined && since < floor - 1) subscriber.lastSent = floor - 1;
      const highWater = await this.source.highWater(matchId);
      if (subscriber.lastSent > highWater) {
        this.sendControl(subscriber, { type: "error", code: "SINCE_AHEAD", message: "since exceeds the latest match sequence" });
        this.close(subscriber, 1008, "Invalid since sequence");
        return;
      }
      let cursor = subscriber.lastSent;
      while (cursor < highWater && !subscriber.closed) {
        const page = await this.source.readPage(matchId, cursor, highWater, PAGE_SIZE);
        if (page.length === 0) throw new Error("History page missing before replay high-water sequence");
        for (const event of page) {
          if (event.seq <= cursor || event.seq > highWater || !this.matchesRoom(subscriber, event.matchId)) throw new Error("Invalid replay page ordering or match scope");
          this.deliver(subscriber, event);
          if (subscriber.closed) return;
          cursor = event.seq;
        }
      }
      const buffered = [...subscriber.buffered.values()].sort((a, b) => a.seq - b.seq);
      subscriber.buffered.clear();
      for (const event of buffered) {
        if (event.seq <= subscriber.lastSent) continue;
        this.queueOrdered(subscriber, event);
        if (subscriber.closed) return;
      }
      for (const event of subscriber.auxiliary) {
        this.deliverAuxiliary(subscriber, event);
        if (subscriber.closed) return;
      }
      subscriber.auxiliary = [];
      subscriber.mode = "live";
    } catch (error) {
      console.error("WebSocket match recovery failed", { matchId, name: error instanceof Error ? error.name : "UnknownError" });
      this.sendControl(subscriber, { type: "error", code: "RECOVERY_FAILED", message: "Could not recover match events; reconnect to retry" });
      this.close(subscriber, 1011, "Recovery failed");
    }
  }

  removeSocket(socket: WebSocket) {
    for (const clients of this.subscribers.values()) {
      const subscriber = clients.get(socket);
      if (subscriber) this.remove(subscriber);
    }
  }

  closeAll() {
    for (const clients of this.subscribers.values()) for (const subscriber of [...clients.values()]) this.close(subscriber, 1001, "Server shutting down");
    this.subscribers.clear();
  }

  clientCount(matchId?: string) {
    if (matchId) return this.subscribers.get(matchId)?.size ?? 0;
    return [...this.subscribers.values()].reduce((sum, clients) => sum + clients.size, 0);
  }

  private queueOrdered(subscriber: Subscriber, event: CommittedBallEvent) {
    if (!this.matchesRoom(subscriber, event.matchId) || event.seq <= subscriber.lastSent) return;
    subscriber.ordered.set(event.seq, event);
    if (subscriber.ordered.size > MAX_RECOVERY_EVENTS) {
      this.closeSlow(subscriber);
      return;
    }
    while (subscriber.ordered.has(subscriber.lastSent + 1)) {
      const next = subscriber.ordered.get(subscriber.lastSent + 1)!;
      subscriber.ordered.delete(next.seq);
      this.deliver(subscriber, next);
      if (subscriber.closed) return;
    }
  }

  private matchesRoom(subscriber: Subscriber, eventMatchId: string) {
    return subscriber.matchId === "demo" ? isDemoMatchId(eventMatchId) : subscriber.matchId === eventMatchId;
  }

  private deliver(subscriber: Subscriber, event: CommittedBallEvent) {
    if (subscriber.closed || event.seq <= subscriber.lastSent) return;
    if (subscriber.socket.readyState !== 1) { this.remove(subscriber); return; }
    const payload = JSON.stringify(event);
    if (subscriber.socket.bufferedAmount + Buffer.byteLength(payload) > MAX_BUFFERED_BYTES) {
      this.closeSlow(subscriber);
      return;
    }
    try {
      subscriber.socket.send(payload, (error) => { if (error) this.remove(subscriber); });
      subscriber.lastSent = event.seq;
    } catch {
      this.remove(subscriber);
    }
  }

  private deliverAuxiliary(subscriber: Subscriber, event: AuxiliaryEvent) {
    if (subscriber.closed || subscriber.socket.readyState !== 1) { this.remove(subscriber); return; }
    const payload = JSON.stringify(event);
    if (subscriber.socket.bufferedAmount + Buffer.byteLength(payload) > MAX_BUFFERED_BYTES) { this.closeSlow(subscriber); return; }
    try { subscriber.socket.send(payload, (error) => { if (error) this.remove(subscriber); }); }
    catch { this.remove(subscriber); }
  }

  private sendControl(subscriber: Subscriber, event: Record<string, unknown>) {
    if (subscriber.closed || subscriber.socket.readyState !== 1) return;
    try { subscriber.socket.send(JSON.stringify(event)); } catch { this.remove(subscriber); }
  }

  private closeSlow(subscriber: Subscriber) {
    this.close(subscriber, 1013, "Client is behind; reconnect to recover missed balls");
  }

  private close(subscriber: Subscriber, code: number, reason: string) {
    if (subscriber.closed) return;
    subscriber.closed = true;
    this.remove(subscriber);
    try { subscriber.socket.close(code, reason); } catch { subscriber.socket.terminate(); }
  }

  private remove(subscriber: Subscriber) {
    subscriber.closed = true;
    const clients = this.subscribers.get(subscriber.matchId);
    clients?.delete(subscriber.socket);
    if (clients?.size === 0) this.subscribers.delete(subscriber.matchId);
  }
}
