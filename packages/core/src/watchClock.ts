/**
 * HOW LONG A VIDEO REALLY PLAYED. `video_watched` only says it took the
 * screen; this adds up the time the player was running, pauses for a blank or
 * a word left out. Plain wall clock, so a seek or a slower speed cannot bend
 * it. `now` is passed in, in ms.
 */
export class WatchClock {
  private total = 0;
  private since: number | null = null;

  play(now: number): void {
    this.since ??= now;
  }

  pause(now: number): void {
    if (this.since === null) return;
    this.total += Math.max(0, now - this.since);
    this.since = null;
  }

  /** Whole seconds so far, and start again from zero. Keeps running if it was. */
  take(now: number): number {
    const running = this.since !== null;
    this.pause(now);
    const seconds = Math.round(this.total / 1000);
    this.total = 0;
    if (running) this.since = now;
    return seconds;
  }
}
