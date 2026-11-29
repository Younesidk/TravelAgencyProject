import { BedDouble, Compass, Languages, Luggage, Plane } from "lucide-react";
import type { ReactNode } from "react";
import { hasFlight, useApp } from "./state/AppContext";
import type { TabId } from "./state/AppContext";
import { LANGUAGES, useI18n } from "./i18n";
import type { Key } from "./i18n";
import PlanTrip from "./pages/PlanTrip";
import MyBookings from "./pages/MyBookings";
import HotelsManager from "./pages/HotelsManager";
import FlightTracker from "./pages/FlightTracker";
import ServiceStatus from "./pages/ServiceStatus";

/** The pages of the main navigation. The Service status page is linked from the footer. */
const PAGES: { id: TabId; label: Key; icon: ReactNode }[] = [
  { id: "explorer", label: "tab.explorer", icon: <Compass className="size-4" aria-hidden /> },
  { id: "bookings", label: "tab.bookings", icon: <Luggage className="size-4" aria-hidden /> },
  { id: "hotels", label: "tab.hotels", icon: <BedDouble className="size-4" aria-hidden /> },
  { id: "flights", label: "tab.flights", icon: <Plane className="size-4 rtl:-scale-x-100" aria-hidden /> },
];

export default function App() {
  const { tab, setTab, selectedFlight } = useApp();
  const { t } = useI18n();

  return (
    <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-4 sm:px-6">
      <header className="z-40 mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-brand/15 bg-card/95 px-4 py-2.5 shadow-[0_8px_28px_rgba(28,36,33,0.08)] backdrop-blur lg:sticky lg:top-3">
        <button
          type="button"
          onClick={() => setTab("explorer")}
          className="flex items-center gap-2.5 rounded-lg text-start"
          aria-label={t("app.title")}
        >
          <span className="flex size-9 items-center justify-center rounded-xl bg-brand text-white">
            <Compass className="size-5" aria-hidden />
          </span>
          <span className="font-display text-xl leading-none font-semibold text-ink">{t("app.title")}</span>
        </button>

        <nav aria-label={t("app.mainSections")} className="order-last w-full overflow-x-auto lg:order-none lg:w-auto">
          <ul className="flex gap-1">
            {PAGES.map((page) => {
              const current = page.id === tab;
              return (
                <li key={page.id}>
                  <button
                    type="button"
                    aria-current={current ? "page" : undefined}
                    onClick={() => setTab(page.id)}
                    className={`flex min-h-10 items-center gap-2 rounded-xl px-3.5 text-sm font-semibold whitespace-nowrap transition-colors ${
                      current ? "bg-brand text-white" : "text-ink hover:bg-brand-soft hover:text-brand-dark"
                    }`}
                  >
                    {page.icon}
                    {t(page.label)}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="flex items-center gap-2">
          {hasFlight(selectedFlight) && (
            <button
              type="button"
              onClick={() => setTab("flights")}
              className="flex items-center gap-1.5 rounded-full border border-brand/30 bg-brand-soft px-3 py-1.5 text-[13px] text-brand-dark hover:border-brand"
              title={t("app.flightSelectedHint")}
            >
              <Plane className="size-3.5 rtl:-scale-x-100" aria-hidden />
              <span className="font-mono font-semibold" dir="ltr">
                {selectedFlight.flight_number}
              </span>
              <span>{t("app.flightSelected")}</span>
            </button>
          )}
          <LanguageSwitcher />
        </div>
      </header>

      {/* Every page stays mounted so a search survives a visit to another page. */}
      <main className="flex-1 py-6">
        <Page id="explorer" current={tab}>
          <PlanTrip />
        </Page>
        <Page id="bookings" current={tab}>
          <MyBookings active={tab === "bookings"} />
        </Page>
        <Page id="hotels" current={tab}>
          <HotelsManager active={tab === "hotels"} />
        </Page>
        <Page id="flights" current={tab}>
          <FlightTracker active={tab === "flights"} />
        </Page>
        <Page id="status" current={tab}>
          <ServiceStatus active={tab === "status"} />
        </Page>
      </main>

      <footer className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-line py-6 text-[13px] text-muted">
        <p>
          <span className="font-display text-base font-semibold text-ink">{t("app.title")}</span>
          <span className="mx-2" aria-hidden>
            ·
          </span>
          {t("app.tagline")}
        </p>
        <button
          type="button"
          aria-current={tab === "status" ? "page" : undefined}
          onClick={() => setTab("status")}
          className="rounded underline-offset-4 hover:text-ink hover:underline"
        >
          {t("tab.status")}
        </button>
      </footer>
    </div>
  );
}

/** English / Français / العربية. The choice is remembered in the browser. */
function LanguageSwitcher() {
  const { lang, setLang, t } = useI18n();
  return (
    <div role="radiogroup" aria-label={t("app.language")} className="flex items-center gap-1.5">
      <Languages className="size-4 text-muted" aria-hidden />
      <div className="flex rounded-xl border border-line-strong p-0.5">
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
              className={`min-w-9 rounded-lg px-2 py-1 text-[13px] font-semibold transition-colors ${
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

function Page({ id, current, children }: { id: TabId; current: TabId; children: ReactNode }) {
  return <div hidden={id !== current}>{children}</div>;
}
