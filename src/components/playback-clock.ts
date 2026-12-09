// Local estimate of the Spotify playback position, disciplined by periodic
// API samples (a tiny NTP-style clock):
//
// - between samples the position is extrapolated with performance.now()
// - small disagreements (network jitter, API rounding) are slewed in
//   gradually so the highlighted line never jumps or moves backwards
// - large disagreements (seek, skip, pause/resume) snap immediately
// - samples from slow requests are trusted less than fast ones, because
//   their latency compensation is less accurate

export interface ClockSample {
  progressMs: number;
  isPlaying: boolean;
  rttMs: number;
}

export type ClockUpdate = 'snap' | 'slew' | 'ignore';

// drift beyond this is treated as a seek and applied instantly
const SEEK_THRESHOLD_MS = 1500;
// drift below this is noise and ignored
const DEADBAND_MS = 40;
// a correction of X ms is spread over at least X * SLEW_FACTOR ms,
// i.e. the clock runs at most 1 / SLEW_FACTOR (25%) fast or slow
const SLEW_FACTOR = 4;
const MIN_SLEW_DURATION_MS = 300;
// how quickly the "best observed RTT" baseline is allowed to grow back
const RTT_BASELINE_DECAY = 1.05;

export class PlaybackClock {
  private initialized = false;
  private playing = false;

  private anchorProgress = 0;
  private anchorTime = 0;

  // in-flight gradual correction
  private corrAmount = 0;
  private corrStart = 0;
  private corrDuration = 1;

  private bestRtt = Infinity;

  constructor(private readonly nowFn: () => number = () => performance.now()) {}

  get isPlaying(): boolean {
    return this.playing;
  }

  /** Estimated playback position (ms) right now. */
  position(t: number = this.nowFn()): number {
    if (!this.initialized) {
      return 0;
    }
    if (!this.playing) {
      return this.anchorProgress;
    }
    const elapsed = t - this.anchorTime;
    const corrProgress = Math.min(1, (t - this.corrStart) / this.corrDuration);
    return this.anchorProgress + elapsed + this.corrAmount * corrProgress;
  }

  /** Forget everything (e.g. new track). */
  reset(): void {
    this.initialized = false;
    this.corrAmount = 0;
  }

  /** Feed a new API sample. Returns how it was applied. */
  update(sample: ClockSample, t: number = this.nowFn()): ClockUpdate {
    // track the best (lowest) round trip seen, letting it slowly decay so
    // one lucky sample doesn't make every later sample look untrustworthy
    const rtt = Math.max(1, sample.rttMs);
    this.bestRtt = Math.min(this.bestRtt * RTT_BASELINE_DECAY, rtt);

    const predicted = this.position(t);
    const drift = sample.progressMs - predicted;

    if (
      !this.initialized ||
      sample.isPlaying !== this.playing ||
      !sample.isPlaying ||
      Math.abs(drift) > SEEK_THRESHOLD_MS
    ) {
      this.snap(sample.progressMs, sample.isPlaying, t);
      return 'snap';
    }

    if (Math.abs(drift) < DEADBAND_MS) {
      return 'ignore';
    }

    // trust fast samples fully, slow ones partially
    const gain = Math.max(0.25, Math.min(1, this.bestRtt / rtt));
    const correction = drift * gain;

    // rebase at the current estimate and start a new gradual correction
    this.anchorProgress = predicted;
    this.anchorTime = t;
    this.corrAmount = correction;
    this.corrStart = t;
    this.corrDuration = Math.max(
      MIN_SLEW_DURATION_MS,
      Math.abs(correction) * SLEW_FACTOR
    );
    return 'slew';
  }

  private snap(progressMs: number, isPlaying: boolean, t: number) {
    this.initialized = true;
    this.playing = isPlaying;
    this.anchorProgress = progressMs;
    this.anchorTime = t;
    this.corrAmount = 0;
    this.corrStart = t;
    this.corrDuration = 1;
  }
}

/** Index of the lyric line active at `progressMs` (binary search). */
export function findLyricIndex(
  times: readonly number[],
  progressMs: number
): number {
  let lo = 0;
  let hi = times.length - 1;
  let result = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= progressMs) {
      result = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return result;
}
