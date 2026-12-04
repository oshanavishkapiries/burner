import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const email = "owner@example.test";
const passcode = "fixture-passcode";
const ffmpeg = (...args: string[]) =>
  execFileSync("ffmpeg", ["-v", "error", "-filter_threads", "1", ...args]);

test("container flow uploads, previews, burns 720p and resumes a tokenised download", async ({
  page,
}) => {
  test.skip(!process.env.BARNER_E2E_URL, "Requires the built Docker container");
  test.setTimeout(180_000);
  const dir = mkdtempSync(join(tmpdir(), "barner-container-e2e-"));
  try {
    const source = join(dir, "Sinhala sample.mkv");
    const srt = join(dir, "Sinhala.srt");
    const preview = join(dir, "preview.mp4");
    const output = join(dir, "output.mp4");
    ffmpeg(
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=1920x1080:r=24",
      "-vf",
      "drawbox=x=0:y=750:w=iw:h=330:color=black:t=fill",
      "-t",
      "12",
      "-c:v",
      "libx264",
      "-threads",
      "4",
      "-preset",
      "veryfast",
      "-g",
      "24",
      source,
    );
    writeFileSync(srt, "1\n00:00:01,000 --> 00:00:04,000\nසිංහල උපසිරැසි\n");

    await page.goto("/");
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Passcode", { exact: true }).fill(passcode);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByLabel("Choose upload files").setInputFiles(source);
    await expect(page.getByText("Sinhala sample.mkv is ready")).toBeVisible({
      timeout: 45_000,
    });
    await page.getByRole("link", { name: "Open", exact: true }).click();
    await expect(page.getByRole("region", { name: "Source" })).toContainText(
      "1920×1080",
      { timeout: 45_000 },
    );
    await page.getByLabel("Upload subtitle files").setInputFiles(srt);
    await expect(page.getByText("සිංහල උපසිරැසි")).toBeVisible();
    const card = page.getByRole("region", { name: "Output", exact: true });
    const previewButton = card.getByRole("button", {
      name: "Preview",
      exact: true,
    });
    const dialog = page.getByRole("dialog", { name: "Preview" });
    const downloadPreview = dialog.getByRole("link", {
      name: "Download",
      exact: true,
    });

    const started = Date.now();
    await previewButton.click();
    await expect(downloadPreview).toBeVisible({ timeout: 60_000 });
    const elapsed = (Date.now() - started) / 1000;
    expect(elapsed).toBeLessThan(60);
    console.log(
      `1080p preview on a four-CPU container completed in ${elapsed.toFixed(2)} s`,
    );
    await dialog.getByRole("button", { name: "Close", exact: true }).click();

    await card.getByRole("button", { name: "720p", exact: true }).click();
    await card.getByRole("button", { name: "1080p", exact: true }).click();
    await previewButton.click();
    await expect(downloadPreview).toBeVisible({ timeout: 60_000 });
    const previewUrl = await downloadPreview.getAttribute("href");
    expect(previewUrl).toContain("/d/");
    execFileSync("curl", ["-fsS", previewUrl!, "-o", preview]);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();

    const system = await page.request.get("/api/system");
    expect((await system.json()).tuning.cpus).toBe(4);
    await expect
      .poll(
        async () =>
          (await (await page.request.get("/api/system")).json()).benchmark
            .status,
        { timeout: 60_000 },
      )
      .toBe("ready");
    const burn = card.getByRole("button", { name: "Burn", exact: true });
    await expect(burn).toBeEnabled({ timeout: 60_000 });
    await burn.click();
    const outputs = page.getByRole("region", { name: "Outputs", exact: true });
    const download = outputs.getByRole("link", {
      name: "Download",
      exact: true,
    });
    await expect(download).toBeVisible({ timeout: 75_000 });
    const url = await download.getAttribute("href");
    expect(url).toContain("/d/");
    execFileSync("curl", ["-fsS", "-r", "0-16383", url!, "-o", output]);
    expect(readFileSync(output)).toHaveLength(16_384);
    const prefix = readFileSync(output);
    const status = execFileSync(
      "curl",
      ["-fsS", "-C", "-", "-o", output, "-w", "%{http_code}", url!],
      { encoding: "utf8" },
    );
    expect(status).toBe("206");
    expect(readFileSync(output).subarray(0, prefix.length).equals(prefix)).toBe(
      true,
    );
    const { streams, format } = JSON.parse(
      execFileSync(
        "ffprobe",
        ["-v", "error", "-show_streams", "-show_format", "-of", "json", output],
        { encoding: "utf8" },
      ),
    );
    expect(streams[0]).toMatchObject({
      codec_name: "h264",
      width: 1280,
      height: 720,
    });
    expect(Number(format.duration)).toBeCloseTo(12, 0);
    const frame = (path: string, time: string) =>
      ffmpeg(
        "-ss",
        time,
        "-i",
        path,
        "-vf",
        "crop=1280:135:0:585,format=gray",
        "-frames:v",
        "1",
        "-threads",
        "1",
        "-f",
        "rawvideo",
        "pipe:1",
      ).map((pixel) => Number(pixel >= 160));
    const a = frame(preview, "0.5");
    const b = frame(output, "1.5");
    expect(b.length).toBe(a.length);
    let common = 0;
    let union = 0;
    for (let i = 0; i < a.length; i++) {
      common += a[i] && b[i];
      union += a[i] || b[i];
    }
    expect(union).toBeGreaterThan(300);
    expect(common / union).toBeGreaterThan(0.95);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
