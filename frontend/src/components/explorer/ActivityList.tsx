import { useMemo, useState } from "react";
import { CalendarPlus, Clock, ExternalLink, MapPin } from "lucide-react";
import type { ActivityView } from "../../types";
import { activityRange, activityScheduleSchema, fieldErrors } from "../../validation/dateSchemas";
import { useApp } from "../../state/AppContext";
import { distance } from "../../lib/format";
import { SourceBadge } from "../SourceBadge";
import { Badge, Button, EmptyState, Field, inputClass, invalidClass } from "../ui";
import { DateField } from "../DatePicker";

interface ActivityListProps {
  activities: ActivityView[];
  /** What kind of rows these are, for the empty state. */
  kind: "activities" | "events";
  checkIn: string;
  checkOut: string;
  onPlan: (activity: ActivityView, scheduledDate: string, scheduledTime: string) => void;
}

export function ActivityList({ activities, kind, checkIn, checkOut, onPlan }: ActivityListProps) {
  const [openId, setOpenId] = useState<number | null>(null);

  if (activities.length === 0) {
    return (
      <div className="p-4">
        {kind === "events" ? (
          <EmptyState title="No event listed for this travel month">
            Events come from a Tavily web search for the city and the month of check-in. They need TAVILY_API_KEY in
            backend/.env.
          </EmptyState>
        ) : (
          <EmptyState title="No activity found in this category">
            Try another category or a wider radius.
          </EmptyState>
        )}
      </div>
    );
  }

  return (
    <ul className="max-h-[34rem] divide-y divide-line overflow-y-auto" aria-label={kind}>
      {activities.map((activity) => (
        <li key={activity.id} className="px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h4 className="font-semibold text-ink">{activity.name}</h4>
                <Badge>{activity.category}</Badge>
                <SourceBadge source={activity.source_api} servedFrom={activity.served_from} />
              </div>

              {activity.category === "event" ? (
                <p className="mt-1 line-clamp-3 text-sm text-ink">{activity.description}</p>
              ) : (
                <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] text-muted">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="size-3.5" aria-hidden />
                    {activity.opening_hours ? (
                      <span className="font-mono text-ink">{activity.opening_hours}</span>
                    ) : (
                      "Opening hours not in the source data"
                    )}
                  </span>
                  {activity.address && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="size-3.5" aria-hidden />
                      {activity.address}
                    </span>
                  )}
                  {activity.distance_m !== null && <span>{distance(activity.distance_m)} from the centre</span>}
                </p>
              )}

              {activity.website && (
                <a
                  href={activity.website}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="mt-1 inline-flex max-w-full items-center gap-1 text-[13px] text-brand underline-offset-2 hover:underline"
                >
                  <span className="truncate">{activity.category === "event" ? activity.website : "Website"}</span>
                  <ExternalLink className="size-3 shrink-0" aria-hidden />
                </a>
              )}
            </div>

            <Button
              size="sm"
              onClick={() => setOpenId(openId === activity.id ? null : activity.id)}
              aria-expanded={openId === activity.id}
              icon={<CalendarPlus className="size-4" aria-hidden />}
            >
              Add to trip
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
      ))}
    </ul>
  );
}

interface ScheduleFormProps {
  checkIn: string;
  checkOut: string;
  submitLabel?: string;
  onCancel: () => void;
  onSubmit: (scheduledDate: string, scheduledTime: string) => void;
}

/** Date + time inputs for one activity, validated against the stay. */
export function ScheduleForm({ checkIn, checkOut, submitLabel = "Add", onCancel, onSubmit }: ScheduleFormProps) {
  const { clientValidation } = useApp();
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
        label="Day"
        value={date}
        onChange={setDate}
        error={errors.scheduled_date}
        hint={`Between ${checkIn} and ${checkOut}, both included.`}
        {...activityRange(checkIn, checkOut)}
        highlight={{ from: checkIn, to: checkOut }}
      />
      <Field label="Time (optional)" error={errors.scheduled_time} hint="24-hour HH:MM.">
        {({ id, describedBy, invalid }) => (
          <input
            id={id}
            type="text"
            inputMode="numeric"
            placeholder="HH:MM"
            maxLength={5}
            value={time}
            onChange={(event) => setTime(event.target.value.trim())}
            aria-invalid={invalid}
            aria-describedby={describedBy}
            className={`${inputClass} font-mono ${invalid ? invalidClass : ""}`}
          />
        )}
      </Field>
      <div className="flex items-start gap-2 sm:pt-6">
        <Button type="submit" variant="primary" disabled={!valid}>
          {submitLabel}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
