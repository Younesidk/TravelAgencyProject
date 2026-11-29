import { Plane } from "lucide-react";
import type { FlightFields } from "../types";
import { hasFlight, useApp } from "../state/AppContext";
import { flightRanges } from "../validation/dateSchemas";
import { Button, Field, inputClass, invalidClass } from "./ui";
import { DateField } from "./DatePicker";

interface FlightFieldsetProps {
  value: FlightFields;
  onChange: (value: FlightFields) => void;
  errors: Record<string, string>;
  /** The stay the flight belongs to: limits the selectable flight dates (rule 8). */
  checkIn?: string;
  checkOut?: string;
}

const TEXT_FIELDS: { key: keyof FlightFields; label: string; placeholder: string; maxLength: number }[] = [
  { key: "flight_number", label: "Outbound flight", placeholder: "AF1234", maxLength: 8 },
  { key: "flight_origin", label: "From (IATA)", placeholder: "ALG", maxLength: 3 },
  { key: "flight_destination", label: "To (IATA)", placeholder: "CDG", maxLength: 3 },
  { key: "return_flight_number", label: "Return flight", placeholder: "AF1235", maxLength: 8 },
];

/**
 * The optional flight of a booking. The flight chosen in the Flights tab can
 * be copied in with one click; every field stays editable.
 */
export function FlightFieldset({ value, onChange, errors, checkIn, checkOut }: FlightFieldsetProps) {
  const { selectedFlight } = useApp();
  const ranges = flightRanges(value.flight_departure_date, checkIn, checkOut);
  const set = (key: keyof FlightFields, next: string) => onChange({ ...value, [key]: next });

  return (
    <fieldset className="rounded-md border border-line p-3">
      <legend className="flex items-center gap-1.5 px-1 text-[13px] font-medium text-ink">
        <Plane className="size-3.5 text-brand" aria-hidden />
        Flight (optional)
      </legend>

      {hasFlight(selectedFlight) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-brand-soft px-3 py-2 text-[13px]">
          <span>
            Selected in the Flights tab: <span className="font-mono font-semibold">{selectedFlight.flight_number}</span>{" "}
            {selectedFlight.flight_origin} to {selectedFlight.flight_destination}, {selectedFlight.flight_departure_date}
          </span>
          <Button size="sm" onClick={() => onChange({ ...selectedFlight })}>
            Use this flight
          </Button>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {TEXT_FIELDS.slice(0, 3).map((field) => (
          <Field key={field.key} label={field.label} error={errors[field.key]}>
            {({ id, describedBy, invalid }) => (
              <input
                id={id}
                type="text"
                value={value[field.key]}
                placeholder={field.placeholder}
                maxLength={field.maxLength}
                autoComplete="off"
                onChange={(event) => set(field.key, event.target.value.toUpperCase())}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                className={`${inputClass} font-mono ${invalid ? invalidClass : ""}`}
              />
            )}
          </Field>
        ))}
        <DateField
          label="Departure date"
          value={value.flight_departure_date}
          onChange={(next) => set("flight_departure_date", next)}
          error={errors.flight_departure_date}
          hint={checkIn ? "On or before check-in." : undefined}
          clearable
          {...ranges.departure}
        />
        <Field label={TEXT_FIELDS[3].label} error={errors.return_flight_number}>
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              type="text"
              value={value.return_flight_number}
              placeholder={TEXT_FIELDS[3].placeholder}
              maxLength={TEXT_FIELDS[3].maxLength}
              autoComplete="off"
              onChange={(event) => set("return_flight_number", event.target.value.toUpperCase())}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              className={`${inputClass} font-mono ${invalid ? invalidClass : ""}`}
            />
          )}
        </Field>
        <DateField
          label="Return date"
          value={value.flight_return_date}
          onChange={(next) => set("flight_return_date", next)}
          error={errors.flight_return_date}
          hint={checkOut ? "On or after check-out." : undefined}
          clearable
          {...ranges.return}
        />
      </div>
    </fieldset>
  );
}
