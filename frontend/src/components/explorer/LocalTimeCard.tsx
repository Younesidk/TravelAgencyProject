import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import type { Destination, LocalTime } from "../../types";
import { Badge, Card } from "../ui";

/**
 * Current time at the destination. The UTC offset comes from TimeAPI.io
 * (time_client.go); the clock then ticks in the browser from that offset.
 */
export function LocalTimeCard({ destination, localTime }: { destination: Destination; localTime: LocalTime | null }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!localTime) {
    return (
      <Card className="p-4">
        <h3 className="flex items-center gap-2 font-semibold">
          <Clock className="size-4 text-brand" aria-hidden /> Local time
        </h3>
        <p className="mt-2 text-sm text-muted">The time service did not answer for this search.</p>
      </Card>
    );
  }

  // Shift "now" by the destination's offset, then read it with UTC getters.
  const shifted = new Date(now + localTime.utc_offset_seconds * 1000);
  const time = shifted.toISOString().slice(11, 19);
  const day = shifted.toLocaleDateString("en-GB", {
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
          <Clock className="size-4 text-brand" aria-hidden /> Local time in {destination.name}
        </h3>
        <Badge tone="brand" title="API that provided the time zone">
          {localTime.source === "timeapi.io" ? "TimeAPI.io" : "Open-Meteo"}
        </Badge>
      </div>

      <p className="mt-3 font-mono text-4xl font-semibold tracking-tight text-ink" aria-live="off">
        {time}
      </p>
      <p className="text-sm text-muted">{day}</p>

      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">Time zone</dt>
        <dd className="font-mono">{localTime.timezone}</dd>
        <dt className="text-muted">UTC offset</dt>
        <dd className="font-mono">UTC{localTime.utc_offset}</dd>
        <dt className="text-muted">Daylight saving</dt>
        <dd>{localTime.dst_active ? "In effect" : "Not in effect"}</dd>
      </dl>
    </Card>
  );
}
