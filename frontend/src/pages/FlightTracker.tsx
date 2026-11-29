import { useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link2, PlaneLanding, PlaneTakeoff, Search, X } from "lucide-react";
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
import { msg, useI18n } from "../i18n";
import type { Key, Msg } from "../i18n";
import { translateFieldName } from "../i18n/core";
import { bookingRef, clock, number, prettyDate } from "../lib/format";
import {
  Badge,
  Button,
  Card,
  Field,
  inputClass,
  invalidClass,
  Note,
  Notice,
  SectionHeader,
  tdClass,
  theadClass,
  thClass,
  thEndClass,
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
// Flight statuses
// ---------------------------------------------------------------------------

const STATUS_KEYS: Record<string, Key> = {
  scheduled: "flights.status.scheduled",
  active: "flights.status.active",
  landed: "flights.status.landed",
  cancelled: "flights.status.cancelled",
  incident: "flights.status.incident",
  diverted: "flights.status.diverted",
  "en route": "flights.status.enRoute",
  "on the ground": "flights.status.onGround",
};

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

function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const key = STATUS_KEYS[status || "scheduled"];
  return <Badge tone={statusTone(status)}>{key ? t(key) : status || t("flights.status.unknown")}</Badge>;
}

/** Flight numbers, airport codes and clock times: always left-to-right, even in Arabic. */
function Code({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span className={`font-mono ${className}`} dir="ltr">
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Live status
// ---------------------------------------------------------------------------

function LiveStatus() {
  const { setSelectedFlight } = useApp();
  const { t, tm } = useI18n();
  const [mode, setMode] = useState<"flight" | "airport">("flight");
  const [flightNumber, setFlightNumber] = useState("");
  const [airport, setAirport] = useState("");
  const [direction, setDirection] = useState<"departure" | "arrival">("departure");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<FlightStatusResult | null>(null);
  const [errors, setErrors] = useState<Record<string, Msg>>({});
  const [message, setMessage] = useState<Msg | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setErrors({});
    setMessage(null);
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

  const modes: { value: "flight" | "airport"; label: Key }[] = [
    { value: "flight", label: "flights.byNumber" },
    { value: "airport", label: "flights.byAirport" },
  ];

  return (
    <Card>
      <SectionHeader
        eyebrow={t("flights.liveEyebrow")}
        title={t("flights.liveTitle")}
        description={t("flights.liveDescription")}
        actions={
          <div role="tablist" aria-label={t("flights.lookupType")} className="flex rounded-xl border border-line-strong p-0.5">
            {modes.map((item) => (
              <button
                key={item.value}
                role="tab"
                type="button"
                aria-selected={mode === item.value}
                onClick={() => {
                  setMode(item.value);
                  setResult(null);
                  setErrors({});
                  setMessage(null);
                }}
                className={`rounded-lg px-3.5 py-1.5 text-[13px] font-semibold ${
                  mode === item.value ? "bg-brand text-white" : "text-muted hover:text-ink"
                }`}
              >
                {t(item.label)}
              </button>
            ))}
          </div>
        }
      />

      <form onSubmit={submit} noValidate className="flex flex-wrap items-start gap-4 px-5 pb-5">
        {mode === "flight" ? (
          <Field
            label={t("flights.flightNumber")}
            error={errors.flight_number}
            hint={t("flights.flightNumberHint")}
            className="w-full sm:w-64"
          >
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="text"
                dir="ltr"
                value={flightNumber}
                placeholder="AF1234"
                maxLength={8}
                autoComplete="off"
                onChange={(event) => setFlightNumber(event.target.value.toUpperCase())}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                className={`${inputClass} text-start font-mono ${invalid ? invalidClass : ""}`}
              />
            )}
          </Field>
        ) : (
          <>
            <Field
              label={t("flights.airport")}
              error={errors.airport}
              hint={t("flights.airportHint")}
              className="w-full sm:w-48"
            >
              {({ id, describedBy, invalid }) => (
                <input
                  id={id}
                  type="text"
                  dir="ltr"
                  value={airport}
                  placeholder="CDG"
                  maxLength={3}
                  autoComplete="off"
                  onChange={(event) => setAirport(event.target.value.toUpperCase())}
                  aria-invalid={invalid}
                  aria-describedby={describedBy}
                  className={`${inputClass} text-start font-mono ${invalid ? invalidClass : ""}`}
                />
              )}
            </Field>
            <Field label={t("flights.board")} error={errors.direction} className="w-full sm:w-44">
              {({ id }) => (
                <select
                  id={id}
                  value={direction}
                  onChange={(event) => setDirection(event.target.value as "departure" | "arrival")}
                  className={inputClass}
                >
                  <option value="departure">{t("flights.departures")}</option>
                  <option value="arrival">{t("flights.arrivals")}</option>
                </select>
              )}
            </Field>
          </>
        )}
        <div className="pt-[1.6rem]">
          <Button type="submit" variant="primary" loading={loading} icon={<Search className="size-4" aria-hidden />}>
            {t("flights.checkStatus")}
          </Button>
        </div>
      </form>

      {message && (
        <div className="px-5 pb-5">
          <Notice tone="danger">{tm(message)}</Notice>
        </div>
      )}

      {result && (
        <div className="space-y-3 border-t border-line px-5 py-5">
          {result.notices.map((notice, index) => (
            <Note key={`${notice.code}-${index}`}>{tm(notice)}</Note>
          ))}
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
  const { t } = useI18n();
  const hasSchedule = flight.departure.iata !== "" || flight.arrival.iata !== "";
  return (
    <li className="rounded-xl border border-line bg-paper/50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Code className="text-lg font-semibold">{flight.flight_number || flight.callsign}</Code>
          {flight.airline && <span className="text-sm text-ink">{flight.airline}</span>}
          <StatusBadge status={flight.status} />
          {flight.flight_date && <span className="text-xs text-muted">{prettyDate(flight.flight_date)}</span>}
        </div>
        {flight.flight_number && (
          <Button size="sm" onClick={onSelect} icon={<Link2 className="size-4" aria-hidden />}>
            {t("flights.selectForBooking")}
          </Button>
        )}
      </div>

      {hasSchedule && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <EndpointBlock
            title={t("flights.departure")}
            icon={<PlaneTakeoff className="size-4 text-brand rtl:-scale-x-100" aria-hidden />}
            endpoint={flight.departure}
          />
          <EndpointBlock
            title={t("flights.arrival")}
            icon={<PlaneLanding className="size-4 text-brand rtl:-scale-x-100" aria-hidden />}
            endpoint={flight.arrival}
          />
        </div>
      )}

      {flight.live && (
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 border-t border-line pt-3 text-[13px]">
          <div>
            <dt className="text-xs text-muted">{t("flights.altitude")}</dt>
            <dd className="font-semibold">
              {flight.live.on_ground
                ? t("flights.status.onGround")
                : t("flights.metres", { value: number(flight.live.altitude_m) })}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted">{t("flights.groundSpeed")}</dt>
            <dd className="font-semibold">{t("flights.kmh", { value: number(flight.live.speed_kmh) })}</dd>
          </div>
        </dl>
      )}
    </li>
  );
}

function EndpointBlock({ title, icon, endpoint }: { title: string; icon: ReactNode; endpoint: FlightEndpoint }) {
  const { t } = useI18n();
  return (
    <div>
      <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
        {icon}
        {title}
      </p>
      <p className="mt-0.5 text-sm">
        <Code className="font-semibold">{endpoint.iata || "–"}</Code> <span className="text-ink">{endpoint.airport}</span>
      </p>
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 text-[13px]">
        <dt className="text-muted">{t("flights.scheduled")}</dt>
        <dd>
          <Code>{endpoint.scheduled ? clock(endpoint.scheduled) : "–"}</Code>
        </dd>
        {endpoint.estimated && (
          <>
            <dt className="text-muted">{t("flights.estimated")}</dt>
            <dd>
              <Code>{clock(endpoint.estimated)}</Code>
            </dd>
          </>
        )}
        {endpoint.actual && (
          <>
            <dt className="text-muted">{t("flights.actual")}</dt>
            <dd>
              <Code>{clock(endpoint.actual)}</Code>
            </dd>
          </>
        )}
        {(endpoint.terminal || endpoint.gate) && (
          <>
            <dt className="text-muted">{t("flights.terminalGate")}</dt>
            <dd>
              <Code>
                {endpoint.terminal || "–"} / {endpoint.gate || "–"}
              </Code>
            </dd>
          </>
        )}
        {endpoint.delay_min !== null && endpoint.delay_min > 0 && (
          <>
            <dt className="text-muted">{t("flights.delay")}</dt>
            <dd className="font-semibold text-danger">{t("flights.minutes", { value: number(endpoint.delay_min) })}</dd>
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
  const { selectedFlight, setSelectedFlight } = useApp();
  const { t, tm } = useI18n();
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [departureDate, setDepartureDate] = useState(todayISO());
  const [returnDate, setReturnDate] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<FlightSearchResult | null>(null);
  const [serverErrors, setServerErrors] = useState<Record<string, Msg>>({});
  const [message, setMessage] = useState<Msg | null>(null);

  // Rule 7 of the date validator, checked live.
  const dateErrors = useMemo(
    () =>
      fieldErrors(flightDatesSchema({ departureRequired: true }), {
        flight_departure_date: departureDate,
        flight_return_date: returnDate,
      }),
    [departureDate, returnDate],
  );

  const codeErrors: Record<string, Msg> = {};
  if (submitted) {
    if (!/^[A-Z]{3}$/.test(origin)) codeErrors.origin = msg("airport.invalid", "not an airport code", { value: origin });
    if (!/^[A-Z]{3}$/.test(destination)) {
      codeErrors.destination = msg("airport.invalid", "not an airport code", { value: destination });
    } else if (origin === destination) {
      codeErrors.destination = msg("airport.same", "origin and destination must be different airports");
    }
  }
  const errors = { ...serverErrors, ...codeErrors, ...dateErrors };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    setServerErrors({});
    setMessage(null);
    const codesValid = /^[A-Z]{3}$/.test(origin) && /^[A-Z]{3}$/.test(destination) && origin !== destination;
    if (!codesValid || Object.keys(dateErrors).length > 0) return;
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

  const codeInput = (value: string, onChange: (next: string) => void, placeholder: string) =>
    ({ id, describedBy, invalid }: { id: string; describedBy: string | undefined; invalid: boolean }) => (
      <input
        id={id}
        type="text"
        dir="ltr"
        value={value}
        placeholder={placeholder}
        maxLength={3}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value.toUpperCase())}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        className={`${inputClass} text-start font-mono ${invalid ? invalidClass : ""}`}
      />
    );

  return (
    <Card>
      <SectionHeader
        eyebrow={t("flights.searchEyebrow")}
        title={t("flights.searchTitle")}
        description={t("flights.searchDescription")}
      />

      <form onSubmit={submit} noValidate className="grid gap-4 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1fr_auto]">
        <Field label={t("field.flight_origin")} error={errors.origin}>
          {codeInput(origin, setOrigin, "ALG")}
        </Field>
        <Field label={t("field.flight_destination")} error={errors.destination}>
          {codeInput(destination, setDestination, "CDG")}
        </Field>
        <DateField
          label={t("field.flight_departure_date")}
          value={departureDate}
          onChange={setDepartureDate}
          error={errors.flight_departure_date}
          {...flightRanges(departureDate).departure}
        />
        <DateField
          label={t("flights.returnOptional")}
          value={returnDate}
          onChange={setReturnDate}
          error={errors.flight_return_date}
          clearable
          {...flightRanges(departureDate).return}
        />
        <div className="pt-[1.6rem]">
          <Button type="submit" variant="primary" loading={loading} icon={<Search className="size-4" aria-hidden />}>
            {t("common.search")}
          </Button>
        </div>
      </form>

      {message && (
        <div className="px-5 pb-5">
          <Notice tone="danger">
            {tm(message)}
            <span className="mt-1 block text-muted">{t("flights.typeByHand")}</span>
          </Notice>
        </div>
      )}

      {result && (
        <div className="space-y-4 border-t border-line px-5 py-5">
          {result.notices.map((notice, index) => (
            <Note key={`${notice.code}-${index}`}>{tm(notice)}</Note>
          ))}
          <OfferList
            title={t("flights.outbound")}
            offers={result.outbound}
            selected={selectedFlight.flight_number}
            onSelect={chooseOutbound}
          />
          {returnDate !== "" && (
            <OfferList
              title={t("flights.return")}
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
  const { t } = useI18n();
  return (
    <div>
      <h3 className="text-sm font-semibold text-ink">
        {title} <span className="font-normal text-muted">({number(offers.length)})</span>
      </h3>
      {offers.length === 0 ? (
        <p className="mt-1 text-[13px] text-muted">{t("flights.noOffers")}</p>
      ) : (
        <div className="mt-2 overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-start text-sm">
            <thead className={theadClass}>
              <tr>
                <th scope="col" className={thClass}>
                  {t("flights.col.flight")}
                </th>
                <th scope="col" className={thClass}>
                  {t("flights.col.airline")}
                </th>
                <th scope="col" className={thClass}>
                  {t("flights.col.route")}
                </th>
                <th scope="col" className={thClass}>
                  {t("flights.col.departs")}
                </th>
                <th scope="col" className={thClass}>
                  {t("flights.col.arrives")}
                </th>
                <th scope="col" className={thClass}>
                  {t("flights.col.status")}
                </th>
                <th scope="col" className={thEndClass}>
                  <span className="sr-only">{t("flights.select")}</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {offers.map((offer) => {
                const isSelected = offer.flight_number === selected;
                return (
                  <tr key={offer.flight_number} className={isSelected ? "bg-brand-soft/60" : ""}>
                    <td className={tdClass}>
                      <Code className="font-semibold">{offer.flight_number}</Code>
                    </td>
                    <td className={tdClass}>{offer.airline}</td>
                    <td className={tdClass}>{t("flights.route", { from: offer.origin, to: offer.destination })}</td>
                    <td className={tdClass}>
                      <Code>{offer.departure_time || "–"}</Code>
                    </td>
                    <td className={tdClass}>
                      <Code>{offer.arrival_time || "–"}</Code>
                    </td>
                    <td className={tdClass}>
                      <StatusBadge status={offer.status} />
                    </td>
                    <td className={`${tdClass} text-end`}>
                      <Button
                        size="sm"
                        variant={isSelected ? "primary" : "secondary"}
                        disabled={disabled}
                        onClick={() => onSelect(offer)}
                        title={disabled ? t("flights.selectOutboundFirst") : undefined}
                      >
                        {isSelected ? t("flights.selected") : t("flights.select")}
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
  const { t, tm } = useI18n();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [bookingId, setBookingId] = useState("");
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, Msg>>({});
  const [message, setMessage] = useState<Msg | null>(null);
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
    setMessage(null);
    setAttachedTo(null);
  }, [selectedFlight]);

  // Nothing to show until a flight is selected in one of the lists below.
  if (!selected) return null;

  const attach = async () => {
    if (bookingId === "") return;
    setSaving(true);
    setErrors({});
    setMessage(null);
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
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="text-sm">
          <p className="eyebrow">{t("flights.selectedFlight")}</p>
          <p className="flex flex-wrap items-center gap-x-2">
            <Code className="text-lg font-semibold">{selectedFlight.flight_number}</Code>
            {selectedFlight.flight_origin && (
              <span>
                {t("flights.route", { from: selectedFlight.flight_origin, to: selectedFlight.flight_destination })}
              </span>
            )}
            {selectedFlight.flight_departure_date && (
              <span className="text-muted">{prettyDate(selectedFlight.flight_departure_date)}</span>
            )}
            {selectedFlight.return_flight_number && (
              <span className="text-muted">
                ·{" "}
                {t("bookings.returns", {
                  flight: selectedFlight.return_flight_number,
                  date: selectedFlight.flight_return_date ? prettyDate(selectedFlight.flight_return_date) : "–",
                })}
              </span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <Field label={t("flights.attachTo")} className="w-64">
            {({ id }) => (
              <select
                id={id}
                value={bookingId}
                onChange={(event) => setBookingId(event.target.value)}
                className={inputClass}
              >
                <option value="">{bookings.length === 0 ? t("flights.noConfirmedBooking") : t("flights.chooseBooking")}</option>
                {bookings.map((booking) => (
                  <option key={booking.id} value={booking.id}>
                    {bookingRef(booking.id)} · {booking.hotel?.name} ({prettyDate(booking.check_in_date, true)})
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Button variant="primary" loading={saving} disabled={bookingId === ""} onClick={attach}>
            {t("flights.attach")}
          </Button>
          <Button
            variant="ghost"
            onClick={() => setSelectedFlight(EMPTY_FLIGHT)}
            icon={<X className="size-4" aria-hidden />}
          >
            {t("date.clear")}
          </Button>
        </div>
      </div>

      {(Object.keys(errors).length > 0 || message || attachedTo !== null) && (
        <div className="space-y-2 border-t border-line px-5 py-4">
          {Object.entries(errors).map(([field, text]) => (
            <Notice key={field} tone="danger">
              <span className="font-medium">{translateFieldName(field)}</span>
              {t("common.colon")}
              {tm(text)}
            </Notice>
          ))}
          {message && <Notice tone="danger">{tm(message)}</Notice>}
          {attachedTo !== null && (
            <Notice tone="ok">
              {t("flights.savedOnBooking", { ref: bookingRef(attachedTo) })}{" "}
              <button type="button" className="text-brand underline underline-offset-2" onClick={() => setTab("bookings")}>
                {t("booking.openMyBookings")}
              </button>
            </Notice>
          )}
        </div>
      )}
    </Card>
  );
}
