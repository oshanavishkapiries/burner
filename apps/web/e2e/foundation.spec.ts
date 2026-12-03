import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

const email = "owner@example.test";
const passcode = "fixture-passcode";
const screenshot = (page: Page, name: string) =>
  page.screenshot({
    path: fileURLToPath(
      new URL(
        "../../../artifacts/screenshots/setup-foundation/" + name + ".png",
        import.meta.url,
      ),
    ),
    animations: "disabled",
  });

async function login(page: Page) {
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Passcode", { exact: true }).fill(passcode);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("serves same-origin assets and follows color scheme without reloading", async ({
  page,
  baseURL,
}) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(new URL(request.url()).origin));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const background = await page
    .locator("body")
    .evaluate((body) => getComputedStyle(body).backgroundColor);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("body")).not.toHaveCSS(
    "background-color",
    background,
  );
  expect([...new Set(requests)]).toEqual([baseURL]);
});

test("rejects a wrong passcode, toggles visibility, returns to Jobs, and logs out", async ({
  page,
}) => {
  await page.goto("/jobs");
  await expect(page).toHaveURL(/\/login$/);
  await screenshot(page, "login");
  await page.getByLabel("E-mail").fill(email);
  const input = page.getByLabel("Passcode", { exact: true });
  await input.fill("wrong");
  await page.getByRole("button", { name: "Show passcode" }).click();
  await expect(input).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Hide passcode" }).click();
  await expect(input).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Incorrect e-mail or passcode")).toBeVisible();
  await login(page);
  await expect(page).toHaveURL(/\/jobs$/);
  await expect(page.getByRole("link", { name: "Jobs" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await screenshot(page, "jobs");
  await page.getByRole("button", { name: "Account" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

for (const width of [360, 1280]) {
  test(`navigation, direct reload, and no horizontal overflow at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();
    const fits = async () =>
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBe(width);
    await fits();
    await login(page);
    await expect(
      page.getByRole("textbox", { name: "Video or link" }),
    ).toBeVisible();
    await expect(page.getByText("Upload file")).toBeVisible();
    await expect(page.getByText("Torrent file")).toBeVisible();
    await fits();
    if (width === 360)
      await page.getByRole("button", { name: "Open navigation" }).click();
    else await screenshot(page, "home");
    await page.getByRole("link", { name: "Files" }).click();
    await expect(page.getByRole("heading", { name: "Files" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Files" })).toBeVisible();
    await fits();
    if (width === 1280) await screenshot(page, "files");
    await page.goto("/does-not-exist");
    await expect(
      page.getByRole("heading", { name: "Page not found" }),
    ).toBeVisible();
    await fits();
    if (width === 1280) await screenshot(page, "not-found");
    await page.getByRole("link", { name: "Go to Home" }).click();
    await expect(
      page.getByRole("textbox", { name: "Video or link" }),
    ).toBeVisible();
    if (width === 360) {
      await page.setViewportSize({ width: 390, height: 844 });
      await screenshot(page, "home-mobile");
    }
  });
}

test("shows an offline banner after five seconds and clears it on reconnect", async ({
  page,
  context,
}) => {
  await page.goto("/");
  await login(page);
  await expect(
    page.getByRole("textbox", { name: "Video or link" }),
  ).toBeVisible();
  await context.setOffline(true);
  const banner = page.getByText("Can't reach the server — retrying…");
  await expect(banner).toBeHidden();
  await expect(banner).toBeVisible({ timeout: 9000 });
  await screenshot(page, "offline");
  await context.setOffline(false);
  await expect(banner).toBeHidden();
});

test("shows a real server lockout countdown and disables sign in", async ({
  page,
}) => {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Passcode", { exact: true }).fill("wrong");
  const submit = page.getByRole("button", { name: "Sign in" });
  for (let attempt = 0; attempt < 5; attempt++) {
    await submit.click();
    await expect(page.getByText("Incorrect e-mail or passcode")).toBeVisible();
  }
  await submit.click();
  await expect(
    page.getByText("Too many attempts. Try again in 15 minutes."),
  ).toBeVisible();
  await expect(submit).toBeDisabled();
  await screenshot(page, "login-lockout");
});
