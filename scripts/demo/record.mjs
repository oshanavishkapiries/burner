// Records a walkthrough of a running Barner instance (upload, subtitles, preview, burn).
// Usage: BARNER_URL=http://localhost:8080 BARNER_EMAIL=... BARNER_PASSCODE=... \
//        BARNER_CHROMIUM=/usr/bin/google-chrome node scripts/demo/record.mjs <out-dir>
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.env.BARNER_URL ?? "http://localhost:8080";
const out = process.argv[2] ?? "docs/media";
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "barner-demo-"));
const source = join(work, "Sample movie.mkv");
const srt = join(work, "Sinhala.srt");
execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=1920x1080:r=24",
  "-vf", "drawbox=x=0:y=750:w=iw:h=330:color=black:t=fill", "-t", "10", "-c:v", "libx264",
  "-preset", "veryfast", "-g", "24", source]);
writeFileSync(srt, "1\n00:00:01,000 --> 00:00:04,000\nසිංහල උපසිරැසි\n\n2\n00:00:05,000 --> 00:00:09,000\nBarner burns subtitles into your video\n");

const browser = await chromium.launch({ executablePath: process.env.BARNER_CHROMIUM });
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: work, size: { width: 1280, height: 720 } },
});
const page = await context.newPage();
const pause = (ms) => page.waitForTimeout(ms);
await page.goto(url);
await pause(1500);
await page.getByLabel("E-mail").fill(process.env.BARNER_EMAIL);
await page.getByLabel("Passcode", { exact: true }).fill(process.env.BARNER_PASSCODE);
await pause(600);
await page.getByRole("button", { name: "Sign in" }).click();
await page.getByLabel("Video or link").waitFor();
await pause(1500);
await page.getByLabel("Choose upload files").setInputFiles(source);
await page.getByText("Sample movie.mkv is ready").waitFor({ timeout: 90_000 });
await pause(1200);
await page.getByRole("link", { name: "Open", exact: true }).click();
await page.getByRole("region", { name: "Source" }).getByText("1920×1080").waitFor({ timeout: 90_000 });
await pause(1500);
await page.getByLabel("Upload subtitle files").setInputFiles(srt);
await page.getByText("සිංහල උපසිරැසි").waitFor();
await pause(2000);
const card = page.getByRole("region", { name: "Output", exact: true });
await card.getByRole("button", { name: "Preview", exact: true }).click();
const dialog = page.getByRole("dialog", { name: "Preview" });
await dialog.getByRole("link", { name: "Download", exact: true }).waitFor({ timeout: 120_000 });
await pause(3000);
await dialog.getByRole("button", { name: "Close", exact: true }).click();
await card.getByRole("button", { name: "720p", exact: true }).click();
await pause(800);
const burn = card.getByRole("button", { name: "Burn", exact: true });
await burn.waitFor();
await burn.click({ timeout: 120_000 });
await page.getByRole("region", { name: "Outputs", exact: true })
  .getByRole("link", { name: "Download", exact: true }).waitFor({ timeout: 240_000 });
await pause(2500);
await page.getByRole("link", { name: "Files", exact: true }).click();
await pause(2500);
const video = page.video();
await context.close();
await browser.close();
const raw = await video.path();
execFileSync("ffmpeg", ["-y", "-v", "error", "-i", raw, "-c:v", "libx264", "-pix_fmt", "yuv420p",
  "-crf", "28", "-preset", "slow", "-movflags", "+faststart", join(out, "demo.mp4")]);
console.log("wrote", join(out, "demo.mp4"));
