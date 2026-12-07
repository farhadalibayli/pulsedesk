/**
 * EwmaBaseline: a running estimate of "normal" for one metric of one table.
 *
 * It tracks two numbers:
 *   mean      the typical value
 *   variance  how much the value usually wobbles (sd = square root of it)
 *
 * During warm-up (the first N samples) it uses a plain running average, so
 * it starts from a sensible value. After that it uses an Exponentially
 * Weighted Moving Average (EWMA): each new value nudges the estimate by a
 * small share `alpha`, so recent behaviour counts more than old behaviour and
 * the baseline slowly follows daily traffic changes.
 */
export class EwmaBaseline {
  private n = 0;
  mean = 0;
  variance = 0;

  constructor(
    private alpha: number,
    private readonly warmup: number,
  ) {}

  /** Change the learning rate (Detector Tuning). What was learned so far is kept. */
  setAlpha(alpha: number): void {
    this.alpha = alpha;
  }

  /** True once enough samples have been seen to trust the baseline. */
  get ready(): boolean {
    return this.n >= this.warmup;
  }

  /** Standard deviation, never below `floor`. */
  std(floor: number): number {
    return Math.max(Math.sqrt(Math.max(this.variance, 0)), floor, 1e-9);
  }

  /** Learn from one new value. */
  update(x: number): void {
    this.n += 1;
    const diff = x - this.mean;

    if (this.n <= this.warmup) {
      // Warm-up: exact running mean and variance (Welford's method).
      this.mean += diff / this.n;
      this.variance += (diff * (x - this.mean) - this.variance) / this.n;
      return;
    }

    // Normal operation: exponentially weighted mean and variance.
    const step = this.alpha * diff;
    this.mean += step;
    this.variance = (1 - this.alpha) * (this.variance + diff * step);
  }
}
