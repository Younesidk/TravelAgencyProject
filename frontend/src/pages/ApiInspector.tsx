import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, Database, FileCode, KeyRound, RadioTower, RefreshCw, Trash2 } from "lucide-react";
import type { ApiCallLog, ApiCatalogEntry } from "../types";
import { api, errorMessage } from "../services/api";
import { useI18n } from "../i18n";
import type { Key, Msg } from "../i18n";
import { number, prettyDateTime } from "../lib/format";
import {
  Badge,
  Button,
  Card,
  ConfirmButton,
  EmptyState,
  Field,
  inputClass,
  Notice,
  SectionHeader,
} from "../components/ui";

const REFRESH_MS = 3000;

const TRIGGER_LABELS: Record<string, Key> = {
  trip_search: "trigger.trip_search",
  hotel_enrich: "trigger.hotel_enrich",
  route_calculation: "trigger.route_calculation",
  flight_status: "trigger.flight_status",
  flight_search: "trigger.flight_search",
  veille_schedule: "trigger.veille_schedule",
  veille_refresh: "trigger.veille_refresh",
};

/** Translated descriptions of each API, by client file ("geoapify_client.go" -> "geoapify"). */
const CATALOG_KEYS: Record<string, { inputs: Key; calledOn: Key; feeds: Key }> = {
  geoapify: { inputs: "catalog.geoapify.inputs", calledOn: "catalog.geoapify.calledOn", feeds: "catalog.geoapify.feeds" },
  overpass: { inputs: "catalog.overpass.inputs", calledOn: "catalog.overpass.calledOn", feeds: "catalog.overpass.feeds" },
  tavily: { inputs: "catalog.tavily.inputs", calledOn: "catalog.tavily.calledOn", feeds: "catalog.tavily.feeds" },
  scraper: { inputs: "catalog.scraper.inputs", calledOn: "catalog.scraper.calledOn", feeds: "catalog.scraper.feeds" },
  weather: { inputs: "catalog.weather.inputs", calledOn: "catalog.weather.calledOn", feeds: "catalog.weather.feeds" },
  time: { inputs: "catalog.time.inputs", calledOn: "catalog.time.calledOn", feeds: "catalog.time.feeds" },
  flight: { inputs: "catalog.flight.inputs", calledOn: "catalog.flight.calledOn", feeds: "catalog.flight.feeds" },
  news: { inputs: "catalog.news.inputs", calledOn: "catalog.news.calledOn", feeds: "catalog.news.feeds" },
  mastodon: { inputs: "catalog.mastodon.inputs", calledOn: "catalog.mastodon.calledOn", feeds: "catalog.mastodon.feeds" },
  exchange: { inputs: "catalog.exchange.inputs", calledOn: "catalog.exchange.calledOn", feeds: "catalog.exchange.feeds" },
  pagewatch: { inputs: "catalog.pagewatch.inputs", calledOn: "catalog.pagewatch.calledOn", feeds: "catalog.pagewatch.feeds" },
};

function catalogKeys(file: string) {
  const base = file.split("/").pop()?.replace("_client.go", "") ?? "";
  return CATALOG_KEYS[base];
}

interface Stats {
  live: number;
  cached: number;
  errors: number;
  averageMs: number | null;
}

function statsFor(logs: ApiCallLog[], names?: string[]): Stats {
  const rows = names ? logs.filter((log) => names.includes(log.api_name)) : logs;
  const live = rows.filter((log) => !log.cache_hit);
  const total = live.reduce((sum, log) => sum + log.duration_ms, 0);
  return {
    live: live.length,
    cached: rows.length - live.length,
    errors: live.filter((log) => log.error_message !== "").length,
    averageMs: live.length > 0 ? Math.round(total / live.length) : null,
  };
}

export default function ApiInspector({ active }: { active: boolean }) {
  const { t, tp, tm } = useI18n();
  const [logs, setLogs] = useState<ApiCallLog[]>([]);
  const [catalog, setCatalog] = useState<ApiCatalogEntry[]>([]);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [trigger, setTrigger] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Msg | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setLogs(await api.logs.list(200));
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void load();
    api.catalog().then(setCatalog).catch(() => setCatalog([]));
  }, [active, load]);

  // Live timeline: poll GET /api/logs while the tab is open.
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

  const triggers = useMemo(() => [...new Set(logs.map((log) => log.trigger_action))].sort(), [logs]);
  const visible = trigger === "" ? logs : logs.filter((log) => log.trigger_action === trigger);
  const totals = statsFor(logs);
  const triggerLabel = (name: string) => (TRIGGER_LABELS[name] ? t(TRIGGER_LABELS[name]) : name);
  const ms = (value: number) => t("inspector.ms", { value: number(value) });

  return (
    <div className="space-y-5">
      {error && <Notice tone="danger">{tm(error)}</Notice>}

      {/* Which backend file handles which API */}
      <Card>
        <SectionHeader
          title={t("inspector.filesTitle")}
          icon={<FileCode className="size-5 text-brand" aria-hidden />}
          description={t("inspector.filesDescription")}
        />
        <div className="grid gap-px bg-line md:grid-cols-2">
          {catalog.map((entry) => {
            const stats = statsFor(logs, entry.log_names);
            const keys = catalogKeys(entry.file);
            return (
              <article key={entry.file} className="bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="font-semibold text-ink">{entry.name}</h3>
                  {!entry.needs_key ? (
                    <Badge tone="ok">{t("inspector.noKey")}</Badge>
                  ) : entry.configured ? (
                    <Badge tone="ok">
                      <KeyRound className="size-3" aria-hidden />
                      {t("inspector.keyConfigured")}
                    </Badge>
                  ) : (
                    <Badge tone="warn" title={t("inspector.keyMissingHint", { env: entry.env_var })}>
                      <KeyRound className="size-3" aria-hidden />
                      {t("inspector.keyMissing", { env: entry.env_var })}
                    </Badge>
                  )}
                </div>
                <p className="mt-1 font-mono text-[13px] break-all text-brand-dark" dir="ltr">
                  {entry.file}
                </p>
                <p className="mt-1 flex flex-wrap gap-1" dir="ltr">
                  {entry.functions.map((name) => (
                    <code key={name} className="rounded bg-paper px-1.5 py-0.5 text-xs text-ink">
                      {name}()
                    </code>
                  ))}
                </p>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px]">
                  <dt className="text-muted">{t("inspector.inputs")}</dt>
                  <dd>{keys ? t(keys.inputs) : entry.inputs}</dd>
                  <dt className="text-muted">{t("inspector.calledOn")}</dt>
                  <dd>{keys ? t(keys.calledOn) : entry.triggered_by}</dd>
                  <dt className="text-muted">{t("inspector.feeds")}</dt>
                  <dd>{keys ? t(keys.feeds) : entry.feeds_into}</dd>
                </dl>
                <p className="mt-2 flex flex-wrap gap-x-4 text-xs text-muted">
                  <span>{tp("inspector.liveCalls", stats.live)}</span>
                  <span>{tp("inspector.cacheHits", stats.cached)}</span>
                  <span>{tp("inspector.errors", stats.errors)}</span>
                  <span>
                    {stats.averageMs === null ? t("inspector.noTiming") : t("inspector.average", { value: ms(stats.averageMs) })}
                  </span>
                </p>
              </article>
            );
          })}
        </div>
      </Card>

      {/* Timeline */}
      <Card>
        <SectionHeader
          title={t("inspector.timelineTitle")}
          icon={<Activity className="size-5 text-brand" aria-hidden />}
          description={t("inspector.timelineDescription")}
          actions={
            <>
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
                <input
                  type="checkbox"
                  className="size-4 accent-brand"
                  checked={autoRefresh}
                  onChange={(event) => setAutoRefresh(event.target.checked)}
                />
                {t("inspector.autoRefresh")}
              </label>
              <Button size="sm" onClick={load} loading={loading} icon={<RefreshCw className="size-4" aria-hidden />}>
                {t("common.reload")}
              </Button>
              <ConfirmButton
                label={t("inspector.clear")}
                confirmLabel={t("inspector.clearConfirm")}
                icon={<Trash2 className="size-4" aria-hidden />}
                onConfirm={clear}
              />
            </>
          }
        />

        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-4 py-3">
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <Total label={t("inspector.totalLive")} value={number(totals.live)} />
            <Total label={t("inspector.totalCached")} value={number(totals.cached)} />
            <Total label={t("inspector.totalFailed")} value={number(totals.errors)} />
            <Total label={t("inspector.totalAverage")} value={totals.averageMs === null ? "–" : ms(totals.averageMs)} />
          </dl>
          <Field label={t("inspector.triggeredBy")} className="w-56">
            {({ id }) => (
              <select id={id} value={trigger} onChange={(event) => setTrigger(event.target.value)} className={inputClass}>
                <option value="">{t("inspector.everyAction")}</option>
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
          <div className="p-4">
            <EmptyState title={t("inspector.emptyTitle")}>{t("inspector.emptyText")}</EmptyState>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-[13px]">
              <caption className="sr-only">{t("inspector.caption")}</caption>
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    {t("inspector.col.time")}
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-medium">
                    {t("inspector.col.api")}
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-medium">
                    {t("inspector.triggeredBy")}
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-medium">
                    {t("inspector.col.origin")}
                  </th>
                  <th scope="col" className="px-2 py-2 text-end font-medium">
                    HTTP
                  </th>
                  <th scope="col" className="px-2 py-2 text-end font-medium">
                    {t("inspector.col.duration")}
                  </th>
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    {t("inspector.col.inputs")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visible.map((log) => (
                  <tr key={log.id} className="align-top hover:bg-paper/60">
                    <td className="px-4 py-2 text-xs whitespace-nowrap text-muted">{prettyDateTime(log.created_at)}</td>
                    <td className="px-2 py-2">
                      <p className="font-medium text-ink">{log.api_name}</p>
                      <p className="font-mono text-xs text-brand-dark" dir="ltr">
                        {log.client_file}
                      </p>
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap">{triggerLabel(log.trigger_action)}</td>
                    <td className="px-2 py-2">
                      {log.cache_hit ? (
                        <Badge tone="ok">
                          <Database className="size-3" aria-hidden />
                          {t("inspector.cacheHit")}
                        </Badge>
                      ) : (
                        <Badge tone="brand">
                          <RadioTower className="size-3" aria-hidden />
                          {t("inspector.liveCall")}
                        </Badge>
                      )}
                    </td>
                    <td className="px-2 py-2 text-end font-mono">
                      {log.cache_hit ? (
                        <span className="text-muted">{t("inspector.none")}</span>
                      ) : (
                        <span
                          className={log.status_code >= 400 || log.status_code === 0 ? "font-semibold text-danger" : "text-ok"}
                        >
                          {log.status_code === 0 ? t("inspector.failed") : log.status_code}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-end font-mono whitespace-nowrap">
                      {log.cache_hit ? <span className="text-muted">{ms(0)}</span> : ms(log.duration_ms)}
                    </td>
                    {/* Technical details (inputs, URL, raw error) are kept as the API returned them. */}
                    <td className="max-w-md px-4 py-2" dir="ltr">
                      <p className="text-start font-mono text-xs break-words text-ink">{log.params}</p>
                      <p className="text-start font-mono text-xs break-all text-muted">{log.endpoint}</p>
                      {log.error_message && (
                        <p className="mt-0.5 text-start text-xs break-words text-danger">{log.error_message}</p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function Total({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-mono text-lg font-semibold text-ink">{value}</dd>
    </div>
  );
}
