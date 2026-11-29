import { useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link2, Plane, PlaneLanding, PlaneTakeoff, Radar, Search, X } from "lucide-react";
import type {
  Booking,
  FlightEndpoint,
  FlightFields,
  FlightInfo,
  FlightOffer,
  FlightSearchResult,
  FlightStatusResult,
} from "../types";
import { api, errorFields, errorMessage } from "../services/api";
import { fieldErrors, flightDatesSchema, flightRanges, todayISO } from "../validation/dateSchemas";
import { EMPTY_FLIGHT, hasFlight, useApp } from "../state/AppContext";
import { clock } from "../lib/format";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  inputClass,
  invalidClass,
  Notice,
  SectionHeader,
} from "../components/ui";
import { DateField } from "../components/DatePicker";
import type { Tone } from "../components/ui";

export default function FlightTracker({ active }: { active: boolean }) {
  return (
    <div className="space-y-5">
      <SelectedFlightBar active={active} />
      <LiveStatus />
      <FlightSearch />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Live status
// ---------------------------------------------------------------------------

function statusTone(status: string): Tone {
  switch (status) {
    case "active":
    case "en route":
      return "brand";
    case "landed":
      return "ok";
    case "cancelled":
    case "incident":
    case "diverted":
      return "danger";
    default:
      return "neutral";
  }
}

function LiveStatus() {
  const { setSelectedFlight } = useApp();
  const [mode, setMode] = useState<"flight" | "airport">("flight");
  const [flightNumber, setFlightNumber] = useState("");
  const [airport, setAirport] = useState("");
  const [direction, setDirection] = useState<"departure" | "arrival">("departure");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<FlightStatusResult | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setErrors({});
    setMessage("");
    setResult(null);
    setLoading(true);
    try {
      setResult(
        mode === "flight"
          ? await api.flights.statusByNumber(flightNumber)
          : await api.flights.statusByAirport(airport, direction),
      );
    } catch (caught) {
      const fields = errorFields(caught);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setMessage(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card>
      <SectionHeader
        title="Live flight status"
        icon={<Radar className="size-5 text-brand" aria-hidden />}
        description="AviationStack when its key is set; otherwise OpenSky Network, which gives the live position of a flight number."
        actions={
          <div role="tablist" aria-label="Lookup type" className="flex rounded-md border border-line-strong p-0.5">
            {(
              [
                ["flight", "By flight number"],
                ["airport", "By airport"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                role="tab"
                type="button"
                aria-selected={mode === value}
                onClick={() => {
                  setMode(value);
                  setResult(null);
                  setErrors({});
                  setMessage("");
                }}
                className={`rounded px-3 py-1 text-[13px] font-medium ${
                  mode === value ? "bg-brand text-white" : "text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        }
      />

      <form onSubmit={submit} noValidate className="flex flex-wrap items-start gap-3 px-4 py-4">
        {mode === "flight" ? (
          <Field
            label="Flight number"
            error={errors.flight_number}
            hint="IATA (AF1234) or ICAO callsign (AFR1234)."
            className="w-full sm:w-64"
          >
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="text"
                value={flightNumber}
                placeholder="AF1234"
                maxLength={8}
                autoComplete="off"
                onChange={(event) => setFlightNumber(event.target.value.toUpperCase())}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                className={`${inputClass} font-mono ${invalid ? invalidClass : ""}`}
              />
            )}
          </Field>
        ) : (
          <>
            <Field label="Airport (IATA)" error={errors.airport} hint="Three letters, for example CDG." className="w-full sm:w-48">
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  type="text"
                  value={airport}
                  placeholder="CDG"
                  maxLength={3}
                  autoComplete="off"
                  onChange={(event) => setAirport(event.target.value.toUpperCase())}
                  aria-invalid={invalid}
                  aria-describedby={describedBy}
                  className={`${inputClass} font-mono ${invalid ? invalidClass : ""}`}
                />
              )}
            </Field>
            <Field label="Board" error={errors.direction} className="w-full sm:w-44">
              {({ id }) => (
                <select
                  id={id}
                  value={direction}
                  onChange={(event) => setDirection(event.target.value as "departure" | "arrival")}
                  className={inputClass}
                >
                  <option value="departure">Departures</option>
                  <option value="arrival">Arrivals</option>
                </select>
              )}
            </Field>
          </>
        )}
        <div className="pt-6">
          <Button type="submit" variant="primary" loading={loading} icon={<Search className="size-4" aria-hidden />}>
            Check status
          </Button>
        </div>
      </form>

      {message && (
        <div className="px-4 pb-4">
          <Notice tone="danger">{message}</Notice>
        </div>
      )}

      {result && (
        <div className="space-y-3 border-t border-line px-4 py-4">
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted">
            Answered by
            <Badge tone={result.provider === "aviationstack" ? "brand" : "accent"}>
              {result.provider === "aviationstack" ? "AviationStack" : "OpenSky Network"}
            </Badge>
          </div>
          {result.notice && <Notice tone="warn">{result.notice}</Notice>}
          {result.flights.length > 0 && (
            <ul className="space-y-3">
              {result.flights.map((flight, index) => (
                <FlightStatusCard
                  key={`${flight.flight_number}-${flight.departure.scheduled}-${index}`}
                  flight={flight}
                  onSelect={() =>
                    setSelectedFlight({
                      ...EMPTY_FLIGHT,
                      flight_number: flight.flight_number,
                      flight_origin: flight.departure.iata,
                      flight_destination: flight.arrival.iata,
                      flight_departure_date: flight.flight_date,
                    })
                  }
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  );
}

function FlightStatusCard({ flight, onSelect }: { flight: FlightInfo; onSelect: () => void }) {
  const hasSchedule = flight.departure.iata !== "" || flight.arrival.iata !== "";
  return (
    <li className="rounded-md border border-line bg-paper/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-lg font-semibold">{flight.flight_number || flight.callsign}</span>
          {flight.airline && <span className="text-sm text-ink">{flight.airline}</span>}
          <Badge tone={statusTone(flight.status)}>{flight.status || "unknown"}</Badge>
          {flight.flight_date && <span className="font-mono text-xs text-muted">{flight.flight_date}</span>}
        </div>
        {flight.flight_number && (
          <Button size="sm" onClick={onSelect} icon={<Link2 className="size-4" aria-hidden />}>
            Select for a booking
          </Button>
        )}
      </div>

      {hasSchedule && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <EndpointBlock
            title="Departure"
            icon={<PlaneTakeoff className="size-4 text-brand" aria-hidden />}
            endpoint={flight.departure}
          />
          <EndpointBlock
            title="Arrival"
            icon={<PlaneLanding className="size-4 text-brand" aria-hidden />}
            endpoint={flight.arrival}
          />
        </div>
      )}

      {flight.live && (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 border-t border-line pt-2 text-[13px] sm:grid-cols-4">
          <div>
            <dt className="text-xs text-muted">Position</dt>
            <dd className="font-mono">
              {flight.live.lat.toFixed(3)}, {flight.live.lon.toFixed(3)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Altitude</dt>
            <dd className="font-mono">{flight.live.on_ground ? "on the ground" : `${Math.round(flight.live.altitude_m)} m`}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Ground speed</dt>
            <dd className="font-mono">{Math.round(flight.live.speed_kmh)} km/h</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Heading</dt>
            <dd className="font-mono">{Math.round(flight.live.heading)}°</dd>
          </div>
        </dl>
      )}
    </li>
  );
}

function EndpointBlock({ title, icon, endpoint }: { title: string; icon: ReactNode; endpoint: FlightEndpoint }) {
  return (
    <div>
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
        {icon}
        {title}
      </p>
      <p className="mt-0.5 text-sm">
        <span className="font-mono font-semibold">{endpoint.iata || "n/a"}</span>{" "}
        <span className="text-ink">{endpoint.airport}</span>
      </p>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-[13px]">
        <dt className="text-muted">Scheduled</dt>
        <dd className="font-mono">{endpoint.scheduled ? clock(endpoint.scheduled) : "n/a"}</dd>
        {endpoint.estimated && (
          <>
            <dt className="text-muted">Estimated</dt>
            <dd className="font-mono">{clock(endpoint.estimated)}</dd>
          </>
        )}
        {endpoint.actual && (
          <>
            <dt className="text-muted">Actual</dt>
            <dd className="font-mono">{clock(endpoint.actual)}</dd>
          </>
        )}
        {(endpoint.terminal || endpoint.gate) && (
          <>
            <dt className="text-muted">Terminal / gate</dt>
            <dd className="font-mono">
              {endpoint.terminal || "n/a"} / {endpoint.gate || "n/a"}
            </dd>
          </>
        )}
        {endpoint.delay_min !== null && endpoint.delay_min > 0 && (
          <>
            <dt className="text-muted">Delay</dt>
            <dd className="font-mono text-danger">{endpoint.delay_min} min</dd>
          </>
        )}
      </dl>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Flight search
// ---------------------------------------------------------------------------

function FlightSearch() {
  const { clientValidation, selectedFlight, setSelectedFlight } = useApp();
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [departureDate, setDepartureDate] = useState(todayISO());
  const [returnDate, setReturnDate] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<FlightSearchResult | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");

  // Rule 7 of the date validator, checked live.
  const dateErrors = useMemo(
    () =>
      clientValidation
        ? fieldErrors(flightDatesSchema({ departureRequired: true }), {
            flight_departure_date: departureDate,
            flight_return_date: returnDate,
          })
        : {},
    [clientValidation, departureDate, returnDate],
  );

  const codeErrors: Record<string, string> = {};
  if (clientValidation && submitted) {
    if (!/^[A-Z]{3}$/.test(origin)) codeErrors.origin = "3-letter IATA code, for example ALG";
    if (!/^[A-Z]{3}$/.test(destination)) codeErrors.destination = "3-letter IATA code, for example CDG";
    else if (origin === destination) codeErrors.destination = "origin and destination must be different airports";
  }
  const errors = { ...serverErrors, ...codeErrors, ...dateErrors };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    setServerErrors({});
    setMessage("");
    if (clientValidation) {
      const codesValid = /^[A-Z]{3}$/.test(origin) && /^[A-Z]{3}$/.test(destination) && origin !== destination;
      if (!codesValid || Object.keys(dateErrors).length > 0) return;
    }
    setLoading(true);
    setResult(null);
    try {
      setResult(await api.flights.search(origin, destination, departureDate, returnDate));
    } catch (caught) {
      const fields = errorFields(caught);
      setServerErrors(fields);
      if (Object.keys(fields).length === 0) setMessage(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  };

  const chooseOutbound = (offer: FlightOffer) =>
    setSelectedFlight({
      ...selectedFlight,
      flight_number: offer.flight_number,
      flight_origin: offer.origin,
      flight_destination: offer.destination,
      flight_departure_date: offer.date,
      // A return flight chosen for another route no longer applies.
      ...(selectedFlight.flight_origin !== offer.origin || selectedFlight.flight_destination !== offer.destination
        ? { return_flight_number: "", flight_return_date: "" }
        : {}),
    });

  const chooseReturn = (offer: FlightOffer) =>
    setSelectedFlight({ ...selectedFlight, return_flight_number: offer.flight_number, flight_return_date: offer.date });

  return (
    <Card>
      <SectionHeader
        title="Search flights"
        icon={<Plane className="size-5 text-brand" aria-hidden />}
        description="Flights between two airports (AviationStack). Select one to attach it to a booking."
      />

      <form onSubmit={submit} noValidate className="grid gap-3 px-4 py-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1fr_auto]">
        <Field label="From (IATA)" error={errors.origin}>
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              type="text"
              value={origin}
              placeholder="ALG"
              maxLength={3}
              autoComplete="off"
              onChange={(event) => setOrigin(event.target.value.toUpperCase())}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              className={`${inputClass} font-mono ${invalid ? invalidClass : ""}`}
            />
          )}
        </Field>
        <Field label="To (IATA)" error={errors.destination}>
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              type="text"
              value={destination}
              placeholder="CDG"
              maxLength={3}
              autoComplete="off"
              onChange={(event) => setDestination(event.target.value.toUpperCase())}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              className={`${inputClass} font-mono ${invalid ? invalidClass : ""}`}
            />
          )}
        </Field>
        <DateField
          label="Departure date"
          value={departureDate}
          onChange={setDepartureDate}
          error={errors.flight_departure_date}
          {...flightRanges(departureDate).departure}
        />
        <DateField
          label="Return date (optional)"
          value={returnDate}
          onChange={setReturnDate}
          error={errors.flight_return_date}
          clearable
          {...flightRanges(departureDate).return}
        />
        <div className="pt-6">
          <Button type="submit" variant="primary" loading={loading} icon={<Search className="size-4" aria-hidden />}>
            Search
          </Button>
        </div>
      </form>

      {message && (
        <div className="px-4 pb-4">
          <Notice tone="danger">
            {message}
            <span className="mt-1 block text-muted">
              You can still type a flight number by hand in the booking form: it is validated like any other.
            </span>
          </Notice>
        </div>
      )}

      {result && (
        <div className="space-y-4 border-t border-line px-4 py-4">
          {result.notice && <Notice tone="warn">{result.notice}</Notice>}
          <OfferList
            title="Outbound"
            offers={result.outbound}
            selected={selectedFlight.flight_number}
            onSelect={chooseOutbound}
          />
          {returnDate !== "" && (
            <OfferList
              title="Return"
              offers={result.return}
              selected={selectedFlight.return_flight_number}
              onSelect={chooseReturn}
              disabled={!hasFlight(selectedFlight)}
            />
          )}
        </div>
      )}
    </Card>
  );
}

interface OfferListProps {
  title: string;
  offers: FlightOffer[];
  selected: string;
  onSelect: (offer: FlightOffer) => void;
  disabled?: boolean;
}

function OfferList({ title, offers, selected, onSelect, disabled = false }: OfferListProps) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-ink">
        {title} <span className="font-normal text-muted">({offers.length})</span>
      </h3>
      {offers.length === 0 ? (
        <p className="mt-1 text-[13px] text-muted">No flight listed for this route.</p>
      ) : (
        <div className="mt-1 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-line text-xs text-muted">
              <tr>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Flight
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Airline
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Route
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Departs
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Arrives
                </th>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Status
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  <span className="sr-only">Select</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {offers.map((offer) => {
                const isSelected = offer.flight_number === selected;
                return (
                  <tr key={offer.flight_number} className={isSelected ? "bg-brand-soft/60" : ""}>
                    <td className="py-1.5 pr-3 font-mono font-semibold">{offer.flight_number}</td>
                    <td className="py-1.5 pr-3">{offer.airline}</td>
                    <td className="py-1.5 pr-3 font-mono">
                      {offer.origin} to {offer.destination}
                    </td>
                    <td className="py-1.5 pr-3 font-mono">{offer.departure_time || "n/a"}</td>
                    <td className="py-1.5 pr-3 font-mono">{offer.arrival_time || "n/a"}</td>
                    <td className="py-1.5 pr-3">
                      <Badge tone={statusTone(offer.status)}>{offer.status || "scheduled"}</Badge>
                    </td>
                    <td className="py-1.5 text-right">
                      <Button
                        size="sm"
                        variant={isSelected ? "primary" : "secondary"}
                        disabled={disabled}
                        onClick={() => onSelect(offer)}
                        title={disabled ? "Select an outbound flight first" : undefined}
                      >
                        {isSelected ? "Selected" : "Select"}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Selected flight -> booking
// ---------------------------------------------------------------------------

function SelectedFlightBar({ active }: { active: boolean }) {
  const { selectedFlight, setSelectedFlight, dataVersion, bumpDataVersion, setTab } = useApp();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [bookingId, setBookingId] = useState("");
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [attachedTo, setAttachedTo] = useState<number | null>(null);

  const selected = hasFlight(selectedFlight);

  useEffect(() => {
    if (!active || !selected) return;
    let ignore = false;
    api.bookings
      .list()
      .then((rows) => {
        if (!ignore) setBookings(rows.filter((row) => row.status === "confirmed"));
      })
      .catch(() => {
        if (!ignore) setBookings([]);
      });
    return () => {
      ignore = true;
    };
  }, [active, selected, dataVersion]);

  useEffect(() => {
    setErrors({});
    setMessage("");
    setAttachedTo(null);
  }, [selectedFlight]);

  if (!selected) {
    return (
      <EmptyState title="No flight selected">
        Find a flight below and select it. It can then be attached to an existing booking, or used when you book a hotel
        in Trip Explorer.
      </EmptyState>
    );
  }

  const attach = async () => {
    if (bookingId === "") return;
    setSaving(true);
    setErrors({});
    setMessage("");
    try {
      const update: FlightFields = { ...selectedFlight };
      const booking = await api.bookings.update(Number(bookingId), update);
      setAttachedTo(booking.id);
      bumpDataVersion();
    } catch (caught) {
      const fields = errorFields(caught);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setMessage(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="border-brand/40">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="text-sm">
          <p className="text-xs font-medium text-muted">Selected flight</p>
          <p className="flex flex-wrap items-center gap-x-2">
            <span className="font-mono text-lg font-semibold">{selectedFlight.flight_number}</span>
            {selectedFlight.flight_origin && (
              <span className="font-mono">
                {selectedFlight.flight_origin} to {selectedFlight.flight_destination}
              </span>
            )}
            <span className="font-mono text-muted">{selectedFlight.flight_departure_date}</span>
            {selectedFlight.return_flight_number && (
              <span className="font-mono text-muted">
                · return {selectedFlight.return_flight_number} {selectedFlight.flight_return_date}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <Field label="Attach to booking" className="w-64">
            {({ id }) => (
              <select
                id={id}
                value={bookingId}
                onChange={(event) => setBookingId(event.target.value)}
                className={inputClass}
              >
                <option value="">{bookings.length === 0 ? "No confirmed booking" : "Choose a booking"}</option>
                {bookings.map((booking) => (
                  <option key={booking.id} value={booking.id}>
                    #{booking.id} {booking.hotel?.name} ({booking.check_in_date})
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Button variant="primary" loading={saving} disabled={bookingId === ""} onClick={attach}>
            Attach
          </Button>
          <Button
            variant="ghost"
            onClick={() => setSelectedFlight(EMPTY_FLIGHT)}
            icon={<X className="size-4" aria-hidden />}
          >
            Clear
          </Button>
        </div>
      </div>

      {(Object.keys(errors).length > 0 || message || attachedTo !== null) && (
        <div className="space-y-2 border-t border-line px-4 py-3">
          {Object.entries(errors).map(([field, text]) => (
            <Notice key={field} tone="danger">
              <span className="font-mono text-xs">{field}</span> {text}
            </Notice>
          ))}
          {message && <Notice tone="danger">{message}</Notice>}
          {attachedTo !== null && (
            <Notice tone="ok">
              Flight saved on booking <span className="font-mono">#{attachedTo}</span>.{" "}
              <button type="button" className="text-brand underline underline-offset-2" onClick={() => setTab("bookings")}>
                Open My Bookings
              </button>
            </Notice>
          )}
        </div>
      )}
    </Card>
  );
}
