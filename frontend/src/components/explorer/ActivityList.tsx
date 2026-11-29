import { useMemo, useState } from "react";
import { CalendarPlus, Clock, ExternalLink, MapPin } from "lucide-react";
import type { ActivityView } from "../../types";
import { activityRange, activityScheduleSchema, fieldErrors } from "../../validation/dateSchemas";
import { useApp } from "../../state/AppContext";
import { useI18n } from "../../i18n";
import type { Key } from "../../i18n";
import { distance, prettyDate } from "../../lib/format";
import { SourceBadge } from "../SourceBadge";
import { Badge, Button, EmptyState, Field, inputClass, invalidClass } from "../ui";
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

  if (activities.length === 0) {
    return (
      <div className="p-4">
        {kind === "events" ? (
          <EmptyState title={t("activities.noEventsTitle")}>{t("activities.noEventsText")}</EmptyState>
        ) : (
          <EmptyState title={t("activities.noPlacesTitle")}>{t("activities.noPlacesText")}</EmptyState>
        )}
      </div>
    );
  }

  return (
    <ul
      className="max-h-[34rem] divide-y divide-line overflow-y-auto"
      aria-label={kind === "events" ? t("activities.tabEventsPlain") : t("activities.tabPlacesPlain")}
    >
      {activities.map((activity) => {
        const away = distance(activity.distance_m);
        return (
          <li key={activity.id} className="px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h4 className="font-semibold text-ink">{activity.name}</h4>
                  <Badge>{t(categoryKey(activity.category))}</Badge>
                  <SourceBadge source={activity.source_api} servedFrom={activity.served_from} />
                </div>

                {activity.category === "event" ? (
                  <p className="mt-1 line-clamp-3 text-sm text-ink">{activity.description}</p>
                ) : (
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-muted">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="size-3.5" aria-hidden />
                      {activity.opening_hours ? (
                        // OpenStreetMap's own notation ("Mo-Fr 09:30-18:00"), shown as is.
                        <span className="font-mono text-ink" dir="ltr" title={t("activities.openingHoursHint")}>
                          {activity.opening_hours}
                        </span>
                      ) : (
                        t("activities.noOpeningHours")
                      )}
                    </span>
                    {activity.address && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="size-3.5" aria-hidden />
                        {activity.address}
                      </span>
                    )}
                    {away && <span>{t("hotel.fromCentre", { distance: away })}</span>}
                  </p>
                )}

                {activity.website && (
                  <a
                    href={activity.website}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="mt-1 inline-flex max-w-full items-center gap-1 text-[13px] text-brand underline-offset-2 hover:underline"
                  >
                    <span className="truncate" dir={activity.category === "event" ? "ltr" : undefined}>
                      {activity.category === "event" ? activity.website : t("hotel.website")}
                    </span>
                    <ExternalLink className="size-3 shrink-0 rtl:-scale-x-100" aria-hidden />
                  </a>
                )}
              </div>

              <Button
                size="sm"
                onClick={() => setOpenId(openId === activity.id ? null : activity.id)}
                aria-expanded={openId === activity.id}
                icon={<CalendarPlus className="size-4" aria-hidden />}
              >
                {t("activities.addToTrip")}
              </Button>
            </div>

            {openId === activity.id && (
              <ScheduleForm
                checkIn={checkIn}
                checkOut={checkOut}
                onCancel={() => setOpenId(null)}
                onSubmit={(date, time) => {
                  onPlan(activity, date, time);
                  setOpenId(null);
                }}
              />
            )}
          </li>
        );
      })}
    </ul>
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
  const { clientValidation } = useApp();
  const { t } = useI18n();
  const [date, setDate] = useState(checkIn);
  const [time, setTime] = useState("");

  const errors = useMemo(
    () =>
      clientValidation
        ? fieldErrors(activityScheduleSchema(checkIn, checkOut), { scheduled_date: date, scheduled_time: time })
        : {},
    [clientValidation, checkIn, checkOut, date, time],
  );
  const valid = Object.keys(errors).length === 0;

  return (
    <form
      className="mt-3 grid gap-3 rounded-md border border-line bg-paper/70 p-3 sm:grid-cols-[1fr_1fr_auto]"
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
      <div className="flex items-start gap-2 sm:pt-6">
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

/** Optional 24-hour HH:MM time, validated like the backend (rule 6). */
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
