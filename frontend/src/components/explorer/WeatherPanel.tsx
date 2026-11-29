import { useEffect, useState } from "react";
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  History,
  Sun,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { WeatherReport } from "../../types";
import { prettyDate, temperature } from "../../lib/format";
import { Badge, Card, Notice } from "../ui";

/** WMO weather code -> icon (the wording comes from the backend). */
function weatherIcon(code: number): LucideIcon {
  if (code === 0 || code === 1) return Sun;
  if (code === 2) return CloudSun;
  if (code === 3) return Cloud;
  if (code === 45 || code === 48) return CloudFog;
  if (code >= 51 && code <= 57) return CloudDrizzle;
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return CloudSnow;
  if (code >= 95) return CloudLightning;
  if (code >= 61) return CloudRain;
  return Cloud;
}

export function WeatherPanel({ weather }: { weather: WeatherReport | null }) {
  const [selectedDay, setSelectedDay] = useState("");

  useEffect(() => {
    setSelectedDay(weather?.daily[0]?.date ?? "");
  }, [weather]);

  if (!weather) {
    return (
      <Card className="p-4">
        <h3 className="flex items-center gap-2 font-semibold">
          <CloudSun className="size-4 text-brand" aria-hidden /> Weather
        </h3>
        <p className="mt-2 text-sm text-muted">The weather service did not answer for this search.</p>
      </Card>
    );
  }

  const historical = weather.mode === "historical_average";
  const hours = weather.hourly.filter((hour) => hour.time.startsWith(selectedDay));

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          {historical ? (
            <History className="size-4 text-brand" aria-hidden />
          ) : (
            <CloudSun className="size-4 text-brand" aria-hidden />
          )}
          {historical ? "Seasonal weather" : "Weather forecast"}
        </h3>
        <Badge tone={historical ? "warn" : "brand"}>{historical ? "Historical average" : "Forecast"}</Badge>
      </div>
      <p className="mt-1 text-[13px] text-muted">{weather.label}</p>

      {weather.notice && (
        <Notice tone="warn" className="mt-3">
          {weather.notice}
        </Notice>
      )}

      {historical && weather.average && (
        <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Figure label="Average high" value={temperature(weather.average.avg_temp_max)} />
          <Figure label="Average low" value={temperature(weather.average.avg_temp_min)} />
          <Figure label="Total rain" value={`${weather.average.total_precip_mm} mm`} />
          <Figure
            label="Rainy days"
            value={`${weather.average.rainy_days} of ${weather.average.days_sampled}`}
          />
        </dl>
      )}

      {/* Daily summaries: forecast days are selectable to show their hours. */}
      <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
        {weather.daily.map((day) => {
          const Icon = weatherIcon(day.weather_code);
          const selected = !historical && day.date === selectedDay;
          const content = (
            <>
              <span className="text-xs font-medium text-muted">{prettyDate(day.date, true)}</span>
              <Icon className="my-1 size-6 text-brand" aria-hidden />
              <span className="text-xs text-ink">{day.summary}</span>
              <span className="mt-1 font-mono text-sm">
                <span className="font-semibold">{temperature(day.temp_max)}</span>
                <span className="text-muted"> / {temperature(day.temp_min)}</span>
              </span>
              <span className="mt-0.5 flex items-center gap-1 text-xs text-muted">
                <Droplets className="size-3" aria-hidden />
                {day.precip_prob_max !== null
                  ? `${Math.round(day.precip_prob_max)}%`
                  : `${day.precip_sum_mm ?? 0} mm`}
              </span>
            </>
          );
          const base = "flex w-28 shrink-0 flex-col items-center rounded-md border px-2 py-2 text-center";
          return historical ? (
            <div key={day.date} className={`${base} border-line bg-paper/60`}>
              {content}
            </div>
          ) : (
            <button
              key={day.date}
              type="button"
              aria-pressed={selected}
              onClick={() => setSelectedDay(day.date)}
              className={`${base} transition-colors ${
                selected ? "border-brand bg-brand-soft" : "border-line bg-paper/60 hover:border-brand/50"
              }`}
            >
              {content}
            </button>
          );
        })}
      </div>

      {/* Hourly forecast of the selected day. */}
      {!historical && hours.length > 0 && (
        <div className="mt-3">
          <p className="text-[13px] font-medium text-ink">
            Hour by hour, {prettyDate(selectedDay)}{" "}
            <span className="font-normal text-muted">(local time, {weather.timezone})</span>
          </p>
          <div className="mt-1.5 overflow-x-auto">
            <table className="w-full min-w-max border-separate border-spacing-0 text-center text-xs">
              <tbody>
                <tr>
                  <th scope="row" className="sticky left-0 bg-card pr-3 text-left font-medium text-muted">
                    Hour
                  </th>
                  {hours.map((hour) => (
                    <td key={hour.time} className="px-1.5 py-0.5 font-mono text-muted">
                      {hour.time.slice(11, 13)}h
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="sticky left-0 bg-card pr-3 text-left font-medium text-muted">
                    Sky
                  </th>
                  {hours.map((hour) => {
                    const Icon = weatherIcon(hour.weather_code);
                    return (
                      <td key={hour.time} className="px-1.5 py-0.5" title={hour.summary}>
                        <Icon className="mx-auto size-4 text-brand" aria-label={hour.summary} />
                      </td>
                    );
                  })}
                </tr>
                <tr>
                  <th scope="row" className="sticky left-0 bg-card pr-3 text-left font-medium text-muted">
                    Temp.
                  </th>
                  {hours.map((hour) => (
                    <td key={hour.time} className="px-1.5 py-0.5 font-mono font-semibold">
                      {temperature(hour.temp)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="sticky left-0 bg-card pr-3 text-left font-medium text-muted">
                    Rain
                  </th>
                  {hours.map((hour) => (
                    <td key={hour.time} className="px-1.5 py-0.5 font-mono text-muted">
                      {hour.precip_prob === null ? "n/a" : `${Math.round(hour.precip_prob)}%`}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-line bg-paper/60 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-mono text-lg font-semibold">{value}</dd>
    </div>
  );
}
