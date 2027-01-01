// Form inputs with labels and error messages.
import { useId, type ReactNode } from "react";
import { FieldError } from "@/components/form-errors";

export { FormError } from "@/components/form-errors";

// 16px text on phones: anything smaller makes iPhones zoom in when you tap a field.
export const fieldClass =
  "min-h-11 w-full rounded-xl border border-zinc-500 bg-white px-3 py-2 text-base text-zinc-900 outline-none focus:border-brand focus:ring-2 focus:ring-brand/40 aria-invalid:border-red-600 aria-invalid:ring-1 aria-invalid:ring-red-600 md:min-h-10 md:text-sm dark:bg-zinc-950 dark:text-zinc-100";

type Common = {
  name: string;
  label: string;
  defaultValue?: string | null;
  error?: string[];
  hint?: ReactNode;
  required?: boolean;
  className?: string;
};

const describedBy = (id: string, p: Common) => (p.error?.length ? `${id}-error` : p.hint ? `${id}-hint` : undefined);

function Wrapper({ id, label, error, hint, required, className = "", children }: Common & { id: string; children: ReactNode }) {
  return (
    <div className={`space-y-1 ${className}`}>
      <label htmlFor={id} className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">
        {label}
        {required && (
          <span className="text-red-700 dark:text-red-300">
            <span aria-hidden="true"> *</span>
            <span className="sr-only"> (required)</span>
          </span>
        )}
      </label>
      {children}
      {hint && !error?.length && <p id={`${id}-hint`} className="text-xs text-zinc-600 dark:text-zinc-400">{hint}</p>}
      {error?.length ? <FieldError fieldId={id} errors={error} /> : null}
    </div>
  );
}

export function TextField(
  props: Common & {
    type?: string;
    autoComplete?: string;
    inputMode?: "text" | "tel" | "email" | "numeric" | "decimal";
    placeholder?: string;
    /** Give both to control the text from outside. */
    value?: string;
    onValue?: (value: string) => void;
    /** id of a <datalist> with suggestions */
    list?: string;
  },
) {
  const id = useId();
  const { name, defaultValue, error, type = "text", autoComplete, inputMode, placeholder, required, value, onValue, list } = props;
  return (
    <Wrapper {...props} id={id}>
      <input
        id={id}
        name={name}
        type={type}
        list={list}
        {...(onValue ? { value: value ?? "", onChange: (e: React.ChangeEvent<HTMLInputElement>) => onValue(e.target.value) } : { defaultValue: defaultValue ?? "" })}
        autoComplete={autoComplete}
        inputMode={inputMode}
        placeholder={placeholder}
        required={required}
        aria-invalid={error?.length ? true : undefined}
        aria-describedby={describedBy(id, props)}
        className={fieldClass}
      />
    </Wrapper>
  );
}

export function TextArea(props: Common & { rows?: number; placeholder?: string }) {
  const id = useId();
  const { name, defaultValue, error, rows = 3, placeholder } = props;
  return (
    <Wrapper {...props} id={id}>
      <textarea
        id={id}
        name={name}
        rows={rows}
        defaultValue={defaultValue ?? ""}
        placeholder={placeholder}
        aria-invalid={error?.length ? true : undefined}
        aria-describedby={describedBy(id, props)}
        className={fieldClass}
      />
    </Wrapper>
  );
}

export function SelectField(
  props: Common & { options: { value: string; label: string }[]; emptyLabel?: string },
) {
  const id = useId();
  const { name, defaultValue, error, options, emptyLabel } = props;
  return (
    <Wrapper {...props} id={id}>
      <select
        id={id}
        name={name}
        defaultValue={defaultValue ?? ""}
        aria-invalid={error?.length ? true : undefined}
        aria-describedby={describedBy(id, props)}
        className={fieldClass}
      >
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Wrapper>
  );
}

export function FieldGroup({ title, children, description }: { title: string; description?: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3 rounded-2xl bg-white p-4 sm:p-5 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-800">
      <legend className="sr-only">{title}</legend>
      <div>
        <h2 className="font-medium text-zinc-900 dark:text-zinc-100">{title}</h2>
        {description && <p className="text-sm text-zinc-600 dark:text-zinc-400">{description}</p>}
      </div>
      {children}
    </fieldset>
  );
}
