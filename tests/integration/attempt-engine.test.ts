/**
 * LX-5 — the attempt engine, asserted against a real Postgres.
 *
 * One `describe` per numbered acceptance criterion, named for it, so a failure
 * says which criterion broke rather than "the end-to-end test is red". Each is
 * separately runnable:
 *
 *   pnpm vitest run tests/integration/attempt-engine.test.ts -t "requirement 4"
 *
 * Requires DATABASE_URL pointing at a migrated, disposable database:
 *   docker compose up -d && pnpm db:migrate && pnpm test
 *
 * On moving the clock: `started_at` and `deadline_at` are maintained by
 * `lx_attempt_transition` and a plain UPDATE cannot change them — that is the
 * property requirement 4 rests on. So the tests that need elapsed time disable
 * the trigger, move the clock, and re-enable it. Having to do that is the proof
 * the guard works: no application code path, and no hand-written UPDATE, can do
 * what these three lines of DDL do.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PrismaClient } from '@prisma/client'
import { approve, createDraft, parseItemInput, submitForReview } from '../../src/authoring/index.js'
import {
  AttemptError,
  AttemptGenerationError,
  addStudent,
  generateAttempt,
  getAttempt,
  getReview,
  saveAnswer,
  startAttempt,
  submitAttempt,
  sweepExpired,
} from '../../src/attempt/index.js'

const prisma = new PrismaClient()

const AUTHOR = 'lx5-author@learnix.local'
const REVIEWER = 'lx5-reviewer@learnix.local'
const STUDENT = 'lx5-pupil-0001'
const OTHER_STUDENT = 'lx5-pupil-0002'

const PAPER = 'TSTA_PAPER'
const SHORT = 'TSTA_SHORT'

let subjectId: string
let authorId: string
let topicA1: string
let topicA2: string

// ---------------------------------------------------------------------------
// Fixture
// ---------------------------------------------------------------------------

const itemDocument = (topic: string, n: number, correct: string): Record<string, unknown> => ({
  subject: 'TSTA',
  topic,
  format: 'mcq',
  difficulty: 'easy',
  pointValue: 1,
  sourceSpec: `ATC Test guide 2026, §1.${n}`,
  createdFrom: 'original',
  stem: `${topic} question ${n}: which of these is right?`,
  options: [
    { label: 'Ա', body: `${topic}-${n} option A`, isCorrect: correct === 'Ա' },
    { label: 'Բ', body: `${topic}-${n} option B`, isCorrect: correct === 'Բ' },
    { label: 'Գ', body: `${topic}-${n} option C`, isCorrect: correct === 'Գ' },
    { label: 'Դ', body: `${topic}-${n} option D`, isCorrect: correct === 'Դ' },
  ],
})

const LABELS = ['Ա', 'Բ', 'Գ', 'Դ'] as const

/** Blank page -> approved, the way an author and a reviewer would. */
async function approvedItem(topic: string, n: number): Promise<string> {
  const correct = LABELS[n % LABELS.length]!
  const created = await createDraft(prisma, parseItemInput(itemDocument(topic, n, correct)), AUTHOR)
  await submitForReview(prisma, created.publicRef)
  await approve(prisma, { publicRef: created.publicRef, reviewerEmail: REVIEWER })
  return created.publicRef
}

interface RuleFixture {
  topicId: string
  itemCount: number
}

/**
 * A blueprint, built inside one transaction because the totals triggers are
 * deferred to COMMIT — which is what lets a blueprint be assembled in any order.
 */
async function makeBlueprint(code: string, durationMinutes: number, rules: RuleFixture[]): Promise<void> {
  const itemCount = rules.reduce((total, rule) => total + rule.itemCount, 0)
  await prisma.$transaction(async (tx) => {
    const blueprint = await tx.blueprint.create({
      data: {
        subjectId,
        code,
        version: 1,
        name: `${code} test paper`,
        status: 'active',
        durationMinutes,
        totalItemCount: itemCount,
        totalPointValue: itemCount,
        finalScaleMin: 0,
        finalScaleMax: 20,
        sourceSpec: 'ATC Test guide 2026, structure',
        authorId,
        isVerified: true,
      },
      select: { id: true },
    })

    const section = await tx.blueprintSection.create({
      data: { blueprintId: blueprint.id, ordinal: 1, name: 'Section 1', itemCount, pointValue: itemCount },
      select: { id: true },
    })

    for (const [index, rule] of rules.entries()) {
      await tx.blueprintRule.create({
        data: {
          blueprintId: blueprint.id,
          sectionId: section.id,
          subjectId,
          ordinal: index + 1,
          topicId: rule.topicId,
          includeDescendants: true,
          difficulty: 'easy',
          format: 'mcq',
          itemCount: rule.itemCount,
          pointValuePerItem: 1,
        },
      })
    }
  })
}

/**
 * Move an attempt's clock. Only possible with the transition guard off, which
 * is the point — see the file header.
 */
async function setClock(ref: string, startedMinutesAgo: number, deadlineMinutesFromNow: number): Promise<void> {
  await prisma.$executeRawUnsafe(`ALTER TABLE attempt DISABLE TRIGGER attempt_transition_guard`)
  try {
    await prisma.$executeRawUnsafe(
      `UPDATE attempt
          SET started_at  = now() - make_interval(mins => ${startedMinutesAgo}),
              deadline_at = now() + make_interval(mins => ${deadlineMinutesFromNow})
        WHERE public_ref = '${ref}'`,
    )
  } finally {
    await prisma.$executeRawUnsafe(`ALTER TABLE attempt ENABLE TRIGGER attempt_transition_guard`)
  }
}

const itemRefsOf = (items: { itemRef: string }[]): string[] => items.map((i) => i.itemRef).sort()

/** Start an attempt and answer every question, so there is something to mark. */
async function answerEverything(ref: string, label = 'Ա'): Promise<void> {
  const view = await getAttempt(prisma, ref)
  for (const item of view.items) {
    await saveAnswer(prisma, ref, item.ordinal, { response: { label } })
  }
}

beforeAll(async () => {
  await prisma.$executeRawUnsafe(
    `DELETE FROM attempt WHERE subject_id IN (SELECT id FROM subject WHERE code = 'TSTA')`,
  )
  await prisma.$executeRawUnsafe(
    `DELETE FROM blueprint WHERE subject_id IN (SELECT id FROM subject WHERE code = 'TSTA')`,
  )
  await prisma.$executeRawUnsafe(`DELETE FROM item WHERE subject_id IN (SELECT id FROM subject WHERE code = 'TSTA')`)
  await prisma.$executeRawUnsafe(`DELETE FROM topic WHERE subject_id IN (SELECT id FROM subject WHERE code = 'TSTA')`)
  await prisma.$executeRawUnsafe(`DELETE FROM subject WHERE code = 'TSTA'`)
  await prisma.student.deleteMany({ where: { externalRef: { in: [STUDENT, OTHER_STUDENT] } } })
  await prisma.contentAuthor.deleteMany({ where: { email: { in: [AUTHOR, REVIEWER] } } })

  const [author] = await Promise.all([
    prisma.contentAuthor.create({ data: { displayName: 'LX5 Author', email: AUTHOR } }),
    prisma.contentAuthor.create({ data: { displayName: 'LX5 Reviewer', email: REVIEWER } }),
  ])
  authorId = author.id

  const subject = await prisma.subject.create({ data: { code: 'TSTA', nameHy: 'Փորձ', nameEn: 'Attempts' } })
  subjectId = subject.id

  const strand = await prisma.topic.create({ data: { subjectId, code: 'TSTA_A', nameHy: 'Ա' } })
  const a1 = await prisma.topic.create({
    data: { subjectId, parentId: strand.id, code: 'TSTA_A_1', nameHy: 'Ա մեկ' },
  })
  const a2 = await prisma.topic.create({
    data: { subjectId, parentId: strand.id, code: 'TSTA_A_2', nameHy: 'Ա երկու' },
  })
  topicA1 = a1.id
  topicA2 = a2.id

  // Six approved in A_1 and three in A_2 — 3x the paper's demand, the same shape
  // the ENG bank has.
  for (let n = 1; n <= 6; n += 1) await approvedItem('TSTA_A_1', n)
  for (let n = 1; n <= 3; n += 1) await approvedItem('TSTA_A_2', n)

  // A draft that must never reach a paper. Requirement: only `approved` items
  // with a source_spec are eligible.
  await createDraft(prisma, parseItemInput(itemDocument('TSTA_A_1', 99, 'Ա')), AUTHOR)

  await makeBlueprint(PAPER, 60, [
    { topicId: topicA1, itemCount: 2 },
    { topicId: topicA2, itemCount: 1 },
  ])
  // Deliberately under-provisioned on TSTA_A_2: it asks for 4 and only 3 exist.
  await makeBlueprint(SHORT, 60, [
    { topicId: topicA1, itemCount: 2 },
    { topicId: topicA2, itemCount: 4 },
  ])

  await addStudent(prisma, STUDENT, 'Test Pupil')
  await addStudent(prisma, OTHER_STUDENT, 'Other Pupil')
})

beforeEach(async () => {
  await prisma.$executeRawUnsafe(`DELETE FROM attempt WHERE subject_id = '${subjectId}'`)
})

afterAll(async () => {
  await prisma.$disconnect()
})

// ---------------------------------------------------------------------------

describe('requirement 1 — a paper satisfies every rule, or the request fails loudly', () => {
  it('generates a paper that satisfies every rule of the blueprint', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    expect(summary.itemCount).toBe(3)
    expect(summary.status).toBe('generated')

    const view = await startAttempt(prisma, summary.ref)
    expect(view.items).toHaveLength(3)

    const topics = view.items.map((item) => item.topicCode).sort()
    expect(topics).toEqual(['TSTA_A_1', 'TSTA_A_1', 'TSTA_A_2'])
  })

  it('refuses the whole request, naming the under-provisioned node, rather than returning a short paper', async () => {
    let thrown: unknown
    try {
      await generateAttempt(prisma, { blueprintCode: SHORT, studentRef: STUDENT })
    } catch (error) {
      thrown = error
    }

    // (a) no paper was returned, and nothing was persisted
    expect(thrown).toBeInstanceOf(AttemptGenerationError)
    const attempts = await prisma.attempt.count({ where: { subjectId } })
    expect(attempts).toBe(0)

    // (b) the error identifies the node and the arithmetic behind the refusal
    const error = thrown as AttemptGenerationError
    expect(error.shortfalls).toHaveLength(1)
    expect(error.shortfalls[0]?.topicCode).toBe('TSTA_A_2')
    expect(error.shortfalls[0]?.required).toBe(4)
    expect(error.shortfalls[0]?.approved).toBe(3)
    expect(error.message).toContain('TSTA_A_2')
    expect(error.message).toContain('needs 4')
  })
})

describe('requirement 2 — randomized selection, recent-item avoidance', () => {
  it('does not produce the same paper twice from the same blueprint', async () => {
    const papers = new Set<string>()
    for (let n = 0; n < 6; n += 1) {
      const summary = await generateAttempt(prisma, {
        blueprintCode: PAPER,
        studentRef: STUDENT,
        recentAttemptWindow: 0,
      })
      await startAttempt(prisma, summary.ref)
      const view = await getAttempt(prisma, summary.ref)
      papers.add(itemRefsOf(view.items).join(','))
    }
    // 45 distinct papers are drawable here; six identical draws would be 1 in 4e8.
    expect(papers.size).toBeGreaterThan(1)
  })

  it('excludes items the student has recently seen', async () => {
    const first = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, first.ref)
    const firstItems = new Set(itemRefsOf((await getAttempt(prisma, first.ref)).items))

    const second = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, second.ref)
    const secondItems = itemRefsOf((await getAttempt(prisma, second.ref)).items)

    for (const ref of secondItems) expect(firstItems.has(ref)).toBe(false)
  })

  it('does not exclude another student’s history', async () => {
    const mine = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, mine.ref)

    // The other pupil has seen nothing, so the whole pool is available to them.
    const theirs = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: OTHER_STUDENT })
    expect(theirs.itemCount).toBe(3)
  })

  it('fails loudly, not silently repeating, once exclusion exhausts a node', async () => {
    // TSTA_A_2 holds exactly 3 approved items and the paper takes 1 per attempt,
    // so the fourth attempt has nothing left. This is the ENG bank's 3x wall in
    // miniature, and the failure is the designed behaviour.
    for (let n = 0; n < 3; n += 1) {
      const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
      await startAttempt(prisma, summary.ref)
    }

    let thrown: unknown
    try {
      await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(AttemptGenerationError)
    const error = thrown as AttemptGenerationError
    const exhausted = error.shortfalls.find((s) => s.topicCode === 'TSTA_A_2')
    expect(exhausted?.approved).toBe(3)
    expect(exhausted?.excludedAsRecent).toBe(3)
    expect(exhausted?.available).toBe(0)
    // The message separates "we never wrote enough" from "this pupil has seen
    // them all", because those have completely different fixes.
    expect(error.message).toContain('excluded as recently seen')
  })
})

describe('requirement 3 — attempt state is resumable and the clock is the server’s', () => {
  it('reports real elapsed time after the client is dropped, not zero', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    const started = await startAttempt(prisma, summary.ref)
    expect(started.remainingSeconds).toBeGreaterThan(59 * 60)

    // "Close the tab": nothing is held, and 20 minutes pass.
    await setClock(summary.ref, 20, 40)

    const resumed = await getAttempt(prisma, summary.ref)
    expect(resumed.status).toBe('in_progress')
    expect(resumed.items).toHaveLength(3)

    // Not zero, and not the full duration: real wall-clock, computed in Postgres.
    expect(resumed.remainingSeconds).toBeGreaterThan(39 * 60)
    expect(resumed.remainingSeconds).toBeLessThan(41 * 60)
  })

  it('keeps the answers given before the client was dropped', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)
    await saveAnswer(prisma, summary.ref, 1, { response: { label: 'Գ' }, flagged: true })

    await setClock(summary.ref, 20, 40)

    const resumed = await getAttempt(prisma, summary.ref)
    const first = resumed.items.find((item) => item.ordinal === 1)
    expect(first?.answer?.response).toEqual({ kind: 'mcq', label: 'Գ' })
    expect(first?.answer?.flagged).toBe(true)
  })

  it('offers no way for a client to supply elapsed time or a deadline', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)

    // A hand-written UPDATE is the most privileged thing a caller could do, and
    // the transition trigger discards it. There is no softer path that works.
    const before = await getAttempt(prisma, summary.ref)
    await prisma.$executeRawUnsafe(
      `UPDATE attempt SET deadline_at = now() + interval '999 minutes' WHERE public_ref = '${summary.ref}'`,
    )
    const after = await getAttempt(prisma, summary.ref)

    expect(after.deadlineAt?.toISOString()).toBe(before.deadlineAt?.toISOString())
  })
})

describe('requirement 4 — the deadline is enforced server-side', () => {
  it('stores a deadline of start time plus the blueprint’s duration', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    const view = await startAttempt(prisma, summary.ref)

    expect(view.startedAt).not.toBeNull()
    expect(view.deadlineAt).not.toBeNull()
    const minutes = (view.deadlineAt!.getTime() - view.startedAt!.getTime()) / 60000
    expect(minutes).toBeCloseTo(60, 1)
  })

  it('rejects a manual submission that arrives after the deadline', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)
    await saveAnswer(prisma, summary.ref, 1, { response: { label: 'Ա' } })

    await setClock(summary.ref, 90, -30) // the bell went 30 minutes ago

    await expect(submitAttempt(prisma, summary.ref)).rejects.toBeInstanceOf(AttemptError)

    // Refused, not half-done: still open, and nothing scored.
    const after = await getAttempt(prisma, summary.ref)
    expect(after.status).toBe('in_progress')
    expect(await prisma.attemptResult.count({ where: { attempt: { subjectId } } })).toBe(0)
  })

  it('rejects an answer that arrives after the deadline', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)
    await setClock(summary.ref, 90, -30)

    await expect(saveAnswer(prisma, summary.ref, 1, { response: { label: 'Ա' } })).rejects.toBeInstanceOf(AttemptError)
    expect(await prisma.attemptAnswer.count({ where: { attemptItem: { attempt: { subjectId } } } })).toBe(0)
  })

  it('auto-submits an abandoned attempt, marking only what was saved before the bell', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)

    // One question answered correctly while the attempt was open. The other two
    // are never answered, and there is no request body they could arrive in:
    // submitAttempt and sweepExpired both take no answers at all.
    const view = await getAttempt(prisma, summary.ref)
    const target = view.items[0]!
    const review = await prisma.$queryRawUnsafe<{ answer_key: { correctLabel: string } }[]>(
      `SELECT answer_key FROM attempt_item ai
         JOIN attempt a ON a.id = ai.attempt_id
        WHERE a.public_ref = '${summary.ref}' AND ai.ordinal = ${target.ordinal}`,
    )
    const correctLabel = review[0]!.answer_key.correctLabel
    await saveAnswer(prisma, summary.ref, target.ordinal, { response: { label: correctLabel } })

    await setClock(summary.ref, 90, -30)

    const swept = await sweepExpired(prisma)
    expect(swept).toContain(summary.ref)

    const result = await submitAttempt(prisma, summary.ref)
    expect(result.status).toBe('submitted')
    expect(result.submissionReason).toBe('expiry')
    expect(result.correctCount).toBe(1)
    expect(result.unansweredCount).toBe(2)
    expect(result.rawPoints).toBe(1)
  })
})

describe('requirement 5 — no answer key is reachable before submission', () => {
  const FORBIDDEN = /is_?correct|answer_?key|correct_?(option|answer|label)|accepted_?answers|explanation/i

  /** Every key at every depth, so a leak nested three levels down still fails. */
  function keysAtEveryDepth(value: unknown, found: string[] = [], path = '$'): string[] {
    if (Array.isArray(value)) {
      value.forEach((entry, index) => keysAtEveryDepth(entry, found, `${path}[${index}]`))
      return found
    }
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
        found.push(`${path}.${key}`)
        keysAtEveryDepth(nested, found, `${path}.${key}`)
      }
    }
    return found
  }

  const assertNoKey = (label: string, body: unknown): void => {
    const offending = keysAtEveryDepth(body).filter((path) => FORBIDDEN.test(path.split('.').pop() ?? ''))
    expect(offending, `${label} leaked ${offending.join(', ')}`).toEqual([])
  }

  it('keeps the key out of every pre-submission response body', async () => {
    // Every operation reachable before submission, walked in order.
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    assertNoKey('generateAttempt', summary)

    const generated = await getAttempt(prisma, summary.ref)
    assertNoKey('getAttempt (generated)', generated)
    // Belt and braces: a `generated` attempt does not even carry the questions,
    // so the paper cannot be pre-read while the clock is stopped.
    expect(generated.items).toEqual([])

    const started = await startAttempt(prisma, summary.ref)
    assertNoKey('startAttempt', started)

    const resumed = await getAttempt(prisma, summary.ref)
    assertNoKey('getAttempt (in_progress)', resumed)

    const saved = await saveAnswer(prisma, summary.ref, 1, { response: { label: 'Ա' } })
    assertNoKey('saveAnswer', saved)

    assertNoKey('getAttempt (after answering)', await getAttempt(prisma, summary.ref))
  })

  it('presents options as label and body and nothing else', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    const view = await startAttempt(prisma, summary.ref)

    for (const item of view.items) {
      expect(item.options?.length).toBe(4)
      for (const option of item.options ?? []) {
        // Exactly two fields. A third is how a correctness flag gets back in.
        expect(Object.keys(option).sort()).toEqual(['body', 'label'])
      }
    }
  })

  it('refuses a review of an attempt that is not submitted', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)
    await expect(getReview(prisma, summary.ref)).rejects.toBeInstanceOf(AttemptError)
  })

  it('releases the key only once the attempt is submitted', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)
    await answerEverything(summary.ref)
    await submitAttempt(prisma, summary.ref)

    const review = await getReview(prisma, summary.ref)
    expect(review.items).toHaveLength(3)
    expect(review.items.every((item) => typeof item.correctLabel === 'string')).toBe(true)
  })
})

describe('requirement 6 — answers are saved as they are given', () => {
  it('persists each answer immediately, before any submission', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)

    await saveAnswer(prisma, summary.ref, 1, { response: { label: 'Ա' } })
    expect(await prisma.attemptAnswer.count({ where: { attemptItem: { attempt: { subjectId } } } })).toBe(1)

    await saveAnswer(prisma, summary.ref, 2, { response: { label: 'Բ' } })
    expect(await prisma.attemptAnswer.count({ where: { attemptItem: { attempt: { subjectId } } } })).toBe(2)

    // Still open, nothing scored — the rows exist independently of submission.
    const view = await getAttempt(prisma, summary.ref)
    expect(view.status).toBe('in_progress')
    expect(await prisma.attemptResult.count({ where: { attempt: { subjectId } } })).toBe(0)
  })

  it('overwrites an answer in place when the pupil changes their mind', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)

    await saveAnswer(prisma, summary.ref, 1, { response: { label: 'Ա' } })
    await saveAnswer(prisma, summary.ref, 1, { response: { label: 'Դ' } })

    expect(await prisma.attemptAnswer.count({ where: { attemptItem: { attempt: { subjectId } } } })).toBe(1)
    const view = await getAttempt(prisma, summary.ref)
    expect(view.items.find((i) => i.ordinal === 1)?.answer?.response).toEqual({ kind: 'mcq', label: 'Դ' })
  })

  it('refuses an option the pupil was never shown, without revealing which is right', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)

    await expect(saveAnswer(prisma, summary.ref, 1, { response: { label: 'Ֆ' } })).rejects.toBeInstanceOf(AttemptError)
  })

  it('refuses answers to an attempt that has not been started', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await expect(saveAnswer(prisma, summary.ref, 1, { response: { label: 'Ա' } })).rejects.toBeInstanceOf(AttemptError)
  })
})

describe('requirement 7 — submission is idempotent and cannot double-score', () => {
  it('scores exactly once when two submissions race', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)
    await answerEverything(summary.ref)

    const [first, second] = await Promise.all([
      submitAttempt(prisma, summary.ref),
      submitAttempt(prisma, summary.ref),
    ])

    // Both callers get an answer; neither gets an unhelpful error.
    expect(first.status).toBe('submitted')
    expect(second.status).toBe('submitted')

    // Exactly one of them did the scoring.
    const claimed = [first, second].filter((r) => !r.alreadySubmitted)
    expect(claimed).toHaveLength(1)

    // And the database holds exactly one score, which both callers agree on.
    const results = await prisma.attemptResult.count({ where: { attempt: { subjectId } } })
    expect(results).toBe(1)
    expect(first.rawPoints).toBe(second.rawPoints)
    expect(first.scaledScore).toBe(second.scaledScore)
  })

  it('returns the same score, marked as already submitted, on a later retry', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)
    await answerEverything(summary.ref)

    const original = await submitAttempt(prisma, summary.ref)
    expect(original.alreadySubmitted).toBe(false)

    const retry = await submitAttempt(prisma, summary.ref)
    expect(retry.alreadySubmitted).toBe(true)
    expect(retry.rawPoints).toBe(original.rawPoints)
    expect(retry.submittedAt.toISOString()).toBe(original.submittedAt.toISOString())
    expect(await prisma.attemptResult.count({ where: { attempt: { subjectId } } })).toBe(1)
  })

  it('refuses a second scoring row at the database, whatever the service layer does', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)
    await answerEverything(summary.ref)
    await submitAttempt(prisma, summary.ref)

    const attempt = await prisma.attempt.findUniqueOrThrow({ where: { publicRef: summary.ref } })
    await expect(
      prisma.attemptResult.create({
        data: {
          attemptId: attempt.id,
          rawPoints: 3,
          maxPoints: 3,
          scaledScore: 20,
          correctCount: 3,
          incorrectCount: 0,
          unansweredCount: 0,
          scoringVersion: 'forged',
        },
      }),
    ).rejects.toThrow()
  })

  it('refuses a submitted attempt any further writes', async () => {
    const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
    await startAttempt(prisma, summary.ref)
    await answerEverything(summary.ref)
    await submitAttempt(prisma, summary.ref)

    await expect(saveAnswer(prisma, summary.ref, 1, { response: { label: 'Բ' } })).rejects.toBeInstanceOf(AttemptError)
  })
})

describe('eligibility — only reviewed content reaches a pupil', () => {
  it('never selects a draft, and never an item without a source_spec', async () => {
    // TSTA_A_1 holds six approved items and one draft. Draw the pool dry across
    // three attempts and the draft must never appear.
    const seen = new Set<string>()
    for (let n = 0; n < 3; n += 1) {
      const summary = await generateAttempt(prisma, { blueprintCode: PAPER, studentRef: STUDENT })
      await startAttempt(prisma, summary.ref)
      for (const item of (await getAttempt(prisma, summary.ref)).items) seen.add(item.itemRef)
    }

    const drafted = await prisma.item.findMany({
      where: { subjectId, status: 'draft' },
      select: { publicRef: true },
    })
    expect(drafted.length).toBeGreaterThan(0)
    for (const draft of drafted) expect(seen.has(draft.publicRef)).toBe(false)

    const chosen = await prisma.item.findMany({
      where: { publicRef: { in: [...seen] } },
      select: { status: true, sourceSpec: true },
    })
    expect(chosen).toHaveLength(seen.size)
    for (const item of chosen) {
      expect(item.status).toBe('approved')
      expect(item.sourceSpec.trim()).not.toBe('')
    }
  })

  it('refuses to generate from a blueprint that is not active', async () => {
    await prisma.blueprint.updateMany({ where: { code: SHORT }, data: { status: 'draft' } })
    try {
      await expect(
        generateAttempt(prisma, { blueprintCode: SHORT, studentRef: STUDENT }),
      ).rejects.toBeInstanceOf(AttemptError)
    } finally {
      await prisma.blueprint.updateMany({ where: { code: SHORT }, data: { status: 'active' } })
    }
  })
})

