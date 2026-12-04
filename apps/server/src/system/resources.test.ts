import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { detectResources, deriveTuning, readDisk } from "./resources.js";

const gib = 1024 ** 3;
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "barner-cgroup-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function fixture(path: string, value: string) {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, value);
}

describe("resource detection", () => {
  it("uses cgroup v2 limits from the process cgroup and its parents", () => {
    fixture("cpu.max", "400000 100000");
    fixture("memory.max", String(16 * gib));
    fixture("service/cpu.max", "max 100000");
    fixture("service/memory.max", String(32 * gib));
    expect(detectResources(root, 16, 64 * gib, "0::/service")).toEqual({
      cpus: 4,
      memoryBytes: 16 * gib,
    });
  });
  it("falls back to available CPUs and memory for unlimited cgroup v2", () => {
    fixture("cpu.max", "max 100000");
    fixture("memory.max", "max");
    expect(detectResources(root, 8, 16 * gib, "")).toEqual({
      cpus: 8,
      memoryBytes: 16 * gib,
    });
  });
  it("uses v1 quota and ignores memory limits at or above host RAM", () => {
    fixture("cpu,cpuacct/cpu.cfs_quota_us", "400000");
    fixture("cpu,cpuacct/cpu.cfs_period_us", "100000");
    for (const limit of [16 * gib, "9223372036854771712"]) {
      fixture("memory/memory.limit_in_bytes", String(limit));
      expect(detectResources(root, 16, 16 * gib, "")).toEqual({
        cpus: 4,
        memoryBytes: 16 * gib,
      });
    }
  });
  it("uses statfs on the data volume", () => {
    const disk = statfsSync(root);
    expect(readDisk(root)).toEqual({
      totalBytes: disk.bsize * disk.blocks,
      freeBytes: disk.bsize * disk.bavail,
    });
  });
});

describe("resource tuning", () => {
  const auto = {
    MAX_CONCURRENT_BURNS: "auto",
    ENCODER_THREADS: "auto",
    ENCODER_SPEED: "auto",
  } as const;

  it("gives two burns four threads each on 8 CPUs and 16 GB", () => {
    expect(
      deriveTuning({ cpus: 8, memoryBytes: 16 * gib }, auto),
    ).toMatchObject({
      burnConcurrency: 2,
      threads: 4,
      speeds: { h264: "balanced", h265: "faster" },
    });
  });
  it("honours concurrency, thread and speed overrides", () => {
    const resources = { cpus: 8, memoryBytes: 16 * gib };
    expect(
      deriveTuning(resources, { ...auto, MAX_CONCURRENT_BURNS: 1 }),
    ).toMatchObject({
      burnConcurrency: 1,
      threads: 8,
      concurrencyOverridden: true,
    });
    expect(
      deriveTuning(resources, {
        ...auto,
        ENCODER_THREADS: 2,
        ENCODER_SPEED: "quality",
      }),
    ).toMatchObject({
      threads: 2,
      threadsOverridden: true,
      speeds: { h264: "quality", h265: "quality" },
      speedOverridden: true,
    });
  });
  it("defaults both codecs to Fastest on a 2-CPU VPS", () => {
    expect(deriveTuning({ cpus: 2, memoryBytes: 4 * gib }, auto)).toMatchObject(
      {
        burnConcurrency: 1,
        threads: 2,
        speeds: { h264: "fastest", h265: "fastest" },
      },
    );
  });
  it("limits auto concurrency to memory available", () => {
    expect(
      deriveTuning({ cpus: 16, memoryBytes: 5 * gib }, auto),
    ).toMatchObject({
      burnConcurrency: 2,
      threads: 8,
    });
  });
});
