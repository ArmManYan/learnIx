/**
 * LX-3 — the workflow, asserted against a real Postgres.
 *
 * Two kinds of test live here, and the second kind is the point:
 *
 *   * the happy path, driven through src/authoring, which proves the route from
 *     blank page to approved exists and is short;
 *   * attempts to reach `approved` some other way, driven through raw SQL, which
 *     prove that the rules are the database's rather than the CLI's. Anything
 *     asserted with $executeRawUnsafe here is a code path somebody could write
 *     next year without reading a line of src/.
 *
 * Requires DATABASE_URL pointing at a migrated, disposable database:
 *   docker compose up -d && pnpm db:migrate && pnpm test
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PrismaClient } from '@prisma/client'
import {
  approve,
  AuthoringError,
  createDraft,
  findItem,
  itemTemplate,
  parseItemInput,
  reject,
  rejectionReasons,
  retire,
  reviewQueue,
  submitForReview,
  withdraw,
} from '../../src/authoring/index.js'

const prisma = new PrismaClient()

const AUTHOR = 'lx3-author@learnix.local'
const REVIEWER = 'lx3-reviewer@learnix.local'

let subjectId: string
let topicId: string
let authorId: string
let reviewerId: string

/** The document an author would have written. Untyped on purpose: the negative
 *  tests need to hand parseItemInput things a valid item is not. */
const document = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  subject: 'TSTW',
  topic: 'TSTW_A_1',
  format: 'mcq',
  difficulty: 'easy',
  pointValue: 1,
  sourceSpec: 'ATC Test guide 2026, §1.1',
  createdFrom: 'original',
  stem: 'Որքա՞ն է 12 և 7 թվերի գումարը։',
  options: [
    { label: 'Ա', body: '5' },
    { label: 'Բ', body: '19', isCorrect: true },
    { label: 'Գ', body: '84' },
    { label: 'Դ', body: '21' },
  ],
  ...over,
})

const draft = (over: Record<string, unknown> = {}) => parseItemInput(document(over))

/** Blank page -> approved, the whole way, as an author and a reviewer would. */
async function approvedItem(): Promise<string> {
  const created = await createDraft(prisma, draft(), AUTHOR)
  await submitForReview(prisma, created.publicRef)
  await approve(prisma, { publicRef: created.publicRef, reviewerEmail: REVIEWER })
  return created.publicRef
}

beforeAll(async () => {
  await prisma.$executeRawUnsafe(`
    DELETE FROM item WHERE subject_id IN (SELECT id FROM subject WHERE code = 'TSTW')
  `)
  await prisma.$executeRawUnsafe(`DELETE FROM topic  WHERE subject_id IN (SELECT id FROM subject WHERE code = 'TSTW')`)
  await prisma.$executeRawUnsafe(`DELETE FROM subject WHERE code = 'TSTW'`)
  await prisma.contentAuthor.deleteMany({ where: { email: { in: [AUTHOR, REVIEWER] } } })

  const [author, reviewer] = await Promise.all([
    prisma.contentAuthor.create({ data: { displayName: 'LX3 Author', email: AUTHOR } }),
    prisma.contentAuthor.create({ data: { displayName: 'LX3 Reviewer', email: REVIEWER } }),
  ])
  authorId = author.id
  reviewerId = reviewer.id

  const subject = await prisma.subject.create({
    data: { code: 'TSTW', nameHy: 'Աշխատահոսք', nameEn: 'Workflow' },
  })
  subjectId = subject.id

  const strand = await prisma.topic.create({
    data: { subjectId, code: 'TSTW_A', nameHy: 'Ա' },
  })
  const topic = await prisma.topic.create({
    data: { subjectId, parentId: strand.id, code: 'TSTW_A_1', nameHy: 'Ա մեկ' },
  })
  topicId = topic.id
})

beforeEach(async () => {
  await prisma.$executeRawUnsafe(`DELETE FROM item WHERE subject_id = '${subjectId}'`)
})

afterAll(async () => {
  await prisma.$disconnect()
})

describe('blank page to approved', () => {
  it('creates a draft, submits it, and lets a second person approve it', async () => {
    const created = await createDraft(prisma, draft(), AUTHOR)
    expect(created.publicRef).toMatch(/^LX-TSTW-\d{6}$/)

    const asDraft = await findItem(prisma, created.publicRef)
    expect(asDraft.status).toBe('draft')
    expect(asDraft.topic.code).toBe('TSTW_A_1')
    expect(asDraft.options).toHaveLength(4)
    expect(asDraft.options.filter((o) => o.isCorrect)).toHaveLength(1)
    expect(asDraft.submittedAt).toBeNull()

    await submitForReview(prisma, created.publicRef)
    expect((await findItem(prisma, created.publicRef)).submittedAt).not.toBeNull()

    await approve(prisma, {
      publicRef: created.publicRef,
      reviewerEmail: REVIEWER,
      comment: 'Worked it cold; key holds.',
    })

    const approved = await findItem(prisma, created.publicRef)
    expect(approved.status).toBe('approved')
    expect(approved.approvedAt).not.toBeNull()
    expect(approved.reviews).toHaveLength(1)
    expect(approved.reviews[0]?.decision).toBe('approved')
    expect(approved.reviews[0]?.checklistVersion).toBeTruthy()
  })

  it('allocates references per subject without gaps', async () => {
    const first = await createDraft(prisma, draft(), AUTHOR)
    const second = await createDraft(prisma, draft(), AUTHOR)
    expect(Number(second.publicRef.slice(-6))).toBe(Number(first.publicRef.slice(-6)) + 1)
  })

  it('keeps a rejected item out of somebody else`s queue and its author out of their own', async () => {
    const created = await createDraft(prisma, draft(), AUTHOR)
    await submitForReview(prisma, created.publicRef)

    const forReviewer = await reviewQueue(prisma, { reviewerEmail: REVIEWER, subject: 'TSTW' })
    expect(forReviewer.map((entry) => entry.publicRef)).toContain(created.publicRef)

    const forAuthor = await reviewQueue(prisma, { reviewerEmail: AUTHOR, subject: 'TSTW' })
    expect(forAuthor.map((entry) => entry.publicRef)).not.toContain(created.publicRef)
  })
})

describe('source_spec is required at creation, not at review', () => {
  it('refuses an item document with no sourceSpec', () => {
    const { sourceSpec, ...withoutSourceSpec } = document()
    expect(sourceSpec).toBeTruthy()
    expect(() => parseItemInput(withoutSourceSpec)).toThrow(AuthoringError)
  })

  it('refuses the template as the template ships — every required field is a placeholder', () => {
    expect(() => parseItemInput(itemTemplate('TSTW'))).toThrow(/sourceSpec/)
  })

  it('refuses a blank sourceSpec that is only whitespace', () => {
    expect(() => parseItemInput(document({ sourceSpec: '   ' }))).toThrow(AuthoringError)
  })

  it('refuses an INSERT with a null source_spec, whatever the status', async () => {
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO item (public_ref, subject_id, topic_id, format, difficulty, point_value,
                           stem, source_spec, author_id, created_from)
         VALUES ('LX-TSTW-900001', $1::uuid, $2::uuid, 'mcq', 'easy', 1, 'stem', NULL, $3::uuid, 'original')`,
        subjectId,
        topicId,
        authorId,
      ),
    ).rejects.toThrow(/23502/) // not_null_violation
  })
})

describe('status transitions belong to the database', () => {
  it('refuses draft -> approved, even by hand', async () => {
    const created = await createDraft(prisma, draft(), AUTHOR)
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE item SET status = 'approved', approved_at = now() WHERE public_ref = $1`,
        created.publicRef,
      ),
    ).rejects.toThrow(/not a legal transition/)
  })

  it('refuses an item INSERTed straight at approved', async () => {
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO item (public_ref, subject_id, topic_id, format, difficulty, point_value,
                           stem, source_spec, author_id, created_from, status, approved_at)
         VALUES ('LX-TSTW-900002', $1::uuid, $2::uuid, 'mcq', 'easy', 1, 'stem', 'spec', $3::uuid, 'original', 'approved', now())`,
        subjectId,
        topicId,
        authorId,
      ),
    ).rejects.toThrow(/reached by transition, not by INSERT/)
  })

  it('refuses in_review -> retired', async () => {
    const created = await createDraft(prisma, draft(), AUTHOR)
    await submitForReview(prisma, created.publicRef)
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE item SET status = 'retired', retired_at = now() WHERE public_ref = $1`,
        created.publicRef,
      ),
    ).rejects.toThrow(/not a legal transition/)
  })

  it('allows approved -> retired and retired -> draft', async () => {
    const ref = await approvedItem()
    await retire(prisma, ref)
    const retired = await findItem(prisma, ref)
    expect(retired.status).toBe('retired')
    expect(retired.retiredAt).not.toBeNull()
    expect(retired.approvedAt).not.toBeNull() // it was approved once; that stays true

    await withdraw(prisma, ref)
    const revived = await findItem(prisma, ref)
    expect(revived.status).toBe('draft')
    expect(revived.approvedAt).toBeNull()
    expect(revived.submittedAt).toBeNull()
  })

  it('will not let the caller set submitted_at or approved_at itself', async () => {
    const created = await createDraft(prisma, draft(), AUTHOR)
    await prisma.$executeRawUnsafe(
      `UPDATE item SET submitted_at = now(), approved_at = now() WHERE public_ref = $1`,
      created.publicRef,
    )
    const item = await findItem(prisma, created.publicRef)
    expect(item.submittedAt).toBeNull()
    expect(item.approvedAt).toBeNull()
  })
})

describe('a second pair of eyes', () => {
  it('blocks self-approval', async () => {
    const created = await createDraft(prisma, draft(), AUTHOR)
    await submitForReview(prisma, created.publicRef)
    await expect(
      approve(prisma, { publicRef: created.publicRef, reviewerEmail: AUTHOR }),
    ).rejects.toThrow(/cannot review their own item/)
    expect((await findItem(prisma, created.publicRef)).status).toBe('in_review')
  })

  it('blocks self-rejection too — withdrawing is the author`s own route back', async () => {
    const created = await createDraft(prisma, draft(), AUTHOR)
    await submitForReview(prisma, created.publicRef)
    await expect(
      reject(prisma, {
        publicRef: created.publicRef,
        reviewerEmail: AUTHOR,
        reasons: ['stem_ambiguous'],
        comment: 'on reflection',
      }),
    ).rejects.toThrow(/cannot review their own item/)

    await withdraw(prisma, created.publicRef)
    expect((await findItem(prisma, created.publicRef)).status).toBe('draft')
  })

  it('refuses an approval with no review record behind it', async () => {
    const created = await createDraft(prisma, draft(), AUTHOR)
    await submitForReview(prisma, created.publicRef)
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE item SET status = 'approved' WHERE public_ref = $1`,
        created.publicRef,
      ),
    ).rejects.toThrow(/requires a recorded review/)
  })

  it('refuses an approval that leans on a review from before the last edit', async () => {
    const ref = await approvedItem()

    // Withdraw, "edit", resubmit — the old approval must not carry over.
    await withdraw(prisma, ref)
    await prisma.$executeRawUnsafe(
      `UPDATE item SET stem = 'Այլ հարց։' WHERE public_ref = $1`,
      ref,
    )
    await submitForReview(prisma, ref)

    await expect(
      prisma.$executeRawUnsafe(`UPDATE item SET status = 'approved' WHERE public_ref = $1`, ref),
    ).rejects.toThrow(/dated after this submission/)

    // The route that does work: a new review.
    await approve(prisma, { publicRef: ref, reviewerEmail: REVIEWER })
    expect((await findItem(prisma, ref)).status).toBe('approved')
  })

  it('refuses a review recorded against an item that is not in review', async () => {
    const created = await createDraft(prisma, draft(), AUTHOR)
    const item = await findItem(prisma, created.publicRef)
    await expect(
      prisma.itemReview.create({
        data: {
          itemId: item.id,
          reviewerId,
          decision: 'approved',
          checklistVersion: 'test',
        },
      }),
    ).rejects.toThrow(/only an item at in_review can be reviewed/)
  })
})

describe('an approved item is frozen', () => {
  it('refuses an edit to the stem', async () => {
    const ref = await approvedItem()
    await expect(
      prisma.$executeRawUnsafe(`UPDATE item SET stem = 'quietly different' WHERE public_ref = $1`, ref),
    ).rejects.toThrow(/is frozen/)
  })

  it('refuses a change to the answer key', async () => {
    const ref = await approvedItem()
    const item = await findItem(prisma, ref)
    await expect(
      prisma.itemOption.updateMany({
        where: { itemId: item.id, label: 'Ա' },
        data: { isCorrect: true },
      }),
    ).rejects.toThrow(/frozen/)
  })

  it('allows the same edit once the item is withdrawn, and requires review again', async () => {
    const ref = await approvedItem()
    await withdraw(prisma, ref)
    const item = await findItem(prisma, ref)
    await prisma.item.update({ where: { id: item.id }, data: { stem: 'Վերաշարադրված հարց։' } })

    await submitForReview(prisma, ref)
    await approve(prisma, { publicRef: ref, reviewerEmail: REVIEWER })

    const reviewed = await findItem(prisma, ref)
    expect(reviewed.status).toBe('approved')
    expect(reviewed.reviews).toHaveLength(2)
  })
})

describe('rejections are recorded and queryable', () => {
  it('sends the item back to draft with the reasons and the comment attached', async () => {
    const created = await createDraft(prisma, draft(), AUTHOR)
    await submitForReview(prisma, created.publicRef)
    await reject(prisma, {
      publicRef: created.publicRef,
      reviewerEmail: REVIEWER,
      reasons: ['cued_by_option_length', 'implausible_distractor'],
      comment: 'Ա is the only two-digit option; 84 is nobody`s mistake.',
    })

    const item = await findItem(prisma, created.publicRef)
    expect(item.status).toBe('draft')
    expect(item.submittedAt).toBeNull()
    expect(item.reviews).toHaveLength(1)
    expect(item.reviews[0]?.reasons).toEqual(
      expect.arrayContaining(['cued_by_option_length', 'implausible_distractor']),
    )
    expect(item.reviews[0]?.comment).toMatch(/two-digit/)
  })

  it('refuses a rejection with no reason and a rejection with no comment', async () => {
    const created = await createDraft(prisma, draft(), AUTHOR)
    await submitForReview(prisma, created.publicRef)
    const item = await findItem(prisma, created.publicRef)

    await expect(
      prisma.itemReview.create({
        data: {
          itemId: item.id,
          reviewerId,
          decision: 'rejected',
          comment: 'no code given',
          checklistVersion: 'test',
        },
      }),
    ).rejects.toThrow()

    await expect(
      prisma.itemReview.create({
        data: {
          itemId: item.id,
          reviewerId,
          decision: 'rejected',
          reasons: ['stem_ambiguous'],
          checklistVersion: 'test',
        },
      }),
    ).rejects.toThrow()
  })

  it('counts what we keep getting wrong', async () => {
    for (const reasons of [
      ['cued_by_option_length'],
      ['cued_by_option_length', 'difficulty_misrated'],
    ] as const) {
      const created = await createDraft(prisma, draft(), AUTHOR)
      await submitForReview(prisma, created.publicRef)
      await reject(prisma, {
        publicRef: created.publicRef,
        reviewerEmail: REVIEWER,
        reasons: [...reasons],
        comment: 'see the checklist',
      })
    }

    const counts = await rejectionReasons(prisma, { subject: 'TSTW' })
    const byReason = new Map(counts.map((row) => [row.reason, row.rejectionCount]))
    expect(byReason.get('cued_by_option_length')).toBe(2)
    expect(byReason.get('difficulty_misrated')).toBe(1)
    expect(counts[0]?.reason).toBe('cued_by_option_length')
  })

  it('will not let a review be rewritten', async () => {
    const created = await createDraft(prisma, draft(), AUTHOR)
    await submitForReview(prisma, created.publicRef)
    await reject(prisma, {
      publicRef: created.publicRef,
      reviewerEmail: REVIEWER,
      reasons: ['other'],
      comment: 'a reason the list does not name yet',
    })

    const item = await findItem(prisma, created.publicRef)
    await expect(
      prisma.itemReview.update({
        where: { id: item.reviews[0]!.id },
        data: { decision: 'approved' },
      }),
    ).rejects.toThrow(/immutable/)
  })
})

describe('an extended task and its claims move together', () => {
  const extendedDocument = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
    subject: 'TSTW',
    topic: 'TSTW_A_1',
    format: 'extended',
    difficulty: 'medium',
    pointValue: 2,
    sourceSpec: 'ATC Test guide 2026, §4 structured task',
    createdFrom: 'original',
    stem: 'Կարդացե՛ք պնդումները և որոշե՛ք դրանց ճշմարտացիությունը։',
    parts: [
      {
        format: 'mcq',
        pointValue: 1,
        stem: 'Երկուսը զույգ թիվ է։',
        options: [
          { label: 'Ճ', body: 'ճիշտ է', isCorrect: true },
          { label: 'Կ', body: 'կեղծ է' },
        ],
      },
      {
        format: 'mcq',
        pointValue: 1,
        stem: 'Յոթը զույգ թիվ է։',
        options: [
          { label: 'Ճ', body: 'ճիշտ է' },
          { label: 'Կ', body: 'կեղծ է', isCorrect: true },
        ],
      },
    ],
    ...over,
  })

  const extended = () => parseItemInput(extendedDocument())

  it('carries its parts through submission and approval', async () => {
    const created = await createDraft(prisma, extended(), AUTHOR)
    await submitForReview(prisma, created.publicRef)
    await approve(prisma, { publicRef: created.publicRef, reviewerEmail: REVIEWER })

    const item = await findItem(prisma, created.publicRef)
    expect(item.parts).toHaveLength(2)
    expect(item.parts.map((part) => part.status)).toEqual(['approved', 'approved'])
    expect(item.parts[0]?.publicRef).toBe(`${created.publicRef}-P01`)
  })

  it('refuses a review recorded against a part rather than the task', async () => {
    const created = await createDraft(prisma, extended(), AUTHOR)
    await submitForReview(prisma, created.publicRef)
    const item = await findItem(prisma, created.publicRef)

    await expect(
      prisma.itemReview.create({
        data: {
          itemId: item.parts[0]!.id,
          reviewerId,
          decision: 'approved',
          checklistVersion: 'test',
        },
      }),
    ).rejects.toThrow(/reviewed as part of its parent task/)
  })

  it('refuses a task whose parts do not sum to its point value', () => {
    expect(() => parseItemInput(extendedDocument({ pointValue: 5 }))).toThrow(
      /does not equal the sum of its parts/,
    )
  })
})
