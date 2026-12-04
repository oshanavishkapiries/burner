import { expect, test, type Page } from "@playwright/test";
import { mkdtemp, open, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const screenshots = fileURLToPath(new URL("../../../artifacts/screenshots/add-media-ingest/", import.meta.url));
const screenshot = async (page: Page, name: string) => {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(screenshots, name + ".png"), animations: "disabled" });
};
async function login(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail").fill("owner@example.test");
  await page.getByLabel("Passcode", { exact: true }).fill("fixture-passcode");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("textbox", { name: "Video or link" })).toBeVisible();
}

test("dropping two files creates two transfer jobs", async ({ page }) => {
  await login(page);
  const fixture = await readFile(new URL("../../../fixtures/generated/stereo.mp4", import.meta.url));
  const items = await page.evaluateHandle((bytes) => {
    const data = new DataTransfer();
    const media = Uint8Array.from(bytes);
    data.items.add(new File([media], "drop-one.mkv"));
    data.items.add(new File([media], "drop-two.mp4"));
    return data;
  }, [...fixture]);
  await page.getByRole("textbox", { name: "Video or link" }).dispatchEvent("drop", { dataTransfer: items });
  const recent = page.getByRole("list", { name: "Recent jobs" });
  await expect(recent.getByRole("link", { name: "drop-one.mkv" }).first()).toBeVisible();
  await expect(recent.getByRole("link", { name: "drop-two.mp4" }).first()).toBeVisible();
  await expect.poll(async () => {
    const response = await page.request.get("/api/jobs?section=history");
    return (await response.json()).filter((job: { title: string; state: string }) =>
      job.title.startsWith("drop-") && job.state === "completed",
    ).length;
  }).toBe(2);
  await screenshot(page, "home");
  await page.setViewportSize({ width: 390, height: 844 });
  await screenshot(page, "home-mobile");
});

test("resumes a throttled upload after reload at the confirmed offset", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page);
  const directory = await mkdtemp(join(tmpdir(), "burner-e2e-ingest-"));
  const path = join(directory, "resume-fixture.mp4");
  const media = await readFile(new URL("../../../fixtures/generated/stereo.mp4", import.meta.url));
  const padding = Buffer.alloc(8);
  padding.writeUInt32BE(55_000_000 - media.length);
  padding.write("free", 4);
  const file = await open(path, "w");
  await file.writev([media, padding]);
  await file.truncate(55_000_000);
  await file.close();
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false, latency: 30, downloadThroughput: 50_000_000, uploadThroughput: 50_000_000,
    });
    let secondChunk = false;
    await page.route("**/api/uploads/*", async (route) => {
      if (route.request().method() === "PATCH" && route.request().headers()["upload-offset"] === "50000000") {
        secondChunk = true;
        await route.abort("connectionreset");
      } else {
        await route.continue();
      }
    });
    const picker = page.getByLabel("Choose upload files");
    await picker.setInputFiles(path);
    await expect.poll(() => secondChunk, { timeout: 60_000 }).toBe(true);
    await expect(page.getByRole("progressbar", { name: "Progress for resume-fixture.mp4" })).toBeVisible();
    await page.getByRole("link", { name: "Jobs", exact: true }).click();
    await expect(page.getByRole("progressbar", { name: "Progress for resume-fixture.mp4" })).toBeVisible();
    await screenshot(page, "jobs");
    await page.getByRole("link", { name: "Home", exact: true }).click();
    await page.reload();
    await page.unrouteAll({ behavior: "wait" });
    const resumed = page.waitForRequest((request) =>
      request.method() === "PATCH" && request.headers()["upload-offset"] === "50000000",
    );
    await picker.setInputFiles(path);
    await resumed;
    await expect.poll(async () => {
      const response = await page.request.get("/api/files");
      return (await response.json()).filter((entry: { name: string }) => entry.name === "resume-fixture.mp4").length;
    }).toBe(1);
    const files = await (await page.request.get("/api/files")).json() as { id: string; name: string }[];
    const video = files.find((entry) => entry.name === "resume-fixture.mp4")!;
    await page.goto("/videos/" + video.id);
    await expect(page.getByRole("heading", { name: video.name })).toBeVisible();
    await screenshot(page, "video");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

function torrentPack(name: string, episodeBytes: number) {
  const string = (s: string) => `${Buffer.byteLength(s)}:${s}`;
  const files = [
    { name: "Show.S01E01.mkv", bytes: episodeBytes },
    { name: "Show.S01E01.si.srt", bytes: 800 },
    { name: "Show.S01E02.zip", bytes: 1200 },
    { name: "release.nfo", bytes: 200 },
  ];
  const entries = files.map((item) => `d6:lengthi${item.bytes}e4:pathl${string(item.name)}ee`).join("");
  const pieceLength = 2 ** 22;
  const hashes = Math.ceil(files.reduce((sum, item) => sum + item.bytes, 0) / pieceLength) * 20;
  return Buffer.concat([
    Buffer.from(`d4:infod5:filesl${entries}e4:name${string(name)}12:piece lengthi${pieceLength}e6:pieces${hashes}:`),
    Buffer.alloc(hashes),
    Buffer.from("ee"),
  ]);
}

for (const [name, bytes, tooLarge] of [
  ["Season-pack", 1024, false], ["Large-pack", 12 * 1024 ** 3, true],
] as const) {
  test(`${name} preselects media and ${tooLarge ? "disables" : "enables"} Download`, async ({ page }) => {
    await login(page);
    await page.getByLabel("Choose torrent file").setInputFiles({
      name: name + ".torrent", mimeType: "application/x-bittorrent", buffer: torrentPack(name, bytes),
    });
    const dialog = page.getByRole("dialog", { name: "Choose torrent files" });
    await expect(dialog.getByRole("checkbox", { name: /Show.S01E01.mkv/ })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: /Show.S01E01.si.srt/ })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: /Show.S01E02.zip/ })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: /release.nfo/ })).not.toBeChecked();
    const download = dialog.getByRole("button", { name: "Download" });
    if (tooLarge) {
      await expect(download).toBeDisabled();
      await expect(dialog.getByText("Not enough storage")).toBeVisible();
      await screenshot(page, "torrent-selection");
      await dialog.getByRole("checkbox", { name: /Show.S01E01.mkv/ }).uncheck();
    }
    await expect(download).toBeEnabled();
    const jobs = await (await page.request.get("/api/jobs?section=active")).json() as { id: string; title: string }[];
    const current = jobs.find((job) => job.title === name + ".torrent")!;
    expect((await page.request.post(`/api/jobs/${current.id}/cancel`)).status()).toBe(204);
  });
}
