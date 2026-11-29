import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import type { Destination, LocalTime } from "../../types";
import { useI18n } from "../../i18n";
import { Badge, Card } from "../ui";

/**
 * Current time at the destination. The UTC offset comes from TimeAPI.io
 * (time_client.go); the clock then ticks in the browser from that offset.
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
      <Card className="p-4">
        <h3 className="flex items-center gap-2 font-semibold">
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
    <Card className="p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <Clock className="size-4 text-brand" aria-hidden /> {t("time.titleIn", { city: destination.name })}
        </h3>
        <Badge tone="brand" title={t("time.sourceHint")}>
          {localTime.source === "timeapi.io" ? "TimeAPI.io" : "Open-Meteo"}
        </Badge>
      </div>

      <p className="mt-3 font-mono text-4xl font-semibold tracking-tight text-ink" dir="ltr" aria-live="off">
        {time}
      </p>
      <p className="text-sm text-muted">{day}</p>

      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">{t("time.zone")}</dt>
        <dd className="font-mono" dir="ltr">
          {localTime.timezone}
        </dd>
        <dt className="text-muted">{t("time.offset")}</dt>
        <dd className="font-mono" dir="ltr">
          UTC{localTime.utc_offset}
        </dd>
        <dt className="text-muted">{t("time.dst")}</dt>
        <dd>{localTime.dst_active ? t("time.dstOn") : t("time.dstOff")}</dd>
      </dl>
    </Card>
  );
}
