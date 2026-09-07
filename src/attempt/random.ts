/**
 * Seeded randomness for item selection.
 *
 * Two requirements pull in opposite directions and this is how they are
 * reconciled. Selection must be *random* — the ticket is explicit that "first N
 * matching rows" is a defect, because a bank of 240 items that always produces
 * the same 80 is a bank of 80. But a paper must also be *reproducible from its
 * audit record* while we are still debugging the generator, which unseeded
 * `Math.random` cannot give.
 *
 * So: a seeded PRNG, with the seed persisted on the attempt. Note carefully
 * that the seed is an audit aid and not a storage format — the `attempt_item`
 * rows are the paper, and re-running the generator with the same seed a month
 * later will not reproduce it, because the approved pool will have moved.
 * design doc §9.3 says the same and is right.
 *
 * mulberry32 rather than anything stronger: this decides which practice
 * questions a pupil sees, so the requirement is a good spread and a fixed
 * sequence per seed, not unpredictability. Nothing here is a security boundary —
 * an attacker who can guess the seed learns which questions they will be asked,
 * not any answer, and the answer key is unreachable regardless (see repository.ts).
 */

export interface Rng {
  /** A float in [0, 1). */
  next(): number
}

/** A 64-bit seed folded into the 32 bits mulberry32 wants. */
export function mulberry32(seed: bigint): Rng {
  let state = Number(BigInt.asUintN(32, seed ^ (seed >> 32n))) >>> 0
  return {
    next(): number {
      state = (state + 0x6d2b79f5) >>> 0
      let t = state
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    },
  }
}

/** A random 64-bit seed, for when the caller did not supply one. */
export function randomSeed(): bigint {
  const hi = BigInt(Math.floor(Math.random() * 0x100000000))
  const lo = BigInt(Math.floor(Math.random() * 0x100000000))
  return BigInt.asIntN(64, (hi << 32n) | lo)
}

/**
 * Fisher-Yates, returning a new array. Every permutation equally likely, which
 * "sort by random()" does not give and which matters here: a biased shuffle
 * over a pool of exactly 3x the required count would systematically favour the
 * same items across attempts.
 */
export function shuffle<T>(input: readonly T[], rng: Rng): T[] {
  const out = [...input]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng.next() * (i + 1))
    const a = out[i]!
    const b = out[j]!
    out[i] = b
    out[j] = a
  }
  return out
}

/** `n` distinct members of `pool`, chosen uniformly. Caller checks the size. */
export function sample<T>(pool: readonly T[], n: number, rng: Rng): T[] {
  return shuffle(pool, rng).slice(0, n)
}
