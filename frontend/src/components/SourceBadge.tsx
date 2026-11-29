import { Database } from "lucide-react";
import type { ServedFrom, SourceApi } from "../types";
import { useI18n } from "../i18n";
import type { Key } from "../i18n";
import { Badge } from "./ui";
import type { Tone } from "./ui";

// API names stay as they are; only the agency's own label and the hints are translated.
const SOURCES: Record<SourceApi, { label: string | Key; translate: boolean; tone: Tone; title: Key }> = {
  overpass: { label: "Overpass", translate: false, tone: "brand", title: "source.overpassHint" },
  geoapify: { label: "Geoapify", translate: false, tone: "accent", title: "source.geoapifyHint" },
  tavily: { label: "Tavily", translate: false, tone: "warn", title: "source.tavilyHint" },
  google_news: { label: "Google News", translate: false, tone: "brand", title: "source.newsHint" },
  manual: { label: "source.manual", translate: true, tone: "neutral", title: "source.manualHint" },
};

/**
 * Shows where a row originally came from (source_api) and, when the current
 * answer was read from SQLite without any API call, a "SQLite Cache" badge.
 */
export function SourceBadge({ source, servedFrom }: { source: SourceApi; servedFrom?: ServedFrom }) {
  const { t } = useI18n();
  const info = SOURCES[source];
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {info ? (
        <Badge tone={info.tone} title={t(info.title)}>
          {info.translate ? t(info.label as Key) : info.label}
        </Badge>
      ) : (
        <Badge>{source}</Badge>
      )}
      {servedFrom === "sqlite_cache" && (
        <Badge tone="ok" title={t("cache.rowFromSqliteHint")}>
          <Database className="size-3" aria-hidden />
          {t("cache.fromSqlite")}
        </Badge>
      )}
    </span>
  );
}
