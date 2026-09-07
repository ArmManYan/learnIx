/**
 * The LX-2 scoring rules, one test per rule.
 *
 * Structured this way on purpose: a single parametrised table would tell you
 * that "scoring is broken" and not which rule broke, and these rules have
 * different owners — some come from the ATC guides, some from the platform
 * design doc, and one of them (R8) is a gap we are papering over deliberately.
 * Each test names its source so the next person can check it against the thing
 * it claims to implement rather than against this file.
 *
 * Where the rule actually lives: `src/attempt/scoring.ts`, a pure function with
 * no database access, called from `submitAttempt`. **No score is ever computed
 * client-side** — see docs/lx6-student-ui.md.
 *
 * Sources cited below:
 *   LX-2      prisma/migrations/20260826120000_lx2_taxonomy_and_blueprints/
 *   blueprint data/blueprints/atc-unified-2026.json
 *   §9.6      docs/armenian-exam-prep-platform-design.md §9.6 "Scoring"
 *   engine    docs/attempt-engine-design.md §9 "Contracts"
 */

import { describe, expect, it } from 'vitest'
import {
  SCORING_VERSION,
  matchesAccepted,
  scale,
  scaleBasisFor,
  scoreAttempt,
  scoreQuestion,
  type AnswerResponse,
  type ScorableItem,
  type ScoringConfig,
} from '../../src/attempt/index.js'

/** Every seeded blueprint: negative marking off, scale 0–20, a table we lack. */
const config: ScoringConfig = {
  allowNegativeMarking: false,
  finalScaleMin: 0,
  finalScaleMax: 20,
  conversionTableRef: 'ATC_ENG_LANG_CONVERSION_V1',
}

const mcq = (over: Partial<ScorableItem> = {}): ScorableItem => ({
  attemptItemId: 'ai-1',
  ordinal: 1,
  topicId: 'topic-1',
  pointValue: 1,
  key: { format: 'mcq', correctLabel: 'Բ', explanation: null },
  ...over,
})

const shortAnswer = (over: Partial<ScorableItem> = {}): ScorableItem => ({
  attemptItemId: 'ai-2',
  ordinal: 2,
  topicId: 'topic-1',
  pointValue: 1,
  key: {
    format: 'short_answer',
    explanation: null,
    acceptedAnswers: [
      { value: 'must not', matchMode: 'normalized', numericTolerance: null },
      { value: "mustn't", matchMode: 'normalized', numericTolerance: null },
    ],
  },
  ...over,
})

const extended = (over: Partial<ScorableItem> = {}): ScorableItem => ({
  attemptItemId: 'ai-3',
  ordinal: 3,
  topicId: 'topic-1',
  pointValue: 2,
  key: {
    format: 'extended',
    explanation: null,
    parts: [
      { ordinal: 1, format: 'mcq', pointValue: 1, topicId: 'topic-1', correctLabel: 'Ա', explanation: null },
      { ordinal: 2, format: 'mcq', pointValue: 1, topicId: 'topic-2', correctLabel: 'Բ', explanation: null },
    ],
  },
  ...over,
})

// ---------------------------------------------------------------------------

describe('R1 — a correct mcq earns the item’s full point value', () => {
  // Source: engine §9 ("response equals the keyed option's label … whole
  // point_value"). LX-2 stores the key as item_option.is_correct against a
  // `label`, and the README states the rule the label exists for: "Answer keys
  // are never positional. An option's label is its identity and sort_order is
  // only its printed position."
  it('awards the full point value for the keyed label', () => {
    const [scored] = scoreQuestion(mcq({ pointValue: 3 }), { kind: 'mcq', label: 'Բ' }, config)
    expect(scored?.correct).toBe(true)
    expect(scored?.pointsAwarded).toBe(3)
    expect(scored?.answered).toBe(true)
  })

  it('matches by label and not by position, because options are shuffled per attempt', () => {
    // The generator shuffles presented options, so a scorer comparing indexes
    // would mark a different question than the pupil was shown. There is no
    // index in the response shape at all — this asserts the consequence.
    const key = mcq({ key: { format: 'mcq', correctLabel: 'Դ', explanation: null } })
    expect(scoreQuestion(key, { kind: 'mcq', label: 'Դ' }, config)[0]?.correct).toBe(true)
    expect(scoreQuestion(key, { kind: 'mcq', label: 'Ա' }, config)[0]?.correct).toBe(false)
  })
})

describe('R2 — a short answer is correct under its own match mode', () => {
  // Source: engine §9 ("matches an accepted answer under its match_mode").
  // LX-2: item_accepted_answer.match_mode ∈ (exact, normalized, numeric) with
  // numeric_tolerance, and a partial unique index enforcing one primary answer.
  it('accepts any listed accepted answer, folding case and whitespace when normalized', () => {
    for (const text of ['must not', "mustn't", '  MUST   NOT  ']) {
      expect(scoreQuestion(shortAnswer(), { kind: 'short_answer', text }, config)[0]?.correct, text).toBe(true)
    }
    expect(scoreQuestion(shortAnswer(), { kind: 'short_answer', text: 'should not' }, config)[0]?.correct).toBe(false)
  })

  it('honours exact, normalized and numeric as three different rules', () => {
    expect(matchesAccepted('Yerevan', { value: 'Yerevan', matchMode: 'exact', numericTolerance: null })).toBe(true)
    expect(matchesAccepted('yerevan', { value: 'Yerevan', matchMode: 'exact', numericTolerance: null })).toBe(false)
    expect(matchesAccepted(' yerevan ', { value: 'Yerevan', matchMode: 'normalized', numericTolerance: null })).toBe(true)

    const numeric = { value: '0.5', matchMode: 'numeric' as const, numericTolerance: 0.01 }
    expect(matchesAccepted('0.5', numeric)).toBe(true)
    expect(matchesAccepted('0,5', numeric)).toBe(true) // decimal comma
    expect(matchesAccepted('0.505', numeric)).toBe(true) // inside tolerance
    expect(matchesAccepted('0.7', numeric)).toBe(false)
  })
})

describe('R3 — a wrong answer scores zero when negative marking is off', () => {
  // Source: blueprint data — allow_negative_marking is false on all nine seeded
  // blueprints. LX-2 makes it a column, so this is configuration, not a constant.
  it('awards nothing and takes nothing away', () => {
    const [scored] = scoreQuestion(mcq(), { kind: 'mcq', label: 'Ա' }, config)
    expect(scored?.correct).toBe(false)
    expect(scored?.pointsAwarded).toBe(0)
    expect(scored?.answered).toBe(true)
  })
})

describe('R4 — a wrong answer is penalised when negative marking is on', () => {
  // Source: LX-2 blueprint.allow_negative_marking; §9.6 "the engine supports it
  // as configuration".
  //
  // IMPORTANT: §9.6 also says negative marking being off "is a placeholder
  // awaiting [RESEARCH R7]" — nobody has established whether the real ATC
  // examination penalises a wrong answer. This test pins our implementation,
  // not the ATC's rule. If R7 comes back saying the penalty exists and is not
  // one third, this test is what changes.
  it('subtracts a third of the point value, and only from an answered question', () => {
    const negative: ScoringConfig = { ...config, allowNegativeMarking: true }
    const [wrong] = scoreQuestion(mcq({ pointValue: 3 }), { kind: 'mcq', label: 'Ա' }, negative)
    expect(wrong?.pointsAwarded).toBe(-1)

    const [right] = scoreQuestion(mcq({ pointValue: 3 }), { kind: 'mcq', label: 'Բ' }, negative)
    expect(right?.pointsAwarded).toBe(3)
  })
})

describe('R5 — an unanswered question scores zero and is never penalised', () => {
  // Source: §9.6 "Unanswered ≠ incorrect in the reporting, even when both score
  // zero." The half that matters most is the negative-marking case: a pupil who
  // ran out of time must not be punished for the questions they never reached.
  it('scores zero with negative marking off', () => {
    const [scored] = scoreQuestion(mcq(), null, config)
    expect(scored?.pointsAwarded).toBe(0)
    expect(scored?.answered).toBe(false)
    expect(scored?.correct).toBe(false)
  })

  it('still scores zero — not a penalty — with negative marking on', () => {
    const negative: ScoringConfig = { ...config, allowNegativeMarking: true }
    expect(scoreQuestion(mcq(), null, negative)[0]?.pointsAwarded).toBe(0)
  })

  it('treats a whitespace-only response as unanswered rather than wrong', () => {
    const [scored] = scoreQuestion(shortAnswer(), { kind: 'short_answer', text: '   ' }, config)
    expect(scored?.answered).toBe(false)
    expect(scored?.pointsAwarded).toBe(0)
  })
})

describe('R6 — a multi-part task earns partial credit, claim by claim', () => {
  // Source: engine §9 ("each part scored independently | sum of the correct
  // parts' point values"). LX-2 models an extended task as a parent item whose
  // claims are child rows, each with its own point_value and its own topic.
  //
  // Not in conflict with §9.6's "partial credit for multi-select is NONE in
  // MVP": that rule is about one item with several checkboxes, which this
  // schema does not have. `extended` is several scored questions sharing a
  // preamble, and scoring them all-or-nothing would mean a pupil who got five
  // of six claims right scored zero.
  it('awards the correct claims and not the wrong ones', () => {
    const scored = scoreQuestion(
      extended(),
      { kind: 'extended', parts: [{ ordinal: 1, label: 'Ա' }, { ordinal: 2, label: 'Գ' }] },
      config,
    )
    expect(scored).toHaveLength(2)
    expect(scored[0]?.correct).toBe(true)
    expect(scored[1]?.correct).toBe(false)
    expect(scored.reduce((total, q) => total + q.pointsAwarded, 0)).toBe(1)
  })

  it('scores each claim against its own topic, so the breakdown works at claim level', () => {
    const scored = scoreQuestion(
      extended(),
      { kind: 'extended', parts: [{ ordinal: 1, label: 'Ա' }, { ordinal: 2, label: 'Բ' }] },
      config,
    )
    expect(scored.map((q) => q.topicId)).toEqual(['topic-1', 'topic-2'])
  })

  it('counts an unanswered claim as unanswered, not as a wrong claim', () => {
    const scored = scoreQuestion(extended(), { kind: 'extended', parts: [{ ordinal: 1, label: 'Ա' }] }, config)
    expect(scored[0]?.answered).toBe(true)
    expect(scored[1]?.answered).toBe(false)
    expect(scored[1]?.correct).toBe(false)
  })
})

describe('R7 — the result counts unanswered apart from incorrect', () => {
  // Source: §9.6. "A pupil who ran out of time has a pacing problem; a pupil who
  // answered wrong has a knowledge problem. Different feedback, so keep the
  // counts separate." This is the rule the whole results page rests on.
  it('reports three counts that sum to the number of questions', () => {
    const items = [mcq(), shortAnswer(), extended()]
    const responses = new Map<string, AnswerResponse | null>([
      ['ai-1', { kind: 'mcq', label: 'Բ' }], // correct
      ['ai-2', { kind: 'short_answer', text: 'should not' }], // wrong
      // ai-3 never answered: two unanswered claims
    ])

    const result = scoreAttempt(items, responses, config)
    expect(result.correctCount).toBe(1)
    expect(result.incorrectCount).toBe(1)
    expect(result.unansweredCount).toBe(2)
    expect(result.correctCount + result.incorrectCount + result.unansweredCount).toBe(result.questions.length)
  })

  it('scores an untouched paper as zero without calling anything wrong', () => {
    const result = scoreAttempt([mcq(), shortAnswer(), extended()], new Map(), config)
    expect(result.rawPoints).toBe(0)
    expect(result.incorrectCount).toBe(0)
    expect(result.unansweredCount).toBe(4)
  })
})

describe('R8 — the reported scale is the blueprint’s, and its basis is declared', () => {
  // Source: LX-2 blueprint.final_scale_min / final_scale_max — 0..20 on every
  // seeded blueprint — and blueprint.conversion_table_ref, which names a table
  // per subject (ATC_ENG_LANG_CONVERSION_V1 and friends).
  //
  // THE GAP: none of those conversion tables was ever supplied. The reference
  // string appears in the blueprint JSON, the seed, the schema and the attempt
  // snapshot, and nothing reads it because there is nothing to read. A real ATC
  // mapping is a published lookup table and is not linear — that is what a
  // conversion table is for. So `scaledScore` is the right shape on the right
  // bounds by the wrong function, and `scaleBasis` says so out loud.
  it('maps raw points onto the blueprint’s bounds', () => {
    expect(scale(0, 80, config)).toBe(0)
    expect(scale(80, 80, config)).toBe(20)
    expect(scale(40, 80, config)).toBe(10)
  })

  it('clamps below the floor, so negative marking never shows a negative score', () => {
    expect(scale(-5, 80, { ...config, allowNegativeMarking: true })).toBe(0)
  })

  it('declares the score a linear approximation, because we hold no ATC conversion table', () => {
    expect(scaleBasisFor(config)).toBe('linear_approximation')
    expect(scoreAttempt([mcq()], new Map(), config).scaleBasis).toBe('linear_approximation')
  })

  it('declares it for every seeded subject’s table reference, none of which we hold', () => {
    for (const ref of [
      'ATC_MATH_CONVERSION_V1',
      'ATC_ENG_LANG_CONVERSION_V1',
      'ATC_ARM_HIST_CONVERSION_V1',
      'ATC_CHEMISTRY_CONVERSION_V1',
    ]) {
      expect(scaleBasisFor({ ...config, conversionTableRef: ref }), ref).toBe('linear_approximation')
    }
  })
})

describe('R9 — the result records which scoring version produced it', () => {
  // Source: §9.6 "versioned via scoring_version"; EDU-35's acceptance criteria.
  // Marks are only comparable between attempts scored under the same rules, so
  // a stored version is what makes a later rescore detectable.
  it('stamps the scoring version on every result', () => {
    expect(scoreAttempt([mcq()], new Map(), config).scoringVersion).toBe(SCORING_VERSION)
    expect(SCORING_VERSION).toMatch(/^lx\d+\./)
  })
})

describe('R10 — a topic’s total is its blueprint coverage, not the pupil’s completeness', () => {
  // NOT an LX-2 rule: LX-2 does not define the per-topic denominator, so this is
  // our decision and it is recorded in docs/lx6-student-ui.md.
  //
  // `questionCount` counts every question the blueprint put under that topic,
  // answered or not. The alternative — dividing by what the pupil attempted —
  // would show a student who answered one question of ten and got it right as
  // "100% on this topic", which is the opposite of revision feedback.
  //
  // Three states are derivable from the three stored numbers:
  //   correct   = correctCount
  //   wrong     = answeredCount - correctCount
  //   unanswered= questionCount - answeredCount
  it('counts unanswered questions in the topic total', () => {
    const items = [
      mcq({ attemptItemId: 'a', ordinal: 1, topicId: 'T1' }),
      mcq({ attemptItemId: 'b', ordinal: 2, topicId: 'T1' }),
      mcq({ attemptItemId: 'c', ordinal: 3, topicId: 'T1' }),
    ]
    // One right, one wrong, one never touched.
    const responses = new Map<string, AnswerResponse | null>([
      ['a', { kind: 'mcq', label: 'Բ' }],
      ['b', { kind: 'mcq', label: 'Ա' }],
    ])

    const [topic] = scoreAttempt(items, responses, config).topics
    expect(topic?.questionCount).toBe(3)
    expect(topic?.answeredCount).toBe(2)
    expect(topic?.correctCount).toBe(1)

    // The three states the results page must distinguish.
    expect(topic!.correctCount).toBe(1)
    expect(topic!.answeredCount - topic!.correctCount).toBe(1)
    expect(topic!.questionCount - topic!.answeredCount).toBe(1)
  })

  it('keeps max_points on blueprint coverage too, so a skipped question still counts against the topic', () => {
    const items = [
      mcq({ attemptItemId: 'a', ordinal: 1, topicId: 'T1', pointValue: 2 }),
      mcq({ attemptItemId: 'b', ordinal: 2, topicId: 'T1', pointValue: 2 }),
    ]
    const [topic] = scoreAttempt(items, new Map(), config).topics
    expect(topic?.maxPoints).toBe(4)
    expect(topic?.rawPoints).toBe(0)
  })
})
