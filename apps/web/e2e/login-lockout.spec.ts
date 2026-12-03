import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { fileURLToPath } from "node:url";

const email = "owner@example.test";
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

// Locks the test client's IP, so it runs after every spec that signs in.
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
