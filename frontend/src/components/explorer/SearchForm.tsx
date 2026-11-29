import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Search } from "lucide-react";
import type { ActivityCategory, SearchParams } from "../../types";
import {
  addDays,
  checkInRange,
  checkOutRange,
  fieldErrors,
  nightsBetween,
  staySchema,
  todayISO,
} from "../../validation/dateSchemas";
import { useApp } from "../../state/AppContext";
import { plural } from "../../lib/format";
import { Button, Field, inputClass, invalidClass } from "../ui";
import { DateField } from "../DatePicker";

const CATEGORIES: { value: ActivityCategory; label: string }[] = [
  { value: "attraction", label: "Attractions" },
  { value: "museum", label: "Museums" },
  { value: "restaurant", label: "Restaurants" },
  { value: "park", label: "Parks" },
];

interface SearchFormProps {
  loading: boolean;
  /** Field errors returned by the backend (HTTP 400). */
  serverErrors: Record<string, string>;
  /** Called when the user changes a field: server errors no longer apply. */
  onEdited: () => void;
  onSearch: (params: SearchParams) => void;
}

export function SearchForm({ loading, serverErrors, onEdited, onSearch }: SearchFormProps) {
  const { clientValidation } = useApp();
  const today = todayISO();

  const [destination, setDestination] = useState("");
  const [checkIn, setCheckIn] = useState(addDays(today, 7));
  const [checkOut, setCheckOut] = useState(addDays(today, 10));
  const [radius, setRadius] = useState("5000");
  const [category, setCategory] = useState<ActivityCategory>("attraction");
  const [minStars, setMinStars] = useState(0);
  const [refresh, setRefresh] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // Live validation: the Zod schema runs on every keystroke.
  const dateErrors = useMemo(
    () => (clientValidation ? fieldErrors(staySchema(today), { check_in_date: checkIn, check_out_date: checkOut }) : {}),
    [clientValidation, today, checkIn, checkOut],
  );

  const radiusNumber = Number(radius);
  const localErrors: Record<string, string> = { ...dateErrors };
  if (clientValidation) {
    if (submitted && destination.trim() === "") localErrors.destination = "destination is required";
    if (!Number.isInteger(radiusNumber) || radiusNumber < 500 || radiusNumber > 30000) {
      localErrors.radius = "radius must be a number of metres between 500 and 30000";
    }
  }
  const errors = { ...serverErrors, ...localErrors };

  // Server errors belong to the values that were sent: drop them on any edit.
  const edit = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    onEdited();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (clientValidation && (Object.keys(dateErrors).length > 0 || destination.trim() === "" || localErrors.radius)) {
      return;
    }
    onSearch({
      destination: destination.trim(),
      check_in_date: checkIn,
      check_out_date: checkOut,
      radius: Number.isFinite(radiusNumber) ? radiusNumber : 0,
      category,
      min_stars: minStars,
      refresh,
    });
  };

  const nights = nightsBetween(checkIn, checkOut);

  return (
    <form onSubmit={submit} noValidate className="space-y-4 px-4 py-4">
      <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <Field label="Destination" error={errors.destination} hint="A city name, for example Paris, Algiers or Lisbon.">
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              type="text"
              value={destination}
              onChange={(event) => edit(setDestination)(event.target.value)}
              placeholder="City"
              autoComplete="off"
              aria-invalid={invalid}
              aria-describedby={describedBy}
              className={`${inputClass} ${invalid ? invalidClass : ""}`}
            />
          )}
        </Field>
        <DateField
          label="Check-in"
          value={checkIn}
          onChange={edit(setCheckIn)}
          error={errors.check_in_date}
          {...checkInRange(today)}
        />
        <DateField
          label="Check-out"
          value={checkOut}
          onChange={edit(setCheckOut)}
          error={errors.check_out_date}
          hint={nights !== null && nights > 0 ? plural(nights, "night") : undefined}
          {...checkOutRange(checkIn)}
          highlight={{ from: checkIn, to: checkOut }}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Search radius (metres)" error={errors.radius} hint="Around the city centre. Default 5000.">
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              type="number"
              min={500}
              max={30000}
              step={500}
              value={radius}
              onChange={(event) => edit(setRadius)(event.target.value)}
              aria-invalid={invalid}
              aria-describedby={describedBy}
              className={`${inputClass} ${invalid ? invalidClass : ""}`}
            />
          )}
        </Field>
        <Field label="Activity category" error={errors.category}>
          {({ id }) => (
            <select
              id={id}
              value={category}
              onChange={(event) => edit(setCategory)(event.target.value as ActivityCategory)}
              className={inputClass}
            >
              {CATEGORIES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Hotel rating" error={errors.min_stars} hint="Many hotels have no rating in OpenStreetMap.">
          {({ id }) => (
            <select
              id={id}
              value={minStars}
              onChange={(event) => edit(setMinStars)(Number(event.target.value))}
              className={inputClass}
            >
              <option value={0}>Any rating</option>
              {[1, 2, 3, 4, 5].map((stars) => (
                <option key={stars} value={stars}>
                  {stars === 5 ? "5 stars" : `${stars} ${stars === 1 ? "star" : "stars"} or more`}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex cursor-pointer items-center gap-2 text-sm text-ink">
          <input
            type="checkbox"
            className="size-4 accent-brand"
            checked={refresh}
            onChange={(event) => setRefresh(event.target.checked)}
          />
          Bypass the SQLite cache and call the APIs again
        </label>
        <Button type="submit" variant="primary" loading={loading} icon={<Search className="size-4" aria-hidden />}>
          Search trip
        </Button>
      </div>
    </form>
  );
}
