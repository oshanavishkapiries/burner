import { expect, it } from "vitest";
import { loginSchema } from "./index.js";
it("validates the login payload without altering the passcode", () => {
  expect(
    loginSchema.parse({ email: "owner@example.test", passcode: " spaced " })
      .passcode,
  ).toBe(" spaced ");
  expect(loginSchema.safeParse({ email: "owner@example.test" }).success).toBe(
    false,
  );
});
