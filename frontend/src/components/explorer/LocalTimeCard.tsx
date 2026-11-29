import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import type { Destination, LocalTime } from "../../types";
import { useI18n } from "../../i18n";
import { Card } from "../ui";

/**
 * Current time at the destination. The backend gives the destination's
 * offset from UTC; the clock then ticks in the browser from that offset.
 */
export function LocalTimeCard({ destination, localTime }: { destination: Destination; localTime: LocalTime | null }) {
  const { t, info } = useI18n();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!localTime) {
    return (
      <Card className="p-5">
        <h3 className="flex items-center gap-2 font-semibold text-ink">
          <Clock className="size-4 text-brand" aria-hidden /> {t("time.title")}
        </h3>
        <p className="mt-2 text-sm text-muted">{t("time.unavailable")}</p>
      </Card>
    );
  }

  // Shift "now" by the destination's offset, then read it with UTC getters.
  const shifted = new Date(now + localTime.utc_offset_seconds * 1000);
  const time = shifted.toISOString().slice(11, 19);
  const day = shifted.toLocaleDateString(info.locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  return (
    <Card className="p-5">
      <h3 className="flex items-center gap-2 font-semibold text-ink">
        <Clock className="size-4 text-brand" aria-hidden /> {t("time.titleIn", { city: destination.name })}
      </h3>

      <p className="mt-4 font-mono text-5xl font-semibold tracking-tight text-ink" dir="ltr" aria-live="off">
        {time}
      </p>
      <p className="mt-1 text-sm text-muted">{day}</p>
      <p className="mt-4 text-sm text-muted">
        {t("time.zone")}
        {t("common.colon")}
        <span className="text-ink" dir="ltr">
          {localTime.timezone.replace(/_/g, " ")}
        </span>
      </p>
    </Card>
  );
}
