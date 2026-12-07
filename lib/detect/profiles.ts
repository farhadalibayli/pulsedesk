/**
 * ProfileStore: named detection profiles, saved in the browser.
 *
 * A profile holds the tuning settings for ONE game type (all four metrics).
 * For each game type exactly one profile is "active": either a saved one or
 * the built-in "Default" (null), which uses the values from config.ts. The
 * live detector runs with the active profile of every game type; the
 * provider sends a fresh copy to the simulator worker whenever it changes.
 *
 * Saved in localStorage under `pulsedesk.profiles.v1`:
 *   {
 *     profiles: [{ id, name, game, settings: { videoLatencyMs: { zFlag, sustainCount, sustainWindow, alpha }, ... }, createdTs }],
 *     active:   { roulette: "p-...", blackjack: null, baccarat: null }
 *   }
 */
import { GAME_TYPES } from "@/lib/sim/roster";
import type { GameType } from "@/lib/sim/types";
import {
  cloneSettings,
  defaultGameSettings,
  sanitizeGameSettings,
  type DetectionSettings,
  type GameSettings,
} from "./settings";

const STORAGE_KEY = "pulsedesk.profiles.v1";

export interface DetectionProfile {
  id: string;
  name: string;
  game: GameType;
  settings: GameSettings;
  createdTs: number;
}

interface ProfileState {
  profiles: DetectionProfile[];
  /** Active profile id per game type; null = built-in Default. */
  active: Record<GameType, string | null>;
}

type Listener = () => void;

function emptyState(): ProfileState {
  return { profiles: [], active: { roulette: null, blackjack: null, baccarat: null } };
}

export class ProfileStore {
  private state: ProfileState = emptyState();
  private listeners = new Set<Listener>();
  private version = 0;
  private loaded = false;
  /** Cached result of activeSettings(), rebuilt after every change. */
  private active: DetectionSettings = this.buildActive();

  // ---- Reading ----------------------------------------------------------------

  /** Saved profiles for one game type, oldest first. */
  list(game: GameType): DetectionProfile[] {
    return this.state.profiles.filter((p) => p.game === game);
  }

  /** Id of the active profile for a game type (null = Default). */
  activeId(game: GameType): string | null {
    return this.state.active[game];
  }

  /** Name of the active profile for a game type. */
  activeName(game: GameType): string {
    const id = this.state.active[game];
    return this.state.profiles.find((p) => p.id === id)?.name ?? "Default";
  }

  /** The settings the live detector should use: active profile per game type. */
  activeSettings(): DetectionSettings {
    return this.active;
  }

  // ---- React integration ------------------------------------------------------

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  // ---- Writing ----------------------------------------------------------------

  /** Read from localStorage (once, in the browser). */
  load(): void {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<ProfileState>;
      const profiles = (Array.isArray(parsed.profiles) ? parsed.profiles : [])
        .filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && GAME_TYPES.includes(p.game))
        .map((p) => ({ ...p, settings: sanitizeGameSettings(p.settings) }));
      const active = emptyState().active;
      for (const g of GAME_TYPES) {
        const id = parsed.active?.[g] ?? null;
        active[g] = profiles.some((p) => p.id === id && p.game === g) ? id : null;
      }
      this.state = { profiles, active };
      this.changed(false);
    } catch (err) {
      console.warn("PulseDesk: saved detection profiles could not be read; using defaults", err);
    }
  }

  /**
   * Save settings for one game type under a name and make it active. A
   * profile with the same name for the same game type is overwritten.
   */
  save(game: GameType, name: string, settings: GameSettings): DetectionProfile {
    const clean = name.trim() || "Untitled";
    const existing = this.state.profiles.find((p) => p.game === game && p.name === clean);
    const profile: DetectionProfile = existing
      ? { ...existing, settings: cloneSettings(settings) }
      : { id: `p-${Date.now()}-${Math.round(Math.random() * 1e6)}`, name: clean, game, settings: cloneSettings(settings), createdTs: Date.now() };
    this.state.profiles = existing
      ? this.state.profiles.map((p) => (p.id === existing.id ? profile : p))
      : [...this.state.profiles, profile];
    this.state.active[game] = profile.id;
    this.changed();
    return profile;
  }

  /** Make a saved profile (or null = Default) the active one for its game type. */
  activate(game: GameType, id: string | null): void {
    this.state.active[game] = id;
    this.changed();
  }

  remove(id: string): void {
    const profile = this.state.profiles.find((p) => p.id === id);
    if (!profile) return;
    this.state.profiles = this.state.profiles.filter((p) => p.id !== id);
    if (this.state.active[profile.game] === id) this.state.active[profile.game] = null;
    this.changed();
  }

  // ---- Internals ----------------------------------------------------------------

  private buildActive(): DetectionSettings {
    const out = {} as DetectionSettings;
    for (const g of GAME_TYPES) {
      const id = this.state.active[g];
      const p = this.state.profiles.find((x) => x.id === id);
      out[g] = p ? cloneSettings(p.settings) : defaultGameSettings();
    }
    return out;
  }

  private changed(persist = true): void {
    this.active = this.buildActive();
    if (persist) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
      } catch (err) {
        console.warn("PulseDesk: could not save detection profiles", err);
      }
    }
    this.version += 1;
    for (const l of this.listeners) l();
  }
}
