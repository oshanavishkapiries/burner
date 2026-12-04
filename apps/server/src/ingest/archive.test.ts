import { execFileSync } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";
import { afterEach, expect, it, vi } from "vitest";
import { openDatabase } from "../db.js";
import { day, JobRepository } from "../jobs/repository.js";
import { JobScheduler } from "../jobs/scheduler.js";
import { hasCode } from "../storage/adapter.js";
import { Storage } from "../storage/service.js";
import { registerArchive } from "./archive.js";

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function setup(name: string, limit = 100_000_000) {
  const root = await mkdtemp(join(tmpdir(), "burner-extract-"));
  const db = openDatabase(join(root, "db.sqlite"));
  let now = Date.now();
  const jobs = new JobRepository(db, () => now);
  const storage = new Storage(db, root, limit, 0, {
    statfs: () => ({ bsize: 4096, bavail: 1_000_000 }),
  });
  const scheduler = new JobScheduler(jobs, storage, {
    extract: 1,
    transfer: 1,
    analyse: 1,
    burn: 1,
    preview: 1,
  });
  cleanup.push(async () => {
    await scheduler.close();
    db.close();
    await rm(root, { force: true, recursive: true });
  });
  registerArchive(scheduler);
  const job = scheduler.enqueue({
    kind: "extract",
    title: name,
    params: { name },
  });
  const workspace = join(storage.jobsPath, job.id);
  const input = join(workspace, "archive");
  await mkdir(input, { recursive: true });
  return {
    root,
    input,
    workspace,
    job,
    jobs,
    scheduler,
    storage,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

async function makeVideo(dir: string) {
  const path = join(dir, "clip.mkv");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=blue:s=32x32:r=1",
    "-t",
    "1",
    "-c:v",
    "ffv1",
    path,
  ]);
  return readFile(path);
}

function make7z(...args: string[]) {
  try {
    execFileSync("7zz", ["a", ...args], { stdio: "ignore" });
  } catch (error) {
    if (!hasCode(error, "ENOENT")) throw error;
    execFileSync("7z", ["a", ...args], { stdio: "ignore" });
  }
}

// Store literal names, including relative path segments, independent of the host filesystem.
function zip(files: [string, Buffer][]) {
  const locals: Buffer[] = [];
  const entries: Buffer[] = [];
  let offset = 0;
  let directorySize = 0;
  for (const [name, data] of files) {
    const path = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(path.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    local.copy(entry, 6, 4, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, path, data);
    entries.push(entry, path);
    offset += local.length + path.length + data.length;
    directorySize += entry.length + path.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...entries, end]);
}

async function waitForJob(jobs: JobRepository, id: string, state: string) {
  await vi.waitFor(() => expect(jobs.get(id)?.state).toBe(state), {
    timeout: 5000,
  });
}

it("skips a traversal entry and extracts the safe video", async () => {
  const { root, input, workspace, job, jobs, scheduler, storage } =
    await setup("movie.zip");
  await writeFile(
    join(input, "movie.zip"),
    zip([
      ["../outside-marker.txt", Buffer.from("fixture")],
      ["movie.mkv", await makeVideo(root)],
    ]),
  );
  scheduler.start();
  await waitForJob(jobs, job.id, "completed");
  expect(jobs.get(job.id)?.note).toContain(
    "Skipped unsafe entry: ../outside-marker.txt",
  );
  expect(storage.list().map(({ name }) => name)).toEqual(["movie.mkv"]);
  await expect(
    stat(join(workspace, "outside-marker.txt")),
  ).rejects.toHaveProperty("code", "ENOENT");
});

it("rejects 7z archives with encrypted headers", async () => {
  const { root, input, job, jobs, scheduler, storage } =
    await setup("movie.7z");
  await makeVideo(root);
  make7z(
    "-pfixture-password",
    "-mhe=on",
    join(input, "movie.7z"),
    join(root, "clip.mkv"),
  );
  scheduler.start();
  await waitForJob(jobs, job.id, "failed");
  expect(jobs.get(job.id)?.errorSummary).toBe(
    "This archive is password-protected, which is not supported",
  );
  expect(storage.list()).toEqual([]);
});

it("skips a symlink entry without following the path it references", async () => {
  const { root, input, job, jobs, scheduler, storage } =
    await setup("linked.7z");
  await makeVideo(root);
  const reference = join(root, "reference.mkv");
  await symlink("clip.mkv", reference);
  make7z("-snl", join(input, "linked.7z"), join(root, "clip.mkv"), reference);
  scheduler.start();
  await waitForJob(jobs, job.id, "completed");
  expect(storage.list().map(({ name }) => name)).toEqual(["clip.mkv"]);
  expect(jobs.get(job.id)?.note).toContain(
    "Skipped unsafe entry: reference.mkv",
  );
});

it("identifies a missing RAR volume and reuses the saved volumes on retry", async () => {
  const { input, job, jobs, scheduler, storage } = await setup(
    "video-pack.part1.rar",
  );
  // A 2130-byte padded FFV1 clip, split by rar a -ma5 -m0 -ep -v1000b.
  async function addVolume(directory: string, volume: number) {
    const name = `video-pack.part${volume}.rar`;
    await copyFile(
      new URL(`./fixtures/${name}`, import.meta.url),
      join(directory, name),
    );
  }
  await addVolume(input, 1);
  await addVolume(input, 2);
  scheduler.start();
  await waitForJob(jobs, job.id, "failed");
  expect(jobs.get(job.id)?.errorSummary).toBe(
    "Archive is incomplete — volume 3 is missing",
  );
  await addVolume(input, 3);
  const retry = scheduler.retry(job.id)!;
  await waitForJob(jobs, retry.id, "completed");
  expect(storage.list().map(({ name }) => name)).toEqual(["movie.mkv"]);
});

it("keeps video and matching subtitles, skips nested archives and deletes the original", async () => {
  const { root, input, workspace, job, jobs, scheduler, storage } =
    await setup("pack.zip");
  const picture = join(root, "cover.jpg");
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=red:s=32x32",
    "-frames:v",
    "1",
    picture,
  ]);
  await writeFile(
    join(input, "pack.zip"),
    zip([
      ["dir/movie.mkv", await makeVideo(root)],
      [
        "dir/movie.si.srt",
        Buffer.from("1\n00:00:00,000 --> 00:00:01,000\nHello\n"),
      ],
      ["cover.jpg", await readFile(picture)],
      ["extras.zip", zip([["readme.txt", Buffer.from("nested")]])],
    ]),
  );
  scheduler.start();
  await waitForJob(jobs, job.id, "completed");
  const files = storage.list();
  expect(files).toHaveLength(2);
  const video = files.find((file) => file.kind === "video")!;
  expect(video.name).toBe("movie.mkv");
  expect(files.find((file) => file.kind === "subtitle")).toMatchObject({
    name: "movie.si.srt",
    sourceFileId: video.id,
  });
  expect(jobs.get(job.id)?.note).toContain(
    "Skipped nested archive: extras.zip",
  );
  await vi.waitFor(async () => {
    await expect(stat(workspace)).rejects.toHaveProperty("code", "ENOENT");
  });
});

it("retains a failed archive for 24 hours, then frees its space", async () => {
  const { advance, input, workspace, job, jobs, scheduler, storage } =
    await setup("bad.zip");
  await writeFile(
    join(input, "bad.zip"),
    zip([["readme.txt", Buffer.from("text only")]]),
  );
  scheduler.start();
  await waitForJob(jobs, job.id, "failed");
  expect(jobs.get(job.id)?.errorSummary).toBe(
    "No video files found in the archive",
  );
  const { used } = storage.usage();
  expect(used).toBeGreaterThan(0);
  advance(day - 1);
  await scheduler.sweep();
  expect(storage.usage().used).toBe(used);
  advance(1);
  await scheduler.sweep();
  await expect(stat(workspace)).rejects.toHaveProperty("code", "ENOENT");
  expect(storage.usage().used).toBe(0);
});

it("checks available storage against the uncompressed size before extraction", async () => {
  const data = zip([["movie.mkv", Buffer.alloc(80)]]);
  const { input, workspace, job, jobs, scheduler, storage } = await setup(
    "large.zip",
    data.length + 79,
  );
  await writeFile(join(input, "large.zip"), data);
  scheduler.start();
  await waitForJob(jobs, job.id, "waiting");
  expect(jobs.get(job.id)?.waitReason).toBe("Needs 80 B, 79 B available");
  expect(storage.usage().used).toBe(data.length);
  await expect(stat(join(workspace, "out"))).rejects.toHaveProperty(
    "code",
    "ENOENT",
  );
});
