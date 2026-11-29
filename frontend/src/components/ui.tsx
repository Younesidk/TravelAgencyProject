// Small presentational building blocks shared by every page.

import { useEffect, useId, useRef, useState } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { CalendarDays, CircleAlert, Info, LoaderCircle, Star, TriangleAlert, X } from "lucide-react";

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const BUTTON_STYLES: Record<ButtonVariant, string> = {
  primary: "bg-brand text-white border-brand hover:bg-brand-dark",
  secondary: "bg-card text-ink border-line-strong hover:border-brand hover:text-brand",
  ghost: "bg-transparent text-muted border-transparent hover:text-ink hover:bg-line/40",
  danger: "bg-card text-danger border-danger/40 hover:bg-danger-soft",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  loading?: boolean;
  icon?: ReactNode;
}

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  icon,
  children,
  className = "",
  disabled,
  type = "button",
  ...rest
}: ButtonProps) {
  const sizing = size === "sm" ? "h-8 px-2.5 text-[13px] gap-1.5" : "h-10 px-4 text-sm gap-2";
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex shrink-0 items-center justify-center rounded-md border font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${sizing} ${BUTTON_STYLES[variant]} ${className}`}
      {...rest}
    >
      {loading ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

interface ConfirmButtonProps {
  label: string;
  confirmLabel: string;
  onConfirm: () => void;
  loading?: boolean;
  icon?: ReactNode;
  size?: "sm" | "md";
}

/**
 * A destructive action that needs two clicks: the first one arms the button
 * for a few seconds, the second one runs the action.
 */
export function ConfirmButton({ label, confirmLabel, onConfirm, loading, icon, size = "sm" }: ConfirmButtonProps) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timer = window.setTimeout(() => setArmed(false), 4000);
    return () => window.clearTimeout(timer);
  }, [armed]);

  return (
    <Button
      size={size}
      variant="danger"
      loading={loading}
      icon={icon}
      className={armed ? "bg-danger-soft" : ""}
      onClick={() => {
        if (armed) {
          setArmed(false);
          onConfirm();
        } else {
          setArmed(true);
        }
      }}
    >
      {armed ? confirmLabel : label}
    </Button>
  );
}

// ---------------------------------------------------------------------------
// Badge
// ---------------------------------------------------------------------------

export type Tone = "neutral" | "brand" | "accent" | "ok" | "warn" | "danger";

const TONE_STYLES: Record<Tone, string> = {
  neutral: "bg-line/50 text-ink border-line-strong/60",
  brand: "bg-brand-soft text-brand-dark border-brand/25",
  accent: "bg-accent-soft text-accent border-accent/25",
  ok: "bg-ok-soft text-ok border-ok/25",
  warn: "bg-warn-soft text-warn border-warn/30",
  danger: "bg-danger-soft text-danger border-danger/25",
};

export function Badge({ tone = "neutral", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap ${TONE_STYLES[tone]}`}
    >
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Form fields
// ---------------------------------------------------------------------------

export const inputClass =
  "h-10 w-full rounded-md border border-line-strong bg-white px-3 text-sm text-ink placeholder:text-muted/70 " +
  "focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-paper disabled:text-muted";

export const invalidClass = "border-danger focus:border-danger focus:ring-danger/20";

interface FieldProps {
  label: string;
  error?: string;
  hint?: string;
  className?: string;
  /** Receives the id to put on the control and the id of its error text. */
  children: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}

/** A label, a control, and the validation message under it. */
export function Field({ label, error, hint, className = "", children }: FieldProps) {
  const id = useId();
  const messageId = `${id}-message`;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-[13px] font-medium text-ink">
        {label}
      </label>
      {children({ id, describedBy: error || hint ? messageId : undefined, invalid: Boolean(error) })}
      {error ? (
        <p id={messageId} role="alert" className="mt-1 flex items-start gap-1 text-[13px] text-danger">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p id={messageId} className="mt-1 text-[13px] text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

interface DateFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: string;
  min?: string;
  className?: string;
}

/**
 * A date input that accepts typing as well as picking. Typing matters here:
 * it lets a user (or an examiner) enter impossible dates such as 2026-02-30
 * and see them rejected, which a native date picker would never allow.
 */
export function DateField({ label, value, onChange, error, hint, min, className }: DateFieldProps) {
  const pickerRef = useRef<HTMLInputElement>(null);

  const openPicker = () => {
    const picker = pickerRef.current;
    if (!picker) return;
    if (typeof picker.showPicker === "function") picker.showPicker();
    else picker.focus();
  };

  return (
    <Field label={label} error={error} hint={hint} className={className}>
      {({ id, describedBy, invalid }) => (
        <div className="relative">
          <input
            id={id}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            placeholder="YYYY-MM-DD"
            maxLength={10}
            value={value}
            onChange={(event) => onChange(event.target.value.trim())}
            aria-invalid={invalid}
            aria-describedby={describedBy}
            className={`${inputClass} pr-10 font-mono ${invalid ? invalidClass : ""}`}
          />
          <button
            type="button"
            onClick={openPicker}
            aria-label={`Pick ${label.toLowerCase()} in a calendar`}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-r-md text-muted hover:text-brand"
          >
            <CalendarDays className="size-4" aria-hidden />
          </button>
          <input
            ref={pickerRef}
            type="date"
            tabIndex={-1}
            aria-hidden
            min={min}
            value={/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ""}
            onChange={(event) => onChange(event.target.value)}
            className="pointer-events-none absolute right-0 bottom-0 size-px opacity-0"
          />
        </div>
      )}
    </Field>
  );
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------

const NOTICE_ICONS = {
  neutral: Info,
  brand: Info,
  accent: Info,
  ok: Info,
  warn: TriangleAlert,
  danger: CircleAlert,
} as const;

export function Notice({ tone = "warn", children, className = "" }: { tone?: Tone; children: ReactNode; className?: string }) {
  const Icon = NOTICE_ICONS[tone];
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={`flex items-start gap-2 rounded-md border px-3 py-2 text-sm ${TONE_STYLES[tone]} ${className}`}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 text-ink">{children}</div>
    </div>
  );
}

/** Lists the field errors a form has no dedicated input for. */
export function ErrorList({ errors, exclude = [] }: { errors: Record<string, string>; exclude?: string[] }) {
  const entries = Object.entries(errors).filter(([field]) => !exclude.includes(field));
  if (entries.length === 0) return null;
  return (
    <Notice tone="danger">
      <ul className="space-y-0.5">
        {entries.map(([field, message]) => (
          <li key={field}>
            <span className="font-mono text-xs text-danger">{field}</span> {message}
          </li>
        ))}
      </ul>
    </Notice>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <div role="status" className="flex items-center gap-2 text-sm text-muted">
      <LoaderCircle className="size-4 animate-spin text-brand" aria-hidden />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-md border border-dashed border-line-strong px-4 py-8 text-center">
      <p className="font-medium text-ink">{title}</p>
      {children && <div className="mx-auto mt-1 max-w-xl text-sm text-muted">{children}</div>}
    </div>
  );
}

export function Stars({ count }: { count: number }) {
  if (count <= 0) return <span className="text-xs text-muted">Unrated</span>;
  return (
    <span className="inline-flex items-center gap-0.5 text-warn" role="img" aria-label={`${count} stars`}>
      {Array.from({ length: count }, (_, index) => (
        <Star key={index} className="size-3.5 fill-current" aria-hidden />
      ))}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-lg border border-line bg-card ${className}`}>{children}</section>;
}

interface SectionHeaderProps {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  icon?: ReactNode;
}

export function SectionHeader({ title, description, actions, icon }: SectionHeaderProps) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-ink">
          {icon}
          {title}
        </h2>
        {description && <div className="mt-0.5 text-[13px] text-muted">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}

export function Modal({ title, onClose, children, footer, wide = false }: ModalProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/45 p-3 sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`my-auto w-full rounded-lg border border-line bg-card shadow-xl outline-none ${wide ? "max-w-3xl" : "max-w-xl"}`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-muted hover:bg-line/40 hover:text-ink"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="space-y-4 px-4 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
      </div>
    </div>
  );
}
