// State shared between pages: which page is open, the flight picked on the
// Flights page (so it can be added to a booking), and a counter that tells
// lists to reload.

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { FlightFields } from "../types";

/** "status" is the Service status page, reached from the footer. */
export type TabId = "explorer" | "bookings" | "hotels" | "flights" | "status";

export const EMPTY_FLIGHT: FlightFields = {
  flight_number: "",
  return_flight_number: "",
  flight_origin: "",
  flight_destination: "",
  flight_departure_date: "",
  flight_return_date: "",
};

interface AppState {
  tab: TabId;
  setTab: (tab: TabId) => void;

  /** Flight chosen on the Flights page, waiting to be added to a booking. */
  selectedFlight: FlightFields;
  setSelectedFlight: (flight: FlightFields) => void;

  /** Incremented whenever bookings or hotels change, so lists reload. */
  dataVersion: number;
  bumpDataVersion: () => void;
}

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [tab, setCurrentTab] = useState<TabId>("explorer");
  const [selectedFlight, setSelectedFlight] = useState<FlightFields>(EMPTY_FLIGHT);
  const [dataVersion, setDataVersion] = useState(0);

  // A new page starts at its top, like a new page would in any website.
  const setTab = useCallback((next: TabId) => {
    setCurrentTab(next);
    window.scrollTo({ top: 0 });
  }, []);

  const bumpDataVersion = useCallback(() => setDataVersion((version) => version + 1), []);

  const value = useMemo<AppState>(
    () => ({ tab, setTab, selectedFlight, setSelectedFlight, dataVersion, bumpDataVersion }),
    [tab, setTab, selectedFlight, dataVersion, bumpDataVersion],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const state = useContext(AppContext);
  if (!state) throw new Error("useApp must be used inside <AppProvider>");
  return state;
}

export function hasFlight(flight: FlightFields): boolean {
  return flight.flight_number !== "";
}
