import { describe, expect, it } from "vitest";
import { reportingSide } from "./rules";

const game = { homeTeamId: "home", awayTeamId: "away" };

describe("reportingSide", () => {
  it("lets the home captain report", () => {
    expect(reportingSide(game, "home")).toEqual({ ok: true, value: "HOME" });
  });

  it("lets the away captain report", () => {
    expect(reportingSide(game, "away")).toEqual({ ok: true, value: "AWAY" });
  });

  it("rejects a team that is not in the game", () => {
    expect(reportingSide(game, "other")).toEqual({ ok: false, error: { code: "NOT_IN_GAME" } });
  });
});
