/**
 * LX-2 seed.
 *
 * Creates the content author of record, the subjects, their taxonomies
 * (imported from data/taxonomy/*.csv, not hand-typed) and their blueprints
 * (from data/blueprints/atc-unified-2026.json).
 *
 * Idempotent: safe to run repeatedly against the same database.
 */

import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { z } from 'zod'
import { PrismaClient, type Prisma } from '@prisma/client'
import { importTaxonomy, readTaxonomyFile } from '../scripts/import-taxonomy.js'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const BLUEPRINT_FILE = path.join(REPO_ROOT, 'data', 'blueprints', 'atc-unified-2026.json')

const SEED_AUTHOR = {
  displayName: 'LearnIx Content Seed',
  email: 'content-seed@learnix.local',
}

const itemFormat = z.enum(['mcq', 'short_answer', 'extended'])
const itemDifficulty = z.enum(['easy', 'medium', 'hard'])

const ruleSchema = z.object({
  topicCode: z.string().optional(),
  includeDescendants: z.boolean().default(true),
  difficulty: itemDifficulty.optional(),
  format: itemFormat.nullish(),
  itemCount: z.number().int().positive(),
  pointsPerItem: z.number().positive().optional(),
})

const sectionSchema = z.object({
  ordinal: z.number().int().positive(),
  name: z.string().min(1),
  format: itemFormat.nullish(),
  itemCount: z.number().int().positive(),
  pointsPerItem: z.number().positive(),
  rules: z.array(ruleSchema).optional(),
})

const blueprintSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  name: z.string().min(1),
  version: z.number().int().positive().default(1),
  status: z.enum(['draft', 'active', 'archived']).default('draft'),
  isVerified: z.boolean().default(false),
  notes: z.string().optional(),
  sourceSpec: z.string().min(1),
  conversionTableRef: z.string().nullish(),
  durationMinutes: z.number().int().positive(),
  totalItemCount: z.number().int().positive(),
  totalPointValue: z.number().positive(),
  finalScaleMin: z.number(),
  finalScaleMax: z.number(),
  allowNegativeMarking: z.boolean(),
  sections: z.array(sectionSchema).min(1),
})

const subjectSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  nameHy: z.string().min(1),
  nameEn: z.string().min(1),
  sortOrder: z.number().int().default(0),
  taxonomyFile: z.string().nullable(),
  taxonomyNote: z.string().optional(),
  blueprint: blueprintSchema.nullable(),
  blueprintBlockedReason: z.string().optional(),
  topicWeightedBlueprint: blueprintSchema.optional(),
})

const fileSchema = z.object({
  source: z.string(),
  subjects: z.array(subjectSchema).min(1),
})

type BlueprintSpec = z.infer<typeof blueprintSchema>

/**
 * The same arithmetic the database enforces at COMMIT, run here so a bad
 * blueprint fails with a readable message instead of a constraint-trigger stack.
 */
function checkBlueprintArithmetic(spec: BlueprintSpec): string[] {
  const problems: string[] = []
  let items = 0
  let points = 0

  for (const section of spec.sections) {
    const sectionPoints = section.itemCount * section.pointsPerItem
    items += section.itemCount
    points += sectionPoints

    if (section.rules) {
      const ruleItems = section.rules.reduce((sum, r) => sum + r.itemCount, 0)
      const rulePoints = section.rules.reduce(
        (sum, r) => sum + r.itemCount * (r.pointsPerItem ?? section.pointsPerItem),
        0,
      )
      if (ruleItems !== section.itemCount) {
        problems.push(
          `${spec.code} section ${section.ordinal}: rules request ${ruleItems} items, section declares ${section.itemCount}`,
        )
      }
      if (rulePoints !== sectionPoints) {
        problems.push(
          `${spec.code} section ${section.ordinal}: rules award ${rulePoints} points, section declares ${sectionPoints}`,
        )
      }
    }
  }

  if (items !== spec.totalItemCount) {
    problems.push(`${spec.code}: sections hold ${items} items, paper declares ${spec.totalItemCount}`)
  }
  if (points !== spec.totalPointValue) {
    problems.push(`${spec.code}: sections hold ${points} points, paper declares ${spec.totalPointValue}`)
  }

  return problems
}

async function upsertBlueprint(
  tx: Prisma.TransactionClient,
  spec: BlueprintSpec,
  subjectId: string,
  authorId: string,
  topicIdByCode: Map<string, string>,
): Promise<void> {
  // Rebuild from scratch: sections and rules cascade, so a re-seed always
  // reflects the file rather than merging into whatever was there before.
  await tx.blueprint.deleteMany({ where: { code: spec.code, version: spec.version } })

  const blueprint = await tx.blueprint.create({
    data: {
      subjectId,
      authorId,
      code: spec.code,
      version: spec.version,
      name: spec.name,
      status: spec.status,
      isVerified: spec.isVerified,
      notes: spec.notes ?? null,
      sourceSpec: spec.sourceSpec,
      conversionTableRef: spec.conversionTableRef ?? null,
      durationMinutes: spec.durationMinutes,
      totalItemCount: spec.totalItemCount,
      totalPointValue: spec.totalPointValue,
      finalScaleMin: spec.finalScaleMin,
      finalScaleMax: spec.finalScaleMax,
      allowNegativeMarking: spec.allowNegativeMarking,
    },
    select: { id: true },
  })

  for (const sectionSpec of spec.sections) {
    const section = await tx.blueprintSection.create({
      data: {
        blueprintId: blueprint.id,
        ordinal: sectionSpec.ordinal,
        name: sectionSpec.name,
        itemCount: sectionSpec.itemCount,
        pointValue: sectionSpec.itemCount * sectionSpec.pointsPerItem,
      },
      select: { id: true },
    })

    // A section with no explicit topic distribution still gets a rule: one
    // unconstrained rule covering the whole section. That keeps every section
    // expressed as rules, so the generator never has a second code path.
    const rules = sectionSpec.rules ?? [
      { itemCount: sectionSpec.itemCount, includeDescendants: true },
    ]

    for (const [index, rule] of rules.entries()) {
      let topicId: string | null = null
      if ('topicCode' in rule && rule.topicCode) {
        topicId = topicIdByCode.get(rule.topicCode) ?? null
        if (topicId === null) {
          throw new Error(
            `${spec.code} section ${sectionSpec.ordinal}: unknown topic code ${rule.topicCode}`,
          )
        }
      }

      await tx.blueprintRule.create({
        data: {
          blueprintId: blueprint.id,
          sectionId: section.id,
          subjectId,
          ordinal: index + 1,
          topicId,
          includeDescendants: rule.includeDescendants ?? true,
          difficulty: 'difficulty' in rule ? (rule.difficulty ?? null) : null,
          format: ('format' in rule ? rule.format : undefined) ?? sectionSpec.format ?? null,
          itemCount: rule.itemCount,
          pointValuePerItem:
            ('pointsPerItem' in rule ? rule.pointsPerItem : undefined) ?? sectionSpec.pointsPerItem,
        },
      })
    }
  }
}

async function main(): Promise<void> {
  const spec = fileSchema.parse(JSON.parse(await readFile(BLUEPRINT_FILE, 'utf8')))

  // Fail before touching the database if any blueprint does not balance.
  const problems = spec.subjects.flatMap((subject) => [
    ...(subject.blueprint ? checkBlueprintArithmetic(subject.blueprint) : []),
    ...(subject.topicWeightedBlueprint
      ? checkBlueprintArithmetic(subject.topicWeightedBlueprint)
      : []),
  ])
  if (problems.length > 0) {
    throw new Error(`blueprint arithmetic failed:\n  - ${problems.join('\n  - ')}`)
  }

  const prisma = new PrismaClient()
  try {
    await prisma.$transaction(
      async (tx) => {
        const author = await tx.contentAuthor.upsert({
          where: { email: SEED_AUTHOR.email },
          create: SEED_AUTHOR,
          update: { displayName: SEED_AUTHOR.displayName },
          select: { id: true },
        })

        for (const subjectSpec of spec.subjects) {
          const subject = await tx.subject.upsert({
            where: { code: subjectSpec.code },
            create: {
              code: subjectSpec.code,
              nameHy: subjectSpec.nameHy,
              nameEn: subjectSpec.nameEn,
              sortOrder: subjectSpec.sortOrder,
            },
            update: {
              nameHy: subjectSpec.nameHy,
              nameEn: subjectSpec.nameEn,
              sortOrder: subjectSpec.sortOrder,
            },
            select: { id: true },
          })

          if (subjectSpec.taxonomyFile) {
            const rows = await readTaxonomyFile(subjectSpec.taxonomyFile)
            const count = await importTaxonomy(tx, subject.id, rows)
            console.log(`  ${subjectSpec.code}: ${count} topics`)
          } else {
            console.warn(`  ${subjectSpec.code}: no taxonomy — ${subjectSpec.taxonomyNote ?? ''}`)
          }

          const topics = await tx.topic.findMany({
            where: { subjectId: subject.id },
            select: { id: true, code: true },
          })
          const topicIdByCode = new Map(topics.map((t) => [t.code, t.id]))

          for (const bp of [subjectSpec.blueprint, subjectSpec.topicWeightedBlueprint]) {
            if (!bp) continue
            await upsertBlueprint(tx, bp, subject.id, author.id, topicIdByCode)
            console.log(`  ${subjectSpec.code}: blueprint ${bp.code} v${bp.version} (${bp.status})`)
          }

          if (!subjectSpec.blueprint) {
            console.warn(
              `  ${subjectSpec.code}: NO BLUEPRINT — ${subjectSpec.blueprintBlockedReason ?? 'reason not recorded'}`,
            )
          }
        }
      },
      { timeout: 120_000 },
    )

    console.log('seed complete')
  } finally {
    await prisma.$disconnect()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
