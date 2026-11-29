import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { CircleCheck } from "lucide-react";
import type { Booking, FlightFields, HotelView } from "../../types";
import { api, errorFields, errorMessage } from "../../services/api";
import {
  activityScheduleSchema,
  checkInRange,
  checkOutRange,
  fieldErrors,
  flightDatesSchema,
  nightsBetween,
  staySchema,
} from "../../validation/dateSchemas";
import { EMPTY_FLIGHT, useApp } from "../../state/AppContext";
import { msg, useI18n } from "../../i18n";
import type { Msg } from "../../i18n";
import { money, prettyDate } from "../../lib/format";
import { FlightFieldset } from "../FlightFieldset";
import { Button, ErrorList, Field, inputClass, invalidClass, Modal, Notice, Stars } from "../ui";
import { DateField } from "../DatePicker";
import { DzdPrice } from "../DzdPrice";
import type { PlanItem } from "./plan";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface BookHotelModalProps {
  hotel: HotelView;
  checkIn: string;
  checkOut: string;
  plan: PlanItem[];
  onClose: () => void;
}

export function BookHotelModal({ hotel, checkIn: initialCheckIn, checkOut: initialCheckOut, plan, onClose }: BookHotelModalProps) {
  const { clientValidation, bumpDataVersion, setTab } = useApp();
  const { t, tp, tm } = useI18n();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [guests, setGuests] = useState("2");
  const [checkIn, setCheckIn] = useState(initialCheckIn);
  const [checkOut, setCheckOut] = useState(initialCheckOut);
  const [flight, setFlight] = useState<FlightFields>(EMPTY_FLIGHT);

  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, Msg>>({});
  const [serverMessage, setServerMessage] = useState<Msg | null>(null);
  const [booked, setBooked] = useState<Booking | null>(null);

  // Date rules run live, on every change (same rules and codes as the Go validator).
  const liveErrors = useMemo(() => {
    if (!clientValidation) return {};
    const errors: Record<string, Msg> = {
      ...fieldErrors(staySchema(), { check_in_date: checkIn, check_out_date: checkOut }),
      ...fieldErrors(flightDatesSchema({ checkIn, checkOut }), flight),
    };
    plan.forEach((item, index) => {
      const itemErrors = fieldErrors(activityScheduleSchema(checkIn, checkOut), item);
      for (const [field, message] of Object.entries(itemErrors)) {
        errors[`activities[${index}].${field}`] = message;
      }
    });
    return errors;
  }, [clientValidation, checkIn, checkOut, flight, plan]);

  // Non-date fields are only flagged after a first attempt to submit.
  const formErrors = useMemo(() => {
    if (!clientValidation || !submitted) return {};
    const errors: Record<string, Msg> = {};
    if (name.trim() === "") errors.customer_name = msg("customer.name_required", "customer name is required");
    if (!EMAIL_PATTERN.test(email.trim())) {
      errors.customer_email = msg("customer.email_invalid", "a valid customer e-mail is required");
    }
    const count = Number(guests);
    if (!Number.isInteger(count) || count < 1 || count > 20) {
      errors.guests = msg("guests.range", "guests must be between 1 and 20", { max: 20 });
    }
    return errors;
  }, [clientValidation, submitted, name, email, guests]);

  const errors = { ...serverErrors, ...formErrors, ...liveErrors };

  const nights = nightsBetween(checkIn, checkOut);
  const guestCount = Number(guests) || 0;
  const rooms = Math.max(1, Math.ceil(guestCount / 2));
  const estimate = nights !== null && nights > 0 ? hotel.price_per_night * nights * rooms : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    setServerErrors({});
    setServerMessage(null);

    if (clientValidation) {
      const blocking =
        Object.keys(liveErrors).length > 0 ||
        name.trim() === "" ||
        !EMAIL_PATTERN.test(email.trim()) ||
        !Number.isInteger(guestCount) ||
        guestCount < 1 ||
        guestCount > 20;
      if (blocking) return;
    }

    setSaving(true);
    try {
      const booking = await api.bookings.create({
        customer_name: name,
        customer_email: email,
        hotel_id: hotel.id,
        check_in_date: checkIn,
        check_out_date: checkOut,
        guests: guestCount,
        ...flight,
        activities: plan.map((item) => ({
          activity_id: item.activity.id,
          scheduled_date: item.scheduled_date,
          scheduled_time: item.scheduled_time,
          notes: "",
        })),
      });
      setBooked(booking);
      bumpDataVersion();
    } catch (caught) {
      const fields = errorFields(caught);
      setServerErrors(fields);
      if (Object.keys(fields).length === 0) setServerMessage(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  };

  if (booked) {
    return (
      <Modal
        title={t("booking.confirmedTitle")}
        onClose={onClose}
        footer={
          <>
            <Button onClick={onClose}>{t("booking.keepExploring")}</Button>
            <Button
              variant="primary"
              onClick={() => {
                setTab("bookings");
                onClose();
              }}
            >
              {t("booking.openMyBookings")}
            </Button>
          </>
        }
      >
        <div className="flex items-start gap-3">
          <CircleCheck className="mt-0.5 size-6 shrink-0 text-ok" aria-hidden />
          <div className="text-sm">
            <p className="font-medium text-ink">{t("booking.savedInSqlite", { id: booked.id })}</p>
            <p className="mt-1 text-muted">
              {t("booking.confirmedSummary", {
                hotel: hotel.name,
                from: prettyDate(booked.check_in_date),
                to: prettyDate(booked.check_out_date),
                guests: tp("unit.guest", booked.guests),
                activities: tp("unit.scheduledActivity", booked.activities.length),
              })}
            </p>
            <p className="mt-2 font-mono text-lg font-semibold text-accent">{money(booked.total_price)}</p>
            <DzdPrice eur={booked.total_price} />
          </div>
        </div>
      </Modal>
    );
  }

  // Errors that have no input of their own are listed at the bottom.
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
      title={t("booking.title", { hotel: hotel.name })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" form="book-hotel-form" variant="primary" loading={saving}>
            {t("booking.confirm")}
          </Button>
        </>
      }
    >
      <form id="book-hotel-form" onSubmit={submit} noValidate className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-paper px-3 py-2 text-sm">
          <span className="flex items-center gap-2">
            <Stars count={hotel.stars} />
            <span className="text-muted">{hotel.address || hotel.destination?.name}</span>
          </span>
          <span>
            <span className="font-mono font-semibold text-accent">{money(hotel.price_per_night)}</span>{" "}
            <span className="text-muted">{t("booking.ratePerRoom")}</span>
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("field.customer_name")} error={errors.customer_name}>
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="name"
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
                autoComplete="email"
                aria-invalid={invalid}
                aria-describedby={describedBy}
                className={`${inputClass} text-start ${invalid ? invalidClass : ""}`}
              />
            )}
          </Field>
        </div>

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
          <Field label={t("field.guests")} error={errors.guests} hint={t("booking.guestsHint")}>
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

        <FlightFieldset value={flight} onChange={setFlight} errors={errors} checkIn={checkIn} checkOut={checkOut} />

        <div>
          <p className="text-[13px] font-medium text-ink">{t("booking.planActivities", { count: plan.length })}</p>
          {plan.length === 0 ? (
            <p className="mt-1 text-[13px] text-muted">{t("booking.noPlanActivities")}</p>
          ) : (
            <ul className="mt-1 divide-y divide-line rounded-md border border-line">
              {plan.map((item, index) => {
                const problem =
                  errors[`activities[${index}].scheduled_date`] ??
                  errors[`activities[${index}].scheduled_time`] ??
                  errors[`activities[${index}].activity_id`];
                return (
                  <li key={item.key} className="px-3 py-2 text-sm">
                    <span className="font-medium">{item.activity.name}</span>{" "}
                    <span className="text-muted">
                      {prettyDate(item.scheduled_date)}
                      {item.scheduled_time && (
                        <span className="font-mono" dir="ltr">
                          {" "}
                          {item.scheduled_time}
                        </span>
                      )}
                    </span>
                    {problem && <p className="text-[13px] text-danger">{tm(problem)}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <ErrorList
          errors={Object.fromEntries(Object.entries(errors).filter(([field]) => !field.startsWith("activities[")))}
          exclude={inlineFields}
        />
        {serverMessage && <Notice tone="danger">{tm(serverMessage)}</Notice>}

        <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-3 text-sm">
          <span className="text-muted">
            {estimate === null
              ? t("booking.enterDates")
              : t("booking.totalFormula", {
                  nights: tp("unit.night", nights ?? 0),
                  rooms: tp("unit.room", rooms),
                  rate: money(hotel.price_per_night),
                })}
          </span>
          {estimate !== null && (
            <span className="text-end">
              <span className="font-mono text-xl font-semibold text-accent">{money(estimate)}</span>
              <DzdPrice eur={estimate} />
            </span>
          )}
        </div>
      </form>
    </Modal>
  );
}
