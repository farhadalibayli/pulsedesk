/**
 * Small random-number helpers used by the simulator.
 *
 * By default they use the browser's Math.random. The self-test calls
 * `seedRandom(42)` first so every run produces exactly the same simulation
 * and the detection numbers are reproducible.
 */

let source: () => number = Math.random;

/**
 * Switch to a seeded generator (mulberry32: tiny, fast, good enough for
 * simulation). Same seed = same sequence of numbers.
 */
export function seedRandom(seed: number): void {
  let state = seed >>> 0;
  source = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniform random number in [0, 1). */
export function random(): number {
  return source();
}

/** Uniform random number between min and max. */
export function uniform(min: number, max: number): number {
  return min + random() * (max - min);
}

/** Random integer between min and max (both included). */
export function randomInt(min: number, max: number): number {
  return Math.floor(uniform(min, max + 1));
}

/**
 * Normally distributed random number (bell curve) with the given mean and
 * standard deviation. Uses the Box-Muller method.
 */
export function gaussian(mean = 0, stdDev = 1): number {
  const u = 1 - random(); // avoid log(0)
  const v = random();
  return mean + stdDev * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * Poisson-distributed count: "how many events happened this second if they
 * happen `rate` times per second on average". Used for error counts.
 */
export function poisson(rate: number): number {
  if (rate <= 0) return 0;
  const limit = Math.exp(-rate);
  let count = 0;
  let product = random();
  while (product > limit) {
    count += 1;
    product *= random();
  }
  return count;
}

/** True with the given probability (0..1). */
export function chance(probability: number): boolean {
  return random() < probability;
}

/** Pick a random element of an array. */
export function pick<T>(items: readonly T[]): T {
  return items[Math.floor(random() * items.length)];
}

/** Keep a value inside [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
