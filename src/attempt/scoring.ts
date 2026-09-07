/**
 * Scoring: a pure function of (what was asked, what was answered, how to mark).
 *
 * No database access, no clock, no Prisma import — the same separation
 * `src/authoring/preflight.ts` already uses, and for the same reason. Marking is
 * where a subtle mistake is most expensive and least visible: a wrong deadline
 * is noticed in seconds and a wrong mark is noticed never. So it is testable
 * without Postgres, and `tests/unit/attempt-scoring.test.ts` tests it there.
 *
 * Three formats, because the item schema really has three. The platform design
 * doc assumed single-choice throughout and that assumption does not survive
 * contact with `short_answer` (a match-mode question) or `extended` (a
 * part-scored question whose claims each keep their own topic).
 */

import type {
  AcceptedAnswerKey,
  AnswerKey,
  AnswerResponse,
  MatchMode,
  PartKey,
  ScaleBasis,
} from './types.js'

/** Bump when a marking rule changes, so old attempts keep their old marks. */
export const SCORING_VERSION = 'lx5.1'

export interface ScorableItem {
  attemptItemId: string
  ordinal: number
  /** The top-level item's topic. Claims carry their own inside the key. */
  topicId: string
  pointValue: number
  key: AnswerKey
}

export interface ScoredQuestion {
  attemptItemId: string
  ordinal: number
  topicId: string
  pointValue: number
  pointsAwarded: number
  answered: boolean
  correct: boolean
}

export interface TopicTally {
  topicId: string
  rawPoints: number
  maxPoints: number
  correctCount: number
  answeredCount: number
  questionCount: number
}

export interface ScoreResult {
  rawPoints: number
  maxPoints: number
  scaledScore: number
  /**
   * Always `linear_approximation` today. A results view must show the raw score
   * as the headline figure and label anything scaled as approximate until this
   * reads `official_conversion_table`.
   */
  scaleBasis: ScaleBasis
  correctCount: number
  incorrectCount: number
  /**
   * Counted separately from incorrect even though both score zero. A pupil who
   * ran out of time and a pupil who guessed wrong need different advice, and
   * one number for both hides which one they are (design doc §9.6).
   */
  unansweredCount: number
  scoringVersion: string
  questions: ScoredQuestion[]
  topics: TopicTally[]
}

export interface ScoringConfig {
  /**
   * From the blueprint snapshot. `false` on every seeded blueprint — and the
   * platform design doc §9.6 marks that a *placeholder awaiting research R7*,
   * not a confirmed ATC rule. The engine supports it either way; what nobody
   * has established is which way the real examination works.
   */
  allowNegativeMarking: boolean
  finalScaleMin: number
  finalScaleMax: number
  /**
   * The blueprint's `conversion_table_ref`. Carried so `scaleBasisFor` can say
   * whether we hold the table it names. We do not hold any of them.
   */
  conversionTableRef: string | null
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

/**
 * `normalized` folds case and whitespace and nothing else.
 *
 * It deliberately does not strip punctuation: `don't` and `dont` are not the
 * same answer to a question about contractions, and a pupil who writes the
 * second has made the mistake the item is testing for. An item that wants to
 * accept both says so by listing both — which the ENG bank already does, and
 * which is reviewable in a way a silent normalisation rule is not.
 *
 * `toLocaleLowerCase` without a locale argument uses the host default. Armenian
 * casing is regular here (no dotted-I problem), so this is safe for both
 * scripts the item bank uses.
 */
function normalize(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase()
}

function numeric(value: string): number | null {
  const cleaned = value.trim().replace(',', '.')
  if (cleaned === '') return null
  const parsed = Number(cleaned)
  return Number.isFinite(parsed) ? parsed : null
}

export function matchesAccepted(response: string, accepted: AcceptedAnswerKey): boolean {
  const mode: MatchMode = accepted.matchMode
  if (mode === 'exact') return response.trim() === accepted.value.trim()
  if (mode === 'normalized') return normalize(response) === normalize(accepted.value)

  const got = numeric(response)
  const want = numeric(accepted.value)
  if (got === null || want === null) return false
  const tolerance = accepted.numericTolerance ?? 0
  return Math.abs(got - want) <= tolerance
}

function matchesAnyAccepted(response: string, accepted: readonly AcceptedAnswerKey[]): boolean {
  return accepted.some((candidate) => matchesAccepted(response, candidate))
}

// ---------------------------------------------------------------------------
// Marking one question
// ---------------------------------------------------------------------------

/** An answer counts as given only if it carries something to mark. */
function isAnswered(response: AnswerResponse | null | undefined): boolean {
  if (!response) return false
  if (response.kind === 'mcq') return response.label.trim() !== ''
  if (response.kind === 'short_answer') return response.text.trim() !== ''
  return response.parts.some((p) => (p.label ?? p.text ?? '').trim() !== '')
}

function markPart(part: PartKey, response: ExtendedPartResponse | undefined): boolean {
  if (!response) return false
  if (part.format === 'mcq') {
    const label = response.label
    if (label === undefined || label.trim() === '') return false
    // Compared by label, never by position: the presented order is shuffled per
    // attempt, so an index would mark a different question than the one shown.
    return part.correctLabel !== undefined && label.trim() === part.correctLabel.trim()
  }
  const text = response.text
  if (text === undefined || text.trim() === '') return false
  return matchesAnyAccepted(text, part.acceptedAnswers ?? [])
}

interface ExtendedPartResponse {
  ordinal: number
  label?: string | undefined
  text?: string | undefined
}

/**
 * One question's marks. An `extended` task is scored claim by claim and its
 * marks summed, so a pupil who gets three of six claims right gets three
 * points rather than nothing.
 */
export function scoreQuestion(
  item: ScorableItem,
  response: AnswerResponse | null | undefined,
  config: ScoringConfig,
): ScoredQuestion[] {
  const answered = isAnswered(response)

  if (item.key.format === 'extended') {
    const parts = item.key.parts ?? []
    const given: Map<number, ExtendedPartResponse> = new Map(
      response && response.kind === 'extended'
        ? response.parts.map((p) => [p.ordinal, p] as const)
        : [],
    )

    // Each claim is its own scored question so that the per-topic breakdown is
    // per claim — an extended task spanning two topics reports against both.
    return parts.map((part) => {
      const partResponse = given.get(part.ordinal)
      const partAnswered = partResponse !== undefined && (partResponse.label ?? partResponse.text ?? '').trim() !== ''
      const correct = markPart(part, partResponse)
      return {
        attemptItemId: item.attemptItemId,
        ordinal: item.ordinal,
        topicId: part.topicId,
        pointValue: part.pointValue,
        pointsAwarded: award(correct, partAnswered, part.pointValue, config),
        answered: partAnswered,
        correct,
      }
    })
  }

  let correct = false
  if (item.key.format === 'mcq' && response && response.kind === 'mcq') {
    correct =
      item.key.correctLabel !== undefined &&
      response.label.trim() === item.key.correctLabel.trim()
  } else if (item.key.format === 'short_answer' && response && response.kind === 'short_answer') {
    correct = matchesAnyAccepted(response.text, item.key.acceptedAnswers ?? [])
  }

  return [
    {
      attemptItemId: item.attemptItemId,
      ordinal: item.ordinal,
      topicId: item.topicId,
      pointValue: item.pointValue,
      pointsAwarded: award(correct, answered, item.pointValue, config),
      answered,
      correct,
    },
  ]
}

/**
 * Negative marking penalises a wrong answer but never an unanswered one — the
 * distinction the whole feature rests on. `allowNegativeMarking` is false on
 * every blueprint today; this exists so that turning it on is a data change.
 */
function award(correct: boolean, answered: boolean, pointValue: number, config: ScoringConfig): number {
  if (correct) return pointValue
  if (answered && config.allowNegativeMarking) return -pointValue / 3
  return 0
}

// ---------------------------------------------------------------------------
// Marking a paper
// ---------------------------------------------------------------------------

const round2 = (n: number): number => Math.round(n * 100) / 100

export function scoreAttempt(
  items: readonly ScorableItem[],
  responses: ReadonlyMap<string, AnswerResponse | null>,
  config: ScoringConfig,
): ScoreResult {
  const questions = items.flatMap((item) =>
    scoreQuestion(item, responses.get(item.attemptItemId) ?? null, config),
  )

  const rawPoints = round2(questions.reduce((total, q) => total + q.pointsAwarded, 0))
  const maxPoints = round2(questions.reduce((total, q) => total + q.pointValue, 0))

  const tallies = new Map<string, TopicTally>()
  for (const q of questions) {
    const tally = tallies.get(q.topicId) ?? {
      topicId: q.topicId,
      rawPoints: 0,
      maxPoints: 0,
      correctCount: 0,
      answeredCount: 0,
      questionCount: 0,
    }
    tally.rawPoints += q.pointsAwarded
    tally.maxPoints += q.pointValue
    tally.correctCount += q.correct ? 1 : 0
    tally.answeredCount += q.answered ? 1 : 0
    tally.questionCount += 1
    tallies.set(q.topicId, tally)
  }

  for (const tally of tallies.values()) {
    tally.rawPoints = round2(tally.rawPoints)
    tally.maxPoints = round2(tally.maxPoints)
  }

  return {
    rawPoints,
    maxPoints,
    scaledScore: scale(rawPoints, maxPoints, config),
    scaleBasis: scaleBasisFor(config),
    correctCount: questions.filter((q) => q.correct).length,
    incorrectCount: questions.filter((q) => !q.correct && q.answered).length,
    unansweredCount: questions.filter((q) => !q.answered).length,
    scoringVersion: SCORING_VERSION,
    questions,
    topics: [...tallies.values()],
  }
}

/**
 * Raw points onto the blueprint's reporting scale.
 *
 * **This is a linear approximation and it is not the ATC's scale.** LX-2 gives
 * the bounds (`final_scale_min` / `final_scale_max`, 0–20 on every seeded
 * blueprint) and a *reference* to the mapping — `conversion_table_ref`, e.g.
 * `ATC_ENG_LANG_CONVERSION_V1`. **The table that reference names was never
 * supplied.** Grep it: the string appears in the blueprint JSON, the seed, the
 * schema and the snapshot, and nothing anywhere reads it, because there is
 * nothing to read.
 *
 * The real ATC mapping is a published lookup table and is not linear — the
 * whole reason a conversion table exists is that raw-to-scaled is not a
 * straight line. So the number this returns is the right shape, on the right
 * bounds, by the wrong function.
 *
 * That is why `scaleBasis` exists and why it is on the result rather than in a
 * comment: a results page cannot show this number as "your ATC score" by
 * accident, because it has to read a field that says the number is an
 * approximation. When the table arrives, it is loaded here, the basis becomes
 * `official_conversion_table`, and every caller that was labelling the caveat
 * keeps working.
 *
 * Clamped, because negative marking can take a raw total below zero and a pupil
 * is never shown a score below the scale's floor.
 */
export function scale(rawPoints: number, maxPoints: number, config: ScoringConfig): number {
  if (maxPoints <= 0) return config.finalScaleMin
  const fraction = Math.min(1, Math.max(0, rawPoints / maxPoints))
  const span = config.finalScaleMax - config.finalScaleMin
  return round2(config.finalScaleMin + fraction * span)
}

/**
 * Which mapping produced `scaledScore`. Always `linear_approximation` today —
 * see `scale()`. Present so that "we do not have the official table" is a fact
 * the UI must handle, not a caveat somebody has to remember.
 */
export function scaleBasisFor(config: ScoringConfig): ScaleBasis {
  // Deliberately not "does the ref exist": the *reference* always exists on a
  // seeded blueprint. What is missing is the table it points at, and until
  // something can load one, no attempt can be scored on the official mapping.
  return CONVERSION_TABLES.has(config.conversionTableRef ?? '')
    ? 'official_conversion_table'
    : 'linear_approximation'
}

/**
 * Empty, and that is the finding rather than an oversight. Populating this is
 * blocked on the ATC conversion manuals, which LX-2 references and did not
 * include. See docs/lx5-attempt-engine.md.
 */
const CONVERSION_TABLES = new Map<string, never>()
