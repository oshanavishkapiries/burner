import { spawn } from "node:child_process";
import { once } from "node:events";
import { accessSync, constants, createWriteStream } from "node:fs";
import { lstat, mkdir, open, readdir, rm } from "node:fs/promises";
import { basename, delimiter, join } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createInterface } from "node:readline";
import { JobError, runProcess } from "../jobs/process.js";
import type { JobScheduler } from "../jobs/scheduler.js";
import { publishMedia, sniff } from "./classify.js";

type ArchiveParams = { name: string };
type ArchiveEntry = { path: string; size: number };
const encrypted = "This archive is password-protected, which is not supported";

function executable() {
  for (const name of ["7zz", "7z"]) {
    for (const directory of process.env.PATH?.split(delimiter) ?? []) {
      if (!directory) continue;
      const path = join(directory, name);
      try {
        accessSync(path, constants.X_OK);
        return path;
      } catch {
        // This PATH directory does not provide the executable.
      }
    }
  }
  throw new JobError("7-Zip is unavailable", "Neither 7zz nor 7z is on PATH");
}

function archiveError(stderr: string) {
  if (/Enter password|Wrong password|encrypted archive/i.test(stderr))
    return encrypted;
  const volume = stderr.match(
    /Missing volume\s*:\s*[^\r\n]*?(?:\.part(\d+)\.rar|\.r(\d{2,}))\s*(?:$|\n)/i,
  );
  if (volume)
    return `Archive is incomplete — volume ${volume[1] ? Number(volume[1]) : Number(volume[2]) + 2} is missing`;
  if (/Missing volume/i.test(stderr)) return "Archive is incomplete";
  return undefined;
}

function safePath(path: string) {
  return (
    !!path &&
    !/^[\\/]|^[a-z]:/i.test(path) &&
    !Array.from(path).some(
      (character) => character < " " || character === "\u007f",
    ) &&
    !path.split(/[\\/]/).includes("..")
  );
}

async function listArchive(
  command: string,
  path: string,
  cwd: string,
  signal: AbortSignal,
) {
  const entries = new Map<string, ArchiveEntry>();
  const skipped = new Set<string>();
  let fields: Record<string, string> = {};
  let issue: JobError | undefined;
  function record() {
    const current = fields;
    fields = {};
    if (current.Encrypted === "+") {
      issue = new JobError(encrypted, encrypted);
      return;
    }
    const path = current.Path;
    if (!path) return;
    if (
      !safePath(path) ||
      current["Symbolic Link"] ||
      current["Hard Link"] ||
      current["Copy Link"] ||
      /(?:^|\s)[lcbps][rwxstST-]{9}(?:\s|$)/.test(current.Attributes ?? "") ||
      current["Alternate Stream"] === "+"
    ) {
      skipped.add(path);
      return;
    }
    if (current.Folder === "+" || /^D/.test(current.Attributes ?? "")) return;
    const size = Number(current.Size);
    if (!current.Size || !Number.isSafeInteger(size) || size < 0) {
      issue = new JobError(
        "Cannot read the archive",
        "Invalid archive entry size",
      );
      return;
    }
    if (entries.has(path)) {
      entries.delete(path);
      skipped.add(path);
    } else if (!skipped.has(path)) {
      entries.set(path, { path, size });
    }
  }
  let readingEntries = false;
  await runProcess(command, ["l", "-slt", "-sccUTF-8", "--", path], {
    cwd,
    signal,
    errorSummary: (stderr) =>
      issue?.summary ?? archiveError(stderr) ?? "Cannot read the archive",
    onStdout(line) {
      if (issue) return;
      if (!readingEntries) {
        const summary = archiveError(line);
        if (summary) issue = new JobError(summary, line);
        else if (line === "Encrypted = +")
          issue = new JobError(encrypted, line);
        else if (/^Volume Index = [1-9]\d*$/.test(line))
          issue = new JobError(
            "Archive is incomplete — volume 1 is missing",
            line,
          );
        readingEntries = line === "----------";
      } else if (line === "") record();
      else {
        const separator = line.indexOf(" = ");
        if (separator > 0)
          fields[line.slice(0, separator)] = line.slice(separator + 3);
      }
    },
  });
  record();
  if (issue) throw issue;
  return {
    entries: [...entries.values()],
    notes: [...skipped].map((path) => `Skipped unsafe entry: ${path}`),
  };
}

// 7-Zip writes only to stdout. Archive paths and link records cannot control
// filesystem writes, even if a filename is ambiguous in the textual listing.
async function extractEntry(
  command: string,
  archive: string,
  entry: ArchiveEntry,
  destination: string,
  cwd: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const child = spawn(
    command,
    ["x", "-so", "-spd", "-ssc", "-bd", "-y", archive, "--", entry.path],
    { cwd, stdio: ["ignore", "pipe", "pipe"] },
  );
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr = (stderr + chunk).slice(-16_384);
  });
  let size = 0;
  const bounded = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      if (size > entry.size)
        callback(
          new JobError(
            "Cannot extract the archive",
            "An entry exceeded its listed size",
          ),
        );
      else callback(null, chunk);
    },
  });
  const result = once(child, "close") as Promise<[number | null]>;
  try {
    const [[code]] = await Promise.all([
      result,
      pipeline(
        child.stdout,
        bounded,
        createWriteStream(destination, { flags: "wx" }),
        { signal },
      ),
    ]);
    if (code !== 0 || size !== entry.size)
      throw new JobError(
        archiveError(stderr) ?? "Cannot extract the archive",
        stderr || "An entry did not match its listed size",
      );
  } catch (error) {
    child.kill("SIGKILL");
    await result.catch(() => undefined);
    throw error;
  }
}

async function hasVideo(path: string, signal: AbortSignal) {
  const file = await open(path, "r");
  try {
    signal.throwIfAborted();
    const child = spawn(
      "ffprobe",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "pipe",
        "-show_entries",
        "stream=codec_type:stream_disposition=attached_pic:format=format_name",
        "-of",
        "compact",
        "-i",
        "pipe:0",
      ],
      { stdio: [file.fd, "pipe", "ignore"] },
    );
    let video = false;
    let stillImage = false;
    const lines = createInterface({ input: child.stdout! });
    lines.on("line", (line) => {
      if (line === "stream|codec_type=video|disposition:attached_pic=0")
        video = true;
      if (
        /^format\|format_name=(?:image2(?:pipe)?|gif|apng|[a-z0-9]+_pipe)$/.test(
          line,
        )
      )
        stillImage = true;
    });
    const abort = () => {
      child.kill("SIGKILL");
    };
    signal.addEventListener("abort", abort, { once: true });
    const timeout = setTimeout(abort, 60_000).unref();
    if (signal.aborted) abort();
    try {
      const [code] = (await once(child, "close")) as [number | null];
      signal.throwIfAborted();
      return code === 0 && video && !stillImage;
    } catch (error) {
      signal.throwIfAborted();
      throw new JobError("Cannot inspect the archive contents", String(error));
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      lines.close();
    }
  } finally {
    await file.close();
  }
}

function archivePath(workDir: string, name: string) {
  if (
    !safePath(name) ||
    basename(name) !== name ||
    name.includes("\\") ||
    name === "."
  )
    throw new JobError("Cannot read the archive", "Invalid archive filename");
  return join(workDir, "archive", name);
}

export function registerArchive(scheduler: JobScheduler) {
  scheduler.register<ArchiveParams>({
    kind: "extract",
    resumable: true,
    async estimateReservation({ name }, { workDir, signal }) {
      await rm(join(workDir, "out"), { recursive: true, force: true });
      const path = archivePath(workDir, name);
      const dir = join(workDir, "archive");
      const volumes = await readdir(dir).catch(() => {
        throw new JobError(
          "Archive data is no longer available",
          "The archive workspace has expired",
        );
      });
      let compressed = 0;
      for (const volume of volumes) {
        const info = await lstat(join(dir, volume));
        if (!info.isFile())
          throw new JobError(
            "Cannot read the archive",
            "Unexpected item in archive data",
          );
        compressed += info.size;
      }
      const { entries } = await listArchive(
        executable(),
        path,
        workDir,
        signal,
      );
      const bytes = entries.reduce(
        (sum, entry) => sum + entry.size,
        compressed,
      );
      if (!Number.isSafeInteger(bytes))
        throw new JobError(
          "Cannot read the archive",
          "Invalid uncompressed size",
        );
      return bytes;
    },
    async run({ name }, ctx) {
      const { workDir, signal } = ctx;
      const archive = archivePath(workDir, name);
      const command = executable();
      const { entries, notes } = await listArchive(
        command,
        archive,
        workDir,
        signal,
      );
      if (notes.length) ctx.report({ note: notes.join("\n") });
      const out = join(workDir, "out");
      await mkdir(out);
      const videos: { path: string; name: string }[] = [];
      const subtitles: { path: string; name: string }[] = [];
      try {
        for (const [index, entry] of entries.entries()) {
          ctx.report({
            phase: "Extracting and inspecting files",
            progress: (100 * index) / entries.length,
          });
          const path = join(out, String(index));
          const name = basename(entry.path.replaceAll("\\", "/"));
          await extractEntry(command, archive, entry, path, workDir, signal);
          const kind = await sniff(path, name);
          if (kind === "archive") notes.push(`Skipped nested archive: ${name}`);
          else if (kind === "subtitle") subtitles.push({ path, name });
          else if (await hasVideo(path, signal)) videos.push({ path, name });
          else await rm(path);
        }
        if (notes.length) ctx.report({ note: notes.join("\n") });
        if (videos.length === 0)
          throw new JobError(
            "No video files found in the archive",
            notes.join("\n"),
          );
        return { outputs: await publishMedia(ctx, videos, subtitles) };
      } catch (error) {
        await rm(out, { recursive: true, force: true });
        throw error;
      }
    },
  });
}
