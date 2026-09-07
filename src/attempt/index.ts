/**
 * LX-5 — the attempt engine. The whole public surface.
 *
 * Generate a paper from a blueprint, hand a pupil an attempt, take their
 * answers one at a time, and mark it — with the server as the sole authority on
 * the clock, the paper and the answer key.
 *
 * **These are the contracts an HTTP layer maps onto, one to one.** There is no
 * HTTP layer in this repository and no identity provider, so this ticket stops
 * at typed function signatures plus a CLI, exactly as the authoring half does.
 * `generateAttempt` is `POST /attempts`, `getAttempt` is `GET /attempts/:ref`,
 * `saveAnswer` is `PUT /attempts/:ref/answers/:ordinal`, `submitAttempt` is
 * `POST /attempts/:ref/submission`. See docs/lx5-attempt-engine.md §"No HTTP".
 *
 * Nothing here is the enforcement layer, and that is deliberate:
 *
 *   * the answer key is unreachable because `attempt_item_presentation` has no
 *     key column, not because this module is careful;
 *   * the deadline cannot be forged because the transition trigger overwrites
 *     `started_at` and `deadline_at`, not because this module ignores the
 *     caller;
 *   * an attempt cannot be scored twice because `attempt_result.attempt_id` is
 *     a primary key and the claim is a conditional UPDATE, not because this
 *     module checks first.
 *
 * This is the layer that makes the correct path the short one.
 */

import type { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { AttemptError } from './errors.js'
import {
  GENERATOR_VERSION,
  RECENT_ATTEMPT_WINDOW,
  buildAnswerKey,
  buildPresented,
  orderPaper,
  selectItems,
  type RuleSpec,
  type SourceItem,
} from './generator.js'
import { mulberry32, randomSeed } from './random.js'
import * as repo from './repository.js'
import { SCORING_VERSION, scoreAttempt, type ScorableItem, type ScoringConfig } from './scoring.js'
import type {
  AnswerResponse,
  AttemptItemView,
  AttemptResultView,
  AttemptReviewItemView,
  AttemptReviewView,
  AttemptSummary,
  AttemptView,
  ItemFormat,
  Presented,
} from './types.js'

export { AttemptError, AttemptGenerationError, describeShortfall } from './errors.js'
export type { RuleShortfall } from './errors.js'
export { GENERATOR_VERSION, RECENT_ATTEMPT_WINDOW, buildAnswerKey, buildPresented, selectItems } from './generator.js'
export type { RuleSpec, SelectedItem, SourceItem } from './generator.js'
export {
  RESYNC_AFTER_GAP_MS,
  RESYNC_INTERVAL_MS,
  driftSeconds,
  formatRemaining,
  hasExpired,
  monotonicNow,
  needsResync,
  remainingSecondsAt,
  syncClock,
} from './countdown.js'
export type { ClockSync, ServerClockReading } from './countdown.js'
export { mulberry32, randomSeed, sample, shuffle } from './random.js'
export { SCORING_VERSION, matchesAccepted, scale, scaleBasisFor, scoreAttempt, scoreQuestion } from './scoring.js'
export type { ScorableItem, ScoreResult, ScoredQuestion, ScoringConfig, TopicTally } from './scoring.js'
export * from './types.js'

const num = repo.num

// ---------------------------------------------------------------------------
// Students
// ---------------------------------------------------------------------------

export async function addStudent(
  prisma: PrismaClient,
  externalRef: string,
  displayName?: string,
): Promise<{ externalRef: string }> {
  if (externalRef.trim() === '') throw AttemptError.of('a student needs an external reference')
  const student = await prisma.student.upsert({
    where: { externalRef },
    update: displayName === undefined ? {} : { displayName },
    create: displayName === undefined ? { externalRef } : { externalRef, displayName },
    select: { externalRef: true },
  })
  return student
}

// ---------------------------------------------------------------------------
// Generation
// ---------------------------------------------------------------------------

export interface GenerateOptions {
  blueprintCode: string
  studentRef: string
  /** Persisted for audit. Omitted means one is generated. */
  seed?: bigint
  /** Escape hatch for tests and for the "this pupil has seen everything" call. */
  recentAttemptWindow?: number
}

/**
 * `POST /attempts`. Assemble a paper, or refuse and say which rule beat us.
 *
 * The refusal is the interesting half. A generator that returns a short paper
 * when a node is depleted produces a practice test that under-samples exactly
 * the topic the pupil most needs practice at, and reports a score as if it had
 * not — so a shortfall on any single rule aborts the whole request, and the
 * error names every failed rule with the arithmetic behind it.
 */
export async function generateAttempt(
  prisma: PrismaClient,
  options: GenerateOptions,
): Promise<AttemptSummary> {
  const student = await repo.resolveStudent(prisma, options.studentRef)
  const blueprint = await repo.loadBlueprint(prisma, options.blueprintCode)

  const rules: RuleSpec[] = blueprint.sections.flatMap((section) =>
    section.rules.map((rule): RuleSpec => ({
      ruleId: rule.id,
      sectionId: section.id,
      sectionOrdinal: section.ordinal,
      ruleOrdinal: rule.ordinal,
      topicCode: rule.topic?.code ?? null,
      difficulty: rule.difficulty,
      format: rule.format,
      itemCount: rule.itemCount,
      pointValuePerItem: num(rule.pointValuePerItem),
    })),
  )
  if (rules.length === 0) {
    throw AttemptError.of(
      `blueprint ${blueprint.code} has sections but no rules, so there is nothing to select. A blueprint without topic rules cannot generate a paper.`,
    )
  }

  const window = options.recentAttemptWindow ?? RECENT_ATTEMPT_WINDOW
  const [pools, recentlySeen] = await Promise.all([
    poolsFor(prisma, rules),
    repo.recentlySeenItemIds(prisma, student.id, blueprint.id, window),
  ])

  const seed = options.seed ?? randomSeed()
  const rng = mulberry32(seed)

  // Throws AttemptGenerationError, listing every rule that failed rather than
  // the first. Deliberately not caught here: there is no partial paper to
  // salvage and no relaxation ladder to fall down (design note §7 Q3).
  const chosen = orderPaper(selectItems({ blueprintCode: blueprint.code, rules, pools, recentlySeen, rng }), rng)

  const sources = await repo.loadItemsForSnapshot(prisma, chosen.map((c) => c.itemId))
  const ruleById = new Map(rules.map((rule) => [rule.ruleId, rule]))

  const rows = chosen.map((selection, index) => {
    const raw = sources.get(selection.itemId)
    if (!raw) throw AttemptError.of(`item ${selection.itemId} vanished between selection and snapshot`)
    const source = toSourceItem(raw)
    const rule = ruleById.get(selection.ruleId)
    return {
      ordinal: index + 1,
      sectionOrdinal: selection.sectionOrdinal,
      itemId: source.id,
      topicId: source.topicId,
      ruleId: selection.ruleId,
      // The rule's point value governs, not the item's: the same item can be
      // worth different marks in different papers, and the blueprint decides.
      pointValue: rule?.pointValuePerItem ?? source.pointValue,
      presented: buildPresented(source, rng),
      answerKey: buildAnswerKey(source),
    }
  })

  const snapshot = {
    code: blueprint.code,
    version: blueprint.version,
    name: blueprint.name,
    durationMinutes: blueprint.durationMinutes,
    totalItemCount: blueprint.totalItemCount,
    totalPointValue: num(blueprint.totalPointValue),
    finalScaleMin: num(blueprint.finalScaleMin),
    finalScaleMax: num(blueprint.finalScaleMax),
    allowNegativeMarking: blueprint.allowNegativeMarking,
    conversionTableRef: blueprint.conversionTableRef,
    lateWritePolicy: blueprint.lateWritePolicy,
    graceSeconds: blueprint.graceSeconds,
    sections: blueprint.sections.map((section) => ({
      ordinal: section.ordinal,
      name: section.name,
      itemCount: section.itemCount,
      pointValue: num(section.pointValue),
    })),
  }

  const created = await prisma.$transaction(async (tx) => {
    const publicRef = await repo.nextAttemptRef(tx)
    const attempt = await tx.attempt.create({
      data: {
        publicRef,
        studentId: student.id,
        blueprintId: blueprint.id,
        subjectId: blueprint.subjectId,
        seed,
        generatorVersion: GENERATOR_VERSION,
        blueprintSnapshot: snapshot as unknown as Prisma.InputJsonValue,
        durationMinutes: blueprint.durationMinutes,
        lateWritePolicy: blueprint.lateWritePolicy,
        graceSeconds: blueprint.graceSeconds,
      },
      select: { id: true, publicRef: true, createdAt: true },
    })

    for (const row of rows) {
      await tx.attemptItem.create({
        data: {
          attemptId: attempt.id,
          ordinal: row.ordinal,
          sectionOrdinal: row.sectionOrdinal,
          itemId: row.itemId,
          topicId: row.topicId,
          ruleId: row.ruleId,
          pointValue: row.pointValue,
          presented: row.presented as unknown as Prisma.InputJsonValue,
          answerKey: row.answerKey as unknown as Prisma.InputJsonValue,
        },
      })
    }

    return attempt
  })

  return {
    ref: created.publicRef,
    status: 'generated',
    blueprintCode: blueprint.code,
    subjectCode: blueprint.subject.code,
    durationMinutes: blueprint.durationMinutes,
    itemCount: rows.length,
    totalPointValue: rows.reduce((total, row) => total + row.pointValue, 0),
    createdAt: created.createdAt,
  }
}

async function poolsFor(prisma: PrismaClient, rules: readonly RuleSpec[]): Promise<Map<string, string[]>> {
  const pools = new Map<string, string[]>()
  for (const rule of rules) {
    pools.set(rule.ruleId, await repo.eligibleItemIds(prisma, rule.ruleId))
  }
  return pools
}

function toSourceItem(raw: repo.ItemForSnapshot): SourceItem {
  return {
    id: raw.id,
    publicRef: raw.publicRef,
    format: raw.format,
    pointValue: num(raw.pointValue),
    stem: raw.stem,
    explanation: raw.explanation,
    topicId: raw.topicId,
    topicCode: raw.topic.code,
    options: raw.options.map((o) => ({ label: o.label, body: o.body, isCorrect: o.isCorrect })),
    acceptedAnswers: raw.acceptedAnswers.map((a) => ({
      value: a.value,
      matchMode: a.matchMode,
      numericTolerance: a.numericTolerance === null ? null : num(a.numericTolerance),
    })),
    parts: raw.parts.map((part) => ({
      partOrdinal: part.partOrdinal ?? 0,
      format: part.format === 'extended' ? 'mcq' : part.format,
      pointValue: num(part.pointValue),
      stem: part.stem,
      explanation: part.explanation,
      topicId: part.topicId,
      topicCode: part.topic.code,
      options: part.options.map((o) => ({ label: o.label, body: o.body, isCorrect: o.isCorrect })),
      acceptedAnswers: part.acceptedAnswers.map((a) => ({
        value: a.value,
        matchMode: a.matchMode,
        numericTolerance: a.numericTolerance === null ? null : num(a.numericTolerance),
      })),
    })),
  }
}

// ---------------------------------------------------------------------------
// Starting, resuming
// ---------------------------------------------------------------------------

/**
 * Start the clock. The paper is not returned before this, so a pupil cannot
 * read the questions while the clock is stopped.
 *
 * `started_at` and `deadline_at` are written by the database trigger. This
 * function does not compute them and there is no parameter through which a
 * caller could supply one.
 */
export async function startAttempt(prisma: PrismaClient, ref: string): Promise<AttemptView> {
  const header = await repo.readAttemptHeader(prisma, ref)
  if (header.status !== 'generated') {
    throw AttemptError.of(
      header.status === 'in_progress'
        ? `attempt ${ref} is already in progress — fetch it to resume rather than starting it again`
        : `attempt ${ref} is at ${header.status} and cannot be started`,
    )
  }
  const started = await repo.startClock(prisma, header.id)
  if (!started) throw AttemptError.of(`attempt ${ref} was started by somebody else at the same moment`)
  return getAttempt(prisma, ref)
}

/**
 * `GET /attempts/:ref`. Resume, and the reason resume needs nothing from the
 * client but the reference.
 *
 * Every part of the state a client might otherwise have held is read from the
 * server: which items, which answers, and how long is left. `remainingSeconds`
 * is `deadline_at - now()` evaluated in Postgres, so an attempt fetched two
 * hours after it was abandoned reports two hours less — automatically, with no
 * tick and no client-supplied elapsed time. There is no request field a
 * duration could arrive in.
 */
export async function getAttempt(prisma: PrismaClient, ref: string): Promise<AttemptView> {
  const header = await repo.readAttemptHeader(prisma, ref)

  // The paper is not part of a `generated` attempt's representation: the clock
  // has not started, so returning the questions would let a pupil read them for
  // free.
  const items = header.status === 'generated' ? [] : await presentationViews(prisma, header.id)

  return {
    ref: header.public_ref,
    status: header.status,
    blueprintCode: header.blueprint_code,
    subjectCode: header.subject_code,
    durationMinutes: header.duration_minutes,
    startedAt: header.started_at,
    deadlineAt: header.deadline_at,
    remainingSeconds: header.remaining_seconds,
    serverTime: header.server_time,
    items,
  }
}

async function presentationViews(prisma: PrismaClient, attemptId: string): Promise<AttemptItemView[]> {
  const rows = await repo.readPresentation(prisma, attemptId)
  return rows.map((row): AttemptItemView => {
    const presented: Presented = row.presented
    const view: AttemptItemView = {
      ordinal: row.ordinal,
      sectionOrdinal: row.section_ordinal,
      itemRef: presented.itemRef,
      topicCode: presented.topicCode,
      format: presented.format,
      pointValue: num(row.point_value),
      stem: presented.stem,
    }
    if (presented.options) view.options = presented.options
    if (presented.parts) view.parts = presented.parts
    if (row.answered_at) {
      view.answer = {
        response: row.response,
        flagged: row.flagged ?? false,
        answeredAt: row.answered_at,
      }
    }
    return view
  })
}

// ---------------------------------------------------------------------------
// Answering
// ---------------------------------------------------------------------------

const mcqInput = z.object({ label: z.string().trim().min(1) })
const shortInput = z.object({ text: z.string().trim().min(1) })
const extendedInput = z.object({
  parts: z
    .array(
      z.object({
        ordinal: z.number().int().positive(),
        label: z.string().trim().min(1).optional(),
        text: z.string().trim().min(1).optional(),
      }),
    )
    .min(1),
})

export interface SaveAnswerInput {
  response: unknown
  flagged?: boolean
}

export interface SaveAnswerResult {
  ordinal: number
  savedAt: Date
  remainingSeconds: number | null
}

/**
 * Save one answer, now.
 *
 * Incremental saving is not an optimisation, it is what makes two other
 * features correct. Resume (§3) reads these rows; auto-submit on expiry (§4)
 * marks these rows. If answers lived in client state until a final submit, a
 * closed tab would lose them and an expired attempt would score zero — so this
 * is the source of truth both of those read from, and the final submit carries
 * no answers at all.
 *
 * Note what `submitAttempt` does *not* take: a body. There is no parameter
 * through which a late request could smuggle answers past the deadline, which
 * is the property requirement 4 asks to be tested.
 */
export async function saveAnswer(
  prisma: PrismaClient,
  ref: string,
  ordinal: number,
  input: SaveAnswerInput,
): Promise<SaveAnswerResult> {
  const header = await repo.readAttemptHeader(prisma, ref)
  if (header.status !== 'in_progress') {
    throw AttemptError.of(
      header.status === 'generated'
        ? `attempt ${ref} has not been started`
        : `attempt ${ref} is at ${header.status}; answers are only accepted while it is in progress`,
    )
  }

  const target = await repo.findAttemptItemByOrdinal(prisma, header.id, ordinal)
  if (!target) throw AttemptError.of(`attempt ${ref} has no question ${ordinal}`)

  const response = parseResponse(target.presented, input.response, ordinal)
  const savedAt = await repo.saveAnswerGuarded(prisma, target.id, response, input.flagged ?? false)

  if (!savedAt) {
    // The guard refused. Re-read to say which of the two reasons it was — this
    // is the failure path, where an accurate message is worth the round trip.
    const after = await repo.readAttemptHeader(prisma, ref)
    if (after.status !== 'in_progress') {
      throw AttemptError.of(`attempt ${ref} was ${after.status} by the time the answer arrived`)
    }
    throw AttemptError.of(
      `attempt ${ref} closed at ${after.deadline_at?.toISOString() ?? 'its deadline'} and this answer arrived after it. ` +
        `The grace allowance is ${after.grace_seconds}s under the ${after.late_write_policy} policy.`,
    )
  }

  const refreshed = await repo.readAttemptHeader(prisma, ref)
  return { ordinal, savedAt, remainingSeconds: refreshed.remaining_seconds }
}

/**
 * Validate a response against the question it answers.
 *
 * The membership check — is this label one this pupil was actually shown? —
 * uses the *presented* options, so it reveals nothing: it distinguishes a valid
 * option from a typo, never a right one from a wrong one. Doing it against the
 * key would leak the key through the error message, which is the kind of hole
 * that survives a review of the response shapes.
 */
function parseResponse(presented: Presented, raw: unknown, ordinal: number): AnswerResponse {
  const format: ItemFormat = presented.format

  if (format === 'mcq') {
    const parsed = mcqInput.safeParse(raw)
    if (!parsed.success) {
      throw AttemptError.of(`question ${ordinal} is multiple choice; answer it with { "label": "Ա" }`)
    }
    assertKnownLabel(presented.options ?? [], parsed.data.label, ordinal)
    return { kind: 'mcq', label: parsed.data.label }
  }

  if (format === 'short_answer') {
    const parsed = shortInput.safeParse(raw)
    if (!parsed.success) {
      throw AttemptError.of(`question ${ordinal} is a short answer; answer it with { "text": "..." }`)
    }
    return { kind: 'short_answer', text: parsed.data.text }
  }

  const parsed = extendedInput.safeParse(raw)
  if (!parsed.success) {
    throw AttemptError.of(
      `question ${ordinal} is a multi-claim task; answer it with { "parts": [{ "ordinal": 1, "label": "Ա" }] }`,
    )
  }

  const parts = presented.parts ?? []
  const byOrdinal = new Map(parts.map((part) => [part.ordinal, part]))
  for (const given of parsed.data.parts) {
    const part = byOrdinal.get(given.ordinal)
    if (!part) throw AttemptError.of(`question ${ordinal} has no claim ${given.ordinal}`)
    if (part.format === 'mcq') {
      if (given.label === undefined) {
        throw AttemptError.of(`question ${ordinal} claim ${given.ordinal} is multiple choice and needs a label`)
      }
      assertKnownLabel(part.options ?? [], given.label, ordinal)
    } else if (given.text === undefined) {
      throw AttemptError.of(`question ${ordinal} claim ${given.ordinal} is a short answer and needs text`)
    }
  }

  return {
    kind: 'extended',
    parts: parsed.data.parts.map((part) => ({
      ordinal: part.ordinal,
      label: part.label,
      text: part.text,
    })),
  }
}

function assertKnownLabel(options: readonly { label: string }[], label: string, ordinal: number): void {
  if (options.length === 0) return
  if (!options.some((option) => option.label === label)) {
    throw AttemptError.of(
      `question ${ordinal} has no option ${label}. The options are ${options.map((o) => o.label).join(', ')}.`,
    )
  }
}

// ---------------------------------------------------------------------------
// Submission
// ---------------------------------------------------------------------------

/**
 * `POST /attempts/:ref/submission`. Score exactly once.
 *
 * It takes no answers. Everything marked was saved by `saveAnswer` while the
 * attempt was open, so there is no body a late or replayed request could carry
 * a new answer in.
 *
 * Idempotence is the database's, not this function's. The claim is a
 * conditional `UPDATE ... WHERE status = 'in_progress'`; two concurrent callers
 * serialise on the row lock and exactly one of them sees a row come back. The
 * loser does not error — it reads the result the winner wrote and returns it
 * with `alreadySubmitted: true`, which is what a retrying client should get.
 *
 * The claim and the scoring write share one transaction, which is what makes
 * that safe: a loser unblocks only after the winner commits, so the result it
 * reads is always there.
 */
export async function submitAttempt(prisma: PrismaClient, ref: string): Promise<AttemptResultView> {
  const header = await repo.readAttemptHeader(prisma, ref)

  if (header.status === 'generated') {
    throw AttemptError.of(`attempt ${ref} has not been started, so there is nothing to submit`)
  }
  if (header.status === 'abandoned') {
    throw AttemptError.of(`attempt ${ref} was abandoned`)
  }
  if (header.status === 'submitted') {
    return existingResult(prisma, ref)
  }

  return prisma.$transaction(async (tx) => {
    const claimed = await repo.claimSubmissionBeforeDeadline(tx, header.id)
    if (!claimed) {
      const after = await repo.readAttemptHeader(tx, ref)
      if (after.status === 'submitted') {
        // Somebody else won the race, or this is a retry. Both want the score.
        return existingResult(tx, ref)
      }
      throw AttemptError.of(
        `attempt ${ref} closed at ${after.deadline_at?.toISOString() ?? 'its deadline'} and this submission arrived after it. ` +
          `Answers already saved are kept and will be marked when the attempt is swept; nothing in a late request is accepted.`,
      )
    }
    return scoreAndStore(tx, header.id, ref, header.blueprint_snapshot, 'student')
  })
}

/**
 * Auto-submit attempts nobody closed.
 *
 * The other half of the expiry rule, and a different question from a late
 * submit: this is the pupil who closed the tab, not the pupil typing past the
 * bell. Their saved answers are marked and the attempt reaches the same
 * terminal state, so the completion-rate metric does not rot — design doc §9.5
 * warns that dangling expired attempts corrupt exactly that number.
 *
 * Only what was saved during the attempt is marked. There is no other source.
 */
export async function sweepExpired(prisma: PrismaClient): Promise<string[]> {
  const expired = await repo.expiredAttemptIds(prisma)
  const swept: string[] = []

  for (const attempt of expired) {
    const header = await repo.readAttemptHeader(prisma, attempt.public_ref)
    if (header.status !== 'in_progress') continue
    const done = await prisma.$transaction(async (tx) => {
      const claimed = await repo.claimSubmission(tx, attempt.id, 'expiry')
      if (!claimed) return false
      await scoreAndStore(tx, attempt.id, attempt.public_ref, header.blueprint_snapshot, 'expiry')
      return true
    })
    if (done) swept.push(attempt.public_ref)
  }

  return swept
}

interface BlueprintSnapshot {
  allowNegativeMarking?: boolean
  finalScaleMin?: number
  finalScaleMax?: number
  conversionTableRef?: string | null
}

function scoringConfig(snapshot: unknown): ScoringConfig {
  const s = (snapshot ?? {}) as BlueprintSnapshot
  return {
    allowNegativeMarking: s.allowNegativeMarking ?? false,
    finalScaleMin: s.finalScaleMin ?? 0,
    finalScaleMax: s.finalScaleMax ?? 20,
    conversionTableRef: s.conversionTableRef ?? null,
  }
}

async function scoreAndStore(
  tx: Prisma.TransactionClient,
  attemptId: string,
  ref: string,
  snapshot: unknown,
  reason: 'student' | 'expiry',
): Promise<AttemptResultView> {
  const keys = await repo.readAnswerKeys(tx, attemptId)

  const scorables: ScorableItem[] = keys.map((row) => ({
    attemptItemId: row.id,
    ordinal: row.ordinal,
    topicId: row.topic_id,
    pointValue: num(row.point_value),
    key: row.answer_key,
  }))
  const responses = new Map(keys.map((row) => [row.id, row.response]))

  const config = scoringConfig(snapshot)
  const score = scoreAttempt(scorables, responses, config)

  await tx.attemptResult.create({
    data: {
      attemptId,
      rawPoints: score.rawPoints,
      maxPoints: score.maxPoints,
      scaledScore: score.scaledScore,
      scaleBasis: score.scaleBasis,
      correctCount: score.correctCount,
      incorrectCount: score.incorrectCount,
      unansweredCount: score.unansweredCount,
      scoringVersion: SCORING_VERSION,
    },
  })

  for (const topic of score.topics) {
    await tx.attemptTopicScore.create({
      data: {
        attemptId,
        topicId: topic.topicId,
        rawPoints: topic.rawPoints,
        maxPoints: topic.maxPoints,
        correctCount: topic.correctCount,
        answeredCount: topic.answeredCount,
        questionCount: topic.questionCount,
      },
    })
  }

  const stored = await repo.readAttemptHeader(tx, ref)
  return {
    ref,
    status: 'submitted',
    submittedAt: stored.submitted_at ?? new Date(),
    submissionReason: reason,
    rawPoints: score.rawPoints,
    maxPoints: score.maxPoints,
    scaledScore: score.scaledScore,
    scaleBasis: score.scaleBasis,
    correctCount: score.correctCount,
    incorrectCount: score.incorrectCount,
    unansweredCount: score.unansweredCount,
    scoringVersion: SCORING_VERSION,
    topics: await topicViews(tx, attemptId),
    alreadySubmitted: false,
  }
}

async function topicViews(db: repo.Db, attemptId: string) {
  const rows = await db.attemptTopicScore.findMany({
    where: { attemptId },
    select: {
      rawPoints: true,
      maxPoints: true,
      correctCount: true,
      answeredCount: true,
      questionCount: true,
      topic: { select: { code: true } },
    },
  })
  return rows
    .map((row) => ({
      topicCode: row.topic.code,
      rawPoints: num(row.rawPoints),
      maxPoints: num(row.maxPoints),
      correctCount: row.correctCount,
      answeredCount: row.answeredCount,
      questionCount: row.questionCount,
    }))
    .sort((a, b) => a.topicCode.localeCompare(b.topicCode))
}

/** The score a previous call already computed. Never a second computation. */
async function existingResult(db: repo.Db, ref: string): Promise<AttemptResultView> {
  const header = await repo.readAttemptHeader(db, ref)
  const result = await db.attemptResult.findUnique({ where: { attemptId: header.id } })
  if (!result) {
    throw AttemptError.of(
      `attempt ${ref} is submitted but has no stored result. This should be unreachable — the claim and the scoring write share a transaction.`,
    )
  }
  return {
    ref,
    status: 'submitted',
    submittedAt: header.submitted_at ?? result.scoredAt,
    submissionReason: header.submission_reason ?? 'student',
    rawPoints: num(result.rawPoints),
    maxPoints: num(result.maxPoints),
    scaledScore: num(result.scaledScore),
    // Read back, never recomputed: it is a fact about how this attempt was
    // marked. Recomputing it would relabel an old linear score as official the
    // day a conversion table lands, which is the one thing it exists to prevent.
    scaleBasis: result.scaleBasis,
    correctCount: result.correctCount,
    incorrectCount: result.incorrectCount,
    unansweredCount: result.unansweredCount,
    scoringVersion: result.scoringVersion,
    topics: await topicViews(db, header.id),
    alreadySubmitted: true,
  }
}

// ---------------------------------------------------------------------------
// Review — the only key-bearing read
// ---------------------------------------------------------------------------

/**
 * The review screen. The one view that carries correctness, and it refuses any
 * attempt that is not `submitted`.
 */
export async function getReview(prisma: PrismaClient, ref: string): Promise<AttemptReviewView> {
  const header = await repo.readAttemptHeader(prisma, ref)
  if (header.status !== 'submitted') {
    throw AttemptError.of(
      `attempt ${ref} is at ${header.status}. A review shows the answers, so it is only available once the attempt is submitted.`,
    )
  }

  const [views, keys, result] = await Promise.all([
    presentationViews(prisma, header.id),
    repo.readAnswerKeys(prisma, header.id),
    existingResult(prisma, ref),
  ])

  const config = scoringConfig(header.blueprint_snapshot)
  const scorables: ScorableItem[] = keys.map((row) => ({
    attemptItemId: row.id,
    ordinal: row.ordinal,
    topicId: row.topic_id,
    pointValue: num(row.point_value),
    key: row.answer_key,
  }))
  const responses = new Map(keys.map((row) => [row.id, row.response]))
  const score = scoreAttempt(scorables, responses, config)

  const keyByOrdinal = new Map(keys.map((row) => [row.ordinal, row.answer_key]))
  const marksByOrdinal = new Map<number, { correct: boolean; answered: boolean; points: number }>()
  for (const question of score.questions) {
    const running = marksByOrdinal.get(question.ordinal) ?? { correct: true, answered: false, points: 0 }
    running.correct = running.correct && question.correct
    running.answered = running.answered || question.answered
    running.points += question.pointsAwarded
    marksByOrdinal.set(question.ordinal, running)
  }

  const items = views.map((view): AttemptReviewItemView => {
    const key = keyByOrdinal.get(view.ordinal)
    const marks = marksByOrdinal.get(view.ordinal)
    const reviewed: AttemptReviewItemView = {
      ...view,
      correct: marks?.correct ?? false,
      answered: marks?.answered ?? false,
      pointsAwarded: marks?.points ?? 0,
      explanation: key?.explanation ?? null,
    }
    if (key?.correctLabel !== undefined) reviewed.correctLabel = key.correctLabel
    if (key?.acceptedAnswers) reviewed.acceptedAnswers = key.acceptedAnswers.map((a) => a.value)
    return reviewed
  })

  return { ref, result, items }
}
