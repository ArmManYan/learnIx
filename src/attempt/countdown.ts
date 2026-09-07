/**
 * The client half of the clock contract.
 *
 * The server owns the deadline; this owns nothing but the arithmetic that turns
 * the server's answer into a number that ticks. It is here rather than inside a
 * component because it is the part with the failure modes, and those are
 * testable without a browser.
 *
 * **The rule: after a sync, the wall clock is never read again.**
 *
 * `Date.now()` is the obvious way to write a countdown and it is wrong here, for
 * a reason that is not hypothetical on the audience this product has. A pupil
 * sitting a three-hour mock on a phone may have the device clock adjust under
 * them — NTP correction, a timezone change on a train, or a pupil who has worked
 * out that the timer looks like it is client-side. Any of those moves
 * `Date.now()` and none of them moves the real deadline.
 *
 * So a sync captures two things: the *server's* view of how long is left, and a
 * reading of a **monotonic** clock (`performance.now()`). Everything after that
 * is subtraction on the monotonic clock, which by definition only goes forward
 * and is unaffected by anything the user or the OS does to the date. Changing
 * the system clock mid-attempt has no effect on the displayed time at all —
 * there is no code path from the wall clock to the display.
 *
 * What the wall clock is still needed for: nothing in the countdown. The
 * `deadlineAt` Date is carried for display ("you finish at 14:30"), never for
 * arithmetic.
 */

/** A reconciliation point: what the server said, and when we heard it. */
export interface ClockSync {
  /**
   * Seconds left at the instant the server answered. Straight from
   * `AttemptView.remainingSeconds`, which Postgres computed as
   * `deadline_at - now()`.
   */
  readonly remainingAtSync: number
  /** A monotonic reading taken when the response arrived. Not a date. */
  readonly monotonicAtSync: number
  /** The server's deadline, for display only. Never used in arithmetic. */
  readonly deadlineAt: Date | null
  /** The server's clock at the sync, for display and for drift reporting. */
  readonly serverTimeAtSync: Date
}

/**
 * How often to re-ask the server, during a long attempt.
 *
 * Sixty seconds is a compromise between two costs that pull opposite ways: a
 * request per minute over a three-hour paper is 180 requests and is cheap, but
 * a countdown that only reconciles on load would accumulate whatever error the
 * monotonic clock has over three hours (small) plus any error in our own
 * `setInterval` scheduling (not small — a throttled background tab can drop
 * ticks for minutes).
 *
 * The ticking display is a convenience. This interval is what makes it true.
 */
export const RESYNC_INTERVAL_MS = 60_000

/**
 * Re-sync sooner than the interval if the monotonic clock has jumped further
 * than a tick should account for — the signature of a suspended tab, a locked
 * phone, or a throttled background timer.
 */
export const RESYNC_AFTER_GAP_MS = 5_000

export interface ServerClockReading {
  remainingSeconds: number | null
  deadlineAt: Date | null
  serverTime: Date
}

/**
 * Anchor a countdown to what the server just said.
 *
 * Call this on load, on resume, on every periodic re-sync, and after any
 * response that carries a fresh `remainingSeconds` — `saveAnswer` returns one,
 * so answering a question re-anchors the clock for free.
 */
export function syncClock(reading: ServerClockReading, monotonicNow: number): ClockSync {
  return {
    remainingAtSync: Math.max(0, reading.remainingSeconds ?? 0),
    monotonicAtSync: monotonicNow,
    deadlineAt: reading.deadlineAt,
    serverTimeAtSync: reading.serverTime,
  }
}

/**
 * Seconds left now. Pure subtraction on the monotonic clock.
 *
 * Floors at zero: a countdown that goes negative is a countdown that is lying
 * about something the server has already decided.
 */
export function remainingSecondsAt(sync: ClockSync, monotonicNow: number): number {
  const elapsed = Math.max(0, monotonicNow - sync.monotonicAtSync) / 1000
  return Math.max(0, Math.round(sync.remainingAtSync - elapsed))
}

/** Whether the clock should be re-anchored before the display is trusted. */
export function needsResync(sync: ClockSync, monotonicNow: number, lastTickMonotonic?: number): boolean {
  const sinceSync = monotonicNow - sync.monotonicAtSync
  if (sinceSync >= RESYNC_INTERVAL_MS) return true

  // A gap between ticks much larger than the tick interval means we were not
  // running — a suspended tab, a locked phone. The monotonic clock survived
  // that correctly, but it is the cheapest possible moment to check we still
  // agree with the server, so take it.
  if (lastTickMonotonic !== undefined && monotonicNow - lastTickMonotonic >= RESYNC_AFTER_GAP_MS) return true

  return false
}

/** True once the server's own deadline has passed. Drives the submit prompt. */
export function hasExpired(sync: ClockSync, monotonicNow: number): boolean {
  return remainingSecondsAt(sync, monotonicNow) <= 0
}

/**
 * How far our display had drifted from the server, at a re-sync. Positive means
 * we were showing more time than the pupil actually had.
 *
 * Worth surfacing in a debug view rather than to the pupil: a consistently
 * positive drift is the signal that something is wrong with the tick loop, and
 * showing a pupil more time than they have is the failure that costs marks.
 */
export function driftSeconds(previous: ClockSync, next: ClockSync, monotonicAtNext: number): number {
  return remainingSecondsAt(previous, monotonicAtNext) - next.remainingAtSync
}

/** `mm:ss`, or `h:mm:ss` past an hour. */
export function formatRemaining(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

/**
 * A monotonic reading, in a form that works in a browser and in Node.
 *
 * `performance.now()` in both; the fallback exists only so this module can be
 * imported somewhere exotic without throwing. The fallback reads the wall
 * clock, which is exactly what this file exists to avoid — so if it is ever
 * actually used, the guarantee is gone and that is worth knowing.
 */
export function monotonicNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}
