import { Database } from "lucide-react";
import type { ServedFrom, SourceApi } from "../types";
import { Badge } from "./ui";
import type { Tone } from "./ui";

const SOURCES: Record<SourceApi, { label: string; tone: Tone; title: string }> = {
  overpass: { label: "Overpass", tone: "brand", title: "Row created from the Overpass API (OpenStreetMap)" },
  geoapify: { label: "Geoapify", tone: "accent", title: "Row created from the Geoapify Places API" },
  tavily: { label: "Tavily", tone: "warn", title: "Row created from a Tavily web search" },
  manual: { label: "Agency", tone: "neutral", title: "Row entered by hand in the Hotels Database Manager" },
};

/**
 * Shows where a row originally came from (source_api) and, when the current
 * answer was read from SQLite without any API call, a "SQLite Cache" badge.
 */
export function SourceBadge({ source, servedFrom }: { source: SourceApi; servedFrom?: ServedFrom }) {
  const info = SOURCES[source] ?? { label: source, tone: "neutral" as Tone, title: source };
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={info.tone} title={info.title}>
        {info.label}
      </Badge>
      {servedFrom === "sqlite_cache" && (
        <Badge tone="ok" title="Served from the SQLite cache: no external API was called for this row">
          <Database className="size-3" aria-hidden />
          SQLite Cache
        </Badge>
      )}
    </span>
  );
}
