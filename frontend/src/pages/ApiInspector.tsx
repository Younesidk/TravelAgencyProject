import { useCallback, useEffect, useMemo, useState } from "react";
import { Activity, Database, FileCode, KeyRound, RadioTower, RefreshCw, Trash2 } from "lucide-react";
import type { ApiCallLog, ApiCatalogEntry } from "../types";
import { api, errorMessage } from "../services/api";
import { prettyDateTime } from "../lib/format";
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

const TRIGGER_LABELS: Record<string, string> = {
  trip_search: "Trip search",
  hotel_enrich: "Enrich info button",
  route_calculation: "Route calculator",
  flight_status: "Flight status lookup",
  flight_search: "Flight search",
};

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
  const [logs, setLogs] = useState<ApiCallLog[]>([]);
  const [catalog, setCatalog] = useState<ApiCatalogEntry[]>([]);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [trigger, setTrigger] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setLogs(await api.logs.list(200));
      setError("");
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

  return (
    <div className="space-y-5">
      {error && <Notice tone="danger">{error}</Notice>}

      {/* Which backend file handles which API */}
      <Card>
        <SectionHeader
          title="One API, one Go file"
          icon={<FileCode className="size-5 text-brand" aria-hidden />}
          description={
            <>
              Every external service has its own client in <span className="font-mono">backend/internal/clients/</span>.
              They are chained in <span className="font-mono">backend/internal/services/trip_orchestrator.go</span>.
            </>
          }
        />
        <div className="grid gap-px bg-line md:grid-cols-2">
          {catalog.map((entry) => {
            const stats = statsFor(logs, entry.log_names);
            return (
              <article key={entry.file} className="bg-card p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className="font-semibold text-ink">{entry.name}</h3>
                  {!entry.needs_key ? (
                    <Badge tone="ok">No key needed</Badge>
                  ) : entry.configured ? (
                    <Badge tone="ok">
                      <KeyRound className="size-3" aria-hidden />
                      Key configured
                    </Badge>
                  ) : (
                    <Badge tone="warn" title={`Set ${entry.env_var} in backend/.env`}>
                      <KeyRound className="size-3" aria-hidden />
                      {entry.env_var} missing
                    </Badge>
                  )}
                </div>
                <p className="mt-1 font-mono text-[13px] break-all text-brand-dark">{entry.file}</p>
                <p className="mt-1 flex flex-wrap gap-1">
                  {entry.functions.map((name) => (
                    <code key={name} className="rounded bg-paper px-1.5 py-0.5 text-xs text-ink">
                      {name}()
                    </code>
                  ))}
                </p>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13px]">
                  <dt className="text-muted">Inputs</dt>
                  <dd>{entry.inputs}</dd>
                  <dt className="text-muted">Called on</dt>
                  <dd>{entry.triggered_by}</dd>
                  <dt className="text-muted">Feeds</dt>
                  <dd>{entry.feeds_into}</dd>
                </dl>
                <p className="mt-2 flex flex-wrap gap-x-4 font-mono text-xs text-muted">
                  <span>{stats.live} live call{stats.live === 1 ? "" : "s"}</span>
                  <span>{stats.cached} cache hit{stats.cached === 1 ? "" : "s"}</span>
                  <span>{stats.errors} error{stats.errors === 1 ? "" : "s"}</span>
                  <span>{stats.averageMs === null ? "no timing yet" : `avg ${stats.averageMs} ms`}</span>
                </p>
              </article>
            );
          })}
        </div>
      </Card>

      {/* Timeline */}
      <Card>
        <SectionHeader
          title="Call timeline"
          icon={<Activity className="size-5 text-brand" aria-hidden />}
          description={
            <>
              Rows of the <span className="font-mono">api_call_logs</span> table, newest first (
              <span className="font-mono">GET /api/logs</span>). A cache hit is a call that did not happen because SQLite
              already had the data.
            </>
          }
          actions={
            <>
              <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
                <input
                  type="checkbox"
                  className="size-4 accent-brand"
                  checked={autoRefresh}
                  onChange={(event) => setAutoRefresh(event.target.checked)}
                />
                Refresh every 3 s
              </label>
              <Button size="sm" onClick={load} loading={loading} icon={<RefreshCw className="size-4" aria-hidden />}>
                Reload
              </Button>
              <ConfirmButton
                label="Clear log"
                confirmLabel="Click again to clear"
                icon={<Trash2 className="size-4" aria-hidden />}
                onConfirm={clear}
              />
            </>
          }
        />

        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-4 py-3">
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
            <Total label="Live API calls" value={totals.live} />
            <Total label="Cache hits" value={totals.cached} />
            <Total label="Failed calls" value={totals.errors} />
            <Total label="Average response" value={totals.averageMs === null ? "n/a" : `${totals.averageMs} ms`} />
          </dl>
          <Field label="Triggered by" className="w-56">
            {({ id }) => (
              <select id={id} value={trigger} onChange={(event) => setTrigger(event.target.value)} className={inputClass}>
                <option value="">Every action</option>
                {triggers.map((name) => (
                  <option key={name} value={name}>
                    {TRIGGER_LABELS[name] ?? name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>

        {visible.length === 0 ? (
          <div className="p-4">
            <EmptyState title="No API call recorded yet">
              Run a search in Trip Explorer, enrich a hotel or check a flight, then come back here.
            </EmptyState>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <caption className="sr-only">External API calls</caption>
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Time
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    API and file
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Triggered by
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Origin
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    HTTP
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Time taken
                  </th>
                  <th scope="col" className="px-4 py-2 font-medium">
                    Inputs sent
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {visible.map((log) => (
                  <tr key={log.id} className="align-top hover:bg-paper/60">
                    <td className="px-4 py-2 font-mono text-xs whitespace-nowrap text-muted">
                      {prettyDateTime(log.created_at)}
                    </td>
                    <td className="px-2 py-2">
                      <p className="font-medium text-ink">{log.api_name}</p>
                      <p className="font-mono text-xs text-brand-dark">{log.client_file}</p>
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap">{TRIGGER_LABELS[log.trigger_action] ?? log.trigger_action}</td>
                    <td className="px-2 py-2">
                      {log.cache_hit ? (
                        <Badge tone="ok">
                          <Database className="size-3" aria-hidden />
                          Cache hit
                        </Badge>
                      ) : (
                        <Badge tone="brand">
                          <RadioTower className="size-3" aria-hidden />
                          Live call
                        </Badge>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right font-mono">
                      {log.cache_hit ? (
                        <span className="text-muted">none</span>
                      ) : (
                        <span className={log.status_code >= 400 || log.status_code === 0 ? "font-semibold text-danger" : "text-ok"}>
                          {log.status_code === 0 ? "failed" : log.status_code}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-right font-mono whitespace-nowrap">
                      {log.cache_hit ? <span className="text-muted">0 ms</span> : `${log.duration_ms} ms`}
                    </td>
                    <td className="max-w-md px-4 py-2">
                      <p className="font-mono text-xs break-words text-ink">{log.params}</p>
                      <p className="font-mono text-xs break-all text-muted">{log.endpoint}</p>
                      {log.error_message && <p className="mt-0.5 text-xs break-words text-danger">{log.error_message}</p>}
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

function Total({ label, value }: { label: string; value: number | string }) {
  return (
    <div>
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-mono text-lg font-semibold text-ink">{value}</dd>
    </div>
  );
}
