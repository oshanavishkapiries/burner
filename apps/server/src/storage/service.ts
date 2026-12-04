import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { lstatSync, mkdirSync, readdirSync, statfsSync } from "node:fs";
import { realpath, rm, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import { Readable } from "node:stream";
import type Database from "better-sqlite3";
import {
  formatBytes,
  type FileKind,
  type LibraryEvent,
  type JobEvent,
  type StorageUsage,
} from "@burner/shared";
import {
  hasCode,
  LocalAdapter,
  type StorageAdapter,
  type StorageSource,
} from "./adapter.js";
import { DownloadLinks } from "./links.js";

const day = 86_400_000;
const margin = 2 * 1024 ** 3;
export type FileInput = {
  kind: FileKind;
  name: string;
  mime: string;
  sourceFileId?: string;
  additionalSourceIds?: string[];
  originJobId?: string;
  subtitleUploaded?: boolean;
  subtitleCompanion?: boolean;
};
type FileRow = Omit<FileInput, "sourceFileId" | "originJobId" | "additionalSourceIds" | "subtitleUploaded" | "subtitleCompanion"> & {
  id: string;
  adapter: string;
  key: string;
  size: number;
  pinned: number;
  createdAt: number;
  status: "ready" | "missing";
  sourceFileId: string | null;
  originJobId: string | null;
  subtitleUploaded: number;
  subtitleCompanion: number;
};
type Reservation = { id: string; ownerJobId: string | null; bytes: number };
const fileColumns =
  "*, created_at AS createdAt, source_file_id AS sourceFileId, origin_job_id AS originJobId, subtitle_uploaded AS subtitleUploaded, subtitle_companion AS subtitleCompanion";

export class InsufficientStorage extends Error {
  constructor(
    readonly required: number,
    readonly available: number,
  ) {
    super(
      `Needs ${formatBytes(required)}, ${formatBytes(available)} available`,
    );
  }
}
export class FileInUse extends Error {
  constructor(readonly jobId: string) {
    super("Used by an active job");
  }
}

function entries(path: string) {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch (error) {
    if (hasCode(error, "ENOENT")) return [];
    throw error;
  }
}
function treeSize(path: string): number {
  try {
    const info = lstatSync(path);
    if (info.isFile()) return info.size;
    if (info.isDirectory())
      return entries(path).reduce(
        (sum, entry) => sum + treeSize(join(path, entry.name)),
        0,
      );
    return 0;
  } catch (error) {
    if (hasCode(error, "ENOENT")) return 0;
    throw error;
  }
}
function checkBytes(bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes < 0)
    throw new Error("Invalid storage size");
}

export class Storage {
  readonly events = new EventEmitter<{
    change: [LibraryEvent | JobEvent, string?];
  }>().setMaxListeners(0);
  readonly links: DownloadLinks;
  private readonly local: LocalAdapter;
  private readonly adapters = new Map<string, StorageAdapter>();
  private readonly fileUse = new Set<(fileId: string, exceptJobId?: string) => string | undefined>();
  private readonly activeJobs = new Set<(jobId: string) => boolean>();
  private readonly removing = new Set<string>();
  private readonly now: () => number;
  private readonly statfs: (root: string) => { bavail: number; bsize: number };
  readonly fontsPath: string;
  readonly jobsPath: string;
  readonly uploadsPath: string;

  constructor(
    private readonly db: Database.Database,
    private readonly root: string,
    private readonly limit: number,
    private readonly retentionDays: number,
    options: {
      now?: () => number;
      statfs?: (root: string) => { bavail: number; bsize: number };
      adapters?: StorageAdapter[];
    } = {},
  ) {
    this.now = options.now ?? Date.now;
    this.statfs = options.statfs ?? statfsSync;
    this.fontsPath = join(root, "fonts");
    this.jobsPath = join(root, "tmp", "jobs");
    this.uploadsPath = join(root, "tmp", "uploads");
    mkdirSync(this.jobsPath, { recursive: true });
    this.local = new LocalAdapter(join(root, "files"));
    for (const adapter of [this.local, ...(options.adapters ?? [])]) {
      if (this.adapters.has(adapter.id))
        throw new Error("Duplicate storage adapter");
      this.adapters.set(adapter.id, adapter);
    }
    this.links = new DownloadLinks(db, root, this.now);
  }

  adapter(id: string): StorageAdapter {
    const adapter = this.adapters.get(id);
    if (!adapter) throw new Error("Unknown storage adapter");
    return adapter;
  }

  get(id: string) {
    return this.db
      .prepare(`SELECT ${fileColumns} FROM files WHERE id = ?`)
      .get(id) as FileRow | undefined;
  }

  isAvailable(id: string) {
    return !this.removing.has(id) && this.get(id)?.status === "ready";
  }

  list(includeCompanions = false) {
    return this.db
      .prepare(
        `SELECT ${fileColumns} FROM files WHERE (? OR subtitle_companion = 0) ORDER BY created_at DESC, rowid DESC`,
      )
      .all(Number(includeCompanions)) as FileRow[];
  }

  subtitles(videoId: string) {
    return this.db.prepare(
      `SELECT ${fileColumns} FROM files WHERE kind = 'subtitle' AND status = 'ready'
        AND (source_file_id = ? OR id IN (SELECT subtitle_id FROM subtitle_sources WHERE video_id = ?))
        ORDER BY name COLLATE NOCASE`,
    ).all(videoId, videoId) as FileRow[];
  }

  subtitleCompanion(file: FileRow) {
    return this.db.prepare(
      `SELECT ${fileColumns} FROM files WHERE source_file_id = ? AND subtitle_companion = 1`,
    ).get(file.id) as FileRow | undefined;
  }

  private reservations() {
    return this.db
      .prepare("SELECT id, owner_job_id AS ownerJobId, bytes FROM reservations")
      .all() as Reservation[];
  }

  usage(): StorageUsage {
    const { bytes } = this.db
      .prepare(
        "SELECT coalesce(sum(size), 0) AS bytes FROM files WHERE status = 'ready'",
      )
      .get() as { bytes: number };
    const owners = new Map<string, number>();
    let reserved = 0;
    for (const reservation of this.reservations()) {
      reserved += reservation.bytes;
      if (reservation.ownerJobId)
        owners.set(
          reservation.ownerJobId,
          (owners.get(reservation.ownerJobId) ?? 0) + reservation.bytes,
        );
    }
    const temp = join(this.root, "tmp");
    let used = bytes;
    for (const entry of entries(temp)) {
      if (entry.name === "uploads") {
        for (const upload of entries(this.uploadsPath)) {
          const size = treeSize(join(this.uploadsPath, upload.name));
          used += size;
          reserved -= Math.min(size, owners.get(upload.name) ?? 0);
        }
        continue;
      }
      if (entry.name !== "jobs") {
        used += treeSize(join(temp, entry.name));
        continue;
      }
      for (const job of entries(this.jobsPath)) {
        const size = treeSize(join(this.jobsPath, job.name));
        used += size;
        reserved -= Math.min(size, owners.get(job.name) ?? 0);
      }
    }
    const disk = this.statfs(this.root);
    const budget = Math.max(
      0,
      Math.min(this.limit, used + disk.bavail * disk.bsize - margin),
    );
    return {
      used,
      reserved,
      budget,
      limit: this.limit,
      available: Math.max(0, budget - used - reserved),
    };
  }

  private checkAvailable(bytes: number) {
    const { available } = this.usage();
    if (bytes > available) throw new InsufficientStorage(bytes, available);
  }

  reserve(bytes: number, ownerJobId?: string, creditWorkspace = false) {
    checkBytes(bytes);
    const id = randomUUID();
    this.db
      .transaction(() => {
        this.checkAvailable(
          Math.max(
            0,
            bytes -
              (ownerJobId && creditWorkspace
                ? treeSize(join(this.jobsPath, ownerJobId))
                : 0),
          ),
        );
        this.db
          .prepare("INSERT INTO reservations VALUES (?, ?, ?, ?)")
          .run(id, ownerJobId ?? null, bytes, this.now());
      })
      .immediate();
    this.events.emit("change", "storage.changed");
    return id;
  }

  grow(id: string, extraBytes: number) {
    checkBytes(extraBytes);
    this.db
      .transaction(() => {
        this.checkAvailable(extraBytes);
        const result = this.db
          .prepare("UPDATE reservations SET bytes = bytes + ? WHERE id = ?")
          .run(extraBytes, id);
        if (!result.changes) throw new Error("Unknown reservation");
      })
      .immediate();
    this.events.emit("change", "storage.changed");
  }

  release(id: string) {
    const result = this.db
      .transaction(() =>
        this.db.prepare("DELETE FROM reservations WHERE id = ?").run(id),
      )
      .immediate();
    if (result.changes) this.events.emit("change", "storage.changed");
  }

  convertToFile(
    input: FileInput,
    location: { adapter: string; key: string; size: number },
    reservationId: string,
    id = randomUUID(),
  ) {
    checkBytes(location.size);
    this.adapter(location.adapter);
    const file = this.db
      .transaction(() => {
        const reservation = this.db
          .prepare("SELECT bytes FROM reservations WHERE id = ?")
          .get(reservationId) as { bytes: number } | undefined;
        if (!reservation || location.size > reservation.bytes)
          throw new Error("File exceeds its storage reservation");
        this.insertFile(input, location, id);
        this.db
          .prepare("DELETE FROM reservations WHERE id = ?")
          .run(reservationId);
        return this.get(id)!;
      })
      .immediate();
    this.events.emit("change", "file.created", id);
    this.events.emit("change", "storage.changed");
    return file;
  }

  private insertFile(
    input: FileInput,
    location: { adapter: string; key: string; size: number },
    id: string,
  ) {
    this.db
      .prepare(
        `INSERT INTO files (id, kind, name, size, mime, adapter, key, source_file_id, origin_job_id, created_at, analysis_state, subtitle_uploaded, subtitle_companion)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.kind,
        input.name.toWellFormed(),
        location.size,
        input.mime,
        location.adapter,
        location.key,
        input.sourceFileId ?? null,
        input.originJobId ?? null,
        this.now(),
        input.kind === "video" && input.originJobId ? "pending" : null,
        Number(input.subtitleUploaded ?? false),
        Number(input.subtitleCompanion ?? false),
      );
    if (input.additionalSourceIds?.length) {
      const insert = this.db.prepare("INSERT INTO subtitle_sources VALUES (?, ?)");
      for (const videoId of input.additionalSourceIds) insert.run(id, videoId);
    }
    this.links.create(id);
  }

  private key(input: FileInput, id: string) {
    const month = new Date(this.now())
      .toISOString()
      .slice(0, 7)
      .replace("-", "/");
    const clean = input.name
      .toWellFormed()
      .replace(/[\\/:\u0000-\u001f\u007f]/g, "_")
      .replace(/^\.+/, "");
    const name = Array.from(clean).slice(0, 60).join("") || "file";
    return `${input.kind}/${month}/${id}/${name}`;
  }

  async publishJobOutputs(
    outputs: { id: string; path: string; input: FileInput }[],
    reservationId: string,
    signal: AbortSignal,
    complete: () => void,
  ) {
    const staged: {
      id: string;
      key: string;
      size: number;
      path: string;
      input: FileInput;
    }[] = [];
    const journal = this.db.prepare(
      "INSERT INTO pending_job_outputs VALUES (?, ?)",
    );
    const forget = this.db.prepare(
      "DELETE FROM pending_job_outputs WHERE key = ?",
    );
    const reservation = this.db
      .prepare("SELECT bytes FROM reservations WHERE id = ?")
      .get(reservationId) as { bytes: number };
    const workspaces = await realpath(this.jobsPath);
    let total = 0;
    try {
      for (const { id, path, input } of outputs) {
        signal.throwIfAborted();
        const size = (await stat(path)).size;
        total += size;
        if (total > reservation.bytes)
          throw new Error("Outputs exceed the storage reservation");
        const key = this.key(input, id);
        journal.run(key, relative(workspaces, path));
        staged.push({ id, key, size, path, input });
        await this.local.put(key, { fromPath: path });
      }
      signal.throwIfAborted();
      this.db
        .transaction(() => {
          for (const { id, key, size, input } of staged) {
            this.insertFile(input, { adapter: this.local.id, key, size }, id);
            forget.run(key);
          }
          this.db
            .prepare("DELETE FROM reservations WHERE id = ?")
            .run(reservationId);
          complete();
        })
        .immediate();
    } catch (error) {
      for (const { key, path } of staged) {
        await this.local.restore(key, path);
        forget.run(key);
      }
      throw error;
    }
    for (const { id } of staged) this.events.emit("change", "file.created", id);
    this.events.emit("change", "storage.changed");
  }

  workspaceChanged() {
    this.events.emit("change", "storage.changed");
  }

  releaseJobReservations() {
    this.db
      .prepare(
        "DELETE FROM reservations WHERE owner_job_id IN (SELECT id FROM jobs WHERE id NOT IN (SELECT id FROM uploads))",
      )
      .run();
  }

  async store(input: FileInput, source: StorageSource, bytes: number) {
    const reservation = this.reserve(bytes, input.originJobId);
    const id = randomUUID();
    const key = this.key(input, id);
    const adapter = this.local.id;
    try {
      let size: number;
      if ("fromPath" in source) {
        if ((await stat(source.fromPath)).size > bytes)
          throw new Error("File exceeds its storage reservation");
        ({ size } = await this.local.put(key, source));
      } else {
        const input = source;
        async function* bounded() {
          let written = 0;
          for await (const chunk of input) {
            const data = Buffer.isBuffer(chunk)
              ? chunk
              : Buffer.from(chunk as string | Uint8Array);
            written += data.length;
            if (written > bytes)
              throw new Error("File exceeds its storage reservation");
            yield data;
          }
        }
        ({ size } = await this.local.put(key, Readable.from(bounded())));
      }
      return this.convertToFile(input, { adapter, key, size }, reservation, id);
    } catch (error) {
      await this.local.delete(key);
      throw error;
    } finally {
      this.release(reservation);
    }
  }

  localPath(file: FileRow) {
    if (file.adapter !== this.local.id) throw new Error("The file is not stored locally");
    return this.local.path(file.key);
  }

  registerFileUse(predicate: (fileId: string, exceptJobId?: string) => string | undefined) {
    this.fileUse.add(predicate);
    return () => this.fileUse.delete(predicate);
  }

  registerActiveJob(predicate: (jobId: string) => boolean) {
    this.activeJobs.add(predicate);
    return () => this.activeJobs.delete(predicate);
  }

  private usingJob(id: string, exceptJobId?: string) {
    for (const predicate of this.fileUse) {
      const job = predicate(id, exceptJobId);
      if (job && job !== exceptJobId) return job;
    }
  }

  pin(id: string, pinned: boolean) {
    if (this.removing.has(id)) return false;
    const result = this.db
      .prepare("UPDATE files SET pinned = ? WHERE id = ? AND status = 'ready'")
      .run(Number(pinned), id);
    if (result.changes) this.events.emit("change", "file.updated", id);
    return result.changes > 0;
  }

  markMissing(id: string) {
    const result = this.db
      .prepare(
        "UPDATE files SET status = 'missing' WHERE id = ? AND status = 'ready'",
      )
      .run(id);
    if (result.changes) {
      this.events.emit("change", "file.updated", id);
      this.events.emit("change", "storage.changed");
    }
  }

  async delete(ids: string[], exceptJobId?: string) {
    const companions = ids.map((id) => this.get(id)).flatMap((file) => {
      const companion = file && this.subtitleCompanion(file);
      return companion ? [companion.id] : [];
    });
    const files = [...new Set([...ids, ...companions])]
      .map((id) => this.get(id))
      .filter(
        (file): file is FileRow =>
          file !== undefined && !this.removing.has(file.id),
      );
    for (const file of files) {
      const jobId = this.usingJob(file.id, exceptJobId);
      if (jobId) throw new FileInUse(jobId);
    }
    for (const file of files) this.removing.add(file.id);
    try {
      await Promise.allSettled(
        files.map(async (file) => {
          await this.adapter(file.adapter).delete(file.key);
          this.db.prepare("DELETE FROM files WHERE id = ?").run(file.id);
          this.events.emit("change", "file.deleted", file.id);
          this.events.emit("change", "storage.changed");
        }),
      ).then((results) => {
        const failure = results.find((result) => result.status === "rejected");
        if (failure) throw failure.reason;
      });
    } finally {
      for (const file of files) this.removing.delete(file.id);
    }
  }

  deletesAt(file: FileRow) {
    const days = file.kind === "preview" ? 1 : this.retentionDays;
    return days && (file.kind === "preview" || !file.pinned) && file.status === "ready"
      ? file.createdAt + days * day
      : null;
  }

  async sweep() {
    for (const entry of this.list()) {
      const file = this.get(entry.id);
      if (!file) continue;
      const expiry = this.deletesAt(file);
      if (expiry !== null && expiry <= this.now() && !this.usingJob(file.id))
        await this.delete([file.id]);
    }
  }

  private hasActiveJob(id: string) {
    return [...this.activeJobs].some((predicate) => predicate(id));
  }

  async sweepJobWorkspaces() {
    for (const entry of entries(this.jobsPath)) {
      if (!this.hasActiveJob(entry.name)) {
        await rm(join(this.jobsPath, entry.name), {
          recursive: true,
          force: true,
        });
        this.workspaceChanged();
      }
    }
  }

  async startup() {
    for (const { key, workspacePath } of this.db
      .prepare(
        "SELECT key, workspace_path AS workspacePath FROM pending_job_outputs",
      )
      .all() as { key: string; workspacePath: string }[]) {
      await this.local.restore(key, join(this.jobsPath, workspacePath));
      this.db.prepare("DELETE FROM pending_job_outputs WHERE key = ?").run(key);
    }
    await this.sweepJobWorkspaces();
    for (const reservation of this.reservations()) {
      if (!reservation.ownerJobId || !this.hasActiveJob(reservation.ownerJobId))
        this.release(reservation.id);
    }
    for (const file of this.list(true)) {
      if (
        file.status === "ready" &&
        !(await this.adapter(file.adapter).stat(file.key))
      )
        this.markMissing(file.id);
    }
    await this.sweep();
  }
}
