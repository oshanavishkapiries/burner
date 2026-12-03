import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { expect, it } from "vitest";
import { LocalAdapter, copyBetween } from "./adapter.js";

it("moves a local source and streams identical bytes across adapter roots", async () => {
  const root = await mkdtemp(join(tmpdir(), "barner-adapter-"));
  try {
    const source = new LocalAdapter(join(root, "first"));
    const destination = new LocalAdapter(join(root, "second"), "second");
    const path = join(root, "input");
    const key = "video/2026/12/id/සිංහල.mp4";
    const bytes = Buffer.from([0, 1, 200, 255]);
    await writeFile(path, bytes);
    expect(await source.put(key, { fromPath: path })).toEqual({ size: 4 });
    expect(await new LocalAdapter(root).stat("input")).toBeNull();
    expect(await copyBetween(source, destination, key)).toEqual({
      adapter: "second",
      key,
      size: 4,
    });
    expect(await buffer(await destination.openRead(key))).toEqual(bytes);
    expect(
      await buffer(await destination.openRead(key, { start: 1, end: 2 })),
    ).toEqual(bytes.subarray(1, 3));
    expect(await Array.fromAsync(destination.list("video/"))).toEqual([key]);
    await destination.delete(key);
    expect(await destination.stat(key)).toBeNull();
    await expect(destination.stat("../input")).rejects.toThrow(
      "Invalid storage key",
    );
  } finally {
    await rm(root, { force: true, recursive: true });
  }
});
