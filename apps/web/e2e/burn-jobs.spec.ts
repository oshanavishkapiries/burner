import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { JobSummary, LibraryFile } from "@barner/shared";

const fixtures = new URL("../../../fixtures/generated/", import.meta.url);
const sourceNames = {
  multiple: "Three outputs",
  slow: "Slow encode",
  preview: "Sinhala preview",
};
let hdVideo: Buffer;

test.setTimeout(120_000);

test.beforeAll(async () => {
  const directory = await mkdtemp(join(tmpdir(), "barner-ui-fixture-"));
  const file = join(directory, "hd.mkv");
  try {
    execFileSync(process.env.FFMPEG ?? "ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=size=1920x1080:rate=24",
      "-t",
      "10",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-threads",
      "2",
      "-crf",
      "31",
      "-pix_fmt",
      "yuv420p",
      file,
    ]);
    hdVideo = await readFile(file);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

async function screenshot(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: fileURLToPath(
      new URL(
        `../../../artifacts/screenshots/add-burn-jobs/${name}.png`,
        import.meta.url,
      ),
    ),
    animations: "disabled",
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail").fill("owner@example.test");
  await page.getByLabel("Passcode", { exact: true }).fill("fixture-passcode");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("textbox", { name: "Video or link" }),
  ).toBeVisible();
});

test.afterEach(async ({ page }) => {
  async function fixtureIds() {
    const response = await page.request.get("/api/files");
    if (!response.ok()) return [];
    const files = (await response.json()) as LibraryFile[];
    return files
      .filter(({ name }) =>
        Object.values(sourceNames).some((source) =>
          name.startsWith(source + "."),
        ),
      )
      .map(({ id }) => id);
  }

  const ids = await fixtureIds();
  if (!ids.length) return;
  const response = await page.request.get("/api/jobs");
  const { active, queued } = (await response.json()) as {
    active: JobSummary[];
    queued: JobSummary[];
  };
  const jobs = [...active, ...queued].filter((job) =>
    job.inputFileIds.some((id) => ids.includes(id)),
  );
  for (const { id } of jobs) await page.request.post(`/api/jobs/${id}/cancel`);
  if (jobs.length)
    await expect
      .poll(
        async () => {
          const current = await Promise.all(
            jobs.map(
              async ({ id }) =>
                (await (
                  await page.request.get(`/api/jobs/${id}`)
                ).json()) as JobSummary,
            ),
          );
          return current.every(({ finishedAt }) => finishedAt !== null);
        },
        { timeout: 15_000 },
      )
      .toBe(true);
  const deleted = await page.request.post("/api/files/delete", {
    data: { ids: await fixtureIds() },
  });
  expect(deleted.status()).toBe(204);
});

async function uploadSinhala(page: Page, source: string) {
  await page.getByLabel("Upload subtitle files").setInputFiles({
    name: source + ".si.srt",
    mimeType: "application/x-subrip",
    buffer: await readFile(new URL("sinhala.srt", fixtures)),
  });
}

async function openVideo(page: Page, name: string, buffer?: Buffer) {
  await page.getByLabel("Choose upload files").setInputFiles({
    name,
    mimeType: "video/x-matroska",
    buffer: buffer ?? (await readFile(new URL("dual-audio.mkv", fixtures))),
  });
  await expect(page.getByText(name + " is ready")).toBeVisible({
    timeout: 45_000,
  });
  await page.getByRole("link", { name: "Open", exact: true }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  return page.getByRole("region", { name: "Output", exact: true });
}

async function mockSlowEncoding(page: Page) {
  const submitted: {
    presets: string[];
    codec: string;
    speed: string;
    confirmed?: boolean;
  }[] = [];
  let burns: unknown[] = [];
  await page.route("**/api/videos/*/encoding", (route) =>
    route.fulfill({
      json: {
        presets: ["1080p", "720p", "480p"],
        defaultPreset: "1080p",
        defaultCodec: "h264",
        speeds: { h264: "balanced", h265: "faster" },
        slowJobHours: 6,
        outputs: [],
        burns,
        preview: null,
      },
    }),
  );
  await page.route("**/api/videos/*/estimates", (route) => {
    const { presets, speed } = route.request().postDataJSON() as {
      presets: string[];
      speed: string;
    };
    const estimates = (seconds: number) =>
      presets.map((preset) => ({
        preset,
        bytes: 536870912,
        seconds,
        available: true,
      }));
    const offer = speed !== "fastest";
    return route.fulfill({
      json: {
        estimates: estimates(offer ? 14 * 3600 : 3600),
        faster: offer ? estimates(3600) : null,
        fasterSpeed: offer ? "fastest" : null,
        measuring: false,
      },
    });
  });
  await page.route("**/api/videos/*/burns", (route) => {
    const body = route.request().postDataJSON() as (typeof submitted)[number];
    submitted.push(body);
    burns = body.presets.map((preset, index) => ({
      id: String(index),
      preset,
      codec: body.codec,
      state: "queued",
      progress: 0,
      bytes: 536870912,
    }));
    return route.fulfill({
      json: { ids: body.presets.map((_, index) => String(index)) },
    });
  });
  return submitted;
}

test("defaults to 1080p H.264 and submits one job per selected preset", async ({
  page,
}) => {
  const output = await openVideo(page, sourceNames.multiple + ".mkv", hdVideo);
  const burn = output.getByRole("button", { name: "Burn", exact: true });
  await expect(
    output.getByRole("button", { name: "1080p", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    output.getByRole("button", { name: "H.264", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(burn).toBeDisabled();
  await expect(output.getByText("Choose subtitles first")).toBeVisible();
  await uploadSinhala(page, sourceNames.multiple);
  await output.getByRole("button", { name: "720p", exact: true }).click();
  await output.getByRole("button", { name: "480p", exact: true }).click();
  await expect(output.getByText(/Space available now/)).toHaveCount(3);
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/burns"),
  );
  await burn.click();
  const response = await created;
  expect(response.status()).toBe(201);
  const { ids } = (await response.json()) as { ids: string[] };
  expect(new Set(ids).size).toBe(3);
  const jobs = await Promise.all(
    ids.map(async (id) => {
      const job = await page.request.get("/api/jobs/" + id);
      expect(job.ok()).toBe(true);
      return job.json();
    }),
  );
  expect(jobs).toMatchObject(
    ["1080p", "720p", "480p"].map((preset) => ({
      kind: "burn",
      title: `Three outputs.mkv · ${preset}`,
    })),
  );
  const outputs = page.getByRole("region", { name: "Outputs", exact: true });
  for (const preset of ["1080p", "720p", "480p"])
    await expect(
      outputs.getByText(new RegExp(preset + " · H[.]264")).first(),
    ).toBeVisible();
  await output.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await expect(page.getByText("3 burns queued", { exact: true })).toBeHidden({
    timeout: 8000,
  });
  await screenshot(page, "video-output");
  await page.setViewportSize({ width: 390, height: 844 });
  await output.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await expect(burn).toBeVisible();
  await screenshot(page, "video-output-mobile");
});

test("offers the faster estimate before submitting a slow burn", async ({
  page,
}) => {
  const submitted = await mockSlowEncoding(page);
  const output = await openVideo(page, sourceNames.slow + ".mkv");
  await page.getByRole("radio", { name: /Sinhala.*Text/ }).check();
  await output.getByRole("button", { name: "H.265", exact: true }).click();
  await expect(output.getByText(/14 h/)).toBeVisible();
  await output.getByRole("button", { name: "Burn", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("About 14 hours on this server")).toBeVisible();
  await expect(dialog.getByText(/About 1 hour on this server/)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Start anyway" }),
  ).toBeVisible();
  expect(submitted).toHaveLength(0);
  await screenshot(page, "slow-job");
  await dialog.getByRole("button", { name: "Use a faster setting" }).click();
  await expect(dialog).toBeHidden();
  expect(submitted).toMatchObject([{ codec: "h265", speed: "fastest" }]);
  await output.getByRole("button", { name: "Advanced", exact: true }).click();
  await output.getByRole("combobox", { name: "Encoder speed" }).click();
  await page
    .getByRole("option", { name: "Better quality", exact: true })
    .click();
  await expect(output.getByText(/14 h/)).toBeVisible();
  await output.getByRole("button", { name: "Burn", exact: true }).click();
  await dialog.getByRole("button", { name: "Start anyway" }).click();
  await expect(dialog).toBeHidden();
  expect(submitted[1]).toMatchObject({
    codec: "h265",
    speed: "quality",
    confirmed: true,
  });
});

test("shows overridden tuning on Jobs", async ({ page }) => {
  await page.route("**/api/system", (route) =>
    route.fulfill({
      json: {
        tuning: {
          cpus: 8,
          memoryBytes: 16 * 1024 ** 3,
          burnConcurrency: 3,
          threads: 2,
          speeds: { h264: "balanced", h265: "faster" },
          concurrencyOverridden: true,
          speedOverridden: false,
          threadsOverridden: false,
        },
        benchmark: {
          status: "ready",
          results: [{ codec: "h264", speed: "balanced", fps: 72.6 }],
        },
        storage: {
          totalBytes: 24 * 1024 ** 3,
          freeBytes: 20 * 1024 ** 3,
          used: 4 * 1024 ** 3,
          reserved: 1024 ** 3,
          available: 5 * 1024 ** 3,
          budget: 10 * 1024 ** 3,
          limit: 10 * 1024 ** 3,
        },
        health: {
          status: "ok",
          sinhalaShaping: true,
          tools: { ffmpeg: "7.1", ffprobe: "7.1" },
        },
      },
    }),
  );
  await page.getByRole("link", { name: "Jobs", exact: true }).click();
  await page.getByRole("button", { name: "System", exact: true }).click();
  await expect(
    page.getByText("Parallel burns: 3 (set in .env)", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("H.264 · Balanced · 72.6 fps", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("region", { name: "System", exact: true })
    .last()
    .evaluate((node) => node.scrollIntoView({ block: "nearest" }));
  await screenshot(page, "jobs-system");
});

test("previews the uploaded Sinhala fixture and allows choosing another start", async ({
  page,
}) => {
  const output = await openVideo(page, sourceNames.preview + ".mkv", hdVideo);
  await uploadSinhala(page, sourceNames.preview);
  await expect(page.getByText("සිංහල උපසිරැසි")).toBeVisible();
  await output.getByRole("button", { name: "Preview", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Preview" });
  await expect(dialog.getByRole("textbox", { name: "Start time" })).toHaveValue(
    "00:00:01",
  );
  const player = dialog.locator("video");
  await expect(player).toBeVisible({ timeout: 60_000 });
  await expect
    .poll(() =>
      player.evaluate((node) => (node as HTMLVideoElement).readyState),
    )
    .toBeGreaterThanOrEqual(2);
  await player.evaluate((node) => {
    const video = node as HTMLVideoElement;
    video.pause();
    return new Promise<void>((resolve) => {
      video.addEventListener("seeked", () => resolve(), { once: true });
      video.currentTime = 0.8;
    });
  });
  await screenshot(page, "preview-sinhala");
  await expect(dialog.getByRole("link", { name: "Download" })).toHaveAttribute(
    "href",
    /\/d\//,
  );
  await dialog.getByRole("textbox", { name: "Start time" }).fill("00:00:04");
  await dialog.getByRole("button", { name: "Render preview" }).click();
  await expect(
    dialog.getByText("No subtitles in this part — try another start time"),
  ).toBeVisible({ timeout: 60_000 });
});
