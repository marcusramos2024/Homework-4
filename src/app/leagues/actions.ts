"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { splitLines } from "@/lib/league/commands";
import { leagues } from "@/server/leagues";
import type { FormState } from "@/components/formState";
import { errorState, invalidForm, toFormState } from "./formState";

// Server actions for league setup (US-1). Each one:
// 1. parses the raw FormData and bound IDs with Zod (shape only: strings, nothing else),
// 2. calls the service, which loads the target, checks COORDINATOR for that row's league,
//    and only then validates the values and writes.
// These are reachable by direct POST, so none of them trust the page that rendered them.

const id = z.string().trim().min(1).max(64);
const text = z.string().max(2000);

const nameForm = z.object({ name: text });
const basicsForm = z.object({
  name: text,
  sport: text,
  seasonStart: text,
  seasonEnd: text,
  timeZone: text,
});
const createForm = basicsForm.extend({ divisions: text });
const slotForm = z.object({ date: text, start: text, durationMinutes: text });

function read<T extends z.ZodType>(schema: T, formData: FormData): z.output<T> | null {
  const parsed = schema.safeParse(Object.fromEntries(formData));
  return parsed.success ? parsed.data : null;
}

export async function createLeagueAction(_: FormState, formData: FormData): Promise<FormState> {
  const form = read(createForm, formData);
  if (!form) return invalidForm;
  const { divisions, ...basics } = form;
  const result = await leagues.createLeague({ ...basics, divisions: splitLines(divisions) });
  if (!result.ok) return errorState(result.error);
  redirect(`/leagues/${result.value.id}/manage`);
}

/** Shared tail of the edit actions: parse the ID and form, call the service, refresh the page. */
async function edit<T extends z.ZodType>(
  rawId: unknown,
  schema: T,
  formData: FormData,
  call: (id: string, input: z.output<T>) => Promise<Parameters<typeof toFormState>[0]>,
): Promise<FormState> {
  const target = id.safeParse(rawId);
  const form = read(schema, formData);
  if (!target.success || !form) return invalidForm;
  const result = await call(target.data, form);
  if (result.ok) refresh();
  return toFormState(result);
}

export async function updateLeagueAction(
  leagueId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  return edit(leagueId, basicsForm, formData, leagues.updateLeague);
}

export async function addDivisionAction(
  leagueId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  return edit(leagueId, nameForm, formData, leagues.addDivision);
}

export async function renameDivisionAction(
  divisionId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  return edit(divisionId, nameForm, formData, leagues.renameDivision);
}

export async function addTeamAction(
  divisionId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  return edit(divisionId, nameForm, formData, leagues.addTeam);
}

export async function renameTeamAction(
  teamId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  return edit(teamId, nameForm, formData, leagues.renameTeam);
}

export async function addVenueAction(
  leagueId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  return edit(leagueId, nameForm, formData, leagues.addVenue);
}

export async function renameVenueAction(
  venueId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  return edit(venueId, nameForm, formData, leagues.renameVenue);
}

export async function addTimeSlotAction(
  venueId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  return edit(venueId, slotForm, formData, leagues.addTimeSlot);
}

export async function updateTimeSlotAction(
  slotId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  return edit(slotId, slotForm, formData, leagues.updateTimeSlot);
}
