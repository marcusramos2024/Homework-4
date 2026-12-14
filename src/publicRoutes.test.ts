import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { isPublicRoute } from "@/publicRoutes";

const req = (path: string): NextRequest => new NextRequest(new URL(path, "http://localhost"));

describe("isPublicRoute", () => {
  it.each([
    "/",
    "/sign-in",
    "/sign-in/factor-one",
    "/sign-up",
    "/sign-up/verify-email-address",
    "/leagues/x/schedule",
    "/leagues/x/standings",
  ])("lets %s through without a session", (path) => {
    expect(isPublicRoute(req(path))).toBe(true);
  });

  it.each([
    "/dashboard",
    "/leagues/x/manage",
    "/leagues/x",
    "/leagues/x/schedule/edit",
    "/leagues/x/standings/admin",
    "/api/leagues",
  ])("requires a session for %s", (path) => {
    expect(isPublicRoute(req(path))).toBe(false);
  });
});
