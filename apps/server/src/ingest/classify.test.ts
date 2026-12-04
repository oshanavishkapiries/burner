import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { sniff } from "./classify.js";

it.each([
  ["renamed.bin", "504b0304", "archive"],
  ["renamed.mp4", "526172211a070100", "archive"],
  ["renamed.srt", "377abcaf271c", "archive"],
  ["movie.srt", "310a", "subtitle"],
  ["movie.mkv", "1a45dfa3", "video"],
])("classifies %s from its contents and filename", async (name, header, kind) => {
  const directory = await mkdtemp(join(tmpdir(), "burner-classify-"));
  try {
    const path = join(directory, name);
    await writeFile(path, Buffer.from(header, "hex"));
    expect(await sniff(path)).toBe(kind);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
