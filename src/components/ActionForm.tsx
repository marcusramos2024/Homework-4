"use client";

import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import { initialFormState, type FormState } from "./formState";

type Props = {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  submitLabel: string;
  /** Accessible name for the button when the label alone is ambiguous, e.g. in a list. */
  submitAriaLabel?: string;
  children?: ReactNode;
  /** Clear the fields after a successful save (for "add" forms). */
  resetOnSuccess?: boolean;
  className?: string;
};

/**
 * A form posted to a server action, with pending state and the action's messages.
 * React resets a form after its action runs, which would wipe a coordinator's input on a
 * validation error, so the submit is dispatched by hand and only "add" forms reset.
 * The `action` attribute stays for submits before hydration.
 */
export function ActionForm({
  action,
  submitLabel,
  submitAriaLabel,
  children,
  resetOnSuccess,
  className,
}: Props) {
  const [state, formAction, pending] = useActionState(action, initialFormState);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (resetOnSuccess && state.status === "ok") formRef.current?.reset();
  }, [state, resetOnSuccess]);

  return (
    <form
      ref={formRef}
      action={formAction}
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(() => formAction(formData));
      }}
      className={className ?? "flex flex-wrap items-end gap-3"}
    >
      {children}
      <button
        type="submit"
        disabled={pending}
        aria-label={submitAriaLabel}
        className="h-9 rounded-md bg-zinc-900 px-4 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
      >
        {pending ? "Saving…" : submitLabel}
      </button>
      {state.status !== "idle" && (
        <ul
          aria-live="polite"
          className={`w-full text-sm ${state.status === "ok" ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}
        >
          {state.messages.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      )}
    </form>
  );
}
