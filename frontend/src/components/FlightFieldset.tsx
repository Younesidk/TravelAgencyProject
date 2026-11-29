import { Plane } from "lucide-react";
import type { FlightFields } from "../types";
import { hasFlight, useApp } from "../state/AppContext";
import { useI18n } from "../i18n";
import type { Key, Msg } from "../i18n";
import { prettyDate } from "../lib/format";
import { flightRanges } from "../validation/dateSchemas";
import { Button, Field, inputClass, invalidClass } from "./ui";
import { DateField } from "./DatePicker";

interface FlightFieldsetProps {
  value: FlightFields;
  onChange: (value: FlightFields) => void;
  errors: Record<string, Msg>;
  /** The stay the flight belongs to: limits the selectable flight dates (rule 8). */
  checkIn?: string;
  checkOut?: string;
}

type CodeField = "flight_number" | "flight_origin" | "flight_destination" | "return_flight_number";

const CODE_FIELDS: Record<CodeField, { label: Key; placeholder: string; maxLength: number }> = {
  flight_number: { label: "field.flight_number", placeholder: "AF1234", maxLength: 8 },
  flight_origin: { label: "field.flight_origin", placeholder: "ALG", maxLength: 3 },
  flight_destination: { label: "field.flight_destination", placeholder: "CDG", maxLength: 3 },
  return_flight_number: { label: "field.return_flight_number", placeholder: "AF1235", maxLength: 8 },
};

/**
 * The optional flight of a booking. The flight chosen on the Flights page can
 * be copied in with one click; every field stays editable.
 */
export function FlightFieldset({ value, onChange, errors, checkIn, checkOut }: FlightFieldsetProps) {
  const { selectedFlight } = useApp();
  const { t } = useI18n();
  const ranges = flightRanges(value.flight_departure_date, checkIn, checkOut);
  const set = (key: keyof FlightFields, next: string) => onChange({ ...value, [key]: next });

  // Flight numbers and airport codes are Latin codes: typed left-to-right in every language.
  const codeInput = (key: CodeField) => {
    const spec = CODE_FIELDS[key];
    return (
      <Field key={key} label={t(spec.label)} error={errors[key]}>
        {({ id, describedBy, invalid }) => (
          <input
            id={id}
            type="text"
            dir="ltr"
            value={value[key]}
            placeholder={spec.placeholder}
            maxLength={spec.maxLength}
            autoComplete="off"
            onChange={(event) => set(key, event.target.value.toUpperCase())}
            aria-invalid={invalid}
            aria-describedby={describedBy}
            className={`${inputClass} text-start font-mono ${invalid ? invalidClass : ""}`}
          />
        )}
      </Field>
    );
  };

  return (
    <fieldset className="rounded-xl border border-line p-4">
      <legend className="flex items-center gap-1.5 px-1.5 text-[13px] font-semibold text-ink">
        <Plane className="size-3.5 text-brand rtl:-scale-x-100" aria-hidden />
        {t("flightFields.legend")}
      </legend>

      {hasFlight(selectedFlight) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-brand-soft px-3 py-2 text-[13px]">
          <span>
            {t("flightFields.selected", {
              flight: selectedFlight.flight_number,
              from: selectedFlight.flight_origin,
              to: selectedFlight.flight_destination,
              date: selectedFlight.flight_departure_date ? prettyDate(selectedFlight.flight_departure_date) : "–",
            })}
          </span>
          <Button size="sm" onClick={() => onChange({ ...selectedFlight })}>
            {t("flightFields.useThis")}
          </Button>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {codeInput("flight_number")}
        {codeInput("flight_origin")}
        {codeInput("flight_destination")}
        <DateField
          label={t("field.flight_departure_date")}
          value={value.flight_departure_date}
          onChange={(next) => set("flight_departure_date", next)}
          error={errors.flight_departure_date}
          hint={checkIn ? t("flightFields.departureHint") : undefined}
          clearable
          {...ranges.departure}
        />
        {codeInput("return_flight_number")}
        <DateField
          label={t("field.flight_return_date")}
          value={value.flight_return_date}
          onChange={(next) => set("flight_return_date", next)}
          error={errors.flight_return_date}
          hint={checkOut ? t("flightFields.returnHint") : undefined}
          clearable
          {...ranges.return}
        />
      </div>
    </fieldset>
  );
}
