import { Activity, BedDouble, Compass, Languages, Luggage, Plane, Radar, ShieldCheck, ShieldOff } from "lucide-react";
import type { ReactNode } from "react";
import { hasFlight, useApp } from "./state/AppContext";
import type { TabId } from "./state/AppContext";
import { LANGUAGES, useI18n } from "./i18n";
import type { Key } from "./i18n";
import TripExplorer from "./pages/TripExplorer";
import MyBookings from "./pages/MyBookings";
import HotelsManager from "./pages/HotelsManager";
import FlightTracker from "./pages/FlightTracker";
import ApiInspector from "./pages/ApiInspector";
import Veille from "./pages/Veille";

const TABS: { id: TabId; label: Key; icon: ReactNode }[] = [
  { id: "explorer", label: "tab.explorer", icon: <Compass className="size-4" aria-hidden /> },
  { id: "bookings", label: "tab.bookings", icon: <Luggage className="size-4" aria-hidden /> },
  { id: "hotels", label: "tab.hotels", icon: <BedDouble className="size-4" aria-hidden /> },
  { id: "flights", label: "tab.flights", icon: <Plane className="size-4" aria-hidden /> },
  { id: "veille", label: "tab.veille", icon: <Radar className="size-4" aria-hidden /> },
  { id: "inspector", label: "tab.inspector", icon: <Activity className="size-4" aria-hidden /> },
];

export default function App() {
  const { tab, setTab, selectedFlight, clientValidation, setClientValidation } = useApp();
  const { t } = useI18n();

  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 pt-4 pb-3">
          <div>
            <p className="font-display text-2xl leading-tight font-semibold text-ink">{t("app.title")}</p>
            <p className="text-[13px] text-muted">{t("app.tagline")}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {hasFlight(selectedFlight) && (
              <button
                type="button"
                onClick={() => setTab("flights")}
                className="flex items-center gap-1.5 rounded-md border border-brand/30 bg-brand-soft px-2.5 py-1.5 text-[13px] text-brand-dark hover:border-brand"
                title={t("app.flightSelectedHint")}
              >
                <Plane className="size-3.5 rtl:-scale-x-100" aria-hidden />
                <span className="font-mono" dir="ltr">
                  {selectedFlight.flight_number}
                </span>
                <span>{t("app.flightSelected")}</span>
              </button>
            )}

            {/* Defense helper: turn the browser checks off to show the server's own 400 answers. */}
            <label
              className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-[13px] ${
                clientValidation ? "border-line-strong text-ink" : "border-warn/50 bg-warn-soft text-ink"
              }`}
              title={t("app.browserValidationHint")}
            >
              {clientValidation ? (
                <ShieldCheck className="size-4 text-ok" aria-hidden />
              ) : (
                <ShieldOff className="size-4 text-warn" aria-hidden />
              )}
              <span>{t("app.browserValidation")}</span>
              <input
                type="checkbox"
                className="size-4 accent-brand"
                checked={clientValidation}
                onChange={(event) => setClientValidation(event.target.checked)}
              />
            </label>

            <LanguageSwitcher />
          </div>
        </div>

        <nav className="mx-auto max-w-7xl overflow-x-auto px-4" aria-label={t("app.mainSections")}>
          <div role="tablist" className="flex gap-1">
            {TABS.map((item) => {
              const active = item.id === tab;
              return (
                <button
                  key={item.id}
                  role="tab"
                  type="button"
                  id={`tab-${item.id}`}
                  aria-selected={active}
                  aria-controls={`panel-${item.id}`}
                  onClick={() => setTab(item.id)}
                  className={`-mb-px flex items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors ${
                    active ? "border-brand text-brand-dark" : "border-transparent text-muted hover:text-ink"
                  }`}
                >
                  {item.icon}
                  {t(item.label)}
                </button>
              );
            })}
          </div>
        </nav>
      </header>

      {/* Every page stays mounted so a search survives a visit to another tab. */}
      <main className="mx-auto max-w-7xl px-4 py-5">
        <TabPanel id="explorer" active={tab}>
          <TripExplorer />
        </TabPanel>
        <TabPanel id="bookings" active={tab}>
          <MyBookings active={tab === "bookings"} />
        </TabPanel>
        <TabPanel id="hotels" active={tab}>
          <HotelsManager active={tab === "hotels"} />
        </TabPanel>
        <TabPanel id="flights" active={tab}>
          <FlightTracker active={tab === "flights"} />
        </TabPanel>
        <TabPanel id="veille" active={tab}>
          <Veille active={tab === "veille"} />
        </TabPanel>
        <TabPanel id="inspector" active={tab}>
          <ApiInspector active={tab === "inspector"} />
        </TabPanel>
      </main>
    </div>
  );
}

/** English / Français / العربية. The choice is remembered in the browser. */
function LanguageSwitcher() {
  const { lang, setLang, t } = useI18n();
  return (
    <div role="radiogroup" aria-label={t("app.language")} className="flex items-center gap-1">
      <Languages className="size-4 text-muted" aria-hidden />
      <div className="flex rounded-md border border-line-strong p-0.5">
        {LANGUAGES.map((item) => {
          const active = item.code === lang;
          return (
            <button
              key={item.code}
              type="button"
              role="radio"
              aria-checked={active}
              lang={item.code}
              title={item.name}
              aria-label={item.name}
              onClick={() => setLang(item.code)}
              className={`min-w-9 rounded px-2 py-1 text-[13px] font-semibold transition-colors ${
                active ? "bg-brand text-white" : "text-muted hover:bg-line/40 hover:text-ink"
              }`}
            >
              {item.short}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TabPanel({ id, active, children }: { id: TabId; active: TabId; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} hidden={id !== active}>
      {children}
    </div>
  );
}
