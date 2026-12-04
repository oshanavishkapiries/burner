import { spawn, type SpawnOptionsWithStdioTuple } from "node:child_process";
import { basename } from "node:path";
import { createInterface } from "node:readline";

export class JobError extends Error {
  constructor(
    readonly summary: string,
    readonly detail: string,
  ) {
    super(summary);
  }

  static from(error: unknown) {
    return error instanceof JobError
      ? error
      : new JobError(
          "Something went wrong",
          error instanceof Error
            ? (error.stack ?? error.message)
            : String(error),
        );
  }
}

export function runProcess(
  command: string,
  args: string[],
  options: {
    cwd: string;
    signal: AbortSignal;
    onStdout?: (line: string) => void;
    errorSummary?: (stderr: string) => string | undefined;
    errorOnStderr?: (stderr: string) => boolean;
    displayArgs?: string[];
  },
) {
  const { signal, cwd, onStdout } = options;
  signal.throwIfAborted();
  const spawnOptions: SpawnOptionsWithStdioTuple<"ignore", "pipe", "pipe"> = {
    cwd,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  };
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, spawnOptions);
    const lines: string[] = [];
    let count = 0;
    let failure: Error | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    function kill(kind: NodeJS.Signals) {
      if (!child.pid) return;
      if (!spawnOptions.detached) {
        child.kill(kind);
        return;
      }
      try {
        process.kill(-child.pid, kind);
      } catch (error) {
        if (!(
          error instanceof Error &&
          "code" in error &&
          error.code === "ESRCH"
        ))
          failure = JobError.from(error);
      }
    }
    function abort() {
      if (killTimer) return;
      kill("SIGTERM");
      killTimer = setTimeout(() => kill("SIGKILL"), 8000).unref();
    }
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    createInterface({ input: child.stderr, crlfDelay: Infinity }).on(
      "line",
      (line: string) => {
        lines[count++ % 200] = line;
      },
    );
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on(
      "line",
      (line: string) => {
        if (onStdout && !failure && !signal.aborted) {
          try {
            onStdout(line);
          } catch (error) {
            failure = JobError.from(error);
            abort();
          }
        }
      },
    );
    child.on("error", (error) => {
      failure = error;
    });
    child.once("close", (code, exitSignal) => {
      if (killTimer) {
        clearTimeout(killTimer);
        if (spawnOptions.detached) kill("SIGKILL");
      }
      signal.removeEventListener("abort", abort);
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      const offset = count > 200 ? count % 200 : 0;
      const stderr = [...lines.slice(offset), ...lines.slice(0, offset)].join(
        "\n",
      );
      if (code === 0 && !failure && !options.errorOnStderr?.(stderr)) {
        resolve();
        return;
      }
      const invocation = [command, ...(options.displayArgs ?? args)]
        .map((arg) => JSON.stringify(arg))
        .join(" ");
      const result =
        failure?.message ??
        (exitSignal ? `Stopped by ${exitSignal}` : code === 0 ? "Tool reported an error" : `Exit status ${code}`);
      const tool = basename(command);
      const corruptVideo =
        /^ff(?:mpeg|probe)$/.test(tool) &&
        /invalid data found when processing input|moov atom not found|error reading header|file ended prematurely/i.test(
          stderr,
        );
      reject(
        new JobError(
          options.errorSummary?.(stderr) ??
            (corruptVideo
              ? "The video file is damaged or incomplete"
              : "Something went wrong"),
          `${invocation}\n${result}\n${stderr}`,
        ),
      );
    });
  });
}
