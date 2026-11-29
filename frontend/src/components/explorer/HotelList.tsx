import { useState } from "react";
import { BedDouble, ExternalLink, Globe, Mail, MapPin, Phone, ScanSearch } from "lucide-react";
import type { EnrichResult, HotelView } from "../../types";
import { api, errorMessage } from "../../services/api";
import { distance, money, prettyDateTime } from "../../lib/format";
import { SourceBadge } from "../SourceBadge";
import { Badge, Button, EmptyState, Notice, Stars } from "../ui";

interface HotelListProps {
  hotels: HotelView[];
  onBook: (hotel: HotelView) => void;
  /** Called with the updated row after an enrichment. */
  onHotelUpdated: (hotel: HotelView) => void;
}

export function HotelList({ hotels, onBook, onHotelUpdated }: HotelListProps) {
  if (hotels.length === 0) {
    return (
      <div className="p-4">
        <EmptyState title="No hotel found for these filters">
          Widen the radius or lower the rating filter. Hotels added by hand in the Hotels Database tab also appear
          here.
        </EmptyState>
      </div>
    );
  }
  return (
    <ul className="max-h-[34rem] divide-y divide-line overflow-y-auto" aria-label="Hotels">
      {hotels.map((hotel) => (
        <HotelRow key={hotel.id} hotel={hotel} onBook={onBook} onHotelUpdated={onHotelUpdated} />
      ))}
    </ul>
  );
}

function HotelRow({ hotel, onBook, onHotelUpdated }: { hotel: HotelView } & Omit<HotelListProps, "hotels">) {
  const [enriching, setEnriching] = useState(false);
  const [outcome, setOutcome] = useState<EnrichResult | null>(null);
  const [error, setError] = useState("");
  const [imageBroken, setImageBroken] = useState(false);

  // "Enrich info": on demand, the backend runs Tavily (find the official
  // website) then the scraper (read contact details) and updates the row.
  const enrich = async () => {
    setEnriching(true);
    setError("");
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
            <Badge tone="ok" title={`Enriched on ${prettyDateTime(hotel.enriched_at)}`}>
              Enriched
            </Badge>
          )}
        </div>

        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[13px] text-muted">
          <span className="inline-flex items-center gap-1">
            <MapPin className="size-3.5" aria-hidden />
            {hotel.address || "Address not in the source data"}
          </span>
          {hotel.distance_m !== null && <span>{distance(hotel.distance_m)} from the centre</span>}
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
              Website
              <ExternalLink className="size-3" aria-hidden />
            </a>
          )}
          {hotel.phone && (
            <span className="inline-flex items-center gap-1 text-ink">
              <Phone className="size-3.5 text-muted" aria-hidden />
              {hotel.phone}
            </span>
          )}
          {hotel.email && (
            <span className="inline-flex items-center gap-1 text-ink">
              <Mail className="size-3.5 text-muted" aria-hidden />
              {hotel.email}
            </span>
          )}
        </p>

        {error && (
          <Notice tone="danger" className="mt-2">
            {error}
          </Notice>
        )}
        {outcome && (
          <Notice tone={outcome.notice ? "warn" : "ok"} className="mt-2">
            <ol className="list-inside list-decimal">
              {outcome.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            {outcome.notice && <p className="mt-1">{outcome.notice}</p>}
          </Notice>
        )}
      </div>

      <div className="flex shrink-0 flex-row items-center justify-between gap-2 sm:w-40 sm:flex-col sm:items-end sm:justify-start">
        <div className="sm:text-right">
          <p className="font-mono text-lg font-semibold text-accent">{money(hotel.price_per_night)}</p>
          <p
            className="text-xs text-muted"
            title="Set by the agency (base rate by star category, editable in the Hotels Database tab). The APIs do not publish prices."
          >
            agency rate / night
          </p>
        </div>
        <div className="flex gap-2 sm:flex-col sm:items-stretch">
          <Button
            size="sm"
            loading={enriching}
            onClick={enrich}
            icon={<ScanSearch className="size-4" aria-hidden />}
            title="Tavily finds the official website, then the scraper reads its contact details"
          >
            {hotel.enriched_at ? "Enrich again" : "Enrich info"}
          </Button>
          <Button size="sm" variant="primary" onClick={() => onBook(hotel)}>
            Book hotel
          </Button>
        </div>
      </div>
    </li>
  );
}
