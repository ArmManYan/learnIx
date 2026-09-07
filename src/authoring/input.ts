/**
 * What an author hands to the system, and everything that is refused before a
 * row is written.
 *
 * The shape is a small JSON document rather than a form because there is no
 * application to put a form in, and because a file can be drafted, diffed and
 * re-submitted after a rejection without anybody re-typing the item.
 *
 * `sourceSpec` is a required field of this schema. That is the whole trick: the
 * template ships with a placeholder in it, a placeholder fails validation, and
 * the item does not exist until the field is real. There is no later step at
 * which somebody is asked to remember where an item came from.
 */

import { z } from 'zod'
import { AuthoringError } from './errors.js'

/** Anything the template left behind, e.g. `<REQUIRED — the guide section …>`. */
const PLACEHOLDER = /^\s*<.*>\s*$/s

const text = (what: string) =>
  z
    .string()
    .trim()
    .min(1, `${what} must not be empty`)
    .refine((v) => !PLACEHOLDER.test(v), `${what} is still the template placeholder — fill it in`)

const SUBJECT_CODE = /^[A-Z][A-Z0-9_]*$/
const TOPIC_CODE = /^[A-Z0-9_]+$/

const formats = ['mcq', 'short_answer', 'extended'] as const
const partFormats = ['mcq', 'short_answer'] as const
const difficulties = ['easy', 'medium', 'hard'] as const
const origins = ['original', 'past_paper', 'official_sample', 'adapted', 'licensed'] as const
const matchModes = ['exact', 'normalized', 'numeric'] as const

const optionSchema = z.object({
  label: text('option label'),
  body: text('option body'),
  isCorrect: z.boolean().default(false),
})

const acceptedAnswerSchema = z
  .object({
    value: text('accepted answer'),
    matchMode: z.enum(matchModes).default('normalized'),
    numericTolerance: z.number().nonnegative().nullish(),
    unit: z.string().trim().min(1).nullish(),
    isPrimary: z.boolean().default(false),
    note: z.string().trim().min(1).nullish(),
  })
  .refine(
    (a) => (a.matchMode === 'numeric') === (a.numericTolerance !== null && a.numericTolerance !== undefined),
    'numericTolerance is required for numeric matching and meaningless for any other mode',
  )

const partSchema = z.object({
  /** Defaults to the parent task's topic. A claim may sit under its own. */
  topic: z.string().regex(TOPIC_CODE).optional(),
  format: z.enum(partFormats),
  difficulty: z.enum(difficulties).optional(),
  pointValue: z.number().positive(),
  stem: text('stem'),
  explanation: z.string().trim().min(1).nullish(),
  sourceSpec: z.string().trim().min(1).nullish(),
  options: z.array(optionSchema).optional(),
  acceptedAnswers: z.array(acceptedAnswerSchema).optional(),
})

const itemSchema = z.object({
  subject: z.string().regex(SUBJECT_CODE, 'subject must be a subject code such as MATH'),
  topic: z.string().regex(TOPIC_CODE, 'topic must be a taxonomy code such as MATH_EQ_LIN'),
  format: z.enum(formats),
  difficulty: z.enum(difficulties),
  pointValue: z.number().positive(),

  /** The guide section this item was written to. Required — see the file header. */
  sourceSpec: text('sourceSpec'),
  createdFrom: z.enum(origins).default('original'),
  createdFromRef: z.string().trim().min(1).nullish(),

  stem: text('stem'),
  explanation: z.string().trim().min(1).nullish(),

  options: z.array(optionSchema).optional(),
  acceptedAnswers: z.array(acceptedAnswerSchema).optional(),
  parts: z.array(partSchema).optional(),
})

export type ItemInput = z.infer<typeof itemSchema>
export type PartInput = z.infer<typeof partSchema>
export type OptionInput = z.infer<typeof optionSchema>
export type AcceptedAnswerInput = z.infer<typeof acceptedAnswerSchema>

/** Point values are numeric(6,2) in the database; compare them as the database will. */
const cents = (n: number) => Math.round(n * 100)

interface KeyShape {
  format: (typeof formats)[number]
  options?: OptionInput[] | undefined
  acceptedAnswers?: AcceptedAnswerInput[] | undefined
}

/**
 * The answer-key rules, checked here so an author gets a sentence instead of a
 * constraint-trigger message at submit time. The database enforces all of this
 * again at `in_review`; that is the copy that counts.
 */
function checkAnswerKey(where: string, item: KeyShape, problems: string[]): void {
  const options = item.options ?? []
  const answers = item.acceptedAnswers ?? []

  if (item.format === 'mcq') {
    if (options.length < 2) problems.push(`${where}: an mcq needs at least 2 options`)
    if (options.length > 8) problems.push(`${where}: ${options.length} options is more than a pupil will read`)
    if (answers.length > 0) problems.push(`${where}: an mcq carries options, not accepted answers`)

    const correct = options.filter((o) => o.isCorrect)
    if (correct.length !== 1) {
      problems.push(
        `${where}: exactly one option must have "isCorrect": true, found ${correct.length}`,
      )
    }

    const labels = new Set<string>()
    for (const option of options) {
      if (labels.has(option.label)) problems.push(`${where}: option label ${option.label} is used twice`)
      labels.add(option.label)
    }

    const bodies = new Map<string, string>()
    for (const option of options) {
      const key = option.body.replace(/\s+/g, ' ').toLocaleLowerCase()
      const seen = bodies.get(key)
      if (seen) problems.push(`${where}: options ${seen} and ${option.label} say the same thing`)
      else bodies.set(key, option.label)
    }
  }

  if (item.format === 'short_answer') {
    if (answers.length < 1) problems.push(`${where}: a short_answer needs at least one accepted answer`)
    if (options.length > 0) problems.push(`${where}: a short_answer carries accepted answers, not options`)

    const primary = answers.filter((a) => a.isPrimary)
    if (primary.length !== 1) {
      problems.push(
        `${where}: exactly one accepted answer must have "isPrimary": true, found ${primary.length}`,
      )
    }
  }
}

/**
 * Parses and fully validates an authored item. Throws AuthoringError listing
 * every problem at once.
 */
export function parseItemInput(raw: unknown, label = 'item'): ItemInput {
  const parsed = itemSchema.safeParse(raw)
  if (!parsed.success) {
    throw new AuthoringError(
      parsed.error.issues.map((issue) => {
        const path = issue.path.join('.')
        return `${label}${path ? `.${path}` : ''}: ${issue.message}`
      }),
    )
  }

  const item = parsed.data
  const problems: string[] = []

  if (item.format === 'extended') {
    const parts = item.parts ?? []
    if (parts.length < 2) {
      problems.push(`${label}: an extended task needs at least 2 parts, found ${parts.length}`)
    }
    if ((item.options ?? []).length > 0 || (item.acceptedAnswers ?? []).length > 0) {
      problems.push(`${label}: an extended task carries its answer key on its parts, not on itself`)
    }

    const sum = parts.reduce((total, part) => total + cents(part.pointValue), 0)
    if (parts.length > 0 && sum !== cents(item.pointValue)) {
      problems.push(
        `${label}: pointValue ${item.pointValue} does not equal the sum of its parts (${sum / 100})`,
      )
    }

    parts.forEach((part, index) => {
      checkAnswerKey(`${label}.parts[${index}]`, part, problems)
    })
  } else {
    if ((item.parts ?? []).length > 0) {
      problems.push(`${label}: only an extended task has parts`)
    }
    checkAnswerKey(label, item, problems)
  }

  if (problems.length > 0) throw new AuthoringError(problems)
  return item
}

/** A part's unstated fields are the parent's. Applied once, here, not at each use. */
export function resolvePart(item: ItemInput, part: PartInput) {
  return {
    ...part,
    topic: part.topic ?? item.topic,
    difficulty: part.difficulty ?? item.difficulty,
    sourceSpec: part.sourceSpec ?? item.sourceSpec,
  }
}

/** Armenian option labels, the ones the ATC papers print. */
export const DEFAULT_LABELS = ['Ա', 'Բ', 'Գ', 'Դ'] as const

const REQUIRED_SOURCE_SPEC =
  '<REQUIRED — the guide section this item is written to, e.g. "ATC Mathematics guide 2026, §2.3 Linear equations">'

/**
 * The blank page. Every required field is present and every one of them is a
 * placeholder that fails validation, so "fill this in later" is not reachable.
 */
export function itemTemplate(subject: string, format: (typeof formats)[number] = 'mcq'): unknown {
  const common = {
    subject,
    topic: '<REQUIRED — a taxonomy code; `pnpm item topics ' + subject + '` lists them>',
    format,
    difficulty: '<REQUIRED — easy | medium | hard, rated for this item, not this topic>',
    pointValue: 1,
    sourceSpec: REQUIRED_SOURCE_SPEC,
    createdFrom: 'original',
    createdFromRef: null,
    stem: '<REQUIRED — the question exactly as the pupil will read it>',
    explanation: '<optional — why the key is right; a pupil sees this in attempt review>',
  }

  if (format === 'short_answer') {
    return {
      ...common,
      acceptedAnswers: [
        { value: '<REQUIRED>', matchMode: 'normalized', isPrimary: true },
        { value: '<optional — another spelling or form you will accept>', matchMode: 'normalized' },
      ],
    }
  }

  if (format === 'extended') {
    return {
      ...common,
      pointValue: 2,
      stem: '<REQUIRED — the shared preamble the claims hang off>',
      parts: [1, 2].map((n) => ({
        format: 'mcq',
        pointValue: 1,
        stem: `<REQUIRED — claim ${n}>`,
        // Deliberately no key pre-selected. The template never picks an answer:
        // a default of "Ա is correct" becomes a habit, and a habit becomes a
        // pattern a pupil can play.
        options: DEFAULT_LABELS.slice(0, 2).map((label) => ({
          label,
          body: `<REQUIRED — option ${label}>`,
          isCorrect: false,
        })),
      })),
    }
  }

  return {
    ...common,
    options: DEFAULT_LABELS.map((label) => ({
      label,
      body: `<REQUIRED — option ${label}; a distractor is a mistake a pupil actually makes>`,
      isCorrect: false,
    })),
  }
}
