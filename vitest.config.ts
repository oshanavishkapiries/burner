import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    include: ["apps/server/**/*.test.ts", "packages/shared/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@barner/shared": new URL(
        "./packages/shared/src/index.ts",
        import.meta.url,
      ).pathname,
    },
  },
});
