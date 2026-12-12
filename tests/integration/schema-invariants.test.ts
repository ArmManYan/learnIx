/**
 * The invariants this schema exists to guarantee, asserted against a real
 * Postgres. Every test here corresponds to a way the item bank could quietly
 * become untrustworthy.
 *
 * Requires DATABASE_URL pointing at a migrated, disposable database:
 *   docker compose up -d && pnpm db:migrate && pnpm test
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { PrismaClient } from '@prisma/client'

const prisma = new PrismaClient()

let subjectId: string
let authorId: string
let strandId: string
let topicId: string

const provenance = () => ({
  sourceSpec: 'ATC Mathematics guide, s.2.3',
  authorId,
  createdFrom: 'original' as const,
})

let refCounter = 0
const nextRef = () => `LX-T-${String(++refCounter).padStart(6, '0')}`

beforeAll(async () => {
  await prisma.$executeRawUnsafe(`
    TRUNCATE content_author, subject, topic, item, item_option,
             item_accepted_answer, item_review, blueprint, blueprint_section,
             blueprint_rule
    RESTART IDENTITY CASCADE
  `)

  const author = await prisma.contentAuthor.create({
    data: { displayName: 'Test Author', email: 'test@learnix.local' },
  })
  authorId = author.id

  const subject = await prisma.subject.create({
    data: { code: 'TST', nameHy: 'Թեստ', nameEn: 'Test' },
  })
  subjectId = subject.id

  const strand = await prisma.topic.create({
    data: { subjectId, code: 'TST_A', nameHy: 'Ա' },
  })
  strandId = strand.id

  const topic = await prisma.topic.create({
    data: { subjectId, parentId: strandId, code: 'TST_A_1', nameHy: 'Ա մեկ' },
  })
  topicId = topic.id
})

beforeEach(async () => {
  await prisma.$executeRawUnsafe('TRUNCATE item, blueprint RESTART IDENTITY CASCADE')
})

afterAll(async () => {
  await prisma.$disconnect()
})

describe('topic tree (ADR-0001)', () => {
  it('computes path and depth from the parent', async () => {
    const [strand, topic] = await Promise.all([
      prisma.topic.findUniqueOrThrow({ where: { id: strandId } }),
      prisma.topic.findUniqueOrThrow({ where: { id: topicId } }),
    ])
    expect(strand.path).toBe('/TST_A/')
    expect(strand.depth).toBe(0)
    expect(topic.path).toBe('/TST_A/TST_A_1/')
    expect(topic.depth).toBe(1)
  })

  it('ignores a path supplied by the caller', async () => {
    const t = await prisma.topic.create({
      data: { subjectId, parentId: strandId, code: 'TST_A_2', nameHy: 'Ա երկու', path: '/lies/' },
    })
    expect(t.path).toBe('/TST_A/TST_A_2/')
    await prisma.topic.delete({ where: { id: t.id } })
  })

  it('re-paths the whole subtree when a node is moved', async () => {
    const b = await prisma.topic.create({ data: { subjectId, code: 'TST_B', nameHy: 'Բ' } })
    const child = await prisma.topic.create({
      data: { subjectId, parentId: strandId, code: 'TST_MOV', nameHy: 'Շարժ' },
    })
    const grandchild = await prisma.topic.create({
      data: { subjectId, parentId: child.id, code: 'TST_MOV_1', nameHy: 'Շարժ մեկ' },
    })

    await prisma.topic.update({ where: { id: child.id }, data: { parentId: b.id } })

    const moved = await prisma.topic.findUniqueOrThrow({ where: { id: grandchild.id } })
    expect(moved.path).toBe('/TST_B/TST_MOV/TST_MOV_1/')
    expect(moved.depth).toBe(2)

    await prisma.topic.delete({ where: { id: grandchild.id } })
    await prisma.topic.delete({ where: { id: child.id } })
    await prisma.topic.delete({ where: { id: b.id } })
  })

  it('refuses a parent in a different subject', async () => {
    const other = await prisma.subject.create({
      data: { code: 'TST2', nameHy: 'Թեստ2', nameEn: 'Test2' },
    })
    await expect(
      prisma.topic.create({
        data: { subjectId: other.id, parentId: strandId, code: 'TST2_X', nameHy: 'Խ' },
      }),
    ).rejects.toThrow()
    await prisma.subject.delete({ where: { id: other.id } })
  })
})

describe('item provenance (LX-1: not retrofittable; LX-3: required at creation)', () => {
  // A function, not a constant: subjectId/topicId are only set in beforeAll,
  // which runs after the describe body is collected.
  const base = () => ({
    subjectId,
    topicId,
    format: 'mcq' as const,
    difficulty: 'easy' as const,
    pointValue: 1,
    stem: 'Ինչ՞',
    ...provenance(),
  })

  it('stores provenance on a draft, because a draft cannot exist without it', async () => {
    const item = await prisma.item.create({
      data: { ...base(), publicRef: nextRef(), status: 'draft' },
    })
    expect(item.sourceSpec).toBe('ATC Mathematics guide, s.2.3')
    expect(item.authorId).toBe(authorId)
  })

  it.each(['source_spec', 'author_id', 'created_from'] as const)(
    'refuses to create an item missing %s',
    async (missing) => {
      const data = { ...base(), publicRef: nextRef() }
      if (missing === 'source_spec') data.sourceSpec = null as unknown as string
      if (missing === 'author_id') data.authorId = null as unknown as string
      if (missing === 'created_from') data.createdFrom = null as unknown as 'original'

      await expect(prisma.item.create({ data })).rejects.toThrow()
    },
  )

  it('refuses an empty source_spec, not just a null one', async () => {
    await expect(
      prisma.item.create({
        data: { ...base(), publicRef: nextRef(), sourceSpec: '   ' },
      }),
    ).rejects.toThrow()
  })

  it('refuses an item whose topic belongs to another subject', async () => {
    const other = await prisma.subject.create({
      data: { code: 'TST3', nameHy: 'Թեստ3', nameEn: 'Test3' },
    })
    await expect(
      prisma.item.create({
        data: { ...base(), subjectId: other.id, publicRef: nextRef() },
      }),
    ).rejects.toThrow()
    await prisma.subject.delete({ where: { id: other.id } })
  })
})

describe('answer keys are explicit', () => {
  // At `in_review`, not `approved`. The answer-key rules bite from in_review
  // onward, and since LX-3 an item cannot be created at `approved` at all: that
  // takes a submission and a second person. See authoring-workflow.test.ts.
  const reviewableMcq = () => ({
    subjectId,
    topicId,
    publicRef: nextRef(),
    format: 'mcq' as const,
    difficulty: 'easy' as const,
    pointValue: 1,
    stem: 'Ինչ՞',
    status: 'in_review' as const,
    ...provenance(),
  })

  it('accepts an mcq with exactly one correct option', async () => {
    await prisma.$transaction(async (tx) => {
      const item = await tx.item.create({ data: reviewableMcq() })
      await tx.itemOption.createMany({
        data: [
          { itemId: item.id, label: 'Ա', body: '1', isCorrect: false, sortOrder: 1 },
          { itemId: item.id, label: 'Բ', body: '2', isCorrect: true, sortOrder: 2 },
        ],
      })
    })
    const stored = await prisma.itemOption.findMany({ where: { isCorrect: true } })
    expect(stored).toHaveLength(1)
  })

  it('rejects an mcq that reaches review with no correct option', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        const item = await tx.item.create({ data: reviewableMcq() })
        await tx.itemOption.createMany({
          data: [
            { itemId: item.id, label: 'Ա', body: '1', isCorrect: false, sortOrder: 1 },
            { itemId: item.id, label: 'Բ', body: '2', isCorrect: false, sortOrder: 2 },
          ],
        })
      }),
    ).rejects.toThrow(/exactly 1 correct option/)
  })

  it('rejects an mcq with two correct options', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        const item = await tx.item.create({ data: reviewableMcq() })
        await tx.itemOption.createMany({
          data: [
            { itemId: item.id, label: 'Ա', body: '1', isCorrect: true, sortOrder: 1 },
            { itemId: item.id, label: 'Բ', body: '2', isCorrect: true, sortOrder: 2 },
          ],
        })
      }),
    ).rejects.toThrow()
  })

  it('keeps the answer key independent of printed order', async () => {
    const itemId = await prisma.$transaction(async (tx) => {
      const item = await tx.item.create({ data: reviewableMcq() })
      await tx.itemOption.createMany({
        data: [
          { itemId: item.id, label: 'Ա', body: 'wrong', isCorrect: false, sortOrder: 1 },
          { itemId: item.id, label: 'Բ', body: 'right', isCorrect: true, sortOrder: 2 },
        ],
      })
      return item.id
    })

    // Reverse the printed order. The correct option must not change.
    await prisma.$transaction(async (tx) => {
      // Park both out of the way first, at distinct positions: (item_id,
      // sort_order) is unique and checked per row, so a swap needs room.
      await tx.itemOption.updateMany({ where: { itemId }, data: { sortOrder: { increment: 100 } } })
      await tx.itemOption.update({
        where: { itemId_label: { itemId, label: 'Ա' } },
        data: { sortOrder: 2 },
      })
      await tx.itemOption.update({
        where: { itemId_label: { itemId, label: 'Բ' } },
        data: { sortOrder: 1 },
      })
    })

    const correct = await prisma.itemOption.findFirstOrThrow({ where: { itemId, isCorrect: true } })
    expect(correct.label).toBe('Բ')
    expect(correct.body).toBe('right')
  })

  it('requires a short_answer item to have exactly one primary accepted answer', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        const item = await tx.item.create({
          data: { ...reviewableMcq(), format: 'short_answer', publicRef: nextRef() },
        })
        await tx.itemAcceptedAnswer.createMany({
          data: [
            { itemId: item.id, value: '42', matchMode: 'exact', isPrimary: false },
            { itemId: item.id, value: '42.0', matchMode: 'exact', isPrimary: false },
          ],
        })
      }),
    ).rejects.toThrow(/exactly 1 primary/)
  })

  it('requires a numeric tolerance for numeric matching and forbids it otherwise', async () => {
    const item = await prisma.item.create({
      data: { ...reviewableMcq(), format: 'short_answer', status: 'draft', publicRef: nextRef() },
    })
    await expect(
      prisma.itemAcceptedAnswer.create({
        data: { itemId: item.id, value: '3.14', matchMode: 'numeric', isPrimary: true },
      }),
    ).rejects.toThrow()
    await expect(
      prisma.itemAcceptedAnswer.create({
        data: {
          itemId: item.id,
          value: 'text',
          matchMode: 'exact',
          numericTolerance: 0.1,
          isPrimary: true,
        },
      }),
    ).rejects.toThrow()
  })

  it("requires an extended item's points to equal the sum of its parts", async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        const parent = await tx.item.create({
          data: { ...reviewableMcq(), format: 'extended', pointValue: 6, publicRef: nextRef() },
        })
        // Two parts worth 1 each -- the parent claims 6.
        for (const ordinal of [1, 2]) {
          const part = await tx.item.create({
            data: {
              ...reviewableMcq(),
              publicRef: `${parent.publicRef}-P0${ordinal}`,
              parentItemId: parent.id,
              partOrdinal: ordinal,
              pointValue: 1,
            },
          })
          await tx.itemOption.createMany({
            data: [
              { itemId: part.id, label: 'Ճ', body: 'true', isCorrect: true, sortOrder: 1 },
              { itemId: part.id, label: 'Կ', body: 'false', isCorrect: false, sortOrder: 2 },
            ],
          })
        }
      }),
    ).rejects.toThrow(/does not equal the sum of its parts/)
  })
})

describe('blueprint arithmetic', () => {
  const blueprintBase = () => ({
    subjectId,
    authorId,
    name: 'Test paper',
    sourceSpec: 'test',
    durationMinutes: 180,
    finalScaleMin: 0,
    finalScaleMax: 20,
    allowNegativeMarking: false,
  })

  it('accepts a blueprint whose rules sum to the paper totals', async () => {
    await prisma.$transaction(async (tx) => {
      const bp = await tx.blueprint.create({
        data: { ...blueprintBase(), code: 'TST_OK', status: 'active', totalItemCount: 10, totalPointValue: 12 },
      })
      const s1 = await tx.blueprintSection.create({
        data: { blueprintId: bp.id, ordinal: 1, name: 'A', itemCount: 8, pointValue: 8 },
      })
      const s2 = await tx.blueprintSection.create({
        data: { blueprintId: bp.id, ordinal: 2, name: 'B', itemCount: 2, pointValue: 4 },
      })
      await tx.blueprintRule.createMany({
        data: [
          { blueprintId: bp.id, sectionId: s1.id, subjectId, ordinal: 1, topicId: strandId, difficulty: 'easy', itemCount: 5, pointValuePerItem: 1 },
          { blueprintId: bp.id, sectionId: s1.id, subjectId, ordinal: 2, topicId: strandId, difficulty: 'hard', itemCount: 3, pointValuePerItem: 1 },
          { blueprintId: bp.id, sectionId: s2.id, subjectId, ordinal: 1, itemCount: 2, pointValuePerItem: 2 },
        ],
      })
    })
    expect(await prisma.blueprint.count({ where: { code: 'TST_OK' } })).toBe(1)
  })

  it('rejects rules that request fewer items than the section declares', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        const bp = await tx.blueprint.create({
          data: { ...blueprintBase(), code: 'TST_SHORT', status: 'active', totalItemCount: 10, totalPointValue: 10 },
        })
        const s1 = await tx.blueprintSection.create({
          data: { blueprintId: bp.id, ordinal: 1, name: 'A', itemCount: 10, pointValue: 10 },
        })
        await tx.blueprintRule.create({
          data: { blueprintId: bp.id, sectionId: s1.id, subjectId, ordinal: 1, itemCount: 9, pointValuePerItem: 1 },
        })
      }),
    ).rejects.toThrow(/rules request 9 items but the section declares 10/)
  })

  it('rejects sections that do not sum to the paper total', async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        const bp = await tx.blueprint.create({
          data: { ...blueprintBase(), code: 'TST_TOTAL', status: 'active', totalItemCount: 45, totalPointValue: 50 },
        })
        const s1 = await tx.blueprintSection.create({
          data: { blueprintId: bp.id, ordinal: 1, name: 'A', itemCount: 44, pointValue: 44 },
        })
        await tx.blueprintRule.create({
          data: { blueprintId: bp.id, sectionId: s1.id, subjectId, ordinal: 1, itemCount: 44, pointValuePerItem: 1 },
        })
      }),
    ).rejects.toThrow(/sections hold 44 items but the paper declares 45/)
  })

  it('rejects a rule naming a topic from another subject', async () => {
    const other = await prisma.subject.create({
      data: { code: 'TST4', nameHy: 'Թեստ4', nameEn: 'Test4' },
    })
    const otherTopic = await prisma.topic.create({
      data: { subjectId: other.id, code: 'TST4_A', nameHy: 'Ա' },
    })

    await expect(
      prisma.$transaction(async (tx) => {
        const bp = await tx.blueprint.create({
          data: { ...blueprintBase(), code: 'TST_XSUBJ', totalItemCount: 1, totalPointValue: 1 },
        })
        const s1 = await tx.blueprintSection.create({
          data: { blueprintId: bp.id, ordinal: 1, name: 'A', itemCount: 1, pointValue: 1 },
        })
        await tx.blueprintRule.create({
          data: {
            blueprintId: bp.id,
            sectionId: s1.id,
            subjectId,
            ordinal: 1,
            topicId: otherTopic.id,
            itemCount: 1,
            pointValuePerItem: 1,
          },
        })
      }),
    ).rejects.toThrow()

    await prisma.topic.delete({ where: { id: otherTopic.id } })
    await prisma.subject.delete({ where: { id: other.id } })
  })

  it('allows only one active version of a blueprint code', async () => {
    await prisma.$transaction(async (tx) => {
      const bp = await tx.blueprint.create({
        data: { ...blueprintBase(), code: 'TST_VER', version: 1, status: 'active', totalItemCount: 1, totalPointValue: 1 },
      })
      const s = await tx.blueprintSection.create({
        data: { blueprintId: bp.id, ordinal: 1, name: 'A', itemCount: 1, pointValue: 1 },
      })
      await tx.blueprintRule.create({
        data: { blueprintId: bp.id, sectionId: s.id, subjectId, ordinal: 1, itemCount: 1, pointValuePerItem: 1 },
      })
    })

    await expect(
      prisma.$transaction(async (tx) => {
        const bp = await tx.blueprint.create({
          data: { ...blueprintBase(), code: 'TST_VER', version: 2, status: 'active', totalItemCount: 1, totalPointValue: 1 },
        })
        const s = await tx.blueprintSection.create({
          data: { blueprintId: bp.id, ordinal: 1, name: 'A', itemCount: 1, pointValue: 1 },
        })
        await tx.blueprintRule.create({
          data: { blueprintId: bp.id, sectionId: s.id, subjectId, ordinal: 1, itemCount: 1, pointValuePerItem: 1 },
        })
      }),
    ).rejects.toThrow()
  })
})
