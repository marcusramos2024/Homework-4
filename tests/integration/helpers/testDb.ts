import { existsSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

// Integration tests only ever talk to DATABASE_URL_TEST (a Neon branch named `test`
// locally, a Postgres service container in CI). Locally the URL comes from .env.local.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const url = process.env.DATABASE_URL_TEST;

if (url && (url === process.env.DATABASE_URL || url === process.env.DATABASE_URL_UNPOOLED)) {
  throw new Error("DATABASE_URL_TEST must be a separate test database, not the app database");
}
if (!url && process.env.CI) {
  throw new Error("DATABASE_URL_TEST is required in CI");
}
if (!url) {
  console.warn("DATABASE_URL_TEST is not set: skipping integration tests");
}

export const hasTestDb = Boolean(url);

export function createTestDb(): PrismaClient {
  if (!url) throw new Error("DATABASE_URL_TEST is not set");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

/** A short random suffix so parallel test files never collide on unique columns. */
export function uniqueSuffix(): string {
  return Math.random().toString(36).slice(2, 10);
}
