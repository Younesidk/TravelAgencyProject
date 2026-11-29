import { useCallback, useEffect, useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import type { ApiCallLog, ApiCatalogEntry } from "../types";
import { api, errorMessage } from "../services/api";
import { useI18n } from "../i18n";
import type { Key, Msg } from "../i18n";
import { elapsed, number, prettyDateTime } from "../lib/format";
import {
  Badge,
  Card,
  ConfirmButton,
  EmptyState,
  Field,
  inputClass,
  Notice,
  PageHeading,
  SectionHeader,
  tdClass,
  theadClass,
  thClass,
  thEndClass,
} from "../components/ui";

const REFRESH_MS = 3000;

/** What the user was doing when a service was needed. */
const TRIGGER_LABELS: Record<string, Key> = {
  trip_search: "trigger.trip_search",
  hotel_enrich: "trigger.hotel_enrich",
  route_calculation: "trigger.route_calculation",
  flight_status: "trigger.flight_status",
  flight_search: "trigger.flight_search",
};

/** Plain-language description of each service, by the id the backend gives it. */
const SERVICES: Record<string, { name: Key; usedFor: Key; usedWhen: Key }> = {
  geoapify: { name: "catalog.geoapify.name", usedFor: "catalog.geoapify.usedFor", usedWhen: "catalog.geoapify.usedWhen" },
  overpass: { name: "catalog.overpass.name", usedFor: "catalog.overpass.usedFor", usedWhen: "catalog.overpass.usedWhen" },
  tavily: { name: "catalog.tavily.name", usedFor: "catalog.tavily.usedFor", usedWhen: "catalog.tavily.usedWhen" },
  scraper: { name: "catalog.scraper.name", usedFor: "catalog.scraper.usedFor", usedWhen: "catalog.scraper.usedWhen" },
  weather: { name: "catalog.weather.name", usedFor: "catalog.weather.usedFor", usedWhen: "catalog.weather.usedWhen" },
  time: { name: "catalog.time.name", usedFor: "catalog.time.usedFor", usedWhen: "catalog.time.usedWhen" },
  flight: { name: "catalog.flight.name", usedFor: "catalog.flight.usedFor", usedWhen: "catalog.flight.usedWhen" },
};

function serviceId(file: string): string {
  return file.split("/").pop()?.replace("_client.go", "") ?? "";
}

/** "https://api.geoapify.com/v2/places" -> "api.geoapify.com": where a request went. */
function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return "";
  }
}

interface Stats {
  requests: number;
  saved: number;
  failed: number;
  averageMs: number | null;
}

function statsFor(logs: ApiCallLog[], names?: string[]): Stats {
  const rows = names ? logs.filter((log) => names.includes(log.api_name)) : logs;
  const requests = rows.filter((log) => !log.cache_hit);
  const total = requests.reduce((sum, log) => sum + log.duration_ms, 0);
  return {
    requests: requests.length,
    saved: rows.length - requests.length,
    failed: requests.filter((log) => log.error_message !== "").length,
    averageMs: requests.length > 0 ? Math.round(total / requests.length) : null,
  };
}

/**
 * The outside services the agency relies on, and a record of each time one
 * was needed: whether a new request was sent or a saved result was used.
 */
export default function ServiceStatus({ active }: { active: boolean }) {
  const { t, tm } = useI18n();
  const [logs, setLogs] = useState<ApiCallLog[]>([]);
  const [catalog, setCatalog] = useState<ApiCatalogEntry[]>([]);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [trigger, setTrigger] = useState("");
  const [error, setError] = useState<Msg | null>(null);

  const load = useCallback(async () => {
    try {
      setLogs(await api.logs.list(200));
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void load();
    api.catalog().then(setCatalog).catch(() => setCatalog([]));
  }, [active, load]);

  // Keep the list current while the page is open.
  useEffect(() => {
    if (!active || !autoRefresh) return;
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [active, autoRefresh, load]);

  const clear = async () => {
    try {
      await api.logs.clear();
      setLogs([]);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  };

  // The record names each service as its provider does ("Geoapify Places",
  // "Open-Meteo Forecast"). Two of them have a technical name there, so they
  // are shown under the name used on this page instead.
  const serviceNames = useMemo(() => {
    const names = new Map<string, Key>();
    for (const entry of catalog) {
      const id = serviceId(entry.file);
      if (id !== "overpass" && id !== "scraper") continue;
      for (const name of entry.log_names) names.set(name, SERVICES[id].name);
    }
    return names;
  }, [catalog]);

  const triggers = useMemo(() => [...new Set(logs.map((log) => log.trigger_action))].sort(), [logs]);
  const visible = trigger === "" ? logs : logs.filter((log) => log.trigger_action === trigger);
  const totals = statsFor(logs);
  const triggerLabel = (name: string) => (TRIGGER_LABELS[name] ? t(TRIGGER_LABELS[name]) : name);

  return (
    <div className="space-y-10">
      <section>
        <PageHeading eyebrow={t("status.eyebrow")} title={t("status.title")} description={t("status.description")} />
        {error && (
          <Notice tone="danger" className="mb-4">
            {tm(error)}
          </Notice>
        )}

        <ul className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {catalog.map((entry) => {
            const stats = statsFor(logs, entry.log_names);
            const service = SERVICES[serviceId(entry.file)];
            const connected = !entry.needs_key || entry.configured;
            return (
              <li key={entry.file} className="flex flex-col rounded-2xl border border-line bg-card p-5">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-display text-xl leading-snug font-semibold text-ink">
                    {service ? t(service.name) : entry.name}
                  </h3>
                  <Badge tone={connected ? "ok" : "warn"}>{connected ? t("status.ready") : t("status.notConnected")}</Badge>
                </div>
                {service && (
                  <dl className="mt-3 space-y-2 text-sm">
                    <div>
                      <dt className="text-xs font-semibold text-muted">{t("status.usedFor")}</dt>
                      <dd className="text-ink">{t(service.usedFor)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-semibold text-muted">{t("status.usedWhen")}</dt>
                      <dd className="text-ink">{t(service.usedWhen)}</dd>
                    </div>
                  </dl>
                )}
                <div className="mt-auto pt-4">
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-line pt-4 text-[13px]">
                    <Figure label={t("status.newRequests")} value={number(stats.requests)} />
                    <Figure label={t("status.savedUsed")} value={number(stats.saved)} />
                    <Figure label={t("status.failed")} value={number(stats.failed)} />
                    <Figure label={t("status.average")} value={stats.averageMs === null ? "–" : elapsed(stats.averageMs)} />
                  </dl>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <Card>
        <SectionHeader
          eyebrow={t("status.logEyebrow")}
          title={t("status.logTitle")}
          description={t("status.logDescription")}
          actions={
            <>
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
                <input
                  type="checkbox"
                  className="size-4 accent-brand"
                  checked={autoRefresh}
                  onChange={(event) => setAutoRefresh(event.target.checked)}
                />
                {t("status.autoRefresh")}
              </label>
              <ConfirmButton
                label={t("status.clear")}
                confirmLabel={t("status.clearConfirm")}
                icon={<Trash2 className="size-4" aria-hidden />}
                onConfirm={clear}
              />
            </>
          }
        />

        <div className="flex flex-wrap items-end justify-between gap-4 px-5 pb-5">
          <dl className="flex flex-wrap gap-x-8 gap-y-2">
            <Total label={t("status.newRequests")} value={number(totals.requests)} />
            <Total label={t("status.savedUsed")} value={number(totals.saved)} />
            <Total label={t("status.failed")} value={number(totals.failed)} />
            <Total label={t("status.average")} value={totals.averageMs === null ? "–" : elapsed(totals.averageMs)} />
          </dl>
          <Field label={t("status.startedBy")} className="w-60">
            {({ id }) => (
              <select id={id} value={trigger} onChange={(event) => setTrigger(event.target.value)} className={inputClass}>
                <option value="">{t("status.everyAction")}</option>
                {triggers.map((name) => (
                  <option key={name} value={name}>
                    {triggerLabel(name)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>

        {visible.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState title={t("status.emptyTitle")}>{t("status.emptyText")}</EmptyState>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <caption className="sr-only">{t("status.caption")}</caption>
              <thead className={theadClass}>
                <tr>
                  <th scope="col" className={thClass}>
                    {t("status.col.time")}
                  </th>
                  <th scope="col" className={thClass}>
                    {t("status.col.service")}
                  </th>
                  <th scope="col" className={thClass}>
                    {t("status.startedBy")}
                  </th>
                  <th scope="col" className={thClass}>
                    {t("status.col.result")}
                  </th>
                  <th scope="col" className={thEndClass}>
                    {t("status.col.duration")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visible.map((log) => {
                  const name = serviceNames.get(log.api_name);
                  const host = log.cache_hit ? "" : hostOf(log.endpoint);
                  return (
                    <tr key={log.id} className="hover:bg-paper/60">
                      <td className={`${tdClass} whitespace-nowrap text-muted`}>{prettyDateTime(log.created_at)}</td>
                      <td className={tdClass}>
                        <p className="font-semibold text-ink">{name ? t(name) : log.api_name}</p>
                        {host && (
                          <p className="text-start text-xs text-muted" dir="ltr">
                            {host}
                          </p>
                        )}
                      </td>
                      <td className={`${tdClass} whitespace-nowrap`}>{triggerLabel(log.trigger_action)}</td>
                      <td className={tdClass}>
                        <ResultBadge log={log} />
                      </td>
                      <td className={`${tdClass} text-end whitespace-nowrap`}>
                        {log.cache_hit ? <span className="text-muted">–</span> : elapsed(log.duration_ms)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

/** How one need for outside information ended. */
function ResultBadge({ log }: { log: ApiCallLog }) {
  const { t } = useI18n();
  if (log.cache_hit) return <Badge tone="ok">{t("status.saved")}</Badge>;
  if (log.error_message === "") return <Badge tone="brand">{t("status.answered")}</Badge>;
  const timedOut = log.error_message.includes("timed out");
  return <Badge tone="danger">{timedOut ? t("status.timedOut") : t("status.failed")}</Badge>;
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-semibold text-ink">{value}</dd>
    </div>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-display text-2xl font-semibold text-ink">{value}</dd>
    </div>
  );
}
