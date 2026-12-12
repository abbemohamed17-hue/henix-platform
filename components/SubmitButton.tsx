"use client";
import { useFormStatus } from "react-dom";

/** A submit button that is disabled while the form is being sent, so a double tap sends once. */
export function SubmitButton({ children, className = "btn", pendingText = "Saving…", disabled, ...rest }:
  React.ButtonHTMLAttributes<HTMLButtonElement> & { pendingText?: string }) {
  const { pending } = useFormStatus();
  return (
    <button {...rest} type="submit" className={className} disabled={disabled || pending} aria-busy={pending}>
      {pending ? pendingText : children}
    </button>
  );
}
