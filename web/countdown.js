/**
 * Clock reconciliation, in the browser.
 *
 * This mirrors `src/attempt/countdown.ts`, which is the canonical version and
 * is the one with the unit tests (tests/unit/attempt-countdown.test.ts). It is
 * duplicated rather than imported because this preview has no build step and a
 * browser cannot import TypeScript. When the real frontend lands with a
 * bundler, delete this file and import the TS one — the algorithm is identical
 * and deliberately so.
 *
 * THE RULE: after a sync, the wall clock is never read again.
 *
 * `Date.now()` is the obvious way to write a countdown and it is wrong. A pupil
 * sitting a three-hour mock on a phone may have the device clock move under
 * them — NTP correction, a timezone change on a train, or a pupil who has
 * worked out that the timer looks client-side. None of those move the real
 * deadline. So a sync captures the server's `remainingSeconds` plus a reading
 * of a monotonic clock, and everything after is subtraction on the monotonic
 * clock, which only goes forward and is unaffected by the date.
 */

/** Re-ask the server this often during a long attempt. */
export const RESYNC_INTERVAL_MS = 60_000

/** A tick gap this large means we were not running — a suspended tab. */
export const RESYNC_AFTER_GAP_MS = 5_000

export function monotonicNow() {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

/**
 * Anchor the countdown to what the server just said. Call on load, on resume,
 * on every periodic re-sync, and after any response carrying a fresh
 * `remainingSeconds` — saving an answer returns one, so answering re-anchors
 * the clock for free.
 */
export function syncClock(reading, at = monotonicNow()) {
  return {
    remainingAtSync: Math.max(0, reading.remainingSeconds ?? 0),
    monotonicAtSync: at,
    deadlineAt: reading.deadlineAt ? new Date(reading.deadlineAt) : null,
    serverTimeAtSync: reading.serverTime ? new Date(reading.serverTime) : new Date(),
  }
}

/** Seconds left now. Pure subtraction on the monotonic clock. */
export function remainingSecondsAt(sync, at = monotonicNow()) {
  const elapsed = Math.max(0, at - sync.monotonicAtSync) / 1000
  return Math.max(0, Math.round(sync.remainingAtSync - elapsed))
}

export function hasExpired(sync, at = monotonicNow()) {
  return remainingSecondsAt(sync, at) <= 0
}

export function needsResync(sync, at = monotonicNow(), lastTick) {
  if (at - sync.monotonicAtSync >= RESYNC_INTERVAL_MS) return true
  if (lastTick !== undefined && at - lastTick >= RESYNC_AFTER_GAP_MS) return true
  return false
}

/** How far the display had strayed. Positive = we were showing too much time. */
export function driftSeconds(previous, next, at) {
  return remainingSecondsAt(previous, at) - next.remainingAtSync
}

/** `mm:ss`, or `h:mm:ss` past an hour. */
export function formatRemaining(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}
