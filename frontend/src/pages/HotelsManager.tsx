import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { BedDouble, Pencil, Plus, RefreshCw, ScanSearch, Trash2 } from "lucide-react";
import type { Destination, EnrichResult, Hotel, HotelInput } from "../types";
import { api, errorFields, errorMessage } from "../services/api";
import { useApp } from "../state/AppContext";
import { money, prettyDateTime } from "../lib/format";
import { SourceBadge } from "../components/SourceBadge";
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

export default function HotelsManager({ active }: { active: boolean }) {
  const { dataVersion, bumpDataVersion } = useApp();
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [destinations, setDestinations] = useState<Destination[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [queryText, setQueryText] = useState("");
  const [source, setSource] = useState("");
  const [destinationId, setDestinationId] = useState("");

  const [editing, setEditing] = useState<Editing | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [enrichment, setEnrichment] = useState<EnrichResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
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
    setError("");
    setEnrichment(null);
    try {
      const result = await api.hotels.enrich(hotel.id, force);
      setEnrichment(result);
      setHotels((rows) => rows.map((row) => (row.id === hotel.id ? result.hotel : row)));
    } catch (caught) {
      setError(`${hotel.name}: ${errorMessage(caught)}`);
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (hotel: Hotel) => {
    setBusyId(hotel.id);
    setError("");
    try {
      await api.hotels.remove(hotel.id);
      setHotels((rows) => rows.filter((row) => row.id !== hotel.id));
      bumpDataVersion();
    } catch (caught) {
      setError(`${hotel.name}: ${errorMessage(caught)}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <Card>
        <SectionHeader
          title="Hotels Database"
          icon={<BedDouble className="size-5 text-brand" aria-hidden />}
          description={
            <>
              Direct view of the SQLite <span className="font-mono">hotels</span> table. Each row has an internal{" "}
              <span className="font-mono">id</span> and the unique pair{" "}
              <span className="font-mono">(source_api, external_id)</span> that prevents duplicates when the APIs are
              queried again.
            </>
          }
          actions={
            <>
              <Button size="sm" onClick={load} loading={loading} icon={<RefreshCw className="size-4" aria-hidden />}>
                Reload
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => setEditing({ mode: "create" })}
                icon={<Plus className="size-4" aria-hidden />}
              >
                Add hotel
              </Button>
            </>
          }
        />

        <div className="grid gap-3 border-b border-line px-4 py-3 sm:grid-cols-3">
          <Field label="Name contains">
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
          <Field label="Source">
            {({ id }) => (
              <select id={id} value={source} onChange={(event) => setSource(event.target.value)} className={inputClass}>
                <option value="">All sources</option>
                <option value="overpass">Overpass</option>
                <option value="geoapify">Geoapify</option>
                <option value="manual">Agency (manual)</option>
              </select>
            )}
          </Field>
          <Field label="Destination">
            {({ id }) => (
              <select
                id={id}
                value={destinationId}
                onChange={(event) => setDestinationId(event.target.value)}
                className={inputClass}
              >
                <option value="">All destinations</option>
                {destinations.map((destination) => (
                  <option key={destination.id} value={destination.id}>
                    {destination.name}, {destination.country}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>

        {(error || enrichment) && (
          <div className="space-y-2 px-4 pt-3">
            {error && <Notice tone="danger">{error}</Notice>}
            {enrichment && (
              <Notice tone={enrichment.notice ? "warn" : "ok"}>
                <p className="font-medium">
                  {enrichment.hotel.name}: {enrichment.cached ? "served from SQLite" : "enrichment finished"}
                </p>
                <ol className="list-inside list-decimal">
                  {enrichment.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                {enrichment.notice && <p className="mt-1">{enrichment.notice}</p>}
                {enrichment.cached && (
                  <Button
                    size="sm"
                    className="mt-2"
                    loading={busyId === enrichment.hotel.id}
                    onClick={() => enrich(enrichment.hotel, true)}
                  >
                    Ignore the cache and call the APIs again
                  </Button>
                )}
              </Notice>
            )}
          </div>
        )}

        {hotels.length === 0 && !loading ? (
          <div className="p-4">
            <EmptyState title="No hotel in the database for these filters">
              Hotels are stored when a city is searched in Trip Explorer. You can also add one by hand.
            </EmptyState>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Hotels stored in SQLite</caption>
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2 font-medium">
                    id
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Name
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    source_api
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    external_id
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Destination
                  </th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">
                    Price / night
                  </th>
                  <th scope="col" className="px-2 py-2 font-medium">
                    Enriched
                  </th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">
                    Actions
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
                    <td className="max-w-44 truncate px-2 py-2 font-mono text-xs text-muted" title={hotel.external_id}>
                      {hotel.external_id}
                    </td>
                    <td className="px-2 py-2">{hotel.destination?.name ?? `#${hotel.destination_id}`}</td>
                    <td className="px-2 py-2 text-right font-mono">{money(hotel.price_per_night)}</td>
                    <td className="px-2 py-2">
                      {hotel.enriched_at ? (
                        <Badge tone="ok" title={`enriched_at = ${hotel.enriched_at}`}>
                          {prettyDateTime(hotel.enriched_at)}
                        </Badge>
                      ) : (
                        <Badge>Not enriched</Badge>
                      )}
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex justify-end gap-1.5">
                        <Button
                          size="sm"
                          onClick={() => setEditing({ mode: "edit", hotel })}
                          icon={<Pencil className="size-4" aria-hidden />}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          loading={busyId === hotel.id}
                          onClick={() => enrich(hotel, false)}
                          title="Tavily + scraper. If the hotel was enriched recently, the answer comes from SQLite."
                          icon={<ScanSearch className="size-4" aria-hidden />}
                        >
                          Enrich
                        </Button>
                        <ConfirmButton
                          label="Delete"
                          confirmLabel="Confirm"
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
          {hotels.length} row{hotels.length === 1 ? "" : "s"}. Prices are agency rates: the APIs do not publish them, so
          a new hotel starts at the agency's base rate for its star category and can be edited here.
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

function HotelFormModal({ editing, destinations, onClose, onSaved }: HotelFormModalProps) {
  const [form, setForm] = useState<FormState>(() => initialState(editing));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  const set = (key: keyof FormState) => (value: string) => setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setErrors({});
    setMessage("");

    const local: Record<string, string> = {};
    if (form.name.trim() === "") local.name = "name is required";
    if (form.destination_id === "") local.destination_id = "destination is required";
    for (const key of ["lat", "lon", "price_per_night"] as const) {
      if (form[key] !== "" && Number.isNaN(Number(form[key]))) local[key] = "must be a number";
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

  const text = (key: keyof FormState, label: string, options: { hint?: string; mono?: boolean; type?: string } = {}) => (
    <Field label={label} error={errors[key]} hint={options.hint}>
      {({ id, describedBy, invalid }) => (
        <input
          id={id}
          type={options.type ?? "text"}
          value={form[key]}
          onChange={(event) => set(key)(event.target.value)}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          className={`${inputClass} ${options.mono ? "font-mono" : ""} ${invalid ? invalidClass : ""}`}
        />
      )}
    </Field>
  );

  return (
    <Modal
      wide
      title={editing.mode === "create" ? "Add a hotel" : `Edit hotel #${editing.hotel.id}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button type="submit" form="hotel-form" variant="primary" loading={saving}>
            {editing.mode === "create" ? "Insert row" : "Update row"}
          </Button>
        </>
      }
    >
      <form id="hotel-form" onSubmit={submit} noValidate className="space-y-4">
        {editing.mode === "edit" ? (
          <p className="rounded-md bg-paper px-3 py-2 font-mono text-xs text-muted">
            source_api = {editing.hotel.source_api} · external_id = {editing.hotel.external_id}
          </p>
        ) : (
          <p className="text-sm text-muted">
            The row is stored with <span className="font-mono">source_api = manual</span> and a generated{" "}
            <span className="font-mono">external_id</span>.
          </p>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          {text("name", "Name")}
          <Field
            label="Destination"
            error={errors.destination_id}
            hint={destinations.length === 0 ? "Search a city in Trip Explorer first: destinations are created there." : undefined}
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
                <option value="">Choose a destination</option>
                {destinations.map((destination) => (
                  <option key={destination.id} value={destination.id}>
                    {destination.name}, {destination.country}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Stars" error={errors.stars}>
            {({ id }) => (
              <select id={id} value={form.stars} onChange={(event) => set("stars")(event.target.value)} className={inputClass}>
                <option value="0">Unrated</option>
                {[1, 2, 3, 4, 5].map((stars) => (
                  <option key={stars} value={stars}>
                    {stars}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {text("price_per_night", "Price per night (EUR)", {
            mono: true,
            hint: editing.mode === "create" ? "Leave empty to use the agency base rate for the star category." : undefined,
          })}
        </div>

        {text("address", "Address")}

        <div className="grid gap-3 sm:grid-cols-2">
          {text("lat", "Latitude", { mono: true, hint: "Needed for distances and routes." })}
          {text("lon", "Longitude", { mono: true })}
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          {text("website", "Website", { hint: "Used by “Enrich”." })}
          {text("phone", "Phone")}
          {text("email", "E-mail", { type: "email" })}
        </div>

        <Field label="Description" error={errors.description}>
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
        {text("image_url", "Image URL")}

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
        {message && <Notice tone="danger">{message}</Notice>}
      </form>
    </Modal>
  );
}
