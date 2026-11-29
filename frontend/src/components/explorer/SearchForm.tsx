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
import { msg, useI18n } from "../../i18n";
import type { Key, Msg } from "../../i18n";
import { Button, Field, inputClass, invalidClass } from "../ui";
import { DateField } from "../DatePicker";

const CATEGORIES: { value: ActivityCategory; label: Key }[] = [
  { value: "attraction", label: "category.attraction.plural" },
  { value: "museum", label: "category.museum.plural" },
  { value: "restaurant", label: "category.restaurant.plural" },
  { value: "park", label: "category.park.plural" },
];

interface SearchFormProps {
  loading: boolean;
  /** Field errors returned by the backend (HTTP 400). */
  serverErrors: Record<string, Msg>;
  /** Called when the user changes a field: server errors no longer apply. */
  onEdited: () => void;
  onSearch: (params: SearchParams) => void;
}

export function SearchForm({ loading, serverErrors, onEdited, onSearch }: SearchFormProps) {
  const { clientValidation } = useApp();
  const { t, tp } = useI18n();
  const today = todayISO();

  const [destination, setDestination] = useState("");
  const [checkIn, setCheckIn] = useState(addDays(today, 7));
  const [checkOut, setCheckOut] = useState(addDays(today, 10));
  const [radius, setRadius] = useState("5000");
  const [category, setCategory] = useState<ActivityCategory>("attraction");
  const [minStars, setMinStars] = useState(0);
  const [refresh, setRefresh] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // Live validation: the Zod schema runs on every change.
  const dateErrors = useMemo(
    () => (clientValidation ? fieldErrors(staySchema(today), { check_in_date: checkIn, check_out_date: checkOut }) : {}),
    [clientValidation, today, checkIn, checkOut],
  );

  const radiusNumber = Number(radius);
  const localErrors: Record<string, Msg> = { ...dateErrors };
  if (clientValidation) {
    if (submitted && destination.trim() === "") {
      localErrors.destination = msg("destination.required", "destination is required");
    }
    if (!Number.isInteger(radiusNumber) || radiusNumber < 500 || radiusNumber > 30000) {
      localErrors.radius = msg("radius.range", "radius must be a number of metres between 500 and 30000", {
        min: 500,
        max: 30000,
      });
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
        <Field label={t("field.destination")} error={errors.destination} hint={t("search.destinationHint")}>
          {({ id, describedBy, invalid }) => (
            <input
              id={id}
              type="text"
              value={destination}
              onChange={(event) => edit(setDestination)(event.target.value)}
              placeholder={t("search.cityPlaceholder")}
              autoComplete="off"
              aria-invalid={invalid}
              aria-describedby={describedBy}
              className={`${inputClass} ${invalid ? invalidClass : ""}`}
            />
          )}
        </Field>
        <DateField
          label={t("field.check_in_date")}
          value={checkIn}
          onChange={edit(setCheckIn)}
          error={errors.check_in_date}
          {...checkInRange(today)}
        />
        <DateField
          label={t("field.check_out_date")}
          value={checkOut}
          onChange={edit(setCheckOut)}
          error={errors.check_out_date}
          hint={nights !== null && nights > 0 ? tp("unit.night", nights) : undefined}
          {...checkOutRange(checkIn)}
          highlight={{ from: checkIn, to: checkOut }}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t("field.radius")} error={errors.radius} hint={t("search.radiusHint")}>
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
        <Field label={t("field.category")} error={errors.category}>
          {({ id }) => (
            <select
              id={id}
              value={category}
              onChange={(event) => edit(setCategory)(event.target.value as ActivityCategory)}
              className={inputClass}
            >
              {CATEGORIES.map((item) => (
                <option key={item.value} value={item.value}>
                  {t(item.label)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label={t("field.min_stars")} error={errors.min_stars} hint={t("search.ratingHint")}>
          {({ id }) => (
            <select
              id={id}
              value={minStars}
              onChange={(event) => edit(setMinStars)(Number(event.target.value))}
              className={inputClass}
            >
              <option value={0}>{t("search.anyRating")}</option>
              {[1, 2, 3, 4, 5].map((stars) => (
                <option key={stars} value={stars}>
                  {stars === 5 ? tp("unit.star", 5) : tp("search.starsOrMore", stars)}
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
          {t("search.bypassCache")}
        </label>
        <Button type="submit" variant="primary" loading={loading} icon={<Search className="size-4" aria-hidden />}>
          {t("search.submit")}
        </Button>
      </div>
    </form>
  );
}
