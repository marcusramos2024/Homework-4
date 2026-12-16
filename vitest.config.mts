import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tests/integration/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: ["src/**/*.test.ts", "src/app/**", "src/generated/**"],
      // docs/testing.md: 70% lines overall, 90% for the pure domain code in src/lib.
      thresholds: { lines: 70, "src/lib/**": { lines: 90 } },
    },
  },
});
