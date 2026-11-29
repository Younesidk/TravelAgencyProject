import { useCallback, useMemo, useRef, useState } from "react";
import type { ActivityView, HotelView, SearchParams, TripResult } from "../types";
import { api, errorFields, errorMessage } from "../services/api";
import { useI18n } from "../i18n";
import type { Msg } from "../i18n";
import { translateFieldName } from "../i18n/core";
import { distance, prettyDate } from "../lib/format";
import { nightsBetween } from "../validation/dateSchemas";
import { EmptyState, Note, Notice, PageHeading, SkeletonCards, Spinner } from "../components/ui";
import { SearchForm } from "../components/explorer/SearchForm";
import { LocalTimeCard } from "../components/explorer/LocalTimeCard";
import { WeatherPanel } from "../components/explorer/WeatherPanel";
import { HotelList } from "../components/explorer/HotelList";
import { ActivityList } from "../components/explorer/ActivityList";
import { TripPlanner } from "../components/explorer/TripPlanner";
import { BookHotelModal } from "../components/explorer/BookHotelModal";
import { sortPlan } from "../components/explorer/plan";
import type { PlanItem } from "../components/explorer/plan";

/**
 * Notices of a search that change nothing for the traveller (which service
 * located the city, an optional service that is not set up) or that a card
 * already explains itself (time, weather). They are not shown on this page.
 */
const QUIET_NOTICES = new Set([
  "geocoding.geoapify_failed",
  "geocoding.no_geoapify_key",
  "places.no_geoapify_key",
  "events.no_tavily_key",
  "time.unavailable",
  "weather.unavailable",
]);

export default function PlanTrip() {
  const { t, tp, tm } = useI18n();
  const [loading, setLoading] = useState(false);
  const [searching, setSearching] = useState("");
  const [result, setResult] = useState<TripResult | null>(null);
  const [params, setParams] = useState<SearchParams | null>(null);
  const [error, setError] = useState<Msg | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, Msg>>({});

  const [plan, setPlan] = useState<PlanItem[]>([]);
  const [listTab, setListTab] = useState<"activities" | "events">("activities");
  const [bookingHotel, setBookingHotel] = useState<HotelView | null>(null);

  // Only the answer to the latest search may be displayed.
  const searchSequence = useRef(0);
  const lastDestinationId = useRef<number | null>(null);

  const search = useCallback(async (next: SearchParams) => {
    const sequence = ++searchSequence.current;
    setLoading(true);
    setSearching(next.destination);
    setError(null);
    setServerErrors({});
    try {
      const response = await api.searchTrip(next);
      if (sequence !== searchSequence.current) return;
      // A plan belongs to one destination: start over when it changes.
      if (lastDestinationId.current !== null && lastDestinationId.current !== response.destination.id) setPlan([]);
      lastDestinationId.current = response.destination.id;
      setResult(response);
      setParams(next);
    } catch (caught) {
      if (sequence !== searchSequence.current) return;
      const fields = errorFields(caught);
      setServerErrors(fields);
      // Field errors are shown under their inputs; anything else goes in a banner.
      setError(Object.keys(fields).length === 0 ? errorMessage(caught) : null);
    } finally {
      if (sequence === searchSequence.current) setLoading(false);
    }
  }, []);

  const clearServerErrors = useCallback(() => {
    setServerErrors((current) => (Object.keys(current).length === 0 ? current : {}));
  }, []);

  const addToPlan = useCallback((activity: ActivityView, scheduledDate: string, scheduledTime: string) => {
    setPlan((items) =>
      sortPlan([
        ...items,
        {
          key: `${activity.id}-${scheduledDate}-${scheduledTime}-${Date.now()}`,
          activity,
          scheduled_date: scheduledDate,
          scheduled_time: scheduledTime,
        },
      ]),
    );
  }, []);

  const removeFromPlan = useCallback((key: string) => {
    setPlan((items) => items.filter((item) => item.key !== key));
  }, []);

  const updateHotel = useCallback((hotel: HotelView) => {
    setResult((current) =>
      current ? { ...current, hotels: current.hotels.map((item) => (item.id === hotel.id ? hotel : item)) } : current,
    );
  }, []);

  const unknownServerErrors = useMemo(() => {
    const shown = ["destination", "check_in_date", "check_out_date", "radius", "category", "min_stars"];
    return Object.entries(serverErrors).filter(([field]) => !shown.includes(field));
  }, [serverErrors]);

  // What the traveller should know about this search, each sentence once.
  const notes = useMemo(
    () => [...new Set((result?.notices ?? []).filter((notice) => !QUIET_NOTICES.has(notice.code)).map((notice) => tm(notice)))],
    [result, tm],
  );

  const nights = params ? nightsBetween(params.check_in_date, params.check_out_date) : null;

  return (
    <div>
      <section className="rounded-3xl bg-brand-dark px-6 pt-10 pb-24 text-white sm:px-10 sm:pt-12">
        <p className="eyebrow text-accent-soft">{t("search.eyebrow")}</p>
        <h1 className="max-w-2xl text-4xl leading-tight font-semibold sm:text-5xl">{t("search.heroTitle")}</h1>
        <p className="mt-3 max-w-xl leading-relaxed text-white/80">{t("search.description")}</p>
      </section>

      <section className="relative mx-3 -mt-14 rounded-2xl border border-line bg-card p-5 shadow-[0_16px_45px_rgba(28,36,33,0.1)] sm:mx-6 sm:p-6">
        <h2 className="mb-4 text-2xl font-semibold text-ink">{t("search.title")}</h2>
        <SearchForm loading={loading} serverErrors={serverErrors} onEdited={clearServerErrors} onSearch={search} />
        {Object.keys(serverErrors).length > 0 && (
          <Notice tone="danger" className="mt-4">
            {t("search.serverRejected")}
            {unknownServerErrors.map(([field, message]) => (
              <span key={field} className="block">
                <span className="font-medium">{translateFieldName(field)}</span> {tm(message)}
              </span>
            ))}
          </Notice>
        )}
      </section>

      <div className="mt-10 space-y-14">
        {loading && (
          <div>
            <div className="mb-5">
              <Spinner label={t("search.loading", { city: searching })} />
            </div>
            <SkeletonCards />
          </div>
        )}

        {error && !loading && <Notice tone="danger">{tm(error)}</Notice>}

        {!result && !loading && !error && (
          <EmptyState title={t("search.emptyTitle")}>{t("search.emptyText")}</EmptyState>
        )}

        {result && params && !loading && (
          <>
            <section>
              <PageHeading
                eyebrow={t("search.resultEyebrow")}
                title={
                  result.destination.country
                    ? `${result.destination.name}${t("common.separator")}${result.destination.country}`
                    : result.destination.name
                }
                description={t("search.stay", {
                  from: prettyDate(params.check_in_date),
                  to: prettyDate(params.check_out_date),
                  nights: tp("unit.night", nights ?? 0),
                })}
              />
              <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <LocalTimeCard destination={result.destination} localTime={result.local_time} />
                <WeatherPanel weather={result.weather} />
              </div>
              {notes.length > 0 && (
                <ul className="mt-4 space-y-1">
                  {notes.map((note) => (
                    <li key={note}>
                      <Note>{note}</Note>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section>
              <PageHeading
                eyebrow={t("hotels.eyebrow")}
                title={t("hotels.title")}
                description={t("hotels.within", {
                  hotels: tp("unit.hotel", result.hotels.length),
                  distance: distance(params.radius) ?? "",
                })}
              />
              <HotelList hotels={result.hotels} onBook={setBookingHotel} onHotelUpdated={updateHotel} />
              {result.hotels.length > 0 && <Note className="mt-4">{t("hotel.agencyRateHint")}</Note>}
            </section>

            <section>
              <PageHeading
                eyebrow={t("activities.eyebrow")}
                title={t("activities.title")}
                description={t("activities.description")}
                actions={
                  <div
                    role="tablist"
                    aria-label={t("activities.switchLabel")}
                    className="flex rounded-xl border border-line-strong bg-card p-0.5"
                  >
                    {(["activities", "events"] as const).map((tab) => (
                      <button
                        key={tab}
                        role="tab"
                        type="button"
                        aria-selected={listTab === tab}
                        onClick={() => setListTab(tab)}
                        className={`rounded-lg px-3.5 py-1.5 text-[13px] font-semibold ${
                          listTab === tab ? "bg-brand text-white" : "text-muted hover:text-ink"
                        }`}
                      >
                        {t(tab === "activities" ? "activities.tabPlaces" : "activities.tabEvents", {
                          count: tab === "activities" ? result.activities.length : result.events.length,
                        })}
                      </button>
                    ))}
                  </div>
                }
              />
              <ActivityList
                key={listTab}
                kind={listTab}
                activities={listTab === "activities" ? result.activities : result.events}
                checkIn={params.check_in_date}
                checkOut={params.check_out_date}
                onPlan={addToPlan}
              />
            </section>

            <TripPlanner
              plan={plan}
              hotels={result.hotels}
              checkIn={params.check_in_date}
              checkOut={params.check_out_date}
              onRemove={removeFromPlan}
            />
          </>
        )}
      </div>

      {bookingHotel && params && (
        <BookHotelModal
          hotel={bookingHotel}
          checkIn={params.check_in_date}
          checkOut={params.check_out_date}
          plan={plan}
          onClose={() => setBookingHotel(null)}
        />
      )}
    </div>
  );
}
