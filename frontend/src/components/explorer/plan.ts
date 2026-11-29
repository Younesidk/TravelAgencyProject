import type { ActivityView } from "../../types";

/** An activity the user placed on a day of the trip, before booking. */
export interface PlanItem {
  key: string;
  activity: ActivityView;
  scheduled_date: string;
  scheduled_time: string;
}

export function sortPlan(items: PlanItem[]): PlanItem[] {
  return [...items].sort((a, b) =>
    `${a.scheduled_date} ${a.scheduled_time}`.localeCompare(`${b.scheduled_date} ${b.scheduled_time}`),
  );
}
