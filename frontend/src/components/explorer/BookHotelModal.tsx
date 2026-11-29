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
import { money, plural, prettyDate } from "../../lib/format";
import { FlightFieldset } from "../FlightFieldset";
import { Button, ErrorList, Field, inputClass, invalidClass, Modal, Notice, Stars } from "../ui";
import { DateField } from "../DatePicker";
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

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [guests, setGuests] = useState("2");
  const [checkIn, setCheckIn] = useState(initialCheckIn);
  const [checkOut, setCheckOut] = useState(initialCheckOut);
  const [flight, setFlight] = useState<FlightFields>(EMPTY_FLIGHT);

  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [serverMessage, setServerMessage] = useState("");
  const [booked, setBooked] = useState<Booking | null>(null);

  // Date rules run live, as the user types (same rules as the Go validator).
  const liveErrors = useMemo(() => {
    if (!clientValidation) return {};
    const errors: Record<string, string> = {
      ...fieldErrors(staySchema(), { check_in_date: checkIn, check_out_date: checkOut }),
      ...fieldErrors(flightDatesSchema({ checkIn, checkOut }), flight),
    };
    plan.forEach((item, index) => {
      const itemErrors = fieldErrors(activityScheduleSchema(checkIn, checkOut), item);
      for (const [field, message] of Object.entries(itemErrors)) {
        errors[`activities[${index}].${field}`] = `${item.activity.name}: ${message}`;
      }
    });
    return errors;
  }, [clientValidation, checkIn, checkOut, flight, plan]);

  // Non-date fields are only flagged after a first attempt to submit.
  const formErrors = useMemo(() => {
    if (!clientValidation || !submitted) return {};
    const errors: Record<string, string> = {};
    if (name.trim() === "") errors.customer_name = "customer name is required";
    if (!EMAIL_PATTERN.test(email.trim())) errors.customer_email = "a valid customer e-mail is required";
    const count = Number(guests);
    if (!Number.isInteger(count) || count < 1 || count > 20) errors.guests = "guests must be between 1 and 20";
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
    setServerMessage("");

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
        title="Booking confirmed"
        onClose={onClose}
        footer={
          <>
            <Button onClick={onClose}>Keep exploring</Button>
            <Button
              variant="primary"
              onClick={() => {
                setTab("bookings");
                onClose();
              }}
            >
              Open My Bookings
            </Button>
          </>
        }
      >
        <div className="flex items-start gap-3">
          <CircleCheck className="mt-0.5 size-6 shrink-0 text-ok" aria-hidden />
          <div className="text-sm">
            <p className="font-medium text-ink">
              Booking <span className="font-mono">#{booked.id}</span> is saved in SQLite.
            </p>
            <p className="mt-1 text-muted">
              {hotel.name}, {prettyDate(booked.check_in_date)} to {prettyDate(booked.check_out_date)},{" "}
              {plural(booked.guests, "guest")}, {plural(booked.activities.length, "activity", "activities")} scheduled.
            </p>
            <p className="mt-2 font-mono text-lg font-semibold text-accent">{money(booked.total_price)}</p>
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
      title={`Book ${hotel.name}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" form="book-hotel-form" variant="primary" loading={saving}>
            Confirm booking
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
            <span className="font-mono font-semibold text-accent">{money(hotel.price_per_night)}</span>
            <span className="text-muted"> agency rate per night, per room</span>
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Customer name" error={errors.customer_name}>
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
          <Field label="Customer e-mail" error={errors.customer_email}>
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
                aria-invalid={invalid}
                aria-describedby={describedBy}
                className={`${inputClass} ${invalid ? invalidClass : ""}`}
              />
            )}
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <DateField
            label="Check-in"
            value={checkIn}
            onChange={setCheckIn}
            error={errors.check_in_date}
            {...checkInRange()}
          />
          <DateField
            label="Check-out"
            value={checkOut}
            onChange={setCheckOut}
            error={errors.check_out_date}
            {...checkOutRange(checkIn)}
            highlight={{ from: checkIn, to: checkOut }}
          />
          <Field label="Guests" error={errors.guests} hint="One double room per two guests.">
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
          <p className="text-[13px] font-medium text-ink">
            Activities from your trip plan ({plan.length})
          </p>
          {plan.length === 0 ? (
            <p className="mt-1 text-[13px] text-muted">
              None. You can add activities to a booking later, from My Bookings.
            </p>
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
                    <span className="font-mono text-muted">
                      {item.scheduled_date}
                      {item.scheduled_time && ` ${item.scheduled_time}`}
                    </span>
                    {problem && <p className="text-[13px] text-danger">{problem}</p>}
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
        {serverMessage && <Notice tone="danger">{serverMessage}</Notice>}

        <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-line pt-3 text-sm">
          <span className="text-muted">
            {estimate === null
              ? "Enter valid dates to see the total."
              : `${plural(nights ?? 0, "night")} x ${plural(rooms, "room")} x ${money(hotel.price_per_night)}`}
          </span>
          {estimate !== null && <span className="font-mono text-xl font-semibold text-accent">{money(estimate)}</span>}
        </div>
      </form>
    </Modal>
  );
}
