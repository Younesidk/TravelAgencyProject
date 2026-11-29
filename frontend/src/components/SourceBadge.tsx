import type { SourceApi } from "../types";
import { useI18n } from "../i18n";
import type { Key } from "../i18n";
import { Badge } from "./ui";
import type { Tone } from "./ui";

/** How a hotel reached the agency's list, in plain words. */
const LISTINGS: Record<SourceApi, { label: Key; tone: Tone }> = {
  overpass: { label: "source.map", tone: "neutral" },
  geoapify: { label: "source.map", tone: "neutral" },
  tavily: { label: "source.web", tone: "neutral" },
  manual: { label: "source.manual", tone: "brand" },
};

/** Used in the Hotels management table only: customer-facing cards do not show it. */
export function SourceBadge({ source }: { source: SourceApi }) {
  const { t } = useI18n();
  const listing = LISTINGS[source] ?? LISTINGS.overpass;
  return <Badge tone={listing.tone}>{t(listing.label)}</Badge>;
}
