// Shows a euro amount converted to Algerian dinars with the Bank of Algeria
// rate read by the strategic watch (backend exchange_client.go). The rate is
// loaded once per page view and shared by every price on the page.

import { useEffect, useState } from "react";
import type { ExchangeRate } from "../types";
import { api } from "../services/api";
import { useI18n } from "../i18n";
import { getLocale } from "../i18n/core";
import { prettyDate } from "../lib/format";

let pending: Promise<ExchangeRate | null> | null = null;

/** The EUR/DZD rate, or null when the backend never managed to read it. */
export function useEurDzdRate(): ExchangeRate | null {
  const [rate, setRate] = useState<ExchangeRate | null>(null);
  useEffect(() => {
    pending ??= api
      .rate()
      .then((answer) => answer.rate)
      .catch(() => {
        pending = null; // try again on the next page that needs it
        return null;
      });
    let alive = true;
    void pending.then((value) => {
      if (alive) setRate(value);
    });
    return () => {
      alive = false;
    };
  }, []);
  return rate;
}

export function dinars(amount: number): string {
  return new Intl.NumberFormat(getLocale(), { style: "currency", currency: "DZD", maximumFractionDigits: 0 }).format(amount);
}

/** "≈ 12 034 DZD" under a euro price; nothing while no rate is known. */
export function DzdPrice({ eur, className = "" }: { eur: number; className?: string }) {
  const { t } = useI18n();
  const rate = useEurDzdRate();
  if (!rate) return null;
  return (
    <span className={`block text-xs text-muted ${className}`} title={t("dzd.hint", { rate: rate.rate.toFixed(2), date: prettyDate(rate.date) })}>
      ≈ <span dir="ltr">{dinars(eur * rate.rate)}</span>
    </span>
  );
}
