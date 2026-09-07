/**
 * The pupil's CLI — the attempt engine's surface until there is an HTTP one.
 *
 *   pnpm attempt students add pupil-0001 "Անի"
 *   pnpm attempt new ATC_ENG_UNIFIED --student pupil-0001   # -> LX-A-000001
 *   pnpm attempt start  LX-A-000001                         # the clock starts here
 *   pnpm attempt show   LX-A-000001                         # resume; remaining time
 *   pnpm attempt answer LX-A-000001 7 Բ [--flag]
 *   pnpm attempt submit LX-A-000001
 *   pnpm attempt review LX-A-000001                         # submitted only
 *   pnpm attempt sweep                                      # auto-submit the abandoned
 *
 * `--student <REF>` on the commands that need one, or LEARNIX_STUDENT_REF in
 * your .env.
 *
 * Every command here is a thin shell over `src/attempt`, in the same shape as
 * `scripts/item.ts` over `src/authoring`. An HTTP layer would be another shell
 * over the same functions.
 */

import { PrismaClient } from '@prisma/client'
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
  type AttemptItemView,
  type AttemptView,
} from '../src/attempt/index.js'
import { parseFlags, run, type Flags } from './cli.js'

const USAGE = `usage: pnpm attempt <command>

  students add <REF> [DISPLAY NAME]
  new <BLUEPRINT_CODE> [--student REF] [--seed N]
  start <ATTEMPT_REF>
  show <ATTEMPT_REF>
  answer <ATTEMPT_REF> <ORDINAL> <RESPONSE> [--flag]
  submit <ATTEMPT_REF>
  review <ATTEMPT_REF>
  sweep

RESPONSE is an option label for a multiple-choice question ("Բ"), the text for a
short answer, or "1=Ա,2=Գ" for a multi-claim task.`

const prisma = new PrismaClient()

function student(flags: Flags): string {
  const ref = flags.get('student') ?? process.env['LEARNIX_STUDENT_REF']
  if (!ref) {
    throw AttemptError.of('--student <REF> is required, or set LEARNIX_STUDENT_REF in your .env')
  }
  return ref
}

const clock = (view: AttemptView): string => {
  if (view.remainingSeconds === null) return 'not started'
  const minutes = Math.floor(view.remainingSeconds / 60)
  const seconds = view.remainingSeconds % 60
  return `${minutes}m ${String(seconds).padStart(2, '0')}s remaining`
}

function renderItem(item: AttemptItemView): string {
  const lines = [`\n${item.ordinal}. [${item.topicCode}] ${item.stem}`]
  for (const option of item.options ?? []) lines.push(`     ${option.label}. ${option.body}`)
  for (const part of item.parts ?? []) {
    lines.push(`     (${part.ordinal}) ${part.stem}`)
    for (const option of part.options ?? []) lines.push(`         ${option.label}. ${option.body}`)
  }
  if (item.answer) {
    lines.push(`     -> ${JSON.stringify(item.answer.response)}${item.answer.flagged ? '  [flagged]' : ''}`)
  }
  return lines.join('\n')
}

function renderAttempt(view: AttemptView): string {
  const head = `${view.ref}  ${view.status}  ${view.blueprintCode} (${view.subjectCode})  ${clock(view)}`
  if (view.items.length === 0) {
    return `${head}\n\nThe paper is not shown until the attempt is started — the clock and the questions arrive together.`
  }
  return head + view.items.map(renderItem).join('')
}

/**
 * Turn a CLI argument into the response shape the engine takes. The engine
 * validates it against the question's real format; this only has to guess well
 * enough to be convenient.
 */
function parseResponseArg(raw: string): unknown {
  if (/^\s*\d+\s*=/.test(raw)) {
    return {
      parts: raw.split(',').map((pair) => {
        const [ordinal, value] = pair.split('=')
        const answer = (value ?? '').trim()
        const part: { ordinal: number; label?: string; text?: string } = { ordinal: Number((ordinal ?? '').trim()) }
        if (answer.length <= 2) part.label = answer
        else part.text = answer
        return part
      }),
    }
  }
  // A single grapheme is an option label; anything longer is short-answer text.
  return [...raw.trim()].length <= 2 ? { label: raw.trim(), text: raw.trim() } : { text: raw.trim() }
}

async function main(): Promise<void> {
  const flags = parseFlags(process.argv.slice(2))
  const [command, ...rest] = flags.positional

  switch (command) {
    case 'students': {
      if (rest[0] !== 'add' || !rest[1]) throw AttemptError.of('usage: pnpm attempt students add <REF> [NAME]')
      const name = rest.slice(2).join(' ')
      const added = await addStudent(prisma, rest[1], name === '' ? undefined : name)
      console.log(`added student ${added.externalRef}`)
      return
    }

    case 'new': {
      const code = rest[0]
      if (!code) throw AttemptError.of('usage: pnpm attempt new <BLUEPRINT_CODE> --student <REF>')
      const seed = flags.get('seed')
      const summary = await generateAttempt(prisma, {
        blueprintCode: code,
        studentRef: student(flags),
        ...(seed === undefined ? {} : { seed: BigInt(seed) }),
      })
      console.log(
        `${summary.ref}  ${summary.blueprintCode}  ${summary.itemCount} questions, ` +
          `${summary.totalPointValue} points, ${summary.durationMinutes} minutes\n` +
          `The clock is not running. Start it with: pnpm attempt start ${summary.ref}`,
      )
      return
    }

    case 'start': {
      if (!rest[0]) throw AttemptError.of('usage: pnpm attempt start <ATTEMPT_REF>')
      console.log(renderAttempt(await startAttempt(prisma, rest[0])))
      return
    }

    case 'show': {
      if (!rest[0]) throw AttemptError.of('usage: pnpm attempt show <ATTEMPT_REF>')
      console.log(renderAttempt(await getAttempt(prisma, rest[0])))
      return
    }

    case 'answer': {
      const [ref, ordinal, ...response] = rest
      if (!ref || !ordinal || response.length === 0) {
        throw AttemptError.of('usage: pnpm attempt answer <ATTEMPT_REF> <ORDINAL> <RESPONSE>')
      }
      const saved = await saveAnswer(prisma, ref, Number(ordinal), {
        response: parseResponseArg(response.join(' ')),
        flagged: flags.bool('flag'),
      })
      const remaining = saved.remainingSeconds ?? 0
      console.log(`saved question ${saved.ordinal} at ${saved.savedAt.toISOString()} (${Math.floor(remaining / 60)}m left)`)
      return
    }

    case 'submit': {
      if (!rest[0]) throw AttemptError.of('usage: pnpm attempt submit <ATTEMPT_REF>')
      const result = await submitAttempt(prisma, rest[0])
      const note = result.alreadySubmitted ? '  (already submitted; this is the stored score)' : ''
      console.log(
        `${result.ref}  ${result.rawPoints}/${result.maxPoints} points, scaled ${result.scaledScore}${note}\n` +
          `  ${result.correctCount} correct, ${result.incorrectCount} incorrect, ${result.unansweredCount} unanswered\n` +
          result.topics
            .map((t) => `  ${t.topicCode.padEnd(20)} ${t.rawPoints}/${t.maxPoints}`)
            .join('\n'),
      )
      return
    }

    case 'review': {
      if (!rest[0]) throw AttemptError.of('usage: pnpm attempt review <ATTEMPT_REF>')
      const review = await getReview(prisma, rest[0])
      console.log(`${review.ref}  ${review.result.rawPoints}/${review.result.maxPoints}`)
      for (const item of review.items) {
        const mark = item.correct ? '✓' : item.answered ? '✗' : '·'
        const key = item.correctLabel ?? item.acceptedAnswers?.join(' / ') ?? ''
        console.log(`\n${mark} ${item.ordinal}. ${item.stem}`)
        console.log(`     key: ${key}${item.explanation ? `\n     ${item.explanation}` : ''}`)
      }
      return
    }

    case 'sweep': {
      const swept = await sweepExpired(prisma)
      console.log(swept.length === 0 ? 'nothing to sweep' : `auto-submitted ${swept.length}:\n  ${swept.join('\n  ')}`)
      return
    }

    default:
      console.log(USAGE)
      process.exitCode = command === undefined ? 0 : 1
  }
}

run(async () => {
  try {
    await main()
  } catch (error) {
    // A generation failure is a list of rules, and the list is the message.
    if (error instanceof AttemptGenerationError) {
      console.error(error.message)
      process.exitCode = 1
      return
    }
    throw error
  } finally {
    await prisma.$disconnect()
  }
})
