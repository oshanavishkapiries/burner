import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export type AriaFile = {
  index: string;
  path: string;
  length: string;
  completedLength: string;
  selected: "true" | "false";
  uris: { uri: string; status: string }[];
};
export type AriaStatus = {
  gid: string;
  status: "active" | "waiting" | "paused" | "complete" | "error" | "removed";
  totalLength: string;
  completedLength: string;
  downloadSpeed: string;
  uploadSpeed: string;
  connections: string;
  numSeeders?: string;
  followedBy?: string[];
  files: AriaFile[];
  bittorrent?: { info?: { name: string } };
  infoHash?: string;
  pieceLength?: string;
  errorCode?: string;
  errorMessage?: string;
};

export class Aria2Interrupted extends Error {
  constructor() {
    super("The download engine disconnected");
  }
}

export class AriaRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

type Reply = {
  id?: number;
  result?: unknown;
  error?: { code: number; message: string };
  method?: string;
  params?: [{ gid: string }];
};

async function unusedPort() {
  const listener = createServer().listen(0, "127.0.0.1");
  await once(listener, "listening");
  const { port } = listener.address() as { port: number };
  await new Promise<void>((resolve) => listener.close(() => resolve()));
  return port;
}

async function connect(port: number) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/jsonrpc`);
  try {
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Aria2Interrupted()), {
        once: true,
      });
      socket.addEventListener("close", () => reject(new Aria2Interrupted()), {
        once: true,
      });
    });
    return socket;
  } catch (error) {
    socket.close();
    throw error;
  }
}

export class Aria2 {
  private readonly secret = randomBytes(32).toString("hex");
  private readonly events = new EventEmitter().setMaxListeners(0);
  private readonly pending = new Map<number, (reply: Reply | Error) => void>();
  private child?: ChildProcess;
  private socket?: WebSocket;
  private starting?: Promise<WebSocket>;
  private restart?: NodeJS.Timeout;
  private closed = false;
  private sequence = 0;

  constructor(private readonly directory: string) {}

  get pid() {
    return this.child?.pid;
  }

  private disconnected() {
    const error = new Aria2Interrupted();
    for (const resolve of this.pending.values()) resolve(error);
    this.events.emit("disconnect");
  }

  private async launch() {
    const data = join(dirname(this.directory), "aria2");
    await Promise.all([
      mkdir(data, { recursive: true, mode: 0o700 }),
      mkdir(this.directory, { recursive: true }),
    ]);
    const session = join(data, "session");
    await writeFile(session, "", { flag: "a", mode: 0o600 });
    const port = await unusedPort();
    if (this.closed) throw new Aria2Interrupted();
    const child = spawn(
      "aria2c",
      [
        "--no-conf",
        "--enable-rpc",
        "--rpc-listen-all=false",
        `--rpc-listen-port=${port}`,
        `--rpc-secret=${this.secret}`,
        `--dir=${this.directory}`,
        "--continue=true",
        "--max-connection-per-server=8",
        "--split=8",
        "--seed-time=0",
        "--bt-stop-timeout=1800",
        "--max-tries=5",
        "--retry-wait=10",
        "--follow-torrent=mem",
        "--bt-save-metadata=true",
        "--bt-max-open-files=32",
        "--max-upload-limit=50K",
        `--save-session=${session}`,
        "--save-session-interval=1",
        `--dht-file-path=${join(data, "dht.dat")}`,
        `--dht-file-path6=${join(data, "dht6.dat")}`,
      ],
      { stdio: "ignore" },
    );
    this.child = child;
    let spawnError: Error | undefined;
    child.on("error", (error) => {
      spawnError = error;
    });
    child.once("close", () => {
      if (this.child !== child) return;
      this.child = undefined;
      this.socket?.close();
      this.socket = undefined;
      this.disconnected();
      if (!this.closed) {
        this.restart = setTimeout(() => {
          void this.connection().catch(() => undefined);
        }, 500).unref();
      }
    });
    for (let attempt = 0; attempt < 50; attempt++) {
      if (this.child !== child || this.closed)
        throw spawnError ?? new Aria2Interrupted();
      let socket: WebSocket;
      try {
        socket = await connect(port);
      } catch {
        await delay(50);
        continue;
      }
      if (this.child !== child || this.closed) {
        socket.close();
        throw new Aria2Interrupted();
      }
      socket.addEventListener("message", (event) => {
        if (typeof event.data !== "string") return;
        const reply = JSON.parse(event.data) as Reply;
        if (reply.id !== undefined) this.pending.get(reply.id)?.(reply);
        if (reply.method?.startsWith("aria2.on") && reply.params?.[0]?.gid)
          this.events.emit(reply.params[0].gid);
      });
      socket.addEventListener(
        "close",
        () => {
          if (this.socket !== socket) return;
          this.socket = undefined;
          this.disconnected();
          child.kill();
        },
        { once: true },
      );
      this.socket = socket;
      return socket;
    }
    child.kill();
    throw new Aria2Interrupted();
  }

  private connection() {
    if (this.closed) return Promise.reject(new Aria2Interrupted());
    if (this.socket?.readyState === WebSocket.OPEN)
      return Promise.resolve(this.socket);
    if (!this.starting) {
      this.starting = (async () => {
        if (this.child) await once(this.child, "close").catch(() => undefined);
        return this.launch();
      })().finally(() => {
        this.starting = undefined;
      });
    }
    return this.starting;
  }

  async call<T>(method: string, ...params: unknown[]): Promise<T> {
    const socket = await this.connection();
    const id = ++this.sequence;
    return new Promise<T>((resolve, reject) => {
      const finish = (reply: Reply | Error) => {
        this.pending.delete(id);
        clearTimeout(timer);
        if (reply instanceof Error) reject(reply);
        else if (reply.error)
          reject(new AriaRpcError(reply.error.code, reply.error.message));
        else resolve(reply.result as T);
      };
      const timer = setTimeout(
        () => finish(new Aria2Interrupted()),
        5000,
      ).unref();
      this.pending.set(id, finish);
      try {
        if (socket.readyState !== WebSocket.OPEN) throw new Aria2Interrupted();
        socket.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id,
            method: `aria2.${method}`,
            params: [`token:${this.secret}`, ...params],
          }),
        );
      } catch {
        finish(new Aria2Interrupted());
      }
    });
  }

  async *watch(gid: string, signal: AbortSignal) {
    const pid = this.pid;
    while (!signal.aborted) {
      if (this.pid !== pid) throw new Aria2Interrupted();
      const notification = new AbortController();
      const wake = () => notification.abort();
      this.events.once(gid, wake);
      this.events.once("disconnect", wake);
      try {
        const status = await this.call<AriaStatus>("tellStatus", gid).catch(
          (error: unknown) => {
            if (this.pid !== pid) throw new Aria2Interrupted();
            throw error;
          },
        );
        yield status;
        await delay(1000, undefined, {
          signal: AbortSignal.any([signal, notification.signal]),
        }).catch(() => undefined);
      } finally {
        this.events.off(gid, wake);
        this.events.off("disconnect", wake);
      }
    }
    signal.throwIfAborted();
  }

  async remove(gid: string) {
    await this.call("forceRemove", gid).catch((error: unknown) => {
      if (!(error instanceof AriaRpcError)) throw error;
    });
    await this.call("removeDownloadResult", gid).catch((error: unknown) => {
      if (!(error instanceof AriaRpcError)) throw error;
    });
  }

  async close() {
    this.closed = true;
    clearTimeout(this.restart);
    if (this.child) {
      const child = this.child;
      const stopped = once(child, "close");
      child.kill();
      const killer = setTimeout(() => child.kill("SIGKILL"), 3000).unref();
      try {
        await stopped;
      } finally {
        clearTimeout(killer);
      }
    }
    await this.starting?.catch(() => undefined);
    this.socket?.close();
  }
}
