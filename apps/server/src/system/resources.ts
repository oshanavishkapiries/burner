import { readFileSync, statfsSync } from "node:fs";
import { availableParallelism, totalmem } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import {
  encodingSpeeds,
  type EncodingCodec,
  type EncodingSpeed,
} from "@barner/shared";
import type { Config } from "../config.js";

const gib = 1024 ** 3;

function read(path: string) {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return "";
  }
}

function positive(value: string) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : Infinity;
}

function quota(quota: string, period: string) {
  const denominator = positive(period);
  return Number.isFinite(denominator)
    ? positive(quota) / denominator
    : Infinity;
}

function directories(mount: string, path: string | undefined) {
  const base = resolve(mount);
  const target = resolve(base, "." + (path ?? "/"));
  const local = relative(base, target);
  if (local.startsWith("..")) return [base];
  const result = [target];
  while (result.at(-1) !== base) result.push(dirname(result.at(-1)!));
  return result;
}

export function detectResources(
  root = "/sys/fs/cgroup",
  hostCpus = availableParallelism(),
  hostMemory = totalmem(),
  membership = read("/proc/self/cgroup"),
) {
  const groups = new Map<string, string>();
  for (const line of membership.split("\n")) {
    const [, controllers, path] = line.split(":", 3);
    if (!path) continue;
    for (const controller of controllers.split(","))
      groups.set(controller, path);
  }

  let cpus = hostCpus;
  let memoryBytes = hostMemory;
  for (const directory of directories(root, groups.get(""))) {
    const [max, period] = read(join(directory, "cpu.max")).split(/\s+/);
    cpus = Math.min(cpus, quota(max, period));
    memoryBytes = Math.min(
      memoryBytes,
      positive(read(join(directory, "memory.max"))),
    );
  }
  for (const mount of ["cpu", "cpu,cpuacct", "cpuacct,cpu"]) {
    for (const directory of directories(join(root, mount), groups.get("cpu"))) {
      cpus = Math.min(
        cpus,
        quota(
          read(join(directory, "cpu.cfs_quota_us")),
          read(join(directory, "cpu.cfs_period_us")),
        ),
      );
    }
  }
  for (const directory of directories(
    join(root, "memory"),
    groups.get("memory"),
  )) {
    memoryBytes = Math.min(
      memoryBytes,
      positive(read(join(directory, "memory.limit_in_bytes"))),
    );
  }

  return { cpus: Math.max(1, Math.floor(cpus)), memoryBytes };
}

export function readDisk(data: string) {
  const { bsize, blocks, bavail } = statfsSync(data);
  return { totalBytes: blocks * bsize, freeBytes: bavail * bsize };
}

export interface ResourceTuning extends ReturnType<typeof detectResources> {
  burnConcurrency: number;
  threads: number;
  speeds: Record<EncodingCodec, EncodingSpeed>;
  concurrencyOverridden: boolean;
  threadsOverridden: boolean;
  speedOverridden: boolean;
}

export function deriveTuning(
  resources: ReturnType<typeof detectResources>,
  config: Pick<
    Config,
    "MAX_CONCURRENT_BURNS" | "ENCODER_THREADS" | "ENCODER_SPEED"
  >,
): ResourceTuning {
  const { cpus, memoryBytes } = resources;
  const { MAX_CONCURRENT_BURNS, ENCODER_THREADS, ENCODER_SPEED } = config;
  const burnConcurrency =
    MAX_CONCURRENT_BURNS === "auto"
      ? Math.max(
          1,
          Math.min(
            4,
            Math.floor(cpus / 4),
            Math.floor(memoryBytes / (2 * gib)),
          ),
        )
      : MAX_CONCURRENT_BURNS;
  const threads =
    ENCODER_THREADS === "auto"
      ? Math.max(1, Math.floor(cpus / burnConcurrency))
      : ENCODER_THREADS;
  const speed = cpus <= 2 ? 0 : cpus <= 4 ? 1 : 2;
  const speeds = {
    h264: ENCODER_SPEED === "auto" ? encodingSpeeds[speed] : ENCODER_SPEED,
    h265:
      ENCODER_SPEED === "auto"
        ? encodingSpeeds[Math.max(0, speed - 1)]
        : ENCODER_SPEED,
  };
  return {
    ...resources,
    burnConcurrency,
    threads,
    speeds,
    concurrencyOverridden: MAX_CONCURRENT_BURNS !== "auto",
    threadsOverridden: ENCODER_THREADS !== "auto",
    speedOverridden: ENCODER_SPEED !== "auto",
  };
}
