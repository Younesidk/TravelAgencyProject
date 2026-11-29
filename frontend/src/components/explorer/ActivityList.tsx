import { useMemo, useState } from "react";
import { CalendarPlus, Clock, ExternalLink, MapPin } from "lucide-react";
import type { ActivityView } from "../../types";
import { activityRange, activityScheduleSchema, fieldErrors } from "../../validation/dateSchemas";
import { useI18n } from "../../i18n";
import type { Key } from "../../i18n";
import { distance, prettyDate } from "../../lib/format";
import { Button, EmptyState, Field, inputClass, invalidClass } from "../ui";
import { PAGE_SIZE } from "./HotelList";
import { DateField } from "../DatePicker";

/** Translation key of an activity category ("museum" -> "Museum" / "Musée" / "متحف"). */
export function categoryKey(category: string): Key {
  const known = ["attraction", "museum", "restaurant", "park", "event"];
  return (known.includes(category) ? `category.${category}` : "category.other") as Key;
}

interface ActivityListProps {
  activities: ActivityView[];
  /** What kind of rows these are, for the empty state. */
  kind: "activities" | "events";
  checkIn: string;
  checkOut: string;
  onPlan: (activity: ActivityView, scheduledDate: string, scheduledTime: string) => void;
}

export function ActivityList({ activities, kind, checkIn, checkOut, onPlan }: ActivityListProps) {
  const { t } = useI18n();
  const [openId, setOpenId] = useState<number | null>(null);
  const [shown, setShown] = useState(PAGE_SIZE);

  if (activities.length === 0) {
    return kind === "events" ? (
      <EmptyState title={t("activities.noEventsTitle")}>{t("activities.noEventsText")}</EmptyState>
    ) : (
      <EmptyState title={t("activities.noPlacesTitle")}>{t("activities.noPlacesText")}</EmptyState>
    );
  }

  return (
    <>
      <ul
        className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3"
        aria-label={kind === "events" ? t("activities.tabEventsPlain") : t("activities.tabPlacesPlain")}
      >
        {activities.slice(0, shown).map((activity) => {
          const away = distance(activity.distance_m);
          const isEvent = activity.category === "event";
          return (
            <li key={activity.id} className="flex flex-col rounded-2xl border border-line bg-card p-5">
              <p className="eyebrow">{t(categoryKey(activity.category))}</p>
              <h3 className="font-display text-xl leading-snug font-semibold text-ink">
                <bdi>{activity.name}</bdi>
              </h3>

              {isEvent ? (
                <p className="mt-3 line-clamp-4 text-sm leading-relaxed text-ink">{activity.description}</p>
              ) : (
                <ul className="mt-3 space-y-1.5 text-sm text-muted">
                  <li className="flex items-start gap-1.5">
                    <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
                    {activity.opening_hours ? (
                      // Opening hours are shown as the place publishes them ("Mo-Fr 09:30-18:00").
                      <span className="text-ink" dir="ltr">
                        {activity.opening_hours}
                      </span>
                    ) : (
                      t("activities.noOpeningHours")
                    )}
                  </li>
                  {activity.address && (
                    <li className="flex items-start gap-1.5">
                      <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
                      {activity.address}
                    </li>
                  )}
                  {away && <li>{t("hotel.fromCentre", { distance: away })}</li>}
                </ul>
              )}

              {activity.website && (
                <a
                  href={activity.website}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="mt-3 inline-flex max-w-full items-center gap-1 self-start text-sm text-brand underline-offset-2 hover:underline"
                >
                  {isEvent ? t("activities.readMore") : t("hotel.website")}
                  <ExternalLink className="size-3 shrink-0 rtl:-scale-x-100" aria-hidden />
                </a>
              )}

              <div className="mt-auto pt-5">
                <div className="border-t border-line pt-4">
                  {openId === activity.id ? (
                    <ScheduleForm
                      checkIn={checkIn}
                      checkOut={checkOut}
                      onCancel={() => setOpenId(null)}
                      onSubmit={(date, time) => {
                        onPlan(activity, date, time);
                        setOpenId(null);
                      }}
                    />
                  ) : (
                    <Button onClick={() => setOpenId(activity.id)} icon={<CalendarPlus className="size-4" aria-hidden />}>
                      {t("activities.addToTrip")}
                    </Button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      {shown < activities.length && (
        <div className="mt-6 flex justify-center">
          <Button onClick={() => setShown(shown + PAGE_SIZE)}>{t("common.showMore")}</Button>
        </div>
      )}
    </>
  );
}

interface ScheduleFormProps {
  checkIn: string;
  checkOut: string;
  onCancel: () => void;
  onSubmit: (scheduledDate: string, scheduledTime: string) => void;
}

/** Date + time inputs for one activity, validated against the stay. */
export function ScheduleForm({ checkIn, checkOut, onCancel, onSubmit }: ScheduleFormProps) {
  const { t } = useI18n();
  const [date, setDate] = useState(checkIn);
  const [time, setTime] = useState("");

  const errors = useMemo(
    () => fieldErrors(activityScheduleSchema(checkIn, checkOut), { scheduled_date: date, scheduled_time: time }),
    [checkIn, checkOut, date, time],
  );
  const valid = Object.keys(errors).length === 0;

  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onSubmit(date, time);
      }}
      noValidate
    >
      <DateField
        label={t("field.scheduled_date")}
        value={date}
        onChange={setDate}
        error={errors.scheduled_date}
        hint={t("activities.dayHint", { from: prettyDate(checkIn, true), to: prettyDate(checkOut, true) })}
        {...activityRange(checkIn, checkOut)}
        highlight={{ from: checkIn, to: checkOut }}
      />
      <TimeField value={time} onChange={setTime} error={errors.scheduled_time} />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={!valid}>
          {t("common.add")}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
    </form>
  );
}

/** Optional 24-hour time, validated like the backend (rule 6). */
export function TimeField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: Parameters<typeof Field>[0]["error"];
}) {
  const { t } = useI18n();
  return (
    <Field label={t("field.scheduled_time")} error={error} hint={t("activities.timeHint")}>
      {({ id, describedBy, invalid }) => (
        <input
          id={id}
          type="text"
          inputMode="numeric"
          dir="ltr"
          placeholder={t("activities.timePlaceholder")}
          maxLength={5}
          value={value}
          onChange={(event) => onChange(event.target.value.trim())}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          className={`${inputClass} font-mono ${invalid ? invalidClass : ""}`}
        />
      )}
    </Field>
  );
}
