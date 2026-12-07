"use client";

/**
 * TelemetryProvider: starts the telemetry source once for the whole app and
 * shares the store with every component through React context.
 *
 * It sits in the root layout, so the simulation keeps running (and history
 * keeps building) while you move between pages.
 *
 * Components read data with the `useTelemetry()` hook:
 *
 *   const { store, running, togglePause } = useTelemetry();
 *   const tables = store.getTables();
 *
 * Incidents (lib/incidents) are fed from the same source and read with
 * `useIncidents()`:
 *
 *   const { incidentStore } = useIncidents();
 *   const list = incidentStore.getIncidents();
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { WorkerTelemetrySource } from "@/lib/sim/source";
import type { TelemetrySource } from "@/lib/sim/types";
import { IncidentStore } from "@/lib/incidents/store";
import { TelemetryStore } from "./store";

interface TelemetryContextValue {
  store: TelemetryStore;
  incidents: IncidentStore;
  source: React.RefObject<TelemetrySource | null>;
}

const TelemetryContext = createContext<TelemetryContextValue | null>(null);

export function TelemetryProvider({ children }: { children: React.ReactNode }) {
  // One store for the lifetime of the page.
  const [store] = useState(() => new TelemetryStore());
  const [incidents] = useState(() => new IncidentStore());
  const sourceRef = useRef<TelemetrySource | null>(null);

  useEffect(() => {
    // >>> To use real data, replace this line with e.g. new WebSocketTelemetrySource(url) <<<
    const source: TelemetrySource = new WorkerTelemetrySource();

    // Restore saved incidents before any new data arrives.
    incidents.load();

    const unsubscribe = source.subscribe(store.handleEvent);
    const unsubscribeIncidents = source.subscribe(incidents.handleEvent);
    source.start();
    sourceRef.current = source;

    // Save incidents when the tab is hidden or closed.
    const onHide = () => incidents.flush();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);

    // Clean up when the app unmounts (also runs in development "strict mode",
    // where React mounts twice on purpose; the backfill resets the store).
    return () => {
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
      unsubscribeIncidents();
      unsubscribe();
      source.stop();
      sourceRef.current = null;
    };
  }, [store, incidents]);

  return (
    <TelemetryContext.Provider value={{ store, incidents, source: sourceRef }}>{children}</TelemetryContext.Provider>
  );
}

/**
 * Access live telemetry from any client component. The component re-renders
 * every time new data arrives (once per second).
 */
export function useTelemetry() {
  const ctx = useContext(TelemetryContext);
  if (!ctx) throw new Error("useTelemetry must be used inside <TelemetryProvider>");
  const { store, source } = ctx;

  // Re-render whenever the store's version number changes.
  // On the server (pre-rendering) there is no data yet, so the version is 0.
  const version = useSyncExternalStore(store.subscribe, store.getVersion, () => 0);
  const running = store.isRunning();

  const togglePause = useCallback(() => {
    if (store.isRunning()) source.current?.pause();
    else source.current?.resume();
  }, [store, source]);

  return { store, version, running, togglePause };
}

/**
 * Access incidents from any client component. Re-renders when incidents
 * change (at most once per second while data flows, and after actions).
 */
export function useIncidents() {
  const ctx = useContext(TelemetryContext);
  if (!ctx) throw new Error("useIncidents must be used inside <TelemetryProvider>");
  const { incidents } = ctx;
  const version = useSyncExternalStore(incidents.subscribe, incidents.getVersion, () => 0);
  return { incidentStore: incidents, version };
}
