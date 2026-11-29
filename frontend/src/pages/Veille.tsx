import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Download, ExternalLink, Landmark, Newspaper, Radar, RefreshCw, Users } from "lucide-react";
import type { FeedItemView, FeedKey, FeedView, PageStatus, VeilleReport, WatchedPage, WatchGroup } from "../types";
import { api, errorMessage } from "../services/api";
import { useI18n } from "../i18n";
import type { Key, Msg } from "../i18n";
import { number, prettyDate, prettyDateTime } from "../lib/format";
import { Badge, Button, Card, EmptyState, Notice, SectionHeader, Spinner } from "../components/ui";
import type { Tone } from "../components/ui";
import { dinars } from "../components/DzdPrice";

// The strategic watch of the agency: public pages followed for changes,
// news and public posts, and the Bank of Algeria exchange rate. Everything
// is collected by the backend (every hour, or with the "Check now" button)
// and read here from SQLite: opening the tab calls no outside service.

const WATCHES: { group: WatchGroup; feed?: FeedKey; number: string; title: Key; question: Key; focus: Key }[] = [
  { group: "technologie", feed: "technologie", number: "01", title: "veille.tech.title", question: "veille.tech.question", focus: "veille.tech.focus" },
  { group: "concurrence", number: "02", title: "veille.competition.title", question: "veille.competition.question", focus: "veille.competition.focus" },
  { group: "commerciale", feed: "commerciale", number: "03", title: "veille.commercial.title", question: "veille.commercial.question", focus: "veille.commercial.focus" },
  { group: "societale", feed: "societale", number: "04", title: "veille.societal.title", question: "veille.societal.question", focus: "veille.societal.focus" },
];

const STATUS: Record<PageStatus, { label: Key; tone: Tone }> = {
  new: { label: "veille.status.new", tone: "brand" },
  unchanged: { label: "veille.status.unchanged", tone: "ok" },
  changed: { label: "veille.status.changed", tone: "warn" },
  error: { label: "veille.status.error", tone: "danger" },
};

type Translate = (key: Key, params?: Record<string, string | number>) => string;

export default function Veille({ active }: { active: boolean }) {
  const { t, tm } = useI18n();
  const [report, setReport] = useState<VeilleReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<Msg | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setReport(await api.veille.report());
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  // While the hourly run is in progress, look again every few seconds.
  useEffect(() => {
    if (!active || !report?.running || refreshing) return;
    const timer = window.setTimeout(() => void load(), 5000);
    return () => window.clearTimeout(timer);
  }, [active, report, refreshing, load]);

  const refresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      setReport(await api.veille.refresh());
    } catch (caught) {
      setError(errorMessage(caught));
      void load();
    } finally {
      setRefreshing(false);
    }
  };

  const pages = useMemo(() => report?.pages ?? [], [report]);
  const toReview = pages.filter((page) => page.status === "changed" || page.status === "error");
  const unavailableFeeds = report ? Object.values(report.feeds).filter((feed) => feed.status === "error").length : 0;
  const neverChecked = report !== null && report.checked_at === null;
  const busy = refreshing || Boolean(report?.running);

  return (
    <div className="space-y-5">
      <Card>
        <SectionHeader
          title={t("veille.title")}
          icon={<Radar className="size-5 text-brand" aria-hidden />}
          description={t("veille.description")}
          actions={
            <>
              <Button size="sm" variant="primary" loading={busy} onClick={refresh} icon={<RefreshCw className="size-4" aria-hidden />}>
                {busy ? t("veille.refreshing") : t("veille.refresh")}
              </Button>
              <a
                href={api.veille.exportUrl}
                download
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-line-strong bg-card px-2.5 text-[13px] font-medium text-ink hover:border-brand hover:text-brand"
              >
                <Download className="size-4" aria-hidden />
                {t("veille.export")}
              </a>
            </>
          }
        />
        <div className="px-4 py-3">
          {error && <Notice tone="danger">{tm(error)}</Notice>}
          {loading && !report && <Spinner label={t("veille.loading")} />}
          {report && (
            <>
              <p className="text-[13px] text-muted">
                {report.checked_at ? t("veille.lastCheck", { date: prettyDateTime(report.checked_at) }) : t("veille.neverChecked")}
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label={t("veille.stat.pages")} value={number(pages.length)} />
                <Stat label={t("veille.stat.changed")} value={number(pages.filter((page) => page.status === "changed").length)} />
                <Stat
                  label={t("veille.stat.unavailable")}
                  value={number(pages.filter((page) => page.status === "error").length + unavailableFeeds)}
                />
                <Stat
                  label={t("veille.stat.rate")}
                  value={report.rate ? dinars(report.rate.rate) : "–"}
                  hint={report.rate ? t("veille.rateOf", { date: prettyDate(report.rate.date) }) : undefined}
                />
              </dl>
            </>
          )}
        </div>
      </Card>

      {report && !neverChecked && (
        <>
          {/* The four watches of the course */}
          <div className="grid gap-5 md:grid-cols-2">
            {WATCHES.map((watch) => (
              <WatchCard
                key={watch.group}
                watch={watch}
                pages={pages.filter((page) => page.group === watch.group)}
                feed={watch.feed ? report.feeds[watch.feed] : undefined}
              />
            ))}
          </div>

          {/* What changed or failed */}
          <Card>
            <SectionHeader title={t("veille.review.title")} description={t("veille.review.description")} />
            {toReview.length === 0 && report.changes.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted">{t("veille.review.none")}</p>
            ) : (
              <ul className="divide-y divide-line">
                {toReview.map((page) => (
                  <li key={page.id} className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
                    <StatusBadge page={page} />
                    <ExternalTitle url={page.url}>{page.name}</ExternalTitle>
                    {page.error && <span className="text-[13px] text-muted">{pageError(page.error, t)}</span>}
                  </li>
                ))}
                {report.changes.map((change) => (
                  <li key={`${change.url}-${change.detected_at}`} className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm">
                    <span className="text-xs text-muted">{prettyDateTime(change.detected_at)}</span>
                    <span className="text-muted">{t("veille.review.changedOn")}</span>
                    <ExternalTitle url={change.url}>{change.name}</ExternalTitle>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <FeedCard
              title={t("veille.media.title")}
              description={t("veille.media.description")}
              icon={<Newspaper className="size-5 text-brand" aria-hidden />}
              feed={report.feeds.media}
            />
            <FeedCard
              title={t("veille.social.title")}
              description={t("veille.social.description")}
              icon={<Users className="size-5 text-brand" aria-hidden />}
              feed={report.feeds.social}
            />
          </div>

          {/* Every watched page */}
          <Card>
            <SectionHeader
              title={t("veille.pages.title")}
              icon={<Landmark className="size-5 text-brand" aria-hidden />}
              description={t("veille.pages.description")}
            />
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <caption className="sr-only">{t("veille.pages.title")}</caption>
                <thead className="border-b border-line text-xs text-muted">
                  <tr>
                    <th scope="col" className="px-4 py-2 text-start font-medium">
                      {t("veille.col.page")}
                    </th>
                    <th scope="col" className="px-2 py-2 text-start font-medium">
                      {t("veille.col.watch")}
                    </th>
                    <th scope="col" className="px-2 py-2 text-start font-medium">
                      {t("veille.col.state")}
                    </th>
                    <th scope="col" className="px-4 py-2 text-start font-medium">
                      {t("veille.col.lastChange")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {pages.map((page) => (
                    <tr key={page.id} className="align-top hover:bg-paper/60">
                      <td className="px-4 py-2">
                        <ExternalTitle url={page.url}>{page.name}</ExternalTitle>
                        <p className="text-xs text-muted">{page.kind}</p>
                      </td>
                      <td className="px-2 py-2">{t(WATCHES.find((watch) => watch.group === page.group)?.title ?? "veille.tech.title")}</td>
                      <td className="px-2 py-2">
                        <StatusBadge page={page} />
                        {page.error && <p className="mt-0.5 text-xs text-muted">{pageError(page.error, t)}</p>}
                      </td>
                      <td className="px-4 py-2 text-xs text-muted">
                        {page.changed_at ? prettyDateTime(page.changed_at) : t("veille.noChangeYet")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <ul className="space-y-1 text-xs text-muted">
            <li>{t("veille.note.signals")}</li>
            <li>{t("veille.note.filter")}</li>
            {report.rate && (
              <li>
                {t("veille.note.rate", { date: prettyDate(report.rate.date) })}{" "}
                <a href={report.rate.source} target="_blank" rel="noreferrer noopener" className="text-brand underline-offset-2 hover:underline">
                  {t("veille.note.rateSource")}
                </a>
              </li>
            )}
          </ul>
        </>
      )}

      {neverChecked && <EmptyState title={t("veille.empty.title")}>{t("veille.empty.text")}</EmptyState>}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-md border border-line bg-paper/60 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="font-mono text-xl font-semibold text-ink" dir="ltr">
        {value}
      </dd>
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

function StatusBadge({ page }: { page: WatchedPage }) {
  const { t } = useI18n();
  if (!page.status) return <Badge>{t("veille.status.pending")}</Badge>;
  const status = STATUS[page.status];
  return <Badge tone={status.tone}>{t(status.label)}</Badge>;
}

/** The reason a page could not be read, in the user's language. */
function pageError(error: string, t: Translate): string {
  if (error.startsWith("HTTP ")) return t("veille.error.http", { status: error.slice(5) });
  const known: Record<string, Key> = {
    timeout: "veille.error.timeout",
    content_too_short: "veille.error.short",
    unreachable: "veille.error.unreachable",
  };
  return known[error] ? t(known[error]) : error;
}

function ExternalTitle({ url, children }: { url: string; children: ReactNode }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer noopener"
      className="inline-flex items-center gap-1 font-medium text-ink underline-offset-2 hover:text-brand hover:underline"
    >
      <bdi>{children}</bdi>
      <ExternalLink className="size-3 shrink-0 text-muted rtl:-scale-x-100" aria-hidden />
    </a>
  );
}

function WatchCard({ watch, pages, feed }: { watch: (typeof WATCHES)[number]; pages: WatchedPage[]; feed?: FeedView }) {
  const { t, tp } = useI18n();
  const changed = pages.filter((page) => page.status === "changed").length;
  const failed = pages.filter((page) => page.status === "error").length;
  // Pages that need a look first, otherwise the first pages of the group.
  const priority = pages.filter((page) => page.status === "changed" || page.status === "error" || page.status === "new");
  const shownPages = (priority.length > 0 ? priority : pages).slice(0, 3);

  return (
    <Card className="flex flex-col p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-display text-3xl font-semibold text-accent" dir="ltr">
          {watch.number}
        </span>
        <span className="flex flex-wrap gap-1">
          <Badge>{tp("veille.pagesCount", pages.length)}</Badge>
          {changed > 0 && <Badge tone="warn">{tp("veille.changedCount", changed)}</Badge>}
          {failed > 0 && <Badge tone="danger">{tp("veille.failedCount", failed)}</Badge>}
          {feed && <Badge tone="brand">{tp("veille.articlesCount", feed.items.length)}</Badge>}
        </span>
      </div>
      <h3 className="mt-2 font-display text-xl font-semibold text-ink">{t(watch.title)}</h3>
      <p className="font-medium text-ink">{t(watch.question)}</p>
      <p className="text-sm text-muted">{t(watch.focus)}</p>

      <div className="mt-3 flex-1 space-y-3 border-t border-line pt-3">
        {feed && feed.items.length > 0 && (
          <div>
            <p className="text-xs font-semibold text-muted">{t("veille.latestArticles")}</p>
            <ul className="mt-1 space-y-1.5">
              {feed.items.slice(0, 2).map((item) => (
                <FeedLine key={item.url} item={item} />
              ))}
            </ul>
          </div>
        )}
        {feed?.status === "error" && <p className="text-xs text-warn">{t("veille.feedDown")}</p>}
        <div>
          <p className="text-xs font-semibold text-muted">{t("veille.watchedPages")}</p>
          <ul className="mt-1 space-y-1 text-sm">
            {shownPages.map((page) => (
              <li key={page.id} className="flex flex-wrap items-center gap-1.5">
                <StatusBadge page={page} />
                <ExternalTitle url={page.url}>{page.name}</ExternalTitle>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Card>
  );
}

function FeedLine({ item }: { item: FeedItemView }) {
  const { t } = useI18n();
  return (
    <li className="text-sm">
      <a href={item.url} target="_blank" rel="noreferrer noopener" className="text-ink underline-offset-2 hover:text-brand hover:underline">
        <bdi>{item.title}</bdi>
      </a>
      <span className="block text-xs text-muted">
        <bdi>{item.source}</bdi> · {prettyDate(item.published_at.slice(0, 10))}
        {item.is_new && (
          <>
            {" "}
            <Badge tone="accent">{t("veille.new")}</Badge>
          </>
        )}
      </span>
    </li>
  );
}

function FeedCard({ title, description, icon, feed }: { title: string; description: string; icon: ReactNode; feed: FeedView }) {
  const { t } = useI18n();
  return (
    <Card>
      <SectionHeader title={title} icon={icon} description={description} />
      <div className="space-y-2 px-4 py-3">
        {feed.status === "error" && <p className="text-xs text-warn">{t("veille.feedDown")}</p>}
        {feed.items.length === 0 ? (
          <p className="text-sm text-muted">{t("veille.feedEmpty")}</p>
        ) : (
          <ul className="space-y-2.5">
            {feed.items.map((item) => (
              <FeedLine key={item.url} item={item} />
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
