import { useState } from "react";
import { ExternalLink, Globe, Mail, MapPin, Phone } from "lucide-react";
import type { EnrichResult, HotelView } from "../../types";
import { api, errorMessage } from "../../services/api";
import { useI18n } from "../../i18n";
import type { Msg } from "../../i18n";
import { distance, money } from "../../lib/format";
import { Button, EmptyState, Notice, Stars } from "../ui";

/** Cards shown at first, and added by each "Show more". */
export const PAGE_SIZE = 9;

interface HotelListProps {
  hotels: HotelView[];
  onBook: (hotel: HotelView) => void;
  /** Called with the updated hotel after its contact details were looked up. */
  onHotelUpdated: (hotel: HotelView) => void;
}

export function HotelList({ hotels, onBook, onHotelUpdated }: HotelListProps) {
  const { t } = useI18n();
  const [shown, setShown] = useState(PAGE_SIZE);

  if (hotels.length === 0) {
    return <EmptyState title={t("hotels.emptyTitle")}>{t("hotels.emptyText")}</EmptyState>;
  }
  return (
    <>
      <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3" aria-label={t("hotels.title")}>
        {hotels.slice(0, shown).map((hotel) => (
          <HotelCard key={hotel.id} hotel={hotel} onBook={onBook} onHotelUpdated={onHotelUpdated} />
        ))}
      </ul>
      {shown < hotels.length && (
        <div className="mt-6 flex justify-center">
          <Button onClick={() => setShown(shown + PAGE_SIZE)}>{t("common.showMore")}</Button>
        </div>
      )}
    </>
  );
}

function HotelCard({ hotel, onBook, onHotelUpdated }: { hotel: HotelView } & Omit<HotelListProps, "hotels">) {
  const { t, tm } = useI18n();
  const [looking, setLooking] = useState(false);
  const [outcome, setOutcome] = useState<EnrichResult | null>(null);
  const [error, setError] = useState<Msg | null>(null);
  const [imageBroken, setImageBroken] = useState(false);

  // On demand, the backend finds the hotel's official website, reads its
  // contact details and saves them on the hotel.
  const lookUp = async () => {
    setLooking(true);
    setError(null);
    setOutcome(null);
    try {
      const result = await api.hotels.enrich(hotel.id, hotel.enriched_at !== null);
      setOutcome(result);
      onHotelUpdated({ ...hotel, ...result.hotel });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLooking(false);
    }
  };

  const away = distance(hotel.distance_m);

  return (
    <li className="flex flex-col overflow-hidden rounded-2xl border border-line bg-card">
      {hotel.image_url && !imageBroken && (
        <img
          src={hotel.image_url}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setImageBroken(true)}
          className="h-44 w-full object-cover"
        />
      )}

      <div className="flex flex-1 flex-col p-5">
        {away && <p className="eyebrow">{t("hotel.fromCentre", { distance: away })}</p>}
        <h3 className="font-display text-xl leading-snug font-semibold text-ink">
          <bdi>{hotel.name}</bdi>
        </h3>
        <div className="mt-1.5">
          <Stars count={hotel.stars} />
        </div>

        <p className="mt-3 flex items-start gap-1.5 text-sm text-muted">
          <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
          {hotel.address || t("hotel.noAddress")}
        </p>

        {hotel.description && <p className="mt-3 line-clamp-3 text-sm leading-relaxed text-ink">{hotel.description}</p>}

        {(hotel.website || hotel.phone || hotel.email) && (
          <ul className="mt-3 space-y-1 text-sm">
            {hotel.website && (
              <li>
                <a
                  href={hotel.website}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex items-center gap-1.5 text-brand underline-offset-2 hover:underline"
                >
                  <Globe className="size-4" aria-hidden />
                  {t("hotel.website")}
                  <ExternalLink className="size-3 rtl:-scale-x-100" aria-hidden />
                </a>
              </li>
            )}
            {hotel.phone && (
              <li className="flex items-center gap-1.5 text-ink">
                <Phone className="size-4 shrink-0 text-muted" aria-hidden />
                <span dir="ltr">{hotel.phone}</span>
              </li>
            )}
            {hotel.email && (
              <li className="flex items-center gap-1.5 text-ink">
                <Mail className="size-4 shrink-0 text-muted" aria-hidden />
                <span className="break-all" dir="ltr">
                  {hotel.email}
                </span>
              </li>
            )}
          </ul>
        )}

        <div className="mt-3">
          <button
            type="button"
            onClick={lookUp}
            disabled={looking}
            title={t("hotel.enrichHint")}
            className="rounded text-[13px] font-semibold text-brand underline-offset-2 hover:underline disabled:opacity-60"
          >
            {looking ? t("hotel.enriching") : hotel.enriched_at ? t("hotel.enrichAgain") : t("hotel.enrich")}
          </button>
        </div>

        {error && (
          <Notice tone="danger" className="mt-2">
            {tm(error)}
          </Notice>
        )}
        {outcome && <EnrichOutcome outcome={outcome} />}

        {/* The footer stays at the bottom of the card, whatever the card's height. */}
        <div className="mt-auto pt-5">
          <div className="flex items-end justify-between gap-3 border-t border-line pt-4">
            <p>
              <span className="block text-xl font-bold text-ink">{money(hotel.price_per_night)}</span>
              <span className="block text-xs text-muted">{t("hotel.agencyRate")}</span>
            </p>
            <Button variant="primary" onClick={() => onBook(hotel)}>
              {t("hotel.book")}
            </Button>
          </div>
        </div>
      </div>
    </li>
  );
}

/** What a contact-details lookup found, in the user's language. */
export function EnrichOutcome({ outcome, title }: { outcome: EnrichResult; title?: string }) {
  const { tm } = useI18n();
  return (
    <Notice tone={outcome.notice ? "warn" : "ok"} className="mt-2">
      {title && <p className="font-medium">{title}</p>}
      <p>{outcome.steps.map((step) => tm(step)).join(" ")}</p>
      {outcome.notice && <p className="mt-1">{tm(outcome.notice)}</p>}
    </Notice>
  );
}
