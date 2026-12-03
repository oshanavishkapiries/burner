import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const fixtures = new URL("../../../fixtures/generated/", import.meta.url);
const screenshots = fileURLToPath(
  new URL(
    "../../../artifacts/screenshots/add-media-analysis/",
    import.meta.url,
  ),
);
async function screenshot(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: join(screenshots, name + ".png"),
    animations: "disabled",
  });
}

async function login(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail").fill("owner@example.test");
  await page.getByLabel("Passcode", { exact: true }).fill("fixture-passcode");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("textbox", { name: "Video or link" }),
  ).toBeVisible();
}

test("opens an uploaded video from the ready notification, Files and Jobs", async ({
  page,
}) => {
  await login(page);
  const buffer = await readFile(new URL("dual-audio.mkv", fixtures));
  const name = "Episode 04.mkv";
  await page
    .getByLabel("Choose upload files")
    .setInputFiles({ name, mimeType: "video/x-matroska", buffer });
  await expect(page.getByText(name + " is ready")).toBeVisible();
  await screenshot(page, "home-ready");
  await page.getByRole("link", { name: "Open", exact: true }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(page.getByText(/160×90 · H.264 · 25 fps/)).toBeVisible();
  const audio = page.getByRole("region", { name: "Audio tracks" });
  await expect(audio.getByText(/English.*Surround/)).toBeVisible();
  await expect(audio.getByText(/E-AC-3.*6 channels/)).toBeVisible();
  await expect(audio.getByText(/Hindi.*Stereo/)).toBeVisible();
  await expect(audio.getByText("Default")).toBeVisible();
  const subtitles = page.getByRole("region", { name: "Subtitle tracks" });
  await expect(subtitles.getByText(/Sinhala/).first()).toBeVisible();
  await expect(subtitles.getByText("Text", { exact: true })).toBeVisible();
  await expect(subtitles.getByText("Image", { exact: true })).toBeVisible();
  await expect(subtitles.getByText("Forced")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download", exact: true }).click();
  expect((await download).suggestedFilename()).toBe(name);
  await screenshot(page, "video");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    page.getByRole("button", { name: "Delete", exact: true }),
  ).toBeVisible();
  await screenshot(page, "video-mobile");
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.getByRole("link", { name: "Files", exact: true }).click();
  const file = page.getByRole("link", { name, exact: true });
  await expect(file).toBeVisible();
  await screenshot(page, "files");
  await file.click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await page.getByRole("link", { name: "Jobs", exact: true }).click();
  const row = page
    .getByRole("listitem")
    .filter({ hasText: name })
    .filter({ hasText: "Analysis" });
  await expect(row.getByRole("link", { name: "Open video" })).toBeVisible();
  await screenshot(page, "jobs");
  await row.getByRole("link", { name: "Open video" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Files" })).toBeVisible();
  await expect(file).toHaveCount(0);
});

test("refreshes pending analysis via server events and shows the damaged-tail warning", async ({
  page,
}) => {
  await login(page);
  const response = await page.request.post("/api/test/videos");
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  await page.goto("/videos/" + id);
  await expect(
    page.getByRole("progressbar", { name: "Analyzing video" }),
  ).toBeVisible();
  await screenshot(page, "video-pending");
  expect(
    (await page.request.post("/api/test/videos/" + id + "/analyse")).status(),
  ).toBe(201);
  await expect(
    page.getByText(
      "The end of this file looks damaged or incomplete. A burn may stop early.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Source" })).toBeVisible();
  await expect(
    page.getByRole("progressbar", { name: "Analyzing video" }),
  ).toHaveCount(0);
  await screenshot(page, "video-damaged");
  expect(
    (
      await page.request.post("/api/files/delete", { data: { ids: [id] } })
    ).status(),
  ).toBe(204);
});
