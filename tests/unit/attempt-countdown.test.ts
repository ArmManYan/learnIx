/**
 * Requirement 2 — the countdown reconciles with server time.
 *
 * These are the cases the ticket asks to be verified manually ("changing the
 * system clock or leaving the tab suspended and resuming doesn't desync"). They
 * are asserted here instead, because the property that makes them safe is
 * structural — the countdown never reads the wall clock after a sync — and a
 * structural property can be tested rather than eyeballed.
 *
 * Every "clock" here is an explicit number, so nothing depends on real time.
 */

import { describe, expect, it } from 'vitest'
import {
  RESYNC_AFTER_GAP_MS,
  RESYNC_INTERVAL_MS,
  driftSeconds,
  formatRemaining,
  hasExpired,
  needsResync,
  remainingSecondsAt,
  syncClock,
} from '../../src/attempt/countdown.js'

const reading = (remainingSeconds: number | null, serverIso = '2026-08-30T10:00:00.000Z') => ({
  remainingSeconds,
  deadlineAt: remainingSeconds === null ? null : new Date(Date.parse(serverIso) + remainingSeconds * 1000),
  serverTime: new Date(serverIso),
})

describe('the countdown is anchored to the server, not to page load', () => {
  it('starts from the server’s remaining time, not from the full duration', () => {
    // Resuming an attempt with 40 of 180 minutes left must show 40, not 180.
    const sync = syncClock(reading(40 * 60), 1_000)
    expect(remainingSecondsAt(sync, 1_000)).toBe(2400)
  })

  it('counts down from that anchor as monotonic time passes', () => {
    const sync = syncClock(reading(600), 0)
    expect(remainingSecondsAt(sync, 10_000)).toBe(590)
    expect(remainingSecondsAt(sync, 60_000)).toBe(540)
  })

  it('treats an unstarted attempt as zero rather than as an error', () => {
    const sync = syncClock(reading(null), 0)
    expect(remainingSecondsAt(sync, 0)).toBe(0)
  })
})

describe('changing the system clock does not move the countdown', () => {
  it('is unaffected by the wall clock, because it never reads it', () => {
    // The proof is the signature: remainingSecondsAt takes a monotonic reading
    // and nothing else. There is no argument, field or global through which a
    // wall-clock value could reach it — so a device clock jumping a year has
    // exactly the same effect as it jumping a second: none.
    const sync = syncClock(reading(1800), 5_000)

    const realNow = Date.now
    try {
      Date.now = () => realNow() + 365 * 24 * 3600 * 1000 // a year into the future
      expect(remainingSecondsAt(sync, 65_000)).toBe(1740)
      Date.now = () => 0 // and back to the epoch
      expect(remainingSecondsAt(sync, 65_000)).toBe(1740)
    } finally {
      Date.now = realNow
    }
  })

  it('does not let a client-supplied deadline change the arithmetic', () => {
    // deadlineAt is carried for display. Forging it must not move the number.
    const sync = syncClock(reading(600), 0)
    const forged = { ...sync, deadlineAt: new Date('2099-01-01T00:00:00.000Z') }
    expect(remainingSecondsAt(forged, 60_000)).toBe(remainingSecondsAt(sync, 60_000))
  })
})

describe('a suspended tab resumes on real elapsed time', () => {
  it('accounts for the whole gap, not for the ticks it missed', () => {
    // The phone was locked for twenty minutes. setInterval fired zero times;
    // the monotonic clock advanced anyway, which is the point of using it.
    const sync = syncClock(reading(3600), 0)
    expect(remainingSecondsAt(sync, 20 * 60_000)).toBe(2400)
  })

  it('reports expiry when the gap ran past the deadline', () => {
    const sync = syncClock(reading(300), 0)
    expect(hasExpired(sync, 200_000)).toBe(false)
    expect(hasExpired(sync, 400_000)).toBe(true)
    // Never negative: past the deadline it is zero, and the server decides.
    expect(remainingSecondsAt(sync, 999_000)).toBe(0)
  })
})

describe('re-syncing', () => {
  it('asks the server again once the interval has passed', () => {
    const sync = syncClock(reading(3600), 0)
    expect(needsResync(sync, RESYNC_INTERVAL_MS - 1)).toBe(false)
    expect(needsResync(sync, RESYNC_INTERVAL_MS)).toBe(true)
  })

  it('asks immediately after a tick gap, which is how a resumed tab is caught', () => {
    const sync = syncClock(reading(3600), 0)
    const now = 10_000
    // Ticking normally: no re-sync needed yet.
    expect(needsResync(sync, now, now - 1_000)).toBe(false)
    // A gap since the last tick: we were not running. Re-sync before trusting.
    expect(needsResync(sync, now, now - RESYNC_AFTER_GAP_MS)).toBe(true)
  })

  it('measures drift as how much time we were over-showing', () => {
    const first = syncClock(reading(3600), 0)
    // A minute later the server says 3500 left; we would have shown 3540.
    const second = syncClock(reading(3500), 60_000)
    expect(driftSeconds(first, second, 60_000)).toBe(40)
  })

  it('reports no drift when the client and server agree', () => {
    const first = syncClock(reading(3600), 0)
    const second = syncClock(reading(3540), 60_000)
    expect(driftSeconds(first, second, 60_000)).toBe(0)
  })
})

describe('display', () => {
  it('formats mm:ss under an hour and h:mm:ss over it', () => {
    expect(formatRemaining(0)).toBe('00:00')
    expect(formatRemaining(59)).toBe('00:59')
    expect(formatRemaining(600)).toBe('10:00')
    expect(formatRemaining(3600)).toBe('1:00:00')
    expect(formatRemaining(10_800)).toBe('3:00:00')
  })

  it('never shows a negative time', () => {
    expect(formatRemaining(-30)).toBe('00:00')
  })
})
