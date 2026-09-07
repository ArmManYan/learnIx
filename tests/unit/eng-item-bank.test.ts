/**
 * The English item bank, checked against the same validation the CLI runs and
 * against the blueprint it was written for.
 *
 * These are files, not rows, so nothing here needs a database — and that is the
 * point: the bank can be wrong long before anybody runs `pnpm item create`, and
 * finding out then costs a reviewer's afternoon. The coverage assertion at the
 * bottom is the ticket's acceptance criterion written down: every rule of
 * LX_ENG_TOPIC_WEIGHTED satisfied three times over.
 *
 * See docs/eng-item-bank.md.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { blocking, parseItemInput, preflight, resolvePart, type ItemInput } from '../../src/authoring/index.js'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const BANK_DIR = path.join(REPO_ROOT, 'data', 'items', 'ENG')
const BLUEPRINT_FILE = path.join(REPO_ROOT, 'data', 'blueprints', 'atc-unified-2026.json')

/** The floor the ticket sets: enough approved content to satisfy each rule this many times. */
const COVERAGE_MULTIPLE = 3

interface Rule {
  topicCode?: string
  difficulty?: 'easy' | 'medium' | 'hard'
  format?: string | null
  itemCount: number
}

const files = readdirSync(BANK_DIR).filter((f) => f.endsWith('.json')).sort()

const load = (file: string): unknown[] => {
  const parsed: unknown = JSON.parse(readFileSync(path.join(BANK_DIR, file), 'utf8'))
  if (!Array.isArray(parsed)) throw new Error(`${file} is not an array of items`)
  return parsed
}

const bank: { file: string; index: number; item: ItemInput }[] = files.flatMap((file) =>
  load(file).map((raw, index) => ({ file, index, item: parseItemInput(raw, `${file}[${index}]`) })),
)

describe('the ENG item bank', () => {
  it('has files', () => {
    expect(files.length).toBeGreaterThan(0)
  })

  it.each(files)('%s parses as a batch of valid items', (file) => {
    const items = load(file)
    expect(items.length).toBeGreaterThan(0)
    for (const [index, raw] of items.entries()) {
      expect(() => parseItemInput(raw, `${file}[${index}]`)).not.toThrow()
    }
  })

  it('is all ENG, and every item states where it came from', () => {
    for (const { file, index, item } of bank) {
      expect(item.subject, `${file}[${index}]`).toBe('ENG')
      expect(item.sourceSpec.trim(), `${file}[${index}]`).not.toBe('')
      expect(item.createdFrom, `${file}[${index}]`).toBe('original')
    }
  })

  it('raises no blocking preflight finding — every item could be submitted', () => {
    const blocked = bank
      .map(({ file, index, item }) => ({
        where: `${file}[${index}]`,
        errors: blocking(
          preflight({
            format: item.format,
            difficulty: item.difficulty,
            stem: item.stem,
            explanation: item.explanation,
            options: item.options,
            parts: item.parts?.map((raw) => {
              const part = resolvePart(item, raw)
              return {
                format: part.format,
                difficulty: part.difficulty,
                stem: part.stem,
                explanation: part.explanation,
                options: part.options,
              }
            }),
          }),
        ),
      }))
      .filter((r) => r.errors.length > 0)

    expect(blocked.map((b) => `${b.where}: ${b.errors.map((e) => e.code).join(', ')}`)).toEqual([])
  })

  it('gives every hard item an explanation, since that is the one a pupil needs', () => {
    for (const { file, index, item } of bank) {
      if (item.difficulty !== 'hard') continue
      expect(item.explanation?.trim(), `${file}[${index}]`).toBeTruthy()
    }
  })

  it('covers every rule of LX_ENG_TOPIC_WEIGHTED three times over', () => {
    const blueprints: {
      subjects: { code: string; topicWeightedBlueprint?: { sections: { format?: string | null; rules?: Rule[] }[] } }[]
    } = JSON.parse(readFileSync(BLUEPRINT_FILE, 'utf8'))

    const spec = blueprints.subjects.find((s) => s.code === 'ENG')?.topicWeightedBlueprint
    expect(spec, 'ENG has no topicWeightedBlueprint').toBeDefined()

    const short: string[] = []
    for (const section of spec!.sections) {
      for (const rule of section.rules ?? []) {
        const format = rule.format ?? section.format
        const available = bank.filter(
          ({ item }) =>
            item.topic === rule.topicCode &&
            item.format === format &&
            (!rule.difficulty || item.difficulty === rule.difficulty),
        ).length
        const required = rule.itemCount * COVERAGE_MULTIPLE
        if (available < required) {
          short.push(
            `${rule.topicCode} ${format} ${rule.difficulty ?? 'any'}: ${available} of ${required}`,
          )
        }
      }
    }

    expect(short).toEqual([])
  })

  /**
   * The floor above is a count; this is the thing the count is a proxy for. A
   * bank can clear 3x on every rule and still fail here if the surplus sits in
   * the wrong rules, so the papers are actually assembled — greedily, each one
   * drawing only what no earlier paper took.
   *
   * Three is the ticket's target and, at exactly 3x, also the ceiling: this
   * asserts three and does not assert a fourth. See docs/eng-item-bank.md,
   * "Three papers, and not one more" — the slack is zero on every rule, so one
   * rejection at review costs the third paper until the item is re-approved.
   */
  it('assembles three practice papers with no item shared between them', () => {
    const blueprints: {
      subjects: { code: string; topicWeightedBlueprint?: { sections: { format?: string | null; rules?: Rule[] }[] } }[]
    } = JSON.parse(readFileSync(BLUEPRINT_FILE, 'utf8'))

    const spec = blueprints.subjects.find((s) => s.code === 'ENG')?.topicWeightedBlueprint
    expect(spec, 'ENG has no topicWeightedBlueprint').toBeDefined()

    const ref = ({ file, index }: { file: string; index: number }) => `${file}[${index}]`
    const taken = new Set<string>()
    const papers: string[][] = []
    const shortfalls: string[] = []

    for (let paper = 1; paper <= COVERAGE_MULTIPLE; paper++) {
      const drawn: string[] = []
      for (const section of spec!.sections) {
        for (const rule of section.rules ?? []) {
          const format = rule.format ?? section.format
          const pool = bank.filter(
            (entry) =>
              entry.item.topic === rule.topicCode &&
              entry.item.format === format &&
              (!rule.difficulty || entry.item.difficulty === rule.difficulty) &&
              !taken.has(ref(entry)),
          )
          if (pool.length < rule.itemCount) {
            shortfalls.push(
              `paper ${paper}, ${rule.topicCode} ${format} ${rule.difficulty ?? 'any'}: needs ${rule.itemCount}, ${pool.length} unused left`,
            )
            continue
          }
          for (const entry of pool.slice(0, rule.itemCount)) {
            taken.add(ref(entry))
            drawn.push(ref(entry))
          }
        }
      }
      papers.push(drawn)
    }

    expect(shortfalls).toEqual([])
    expect(papers.map((p) => p.length)).toEqual([80, 80, 80])

    // Disjoint in fact, not just by construction.
    for (let a = 0; a < papers.length; a++) {
      for (let b = a + 1; b < papers.length; b++) {
        const shared = papers[a]!.filter((id) => papers[b]!.includes(id))
        expect(shared, `papers ${a + 1} and ${b + 1} share items`).toEqual([])
      }
    }
  })
})
