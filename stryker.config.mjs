/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
const config = {
  packageManager: "npm",
  testRunner: "vitest",
  vitest: {
    configFile: "vitest.mutation.config.mts",
    related: true,
  },
  // Never copy local secret files into .stryker-tmp/ (failed runs can leave the sandbox on disk).
  ignorePatterns: [".env*"],
  mutate: [
    "src/lib/**/*.ts",
    "!src/lib/**/*.test.ts",
    "!src/lib/**/*.property.test.ts",
    "!src/lib/**/testData.ts",
    "!src/lib/**/types.ts",
    "!src/lib/result.ts",
    // Excluded from default mutation run: assignSlots.test.ts runs a 5,000-game stack-depth
    // stress test whose inner-loop instrumentation exceeds Vitest's 60s dry-run timeout.
    "!src/lib/scheduler/assignSlots.ts",
  ],
  reporters: ["progress", "clear-text", "html", "json"],
  htmlReporter: {
    fileName: "reports/mutation/index.html",
  },
  jsonReporter: {
    fileName: "reports/mutation/mutation.json",
  },
  coverageAnalysis: "perTest",
  thresholds: {
    high: 80,
    low: 60,
    break: 70,
  },
};

export default config;
