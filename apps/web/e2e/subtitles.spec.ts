import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const fixtures = new URL("../../../fixtures/generated/", import.meta.url);
const screenshots = fileURLToPath(
  new URL(
    "../../../artifacts/screenshots/add-subtitle-pipeline/",
    import.meta.url,
  ),
);

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("E-mail").fill("owner@example.test");
  await page.getByLabel("Passcode", { exact: true }).fill("fixture-passcode");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("textbox", { name: "Video or link" }),
  ).toBeVisible();
});

async function open(
  page: Page,
  fixture = "dual-audio.mkv",
  name = "Episode · Subtitle sample.mkv",
) {
  await page.goto("/");
  await page.getByLabel("Choose upload files").setInputFiles({
    name,
    mimeType: "video/x-matroska",
    buffer: await readFile(new URL(fixture, fixtures)),
  });
  const notification = page.getByText(name + " is ready");
  await expect(notification).toBeVisible();
  await page.getByRole("link", { name: "Open", exact: true }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  return page.getByRole("region", { name: "Subtitles", exact: true });
}

async function screenshot(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: join(screenshots, name + ".png"),
    animations: "disabled",
  });
}

test("selects an embedded Sinhala track, uploads subtitles and corrects the cue encoding", async ({
  page,
}) => {
  const panel = await open(page);
  const embedded = panel.getByRole("radio", { name: /Sinhala.*Text/ });
  await embedded.check();
  await expect(embedded).toBeChecked();
  await expect(panel.getByText("සිංහල උපසිරැසි")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Advanced" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );

  const buffer = await readFile(new URL("sinhala-utf16.srt", fixtures));
  await panel
    .getByLabel("Upload subtitle files")
    .setInputFiles({ name: "episode.si.srt", mimeType: "text/plain", buffer });
  await expect(
    panel.getByRole("radio", { name: /episode.si.srt/ }),
  ).toBeChecked();
  await expect(embedded).not.toBeChecked();
  await expect(panel.getByRole("combobox", { name: "Encoding" })).toHaveText(
    "UTF-16 LE",
  );
  await expect(panel.getByText("සිංහල උපසිරැසි")).toBeVisible();
  await panel.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await screenshot(page, "video-subtitles");
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await screenshot(page, "video-subtitles-mobile");
  await page.setViewportSize({ width: 1280, height: 800 });

  const win = await readFile(new URL("windows.srt", fixtures));
  await panel.getByLabel("Upload subtitle files").setInputFiles({
    name: "episode.en.srt",
    mimeType: "text/plain",
    buffer: win,
  });
  await expect(
    panel.getByRole("radio", { name: /episode.en.srt/ }),
  ).toBeChecked();
  await expect(panel.getByText("Café déjà vu")).toBeVisible();
  const encoding = panel.getByRole("combobox", { name: "Encoding" });
  await encoding.click();
  await page.getByRole("option", { name: "UTF-8", exact: true }).click();
  await expect(panel.getByText("Caf� d�j� vu")).toBeVisible();
  await encoding.click();
  await page.getByRole("option", { name: "Windows-1252", exact: true }).click();
  await expect(panel.getByText("Café déjà vu")).toBeVisible();
});

test("remembers style across videos, resets shift and disables styling for PGS", async ({
  page,
}) => {
  const panel = await open(page, "dual-audio.mkv", "Episode one.mkv");
  await panel.getByRole("radio", { name: /Sinhala.*Text/ }).check();
  await expect(panel.getByText("සිංහල උපසිරැසි")).toBeVisible();
  await panel.getByRole("button", { name: "Advanced" }).click();
  await panel.getByRole("combobox", { name: "Font" }).click();
  await expect(
    page.getByRole("option", { name: "Roboto", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("option", { name: "Noto Sans Sinhala", exact: true })
    .click();
  await panel.getByRole("combobox", { name: "Size" }).click();
  await page.getByRole("option", { name: "Large", exact: true }).click();
  await panel.getByLabel("Text colour").fill("#ffcc00");
  await panel
    .getByRole("spinbutton", { name: "Timing shift (ms)" })
    .fill("-1500");
  await expect(
    panel.getByRole("spinbutton", { name: "Timing shift (ms)" }),
  ).toHaveValue("-1500");
  await panel
    .getByRole("button", { name: "Advanced" })
    .evaluate((node) => node.scrollIntoView({ block: "start" }));
  await screenshot(page, "video-advanced");

  const next = await open(page, "pgs.mkv", "Episode two.mkv");
  await next.getByRole("button", { name: "Advanced" }).click();
  await expect(next.getByRole("combobox", { name: "Size" })).toHaveText(
    "Large",
  );
  await expect(next.getByLabel("Text colour")).toHaveValue("#ffcc00");
  await expect(
    next.getByRole("spinbutton", { name: "Timing shift (ms)" }),
  ).toHaveValue("0");
  await next.getByRole("radio", { name: /English.*Image/ }).check();
  await expect(next.getByText("Image subtitles · PGS")).toBeVisible();
  await expect(
    next.getByText("Style can't be changed for image subtitles"),
  ).toBeVisible();
  await expect(next.getByRole("combobox", { name: "Font" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(next.getByRole("combobox", { name: "Size" })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await expect(next.getByLabel("Text colour")).toBeDisabled();
  await expect(
    next.getByRole("spinbutton", { name: "Timing shift (ms)" }),
  ).toBeEnabled();
  await next.getByRole("button", { name: "Shift 100 ms earlier" }).click();
  await expect(
    next.getByRole("spinbutton", { name: "Timing shift (ms)" }),
  ).toHaveValue("-100");
  await next
    .getByRole("button", { name: "Advanced" })
    .evaluate((node) => node.scrollIntoView({ block: "center" }));
  await screenshot(page, "video-image-subtitles");
});
