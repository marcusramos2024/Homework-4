import { describe, expect, it } from "vitest";
import type { ScheduleActionState } from "@/app/_actions/schedule";
import { runScheduleIntent, type ScheduleIntents } from "./scheduleIntent";

const generated: ScheduleActionState = { status: "ok", message: "Generated 6 games." };
const publishFailed: ScheduleActionState = {
  status: "error",
  message: "Generate a schedule before publishing.",
  unsatisfied: [],
};
const intents: ScheduleIntents = {
  generate: async () => generated,
  publish: async () => publishFailed,
};
const form = (intent: string | null) => {
  const data = new FormData();
  data.set("leagueId", "league-1");
  if (intent !== null) data.set("intent", intent);
  return data;
};

describe("runScheduleIntent", () => {
  it("shows a later successful generate, not the earlier publish error", async () => {
    const afterPublish = await runScheduleIntent(intents, { status: "idle" }, form("publish"));
    expect(afterPublish).toEqual(publishFailed);
    expect(await runScheduleIntent(intents, afterPublish, form("generate"))).toEqual(generated);
  });

  it("shows a later publish result after a generate", async () => {
    const afterGenerate = await runScheduleIntent(intents, { status: "idle" }, form("generate"));
    expect(await runScheduleIntent(intents, afterGenerate, form("publish"))).toEqual(publishFailed);
  });

  it("calls nothing for a missing or unknown intent", async () => {
    const never: ScheduleIntents = {
      generate: () => Promise.reject(new Error("called")),
      publish: () => Promise.reject(new Error("called")),
    };
    for (const intent of [null, "delete"]) {
      expect(await runScheduleIntent(never, generated, form(intent))).toEqual({
        status: "error",
        message: "That request was not valid.",
        unsatisfied: [],
      });
    }
  });
});
