import { expect, test, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

test.skip(
  Boolean(process.env.BARNER_E2E_URL),
  "The visual tests use the local fixture library",
);

const shot = async (page: Page, name: string, fullPage = false) => {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: fileURLToPath(
      new URL(
        `../../../artifacts/screenshots/refine-visual-design/${name}.png`,
        import.meta.url,
      ),
    ),
    animations: "disabled",
    fullPage,
  });
};

async function login(page: Page) {
  await page.goto("/");
  await page.getByLabel("E-mail").fill("owner@example.test");
  await page.getByLabel("Passcode", { exact: true }).fill("fixture-passcode");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Video or link")).toBeVisible();
}

const emptyJobs = { active: [], queued: [], history: [] };
async function emptyLibrary(page: Page) {
  await page.route("**/api/files", (route) =>
    route.fulfill({ json: [] }),
  );
  await page.route("**/api/jobs", (route) => route.fulfill({ json: emptyJobs }));
  await page.route("**/api/jobs?section=recent", (route) =>
    route.fulfill({ json: [] }),
  );
}

test("brand assets, fonts and icons are self-hosted", async ({ page, baseURL }) => {
  const origins = new Set<string>();
  page.on("request", (request) => origins.add(new URL(request.url()).origin));
  await page.goto("/");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/assets/brand/manifest.webmanifest",
  );
  for (const path of [
    "/assets/brand/favicon.ico",
    "/assets/brand/favicon.svg",
    "/assets/brand/icon-192.png",
    "/assets/brand/icon-512.png",
    "/assets/brand/maskable-512.png",
    "/assets/brand/apple-touch-icon.png",
  ]) {
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
  }
  const manifest = await (
    await page.request.get("/assets/brand/manifest.webmanifest")
  ).json();
  expect(manifest.name).toBe("Barner");
  await page.evaluate(() => document.fonts.ready);
  expect(
    await page.evaluate(() => document.fonts.check('16px "Google Sans Flex Variable"')),
  ).toBe(true);
  expect([...origins]).toEqual([new URL(baseURL!).origin]);
});

test("login shows the brand and an illustration", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("img", { name: "Barner" })).toBeVisible();
  await expect(page.locator("[data-illustration]")).toHaveAttribute("aria-hidden", "true");
  await shot(page, "login");
});

test("empty Files and Jobs show illustrations", async ({ page }) => {
  await login(page);
  await shot(page, "home");
  await emptyLibrary(page);
  await page.getByRole("link", { name: "Files" }).click();
  await expect(page.getByText("No files yet.")).toBeVisible();
  await expect(page.locator("[data-illustration]")).toBeVisible();
  await shot(page, "files-empty");
  await page.getByRole("link", { name: "Jobs" }).click();
  await expect(page.getByRole("link", { name: "Jobs" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("No jobs yet.")).toBeVisible();
  await expect(page.locator("[data-illustration]")).toBeVisible();
  await shot(page, "jobs-empty");
  await page.goto("/missing-page");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.locator("[data-illustration]")).toBeVisible();
  await shot(page, "not-found");
});

test("files use colour-coded kind icons", async ({ page }) => {
  await login(page);
  await page.getByRole("link", { name: "Files" }).click();
  await expect(page.getByRole("list", { name: "Stored files" })).toBeVisible();
  const expected: Record<string, string> = {
    video: "rgb(234, 67, 53)",
    subtitle: "rgb(66, 133, 244)",
    output: "rgb(52, 168, 83)",
    preview: "rgb(251, 188, 4)",
  };
  const icons = await page.locator("[data-kind]").evaluateAll((nodes) =>
    nodes.map((node) => [node.getAttribute("data-kind")!, getComputedStyle(node).color]),
  );
  expect(icons.length).toBeGreaterThan(0);
  for (const [kind, colour] of icons) expect(colour, kind).toBe(expected[kind]);
  await shot(page, "files");
  for (const [kind, title, behavior] of [
    ["transfer", "Episode 05.mkv", "complete"],
    ["analyse", "Episode 05.mkv", "fail"],
    ["burn", "Episode 05 · 1080p", "wait"],
    ["preview", "Episode 05 · preview", "hold"],
  ]) {
    const response = await page.request.post("/api/test/jobs", {
      data: { kind, title, behavior },
    });
    expect(response.status()).toBe(201);
  }
  await page.getByRole("link", { name: "Jobs" }).click();
  await expect(page.getByText("Failed", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Jobs", exact: true })).toBeVisible();
  await shot(page, "jobs", true);
  for (const job of await page.request.get("/api/jobs").then((r) => r.json()).then(
    (lists: Record<string, { id: string; state: string }[]>) => Object.values(lists).flat(),
  ))
    if (["queued", "waiting", "running"].includes(job.state))
      await page.request.post(`/api/jobs/${job.id}/cancel`);
});

test.describe("dark scheme", () => {
  test.use({ colorScheme: "dark" });
  test("dark login, home and empty files", async ({ page }) => {
    await page.goto("/login");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(19, 19, 20)");
    await shot(page, "login-dark");
    await login(page);
    await shot(page, "home-dark");
    await emptyLibrary(page);
    await page.getByRole("link", { name: "Files" }).click();
    await expect(page.locator("[data-illustration]")).toBeVisible();
    await shot(page, "files-empty-dark");
  });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 360, height: 780 } });
  test("mobile home and drawer", async ({ page }) => {
    await login(page);
    await shot(page, "home-mobile");
    await page.getByRole("button", { name: "Open navigation" }).click();
    await shot(page, "drawer-mobile");
  });
});
