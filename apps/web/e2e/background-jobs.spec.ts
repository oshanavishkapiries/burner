import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

const screenshot = async (page: Page, name: string) => {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: fileURLToPath(
      new URL(
        `../../../artifacts/screenshots/add-job-queue/${name}.png`,
        import.meta.url,
      ),
    ),
    animations: "disabled",
  });
};

async function login(page: Page, route: string) {
  await page.goto(route);
  await page.getByLabel("E-mail").fill("owner@example.test");
  await page.getByLabel("Passcode", { exact: true }).fill("fixture-passcode");
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function enqueue(
  page: Page,
  kind: string,
  title: string,
  behavior = "hold",
) {
  const response = await page.request.post("/api/test/jobs", {
    data: { kind, title, behavior },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

async function cancelJob(page: Page, jobId: string) {
  const response = await page.request.post(`/api/jobs/${jobId}/cancel`);
  if (response.status() !== 409) expect(response.status()).toBe(204);
}

test("shows active, waiting and queued jobs, updates through SSE, and confirms running cancellation", async ({
  page,
}) => {
  await login(page, "/jobs");
  await expect(
    page.getByRole("heading", { name: "Jobs", exact: true }),
  ).toBeVisible();
  const running = await enqueue(page, "burn", "Episode 04 · English subtitles");
  const queued = await enqueue(page, "burn", "Episode 05 · English subtitles");
  const waiting = await enqueue(page, "transfer", "Season 02 archive", "wait");
  const failed = await enqueue(page, "preview", "Episode 03 preview", "fail");
  const activeSection = page.getByRole("region", { name: "Active" });
  await expect(
    activeSection.getByText("Needs 9 GB, 6 GB available"),
  ).toBeVisible();
  const progress = page.getByRole("progressbar", {
    name: "Progress for Episode 04 · English subtitles",
  });
  await expect(progress).toBeVisible();
  const initial = await progress.getAttribute("aria-valuenow");
  await expect(progress).not.toHaveAttribute("aria-valuenow", initial!, {
    timeout: 2000,
  });
  await expect(
    activeSection.getByText(/Pass 2 of 2.*1.5×.*remaining/),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "Queue" })
      .getByText("#1 in burn queue", { exact: false }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "History" })
      .getByText("The video file is damaged or incomplete"),
  ).toBeVisible();
  await screenshot(page, "jobs");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await screenshot(page, "jobs-mobile");
  await page.setViewportSize({ width: 1280, height: 800 });

  await page
    .getByRole("button", { name: "Actions for Episode 05 · English subtitles" })
    .click();
  await page.getByRole("menuitem", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "History" })
      .getByText("Episode 05 · English subtitles"),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Actions for Episode 04 · English subtitles" })
    .click();
  await page.getByRole("menuitem", { name: "Cancel" }).click();
  await expect(
    page.getByRole("dialog", { name: "Cancel running job?" }),
  ).toBeVisible();
  await screenshot(page, "jobs-cancel");
  await page.getByRole("button", { name: "Keep running" }).click();
  await expect(progress).toBeVisible();
  await page
    .getByRole("button", { name: "Actions for Episode 04 · English subtitles" })
    .click();
  await page.getByRole("menuitem", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Cancel job" }).click();
  await expect(
    page
      .getByRole("region", { name: "History" })
      .locator(`[id="${running}"]`)
      .getByText("Cancelled"),
  ).toBeVisible();

  await page
    .getByRole("button", { name: "Actions for Season 02 archive" })
    .click();
  await page.getByRole("menuitem", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "History" })
      .locator(`[id="${waiting}"]`)
      .getByText("Cancelled"),
  ).toBeVisible();
  expect(
    (await (await page.request.get(`/api/jobs/${queued}`)).json()).state,
  ).toBe("cancelled");
  expect(
    (await (await page.request.get(`/api/jobs/${failed}`)).json()).state,
  ).toBe("failed");
  expect((await page.request.delete("/api/jobs/history")).ok()).toBe(true);
});

test("copies failure details, retries, downloads output, opens its source, and clears history", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page, "/jobs");
  await expect(
    page.getByRole("heading", { name: "Jobs", exact: true }),
  ).toBeVisible();
  const failed = await enqueue(page, "preview", "Episode 06 preview", "fail");
  const success = await enqueue(page, "burn", "Episode 06 · 720p", "complete");
  const failedRow = page.locator(`[id="${failed}"]`);
  await failedRow
    .getByRole("button", { name: "Actions for Episode 06 preview" })
    .click();
  await page.getByRole("menuitem", { name: "Details" }).click();
  const dialog = page.getByRole("dialog", { name: "Job details" });
  await expect(
    dialog.getByText("The video file is damaged or incomplete"),
  ).toBeVisible();
  await expect(dialog.getByText(/ffmpeg -i episode.mkv/)).toBeVisible();
  await screenshot(page, "jobs-details");
  await dialog.getByRole("button", { name: "Copy log" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "Invalid data found when processing input",
  );
  await dialog.getByRole("button", { name: "Close" }).click();
  await failedRow.getByRole("button").click();
  await page.getByRole("menuitem", { name: "Retry" }).click();
  await expect(page.getByText("Preview · Attempt 2")).toBeVisible();

  const row = page.locator(`[id="${success}"]`);
  await expect(row.getByText("Completed")).toBeVisible();
  await expect(row.getByText(/512 B.*Finished in/)).toBeVisible();
  const actions = page.getByRole("button", {
    name: "Actions for Episode 06 · 720p",
  });
  await actions.click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("episode-job.720p.mp4");

  await actions.click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    /\/d\/[^/]+\/episode-job\.720p\.mp4$/,
  );
  await actions.click();
  await page.getByRole("menuitem", { name: "Open video" }).click();
  await expect(
    page.getByRole("heading", { name: "active-source.mkv" }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Jobs", exact: true }).click();
  await page.getByRole("button", { name: "Clear history" }).click();
  await expect(page.getByText("No finished jobs.")).toBeVisible();
  await page.getByRole("link", { name: "Files", exact: true }).click();
  await expect(
    page.getByText("episode-job.720p.mp4", { exact: true }),
  ).toBeVisible();
  const output = (await (
    await page.request.get(`/api/jobs/${success}`)
  ).json()) as { message: string };
  expect(output.message).toBe("Job not found");
  const files = (await (await page.request.get("/api/files")).json()) as {
    id: string;
    name: string;
  }[];
  const outputFile = files.find(
    (file) => file.name === "episode-job.720p.mp4",
  )!;
  expect(
    (
      await page.request.post("/api/files/delete", {
        data: { ids: [outputFile.id] },
      })
    ).status(),
  ).toBe(204);
});

test("Home shows five recent jobs, including live progress and a link to the matching row", async ({
  page,
}) => {
  await login(page, "/");
  await expect(
    page.getByRole("textbox", { name: "Video or link" }),
  ).toBeVisible();
  for (let episode = 1; episode <= 5; episode++)
    await enqueue(page, "preview", `Episode ${episode} preview`, "fail");
  const transfer = await enqueue(
    page,
    "transfer",
    "Episode 07 · source transfer",
  );
  const recent = page.getByRole("list", { name: "Recent jobs" });
  await expect(recent.getByRole("listitem")).toHaveCount(5);
  await expect(
    recent.getByRole("link", { name: "Episode 1 preview" }),
  ).toHaveCount(0);
  const bar = recent.getByRole("progressbar", {
    name: "Progress for Episode 07 · source transfer",
  });
  await expect(bar).toBeVisible();
  const initial = await bar.getAttribute("aria-valuenow");
  await expect(bar).not.toHaveAttribute("aria-valuenow", initial!, {
    timeout: 2000,
  });
  await screenshot(page, "home");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    390,
  );
  await screenshot(page, "home-mobile");
  await recent
    .getByRole("link", { name: "Episode 07 · source transfer" })
    .click();
  await expect(page).toHaveURL(new RegExp(`/jobs/${transfer}$`));
  await expect(
    page
      .locator(`[id="${transfer}"]`)
      .getByRole("heading", { name: "Episode 07 · source transfer" }),
  ).toBeInViewport();
  await cancelJob(page, transfer);
  expect((await page.request.delete("/api/jobs/history")).ok()).toBe(true);
});
