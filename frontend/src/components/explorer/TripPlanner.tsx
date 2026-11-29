import { useEffect, useState } from "react";
import { Bike, Bus, Car, Footprints, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import type { HotelView, RouteMode, RouteResult } from "../../types";
import { api, errorMessage } from "../../services/api";
import { useI18n } from "../../i18n";
import type { Key, Msg } from "../../i18n";
import { distance, duration, prettyDate } from "../../lib/format";
import { activityScheduleSchema, fieldErrors } from "../../validation/dateSchemas";
import { Button, Card, Field, inputClass, Note, Notice, SectionHeader, tdClass, theadClass, thClass, thEndClass } from "../ui";
import type { PlanItem } from "./plan";

const MODES: { value: RouteMode; label: Key; icon: ReactNode }[] = [
  { value: "drive", label: "routes.mode.drive", icon: <Car className="size-4 rtl:-scale-x-100" aria-hidden /> },
  { value: "transit", label: "routes.mode.transit", icon: <Bus className="size-4" aria-hidden /> },
  { value: "walk", label: "routes.mode.walk", icon: <Footprints className="size-4" aria-hidden /> },
  { value: "bicycle", label: "routes.mode.bicycle", icon: <Bike className="size-4 rtl:-scale-x-100" aria-hidden /> },
];

interface TripPlannerProps {
  plan: PlanItem[];
  hotels: HotelView[];
  checkIn: string;
  checkOut: string;
  onRemove: (key: string) => void;
}

/**
 * The activities placed on the trip, and the route calculator: distance and
 * travel time from a hotel to each planned activity.
 */
export function TripPlanner({ plan, hotels, checkIn, checkOut, onRemove }: TripPlannerProps) {
  const { t, tm } = useI18n();
  const [hotelId, setHotelId] = useState<number | "">("");
  const [mode, setMode] = useState<RouteMode>("walk");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<RouteResult | null>(null);
  const [error, setError] = useState<Msg | null>(null);

  // Hotels without coordinates (some manual entries) cannot be routed from.
  const routableHotels = hotels.filter((hotel) => hotel.lat !== 0 || hotel.lon !== 0);
  // Web events have no exact position, so only places can be routed to.
  const routableIds = [
    ...new Set(plan.filter((item) => item.activity.category !== "event").map((item) => item.activity.id)),
  ];

  useEffect(() => {
    setResult(null);
    setError(null);
  }, [hotelId, mode, plan]);

  useEffect(() => {
    if (hotelId !== "" && !routableHotels.some((hotel) => hotel.id === hotelId)) setHotelId("");
  }, [routableHotels, hotelId]);

  const calculate = async () => {
    if (hotelId === "" || routableIds.length === 0) return;
    setLoading(true);
    setError(null);
    try {
      setResult(await api.routes(hotelId, routableIds, mode));
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card>
      <SectionHeader eyebrow={t("plan.eyebrow")} title={t("plan.title")} description={t("plan.description")} />

      {plan.length === 0 ? (
        <div className="px-5 pb-5">
          <p className="rounded-xl bg-paper px-4 py-6 text-center text-sm text-muted">
            <span className="block font-semibold text-ink">{t("plan.emptyTitle")}</span>
            {t("plan.emptyText")}
          </p>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-line border-t border-line">
            {plan.map((item) => {
              // The stay may have changed since the item was added: re-check it.
              const errors = fieldErrors(activityScheduleSchema(checkIn, checkOut), {
                scheduled_date: item.scheduled_date,
                scheduled_time: item.scheduled_time,
              });
              const problem = errors.scheduled_date ?? errors.scheduled_time;
              return (
                <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                  <div className="min-w-0">
                    <p className="font-medium text-ink">{item.activity.name}</p>
                    <p className="text-[13px] text-muted">
                      {item.scheduled_time
                        ? t("plan.dayAt", { date: prettyDate(item.scheduled_date), time: item.scheduled_time })
                        : prettyDate(item.scheduled_date)}
                    </p>
                    {problem && <p className="text-[13px] text-danger">{tm(problem)}</p>}
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onRemove(item.key)}
                    icon={<Trash2 className="size-4" aria-hidden />}
                  >
                    {t("common.remove")}
                  </Button>
                </li>
              );
            })}
          </ul>

          <div className="space-y-4 border-t border-line px-5 py-5">
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-end">
              <Field label={t("routes.fromHotel")}>
                {({ id }) => (
                  <select
                    id={id}
                    value={hotelId}
                    onChange={(event) => setHotelId(event.target.value === "" ? "" : Number(event.target.value))}
                    className={inputClass}
                  >
                    <option value="">{t("routes.chooseHotel")}</option>
                    {routableHotels.map((hotel) => (
                      <option key={hotel.id} value={hotel.id}>
                        {hotel.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>

              <fieldset>
                <legend className="mb-1.5 text-[13px] font-semibold text-ink">{t("routes.travelMode")}</legend>
                <div className="flex gap-1">
                  {MODES.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      aria-pressed={mode === item.value}
                      onClick={() => setMode(item.value)}
                      className={`flex h-11 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-semibold transition-colors ${
                        mode === item.value
                          ? "border-brand bg-brand-soft text-brand-dark"
                          : "border-line-strong bg-white text-muted hover:text-ink"
                      }`}
                    >
                      {item.icon}
                      {t(item.label)}
                    </button>
                  ))}
                </div>
              </fieldset>

              <Button
                variant="primary"
                loading={loading}
                disabled={hotelId === "" || routableIds.length === 0}
                onClick={calculate}
              >
                {t("routes.calculate")}
              </Button>
            </div>

            {routableIds.length === 0 && <p className="text-[13px] text-muted">{t("routes.onlyEvents")}</p>}
            {error && <Notice tone="danger">{tm(error)}</Notice>}
            {result?.notice && <Note>{tm(result.notice)}</Note>}

            {result && (
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full text-start text-sm">
                  <caption className="sr-only">{t("routes.caption", { hotel: result.hotel.name })}</caption>
                  <thead className={theadClass}>
                    <tr>
                      <th scope="col" className={thClass}>
                        {t("routes.to")}
                      </th>
                      <th scope="col" className={thEndClass}>
                        {t("routes.distance")}
                      </th>
                      <th scope="col" className={thEndClass}>
                        {t("routes.travelTime")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {result.legs.map((leg) => (
                      <tr key={leg.activity_id}>
                        <td className={tdClass}>{leg.activity_name}</td>
                        {leg.error ? (
                          <td colSpan={2} className={`${tdClass} text-muted`}>
                            {tm(leg.error)}
                          </td>
                        ) : (
                          <>
                            <td className={`${tdClass} text-end`}>
                              {distance(leg.distance_m) ?? "–"}
                              {/* Without a road route the distance is measured in a straight line. */}
                              {leg.source !== "geoapify" && (
                                <span className="block text-xs text-muted">{t("routes.straightLine")}</span>
                              )}
                            </td>
                            <td className={`${tdClass} text-end`}>
                              {duration(leg.duration_s) ?? "–"}
                              {leg.approximated && <span className="block text-xs text-muted">{t("routes.approximate")}</span>}
                            </td>
                          </>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
