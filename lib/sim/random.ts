/**
 * Small random-number helpers used by the simulator.
 */

/** Uniform random number between min and max. */
export function uniform(min: number, max: number): number {
  return min + Math.random() * (max - min);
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
  const u = 1 - Math.random(); // avoid log(0)
  const v = Math.random();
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
  let product = Math.random();
  while (product > limit) {
    count += 1;
    product *= Math.random();
  }
  return count;
}

/** True with the given probability (0..1). */
export function chance(probability: number): boolean {
  return Math.random() < probability;
}

/** Pick a random element of an array. */
export function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

/** Keep a value inside [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
