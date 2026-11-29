import { useCallback, useMemo, useRef, useState } from "react";
import { BedDouble, Database, Landmark, MapPin, RadioTower } from "lucide-react";
import type { ActivityView, HotelView, SearchParams, TripResult } from "../types";
import { api, errorFields, errorMessage } from "../services/api";
import { useI18n } from "../i18n";
import type { Msg } from "../i18n";
import { translateFieldName } from "../i18n/core";
import { number } from "../lib/format";
import { Badge, Card, EmptyState, Notice, SectionHeader, Spinner } from "../components/ui";
import { SearchForm } from "../components/explorer/SearchForm";
import { LocalTimeCard } from "../components/explorer/LocalTimeCard";
import { WeatherPanel } from "../components/explorer/WeatherPanel";
import { HotelList } from "../components/explorer/HotelList";
import { ActivityList } from "../components/explorer/ActivityList";
import { TripPlanner } from "../components/explorer/TripPlanner";
import { BookHotelModal } from "../components/explorer/BookHotelModal";
import { sortPlan } from "../components/explorer/plan";
import type { PlanItem } from "../components/explorer/plan";

export default function TripExplorer() {
  const { t, tp, tm } = useI18n();
  const [loading, setLoading] = useState(false);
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

  return (
    <div className="space-y-5">
      <Card>
        <SectionHeader
          title={t("search.title")}
          icon={<MapPin className="size-5 text-brand" aria-hidden />}
          description={t("search.description")}
        />
        <SearchForm loading={loading} serverErrors={serverErrors} onEdited={clearServerErrors} onSearch={search} />
        {Object.keys(serverErrors).length > 0 && (
          <div className="px-4 pb-4">
            <Notice tone="danger">
              {t("search.serverRejected")}
              {unknownServerErrors.map(([field, message]) => (
                <span key={field} className="block">
                  <span className="font-medium">{translateFieldName(field)}</span> {tm(message)}
                </span>
              ))}
            </Notice>
          </div>
        )}
      </Card>

      {loading && (
        <Card className="p-4">
          <Spinner label={t("search.loading")} />
        </Card>
      )}

      {error && <Notice tone="danger">{tm(error)}</Notice>}

      {!result && !loading && !error && <EmptyState title={t("search.emptyTitle")}>{t("search.emptyText")}</EmptyState>}

      {result && params && (
        <>
          <Card className="px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold">
                  {result.destination.name}
                  {result.destination.country && (
                    <span className="font-sans text-base font-normal text-muted">
                      {t("common.separator")}
                      {result.destination.country}
                    </span>
                  )}
                </h2>
                <p className="text-xs text-muted">
                  {t("search.destinationMeta", {
                    id: result.destination.id,
                    lat: result.destination.lat.toFixed(4),
                    lon: result.destination.lon.toFixed(4),
                    source: result.destination.source_api,
                  })}
                </p>
              </div>
              <dl className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                <CacheFlag label={t("cache.city")} cached={result.cache.destination} />
                <CacheFlag label={t("cache.hotels")} cached={result.cache.hotels} />
                <CacheFlag label={t("cache.activities")} cached={result.cache.activities} />
                {/* Without a Tavily key no events call happens at all, so there is nothing to flag. */}
                {(result.events.length > 0 || result.cache.events) && (
                  <CacheFlag label={t("cache.events")} cached={result.cache.events} />
                )}
              </dl>
            </div>

            {result.notices.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {result.notices.map((notice, index) => (
                  <li key={`${notice.code}-${index}`}>
                    <Notice tone="warn">{tm(notice)}</Notice>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <LocalTimeCard destination={result.destination} localTime={result.local_time} />
            <WeatherPanel weather={result.weather} />
          </div>

          <Card>
            <SectionHeader
              title={t("hotels.title")}
              icon={<BedDouble className="size-5 text-brand" aria-hidden />}
              description={t("hotels.within", {
                hotels: tp("unit.hotel", result.hotels.length),
                radius: number(params.radius),
              })}
            />
            <HotelList hotels={result.hotels} onBook={setBookingHotel} onHotelUpdated={updateHotel} />
          </Card>

          <Card>
            <SectionHeader
              title={t("activities.title")}
              icon={<Landmark className="size-5 text-brand" aria-hidden />}
              description={t("activities.description")}
              actions={
                <div
                  role="tablist"
                  aria-label={t("activities.switchLabel")}
                  className="flex rounded-md border border-line-strong p-0.5"
                >
                  {(["activities", "events"] as const).map((tab) => (
                    <button
                      key={tab}
                      role="tab"
                      type="button"
                      aria-selected={listTab === tab}
                      onClick={() => setListTab(tab)}
                      className={`rounded px-3 py-1 text-[13px] font-medium ${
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
          </Card>

          <TripPlanner
            plan={plan}
            hotels={result.hotels}
            checkIn={params.check_in_date}
            checkOut={params.check_out_date}
            onRemove={removeFromPlan}
          />
        </>
      )}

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

/** Says whether a data set came from SQLite or from a live API call. */
function CacheFlag({ label, cached }: { label: string; cached: boolean }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-1.5">
      <dt className="text-muted">{label}</dt>
      <dd>
        {cached ? (
          <Badge tone="ok" title={t("cache.fromSqliteHint")}>
            <Database className="size-3" aria-hidden />
            {t("cache.fromSqlite")}
          </Badge>
        ) : (
          <Badge tone="brand" title={t("cache.liveHint")}>
            <RadioTower className="size-3" aria-hidden />
            {t("cache.live")}
          </Badge>
        )}
      </dd>
    </div>
  );
}
