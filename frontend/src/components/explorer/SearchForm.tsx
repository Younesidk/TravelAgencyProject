import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { ChevronDown, Search } from "lucide-react";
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
import { msg, useI18n } from "../../i18n";
import type { Key, Msg } from "../../i18n";
import { distance } from "../../lib/format";
import { Button, Field, inputClass, invalidClass } from "../ui";
import { DateField } from "../DatePicker";

const CATEGORIES: { value: ActivityCategory; label: Key }[] = [
  { value: "attraction", label: "category.attraction.plural" },
  { value: "museum", label: "category.museum.plural" },
  { value: "restaurant", label: "category.restaurant.plural" },
  { value: "park", label: "category.park.plural" },
];

/** How far from the city centre to look, in metres. */
const DISTANCES = [2000, 5000, 10000];
const DEFAULT_DISTANCE = 5000;

/** The fields behind "More options": an error on one of them opens the panel. */
const OPTION_FIELDS = ["radius", "category", "min_stars"];

interface SearchFormProps {
  loading: boolean;
  /** Field errors returned by the backend. */
  serverErrors: Record<string, Msg>;
  /** Called when the user changes a field: server errors no longer apply. */
  onEdited: () => void;
  onSearch: (params: SearchParams) => void;
}

export function SearchForm({ loading, serverErrors, onEdited, onSearch }: SearchFormProps) {
  const { t, tp } = useI18n();
  const today = todayISO();

  const [destination, setDestination] = useState("");
  const [checkIn, setCheckIn] = useState(addDays(today, 7));
  const [checkOut, setCheckOut] = useState(addDays(today, 10));
  const [radius, setRadius] = useState(DEFAULT_DISTANCE);
  const [category, setCategory] = useState<ActivityCategory>("attraction");
  const [minStars, setMinStars] = useState(0);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // Live validation: the Zod schema runs on every change (same rules as the Go validator).
  const dateErrors = useMemo(
    () => fieldErrors(staySchema(today), { check_in_date: checkIn, check_out_date: checkOut }),
    [today, checkIn, checkOut],
  );

  const localErrors: Record<string, Msg> = { ...dateErrors };
  if (submitted && destination.trim() === "") {
    localErrors.destination = msg("destination.required", "destination is required");
  }
  const errors = { ...serverErrors, ...localErrors };
  const showOptions = optionsOpen || OPTION_FIELDS.some((field) => errors[field]);

  // Server errors belong to the values that were sent: drop them on any edit.
  const edit = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    onEdited();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (Object.keys(dateErrors).length > 0 || destination.trim() === "") return;
    onSearch({
      destination: destination.trim(),
      check_in_date: checkIn,
      check_out_date: checkOut,
      radius,
      category,
      min_stars: minStars,
    });
  };

  const nights = nightsBetween(checkIn, checkOut);

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
        <Field label={t("field.destination")} error={errors.destination} className="md:col-span-2 lg:col-span-1">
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
        {/* The top padding lines the button up with the inputs, under their labels. */}
        <div className="md:col-span-2 lg:col-span-1 lg:pt-[1.6rem]">
          <Button
            type="submit"
            variant="primary"
            loading={loading}
            className="w-full"
            icon={<Search className="size-4" aria-hidden />}
          >
            {t("search.submit")}
          </Button>
        </div>
      </div>

      <div>
        <button
          type="button"
          aria-expanded={showOptions}
          aria-controls="search-options"
          onClick={() => setOptionsOpen(!showOptions)}
          className="inline-flex items-center gap-1 rounded text-[13px] font-semibold text-brand hover:text-brand-dark"
        >
          {showOptions ? t("search.fewerOptions") : t("search.moreOptions")}
          <ChevronDown className={`size-4 transition-transform ${showOptions ? "rotate-180" : ""}`} aria-hidden />
        </button>

        <div id="search-options" hidden={!showOptions} className="mt-3 grid gap-4 sm:grid-cols-3">
          <Field label={t("field.radius")} error={errors.radius}>
            {({ id, describedBy, invalid }) => (
              <select
                id={id}
                value={radius}
                onChange={(event) => edit(setRadius)(Number(event.target.value))}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                className={`${inputClass} ${invalid ? invalidClass : ""}`}
              >
                {DISTANCES.map((meters) => (
                  <option key={meters} value={meters}>
                    {distance(meters)}
                  </option>
                ))}
              </select>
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
      </div>
    </form>
  );
}
