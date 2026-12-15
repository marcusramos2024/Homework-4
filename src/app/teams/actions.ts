"use server";

import { refresh } from "next/cache";
import { z } from "zod";
import type { FormState } from "@/components/formState";
import { blackouts } from "@/server/blackouts";
import { invalidForm, toBlackoutFormState } from "./formState";

// Server actions for a team's blackout dates (US-2). Each one parses the bound ID and the
// FormData with Zod (shape only), then calls the service, which loads the target row,
// checks that the caller captains that row's team, validates the date and writes under the
// league lock. They are reachable by direct POST, so none of them trust the page.

const id = z.string().trim().min(1).max(64);
const addForm = z.object({ date: z.string().max(20) });

export async function addBlackoutAction(
  teamId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const target = id.safeParse(teamId);
  const form = addForm.safeParse({ date: formData.get("date") });
  if (!target.success || !form.success) return invalidForm;
  const result = await blackouts.addBlackout(target.data, form.data);
  if (result.ok) refresh();
  return toBlackoutFormState(result, "Blackout date added.");
}

export async function removeBlackoutAction(
  blackoutId: string,
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  void formData;
  const target = id.safeParse(blackoutId);
  if (!target.success) return invalidForm;
  const result = await blackouts.removeBlackout(target.data);
  if (result.ok) refresh();
  return toBlackoutFormState(result, "Blackout date removed.");
}
