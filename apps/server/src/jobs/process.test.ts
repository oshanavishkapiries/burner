import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cwd } from "node:process";
import { expect, it } from "vitest";
import { JobError, runProcess } from "./process.js";

it("kills a process that ignores SIGTERM within ten seconds", async () => {
  const controller = new AbortController();
  let started = 0;
  let pid = 0;
  const result = runProcess(
    process.execPath,
    [
      "-e",
      `
    process.on("SIGTERM", () => {});
    console.log(process.pid);
    setInterval(() => {}, 1000);
  `,
    ],
    {
      cwd: cwd(),
      signal: controller.signal,
      onStdout(line) {
        pid = Number(line);
        started = performance.now();
        controller.abort();
      },
    },
  );
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(pid).toBeGreaterThan(0);
  expect(performance.now() - started).toBeGreaterThanOrEqual(7900);
  expect(performance.now() - started).toBeLessThan(10_000);
  expect(() => process.kill(pid, 0)).toThrow("ESRCH");
}, 12_000);

it("captures exactly the last 200 stderr lines and preserves the command", async () => {
  const error = await runProcess(
    process.execPath,
    [
      "-e",
      `
    for (let i = 0; i < 250; i++) console.error('line ' + i);
    process.exitCode = 1;
  `,
    ],
    {
      cwd: cwd(),
      signal: new AbortController().signal,
    },
  ).catch((failure: unknown) => failure);
  expect(error).toBeInstanceOf(JobError);
  const { detail, summary } = error as JobError;
  expect(summary).toBe("Something went wrong");
  expect(detail.split("\n")[0]).toContain(process.execPath);
  expect(detail.split("\n").slice(2)).toEqual(
    Array.from({ length: 200 }, (_, index) => `line ${index + 50}`),
  );
});

it("maps a corrupt input failure to a readable reason and retains ffmpeg diagnostics", async () => {
  const directory = await mkdtemp(join(tmpdir(), "burner-corrupt-"));
  try {
    await writeFile(join(directory, "damaged.mp4"), "truncated video");
    await expect(
      runProcess(
        "ffmpeg",
        ["-nostdin", "-v", "error", "-i", "damaged.mp4", "-f", "null", "-"],
        {
          cwd: directory,
          signal: new AbortController().signal,
        },
      ),
    ).rejects.toMatchObject({
      summary: "The video file is damaged or incomplete",
      detail: expect.stringContaining("moov atom not found"),
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
