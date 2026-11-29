import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { BedDouble, Pencil, Plus, RefreshCw, ScanSearch, Trash2 } from "lucide-react";
import type { Destination, EnrichResult, Hotel, HotelInput } from "../types";
import { api, errorFields, errorMessage } from "../services/api";
import { useApp } from "../state/AppContext";
import { msg, useI18n } from "../i18n";
import type { Key, Msg } from "../i18n";
import { money, prettyDateTime } from "../lib/format";
import { SourceBadge } from "../components/SourceBadge";
import { EnrichOutcome } from "../components/explorer/HotelList";
import {
  Badge,
  Button,
  Card,
  ConfirmButton,
  EmptyState,
  ErrorList,
  Field,
  inputClass,
  invalidClass,
  Modal,
  Notice,
  SectionHeader,
  Stars,
} from "../components/ui";

type Editing = { mode: "create" } | { mode: "edit"; hotel: Hotel };

/** An error about one hotel row: the row's name and what went wrong. */
interface RowError {
  hotel: string;
  message: Msg;
}

export default function HotelsManager({ active }: { active: boolean }) {
  const { dataVersion, bumpDataVersion } = useApp();
  const { t, tp, tm } = useI18n();
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Msg | null>(null);
  const [rowError, setRowError] = useState<RowError | null>(null);

  const [queryText, setQueryText] = useState("");
  const [source, setSource] = useState("");
  const [destinationId, setDestinationId] = useState("");

  const [editing, setEditing] = useState<Editing | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [enrichment, setEnrichment] = useState<EnrichResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [hotelRows, destinationRows] = await Promise.all([
        api.hotels.list({
          q: queryText.trim() || undefined,
          source_api: source || undefined,
          destination_id: destinationId ? Number(destinationId) : undefined,
        }),
        api.destinations(),
      ]);
      setHotels(hotelRows);
      setDestinations(destinationRows);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, [queryText, source, destinationId]);

  // Reload on tab open, on filter change (debounced by 250 ms for typing),
  // and when another tab changed the data.
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [active, dataVersion, load]);

  const enrich = async (hotel: Hotel, force: boolean) => {
    setBusyId(hotel.id);
    setRowError(null);
    setEnrichment(null);
    try {
      const result = await api.hotels.enrich(hotel.id, force);
      setEnrichment(result);
      setHotels((rows) => rows.map((row) => (row.id === hotel.id ? result.hotel : row)));
    } catch (caught) {
      setRowError({ hotel: hotel.name, message: errorMessage(caught) });
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (hotel: Hotel) => {
    setBusyId(hotel.id);
    setRowError(null);
    try {
      await api.hotels.remove(hotel.id);
      setHotels((rows) => rows.filter((row) => row.id !== hotel.id));
      bumpDataVersion();
    } catch (caught) {
      setRowError({ hotel: hotel.name, message: errorMessage(caught) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <Card>
        <SectionHeader
          title={t("hotelsDb.title")}
          icon={<BedDouble className="size-5 text-brand" aria-hidden />}
          description={t("hotelsDb.description")}
          actions={
            <>
              <Button size="sm" onClick={load} loading={loading} icon={<RefreshCw className="size-4" aria-hidden />}>
                {t("common.reload")}
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => setEditing({ mode: "create" })}
                icon={<Plus className="size-4" aria-hidden />}
              >
                {t("hotelsDb.add")}
              </Button>
            </>
          }
        />

        <div className="grid gap-3 border-b border-line px-4 py-3 sm:grid-cols-3">
          <Field label={t("hotelsDb.nameContains")}>
            {({ id }) => (
              <input
                id={id}
                type="search"
                value={queryText}
                onChange={(event) => setQueryText(event.target.value)}
                className={inputClass}
              />
            )}
          </Field>
          <Field label={t("hotelsDb.source")}>
            {({ id }) => (
              <select id={id} value={source} onChange={(event) => setSource(event.target.value)} className={inputClass}>
                <option value="">{t("hotelsDb.allSources")}</option>
                <option value="overpass">Overpass</option>
                <option value="geoapify">Geoapify</option>
                <option value="manual">{t("source.manualLong")}</option>
              </select>
            )}
          </Field>
          <Field label={t("field.destination")}>
            {({ id }) => (
              <select
                id={id}
                value={destinationId}
                onChange={(event) => setDestinationId(event.target.value)}
                className={inputClass}
              >
                <option value="">{t("hotelsDb.allDestinations")}</option>
                {destinations.map((destination) => (
                  <option key={destination.id} value={destination.id}>
                    {destination.name}
                    {t("common.separator")}
                    {destination.country}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>

        {(error || rowError || enrichment) && (
          <div className="space-y-2 px-4 pt-3">
            {error && <Notice tone="danger">{tm(error)}</Notice>}
            {rowError && (
              <Notice tone="danger">
                <span className="font-medium">{rowError.hotel}</span>
                {t("common.colon")}
                {tm(rowError.message)}
              </Notice>
            )}
            {enrichment && (
              <div>
                <EnrichOutcome
                  outcome={enrichment}
                  title={t(enrichment.cached ? "hotelsDb.enrichCached" : "hotelsDb.enrichDone", {
                    hotel: enrichment.hotel.name,
                  })}
                />
                {enrichment.cached && (
                  <Button
                    size="sm"
                    className="mt-2"
                    loading={busyId === enrichment.hotel.id}
                    onClick={() => enrich(enrichment.hotel, true)}
                  >
                    {t("hotelsDb.forceEnrich")}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}

        {hotels.length === 0 && !loading ? (
          <div className="p-4">
            <EmptyState title={t("hotelsDb.emptyTitle")}>{t("hotelsDb.emptyText")}</EmptyState>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <caption className="sr-only">{t("hotelsDb.caption")}</caption>
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  {/* Column names of the SQLite table are kept as they are in the database. */}
                  <th scope="col" className="px-4 py-2 text-start font-medium">
                    <span className="font-mono">id</span>
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-medium">
                    {t("hotelsDb.col.name")}
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-medium">
                    <span className="font-mono">source_api</span>
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-medium">
                    <span className="font-mono">external_id</span>
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-medium">
                    {t("field.destination")}
                  </th>
                  <th scope="col" className="px-2 py-2 text-end font-medium">
                    {t("hotelsDb.col.price")}
                  </th>
                  <th scope="col" className="px-2 py-2 text-start font-medium">
                    {t("hotelsDb.col.enriched")}
                  </th>
                  <th scope="col" className="px-4 py-2 text-end font-medium">
                    {t("hotelsDb.col.actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {hotels.map((hotel) => (
                  <tr key={hotel.id} className="align-top hover:bg-paper/60">
                    <td className="px-4 py-2 font-mono text-muted">{hotel.id}</td>
                    <td className="px-2 py-2">
                      <p className="font-medium text-ink">{hotel.name}</p>
                      <Stars count={hotel.stars} />
                    </td>
                    <td className="px-2 py-2">
                      <SourceBadge source={hotel.source_api} />
                    </td>
                    <td
                      className="max-w-44 truncate px-2 py-2 font-mono text-xs text-muted"
                      dir="ltr"
                      title={hotel.external_id}
                    >
                      {hotel.external_id}
                    </td>
                    <td className="px-2 py-2">{hotel.destination?.name ?? `#${hotel.destination_id}`}</td>
                    <td className="px-2 py-2 text-end font-mono">{money(hotel.price_per_night)}</td>
                    <td className="px-2 py-2">
                      {hotel.enriched_at ? (
                        <Badge tone="ok" title={`enriched_at = ${hotel.enriched_at}`}>
                          {prettyDateTime(hotel.enriched_at)}
                        </Badge>
                      ) : (
                        <Badge>{t("hotelsDb.notEnriched")}</Badge>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex justify-end gap-1.5">
                        <Button
                          size="sm"
                          onClick={() => setEditing({ mode: "edit", hotel })}
                          icon={<Pencil className="size-4" aria-hidden />}
                        >
                          {t("common.edit")}
                        </Button>
                        <Button
                          size="sm"
                          loading={busyId === hotel.id}
                          onClick={() => enrich(hotel, false)}
                          title={t("hotelsDb.enrichHint")}
                          icon={<ScanSearch className="size-4" aria-hidden />}
                        >
                          {t("hotelsDb.enrich")}
                        </Button>
                        <ConfirmButton
                          label={t("common.delete")}
                          confirmLabel={t("common.confirm")}
                          icon={<Trash2 className="size-4" aria-hidden />}
                          onConfirm={() => remove(hotel)}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-line px-4 py-2 text-xs text-muted">
          {tp("unit.row", hotels.length)}
          {t("common.sentenceEnd")} {t("hotelsDb.pricesNote")}
        </p>
      </Card>

      {editing && (
        <HotelFormModal
          editing={editing}
          destinations={destinations}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            bumpDataVersion();
            void load();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Create / edit form
// ---------------------------------------------------------------------------

interface HotelFormModalProps {
  editing: Editing;
  destinations: Destination[];
  onClose: () => void;
  onSaved: () => void;
}

interface FormState {
  name: string;
  destination_id: string;
  address: string;
  lat: string;
  lon: string;
  stars: string;
  price_per_night: string;
  website: string;
  phone: string;
  email: string;
  description: string;
  image_url: string;
}

function initialState(editing: Editing): FormState {
  if (editing.mode === "create") {
    return {
      name: "",
      destination_id: "",
      address: "",
      lat: "",
      lon: "",
      stars: "3",
      price_per_night: "",
      website: "",
      phone: "",
      email: "",
      description: "",
      image_url: "",
    };
  }
  const { hotel } = editing;
  return {
    name: hotel.name,
    destination_id: String(hotel.destination_id),
    address: hotel.address,
    lat: hotel.lat === 0 && hotel.lon === 0 ? "" : String(hotel.lat),
    lon: hotel.lat === 0 && hotel.lon === 0 ? "" : String(hotel.lon),
    stars: String(hotel.stars),
    price_per_night: String(hotel.price_per_night),
    website: hotel.website,
    phone: hotel.phone,
    email: hotel.email,
    description: hotel.description,
    image_url: hotel.image_url,
  };
}

interface TextOptions {
  hint?: string;
  /** Codes, numbers, URLs: monospace and left-to-right in every language. */
  code?: boolean;
  type?: string;
}

function HotelFormModal({ editing, destinations, onClose, onSaved }: HotelFormModalProps) {
  const { t, tp, tm } = useI18n();
  const [form, setForm] = useState<FormState>(() => initialState(editing));
  const [errors, setErrors] = useState<Record<string, Msg>>({});
  const [message, setMessage] = useState<Msg | null>(null);
  const [saving, setSaving] = useState(false);

  const set = (key: keyof FormState) => (value: string) => setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setErrors({});
    setMessage(null);

    const local: Record<string, Msg> = {};
    if (form.name.trim() === "") local.name = msg("hotel.name_required", "name is required");
    if (form.destination_id === "") local.destination_id = msg("hotel.destination_required", "destination is required");
    for (const key of ["lat", "lon", "price_per_night"] as const) {
      if (form[key] !== "" && Number.isNaN(Number(form[key]))) local[key] = msg("number.invalid", "must be a number");
    }
    if (Object.keys(local).length > 0) {
      setErrors(local);
      return;
    }

    const input: HotelInput = {
      name: form.name,
      destination_id: Number(form.destination_id),
      address: form.address,
      stars: Number(form.stars),
      website: form.website,
      phone: form.phone,
      email: form.email,
      description: form.description,
      image_url: form.image_url,
      lat: form.lat === "" ? 0 : Number(form.lat),
      lon: form.lon === "" ? 0 : Number(form.lon),
    };
    // An empty price on creation lets the backend apply the agency base rate.
    if (form.price_per_night !== "") input.price_per_night = Number(form.price_per_night);

    setSaving(true);
    try {
      if (editing.mode === "create") await api.hotels.create(input);
      else await api.hotels.update(editing.hotel.id, input);
      onSaved();
    } catch (caught) {
      const fields = errorFields(caught);
      setErrors(fields);
      if (Object.keys(fields).length === 0) setMessage(errorMessage(caught));
    } finally {
      setSaving(false);
    }
  };

  const text = (key: keyof FormState, label: Key, options: TextOptions = {}) => (
    <Field label={t(label)} error={errors[key]} hint={options.hint}>
      {({ id, describedBy, invalid }) => (
        <input
          id={id}
          type={options.type ?? "text"}
          dir={options.code ? "ltr" : undefined}
          value={form[key]}
          onChange={(event) => set(key)(event.target.value)}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          className={`${inputClass} ${options.code ? "text-start font-mono" : ""} ${invalid ? invalidClass : ""}`}
        />
      )}
    </Field>
  );

  return (
    <Modal
      wide
      title={editing.mode === "create" ? t("hotelForm.addTitle") : t("hotelForm.editTitle", { id: editing.hotel.id })}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>{t("common.close")}</Button>
          <Button type="submit" form="hotel-form" variant="primary" loading={saving}>
            {editing.mode === "create" ? t("hotelForm.insert") : t("hotelForm.update")}
          </Button>
        </>
      }
    >
      <form id="hotel-form" onSubmit={submit} noValidate className="space-y-4">
        {editing.mode === "edit" ? (
          <p className="rounded-md bg-paper px-3 py-2 font-mono text-xs text-muted" dir="ltr">
            source_api = {editing.hotel.source_api} · external_id = {editing.hotel.external_id}
          </p>
        ) : (
          <p className="text-sm text-muted">{t("hotelForm.manualNote")}</p>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {text("name", "field.name")}
          <Field
            label={t("field.destination")}
            error={errors.destination_id}
            hint={destinations.length === 0 ? t("hotelForm.noDestinations") : undefined}
          >
            {({ id, describedBy, invalid }) => (
              <select
                id={id}
                value={form.destination_id}
                onChange={(event) => set("destination_id")(event.target.value)}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                className={`${inputClass} ${invalid ? invalidClass : ""}`}
              >
                <option value="">{t("hotelForm.chooseDestination")}</option>
                {destinations.map((destination) => (
                  <option key={destination.id} value={destination.id}>
                    {destination.name}
                    {t("common.separator")}
                    {destination.country}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("field.stars")} error={errors.stars}>
            {({ id }) => (
              <select id={id} value={form.stars} onChange={(event) => set("stars")(event.target.value)} className={inputClass}>
                <option value="0">{t("hotel.unrated")}</option>
                {[1, 2, 3, 4, 5].map((stars) => (
                  <option key={stars} value={stars}>
                    {tp("unit.star", stars)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {text("price_per_night", "field.price_per_night", {
            code: true,
            hint: editing.mode === "create" ? t("hotelForm.priceHint") : undefined,
          })}
        </div>

        {text("address", "field.address")}

        <div className="grid gap-3 sm:grid-cols-2">
          {text("lat", "field.lat", { code: true, hint: t("hotelForm.coordinatesHint") })}
          {text("lon", "field.lon", { code: true })}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          {text("website", "field.website", { code: true, hint: t("hotelForm.websiteHint") })}
          {text("phone", "field.phone", { code: true })}
          {text("email", "field.email", { code: true, type: "email" })}
        </div>

        <Field label={t("field.description")} error={errors.description}>
          {({ id }) => (
            <textarea
              id={id}
              rows={3}
              value={form.description}
              onChange={(event) => set("description")(event.target.value)}
              className={`${inputClass} h-auto py-2`}
            />
          )}
        </Field>
        {text("image_url", "field.image_url", { code: true })}

        <ErrorList
          errors={errors}
          exclude={[
            "name",
            "destination_id",
            "stars",
            "price_per_night",
            "address",
            "lat",
            "lon",
            "website",
            "phone",
            "email",
            "description",
            "image_url",
          ]}
        />
        {message && <Notice tone="danger">{tm(message)}</Notice>}
      </form>
    </Modal>
  );
}

