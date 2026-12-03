import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { Aria2 } from "./aria2.js";

it("restarts aria2 after its process is killed", async () => {
  const root = await mkdtemp(join(tmpdir(), "barner-aria2-"));
  const engine = new Aria2(join(root, "jobs"));
  try {
    expect(await engine.call("getVersion")).toMatchObject({
      version: expect.any(String),
    });
    const first = engine.pid!;
    process.kill(first, "SIGKILL");
    await expect.poll(() => engine.pid, { timeout: 5000 }).not.toBe(first);
    expect(await engine.call("getVersion")).toMatchObject({
      version: expect.any(String),
    });
    expect(engine.pid).toBeGreaterThan(0);
    expect(engine.pid).not.toBe(first);
  } finally {
    await engine.close();
    await rm(root, { force: true, recursive: true });
  }
});
