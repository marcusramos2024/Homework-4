/** What a form shows after a submit. Plain data, so it can cross to the client. */
export type FormState = { status: "idle" | "ok" | "error"; messages: string[] };

export const initialFormState: FormState = { status: "idle", messages: [] };
