import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../apps/server/dist/db.js";
import { SystemBenchmark } from "../apps/server/dist/system/benchmark.js";
import {
  deriveTuning,
  detectResources,
} from "../apps/server/dist/system/resources.js";
import {
  encodingCodecs,
  encodingSpeeds,
} from "../packages/shared/dist/index.js";

// Run inside the built image with --cpus=4 and this script mounted at /app/scripts.
const temp = await mkdtemp(join(tmpdir(), "barner-benchmark-test-"));
const db = openDatabase(":memory:");
try {
  const hardware = detectResources();
  assert.equal(
    hardware.cpus,
    4,
    "run the benchmark integration check with --cpus=4",
  );
  const tuning = deriveTuning(hardware, {
    MAX_CONCURRENT_BURNS: "auto",
    ENCODER_THREADS: "auto",
    ENCODER_SPEED: "auto",
  });
  const benchmark = new SystemBenchmark(db, tuning);
  const started = performance.now();
  let failure;
  const run = benchmark.start(temp, (error) => {
    failure = error;
  });
  assert.equal(benchmark.status, "measuring");
  await run;
  const elapsed = (performance.now() - started) / 1000;
  if (failure) throw failure;
  assert.ok(elapsed < 60, `benchmark took ${elapsed.toFixed(2)} seconds`);
  assert.equal(benchmark.status, "ready");

  const cached = new SystemBenchmark(db, tuning);
  assert.equal(cached.status, "ready");
  assert.equal(
    cached.start(temp, (error) => {
      throw error;
    }),
    undefined,
  );
  const changed = new SystemBenchmark(db, { ...tuning, cpus: tuning.cpus + 1 });
  assert.notEqual(changed.status, "ready");

  for (const codec of encodingCodecs) {
    let previous = Infinity;
    for (const speed of encodingSpeeds) {
      const fps = cached.fps(codec, speed);
      assert.ok(
        Number.isFinite(fps) && fps > 0,
        `missing fps for ${codec}/${speed}`,
      );
      assert.ok(
        fps < previous,
        `slower preset ${codec}/${speed} must increase ETA`,
      );
      previous = fps;
      console.log(`${codec}/${speed}: ${fps.toFixed(1)} fps`);
    }
  }
  console.log(`Benchmark completed in ${elapsed.toFixed(2)} seconds.`);
} finally {
  db.close();
  await rm(temp, { recursive: true, force: true });
}
