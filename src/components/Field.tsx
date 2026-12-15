import type { InputHTMLAttributes } from "react";

type Props = InputHTMLAttributes<HTMLInputElement> & { label: string; name: string };

export const inputClass =
  "h-9 w-full rounded-md border border-black/15 bg-white px-2 text-sm dark:border-white/20 dark:bg-zinc-900 disabled:opacity-60";

/** A labelled input. Labels stay visible for screen readers even when `hideLabel` is set. */
export function Field({ label, className, hideLabel, ...input }: Props & { hideLabel?: boolean }) {
  return (
    <label className={`flex flex-col gap-1 text-sm ${className ?? ""}`}>
      <span className={hideLabel ? "sr-only" : "font-medium"}>{label}</span>
      <input {...input} className={inputClass} />
    </label>
  );
}
