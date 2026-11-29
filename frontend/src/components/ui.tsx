// Small presentational building blocks shared by every page.

import { useEffect, useId, useRef, useState } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { CircleAlert, Info, LoaderCircle, Star, TriangleAlert, X } from "lucide-react";
import { useI18n } from "../i18n";
import type { Msg } from "../i18n";
import { translateFieldName } from "../i18n/core";

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const BUTTON_STYLES: Record<ButtonVariant, string> = {
  primary: "bg-brand text-white border-brand hover:bg-brand-dark",
  secondary: "bg-white text-brand-dark border-brand/40 hover:bg-brand-soft",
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
  const sizing = size === "sm" ? "h-9 px-3 text-[13px] gap-1.5" : "h-11 px-5 text-sm gap-2";
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex shrink-0 items-center justify-center rounded-lg border font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${sizing} ${BUTTON_STYLES[variant]} ${className}`}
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
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${TONE_STYLES[tone]}`}
    >
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Form fields
// ---------------------------------------------------------------------------

export const inputClass =
  "h-11 w-full rounded-lg border border-line-strong bg-white px-3 text-sm text-ink placeholder:text-muted/70 " +
  "focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:bg-paper disabled:text-muted";

export const invalidClass = "border-danger focus:border-danger focus:ring-danger/20";

interface FieldProps {
  label: string;
  /** A validation message (translated here) or an already translated text. */
  error?: Msg | string;
  hint?: string;
  className?: string;
  /** Receives the id to put on the control and the id of its error text. */
  children: (ids: { id: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}

/** A label, a control, and the validation message under it. */
export function Field({ label, error, hint, className = "", children }: FieldProps) {
  const { tm } = useI18n();
  const id = useId();
  const messageId = `${id}-message`;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-semibold text-ink">
        {label}
      </label>
      {children({ id, describedBy: error || hint ? messageId : undefined, invalid: Boolean(error) })}
      {error ? (
        <p id={messageId} role="alert" className="mt-1 flex items-start gap-1 text-[13px] text-danger">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{tm(error)}</span>
        </p>
      ) : hint ? (
        <p id={messageId} className="mt-1 text-[13px] text-muted">
          {hint}
        </p>
      ) : null}
    </div>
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
      className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-sm ${TONE_STYLES[tone]} ${className}`}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 text-ink">{children}</div>
    </div>
  );
}

/** Lists the field errors a form has no dedicated input for. */
export function ErrorList({ errors, exclude = [] }: { errors: Record<string, Msg>; exclude?: string[] }) {
  const { tm } = useI18n();
  const entries = Object.entries(errors).filter(([field]) => !exclude.includes(field));
  if (entries.length === 0) return null;
  return (
    <Notice tone="danger">
      <ul className="space-y-0.5">
        {entries.map(([field, message]) => (
          <li key={field}>
            <span className="font-medium text-danger">{translateFieldName(field)}</span> {tm(message)}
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

/** A quiet caveat under a section ("Prices are set by the agency"). */
export function Note({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`text-[13px] leading-relaxed text-muted ${className}`}>{children}</p>;
}

/** What to show when a list is empty: a title, one sentence, and at most one next step. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-card px-6 py-10 text-center">
      <p className="font-display text-xl font-semibold text-ink">{title}</p>
      {children && <div className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-muted">{children}</div>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

/** Placeholder cards shown while a list loads. */
export function SkeletonCards({ count = 3 }: { count?: number }) {
  return (
    <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3" aria-hidden>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="animate-pulse rounded-2xl border border-line bg-card p-5">
          <div className="h-3 w-24 rounded bg-line" />
          <div className="mt-3 h-5 w-3/4 rounded bg-line" />
          <div className="mt-4 h-3 w-full rounded bg-line/70" />
          <div className="mt-2 h-3 w-2/3 rounded bg-line/70" />
          <div className="mt-6 h-9 w-28 rounded-lg bg-line" />
        </div>
      ))}
    </div>
  );
}

export function Stars({ count }: { count: number }) {
  const { t, tp } = useI18n();
  if (count <= 0) return <span className="text-xs text-muted">{t("hotel.unrated")}</span>;
  return (
    <span className="inline-flex items-center gap-0.5 text-warn" role="img" aria-label={tp("unit.star", count)}>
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
  return (
    <section
      className={`overflow-hidden rounded-2xl border border-line bg-card shadow-[0_1px_2px_rgba(28,36,33,0.04)] ${className}`}
    >
      {children}
    </section>
  );
}

interface SectionHeaderProps {
  title: string;
  /** Small label above the title. */
  eyebrow?: string;
  description?: ReactNode;
  actions?: ReactNode;
}

/** The heading of a card: label, title, one sentence, and its actions. */
export function SectionHeader({ title, eyebrow, description, actions }: SectionHeaderProps) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 px-5 pt-5 pb-4">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h2 className="text-2xl font-semibold text-ink">{title}</h2>
        {description && <div className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** The heading of a page section that sits on the page itself, above a grid of cards. */
export function PageHeading({ title, eyebrow, description, actions }: SectionHeaderProps) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h2 className="text-3xl font-semibold text-ink sm:text-4xl">{title}</h2>
        {description && <div className="mt-1.5 max-w-2xl leading-relaxed text-muted">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 text-sm text-muted">{actions}</div>}
    </div>
  );
}

/** Table header row and cells, shared by every table. Logical padding keeps them right in Arabic. */
export const theadClass = "bg-brand text-xs text-white";
export const thClass = "px-3 py-2.5 text-start font-semibold first:ps-5 last:pe-5";
export const thEndClass = "px-3 py-2.5 text-end font-semibold first:ps-5 last:pe-5";
export const tdClass = "px-3 py-3 first:ps-5 last:pe-5";

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}

export function Modal({ title, onClose, children, footer, wide = false }: ModalProps) {
  const { t } = useI18n();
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
        className={`my-auto w-full rounded-2xl border border-line bg-card shadow-xl outline-none ${wide ? "max-w-3xl" : "max-w-xl"}`}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <h2 id={titleId} className="text-xl font-semibold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("common.close")}
            className="rounded-full p-1.5 text-muted hover:bg-line/40 hover:text-ink"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <div className="space-y-4 px-5 py-5">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-4">{footer}</div>}
      </div>
    </div>
  );
}
