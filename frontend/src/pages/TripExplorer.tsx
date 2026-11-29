import { useCallback, useMemo, useRef, useState } from "react";
import { BedDouble, Database, Landmark, MapPin, RadioTower } from "lucide-react";
import type { ActivityView, HotelView, SearchParams, TripResult } from "../types";
import { api, errorFields, errorMessage } from "../services/api";
import { plural } from "../lib/format";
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
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<TripResult | null>(null);
  const [params, setParams] = useState<SearchParams | null>(null);
  const [error, setError] = useState("");
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});

  const [plan, setPlan] = useState<PlanItem[]>([]);
  const [listTab, setListTab] = useState<"activities" | "events">("activities");
  const [bookingHotel, setBookingHotel] = useState<HotelView | null>(null);

  // Only the answer to the latest search may be displayed.
  const searchSequence = useRef(0);
  const lastDestinationId = useRef<number | null>(null);

  const search = useCallback(async (next: SearchParams) => {
    const sequence = ++searchSequence.current;
    setLoading(true);
    setError("");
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
      setError(Object.keys(fields).length === 0 ? errorMessage(caught) : "");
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
          title="Plan a trip"
          icon={<MapPin className="size-5 text-brand" aria-hidden />}
          description="One search geocodes the city, then loads its time, weather, hotels, activities and events."
        />
        <SearchForm loading={loading} serverErrors={serverErrors} onEdited={clearServerErrors} onSearch={search} />
        {Object.keys(serverErrors).length > 0 && (
          <div className="px-4 pb-4">
            <Notice tone="danger">
              The server rejected this search with HTTP 400 (backend/internal/validators/date_validator.go). The reasons
              are shown under the fields.
              {unknownServerErrors.map(([field, message]) => (
                <span key={field} className="block">
                  <span className="font-mono text-xs">{field}</span> {message}
                </span>
              ))}
            </Notice>
          </div>
        )}
      </Card>

      {loading && (
        <Card className="p-4">
          <Spinner label="Calling the APIs. A city searched for the first time can take 10 to 30 seconds while OpenStreetMap answers; the next search is served from SQLite." />
        </Card>
      )}

      {error && <Notice tone="danger">{error}</Notice>}

      {!result && !loading && !error && (
        <EmptyState title="Search a destination to start">
          Results are stored in SQLite as they arrive. The API Inspector tab shows every call this page triggers.
        </EmptyState>
      )}

      {result && params && (
        <>
          <Card className="px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold">
                  {result.destination.name}
                  {result.destination.country && (
                    <span className="font-sans text-base font-normal text-muted">, {result.destination.country}</span>
                  )}
                </h2>
                <p className="font-mono text-xs text-muted">
                  destination #{result.destination.id} · {result.destination.lat.toFixed(4)},{" "}
                  {result.destination.lon.toFixed(4)} · geocoded by {result.destination.source_api}
                </p>
              </div>
              <dl className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                <CacheFlag label="City" cached={result.cache.destination} />
                <CacheFlag label="Hotels" cached={result.cache.hotels} />
                <CacheFlag label="Activities" cached={result.cache.activities} />
                {/* Without a Tavily key no events call happens at all, so there is nothing to flag. */}
                {(result.events.length > 0 || result.cache.events) && (
                  <CacheFlag label="Events" cached={result.cache.events} />
                )}
              </dl>
            </div>

            {result.notices.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {result.notices.map((notice) => (
                  <li key={notice}>
                    <Notice tone="warn">{notice}</Notice>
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
              title="Hotels"
              icon={<BedDouble className="size-5 text-brand" aria-hidden />}
              description={`${plural(result.hotels.length, "hotel")} within ${params.radius} m, read from the hotels table.`}
            />
            <HotelList hotels={result.hotels} onBook={setBookingHotel} onHotelUpdated={updateHotel} />
          </Card>

          <Card>
            <SectionHeader
              title="Activities and events"
              icon={<Landmark className="size-5 text-brand" aria-hidden />}
              description="Places come from Overpass and Geoapify; events come from a Tavily search for the travel month."
              actions={
                <div role="tablist" aria-label="Activities or events" className="flex rounded-md border border-line-strong p-0.5">
                  {(["activities", "events"] as const).map((tab) => (
                    <button
                      key={tab}
                      role="tab"
                      type="button"
                      aria-selected={listTab === tab}
                      onClick={() => setListTab(tab)}
                      className={`rounded px-3 py-1 text-[13px] font-medium capitalize ${
                        listTab === tab ? "bg-brand text-white" : "text-muted hover:text-ink"
                      }`}
                    >
                      {tab} ({tab === "activities" ? result.activities.length : result.events.length})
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
  return (
    <div className="flex items-center gap-1.5">
      <dt className="text-muted">{label}</dt>
      <dd>
        {cached ? (
          <Badge tone="ok" title="Read from SQLite: no external API call">
            <Database className="size-3" aria-hidden />
            SQLite cache
          </Badge>
        ) : (
          <Badge tone="brand" title="Fetched from the external APIs during this search, then stored in SQLite">
            <RadioTower className="size-3" aria-hidden />
            Live API
          </Badge>
        )}
      </dd>
    </div>
  );
}
