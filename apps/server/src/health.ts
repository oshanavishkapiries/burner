import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Health } from "@barner/shared";

const execute = promisify(execFile);
const sample = `[Script Info]
ScriptType: v4.00+
PlayResX: 320
PlayResY: 96
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Noto Sans Sinhala,36,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,5,0,0,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,ශ්‍රී ලංකා
`;

export async function checkShaping(
  render: (mode: "simple" | "complex") => Promise<Buffer>,
) {
  try {
    const [simple, complex] = await Promise.all([
      render("simple"),
      render("complex"),
    ]);
    return (
      simple.length > 0 &&
      simple.length === complex.length &&
      !simple.equals(complex)
    );
  } catch {
    return false;
  }
}

async function shaping(data: string) {
  const dir = await mkdtemp(join(data, "shaping-"));
  try {
    await writeFile(join(dir, "sample.ass"), sample);
    return await checkShaping(async (mode) => {
      const { stdout } = await execute(
        "ffmpeg",
        [
          "-v",
          "error",
          "-filter_threads",
          "1",
          "-f",
          "lavfi",
          "-i",
          "color=black:s=320x96",
          "-vf",
          `ass=sample.ass:shaping=${mode}`,
          "-frames:v",
          "1",
          "-threads",
          "1",
          "-pix_fmt",
          "gray",
          "-f",
          "rawvideo",
          "pipe:1",
        ],
        { cwd: dir, encoding: "buffer", timeout: 10_000 },
      );
      return stdout;
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function version(command: string, arg: string) {
  try {
    const { stdout } = await execute(command, [arg], { timeout: 5000 });
    return stdout.trim().split("\n")[0] || null;
  } catch {
    return null;
  }
}

export async function checkHealth(data = tmpdir()): Promise<Health> {
  const [ffmpeg, ffprobe, aria2c, sevenZip, sinhalaShaping] = await Promise.all(
    [
      version("ffmpeg", "-version"),
      version("ffprobe", "-version"),
      version("aria2c", "--version"),
      version("7zz", "i").then((result) => result ?? version("7z", "i")),
      shaping(data),
    ],
  );
  const tools = { ffmpeg, ffprobe, aria2c, sevenZip };
  return {
    status:
      sinhalaShaping && Object.values(tools).every(Boolean) ? "ok" : "degraded",
    tools,
    sinhalaShaping,
  };
}

export async function subtitleFonts(
  userFonts = "/data/fonts",
): Promise<string[]> {
  const directories = [
    "/usr/share/fonts/barner",
    fileURLToPath(new URL("../../../fonts/", import.meta.url)),
    userFonts,
  ];
  const { stdout } = await execute(
    "fc-list",
    ["--format", "%{file}\t%{family}\n"],
    { timeout: 5000 },
  );
  const names = new Set<string>();
  for (const row of stdout.split("\n")) {
    const [file, families] = row.split("\t");
    if (
      !families ||
      ![".ttf", ".otf"].includes(extname(file).toLowerCase()) ||
      !directories.some((dir) => {
        const path = relative(dir, file);
        return path && path !== ".." && !path.startsWith("../");
      })
    )
      continue;
    for (const name of families.split(",")) names.add(name.trim());
  }
  return [...names].sort((a, b) => a.localeCompare(b, "en"));
}
