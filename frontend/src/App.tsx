import { Activity, BedDouble, Compass, Luggage, Plane, ShieldCheck, ShieldOff } from "lucide-react";
import type { ReactNode } from "react";
import { hasFlight, useApp } from "./state/AppContext";
import type { TabId } from "./state/AppContext";
import TripExplorer from "./pages/TripExplorer";
import MyBookings from "./pages/MyBookings";
import HotelsManager from "./pages/HotelsManager";
import FlightTracker from "./pages/FlightTracker";
import ApiInspector from "./pages/ApiInspector";

const TABS: { id: TabId; label: string; icon: ReactNode }[] = [
  { id: "explorer", label: "Trip Explorer", icon: <Compass className="size-4" aria-hidden /> },
  { id: "bookings", label: "My Bookings", icon: <Luggage className="size-4" aria-hidden /> },
  { id: "hotels", label: "Hotels Database", icon: <BedDouble className="size-4" aria-hidden /> },
  { id: "flights", label: "Flights", icon: <Plane className="size-4" aria-hidden /> },
  { id: "inspector", label: "API Inspector", icon: <Activity className="size-4" aria-hidden /> },
];

export default function App() {
  const { tab, setTab, selectedFlight, clientValidation, setClientValidation } = useApp();

  return (
    <div className="min-h-screen">
      <header className="border-b border-line bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 pt-4 pb-3">
          <div>
            <p className="font-display text-2xl leading-tight font-semibold text-ink">Travel Agency Desk</p>
            <p className="text-[13px] text-muted">
              Seven specialised APIs, orchestrated in Go, stored in SQLite.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {hasFlight(selectedFlight) && (
              <button
                type="button"
                onClick={() => setTab("flights")}
                className="flex items-center gap-1.5 rounded-md border border-brand/30 bg-brand-soft px-2.5 py-1.5 text-[13px] text-brand-dark hover:border-brand"
                title="Flight selected in the Flights tab. It is pre-filled when you book a hotel."
              >
                <Plane className="size-3.5" aria-hidden />
                <span className="font-mono">{selectedFlight.flight_number}</span>
                <span>selected</span>
              </button>
            )}

            {/* Defense helper: turn the browser checks off to show the server's own 400 answers. */}
            <label
              className={`flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-[13px] ${
                clientValidation ? "border-line-strong text-ink" : "border-warn/50 bg-warn-soft text-ink"
              }`}
              title="Off: forms are sent without the Zod checks, so the Go backend's HTTP 400 answers become visible."
            >
              {clientValidation ? (
                <ShieldCheck className="size-4 text-ok" aria-hidden />
              ) : (
                <ShieldOff className="size-4 text-warn" aria-hidden />
              )}
              <span>Browser validation</span>
              <input
                type="checkbox"
                className="size-4 accent-brand"
                checked={clientValidation}
                onChange={(event) => setClientValidation(event.target.checked)}
              />
            </label>
          </div>
        </div>

        <nav className="mx-auto max-w-7xl overflow-x-auto px-4" aria-label="Main sections">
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
                  {item.label}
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
        <TabPanel id="inspector" active={tab}>
          <ApiInspector active={tab === "inspector"} />
        </TabPanel>
      </main>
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
