/**
 * LX-5 requirements 1 and 2, at the level where they are decidable without a
 * database: does selection satisfy every rule or fail loudly, and is it actually
 * random rather than "the first N rows"?
 *
 * `selectItems` is pure, so these assertions are exact rather than statistical.
 * The integration test proves the same properties end to end against Postgres;
 * this one proves them without the noise, and is where a regression in the
 * selection algorithm will be diagnosed.
 */

import { describe, expect, it } from 'vitest'
import {
  AttemptGenerationError,
  mulberry32,
  selectItems,
  type RuleSpec,
} from '../../src/attempt/index.js'

const rule = (over: Partial<RuleSpec> = {}): RuleSpec => ({
  ruleId: 'rule-a',
  sectionId: 'section-1',
  sectionOrdinal: 1,
  ruleOrdinal: 1,
  topicCode: 'TST_A_1',
  difficulty: 'easy',
  format: 'mcq',
  itemCount: 2,
  pointValuePerItem: 1,
  ...over,
})

const pool = (n: number, prefix = 'item'): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}-${String(i + 1).padStart(3, '0')}`)

describe('requirement 1 — every rule satisfied, or nothing at all', () => {
  it('satisfies each rule from its own pool', () => {
    const rules = [rule(), rule({ ruleId: 'rule-b', ruleOrdinal: 2, topicCode: 'TST_A_2', itemCount: 3 })]
    const chosen = selectItems({
      blueprintCode: 'TST_PAPER',
      rules,
      pools: new Map([
        ['rule-a', pool(6, 'a')],
        ['rule-b', pool(9, 'b')],
      ]),
      recentlySeen: new Set(),
      rng: mulberry32(1n),
    })

    expect(chosen).toHaveLength(5)
    expect(chosen.filter((c) => c.ruleId === 'rule-a')).toHaveLength(2)
    expect(chosen.filter((c) => c.ruleId === 'rule-b')).toHaveLength(3)
    expect(new Set(chosen.map((c) => c.itemId)).size).toBe(5)
  })

  it('fails, naming the rule and its arithmetic, when one node is short', () => {
    const rules = [rule(), rule({ ruleId: 'rule-b', ruleOrdinal: 2, topicCode: 'TST_A_2', itemCount: 4 })]

    let thrown: unknown
    try {
      selectItems({
        blueprintCode: 'TST_PAPER',
        rules,
        pools: new Map([
          ['rule-a', pool(6, 'a')],
          ['rule-b', pool(2, 'b')], // under-provisioned: needs 4, has 2
        ]),
        recentlySeen: new Set(),
        rng: mulberry32(1n),
      })
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(AttemptGenerationError)
    const error = thrown as AttemptGenerationError
    expect(error.shortfalls).toHaveLength(1)

    const [shortfall] = error.shortfalls
    expect(shortfall?.ruleId).toBe('rule-b')
    expect(shortfall?.topicCode).toBe('TST_A_2')
    expect(shortfall?.required).toBe(4)
    expect(shortfall?.approved).toBe(2)
    expect(shortfall?.available).toBe(2)

    // Debuggable, not a generic failure: the message says which node and the
    // numbers behind the refusal.
    expect(error.message).toContain('TST_A_2')
    expect(error.message).toContain('needs 4')
    expect(error.message).toContain('2 approved')
  })

  it('reports every failed rule in one pass, not just the first', () => {
    const rules = [
      rule({ ruleId: 'rule-a', itemCount: 5 }),
      rule({ ruleId: 'rule-b', ruleOrdinal: 2, topicCode: 'TST_A_2', itemCount: 5 }),
      rule({ ruleId: 'rule-c', ruleOrdinal: 3, topicCode: 'TST_A_3', itemCount: 1 }),
    ]

    const error = captureGenerationError(() =>
      selectItems({
        blueprintCode: 'TST_PAPER',
        rules,
        pools: new Map([
          ['rule-a', pool(1, 'a')],
          ['rule-b', pool(1, 'b')],
          ['rule-c', pool(4, 'c')],
        ]),
        recentlySeen: new Set(),
        rng: mulberry32(1n),
      }),
    )

    expect(error.shortfalls.map((s) => s.ruleId)).toEqual(['rule-a', 'rule-b'])
  })

  it('never lets two rules draw the same item into one paper', () => {
    // Overlapping pools, as a strand rule and a leaf rule under it would have.
    const shared = pool(4, 'shared')
    const chosen = selectItems({
      blueprintCode: 'TST_PAPER',
      rules: [rule({ itemCount: 2 }), rule({ ruleId: 'rule-b', ruleOrdinal: 2, itemCount: 2 })],
      pools: new Map([
        ['rule-a', shared],
        ['rule-b', shared],
      ]),
      recentlySeen: new Set(),
      rng: mulberry32(7n),
    })

    expect(chosen).toHaveLength(4)
    expect(new Set(chosen.map((c) => c.itemId)).size).toBe(4)
  })
})

describe('requirement 2 — randomized selection and recent-item avoidance', () => {
  it('does not return the first N rows', () => {
    const first = pool(20)
    const chosen = selectItems({
      blueprintCode: 'TST_PAPER',
      rules: [rule({ itemCount: 5 })],
      pools: new Map([['rule-a', first]]),
      recentlySeen: new Set(),
      rng: mulberry32(42n),
    })

    expect(chosen.map((c) => c.itemId)).not.toEqual(first.slice(0, 5))
  })

  it('produces different papers from the same pool under different seeds', () => {
    const available = pool(30)
    const draw = (seed: bigint): string =>
      selectItems({
        blueprintCode: 'TST_PAPER',
        rules: [rule({ itemCount: 8 })],
        pools: new Map([['rule-a', available]]),
        recentlySeen: new Set(),
        rng: mulberry32(seed),
      })
        .map((c) => c.itemId)
        .sort()
        .join(',')

    const papers = new Set([draw(1n), draw(2n), draw(3n), draw(4n), draw(5n)])
    expect(papers.size).toBeGreaterThan(1)
  })

  it('is reproducible from its seed, which is what makes the audit record worth keeping', () => {
    const available = pool(30)
    const draw = (): string[] =>
      selectItems({
        blueprintCode: 'TST_PAPER',
        rules: [rule({ itemCount: 8 })],
        pools: new Map([['rule-a', available]]),
        recentlySeen: new Set(),
        rng: mulberry32(99n),
      }).map((c) => c.itemId)

    expect(draw()).toEqual(draw())
  })

  it('excludes recently seen items', () => {
    const available = pool(10)
    const seen = new Set(available.slice(0, 6))

    const chosen = selectItems({
      blueprintCode: 'TST_PAPER',
      rules: [rule({ itemCount: 4 })],
      pools: new Map([['rule-a', available]]),
      recentlySeen: seen,
      rng: mulberry32(5n),
    })

    expect(chosen).toHaveLength(4)
    for (const selection of chosen) {
      expect(seen.has(selection.itemId)).toBe(false)
    }
  })

  it('fails loudly rather than quietly repeating when exclusion empties a rule', () => {
    // The 4th-attempt wall from docs/lx5-attempt-engine.md, in miniature: a pool
    // of exactly 3x, all of it already seen. The important assertion is the last
    // one — the error distinguishes "we never wrote enough" from "this pupil has
    // seen them all", because the fixes are completely different.
    const available = pool(6)
    const error = captureGenerationError(() =>
      selectItems({
        blueprintCode: 'TST_PAPER',
        rules: [rule({ itemCount: 2 })],
        pools: new Map([['rule-a', available]]),
        recentlySeen: new Set(available.slice(0, 5)),
        rng: mulberry32(5n),
      }),
    )

    const [shortfall] = error.shortfalls
    expect(shortfall?.approved).toBe(6)
    expect(shortfall?.excludedAsRecent).toBe(5)
    expect(shortfall?.available).toBe(1)
    expect(error.message).toContain('5 excluded as recently seen')
  })
})

function captureGenerationError(run: () => unknown): AttemptGenerationError {
  try {
    run()
  } catch (error) {
    if (error instanceof AttemptGenerationError) return error
    throw error
  }
  throw new Error('expected an AttemptGenerationError, but selection succeeded')
}
