import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Unit and property tests only: Stryker must never run tests/integration against a real database.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
