/**
 * LX-2 taxonomy importer.
 *
 * Reads a `code,parent_code,armenian_name` CSV exported from the ATC guide and
 * upserts it into `topic`. The taxonomy is imported rather than hand-typed so
 * that a new edition of the guide is a diff on a CSV, not a hand-edited seed.
 *
 * Usage:
 *   pnpm taxonomy:import MATH                 # data/taxonomy/MATH.csv
 *   pnpm taxonomy:import MATH --file path.csv
 *   pnpm taxonomy:import MATH --dry-run
 */

import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { parse } from 'csv-parse/sync'
import { z } from 'zod'
import { PrismaClient, type Prisma } from '@prisma/client'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const TAXONOMY_DIR = path.join(REPO_ROOT, 'data', 'taxonomy')

/** Codes are ltree-compatible labels so the option of moving to ltree stays open (ADR-0001). */
const TOPIC_CODE = /^[A-Z0-9_]+$/

const rowSchema = z.object({
  code: z.string().trim().regex(TOPIC_CODE, 'must match ^[A-Z0-9_]+$'),
  parent_code: z.string().trim(),
  armenian_name: z.string().trim().min(1, 'must not be empty'),
})

export type TaxonomyRow = z.infer<typeof rowSchema>

export class TaxonomyError extends Error {
  constructor(readonly problems: string[]) {
    super(`taxonomy is invalid:\n  - ${problems.join('\n  - ')}`)
    this.name = 'TaxonomyError'
  }
}

/** Parses and fully validates a taxonomy CSV. Throws TaxonomyError listing every problem. */
export function parseTaxonomy(csv: string, label: string): TaxonomyRow[] {
  const raw = parse(csv, {
    columns: true,
    skip_empty_lines: true,
    trim: false,
    bom: true,
  }) as Record<string, string>[]

  const problems: string[] = []
  const rows: TaxonomyRow[] = []

  raw.forEach((record, index) => {
    // +2: one for the header, one for 1-based line numbering.
    const line = index + 2
    const parsed = rowSchema.safeParse(record)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        problems.push(`${label}:${line} ${issue.path.join('.') || '(row)'} ${issue.message}`)
      }
      return
    }
    rows.push(parsed.data)
  })

  const byCode = new Map<string, number>()
  rows.forEach((row, index) => {
    const seenAt = byCode.get(row.code)
    if (seenAt !== undefined) {
      problems.push(`${label}: duplicate code ${row.code} (first seen on line ${seenAt + 2})`)
    } else {
      byCode.set(row.code, index)
    }
  })

  for (const row of rows) {
    if (row.parent_code === '') continue
    if (!byCode.has(row.parent_code)) {
      problems.push(`${label}: ${row.code} names parent ${row.parent_code}, which is not in this file`)
    }
    if (row.parent_code === row.code) {
      problems.push(`${label}: ${row.code} is its own parent`)
    }
  }

  // Cycle detection. The database trigger also refuses cycles, but failing here
  // reports the whole loop instead of one confusing row.
  const parentOf = new Map(rows.map((r) => [r.code, r.parent_code]))
  for (const row of rows) {
    const seen = new Set<string>([row.code])
    let cursor = parentOf.get(row.code) ?? ''
    while (cursor !== '' && parentOf.has(cursor)) {
      if (seen.has(cursor)) {
        problems.push(`${label}: cycle through ${[...seen, cursor].join(' -> ')}`)
        break
      }
      seen.add(cursor)
      cursor = parentOf.get(cursor) ?? ''
    }
  }

  if (problems.length > 0) throw new TaxonomyError(problems)
  return rows
}

/**
 * Orders rows so every parent precedes its children. The database computes each
 * node's path from its parent's, so insert order is not optional.
 */
export function topologicalOrder(rows: TaxonomyRow[]): TaxonomyRow[] {
  const remaining = new Map(rows.map((r) => [r.code, r]))
  const placed = new Set<string>()
  const ordered: TaxonomyRow[] = []

  while (remaining.size > 0) {
    const ready = [...remaining.values()].filter(
      (r) => r.parent_code === '' || placed.has(r.parent_code),
    )
    // parseTaxonomy has already rejected cycles and dangling parents, so this
    // can only fire if it was bypassed.
    if (ready.length === 0) {
      throw new TaxonomyError([`unorderable taxonomy: ${[...remaining.keys()].join(', ')}`])
    }
    for (const row of ready) {
      ordered.push(row)
      placed.add(row.code)
      remaining.delete(row.code)
    }
  }

  return ordered
}

export async function importTaxonomy(
  tx: Prisma.TransactionClient,
  subjectId: string,
  rows: TaxonomyRow[],
): Promise<number> {
  const idByCode = new Map<string, string>()

  for (const [index, row] of topologicalOrder(rows).entries()) {
    const parentId = row.parent_code === '' ? null : idByCode.get(row.parent_code)
    if (row.parent_code !== '' && parentId === undefined) {
      throw new TaxonomyError([`${row.code}: parent ${row.parent_code} was not imported`])
    }

    const topic = await tx.topic.upsert({
      where: { subjectId_code: { subjectId, code: row.code } },
      create: {
        subjectId,
        parentId: parentId ?? null,
        code: row.code,
        nameHy: row.armenian_name,
        sortOrder: index,
      },
      update: {
        parentId: parentId ?? null,
        nameHy: row.armenian_name,
        sortOrder: index,
      },
      select: { id: true },
    })

    idByCode.set(row.code, topic.id)
  }

  return idByCode.size
}

export async function readTaxonomyFile(fileName: string): Promise<TaxonomyRow[]> {
  const filePath = path.isAbsolute(fileName) ? fileName : path.join(TAXONOMY_DIR, fileName)
  const csv = await readFile(filePath, 'utf8')
  return parseTaxonomy(csv, path.basename(filePath))
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const subjectCode = args.find((a) => !a.startsWith('--'))
  const dryRun = args.includes('--dry-run')
  const fileFlag = args.indexOf('--file')
  const fileName = fileFlag >= 0 ? args[fileFlag + 1] : undefined

  if (!subjectCode) {
    console.error('usage: pnpm taxonomy:import <SUBJECT_CODE> [--file <path>] [--dry-run]')
    process.exitCode = 1
    return
  }

  const rows = await readTaxonomyFile(fileName ?? `${subjectCode}.csv`)
  console.log(`parsed ${rows.length} topics for ${subjectCode}`)

  if (dryRun) {
    console.log('--dry-run: nothing written')
    return
  }

  const prisma = new PrismaClient()
  try {
    const count = await prisma.$transaction(async (tx) => {
      const subject = await tx.subject.findUnique({
        where: { code: subjectCode },
        select: { id: true },
      })
      if (!subject) throw new Error(`subject ${subjectCode} does not exist; run pnpm db:seed first`)
      return importTaxonomy(tx, subject.id, rows)
    })
    console.log(`imported ${count} topics for ${subjectCode}`)
  } finally {
    await prisma.$disconnect()
  }
}

// Only run the CLI when invoked directly, not when imported by the seed.
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
