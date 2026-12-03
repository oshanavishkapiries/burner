import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import type { LibraryFile } from "@barner/shared";

test.skip(
  Boolean(process.env.BARNER_E2E_URL),
  "The Files tests use the local fixture library",
);

const video = "සිංහල s01e02.mkv";
const output = "s01e02.1080p.mp4";
const extra = "s01e03.720p.mp4";
const stale = "missing.srt";
const blocker = "active-source.mkv";
const screenshot = async (page: Page, name: string) => {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: fileURLToPath(
      new URL(
        `../../../artifacts/screenshots/add-storage-and-files/${name}.png`,
        import.meta.url,
      ),
    ),
    animations: "disabled",
  });
};
const row = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ hasText: name });

async function login(page: Page) {
  await page.goto("/files");
  await page.getByLabel("E-mail").fill("owner@example.test");
  await page.getByLabel("Passcode", { exact: true }).fill("fixture-passcode");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Files", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("list", { name: "Stored files" })).toBeVisible();
}

async function action(page: Page, file: string, name: string) {
  await page
    .getByRole("button", { name: "Actions for " + file, exact: true })
    .click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}

test("filters and searches newest-first files including Sinhala, and opens a source video", async ({
  page,
}) => {
  await login(page);
  await expect(page.getByRole("listitem").first()).toContainText(stale);
  await expect(row(page, output)).toContainText("Deletes in 2 days");
  await expect(row(page, stale)).toContainText("Missing");
  await expect(
    row(page, stale).getByRole("button", { name: "Delete " + stale }),
  ).toBeVisible();
  await expect(
    row(page, stale).getByRole("button", { name: /Actions/ }),
  ).toHaveCount(0);
  await screenshot(page, "files");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBe(390);
  await screenshot(page, "files-mobile");
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.getByRole("button", { name: "Outputs", exact: true }).click();
  await expect(row(page, extra)).toBeVisible();
  await expect(row(page, video)).toHaveCount(0);
  const search = page.getByRole("textbox", { name: "Search files" });
  await search.fill("S01E02");
  await expect(page.getByRole("listitem")).toHaveCount(1);
  await expect(row(page, output)).toBeVisible();
  await page.getByRole("button", { name: "Videos", exact: true }).click();
  await search.fill("සිංහල");
  await expect(page.getByRole("listitem")).toHaveCount(1);
  await search.fill("unmatched");
  await expect(page.getByText("No files match your search.")).toBeVisible();
  await search.fill("සිංහල");
  await page.getByRole("link", { name: video, exact: true }).click();
  await expect(page).toHaveURL(/\/videos\/[^/]+$/);
  await expect(page.getByRole("heading", { name: video })).toBeVisible();
  await screenshot(page, "video");
  await page.setViewportSize({ width: 390, height: 844 });
  await screenshot(page, "video-mobile");
  await page.getByRole("link", { name: "Back to Files" }).click();
  await expect(page).toHaveURL(/\/files$/);
});

test("downloads and copies a login-free URL, then edits, regenerates and revokes it", async ({
  page,
  context,
  playwright,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await login(page);
  await action(page, video, "Pin");
  await expect(row(page, video)).toContainText("Pinned");
  await action(page, video, "Unpin");
  await expect(row(page, video)).toContainText("Deletes in");

  const download = page.waitForEvent("download");
  await action(page, video, "Download");
  expect((await download).suggestedFilename()).toBe(video);
  await action(page, video, "Copy link");
  await expect(
    page.getByText("Link copied. Anyone with the link can download this file."),
  ).toBeVisible();
  const first = await page.evaluate(() => navigator.clipboard.readText());
  expect(first).toContain("/d/");
  const visitor = await playwright.request.newContext();
  try {
    expect((await visitor.get(first)).status()).toBe(200);
    await action(page, video, "Link settings");
    const dialog = page.getByRole("dialog", { name: "Link settings" });
    const url = dialog.getByLabel("Download URL");
    await expect(url).toHaveValue(first);
    // Keep the live token out of the committed screenshot.
    await url.evaluate((input) => {
      (input as HTMLInputElement).scrollLeft = 0;
    });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: fileURLToPath(
        new URL(
          "../../../artifacts/screenshots/add-storage-and-files/link-settings.png",
          import.meta.url,
        ),
      ),
      animations: "disabled",
      style: "input[readonly] { -webkit-text-security: disc; }",
    });

    await dialog.getByLabel("Expires at").fill("2020-01-01T12:00");
    await dialog.getByRole("button", { name: "Save expiry" }).click();
    await expect(dialog.getByText("This link has expired.")).toBeVisible();
    expect((await visitor.get(first)).status()).toBe(404);
    await dialog.getByRole("button", { name: "Clear expiry" }).click();
    await expect(dialog.getByText("This link has expired.")).toHaveCount(0);
    expect((await visitor.get(first)).status()).toBe(200);
    await dialog.getByRole("button", { name: "Regenerate" }).click();
    await expect(url).not.toHaveValue(first);
    const second = await url.inputValue();
    expect((await visitor.get(first)).status()).toBe(404);
    expect((await visitor.get(second)).status()).toBe(200);
    await dialog.getByRole("button", { name: "Revoke" }).click();
    await expect(dialog.getByText("This link has been revoked.")).toBeVisible();
    expect((await visitor.get(second)).status()).toBe(404);
    await dialog.getByRole("button", { name: "Regenerate" }).click();
    await expect(url).toBeVisible();
    expect((await visitor.get(await url.inputValue())).status()).toBe(200);
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await visitor.dispose();
  }
});

test("updates the meter from SSE after a 4 GB deletion without a reload", async ({
  page,
}) => {
  const connected = page.waitForResponse(
    (response) => response.url().endsWith("/api/events") && response.ok(),
  );
  await login(page);
  const meter = page.getByRole("region", { name: "Storage usage" });
  await expect(meter).toContainText("4 GB used");
  const stream = await connected;
  expect(stream.headers()["content-type"]).toContain("text/event-stream");
  const files = (await (
    await page.request.get("/api/files")
  ).json()) as LibraryFile[];
  const large = files.find((file) => file.name === "archive-output.mp4")!;
  const response = await page.request.post("/api/files/delete", {
    data: { ids: [large.id] },
  });
  expect(response.status()).toBe(204);
  await expect(row(page, large.name)).toHaveCount(0);
  await expect(meter).toContainText("36 B used");
  expect(
    await page.evaluate(
      () => performance.getEntriesByType("navigation").length,
    ),
  ).toBe(1);
});

test("confirms multi-delete, refuses an in-use file with a job link, and deletes a missing record", async ({
  page,
}) => {
  await login(page);
  for (const name of [output, extra])
    await page.getByRole("checkbox", { name: "Select " + name }).check();
  await page.getByRole("button", { name: "Delete selected" }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: "Delete 2 files (12 B)" }),
  ).toBeVisible();
  await screenshot(page, "delete-confirmation");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(row(page, output)).toBeVisible();
  await page.getByRole("button", { name: "Delete selected" }).click();
  await dialog.getByRole("button", { name: "Delete 2 files (12 B)" }).click();
  await expect(row(page, output)).toHaveCount(0);
  await expect(row(page, extra)).toHaveCount(0);

  await action(page, blocker, "Delete");
  await dialog.getByRole("button", { name: "Delete 1 file (6 B)" }).click();
  await expect(dialog.getByText("Used by an active job")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "View job" })).toHaveAttribute(
    "href",
    "/jobs/running-burn",
  );
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(row(page, blocker)).toBeVisible();

  await row(page, stale)
    .getByRole("button", { name: "Delete " + stale })
    .click();
  await dialog.getByRole("button", { name: "Delete 1 file (0 B)" }).click();
  await expect(row(page, stale)).toHaveCount(0);
});

test("links to Home from an empty library", async ({ page }) => {
  await page.route("**/api/files", (route) => route.fulfill({ json: [] }));
  await page.route("**/api/storage", (route) =>
    route.fulfill({
      json: {
        used: 0,
        reserved: 0,
        available: 10 * 1024 ** 3,
        budget: 10 * 1024 ** 3,
        limit: 10 * 1024 ** 3,
      },
    }),
  );
  await page.goto("/files");
  await page.getByLabel("E-mail").fill("owner@example.test");
  await page.getByLabel("Passcode", { exact: true }).fill("fixture-passcode");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("No files yet.")).toBeVisible();
  await screenshot(page, "files-empty");
  await page.getByRole("link", { name: "Go to Home to add a video" }).click();
  await expect(
    page.getByRole("textbox", { name: "Video or link" }),
  ).toBeVisible();
});
