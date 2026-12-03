import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, opendir, rename, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export type ByteRange = { start: number; end: number };
export type StorageSource = Readable | { fromPath: string };

export interface StorageAdapter {
  readonly id: string;
  put(key: string, source: StorageSource): Promise<{ size: number }>;
  openRead(key: string, range?: ByteRange): Promise<Readable>;
  stat(key: string): Promise<{ size: number; mtime: Date } | null>;
  delete(key: string): Promise<void>;
  list(prefix?: string): AsyncIterable<string>;
}

export function hasCode(error: unknown, code: string) {
  return error instanceof Error && "code" in error && error.code === code;
}

export class LocalAdapter implements StorageAdapter {
  constructor(
    private readonly root: string,
    readonly id = "local",
  ) {}

  private path(key: string) {
    if (
      key
        .split("/")
        .some(
          (part) =>
            !part || part === "." || part === ".." || /[\\:\0]/.test(part),
        )
    )
      throw new Error("Invalid storage key");
    return resolve(this.root, key);
  }

  async put(key: string, source: StorageSource) {
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true });
    if ("fromPath" in source) {
      const { size } = await stat(source.fromPath);
      try {
        await rename(source.fromPath, target);
        return { size };
      } catch (error) {
        if (!hasCode(error, "EXDEV")) throw error;
      }
    }
    const partial = join(dirname(target), ".partial-" + randomUUID());
    try {
      await pipeline(
        "fromPath" in source ? createReadStream(source.fromPath) : source,
        createWriteStream(partial, { flags: "wx" }),
      );
      const { size } = await stat(partial);
      await rename(partial, target);
      return { size };
    } finally {
      await rm(partial, { force: true });
    }
  }

  async restore(key: string, target: string) {
    const source = this.path(key);
    try {
      await stat(target);
      // A cross-device put copies the file and leaves the original in place.
      await rm(source, { force: true });
    } catch (error) {
      if (!hasCode(error, "ENOENT")) throw error;
      try {
        await rename(source, target);
      } catch (error) {
        if (!hasCode(error, "ENOENT")) throw error;
        await rm(source, { force: true });
      }
    }
  }

  async openRead(key: string, range?: ByteRange) {
    const handle = await open(this.path(key), "r");
    return handle.createReadStream({ ...range, highWaterMark: 256 * 1024 });
  }

  async stat(key: string) {
    try {
      const info = await stat(this.path(key));
      return info.isFile() ? { size: info.size, mtime: info.mtime } : null;
    } catch (error) {
      if (hasCode(error, "ENOENT")) return null;
      throw error;
    }
  }

  async delete(key: string) {
    await rm(this.path(key), { force: true });
  }

  async *list(prefix = "") {
    async function* walk(root: string, parent: string): AsyncGenerator<string> {
      const directory = await opendir(join(root, parent)).catch((error) => {
        if (hasCode(error, "ENOENT")) return null;
        throw error;
      });
      if (!directory) return;
      for await (const entry of directory) {
        const key = parent + entry.name;
        if (entry.isDirectory()) yield* walk(root, key + "/");
        if (entry.isFile() && !entry.name.startsWith(".partial-")) yield key;
      }
    }
    for await (const key of walk(this.root, "")) {
      if (key.startsWith(prefix)) yield key;
    }
  }
}

export async function copyBetween(
  source: StorageAdapter,
  destination: StorageAdapter,
  key: string,
) {
  const stream = await source.openRead(key);
  try {
    const { size } = await destination.put(key, stream);
    return { adapter: destination.id, key, size };
  } finally {
    stream.destroy();
  }
}
