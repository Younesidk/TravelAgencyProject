// State shared between tabs: the flight picked in the Flights tab (so it can
// be attached to a booking), a counter that tells lists to reload, and the
// switch that turns browser-side validation off for the defense demo.

import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { FlightFields } from "../types";

export type TabId = "explorer" | "bookings" | "hotels" | "flights" | "veille" | "inspector";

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

  /** Flight chosen in the Flights tab, waiting to be attached to a booking. */
  selectedFlight: FlightFields;
  setSelectedFlight: (flight: FlightFields) => void;

  /** Incremented whenever bookings or hotels change, so lists reload. */
  dataVersion: number;
  bumpDataVersion: () => void;

  /**
   * When false, forms skip the Zod checks and send the data as typed, which
   * shows that the Go backend rejects invalid dates on its own (HTTP 400).
   */
  clientValidation: boolean;
  setClientValidation: (enabled: boolean) => void;
}

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const [tab, setTab] = useState<TabId>("explorer");
  const [selectedFlight, setSelectedFlight] = useState<FlightFields>(EMPTY_FLIGHT);
  const [dataVersion, setDataVersion] = useState(0);
  const [clientValidation, setClientValidation] = useState(true);

  const bumpDataVersion = useCallback(() => setDataVersion((version) => version + 1), []);

  const value = useMemo<AppState>(
    () => ({
      tab,
      setTab,
      selectedFlight,
      setSelectedFlight,
      dataVersion,
      bumpDataVersion,
      clientValidation,
      setClientValidation,
    }),
    [tab, selectedFlight, dataVersion, bumpDataVersion, clientValidation],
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
