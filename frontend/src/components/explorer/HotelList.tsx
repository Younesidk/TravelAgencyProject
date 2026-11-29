import { useState } from "react";
import { BedDouble, ExternalLink, Globe, Mail, MapPin, Phone, ScanSearch } from "lucide-react";
import type { EnrichResult, HotelView } from "../../types";
import { api, errorMessage } from "../../services/api";
import { useI18n } from "../../i18n";
import type { Msg } from "../../i18n";
import { distance, money, prettyDateTime } from "../../lib/format";
import { SourceBadge } from "../SourceBadge";
import { Badge, Button, EmptyState, Notice, Stars } from "../ui";
import { DzdPrice } from "../DzdPrice";

interface HotelListProps {
  hotels: HotelView[];
  onBook: (hotel: HotelView) => void;
  /** Called with the updated row after an enrichment. */
  onHotelUpdated: (hotel: HotelView) => void;
}

export function HotelList({ hotels, onBook, onHotelUpdated }: HotelListProps) {
  const { t } = useI18n();
  if (hotels.length === 0) {
    return (
      <div className="p-4">
        <EmptyState title={t("hotels.emptyTitle")}>{t("hotels.emptyText")}</EmptyState>
      </div>
    );
  }
  return (
    <ul className="max-h-[34rem] divide-y divide-line overflow-y-auto" aria-label={t("hotels.title")}>
      {hotels.map((hotel) => (
        <HotelRow key={hotel.id} hotel={hotel} onBook={onBook} onHotelUpdated={onHotelUpdated} />
      ))}
    </ul>
  );
}

function HotelRow({ hotel, onBook, onHotelUpdated }: { hotel: HotelView } & Omit<HotelListProps, "hotels">) {
  const { t, tm } = useI18n();
  const [enriching, setEnriching] = useState(false);
  const [outcome, setOutcome] = useState<EnrichResult | null>(null);
  const [error, setError] = useState<Msg | null>(null);
  const [imageBroken, setImageBroken] = useState(false);

  // "Enrich info": on demand, the backend runs Tavily (find the official
  // website) then the scraper (read contact details) and updates the row.
  const enrich = async () => {
    setEnriching(true);
    setError(null);
    setOutcome(null);
    try {
      const result = await api.hotels.enrich(hotel.id, hotel.enriched_at !== null);
      setOutcome(result);
      onHotelUpdated({ ...hotel, ...result.hotel });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setEnriching(false);
    }
  };

  const away = distance(hotel.distance_m);

  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row">
      {hotel.image_url && !imageBroken ? (
        <img
          src={hotel.image_url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImageBroken(true)}
          className="h-24 w-full shrink-0 rounded-md border border-line object-cover sm:w-32"
        />
      ) : (
        <div className="hidden h-24 w-32 shrink-0 items-center justify-center rounded-md border border-line bg-paper text-line-strong sm:flex">
          <BedDouble className="size-8" aria-hidden />
        </div>
      )}

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h4 className="font-semibold text-ink">{hotel.name}</h4>
          <Stars count={hotel.stars} />
          <SourceBadge source={hotel.source_api} servedFrom={hotel.served_from} />
          {hotel.enriched_at && (
            <Badge tone="ok" title={t("hotel.enrichedOn", { date: prettyDateTime(hotel.enriched_at) })}>
              {t("hotel.enriched")}
            </Badge>
          )}
        </div>

        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] text-muted">
          <span className="inline-flex items-center gap-1">
            <MapPin className="size-3.5" aria-hidden />
            {hotel.address || t("hotel.noAddress")}
          </span>
          {away && <span>{t("hotel.fromCentre", { distance: away })}</span>}
        </p>

        {hotel.description && <p className="mt-1.5 line-clamp-2 text-sm text-ink">{hotel.description}</p>}

        <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px]">
          {hotel.website && (
            <a
              href={hotel.website}
              target="_blank"
              rel="noreferrer noopener"
              className="inline-flex items-center gap-1 text-brand underline-offset-2 hover:underline"
            >
              <Globe className="size-3.5" aria-hidden />
              {t("hotel.website")}
              <ExternalLink className="size-3 rtl:-scale-x-100" aria-hidden />
            </a>
          )}
          {hotel.phone && (
            <span className="inline-flex items-center gap-1 text-ink">
              <Phone className="size-3.5 text-muted" aria-hidden />
              <span dir="ltr">{hotel.phone}</span>
            </span>
          )}
          {hotel.email && (
            <span className="inline-flex items-center gap-1 text-ink">
              <Mail className="size-3.5 text-muted" aria-hidden />
              <span dir="ltr">{hotel.email}</span>
            </span>
          )}
        </p>

        {error && (
          <Notice tone="danger" className="mt-2">
            {tm(error)}
          </Notice>
        )}
        {outcome && <EnrichOutcome outcome={outcome} />}
      </div>

      <div className="flex shrink-0 flex-row items-center justify-between gap-2 sm:w-40 sm:flex-col sm:items-end sm:justify-start">
        <div className="sm:text-end">
          <p className="font-mono text-lg font-semibold text-accent">{money(hotel.price_per_night)}</p>
          <DzdPrice eur={hotel.price_per_night} />
          <p className="text-xs text-muted" title={t("hotel.agencyRateHint")}>
            {t("hotel.agencyRate")}
          </p>
        </div>
        <div className="flex gap-2 sm:flex-col sm:items-stretch">
          <Button
            size="sm"
            loading={enriching}
            onClick={enrich}
            icon={<ScanSearch className="size-4" aria-hidden />}
            title={t("hotel.enrichHint")}
          >
            {hotel.enriched_at ? t("hotel.enrichAgain") : t("hotel.enrich")}
          </Button>
          <Button size="sm" variant="primary" onClick={() => onBook(hotel)}>
            {t("hotel.book")}
          </Button>
        </div>
      </div>
    </li>
  );
}

/** The steps of an enrichment (Tavily, scraper, cache), in the user's language. */
export function EnrichOutcome({ outcome, title }: { outcome: EnrichResult; title?: string }) {
  const { tm } = useI18n();
  return (
    <Notice tone={outcome.notice ? "warn" : "ok"} className="mt-2">
      {title && <p className="font-medium">{title}</p>}
      <ol className="list-inside list-decimal">
        {outcome.steps.map((step, index) => (
          <li key={`${step.code}-${index}`}>{tm(step)}</li>
        ))}
      </ol>
      {outcome.notice && <p className="mt-1">{tm(outcome.notice)}</p>}
    </Notice>
  );
}
