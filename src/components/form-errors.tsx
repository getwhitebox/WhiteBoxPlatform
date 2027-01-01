"use client";
// Error messages for forms. After a failed save the first problem field gets the
// cursor, and a field's message goes away as soon as it's changed.
import { useEffect, useRef, useState } from "react";

export function FieldError({ fieldId, errors }: { fieldId: string; errors: string[] }) {
  const [editedFor, setEditedFor] = useState<string[] | null>(null);
  useEffect(() => {
    const field = document.getElementById(fieldId);
    if (!field) return;
    field.setAttribute("aria-invalid", "true");
    if (field.closest("form")?.querySelector('[aria-invalid="true"]') === field) field.focus();
    const onInput = () => {
      field.removeAttribute("aria-invalid");
      setEditedFor(errors);
    };
    field.addEventListener("input", onInput, { once: true });
    return () => field.removeEventListener("input", onInput);
  }, [fieldId, errors]);
  if (editedFor === errors) return null;
  return (
    <p id={`${fieldId}-error`} className="text-sm font-medium text-red-700 dark:text-red-300">
      <span aria-hidden="true">⚠ </span>
      {errors.join(" ")}
    </p>
  );
}

export function FormError({ error }: { error?: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    // Bring the message into view, unless a field is already being pointed at.
    if (error && !ref.current?.closest("form")?.querySelector('[aria-invalid="true"]')) ref.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  if (!error) return null;
  return (
    <p ref={ref} role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700 dark:bg-red-950 dark:text-red-300">
      <span aria-hidden="true">⚠ </span>
      {error}
    </p>
  );
}
