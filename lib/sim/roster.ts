/**
 * The fixed list of tables on the casino floor.
 *
 * 24 tables across 3 studios. Each studio runs 3 roulette, 3 blackjack and
 * 2 baccarat tables. Tables are numbered per game type across the whole floor
 * ("Roulette 01" ... "Roulette 09").
 *
 * The roster is deterministic (no randomness) so the same ids exist on every
 * page load, which also lets Next.js pre-build one page per table.
 */
import type { GameType, StudioId, TableInfo } from "./types";

export const STUDIOS: StudioId[] = ["A", "B", "C"];
export const GAME_TYPES: GameType[] = ["roulette", "blackjack", "baccarat"];

/** How many tables of each game type every studio runs. */
const TABLES_PER_STUDIO: Record<GameType, number> = {
  roulette: 3,
  blackjack: 3,
  baccarat: 2,
};

/** Display label for a game type ("roulette" -> "Roulette"). */
export function gameLabel(game: GameType): string {
  return game.charAt(0).toUpperCase() + game.slice(1);
}

/** Display label for a studio ("A" -> "Studio A"). */
export function studioLabel(studio: StudioId): string {
  return `Studio ${studio}`;
}

function buildRoster(): TableInfo[] {
  const tables: TableInfo[] = [];
  // Running number per game type, so names are unique across the floor.
  const counters: Record<GameType, number> = { roulette: 0, blackjack: 0, baccarat: 0 };

  for (const studio of STUDIOS) {
    for (const game of GAME_TYPES) {
      for (let i = 0; i < TABLES_PER_STUDIO[game]; i++) {
        counters[game] += 1;
        const number = String(counters[game]).padStart(2, "0");
        tables.push({
          id: `${game}-${number}`,
          name: `${gameLabel(game)} ${number}`,
          game,
          studio,
        });
      }
    }
  }
  return tables;
}

/** All 24 tables, in floor order (studio, then game type). */
export const TABLES: TableInfo[] = buildRoster();

/** Fast lookup: table id -> table info. */
export const TABLES_BY_ID: Record<string, TableInfo> = Object.fromEntries(
  TABLES.map((t) => [t.id, t]),
);
