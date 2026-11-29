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
import { useI18n } from "../../i18n";
import type { Key } from "../../i18n";
import { monthName, number, prettyDate, temperature } from "../../lib/format";
import { Badge, Card, Notice } from "../ui";

/** WMO weather code -> icon and translated description. */
function describe(code: number): { icon: LucideIcon; label: Key } {
  if (code === 0) return { icon: Sun, label: "weather.code.clear" };
  if (code === 1) return { icon: Sun, label: "weather.code.mainlyClear" };
  if (code === 2) return { icon: CloudSun, label: "weather.code.partlyCloudy" };
  if (code === 3) return { icon: Cloud, label: "weather.code.overcast" };
  if (code === 45 || code === 48) return { icon: CloudFog, label: "weather.code.fog" };
  if (code >= 51 && code <= 57) return { icon: CloudDrizzle, label: "weather.code.drizzle" };
  if (code >= 61 && code <= 67) return { icon: CloudRain, label: "weather.code.rain" };
  if (code >= 71 && code <= 77) return { icon: CloudSnow, label: "weather.code.snow" };
  if (code >= 80 && code <= 82) return { icon: CloudRain, label: "weather.code.showers" };
  if (code === 85 || code === 86) return { icon: CloudSnow, label: "weather.code.snowShowers" };
  if (code >= 95) return { icon: CloudLightning, label: "weather.code.thunderstorm" };
  return { icon: Cloud, label: "weather.code.unknown" };
}

export function WeatherPanel({ weather }: { weather: WeatherReport | null }) {
  const { t, tp } = useI18n();
  const [selectedDay, setSelectedDay] = useState("");

  useEffect(() => {
    setSelectedDay(weather?.daily[0]?.date ?? "");
  }, [weather]);

  if (!weather) {
    return (
      <Card className="p-4">
        <h3 className="flex items-center gap-2 font-semibold">
          <CloudSun className="size-4 text-brand" aria-hidden /> {t("weather.title")}
        </h3>
        <p className="mt-2 text-sm text-muted">{t("weather.unavailable")}</p>
      </Card>
    );
  }

  const historical = weather.mode === "historical_average";
  const hours = weather.hourly.filter((hour) => hour.time.startsWith(selectedDay));
  const average = weather.average;
  const referenceYear = average ? average.reference_start.slice(0, 4) : "";
  const lastForecastDay = weather.daily[weather.daily.length - 1]?.date ?? "";

  // The texts are built here from the data, so they follow the chosen language.
  const label = historical && average
    ? t("weather.historicalLabel", { month: monthName(average.reference_start), year: referenceYear })
    : t("weather.forecastLabel");
  const notice = !weather.notice
    ? ""
    : historical
      ? t("weather.historicalNotice", { days: 16, year: referenceYear })
      : t("weather.forecastLimit", { days: 16, date: prettyDate(lastForecastDay) });

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          {historical ? (
            <History className="size-4 text-brand" aria-hidden />
          ) : (
            <CloudSun className="size-4 text-brand" aria-hidden />
          )}
          {historical ? t("weather.seasonalTitle") : t("weather.forecastTitle")}
        </h3>
        <Badge tone={historical ? "warn" : "brand"}>
          {historical ? t("weather.historicalBadge") : t("weather.forecastBadge")}
        </Badge>
      </div>
      <p className="mt-1 text-[13px] text-muted">{label}</p>

      {notice && (
        <Notice tone="warn" className="mt-3">
          {notice}
        </Notice>
      )}

      {historical && average && (
        <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Figure label={t("weather.avgHigh")} value={temperature(average.avg_temp_max)} />
          <Figure label={t("weather.avgLow")} value={temperature(average.avg_temp_min)} />
          <Figure label={t("weather.totalRain")} value={t("weather.mm", { value: number(average.total_precip_mm, 1) })} />
          <Figure
            label={t("weather.rainyDays")}
            value={t("weather.rainyDaysValue", { count: average.rainy_days, total: average.days_sampled })}
          />
        </dl>
      )}

      {/* Daily summaries: forecast days are selectable to show their hours. */}
      <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
        {weather.daily.map((day) => {
          const { icon: Icon, label: summary } = describe(day.weather_code);
          const selected = !historical && day.date === selectedDay;
          const content = (
            <>
              <span className="text-xs font-medium text-muted">{prettyDate(day.date, true)}</span>
              <Icon className="my-1 size-6 text-brand" aria-hidden />
              <span className="text-xs text-ink">{t(summary)}</span>
              <span className="mt-1 font-mono text-sm" dir="ltr">
                <span className="font-semibold">{temperature(day.temp_max)}</span>
                <span className="text-muted"> / {temperature(day.temp_min)}</span>
              </span>
              <span className="mt-0.5 flex items-center gap-1 text-xs text-muted">
                <Droplets className="size-3" aria-hidden />
                {day.precip_prob_max !== null
                  ? `${number(day.precip_prob_max)}%`
                  : t("weather.mm", { value: number(day.precip_sum_mm ?? 0, 1) })}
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
            {t("weather.hourByHour", { date: prettyDate(selectedDay) })}{" "}
            <span className="font-normal text-muted">{t("weather.localTimeIn", { zone: weather.timezone })}</span>
          </p>
          <div className="mt-1.5 overflow-x-auto">
            <table className="w-full min-w-max border-separate border-spacing-0 text-center text-xs">
              <tbody>
                <tr>
                  <th scope="row" className="sticky start-0 bg-card pe-3 text-start font-medium text-muted">
                    {t("weather.hour")}
                  </th>
                  {hours.map((hour) => (
                    <td key={hour.time} className="px-1.5 py-0.5 font-mono text-muted" dir="ltr">
                      {hour.time.slice(11, 13)}h
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="sticky start-0 bg-card pe-3 text-start font-medium text-muted">
                    {t("weather.sky")}
                  </th>
                  {hours.map((hour) => {
                    const { icon: Icon, label: summary } = describe(hour.weather_code);
                    return (
                      <td key={hour.time} className="px-1.5 py-0.5" title={t(summary)}>
                        <Icon className="mx-auto size-4 text-brand" aria-label={t(summary)} />
                      </td>
                    );
                  })}
                </tr>
                <tr>
                  <th scope="row" className="sticky start-0 bg-card pe-3 text-start font-medium text-muted">
                    {t("weather.temperature")}
                  </th>
                  {hours.map((hour) => (
                    <td key={hour.time} className="px-1.5 py-0.5 font-mono font-semibold">
                      {temperature(hour.temp)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row" className="sticky start-0 bg-card pe-3 text-start font-medium text-muted">
                    {t("weather.rain")}
                  </th>
                  {hours.map((hour) => (
                    <td key={hour.time} className="px-1.5 py-0.5 font-mono text-muted">
                      {hour.precip_prob === null ? "–" : `${number(hour.precip_prob)}%`}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
      {historical && average && (
        <p className="mt-2 text-xs text-muted">{tp("weather.daysSampled", average.days_sampled)}</p>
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
