import { existsSync } from "node:fs";
import { defineConfig } from "prisma/config";

// Prisma 7 does not load env files. Locally the URLs live in .env.local; in CI and on
// Vercel they are real environment variables, which loadEnvFile never overrides.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

// The CLI (migrate, studio) uses a direct, unpooled connection. The app uses the pooled
// DATABASE_URL at runtime (src/server/db.ts). PRISMA_TARGET=test points the CLI at the
// integration-test database instead (npm run db:migrate:test).
const url =
  process.env.PRISMA_TARGET === "test"
    ? process.env.DATABASE_URL_TEST
    : process.env.DATABASE_URL_UNPOOLED;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  // `prisma generate` needs no URL, so the build works without one.
  ...(url ? { datasource: { url } } : {}),
});
