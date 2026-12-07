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
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { WorkerTelemetrySource } from "@/lib/sim/source";
import type { TelemetrySource } from "@/lib/sim/types";
import { TelemetryStore } from "./store";

interface TelemetryContextValue {
  store: TelemetryStore;
  source: React.RefObject<TelemetrySource | null>;
}

const TelemetryContext = createContext<TelemetryContextValue | null>(null);

export function TelemetryProvider({ children }: { children: React.ReactNode }) {
  // One store for the lifetime of the page.
  const [store] = useState(() => new TelemetryStore());
  const sourceRef = useRef<TelemetrySource | null>(null);

  useEffect(() => {
    // >>> To use real data, replace this line with e.g. new WebSocketTelemetrySource(url) <<<
    const source: TelemetrySource = new WorkerTelemetrySource();

    const unsubscribe = source.subscribe(store.handleEvent);
    source.start();
    sourceRef.current = source;

    // Clean up when the app unmounts (also runs in development "strict mode",
    // where React mounts twice on purpose; the backfill resets the store).
    return () => {
      unsubscribe();
      source.stop();
      sourceRef.current = null;
    };
  }, [store]);

  return (
    <TelemetryContext.Provider value={{ store, source: sourceRef }}>{children}</TelemetryContext.Provider>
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
