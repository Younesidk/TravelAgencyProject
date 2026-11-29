import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Ban, CalendarPlus, Luggage, Pencil, Plane, RefreshCw, Trash2 } from "lucide-react";
import type { Activity, Booking, FlightFields } from "../types";
import { api, errorFields, errorMessage } from "../services/api";
import {
  activityRange,
  activityScheduleSchema,
  checkInRange,
  checkOutRange,
  fieldErrors,
  flightDatesSchema,
  nightsBetween,
  staySchema,
} from "../validation/dateSchemas";
import { useApp } from "../state/AppContext";
import { msg, useI18n } from "../i18n";
import type { Msg } from "../i18n";
import { money, number, prettyDate } from "../lib/format";
import { FlightFieldset } from "../components/FlightFieldset";
import { categoryKey, TimeField } from "../components/explorer/ActivityList";
import {
  Badge,
  Button,
  Card,
  ConfirmButton,
  EmptyState,
  ErrorList,
  Field,
  inputClass,
  invalidClass,
  Modal,
  Notice,
  SectionHeader,
  Spinner,
} from "../components/ui";
import { DateField } from "../components/DatePicker";
import { DzdPrice } from "../components/DzdPrice";

export default function MyBookings({ active }: { active: boolean }) {
  const { dataVersion, bumpDataVersion } = useApp();
  const { t, tm } = useI18n();
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Booking | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setBookings(await api.bookings.list());
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  // Reload when the tab is opened and whenever another tab changed the data.
  useEffect(() => {
    if (active) void load();
  }, [active, dataVersion, load]);

  const replace = (updated: Booking) =>
    setBookings((items) => items.map((item) => (item.id === updated.id ? updated : item)));

  return (
    <div className="space-y-5">
      <Card>
        <SectionHeader
          title={t("bookings.title")}
          icon={<Luggage className="size-5 text-brand" aria-hidden />}
          description={t("bookings.description")}
          actions={
            <Button size="sm" onClick={load} loading={loading} icon={<RefreshCw className="size-4" aria-hidden />}>
              {t("common.reload")}
            </Button>
          }
        />
        {error && (
          <div className="p-4">
            <Notice tone="danger">{tm(error)}</Notice>
          </div>
        )}
        {loading && bookings.length === 0 && (
          <div className="p-4">
            <Spinner label={t("bookings.loading")} />
          </div>
        )}
        {!loading && !error && bookings.length === 0 && (
          <div className="p-4">
            <EmptyState title={t("bookings.emptyTitle")}>{t("bookings.emptyText")}</EmptyState>
          </div>
        )}
      </Card>

      {bookings.map((booking) => (
        <BookingCard
          key={booking.id}
          booking={booking}
          onEdit={() => setEditing(booking)}
          onChanged={replace}
          onDeleted={() => {
            setBookings((items) => items.filter((item) => item.id !== booking.id));
            bumpDataVersion();
          }}
        />
      ))}

      {editing && (
        <EditBookingModal
          booking={editing}
          onClose={() => setEditing(null)}
          onSaved={(updated) => {
            replace(updated);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// One booking
// ---------------------------------------------------------------------------

interface BookingCardProps {
  booking: Booking;
  onEdit: () => void;
  onChanged: (booking: Booking) => void;
  onDeleted: () => void;
}

function BookingCard({ booking, onEdit, onChanged, onDeleted }: BookingCardProps) {
  const { t, tp, tm } = useI18n();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<Msg | null>(null);
  const [adding, setAdding] = useState(false);

  const cancelled = booking.status === "cancelled";
  const nights = nightsBetween(booking.check_in_date, booking.check_out_date) ?? 0;

  const run = async (name: string, action: () => Promise<void>) => {
    setBusy(name);
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy("");
    }
  };

  return (
    <Card className={cancelled ? "opacity-80" : ""}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold">
            <span className="font-mono text-muted">#{booking.id}</span>
            {booking.hotel?.name ?? t("bookings.hotelNumber", { id: booking.hotel_id })}
            <Badge tone={cancelled ? "danger" : "ok"}>
              {cancelled ? t("bookings.status.cancelled") : t("bookings.status.confirmed")}
            </Badge>
          </h3>
          <p className="text-[13px] text-muted">
            {booking.destination
              ? `${booking.destination.name}${t("common.separator")}${booking.destination.country} · `
              : ""}
            {booking.customer_name} (<span dir="ltr">{booking.customer_email}</span>)
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={cancelled} onClick={onEdit} icon={<Pencil className="size-4" aria-hidden />}>
            {t("common.edit")}
          </Button>
          <Button
            size="sm"
            disabled={cancelled}
            onClick={() => setAdding((open) => !open)}
            aria-expanded={adding}
            icon={<CalendarPlus className="size-4" aria-hidden />}
          >
            {t("bookings.addActivity")}
          </Button>
          {!cancelled && (
            <ConfirmButton
              label={t("bookings.cancel")}
              confirmLabel={t("bookings.cancelConfirm")}
              loading={busy === "cancel"}
              icon={<Ban className="size-4" aria-hidden />}
              onConfirm={() => run("cancel", async () => onChanged(await api.bookings.cancel(booking.id)))}
            />
          )}
          <ConfirmButton
            label={t("common.delete")}
            confirmLabel={t("common.deleteConfirm")}
            loading={busy === "delete"}
            icon={<Trash2 className="size-4" aria-hidden />}
            onConfirm={() =>
              run("delete", async () => {
                await api.bookings.remove(booking.id);
                onDeleted();
              })
            }
          />
        </div>
      </div>

      <dl className="grid gap-x-6 gap-y-2 px-4 py-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-xs text-muted">{t("field.check_in_date")}</dt>
          <dd>{prettyDate(booking.check_in_date)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t("field.check_out_date")}</dt>
          <dd>
            {prettyDate(booking.check_out_date)} <span className="text-muted">({tp("unit.night", nights)})</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t("field.guests")}</dt>
          <dd>{number(booking.guests)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">{t("bookings.total")}</dt>
          <dd className="font-mono font-semibold text-accent">
            {money(booking.total_price)}
            <DzdPrice eur={booking.total_price} className="font-sans font-normal" />
          </dd>
        </div>
        {booking.flight_number && (
          <div className="sm:col-span-2 lg:col-span-4">
            <dt className="text-xs text-muted">{t("bookings.flight")}</dt>
            <dd className="flex flex-wrap items-center gap-x-2">
              <Plane className="size-3.5 text-brand rtl:-scale-x-100" aria-hidden />
              <span className="font-mono font-semibold" dir="ltr">
                {booking.flight_number}
              </span>
              <span>{t("flights.route", { from: booking.flight_origin, to: booking.flight_destination })}</span>
              {booking.flight_departure_date && (
                <span className="text-muted">
                  {t("bookings.departs", { date: prettyDate(booking.flight_departure_date) })}
                </span>
              )}
              {booking.flight_return_date && (
                <span className="text-muted">
                  ·{" "}
                  {t("bookings.returns", {
                    flight: booking.return_flight_number,
                    date: prettyDate(booking.flight_return_date),
                  })}
                </span>
              )}
            </dd>
          </div>
        )}
      </dl>

      {error && (
        <div className="px-4 pb-3">
          <Notice tone="danger">{tm(error)}</Notice>
        </div>
      )}

      <div className="border-t border-line px-4 py-3">
        <p className="text-[13px] font-medium text-ink">
          {t("bookings.scheduled", { count: number(booking.activities.length) })}
        </p>
        {booking.activities.length === 0 ? (
          <p className="mt-1 text-[13px] text-muted">{t("bookings.noneScheduled")}</p>
        ) : (
          <ul className="mt-1 divide-y divide-line">
            {booking.activities.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm">
                <span>
                  <span className="text-muted">
                    {prettyDate(item.scheduled_date)}
                    {item.scheduled_time && (
                      <span className="font-mono" dir="ltr">
                        {" "}
                        {item.scheduled_time}
                      </span>
                    )}
                  </span>{" "}
                  <span className="font-medium">
                    {item.activity?.name ?? t("bookings.activityNumber", { id: item.activity_id })}
                  </span>
                  {item.notes && <span className="text-muted"> · {item.notes}</span>}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={cancelled}
                  loading={busy === `remove-${item.id}`}
                  onClick={() =>
                    run(`remove-${item.id}`, async () =>
                      onChanged(await api.bookings.removeActivity(booking.id, item.id)),
                    )
                  }
                  icon={<Trash2 className="size-4" aria-hidden />}
                >
                  {t("common.remove")}
                </Button>
              </li>
            ))}
          </ul>
        )}

        {adding && !cancelled && (
          <AddActivityForm
            booking={booking}
            onCancel={() => setAdding(false)}
            onAdded={(updated) => {
              onChanged(updated);
              setAdding(false);
            }}
          />
        )}
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Add an activity to an existing booking
// ---------------------------------------------------------------------------

interface AddActivityFormProps {
  booking: Booking;
  onCancel: () => void;
  onAdded: (booking: Booking) => void;
}

function AddActivityForm({ booking, onCancel, onAdded }: AddActivityFormProps) {
  const { clientValidation } = useApp();
  const { t, tm } = useI18n();
  const [options, setOptions] = useState<Activity[] | null>(null);
  const [activityId, setActivityId] = useState("");
  const [date, setDate] = useState(booking.check_in_date);
  const [time, setTime] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, Msg>>({});
  const [message, setMessage] = useState<Msg | null>(null);

  // The choices are the activities stored in SQLite for this destination.
  useEffect(() => {
    let ignore = false;
    api
      .activities(booking.destination_id)
      .then((items) => {
        if (!ignore) setOptions(items);
      })
      .catch((caught) => {
        if (!ignore) {
          setOptions([]);
          setMessage(errorMessage(caught));
        }
      });
    return () => {
      ignore = true;
    };
  }, [booking.destination_id]);

  const liveErrors = useMemo(
    () =>
      clientValidation
        ? fieldErrors(activityScheduleSchema(booking.check_in_date, booking.check_out_date), {
            scheduled_date: date,
            scheduled_time: time,
          })
        : {},
    [clientValidation, booking.check_in_date, booking.check_out_date, date, time],
  );
  const errors = { ...serverErrors, ...liveErrors };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setServerErrors({});
    setMessage(null);
    if (activityId === "") {
      setServerErrors({ activity_id: msg("activity.required", "choose an activity") });
      return;
    }
    if (clientValidation && Object.keys(liveErrors).length > 0) return;

    setSaving(true);
    try {
      onAdded(
        await api.bookings.addActivity(booking.id, {
          activity_id: Number(activityId),
          scheduled_date: date,
          scheduled_time: time,
          notes,
        }),
      );
    } catch (caught) {
      const fields = errorFields(caught);
      setServerErrors(fields);
      if (Object.keys(fields).length === 0) setMessage(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  };

  if (options === null) {
    return (
      <div className="mt-3">
        <Spinner label={t("bookings.loadingActivities")} />
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="mt-3 space-y-3 rounded-md border border-line bg-paper/70 p-3">
      {options.length === 0 ? (
        <Notice tone="warn">{t("bookings.noStoredActivities")}</Notice>
      ) : (
        <>
          <div className="grid gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
            <Field label={t("field.activity_id")} error={errors.activity_id}>
              {({ id, describedBy, invalid }) => (
                <select
                  id={id}
                  value={activityId}
                  onChange={(event) => setActivityId(event.target.value)}
                  aria-invalid={invalid}
                  aria-describedby={describedBy}
                  className={`${inputClass} ${invalid ? invalidClass : ""}`}
                >
                  <option value="">{t("bookings.chooseActivity")}</option>
                  {options.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name} ({t(categoryKey(option.category))})
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <DateField
              label={t("field.scheduled_date")}
              value={date}
              onChange={setDate}
              error={errors.scheduled_date}
              hint={t("activities.dayHint", {
                from: prettyDate(booking.check_in_date, true),
                to: prettyDate(booking.check_out_date, true),
              })}
              {...activityRange(booking.check_in_date, booking.check_out_date)}
              highlight={{ from: booking.check_in_date, to: booking.check_out_date }}
            />
            <TimeField value={time} onChange={setTime} error={errors.scheduled_time} />
          </div>
          <Field label={t("field.notes")}>
            {({ id }) => (
              <input
                id={id}
                type="text"
                value={notes}
                maxLength={500}
                onChange={(event) => setNotes(event.target.value)}
                className={inputClass}
              />
            )}
          </Field>
        </>
      )}
      {message && <Notice tone="danger">{tm(message)}</Notice>}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>
          {t("common.close")}
        </Button>
        {options.length > 0 && (
          <Button type="submit" variant="primary" loading={saving}>
            {t("bookings.scheduleActivity")}
          </Button>
        )}
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Edit a booking
// ---------------------------------------------------------------------------

interface EditBookingModalProps {
  booking: Booking;
  onClose: () => void;
  onSaved: (booking: Booking) => void;
}

function EditBookingModal({ booking, onClose, onSaved }: EditBookingModalProps) {
  const { clientValidation } = useApp();
  const { t, tp, tm } = useI18n();
  const [name, setName] = useState(booking.customer_name);
  const [email, setEmail] = useState(booking.customer_email);
  const [guests, setGuests] = useState(String(booking.guests));
  const [checkIn, setCheckIn] = useState(booking.check_in_date);
  const [checkOut, setCheckOut] = useState(booking.check_out_date);
  const [flight, setFlight] = useState<FlightFields>({
    flight_number: booking.flight_number,
    return_flight_number: booking.return_flight_number,
    flight_origin: booking.flight_origin,
    flight_destination: booking.flight_destination,
    flight_departure_date: booking.flight_departure_date,
    flight_return_date: booking.flight_return_date,
  });
  const [saving, setSaving] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, Msg>>({});
  const [message, setMessage] = useState<Msg | null>(null);

  // Same rules as the backend's Update: the stay, the flight, and every
  // attached activity against the NEW date range.
  const liveErrors = useMemo(() => {
    if (!clientValidation) return {};
    const errors: Record<string, Msg> = {
      ...fieldErrors(staySchema(), { check_in_date: checkIn, check_out_date: checkOut }),
      ...fieldErrors(flightDatesSchema({ checkIn, checkOut }), flight),
    };
    if (!errors.check_in_date && !errors.check_out_date) {
      const outside = booking.activities.filter(
        (item) =>
          fieldErrors(activityScheduleSchema(checkIn, checkOut), {
            scheduled_date: item.scheduled_date,
            scheduled_time: "",
          }).scheduled_date,
      );
      if (outside.length > 0) {
        const list = outside
          .map((item) => `${item.activity?.name ?? `#${item.activity_id}`} (${prettyDate(item.scheduled_date)})`)
          .join("; ");
        errors.activities = msg(
          "activities.outside_new_dates",
          `the new dates ${checkIn} to ${checkOut} leave ${outside.length} scheduled activity(ies) outside the stay: ${list}. Move or remove them first.`,
          { from: prettyDate(checkIn), to: prettyDate(checkOut), count: outside.length, list },
        );
      }
    }
    return errors;
  }, [clientValidation, checkIn, checkOut, flight, booking.activities]);

  const errors = { ...serverErrors, ...liveErrors };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setServerErrors({});
    setMessage(null);
    if (clientValidation && Object.keys(liveErrors).length > 0) return;

    setSaving(true);
    try {
      onSaved(
        await api.bookings.update(booking.id, {
          customer_name: name,
          customer_email: email,
          guests: Number(guests) || 0,
          check_in_date: checkIn,
          check_out_date: checkOut,
          ...flight,
        }),
      );
    } catch (caught) {
      const fields = errorFields(caught);
      setServerErrors(fields);
      if (Object.keys(fields).length === 0) setMessage(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  };

  const inlineFields = [
    "customer_name",
    "customer_email",
    "guests",
    "check_in_date",
    "check_out_date",
    "flight_number",
    "return_flight_number",
    "flight_origin",
    "flight_destination",
    "flight_departure_date",
    "flight_return_date",
  ];

  return (
    <Modal
      wide
      title={t("bookings.editTitle", { id: booking.id })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("common.close")}</Button>
          <Button type="submit" form="edit-booking-form" variant="primary" loading={saving}>
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form id="edit-booking-form" onSubmit={submit} noValidate className="space-y-4">
        <p className="text-sm text-muted">
          {t("bookings.editIntro", {
            hotel: booking.hotel?.name ?? "",
            activities: tp("unit.scheduledActivity", booking.activities.length),
          })}
        </p>

        <div className="grid gap-3 sm:grid-cols-3">
          <DateField
            label={t("field.check_in_date")}
            value={checkIn}
            onChange={setCheckIn}
            error={errors.check_in_date}
            {...checkInRange()}
          />
          <DateField
            label={t("field.check_out_date")}
            value={checkOut}
            onChange={setCheckOut}
            error={errors.check_out_date}
            {...checkOutRange(checkIn)}
            highlight={{ from: checkIn, to: checkOut }}
          />
          <Field label={t("field.guests")} error={errors.guests}>
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="number"
                min={1}
                max={20}
                value={guests}
                onChange={(event) => setGuests(event.target.value)}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                className={`${inputClass} ${invalid ? invalidClass : ""}`}
              />
            )}
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("field.customer_name")} error={errors.customer_name}>
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                className={`${inputClass} ${invalid ? invalidClass : ""}`}
              />
            )}
          </Field>
          <Field label={t("field.customer_email")} error={errors.customer_email}>
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="email"
                dir="ltr"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                className={`${inputClass} text-start ${invalid ? invalidClass : ""}`}
              />
            )}
          </Field>
        </div>

        <FlightFieldset value={flight} onChange={setFlight} errors={errors} checkIn={checkIn} checkOut={checkOut} />

        <ErrorList errors={errors} exclude={inlineFields} />
        {message && <Notice tone="danger">{tm(message)}</Notice>}
      </form>
    </Modal>
  );
}
