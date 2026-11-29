import { useEffect, useState } from "react";
import { Bike, Bus, Car, Footprints, Route, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import type { HotelView, RouteMode, RouteResult } from "../../types";
import { api, errorMessage } from "../../services/api";
import { distance, duration, prettyDate } from "../../lib/format";
import { activityScheduleSchema, fieldErrors } from "../../validation/dateSchemas";
import { Badge, Button, Card, EmptyState, Field, inputClass, Notice, SectionHeader } from "../ui";
import type { PlanItem } from "./plan";

const MODES: { value: RouteMode; label: string; icon: ReactNode }[] = [
  { value: "drive", label: "Drive", icon: <Car className="size-4" aria-hidden /> },
  { value: "transit", label: "Transit", icon: <Bus className="size-4" aria-hidden /> },
  { value: "walk", label: "Walk", icon: <Footprints className="size-4" aria-hidden /> },
  { value: "bicycle", label: "Bicycle", icon: <Bike className="size-4" aria-hidden /> },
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
 * travel time from a hotel to each planned activity (Geoapify Routing).
 */
export function TripPlanner({ plan, hotels, checkIn, checkOut, onRemove }: TripPlannerProps) {
  const [hotelId, setHotelId] = useState<number | "">("");
  const [mode, setMode] = useState<RouteMode>("walk");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<RouteResult | null>(null);
  const [error, setError] = useState("");

  // Hotels without coordinates (some manual entries) cannot be routed from.
  const routableHotels = hotels.filter((hotel) => hotel.lat !== 0 || hotel.lon !== 0);
  // Web events have no exact position, so only places can be routed to.
  const routableIds = [...new Set(plan.filter((item) => item.activity.category !== "event").map((item) => item.activity.id))];

  useEffect(() => {
    setResult(null);
    setError("");
  }, [hotelId, mode, plan]);

  useEffect(() => {
    if (hotelId !== "" && !routableHotels.some((hotel) => hotel.id === hotelId)) setHotelId("");
  }, [routableHotels, hotelId]);

  const calculate = async () => {
    if (hotelId === "" || routableIds.length === 0) return;
    setLoading(true);
    setError("");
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
      <SectionHeader
        title="Trip plan and routes"
        icon={<Route className="size-5 text-brand" aria-hidden />}
        description="Activities you add are sent with the booking. Pick a hotel to measure the way to each of them."
      />

      {plan.length === 0 ? (
        <div className="p-4">
          <EmptyState title="No activity planned yet">
            Use “Add to trip” on an activity or an event, and choose a day inside your stay.
          </EmptyState>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-line">
            {plan.map((item) => {
              // The stay may have changed since the item was added: re-check it.
              const errors = fieldErrors(activityScheduleSchema(checkIn, checkOut), {
                scheduled_date: item.scheduled_date,
                scheduled_time: item.scheduled_time,
              });
              const problem = errors.scheduled_date ?? errors.scheduled_time;
              return (
                <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                  <div className="min-w-0">
                    <p className="font-medium text-ink">{item.activity.name}</p>
                    <p className="text-[13px] text-muted">
                      <span className="font-mono">{prettyDate(item.scheduled_date)}</span>
                      {item.scheduled_time && <span className="font-mono"> at {item.scheduled_time}</span>}
                    </p>
                    {problem && <p className="text-[13px] text-danger">{problem}</p>}
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => onRemove(item.key)}
                    icon={<Trash2 className="size-4" aria-hidden />}
                  >
                    Remove
                  </Button>
                </li>
              );
            })}
          </ul>

          <div className="space-y-3 border-t border-line px-4 py-4">
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_auto] md:items-end">
              <Field label="From hotel">
                {({ id }) => (
                  <select
                    id={id}
                    value={hotelId}
                    onChange={(event) => setHotelId(event.target.value === "" ? "" : Number(event.target.value))}
                    className={inputClass}
                  >
                    <option value="">Choose a hotel</option>
                    {routableHotels.map((hotel) => (
                      <option key={hotel.id} value={hotel.id}>
                        {hotel.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>

              <fieldset>
                <legend className="mb-1 text-[13px] font-medium text-ink">Travel mode</legend>
                <div className="flex gap-1">
                  {MODES.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      aria-pressed={mode === item.value}
                      onClick={() => setMode(item.value)}
                      className={`flex h-10 items-center gap-1.5 rounded-md border px-2.5 text-[13px] font-medium transition-colors ${
                        mode === item.value
                          ? "border-brand bg-brand-soft text-brand-dark"
                          : "border-line-strong bg-white text-muted hover:text-ink"
                      }`}
                    >
                      {item.icon}
                      {item.label}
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
                Calculate routes
              </Button>
            </div>

            {routableIds.length === 0 && (
              <p className="text-[13px] text-muted">
                Only events are planned. Events found on the web have no exact location, so there is nothing to route to.
              </p>
            )}
            {error && <Notice tone="danger">{error}</Notice>}
            {result?.notice && <Notice tone="warn">{result.notice}</Notice>}

            {result && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Routes from {result.hotel.name}</caption>
                  <thead className="text-xs text-muted">
                    <tr className="border-b border-line">
                      <th scope="col" className="py-1.5 pr-3 font-medium">
                        To
                      </th>
                      <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                        Distance
                      </th>
                      <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                        Travel time
                      </th>
                      <th scope="col" className="py-1.5 font-medium">
                        Computed by
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {result.legs.map((leg) => (
                      <tr key={leg.activity_id}>
                        <td className="py-1.5 pr-3">{leg.activity_name}</td>
                        {leg.error ? (
                          <td colSpan={3} className="py-1.5 text-danger">
                            {leg.error}
                          </td>
                        ) : (
                          <>
                            <td className="py-1.5 pr-3 text-right font-mono">{distance(leg.distance_m)}</td>
                            <td className="py-1.5 pr-3 text-right font-mono">{duration(leg.duration_s)}</td>
                            <td className="py-1.5">
                              {leg.source === "geoapify" ? (
                                <Badge tone="accent">
                                  Geoapify Routing{leg.approximated ? " (approximated transit)" : ""}
                                </Badge>
                              ) : (
                                <Badge tone="warn">Straight line, no route</Badge>
                              )}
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
